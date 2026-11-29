// The studio from the user's side, against the server e2e/serve.mjs starts: a HyperFrames
// demo project with two renders, a folder to import and a stand-in model. The tests run in
// order and build on each other (marks made early are sent to the model later).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Tests run from the repository root.
const RUN = path.resolve("e2e", ".run");
const DEMO = path.join(RUN, "projects", "demo");

test.describe.configure({ mode: "serial" });

type Mark = { id: string; ref: number; kind: string; start: number; end?: number; note: string; status: string; doneNote?: string };

async function marks(request: APIRequestContext, project = "demo"): Promise<Mark[]> {
  const res = await request.get(`/api/projects/${project}/edits`);
  return ((await res.json()) as { items: Mark[] }).items;
}

async function openDemo(page: Page) {
  await page.goto("/#/p/demo");
  await expect(page.locator(".topbar .title")).toHaveText("demo");
  await expect(page.locator(".timeline")).toBeVisible();
}

const timecode = (page: Page) => page.locator(".tc-main");

test("projects page lists the demo project", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(page.locator(".card", { hasText: "demo" })).toBeVisible();
});

test("a folder is imported as a copy", async ({ page, request }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Import" }).click();
  const dialog = page.getByRole("dialog", { name: "Import project" });
  await dialog.getByLabel("Folder").fill(path.join(RUN, "outside", "import-me"));
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(page).toHaveURL(/#\/p\/import-me/);
  await expect(page.locator(".topbar .title")).toHaveText("import-me");
  expect(fs.existsSync(path.join(RUN, "projects", "import-me", "out", "first.mp4"))).toBe(true);
  const list = (await (await request.get("/api/projects")).json()) as { id: string; source: string }[];
  expect(list.find((p) => p.id === "import-me")?.source).toBe("native");
});

test("a new Remotion project opens with no render yet", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Name").fill("E2E Remotion");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.locator(".topbar .title")).toHaveText("E2E Remotion");
  await expect(page.getByRole("button", { name: "Render a draft" })).toBeVisible();
  expect(fs.existsSync(path.join(RUN, "projects", "e2e-remotion", "src", "Root.tsx"))).toBe(true);
});

test("playback keys move the playhead frame by frame", async ({ page }) => {
  await openDemo(page);
  await expect(timecode(page)).toHaveText("00:00:00:00");
  // Quick presses: each one is a frame, none is lost to a seek still in flight.
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  await expect(timecode(page)).toHaveText("00:00:00:10");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(timecode(page)).toHaveText("00:00:01:10");
  await page.keyboard.press("Home");
  await expect(timecode(page)).toHaveText("00:00:00:00");
  await page.keyboard.press("End");
  await expect(timecode(page)).toHaveText("00:00:11:29");
  await page.keyboard.press("Home");
});

test("marks are placed from the keyboard and saved", async ({ page, request }) => {
  await openDemo(page);
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("m"); // #1 marker at 1 s
  await expect(page.locator(".edit-row", { hasText: "#1" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".center-col").click({ position: { x: 5, y: 5 } });

  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("i");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("o");
  await page.keyboard.press("x"); // #2 trim 2 s - 3 s
  await page.keyboard.press("Escape");

  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("n"); // #3 note at 5 s, its text box gets focus
  await page.keyboard.type("Make the card blue");
  await page.locator(".center-col").click({ position: { x: 5, y: 5 } });

  await expect.poll(async () => (await marks(request)).map((m) => `${m.ref} ${m.kind} ${m.start} ${m.status}`)).toEqual([
    "1 marker 1 open",
    "2 trim 2 open",
    "3 note 5 open",
  ]);
  expect((await marks(request))[1].end).toBeCloseTo(3 + 1 / 30, 5);
  expect((await marks(request))[2].note).toBe("Make the card blue");
});

test("a mark is dragged along the timeline", async ({ page, request }) => {
  await openDemo(page);
  const pin = page.locator('.ruler [data-edit-id]').first();
  const box = (await pin.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await marks(request))[0].start).toBeGreaterThan(1);
  const start = (await marks(request))[0].start;
  expect(Math.abs(start * 30 - Math.round(start * 30))).toBeLessThan(1e-6); // on a frame
});

test("a status is set in the inspector and filtered in the list", async ({ page, request }) => {
  await openDemo(page);
  await page.getByRole("button", { name: /^Edits/ }).click();
  await page.locator(".edit-row", { hasText: "#2" }).click();
  await page.locator(".insp-status").getByRole("radio", { name: "Done" }).click();
  await expect.poll(async () => (await marks(request)).find((m) => m.ref === 2)?.status).toBe("done");
  await expect(page.locator(".chat-actions .chip")).toHaveText("Attach 2 edits");
  await page.locator(".edit-filter").getByRole("radio", { name: "Done 1" }).click();
  await expect(page.locator(".edit-row")).toHaveCount(1);
  await page.locator(".edit-filter").getByRole("radio", { name: "All 3" }).click();
  await expect(page.locator(".edit-row")).toHaveCount(3);
  // Back to open so the model gets it later.
  await page.locator(".edit-row", { hasText: "#2" }).click();
  await page.locator(".insp-status").getByRole("radio", { name: "Open" }).click();
  await expect.poll(async () => (await marks(request)).find((m) => m.ref === 2)?.status).toBe("open");
});

test("the shortcuts list opens with ? and from the settings", async ({ page }) => {
  await openDemo(page);
  await page.keyboard.press("Shift+Slash");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Trim the in-out range")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Shortcuts" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});

test("the interface switches to Turkish and back", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByLabel("Language").selectOption("tr");
  await expect(page.getByRole("dialog", { name: "Ayarlar" })).toBeVisible();
  await page.getByRole("dialog", { name: "Ayarlar" }).getByLabel("Dil").selectOption("en");
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
});

test("versions are listed and two of them compared", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: /^Versions/ }).click();
  const rows = page.locator(".version-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("v2");
  await expect(rows.first()).toContainText("Shown");
  await rows.nth(1).getByRole("button", { name: "Compare" }).click();
  await expect(page.locator(".player-stage.compare .pane")).toHaveCount(2);
  await expect(page.locator(".pane-label.b")).toHaveText("B · v1");
  await page.getByRole("button", { name: "Compare", exact: true }).first().click();
  await expect(page.locator(".player-stage.compare")).toHaveCount(0);
  await rows.nth(1).getByRole("button", { name: "Open" }).click();
  await expect(page.locator(".version-select select").first()).toHaveValue("v1");
});

test("a render is exported for WhatsApp with its loudness", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog.locator(".kv .v")).toHaveText(/-?\d+(\.\d)? LUFS/, { timeout: 20_000 });
  await dialog.getByRole("radio", { name: /WhatsApp/ }).click();
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  const result = dialog.locator(".export-result");
  await expect(result).toContainText("Ready", { timeout: 45_000 });
  await expect(result).toContainText("-16 LUFS");
  await expect(result.getByRole("link", { name: "Download" })).toHaveAttribute("href", /exports\/v2-whatsapp\.mp4$/);
  expect(fs.existsSync(path.join(DEMO, "exports", "v2-whatsapp.mp4"))).toBe(true);
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: /^Versions/ }).click();
  await expect(page.locator(".version-row").first().locator(".version-exports")).toContainText("WhatsApp");
});

test("files are uploaded into the project", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: /^Assets/ }).click();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const input = page.getByTestId("asset-input");
  await input.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await expect(page.locator(".asset-tools")).toContainText("1 file added to assets");
  await input.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await expect(page.locator(".asset-thumb")).toHaveCount(2);
  expect(fs.existsSync(path.join(DEMO, "assets", "logo.png"))).toBe(true);
  expect(fs.existsSync(path.join(DEMO, "assets", "logo-2.png"))).toBe(true);
});

test("a text clip is changed in the source and the change undone", async ({ page }) => {
  await openDemo(page);
  await page.locator('[data-clip-id="title"]').click();
  const box = page.locator(".insp-box");
  await box.locator(".clip-edit textarea").fill("Hello from e2e");
  await box.getByRole("button", { name: "Save text" }).click();
  await expect(box).toContainText("Saved in the source");
  expect(fs.readFileSync(path.join(DEMO, "index.html"), "utf8")).toContain(">Hello from e2e<");
  await box.getByRole("button", { name: "Undo" }).click();
  await expect(box).toContainText("Change undone");
  expect(fs.readFileSync(path.join(DEMO, "index.html"), "utf8")).toContain(">Hello<");
});

test("a dragged clip becomes a note for Claude", async ({ page, request }) => {
  await openDemo(page);
  const clip = page.locator('[data-clip-id="outro"]');
  const box = (await clip.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 60, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".timeline-toolbar")).toContainText("Added to the edit list for Claude.");
  await expect.poll(async () => (await marks(request)).find((m) => m.ref === 4)?.note ?? "").toMatch(/^Move caption "outro" to /);
});

test("Claude gets the open marks, asks before a command and reports them done", async ({ page, request }) => {
  await openDemo(page);
  await expect(page.locator(".chat-actions .chip")).toHaveText("Attach 4 edits");
  await page.locator(".composer textarea").fill("Please carry these out");
  await page.getByRole("button", { name: "Send" }).click();

  await expect.poll(async () => (await marks(request)).filter((m) => m.status === "sent").length).toBe(4);
  const card = page.locator(".permission-card");
  await expect(card).toContainText("rm -rf out", { timeout: 30_000 });
  await card.getByRole("button", { name: "Deny" }).click();

  await expect(page.locator(".msg.assistant").last()).toContainText("Marked #1, #2, #3, #4 done.", { timeout: 30_000 });
  await expect(page.locator(".turn-status").last()).toContainText("Done");
  await expect(page.locator(".pill.usage")).toHaveText(/^\$0\.\d\d$/);
  expect((await marks(request)).every((m) => m.status === "done" && m.doneNote === "Done in the test")).toBe(true);

  await page.getByRole("button", { name: /^Edits/ }).click();
  await expect(page.locator(".edit-filter").getByRole("radio", { name: "Done 4" })).toBeVisible();
  await expect(page.locator(".edit-done-note").first()).toHaveText("Done in the test");
  await expect(page.locator(".chat-actions .chip")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copy for Claude" })).toBeDisabled();
});

test("the chat starts over and keeps the project cost", async ({ page }) => {
  await openDemo(page);
  const cost = await page.locator(".pill.usage").innerText();
  await page.getByRole("button", { name: "New chat" }).click();
  await page.locator(".chat-confirm").getByRole("button", { name: "New chat" }).click();
  await expect(page.locator(".turn")).toHaveCount(0);
  await expect(page.locator(".pill.usage")).toHaveText(cost);
});

test("the sample project opens with its marks and a first render queued", async ({ page, request }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByRole("dialog", { name: "New project" }).getByRole("button", { name: "Open the sample project" }).click();
  await expect(page.locator(".topbar .title")).toHaveText("Sample project");
  await page.getByRole("button", { name: /^Edits/ }).click();
  await expect(page.locator(".edit-row")).toHaveCount(3);
  // The render needs the HyperFrames CLI and a browser download; stop it, the test is about the start.
  const pill = page.locator(".job-pill");
  await expect(pill).toBeVisible();
  // A project is not deleted while its render runs.
  await page.getByRole("button", { name: "Project menu" }).click();
  await page.locator(".ctx").getByRole("button", { name: "Delete project" }).click();
  const del = page.getByRole("dialog", { name: "Delete project" });
  await del.getByRole("button", { name: "Delete project" }).click();
  await expect(del).toContainText("Wait for the render to finish.");
  await del.getByRole("button", { name: "Cancel" }).click();
  expect(fs.existsSync(path.join(RUN, "projects", "sample-project"))).toBe(true);
  await pill.getByRole("button", { name: "Cancel render" }).click();
  await expect(pill).toBeHidden({ timeout: 20_000 });
  const jobs = (await (await request.get("/api/jobs?project=sample-project")).json()) as { status: string }[];
  expect(jobs.at(-1)?.status).toBe("canceled");
});

test("a linked folder leaves the list from its card and keeps its files", async ({ page, request }) => {
  const folder = path.join(RUN, "outside", "import-me");
  const res = await request.post("/api/projects/import", { data: { path: folder, mode: "link" } });
  const { project } = (await res.json()) as { project: { id: string } };
  await page.goto("/");
  const card = page.getByTestId(`project-${project.id}`);
  await card.click({ button: "right" });
  await page.locator(".ctx").getByRole("button", { name: "Remove from list" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove from list" });
  await expect(dialog).toContainText(folder);
  await dialog.getByRole("button", { name: "Remove from list" }).click();
  await expect(dialog).toBeHidden();
  await expect(card).toHaveCount(0);
  expect(fs.existsSync(path.join(folder, "out", "first.mp4"))).toBe(true);
});

test("a project is deleted from the editor with its folder and marks", async ({ page, request }) => {
  const id = "e2e-remotion";
  await request.put(`/api/projects/${id}/edits`, {
    data: { items: [{ id: "m1", kind: "marker", start: 0, note: "x", createdAt: new Date().toISOString() }] },
  });
  const data = path.join(RUN, "data", "projects", id);
  expect(fs.existsSync(data)).toBe(true);
  await page.goto(`/#/p/${id}`);
  await page.getByRole("button", { name: "Project menu" }).click();
  await page.locator(".ctx").getByRole("button", { name: "Delete project" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete project" });
  await expect(dialog).toContainText("E2E Remotion and all its versions are deleted from disk.");
  // Cancel first: nothing is touched.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(fs.existsSync(path.join(RUN, "projects", id))).toBe(true);
  await page.getByRole("button", { name: "Project menu" }).click();
  await page.locator(".ctx").getByRole("button", { name: "Delete project" }).click();
  await dialog.getByRole("button", { name: "Delete project" }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(page.getByTestId(`project-${id}`)).toHaveCount(0);
  expect(fs.existsSync(path.join(RUN, "projects", id))).toBe(false);
  expect(fs.existsSync(data)).toBe(false);
  expect((await request.get(`/api/projects/${id}`)).status()).toBe(404);
});

test("the page has the studio icon", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute("href", "/favicon.svg");
  for (const [file, type] of [
    ["/favicon.svg", "image/svg+xml"],
    ["/favicon-32.png", "image/png"],
    ["/apple-touch-icon.png", "image/png"],
  ]) {
    const res = await request.get(file);
    expect(res.status(), file).toBe(200);
    expect(res.headers()["content-type"], file).toContain(type);
  }
});

test("Claude connects over MCP, changes a project and shows it in the open tab", async ({ page, request, baseURL }) => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", baseURL)));
  type Out = { content: { type: string; text?: string; mimeType?: string }[]; isError?: boolean };
  const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as Out;
  const textOf = (r: Out) => r.content.map((c) => c.text ?? "").join("\n");

  // The settings show how to connect.
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Claude Code")).toHaveText(`claude mcp add --transport http video-studio ${baseURL}/mcp`);
  await expect(page.getByLabel("Claude Desktop")).toContainText("mcp-stdio.mjs");
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Close" }).click();

  expect(textOf(await call("list_projects", {}))).toContain("demo");
  const portrait = textOf(await call("list_styles", { orientation: "portrait" }));
  expect(portrait).toContain("opus-vertical-app-update");
  expect(portrait).not.toContain("hf-swiss-grid");
  expect(textOf(await call("find_blocks", { query: "logo outro" }))).toContain("logo-outro (block 1920x1080 6 s)");
  expect(textOf(await call("project_info", { project: "demo" }))).toContain("Renders, newest first:");

  await call("write_file", { project: "demo", path: "notes/plan.txt", content: "first cut" });
  await call("edit_file", { project: "demo", path: "notes/plan.txt", old_text: "first", new_text: "second" });
  expect(textOf(await call("read_file", { project: "demo", path: "notes/plan.txt" }))).toBe("second cut");
  expect(fs.readFileSync(path.join(DEMO, "notes", "plan.txt"), "utf8")).toBe("second cut");
  expect((await call("read_file", { project: "demo", path: "../import-me/package.json" })).isError).toBe(true);
  expect((await call("write_file", { project: "demo", path: "renders/v9.mp4", content: "x" })).isError).toBe(true);

  const look = await call("look", { project: "demo", seconds: [6] });
  expect(look.content.filter((c) => c.type === "image").map((c) => c.mimeType)).toEqual(["image/jpeg"]);
  // Past the end: the last frame, not an error.
  const end = await call("look", { project: "demo", seconds: [99] });
  expect(end.isError).toBeFalsy();
  expect(textOf(end)).toContain("frame 359 (11.97 s)");

  // The studio tab on the projects page follows "show" to the version and the moment.
  const shown = textOf(await call("show", { project: "demo", render: "v1", seconds: 6 }));
  expect(shown).toContain("Opened in the studio tab.");
  await expect(page).toHaveURL(/#\/p\/demo\?render=v1&t=6/);
  await expect(page.locator(".version-select select").first()).toHaveValue("v1");
  await expect(timecode(page)).toHaveText("00:00:06:00");
  // Asked again for another moment of the newest version, from inside the editor.
  await call("show", { project: "demo", seconds: 2 });
  await expect(page.locator(".version-select select").first()).toHaveValue("v2");
  await expect(timecode(page)).toHaveText("00:00:02:00");
  await client.close();

  // A page on another site cannot drive the studio.
  const foreign = await request.post("/mcp", {
    headers: { origin: "https://example.org", accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
  });
  expect(foreign.status()).toBe(403);
});

test("a style is added from a folder, picked, and a project made from it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByRole("button", { name: "Add style" }).click();
  const add = page.getByRole("dialog", { name: "Add style" });
  await add.getByRole("radio", { name: "GitHub" }).click();
  await expect(add.getByLabel("GitHub address")).toBeVisible();
  await add.getByRole("radio", { name: "From this computer" }).click();
  // The folder goes through the browser's own folder dialog; renders in out/ stay behind.
  await add.getByTestId("style-folder").setInputFiles(path.join(RUN, "outside", "import-me"));
  await expect(add).toContainText("import-me · 1 file");
  await add.getByRole("button", { name: "Add style" }).click();
  await expect(add).toBeHidden();
  const card = dialog.getByRole("option", { name: "import-me" });
  await expect(card).toHaveAttribute("aria-selected", "true");
  await expect(card).toContainText("Mine");
  await expect(dialog.getByRole("radio", { name: "Style's size" })).toBeChecked();
  await dialog.getByLabel("Name").fill("From style");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.locator(".topbar .title")).toHaveText("From style");
  const made = path.join(RUN, "projects", "from-style");
  expect(fs.existsSync(path.join(made, "out", "first.mp4"))).toBe(false); // renders do not come along
  expect(fs.readFileSync(path.join(made, "STYLE.md"), "utf8")).toContain('started from the style "import-me"');
  expect(JSON.parse(fs.readFileSync(path.join(made, "package.json"), "utf8")).dependencies.remotion).toBe("4.0.0");
});

test("styles filter by orientation and search", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog.getByTestId("style-hf-swiss-grid")).toBeVisible();
  await dialog.locator(".style-bar").getByRole("radio", { name: "Portrait 9:16" }).click();
  await expect(dialog.getByTestId("style-opus-vertical-app-update")).toBeVisible();
  await expect(dialog.getByTestId("style-hf-swiss-grid")).toHaveCount(0);
  await dialog.getByLabel("Search styles").fill("lip gloss");
  await expect(dialog.locator(".style-card")).toHaveCount(2); // blank and the match
  await dialog.getByTestId("style-opus-ugc-product-reel").click();
  await expect(dialog.getByRole("radio", { name: "Style's size · 1080x1920" })).toBeChecked();
  await expect(dialog.getByText("Engine")).toHaveCount(0);
});

test("resting on a card shows a large preview", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const card = page.getByTestId("style-opus-vertical-app-update");
  await card.hover();
  const peek = page.locator(".peek");
  await expect(peek).toBeVisible();
  await expect(peek.locator("img")).toHaveAttribute("src", /poster\.jpg$/);
  await expect(peek).toContainText("Vertical app update");
  const box = (await peek.boundingBox())!;
  expect(box.height).toBeGreaterThan(400); // portrait style, shown tall
  await page.mouse.move(5, 5);
  await expect(peek).toHaveCount(0);
});

test("Esc closes only the dialog on top", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Name").fill("kept");
  await dialog.getByRole("button", { name: "Add style" }).click();
  await expect(page.getByRole("dialog", { name: "Add style" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Add style" })).toBeHidden();
  await expect(dialog.getByLabel("Name")).toHaveValue("kept");
});

test("a project is saved as a style, which can be deleted again", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Project menu" }).click();
  await page.locator(".ctx").getByRole("button", { name: "Save as style" }).click();
  const save = page.getByRole("dialog", { name: "Save as style" });
  await expect(save.getByLabel("Style name")).toHaveValue("demo");
  await save.getByLabel("Style name").fill("Demo look");
  await save.getByRole("button", { name: "Save as style" }).click();
  await expect(page.getByText("Saved as style Demo look")).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  const card = dialog.getByRole("option", { name: "Demo look" });
  await expect(card.locator("img")).toHaveAttribute("src", /poster\.jpg$/); // a frame of the newest render
  await expect(card).toContainText("360x640 · 12 s"); // size and length of the demo renders
  await card.click({ button: "right" });
  await page.locator(".ctx").getByRole("button", { name: "Delete style" }).click();
  const del = page.getByRole("dialog", { name: "Delete style" });
  await expect(del).toContainText("Demo look is deleted from your styles.");
  await del.getByRole("button", { name: "Delete style" }).click();
  await expect(card).toHaveCount(0);
});

test("the scenes tab of a HyperFrames project searches the block catalog", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "Scenes" }).click();
  await page.getByLabel("Search scenes").fill("logo outro");
  const block = page.getByTestId("block-logo-outro");
  await expect(block).toBeVisible();
  await block.click();
  await expect(page.locator(".blocks-foot")).toContainText("Logo Outro");
  await expect(page.locator(".blocks-foot button")).toHaveText("Add at 00:00:00:00");
  await page.getByLabel("Portrait").check();
  await expect(block).toHaveCount(0);
});

test("a style built around footage takes the user's video", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  const card = dialog.getByTestId("style-hf-vignelli");
  await expect(card).toContainText("Your video");
  await expect(dialog.getByLabel("Your video")).toHaveCount(0);
  await card.click();
  // Any short video stands in for the user's own; HyperFrames init needs npx.
  await dialog.getByLabel("Your video").setInputFiles(path.join(DEMO, "renders", "versions", "v1-12s.mp4"));
  await dialog.getByLabel("Name").fill("With footage");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.locator(".topbar .title")).toHaveText("With footage", { timeout: 120_000 });
  const made = path.join(RUN, "projects", "with-footage");
  const html = fs.readFileSync(path.join(made, "index.html"), "utf8");
  expect(html).not.toContain("__VIDEO_");
  expect(html).toContain('src="assets/v1-12s.mp4"');
  expect(html).toContain('data-duration="12"');
  expect(fs.readFileSync(path.join(made, "STYLE.md"), "utf8")).toContain("built around the user's own video");
});

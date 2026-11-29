import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// The folders are read when the modules load, so point them somewhere empty first.
const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-studio-styles-"));
process.env.STUDIO_DATA_DIR = path.join(root, "data");
process.env.STUDIO_PROJECTS_DIR = path.join(root, "projects");
process.env.STUDIO_STYLE_POSTERS = "0";
const { applyStyle, deleteStyle, getStyle, importStyles, listStyles, StyleError } = await import("../src/styles.ts");
const { findBlocks, placementNote } = await import("../src/catalog.ts");

async function remotion(dir: string) {
  await fs.mkdir(path.join(dir, "src"), { recursive: true });
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ dependencies: { remotion: "4.0.0" } }));
  await fs.writeFile(path.join(dir, "src", "Root.tsx"), "export const Root = () => null;\n");
}

async function hyperframes(dir: string, w: number, h: number, extra: Record<string, string> = {}) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "hyperframes.json"), "{}");
  await fs.writeFile(
    path.join(dir, "index.html"),
    `<div data-composition-id="main" data-width="${w}" data-height="${h}" data-start="0" data-duration="12"></div>`,
  );
  for (const [name, body] of Object.entries(extra)) await fs.writeFile(path.join(dir, name), body);
}

test("the bundled styles are listed with their size and a poster", async () => {
  const list = await listStyles();
  const bundled = list.filter((s) => s.origin === "bundled");
  assert.ok(bundled.length >= 38, `only ${bundled.length} bundled styles`);
  assert.ok(bundled.every((s) => s.width && s.height && s.poster), "a bundled style lacks a size or poster");
  const v = bundled.find((s) => s.id === "opus-vertical-app-update")!;
  assert.deepEqual([v.width, v.height, v.source.license], [1080, 1920, "MIT"]);
  await assert.rejects(deleteStyle(v.id), (e: unknown) => e instanceof StyleError && e.code === "read_only");
});

test("a folder with several projects becomes several styles; template.json describes one", async () => {
  const src = path.join(root, "outside", "pack");
  await remotion(path.join(src, "a-remotion"));
  await hyperframes(path.join(src, "nested", "b-hyper"), 1080, 1920, {
    "template.json": JSON.stringify({ title: "Bee \u2014 a reel", size: "1920x1080 (drawn on a 1280x720 stage)", variables: ["brand"] }),
    LICENSE: "MIT License\n\nCopyright...",
  });
  await fs.mkdir(path.join(src, "a-remotion", "node_modules", "big"), { recursive: true });
  const added = await importStyles({ path: src });
  assert.deepEqual(added.map((s) => s.engine).sort(), ["hyperframes", "remotion"]);
  const bee = added.find((s) => s.engine === "hyperframes")!;
  assert.equal(bee.title, "Bee: a reel");
  assert.deepEqual([bee.width, bee.height, bee.source.license, bee.variables], [1920, 1080, "MIT", ["brand"]]);
  const rem = added.find((s) => s.engine === "remotion")!;
  const { dir } = await getStyle(rem.id);
  await assert.rejects(fs.access(path.join(dir, "node_modules")), "node_modules was copied");
  assert.deepEqual((await listStyles()).slice(0, 2).map((s) => s.origin), ["user", "user"]);
});

test("a project holding examples gives the examples, not itself", async () => {
  const src = path.join(root, "outside", "repo");
  await hyperframes(src, 1920, 1080);
  await hyperframes(path.join(src, "examples", "one"), 1080, 1080);
  await hyperframes(path.join(src, "examples", "two"), 1080, 1080);
  const added = await importStyles({ path: src });
  assert.deepEqual(added.map((s) => s.title), ["one", "two"]);
  await assert.rejects(importStyles({ path: path.join(root, "nowhere") }), (e: unknown) => e instanceof StyleError && e.code === "not_found");
});

test("a HyperFrames style keeps the init files and says when the size differs", async () => {
  const proj = path.join(root, "projects", "new-one");
  await hyperframes(proj, 1080, 1920, { "CLAUDE.md": "engine guide", "package.json": '{"name":"new-one"}' });
  const info = await applyStyle("opus-vertical-app-update", proj, { width: 1920, height: 1080 });
  assert.equal(info.id, "opus-vertical-app-update");
  assert.equal(await fs.readFile(path.join(proj, "CLAUDE.md"), "utf8"), "engine guide");
  assert.equal(JSON.parse(await fs.readFile(path.join(proj, "package.json"), "utf8")).name, "new-one");
  await assert.rejects(fs.access(path.join(proj, "style.json")));
  await assert.rejects(fs.access(path.join(proj, "poster.jpg")));
  const notes = await fs.readFile(path.join(proj, "STYLE.md"), "utf8");
  assert.match(notes, /This project is 1920x1080\. Lay every scene out again/);
  assert.match(notes, /Variables .*brandA/);
  assert.ok((await fs.readFile(path.join(proj, "index.html"), "utf8")).length > 10_000, "style index.html not copied");
});

test("the block catalog is searched by words, tag and orientation", async () => {
  const logo = await findBlocks({ query: "logo outro" });
  assert.ok(logo.some((b) => b.name === "logo-outro"));
  const vertical = await findBlocks({ vertical: true, type: "block" });
  assert.ok(vertical.length > 0 && vertical.every((b) => b.height! > b.width!));
  assert.ok((await findBlocks({ tag: "lower-third" })).every((b) => b.tags.includes("lower-third")));
  const note = placementNote({ block: logo.find((b) => b.name === "logo-outro")!, written: ["compositions/logo-outro.html"], snippet: "<div/>" }, 7, {
    width: 1080,
    height: 1920,
  });
  assert.match(note, /Start it at 7\.00 s and keep its 6 s/);
  assert.match(note, /made for 1920x1080; this video is 1080x1920/);
});

test("a draft made after a version counts as the newer render", async () => {
  const { hyperframes } = await import("../src/engines/hyperframes.ts");
  const dir = path.join(root, "projects", "order");
  await fs.mkdir(path.join(dir, "renders", "versions"), { recursive: true });
  await fs.mkdir(path.join(dir, "renders", "drafts"), { recursive: true });
  for (const f of ["versions/v3-21s.mp4", "versions/v1-10s.mp4", "drafts/v4-draft.mp4", "drafts/v2-draft.mp4", "drafts/scratch.mp4"]) {
    await fs.writeFile(path.join(dir, "renders", ...f.split("/")), "");
  }
  const list = (await hyperframes.listRenders(dir)).sort((a, b) => b.order - a.order);
  assert.deepEqual(list.map((r) => r.id), ["draft-v4-draft", "v3", "draft-v2-draft", "v1", "draft-scratch"]);
});

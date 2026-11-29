// The studio as an MCP server (Streamable HTTP at /mcp), so Claude in another app can create
// and change video projects, render and look at them, and show them to the user.
// Stateless: every request gets its own server instance; state lives in the studio.
import fs from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { createProject, createSample } from "./create.js";
import { readEdits } from "./edits.js";
import { freeFileName, isFile, isInside, safeFileName, toPosix, walk } from "./fsutil.js";
import { adapterFor, detail, requireEntry, summary } from "./projects.js";
import { importProject, listEntries } from "./registry.js";
import { listJobs } from "./render.js";
import { projectUrl, show } from "./show.js";
import { takeSnapshot } from "./snapshots.js";
import { importStyles, listStyles, saveProjectAsStyle } from "./styles.js";
import {
  addBlockTool,
  BLOCK_DESCRIPTIONS,
  BLOCK_SHAPES,
  findBlocksTool,
  DESCRIPTIONS,
  editsTool,
  exportTool,
  lookTool,
  markDoneTool,
  renderTool,
  SHAPES,
  text,
  type Progress,
  type ToolResult,
} from "./studioTools.js";

const INSTRUCTIONS = `Video Studio is a local editor for HyperFrames (HTML + GSAP) and Remotion (React) video projects.
Typical work: pick a look with list_styles, create_project with that style (or pick one from list_projects),
read project_info, the project's CLAUDE.md and, when there is one, STYLE.md,
change the source with write_file / edit_file (or your own file tools on the folder project_info names),
render, check the result with look, fix and render again, then show it to the user.
Renders are made only with the render tool; never run render commands yourself and never overwrite renders.
The user reviews renders in the studio and leaves numbered marks; read them with edits and record finished
ones with mark_edits_done. Export for a platform only when the user asks.
For HyperFrames, find_blocks and add_block give ready-made scenes and effects. A template the user brings
(a folder or a GitHub address) becomes a style with import_style.`;

const project = z.string().describe("project id from list_projects");

// Video files are made by renders and exports only.
const MEDIA_OUT = new Set([".mp4", ".mov", ".webm", ".mkv"]);
const MAX_READ = 512 * 1024;
const MAX_ASSET = 200 * 1024 * 1024;

// One source snapshot per burst of writes, so the user can go back from the studio.
const SNAPSHOT_EVERY_MS = 10 * 60 * 1000;
const lastSnapshot = new Map<string, number>();

async function snapshotBeforeWrite(projectId: string, root: string): Promise<void> {
  const last = lastSnapshot.get(projectId) ?? 0;
  if (Date.now() - last < SNAPSHOT_EVERY_MS) return;
  await takeSnapshot(projectId, root);
  lastSnapshot.set(projectId, Date.now());
}

async function projectFile(projectId: string, rel: string): Promise<{ root: string; abs: string; rel: string }> {
  const entry = await requireEntry(projectId);
  const abs = path.resolve(entry.path, rel);
  if (!isInside(entry.path, abs)) throw new Error(`outside the project folder: ${rel}`);
  return { root: entry.path, abs, rel: toPosix(path.relative(entry.path, abs)) };
}

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

async function projectInfo(projectId: string): Promise<ToolResult> {
  const entry = await requireEntry(projectId);
  const d = await detail(projectId);
  const { items } = await readEdits(projectId);
  const open = items.filter((e) => e.status !== "done").length;
  const guides: string[] = [];
  for (const f of ["CLAUDE.md", "AGENTS.md", "STYLE.md"]) if (await isFile(path.join(entry.path, f))) guides.push(f);
  const p = d.project;
  const lines = [
    `${p.name} (id ${p.id}), engine ${p.engineLabel}`,
    `Folder: ${p.path}${p.source === "linked" ? " (linked, outside the studio's projects folder)" : ""}`,
    p.format ? `Format: ${p.format.width}x${p.format.height} at ${p.format.fps} fps` : "Format: not rendered yet",
    `Assets go in ${adapterFor(entry).assetDir}/ (${d.assets.length} now)`,
    guides.length ? `Engine guide: ${guides.join(", ")} in the folder; read it before changing the source.` : null,
    `Marks: ${items.length} (${open} not done)`,
    `Studio: ${projectUrl(p.id)}`,
    "",
    d.renders.length ? "Renders, newest first:" : "No renders yet.",
    ...d.renders.map((r) => `  ${r.id}  ${r.kind}  ${r.duration.toFixed(2)} s  ${r.format.width}x${r.format.height}  ${r.createdAt}`),
  ];
  return text(lines.filter((l) => l !== null).join("\n"));
}

async function created(entryId: string): Promise<ToolResult> {
  const info = await projectInfo(entryId);
  return { content: [{ type: "text", text: `Created project ${entryId}.` }, ...info.content] };
}

// MCP progress notifications, at most a few per second.
function progressOf(extra: { _meta?: { progressToken?: string | number }; sendNotification: (n: never) => Promise<void> }): Progress | undefined {
  const token = extra._meta?.progressToken;
  if (token === undefined) return undefined;
  let last = 0;
  return (fraction, message) => {
    const now = Date.now();
    if (now - last < 400) return;
    last = now;
    const n = { method: "notifications/progress", params: { progressToken: token, progress: Math.round(fraction * 100), total: 100, message } };
    void extra.sendNotification(n as never).catch(() => undefined);
  };
}

export function buildServer(): McpServer {
  const server = new McpServer({ name: "video-studio", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const reg = server.registerTool.bind(server);

  reg("list_projects", { description: "List the studio's video projects.", inputSchema: {} }, async () => {
    const list = await Promise.all((await listEntries()).map(summary));
    if (!list.length) return text("No projects yet. Make one with create_project.");
    return text(
      list
        .map((p) => {
          const len = p.duration === null ? "no render" : `${p.duration.toFixed(1)} s, ${p.renderCount} render(s)`;
          return `${p.id}  "${p.name}"  ${p.engineLabel}  ${len}`;
        })
        .join("\n"),
    );
  });

  reg(
    "project_info",
    { description: "Folder, format, renders, marks and the engine guide of a project.", inputSchema: { project } },
    async ({ project: id }) => projectInfo(id),
  );

  reg(
    "create_project",
    {
      description:
        "Create a new video project in the studio, blank or from a style (list_styles). Remotion: React components " +
        "in src/. HyperFrames: one index.html with GSAP timelines. A style brings its look and motion; adapt its demo " +
        "copy, screens and images to the user's (STYLE.md in the project says what to change). Returns id and folder.",
      inputSchema: {
        name: z.string().min(1).max(80),
        engine: z.enum(["hyperframes", "remotion"]).optional().describe("required without a style; a style sets it"),
        style: z.string().optional().describe("style id from list_styles"),
        video_path: z
          .string()
          .optional()
          .describe("for a style built around footage: the user's video file on this computer; it is copied into the project"),
        format: z
          .enum(["portrait", "landscape", "square"])
          .optional()
          .describe("portrait 1080x1920 (default when blank), landscape 1920x1080, square 1080x1080; with a style, omit to keep its size"),
      },
    },
    async (args) => {
      if (!args.style && !args.engine) return text("Give an engine or a style.", true);
      return created((await createProject({ ...args, video: args.video_path })).id);
    },
  );

  reg(
    "list_styles",
    {
      description:
        "Looks to start a project from: the studio's bundled styles and the ones the user added. Each has a size, " +
        "a length, its scenes and the copy and colour variables it exposes. Filter by orientation.",
      inputSchema: {
        orientation: z.enum(["portrait", "landscape", "square"]).optional(),
        query: z.string().optional().describe("words to match in title, kind and description"),
      },
    },
    async ({ orientation, query }) => {
      const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const list = (await listStyles()).filter((st) => {
        const o = !st.width || !st.height ? null : st.width > st.height ? "landscape" : st.width < st.height ? "portrait" : "square";
        if (orientation && o !== orientation) return false;
        const hay = `${st.title} ${st.kind} ${st.description}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
      if (!list.length) return text("No style matches.");
      return text(
        list
          .map((st) => {
            const size = st.width && st.height ? `${st.width}x${st.height}` : "size unknown";
            const len = st.duration ? `, ${st.duration} s` : "";
            const mine = (st.origin === "user" ? ", added by the user" : "") + (st.footage ? ", built around the user's video" : "");
            return `${st.id}: ${st.title} (${st.engine}, ${size}${len}${mine}). ${st.kind ? `${st.kind}. ` : ""}${st.description}`;
          })
          .join("\n"),
      );
    },
  );

  reg(
    "import_style",
    {
      description:
        "Add a template the user brings as a style: a folder on this computer or a github.com address (a repository " +
        "or a folder in it). A folder holding several HyperFrames or Remotion projects adds each one.",
      inputSchema: {
        path: z.string().optional(),
        url: z.string().optional().describe("e.g. https://github.com/owner/repo/tree/main/templates"),
        title: z.string().optional().describe("name for a single style"),
      },
    },
    async (args) => {
      const added = await importStyles(args);
      return text(`Added ${added.length} style(s):\n${added.map((st) => `${st.id}: ${st.title} (${st.engine})`).join("\n")}`);
    },
  );

  reg(
    "save_as_style",
    {
      description: "Keep a project's source as a style, to start other projects from it.",
      inputSchema: { project, title: z.string().max(80).optional() },
    },
    async ({ project: id, title }) => {
      const st = await saveProjectAsStyle(id, title ?? "");
      return text(`Saved as style ${st.id}: ${st.title}.`);
    },
  );

  reg(
    "find_blocks",
    { description: BLOCK_DESCRIPTIONS.findBlocks, inputSchema: BLOCK_SHAPES.findBlocks },
    async (args) => findBlocksTool(args),
  );

  reg(
    "add_block",
    { description: BLOCK_DESCRIPTIONS.addBlock, inputSchema: { project, ...BLOCK_SHAPES.addBlock } },
    async ({ project: id, ...args }) => addBlockTool(id, args),
  );

  reg(
    "create_sample_project",
    {
      description: "Create the studio's sample: a 12 second HyperFrames video with three open review marks.",
      inputSchema: { lang: z.enum(["en", "tr"]).optional().describe("language of the sample's texts, default en") },
    },
    async ({ lang }) => created((await createSample(lang ?? "en")).id),
  );

  reg(
    "import_project",
    {
      description:
        "Add an existing HyperFrames or Remotion folder on this computer to the studio. " +
        "copy (default) copies it into the studio's projects folder; link uses the folder where it is.",
      inputSchema: { path: z.string().describe("absolute folder path"), mode: z.enum(["copy", "link"]).optional() },
    },
    async ({ path: dir, mode }) => {
      const { entry, created: isNew } = await importProject(dir, mode ?? "copy");
      const info = await projectInfo(entry.id);
      return { content: [{ type: "text", text: isNew ? `Imported as ${entry.id}.` : `Already in the studio as ${entry.id}.` }, ...info.content] };
    },
  );

  reg(
    "list_files",
    {
      description: "List files of a project (node_modules and tool folders left out), with sizes.",
      inputSchema: { project, dir: z.string().optional().describe("folder inside the project, default the whole project") },
    },
    async ({ project: id, dir }) => {
      const entry = await requireEntry(id);
      const base = dir ? (await projectFile(id, dir)).abs : entry.path;
      const files = await walk(base, 400);
      if (!files.length) return text("No files.");
      const rows = await Promise.all(
        files.map(async (f) => `${toPosix(path.relative(entry.path, f))}  ${(await fs.stat(f)).size} B`),
      );
      return text(rows.sort().join("\n") + (files.length >= 400 ? "\n(first 400 files)" : ""));
    },
  );

  reg(
    "read_file",
    { description: "Read a text file of a project.", inputSchema: { project, path: z.string().describe("path inside the project") } },
    async ({ project: id, path: rel }) => {
      const f = await projectFile(id, rel);
      if (!(await isFile(f.abs))) return text(`No file ${f.rel}.`, true);
      const st = await fs.stat(f.abs);
      if (st.size > MAX_READ) return text(`${f.rel} is ${mb(st.size)}; only text files up to ${MAX_READ / 1024} KB are read.`, true);
      const buf = await fs.readFile(f.abs);
      if (buf.includes(0)) return text(`${f.rel} is not a text file.`, true);
      return text(buf.toString("utf8"));
    },
  );

  reg(
    "write_file",
    {
      description:
        "Create or replace a text file in a project. The studio keeps a copy of the source before the first write " +
        "of a session, which the user can restore.",
      inputSchema: { project, path: z.string().describe("path inside the project"), content: z.string() },
    },
    async ({ project: id, path: rel, content }) => {
      const f = await projectFile(id, rel);
      if (MEDIA_OUT.has(path.extname(f.abs).toLowerCase())) return text("Video files are made with render and export.", true);
      await snapshotBeforeWrite(id, f.root);
      await fs.mkdir(path.dirname(f.abs), { recursive: true });
      await fs.writeFile(f.abs, content);
      return text(`Wrote ${f.rel} (${Buffer.byteLength(content)} B).`);
    },
  );

  reg(
    "edit_file",
    {
      description: "Replace one exact piece of text in a project file. old_text must occur exactly once.",
      inputSchema: { project, path: z.string(), old_text: z.string().min(1), new_text: z.string() },
    },
    async ({ project: id, path: rel, old_text, new_text }) => {
      const f = await projectFile(id, rel);
      if (!(await isFile(f.abs))) return text(`No file ${f.rel}.`, true);
      const src = await fs.readFile(f.abs, "utf8");
      const first = src.indexOf(old_text);
      if (first < 0) return text(`old_text is not in ${f.rel}.`, true);
      if (src.indexOf(old_text, first + 1) >= 0) return text(`old_text occurs more than once in ${f.rel}; give more context.`, true);
      await snapshotBeforeWrite(id, f.root);
      await fs.writeFile(f.abs, src.slice(0, first) + new_text + src.slice(first + old_text.length));
      return text(`Edited ${f.rel}.`);
    },
  );

  reg(
    "add_asset",
    {
      description:
        "Copy an image, sound, video or font into the project's asset folder. Give source_path (a file on this " +
        "computer) or data_base64 with a name. Returns the path to use in the source.",
      inputSchema: {
        project,
        source_path: z.string().optional(),
        data_base64: z.string().optional(),
        name: z.string().optional().describe("file name; required with data_base64"),
      },
    },
    async ({ project: id, source_path, data_base64, name }) => {
      const entry = await requireEntry(id);
      const fileName = safeFileName(name ?? (source_path ? path.basename(source_path) : ""));
      if (!fileName) return text("Give a usable file name.", true);
      let data: Buffer;
      if (source_path) {
        if (!(await isFile(source_path))) return text(`No file at ${source_path}.`, true);
        if ((await fs.stat(source_path)).size > MAX_ASSET) return text(`Larger than ${mb(MAX_ASSET)}.`, true);
        data = await fs.readFile(source_path);
      } else if (data_base64) {
        data = Buffer.from(data_base64, "base64");
      } else {
        return text("Give source_path or data_base64.", true);
      }
      const assetDir = adapterFor(entry).assetDir;
      const dir = path.join(entry.path, assetDir);
      await fs.mkdir(dir, { recursive: true });
      const dest = await freeFileName(dir, fileName);
      await fs.writeFile(dest, data);
      const rel = toPosix(path.relative(entry.path, dest));
      const use = entry.engine === "remotion" ? `staticFile("${path.basename(dest)}")` : `"${rel}"`;
      return text(`Added ${rel} (${mb(data.length)}). Use it as ${use}.`);
    },
  );

  reg(
    "render",
    { description: DESCRIPTIONS.render, inputSchema: { project, ...SHAPES.render } },
    async ({ project: id, ...args }, extra) => renderTool(id, args, progressOf(extra)),
  );

  reg(
    "look",
    { description: DESCRIPTIONS.look, inputSchema: { project, ...SHAPES.look } },
    async ({ project: id, ...args }) => lookTool(id, args),
  );

  reg(
    "edits",
    { description: DESCRIPTIONS.edits, inputSchema: { project, ...SHAPES.edits } },
    async ({ project: id, ...args }) => editsTool(id, args),
  );

  reg(
    "mark_edits_done",
    { description: DESCRIPTIONS.markDone, inputSchema: { project, ...SHAPES.markDone } },
    async ({ project: id, ...args }) => markDoneTool(id, args),
  );

  reg(
    "export",
    { description: DESCRIPTIONS.export, inputSchema: { project, ...SHAPES.export } },
    async ({ project: id, ...args }, extra) => exportTool(id, args, progressOf(extra)),
  );

  reg(
    "jobs",
    { description: "Renders and exports of a project: queued, running and finished.", inputSchema: { project } },
    async ({ project: id }) => {
      const list = listJobs(id);
      if (!list.length) return text("No jobs since the studio started.");
      return text(
        list
          .map((j) => {
            const pct = j.status === "running" ? ` ${Math.round(j.progress * 100)}% ${j.phase ?? ""}` : "";
            const out = j.renderId ? ` -> ${j.renderId}` : "";
            return `${j.id}  ${j.kind}  ${j.status}${pct}${out}${j.error ? `  ${j.error}` : ""}`;
          })
          .join("\n"),
      );
    },
  );

  reg(
    "show",
    {
      description:
        "Show a project to the user in the studio: an open studio tab moves to it, otherwise the browser opens. " +
        "Optionally at a render and a moment. Use it when the work is ready to see or when the user asks.",
      inputSchema: {
        project,
        render: z.string().optional().describe("render id; the newest when omitted"),
        seconds: z.number().min(0).optional().describe("moment to show"),
      },
    },
    async ({ project: id, render, seconds }) => {
      await requireEntry(id);
      const r = show(id, render, seconds);
      const how = r.via === "tab" ? "Opened in the studio tab." : r.via === "browser" ? "Opened in the browser." : "No browser here; give the user this address.";
      return text(`${how}\n${r.url}`);
    },
  );

  return server;
}

// Browsers send Origin; MCP clients do not. A page on another site must not drive the studio.
function foreignOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const o = new URL(origin);
    return o.host !== req.headers.host;
  } catch {
    return true;
  }
}

export async function handleMcp(req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
  if (foreignOrigin(req)) {
    res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ error: "forbidden_origin" }));
    return;
  }
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

// Studio actions offered as tools: to the agent inside the studio (agent.ts) and to any
// MCP client outside it (mcp.ts). Each returns MCP tool content.
import fs from "node:fs/promises";
import { z } from "zod";
import type { RenderJob } from "../../shared/contract.js";
import { readEdits, setEditStatus } from "./edits.js";
import { PRESETS } from "./exporter.js";
import { frame, probe } from "./media.js";
import { findRender, requireEntry } from "./projects.js";
import { enqueue, enqueueExport, exportResult, subscribeJobs, waitForJob } from "./render.js";
import { addBlock, findBlocks, posterJpeg } from "./catalog.js";

export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export interface ToolResult {
  [key: string]: unknown;
  content: Content[];
  isError?: boolean;
}

export const text = (t: string, isError = false): ToolResult => ({ content: [{ type: "text", text: t }], ...(isError ? { isError } : {}) });

// Called with 0..1 while a job runs; tools pass it on as MCP progress notifications.
export type Progress = (fraction: number, message: string) => void;

const MAX_LOOK = 8;
const LOOK_WIDTH = 640;

export const DESCRIPTIONS = {
  render:
    "Render a new version of the video in the studio and wait until it is done. Returns the new render id. " +
    "Rendering takes from seconds to several minutes; the user sees progress in the studio.",
  look:
    "Look at frames of a render: returns them as images. Use it after a render to check that the change " +
    "came out as intended. Give times in seconds or frame numbers.",
  edits:
    "List the review marks of the project with their number (#ref), status, time and note. " +
    "Marks are placed by the user on the studio timeline.",
  markDone:
    "Mark review marks as carried out, after the change is made (and rendered, when it changes the video). " +
    "Only mark what was actually done.",
  export:
    "Export a finished render for a platform (size, bitrate, loudness). Only when the user asks for an export. " +
    `Presets: vertical (Reels, TikTok, Shorts: ${PRESETS.vertical.frame!.join("x")}, ${PRESETS.vertical.lufs} LUFS), ` +
    `youtube (same size, ${PRESETS.youtube.lufs} LUFS), whatsapp (small file, ${PRESETS.whatsapp.lufs} LUFS).`,
};

export const SHAPES = {
  render: {
    quality: z.enum(["draft", "final"]).optional().describe("final (default) or draft: half scale, faster"),
    composition: z.string().optional().describe("Remotion composition id; omit for the default one"),
  },
  look: {
    seconds: z.array(z.number().min(0)).max(MAX_LOOK).optional(),
    frames: z.array(z.number().int().min(0)).max(MAX_LOOK).optional(),
    render: z.string().optional().describe("render id; the newest render when omitted"),
  },
  edits: {
    status: z.enum(["open", "sent", "done", "all"]).optional().describe("default: all"),
  },
  markDone: {
    refs: z.array(z.number().int().positive()).min(1).describe("mark numbers, e.g. [3, 5] for #3 and #5"),
    note: z.string().max(300).optional().describe("one short line on what was done"),
    render: z.string().optional().describe("id of the render that carries the change"),
  },
  export: {
    preset: z.enum(["vertical", "youtube", "whatsapp"]),
    render: z.string().optional().describe("render id; the newest render when omitted"),
  },
};

type Args<K extends keyof typeof SHAPES> = { [P in keyof (typeof SHAPES)[K]]?: z.infer<(typeof SHAPES)[K][P]> };

// Waits for a job and reports its progress on the way.
async function follow(job: RenderJob, progress?: Progress): Promise<RenderJob> {
  const off = progress
    ? subscribeJobs((e) => {
        if (e.type === "job" && e.job.id === job.id && e.job.status === "running") progress(e.job.progress, e.job.phase ?? "running");
      })
    : () => undefined;
  try {
    return await waitForJob(job.id);
  } finally {
    off();
  }
}

export async function renderTool(
  projectId: string,
  args: Args<"render">,
  progress?: Progress,
): Promise<ToolResult> {
  const job = await enqueue(projectId, { ...args, requestedBy: "agent" });
  const done = await follow(job, progress);
  if (done.status === "done") return text(`Rendered ${done.renderId} (${done.quality}).`);
  const why = done.status === "canceled" ? "The render was canceled." : `Render failed: ${done.error ?? "unknown error"}`;
  return text(`${why}\nLast output:\n${done.log.slice(-15).join("\n")}`, true);
}

export async function lookTool(projectId: string, args: Args<"look">): Promise<ToolResult> {
  const entry = await requireEntry(projectId);
  const render = await findRender(entry, args.render);
  if (!render) return text(args.render ? `No render ${args.render}.` : "The project has no render yet.", true);
  const info = await probe(render.absPath);
  const fps = info.format?.fps ?? 30;
  const last = Math.max(0, Math.floor(info.duration * fps) - 1);
  const list = [...(args.frames ?? []), ...(args.seconds ?? []).map((t) => Math.floor(t * fps + 1e-3))].slice(0, MAX_LOOK);
  if (!list.length) return text("Give seconds or frames.", true);
  const content: Content[] = [];
  for (const f of list.map((n) => Math.min(n, last))) {
    const file = await frame(render.absPath, (f + 0.5) / fps, LOOK_WIDTH);
    content.push({ type: "text", text: `${render.id} frame ${f} (${(f / fps).toFixed(2)} s)` });
    content.push({ type: "image", data: (await fs.readFile(file)).toString("base64"), mimeType: "image/jpeg" });
  }
  return { content };
}

export async function editsTool(projectId: string, args: Args<"edits">): Promise<ToolResult> {
  const { items } = await readEdits(projectId);
  const list = items.filter((e) => !args.status || args.status === "all" || e.status === args.status);
  if (!list.length) return text("No marks.");
  return text(
    [...list]
      .sort((a, b) => a.ref - b.ref)
      .map((e) => {
        const when = e.end === undefined ? `${e.start.toFixed(2)} s` : `${e.start.toFixed(2)}-${e.end.toFixed(2)} s`;
        const done = e.status === "done" && e.doneNote ? ` (done: ${e.doneNote})` : "";
        const note = e.note ? `\n   ${e.note.replace(/\n/g, "\n   ")}` : "";
        return `#${e.ref} ${e.kind} ${e.status} ${when} on ${e.renderId ?? "?"}${done}${note}`;
      })
      .join("\n"),
  );
}

export async function markDoneTool(projectId: string, args: Args<"markDone">): Promise<ToolResult> {
  const refs = args.refs ?? [];
  const changed = await setEditStatus(projectId, refs, "done", { doneNote: args.note, doneIn: args.render });
  const missing = refs.filter((r) => !changed.some((e) => e.ref === r));
  if (!changed.length) return text("None of these marks exist.", true);
  const notFound = missing.length ? ` Not found: ${missing.map((r) => `#${r}`).join(", ")}.` : "";
  return text(`Marked done: ${changed.map((e) => `#${e.ref}`).join(", ")}.${notFound}`);
}

export async function exportTool(projectId: string, args: Args<"export">, progress?: Progress): Promise<ToolResult> {
  const job = await enqueueExport(projectId, { preset: args.preset!, renderId: args.render, requestedBy: "agent" });
  const done = await follow(job, progress);
  const res = exportResult(job.id);
  if (done.status === "done" && res) {
    const mb = (res.sizeBytes / 1e6).toFixed(1);
    const lufs = res.lufsAfter === null ? "no sound" : `${res.lufsAfter} LUFS (was ${res.lufsBefore ?? "?"})`;
    return text(`Exported exports/${res.file}: ${res.width}x${res.height}, ${mb} MB, ${lufs}.`);
  }
  const why = done.status === "canceled" ? "The export was canceled." : `Export failed: ${done.error ?? "unknown error"}`;
  return text(`${why}\n${done.log.slice(-10).join("\n")}`, true);
}

// ---------- blocks (HyperFrames catalog) ----------

export const BLOCK_DESCRIPTIONS = {
  findBlocks:
    "Search the HyperFrames catalog of ready-made scenes (blocks: logo outros, lower thirds, charts, transitions, " +
    "UI mockups, backgrounds) and effects (components: caption styles, text animations, wipes). Returns matches with " +
    "their size and length, and preview images of the first few. HyperFrames projects only.",
  addBlock:
    "Install a block or component from the catalog into the project (compositions/). Returns the files and the " +
    "element to include in the main composition; place it, fit it to the video's size and colours, then render.",
};

export const BLOCK_SHAPES = {
  findBlocks: {
    query: z.string().optional().describe("words to match, e.g. \"logo outro\" or \"lower third\""),
    tag: z.string().optional().describe("e.g. outro, lower-third, transition, background, captions, data, social"),
    type: z.enum(["block", "component"]).optional(),
    vertical: z.boolean().optional().describe("only items made for portrait videos"),
  },
  addBlock: {
    name: z.string().describe("catalog name from find_blocks"),
  },
};

const MAX_BLOCK_IMAGES = 4;

export async function findBlocksTool(args: { query?: string; tag?: string; type?: "block" | "component"; vertical?: boolean }): Promise<ToolResult> {
  const found = await findBlocks({ ...args, limit: 20 });
  if (!found.length) return text("Nothing in the catalog matches. Try fewer or other words, or no tag.");
  const content: Content[] = [
    {
      type: "text",
      text: found
        .map((b) => {
          const size = b.width && b.height ? ` ${b.width}x${b.height}` : "";
          const len = b.duration ? ` ${b.duration} s` : "";
          return `${b.name} (${b.type}${size}${len}): ${b.title}. ${b.description}${b.tags.length ? ` [${b.tags.join(", ")}]` : ""}`;
        })
        .join("\n"),
    },
  ];
  for (const b of found.slice(0, MAX_BLOCK_IMAGES)) {
    const file = await posterJpeg(b);
    if (!file) continue;
    content.push({ type: "text", text: `Preview of ${b.name}:` });
    content.push({ type: "image", data: (await fs.readFile(file)).toString("base64"), mimeType: "image/jpeg" });
  }
  return { content };
}

export async function addBlockTool(projectId: string, args: { name?: string }): Promise<ToolResult> {
  const added = await addBlock(projectId, args.name ?? "");
  const b = added.block;
  return text(
    [
      `Installed ${b.name}: ${added.written.join(", ")}.`,
      `Include it in the main composition, with data-start and a track: ${added.snippet}`,
      b.width && b.height ? `It was made for ${b.width}x${b.height}${b.duration ? `, ${b.duration} s` : ""}.` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

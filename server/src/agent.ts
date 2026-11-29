// Claude agent per project, on the Claude Agent SDK. The working directory is the
// project folder; each user message is one query() turn resumed on the same
// session. The studio keeps its own display log and pushes events to the UI.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  createSdkMcpServer,
  query,
  tool,
  type CanUseTool,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type {
  ChatEvent,
  ChatItem,
  ChatState,
  PermissionDecision,
  PermissionStatus,
  ProjectUsage,
  ProviderTest,
} from "../../shared/contract.js";
import { AGENT_MAX_TURNS, DATA_DIR } from "./config.js";
import { isInside, toPosix } from "./fsutil.js";
import { detail, requireEntry } from "./projects.js";
import type { RegistryEntry } from "./registry.js";
import { connection } from "./settings.js";
import { takeSnapshot } from "./snapshots.js";
import { cancelJob, enqueue, enqueueExport, exportResult, listJobs, waitForJob } from "./render.js";
import { onEditsChanged, readEdits, setEditStatus } from "./edits.js";
import { frame, probe } from "./media.js";
import { findRender } from "./projects.js";
import { PRESETS } from "./exporter.js";
import { addRule, allowedRules, checkCommand, coveredByRules } from "./permissions.js";
import { briefFrames, type BriefFrame } from "./briefFrames.js";

type ContentBlockParam = Exclude<SDKUserMessage["message"]["content"], string>[number];

interface StoredChat {
  sessionId: string | null;
  items: ChatItem[];
}

interface Session {
  projectId: string;
  chat: StoredChat;
  running: Query | null;
  busy: boolean; // set from the moment a send is accepted until its turn ends
  stopRequested: boolean;
  listeners: Set<(e: ChatEvent) => void>;
  saveTimer: NodeJS.Timeout | null;
  pending: Map<string, (d: PermissionDecision) => void>; // permission item id -> answer
  usage: ProjectUsage; // all conversations of the project
}

const sessions = new Map<string, Session>();

export class AgentBusy extends Error {}

// Provider errors a retry will not fix; the turn stops on the first one.
const FATAL_ERRORS = new Set([
  "authentication_failed",
  "oauth_org_not_allowed",
  "account_on_hold",
  "verification_required",
  "billing_error",
  "model_not_found",
  "invalid_request",
  "cloud_credential_error",
]);
export class AgentNotConfigured extends Error {}

function chatFile(projectId: string): string {
  return path.join(DATA_DIR, "projects", projectId, "chat.json");
}

async function load(projectId: string): Promise<Session> {
  let s = sessions.get(projectId);
  if (s) return s;
  let chat: StoredChat = { sessionId: null, items: [] };
  try {
    chat = JSON.parse(await fs.readFile(chatFile(projectId), "utf8")) as StoredChat;
  } catch {
    // no chat yet
  }
  // A request still pending from before a restart can no longer be answered.
  for (const item of chat.items) if (item.kind === "permission" && item.status === "pending") item.status = "denied";
  const usage = await archivedUsage(projectId);
  addUsage(usage, chat.items);
  s = sessions.get(projectId) ?? { projectId, chat, running: null, busy: false, stopRequested: false, listeners: new Set(), saveTimer: null, pending: new Map(), usage };
  sessions.set(projectId, s);
  return s;
}

// ---------- usage ----------

function emptyUsage(): ProjectUsage {
  return { costUsd: 0, inputTokens: 0, outputTokens: 0, turns: 0 };
}

function addUsage(u: ProjectUsage, items: ChatItem[]): void {
  for (const i of items) {
    if (i.kind !== "result") continue;
    u.costUsd += i.costUsd ?? 0;
    u.inputTokens += i.inputTokens ?? 0;
    u.outputTokens += i.outputTokens ?? 0;
    u.turns += 1;
  }
}

// Conversations closed with "new chat" are kept as chat-<time>.json; they count too.
async function archivedUsage(projectId: string): Promise<ProjectUsage> {
  const u = emptyUsage();
  const dir = path.dirname(chatFile(projectId));
  let names: string[] = [];
  try {
    names = await fs.readdir(dir);
  } catch {
    return u;
  }
  for (const n of names) {
    if (!/^chat-.+\.json$/.test(n)) continue;
    try {
      addUsage(u, (JSON.parse(await fs.readFile(path.join(dir, n), "utf8")) as StoredChat).items ?? []);
    } catch {
      // unreadable archive; skip
    }
  }
  return u;
}

// Which chat message produced each render, over every conversation of the project.
export async function renderOrigins(projectId: string): Promise<Map<string, { text: string; at: string; edits: number }>> {
  const s = await load(projectId);
  const dir = path.dirname(chatFile(projectId));
  const logs: ChatItem[][] = [];
  try {
    for (const n of (await fs.readdir(dir)).sort()) {
      if (!/^chat-.+\.json$/.test(n)) continue;
      try {
        logs.push((JSON.parse(await fs.readFile(path.join(dir, n), "utf8")) as StoredChat).items ?? []);
      } catch {
        // unreadable archive; skip
      }
    }
  } catch {
    // no chat folder yet
  }
  logs.push(s.chat.items);
  const out = new Map<string, { text: string; at: string; edits: number }>();
  for (const items of logs) {
    let user: Extract<ChatItem, { kind: "user" }> | null = null;
    for (const i of items) {
      if (i.kind === "user") user = i;
      if (i.kind === "result" && user) {
        const edits = user.brief ? (user.brief.match(/^#\d+ /gm) ?? []).length : 0;
        for (const r of i.newRenders ?? []) out.set(r, { text: user.text, at: user.at, edits });
      }
    }
  }
  return out;
}

// Marks changed on the server (sent, done): tell the open editor of that project.
onEditsChanged((projectId, items) => {
  const s = sessions.get(projectId);
  if (s) emit(s, { type: "edits", items });
});

async function saveNow(s: Session): Promise<void> {
  if (s.saveTimer) {
    clearTimeout(s.saveTimer);
    s.saveTimer = null;
  }
  const file = chatFile(s.projectId);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(s.chat, null, 2));
  await fs.rename(tmp, file);
}

function saveSoon(s: Session): void {
  if (s.saveTimer) return;
  s.saveTimer = setTimeout(() => void saveNow(s).catch(() => undefined), 1000);
}

function emit(s: Session, e: ChatEvent): void {
  for (const fn of s.listeners) fn(e);
}

function push(s: Session, item: ChatItem): ChatItem {
  s.chat.items.push(item);
  emit(s, { type: "item", item });
  saveSoon(s);
  return item;
}

async function state(s: Session): Promise<ChatState> {
  const c = await connection();
  return { running: s.busy, provider: c ? { name: c.provider.name, model: c.model } : null, items: s.chat.items, usage: { ...s.usage } };
}

export async function chatState(projectId: string): Promise<ChatState> {
  return state(await load(projectId));
}

export async function subscribe(projectId: string, fn: (e: ChatEvent) => void): Promise<() => void> {
  const s = await load(projectId);
  s.listeners.add(fn);
  fn({ type: "state", state: await state(s) });
  return () => s.listeners.delete(fn);
}

// Settings changed: tell every open chat which provider is now active.
export async function broadcastState(): Promise<void> {
  for (const s of sessions.values()) if (s.listeners.size) emit(s, { type: "state", state: await state(s) });
}

// ---------- prompt ----------

// Tools the studio gives the agent, served in-process.
const STUDIO_SERVER = "studio";
const STUDIO_TOOL = (name: string) => `mcp__${STUDIO_SERVER}__${name}`;
const STUDIO_RENDER_TOOL = STUDIO_TOOL("render");

function studioTools(projectId: string) {
  return createSdkMcpServer({
    name: STUDIO_SERVER,
    version: "1.0.0",
    tools: [
      tool(
        "render",
        "Render a new version of this video in the studio and wait until it is done. Returns the new render id and file. " +
          "Rendering takes from seconds to several minutes; the user sees progress in the studio.",
        {
          quality: z.enum(["draft", "final"]).optional().describe("final (default) or draft: half scale, faster"),
          composition: z.string().optional().describe("Remotion composition id; omit for the default one"),
        },
        async (args) => {
          const job = await enqueue(projectId, { ...args, requestedBy: "agent" });
          const done = await waitForJob(job.id);
          if (done.status === "done") {
            return { content: [{ type: "text", text: `Rendered ${done.renderId} (${done.quality}).` }] };
          }
          const why = done.status === "canceled" ? "The render was canceled." : `Render failed: ${done.error ?? "unknown error"}`;
          const tail = done.log.slice(-15).join("\n");
          return { content: [{ type: "text", text: `${why}\nLast output:\n${tail}` }], isError: true };
        },
      ),
      tool(
        "look",
        "Look at frames of a render: returns them as images. Use it after a render to check that the change " +
          "came out as intended, at the moments the edits point at. Give times in seconds or frame numbers.",
        {
          seconds: z.array(z.number().min(0)).max(MAX_LOOK).optional(),
          frames: z.array(z.number().int().min(0)).max(MAX_LOOK).optional(),
          render: z.string().optional().describe("render id; the newest render when omitted"),
        },
        async (args) => {
          const entry = await requireEntry(projectId);
          const render = await findRender(entry, args.render);
          if (!render) return { content: [{ type: "text", text: "No such render." }], isError: true };
          const info = await probe(render.absPath);
          const fps = info.format?.fps ?? 30;
          const last = Math.max(0, Math.floor(info.duration * fps) - 1);
          const list = [
            ...(args.frames ?? []),
            ...(args.seconds ?? []).map((t) => Math.floor(t * fps + 1e-3)),
          ].slice(0, MAX_LOOK);
          if (!list.length) return { content: [{ type: "text", text: "Give seconds or frames." }], isError: true };
          const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [];
          for (const f of list.map((n) => Math.min(n, last))) {
            const file = await frame(render.absPath, (f + 0.5) / fps, LOOK_WIDTH);
            content.push({ type: "text", text: `${render.id} frame ${f} (${(f / fps).toFixed(2)} s)` });
            content.push({ type: "image", data: (await fs.readFile(file)).toString("base64"), mimeType: "image/jpeg" });
          }
          return { content };
        },
      ),
      tool(
        "edits",
        "List the review marks of this project with their number (#ref), status, time and note. " +
          "Use it when the user refers to a mark by number that is not in the current message.",
        {
          status: z.enum(["open", "sent", "done", "all"]).optional().describe("default: all"),
        },
        async (args) => {
          const { items } = await readEdits(projectId);
          const list = items.filter((e) => !args.status || args.status === "all" || e.status === args.status);
          if (!list.length) return { content: [{ type: "text", text: "No marks." }] };
          const text = [...list]
            .sort((a, b) => a.ref - b.ref)
            .map((e) => {
              const when = e.end === undefined ? `${e.start.toFixed(2)} s` : `${e.start.toFixed(2)}-${e.end.toFixed(2)} s`;
              const done = e.status === "done" && e.doneNote ? ` (done: ${e.doneNote})` : "";
              return `#${e.ref} ${e.kind} ${e.status} ${when} on ${e.renderId ?? "?"}${done}${e.note ? `\n   ${e.note.replace(/\n/g, "\n   ")}` : ""}`;
            })
            .join("\n");
          return { content: [{ type: "text", text }] };
        },
      ),
      tool(
        "mark_edits_done",
        "Mark review marks as carried out, after the change is made (and rendered, when it changes the video). " +
          "Only mark what you actually did; leave the rest open and say why in your reply.",
        {
          refs: z.array(z.number().int().positive()).min(1).describe("mark numbers, e.g. [3, 5] for #3 and #5"),
          note: z.string().max(300).optional().describe("one short line on what was done"),
          render: z.string().optional().describe("id of the render that carries the change"),
        },
        async (args) => {
          const changed = await setEditStatus(projectId, args.refs, "done", { doneNote: args.note, doneIn: args.render });
          const missing = args.refs.filter((r) => !changed.some((e) => e.ref === r));
          const text = changed.length
            ? `Marked done: ${changed.map((e) => `#${e.ref}`).join(", ")}.${missing.length ? ` Not found: ${missing.map((r) => `#${r}`).join(", ")}.` : ""}`
            : "None of these marks exist.";
          return { content: [{ type: "text", text }], isError: !changed.length };
        },
      ),
      tool(
        "export",
        "Export a finished render for a platform (size, bitrate, loudness). Only when the user asks for an export. " +
          `Presets: vertical (Reels, TikTok, Shorts: ${PRESETS.vertical.frame!.join("x")}, ${PRESETS.vertical.lufs} LUFS), ` +
          `youtube (same size, ${PRESETS.youtube.lufs} LUFS), whatsapp (small file, ${PRESETS.whatsapp.lufs} LUFS).`,
        {
          preset: z.enum(["vertical", "youtube", "whatsapp"]),
          render: z.string().optional().describe("render id; the newest render when omitted"),
        },
        async (args) => {
          const job = await enqueueExport(projectId, { preset: args.preset, renderId: args.render, requestedBy: "agent" });
          const done = await waitForJob(job.id);
          const res = exportResult(job.id);
          if (done.status === "done" && res) {
            const mb = (res.sizeBytes / 1e6).toFixed(1);
            const lufs = res.lufsAfter === null ? "no sound" : `${res.lufsAfter} LUFS (was ${res.lufsBefore ?? "?"})`;
            return { content: [{ type: "text", text: `Exported exports/${res.file}: ${res.width}x${res.height}, ${mb} MB, ${lufs}.` }] };
          }
          const why = done.status === "canceled" ? "The export was canceled." : `Export failed: ${done.error ?? "unknown error"}`;
          return { content: [{ type: "text", text: `${why}\n${done.log.slice(-10).join("\n")}` }], isError: true };
        },
      ),
    ],
  });
}

// Tools that need a terminal session or a person at the prompt; the studio offers neither.
const NOT_IN_STUDIO = [
  "AskUserQuestion",
  "CronCreate",
  "CronDelete",
  "CronList",
  "DesignSync",
  "EnterPlanMode",
  "ExitPlanMode",
  "EnterWorktree",
  "ExitWorktree",
  "ListAgents",
  "Monitor",
  "ScheduleWakeup",
  "SendMessage",
  "TaskStop",
  "Workflow",
];

const MAX_LOOK = 8;
const LOOK_WIDTH = 640;

// The edit list with the marked frames as images, sent as one user message.
async function* withFrames(text: string, frames: BriefFrame[]): AsyncGenerator<SDKUserMessage> {
  const content: ContentBlockParam[] = [{ type: "text", text }];
  content.push({ type: "text", text: "Frames of the marked moments, as rendered (label before each image):" });
  for (const f of frames) {
    content.push({ type: "text", text: f.label });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.jpegBase64 } });
  }
  yield { type: "user", message: { role: "user", content }, parent_tool_use_id: null };
}

export type ReplyLang = "en" | "tr";
const LANG_NAME: Record<ReplyLang, string> = { en: "English", tr: "Turkish" };

function systemAppend(entry: RegistryEntry, engineLabel: string, lang: ReplyLang): string {
  return [
    "You are working inside Video Studio, a local editor where the user reviews renders frame by frame.",
    `The working directory is the folder of the video project "${entry.name}" (engine: ${engineLabel}).`,
    "The user may attach an edit list from the studio. Timecodes are HH:MM:SS:FF at the project frame rate;",
    "frame ranges are inclusive. Each item names the render it was placed on and the scene it falls in.",
    "Change the project source to carry out the request. When the change affects the picture or sound,",
    `render a new version with the ${STUDIO_RENDER_TOOL} tool. The studio names the file, shows progress to the`,
    "user and records the timeline of that render. Do not run render commands yourself (npx remotion render,",
    "npx hyperframes render, npm run render). Use quality \"draft\" only when the user asks for a quick look.",
    `After a render, check your work with ${STUDIO_TOOL("look")} at the moments the edits point at, and fix`,
    "what is still wrong before you reply.",
    `When an edit is carried out, record it with ${STUDIO_TOOL("mark_edits_done")} (its #number, one short note,`,
    "the render id). Marks named by number but not in the message can be read with " + `${STUDIO_TOOL("edits")}.`,
    `Export for a platform with ${STUDIO_TOOL("export")} only when the user asks for an export.`,
    "Never overwrite or delete existing renders. Only change files inside the project folder.",
    "Change files with the Edit and Write tools; shell commands that write files wait for the user's approval.",
    `Reply to the user in ${LANG_NAME[lang]}, briefly: what you changed, what you rendered, and anything you could not do.`,
  ].join("\n");
}

// ---------- permissions ----------

// Waits for the user to answer a permission item; a stop or an aborted tool call denies it.
function askUser(s: Session, tool: string, detail: string, rule: string, signal: AbortSignal): Promise<PermissionDecision> {
  const id = randomUUID();
  push(s, { id, kind: "permission", at: new Date().toISOString(), tool, detail, rule, status: "pending" });
  return new Promise((resolve) => {
    const done = (d: PermissionDecision) => {
      s.pending.delete(id);
      signal.removeEventListener("abort", onAbort);
      setPermission(s, id, d === "deny" ? "denied" : d === "always" ? "always" : "allowed");
      resolve(d);
    };
    const onAbort = () => done("deny");
    signal.addEventListener("abort", onAbort, { once: true });
    s.pending.set(id, done);
  });
}

function setPermission(s: Session, id: string, status: PermissionStatus): void {
  const item = s.chat.items.find((i) => i.id === id);
  if (item?.kind !== "permission") return;
  item.status = status;
  emit(s, { type: "permission", id, status });
  saveSoon(s);
}

export async function answerPermission(projectId: string, id: string, decision: PermissionDecision): Promise<boolean> {
  const s = await load(projectId);
  const resolve = s.pending.get(id);
  if (!resolve) return false;
  if (decision === "always") {
    const item = s.chat.items.find((i) => i.id === id);
    if (item?.kind !== "permission" || !item.rule) decision = "once";
  }
  resolve(decision);
  return true;
}

function denyPending(s: Session): void {
  for (const resolve of [...s.pending.values()]) resolve("deny");
}

// File edits stay inside the project folder. Bash runs freely only for read-only commands and
// engine checks; anything else asks the user (see permissions.ts). Studio tools are always allowed.
function permissions(s: Session, root: string): CanUseTool {
  const allow = (input: Record<string, unknown>) => ({ behavior: "allow" as const, updatedInput: input });
  return async (toolName, input, { signal }) => {
    const target = (input.file_path ?? input.notebook_path) as string | undefined;
    if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(toolName)) {
      if (target && isInside(root, path.resolve(root, target))) return allow(input);
      return { behavior: "deny", message: "Only files inside the project folder can be changed." };
    }
    if (toolName.startsWith(`mcp__${STUDIO_SERVER}__`)) return allow(input);
    if (toolName === "Bash") {
      const command = String(input.command ?? "");
      const verdict = checkCommand(command, root);
      if (verdict.safe || coveredByRules(command, root, await allowedRules(s.projectId))) return allow(input);
      const decision = await askUser(s, "Bash", command, verdict.rule, signal);
      if (decision === "deny") {
        return { behavior: "deny", message: "The user did not allow this command. Find another way or ask them." };
      }
      if (decision === "always" && verdict.rule) await addRule(s.projectId, verdict.rule);
      return allow(input);
    }
    return allow(input);
  };
}

function toolDetail(root: string, name: string, input: Record<string, unknown>): string {
  const rel = (p: unknown) => {
    if (typeof p !== "string") return "";
    const abs = path.resolve(root, p);
    return isInside(root, abs) ? toPosix(path.relative(root, abs)) : p;
  };
  switch (name) {
    case "Bash":
      return String(input.command ?? "").slice(0, 300);
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
      return rel(input.file_path);
    case "Glob":
    case "Grep":
      return String(input.pattern ?? "");
    case "WebFetch":
      return String(input.url ?? "");
    case "WebSearch":
      return String(input.query ?? "");
    case "TodoWrite":
      return "";
    case STUDIO_TOOL("render"):
      return [input.quality, input.composition].filter(Boolean).join(" · ");
    case STUDIO_TOOL("look"): {
      const n = (Array.isArray(input.seconds) ? input.seconds.length : 0) + (Array.isArray(input.frames) ? input.frames.length : 0);
      return [input.render, `${n}`].filter(Boolean).join(" · ");
    }
    case STUDIO_TOOL("mark_edits_done"):
      return Array.isArray(input.refs) ? input.refs.map((r) => `#${String(r)}`).join(" ") : "";
    case STUDIO_TOOL("export"):
      return [input.preset, input.render].filter(Boolean).join(" · ");
    case STUDIO_TOOL("edits"):
      return String(input.status ?? "");
    default:
      return JSON.stringify(input).slice(0, 200);
  }
}


// ---------- turns ----------

export async function send(
  projectId: string,
  text: string,
  brief?: string,
  lang: ReplyLang = "en",
  editRefs: number[] = [],
): Promise<void> {
  const conn = await connection();
  if (!conn) throw new AgentNotConfigured("no model provider is set up");
  const s = await load(projectId);
  if (s.busy) throw new AgentBusy("a turn is already running");
  s.busy = true;
  s.stopRequested = false;
  emit(s, { type: "running", running: true });
  try {
    const entry = await requireEntry(projectId);
    const before = await detail(projectId);
    const knownRenders = new Set(before.renders.map((r) => r.id));

    // Copy the sources before the agent can touch them.
    let snapshot: string | undefined;
    try {
      snapshot = (await takeSnapshot(projectId, entry.path)).id;
    } catch {
      // A failed copy must not block the turn; the item just has no restore point.
    }
    const frames = brief ? await briefFrames(entry, editRefs).catch(() => []) : [];
    if (brief && editRefs.length) await setEditStatus(projectId, editRefs, "sent").catch(() => undefined);
    push(s, {
      id: randomUUID(),
      kind: "user",
      at: new Date().toISOString(),
      text: text.trim(),
      brief,
      snapshot,
      frames: frames.length || undefined,
    });
    await saveNow(s);

    const promptText = brief ? `${brief.trim()}\n\n${text.trim()}`.trim() : text.trim();
    const q = query({
      prompt: frames.length ? withFrames(promptText, frames) : promptText,
      options: {
        cwd: entry.path,
        model: conn.model,
        resume: s.chat.sessionId ?? undefined,
        includePartialMessages: true,
        maxTurns: AGENT_MAX_TURNS,
        settingSources: ["user", "project", "local"],
        systemPrompt: { type: "preset", preset: "claude_code", append: systemAppend(entry, before.project.engineLabel, lang) },
        permissionMode: "default",
        canUseTool: permissions(s, entry.path),
        disallowedTools: NOT_IN_STUDIO,
        mcpServers: { [STUDIO_SERVER]: studioTools(projectId) },
        // The studio tools are few and used in most turns: load them up front instead of
        // behind a tool search.
        env: { ...conn.env, ENABLE_TOOL_SEARCH: "false" },
        stderr: (d) => process.stderr.write(`[agent ${projectId}] ${d}`),
      },
    });
    s.running = q;
    void run(s, q, entry.path, knownRenders);
  } catch (err) {
    s.busy = false;
    emit(s, { type: "running", running: false });
    throw err;
  }
}

async function run(s: Session, q: Query, root: string, knownRenders: Set<string>): Promise<void> {
  const started = Date.now();
  const toolItems = new Map<string, string>(); // tool_use id -> chat item id
  let current: Extract<ChatItem, { kind: "assistant" }> | null = null;
  let result: SDKMessage | null = null;
  let fatal = false;

  try {
    for await (const m of q) {
      if (m.type === "system" && m.subtype === "api_retry" && FATAL_ERRORS.has(m.error)) {
        fatal = true;
        push(s, { id: randomUUID(), kind: "error", at: new Date().toISOString(), message: m.error });
        await q.interrupt().catch(() => undefined);
      } else if (m.type === "system" && m.subtype === "init") {
        if (s.chat.sessionId !== m.session_id) {
          s.chat.sessionId = m.session_id;
          saveSoon(s);
        }
      } else if (m.type === "stream_event" && m.parent_tool_use_id === null) {
        const ev = m.event;
        if (ev.type === "content_block_start" && ev.content_block.type === "text") {
          current = { id: randomUUID(), kind: "assistant", at: new Date().toISOString(), text: "" };
          push(s, current);
        } else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta" && current) {
          current.text += ev.delta.text;
          emit(s, { type: "delta", id: current.id, text: ev.delta.text });
          saveSoon(s);
        } else if (ev.type === "content_block_stop") {
          current = null;
        }
      } else if (m.type === "assistant" && m.parent_tool_use_id === null) {
        for (const b of m.message.content) {
          if (b.type === "tool_use" && !toolItems.has(b.id)) {
            const item = push(s, {
              id: randomUUID(),
              kind: "tool",
              at: new Date().toISOString(),
              name: b.name,
              detail: toolDetail(root, b.name, (b.input ?? {}) as Record<string, unknown>),
            });
            toolItems.set(b.id, item.id);
          }
        }
      } else if (m.type === "user" && m.parent_tool_use_id === null && Array.isArray(m.message.content)) {
        for (const b of m.message.content) {
          if (b.type === "tool_result" && b.is_error) {
            const id = toolItems.get(b.tool_use_id);
            const item = s.chat.items.find((x) => x.id === id);
            if (item && item.kind === "tool") {
              item.error = true;
              emit(s, { type: "tool_error", id: item.id });
            }
          }
        }
      } else if (m.type === "result") {
        result = m;
      }
    }
  } catch (err) {
    // Stopping makes the SDK end with an error; that is not one for the user.
    if (!s.stopRequested && !fatal) push(s, { id: randomUUID(), kind: "error", at: new Date().toISOString(), message: errorText(err) });
  } finally {
    let newRenders: string[] = [];
    try {
      newRenders = (await detail(s.projectId)).renders.map((r) => r.id).filter((id) => !knownRenders.has(id));
    } catch {
      // project folder unreadable; report without renders
    }
    if (s.stopRequested) {
      push(s, {
        id: randomUUID(),
        kind: "result",
        at: new Date().toISOString(),
        ok: false,
        durationMs: Date.now() - started,
        turns: result && result.type === "result" ? (result.num_turns ?? 0) : 0,
        message: "stopped",
        newRenders,
      });
    } else if (result && result.type === "result") {
      const ok = result.subtype === "success" && !result.is_error;
      const u = result.usage;
      const item = push(s, {
        id: randomUUID(),
        kind: "result",
        at: new Date().toISOString(),
        ok,
        durationMs: result.duration_ms ?? Date.now() - started,
        turns: result.num_turns ?? 0,
        message: ok ? undefined : result.subtype,
        newRenders,
        costUsd: typeof result.total_cost_usd === "number" ? result.total_cost_usd : undefined,
        inputTokens: u
          ? (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
          : undefined,
        outputTokens: u?.output_tokens ?? undefined,
      });
      addUsage(s.usage, [item]);
      emit(s, { type: "usage", usage: { ...s.usage } });
    } else if (newRenders.length) {
      push(s, {
        id: randomUUID(),
        kind: "result",
        at: new Date().toISOString(),
        ok: false,
        durationMs: Date.now() - started,
        turns: 0,
        message: "stopped",
        newRenders,
      });
    }
    s.running = null;
    s.busy = false;
    emit(s, { type: "running", running: false });
    await saveNow(s).catch(() => undefined);
  }
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > 500 ? `${msg.slice(0, 500)}…` : msg;
}

export async function stop(projectId: string): Promise<boolean> {
  const s = await load(projectId);
  if (!s.running) return false;
  s.stopRequested = true;
  denyPending(s);
  // A render the agent started for this turn goes with it.
  for (const job of listJobs(projectId)) {
    if (job.requestedBy === "agent" && !job.finishedAt) cancelJob(job.id);
  }
  await s.running.interrupt().catch(() => undefined);
  return true;
}

// Starts a new conversation. The old display log is kept on disk as chat-<time>.json.
export async function reset(projectId: string): Promise<ChatState> {
  const s = await load(projectId);
  if (s.busy) throw new AgentBusy("a turn is running");
  await saveNow(s);
  if (s.chat.items.length) {
    const stamp = new Date().toISOString().replace(/[-:.]/g, "");
    await fs.copyFile(chatFile(projectId), path.join(path.dirname(chatFile(projectId)), `chat-${stamp}.json`));
  }
  s.chat = { sessionId: null, items: [] };
  await saveNow(s);
  const st = await state(s);
  emit(s, { type: "state", state: st });
  return st;
}

export function isRunning(projectId: string): boolean {
  return sessions.get(projectId)?.busy ?? false;
}

// Drops the in-memory session of a removed project, so no pending save writes its chat back.
export function forgetSession(projectId: string): void {
  const s = sessions.get(projectId);
  if (!s) return;
  if (s.saveTimer) clearTimeout(s.saveTimer);
  sessions.delete(projectId);
}

const TEST_TIMEOUT_MS = 45_000;

// One short request through a provider, to check the connection and measure it.
// error is "unreachable", "timeout" or the provider's own message.
export async function testProvider(providerId: string): Promise<ProviderTest> {
  const c = await connection(providerId);
  if (!c) return { ok: false, ms: 0, error: "provider not found" };
  const t0 = Date.now();
  // A dead address would otherwise sit in SDK retries for minutes.
  if (c.provider.kind === "compatible") {
    try {
      await fetch(c.provider.baseUrl, { signal: AbortSignal.timeout(5000) });
    } catch {
      return { ok: false, ms: Date.now() - t0, error: "unreachable" };
    }
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TEST_TIMEOUT_MS);
  try {
    let model: string | undefined;
    let error: string | undefined;
    const q = query({
      prompt: "Reply with the single word: ok",
      options: {
        model: c.model,
        maxTurns: 1,
        tools: [],
        settingSources: [],
        persistSession: false,
        abortController: abort,
        // One retry is enough to tell a working provider from a broken one.
        env: { ...c.env, CLAUDE_CODE_MAX_RETRIES: "1" },
      },
    });
    for await (const m of q) {
      if (m.type === "system" && m.subtype === "init") model = m.model;
      if (m.type === "system" && m.subtype === "api_retry" && FATAL_ERRORS.has(m.error)) {
        abort.abort();
        return { ok: false, ms: Date.now() - t0, model, error: m.error };
      }
      if (m.type === "assistant" && m.error) error = String(m.error);
      if (m.type === "result" && (m.subtype !== "success" || m.is_error)) {
        error ??= m.subtype === "success" ? m.result : m.subtype;
      }
    }
    return error ? { ok: false, ms: Date.now() - t0, model, error } : { ok: true, ms: Date.now() - t0, model };
  } catch (err) {
    return { ok: false, ms: Date.now() - t0, error: abort.signal.aborted ? "timeout" : errorText(err) };
  } finally {
    clearTimeout(timer);
  }
}

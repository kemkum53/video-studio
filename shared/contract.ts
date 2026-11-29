// Engine-neutral data contract between the studio server and the web UI.
// The UI only ever sees these shapes. Each engine adapter (HyperFrames, Remotion, ...)
// translates its own project layout into them, so the engine can be swapped
// without touching the front end.

export interface VideoFormat {
  width: number;
  height: number;
  fps: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  engine: string; // adapter id, e.g. "hyperframes"
  engineLabel: string;
  source: "linked" | "native"; // native = inside the studio projects folder
  path: string;
  format: VideoFormat | null;
  duration: number | null; // seconds, from the latest render
  renderCount: number;
  latestRenderId: string | null;
  updatedAt: string | null; // ISO time of the latest render
}

export type NewEngine = "remotion" | "hyperframes";
export type NewFormat = "portrait" | "landscape" | "square";

export interface Render {
  id: string; // stable within the project, e.g. "v11" or "v19-tr"
  label: string;
  kind: "version" | "draft" | "output";
  url: string; // streamable file URL (supports range requests)
  duration: number;
  format: VideoFormat;
  sizeBytes: number;
  createdAt: string;
}

export interface Scene {
  id: string;
  label: string;
  start: number; // seconds
  end: number;
  notes?: string;
  source: "manifest" | "detected";
}

export interface GainPoint {
  t: number; // seconds, relative to the clip start
  v: number; // linear gain
}

export type ClipKind = "audio" | "video" | "image" | "text";

export interface Clip {
  id: string;
  label: string;
  kind: ClipKind;
  start: number;
  end: number;
  src?: string; // project-relative path of the media, if any
  url?: string; // streamable URL of the media, if any
  mediaStart?: number; // offset into the source media
  volume?: number;
  gain?: GainPoint[];
  text?: string; // spoken or shown words, e.g. a voice-over line
  editable?: { text?: boolean }; // what the studio can change in the source directly
}

export type TrackKind = "video" | "image" | "voice" | "music" | "audio" | "caption";

export interface Track {
  id: string;
  label: string;
  kind: TrackKind;
  clips: Clip[];
}

export interface Marker {
  t: number;
  label: string;
  kind: "beat" | "cut" | "note";
}

export interface Timeline {
  projectId: string;
  duration: number;
  format: VideoFormat;
  scenes: Scene[];
  sceneSource: "manifest" | "detected" | "none";
  tracks: Track[];
  markers: Marker[];
}

export type AssetKind = "image" | "audio" | "video" | "font" | "other";

export interface Asset {
  path: string; // project-relative
  name: string;
  kind: AssetKind;
  url: string;
  sizeBytes: number;
}

export interface ProjectDetail {
  project: ProjectSummary;
  renders: Render[];
  assets: Asset[];
}

// ---------- edit notes ----------
// Review marks the user places on the timeline. They are stored by the studio
// (data/projects/<id>/edits.json), not in the project, and are handed to the
// agent as a structured edit list.

export type EditKind = "marker" | "cut" | "trim" | "note";

// open: not given to Claude yet. sent: in a message, not confirmed. done: carried out.
export type EditStatus = "open" | "sent" | "done";

export interface EditItem {
  id: string;
  ref: number; // short number shown as #ref; never reused within a project
  kind: EditKind;
  start: number; // seconds
  end?: number; // seconds, exclusive; set for "trim" and range notes
  note: string;
  renderId: string | null; // render the mark was placed on
  createdAt: string;
  updatedAt: string;
  status: EditStatus;
  statusAt: string; // when the status last changed; the later change wins when two writers meet
  doneNote?: string; // what Claude said it did
  doneIn?: string; // render id that carries the change
}

export interface EditList {
  items: EditItem[];
  nextRef: number; // number the next new mark gets
}

// ---------- agent chat ----------
// One Claude session per project. The studio keeps a display log of the chat in
// data/projects/<id>/chat.json; the agent's own transcript lives with the SDK.

export type ChatItem =
  | { id: string; kind: "user"; at: string; text: string; brief?: string; snapshot?: string; frames?: number }
  | { id: string; kind: "assistant"; at: string; text: string }
  | { id: string; kind: "tool"; at: string; name: string; detail: string; error?: boolean }
  | {
      // The agent wants to run something outside the safe list and waits for the user.
      id: string;
      kind: "permission";
      at: string;
      tool: string;
      detail: string; // the command
      rule: string; // what "always allow" would allow, e.g. "npm install"
      status: PermissionStatus;
    }
  | {
      id: string;
      kind: "result";
      at: string;
      ok: boolean;
      durationMs: number;
      turns: number;
      message?: string;
      newRenders?: string[]; // render ids that appeared during the turn
      costUsd?: number; // as reported by the SDK for the turn
      inputTokens?: number; // including cache reads and writes
      outputTokens?: number;
    }
  | { id: string; kind: "error"; at: string; message: string };

export interface ChatState {
  running: boolean;
  provider: { name: string; model: string } | null; // active provider, null when none is set up
  items: ChatItem[];
  usage: ProjectUsage;
}

// Totals over every conversation of a project, including archived ones.
export interface ProjectUsage {
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  turns: number;
}

// Server-sent events on /api/projects/:id/chat/stream.
export type PermissionStatus = "pending" | "allowed" | "always" | "denied";
export type PermissionDecision = "once" | "always" | "deny";

export type ChatEvent =
  | { type: "state"; state: ChatState }
  | { type: "item"; item: ChatItem }
  | { type: "delta"; id: string; text: string } // appended to an assistant item
  | { type: "tool_error"; id: string }
  | { type: "running"; running: boolean }
  | { type: "permission"; id: string; status: PermissionStatus }
  | { type: "usage"; usage: ProjectUsage }
  | { type: "edits"; items: EditItem[] }; // statuses changed on the server (sent, done)

export interface SnapshotInfo {
  id: string;
  at: string;
  files: number;
  bytes: number;
}

// ---------- settings ----------
// anthropic: Anthropic API key. compatible: any Anthropic-compatible endpoint
// (proxy, gateway) with a base URL and token. claude_login: the Claude Code
// login already on this machine.

export type ProviderKind = "anthropic" | "compatible" | "claude_login"; // claude_login: legacy, read-only

export interface ProviderView {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  configDir: string; // Claude config folder, empty = default
  model: string;
  secretSet: boolean;
  secretHint: string; // last characters of the secret, for recognising it
}

export interface ProviderInput {
  name: string;
  kind: ProviderKind;
  baseUrl?: string;
  secret?: string; // empty keeps the stored secret
  configDir?: string;
  model?: string;
}

export interface SettingsView {
  activeProvider: string | null;
  providers: ProviderView[];
}

export interface ProviderTest {
  ok: boolean;
  ms: number;
  model?: string;
  error?: string;
}

// ---------- render jobs ----------
// Renders run by the studio, one at a time, in a queue shared by all projects.

export type RenderQuality = "draft" | "final";
export type JobStatus = "queued" | "running" | "done" | "failed" | "canceled";

export interface CompositionInfo {
  id: string;
  still: boolean;
}

export interface RenderJob {
  id: string;
  projectId: string;
  projectName: string;
  kind: "render" | "export";
  quality: RenderQuality;
  composition: string | null;
  exportPreset: ExportPresetId | null; // set for exports
  sourceRender: string | null; // render an export is made from
  requestedBy: "user" | "agent";
  status: JobStatus;
  phase: "install" | "render" | "timeline" | "measure" | "encode" | null;
  progress: number; // 0..1 of the render step
  renderId: string | null; // set once the plan is made
  error: string | null;
  log: string[]; // last lines of output
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export type JobEvent = { type: "jobs"; jobs: RenderJob[] } | { type: "job"; job: RenderJob };

// ---------- exports ----------
// A finished render re-encoded for a platform: size, bitrate and loudness. Written to
// <project>/exports/, never over a render.

export type ExportPresetId = "vertical" | "youtube" | "whatsapp";

export interface ExportInfo {
  file: string; // file name inside exports/
  url: string;
  preset: ExportPresetId;
  renderId: string;
  sizeBytes: number;
  width: number;
  height: number;
  lufsBefore: number | null; // integrated loudness of the render
  lufsAfter: number | null; // of the export
  createdAt: string;
}

// One render with what led to it and what came out of it, for the version history.
export interface VersionInfo {
  renderId: string;
  prompt: string | null; // the chat message whose turn produced it
  promptAt: string | null;
  edits: number; // marks sent with that message
  marksOn: number; // marks placed while watching this render
  doneRefs: number[]; // marks Claude reported done in this render
  exports: ExportInfo[];
}

export interface Loudness {
  lufs: number | null; // null when the render has no sound
  truePeak: number | null;
}

// ---------- styles and blocks ----------
// A style is a finished project to start from: bundled with the studio (templates/styles)
// or added by the user (data/styles), from a folder, a GitHub address or one of their projects.

export interface StyleInfo {
  id: string;
  title: string;
  description: string;
  kind: string;
  engine: string; // "hyperframes" | "remotion"
  width: number | null;
  height: number | null;
  duration: number | null;
  scenes: string[];
  variables: string[];
  poster: string | null; // URL
  preview: string | null; // URL of a preview video, when the source offers one
  origin: "bundled" | "user";
  footage: boolean; // built around the user's own video (__VIDEO_SRC__ in the source)
  source: { name: string; url: string | null; license: string | null };
}

// A HyperFrames registry item that can be added to a project (`hyperframes add`).
export interface CatalogBlock {
  name: string;
  type: "block" | "component";
  title: string;
  description: string;
  tags: string[];
  width: number | null;
  height: number | null;
  duration: number | null;
  poster: string | null;
  video: string | null;
}

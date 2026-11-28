// Turns registry entries plus engine adapters into the engine-neutral contract.
import fs from "node:fs/promises";
import path from "node:path";
import type {
  Asset,
  AssetKind,
  Clip,
  ClipKind,
  ProjectDetail,
  ProjectSummary,
  Render,
  Scene,
  Timeline,
  Track,
  TrackKind,
  VideoFormat,
} from "../../shared/contract.js";
import { OVERRIDES_DIR } from "./config.js";
import { engineById } from "./engines/index.js";
import type { EngineAdapter, RenderFile } from "./engines/types.js";
import { isFile, toPosix } from "./fsutil.js";
import { detectCuts, probe } from "./media.js";
import { getEntry, type RegistryEntry } from "./registry.js";

export class NotFound extends Error {}

export function adapterFor(entry: RegistryEntry): EngineAdapter {
  const engine = engineById(entry.engine);
  if (!engine) throw new Error(`engine adapter missing: ${entry.engine}`);
  return engine;
}

export async function requireEntry(id: string): Promise<RegistryEntry> {
  const entry = await getEntry(id);
  if (!entry) throw new NotFound(`project not found: ${id}`);
  return entry;
}

function sortRenders(list: RenderFile[]): RenderFile[] {
  return [...list].sort((a, b) => b.order - a.order || b.createdAt.getTime() - a.createdAt.getTime());
}

export function fileUrl(projectId: string, relPath: string): string {
  return `/api/projects/${projectId}/file/${relPath.split("/").map(encodeURIComponent).join("/")}`;
}

function relativeTo(entry: RegistryEntry, abs: string): string {
  return path.relative(entry.path, abs).split(path.sep).join("/");
}

async function toRender(entry: RegistryEntry, r: RenderFile): Promise<Render> {
  const info = await probe(r.absPath);
  const st = await fs.stat(r.absPath);
  return {
    id: r.id,
    label: r.label,
    kind: r.kind,
    url: fileUrl(entry.id, relativeTo(entry, r.absPath)),
    duration: info.duration,
    format: info.format ?? { width: 1080, height: 1920, fps: 30 },
    sizeBytes: st.size,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function summary(entry: RegistryEntry): Promise<ProjectSummary> {
  const engine = adapterFor(entry);
  const renders = sortRenders(await engine.listRenders(entry.path));
  const latest = renders[0];
  let format: VideoFormat | null = null;
  let duration: number | null = null;
  if (latest) {
    try {
      const info = await probe(latest.absPath);
      format = info.format;
      duration = info.duration;
    } catch {
      // A broken render should not hide the project.
    }
  }
  return {
    id: entry.id,
    name: entry.name,
    engine: engine.id,
    engineLabel: engine.label,
    source: entry.source,
    path: entry.path,
    format,
    duration,
    renderCount: renders.length,
    latestRenderId: latest?.id ?? null,
    updatedAt: latest?.createdAt.toISOString() ?? null,
  };
}

export async function findRender(entry: RegistryEntry, renderId?: string): Promise<RenderFile | undefined> {
  const renders = sortRenders(await adapterFor(entry).listRenders(entry.path));
  return renderId ? renders.find((r) => r.id === renderId) : renders[0];
}

const KIND_BY_EXT: Record<string, AssetKind> = {
  ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image", ".gif": "image", ".svg": "image",
  ".mp3": "audio", ".wav": "audio", ".m4a": "audio", ".ogg": "audio", ".flac": "audio",
  ".mp4": "video", ".mov": "video", ".webm": "video",
  ".ttf": "font", ".otf": "font", ".woff": "font", ".woff2": "font",
};

export async function detail(id: string): Promise<ProjectDetail> {
  const entry = await requireEntry(id);
  const engine = adapterFor(entry);
  const renderFiles = sortRenders(await engine.listRenders(entry.path));
  const renders: Render[] = [];
  for (const r of renderFiles) {
    try {
      renders.push(await toRender(entry, r));
    } catch {
      // Skip unreadable renders.
    }
  }
  const assets: Asset[] = (await engine.listAssets(entry.path))
    .map((a) => {
      const ext = path.extname(a.relPath).toLowerCase();
      return {
        path: a.relPath,
        name: path.basename(a.relPath),
        kind: KIND_BY_EXT[ext] ?? "other",
        url: fileUrl(entry.id, a.relPath),
        sizeBytes: a.sizeBytes,
      } satisfies Asset;
    })
    .filter((a) => a.kind !== "other" || !a.name.endsWith(".json"));
  return { project: await summary(entry), renders, assets };
}

// ---------- scenes ----------

interface ManifestScene {
  id?: string;
  label?: string;
  start: number;
  end: number;
  notes?: string;
}

// Studio-side override first (lets us annotate imported projects without writing
// into them), then a scenes.json the project itself carries.
// A render sidecar sits between the two: it is more specific than the project file.
async function readScenesFile(file: string): Promise<ManifestScene[] | null> {
  if (!(await isFile(file))) return null;
  const raw = JSON.parse(await fs.readFile(file, "utf8")) as ManifestScene[] | { scenes: ManifestScene[] };
  return Array.isArray(raw) ? raw : raw.scenes;
}

async function readSceneManifest(entry: RegistryEntry, fromRender?: ManifestScene[]): Promise<Scene[] | null> {
  const list =
    (await readScenesFile(path.join(OVERRIDES_DIR, entry.id, "scenes.json"))) ??
    fromRender ??
    (await readScenesFile(path.join(entry.path, "scenes.json")));
  if (list) {
    return list.map((s, i) => ({
      id: s.id ?? `s${i + 1}`,
      label: s.label ?? "",
      start: Number(s.start),
      end: Number(s.end),
      notes: s.notes,
      source: "manifest" as const,
    }));
  }
  return null;
}

// ---------- render sidecar ----------

// A render may carry <name>.timeline.json next to it, written by the project at render
// time. It describes that exact render, so it wins over what the engine reads from
// the current source files.
interface Sidecar {
  scenes?: ManifestScene[];
  tracks?: Track[];
}

const TRACK_KINDS = new Set<TrackKind>(["video", "image", "voice", "music", "audio", "caption"]);
const CLIP_KINDS = new Set<ClipKind>(["audio", "video", "image", "text"]);

export async function readSidecar(renderPath: string): Promise<Sidecar | null> {
  const file = renderPath.replace(/(-share)?\.mp4$/i, ".timeline.json");
  if (file === renderPath || !(await isFile(file))) return null;
  let raw: Sidecar;
  try {
    raw = JSON.parse(await fs.readFile(file, "utf8")) as Sidecar;
  } catch {
    return null;
  }
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const tracks: Track[] = [];
  for (const [ti, t] of (Array.isArray(raw.tracks) ? raw.tracks : []).entries()) {
    if (!t || !TRACK_KINDS.has(t.kind) || !Array.isArray(t.clips)) continue;
    const clips: Clip[] = [];
    for (const [ci, c] of t.clips.entries()) {
      const start = num(c?.start);
      const end = num(c?.end);
      if (start === null || end === null || end < start || !CLIP_KINDS.has(c.kind)) continue;
      clips.push({
        id: String(c.id ?? `${ti}-${ci}`),
        label: String(c.label ?? ""),
        kind: c.kind,
        start,
        end,
        src: typeof c.src === "string" && !path.isAbsolute(c.src) && !c.src.includes("..") ? toPosix(c.src) : undefined,
        mediaStart: num(c.mediaStart) ?? undefined,
        volume: num(c.volume) ?? undefined,
        text: typeof c.text === "string" ? c.text : undefined,
      });
    }
    tracks.push({ id: String(t.id ?? `t${ti}`), label: String(t.label ?? ""), kind: t.kind, clips });
  }
  const scenes = Array.isArray(raw.scenes)
    ? raw.scenes.filter((s) => num(s?.start) !== null && num(s?.end) !== null && s.end > s.start)
    : undefined;
  return { tracks, scenes: scenes?.length ? scenes : undefined };
}

// Detected scenes shorter than this are merged into their neighbour.
const MIN_SCENE = 1.0;
// Frame-difference threshold; motion graphics with soft transitions need a low value.
const CUT_THRESHOLD = 0.1;

function scenesFromCuts(cuts: number[], duration: number): Scene[] {
  const bounds = [0];
  for (const c of cuts) {
    if (c - bounds[bounds.length - 1] >= MIN_SCENE && duration - c >= MIN_SCENE) bounds.push(c);
  }
  bounds.push(duration);
  const scenes: Scene[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    scenes.push({ id: `d${i + 1}`, label: "", start: bounds[i], end: bounds[i + 1], source: "detected" });
  }
  return scenes;
}

export async function timeline(id: string, renderId?: string): Promise<Timeline> {
  const entry = await requireEntry(id);
  const engine = adapterFor(entry);
  const data = await engine.readTimeline(entry.path);
  const render = await findRender(entry, renderId);
  const info = render ? await probe(render.absPath) : null;

  const format: VideoFormat = {
    width: info?.format?.width ?? data.format?.width ?? 1080,
    height: info?.format?.height ?? data.format?.height ?? 1920,
    fps: info?.format?.fps ?? data.format?.fps ?? 30,
  };
  const duration = info?.duration ?? data.duration ?? 0;

  const sidecar = render ? await readSidecar(render.absPath) : null;
  if (sidecar?.tracks?.length) {
    // The render's own tracks are shown; what can be edited comes from the source as it is now.
    const current = new Map(data.tracks.flatMap((t) => t.clips).map((c) => [c.id, c]));
    for (const clip of sidecar.tracks.flatMap((t) => t.clips)) {
      const now = current.get(clip.id);
      if (now?.editable) clip.editable = now.editable;
      if (clip.text === undefined && now?.text !== undefined) clip.text = now.text;
    }
    data.tracks = sidecar.tracks;
  }

  for (const track of data.tracks) {
    for (const clip of track.clips) {
      if (clip.src) clip.url = fileUrl(entry.id, clip.src);
    }
  }

  let scenes = await readSceneManifest(entry, sidecar?.scenes);
  let sceneSource: Timeline["sceneSource"] = scenes ? "manifest" : "none";
  if (!scenes && render) {
    scenes = scenesFromCuts(await detectCuts(render.absPath, CUT_THRESHOLD), duration);
    sceneSource = "detected";
  }

  return {
    projectId: entry.id,
    duration,
    format,
    scenes: scenes ?? [],
    sceneSource,
    tracks: data.tracks,
    markers: data.markers ?? [],
  };
}

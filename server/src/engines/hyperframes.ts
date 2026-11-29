// HyperFrames adapter. Reads the video_edit project layout:
//   <project>/hyperframes/index.html     composition (or index.html at the root)
//   <project>/renders/versions/vN-<sec>s[-tag].mp4 (+ -share.mp4 loudness copy)
//   <project>/renders/drafts/*.mp4
//   <project>/assets, <project>/hyperframes/assets
import fs from "node:fs/promises";
import path from "node:path";
import { parse, type HTMLElement } from "node-html-parser";
import type { Clip, ClipKind, GainPoint, Track, TrackKind } from "../../../shared/contract.js";
import { isDir, isFile, toPosix, walk } from "../fsutil.js";
import { listCompositions, planRender } from "./hyperframes-render.js";
import type { AssetFile, EngineAdapter, EngineTimeline, RenderFile } from "./types.js";

async function compositionDir(projectDir: string): Promise<string | null> {
  const nested = path.join(projectDir, "hyperframes");
  if (await isFile(path.join(nested, "index.html"))) return nested;
  const rootIndex = path.join(projectDir, "index.html");
  if (await isFile(rootIndex)) {
    const html = await fs.readFile(rootIndex, "utf8");
    if (html.includes("data-composition-id")) return projectDir;
  }
  return null;
}

const VERSION_RE = /^v(\d+)-(\d+(?:\.\d+)?)s(?:-([a-z]{2,8}))?\.mp4$/i;

async function listVersions(projectDir: string): Promise<RenderFile[]> {
  const dir = path.join(projectDir, "renders", "versions");
  if (!(await isDir(dir))) return [];
  const names = await fs.readdir(dir);
  const out: RenderFile[] = [];
  for (const name of names) {
    if (/-share\.mp4$/i.test(name)) continue; // loudness copy, picked up below
    const m = VERSION_RE.exec(name);
    if (!m) continue;
    const n = Number(m[1]);
    const tag = m[3]?.toLowerCase();
    const master = path.join(dir, name);
    const share = master.replace(/\.mp4$/i, "-share.mp4");
    const st = await fs.stat(master);
    out.push({
      id: tag ? `v${n}-${tag}` : `v${n}`,
      label: tag ? `v${n} ${tag.toUpperCase()}` : `v${n}`,
      kind: "version",
      // The share copy is loudness-normalised; that is what gets reviewed and posted.
      absPath: (await isFile(share)) ? share : master,
      createdAt: st.mtime,
      order: n * 100 + (tag ? 1 : 0),
    });
  }
  return out;
}

async function listDrafts(projectDir: string): Promise<RenderFile[]> {
  const dir = path.join(projectDir, "renders", "drafts");
  if (!(await isDir(dir))) return [];
  const out: RenderFile[] = [];
  for (const name of await fs.readdir(dir)) {
    if (!name.toLowerCase().endsWith(".mp4")) continue;
    const abs = path.join(dir, name);
    const st = await fs.stat(abs);
    // "v4-draft" is made after v3 and before v4; drafts without a number go last.
    const n = /^v(\d+)/i.exec(name)?.[1];
    out.push({
      id: `draft-${name.replace(/\.mp4$/i, "")}`,
      label: name.replace(/\.mp4$/i, ""),
      kind: "draft",
      absPath: abs,
      createdAt: st.mtime,
      order: n ? Number(n) * 100 - 1 : -1,
    });
  }
  return out;
}

function num(el: HTMLElement, attr: string): number | undefined {
  const raw = el.getAttribute(attr);
  if (raw === undefined || raw === "") return undefined;
  const v = Number(raw);
  return Number.isFinite(v) ? v : undefined;
}

function readGain(el: HTMLElement): GainPoint[] | undefined {
  const raw = el.getAttribute("data-automation");
  if (!raw) return undefined;
  try {
    const data = JSON.parse(raw) as { lanes?: Array<{ target?: string; points?: GainPoint[] }> };
    const lane = data.lanes?.find((l) => l.target === "volume");
    return lane?.points?.map((p) => ({ t: Number(p.t), v: Number(p.v) }));
  } catch {
    return undefined;
  }
}

function isLeaf(el: HTMLElement): boolean {
  return el.childNodes.every((n) => n.nodeType === 3);
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Replaces the text of one plain text element, leaving every other byte of the file as it was.
async function setClipText(projectDir: string, clipId: string, text: string): Promise<void> {
  const compDir = await compositionDir(projectDir);
  if (!compDir) throw new Error("no HyperFrames composition found");
  const file = path.join(compDir, "index.html");
  const src = await fs.readFile(file, "utf8");
  const matches = parse(src).querySelectorAll("[data-start]").filter((el) => el.id === clipId);
  if (matches.length !== 1) throw new Error(`clip "${clipId}" not found once in index.html`);
  const el = matches[0];
  if (!isLeaf(el)) throw new Error(`clip "${clipId}" contains other elements; its text cannot be edited directly`);
  const [r0, r1] = el.range;
  const outer = src.slice(r0, r1);
  const openEnd = outer.indexOf(">") + 1;
  const closeStart = outer.lastIndexOf("</");
  if (openEnd <= 0 || closeStart < openEnd) throw new Error(`clip "${clipId}" has no closing tag`);
  const next = src.slice(0, r0) + outer.slice(0, openEnd) + escapeHtml(text) + outer.slice(closeStart) + src.slice(r1);
  await fs.writeFile(file, next);
}

function clipKind(el: HTMLElement): ClipKind {
  switch (el.rawTagName?.toLowerCase()) {
    case "audio":
      return "audio";
    case "video":
      return "video";
    case "img":
      return "image";
    default:
      return "text";
  }
}

function trackKindFor(el: HTMLElement, kind: ClipKind): TrackKind {
  if (kind === "audio") {
    if (el.getAttribute("data-timeline-role") === "music") return "music";
    const id = (el.id ?? "").toLowerCase();
    const src = (el.getAttribute("src") ?? "").toLowerCase();
    if (id.startsWith("vo") || src.includes("/vo") || src.includes("vo-")) return "voice";
    return "audio";
  }
  if (kind === "video") return "video";
  if (kind === "image") return "image";
  return "caption";
}

async function readTimeline(projectDir: string): Promise<EngineTimeline> {
  const compDir = await compositionDir(projectDir);
  if (!compDir) return { tracks: [] };
  const doc = parse(await fs.readFile(path.join(compDir, "index.html"), "utf8"));
  const root = doc.querySelector("[data-composition-id]");
  const timed = doc.querySelectorAll("[data-start]").filter((el) => el !== root);

  const byTrack = new Map<string, Track>();
  let anon = 0;
  for (const el of timed) {
    const start = num(el, "data-start") ?? 0;
    const duration = num(el, "data-duration");
    const kind = clipKind(el);
    const tKind = trackKindFor(el, kind);
    const index = el.getAttribute("data-track-index");
    const key = index !== undefined ? `t${index}` : `${tKind}-${anon++}`;

    const rawSrc = el.getAttribute("src");
    const src = rawSrc && !/^[a-z]+:/i.test(rawSrc) ? toPosix(path.relative(projectDir, path.join(compDir, rawSrc))) : undefined;

    const clip: Clip = {
      id: el.id || `${key}-${start}`,
      label: el.id || el.rawTagName,
      kind,
      start,
      end: start + (duration ?? 0),
      src,
      mediaStart: num(el, "data-media-start"),
      volume: num(el, "data-volume"),
      gain: readGain(el),
    };
    // Plain text elements (no child elements) can be edited from the studio.
    if (kind === "text" && isLeaf(el)) {
      clip.text = el.text.trim();
      if (el.id) clip.editable = { text: true };
    }

    let track = byTrack.get(key);
    if (!track) {
      track = { id: key, label: "", kind: tKind, clips: [] };
      byTrack.set(key, track);
    }
    track.clips.push(clip);
  }

  const order: TrackKind[] = ["video", "image", "caption", "voice", "music", "audio"];
  const tracks = [...byTrack.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));

  return {
    format: root
      ? { width: num(root, "data-width"), height: num(root, "data-height") }
      : undefined,
    duration: root ? num(root, "data-duration") : undefined,
    tracks,
  };
}

async function listAssets(projectDir: string): Promise<AssetFile[]> {
  const compDir = await compositionDir(projectDir);
  const roots = [path.join(projectDir, "assets")];
  if (compDir && compDir !== projectDir) roots.push(path.join(compDir, "assets"));
  const seen = new Set<string>();
  const out: AssetFile[] = [];
  for (const r of roots) {
    if (!(await isDir(r))) continue;
    for (const abs of await walk(r, 400)) {
      const rel = toPosix(path.relative(projectDir, abs));
      if (seen.has(rel)) continue;
      seen.add(rel);
      const st = await fs.stat(abs);
      out.push({ relPath: rel, absPath: abs, sizeBytes: st.size });
    }
  }
  return out;
}

export const hyperframes: EngineAdapter = {
  id: "hyperframes",
  label: "HyperFrames",
  assetDir: "assets",
  async detect(projectDir) {
    return (await compositionDir(projectDir)) !== null;
  },
  async listRenders(projectDir) {
    return [...(await listVersions(projectDir)), ...(await listDrafts(projectDir))];
  },
  readTimeline,
  listAssets,
  setClipText,
  listCompositions,
  async planRender(projectDir, opts) {
    const compDir = await compositionDir(projectDir);
    if (!compDir) throw new Error("no HyperFrames composition (index.html) found");
    const { duration } = await readTimeline(projectDir);
    return planRender(projectDir, compDir, duration, opts);
  },
};

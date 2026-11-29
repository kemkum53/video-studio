// Styles: finished projects to start a new one from.
//   bundled: templates/styles/<id> (scripts/vendor-styles.mjs), read-only
//   user:    data/styles/<id>, added from a folder, a GitHub address or a project
// A style folder holds the project files, style.json and, when there is one, poster.jpg.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { StyleInfo } from "../../shared/contract.js";
import { DATA_DIR, FFMPEG, HYPERFRAMES_VERSION, TEMPLATES_DIR } from "./config.js";
import { detectEngine } from "./engines/index.js";
import { isDir, isFile, isInside } from "./fsutil.js";
import { frame, probe } from "./media.js";
import { run } from "./proc.js";
import { findRender, requireEntry } from "./projects.js";
import { slug } from "./registry.js";

const BUNDLED_DIR = path.join(TEMPLATES_DIR, "styles");
const USER_DIR = path.join(DATA_DIR, "styles");

export class StyleError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "invalid" | "no_projects" | "download_failed" | "read_only",
  ) {
    super(message);
  }
}

interface StoredStyle {
  id: string;
  title: string;
  description?: string;
  kind?: string;
  engine: string;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  scenes?: string[];
  variables?: string[];
  preview?: string | null;
  footage?: boolean;
  source?: { name?: string; url?: string | null; license?: string | null; remadeFrom?: string | null };
}

// Folders and files that never belong to a style or come over from one.
const NEVER = new Set(["node_modules", ".git", ".hyperframes", "renders", "exports", "out", ".DS_Store"]);
const STYLE_FILES = new Set(["style.json", "poster.jpg"]);

async function readStyle(dir: string, origin: StyleInfo["origin"]): Promise<StyleInfo | null> {
  let s: StoredStyle;
  try {
    s = JSON.parse(await fs.readFile(path.join(dir, "style.json"), "utf8")) as StoredStyle;
  } catch {
    return null;
  }
  const id = path.basename(dir);
  return {
    id,
    title: s.title || id,
    description: s.description ?? "",
    kind: s.kind ?? "",
    engine: s.engine,
    width: s.width ?? null,
    height: s.height ?? null,
    duration: s.duration ?? null,
    scenes: s.scenes ?? [],
    variables: s.variables ?? [],
    poster: (await isFile(path.join(dir, "poster.jpg"))) ? `/api/styles/${encodeURIComponent(id)}/poster.jpg` : null,
    preview: s.preview ?? null,
    origin,
    footage: s.footage ?? false,
    source: { name: s.source?.name ?? "", url: s.source?.url ?? null, license: s.source?.license ?? null },
  };
}

async function readAll(root: string, origin: StyleInfo["origin"]): Promise<StyleInfo[]> {
  let names: string[];
  try {
    names = (await fs.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name);
  } catch {
    return [];
  }
  const out = await Promise.all(names.map((n) => readStyle(path.join(root, n), origin)));
  return out.filter((s): s is StyleInfo => s !== null);
}

// The user's own styles first, newest first; then the bundled ones.
export async function listStyles(): Promise<StyleInfo[]> {
  const user = await readAll(USER_DIR, "user");
  const stamps = new Map(await Promise.all(user.map(async (s) => [s.id, (await fs.stat(path.join(USER_DIR, s.id))).mtimeMs] as const)));
  user.sort((a, b) => (stamps.get(b.id) ?? 0) - (stamps.get(a.id) ?? 0));
  const bundled = (await readAll(BUNDLED_DIR, "bundled")).sort((a, b) => a.title.localeCompare(b.title));
  return [...user, ...bundled];
}

export async function getStyle(id: string): Promise<{ info: StyleInfo; dir: string }> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new StyleError(`unknown style: ${id}`, "not_found");
  for (const [root, origin] of [
    [USER_DIR, "user"],
    [BUNDLED_DIR, "bundled"],
  ] as const) {
    const dir = path.join(root, id);
    const info = await readStyle(dir, origin);
    if (info) return { info, dir };
  }
  throw new StyleError(`unknown style: ${id}`, "not_found");
}

export async function posterFile(id: string): Promise<string | null> {
  const { dir } = await getStyle(id);
  const file = path.join(dir, "poster.jpg");
  return (await isFile(file)) ? file : null;
}

async function copyTree(src: string, dest: string, skip: (name: string, rel: string) => boolean): Promise<void> {
  await fs.cp(src, dest, {
    recursive: true,
    filter: (p) => {
      const rel = path.relative(src, p);
      if (!rel) return true;
      const name = path.basename(p);
      return !NEVER.has(name) && !skip(name, rel);
    },
  });
}

// ---------- applying a style to a new project ----------

// HyperFrames projects get package.json, meta.json and the engine guide from `hyperframes init`.
const KEEP_FROM_INIT = new Set(["package.json", "package-lock.json", "meta.json", "CLAUDE.md", "AGENTS.md", "template.json", "README.md"]);

export async function applyStyle(id: string, projectDir: string, size: { width: number; height: number } | null): Promise<StyleInfo> {
  const { info, dir } = await getStyle(id);
  const top = (rel: string) => !rel.includes(path.sep);
  await copyTree(dir, projectDir, (name, rel) => (top(rel) && STYLE_FILES.has(name)) || (info.engine === "hyperframes" && top(rel) && KEEP_FROM_INIT.has(name)));
  await fs.writeFile(path.join(projectDir, "STYLE.md"), styleNotes(info, size));
  return info;
}

function styleNotes(s: StyleInfo, size: { width: number; height: number } | null): string {
  const made = s.width && s.height ? `${s.width}x${s.height}` : "its own size";
  const lines = [
    `# Style: ${s.title}`,
    "",
    `This project started from the style "${s.title}"${s.source.name ? ` (${s.source.name}${s.source.license ? `, ${s.source.license}` : ""})` : ""}.`,
    s.description ? `\n${s.description}` : "",
    "",
    `Made for ${made}${s.duration ? `, ${s.duration} s` : ""}.`,
  ];
  if (size && s.width && s.height && (size.width !== s.width || size.height !== s.height)) {
    lines.push(
      `This project is ${size.width}x${size.height}. Lay every scene out again for that size: change the`,
      "composition size, then place type, screens and images so they read well in it; do not only scale.",
    );
  }
  if (s.footage) {
    lines.push(
      "",
      "This style is built around the user's own video. When the studio was given one, it is in assets/ and",
      "already set as the <video> source with its length; otherwise put it there and replace __VIDEO_SRC__ and",
      "__VIDEO_DURATION__ in every .html file. The captions hold a demo transcript (TRANSCRIPT in",
      "compositions/captions.html): replace it with the words of the user's video. `npx hyperframes transcribe",
      "assets/<video> --json` gives word timings; it downloads a speech model on first use, so ask the user first.",
    );
  }
  if (s.scenes.length) lines.push("", "Scenes as made:", ...s.scenes.map((x) => `- ${x}`));
  if (s.variables.length) {
    lines.push("", `Variables (copy and colours; their defaults are in the source): ${s.variables.join(", ")}`);
  }
  lines.push(
    "",
    "Keep the look and the motion of the style. Replace the demo brand, copy, screens and images",
    "with the user's own, and change scenes that do not fit what the user's video is about.",
    "",
  );
  return lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}

// ---------- footage ----------

const FOOTAGE_SRC = "__VIDEO_SRC__";
const FOOTAGE_DURATION = "__VIDEO_DURATION__";

async function htmlFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (NEVER.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await htmlFiles(p)));
    else if (e.name.endsWith(".html")) out.push(p);
  }
  return out;
}

async function usesFootage(dir: string): Promise<boolean> {
  for (const f of await htmlFiles(dir)) if ((await fs.readFile(f, "utf8")).includes(FOOTAGE_SRC)) return true;
  return false;
}

// Sets the user's video (project-relative path) where a footage style expects it, with its length.
export async function fillFootage(projectDir: string, videoRel: string): Promise<{ files: number; duration: number }> {
  const abs = path.resolve(projectDir, videoRel);
  if (!abs.startsWith(path.resolve(projectDir) + path.sep) || !(await isFile(abs))) {
    throw new StyleError(`no video at ${videoRel}`, "not_found");
  }
  const info = await probe(abs);
  if (!info.duration) throw new StyleError(`${videoRel} has no length; is it a video?`, "invalid");
  const duration = Math.round(info.duration * 1000) / 1000;
  const src = videoRel.split(path.sep).join("/");
  let files = 0;
  for (const f of await htmlFiles(projectDir)) {
    const text = await fs.readFile(f, "utf8");
    if (!text.includes(FOOTAGE_SRC) && !text.includes(FOOTAGE_DURATION)) continue;
    await fs.writeFile(f, text.split(FOOTAGE_SRC).join(src).split(FOOTAGE_DURATION).join(String(duration)));
    files++;
  }
  if (!files) throw new StyleError("this project has no place for footage", "invalid");
  return { files, duration };
}

// ---------- adding styles ----------

async function freeStyleId(name: string): Promise<string> {
  await fs.mkdir(USER_DIR, { recursive: true });
  const full = `u-${slug(name)}`;
  const base = full.length <= 40 ? full : full.slice(0, 40).replace(/-[^-]*$/, "");
  for (let i = 1; ; i++) {
    const id = i === 1 ? base : `${base}-${i}`;
    if (!(await isDir(path.join(USER_DIR, id))) && !(await isDir(path.join(BUNDLED_DIR, id)))) return id;
  }
}

// Size and length of a HyperFrames composition, from its root element.
async function hyperframesMeta(dir: string): Promise<{ width: number | null; height: number | null; duration: number | null }> {
  try {
    const html = await fs.readFile(path.join(dir, "index.html"), "utf8");
    const num = (attr: string) => {
      const m = new RegExp(`data-${attr}="([\\d.]+)"`).exec(html);
      return m ? Number(m[1]) : null;
    };
    return { width: num("width"), height: num("height"), duration: num("duration") };
  } catch {
    return { width: null, height: null, duration: null };
  }
}

async function licenseOf(dir: string): Promise<string | null> {
  for (const f of ["LICENSE", "LICENSE.md", "LICENSE.txt", "license"]) {
    try {
      const first = (await fs.readFile(path.join(dir, f), "utf8")).split("\n").find((l) => l.trim()) ?? "";
      if (/MIT/.test(first)) return "MIT";
      if (/Apache/i.test(first)) return "Apache-2.0";
      return first.trim().slice(0, 60);
    } catch {
      // try the next name
    }
  }
  return null;
}

// Engine projects at the top or up to two folders down.
// Projects below the folder come first: a repository can be a project and hold its examples.
async function findProjects(root: string): Promise<string[]> {
  const found: string[] = [];
  const visit = async (dir: string, depth: number) => {
    if (depth > 2 || found.length >= 60) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || NEVER.has(e.name) || e.name.startsWith(".")) continue;
      const sub = path.join(dir, e.name);
      if (await detectEngine(sub)) found.push(sub);
      else await visit(sub, depth + 1);
    }
  };
  await visit(root, 1);
  if (!found.length && (await detectEngine(root))) return [root];
  return found.sort();
}

interface Origin {
  name: string;
  url: string | null;
  license: string | null;
  rootTitle?: string; // for a style made from the downloaded folder itself
}

async function addOne(dir: string, origin: Origin, title?: string, fallback?: string): Promise<StyleInfo> {
  const engine = await detectEngine(dir);
  if (!engine) throw new StyleError(`no HyperFrames or Remotion project in ${dir}`, "no_projects");
  // A style.json or template.json in the folder describes it (template.json: opus-5-5-video-templates).
  let given: Partial<StoredStyle> & { size?: string; category?: string } = {};
  for (const f of ["style.json", "template.json"]) {
    try {
      given = JSON.parse(await fs.readFile(path.join(dir, f), "utf8"));
      break;
    } catch {
      // not there
    }
  }
  const name = title || given.title || fallback || path.basename(dir);
  const id = await freeStyleId(name);
  const dest = path.join(USER_DIR, id);
  await copyTree(dir, dest, (n, rel) => !rel.includes(path.sep) && n === "style.json");
  const meta = engine.id === "hyperframes" ? await hyperframesMeta(dest) : { width: null, height: null, duration: null };
  const footage = engine.id === "hyperframes" && (await usesFootage(dest));
  // "1920x1080", sometimes followed by a note.
  const [, w, h] = (/(\d+)\s*[x×]\s*(\d+)/.exec(String(given.size ?? "")) ?? []).map(Number);
  const stored: StoredStyle = {
    id,
    title: name.replace(/\s+\u2014\s+/g, ": "),
    description: given.description ?? "",
    kind: given.kind ?? given.category ?? "",
    engine: engine.id,
    width: given.width ?? w ?? meta.width,
    height: given.height ?? h ?? meta.height,
    duration: given.duration ?? meta.duration,
    scenes: given.scenes ?? [],
    variables: given.variables ?? [],
    preview: given.preview ?? null,
    footage,
    source: { name: origin.name, url: origin.url, license: (await licenseOf(dir)) ?? origin.license },
  };
  await fs.writeFile(path.join(dest, "style.json"), JSON.stringify(stored, null, 2));
  if (engine.id === "hyperframes") queuePoster(id, stored.duration);
  return (await readStyle(dest, "user"))!;
}

// github.com/<owner>/<repo>[/tree/<ref>[/<path>]]
function parseGitHub(url: string): { owner: string; repo: string; ref: string; sub: string } | null {
  const m = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/]+)(?:\/(.*))?)?\/?$/.exec(url.trim());
  return m ? { owner: m[1], repo: m[2], ref: m[3] ?? "HEAD", sub: m[4] ?? "" } : null;
}

const MAX_DOWNLOAD = 300 * 1024 * 1024;

type GitHubRef = NonNullable<ReturnType<typeof parseGitHub>>;

// The files under one folder of a repository; null when the API does not give the whole tree.
async function fetchFolder(gh: GitHubRef, dest: string): Promise<boolean> {
  const api = await fetch(`https://api.github.com/repos/${gh.owner}/${gh.repo}/git/trees/${gh.ref}?recursive=1`, {
    headers: { accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!api?.ok) return false;
  const tree = (await api.json()) as { truncated?: boolean; tree?: { path: string; type: string; size?: number }[] };
  if (tree.truncated || !tree.tree) return false;
  const prefix = gh.sub.replace(/\/$/, "") + "/";
  const files = tree.tree.filter((t) => t.type === "blob" && t.path.startsWith(prefix));
  if (!files.length) throw new StyleError(`no folder ${gh.sub} in ${gh.owner}/${gh.repo}`, "not_found");
  if (files.reduce((n, t) => n + (t.size ?? 0), 0) > MAX_DOWNLOAD) throw new StyleError("the folder is larger than 300 MB", "download_failed");
  const queue = [...files];
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      const res = await fetch(`https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.ref}/${t.path.split("/").map(encodeURIComponent).join("/")}`);
      if (!res.ok) throw new StyleError(`GitHub answered ${res.status} for ${t.path}`, "download_failed");
      const out = path.join(dest, ...t.path.split("/"));
      await fs.mkdir(path.dirname(out), { recursive: true });
      await fs.writeFile(out, Buffer.from(await res.arrayBuffer()));
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  // The repository's licence, next to the folder.
  for (const name of ["LICENSE", "LICENSE.md", "LICENSE.txt"]) {
    const res = await fetch(`https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.ref}/${name}`).catch(() => null);
    if (res?.ok) {
      await fs.writeFile(path.join(dest, name), Buffer.from(await res.arrayBuffer()));
      break;
    }
  }
  return true;
}

async function downloadGitHub(url: string): Promise<{ root: string; repoRoot: string; cleanup: () => Promise<void>; origin: Origin }> {
  const gh = parseGitHub(url);
  if (!gh) throw new StyleError("give a github.com address of a repository or a folder in it", "invalid");
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "video-studio-style-"));
  const cleanup = () => fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const origin = (repoRoot: string, license: string | null): Origin => ({
    name: `${gh.owner}/${gh.repo}`,
    url,
    license,
    rootTitle: gh.sub ? path.basename(gh.sub) : gh.repo,
  });
  try {
    if (gh.sub) {
      const repoRoot = path.join(tmp, gh.repo);
      if (await fetchFolder(gh, repoRoot)) {
        const root = path.join(repoRoot, ...gh.sub.split("/").filter(Boolean));
        return { root, repoRoot, cleanup, origin: origin(repoRoot, await licenseOf(repoRoot)) };
      }
      await fs.rm(repoRoot, { recursive: true, force: true });
    }
    const res = await fetch(`https://codeload.github.com/${gh.owner}/${gh.repo}/tar.gz/${gh.ref}`);
    if (!res.ok) throw new StyleError(`GitHub answered ${res.status} for ${gh.owner}/${gh.repo}`, "download_failed");
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_DOWNLOAD) throw new StyleError("the repository is larger than 300 MB", "download_failed");
    await fs.writeFile(path.join(tmp, "repo.tgz"), body);
    // Relative names: GNU tar reads "C:\..." as a remote host.
    const out = await run("tar", ["-xzf", "repo.tgz"], { cwd: tmp, timeoutMs: 5 * 60_000 });
    if (out.code !== 0) throw new StyleError(`could not unpack the download: ${out.tail.slice(-200)}`, "download_failed");
    const top = (await fs.readdir(tmp, { withFileTypes: true })).find((d) => d.isDirectory());
    if (!top) throw new StyleError("the download was empty", "download_failed");
    const repoRoot = path.join(tmp, top.name);
    const root = path.resolve(repoRoot, gh.sub);
    if (!root.startsWith(repoRoot) || !(await isDir(root))) throw new StyleError(`no folder ${gh.sub} in ${gh.owner}/${gh.repo}`, "not_found");
    return { root, repoRoot, cleanup, origin: origin(repoRoot, await licenseOf(repoRoot)) };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

// ---------- folders sent from the browser ----------
// The browser sends the files of a chosen folder one by one into a staging folder, then asks
// for the import. Staging folders left behind (a closed tab) go after an hour.

const UPLOADS_DIR = path.join(os.tmpdir(), "video-studio-uploads");
const UPLOAD_TTL_MS = 60 * 60 * 1000;
const MAX_UPLOAD_FILES = 3000;
const uploads = new Map<string, { dir: string; files: number; at: number }>();

async function dropStale(): Promise<void> {
  for (const [token, u] of uploads) {
    if (Date.now() - u.at > UPLOAD_TTL_MS) {
      uploads.delete(token);
      await fs.rm(u.dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export async function startUpload(): Promise<string> {
  await dropStale();
  const token = randomUUID();
  const dir = path.join(UPLOADS_DIR, token);
  await fs.mkdir(dir, { recursive: true });
  uploads.set(token, { dir, files: 0, at: Date.now() });
  return token;
}

// Where one file of an upload goes; relative paths only, never outside the staging folder.
export async function uploadTarget(token: string, rel: string): Promise<string> {
  const u = uploads.get(token);
  if (!u) throw new StyleError("unknown upload", "not_found");
  const parts = rel.split(/[\\/]/).filter(Boolean);
  if (!parts.length || parts.some((p) => p === ".." || p === "." || NEVER.has(p))) throw new StyleError(`unusable path: ${rel}`, "invalid");
  if (++u.files > MAX_UPLOAD_FILES) throw new StyleError(`more than ${MAX_UPLOAD_FILES} files`, "invalid");
  u.at = Date.now();
  const out = path.join(u.dir, ...parts);
  if (!isInside(u.dir, out)) throw new StyleError(`unusable path: ${rel}`, "invalid");
  await fs.mkdir(path.dirname(out), { recursive: true });
  return out;
}

export async function finishUpload(token: string): Promise<StyleInfo[]> {
  const u = uploads.get(token);
  if (!u) throw new StyleError("unknown upload", "not_found");
  uploads.delete(token);
  try {
    // The browser sends paths below the chosen folder's own name: import that folder.
    const top = (await fs.readdir(u.dir, { withFileTypes: true })).filter((d) => d.isDirectory());
    const root = top.length === 1 ? path.join(u.dir, top[0].name) : u.dir;
    return await addAll(root, { name: path.basename(root), url: null, license: null });
  } finally {
    await fs.rm(u.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
}

// A folder or GitHub address with one project, or several (every one becomes a style).
export async function importStyles(input: { path?: string; url?: string; title?: string }): Promise<StyleInfo[]> {
  if (input.url) {
    const dl = await downloadGitHub(input.url);
    try {
      return await addAll(dl.root, dl.origin, input.title);
    } finally {
      await dl.cleanup();
    }
  }
  if (!input.path) throw new StyleError("give a folder or a GitHub address", "invalid");
  const root = path.resolve(input.path);
  if (!(await isDir(root))) throw new StyleError(`folder not found: ${root}`, "not_found");
  return addAll(root, { name: path.basename(root), url: null, license: null }, input.title);
}

async function addAll(root: string, origin: Origin, title?: string): Promise<StyleInfo[]> {
  const dirs = await findProjects(root);
  if (!dirs.length) throw new StyleError("no HyperFrames or Remotion project found there", "no_projects");
  const out: StyleInfo[] = [];
  for (const d of dirs) out.push(await addOne(d, origin, dirs.length === 1 ? title : undefined, d === root ? origin.rootTitle : undefined));
  return out;
}

// The source of a project as a style, with a frame of its newest render as the poster.
export async function saveProjectAsStyle(projectId: string, title: string): Promise<StyleInfo> {
  const entry = await requireEntry(projectId);
  const name = title.trim() || entry.name;
  if (name.length > 80) throw new StyleError("name must be 1-80 characters", "invalid");
  const id = await freeStyleId(name);
  const dest = path.join(USER_DIR, id);
  await copyTree(entry.path, dest, (n, rel) => !rel.includes(path.sep) && (STYLE_FILES.has(n) || n === "STYLE.md"));
  const render = await findRender(entry);
  let size = { width: null as number | null, height: null as number | null, duration: null as number | null };
  if (render) {
    const info = await probe(render.absPath);
    size = { width: info.format?.width ?? null, height: info.format?.height ?? null, duration: Math.round(info.duration * 10) / 10 };
    const jpg = await frame(render.absPath, info.duration * 0.6, 480);
    await fs.copyFile(jpg, path.join(dest, "poster.jpg"));
  } else if (entry.engine === "hyperframes") {
    size = await hyperframesMeta(dest);
  }
  const stored: StoredStyle = {
    id,
    title: name,
    engine: entry.engine,
    ...size,
    source: { name: entry.name, url: null, license: null },
  };
  await fs.writeFile(path.join(dest, "style.json"), JSON.stringify(stored, null, 2));
  if (!render && entry.engine === "hyperframes") queuePoster(id, size.duration);
  return (await readStyle(dest, "user"))!;
}

export async function deleteStyle(id: string): Promise<void> {
  const { info, dir } = await getStyle(id);
  if (info.origin !== "user") throw new StyleError("bundled styles cannot be deleted", "read_only");
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

// ---------- posters for added HyperFrames styles ----------
// One snapshot at a time, in the background; the card shows its title until it is there.

let posterChain: Promise<void> = Promise.resolve();

function queuePoster(id: string, duration: number | null | undefined): void {
  // Tests turn it off: a snapshot starts the HyperFrames CLI and a browser.
  if (process.env.STUDIO_STYLE_POSTERS === "0") return;
  posterChain = posterChain.then(() => makePoster(id, duration ?? 10)).catch(() => undefined);
}

export function postersDone(): Promise<void> {
  return posterChain;
}

async function makePoster(id: string, duration: number): Promise<void> {
  const dir = path.join(USER_DIR, id);
  let png: string | null = null;
  const at = Math.max(0.5, duration * 0.6).toFixed(2);
  await run("npx", ["--yes", `hyperframes@${HYPERFRAMES_VERSION}`, "snapshot", ".", "--at", at, "--no-end"], {
    cwd: dir,
    env: { ...process.env, HYPERFRAMES_SKIP_SKILLS: "1" },
    timeoutMs: 3 * 60_000,
    onLine: (line) => {
      const m = /(\S+frame-00-at-[\d.]+s\.png)/.exec(line);
      if (m) png = path.isAbsolute(m[1]) ? m[1] : path.join(dir, m[1]);
    },
  });
  if (png && (await isFile(png))) {
    const style = await readStyle(dir, "user");
    const scale = (style?.width ?? 1920) >= (style?.height ?? 1080) ? "480:-2" : "-2:480";
    await run(FFMPEG, ["-v", "error", "-y", "-i", png, "-vf", `scale=${scale}`, "-q:v", "4", "poster.jpg"], { cwd: dir });
  }
  await fs.rm(path.join(dir, ".hyperframes"), { recursive: true, force: true }).catch(() => undefined);
}

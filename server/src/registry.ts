// The studio's list of known projects.
//   native: every folder inside PROJECTS_DIR, found by scanning (created or copied in by the studio)
//   linked: a folder elsewhere on disk, read in place; listed in data/registry.json
// Studio data about a project (edits, chat, caches) lives in data/, never inside the project.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DATA_DIR, OVERRIDES_DIR, PROJECTS_DIR, REGISTRY_FILE, SNAPSHOTS_DIR } from "./config.js";
import { detectEngine } from "./engines/index.js";
import { isDir } from "./fsutil.js";

export interface RegistryEntry {
  id: string;
  name: string;
  path: string;
  engine: string;
  source: "linked" | "native";
  addedAt: string;
}

interface StoredEntry extends Omit<RegistryEntry, "source"> {
  source: string; // "imported" in older files means linked
}

async function loadLinked(): Promise<RegistryEntry[]> {
  try {
    const raw = JSON.parse(await fs.readFile(REGISTRY_FILE, "utf8")) as StoredEntry[];
    return raw.map((e) => ({ ...e, source: "linked" as const }));
  } catch {
    return [];
  }
}

async function saveLinked(entries: RegistryEntry[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${REGISTRY_FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(entries, null, 2));
  await fs.rename(tmp, REGISTRY_FILE);
}

export function slug(name: string): string {
  const ascii = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // combining marks left by NFKD
    .replaceAll(String.fromCharCode(0x131), "i") // Turkish dotless i has no decomposition
    .toLowerCase();
  return ascii.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "project";
}

function linkedId(dir: string): string {
  const hash = createHash("sha1").update(path.resolve(dir).toLowerCase()).digest("hex").slice(0, 6);
  return `${slug(path.basename(dir))}-${hash}`;
}

// Native projects are identified by their folder name, which is already a slug.
// Display names of native projects (the folder name is a slug), kept in data/.
const metaFile = (id: string) => path.join(DATA_DIR, "projects", id, "project.json");

async function displayName(id: string): Promise<string> {
  try {
    const raw = JSON.parse(await fs.readFile(metaFile(id), "utf8")) as { name?: unknown };
    if (typeof raw.name === "string" && raw.name.trim()) return raw.name.trim();
  } catch {
    // No stored name: use the folder name.
  }
  return id;
}

export async function setDisplayName(id: string, name: string): Promise<void> {
  await fs.mkdir(path.dirname(metaFile(id)), { recursive: true });
  await fs.writeFile(metaFile(id), JSON.stringify({ name }, null, 2));
}

async function scanNative(): Promise<RegistryEntry[]> {
  let names: string[];
  try {
    names = (await fs.readdir(PROJECTS_DIR, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && !d.name.startsWith("."))
      .map((d) => d.name);
  } catch {
    return [];
  }
  const out: RegistryEntry[] = [];
  for (const name of names) {
    const dir = path.join(PROJECTS_DIR, name);
    const engine = await detectEngine(dir);
    if (!engine) continue;
    const st = await fs.stat(dir);
    out.push({
      id: name,
      name: await displayName(name),
      path: dir,
      engine: engine.id,
      source: "native",
      addedAt: st.birthtime.toISOString(),
    });
  }
  return out;
}

export async function listEntries(): Promise<RegistryEntry[]> {
  return [...(await scanNative()), ...(await loadLinked())];
}

export async function getEntry(id: string): Promise<RegistryEntry | undefined> {
  return (await listEntries()).find((e) => e.id === id);
}

export class ImportError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "unknown_engine" | "already_inside" | "exists",
  ) {
    super(message);
  }
}

// A free folder name inside PROJECTS_DIR for the given name.
export async function freeProjectDir(name: string): Promise<{ id: string; dir: string }> {
  await fs.mkdir(PROJECTS_DIR, { recursive: true });
  const base = slug(name);
  for (let i = 1; ; i++) {
    const id = i === 1 ? base : `${base}-${i}`;
    const dir = path.join(PROJECTS_DIR, id);
    if (!(await isDir(dir))) return { id, dir };
  }
}

// Folders never worth copying: installed packages and tool caches are rebuilt on demand.
const COPY_SKIP = new Set(["node_modules", ".hyperframes", ".venv", "__pycache__", ".cache"]);

export async function importProject(
  dir: string,
  mode: "copy" | "link",
): Promise<{ entry: RegistryEntry; created: boolean }> {
  const abs = path.resolve(dir);
  if (!(await isDir(abs))) throw new ImportError(`folder not found: ${abs}`, "not_found");
  const engine = await detectEngine(abs);
  if (!engine) throw new ImportError(`no known video engine in ${abs}`, "unknown_engine");
  const rel = path.relative(PROJECTS_DIR, abs);
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    throw new ImportError(`already inside the projects folder: ${abs}`, "already_inside");
  }

  if (mode === "link") {
    const entries = await loadLinked();
    const id = linkedId(abs);
    const existing = entries.find((e) => e.id === id);
    if (existing) return { entry: existing, created: false };
    const entry: RegistryEntry = {
      id,
      name: path.basename(abs),
      path: abs,
      engine: engine.id,
      source: "linked",
      addedAt: new Date().toISOString(),
    };
    entries.push(entry);
    await saveLinked(entries);
    return { entry, created: true };
  }

  const { id, dir: target } = await freeProjectDir(path.basename(abs));
  await setDisplayName(id, path.basename(abs));
  await fs.cp(abs, target, {
    recursive: true,
    errorOnExist: true,
    filter: (src) => !COPY_SKIP.has(path.basename(src)),
  });
  const entry = (await scanNative()).find((e) => e.id === id);
  if (!entry) throw new ImportError(`copy did not produce a project: ${target}`, "unknown_engine");
  return { entry, created: true };
}

// Removes a project and the studio's data about it (marks, chat, snapshots).
// A linked project only leaves the list; its folder is not touched.
// A native project's folder is deleted.
export async function removeProject(id: string): Promise<"unlinked" | "deleted" | null> {
  const entry = await getEntry(id);
  if (!entry) return null;
  if (entry.source === "linked") {
    await saveLinked((await loadLinked()).filter((e) => e.id !== id));
  } else {
    const rel = path.relative(PROJECTS_DIR, entry.path);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) {
      throw new Error(`refusing to delete a folder outside the projects folder: ${entry.path}`);
    }
    // Windows can hold a file open for a moment after the last read (video streams, thumbnails).
    await fs.rm(entry.path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  for (const dir of [path.join(DATA_DIR, "projects", id), path.join(OVERRIDES_DIR, id), path.join(SNAPSHOTS_DIR, id)]) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return entry.source === "linked" ? "unlinked" : "deleted";
}

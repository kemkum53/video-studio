// The studio's list of known projects. Imported projects are referenced by path
// and read in place; the registry lives in data/, never inside a project.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { DATA_DIR, REGISTRY_FILE } from "./config.js";
import { detectEngine } from "./engines/index.js";
import { isDir } from "./fsutil.js";

export interface RegistryEntry {
  id: string;
  name: string;
  path: string;
  engine: string;
  source: "imported" | "native";
  addedAt: string;
}

async function load(): Promise<RegistryEntry[]> {
  try {
    return JSON.parse(await fs.readFile(REGISTRY_FILE, "utf8")) as RegistryEntry[];
  } catch {
    return [];
  }
}

async function save(entries: RegistryEntry[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${REGISTRY_FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(entries, null, 2));
  await fs.rename(tmp, REGISTRY_FILE);
}

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "project";
}

function idFor(dir: string): string {
  const hash = createHash("sha1").update(path.resolve(dir).toLowerCase()).digest("hex").slice(0, 6);
  return `${slug(path.basename(dir))}-${hash}`;
}

export async function listEntries(): Promise<RegistryEntry[]> {
  return load();
}

export async function getEntry(id: string): Promise<RegistryEntry | undefined> {
  return (await load()).find((e) => e.id === id);
}

export class ImportError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "unknown_engine",
  ) {
    super(message);
  }
}

export async function importProject(dir: string): Promise<{ entry: RegistryEntry; created: boolean }> {
  const abs = path.resolve(dir);
  if (!(await isDir(abs))) throw new ImportError(`folder not found: ${abs}`, "not_found");
  const entries = await load();
  const id = idFor(abs);
  const existing = entries.find((e) => e.id === id);
  if (existing) return { entry: existing, created: false };
  const engine = await detectEngine(abs);
  if (!engine) throw new ImportError(`no known video engine in ${abs}`, "unknown_engine");
  const entry: RegistryEntry = {
    id,
    name: path.basename(abs),
    path: abs,
    engine: engine.id,
    source: "imported",
    addedAt: new Date().toISOString(),
  };
  entries.push(entry);
  await save(entries);
  return { entry, created: true };
}

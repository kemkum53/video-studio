// Copies of a project's text sources, taken before the agent works on it.
// Imported projects may not be under version control, so this is the only way
// back. Renders and media are left out: they are large and the agent adds new
// renders instead of changing old ones.
import fs from "node:fs/promises";
import path from "node:path";
import type { SnapshotInfo } from "../../shared/contract.js";
import { SNAPSHOTS_DIR } from "./config.js";
import { isInside, toPosix, walk } from "./fsutil.js";

const TEXT_EXT = new Set([
  ".html", ".htm", ".css", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json", ".md", ".txt",
  ".py", ".yaml", ".yml", ".toml", ".srt", ".vtt", ".svg", ".csv", ".sh", ".ps1",
]);
const MAX_FILE = 2 * 1024 * 1024;
const MAX_FILES = 5000;

interface Manifest extends SnapshotInfo {
  root: string;
  paths: string[]; // project-relative, POSIX
}

function dirFor(projectId: string): string {
  return path.join(SNAPSHOTS_DIR, projectId);
}

async function sources(root: string): Promise<string[]> {
  const all = await walk(root, MAX_FILES);
  const out: string[] = [];
  for (const abs of all) {
    const rel = toPosix(path.relative(root, abs));
    if (rel.split("/")[0] === "renders") continue;
    if (!TEXT_EXT.has(path.extname(abs).toLowerCase())) continue;
    const st = await fs.stat(abs).catch(() => null);
    if (st && st.size <= MAX_FILE) out.push(rel);
  }
  return out;
}

export async function takeSnapshot(projectId: string, root: string): Promise<SnapshotInfo> {
  const at = new Date();
  const id = at.toISOString().replace(/[-:.]/g, "");
  const base = path.join(dirFor(projectId), id);
  const paths = await sources(root);
  let bytes = 0;
  for (const rel of paths) {
    const dest = path.join(base, "files", rel);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(root, rel), dest);
    bytes += (await fs.stat(dest)).size;
  }
  const manifest: Manifest = { id, at: at.toISOString(), files: paths.length, bytes, root, paths };
  await fs.writeFile(path.join(base, "manifest.json"), JSON.stringify(manifest, null, 2));
  return { id, at: manifest.at, files: manifest.files, bytes };
}

export async function listSnapshots(projectId: string): Promise<SnapshotInfo[]> {
  let names: string[];
  try {
    names = await fs.readdir(dirFor(projectId));
  } catch {
    return [];
  }
  const out: SnapshotInfo[] = [];
  for (const n of names) {
    try {
      const m = JSON.parse(await fs.readFile(path.join(dirFor(projectId), n, "manifest.json"), "utf8")) as Manifest;
      out.push({ id: m.id, at: m.at, files: m.files, bytes: m.bytes });
    } catch {
      // incomplete snapshot
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

export class SnapshotNotFound extends Error {}

// Writes the snapshot's files back over the project. Files created after the
// snapshot are left in place. The current state is saved first, so a restore
// can itself be undone.
export async function restoreSnapshot(
  projectId: string,
  root: string,
  snapshotId: string,
): Promise<{ restored: number; backup: SnapshotInfo }> {
  if (!/^[0-9TZ]+$/.test(snapshotId)) throw new SnapshotNotFound("bad snapshot id");
  const base = path.join(dirFor(projectId), snapshotId);
  let m: Manifest;
  try {
    m = JSON.parse(await fs.readFile(path.join(base, "manifest.json"), "utf8")) as Manifest;
  } catch {
    throw new SnapshotNotFound(`snapshot ${snapshotId} not found`);
  }
  const backup = await takeSnapshot(projectId, root);
  let restored = 0;
  for (const rel of m.paths) {
    const dest = path.resolve(root, rel);
    if (!isInside(root, dest)) continue;
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(base, "files", rel), dest);
    restored++;
  }
  return { restored, backup };
}

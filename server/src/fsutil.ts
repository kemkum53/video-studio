import fs from "node:fs/promises";
import path from "node:path";

export async function isFile(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isFile();
  } catch {
    return false;
  }
}

export async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

const SKIP_DIRS = new Set(["node_modules", ".git", ".hyperframes", ".venv", "__pycache__"]);

// Recursive file listing with a hard cap, skipping tool and VCS folders.
export async function walk(root: string, limit = 500): Promise<string[]> {
  const out: string[] = [];
  async function visit(dir: string): Promise<void> {
    if (out.length >= limit) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= limit) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await visit(full);
      } else if (e.isFile()) {
        out.push(full);
      }
    }
  }
  await visit(root);
  return out;
}

// True when `child` resolves inside `parent`.
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

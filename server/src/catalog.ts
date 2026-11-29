// The HyperFrames block and component catalog (templates/catalog/hyperframes.json, made by
// scripts/vendor-styles.mjs) and installing an item into a project with `hyperframes add`.
import fs from "node:fs/promises";
import path from "node:path";
import type { CatalogBlock } from "../../shared/contract.js";
import { CACHE_DIR, FFMPEG, HYPERFRAMES_VERSION, TEMPLATES_DIR } from "./config.js";
import { run } from "./proc.js";
import { requireEntry } from "./projects.js";

let cache: CatalogBlock[] | null = null;

export async function catalog(): Promise<CatalogBlock[]> {
  if (!cache) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(TEMPLATES_DIR, "catalog", "hyperframes.json"), "utf8")) as { items: CatalogBlock[] };
      cache = raw.items;
    } catch {
      cache = [];
    }
  }
  return cache;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");

// Every word of the query must appear in the name, title, description or tags.
export async function findBlocks(opts: { query?: string; tag?: string; type?: "block" | "component"; vertical?: boolean; limit?: number }): Promise<CatalogBlock[]> {
  const words = norm(opts.query ?? "").split(/\s+/).filter(Boolean);
  const list = (await catalog()).filter((b) => {
    if (opts.type && b.type !== opts.type) return false;
    if (opts.tag && !b.tags.includes(opts.tag)) return false;
    if (opts.vertical && !(b.width && b.height && b.height > b.width)) return false;
    if (!words.length) return true;
    const hay = norm(`${b.name} ${b.title} ${b.description} ${b.tags.join(" ")}`);
    return words.every((w) => hay.includes(w));
  });
  // Items with a preview first: they can be judged before adding.
  list.sort((a, b) => Number(Boolean(b.poster)) - Number(Boolean(a.poster)));
  return list.slice(0, opts.limit ?? list.length);
}

export class BlockError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "wrong_engine" | "add_failed",
  ) {
    super(message);
  }
}

export interface AddedBlock {
  block: CatalogBlock;
  written: string[]; // project-relative
  snippet: string; // element to place in the host composition
}

export async function addBlock(projectId: string, name: string): Promise<AddedBlock> {
  const entry = await requireEntry(projectId);
  if (entry.engine !== "hyperframes") throw new BlockError("blocks are for HyperFrames projects", "wrong_engine");
  const block = (await catalog()).find((b) => b.name === name);
  if (!block) throw new BlockError(`no block or component named ${name}`, "not_found");
  let json: { ok?: boolean; written?: string[]; snippet?: string; error?: string } | null = null;
  const res = await run("npx", ["--yes", `hyperframes@${HYPERFRAMES_VERSION}`, "add", name, "--dir", ".", "--json", "--no-clipboard"], {
    cwd: entry.path,
    env: { ...process.env, HYPERFRAMES_SKIP_SKILLS: "1" },
    timeoutMs: 3 * 60_000,
    onLine: (line, stream) => {
      if (stream === "stdout" && line.startsWith("{")) {
        try {
          json = JSON.parse(line);
        } catch {
          // not the summary line
        }
      }
    },
  });
  const out = json as { ok?: boolean; written?: string[]; snippet?: string; error?: string } | null;
  if (res.code !== 0 || !out?.ok) throw new BlockError(`hyperframes add failed: ${out?.error ?? res.tail.slice(-300)}`, "add_failed");
  return {
    block,
    written: (out.written ?? []).map((f) => path.relative(entry.path, f).split(path.sep).join("/")),
    snippet: out.snippet ?? "",
  };
}

// What Claude is told to do with a block the user added at a moment.
export function placementNote(added: AddedBlock, at: number, size: { width: number; height: number } | null): string {
  const b = added.block;
  const lines = [
    `Place the ${b.type} "${b.title}" (${b.name}) here. It is installed at ${added.written.join(", ") || "compositions/"}.`,
    `Include it in the main composition with: ${added.snippet}`,
    `Start it at ${at.toFixed(2)} s${b.duration ? ` and keep its ${b.duration} s` : ""}.`,
  ];
  if (b.width && b.height && (!size || b.width !== size.width || b.height !== size.height)) {
    const ours = size ? `this video is ${size.width}x${size.height}` : "check the size of this video";
    lines.push(`It was made for ${b.width}x${b.height}; ${ours}, and fit its layout to it.`);
  }
  lines.push("Use the project's colours and copy in it.");
  return lines.join("\n");
}

// A small JPEG of an item's preview poster, fetched once and kept in the cache.
export async function posterJpeg(block: CatalogBlock): Promise<string | null> {
  if (!block.poster) return null;
  const dir = path.join(CACHE_DIR, "catalog");
  const out = path.join(dir, `${block.type}-${block.name}.jpg`);
  try {
    await fs.access(out);
    return out;
  } catch {
    // not cached yet
  }
  try {
    const res = await fetch(block.poster, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    await fs.mkdir(dir, { recursive: true });
    const src = path.join(dir, `${block.type}-${block.name}.src`);
    await fs.writeFile(src, Buffer.from(await res.arrayBuffer()));
    const r = await run(FFMPEG, ["-v", "error", "-y", "-i", path.basename(src), "-vf", "scale=480:-2", "-q:v", "5", path.basename(out)], { cwd: dir });
    await fs.rm(src, { force: true });
    return r.code === 0 ? out : null;
  } catch {
    return null;
  }
}

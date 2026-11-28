// Per-project edit notes (markers, cuts, trims, range notes), stored by the studio.
import fs from "node:fs/promises";
import path from "node:path";
import type { EditItem, EditKind, EditList } from "../../shared/contract.js";
import { DATA_DIR } from "./config.js";

const KINDS: EditKind[] = ["marker", "cut", "trim", "note"];

function fileFor(projectId: string): string {
  return path.join(DATA_DIR, "projects", projectId, "edits.json");
}

function metaFor(projectId: string): string {
  return path.join(DATA_DIR, "projects", projectId, "edits-meta.json");
}

async function readNextRef(projectId: string): Promise<number> {
  try {
    const m = JSON.parse(await fs.readFile(metaFor(projectId), "utf8")) as { nextRef?: number };
    return Number.isInteger(m.nextRef) && m.nextRef! > 0 ? m.nextRef! : 1;
  } catch {
    return 1;
  }
}

// Gives every item a unique number. Numbers already in use are kept; items
// without one (older files) or with a clash get the next free number, in time order.
function numberItems(items: EditItem[], nextRef: number): { items: EditItem[]; nextRef: number } {
  const used = new Set<number>();
  let next = Math.max(nextRef, ...items.map((i) => (Number.isInteger(i.ref) ? i.ref + 1 : 1)));
  const out = items.map((i) => {
    if (Number.isInteger(i.ref) && i.ref > 0 && !used.has(i.ref)) {
      used.add(i.ref);
      return i;
    }
    return { ...i, ref: 0 };
  });
  for (const i of out) {
    if (i.ref === 0) {
      i.ref = next++;
      used.add(i.ref);
    }
  }
  return { items: out, nextRef: next };
}

export async function readEdits(projectId: string): Promise<EditList> {
  let items: EditItem[] = [];
  try {
    items = JSON.parse(await fs.readFile(fileFor(projectId), "utf8")) as EditItem[];
  } catch {
    // no marks yet
  }
  return numberItems(items, await readNextRef(projectId));
}

export class InvalidEdits extends Error {}

function validate(raw: unknown): EditItem[] {
  if (!Array.isArray(raw)) throw new InvalidEdits("items must be an array");
  return raw.map((x, i) => {
    const e = x as Partial<EditItem>;
    if (typeof e.id !== "string" || !e.id) throw new InvalidEdits(`item ${i}: id missing`);
    if (!KINDS.includes(e.kind as EditKind)) throw new InvalidEdits(`item ${i}: unknown kind ${String(e.kind)}`);
    if (typeof e.start !== "number" || !Number.isFinite(e.start) || e.start < 0) {
      throw new InvalidEdits(`item ${i}: bad start`);
    }
    if (e.end !== undefined && (typeof e.end !== "number" || !(e.end > e.start))) {
      throw new InvalidEdits(`item ${i}: end must be after start`);
    }
    if (e.kind === "trim" && e.end === undefined) throw new InvalidEdits(`item ${i}: trim needs an end`);
    const now = new Date().toISOString();
    return {
      id: e.id,
      ref: typeof e.ref === "number" ? e.ref : 0,
      kind: e.kind as EditKind,
      start: e.start,
      end: e.end,
      note: typeof e.note === "string" ? e.note.slice(0, 4000) : "",
      renderId: typeof e.renderId === "string" ? e.renderId : null,
      createdAt: typeof e.createdAt === "string" ? e.createdAt : now,
      updatedAt: typeof e.updatedAt === "string" ? e.updatedAt : now,
    };
  });
}

async function writeAtomic(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, file);
}

export async function writeEdits(projectId: string, raw: unknown): Promise<EditList> {
  const byCreation = validate(raw).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const numbered = numberItems(byCreation, await readNextRef(projectId));
  const items = numbered.items.sort((a, b) => a.start - b.start);
  await writeAtomic(fileFor(projectId), items);
  await writeAtomic(metaFor(projectId), { nextRef: numbered.nextRef });
  return { items, nextRef: numbered.nextRef };
}

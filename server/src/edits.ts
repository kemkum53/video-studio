// Per-project edit notes (markers, cuts, trims, range notes), stored by the studio.
// Two writers touch the file: the UI saves the whole list, and the server changes statuses
// (sent when a message carries a mark, done when Claude reports it). Writes are serialized
// per project, and for the status the later change wins.
import fs from "node:fs/promises";
import path from "node:path";
import type { EditItem, EditKind, EditList, EditStatus } from "../../shared/contract.js";
import { DATA_DIR } from "./config.js";

const KINDS: EditKind[] = ["marker", "cut", "trim", "note"];
const STATUSES: EditStatus[] = ["open", "sent", "done"];

function fileFor(projectId: string): string {
  return path.join(DATA_DIR, "projects", projectId, "edits.json");
}

function metaFor(projectId: string): string {
  return path.join(DATA_DIR, "projects", projectId, "edits-meta.json");
}

const listeners = new Set<(projectId: string, items: EditItem[]) => void>();

// Told about status changes made by the server, so open editors can show them.
export function onEditsChanged(fn: (projectId: string, items: EditItem[]) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const queues = new Map<string, Promise<unknown>>();

function serialized<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(projectId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(projectId, next.catch(() => undefined));
  return next;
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

async function readItems(projectId: string): Promise<EditItem[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(fileFor(projectId), "utf8"));
  } catch {
    return []; // no marks yet
  }
  if (!Array.isArray(raw)) return [];
  // One damaged entry must not hide the others.
  return raw.flatMap((x) => {
    try {
      return validate([x]);
    } catch {
      return [];
    }
  });
}

export async function readEdits(projectId: string): Promise<EditList> {
  return numberItems(await readItems(projectId), await readNextRef(projectId));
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
    if (e.end !== undefined && e.end !== null && (typeof e.end !== "number" || !(e.end > e.start))) {
      throw new InvalidEdits(`item ${i}: end must be after start`);
    }
    if (e.kind === "trim" && typeof e.end !== "number") throw new InvalidEdits(`item ${i}: trim needs an end`);
    const now = new Date().toISOString();
    const createdAt = typeof e.createdAt === "string" ? e.createdAt : now;
    const item: EditItem = {
      id: e.id,
      ref: typeof e.ref === "number" ? e.ref : 0,
      kind: e.kind as EditKind,
      start: e.start,
      end: typeof e.end === "number" ? e.end : undefined,
      note: typeof e.note === "string" ? e.note.slice(0, 4000) : "",
      renderId: typeof e.renderId === "string" ? e.renderId : null,
      createdAt,
      updatedAt: typeof e.updatedAt === "string" ? e.updatedAt : now,
      // Marks from before statuses existed count as open.
      status: STATUSES.includes(e.status as EditStatus) ? (e.status as EditStatus) : "open",
      statusAt: typeof e.statusAt === "string" ? e.statusAt : createdAt,
    };
    if (typeof e.doneNote === "string" && e.doneNote) item.doneNote = e.doneNote.slice(0, 1000);
    if (typeof e.doneIn === "string" && e.doneIn) item.doneIn = e.doneIn;
    return item;
  });
}

async function writeAtomic(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, file);
}

async function store(projectId: string, list: EditItem[]): Promise<EditList> {
  const byCreation = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const numbered = numberItems(byCreation, await readNextRef(projectId));
  const items = numbered.items.sort((a, b) => a.start - b.start);
  await writeAtomic(fileFor(projectId), items);
  await writeAtomic(metaFor(projectId), { nextRef: numbered.nextRef });
  return { items, nextRef: numbered.nextRef };
}

// The UI's save. Its copy of a status may be older than one the server wrote meanwhile.
export function writeEdits(projectId: string, raw: unknown): Promise<EditList> {
  const incoming = validate(raw);
  return serialized(projectId, async () => {
    const current = new Map((await readItems(projectId)).map((i) => [i.id, i]));
    const merged = incoming.map((i) => {
      const cur = current.get(i.id);
      if (!cur || cur.statusAt <= i.statusAt) return i;
      return { ...i, status: cur.status, statusAt: cur.statusAt, doneNote: cur.doneNote, doneIn: cur.doneIn };
    });
    return store(projectId, merged);
  });
}

// Server-side status change of the marks with these numbers. Returns the marks it changed.
export function setEditStatus(
  projectId: string,
  refs: number[],
  status: EditStatus,
  extra: { doneNote?: string; doneIn?: string } = {},
): Promise<EditItem[]> {
  return serialized(projectId, async () => {
    const items = await readItems(projectId);
    const wanted = new Set(refs);
    const now = new Date().toISOString();
    const changed: EditItem[] = [];
    const next = items.map((i) => {
      if (!wanted.has(i.ref)) return i;
      // A mark already done stays done when a later message mentions it again.
      if (status === "sent" && i.status === "done") return i;
      const u: EditItem = { ...i, status, statusAt: now };
      if (status === "done") {
        if (extra.doneNote) u.doneNote = extra.doneNote.slice(0, 1000);
        if (extra.doneIn) u.doneIn = extra.doneIn;
      } else {
        delete u.doneNote;
        delete u.doneIn;
      }
      changed.push(u);
      return u;
    });
    if (!changed.length) return [];
    const saved = await store(projectId, next);
    for (const fn of listeners) fn(projectId, saved.items);
    return changed;
  });
}

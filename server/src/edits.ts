// Per-project edit notes (markers, cuts, trims, range notes), stored by the studio.
import fs from "node:fs/promises";
import path from "node:path";
import type { EditItem, EditKind } from "../../shared/contract.js";
import { DATA_DIR } from "./config.js";

const KINDS: EditKind[] = ["marker", "cut", "trim", "note"];

function fileFor(projectId: string): string {
  return path.join(DATA_DIR, "projects", projectId, "edits.json");
}

export async function readEdits(projectId: string): Promise<EditItem[]> {
  try {
    return JSON.parse(await fs.readFile(fileFor(projectId), "utf8")) as EditItem[];
  } catch {
    return [];
  }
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

export async function writeEdits(projectId: string, raw: unknown): Promise<EditItem[]> {
  const items = validate(raw).sort((a, b) => a.start - b.start);
  const file = fileFor(projectId);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(items, null, 2));
  await fs.rename(tmp, file);
  return items;
}

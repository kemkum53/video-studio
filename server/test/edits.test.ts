import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// The data folder is read when the modules load, so point it somewhere empty first.
process.env.STUDIO_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "video-studio-data-"));
const { readEdits, setEditStatus, writeEdits, onEditsChanged } = await import("../src/edits.ts");
const { parseLoudnorm } = await import("../src/media.ts");
const { safeFileName, freeFileName } = await import("../src/fsutil.ts");

const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();

function mark(id: string, start: number, extra: Record<string, unknown> = {}) {
  return { id, kind: "marker", start, note: "", createdAt: at(start), ...extra };
}

test("marks from older files get numbers and the open status", async () => {
  const list = await writeEdits("p1", [mark("a", 1), mark("b", 2)]);
  assert.deepEqual(
    list.items.map((e) => [e.ref, e.status]),
    [
      [1, "open"],
      [2, "open"],
    ],
  );
});

test("a status the server set is not undone by an older save from the UI", async () => {
  const before = (await readEdits("p1")).items;
  const seen: number[] = [];
  const off = onEditsChanged((pid, items) => pid === "p1" && seen.push(items.length));
  const changed = await setEditStatus("p1", [1], "done", { doneNote: "made it red", doneIn: "v3" });
  off();
  assert.deepEqual(changed.map((e) => e.ref), [1]);
  assert.deepEqual(seen, [2]);

  // The UI still holds the list from before and saves a note change on it.
  const stale = before.map((e) => (e.ref === 2 ? { ...e, note: "new note" } : e));
  const saved = await writeEdits("p1", stale);
  const one = saved.items.find((e) => e.ref === 1)!;
  assert.equal(one.status, "done");
  assert.equal(one.doneNote, "made it red");
  assert.equal(one.doneIn, "v3");
  assert.equal(saved.items.find((e) => e.ref === 2)!.note, "new note");

  // A later change from the UI does win.
  const reopened = saved.items.map((e) => (e.ref === 1 ? { ...e, status: "open", statusAt: new Date(Date.now() + 1000).toISOString() } : e));
  assert.equal((await writeEdits("p1", reopened)).items.find((e) => e.ref === 1)!.status, "open");
});

test("sending a mark again does not reopen a done one", async () => {
  await setEditStatus("p1", [2], "done");
  assert.deepEqual(await setEditStatus("p1", [2], "sent"), []);
  assert.equal((await readEdits("p1")).items.find((e) => e.ref === 2)!.status, "done");
  assert.deepEqual(await setEditStatus("p1", [99], "done"), []);
});

test("one damaged entry does not hide the other marks", async () => {
  const file = path.join(process.env.STUDIO_DATA_DIR!, "projects", "p2", "edits.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify([mark("ok", 1, { ref: 1 }), { id: "bad", kind: "nonsense", start: 1 }]));
  assert.deepEqual((await readEdits("p2")).items.map((e) => e.id), ["ok"]);
});

test("loudnorm output is read from the end of ffmpeg's log", () => {
  const log = [
    "[Parsed_loudnorm_0 @ 000001] ",
    "{",
    '  "input_i" : "-23.41",',
    '  "input_tp" : "-4.02",',
    '  "input_lra" : "6.10",',
    '  "input_thresh" : "-33.80",',
    '  "target_offset" : "0.12"',
    "}",
  ].join("\n");
  assert.equal(parseLoudnorm(log)?.input_i, "-23.41");
  assert.equal(parseLoudnorm("no json here"), null);
});

test("uploaded file names lose folders and reserved names, and never overwrite", async () => {
  assert.equal(safeFileName("../../etc/passwd"), "passwd");
  assert.equal(safeFileName("C:\\Users\\me\\logo.png"), "logo.png");
  assert.equal(safeFileName("a<b>:c?.png"), "abc.png");
  assert.equal(safeFileName("...hidden"), "hidden");
  assert.equal(safeFileName("CON"), "");
  assert.equal(safeFileName("nul.txt"), "");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "video-studio-up-"));
  await fs.writeFile(path.join(dir, "logo.png"), "x");
  await fs.writeFile(path.join(dir, "logo-2.png"), "x");
  assert.equal(path.basename(await freeFileName(dir, "logo.png")), "logo-3.png");
  assert.equal(path.basename(await freeFileName(dir, "new.png")), "new.png");
});

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// The folders are read when the modules load, so point them somewhere empty first.
const root = await fs.mkdtemp(path.join(os.tmpdir(), "video-studio-reg-"));
process.env.STUDIO_DATA_DIR = path.join(root, "data");
process.env.STUDIO_PROJECTS_DIR = path.join(root, "projects");
const { importProject, listEntries, removeProject } = await import("../src/registry.ts");

async function remotionFolder(dir: string) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ dependencies: { remotion: "4.0.0" } }));
}

async function studioData(id: string) {
  const dirs = ["projects", "snapshots", "overrides"].map((d) => path.join(root, "data", d, id));
  for (const d of dirs) {
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, "x.json"), "{}");
  }
  return dirs;
}

const exists = (p: string) => fs.access(p).then(() => true, () => false);

test("a linked project leaves the list, its folder stays", async () => {
  const outside = path.join(root, "outside", "clip");
  await remotionFolder(outside);
  const { entry } = await importProject(outside, "link");
  const data = await studioData(entry.id);
  assert.equal(await removeProject(entry.id), "unlinked");
  assert.ok(await exists(path.join(outside, "package.json")));
  for (const d of data) assert.equal(await exists(d), false);
  assert.equal((await listEntries()).some((e) => e.id === entry.id), false);
});

test("a project in the projects folder is deleted with its studio data", async () => {
  const dir = path.join(root, "projects", "mine");
  await remotionFolder(dir);
  const data = await studioData("mine");
  assert.equal(await removeProject("mine"), "deleted");
  assert.equal(await exists(dir), false);
  for (const d of data) assert.equal(await exists(d), false);
  assert.equal(await removeProject("mine"), null);
});

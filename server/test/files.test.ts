import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { listCompositions } from "../src/engines/remotion-render.ts";
import { hyperframes } from "../src/engines/hyperframes.ts";
import { isInside } from "../src/fsutil.ts";
import { readSidecar } from "../src/projects.ts";
import { slug } from "../src/registry.ts";

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "video-studio-test-"));
}

test("isInside rejects paths that leave the folder", () => {
  const root = path.resolve("/work/project");
  assert.equal(isInside(root, path.join(root, "a", "b.mp4")), true);
  assert.equal(isInside(root, path.resolve(root, "../other/x")), false);
  assert.equal(isInside(root, path.resolve(root, "a/../../x")), false);
  assert.equal(isInside(root, root), false);
  assert.equal(isInside(root, path.resolve("/work/project-other/x")), false);
});

test("slug turns any name into a folder name", () => {
  assert.equal(slug("Çılgın Şehir İntro"), "cilgin-sehir-intro");
  assert.equal(slug("2026-10-21 launch-a"), "2026-10-21-launch-a");
  assert.equal(slug("Ğüö  test!!"), "guo-test");
  assert.equal(slug("***"), "project");
});

test("render sidecar: valid clips kept, unsafe paths and bad entries dropped", async () => {
  const dir = await tempDir();
  const render = path.join(dir, "v1.mp4");
  await fs.writeFile(
    path.join(dir, "v1.timeline.json"),
    JSON.stringify({
      scenes: [
        { label: "Intro", start: 0, end: 2 },
        { label: "broken", start: 3, end: 1 },
      ],
      tracks: [
        {
          id: "voice",
          kind: "voice",
          clips: [
            { id: "a", label: "1", kind: "audio", start: 0, end: 1.5, src: "public/vo/01.wav", text: "Hello" },
            { id: "b", label: "2", kind: "audio", start: 2, end: 3, src: "../../etc/passwd" },
            { id: "c", label: "3", kind: "audio", start: 5, end: 4 },
          ],
        },
        { id: "bad", kind: "nonsense", clips: [] },
      ],
    }),
  );
  const s = await readSidecar(render);
  assert.ok(s);
  assert.equal(s.scenes?.length, 1);
  assert.equal(s.tracks?.length, 1);
  const clips = s.tracks![0].clips;
  assert.deepEqual(
    clips.map((c) => [c.id, c.src, c.text]),
    [
      ["a", "public/vo/01.wav", "Hello"],
      ["b", undefined, undefined],
    ],
  );
  await fs.writeFile(path.join(dir, "v1.timeline.json"), "{not json");
  assert.equal(await readSidecar(render), null);
});

test("HyperFrames text edit changes only that element", async () => {
  const dir = await tempDir();
  const html = [
    "<!doctype html>",
    '<div id="root" data-composition-id="main" data-start="0" data-duration="5">',
    '  <h1 id="title" class="clip" data-start="0" data-duration="5" data-track-index="0">Old</h1>',
    '  <p id="nested" data-start="1" data-duration="2">a <b>b</b></p>',
    "</div>",
  ].join("\n");
  await fs.writeFile(path.join(dir, "index.html"), html);

  const tl = await hyperframes.readTimeline(dir);
  const title = tl.tracks.flatMap((t) => t.clips).find((c) => c.id === "title");
  assert.equal(title?.text, "Old");
  assert.deepEqual(title?.editable, { text: true });

  await hyperframes.setClipText!(dir, "title", "New & <better>");
  const after = await fs.readFile(path.join(dir, "index.html"), "utf8");
  assert.equal(after, html.replace(">Old<", ">New &amp; &lt;better&gt;<"));

  await assert.rejects(hyperframes.setClipText!(dir, "nested", "x"), /contains other elements/);
  await assert.rejects(hyperframes.setClipText!(dir, "missing", "x"), /not found/);
});

test("Remotion compositions are found in src, videos before stills", async () => {
  const dir = await tempDir();
  await fs.mkdir(path.join(dir, "src"));
  await fs.writeFile(
    path.join(dir, "src", "Root.tsx"),
    [
      '<Composition id="Sheet" component={S} durationInFrames={1} fps={30} width={10} height={10} />',
      "<Composition",
      '  id="Main"',
      "  component={Main}",
      "  durationInFrames={MAIN_FRAMES}",
      "/>",
      "<Composition id={'Other'} component={O} durationInFrames={90} />",
    ].join("\n"),
  );
  assert.deepEqual(await listCompositions(dir), [
    { id: "Main", still: false },
    { id: "Other", still: false },
    { id: "Sheet", still: true },
  ]);
});

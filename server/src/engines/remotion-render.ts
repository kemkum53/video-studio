// Rendering for Remotion projects through the project's own CLI (`npx remotion render`).
//   out/<composition>-v<N>.mp4         final
//   out/<composition>-v<N>-draft.mp4   draft (half scale, lower quality)
import fs from "node:fs/promises";
import path from "node:path";
import { isDir, isFile, walk } from "../fsutil.js";
import type { Composition, RenderOptions, RenderPlan, Step } from "./types.js";

// <Composition id="Main" ... durationInFrames={1} />, across the files in src/.
const COMPOSITION = /<Composition\b([^>]*?)\/?>/gs;
const ID = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)'|\{\s*["'`]([^"'`]+)["'`]\s*\})/;
const ONE_FRAME = /\bdurationInFrames\s*=\s*\{\s*1\s*\}/;

export async function listCompositions(projectDir: string): Promise<Composition[]> {
  const src = path.join(projectDir, "src");
  if (!(await isDir(src))) return [];
  const out: Composition[] = [];
  for (const file of await walk(src, 400)) {
    if (!/\.(tsx|jsx|ts|js)$/.test(file)) continue;
    const text = await fs.readFile(file, "utf8");
    if (!text.includes("<Composition")) continue;
    for (const m of text.matchAll(COMPOSITION)) {
      const id = ID.exec(m[1]);
      const name = id?.[1] ?? id?.[2] ?? id?.[3];
      if (name && !out.some((c) => c.id === name)) out.push({ id: name, still: ONE_FRAME.test(m[1]) });
    }
  }
  // Video compositions first; stills stay listed for completeness.
  return [...out.filter((c) => !c.still), ...out.filter((c) => c.still)];
}

async function entryPoint(projectDir: string): Promise<string | null> {
  for (const rel of ["src/index.ts", "src/index.tsx", "src/index.js", "src/index.jsx"]) {
    if (await isFile(path.join(projectDir, rel))) return rel;
  }
  return null;
}

const fileSlug = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9]+/g, "-");

async function nextVersion(outDir: string, base: string): Promise<number> {
  let max = 0;
  const re = new RegExp(`^${base}-v(\\d+)(?:-draft)?\\.mp4$`, "i");
  try {
    for (const name of await fs.readdir(outDir)) {
      const m = re.exec(name);
      if (m) max = Math.max(max, Number(m[1]));
    }
  } catch {
    // No out/ yet.
  }
  return max + 1;
}

async function hasScript(projectDir: string, name: string): Promise<boolean> {
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    return Boolean(pkg.scripts?.[name]);
  } catch {
    return false;
  }
}

// "Rendered 120/300", "Encoded 300/300" and progress bars ending in "120/300".
const FRAMES = /(\d+)\s*\/\s*(\d+)/;

export async function planRender(projectDir: string, opts: RenderOptions): Promise<RenderPlan> {
  const comps = await listCompositions(projectDir);
  const comp = opts.composition ?? comps.find((c) => !c.still)?.id;
  if (!comp) throw new Error("no composition found in src/");
  const outDir = path.join(projectDir, "out");
  await fs.mkdir(outDir, { recursive: true });
  const base = fileSlug(comp);
  const n = await nextVersion(outDir, base);
  const name = `${base}-v${n}${opts.quality === "draft" ? "-draft" : ""}`;
  const output = path.join(outDir, `${name}.mp4`);
  const rel = `out/${name}.mp4`;

  const steps: Step[] = [];
  if (!(await isDir(path.join(projectDir, "node_modules")))) {
    steps.push({ label: "install", cmd: "npm", args: ["install", "--no-audit", "--no-fund"] });
  }
  const entry = await entryPoint(projectDir);
  const quality = opts.quality === "draft" ? ["--scale=0.5", "--crf=28"] : [];
  steps.push({
    label: "render",
    cmd: "npx",
    args: ["--no-install", "remotion", "render", ...(entry ? [entry] : []), comp, rel, ...quality],
  });
  if (await hasScript(projectDir, "timeline")) {
    steps.push({ label: "timeline", cmd: "npm", args: ["run", "timeline", "--", comp, rel] });
  }

  return {
    cwd: projectDir,
    steps,
    output,
    renderId: name,
    progress(line) {
      const m = FRAMES.exec(line);
      if (!m) return null;
      const done = Number(m[1]);
      const total = Number(m[2]);
      if (!total || done > total) return null;
      // Frames are rendered, then encoded; weight rendering more.
      return /encod/i.test(line) ? 0.85 + 0.15 * (done / total) : 0.85 * (done / total);
    },
  };
}

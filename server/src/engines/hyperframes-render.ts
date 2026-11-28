// Rendering for HyperFrames projects through the HyperFrames CLI, pinned to the version the
// project's package.json uses (falls back to the studio's tested version).
//   renders/versions/v<N>-<seconds>s.mp4   final (the layout the adapter already lists)
//   renders/drafts/v<N>-draft.mp4          draft
import fs from "node:fs/promises";
import path from "node:path";
import { HYPERFRAMES_VERSION } from "../config.js";
import type { Composition, RenderOptions, RenderPlan } from "./types.js";

const PINNED = /hyperframes@(\d+\.\d+\.\d+)/;
const VERSION = /^v(\d+)-/i;

async function cliVersion(compDir: string): Promise<string> {
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(compDir, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    const m = PINNED.exec(pkg.scripts?.render ?? "");
    if (m) return m[1];
  } catch {
    // No package.json next to the composition.
  }
  return HYPERFRAMES_VERSION;
}

async function nextVersion(projectDir: string): Promise<number> {
  let max = 0;
  for (const sub of ["versions", "drafts"]) {
    try {
      for (const name of await fs.readdir(path.join(projectDir, "renders", sub))) {
        const m = VERSION.exec(name);
        if (m) max = Math.max(max, Number(m[1]));
      }
    } catch {
      // Folder not there yet.
    }
  }
  return max + 1;
}

export function listCompositions(): Promise<Composition[]> {
  return Promise.resolve([{ id: "index.html", still: false }]);
}

// The CLI prints machine-readable progress lines: @hf-progress {"code":"compile","pct":5}
const PROGRESS = /^@hf-progress\s+(\{.*\})\s*$/;

export async function planRender(
  projectDir: string,
  compDir: string,
  duration: number | undefined,
  opts: RenderOptions,
): Promise<RenderPlan> {
  const n = await nextVersion(projectDir);
  const draft = opts.quality === "draft";
  const seconds = duration ? Math.round(duration * 10) / 10 : 0;
  const name = draft ? `v${n}-draft` : `v${n}-${seconds}s`;
  const dir = path.join(projectDir, "renders", draft ? "drafts" : "versions");
  await fs.mkdir(dir, { recursive: true });
  const output = path.join(dir, `${name}.mp4`);
  const version = await cliVersion(compDir);

  return {
    cwd: compDir,
    steps: [
      {
        label: "render",
        cmd: "npx",
        args: ["--yes", `hyperframes@${version}`, "render", ".", "-o", output, ...(draft ? ["-q", "draft"] : [])],
      },
    ],
    output,
    // Same ids as the adapter's listing: versions are "vN", drafts "draft-<file name>".
    renderId: draft ? `draft-${name}` : `v${n}`,
    progress(line) {
      const m = PROGRESS.exec(line);
      if (!m) return null;
      try {
        const pct = Number((JSON.parse(m[1]) as { pct?: unknown }).pct);
        return Number.isFinite(pct) ? Math.min(1, Math.max(0, pct / 100)) : null;
      } catch {
        return null;
      }
    },
  };
}

// Remotion adapter: renders from out/, assets from public/. Tracks and scenes come from the
// <render>.timeline.json the project writes next to each render (see templates/remotion).
import fs from "node:fs/promises";
import path from "node:path";
import { isDir, isFile, toPosix, walk } from "../fsutil.js";
import { listCompositions, planRender } from "./remotion-render.js";
import type { AssetFile, EngineAdapter, RenderFile } from "./types.js";

async function usesRemotion(projectDir: string): Promise<boolean> {
  const pkgPath = path.join(projectDir, "package.json");
  if (!(await isFile(pkgPath))) return false;
  try {
    const pkg = JSON.parse(await fs.readFile(pkgPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return Boolean(pkg.dependencies?.remotion ?? pkg.devDependencies?.remotion);
  } catch {
    return false;
  }
}

export const remotion: EngineAdapter = {
  id: "remotion",
  label: "Remotion",
  assetDir: "public",
  detect: usesRemotion,
  async listRenders(projectDir) {
    const dir = path.join(projectDir, "out");
    if (!(await isDir(dir))) return [];
    const out: RenderFile[] = [];
    for (const name of await fs.readdir(dir)) {
      if (!name.toLowerCase().endsWith(".mp4")) continue;
      const abs = path.join(dir, name);
      const st = await fs.stat(abs);
      out.push({
        id: name.replace(/\.mp4$/i, ""),
        label: name.replace(/\.mp4$/i, ""),
        kind: "output",
        absPath: abs,
        createdAt: st.mtime,
        order: st.mtimeMs,
      });
    }
    return out;
  },
  async readTimeline() {
    return { tracks: [] };
  },
  async listAssets(projectDir): Promise<AssetFile[]> {
    const dir = path.join(projectDir, "public");
    if (!(await isDir(dir))) return [];
    const out: AssetFile[] = [];
    for (const abs of await walk(dir, 400)) {
      const st = await fs.stat(abs);
      out.push({ relPath: toPosix(path.relative(projectDir, abs)), absPath: abs, sizeBytes: st.size });
    }
    return out;
  },
  listCompositions,
  planRender,
};

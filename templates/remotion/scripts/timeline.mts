// Writes <render>.timeline.json next to each given render so the video studio can show
// voice lines, sound effects and scenes for that render.
//   npm run timeline -- Main out/v2.mp4
// Run it right after rendering, from the same source state.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COMPOSITIONS } from "../src/compositions";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Length of a PCM wav from its header, or null if it cannot be read.
async function wavSeconds(file: string): Promise<number | null> {
  try {
    const buf = await fs.readFile(file);
    if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
    let byteRate = 0;
    for (let p = 12; p + 8 <= buf.length; ) {
      const id = buf.toString("ascii", p, p + 4);
      const size = buf.readUInt32LE(p + 4);
      if (id === "fmt ") byteRate = buf.readUInt32LE(p + 16);
      if (id === "data" && byteRate > 0) return Math.min(size, buf.length - p - 8) / byteRate;
      p += 8 + size + (size % 2);
    }
  } catch {
    // Missing or unreadable file.
  }
  return null;
}

async function main() {
  const [composition, ...renders] = process.argv.slice(2);
  const build = COMPOSITIONS[composition ?? ""];
  if (!build || renders.length === 0) {
    console.error(`usage: npm run timeline -- <${Object.keys(COMPOSITIONS).join("|")}> <render.mp4> [...]`);
    process.exit(1);
  }

  const timeline = build();
  const lengths = new Map<string, number | null>();
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (!clip.src || track.kind !== "audio") continue;
      if (!lengths.has(clip.src)) lengths.set(clip.src, await wavSeconds(path.join(root, clip.src)));
      const len = lengths.get(clip.src);
      if (len) clip.end = Math.min(clip.end, clip.start + len);
    }
  }

  for (const render of renders) {
    const abs = path.resolve(render);
    if (!abs.toLowerCase().endsWith(".mp4")) throw new Error(`not an mp4: ${render}`);
    const out = abs.replace(/\.mp4$/i, ".timeline.json");
    await fs.writeFile(out, JSON.stringify({ composition, ...timeline }, null, 2) + "\n");
    const clips = timeline.tracks.reduce((n, t) => n + t.clips.length, 0);
    console.log(`${path.relative(root, out)}: ${timeline.scenes.length} scenes, ${clips} clips`);
  }
}

await main();

// Frames of the review marks, attached to the agent prompt as images so Claude sees what the
// user pointed at. Points give one frame; ranges give their first and last frame.
import fs from "node:fs/promises";
import type { EditItem } from "../../shared/contract.js";
import { readEdits } from "./edits.js";
import { frame, probe } from "./media.js";
import { findRender } from "./projects.js";
import type { RegistryEntry } from "./registry.js";

export interface BriefFrame {
  label: string; // e.g. "#3 start 00:00:12:04 (v5)"
  jpegBase64: string;
}

const MAX_FRAMES = 10;
const WIDTH = 640;

function timecode(frameNo: number, fps: number): string {
  const f = Math.round(fps);
  const ff = frameNo % f;
  const total = Math.floor(frameNo / f);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}:${pad(ff)}`;
}

// Frames of the marks with these numbers; all marks when none are given.
export async function briefFrames(entry: RegistryEntry, refs: number[] = []): Promise<BriefFrame[]> {
  const wanted = new Set(refs);
  const items = (await readEdits(entry.id)).items.filter((e) => !wanted.size || wanted.has(e.ref));
  const out: BriefFrame[] = [];
  // Most recent marks first when there are more than fit.
  const ordered = [...items].sort((a, b) => a.ref - b.ref);
  for (const e of ordered) {
    if (out.length >= MAX_FRAMES) break;
    try {
      out.push(...(await framesFor(entry, e)).slice(0, MAX_FRAMES - out.length));
    } catch {
      // A render that is gone or unreadable just gives no picture for that mark.
    }
  }
  return out;
}

async function framesFor(entry: RegistryEntry, e: EditItem): Promise<BriefFrame[]> {
  const render = await findRender(entry, e.renderId ?? undefined);
  if (!render) return [];
  const info = await probe(render.absPath);
  const fps = info.format?.fps ?? 30;
  const first = Math.floor(e.start * fps + 1e-3);
  const points: [string, number][] = [[e.end === undefined ? "" : "start", first]];
  if (e.end !== undefined) {
    const last = Math.max(first, Math.floor(e.end * fps + 1e-3) - 1);
    if (last !== first) points.push(["end", last]);
  }
  const out: BriefFrame[] = [];
  for (const [which, f] of points) {
    // Mid-frame time, as the player seeks, so rounding never lands on the previous frame.
    const file = await frame(render.absPath, (f + 0.5) / fps, WIDTH);
    out.push({
      label: `#${e.ref}${which ? ` ${which}` : ""} ${timecode(f, fps)} (${render.id})`,
      jpegBase64: (await fs.readFile(file)).toString("base64"),
    });
  }
  return out;
}

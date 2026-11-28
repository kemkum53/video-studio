// Exports: a finished render re-encoded for a platform with ffmpeg. Size and bitrate follow
// the preset, loudness is normalized in two passes (measure, then encode with the measured
// values). Files go to <project>/exports/ with a small JSON file describing them.
import fs from "node:fs/promises";
import path from "node:path";
import type { ExportInfo, ExportPresetId } from "../../shared/contract.js";
import { FFMPEG } from "./config.js";
import { isFile } from "./fsutil.js";
import { loudness, parseLoudnorm, probe } from "./media.js";
import { fileUrl, findRender } from "./projects.js";
import { run } from "./proc.js";
import type { RegistryEntry } from "./registry.js";

interface Preset {
  // Fixed frame (fit inside, black bars) or a limit on the longer side; neither keeps the size.
  frame?: [number, number];
  longSide?: number;
  crf: number;
  maxrateKbps?: number;
  audioKbps: number;
  lufs: number;
  truePeak: number;
}

export const PRESETS: Record<ExportPresetId, Preset> = {
  // Reels, TikTok, Shorts
  vertical: { frame: [1080, 1920], crf: 18, audioKbps: 192, lufs: -14, truePeak: -1 },
  youtube: { crf: 18, audioKbps: 192, lufs: -14, truePeak: -1 },
  // Small enough to send; WhatsApp re-encodes anything large itself.
  whatsapp: { longSide: 1280, crf: 28, maxrateKbps: 2500, audioKbps: 128, lufs: -16, truePeak: -1.5 },
};

export function isPreset(v: unknown): v is ExportPresetId {
  return typeof v === "string" && Object.hasOwn(PRESETS, v);
}

export const EXPORTS_DIR = "exports";
const STEP_TIMEOUT_MS = 60 * 60_000;

function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

function videoFilter(p: Preset, width: number, height: number): { vf: string; size: [number, number] } {
  if (p.frame) {
    const [w, h] = p.frame;
    return {
      vf: `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`,
      size: [w, h],
    };
  }
  if (p.longSide && Math.max(width, height) > p.longSide) {
    const k = p.longSide / Math.max(width, height);
    const size: [number, number] = [even(width * k), even(height * k)];
    return { vf: `scale=${size[0]}:${size[1]},setsar=1`, size };
  }
  return { vf: "setsar=1", size: [even(width), even(height)] };
}

export interface ExportHooks {
  signal: AbortSignal;
  phase(p: "measure" | "encode"): void;
  log(line: string): void;
  progress(p: number): void; // 0..1 of the encode
}

export class ExportError extends Error {}

export async function runExport(entry: RegistryEntry, renderId: string, presetId: ExportPresetId, hooks: ExportHooks): Promise<ExportInfo | null> {
  const render = await findRender(entry, renderId);
  if (!render) throw new ExportError(`render not found: ${renderId}`);
  const preset = PRESETS[presetId];
  const info = await probe(render.absPath);
  if (!info.format) throw new ExportError("the render has no video stream");

  const dir = path.join(entry.path, EXPORTS_DIR);
  await fs.mkdir(dir, { recursive: true });
  const name = `${render.id}-${presetId}.mp4`;
  const out = path.join(dir, name);
  const tmp = path.join(dir, `.${name}.part.mp4`);

  const lufsBefore = (await loudness(render.absPath).catch(() => null))?.lufs ?? null;
  let audioFilter: string | null = null;
  if (info.hasAudio) {
    hooks.phase("measure");
    const target = `I=${preset.lufs}:TP=${preset.truePeak}:LRA=11`;
    const lines: string[] = [];
    const pass1 = await run(FFMPEG, ["-hide_banner", "-nostats", "-i", render.absPath, "-vn", "-af", `loudnorm=${target}:print_format=json`, "-f", "null", "-"], {
      cwd: entry.path,
      signal: hooks.signal,
      timeoutMs: STEP_TIMEOUT_MS,
      onLine: (l) => lines.push(l),
    });
    if (hooks.signal.aborted) return null;
    const m = parseLoudnorm(lines.join("\n"));
    if (pass1.code !== 0 || !m) throw new ExportError(`loudness measurement failed (exit ${pass1.code})`);
    // -inf on a silent track: leave the sound as it is.
    if (Number.isFinite(Number(m.input_i))) {
      audioFilter =
        `loudnorm=${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}` +
        `:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
    }
  }

  hooks.phase("encode");
  const { vf, size } = videoFilter(preset, info.format.width, info.format.height);
  const args = ["-hide_banner", "-nostats", "-y", "-i", render.absPath, "-map", "0:v:0", "-vf", vf];
  args.push("-c:v", "libx264", "-preset", "medium", "-crf", String(preset.crf), "-pix_fmt", "yuv420p");
  if (preset.maxrateKbps) args.push("-maxrate", `${preset.maxrateKbps}k`, "-bufsize", `${preset.maxrateKbps * 2}k`);
  if (info.hasAudio) {
    args.push("-map", "0:a:0", "-c:a", "aac", "-b:a", `${preset.audioKbps}k`, "-ar", "48000");
    if (audioFilter) args.push("-af", audioFilter);
  }
  args.push("-movflags", "+faststart", "-progress", "pipe:1", tmp);
  hooks.log(`$ ffmpeg ${args.join(" ")}`);
  const totalUs = info.duration * 1e6;
  const res = await run(FFMPEG, args, {
    cwd: entry.path,
    signal: hooks.signal,
    timeoutMs: STEP_TIMEOUT_MS,
    onLine: (line) => {
      const p = /^out_time_us=(\d+)/.exec(line);
      if (p && totalUs > 0) hooks.progress(Math.min(1, Number(p[1]) / totalUs));
      else if (!/^[a-z_]+=/.test(line)) hooks.log(line);
    },
  });
  if (hooks.signal.aborted) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    return null;
  }
  if (res.code !== 0 || !(await isFile(tmp))) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw new ExportError(`encode failed (exit ${res.code})`);
  }
  await fs.rename(tmp, out);

  const lufsAfter = (await loudness(out).catch(() => null))?.lufs ?? null;
  const st = await fs.stat(out);
  const result: ExportInfo = {
    file: name,
    url: fileUrl(entry.id, `${EXPORTS_DIR}/${name}`),
    preset: presetId,
    renderId: render.id,
    sizeBytes: st.size,
    width: size[0],
    height: size[1],
    lufsBefore,
    lufsAfter,
    createdAt: st.mtime.toISOString(),
  };
  await fs.writeFile(path.join(dir, `${name}.json`), JSON.stringify(result, null, 2) + "\n");
  return result;
}

// Exports of a project, newest first. Only files with their description are listed.
export async function listExports(entry: RegistryEntry): Promise<ExportInfo[]> {
  const dir = path.join(entry.path, EXPORTS_DIR);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const out: ExportInfo[] = [];
  for (const n of names) {
    if (!n.endsWith(".mp4.json")) continue;
    try {
      const meta = JSON.parse(await fs.readFile(path.join(dir, n), "utf8")) as ExportInfo;
      if (!(await isFile(path.join(dir, meta.file)))) continue;
      out.push({ ...meta, url: fileUrl(entry.id, `${EXPORTS_DIR}/${meta.file}`) });
    } catch {
      // unreadable description; skip
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

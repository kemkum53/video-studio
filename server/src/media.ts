// ffmpeg/ffprobe helpers. Everything they produce is written under CACHE_DIR,
// never next to the source media, so imported projects stay untouched.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { CACHE_DIR, FFMPEG, FFPROBE, MEDIA_CONCURRENCY } from "./config.js";
import type { VideoFormat } from "../../shared/contract.js";

// ---------- concurrency ----------

let running = 0;
const waiting: Array<() => void> = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MEDIA_CONCURRENCY) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

interface RunResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

function run(cmd: string, args: string[]): Promise<RunResult> {
  return withSlot(
    () =>
      new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { windowsHide: true });
        const out: Buffer[] = [];
        let err = "";
        child.stdout.on("data", (d: Buffer) => out.push(d));
        child.stderr.on("data", (d: Buffer) => (err += d.toString()));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: err }));
      }),
  );
}

// ---------- cache keys ----------

async function fileKey(file: string, extra: string): Promise<string> {
  const st = await fs.stat(file);
  return createHash("sha1").update(`${file}|${st.size}|${st.mtimeMs}|${extra}`).digest("hex");
}

async function cachePath(kind: string, key: string, ext: string): Promise<string> {
  const dir = path.join(CACHE_DIR, kind, key.slice(0, 2));
  await fs.mkdir(dir, { recursive: true });
  return path.join(dir, `${key}.${ext}`);
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function cachedJson<T>(kind: string, file: string, extra: string, compute: () => Promise<T>): Promise<T> {
  const target = await cachePath(kind, await fileKey(file, extra), "json");
  if (await exists(target)) {
    return JSON.parse(await fs.readFile(target, "utf8")) as T;
  }
  const value = await compute();
  await fs.writeFile(target, JSON.stringify(value));
  return value;
}

// ---------- probe ----------

export interface ProbeResult {
  duration: number;
  format: VideoFormat | null;
  hasAudio: boolean;
}

function parseRate(rate: string | undefined): number {
  if (!rate) return 30;
  const [n, d] = rate.split("/").map(Number);
  if (!n || !d) return 30;
  return Math.round((n / d) * 1000) / 1000;
}

export function probe(file: string): Promise<ProbeResult> {
  return cachedJson("probe", file, "v1", async () => {
    const res = await run(FFPROBE, [
      "-v", "error",
      "-show_entries", "stream=codec_type,width,height,r_frame_rate:format=duration",
      "-of", "json",
      file,
    ]);
    if (res.code !== 0) throw new Error(`ffprobe failed for ${file}: ${res.stderr.trim()}`);
    const data = JSON.parse(res.stdout.toString()) as {
      streams?: Array<{ codec_type?: string; width?: number; height?: number; r_frame_rate?: string }>;
      format?: { duration?: string };
    };
    const video = data.streams?.find((s) => s.codec_type === "video" && s.width);
    return {
      duration: Number(data.format?.duration ?? 0),
      format: video ? { width: video.width!, height: video.height!, fps: parseRate(video.r_frame_rate) } : null,
      hasAudio: Boolean(data.streams?.some((s) => s.codec_type === "audio")),
    };
  });
}

// ---------- single frame ----------

export async function frame(file: string, t: number, width: number): Promise<string> {
  const safeT = Math.max(0, t);
  const target = await cachePath("frames", await fileKey(file, `${safeT.toFixed(3)}|${width}`), "jpg");
  if (await exists(target)) return target;
  // Past the start of the last frame ffmpeg finds nothing to write; step back a little.
  let stderr = "";
  for (const back of [0, 0.05, 0.25]) {
    const at = Math.max(0, safeT - back);
    const res = await run(FFMPEG, [
      "-v", "error",
      "-ss", at.toFixed(3),
      "-i", file,
      "-frames:v", "1",
      "-vf", `scale=${width}:-2`,
      "-q:v", "4",
      "-y", target,
    ]);
    if (res.code === 0 && (await exists(target))) return target;
    stderr = res.stderr.trim();
    if (at === 0) break;
  }
  throw new Error(`frame extraction failed for ${file} at ${safeT}s: ${stderr}`);
}

// ---------- waveform peaks ----------

export interface Peaks {
  rate: number; // buckets per second
  duration: number;
  peaks: number[]; // 0..1
}

const PEAK_RATE = 50;
const DECODE_RATE = 8000;

export function peaks(file: string): Promise<Peaks> {
  return cachedJson("peaks", file, `v1|${PEAK_RATE}`, async () => {
    const res = await run(FFMPEG, ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", String(DECODE_RATE), "-f", "s16le", "-"]);
    if (res.code !== 0) throw new Error(`audio decode failed for ${file}: ${res.stderr.trim()}`);
    const samples = new Int16Array(res.stdout.buffer, res.stdout.byteOffset, Math.floor(res.stdout.byteLength / 2));
    const perBucket = DECODE_RATE / PEAK_RATE;
    const count = Math.ceil(samples.length / perBucket);
    const out: number[] = new Array(count);
    let max = 0;
    for (let b = 0; b < count; b++) {
      let peak = 0;
      const end = Math.min(samples.length, (b + 1) * perBucket);
      for (let i = b * perBucket; i < end; i++) {
        const v = Math.abs(samples[i]);
        if (v > peak) peak = v;
      }
      out[b] = peak;
      if (peak > max) max = peak;
    }
    const norm = max || 1;
    return {
      rate: PEAK_RATE,
      duration: samples.length / DECODE_RATE,
      peaks: out.map((v) => Math.round((v / norm) * 1000) / 1000),
    };
  });
}

// ---------- loudness ----------

export interface LoudnormStats {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

// The JSON block ffmpeg's loudnorm filter prints at the end of a pass.
export function parseLoudnorm(output: string): LoudnormStats | null {
  const start = output.lastIndexOf("{");
  const end = output.lastIndexOf("}");
  if (start === -1 || end < start) return null;
  try {
    const v = JSON.parse(output.slice(start, end + 1)) as Partial<LoudnormStats>;
    return typeof v.input_i === "string" ? (v as LoudnormStats) : null;
  } catch {
    return null;
  }
}

function dbValue(s: string | undefined): number | null {
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

// Integrated loudness (LUFS) and true peak (dBTP) of a file, measured with loudnorm.
export function loudness(file: string): Promise<{ lufs: number | null; truePeak: number | null }> {
  return cachedJson("loudness", file, "v1", async () => {
    const info = await probe(file);
    if (!info.hasAudio) return { lufs: null, truePeak: null };
    const res = await run(FFMPEG, ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "loudnorm=print_format=json", "-f", "null", "-"]);
    if (res.code !== 0) throw new Error(`loudness measurement failed for ${file}: ${res.stderr.slice(-400)}`);
    const stats = parseLoudnorm(res.stderr);
    // Silence measures as -inf.
    return { lufs: dbValue(stats?.input_i), truePeak: dbValue(stats?.input_tp) };
  });
}

// ---------- cut detection ----------

export function detectCuts(file: string, threshold = 0.3): Promise<number[]> {
  return cachedJson("cuts", file, `v1|${threshold}`, async () => {
    const res = await run(FFMPEG, [
      "-v", "info",
      "-i", file,
      "-an",
      "-vf", `scale=180:-2,select='gt(scene,${threshold})',showinfo`,
      "-f", "null", "-",
    ]);
    if (res.code !== 0) throw new Error(`cut detection failed for ${file}: ${res.stderr.slice(-400)}`);
    const cuts: number[] = [];
    for (const m of res.stderr.matchAll(/pts_time:([0-9.]+)/g)) cuts.push(Number(m[1]));
    return cuts;
  });
}

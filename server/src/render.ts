// Studio-run renders. One queue for all projects, one render at a time (a render already
// uses every core). Jobs live in memory; the files they produce are the lasting result.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import type { CompositionInfo, ExportInfo, JobEvent, RenderJob, RenderQuality } from "../../shared/contract.js";
import { isPreset, runExport } from "./exporter.js";
import { adapterFor, findRender, requireEntry } from "./projects.js";
import { isFile } from "./fsutil.js";
import { run } from "./proc.js";

const LOG_LINES = 60;
const KEEP_FINISHED = 30;
const STEP_TIMEOUT_MS = 60 * 60_000;

const jobs: RenderJob[] = [];
const aborts = new Map<string, AbortController>();
const waiters = new Map<string, Array<(job: RenderJob) => void>>();
const listeners = new Set<(e: JobEvent) => void>();
let pumping = false;

export class RenderError extends Error {}

function emit(job: RenderJob): void {
  const e: JobEvent = { type: "job", job: { ...job, log: [...job.log] } };
  for (const fn of listeners) fn(e);
}

export function subscribeJobs(fn: (e: JobEvent) => void): () => void {
  listeners.add(fn);
  fn({ type: "jobs", jobs: listJobs() });
  return () => listeners.delete(fn);
}

export function listJobs(projectId?: string): RenderJob[] {
  return jobs.filter((j) => !projectId || j.projectId === projectId).map((j) => ({ ...j, log: [...j.log] }));
}

export async function compositions(projectId: string): Promise<CompositionInfo[]> {
  const entry = await requireEntry(projectId);
  return adapterFor(entry).listCompositions(entry.path);
}

export async function enqueue(
  projectId: string,
  opts: { quality?: unknown; composition?: unknown; requestedBy?: "user" | "agent" },
): Promise<RenderJob> {
  const entry = await requireEntry(projectId);
  const quality: RenderQuality = opts.quality === "draft" ? "draft" : "final";
  const composition = typeof opts.composition === "string" && opts.composition ? opts.composition : null;
  if (composition) {
    const known = await adapterFor(entry).listCompositions(entry.path);
    if (!known.some((c) => c.id === composition)) throw new RenderError(`unknown composition: ${composition}`);
  }
  const job: RenderJob = {
    id: randomUUID(),
    projectId,
    projectName: entry.name,
    kind: "render",
    quality,
    composition,
    exportPreset: null,
    sourceRender: null,
    requestedBy: opts.requestedBy ?? "user",
    status: "queued",
    phase: null,
    progress: 0,
    renderId: null,
    error: null,
    log: [],
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
  };
  return add(job);
}

export async function enqueueExport(
  projectId: string,
  opts: { preset?: unknown; renderId?: unknown; requestedBy?: "user" | "agent" },
): Promise<RenderJob> {
  const entry = await requireEntry(projectId);
  if (!isPreset(opts.preset)) throw new RenderError(`unknown export preset: ${String(opts.preset)}`);
  const render = await findRender(entry, typeof opts.renderId === "string" && opts.renderId ? opts.renderId : undefined);
  if (!render) throw new RenderError("no render to export");
  return add({
    id: randomUUID(),
    projectId,
    projectName: entry.name,
    kind: "export",
    quality: "final",
    composition: null,
    exportPreset: opts.preset,
    sourceRender: render.id,
    requestedBy: opts.requestedBy ?? "user",
    status: "queued",
    phase: null,
    progress: 0,
    renderId: null,
    error: null,
    log: [],
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
  });
}

// Results of finished exports, for whoever waits on one.
const exportResults = new Map<string, ExportInfo>();
export function exportResult(jobId: string): ExportInfo | undefined {
  return exportResults.get(jobId);
}

function add(job: RenderJob): RenderJob {
  jobs.push(job);
  // Forget old finished jobs.
  const finished = jobs.filter((j) => j.finishedAt);
  for (const old of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) {
    jobs.splice(jobs.indexOf(old), 1);
    exportResults.delete(old.id);
  }
  emit(job);
  void pump();
  return { ...job };
}

export function cancelJob(id: string): boolean {
  const job = jobs.find((j) => j.id === id);
  if (!job || job.finishedAt) return false;
  if (job.status === "queued") {
    finish(job, "canceled", null);
    return true;
  }
  aborts.get(id)?.abort();
  return true;
}

// Resolves when the job ends, whatever the outcome.
export function waitForJob(id: string): Promise<RenderJob> {
  const job = jobs.find((j) => j.id === id);
  if (!job) return Promise.reject(new RenderError("job not found"));
  if (job.finishedAt) return Promise.resolve({ ...job });
  return new Promise((resolve) => {
    const list = waiters.get(id) ?? [];
    list.push(resolve);
    waiters.set(id, list);
  });
}

function finish(job: RenderJob, status: RenderJob["status"], error: string | null): void {
  job.status = status;
  job.error = error;
  job.phase = null;
  job.finishedAt = new Date().toISOString();
  if (status === "done") job.progress = 1;
  emit(job);
  for (const fn of waiters.get(job.id) ?? []) fn({ ...job, log: [...job.log] });
  waiters.delete(job.id);
}

async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const job = jobs.find((j) => j.status === "queued");
      if (!job) break;
      await runJob(job);
    }
  } finally {
    pumping = false;
  }
}

function addLog(job: RenderJob, line: string): void {
  job.log.push(line.length > 400 ? `${line.slice(0, 400)}…` : line);
  if (job.log.length > LOG_LINES) job.log.splice(0, job.log.length - LOG_LINES);
}

async function runJob(job: RenderJob): Promise<void> {
  const abort = new AbortController();
  aborts.set(job.id, abort);
  job.status = "running";
  job.startedAt = new Date().toISOString();
  emit(job);

  // Progress lines can arrive many times a second; send at most a few updates per second.
  let lastEmit = 0;
  const throttled = () => {
    const now = Date.now();
    if (now - lastEmit > 250) {
      lastEmit = now;
      emit(job);
    }
  };

  try {
    const entry = await requireEntry(job.projectId);
    if (job.kind === "export") {
      const res = await runExport(entry, job.sourceRender ?? "", job.exportPreset ?? "youtube", {
        signal: abort.signal,
        phase: (p) => {
          job.phase = p;
          emit(job);
        },
        log: (l) => addLog(job, l),
        progress: (p) => {
          job.progress = Math.max(job.progress, p);
          throttled();
        },
      });
      if (!res || abort.signal.aborted) return finish(job, "canceled", null);
      exportResults.set(job.id, res);
      job.renderId = res.file;
      return finish(job, "done", null);
    }
    const adapter = adapterFor(entry);
    const plan = await adapter.planRender(entry.path, {
      quality: job.quality,
      composition: job.composition ?? undefined,
    });
    job.renderId = plan.renderId;
    emit(job);

    for (const step of plan.steps) {
      if (abort.signal.aborted) break;
      job.phase = step.label;
      addLog(job, `$ ${step.cmd} ${step.args.join(" ")}`);
      emit(job);
      const res = await run(step.cmd, step.args, {
        cwd: plan.cwd,
        signal: abort.signal,
        timeoutMs: STEP_TIMEOUT_MS,
        onLine: (line) => {
          if (step.label === "render") {
            const p = plan.progress(line);
            if (p !== null) job.progress = Math.max(job.progress, p);
          }
          if (!line.startsWith("@hf-progress")) addLog(job, line);
          throttled();
        },
      });
      if (abort.signal.aborted) break;
      if (res.code !== 0) {
        // A failed timeline export leaves a usable render; note it and carry on.
        if (step.label === "timeline") {
          addLog(job, `timeline export failed (${res.code})`);
          continue;
        }
        throw new RenderError(`${step.label} failed (exit ${res.code})`);
      }
    }

    if (abort.signal.aborted) {
      await fs.rm(plan.output, { force: true }).catch(() => undefined);
      finish(job, "canceled", null);
      return;
    }
    if (!(await isFile(plan.output))) throw new RenderError("render finished but wrote no file");
    await writeSnapshotTimeline(job, plan.output);
    finish(job, "done", null);
  } catch (err) {
    finish(job, abort.signal.aborted ? "canceled" : "failed", abort.signal.aborted ? null : (err as Error).message);
  } finally {
    aborts.delete(job.id);
  }
}

// When the project did not write a timeline file for this render, keep what the engine
// reads from the source right now: it is the source the render was made from.
async function writeSnapshotTimeline(job: RenderJob, output: string): Promise<void> {
  const sidecar = output.replace(/\.mp4$/i, ".timeline.json");
  if (await isFile(sidecar)) return;
  try {
    const entry = await requireEntry(job.projectId);
    const data = await adapterFor(entry).readTimeline(entry.path);
    if (!data.tracks.length) return;
    await fs.writeFile(sidecar, JSON.stringify({ version: 1, source: "studio", tracks: data.tracks }, null, 2) + "\n");
  } catch (err) {
    addLog(job, `timeline snapshot skipped: ${(err as Error).message}`);
  }
}

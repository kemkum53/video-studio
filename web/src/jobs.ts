// Render jobs from the studio queue, kept live over one shared EventSource.
import { useSyncExternalStore } from "react";
import type { JobEvent, RenderJob } from "../../shared/contract";

let jobs: RenderJob[] = [];
let source: EventSource | null = null;
const listeners = new Set<() => void>();
const finishListeners = new Set<(job: RenderJob) => void>();

function apply(e: JobEvent): void {
  if (e.type === "jobs") {
    jobs = e.jobs;
  } else {
    const prev = jobs.find((j) => j.id === e.job.id);
    jobs = prev ? jobs.map((j) => (j.id === e.job.id ? e.job : j)) : [...jobs, e.job];
    if (e.job.finishedAt && !prev?.finishedAt) for (const fn of finishListeners) fn(e.job);
  }
  for (const fn of listeners) fn();
}

function connect(): void {
  if (source) return;
  source = new EventSource("/api/jobs/stream");
  source.onmessage = (m) => apply(JSON.parse(m.data as string) as JobEvent);
}

export function useJobs(projectId?: string): RenderJob[] {
  const all = useSyncExternalStore(
    (fn) => {
      connect();
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => jobs,
  );
  return projectId ? all.filter((j) => j.projectId === projectId) : all;
}

// Called once for every job that finishes while the page is open.
export function onJobFinished(fn: (job: RenderJob) => void): () => void {
  connect();
  finishListeners.add(fn);
  return () => finishListeners.delete(fn);
}

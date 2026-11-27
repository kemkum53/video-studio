import type { EditItem, ProjectDetail, ProjectSummary, Timeline } from "../../shared/contract";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let code = "http_error";
    let message = res.statusText;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      code = body.error ?? code;
      message = body.message ?? message;
    } catch {
      // non-JSON error body
    }
    throw new ApiError(res.status, code, message);
  }
  return (await res.json()) as T;
}

export const api = {
  projects: () => request<ProjectSummary[]>("/api/projects"),
  project: (id: string) => request<ProjectDetail>(`/api/projects/${id}`),
  timeline: (id: string, renderId?: string) =>
    request<Timeline>(`/api/projects/${id}/timeline${renderId ? `?render=${encodeURIComponent(renderId)}` : ""}`),
  importProject: (path: string) =>
    request<{ created: boolean; project: ProjectSummary }>("/api/projects/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path }),
    }),
  edits: (id: string) => request<EditItem[]>(`/api/projects/${id}/edits`),
  saveEdits: (id: string, items: EditItem[]) =>
    request<EditItem[]>(`/api/projects/${id}/edits`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items }),
    }),
  peaks: (id: string, src: string) =>
    request<{ rate: number; duration: number; peaks: number[] }>(
      `/api/projects/${id}/peaks?src=${encodeURIComponent(src)}`,
    ),
};

export function frameUrl(projectId: string, opts: { render?: string | null; t?: number; w?: number }): string {
  const q = new URLSearchParams();
  if (opts.render) q.set("render", opts.render);
  if (opts.t !== undefined) q.set("t", opts.t.toFixed(2));
  q.set("w", String(opts.w ?? 320));
  return `/api/projects/${projectId}/frame?${q.toString()}`;
}

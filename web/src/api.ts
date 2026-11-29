import type {
  ChatState,
  EditItem,
  EditList,
  ProjectDetail,
  ProjectSummary,
  ProviderInput,
  ProviderTest,
  SettingsView,
  SnapshotInfo,
  Timeline,
  NewEngine,
  NewFormat,
  CompositionInfo,
  PermissionDecision,
  RenderJob,
  RenderQuality,
  ExportInfo,
  ExportPresetId,
  Loudness,
  VersionInfo,
  StyleInfo,
  CatalogBlock,
} from "../../shared/contract";
import { getLang } from "./i18n";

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

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  projects: () => request<ProjectSummary[]>("/api/projects"),
  project: (id: string) => request<ProjectDetail>(`/api/projects/${id}`),
  timeline: (id: string, renderId?: string) =>
    request<Timeline>(`/api/projects/${id}/timeline${renderId ? `?render=${encodeURIComponent(renderId)}` : ""}`),
  importProject: (path: string, mode: "copy" | "link") =>
    request<{ created: boolean; project: ProjectSummary }>("/api/projects/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, mode }),
    }),
  createProject: (input: { name: string; engine?: NewEngine; format?: NewFormat; style?: string }) =>
    request<{ created: boolean; project: ProjectSummary }>("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    }),
  styles: () => request<StyleInfo[]>("/api/styles"),
  importStyles: (input: { path?: string; url?: string }) => request<{ styles: StyleInfo[] }>("/api/styles", json("POST", input)),
  startStyleUpload: () => request<{ token: string }>("/api/styles/uploads", json("POST")),
  uploadStyleFile: (token: string, rel: string, file: File) =>
    request<{ ok: true }>(`/api/styles/uploads/${token}?path=${encodeURIComponent(rel)}`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    }),
  finishStyleUpload: (token: string) => request<{ styles: StyleInfo[] }>(`/api/styles/uploads/${token}/import`, json("POST")),
  deleteStyle: (id: string) => request<{ ok: true }>(`/api/styles/${encodeURIComponent(id)}`, json("DELETE")),
  saveAsStyle: (projectId: string, title: string) =>
    request<{ style: StyleInfo }>(`/api/projects/${encodeURIComponent(projectId)}/style`, json("POST", { title })),
  catalog: () => request<CatalogBlock[]>("/api/catalog"),
  useFootage: (projectId: string, path: string) =>
    request<{ files: number; duration: number }>(`/api/projects/${encodeURIComponent(projectId)}/footage`, json("POST", { path })),
  addBlock: (projectId: string, name: string, at: number) =>
    request<{ block: CatalogBlock; written: string[]; snippet: string; note: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/blocks`,
      json("POST", { name, at }),
    ),
  deleteProject: (id: string) =>
    request<{ ok: true; removed: "unlinked" | "deleted" }>(`/api/projects/${encodeURIComponent(id)}`, json("DELETE")),
  edits: (id: string) => request<EditList>(`/api/projects/${id}/edits`),
  saveEdits: (id: string, items: EditItem[]) =>
    request<EditList>(`/api/projects/${id}/edits`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items }),
    }),
  chat: (id: string) => request<ChatState>(`/api/projects/${id}/chat`),
  sendChat: (id: string, text: string, brief?: string, editRefs?: number[]) =>
    request<{ ok: true }>(`/api/projects/${id}/chat`, json("POST", { text, brief, editRefs, lang: getLang() })),
  createSample: () =>
    request<{ created: boolean; project: ProjectSummary }>("/api/projects/sample", json("POST", { lang: getLang() })),
  exports: (id: string) => request<ExportInfo[]>(`/api/projects/${id}/exports`),
  exportRender: (id: string, preset: ExportPresetId, renderId: string) =>
    request<RenderJob>(`/api/projects/${id}/exports`, json("POST", { preset, renderId })),
  loudness: (id: string, renderId: string) =>
    request<Loudness>(`/api/projects/${id}/loudness?render=${encodeURIComponent(renderId)}`),
  versions: (id: string) => request<VersionInfo[]>(`/api/projects/${id}/versions`),
  uploadAsset: (id: string, file: File) =>
    request<{ path: string; sizeBytes: number }>(`/api/projects/${id}/assets?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    }),
  answerPermission: (id: string, requestId: string, decision: PermissionDecision) =>
    request<{ ok: boolean }>(`/api/projects/${id}/chat/permission`, json("POST", { id: requestId, decision })),
  setClipText: (id: string, clipId: string, text: string) =>
    request<{ ok: boolean; snapshot: string }>(`/api/projects/${id}/clip-text`, json("POST", { clipId, text })),
  compositions: (id: string) => request<CompositionInfo[]>(`/api/projects/${id}/compositions`),
  render: (id: string, quality: RenderQuality, composition?: string) =>
    request<RenderJob>(`/api/projects/${id}/renders`, json("POST", { quality, composition })),
  cancelJob: (jobId: string) => request<{ ok: boolean }>(`/api/jobs/${jobId}/cancel`, json("POST")),
  stopChat: (id: string) => request<{ stopped: boolean }>(`/api/projects/${id}/chat/stop`, json("POST")),
  resetChat: (id: string) => request<ChatState>(`/api/projects/${id}/chat/reset`, json("POST")),
  snapshots: (id: string) => request<SnapshotInfo[]>(`/api/projects/${id}/snapshots`),
  restoreSnapshot: (id: string, sid: string) =>
    request<{ restored: number; backup: SnapshotInfo }>(`/api/projects/${id}/snapshots/${sid}/restore`, json("POST")),
  settings: () => request<SettingsView>("/api/settings"),
  connectInfo: () => request<{ bridge: string | null }>("/api/connect"),
  addProvider: (input: ProviderInput) => request<SettingsView>("/api/settings/providers", json("POST", input)),
  updateProvider: (pid: string, input: ProviderInput) =>
    request<SettingsView>(`/api/settings/providers/${pid}`, json("PUT", input)),
  deleteProvider: (pid: string) => request<SettingsView>(`/api/settings/providers/${pid}`, json("DELETE")),
  setActiveProvider: (pid: string) => request<SettingsView>("/api/settings/active", json("PUT", { id: pid })),
  testProvider: (pid: string) => request<ProviderTest>(`/api/settings/providers/${pid}/test`, json("POST")),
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

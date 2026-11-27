// Engine-neutral data contract between the studio server and the web UI.
// The UI only ever sees these shapes. Each engine adapter (HyperFrames, Remotion, ...)
// translates its own project layout into them, so the engine can be swapped
// without touching the front end.

export interface VideoFormat {
  width: number;
  height: number;
  fps: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  engine: string; // adapter id, e.g. "hyperframes"
  engineLabel: string;
  source: "imported" | "native";
  path: string;
  format: VideoFormat | null;
  duration: number | null; // seconds, from the latest render
  renderCount: number;
  latestRenderId: string | null;
  updatedAt: string | null; // ISO time of the latest render
}

export interface Render {
  id: string; // stable within the project, e.g. "v11" or "v19-tr"
  label: string;
  kind: "version" | "draft" | "output";
  url: string; // streamable file URL (supports range requests)
  duration: number;
  format: VideoFormat;
  sizeBytes: number;
  createdAt: string;
}

export interface Scene {
  id: string;
  label: string;
  start: number; // seconds
  end: number;
  notes?: string;
  source: "manifest" | "detected";
}

export interface GainPoint {
  t: number; // seconds, relative to the clip start
  v: number; // linear gain
}

export type ClipKind = "audio" | "video" | "image" | "text";

export interface Clip {
  id: string;
  label: string;
  kind: ClipKind;
  start: number;
  end: number;
  src?: string; // project-relative path of the media, if any
  url?: string; // streamable URL of the media, if any
  mediaStart?: number; // offset into the source media
  volume?: number;
  gain?: GainPoint[];
}

export type TrackKind = "video" | "image" | "voice" | "music" | "audio" | "caption";

export interface Track {
  id: string;
  label: string;
  kind: TrackKind;
  clips: Clip[];
}

export interface Marker {
  t: number;
  label: string;
  kind: "beat" | "cut" | "note";
}

export interface Timeline {
  projectId: string;
  duration: number;
  format: VideoFormat;
  scenes: Scene[];
  sceneSource: "manifest" | "detected" | "none";
  tracks: Track[];
  markers: Marker[];
}

export type AssetKind = "image" | "audio" | "video" | "font" | "other";

export interface Asset {
  path: string; // project-relative
  name: string;
  kind: AssetKind;
  url: string;
  sizeBytes: number;
}

export interface ProjectDetail {
  project: ProjectSummary;
  renders: Render[];
  assets: Asset[];
}

// ---------- edit notes ----------
// Review marks the user places on the timeline. They are stored by the studio
// (data/projects/<id>/edits.json), not in the project, and are handed to the
// agent as a structured edit list.

export type EditKind = "marker" | "cut" | "trim" | "note";

export interface EditItem {
  id: string;
  kind: EditKind;
  start: number; // seconds
  end?: number; // seconds, exclusive; set for "trim" and range notes
  note: string;
  renderId: string | null; // render the mark was placed on
  createdAt: string;
  updatedAt: string;
}

import type { Marker, Track, VideoFormat } from "../../../shared/contract.js";

export interface RenderFile {
  id: string;
  label: string;
  kind: "version" | "draft" | "output";
  absPath: string; // file played in the UI
  createdAt: Date;
  order: number; // higher = newer
}

export interface AssetFile {
  relPath: string; // relative to the project root
  absPath: string;
  sizeBytes: number;
}

export interface EngineTimeline {
  format?: Partial<VideoFormat>;
  duration?: number;
  // Clip `src` values are project-relative paths.
  tracks: Track[];
  markers?: Marker[];
}

// One adapter per video engine. The studio core and the UI never look inside
// an engine's files directly; adding a new engine means adding one of these.
export interface EngineAdapter {
  id: string;
  label: string;
  assetDir: string; // where files the user uploads go, relative to the project folder
  detect(projectDir: string): Promise<boolean>;
  listRenders(projectDir: string): Promise<RenderFile[]>;
  readTimeline(projectDir: string): Promise<EngineTimeline>;
  listAssets(projectDir: string): Promise<AssetFile[]>;
  // Video compositions the project can render; the first is the default.
  listCompositions(projectDir: string): Promise<Composition[]>;
  planRender(projectDir: string, opts: RenderOptions): Promise<RenderPlan>;
  // Optional: write a clip's new text into the source. Clips marked editable.text support it.
  setClipText?(projectDir: string, clipId: string, text: string): Promise<void>;
}

// ---------- rendering ----------

export type RenderQuality = "draft" | "final";

export interface Composition {
  id: string;
  still: boolean; // single-frame compositions (sheets, posters) are not offered for video renders
}

export interface Step {
  label: "install" | "render" | "timeline";
  cmd: string;
  args: string[];
}

// What the studio runs to produce one render. Steps run in order in `cwd`; the render
// step reports progress through `progress(line)`.
export interface RenderPlan {
  cwd: string;
  steps: Step[];
  output: string; // absolute path of the file the render step writes
  renderId: string; // id the adapter's listRenders() will give that file
  progress(line: string): number | null; // 0..1 when the line carries progress
}

export interface RenderOptions {
  quality: RenderQuality;
  composition?: string;
}

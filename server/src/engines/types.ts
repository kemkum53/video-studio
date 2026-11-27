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
  detect(projectDir: string): Promise<boolean>;
  listRenders(projectDir: string): Promise<RenderFile[]>;
  readTimeline(projectDir: string): Promise<EngineTimeline>;
  listAssets(projectDir: string): Promise<AssetFile[]>;
}

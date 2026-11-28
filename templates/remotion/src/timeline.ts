// Timeline export for the video studio. scripts/timeline.mts writes it next to a
// render as <name>.timeline.json so the studio can show voice lines, sound effects
// and scenes for that exact render. Times are seconds; media paths are relative to
// the project root.

// A sound cue: [frame, file inside public/, volume].
export type Cue = [frame: number, file: string, volume?: number];

export interface TimelineClip {
  id: string;
  label: string;
  kind: "audio" | "text";
  start: number;
  end: number;
  src?: string;
  text?: string;
  volume?: number;
}

export interface TimelineTrack {
  id: string;
  label: string;
  kind: "voice" | "caption" | "music" | "audio";
  clips: TimelineClip[];
}

export interface TimelineScene {
  id: string;
  label: string;
  start: number;
  end: number;
}

export interface StudioTimeline {
  version: 1;
  fps: number;
  duration: number;
  scenes: TimelineScene[];
  tracks: TimelineTrack[];
}

interface Line {
  text: string;
  start: number;
  end: number;
  file?: string; // relative to public/, as passed to staticFile()
}

const publicPath = (file: string) => `public/${file}`;

// Voice lines with their audio files; lines without audio become a caption track.
export const lineTrack = (lines: Line[]): TimelineTrack => {
  const voiced = lines.some((l) => l.file);
  return {
    id: voiced ? "voice" : "captions",
    label: voiced ? "Voice" : "Captions",
    kind: voiced ? "voice" : "caption",
    clips: lines.map((l, i) => ({
      id: `line-${i + 1}`,
      label: `${i + 1}`,
      kind: l.file ? "audio" : "text",
      start: l.start,
      end: l.end,
      src: l.file ? publicPath(l.file) : undefined,
      text: l.text,
    })),
  };
};

// Each cue is shown as up to 60 frames long; the export script trims it to the real
// length of its wav file.
export const sfxTrack = (cues: Cue[], fps: number): TimelineTrack => ({
  id: "sfx",
  label: "SFX",
  kind: "audio",
  clips: [...cues]
    .sort((a, b) => a[0] - b[0])
    .map(([frame, file, volume = 0.8], i) => ({
      id: `sfx-${i + 1}`,
      label: file.replace(/^.*\//, "").replace(/\.[a-z0-9]+$/i, ""),
      kind: "audio",
      start: frame / fps,
      end: (frame + 60) / fps,
      src: publicPath(file),
      volume,
    })),
});

// Scenes as [fromFrame, toFrame, label].
export const sceneList = (scenes: [number, number, string][], fps: number): TimelineScene[] =>
  scenes.map(([from, to, label], i) => ({ id: `s${i + 1}`, label, start: from / fps, end: to / fps }));

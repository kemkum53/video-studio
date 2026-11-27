import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import type { Clip, Scene, Timeline as TimelineData, Track, TrackKind } from "../../../shared/contract";
import { api, frameUrl } from "../api";
import { timecode } from "../format";
import { useFrame, usePlaying } from "../playhead";
import type { PlayerController } from "./controller";
import type { Selection } from "./types";

const HEADER_W = 132;
const RULER_H = 26;
const SCENE_H = 64;
const STRIP_H = 54;
const AUDIO_H = 46;
const CAPTION_H = 30;

export const TRACK_LABEL: Record<TrackKind, string> = {
  video: "Video",
  image: "Görsel",
  caption: "Katman",
  voice: "Seslendirme",
  music: "Müzik",
  audio: "Ses",
};

interface Props {
  projectId: string;
  renderId: string | null;
  data: TimelineData;
  controller: PlayerController;
  selection: Selection;
  onSelect: (s: Selection) => void;
  pxPerSec: number;
  onZoom: (pxPerSec: number) => void;
}

export function sceneName(scene: Scene, index: number): string {
  return scene.label ? `${index + 1}  ${scene.label}` : `Sahne ${index + 1}`;
}

export function Timeline({ projectId, renderId, data, controller, selection, onSelect, pxPerSec, onZoom }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const headersRef = useRef<HTMLDivElement>(null);
  const width = Math.max(1, data.duration * pxPerSec);
  const aspect = data.format.width / data.format.height;

  // Ctrl + wheel zooms around the cursor.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left + el.scrollLeft;
      const t = x / pxPerSec;
      const next = clampZoom(pxPerSec * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
      onZoom(next);
      requestAnimationFrame(() => {
        el.scrollLeft = t * next - (e.clientX - rect.left);
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pxPerSec, onZoom]);

  const scrubFrom = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const seek = (clientX: number) => {
      const x = clientX - rect.left + el.scrollLeft;
      controller.seekTime(Math.max(0, Math.min(data.duration, x / pxPerSec)));
    };
    controller.pause();
    seek(e.clientX);
    const move = (ev: PointerEvent) => seek(ev.clientX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const rows: Array<{ key: string; label: string; height: number; render: () => ReactNode }> = [];
  rows.push({
    key: "scenes",
    label: data.sceneSource === "detected" ? "Sahneler · otomatik" : "Sahneler",
    height: SCENE_H,
    render: () => (
      <SceneTrack
        scenes={data.scenes}
        projectId={projectId}
        renderId={renderId}
        pxPerSec={pxPerSec}
        selectedId={selection?.kind === "scene" ? selection.id : null}
        onSelect={(s) => {
          onSelect({ kind: "scene", id: s.id });
          controller.pause();
          controller.seekTime(s.start);
        }}
      />
    ),
  });
  rows.push({
    key: "strip",
    label: "Görüntü",
    height: STRIP_H,
    render: () => (
      <Filmstrip projectId={projectId} renderId={renderId} duration={data.duration} pxPerSec={pxPerSec} aspect={aspect} />
    ),
  });
  for (const track of packTracks(data.tracks)) {
    const isAudio = track.kind === "voice" || track.kind === "music" || track.kind === "audio";
    rows.push({
      key: track.id,
      label: TRACK_LABEL[track.kind],
      height: isAudio ? AUDIO_H : CAPTION_H,
      render: () => (
        <ClipTrack
          track={track}
          projectId={projectId}
          pxPerSec={pxPerSec}
          isAudio={isAudio}
          selectedId={selection?.kind === "clip" ? selection.id : null}
          onSelect={(c) => onSelect({ kind: "clip", id: c.id })}
        />
      ),
    });
  }

  return (
    <div className="timeline">
      <div className="timeline-toolbar">
        <span className="muted small">Yakınlaştırma</span>
        <input
          type="range"
          min={Math.log(MIN_ZOOM)}
          max={Math.log(MAX_ZOOM)}
          step={0.01}
          value={Math.log(pxPerSec)}
          onChange={(e) => onZoom(Math.exp(Number(e.target.value)))}
        />
        <span className="muted small">{Math.round(pxPerSec)} px/sn</span>
      </div>
      <div className="timeline-body">
        <div className="track-headers" style={{ width: HEADER_W }} ref={headersRef}>
          <div style={{ height: RULER_H }} />
          {rows.map((r) => (
            <div key={r.key} className="track-header" style={{ height: r.height }}>
              {r.label}
            </div>
          ))}
        </div>
        <div
          className="timeline-scroll"
          ref={scrollRef}
          onScroll={(e) => {
            if (headersRef.current) headersRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
        >
          <div className="timeline-content" style={{ width }}>
            <div className="ruler" style={{ height: RULER_H }} onPointerDown={scrubFrom}>
              <Ruler duration={data.duration} pxPerSec={pxPerSec} fps={data.format.fps} />
            </div>
            {rows.map((r) => (
              <div key={r.key} className="track-row" style={{ height: r.height }}>
                {r.render()}
              </div>
            ))}
            <Playhead controller={controller} pxPerSec={pxPerSec} scrollRef={scrollRef} onPointerDown={scrubFrom} />
          </div>
        </div>
      </div>
    </div>
  );
}

// Engines may put every clip on its own track (HyperFrames does). For display, clips
// of the same kind that never overlap share a row; the engine data stays as it is.
function packTracks(tracks: Track[]): Track[] {
  const order: TrackKind[] = ["video", "image", "caption", "voice", "music", "audio"];
  const out: Track[] = [];
  for (const kind of order) {
    const clips = tracks.filter((t) => t.kind === kind).flatMap((t) => t.clips);
    clips.sort((a, b) => a.start - b.start);
    const lanes: Track[] = [];
    for (const c of clips) {
      const lane = lanes.find((l) => l.clips[l.clips.length - 1].end <= c.start + 1e-3);
      if (lane) lane.clips.push(c);
      else lanes.push({ id: `${kind}-${lanes.length}`, label: "", kind, clips: [c] });
    }
    out.push(...lanes);
  }
  return out;
}

export const MIN_ZOOM = 4;
export const MAX_ZOOM = 600;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

// ---------- ruler ----------

const STEPS = [1 / 30, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];

function Ruler({ duration, pxPerSec, fps }: { duration: number; pxPerSec: number; fps: number }) {
  const major = STEPS.find((s) => s * pxPerSec >= 70) ?? 120;
  const minor = major / 5;
  const ticks = useMemo(() => {
    const out: Array<{ t: number; major: boolean }> = [];
    const count = Math.floor(duration / minor);
    for (let i = 0; i <= count && out.length < 4000; i++) {
      const t = i * minor;
      out.push({ t, major: i % 5 === 0 });
    }
    return out;
  }, [duration, minor]);
  return (
    <>
      {ticks.map((tk) => (
        <div key={tk.t} className={`tick ${tk.major ? "major" : ""}`} style={{ left: tk.t * pxPerSec }}>
          {tk.major && <span>{major < 1 ? timecode(Math.round(tk.t * fps), fps).slice(3) : formatRuler(tk.t)}</span>}
        </div>
      ))}
    </>
  );
}

function formatRuler(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.round(t % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ---------- playhead ----------

function Playhead({
  controller,
  pxPerSec,
  scrollRef,
  onPointerDown,
}: {
  controller: PlayerController;
  pxPerSec: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const frame = useFrame(controller.store);
  const playing = usePlaying(controller.store);
  const x = controller.frameToTime(frame) * pxPerSec;

  // Follow the playhead while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing) return;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - 60);
  }, [x, playing, scrollRef]);

  return (
    <div className="playhead" style={{ transform: `translateX(${x}px)` }}>
      <div className="playhead-handle" onPointerDown={onPointerDown} />
    </div>
  );
}

// ---------- scenes ----------

function SceneTrack({
  scenes,
  projectId,
  renderId,
  pxPerSec,
  selectedId,
  onSelect,
}: {
  scenes: Scene[];
  projectId: string;
  renderId: string | null;
  pxPerSec: number;
  selectedId: string | null;
  onSelect: (s: Scene) => void;
}) {
  return (
    <>
      {scenes.map((s, i) => {
        const w = Math.max(2, (s.end - s.start) * pxPerSec);
        return (
          <button
            key={s.id}
            className={`scene-clip ${selectedId === s.id ? "selected" : ""}`}
            style={{ left: s.start * pxPerSec, width: w }}
            title={sceneName(s, i)}
            onClick={() => onSelect(s)}
          >
            {w > 40 && (
              <img src={frameUrl(projectId, { render: renderId, t: (s.start + s.end) / 2, w: 160 })} alt="" loading="lazy" />
            )}
            {w > 28 && <span className="scene-label">{sceneName(s, i)}</span>}
          </button>
        );
      })}
    </>
  );
}

// ---------- filmstrip ----------

function Filmstrip({
  projectId,
  renderId,
  duration,
  pxPerSec,
  aspect,
}: {
  projectId: string;
  renderId: string | null;
  duration: number;
  pxPerSec: number;
  aspect: number;
}) {
  const thumbW = Math.round((STRIP_H - 6) * aspect);
  const thumbs = useMemo(() => {
    const step = Math.max(thumbW / pxPerSec, duration / 160);
    const out: number[] = [];
    for (let t = 0; t < duration; t += step) out.push(Math.round(t * 10) / 10);
    return { step, times: out };
  }, [thumbW, pxPerSec, duration]);
  return (
    <>
      {thumbs.times.map((t) => (
        <img
          key={t}
          className="strip-thumb"
          src={frameUrl(projectId, { render: renderId, t, w: 96 })}
          style={{ left: t * pxPerSec, width: thumbs.step * pxPerSec }}
          alt=""
          loading="lazy"
        />
      ))}
    </>
  );
}

// ---------- clips ----------

function ClipTrack({
  track,
  projectId,
  pxPerSec,
  isAudio,
  selectedId,
  onSelect,
}: {
  track: Track;
  projectId: string;
  pxPerSec: number;
  isAudio: boolean;
  selectedId: string | null;
  onSelect: (c: Clip) => void;
}) {
  return (
    <>
      {track.clips.map((c) => {
        const w = Math.max(2, (c.end - c.start) * pxPerSec);
        return (
          <button
            key={c.id}
            className={`clip clip-${track.kind} ${selectedId === c.id ? "selected" : ""}`}
            style={{ left: c.start * pxPerSec, width: w }}
            title={c.label}
            onClick={() => onSelect(c)}
          >
            {isAudio && c.src && <Waveform projectId={projectId} clip={c} width={w} />}
            {isAudio && c.gain && c.gain.length > 1 && <GainLine clip={c} width={w} />}
            <span className="clip-label">{c.label}</span>
          </button>
        );
      })}
    </>
  );
}

type PeakData = { rate: number; duration: number; peaks: number[] };
const peakCache = new Map<string, Promise<PeakData>>();

function usePeaks(projectId: string, src: string | undefined): PeakData | null {
  const [data, setData] = useState<PeakData | null>(null);
  useEffect(() => {
    if (!src) return;
    const key = `${projectId}|${src}`;
    let p = peakCache.get(key);
    if (!p) {
      p = api.peaks(projectId, src);
      peakCache.set(key, p);
    }
    let alive = true;
    p.then((d) => alive && setData(d)).catch(() => peakCache.delete(key));
    return () => {
      alive = false;
    };
  }, [projectId, src]);
  return data;
}

function Waveform({ projectId, clip, width }: { projectId: string; clip: Clip; width: number }) {
  const data = usePeaks(projectId, clip.src);
  const ref = useRef<HTMLCanvasElement>(null);
  const h = AUDIO_H - 4;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !data) return;
    const cw = Math.min(4096, Math.max(1, Math.round(width)));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = cw * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cw, h);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    const startB = (clip.mediaStart ?? 0) * data.rate;
    const lenB = (clip.end - clip.start) * data.rate;
    const mid = h / 2;
    for (let x = 0; x < cw; x++) {
      const b0 = Math.floor(startB + (x / cw) * lenB);
      const b1 = Math.max(b0 + 1, Math.floor(startB + ((x + 1) / cw) * lenB));
      let peak = 0;
      for (let b = b0; b < b1 && b < data.peaks.length; b++) if (data.peaks[b] > peak) peak = data.peaks[b];
      const ph = Math.max(0.5, peak * (h / 2 - 2));
      ctx.fillRect(x, mid - ph, 1, ph * 2);
    }
  }, [data, width, clip.mediaStart, clip.start, clip.end, h]);
  return <canvas ref={ref} className="waveform" style={{ width: "100%", height: h }} />;
}

function GainLine({ clip, width }: { clip: Clip; width: number }) {
  const len = clip.end - clip.start;
  const pts = clip.gain!;
  const max = Math.max(...pts.map((p) => p.v), 0.0001);
  const h = AUDIO_H - 6;
  const d = pts.map((p) => `${((p.t / len) * width).toFixed(1)},${(h - (p.v / max) * (h - 4) + 2).toFixed(1)}`).join(" ");
  return (
    <svg className="gainline" width={width} height={h} viewBox={`0 0 ${width} ${h}`} preserveAspectRatio="none">
      <polyline points={d} />
    </svg>
  );
}

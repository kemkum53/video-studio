import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { Clip, EditItem, Scene, Timeline as TimelineData, Track, TrackKind } from "../../../shared/contract";
import { api, frameUrl } from "../api";
import { timecode } from "../format";
import { useFrame, usePlaying } from "../playhead";
import type { PlayerController } from "./controller";
import { EDIT_LABEL } from "./edits";
import type { ContextTarget, InOut, Selection } from "./types";

const HEADER_W = 132;
const RULER_H = 26;
const EDITS_H = 28;
const SCENE_H = 64;
const STRIP_H = 54;
const AUDIO_H = 46;
const CAPTION_H = 30;
const STRIP_STEPS = [0.25, 0.5, 1, 2, 4, 8, 16, 32];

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
  edits: EditItem[];
  inOut: InOut;
  onContext: (x: number, y: number, target: ContextTarget) => void;
}

export function sceneName(scene: Scene, index: number): string {
  return scene.label ? `${index + 1} ${scene.label}` : `Sahne ${index + 1}`;
}

export function Timeline({
  projectId,
  renderId,
  data,
  controller,
  selection,
  onSelect,
  pxPerSec,
  onZoom,
  edits,
  inOut,
  onContext,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const width = Math.max(1, data.duration * pxPerSec);
  const aspect = data.format.width / data.format.height;

  const timeAt = (clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    // Track headers are sticky inside the same scroller, so content starts after them.
    const x = clientX - el.getBoundingClientRect().left - HEADER_W + el.scrollLeft;
    return Math.max(0, Math.min(data.duration, x / pxPerSec));
  };

  // Wheel: scroll through time. Shift: scroll the tracks. Ctrl or Alt: zoom at the cursor.
  // The zoom is read from a ref so a burst of events within one frame all count.
  const zoomRef = useRef(pxPerSec);
  zoomRef.current = pxPerSec;
  useEffect(() => {
    const body = bodyRef.current;
    const el = scrollRef.current;
    if (!body || !el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (e.ctrlKey || e.altKey) {
        const rect = el.getBoundingClientRect();
        const cx = Math.max(0, e.clientX - rect.left - HEADER_W);
        const current = zoomRef.current;
        const t = (cx + el.scrollLeft) / current;
        const next = clampZoom(current * (delta < 0 ? 1.15 : 1 / 1.15));
        zoomRef.current = next;
        onZoom(next);
        requestAnimationFrame(() => {
          el.scrollLeft = t * next - cx;
        });
      } else if (e.shiftKey) {
        el.scrollTop += delta;
      } else {
        el.scrollLeft += delta;
      }
    };
    body.addEventListener("wheel", onWheel, { passive: false });
    return () => body.removeEventListener("wheel", onWheel);
  }, [onZoom]);

  const scrubFrom = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    controller.pause();
    controller.seekTime(timeAt(e.clientX));
    const move = (ev: PointerEvent) => controller.seekTime(timeAt(ev.clientX));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const t = timeAt(e.clientX);
    const el = e.target as Element;
    const edit = el.closest<HTMLElement>("[data-edit-id]");
    const scene = el.closest<HTMLElement>("[data-scene-id]");
    const clip = el.closest<HTMLElement>("[data-clip-id]");
    let target: ContextTarget = { type: "time", t };
    if (edit) target = { type: "edit", t, editId: edit.dataset.editId! };
    else if (scene) target = { type: "scene", t, sceneId: scene.dataset.sceneId! };
    else if (clip) target = { type: "clip", t, clipId: clip.dataset.clipId! };
    onContext(e.clientX, e.clientY, target);
  };

  const rows: Array<{ key: string; label: string; height: number; render: () => ReactNode }> = [];
  rows.push({
    key: "edits",
    label: "Düzenlemeler",
    height: EDITS_H,
    render: () => (
      <EditTrack
        edits={edits}
        pxPerSec={pxPerSec}
        selectedId={selection?.kind === "edit" ? selection.id : null}
        onSelect={(ed) => {
          onSelect({ kind: "edit", id: ed.id });
          controller.pause();
          controller.seekTime(ed.start);
        }}
      />
    ),
  });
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
        <div className="spacer" />
        <InOutReadout inOut={inOut} fps={data.format.fps} />
      </div>
      <div className="timeline-body" ref={bodyRef}>
        <div className="timeline-scroll" ref={scrollRef}>
          <div className="timeline-grid" style={{ width: HEADER_W + width }}>
          <div className="track-headers" style={{ width: HEADER_W }} onContextMenu={(e) => e.preventDefault()}>
            <div className="header-corner" style={{ height: RULER_H }} />
            {rows.map((r) => (
              <div key={r.key} className="track-header" style={{ height: r.height }}>
                {r.label}
              </div>
            ))}
          </div>
          <div className="timeline-content" style={{ width }} onContextMenu={onContextMenu}>
            <div className="ruler" style={{ height: RULER_H }} onPointerDown={scrubFrom}>
              <Ruler duration={data.duration} pxPerSec={pxPerSec} fps={data.format.fps} />
            </div>
            {rows.map((r) => (
              <div key={r.key} className="track-row" style={{ height: r.height }}>
                {r.render()}
              </div>
            ))}
            <Overlay edits={edits} inOut={inOut} pxPerSec={pxPerSec} />
            <Playhead controller={controller} pxPerSec={pxPerSec} scrollRef={scrollRef} onPointerDown={scrubFrom} />
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function InOutReadout({ inOut, fps }: { inOut: InOut; fps: number }) {
  if (inOut.in === null && inOut.out === null) return null;
  const frame = (t: number) => Math.floor(t * fps + 1e-3);
  const f = (fr: number | null) => (fr === null ? "–" : timecode(fr, fps));
  // The out point is stored as the end of its frame; show the last frame it includes.
  const inFrame = inOut.in === null ? null : frame(inOut.in);
  const outFrame = inOut.out === null ? null : frame(inOut.out) - 1;
  const len = inFrame !== null && outFrame !== null ? outFrame - inFrame + 1 : null;
  return (
    <span className="inout-readout">
      <b>G</b> {f(inFrame)} <b>Ç</b> {f(outFrame)}
      {len !== null && <span className="muted"> · {len} kare</span>}
    </span>
  );
}

// Full-height layer: in/out band, trims and cuts drawn across every row.
function Overlay({ edits, inOut, pxPerSec }: { edits: EditItem[]; inOut: InOut; pxPerSec: number }) {
  return (
    <div className="overlay">
      {edits.map((e) =>
        e.kind === "trim" && e.end !== undefined ? (
          <div key={e.id} className="ov-trim" style={{ left: e.start * pxPerSec, width: (e.end - e.start) * pxPerSec }} />
        ) : e.kind === "cut" ? (
          <div key={e.id} className="ov-cut" style={{ left: e.start * pxPerSec }} />
        ) : null,
      )}
      {inOut.in !== null && inOut.out !== null && (
        <div className="ov-inout" style={{ left: inOut.in * pxPerSec, width: (inOut.out - inOut.in) * pxPerSec }} />
      )}
      {inOut.in !== null && <div className="ov-in" style={{ left: inOut.in * pxPerSec }} />}
      {inOut.out !== null && <div className="ov-out" style={{ left: inOut.out * pxPerSec }} />}
    </div>
  );
}

function EditTrack({
  edits,
  pxPerSec,
  selectedId,
  onSelect,
}: {
  edits: EditItem[];
  pxPerSec: number;
  selectedId: string | null;
  onSelect: (e: EditItem) => void;
}) {
  return (
    <>
      {edits.map((e) => {
        const title = e.note ? `${EDIT_LABEL[e.kind]}: ${e.note}` : EDIT_LABEL[e.kind];
        const cls = `${selectedId === e.id ? "selected" : ""} edit-${e.kind}`;
        return e.end !== undefined ? (
          <button
            key={e.id}
            data-edit-id={e.id}
            className={`edit-range ${cls}`}
            style={{ left: e.start * pxPerSec, width: Math.max(3, (e.end - e.start) * pxPerSec) }}
            title={title}
            onClick={() => onSelect(e)}
          >
            <span>{e.note || EDIT_LABEL[e.kind]}</span>
          </button>
        ) : (
          <button
            key={e.id}
            data-edit-id={e.id}
            className={`edit-pin ${cls}`}
            style={{ left: e.start * pxPerSec }}
            title={title}
            onClick={() => onSelect(e)}
          >
            {e.kind === "cut" ? "✂" : ""}
          </button>
        );
      })}
    </>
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
    const visible = el.clientWidth - HEADER_W;
    if (x < el.scrollLeft || x > el.scrollLeft + visible - 40) el.scrollLeft = Math.max(0, x - 60);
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
            data-scene-id={s.id}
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
    // Steps come from a fixed ladder so zooming reuses frames already in the cache.
    const wanted = Math.max(thumbW / pxPerSec, duration / 160);
    const step = STRIP_STEPS.find((s) => s >= wanted) ?? STRIP_STEPS[STRIP_STEPS.length - 1];
    const out: number[] = [];
    for (let i = 0; i * step < duration; i++) out.push(Math.round(i * step * 100) / 100);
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
            data-clip-id={c.id}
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

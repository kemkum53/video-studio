import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import type { Clip, EditItem, Scene, Timeline as TimelineData, Track, TrackKind } from "../../../shared/contract";
import { api, frameUrl } from "../api";
import { timecode } from "../format";
import { useFrame, usePlaying } from "../playhead";
import type { PlayerController } from "./controller";
import { editLabel, editTag } from "./edits";
import { t } from "../i18n";
import { Icon } from "../ui/Icon";
import type { ContextTarget, InOut, Selection } from "./types";

const HEADER_W = 132;
// The ruler carries the marks in its upper lane and the time ticks below.
const RULER_H = 40;
const SCENE_H = 64;
const STRIP_H = 54;
const AUDIO_H = 46;
const CAPTION_H = 30;
const STRIP_STEPS = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
// Zoom steps: keys and toolbar buttons, wheel, and the fine variants of both.
export const ZOOM_STEP = 1.5;
export const ZOOM_STEP_FINE = 1.1;
const WHEEL_STEP = 1.15;
const WHEEL_STEP_FINE = 1.03;
export const TRACK_SCALES = [0.6, 0.8, 1, 1.3, 1.7, 2.2];

export function trackLabel(kind: TrackKind): string {
  return t(`track.${kind}`);
}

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
  tools?: ReactNode;
  trackScale: number;
  onTrackScale: (scale: number) => void;
  handleRef?: Ref<TimelineHandle>;
  onMoveEdit: (id: string, start: number, end: number | undefined) => void;
  onMoveClip: (clip: Clip, track: Track, start: number) => void;
}

// A press that moves less than this many pixels is a click, not a drag.
const DRAG_SLOP = 4;
// Pointer this close to a range's edge drags that edge.
const EDGE_PX = 6;

// Horizontal drag in seconds. onMove gets the offset while dragging; onEnd tells whether it moved.
function startDrag(
  e: ReactPointerEvent,
  pxPerSec: number,
  onMove: (dt: number) => void,
  onEnd: (moved: boolean, dt: number) => void,
): void {
  if (e.button !== 0) return;
  e.stopPropagation();
  const x0 = e.clientX;
  let moved = false;
  const move = (ev: PointerEvent) => {
    const dx = ev.clientX - x0;
    if (!moved && Math.abs(dx) < DRAG_SLOP) return;
    moved = true;
    onMove(dx / pxPerSec);
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    onEnd(moved, (ev.clientX - x0) / pxPerSec);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

type EditDrag = { id: string; start: number; end: number | undefined };

// New times of a mark dragged by dt seconds, on frame boundaries and inside the video.
function draggedEdit(e: EditItem, mode: "move" | "start" | "end", dt: number, fps: number, duration: number): EditDrag {
  const snap = (t: number) => Math.round(t * fps) / fps;
  const minLen = 1 / fps;
  if (e.end === undefined) return { id: e.id, start: Math.min(Math.max(0, snap(e.start + dt)), duration - minLen), end: undefined };
  const len = e.end - e.start;
  if (mode === "start") return { id: e.id, start: Math.min(Math.max(0, snap(e.start + dt)), e.end - minLen), end: e.end };
  if (mode === "end") return { id: e.id, start: e.start, end: Math.max(Math.min(duration, snap(e.end + dt)), e.start + minLen) };
  const start = Math.min(Math.max(0, snap(e.start + dt)), Math.max(0, duration - len));
  return { id: e.id, start, end: start + len };
}

// Zoom actions the editor triggers from its keyboard shortcuts.
export interface TimelineHandle {
  zoomBy: (factor: number) => void;
  fitAll: () => void;
  fitRange: (start: number, end: number) => void;
}

export function sceneName(scene: Scene, index: number): string {
  return scene.label ? `${index + 1} ${scene.label}` : t("timeline.scene", { n: String(index + 1) });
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
  tools,
  trackScale,
  onTrackScale,
  handleRef,
  onMoveEdit,
  onMoveClip,
}: Props) {
  // While a mark is dragged it is drawn at its new place; the edit list changes on release.
  const [editDrag, setEditDrag] = useState<EditDrag | null>(null);
  const shownEdits = useMemo(
    () => (editDrag ? edits.map((e) => (e.id === editDrag.id ? { ...e, start: editDrag.start, end: editDrag.end } : e)) : edits),
    [edits, editDrag],
  );
  const dragMark = (ev: ReactPointerEvent<HTMLElement>, e: EditItem, onClick: () => void) => {
    let mode: "move" | "start" | "end" = "move";
    if (e.end !== undefined) {
      const r = ev.currentTarget.getBoundingClientRect();
      if (r.width > EDGE_PX * 3 && ev.clientX - r.left < EDGE_PX) mode = "start";
      else if (r.width > EDGE_PX * 3 && r.right - ev.clientX < EDGE_PX) mode = "end";
    }
    startDrag(
      ev,
      pxPerSec,
      (dt) => setEditDrag(draggedEdit(e, mode, dt, data.format.fps, data.duration)),
      (moved, dt) => {
        setEditDrag(null);
        if (!moved) return onClick();
        const d = draggedEdit(e, mode, dt, data.format.fps, data.duration);
        if (d.start !== e.start || d.end !== e.end) onMoveEdit(e.id, d.start, d.end);
      },
    );
  };

  const selectMark = (e: EditItem) => {
    onSelect({ kind: "edit", id: e.id });
    controller.pause();
    controller.seekTime(e.start);
  };

  const [clipDrag, setClipDrag] = useState<{ id: string; dt: number } | null>(null);
  const dragClip = (ev: ReactPointerEvent<HTMLElement>, c: Clip, track: Track) => {
    const fps = data.format.fps;
    const snap = (dt: number) => Math.round(Math.max(-c.start, Math.min(data.duration - c.end, dt)) * fps) / fps;
    startDrag(
      ev,
      pxPerSec,
      (dt) => setClipDrag({ id: c.id, dt: snap(dt) }),
      (moved, dt) => {
        setClipDrag(null);
        if (!moved) return onSelect({ kind: "clip", id: c.id });
        const d = snap(dt);
        if (d !== 0) onMoveClip(c, track, c.start + d);
      },
    );
  };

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

  // Set a new zoom keeping time `anchorT` at `anchorX` pixels from the left edge of the content view.
  // The scroll position is applied in a layout effect, right after the wider or narrower content
  // is in the DOM and before it is painted, so zoom and scroll land in the same frame.
  const pendingAnchor = useRef<{ t: number; x: number } | null>(null);
  const applyZoom = useCallback(
    (next: number, anchorT: number, anchorX: number) => {
      const z = clampZoom(next);
      const unchanged = Math.abs(z - zoomRef.current) < 1e-9;
      zoomRef.current = z;
      if (unchanged) {
        // At a zoom limit nothing re-renders, so scroll now instead of waiting for the layout effect.
        if (scrollRef.current) scrollRef.current.scrollLeft = Math.max(0, anchorT * z - anchorX);
        return;
      }
      pendingAnchor.current = { t: anchorT, x: anchorX };
      onZoom(z);
    },
    [onZoom],
  );
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const a = pendingAnchor.current;
    if (!el || !a) return;
    pendingAnchor.current = null;
    el.scrollLeft = Math.max(0, a.t * pxPerSec - a.x);
  }, [pxPerSec]);

  const viewWidth = () => Math.max(100, (scrollRef.current?.clientWidth ?? 800) - HEADER_W);

  const zoomBy = useCallback(
    (factor: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const cur = zoomRef.current;
      // Keep the playhead still when it is in view, otherwise the middle of the view.
      let t = controller.frameToTime(controller.frame);
      let x = t * cur - el.scrollLeft;
      if (x < 0 || x > viewWidth()) {
        x = viewWidth() / 2;
        t = (el.scrollLeft + x) / cur;
      }
      applyZoom(cur * factor, t, x);
    },
    [applyZoom, controller],
  );

  const fitAll = useCallback(
    () => applyZoom((viewWidth() - 32) / Math.max(0.5, data.duration), 0, 0),
    [applyZoom, data.duration],
  );

  const fitRange = useCallback(
    (start: number, end: number) => {
      const len = Math.max(1 / data.format.fps, end - start);
      const pad = 24;
      applyZoom((viewWidth() - pad * 2) / len, start, pad);
    },
    [applyZoom, data.format.fps],
  );

  useImperativeHandle(handleRef, () => ({ zoomBy, fitAll, fitRange }), [zoomBy, fitAll, fitRange]);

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
        const step = e.shiftKey ? WHEEL_STEP_FINE : WHEEL_STEP;
        applyZoom(current * (delta < 0 ? step : 1 / step), t, cx);
      } else if (e.shiftKey) {
        el.scrollTop += delta;
      } else {
        el.scrollLeft += delta;
      }
    };
    body.addEventListener("wheel", onWheel, { passive: false });
    return () => body.removeEventListener("wheel", onWheel);
  }, [applyZoom]);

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
    key: "scenes",
    label: data.sceneSource === "detected" ? t("timeline.scenesAuto") : t("timeline.scenes"),
    height: Math.round(SCENE_H * trackScale),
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
    label: t("timeline.picture"),
    height: Math.round(STRIP_H * trackScale),
    render: () => (
      <Filmstrip
        projectId={projectId}
        renderId={renderId}
        duration={data.duration}
        pxPerSec={pxPerSec}
        aspect={aspect}
        height={Math.round(STRIP_H * trackScale)}
      />
    ),
  });
  for (const track of packTracks(data.tracks)) {
    const isAudio = track.kind === "voice" || track.kind === "music" || track.kind === "audio";
    rows.push({
      key: track.id,
      label: trackLabel(track.kind),
      height: Math.round((isAudio ? AUDIO_H : CAPTION_H) * trackScale),
      render: () => (
        <ClipTrack
          track={track}
          projectId={projectId}
          pxPerSec={pxPerSec}
          isAudio={isAudio}
          height={Math.round(AUDIO_H * trackScale)}
          selectedId={selection?.kind === "clip" ? selection.id : null}
          onSelect={(c) => onSelect({ kind: "clip", id: c.id })}
          drag={clipDrag}
          onDragStart={(ev, c) => dragClip(ev, c, track)}
        />
      ),
    });
  }

  return (
    <div className="timeline">
      <div className="timeline-toolbar">
        {tools}
        <div className="spacer" />
        <InOutReadout inOut={inOut} fps={data.format.fps} />
        <span className="tool-sep" />
        <button className="icon-btn sm" title={t("timeline.tracksLower")} aria-label={t("timeline.tracksLower")} disabled={trackScale <= TRACK_SCALES[0]}
          onClick={() => onTrackScale(stepScale(trackScale, -1))}><Icon name="rows-lower" /></button>
        <button className="icon-btn sm" title={t("timeline.tracksHigher")} disabled={trackScale >= TRACK_SCALES[TRACK_SCALES.length - 1]}
          onClick={() => onTrackScale(stepScale(trackScale, 1))} aria-label={t("timeline.tracksHigher")}><Icon name="rows-higher" /></button>
        <span className="tool-sep" />
        <button className="icon-btn sm" title={`${t("timeline.zoomOut")} (-)`} aria-label={t("timeline.zoomOut")} onClick={() => zoomBy(1 / ZOOM_STEP)}><Icon name="zoom-out" /></button>
        <input
          type="range"
          min={Math.log(MIN_ZOOM)}
          max={Math.log(MAX_ZOOM)}
          step={0.01}
          value={Math.log(pxPerSec)}
          onChange={(e) => onZoom(Math.exp(Number(e.target.value)))}
        />
        <button className="icon-btn sm" title={`${t("timeline.zoomIn")} (+)`} aria-label={t("timeline.zoomIn")} onClick={() => zoomBy(ZOOM_STEP)}><Icon name="zoom-in" /></button>
        <button className="tool" title={`${t("timeline.fit")} (Z)`} onClick={fitAll}>
          <span>{t("timeline.fit")}</span>
          <kbd>Z</kbd>
        </button>
        <span className="muted small zoom-value">{t("timeline.pxPerSec", { n: String(Math.round(pxPerSec)) })}</span>
      </div>
      <div className="timeline-body" ref={bodyRef}>
        <div className="timeline-scroll" ref={scrollRef}>
          <div className="timeline-grid" style={{ width: HEADER_W + width }}>
          <div className="track-headers" style={{ width: HEADER_W }} onContextMenu={(e) => e.preventDefault()}>
            <div className="header-corner" style={{ height: RULER_H }}>
              {t("timeline.marks")}
            </div>
            {rows.map((r) => (
              <div key={r.key} className="track-header" style={{ height: r.height }}>
                {r.label}
              </div>
            ))}
          </div>
          <div className="timeline-content" style={{ width }} onContextMenu={onContextMenu}>
            <div className="ruler" style={{ height: RULER_H }} onPointerDown={scrubFrom}>
              <Ruler duration={data.duration} pxPerSec={pxPerSec} fps={data.format.fps} />
              <RulerMarks
                edits={shownEdits}
                pxPerSec={pxPerSec}
                selectedId={selection?.kind === "edit" ? selection.id : null}
                draggingId={editDrag?.id ?? null}
                onPress={(ev, ed) => dragMark(ev, edits.find((x) => x.id === ed.id) ?? ed, () => selectMark(ed))}
                onKeySelect={selectMark}
              />
            </div>
            {rows.map((r) => (
              <div key={r.key} className="track-row" style={{ height: r.height }}>
                {r.render()}
              </div>
            ))}
            <Overlay edits={shownEdits} inOut={inOut} pxPerSec={pxPerSec} />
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
      <b>{t("timeline.inShort")}</b> {f(inFrame)} <b>{t("timeline.outShort")}</b> {f(outFrame)}
      {len !== null && <span className="muted"> · {t("timeline.frames", { n: String(len) })}</span>}
    </span>
  );
}

// Full-height layer: in/out band, trims and cuts drawn across every row.
function Overlay({ edits, inOut, pxPerSec }: { edits: EditItem[]; inOut: InOut; pxPerSec: number }) {
  return (
    <div className="overlay">
      {edits.map((e) =>
        e.kind === "trim" && e.end !== undefined ? (
          <div
            key={e.id}
            className="ov-trim"
            style={{ top: RULER_H, left: e.start * pxPerSec, width: (e.end - e.start) * pxPerSec }}
          />
        ) : e.kind === "cut" ? (
          <div key={e.id} className="ov-cut" style={{ top: RULER_H, left: e.start * pxPerSec }} />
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

// Marks in the ruler's upper lane. Pointer down is kept from the ruler so a click
// selects the mark instead of scrubbing.
function RulerMarks({
  edits,
  pxPerSec,
  selectedId,
  draggingId,
  onPress,
  onKeySelect,
}: {
  edits: EditItem[];
  pxPerSec: number;
  selectedId: string | null;
  draggingId: string | null;
  onPress: (ev: ReactPointerEvent<HTMLElement>, e: EditItem) => void;
  onKeySelect: (e: EditItem) => void;
}) {
  return (
    <>
      {edits.map((e) => {
        const name = `${editTag(e)} ${editLabel(e.kind)}`;
        const title = e.note ? `${name}: ${e.note}` : name;
        const cls = `${selectedId === e.id ? "selected" : ""} edit-${e.kind} status-${e.status}${draggingId === e.id ? " dragging" : ""}`;
        // Mouse selection happens on release (see dragMark); Enter and Space come as a click with detail 0.
        const keyClick = (ev: ReactMouseEvent<HTMLElement>) => {
          if (ev.detail === 0) onKeySelect(e);
        };
        return e.end !== undefined ? (
          <button
            key={e.id}
            data-edit-id={e.id}
            className={`edit-range ${cls}`}
            style={{ left: e.start * pxPerSec, width: Math.max(3, (e.end - e.start) * pxPerSec) }}
            title={title}
            onPointerDown={(ev) => onPress(ev, e)}
            onClick={keyClick}
          >
            <b>{editTag(e)}</b>
            <span>{e.note || editLabel(e.kind)}</span>
          </button>
        ) : (
          <button
            key={e.id}
            data-edit-id={e.id}
            className={`edit-pin ${cls}`}
            style={{ left: e.start * pxPerSec }}
            title={title}
            onPointerDown={(ev) => onPress(ev, e)}
            onClick={keyClick}
          >
            {editTag(e)}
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

export function stepScale(current: number, dir: 1 | -1): number {
  const i = TRACK_SCALES.findIndex((s) => s >= current - 1e-6);
  const idx = i === -1 ? TRACK_SCALES.length - 1 : i;
  return TRACK_SCALES[Math.min(TRACK_SCALES.length - 1, Math.max(0, idx + dir))];
}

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
  height,
}: {
  projectId: string;
  renderId: string | null;
  duration: number;
  pxPerSec: number;
  aspect: number;
  height: number;
}) {
  const thumbW = Math.round((height - 6) * aspect);
  const thumbs = useMemo(() => {
    // Steps come from a fixed ladder so zooming reuses frames already in the cache.
    const wanted = Math.max(thumbW / pxPerSec, duration / 160);
    const step = STRIP_STEPS.find((s) => s >= wanted) ?? STRIP_STEPS[STRIP_STEPS.length - 1];
    const out: number[] = [];
    for (let i = 0; i * step < duration; i++) out.push(Math.round(i * step * 100) / 100);
    return { step, times: out };
  }, [thumbW, pxPerSec, duration]);
  // A project with no render yet has nothing to show here.
  if (!renderId) return null;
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
  height,
  selectedId,
  onSelect,
  drag,
  onDragStart,
}: {
  track: Track;
  projectId: string;
  pxPerSec: number;
  isAudio: boolean;
  height: number;
  selectedId: string | null;
  onSelect: (c: Clip) => void;
  drag: { id: string; dt: number } | null;
  onDragStart: (ev: ReactPointerEvent<HTMLElement>, c: Clip) => void;
}) {
  return (
    <>
      {track.clips.map((c) => {
        const w = Math.max(2, (c.end - c.start) * pxPerSec);
        const dt = drag?.id === c.id ? drag.dt : 0;
        return (
          <button
            key={c.id}
            data-clip-id={c.id}
            className={`clip clip-${track.kind} ${selectedId === c.id ? "selected" : ""}${dt ? " dragging" : ""}`}
            style={{ left: (c.start + dt) * pxPerSec, width: w }}
            title={c.text ? `${c.label} · ${c.text}` : c.label}
            onPointerDown={(ev) => onDragStart(ev, c)}
            onClick={(ev) => ev.detail === 0 && onSelect(c)}
          >
            {isAudio && c.src && <Waveform projectId={projectId} clip={c} width={w} rowHeight={height} />}
            {isAudio && c.gain && c.gain.length > 1 && <GainLine clip={c} width={w} rowHeight={height} />}
            <span className="clip-label">
              {c.text ? (
                <>
                  <b>{c.label}</b> {c.text}
                </>
              ) : (
                c.label
              )}
            </span>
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

function Waveform({ projectId, clip, width, rowHeight }: { projectId: string; clip: Clip; width: number; rowHeight: number }) {
  const data = usePeaks(projectId, clip.src);
  const ref = useRef<HTMLCanvasElement>(null);
  const h = rowHeight - 4;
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

function GainLine({ clip, width, rowHeight }: { clip: Clip; width: number; rowHeight: number }) {
  const len = clip.end - clip.start;
  const pts = clip.gain!;
  const max = Math.max(...pts.map((p) => p.v), 0.0001);
  const h = rowHeight - 6;
  const d = pts.map((p) => `${((p.t / len) * width).toFixed(1)},${(h - (p.v / max) * (h - 4) + 2).toFixed(1)}`).join(" ");
  return (
    <svg className="gainline" width={width} height={h} viewBox={`0 0 ${width} ${h}`} preserveAspectRatio="none">
      <polyline points={d} />
    </svg>
  );
}

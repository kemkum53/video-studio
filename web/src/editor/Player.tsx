import { useEffect, useRef } from "react";
import type { Render } from "../../../shared/contract";
import type { PlayerController } from "./controller";
import { t } from "../i18n";

interface Props {
  render: Render | null;
  compare: Render | null; // second version shown next to the first, muted and kept in sync
  controller: PlayerController;
  onContext: (x: number, y: number) => void;
  onFirstRender?: () => void; // offered when the project has no render yet
}

export function Player({ render, compare, controller, onContext, onFirstRender }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const followerRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const v = videoRef.current;
    controller.attach(v);
    if (v) {
      // Keep the playhead where it was when switching versions.
      const keep = controller.frame;
      const onLoaded = () => controller.seekFrame(keep);
      v.addEventListener("loadedmetadata", onLoaded, { once: true });
      return () => v.removeEventListener("loadedmetadata", onLoaded);
    }
    return undefined;
  }, [controller, render?.url]);

  useEffect(() => () => controller.attach(null), [controller]);

  // The compared version follows the main one: same time when paused or seeking, and
  // playing along, nudged back when it drifts more than a frame and a half.
  useEffect(() => {
    const b = followerRef.current;
    if (!b || !compare) return;
    const store = controller.store;
    const target = () => (store.getFrame() + 0.5) / controller.fps;
    const sync = () => {
      const playing = store.isPlaying();
      const tA = target();
      if (!playing) {
        if (!b.paused) b.pause();
        if (Math.abs(b.currentTime - tA) > 0.25 / controller.fps) b.currentTime = Math.min(tA, b.duration || tA);
        return;
      }
      b.playbackRate = controller.rate;
      if (tA >= (b.duration || Infinity)) {
        if (!b.paused) b.pause();
        return;
      }
      if (Math.abs(b.currentTime - tA) > 1.5 / controller.fps) b.currentTime = tA;
      if (b.paused) void b.play().catch(() => undefined);
    };
    const onLoaded = () => sync();
    b.addEventListener("loadedmetadata", onLoaded);
    const off = store.subscribe(sync);
    sync();
    return () => {
      off();
      b.removeEventListener("loadedmetadata", onLoaded);
    };
  }, [controller, compare?.url]);

  // Wheel over the picture steps frames; Shift steps a second.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (delta === 0) return;
      const step = e.shiftKey ? Math.round(controller.fps) : 1;
      controller.step(delta > 0 ? step : -step);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [controller, render?.url]);

  if (!render) {
    return (
      <div className="player empty">
        <div className="empty-state">
          <div className="empty-title">{t("common.noRender")}</div>
          {onFirstRender && (
            <button className="btn primary" onClick={onFirstRender}>
              {t("editor.firstRender")}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="player">
      <div
        className={`player-stage${compare ? " compare" : ""}`}
        ref={stageRef}
        onContextMenu={(e) => {
          e.preventDefault();
          onContext(e.clientX, e.clientY);
        }}
        onClick={() => controller.toggle()}
      >
        <div className="pane">
          <video ref={videoRef} key={render.url} src={render.url} preload="auto" playsInline />
          {compare && <span className="pane-label">A · {render.label}</span>}
        </div>
        {compare && (
          <div className="pane">
            <video ref={followerRef} key={compare.url} src={compare.url} preload="auto" playsInline muted />
            <span className="pane-label b">B · {compare.label}</span>
          </div>
        )}
      </div>
    </div>
  );
}

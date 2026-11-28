import { useEffect, useRef } from "react";
import type { Render } from "../../../shared/contract";
import type { PlayerController } from "./controller";
import { t } from "../i18n";

interface Props {
  render: Render | null;
  controller: PlayerController;
  onContext: (x: number, y: number) => void;
}

export function Player({ render, controller, onContext }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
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

  if (!render) return <div className="player empty">{t("common.noRender")}</div>;

  return (
    <div className="player">
      <div
        className="player-stage"
        ref={stageRef}
        onContextMenu={(e) => {
          e.preventDefault();
          onContext(e.clientX, e.clientY);
        }}
        onClick={() => controller.toggle()}
      >
        <video ref={videoRef} key={render.url} src={render.url} preload="auto" playsInline />
      </div>
    </div>
  );
}

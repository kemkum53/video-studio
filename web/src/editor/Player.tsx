import { useEffect, useRef } from "react";
import type { Render } from "../../../shared/contract";
import type { PlayerController } from "./controller";

interface Props {
  render: Render | null;
  controller: PlayerController;
}

export function Player({ render, controller }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);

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

  if (!render) return <div className="player empty">Render yok</div>;

  return (
    <div className="player">
      <div className="player-stage">
        <video
          ref={videoRef}
          key={render.url}
          src={render.url}
          preload="auto"
          playsInline
          style={{ aspectRatio: `${render.format.width} / ${render.format.height}` }}
        />
      </div>
    </div>
  );
}

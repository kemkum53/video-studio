import { useSyncExternalStore } from "react";
import { timecode } from "../format";
import { Icon } from "../ui/Icon";
import { useFrame, usePlaying } from "../playhead";
import type { PlayerController } from "./controller";
import { t } from "../i18n";

interface Props {
  controller: PlayerController;
  loop: boolean;
  canLoop: boolean;
  onToggleLoop: () => void;
  skipTrims: boolean;
  hasTrims: boolean;
  onToggleSkipTrims: () => void;
  onPrevScene: () => void;
  onNextScene: () => void;
}

export function Transport(props: Props) {
  const { controller, loop, canLoop, onToggleLoop, onPrevScene, onNextScene } = props;
  const frame = useFrame(controller.store);
  const playing = usePlaying(controller.store);
  const fps = controller.fps;

  return (
    <div className="transport">
      <div className="tc">
        <span className="tc-main">{timecode(frame, fps)}</span>
        <span className="tc-sub">
          {frame + 1} / {controller.totalFrames}
        </span>
      </div>
      <div className="transport-btns">
        <button className="icon-btn" title={t("transport.prevScene")} onClick={onPrevScene}>
          ⏮
        </button>
        <button className="icon-btn" title={t("transport.backSecond")} onClick={() => controller.step(-Math.round(fps))}>
          «
        </button>
        <button className="icon-btn" title={t("transport.backFrame")} onClick={() => controller.step(-1)}>
          ‹
        </button>
        <button className="icon-btn play" title={t("transport.playPause")} onClick={() => controller.toggle()}>
          {playing ? "❚❚" : "▶"}
        </button>
        <button className="icon-btn" title={t("transport.forwardFrame")} onClick={() => controller.step(1)}>
          ›
        </button>
        <button className="icon-btn" title={t("transport.forwardSecond")} onClick={() => controller.step(Math.round(fps))}>
          »
        </button>
        <button className="icon-btn" title={t("transport.nextScene")} onClick={onNextScene}>
          ⏭
        </button>
      </div>
      <div className="transport-right">
        <button
          className={`chip ${loop ? "on" : ""}`}
          disabled={!canLoop}
          title={t("transport.loopTitle")}
          onClick={onToggleLoop}
        >
          {t("transport.loop")}
        </button>
        <button
          className={`chip ${props.skipTrims && props.hasTrims ? "on" : ""}`}
          disabled={!props.hasTrims}
          title={t("transport.skipTitle")}
          onClick={props.onToggleSkipTrims}
        >
          {t("transport.skip")}
        </button>
        <Volume controller={controller} />
        <span className="muted small">{fps} fps</span>
      </div>
    </div>
  );
}

function Volume({ controller }: { controller: PlayerController }) {
  const audio = useSyncExternalStore(controller.subscribeAudio, controller.audioState);
  const level = audio.muted ? 0 : audio.volume;
  const icon = level === 0 ? "volume-off" : level < 0.5 ? "volume-low" : "volume";
  return (
    <div className="volume">
      <button
        className="icon-btn sm"
        title={`${audio.muted ? t("transport.unmute") : t("transport.mute")} (Shift M)`}
        aria-label={audio.muted ? t("transport.unmute") : t("transport.mute")}
        onClick={() => controller.toggleMute()}
      >
        <Icon name={icon} />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(level * 100)}
        aria-label={t("transport.volume")}
        title={t("transport.volumeLevel", { n: String(Math.round(level * 100)) })}
        onChange={(e) => controller.setVolume(Number(e.target.value) / 100)}
      />
    </div>
  );
}

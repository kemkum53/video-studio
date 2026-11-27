// Frame-accurate control over an HTML video element.
// Seeks land in the middle of the target frame so float rounding never shows the
// previous one; the displayed frame is read back from requestVideoFrameCallback.
import { PlayheadStore } from "../playhead";

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

export class PlayerController {
  readonly store = new PlayheadStore();
  private video: FrameCallbackVideo | null = null;
  private handle: number | null = null;
  private detach: (() => void) | null = null;
  fps = 30;
  totalFrames = 1;

  configure(fps: number, duration: number): void {
    this.fps = fps;
    this.totalFrames = Math.max(1, Math.round(duration * fps));
  }

  attach(video: HTMLVideoElement | null): void {
    this.detach?.();
    this.detach = null;
    this.video = video as FrameCallbackVideo | null;
    if (!this.video) return;
    const v = this.video;

    const onPlay = () => this.store.setPlaying(true);
    const onPause = () => this.store.setPlaying(false);
    const onTime = () => {
      // Fallback when requestVideoFrameCallback is missing.
      if (!v.requestVideoFrameCallback) this.store.setFrame(this.timeToFrame(v.currentTime));
    };
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("ended", onPause);
    v.addEventListener("timeupdate", onTime);

    const loop = (_now: number, meta: { mediaTime: number }) => {
      this.store.setFrame(this.timeToFrame(meta.mediaTime));
      this.handle = v.requestVideoFrameCallback!(loop);
    };
    if (v.requestVideoFrameCallback) this.handle = v.requestVideoFrameCallback(loop);

    this.detach = () => {
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("ended", onPause);
      v.removeEventListener("timeupdate", onTime);
      if (this.handle !== null) v.cancelVideoFrameCallback?.(this.handle);
      this.handle = null;
    };
  }

  timeToFrame(t: number): number {
    return Math.min(this.totalFrames - 1, Math.max(0, Math.floor(t * this.fps + 1e-3)));
  }

  frameToTime(frame: number): number {
    return frame / this.fps;
  }

  get frame(): number {
    return this.store.getFrame();
  }

  seekFrame(frame: number): void {
    const f = Math.min(this.totalFrames - 1, Math.max(0, Math.round(frame)));
    this.store.setFrame(f);
    if (this.video) this.video.currentTime = (f + 0.5) / this.fps;
  }

  seekTime(t: number): void {
    this.seekFrame(this.timeToFrame(t));
  }

  step(delta: number): void {
    this.pause();
    this.seekFrame(this.frame + delta);
  }

  play(rate = 1): void {
    if (!this.video) return;
    this.video.playbackRate = rate;
    if (this.frame >= this.totalFrames - 1) this.seekFrame(0);
    void this.video.play();
  }

  pause(): void {
    this.video?.pause();
  }

  toggle(): void {
    if (!this.video) return;
    if (this.video.paused) this.play();
    else this.pause();
  }

  get rate(): number {
    return this.video?.playbackRate ?? 1;
  }

  get paused(): boolean {
    return this.video?.paused ?? true;
  }
}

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
  // Frame of the seek in flight. Frames reported for earlier seeks arrive late and would
  // move the playhead back, so they are ignored until the video lands here.
  private target: number | null = null;
  // Frame to show once a newly attached video has loaded: where the playhead was, or the
  // last seek made while it loaded.
  private resume = 0;
  fps = 30;
  totalFrames = 1;
  // Monitor volume only; never touches the rendered file.
  private audio = readAudio();
  private audioListeners = new Set<() => void>();

  configure(fps: number, duration: number): void {
    this.fps = fps;
    this.totalFrames = Math.max(1, Math.round(duration * fps));
  }

  attach(video: HTMLVideoElement | null): void {
    this.detach?.();
    this.detach = null;
    this.video = video as FrameCallbackVideo | null;
    this.resume = this.store.getFrame();
    if (!this.video) return;
    const v = this.video;
    v.volume = this.audio.volume;
    v.muted = this.audio.muted;

    const onPlay = () => this.store.setPlaying(true);
    const onPause = () => this.store.setPlaying(false);
    const onTime = () => {
      // Fallback when requestVideoFrameCallback is missing.
      if (!v.requestVideoFrameCallback) this.report(this.timeToFrame(v.currentTime));
    };
    const onSeeked = () => {
      if (!v.seeking) this.target = null;
    };
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("ended", onPause);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("seeked", onSeeked);

    const loop = (_now: number, meta: { mediaTime: number }) => {
      this.report(this.timeToFrame(meta.mediaTime));
      this.handle = v.requestVideoFrameCallback!(loop);
    };
    if (v.requestVideoFrameCallback) this.handle = v.requestVideoFrameCallback(loop);

    this.detach = () => {
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("ended", onPause);
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("seeked", onSeeked);
      if (this.handle !== null) v.cancelVideoFrameCallback?.(this.handle);
      this.handle = null;
    };
  }

  private report(frame: number): void {
    if (this.target !== null) {
      if (frame !== this.target) return;
      this.target = null;
    }
    this.store.setFrame(frame);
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

  get resumeFrame(): number {
    return this.resume;
  }

  seekFrame(frame: number): void {
    const f = Math.min(this.totalFrames - 1, Math.max(0, Math.round(frame)));
    this.store.setFrame(f);
    this.resume = f;
    if (!this.video) return;
    this.target = f;
    this.video.currentTime = (f + 0.5) / this.fps;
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
    this.target = null;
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

  get volume(): number {
    return this.audio.volume;
  }

  get muted(): boolean {
    return this.audio.muted;
  }

  setVolume(volume: number): void {
    const v = Math.min(1, Math.max(0, volume));
    this.setAudio({ volume: v, muted: v === 0 });
  }

  toggleMute(): void {
    // Unmuting at zero would stay silent, so bring the level back.
    if (this.audio.muted && this.audio.volume === 0) this.setAudio({ volume: 0.5, muted: false });
    else this.setAudio({ ...this.audio, muted: !this.audio.muted });
  }

  readonly subscribeAudio = (fn: () => void): (() => void) => {
    this.audioListeners.add(fn);
    return () => this.audioListeners.delete(fn);
  };

  readonly audioState = (): AudioState => this.audio;

  private setAudio(a: AudioState): void {
    this.audio = a;
    for (const fn of this.audioListeners) fn();
    if (this.video) {
      this.video.volume = a.volume;
      this.video.muted = a.muted;
    }
    try {
      localStorage.setItem(AUDIO_KEY, JSON.stringify(a));
    } catch {
      // Storage may be unavailable; the level still applies for this session.
    }
  }

  get rate(): number {
    return this.video?.playbackRate ?? 1;
  }

  get paused(): boolean {
    return this.video?.paused ?? true;
  }
}

export interface AudioState {
  volume: number;
  muted: boolean;
}

const AUDIO_KEY = "studio.audio";

function readAudio(): AudioState {
  try {
    const a = JSON.parse(localStorage.getItem(AUDIO_KEY) ?? "null") as Partial<AudioState> | null;
    if (a && typeof a.volume === "number" && a.volume >= 0 && a.volume <= 1) {
      return { volume: a.volume, muted: a.muted === true };
    }
  } catch {
    // Fall through to the default.
  }
  return { volume: 1, muted: false };
}

// Tiny external store for the current frame, so the player can update it every
// video frame without re-rendering the whole editor.
import { useSyncExternalStore } from "react";

export class PlayheadStore {
  private frame = 0;
  private playing = false;
  private listeners = new Set<() => void>();

  getFrame = (): number => this.frame;
  isPlaying = (): boolean => this.playing;

  setFrame(frame: number): void {
    if (frame === this.frame) return;
    this.frame = frame;
    this.emit();
  }

  setPlaying(playing: boolean): void {
    if (playing === this.playing) return;
    this.playing = playing;
    this.emit();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}

export function useFrame(store: PlayheadStore): number {
  return useSyncExternalStore(store.subscribe, store.getFrame);
}

export function usePlaying(store: PlayheadStore): boolean {
  return useSyncExternalStore(store.subscribe, store.isPlaying);
}

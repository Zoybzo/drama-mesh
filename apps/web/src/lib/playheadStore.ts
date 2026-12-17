import { useSyncExternalStore } from 'react';

/**
 * Lightweight external store for the timeline playhead.
 *
 * The playhead advances at 60fps during preview playback. Keeping it outside
 * the main React tree lets only the small clock/slider/marker components
 * subscribe to it, instead of re-rendering the whole timeline and waveforms
 * on every animation frame.
 */
let playhead = 0;
const listeners = new Set<() => void>();

export function getPlayhead(): number {
  return playhead;
}

export function setPlayhead(next: number): void {
  const safe = Number.isFinite(next) ? Math.max(0, next) : 0;
  if (Math.abs(safe - playhead) < 0.00001) return;
  playhead = safe;
  for (const listener of listeners) listener();
}

export function subscribePlayhead(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePlayhead(): number {
  return useSyncExternalStore(subscribePlayhead, getPlayhead, getPlayhead);
}

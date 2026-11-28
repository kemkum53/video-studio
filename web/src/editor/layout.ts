// Panel sizes of the editor, adjustable with the splitters and kept in localStorage.
import { useCallback, useEffect, useState } from "react";

export interface PanelSizes {
  left: number;
  right: number;
  bottom: number;
}

export const DEFAULT_SIZES: PanelSizes = { left: 280, right: 420, bottom: 330 };
// Earlier defaults; a stored value equal to one of these was never chosen by hand.
const OLD_DEFAULTS: Partial<PanelSizes> = { left: 260, right: 320 };
const KEY = "studio.editor.panels";

export const LIMITS = {
  left: { min: 180, max: 520 },
  right: { min: 300, max: 720 },
  bottom: { min: 160 },
  centerMinWidth: 320,
  centerMinHeight: 180,
};

function load(): PanelSizes {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<PanelSizes> | null;
    if (!raw) return DEFAULT_SIZES;
    return {
      left: (raw.left !== OLD_DEFAULTS.left && Number(raw.left)) || DEFAULT_SIZES.left,
      right: (raw.right !== OLD_DEFAULTS.right && Number(raw.right)) || DEFAULT_SIZES.right,
      bottom: Number(raw.bottom) || DEFAULT_SIZES.bottom,
    };
  } catch {
    return DEFAULT_SIZES;
  }
}

// Clamp against the window so the middle area never collapses.
export function clampSizes(s: PanelSizes): PanelSizes {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const left = Math.min(LIMITS.left.max, Math.max(LIMITS.left.min, s.left));
  const right = Math.min(LIMITS.right.max, Math.max(LIMITS.right.min, s.right));
  const room = w - LIMITS.centerMinWidth;
  const over = Math.max(0, left + right - room);
  const bottomMax = Math.max(LIMITS.bottom.min, h - 44 - LIMITS.centerMinHeight);
  return {
    left: Math.max(LIMITS.left.min, left - over / 2),
    right: Math.max(LIMITS.right.min, right - over / 2),
    bottom: Math.min(bottomMax, Math.max(LIMITS.bottom.min, s.bottom)),
  };
}

export function usePanelSizes(): [PanelSizes, (next: Partial<PanelSizes>) => void, (key: keyof PanelSizes) => void] {
  const [sizes, setSizes] = useState<PanelSizes>(() => clampSizes(load()));

  const update = useCallback((next: Partial<PanelSizes>) => {
    setSizes((prev) => clampSizes({ ...prev, ...next }));
  }, []);

  const reset = useCallback((key: keyof PanelSizes) => {
    setSizes((prev) => clampSizes({ ...prev, [key]: DEFAULT_SIZES[key] }));
  }, []);

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(sizes));
  }, [sizes]);

  useEffect(() => {
    const onResize = () => setSizes((prev) => clampSizes(prev));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return [sizes, update, reset];
}

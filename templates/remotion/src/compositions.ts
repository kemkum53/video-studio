// Composition id -> timeline export, used by scripts/timeline.mts.
// Add a line here for every composition you render.
import { mainTimeline } from "./Main";
import type { StudioTimeline } from "./timeline";

export const COMPOSITIONS: Record<string, () => StudioTimeline> = {
  Main: mainTimeline,
};

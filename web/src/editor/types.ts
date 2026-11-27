export type Selection =
  | { kind: "scene"; id: string }
  | { kind: "clip"; id: string }
  | { kind: "asset"; path: string }
  | { kind: "edit"; id: string }
  | null;

export interface InOut {
  in: number | null;
  out: number | null;
}

// What was right-clicked on the timeline or player.
export type ContextTarget =
  | { type: "time"; t: number }
  | { type: "scene"; t: number; sceneId: string }
  | { type: "clip"; t: number; clipId: string }
  | { type: "edit"; t: number; editId: string };

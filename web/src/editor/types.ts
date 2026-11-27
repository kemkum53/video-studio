export type Selection =
  | { kind: "scene"; id: string }
  | { kind: "clip"; id: string }
  | { kind: "asset"; path: string }
  | null;

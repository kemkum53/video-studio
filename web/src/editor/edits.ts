import type { EditItem, EditKind, ProjectSummary, Render, Scene } from "../../../shared/contract";
import { timecode } from "../format";
import { t } from "../i18n";

export function editLabel(kind: EditKind): string {
  return t(`edit.${kind}`);
}

export function newEditId(): string {
  return `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function makeEdit(
  kind: EditKind,
  ref: number,
  start: number,
  end: number | undefined,
  renderId: string | null,
): EditItem {
  const now = new Date().toISOString();
  return { id: newEditId(), ref, kind, start, end, note: "", renderId, createdAt: now, updatedAt: now, status: "open", statusAt: now };
}

// How a mark is named everywhere: on the timeline, in lists and in the brief.
export function editTag(e: EditItem): string {
  return `#${e.ref}`;
}

export function sceneAt(scenes: Scene[], t: number): { scene: Scene; index: number } | null {
  const index = scenes.findIndex((s) => t >= s.start && t < s.end);
  return index === -1 ? null : { scene: scenes[index], index };
}

function frames(t: number, fps: number): number {
  return Math.floor(t * fps + 1e-3);
}

// The brief is read by the model, so it is always English whatever the UI language is.
function briefSeconds(s: number): string {
  return Number.isFinite(s) ? `${s.toFixed(2)} s` : "–";
}

function briefScene(scene: Scene, index: number): string {
  return scene.label ? `${index + 1} ${scene.label}` : `Scene ${index + 1}`;
}

// Plain-text edit list for the agent. Times are given as timecode and frame
// numbers of the render the marks were placed on, so nothing is ambiguous.
export function buildBrief(opts: {
  project: ProjectSummary;
  render: Render | null;
  fps: number;
  scenes: Scene[];
  edits: EditItem[];
}): string {
  const { project, render, fps, scenes, edits } = opts;
  const lines: string[] = [];
  lines.push(`Project: ${project.name} (${project.engineLabel})`);
  lines.push(`Folder: ${project.path}`);
  if (render) {
    lines.push(
      `Version: ${render.label} · ${render.format.width}×${render.format.height} · ${fps} fps · ${briefSeconds(render.duration)}`,
    );
  }
  lines.push("Times are given as timecode (HH:MM:SS:FF) and frame number; frames start at 0. Ranges include the end frame.");
  lines.push("Each edit has a number (like #3); messages refer to edits by that number.");
  lines.push("");
  lines.push(`Edits (${edits.length}):`);
  edits.forEach((e) => {
    const f0 = frames(e.start, fps);
    let where: string;
    if (e.end !== undefined) {
      const f1 = Math.max(f0, frames(e.end, fps) - 1);
      where = `${timecode(f0, fps)} → ${timecode(f1, fps)} (frames ${f0}–${f1}, ${f1 - f0 + 1} frames, ${briefSeconds(e.end - e.start)})`;
    } else {
      where = `${timecode(f0, fps)} (frame ${f0})`;
    }
    const sc = sceneAt(scenes, e.start);
    const scenePart = sc ? ` · scene ${briefScene(sc.scene, sc.index)}` : "";
    const action =
      e.kind === "cut" ? "CUT" : e.kind === "trim" ? "TRIM (remove range)" : e.kind === "marker" ? "MARKER" : "NOTE";
    const other = e.renderId && render && e.renderId !== render.id ? ` · marked on ${e.renderId}` : "";
    lines.push(`${editTag(e)} ${action} ${where}${scenePart}${other}`);
    if (e.note.trim()) lines.push(`   ${e.note.trim().replace(/\n/g, "\n   ")}`);
  });
  return lines.join("\n");
}

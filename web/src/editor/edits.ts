import type { EditItem, EditKind, ProjectSummary, Render, Scene } from "../../../shared/contract";
import { seconds, timecode } from "../format";
import { sceneName } from "./Timeline";

export const EDIT_LABEL: Record<EditKind, string> = {
  marker: "İşaret",
  cut: "Kesme",
  trim: "Kırpma",
  note: "Not",
};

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
  return { id: newEditId(), ref, kind, start, end, note: "", renderId, createdAt: now, updatedAt: now };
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
  lines.push(`Proje: ${project.name} (${project.engineLabel})`);
  lines.push(`Klasör: ${project.path}`);
  if (render) {
    lines.push(
      `Sürüm: ${render.label} · ${render.format.width}×${render.format.height} · ${fps} fps · ${seconds(render.duration, 2)}`,
    );
  }
  lines.push("Zamanlar zaman kodu (SS:DD:SN:KR) ve kare numarasıyla, kare 0'dan başlar. Aralıklarda bitiş karesi dahil.");
  lines.push("Her düzenlemenin bir numarası var (#3 gibi); mesajlarda bu numarayla anılır.");
  lines.push("");
  lines.push(`Düzenlemeler (${edits.length}):`);
  edits.forEach((e) => {
    const f0 = frames(e.start, fps);
    let where: string;
    if (e.end !== undefined) {
      const f1 = Math.max(f0, frames(e.end, fps) - 1);
      where = `${timecode(f0, fps)} → ${timecode(f1, fps)} (kare ${f0}–${f1}, ${f1 - f0 + 1} kare, ${seconds(e.end - e.start, 2)})`;
    } else {
      where = `${timecode(f0, fps)} (kare ${f0})`;
    }
    const sc = sceneAt(scenes, e.start);
    const scenePart = sc ? ` · sahne ${sceneName(sc.scene, sc.index)}` : "";
    const action =
      e.kind === "cut" ? "KES" : e.kind === "trim" ? "KIRP (aralığı çıkar)" : e.kind === "marker" ? "İŞARET" : "NOT";
    const other = e.renderId && render && e.renderId !== render.id ? ` · ${e.renderId} üzerinde işaretlendi` : "";
    lines.push(`${editTag(e)} ${action} ${where}${scenePart}${other}`);
    if (e.note.trim()) lines.push(`   ${e.note.trim().replace(/\n/g, "\n   ")}`);
  });
  return lines.join("\n");
}

import { useMemo, useState, type ReactNode } from "react";
import type { Asset, AssetKind, EditItem, ProjectDetail, Render, Scene, Timeline } from "../../../shared/contract";
import { bytes, date, ratio, seconds, timecode } from "../format";
import { EDIT_LABEL, sceneAt } from "./edits";
import { sceneName, TRACK_LABEL } from "./Timeline";
import type { PlayerController } from "./controller";
import type { Selection } from "./types";

// ---------- assets ----------

const KIND_LABEL: Record<AssetKind, string> = {
  image: "Görseller",
  video: "Videolar",
  audio: "Sesler",
  font: "Fontlar",
  other: "Diğer",
};
const KIND_ORDER: AssetKind[] = ["image", "video", "audio", "font", "other"];

export function AssetsPanel({
  assets,
  selection,
  onSelect,
}: {
  assets: Asset[];
  selection: Selection;
  onSelect: (s: Selection) => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<AssetKind, Asset[]>();
    for (const a of assets) map.set(a.kind, [...(map.get(a.kind) ?? []), a]);
    return KIND_ORDER.filter((k) => map.has(k)).map((k) => ({ kind: k, items: map.get(k)! }));
  }, [assets]);

  return (
    <div className="panel-scroll">
        {groups.length === 0 && <div className="muted pad">Varlık yok</div>}
        {groups.map((g) => (
          <section key={g.kind} className="asset-group">
            <div className="asset-group-head">
              {KIND_LABEL[g.kind]} <span className="muted">{g.items.length}</span>
            </div>
            <div className={g.kind === "image" ? "asset-grid" : "asset-list"}>
              {g.items.map((a) => {
                const selected = selection?.kind === "asset" && selection.path === a.path;
                return g.kind === "image" ? (
                  <button
                    key={a.path}
                    className={`asset-thumb ${selected ? "selected" : ""}`}
                    title={a.path}
                    onClick={() => onSelect({ kind: "asset", path: a.path })}
                  >
                    <img src={a.url} alt="" loading="lazy" />
                  </button>
                ) : (
                  <button
                    key={a.path}
                    className={`asset-row ${selected ? "selected" : ""}`}
                    title={a.path}
                    onClick={() => onSelect({ kind: "asset", path: a.path })}
                  >
                    <span className={`asset-icon ${a.kind}`} />
                    <span className="asset-name">
                      {a.name}
                      <span className="asset-dir">{a.path.split("/").slice(0, -1).join("/")}</span>
                    </span>
                    <span className="muted small">{bytes(a.sizeBytes)}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
    </div>
  );
}

// ---------- edits ----------

export function EditsPanel({
  edits,
  fps,
  scenes,
  selection,
  onSelect,
  onCopy,
}: {
  edits: EditItem[];
  fps: number;
  scenes: Scene[];
  selection: Selection;
  onSelect: (e: EditItem) => void;
  onCopy: () => Promise<boolean>;
}) {
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const f = (t: number) => timecode(Math.floor(t * fps + 1e-3), fps);
  return (
    <>
      <div className="panel-scroll">
        {edits.length === 0 && <div className="muted pad">Düzenleme yok</div>}
        <div className="edit-list">
          {edits.map((e) => {
            const sc = sceneAt(scenes, e.start);
            const selected = selection?.kind === "edit" && selection.id === e.id;
            return (
              <button key={e.id} className={`edit-row ${selected ? "selected" : ""}`} onClick={() => onSelect(e)}>
                <span className={`edit-dot edit-${e.kind}`} />
                <span className="edit-main">
                  <span className="edit-top">
                    <b>{EDIT_LABEL[e.kind]}</b>
                    <span className="mono">
                      {f(e.start)}
                      {e.end !== undefined && ` → ${f(e.end - 1 / fps)}`}
                    </span>
                  </span>
                  {sc && <span className="muted small">{sceneName(sc.scene, sc.index)}</span>}
                  {e.note && <span className="edit-note">{e.note}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="panel-foot">
        <button
          className="btn primary"
          disabled={edits.length === 0}
          onClick={async () => {
            setCopied((await onCopy()) ? "ok" : "fail");
            window.setTimeout(() => setCopied(null), 2000);
          }}
        >
          Claude için kopyala
        </button>
        {copied === "ok" && <span className="muted small">Kopyalandı</span>}
        {copied === "fail" && <span className="error-text small">Kopyalanamadı</span>}
      </div>
    </>
  );
}

// ---------- inspector ----------

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="kv">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
    </div>
  );
}

export function Inspector({
  detail,
  render,
  timeline,
  selection,
  controller,
  edits,
  onEditNote,
  onDeleteEdit,
  focusEditId,
}: {
  detail: ProjectDetail;
  render: Render | null;
  timeline: Timeline | null;
  selection: Selection;
  controller: PlayerController;
  edits: EditItem[];
  onEditNote: (id: string, note: string) => void;
  onDeleteEdit: (id: string) => void;
  focusEditId: string | null;
}) {
  const fps = timeline?.format.fps ?? 30;
  const frameOf = (t: number) => Math.round(t * fps);

  if (selection?.kind === "edit") {
    const e = edits.find((x) => x.id === selection.id);
    if (e) {
      const sc = timeline ? sceneAt(timeline.scenes, e.start) : null;
      const f0 = Math.floor(e.start * fps + 1e-3);
      const f1 = e.end !== undefined ? Math.floor(e.end * fps + 1e-3) - 1 : null;
      return (
        <div className="inspector">
          <div className="insp-title">
            <span className={`edit-dot edit-${e.kind}`} /> {EDIT_LABEL[e.kind]}
          </div>
          {f1 === null ? (
            <Row k="Kare" v={`${timecode(f0, fps)} · ${f0}`} />
          ) : (
            <>
              <Row k="Giriş" v={`${timecode(f0, fps)} · ${f0}`} />
              <Row k="Çıkış" v={`${timecode(f1, fps)} · ${f1}`} />
              <Row k="Süre" v={`${f1 - f0 + 1} kare · ${seconds((f1 - f0 + 1) / fps, 2)}`} />
            </>
          )}
          {sc && <Row k="Sahne" v={sceneName(sc.scene, sc.index)} />}
          {e.renderId && <Row k="Sürüm" v={e.renderId} />}
          <textarea
            key={e.id}
            className="insp-textarea"
            placeholder="Not"
            rows={4}
            autoFocus={focusEditId === e.id}
            defaultValue={e.note}
            onChange={(ev) => onEditNote(e.id, ev.target.value)}
          />
          <div className="insp-actions">
            <button className="btn" onClick={() => controller.seekTime(e.start)}>
              Git
            </button>
            <button className="btn danger-ghost" onClick={() => onDeleteEdit(e.id)}>
              Sil
            </button>
          </div>
        </div>
      );
    }
  }

  if (selection?.kind === "scene" && timeline) {
    const index = timeline.scenes.findIndex((s) => s.id === selection.id);
    const s = timeline.scenes[index];
    if (s) {
      return (
        <div className="inspector">
          <div className="insp-title">{sceneName(s, index)}</div>
          <Row k="Başlangıç" v={timecode(frameOf(s.start), fps)} />
          <Row k="Bitiş" v={timecode(frameOf(s.end), fps)} />
          <Row k="Süre" v={`${seconds(s.end - s.start, 2)} · ${frameOf(s.end) - frameOf(s.start)} kare`} />
          <Row k="Kaynak" v={s.source === "manifest" ? "Sahne listesi" : "Kesme tespiti"} />
          {s.notes && <div className="insp-notes">{s.notes}</div>}
          <div className="insp-actions">
            <button className="btn" onClick={() => controller.seekTime(s.start)}>
              Başa git
            </button>
            <button className="btn" onClick={() => controller.seekFrame(frameOf(s.end) - 1)}>
              Sona git
            </button>
          </div>
        </div>
      );
    }
  }

  if (selection?.kind === "clip" && timeline) {
    const track = timeline.tracks.find((t) => t.clips.some((x) => x.id === selection.id));
    const c = track?.clips.find((x) => x.id === selection.id);
    if (track && c) {
      return (
        <div className="inspector">
          <div className="insp-title">{c.label}</div>
          <Row k="Kanal" v={TRACK_LABEL[track.kind]} />
          <Row k="Başlangıç" v={timecode(frameOf(c.start), fps)} />
          <Row k="Bitiş" v={timecode(frameOf(c.end), fps)} />
          <Row k="Süre" v={seconds(c.end - c.start, 2)} />
          {c.mediaStart !== undefined && <Row k="Kaynakta başlangıç" v={seconds(c.mediaStart, 2)} />}
          {c.volume !== undefined && <Row k="Seviye" v={c.volume} />}
          {c.gain && <Row k="Seviye noktası" v={c.gain.length} />}
          {c.src && <Row k="Dosya" v={<code>{c.src}</code>} />}
          {c.url && c.kind === "audio" && <audio className="insp-audio" controls src={c.url} preload="none" />}
          <div className="insp-actions">
            <button className="btn" onClick={() => controller.seekTime(c.start)}>
              Başa git
            </button>
          </div>
        </div>
      );
    }
  }

  if (selection?.kind === "asset") {
    const a = detail.assets.find((x) => x.path === selection.path);
    if (a) {
      return (
        <div className="inspector">
          <div className="insp-title">{a.name}</div>
          {a.kind === "image" && <img className="insp-preview" src={a.url} alt="" />}
          {a.kind === "audio" && <audio className="insp-audio" controls src={a.url} preload="none" />}
          {a.kind === "video" && <video className="insp-preview" controls src={a.url} preload="metadata" />}
          <Row k="Yol" v={<code>{a.path}</code>} />
          <Row k="Boyut" v={bytes(a.sizeBytes)} />
        </div>
      );
    }
  }

  if (!render) return <div className="inspector muted">Render yok</div>;
  return (
    <div className="inspector">
      <div className="insp-title">{render.label}</div>
      <Row k="Çözünürlük" v={`${render.format.width}×${render.format.height} · ${ratio(render.format.width, render.format.height)}`} />
      <Row k="Kare hızı" v={`${render.format.fps} fps`} />
      <Row k="Süre" v={seconds(render.duration, 2)} />
      <Row k="Boyut" v={bytes(render.sizeBytes)} />
      <Row k="Tarih" v={date(render.createdAt)} />
      <Row k="Motor" v={detail.project.engineLabel} />
      <Row k="Klasör" v={<code>{detail.project.path}</code>} />
    </div>
  );
}

// ---------- Claude ----------

export function ChatPanel({ pending }: { pending: number }) {
  const [text, setText] = useState("");
  return (
    <div className="chat">
      <div className="panel-head">
        Claude <span className="pill off">Bağlı değil</span>
        {pending > 0 && <span className="pill on">{pending} düzenleme</span>}
      </div>
      <div className="chat-log" />
      <div className="chat-input">
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Mesaj" rows={3} disabled />
        <button className="btn primary" disabled>
          Gönder
        </button>
      </div>
    </div>
  );
}

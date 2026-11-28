import { useMemo, useRef, useState, type ReactNode } from "react";
import type { Asset, AssetKind, EditItem, EditStatus, ProjectDetail, Render, Scene, Timeline } from "../../../shared/contract";
import { api } from "../api";
import { Segmented } from "../ui/Segmented";
import { bytes, date, ratio, seconds, timecode } from "../format";
import { editLabel, editTag, sceneAt } from "./edits";
import { sceneName, trackLabel } from "./Timeline";
import { t } from "../i18n";
import type { PlayerController } from "./controller";
import { ClipEdit } from "./ClipEdit";
import type { Selection } from "./types";

// ---------- assets ----------

const KIND_ORDER: AssetKind[] = ["image", "video", "audio", "font", "other"];

export function AssetsPanel({
  projectId,
  assets,
  selection,
  onSelect,
  onUploaded,
}: {
  projectId: string;
  assets: Asset[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  onUploaded: () => void;
}) {
  const [drag, setDrag] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true);
    let done = 0;
    let dir = "";
    try {
      for (const file of files) {
        setStatus({ text: t("assets.uploading", { name: file.name }) });
        const res = await api.uploadAsset(projectId, file);
        dir = res.path.split("/").slice(0, -1).join("/");
        done++;
      }
      setStatus({ text: t("assets.uploaded", { n: done, dir }) });
    } catch (e) {
      setStatus({ text: t("assets.uploadFailed", { error: (e as Error).message }), error: true });
    } finally {
      setBusy(false);
      if (done) onUploaded();
    }
  };

  const groups = useMemo(() => {
    const map = new Map<AssetKind, Asset[]>();
    for (const a of assets) map.set(a.kind, [...(map.get(a.kind) ?? []), a]);
    return KIND_ORDER.filter((k) => map.has(k)).map((k) => ({ kind: k, items: map.get(k)! }));
  }, [assets]);

  return (
    <div
      className={`panel-scroll drop-zone${drag ? " over" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        void upload([...e.dataTransfer.files]);
      }}
    >
        <div className="asset-tools">
          <button className="btn sm" disabled={busy} onClick={() => input.current?.click()}>
            {t("assets.upload")}
          </button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            data-testid="asset-input"
            onChange={(e) => {
              void upload([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          {status && <span className={`small ${status.error ? "error-text" : "muted"}`}>{status.text}</span>}
        </div>
        {drag && <div className="drop-hint">{t("assets.drop")}</div>}
        {groups.length === 0 && <div className="muted pad">{t("assets.empty")}</div>}
        {groups.map((g) => (
          <section key={g.kind} className="asset-group">
            <div className="asset-group-head">
              {t(`assets.${g.kind}`)} <span className="muted">{g.items.length}</span>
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
  const [filter, setFilter] = useState<EditStatus | "all">("all");
  const f = (t: number) => timecode(Math.floor(t * fps + 1e-3), fps);
  const count = (st: EditStatus) => edits.filter((e) => e.status === st).length;
  const shown = filter === "all" ? edits : edits.filter((e) => e.status === filter);
  const open = count("open");
  return (
    <>
      {edits.length > 0 && (
        <div className="edit-filter">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: `${t("edits.all")} ${edits.length}` },
              { value: "open", label: `${t("status.open")} ${open}` },
              { value: "sent", label: `${t("status.sent")} ${count("sent")}` },
              { value: "done", label: `${t("status.done")} ${count("done")}` },
            ]}
          />
        </div>
      )}
      <div className="panel-scroll">
        {edits.length === 0 && <div className="muted pad">{t("edits.empty")}</div>}
        {edits.length > 0 && shown.length === 0 && <div className="muted pad">{t("edits.noneHere")}</div>}
        <div className="edit-list">
          {shown.map((e) => {
            const sc = sceneAt(scenes, e.start);
            const selected = selection?.kind === "edit" && selection.id === e.id;
            return (
              <button
                key={e.id}
                className={`edit-row status-${e.status} ${selected ? "selected" : ""}`}
                onClick={() => onSelect(e)}
              >
                <span className={`edit-dot edit-${e.kind}`} />
                <span className="edit-main">
                  <span className="edit-top">
                    <b>
                      <span className="edit-ref">{editTag(e)}</span> {editLabel(e.kind)}
                    </b>
                    {e.status !== "open" && <span className={`status-tag ${e.status}`}>{t(`status.${e.status}`)}</span>}
                    <span className="mono">
                      {f(e.start)}
                      {e.end !== undefined && ` → ${f(e.end - 1 / fps)}`}
                    </span>
                  </span>
                  {sc && <span className="muted small">{sceneName(sc.scene, sc.index)}</span>}
                  {e.note && <span className="edit-note">{e.note}</span>}
                  {e.status === "done" && e.doneNote && <span className="edit-done-note">{e.doneNote}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="panel-foot">
        <button
          className="btn primary"
          disabled={open === 0}
          onClick={async () => {
            setCopied((await onCopy()) ? "ok" : "fail");
            window.setTimeout(() => setCopied(null), 2000);
          }}
        >
          {t("edits.copy")}
        </button>
        {copied === "ok" && <span className="muted small">{t("edits.copied")}</span>}
        {copied === "fail" && <span className="error-text small">{t("edits.copyFailed")}</span>}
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
  onEditStatus,
  focusEditId,
  onSourceChanged,
  onInstruction,
}: {
  detail: ProjectDetail;
  render: Render | null;
  timeline: Timeline | null;
  selection: Selection;
  controller: PlayerController;
  edits: EditItem[];
  onEditNote: (id: string, note: string) => void;
  onDeleteEdit: (id: string) => void;
  onEditStatus: (id: string, status: EditStatus) => void;
  focusEditId: string | null;
  onSourceChanged: () => void;
  onInstruction: (start: number, end: number, note: string) => void;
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
            <span className={`edit-dot edit-${e.kind}`} /> <span className="edit-ref">{editTag(e)}</span> {editLabel(e.kind)}
          </div>
          {f1 === null ? (
            <Row k={t("insp.frame")} v={`${timecode(f0, fps)} · ${f0}`} />
          ) : (
            <>
              <Row k={t("insp.in")} v={`${timecode(f0, fps)} · ${f0}`} />
              <Row k={t("insp.out")} v={`${timecode(f1, fps)} · ${f1}`} />
              <Row k={t("insp.duration")} v={t("insp.framesThenTime", { n: String(f1 - f0 + 1), time: seconds((f1 - f0 + 1) / fps, 2) })} />
            </>
          )}
          {sc && <Row k={t("insp.scene")} v={sceneName(sc.scene, sc.index)} />}
          {e.renderId && <Row k={t("insp.version")} v={e.renderId} />}
          <div className="insp-status">
            <Segmented
              value={e.status}
              onChange={(st) => onEditStatus(e.id, st)}
              options={(["open", "sent", "done"] as const).map((st) => ({ value: st, label: t(`status.${st}`) }))}
            />
          </div>
          {e.status === "done" && e.doneIn && <Row k={t("insp.doneIn")} v={e.doneIn} />}
          {e.status === "done" && e.doneNote && <div className="insp-notes">{e.doneNote}</div>}
          <textarea
            key={e.id}
            className="insp-textarea"
            placeholder={t("insp.note")}
            rows={4}
            autoFocus={focusEditId === e.id}
            defaultValue={e.note}
            onChange={(ev) => onEditNote(e.id, ev.target.value)}
            // Esc leaves the note so the keyboard shortcuts work again.
            onKeyDown={(ev) => {
              if (ev.key === "Escape") {
                ev.preventDefault();
                ev.currentTarget.blur();
              }
            }}
          />
          <div className="insp-actions">
            <button className="btn" onClick={() => controller.seekTime(e.start)}>
              {t("insp.go")}
            </button>
            <button className="btn danger-ghost" onClick={() => onDeleteEdit(e.id)}>
              {t("common.delete")}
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
          <Row k={t("insp.start")} v={timecode(frameOf(s.start), fps)} />
          <Row k={t("insp.end")} v={timecode(frameOf(s.end), fps)} />
          <Row k={t("insp.duration")} v={t("insp.timeThenFrames", { time: seconds(s.end - s.start, 2), n: String(frameOf(s.end) - frameOf(s.start)) })} />
          <Row k={t("insp.source")} v={s.source === "manifest" ? t("insp.sourceManifest") : t("insp.sourceDetected")} />
          {s.notes && <div className="insp-notes">{s.notes}</div>}
          <div className="insp-actions">
            <button className="btn" onClick={() => controller.seekTime(s.start)}>
              {t("insp.goStart")}
            </button>
            <button className="btn" onClick={() => controller.seekFrame(frameOf(s.end) - 1)}>
              {t("insp.goEnd")}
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
          <div className="insp-title">{c.text ? `${trackLabel(track.kind)} · ${c.label}` : c.label}</div>
          {!c.text && <Row k={t("insp.track")} v={trackLabel(track.kind)} />}
          <Row k={t("insp.duration")} v={seconds(c.end - c.start, 2)} />
          {c.mediaStart !== undefined && <Row k={t("insp.mediaStart")} v={seconds(c.mediaStart, 2)} />}
          {c.volume !== undefined && <Row k={t("insp.level")} v={c.volume} />}
          {c.gain && <Row k={t("insp.gainPoints")} v={c.gain.length} />}
          {c.src && <Row k={t("insp.file")} v={<code>{c.src}</code>} />}
          {c.url && c.kind === "audio" && <audio className="insp-audio" controls src={c.url} preload="none" />}
          <ClipEdit
            projectId={detail.project.id}
            clip={c}
            track={track}
            fps={fps}
            onSourceChanged={onSourceChanged}
            onInstruction={onInstruction}
          />
          <div className="insp-actions">
            <button className="btn" onClick={() => controller.seekTime(c.start)}>
              {t("insp.goStart")}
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
          <Row k={t("insp.path")} v={<code>{a.path}</code>} />
          <Row k={t("insp.size")} v={bytes(a.sizeBytes)} />
        </div>
      );
    }
  }

  if (!render) return <div className="inspector muted">{t("common.noRender")}</div>;
  return (
    <div className="inspector">
      <div className="insp-title">{render.label}</div>
      <Row k={t("insp.resolution")} v={`${render.format.width}×${render.format.height} · ${ratio(render.format.width, render.format.height)}`} />
      <Row k={t("insp.frameRate")} v={`${render.format.fps} fps`} />
      <Row k={t("insp.duration")} v={seconds(render.duration, 2)} />
      <Row k={t("insp.size")} v={bytes(render.sizeBytes)} />
      <Row k={t("insp.date")} v={date(render.createdAt)} />
      <Row k={t("insp.engine")} v={detail.project.engineLabel} />
      <Row k={t("insp.folder")} v={<code>{detail.project.path}</code>} />
    </div>
  );
}

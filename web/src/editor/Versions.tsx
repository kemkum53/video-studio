import { useEffect, useState } from "react";
import type { Render, VersionInfo } from "../../../shared/contract";
import { api, frameUrl } from "../api";
import { bytes, date, seconds } from "../format";
import { t } from "../i18n";

// Every render of the project, newest first, with the message that produced it,
// the marks it carries out and its exports.
export function VersionsPanel({
  projectId,
  renders,
  shownId,
  compareId,
  refreshKey,
  onOpen,
  onCompare,
}: {
  projectId: string;
  renders: Render[];
  shownId: string | null;
  compareId: string | null;
  refreshKey: unknown; // reload when this changes (new render, finished export)
  onOpen: (id: string) => void;
  onCompare: (id: string) => void;
}) {
  const [info, setInfo] = useState<Map<string, VersionInfo>>(new Map());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .versions(projectId)
      .then((list) => live && setInfo(new Map(list.map((v) => [v.renderId, v]))))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [projectId, refreshKey]);

  if (!renders.length) return <div className="panel-scroll"><div className="muted pad">{t("versions.empty")}</div></div>;

  return (
    <div className="panel-scroll">
      {error && <div className="error-text small pad">{error}</div>}
      <div className="version-list">
        {renders.map((r) => {
          const v = info.get(r.id);
          const shown = r.id === shownId;
          return (
            <div key={r.id} className={`version-row${shown ? " shown" : ""}`} data-render={r.id}>
              <img className="version-thumb" src={frameUrl(projectId, { render: r.id, w: 160 })} alt="" loading="lazy" />
              <div className="version-main">
                <div className="version-top">
                  <b>{r.label}</b>
                  {r.kind === "draft" && <span className="status-tag sent">{t("render.draft")}</span>}
                  {shown && <span className="status-tag open">{t("versions.shown")}</span>}
                  {r.id === compareId && <span className="status-tag open">B</span>}
                </div>
                <div className="muted small">
                  {date(r.createdAt)} · {seconds(r.duration, 1)} · {bytes(r.sizeBytes)}
                </div>
                {v?.prompt !== undefined && v?.prompt !== null && (
                  <div className="version-prompt" title={v.prompt}>
                    {v.prompt || t("versions.editList", { n: v.edits })}
                  </div>
                )}
                {v && v.doneRefs.length > 0 && (
                  <div className="small version-done">{t("versions.done", { refs: v.doneRefs.map((n) => `#${n}`).join(" ") })}</div>
                )}
                {v && v.marksOn > 0 && <div className="muted small">{t("versions.marks", { n: v.marksOn })}</div>}
                {v && v.exports.length > 0 && (
                  <div className="version-exports">
                    {v.exports.map((x) => (
                      <a key={x.file} className="chip" href={x.url} download={x.file} title={`${x.width}×${x.height}`}>
                        {t(`export.preset.${x.preset}`)} · {bytes(x.sizeBytes)}
                      </a>
                    ))}
                  </div>
                )}
                <div className="version-actions">
                  <button className="btn sm" disabled={shown} onClick={() => onOpen(r.id)}>
                    {t("versions.open")}
                  </button>
                  <button className="btn ghost sm" disabled={shown || r.id === compareId} onClick={() => onCompare(r.id)}>
                    {t("versions.compare")}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

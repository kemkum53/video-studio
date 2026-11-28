// Export a render for a platform. Three presets, the render's loudness next to the target,
// progress while it runs and a download link when it is done.
import { useEffect, useState } from "react";
import type { ExportInfo, ExportPresetId, Loudness, Render } from "../../../shared/contract";
import { api } from "../api";
import { bytes, date } from "../format";
import { fmtNumber, t } from "../i18n";
import { onJobFinished, useJobs } from "../jobs";
import { Modal } from "../ui/Modal";

const PRESETS: ExportPresetId[] = ["vertical", "youtube", "whatsapp"];

function lufsText(v: number | null): string {
  return v === null ? t("export.noSound") : t("export.lufs", { v: fmtNumber(v, 1) });
}

export function ExportDialog({
  projectId,
  renders,
  initialRender,
  onClose,
  onExported,
}: {
  projectId: string;
  renders: Render[];
  initialRender: string | null;
  onClose: () => void;
  onExported: () => void;
}) {
  const [renderId, setRenderId] = useState(initialRender ?? renders[0]?.id ?? "");
  const [preset, setPreset] = useState<ExportPresetId>(() => {
    const r = renders.find((x) => x.id === (initialRender ?? renders[0]?.id));
    return r && r.format.width > r.format.height ? "youtube" : "vertical";
  });
  const [loud, setLoud] = useState<Loudness | "measuring" | null>(null);
  const [list, setList] = useState<ExportInfo[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useJobs(projectId).find((j) => j.id === jobId) ?? null;
  const running = job !== null && !job.finishedAt;

  useEffect(() => {
    if (!renderId) return;
    setLoud("measuring");
    let live = true;
    api
      .loudness(projectId, renderId)
      .then((l) => live && setLoud(l))
      .catch(() => live && setLoud(null));
    return () => {
      live = false;
    };
  }, [projectId, renderId]);

  const reload = () => void api.exports(projectId).then(setList).catch(() => undefined);
  useEffect(reload, [projectId]);

  useEffect(
    () =>
      onJobFinished((j) => {
        if (j.projectId !== projectId || j.kind !== "export") return;
        reload();
        onExported();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId],
  );

  const start = async () => {
    setError(null);
    try {
      setJobId((await api.exportRender(projectId, preset, renderId)).id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const result = job?.status === "done" ? list.find((x) => x.file === job.renderId) : undefined;
  const forRender = list.filter((x) => x.renderId === renderId);

  return (
    <Modal title={t("export.title")} dirty={false} onClose={onClose}>
      <div className="export-dialog">
        <label className="field">
          <span>{t("export.version")}</span>
          <select value={renderId} disabled={running} onChange={(e) => setRenderId(e.target.value)}>
            {renders.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label} · {r.format.width}×{r.format.height} · {date(r.createdAt)}
              </option>
            ))}
          </select>
        </label>

        <div className="export-presets" role="radiogroup">
          {PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={preset === p}
              className={`menu-row${preset === p ? " on" : ""}`}
              disabled={running}
              onClick={() => setPreset(p)}
            >
              <b>{t(`export.preset.${p}`)}</b>
              <span className="muted small">{t(`export.hint.${p}`)}</span>
            </button>
          ))}
        </div>

        <div className="kv">
          <span className="k">{t("export.loudness")}</span>
          <span className="v">{loud === "measuring" ? t("export.measuring") : loud ? lufsText(loud.lufs) : "–"}</span>
        </div>

        {job && running && (
          <div className="job-pill wide">
            <span>{job.status === "queued" ? t("render.queued") : job.phase === "measure" ? t("export.measure") : t("export.encode")}</span>
            {job.phase === "encode" && (
              <>
                <span className="bar">
                  <i style={{ width: `${Math.round(job.progress * 100)}%` }} />
                </span>
                <span className="muted">{Math.round(job.progress * 100)}%</span>
              </>
            )}
            <button className="icon-btn sm" aria-label={t("render.cancel")} onClick={() => void api.cancelJob(job.id)}>
              ×
            </button>
          </div>
        )}
        {job?.status === "failed" && <div className="error-text small">{t("export.failed")}: {job.error}</div>}
        {error && <div className="error-text small">{error}</div>}
        {result && (
          <div className="export-result">
            <span>
              {t("export.ready")} · {result.width}×{result.height} · {bytes(result.sizeBytes)} · {lufsText(result.lufsAfter)}
            </span>
            <a className="btn primary sm" href={result.url} download={result.file}>
              {t("export.download")}
            </a>
          </div>
        )}

        {forRender.length > 0 && (
          <div className="export-previous">
            <div className="muted small">{t("export.previous")}</div>
            {forRender.map((x) => (
              <div key={x.file} className="export-row">
                <span>{t(`export.preset.${x.preset}`)}</span>
                <span className="muted small">
                  {x.width}×{x.height} · {bytes(x.sizeBytes)} · {lufsText(x.lufsAfter)}
                </span>
                <a className="link-btn" href={x.url} download={x.file}>
                  {t("export.download")}
                </a>
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button className="btn primary" disabled={running || !renderId} onClick={() => void start()}>
            {t("export.start")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

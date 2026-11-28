// Render button in the editor top bar. While a job for this project is queued or running it
// turns into a progress pill with cancel; a finished job offers to open the new version.
import { useEffect, useRef, useState } from "react";
import type { CompositionInfo, RenderJob, RenderQuality } from "../../../shared/contract";
import { api } from "../api";
import { t } from "../i18n";
import { onJobFinished, useJobs } from "../jobs";

interface Props {
  projectId: string;
  onOpenRender: (renderId: string) => void;
}

export function RenderControl({ projectId, onOpenRender }: Props) {
  const jobs = useJobs(projectId);
  const active = jobs.find((j) => j.status === "running") ?? jobs.find((j) => j.status === "queued") ?? null;
  const [menu, setMenu] = useState(false);
  const [comps, setComps] = useState<CompositionInfo[] | null>(null);
  const [comp, setComp] = useState<string>("");
  const [finished, setFinished] = useState<RenderJob | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = useRef(onOpenRender);
  open.current = onOpenRender;

  // Refresh the version list when any render of this project ends; keep the result visible.
  useEffect(
    () =>
      onJobFinished((job) => {
        // Exports report in their own dialog.
        if (job.projectId !== projectId || job.status === "canceled" || job.kind !== "render") return;
        setFinished(job);
        setShowLog(false);
        if (job.status === "done" && job.renderId) open.current(job.renderId);
      }),
    [projectId],
  );

  // Close the menu or log on an outside click.
  useEffect(() => {
    if (!menu && !showLog) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) {
        setMenu(false);
        setShowLog(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [menu, showLog]);

  const toggleMenu = () => {
    setMenu((v) => !v);
    setError(null);
    if (!comps) {
      api
        .compositions(projectId)
        .then((list) => {
          const video = list.filter((c) => !c.still);
          setComps(video);
          setComp(video[0]?.id ?? "");
        })
        .catch(() => setComps([]));
    }
  };

  const start = async (quality: RenderQuality) => {
    setError(null);
    try {
      await api.render(projectId, quality, comps && comps.length > 1 ? comp : undefined);
      setMenu(false);
      setFinished(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (active) {
    const pct = Math.round(active.progress * 100);
    const phase =
      active.status === "queued"
        ? t("render.queued")
        : active.phase === "install"
          ? t("render.installing")
          : active.phase === "timeline"
            ? t("render.timeline")
            : active.phase === "measure"
              ? t("export.measure")
              : active.phase === "encode"
                ? t("export.encode")
                : t("render.rendering");
    return (
      <div className="job-pill" title={active.log.at(-1) ?? ""}>
        <span>{phase}</span>
        {active.status === "running" && (active.phase === "render" || active.phase === "encode") && (
          <>
            <span className="bar">
              <i style={{ width: `${pct}%` }} />
            </span>
            <span className="muted">{pct}%</span>
          </>
        )}
        <button className="icon-btn sm" aria-label={t("render.cancel")} title={t("render.cancel")} onClick={() => void api.cancelJob(active.id)}>
          ×
        </button>
      </div>
    );
  }

  return (
    <div className="render-control" ref={box}>
      {finished && finished.status === "done" && finished.renderId && (
        <button className="job-done" onClick={() => setFinished(null)} title={t("common.close")}>
          {t("render.ready", { id: finished.renderId })}
        </button>
      )}
      {finished && finished.status === "failed" && (
        <button className="job-failed" onClick={() => setShowLog((v) => !v)}>
          {t("render.failed")}
        </button>
      )}
      <button className="btn" onClick={toggleMenu} aria-expanded={menu}>
        {t("render.button")} ▾
      </button>
      {menu && (
        <div className="render-menu">
          {comps && comps.length > 1 && (
            <label className="field">
              <span>{t("render.composition")}</span>
              <select value={comp} onChange={(e) => setComp(e.target.value)}>
                {comps.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="menu-row" onClick={() => void start("final")}>
            <b>{t("render.final")}</b>
            <span className="muted small">{t("render.finalHint")}</span>
          </button>
          <button className="menu-row" onClick={() => void start("draft")}>
            <b>{t("render.draft")}</b>
            <span className="muted small">{t("render.draftHint")}</span>
          </button>
          {error && <div className="error-text small">{error}</div>}
        </div>
      )}
      {showLog && finished && (
        <div className="render-menu render-log">
          <div className="error-text small">{finished.error}</div>
          <pre>{finished.log.slice(-25).join("\n")}</pre>
        </div>
      )}
    </div>
  );
}

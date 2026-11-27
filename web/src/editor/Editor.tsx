import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectDetail, Timeline as TimelineData } from "../../../shared/contract";
import { api } from "../api";
import { navigate } from "../App";
import { date } from "../format";
import { PlayerController } from "./controller";
import { AssetsPanel, ChatPanel, Inspector } from "./Panels";
import { Player } from "./Player";
import { clampZoom, Timeline } from "./Timeline";
import { Transport } from "./Transport";
import type { Selection } from "./types";

export function Editor({ projectId }: { projectId: string }) {
  const controller = useMemo(() => new PlayerController(), []);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [renderId, setRenderId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [pxPerSec, setPxPerSec] = useState<number | null>(null);
  const [loop, setLoop] = useState(false);
  const timelineHost = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api
      .project(projectId)
      .then((d) => {
        setDetail(d);
        setRenderId(d.renders[0]?.id ?? null);
      })
      .catch((e: Error) => setError(e.message));
  }, [projectId]);

  useEffect(() => {
    if (!detail) return;
    setTimeline(null);
    api
      .timeline(projectId, renderId ?? undefined)
      .then(setTimeline)
      .catch((e: Error) => setError(e.message));
  }, [projectId, renderId, detail]);

  const render = detail?.renders.find((r) => r.id === renderId) ?? null;

  useEffect(() => {
    if (timeline) controller.configure(timeline.format.fps, timeline.duration);
  }, [timeline, controller]);

  // Fit the whole film into the timeline on first load.
  useEffect(() => {
    if (!timeline || pxPerSec !== null) return;
    const w = (timelineHost.current?.clientWidth ?? 1200) - 132 - 24;
    setPxPerSec(clampZoom(w / Math.max(1, timeline.duration)));
  }, [timeline, pxPerSec]);

  const scenes = timeline?.scenes ?? [];
  const selectedScene = selection?.kind === "scene" ? scenes.find((s) => s.id === selection.id) : undefined;

  // Scene loop: wrap back to the scene start when playback passes its end.
  useEffect(() => {
    if (!loop || !selectedScene) return;
    const endFrame = Math.round(selectedScene.end * controller.fps);
    return controller.store.subscribe(() => {
      if (!controller.paused && controller.frame >= endFrame - 1) controller.seekTime(selectedScene.start);
    });
  }, [loop, selectedScene, controller]);

  const jumpScene = useCallback(
    (dir: 1 | -1) => {
      if (!scenes.length) return;
      const t = controller.frameToTime(controller.frame);
      const idx =
        dir > 0 ? scenes.findIndex((s) => s.start > t + 1e-3) : findLastIndex(scenes, (s) => s.start < t - 1 / controller.fps);
      const target = scenes[idx === -1 ? (dir > 0 ? scenes.length - 1 : 0) : idx];
      controller.pause();
      controller.seekTime(target.start);
      setSelection({ kind: "scene", id: target.id });
    },
    [scenes, controller],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target;
      if (el instanceof Element && el.closest("input, textarea, select, [contenteditable]")) return;
      if (document.querySelector(".modal")) return;
      const fps = Math.round(controller.fps);
      switch (e.key) {
        case " ":
        case "k":
        case "K":
          e.preventDefault();
          if (e.key === " ") controller.toggle();
          else controller.pause();
          break;
        case "ArrowLeft":
          e.preventDefault();
          controller.step(e.shiftKey ? -fps : -1);
          break;
        case "ArrowRight":
          e.preventDefault();
          controller.step(e.shiftKey ? fps : 1);
          break;
        case "ArrowUp":
          e.preventDefault();
          jumpScene(-1);
          break;
        case "ArrowDown":
          e.preventDefault();
          jumpScene(1);
          break;
        case "Home":
          e.preventDefault();
          controller.seekFrame(0);
          break;
        case "End":
          e.preventDefault();
          controller.seekFrame(controller.totalFrames - 1);
          break;
        case "j":
        case "J":
          controller.step(-fps);
          break;
        case "l":
        case "L":
          controller.play(controller.paused ? 1 : Math.min(4, controller.rate * 2));
          break;
        case "Escape":
          setSelection(null);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controller, jumpScene]);

  if (error) {
    return (
      <div className="page">
        <header className="topbar">
          <button className="btn ghost" onClick={() => navigate("#/")}>
            ← Projeler
          </button>
        </header>
        <div className="error-box pad">{error}</div>
      </div>
    );
  }

  if (!detail) return <div className="page center muted">Yükleniyor</div>;

  return (
    <div className="editor">
      <header className="topbar">
        <button className="btn ghost" onClick={() => navigate("#/")}>
          ← Projeler
        </button>
        <div className="title">{detail.project.name}</div>
        <span className="badge engine static">{detail.project.engineLabel}</span>
        <div className="spacer" />
        {detail.renders.length > 0 && (
          <label className="version-select">
            <span className="muted small">Sürüm</span>
            <select value={renderId ?? ""} onChange={(e) => setRenderId(e.target.value)}>
              {detail.renders.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label} · {date(r.createdAt)}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      <aside className="left">
        <AssetsPanel assets={detail.assets} selection={selection} onSelect={setSelection} />
      </aside>

      <section className="center-col">
        <Player render={render} controller={controller} />
        <Transport
          controller={controller}
          loop={loop}
          canLoop={Boolean(selectedScene)}
          onToggleLoop={() => setLoop((v) => !v)}
          onPrevScene={() => jumpScene(-1)}
          onNextScene={() => jumpScene(1)}
        />
      </section>

      <aside className="right">
        <div className="panel">
          <div className="panel-head">Özellikler</div>
          <div className="panel-scroll">
            <Inspector detail={detail} render={render} timeline={timeline} selection={selection} controller={controller} />
          </div>
        </div>
        <ChatPanel />
      </aside>

      <section className="bottom" ref={timelineHost}>
        {timeline && pxPerSec !== null ? (
          <Timeline
            projectId={projectId}
            renderId={renderId}
            data={timeline}
            controller={controller}
            selection={selection}
            onSelect={setSelection}
            pxPerSec={pxPerSec}
            onZoom={(z) => setPxPerSec(clampZoom(z))}
          />
        ) : (
          <div className="muted pad">Zaman çizelgesi hazırlanıyor</div>
        )}
      </section>
    </div>
  );
}

function findLastIndex<T>(arr: T[], fn: (x: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (fn(arr[i])) return i;
  return -1;
}

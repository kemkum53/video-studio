import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Clip, EditItem, EditKind, EditStatus, ProjectDetail, Timeline as TimelineData, Track } from "../../../shared/contract";
import { moveInstruction } from "./ClipEdit";
import { api } from "../api";
import { navigate } from "../App";
import { date, timecode } from "../format";
import { ContextMenu, type MenuItem, type MenuState } from "../ui/ContextMenu";
import { PlayerController } from "./controller";
import { buildBrief, editLabel, editTag, makeEdit } from "./edits";
import { t } from "../i18n";
import { AssetsPanel, EditsPanel, Inspector } from "./Panels";
import { ChatPanel } from "./Chat";
import { SettingsModal } from "../ui/SettingsModal";
import { ShortcutsModal } from "../ui/ShortcutsModal";
import { DeleteProjectModal, ProjectMenuButton } from "../ui/ProjectDelete";
import { VersionsPanel } from "./Versions";
import { BlocksPanel } from "./BlocksPanel";
import { SaveStyleModal } from "../ui/SaveStyleModal";
import { ExportDialog } from "./ExportDialog";
import { Player } from "./Player";
import { clampZoom, sceneName, Timeline, ZOOM_STEP, ZOOM_STEP_FINE, type TimelineHandle } from "./Timeline";
import { Transport } from "./Transport";
import { MarkTools } from "./MarkTools";
import { RenderControl } from "./RenderControl";
import { LIMITS, usePanelSizes, type PanelSizes } from "./layout";
import { Splitter } from "../ui/Splitter";
import type { ContextTarget, InOut, Selection } from "./types";

const SAVE_DELAY = 400;

// A version and moment to open, from the address (#/p/<id>?render=..&t=..).
export interface Focus {
  render?: string;
  t?: number;
  key: string; // changes with every request, so the same place can be asked for again
}

export function Editor({ projectId, focus = null }: { projectId: string; focus?: Focus | null }) {
  const controller = useMemo(() => new PlayerController(), []);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [renderId, setRenderId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [pxPerSec, setPxPerSec] = useState<number | null>(null);
  const [loop, setLoop] = useState(false);
  const [edits, setEdits] = useState<EditItem[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [inOut, setInOut] = useState<InOut>({ in: null, out: null });
  const [leftTab, setLeftTab] = useState<"assets" | "edits" | "versions" | "blocks">("assets");
  const [dialog, setDialog] = useState<"settings" | "shortcuts" | "export" | "delete" | "saveStyle" | null>(null);
  const [versionsKey, setVersionsKey] = useState(0);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [focusEditId, setFocusEditId] = useState<string | null>(null);
  const [toolHint, setToolHint] = useState<string | null>(null);
  const hintTimer = useRef<number | null>(null);
  const [skipTrims, setSkipTrims] = useState(true);
  const timelineHost = useRef<HTMLDivElement>(null);
  const [sizes, setSizes, resetSize] = usePanelSizes();
  const timelineApi = useRef<TimelineHandle>(null);
  const [trackScale, setTrackScale] = useState<number>(() => Number(localStorage.getItem("studio.editor.trackScale")) || 1);
  useEffect(() => localStorage.setItem("studio.editor.trackScale", String(trackScale)), [trackScale]);
  const dragStart = useRef<PanelSizes>(sizes);

  // ---------- loading ----------

  useEffect(() => {
    api
      .project(projectId)
      .then((d) => {
        setDetail(d);
        setRenderId(d.renders[0]?.id ?? null);
      })
      .catch((e: Error) => setError(e.message));
  }, [projectId]);

  // Clear the timeline only when switching versions; a refresh of the same one keeps it on
  // screen (and the inspector open) until the new data arrives.
  const shownRender = useRef<string | null | undefined>(undefined);
  const timelineRender = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!detail) return;
    if (shownRender.current !== renderId) setTimeline(null);
    shownRender.current = renderId;
    api
      .timeline(projectId, renderId ?? undefined)
      .then((tl) => {
        if (shownRender.current !== renderId) return; // a newer version was picked meanwhile
        timelineRender.current = renderId;
        setTimeline(tl);
      })
      .catch((e: Error) => setError(e.message));
  }, [projectId, renderId, detail]);

  // ---------- edits: load, then save shortly after every change ----------

  const editsLoaded = useRef(false);
  const saveTimer = useRef<number | null>(null);
  const latestEdits = useRef<EditItem[]>([]);
  const nextRef = useRef(1);

  useEffect(() => {
    api
      .edits(projectId)
      .then((list) => {
        latestEdits.current = list.items;
        nextRef.current = list.nextRef;
        setEdits(list.items);
        editsLoaded.current = true;
      })
      .catch((e: Error) => setSaveError(e.message));
  }, [projectId]);

  const flushSave = useCallback(() => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    api
      .saveEdits(projectId, latestEdits.current)
      .then((list) => {
        nextRef.current = Math.max(nextRef.current, list.nextRef);
        setSaveError(null);
      })
      .catch((e: Error) => setSaveError(e.message));
  }, [projectId]);

  // save: false for changes the server already has (statuses it set itself).
  const updateEdits = useCallback(
    (fn: (list: EditItem[]) => EditItem[], save = true) => {
      setEdits((prev) => {
        const next = fn(prev).sort((a, b) => a.start - b.start);
        latestEdits.current = next;
        if (save && editsLoaded.current) {
          if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
          saveTimer.current = window.setTimeout(flushSave, SAVE_DELAY);
        }
        return next;
      });
    },
    [flushSave],
  );

  // Do not lose a pending save when leaving the editor.
  useEffect(
    () => () => {
      if (saveTimer.current !== null) flushSave();
    },
    [flushSave],
  );

  // ---------- derived ----------

  const render = detail?.renders.find((r) => r.id === renderId) ?? null;
  // Compare mode: a second version beside the main one. Off when null.
  const [compareId, setCompareId] = useState<string | null>(null);
  const compare =
    compareId && compareId !== renderId ? (detail?.renders.find((r) => r.id === compareId) ?? null) : null;
  const toggleCompare = () => {
    if (compareId) return setCompareId(null);
    const list = detail?.renders ?? [];
    const i = list.findIndex((r) => r.id === renderId);
    // The version right after the current one in the list is the previous render.
    setCompareId((list[i + 1] ?? list.find((r) => r.id !== renderId))?.id ?? null);
  };
  const fps = timeline?.format.fps ?? 30;
  const scenes = timeline?.scenes ?? [];
  const selectedScene = selection?.kind === "scene" ? scenes.find((s) => s.id === selection.id) : undefined;

  useEffect(() => {
    if (timeline) controller.configure(timeline.format.fps, timeline.duration);
  }, [timeline, controller]);

  // Go to the version and moment asked for in the address, once both are loaded.
  const pendingFocus = useRef<(Focus & { reloaded?: boolean }) | null>(null);
  const focusKey = focus?.key;
  useEffect(() => {
    pendingFocus.current = focus ? { ...focus } : null;
  }, [focusKey]);
  // Runs after every render: the step it waits for (versions, timeline) may come from any of them.
  useEffect(() => {
    const f = pendingFocus.current;
    if (!f || !detail) return;
    const want = f.render ?? detail.renders[0]?.id ?? null;
    if (want !== renderId) {
      if (detail.renders.some((r) => r.id === want)) setRenderId(want);
      else if (!f.reloaded) {
        // Rendered after this page loaded.
        f.reloaded = true;
        reloadDetail(want ?? undefined);
      } else pendingFocus.current = null;
      return;
    }
    if (!timeline || timelineRender.current !== renderId) return;
    pendingFocus.current = null;
    if (f.t !== undefined) {
      controller.pause();
      controller.seekTime(f.t);
    }
  });

  // Fit the whole film into the timeline on first load.
  useEffect(() => {
    if (!timeline || pxPerSec !== null) return;
    const w = (timelineHost.current?.clientWidth ?? 1200) - 132 - 24;
    setPxPerSec(clampZoom(w / Math.max(1, timeline.duration)));
  }, [timeline, pxPerSec]);

  // Preview of the trims: while playing, jump over every trimmed range.
  const trims = useMemo(
    () => edits.filter((e) => e.kind === "trim" && e.end !== undefined).map((e) => [e.start, e.end!] as const),
    [edits],
  );
  useEffect(() => {
    if (!skipTrims || !trims.length) return;
    return controller.store.subscribe(() => {
      if (controller.paused) return;
      const t = controller.frameToTime(controller.frame);
      const hit = trims.find(([a, b]) => t >= a - 1e-3 && t < b - 1e-3);
      if (hit) controller.seekFrame(Math.min(controller.timeToFrame(hit[1]), controller.totalFrames - 1));
    });
  }, [skipTrims, trims, controller]);

  // Scene loop: wrap back to the scene start when playback passes its end.
  useEffect(() => {
    if (!loop || !selectedScene) return;
    const endFrame = Math.round(selectedScene.end * controller.fps);
    return controller.store.subscribe(() => {
      if (!controller.paused && controller.frame >= endFrame - 1) controller.seekTime(selectedScene.start);
    });
  }, [loop, selectedScene, controller]);

  // ---------- actions ----------

  // All marks snap to frame boundaries. An out point includes its frame.
  const frameStart = useCallback((t: number) => Math.floor(t * fps + 1e-3) / fps, [fps]);
  const frameEnd = useCallback((t: number) => (Math.floor(t * fps + 1e-3) + 1) / fps, [fps]);
  const now = useCallback(() => controller.frameToTime(controller.frame), [controller]);

  const setIn = useCallback(
    (t: number) => {
      const v = frameStart(t);
      setInOut((io) => ({ in: v, out: io.out !== null && io.out <= v ? null : io.out }));
    },
    [frameStart],
  );
  const setOut = useCallback(
    (t: number) => {
      const v = frameEnd(t);
      setInOut((io) => ({ in: io.in !== null && io.in >= v ? null : io.in, out: v }));
    },
    [frameEnd],
  );
  const setRange = useCallback(
    (start: number, end: number) => setInOut({ in: frameStart(start), out: frameStart(end) }),
    [frameStart],
  );
  const clearInOut = useCallback(() => setInOut({ in: null, out: null }), []);
  const hasRange = inOut.in !== null && inOut.out !== null;

  const addEdit = useCallback(
    (kind: EditKind, start: number, end?: number) => {
      const e = makeEdit(kind, nextRef.current++, start, end, renderId);
      updateEdits((list) => [...list, e]);
      setSelection({ kind: "edit", id: e.id });
      setFocusEditId(e.id);
      setLeftTab("edits");
    },
    [renderId, updateEdits],
  );

  // A note written by the studio (direct edits Claude has to carry out); selection stays where it is.
  const addInstruction = useCallback(
    (start: number, end: number, note: string) => {
      const e = { ...makeEdit("note", nextRef.current++, start, end, renderId), note };
      updateEdits((list) => [...list, e]);
      return e.ref;
    },
    [renderId, updateEdits],
  );

  const addPoint = useCallback((kind: "marker" | "cut", t: number) => addEdit(kind, frameStart(t)), [addEdit, frameStart]);

  const showHint = useCallback((text: string) => {
    setToolHint(text);
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setToolHint(null), 3000);
  }, []);

  // A trim is the range between the in (I) and out (O) points.
  const addTrim = useCallback(() => {
    if (inOut.in === null || inOut.out === null) {
      showHint(
        inOut.in === null && inOut.out === null
          ? t("editor.hintSetInOut")
          : inOut.in === null
            ? t("editor.hintNoIn")
            : t("editor.hintNoOut"),
      );
      return;
    }
    addEdit("trim", inOut.in, inOut.out);
    clearInOut();
  }, [inOut, addEdit, clearInOut, showHint]);

  const addNote = useCallback(
    (t: number) => {
      if (inOut.in !== null && inOut.out !== null) {
        addEdit("note", inOut.in, inOut.out);
        clearInOut();
      } else {
        addEdit("note", frameStart(t));
      }
    },
    [inOut, addEdit, clearInOut, frameStart],
  );

  const deleteEdit = useCallback(
    (id: string) => {
      updateEdits((list) => list.filter((e) => e.id !== id));
      setSelection((s) => (s?.kind === "edit" && s.id === id ? null : s));
    },
    [updateEdits],
  );

  const moveEdit = useCallback(
    (id: string, start: number, end: number | undefined) =>
      updateEdits((list) => list.map((e) => (e.id === id ? { ...e, start, end, updatedAt: new Date().toISOString() } : e))),
    [updateEdits],
  );

  // A dragged clip does not move in the source here: its new place becomes a note for Claude.
  const moveClip = useCallback(
    (clip: Clip, track: Track, start: number) => {
      const s = Math.round(start * fps);
      const len = Math.round((clip.end - clip.start) * fps);
      addInstruction(clip.start, clip.end, moveInstruction(clip, track, fps, s, s + len));
      showHint(t("clipEdit.noteAdded"));
    },
    [fps, addInstruction, showHint],
  );

  const setEditNote = useCallback(
    (id: string, note: string) =>
      updateEdits((list) => list.map((e) => (e.id === id ? { ...e, note, updatedAt: new Date().toISOString() } : e))),
    [updateEdits],
  );

  // Status changes from the server (a message sent the marks, Claude reported them done).
  // The later change wins, as on the server.
  const mergeStatuses = useCallback(
    (server: EditItem[]) => {
      const byId = new Map(server.map((e) => [e.id, e]));
      updateEdits((list) =>
        list.map((e) => {
          const x = byId.get(e.id);
          return x && x.statusAt > e.statusAt
            ? { ...e, status: x.status, statusAt: x.statusAt, doneNote: x.doneNote, doneIn: x.doneIn }
            : e;
        }),
        false,
      );
      setVersionsKey((k) => k + 1);
    },
    [updateEdits],
  );

  const setEditStatus = useCallback(
    (id: string, status: EditStatus) =>
      updateEdits((list) =>
        list.map((e) =>
          e.id === id
            ? {
                ...e,
                status,
                statusAt: new Date().toISOString(),
                doneNote: status === "done" ? e.doneNote : undefined,
                doneIn: status === "done" ? e.doneIn : undefined,
              }
            : e,
        ),
      ),
    [updateEdits],
  );

  // Only open marks go to Claude; sent and done ones stay in the list for reference.
  const openEdits = useMemo(() => edits.filter((e) => e.status === "open"), [edits]);
  const briefText = useCallback(() => {
    if (!detail || !openEdits.length) return null;
    // Save first so the server reads the same marks it is told to send.
    if (saveTimer.current !== null) flushSave();
    return { text: buildBrief({ project: detail.project, render, fps, scenes, edits: openEdits }), refs: openEdits.map((e) => e.ref) };
  }, [detail, render, fps, scenes, openEdits, flushSave]);

  // After an agent turn or a restore: re-read renders and the timeline.
  const reloadDetail = useCallback(
    (selectId?: string) => {
      api
        .project(projectId)
        .then((d) => {
          setDetail(d);
          setRenderId((cur) => (selectId && d.renders.some((r) => r.id === selectId) ? selectId : cur));
          setVersionsKey((k) => k + 1);
        })
        .catch((e: Error) => setError(e.message));
    },
    [projectId],
  );

  const copyBrief = useCallback(async () => {
    if (!detail) return false;
    try {
      await navigator.clipboard.writeText(buildBrief({ project: detail.project, render, fps, scenes, edits: openEdits }));
      return true;
    } catch {
      return false;
    }
  }, [detail, render, fps, scenes, openEdits]);

  const copyTimecode = useCallback(
    (time: number) => {
      const f = Math.floor(time * fps + 1e-3);
      void navigator.clipboard
        .writeText(t("editor.timecodeFrame", { tc: timecode(f, fps), f: String(f) }))
        .catch(() => undefined);
    },
    [fps],
  );

  const jumpScene = useCallback(
    (dir: 1 | -1) => {
      if (!scenes.length) return;
      const t = now();
      const idx =
        dir > 0 ? scenes.findIndex((s) => s.start > t + 1e-3) : findLastIndex(scenes, (s) => s.start < t - 1 / fps);
      const target = scenes[idx === -1 ? (dir > 0 ? scenes.length - 1 : 0) : idx];
      controller.pause();
      controller.seekTime(target.start);
      setSelection({ kind: "scene", id: target.id });
    },
    [scenes, controller, now, fps],
  );

  // ---------- context menus ----------

  const timeItems = useCallback(
    (at: number): MenuItem[] => [
      { label: t("menu.goHere"), onSelect: () => controller.seekTime(at) },
      { separator: true },
      { label: t("menu.setIn"), shortcut: "I", onSelect: () => setIn(at) },
      { label: t("menu.setOut"), shortcut: "O", onSelect: () => setOut(at) },
      { label: t("menu.clearInOut"), disabled: inOut.in === null && inOut.out === null, onSelect: clearInOut },
      { separator: true },
      { label: t("menu.addMarker"), shortcut: "M", onSelect: () => addPoint("marker", at) },
      { label: t("menu.addCut"), shortcut: "C", onSelect: () => addPoint("cut", at) },
      { label: t("menu.trimRange"), shortcut: "X", onSelect: addTrim },
      { label: hasRange ? t("menu.addRangeNote") : t("menu.addNote"), shortcut: "N", onSelect: () => addNote(at) },
      { separator: true },
      { label: t("menu.copyTimecode"), onSelect: () => copyTimecode(at) },
    ],
    [controller, setIn, setOut, inOut, clearInOut, addPoint, hasRange, addTrim, addNote, copyTimecode],
  );

  const openTimelineMenu = useCallback(
    (x: number, y: number, target: ContextTarget) => {
      if (target.type === "edit") {
        const e = edits.find((x) => x.id === target.editId);
        if (!e) return;
        setMenu({
          x,
          y,
          title: `${editTag(e)} ${editLabel(e.kind)}`,
          items: [
            {
              label: t("menu.goToEdit"),
              onSelect: () => {
                controller.seekTime(e.start);
                setSelection({ kind: "edit", id: e.id });
              },
            },
            {
              label: t("menu.editNote"),
              onSelect: () => {
                setSelection({ kind: "edit", id: e.id });
                setFocusEditId(e.id);
              },
            },
            ...(e.end !== undefined
              ? [{ label: t("menu.editToInOut"), onSelect: () => setInOut({ in: e.start, out: e.end! }) } as MenuItem]
              : []),
            { separator: true },
            { label: t("common.delete"), shortcut: "Del", danger: true, onSelect: () => deleteEdit(e.id) },
          ],
        });
        return;
      }
      if (target.type === "scene") {
        const index = scenes.findIndex((s) => s.id === target.sceneId);
        const s = scenes[index];
        if (!s) return;
        setMenu({
          x,
          y,
          title: sceneName(s, index),
          items: [
            {
              label: t("menu.selectScene"),
              onSelect: () => {
                setSelection({ kind: "scene", id: s.id });
                controller.seekTime(s.start);
              },
            },
            { label: t("menu.sceneToInOut"), onSelect: () => setRange(s.start, s.end) },
            {
              label: t("menu.loopScene"),
              onSelect: () => {
                setSelection({ kind: "scene", id: s.id });
                controller.seekTime(s.start);
                setLoop(true);
                controller.play();
              },
            },
            { label: t("menu.sceneNote"), onSelect: () => addEdit("note", frameStart(s.start), frameStart(s.end)) },
            { separator: true },
            ...timeItems(target.t),
          ],
        });
        return;
      }
      if (target.type === "clip") {
        const clip = timeline?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === target.clipId);
        if (!clip) return;
        setMenu({
          x,
          y,
          title: clip.label,
          items: [
            { label: t("menu.selectClip"), onSelect: () => setSelection({ kind: "clip", id: clip.id }) },
            { label: t("menu.clipToInOut"), onSelect: () => setRange(clip.start, clip.end) },
            { label: t("menu.clipNote"), onSelect: () => addEdit("note", frameStart(clip.start), frameStart(clip.end)) },
            { separator: true },
            ...timeItems(target.t),
          ],
        });
        return;
      }
      setMenu({ x, y, title: timecode(Math.floor(target.t * fps + 1e-3), fps), items: timeItems(target.t) });
    },
    [edits, scenes, timeline, fps, controller, deleteEdit, setRange, addEdit, frameStart, timeItems],
  );

  const openPlayerMenu = useCallback(
    (x: number, y: number) => {
      const at = now();
      setMenu({
        x,
        y,
        title: timecode(controller.frame, fps),
        items: [
          { label: controller.paused ? t("menu.play") : t("menu.pause"), shortcut: t("common.space"), onSelect: () => controller.toggle() },
          { separator: true },
          ...timeItems(at).slice(2),
        ],
      });
    },
    [now, controller, fps, timeItems],
  );

  // In/out range first, then the selected scene, mark or clip.
  const rangeForFit = useCallback((): [number, number] | null => {
    if (inOut.in !== null && inOut.out !== null) return [inOut.in, inOut.out];
    if (selection?.kind === "scene") {
      const s = scenes.find((x) => x.id === selection.id);
      if (s) return [s.start, s.end];
    }
    if (selection?.kind === "edit") {
      const ed = edits.find((x) => x.id === selection.id);
      if (ed) return [ed.start, ed.end ?? ed.start + 2];
    }
    if (selection?.kind === "clip") {
      const c = timeline?.tracks.flatMap((tr) => tr.clips).find((x) => x.id === selection.id);
      if (c) return [c.start, c.end];
    }
    return null;
  }, [inOut, selection, scenes, edits, timeline]);

  // ---------- keyboard ----------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target;
      if (el instanceof Element && el.closest("input, textarea, select, [contenteditable]")) return;
      if (document.querySelector(".modal, .ctx")) return;
      if (e.ctrlKey || e.metaKey) return;

      // Zoom, Premiere style. "+" and "-" are matched by the character typed, never by physical
      // key: on Turkish Q the "-" key sits where US has "=". Alt makes the step fine.
      const zoomIn = e.key === "+" || e.key === "=" || e.code === "NumpadAdd";
      const zoomOut = e.key === "-" || e.key === "_" || e.code === "NumpadSubtract";
      if (zoomIn || zoomOut) {
        e.preventDefault();
        const f = e.altKey ? ZOOM_STEP_FINE : ZOOM_STEP;
        timelineApi.current?.zoomBy(zoomIn ? f : 1 / f);
        return;
      }
      if (e.key === "\\" || e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (!e.shiftKey) {
          timelineApi.current?.fitAll();
          return;
        }
        const range = rangeForFit();
        if (range) timelineApi.current?.fitRange(range[0], range[1]);
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        setDialog("shortcuts");
        return;
      }

      const step = Math.round(controller.fps);
      // Turkish layouts: the key labelled I types "ı", Shift+i types "İ".
      const raw = e.key === "ı" || e.key === "İ" ? "i" : e.key;
      const key = raw.length === 1 ? raw.toLowerCase() : raw;
      switch (key) {
        case " ":
          e.preventDefault();
          controller.toggle();
          break;
        case "k":
          controller.pause();
          break;
        case "ArrowLeft":
          e.preventDefault();
          controller.step(e.shiftKey ? -step : -1);
          break;
        case "ArrowRight":
          e.preventDefault();
          controller.step(e.shiftKey ? step : 1);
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
          controller.step(-step);
          break;
        case "l":
          controller.play(controller.paused ? 1 : Math.min(4, controller.rate * 2));
          break;
        case "i":
          setIn(now());
          break;
        case "o":
          setOut(now());
          break;
        case "m":
          if (e.shiftKey) controller.toggleMute();
          else addPoint("marker", now());
          break;
        case "c":
          addPoint("cut", now());
          break;
        case "x":
          addTrim();
          break;
        case "n":
          e.preventDefault(); // keep the "n" out of the note box that opens
          addNote(now());
          break;
        case "Delete":
        case "Backspace":
          if (selection?.kind === "edit") deleteEdit(selection.id);
          break;
        case "Escape":
          if (selection) setSelection(null);
          else clearInOut();
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controller, jumpScene, setIn, setOut, now, addPoint, addTrim, addNote, selection, deleteEdit, clearInOut, rangeForFit]);

  // ---------- render ----------

  if (error) {
    return (
      <div className="page">
        <header className="topbar">
          <button className="btn ghost" onClick={() => navigate("#/")}>
            ← {t("editor.projects")}
          </button>
        </header>
        <div className="error-box pad">{error}</div>
      </div>
    );
  }

  if (!detail) return <div className="page center muted">{t("common.loading")}</div>;

  return (
    <div
      className="editor"
      style={{
        gridTemplateColumns: `${sizes.left}px minmax(0, 1fr) ${sizes.right}px`,
        gridTemplateRows: `44px minmax(0, 1fr) ${sizes.bottom}px`,
      }}
      onContextMenu={(e) => {
        const el = e.target as Element;
        if (!el.closest("input, textarea")) e.preventDefault();
      }}
    >
      <header className="topbar">
        <button className="btn ghost" onClick={() => navigate("#/")}>
          ← {t("editor.projects")}
        </button>
        <div className="title">{detail.project.name}</div>
        <span className="badge engine static">{detail.project.engineLabel}</span>
        <ProjectMenuButton project={detail.project} onDelete={() => setDialog("delete")} onSaveStyle={() => setDialog("saveStyle")} />
        {saveError && <span className="error-text small">{t("editor.saveFailed", { error: saveError })}</span>}
        <div className="spacer" />
        <RenderControl projectId={projectId} onOpenRender={(id) => reloadDetail(id)} />
        {detail.renders.length > 0 && (
          <button className="btn" onClick={() => setDialog("export")}>
            {t("export.button")}
          </button>
        )}
        {detail.renders.length > 0 && (
          <label className="version-select">
            <span className="muted small">{compare ? "A" : t("editor.version")}</span>
            <select value={renderId ?? ""} onChange={(e) => setRenderId(e.target.value)}>
              {detail.renders.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label} · {date(r.createdAt)}
                </option>
              ))}
            </select>
          </label>
        )}
        {detail.renders.length > 1 && (
          <button className={`btn${compare ? " on" : " ghost"}`} onClick={toggleCompare} aria-pressed={Boolean(compare)}>
            {t("editor.compare")}
          </button>
        )}
        {compare && (
          <label className="version-select compare-select">
            <span className="muted small">B</span>
            <select value={compare.id} onChange={(ev) => setCompareId(ev.target.value)}>
              {detail.renders
                .filter((r) => r.id !== renderId)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label} · {date(r.createdAt)}
                  </option>
                ))}
            </select>
          </label>
        )}
        <button className="btn ghost icon-only" title={t("shortcuts.title")} aria-label={t("shortcuts.title")} onClick={() => setDialog("shortcuts")}>
          ?
        </button>
        <button className="btn ghost" onClick={() => setDialog("settings")}>
          {t("common.settings")}
        </button>
      </header>

      <aside className="left">
        <div className="panel">
          <div className="panel-tabs">
            <button className={leftTab === "assets" ? "on" : ""} onClick={() => setLeftTab("assets")}>
              {t("editor.assets")}
            </button>
            <button className={leftTab === "edits" ? "on" : ""} onClick={() => setLeftTab("edits")}>
              {t("editor.edits")} {openEdits.length > 0 && <span className="count">{openEdits.length}</span>}
            </button>
            <button className={leftTab === "versions" ? "on" : ""} onClick={() => setLeftTab("versions")}>
              {t("editor.versions")} {detail.renders.length > 0 && <span className="count muted-count">{detail.renders.length}</span>}
            </button>
            {detail.project.engine === "hyperframes" && (
              <button className={leftTab === "blocks" ? "on" : ""} onClick={() => setLeftTab("blocks")}>
                {t("blocks.tab")}
              </button>
            )}
          </div>
          {leftTab === "assets" ? (
            <AssetsPanel
              projectId={projectId}
              assets={detail.assets}
              selection={selection}
              onSelect={setSelection}
              onUploaded={() => reloadDetail()}
            />
          ) : leftTab === "blocks" ? (
            <BlocksPanel
              projectId={projectId}
              controller={controller}
              fps={fps}
              onAdded={(block, start, note) => {
                const total = timeline?.duration ?? start + (block.duration ?? 2);
                const end = Math.min(total, start + (block.duration ?? 2));
                return addInstruction(start, Math.max(end, start + 1 / fps), note);
              }}
            />
          ) : leftTab === "versions" ? (
            <VersionsPanel
              projectId={projectId}
              renders={detail.renders}
              shownId={renderId}
              compareId={compare?.id ?? null}
              refreshKey={versionsKey}
              onOpen={(id) => setRenderId(id)}
              onCompare={(id) => setCompareId(id)}
            />
          ) : (
            <EditsPanel
              edits={edits}
              fps={fps}
              scenes={scenes}
              selection={selection}
              onSelect={(e) => {
                setSelection({ kind: "edit", id: e.id });
                controller.pause();
                controller.seekTime(e.start);
              }}
              onCopy={copyBrief}
            />
          )}
        </div>
        {selection && (
          <div className="insp-box">
            <div className="insp-box-head">
              <span>{t("editor.properties")}</span>
              <button className="icon-btn sm" aria-label={t("common.close")} title={t("editor.closeEsc")} onClick={() => setSelection(null)}>
                ×
              </button>
            </div>
            <div className="panel-scroll">
              <Inspector
                detail={detail}
                render={render}
                timeline={timeline}
                selection={selection}
                controller={controller}
                edits={edits}
                onEditNote={setEditNote}
                onDeleteEdit={deleteEdit}
                onEditStatus={setEditStatus}
                focusEditId={focusEditId}
                onSourceChanged={() => reloadDetail()}
                onInstruction={addInstruction}
              />
            </div>
          </div>
        )}
      </aside>

      <section className="center-col">
        <Player
          render={render}
          compare={compare}
          controller={controller}
          onContext={openPlayerMenu}
          onFirstRender={() => void api.render(projectId, "draft").catch((err: Error) => setError(err.message))}
        />
        <Transport
          controller={controller}
          loop={loop}
          canLoop={Boolean(selectedScene)}
          onToggleLoop={() => setLoop((v) => !v)}
          skipTrims={skipTrims}
          hasTrims={trims.length > 0}
          onToggleSkipTrims={() => setSkipTrims((v) => !v)}
          onPrevScene={() => jumpScene(-1)}
          onNextScene={() => jumpScene(1)}
        />
      </section>

      <aside className="right">
        <ChatPanel
          projectId={projectId}
          pendingEdits={openEdits.length}
          buildBrief={briefText}
          onEditsChanged={mergeStatuses}
          onTurnEnd={(ids) => reloadDetail(ids[0])}
          onOpenRender={(id) => reloadDetail(id)}
          onRestored={() => reloadDetail()}
          onOpenSettings={() => setDialog("settings")}
        />
      </aside>

      {dialog === "settings" && <SettingsModal onClose={() => setDialog(null)} onShortcuts={() => setDialog("shortcuts")} />}
      {dialog === "shortcuts" && <ShortcutsModal onClose={() => setDialog(null)} />}
      {dialog === "saveStyle" && (
        <SaveStyleModal
          project={detail.project}
          onClose={() => setDialog(null)}
          onSaved={(name) => {
            setDialog(null);
            showHint(t("project.styleSaved", { name }));
          }}
        />
      )}
      {dialog === "delete" && (
        <DeleteProjectModal project={detail.project} onClose={() => setDialog(null)} onDeleted={() => navigate("#/")} />
      )}
      {dialog === "export" && (
        <ExportDialog
          projectId={projectId}
          renders={detail.renders}
          initialRender={renderId}
          onClose={() => setDialog(null)}
          onExported={() => setVersionsKey((k) => k + 1)}
        />
      )}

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
            edits={edits}
            inOut={inOut}
            onContext={openTimelineMenu}
            handleRef={timelineApi}
            trackScale={trackScale}
            onTrackScale={setTrackScale}
            onMoveEdit={moveEdit}
            onMoveClip={moveClip}
            tools={
              <MarkTools
                hasIn={inOut.in !== null || inOut.out !== null}
                hasRange={hasRange}
                canDelete={selection?.kind === "edit"}
                onIn={() => setIn(now())}
                onOut={() => setOut(now())}
                onClear={clearInOut}
                onMarker={() => addPoint("marker", now())}
                onCut={() => addPoint("cut", now())}
                onTrim={addTrim}
                onNote={() => addNote(now())}
                onDelete={() => selection?.kind === "edit" && deleteEdit(selection.id)}
                hint={toolHint}
              />
            }
          />
        ) : (
          <div className="muted pad">{t("editor.timelineLoading")}</div>
        )}
      </section>

      <Splitter
        axis="x"
        label={t("editor.resizeLeft")}
        style={{ left: sizes.left - 3, top: 44, bottom: sizes.bottom }}
        onDragStart={() => (dragStart.current = sizes)}
        onDrag={(d) => setSizes({ left: dragStart.current.left + d })}
        onReset={() => resetSize("left")}
      />
      <Splitter
        axis="x"
        label={t("editor.resizeRight")}
        style={{ right: sizes.right - 3, top: 44, bottom: sizes.bottom }}
        onDragStart={() => (dragStart.current = sizes)}
        onDrag={(d) => setSizes({ right: dragStart.current.right - d })}
        onReset={() => resetSize("right")}
      />
      <Splitter
        axis="y"
        label={t("editor.resizeTimeline")}
        style={{ bottom: sizes.bottom - 3, left: 0, right: 0 }}
        onDragStart={() => (dragStart.current = sizes)}
        onDrag={(d) => setSizes({ bottom: dragStart.current.bottom - d })}
        onReset={() => resetSize("bottom")}
      />

      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function findLastIndex<T>(arr: T[], fn: (x: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (fn(arr[i])) return i;
  return -1;
}

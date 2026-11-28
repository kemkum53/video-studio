// Direct edits on a timeline clip from the inspector.
//   text:   written into the source when the engine supports it (clip.editable.text),
//           otherwise added as an exact instruction for Claude
//   timing: always an instruction for Claude; moving a clip usually means moving the
//           animations and sounds tied to it, which only the source knows about
import { useEffect, useState } from "react";
import type { Clip, Track } from "../../../shared/contract";
import { api } from "../api";
import { timecode } from "../format";
import { t } from "../i18n";

interface Props {
  projectId: string;
  clip: Clip;
  track: Track;
  fps: number;
  onSourceChanged: () => void;
  onInstruction: (start: number, end: number, note: string) => void;
}

// "HH:MM:SS:FF" (also "MM:SS:FF" or "SS:FF") to a frame number.
function parseTimecode(text: string, fps: number): number | null {
  const parts = text.trim().split(":").map((p) => Number(p));
  if (parts.length < 2 || parts.length > 4 || parts.some((p) => !Number.isInteger(p) || p < 0)) return null;
  const [ff, ss = 0, mm = 0, hh = 0] = [...parts].reverse();
  if (ff >= Math.round(fps) || ss >= 60 || mm >= 60) return null;
  return ((hh * 60 + mm) * 60 + ss) * Math.round(fps) + ff;
}

const TRACK_NAME: Record<Track["kind"], string> = {
  video: "video clip",
  image: "image",
  voice: "voice-over line",
  music: "music",
  audio: "sound",
  caption: "caption",
};

// The note Claude gets for a new clip timing, in frames of the project rate.
export function moveInstruction(clip: Clip, track: Track, fps: number, startFrame: number, endFrame: number): string {
  const what = `${TRACK_NAME[track.kind]} "${clip.label}"`;
  const f0 = Math.round(clip.start * fps);
  const f1 = Math.round(clip.end * fps);
  return (
    `Move ${what} to ${timecode(startFrame, fps)}-${timecode(endFrame, fps)} (now ${timecode(f0, fps)}-${timecode(f1, fps)}). ` +
    "Keep animations, sounds and captions tied to it in step."
  );
}

export function ClipEdit({ projectId, clip, track, fps, onSourceChanged, onInstruction }: Props) {
  const f0 = Math.round(clip.start * fps);
  const f1 = Math.round(clip.end * fps);
  const [text, setText] = useState(clip.text ?? "");
  const [start, setStart] = useState(timecode(f0, fps));
  const [end, setEnd] = useState(timecode(f1, fps));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; undo?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Another clip selected: start over. The same clip refreshed (after a save) keeps the notice.
  useEffect(() => {
    setNotice(null);
    setError(null);
  }, [clip.id]);
  useEffect(() => {
    setText(clip.text ?? "");
    setStart(timecode(f0, fps));
    setEnd(timecode(f1, fps));
  }, [clip.id, clip.text, f0, f1, fps]);

  const what = `${TRACK_NAME[track.kind]} "${clip.label}"`;
  const textChanged = clip.text !== undefined && text.trim() !== "" && text.trim() !== clip.text;
  const s = parseTimecode(start, fps);
  const e = parseTimecode(end, fps);
  const timingValid = s !== null && e !== null && e > s;
  const timingChanged = timingValid && (s !== f0 || e !== f1);

  const saveText = async () => {
    setError(null);
    setNotice(null);
    const next = text.trim();
    if (clip.editable?.text) {
      setBusy(true);
      try {
        const res = await api.setClipText(projectId, clip.id, next);
        setNotice({ text: t("clipEdit.saved"), undo: res.snapshot });
        onSourceChanged();
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }
    const voice = track.kind === "voice" ? " This is a voice-over line: regenerate its audio and keep what follows in step." : "";
    onInstruction(clip.start, clip.end, `Change the text of ${what} to: "${next}" (now: "${clip.text ?? ""}").${voice}`);
    setNotice({ text: t("clipEdit.noteAdded") });
  };

  const saveTiming = () => {
    if (s === null || e === null) return;
    setError(null);
    onInstruction(clip.start, clip.end, moveInstruction(clip, track, fps, s, e));
    setNotice({ text: t("clipEdit.noteAdded") });
  };

  const undo = async (snapshot: string) => {
    setBusy(true);
    try {
      await api.restoreSnapshot(projectId, snapshot);
      setNotice({ text: t("clipEdit.undone") });
      onSourceChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="clip-edit">
      {clip.text !== undefined && (
        <div className="clip-edit-group">
          <textarea className="insp-textarea" rows={3} value={text} onChange={(ev) => setText(ev.target.value)} />
          <div className="insp-actions">
            <button className="btn sm" disabled={busy || !textChanged} onClick={() => void saveText()}>
              {clip.editable?.text ? t("clipEdit.saveText") : t("clipEdit.askText")}
            </button>
          </div>
        </div>
      )}
      <div className="clip-edit-group">
        <div className="clip-edit-times">
          <label>
            <span>{t("insp.start")}</span>
            <input value={start} onChange={(ev) => setStart(ev.target.value)} spellCheck={false} />
          </label>
          <label>
            <span>{t("insp.end")}</span>
            <input value={end} onChange={(ev) => setEnd(ev.target.value)} spellCheck={false} />
          </label>
        </div>
        <div className="insp-actions">
          <button className="btn sm" disabled={!timingChanged} onClick={saveTiming}>
            {t("clipEdit.askTiming")}
          </button>
          {!timingValid && <span className="error-text small">{t("clipEdit.badTime")}</span>}
        </div>
      </div>
      {notice && (
        <div className="muted small clip-edit-notice">
          {notice.text}
          {notice.undo && (
            <button className="link-btn" disabled={busy} onClick={() => void undo(notice.undo!)}>
              {t("clipEdit.undo")}
            </button>
          )}
        </div>
      )}
      {error && <div className="error-text small">{error}</div>}
    </div>
  );
}

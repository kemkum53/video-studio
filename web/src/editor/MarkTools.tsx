import { t } from "../i18n";

interface Props {
  hasIn: boolean;
  hasRange: boolean;
  canDelete: boolean;
  onIn: () => void;
  onOut: () => void;
  onClear: () => void;
  onMarker: () => void;
  onCut: () => void;
  onTrim: () => void;
  onNote: () => void;
  onDelete: () => void;
  hint: string | null;
}

function Tool({
  label,
  keyHint,
  onClick,
  disabled,
  kind,
}: {
  label: string;
  keyHint?: string;
  onClick: () => void;
  disabled?: boolean;
  kind?: string;
}) {
  return (
    <button
      className={`tool ${kind ? `tool-${kind}` : ""}`}
      disabled={disabled}
      title={keyHint ? `${label} (${keyHint})` : label}
      onClick={onClick}
    >
      {kind && <span className={`edit-dot edit-${kind}`} />}
      <span>{label}</span>
      {keyHint && <kbd>{keyHint}</kbd>}
    </button>
  );
}

// Buttons for the same mark actions the keyboard shortcuts run.
export function MarkTools(p: Props) {
  return (
    <div className="mark-tools">
      <Tool label={t("tools.in")} keyHint="I" onClick={p.onIn} />
      <Tool label={t("tools.out")} keyHint="O" onClick={p.onOut} />
      <Tool label={t("tools.clear")} onClick={p.onClear} disabled={!p.hasIn} />
      <span className="tool-sep" />
      <Tool label={t("tools.marker")} keyHint="M" onClick={p.onMarker} kind="marker" />
      <Tool label={t("tools.cut")} keyHint="C" onClick={p.onCut} kind="cut" />
      <Tool label={t("tools.trim")} keyHint="X" onClick={p.onTrim} kind="trim" />
      <Tool label={t("tools.note")} keyHint="N" onClick={p.onNote} kind="note" />
      <span className="tool-sep" />
      <Tool label={t("common.delete")} keyHint="Del" onClick={p.onDelete} disabled={!p.canDelete} />
      {p.hint && <span className="tool-hint">{p.hint}</span>}
    </div>
  );
}

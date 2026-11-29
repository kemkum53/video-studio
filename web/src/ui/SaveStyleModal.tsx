import { useState } from "react";
import type { ProjectSummary } from "../../../shared/contract";
import { api } from "../api";
import { t } from "../i18n";
import { Modal } from "./Modal";

// Keeps the project's source as a style to start new projects from.
export function SaveStyleModal({
  project,
  onClose,
  onSaved,
}: {
  project: ProjectSummary;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const [name, setName] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.saveAsStyle(project.id, name.trim());
      onSaved(res.style.title);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={t("project.saveStyle")} dirty={false} onClose={() => !busy && onClose()}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void submit();
        }}
      >
        <label className="field">
          <span>{t("project.styleName")}</span>
          <input autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          <div className="spacer" />
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
            {t("project.saveStyle")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

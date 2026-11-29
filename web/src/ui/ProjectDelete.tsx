import { useState } from "react";
import type { ProjectSummary } from "../../../shared/contract";
import { api, ApiError } from "../api";
import { t, type MessageKey } from "../i18n";
import { ContextMenu, type MenuState } from "./ContextMenu";
import { Modal } from "./Modal";

const ERRORS: Record<string, MessageKey> = {
  agent_busy: "project.error.agent_busy",
  jobs_running: "project.error.jobs_running",
};

export const deleteLabel = (p: ProjectSummary) => t(p.source === "linked" ? "project.unlink" : "project.delete");

export function DeleteProjectModal({
  project,
  onClose,
  onDeleted,
}: {
  project: ProjectSummary;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = project.source === "linked";

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteProject(project.id);
      onDeleted();
    } catch (e) {
      const key = e instanceof ApiError ? ERRORS[e.code] : undefined;
      setError(key ? t(key) : (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title={deleteLabel(project)} dirty={false} onClose={() => !busy && onClose()}>
      <div className="form" data-testid="delete-project">
        <p className="delete-text">
          {linked ? t("project.unlinkText", { path: project.path }) : t("project.deleteText", { name: project.name })}
        </p>
        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          <div className="spacer" />
          <button className="btn" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button className="btn danger" autoFocus disabled={busy} onClick={() => void submit()}>
            {busy ? t("project.deleting") : deleteLabel(project)}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// A "⋯" button that opens the project's menu.
export function ProjectMenuButton({
  project,
  onDelete,
  onSaveStyle,
}: {
  project: ProjectSummary;
  onDelete: () => void;
  onSaveStyle?: () => void;
}) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn ghost icon-only project-menu-btn"
        title={t("project.menu")}
        aria-label={t("project.menu")}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({
            x: r.left,
            y: r.bottom + 4,
            items: [
              ...(onSaveStyle ? [{ label: t("project.saveStyle"), onSelect: onSaveStyle }, { separator: true as const }] : []),
              { label: deleteLabel(project), danger: true, onSelect: onDelete },
            ],
          });
        }}
      >
        ⋯
      </button>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </>
  );
}

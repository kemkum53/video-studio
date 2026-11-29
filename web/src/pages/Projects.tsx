import { useCallback, useEffect, useState } from "react";
import { Logo, PRODUCT_NAME } from "../ui/Logo";
import type { NewEngine, NewFormat, ProjectSummary } from "../../../shared/contract";
import { api, ApiError, frameUrl } from "../api";
import { navigate } from "../App";
import { clock, date } from "../format";
import { t, type MessageKey } from "../i18n";
import { Modal } from "../ui/Modal";
import { Segmented } from "../ui/Segmented";
import { SettingsModal } from "../ui/SettingsModal";
import { ShortcutsModal } from "../ui/ShortcutsModal";
import { ContextMenu, type MenuState } from "../ui/ContextMenu";
import { deleteLabel, DeleteProjectModal, ProjectMenuButton } from "../ui/ProjectDelete";

type Dialog = "settings" | "import" | "create" | "shortcuts" | null;

export function Projects() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [deleting, setDeleting] = useState<ProjectSummary | null>(null);

  const load = useCallback(() => {
    api
      .projects()
      .then((list) => setProjects([...list].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  const [sampleBusy, setSampleBusy] = useState(false);
  const openSample = async () => {
    setSampleBusy(true);
    setError(null);
    try {
      opened((await api.createSample()).project.id);
    } catch (e) {
      setError((e as Error).message);
      setSampleBusy(false);
    }
  };

  const close = () => setDialog(null);
  const opened = (id: string) => {
    setDialog(null);
    load();
    navigate(`#/p/${id}`);
  };

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <Logo /> {PRODUCT_NAME}
        </div>
        <div className="spacer" />
        <button className="btn ghost" onClick={() => setDialog("settings")}>
          {t("common.settings")}
        </button>
        <button className="btn ghost" onClick={() => setDialog("import")}>
          {t("projects.import")}
        </button>
        <button className="btn primary" onClick={() => setDialog("create")}>
          {t("projects.new")}
        </button>
      </header>

      <main className="projects">
        <div className="projects-head">
          <h1>{t("projects.title")}</h1>
          {projects && <span className="muted">{projects.length}</span>}
        </div>
        {error && <div className="error-box">{error}</div>}
        {!projects && !error && <div className="muted">{t("common.loading")}</div>}
        {projects && projects.length === 0 && (
          <div className="empty-state">
            <Logo size={44} />
            <div className="empty-title">{t("projects.empty")}</div>
            <div className="row-gap">
              <button className="btn" disabled={sampleBusy} onClick={() => void openSample()}>
                {sampleBusy ? t("projects.sampleBusy") : t("projects.sample")}
              </button>
              <button className="btn" onClick={() => setDialog("import")}>
                {t("projects.import")}
              </button>
              <button className="btn primary" onClick={() => setDialog("create")}>
                {t("projects.new")}
              </button>
            </div>
          </div>
        )}
        <div className="grid">
          {projects?.map((p) => (
            <ProjectCard key={p.id} p={p} onDelete={() => setDeleting(p)} />
          ))}
        </div>
      </main>

      {dialog === "settings" && <SettingsModal onClose={close} onShortcuts={() => setDialog("shortcuts")} />}
      {dialog === "shortcuts" && <ShortcutsModal onClose={close} />}
      {dialog === "import" && <ImportModal onClose={close} onDone={opened} />}
      {dialog === "create" && <CreateModal onClose={close} onDone={opened} onSample={() => void openSample()} />}
      {deleting && (
        <DeleteProjectModal
          project={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function ProjectCard({ p, onDelete }: { p: ProjectSummary; onDelete: () => void }) {
  const aspect = p.format ? `${p.format.width} / ${p.format.height}` : "9 / 16";
  const [menu, setMenu] = useState<MenuState | null>(null);
  return (
    <div
      className="card-wrap"
      data-testid={`project-${p.id}`}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({
          x: e.clientX,
          y: e.clientY,
          title: p.name,
          items: [{ label: deleteLabel(p), danger: true, onSelect: onDelete }],
        });
      }}
    >
      <a className="card" href={`#/p/${encodeURIComponent(p.id)}`}>
        <div className="card-media" style={{ aspectRatio: aspect }}>
          {p.latestRenderId ? (
            <img src={frameUrl(p.id, { w: 360 })} alt="" loading="lazy" />
          ) : (
            <div className="card-noimg">{t("common.noRender")}</div>
          )}
          <span className="badge engine">{p.engineLabel}</span>
          {p.source === "linked" && <span className="badge linked">{t("projects.linked")}</span>}
          {p.duration !== null && <span className="badge dur">{clock(p.duration)}</span>}
        </div>
        <div className="card-body">
          <div className="card-title" title={p.name}>
            {p.name}
          </div>
          <div className="card-meta">
            <span>{t("projects.versions", { n: p.renderCount })}</span>
            <span>{date(p.updatedAt)}</span>
          </div>
        </div>
      </a>
      <ProjectMenuButton project={p} onDelete={onDelete} />
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

const IMPORT_ERRORS: Record<string, MessageKey> = {
  not_found: "import.error.not_found",
  unknown_engine: "import.error.unknown_engine",
  path_required: "import.error.path_required",
  already_inside: "import.error.already_inside",
  exists: "import.error.exists",
};

type ImportMode = "copy" | "link";

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [path, setPath] = useState("");
  const [mode, setMode] = useState<ImportMode>("copy");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.importProject(path, mode);
      onDone(res.project.id);
    } catch (e) {
      if (e instanceof ApiError) {
        const key = IMPORT_ERRORS[e.code];
        setError(key ? t(key) : e.message);
      } else {
        setError(String(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("import.title")} dirty={path.trim() !== ""} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (path.trim()) void submit();
        }}
      >
        <label className="field">
          <span>{t("import.folder")}</span>
          <input
            autoFocus
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="C:\videos\my-video"
            spellCheck={false}
          />
        </label>
        <Segmented<ImportMode>
          label={t("import.mode")}
          value={mode}
          disabled={busy}
          onChange={setMode}
          options={[
            { value: "copy", label: t("import.copy") },
            { value: "link", label: t("import.link") },
          ]}
        />
        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={busy || !path.trim()}>
            {busy ? (mode === "copy" ? t("import.copying") : t("import.importing")) : t("projects.import")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CreateModal({
  onClose,
  onDone,
  onSample,
}: {
  onClose: () => void;
  onDone: (id: string) => void;
  onSample: () => void;
}) {
  const [name, setName] = useState("");
  const [engine, setEngine] = useState<NewEngine>("remotion");
  const [format, setFormat] = useState<NewFormat>("portrait");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.createProject({
        name: name.trim(),
        engine,
        format,
      });
      onDone(res.project.id);
    } catch (e) {
      if (e instanceof ApiError) setError(e.code === "invalid" ? t("create.error.invalid") : e.message);
      else setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t("create.title")} dirty={name.trim() !== ""} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void submit();
        }}
      >
        <label className="field">
          <span>{t("create.name")}</span>
          <input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span>{t("create.engine")}</span>
          <Segmented<NewEngine>
            label={t("create.engine")}
            value={engine}
            disabled={busy}
            onChange={setEngine}
            options={[
              { value: "remotion", label: "Remotion" },
              { value: "hyperframes", label: "HyperFrames" },
            ]}
          />
        </div>
        <div className="field">
          <span>{t("create.format")}</span>
          <Segmented<NewFormat>
            label={t("create.format")}
            value={format}
            disabled={busy}
            onChange={setFormat}
            options={[
              { value: "portrait", label: t("create.portrait") },
              { value: "landscape", label: t("create.landscape") },
              { value: "square", label: t("create.square") },
            ]}
          />
        </div>
        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onSample}>
            {t("projects.sample")}
          </button>
          <div className="spacer" />
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
            {busy ? t("create.creating") : t("create.submit")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

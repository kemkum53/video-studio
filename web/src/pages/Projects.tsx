import { useCallback, useEffect, useState } from "react";
import type { ProjectSummary } from "../../../shared/contract";
import { api, ApiError, frameUrl } from "../api";
import { navigate } from "../App";
import { clock, date } from "../format";
import { Modal } from "../ui/Modal";
import { SettingsModal } from "../ui/SettingsModal";

export function Projects() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const load = useCallback(() => {
    api
      .projects()
      .then((list) => setProjects([...list].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">Stüdyo</div>
        <div className="spacer" />
        <button className="btn ghost" onClick={() => setSettingsOpen(true)}>
          Ayarlar
        </button>
        <button className="btn primary" onClick={() => setImporting(true)}>
          İçe aktar
        </button>
      </header>

      <main className="projects">
        <div className="projects-head">
          <h1>Projeler</h1>
          {projects && <span className="muted">{projects.length}</span>}
        </div>
        {error && <div className="error-box">{error}</div>}
        {!projects && !error && <div className="muted">Yükleniyor</div>}
        {projects && projects.length === 0 && <div className="empty">Henüz proje yok</div>}
        <div className="grid">
          {projects?.map((p) => <ProjectCard key={p.id} p={p} />)}
        </div>
      </main>

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}

      {importing && (
        <ImportModal
          onClose={() => setImporting(false)}
          onDone={(id) => {
            setImporting(false);
            load();
            navigate(`#/p/${id}`);
          }}
        />
      )}
    </div>
  );
}

function ProjectCard({ p }: { p: ProjectSummary }) {
  const aspect = p.format ? `${p.format.width} / ${p.format.height}` : "9 / 16";
  return (
    <a className="card" href={`#/p/${encodeURIComponent(p.id)}`}>
      <div className="card-media" style={{ aspectRatio: aspect }}>
        {p.latestRenderId ? (
          <img src={frameUrl(p.id, { w: 360 })} alt="" loading="lazy" />
        ) : (
          <div className="card-noimg">Render yok</div>
        )}
        <span className="badge engine">{p.engineLabel}</span>
        {p.duration !== null && <span className="badge dur">{clock(p.duration)}</span>}
      </div>
      <div className="card-body">
        <div className="card-title" title={p.name}>
          {p.name}
        </div>
        <div className="card-meta">
          <span>{p.renderCount} sürüm</span>
          <span>{date(p.updatedAt)}</span>
        </div>
      </div>
    </a>
  );
}

const IMPORT_ERRORS: Record<string, string> = {
  not_found: "Klasör bulunamadı",
  unknown_engine: "Bu klasörde tanınan bir video motoru yok",
  path_required: "Klasör yolu gerekli",
};

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.importProject(path);
      onDone(res.project.id);
    } catch (e) {
      setError(e instanceof ApiError ? (IMPORT_ERRORS[e.code] ?? e.message) : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Proje içe aktar" dirty={path.trim() !== ""} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (path.trim()) void submit();
        }}
      >
        <label className="field">
          <span>Klasör</span>
          <input
            autoFocus
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder="D:\videos\..."
            spellCheck={false}
          />
        </label>
        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={busy || !path.trim()}>
            {busy ? "Aktarılıyor" : "İçe aktar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

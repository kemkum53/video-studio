import { useEffect, useMemo, useRef, useState } from "react";
import type { NewEngine, NewFormat, StyleInfo } from "../../../shared/contract";
import { api, ApiError } from "../api";
import { t, type MessageKey } from "../i18n";
import { ContextMenu, type MenuState } from "../ui/ContextMenu";
import { Modal } from "../ui/Modal";
import { Segmented } from "../ui/Segmented";
import { useHoverPeek } from "../ui/HoverPeek";

type Orientation = "all" | NewFormat;
type StyleFormat = "style" | NewFormat;

const orientationOf = (s: StyleInfo): NewFormat | null =>
  !s.width || !s.height ? null : s.width > s.height ? "landscape" : s.width < s.height ? "portrait" : "square";

const seconds = (n: number) => `${Math.round(n * 10) / 10} s`;

export function CreateModal({ onClose, onDone, onSample }: { onClose: () => void; onDone: (id: string) => void; onSample: () => void }) {
  const [name, setName] = useState("");
  const [styles, setStyles] = useState<StyleInfo[] | null>(null);
  const [style, setStyle] = useState<string | null>(null); // null: blank
  const [engine, setEngine] = useState<NewEngine>("remotion");
  const [format, setFormat] = useState<NewFormat>("portrait");
  const [styleFormat, setStyleFormat] = useState<StyleFormat>("style");
  const [orientation, setOrientation] = useState<Orientation>("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<StyleInfo | null>(null);
  const [video, setVideo] = useState<File | null>(null);

  const load = () =>
    api
      .styles()
      .then(setStyles)
      .catch((e: Error) => setError(e.message));
  useEffect(() => void load(), []);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (styles ?? []).filter((s) => {
      if (orientation !== "all" && orientationOf(s) !== orientation) return false;
      const hay = `${s.title} ${s.kind} ${s.description}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [styles, orientation, query]);
  const picked = styles?.find((s) => s.id === style) ?? null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = picked
        ? await api.createProject({ name: name.trim(), style: picked.id, format: styleFormat === "style" ? undefined : styleFormat })
        : await api.createProject({ name: name.trim(), engine, format });
      // A footage style: the user's video goes into the project and takes the demo's place.
      if (picked?.footage && video) {
        const up = await api.uploadAsset(res.project.id, video);
        await api.useFootage(res.project.id, up.path);
      }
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
        className="form new-project"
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
          <div className="style-bar">
            <span>{t("create.style")}</span>
            <Segmented<Orientation>
              label={t("create.style")}
              value={orientation}
              onChange={setOrientation}
              options={[
                { value: "all", label: t("styles.all") },
                { value: "portrait", label: t("create.portrait") },
                { value: "landscape", label: t("create.landscape") },
                { value: "square", label: t("create.square") },
              ]}
            />
            <input
              className="style-search"
              type="search"
              placeholder={t("styles.search")}
              aria-label={t("styles.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="spacer" />
            <button type="button" className="btn ghost sm" onClick={() => setAdding(true)}>
              {t("styles.add")}
            </button>
          </div>
          <div className="style-grid" role="listbox" aria-label={t("create.style")}>
            <BlankCard on={style === null} onPick={() => setStyle(null)} />
            {shown.map((s) => (
              <StyleCard key={s.id} s={s} on={style === s.id} onPick={() => setStyle(s.id)} onDelete={() => setDeleting(s)} />
            ))}
            {styles && !shown.length && <div className="muted small style-none">{t("styles.none")}</div>}
          </div>
        </div>

        {picked?.footage && (
          <label className="field">
            <span>{t("create.video")}</span>
            <input type="file" accept="video/*" disabled={busy} onChange={(e) => setVideo(e.target.files?.[0] ?? null)} />
          </label>
        )}
        {picked ? (
          <div className="field">
            <span>{t("create.format")}</span>
            <Segmented<StyleFormat>
              label={t("create.format")}
              value={styleFormat}
              disabled={busy}
              onChange={setStyleFormat}
              options={[
                { value: "style", label: picked.width && picked.height ? `${t("create.styleSize")} · ${picked.width}x${picked.height}` : t("create.styleSize") },
                { value: "portrait", label: t("create.portrait") },
                { value: "landscape", label: t("create.landscape") },
                { value: "square", label: t("create.square") },
              ]}
            />
          </div>
        ) : (
          <div className="row-gap wrap">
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
          </div>
        )}

        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onSample}>
            {t("projects.sample")}
          </button>
          <div className="spacer" />
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
            {busy ? (video && picked?.footage ? t("create.uploading") : t("create.creating")) : t("create.submit")}
          </button>
        </div>
      </form>

      {adding && (
        <AddStyleModal
          onClose={() => setAdding(false)}
          onDone={(added) => {
            setAdding(false);
            void load();
            if (added[0]) {
              setStyle(added[0].id);
              setOrientation("all");
              setQuery("");
            }
          }}
        />
      )}
      {deleting && (
        <DeleteStyleModal
          style={deleting}
          onClose={() => setDeleting(null)}
          onDone={() => {
            if (style === deleting.id) setStyle(null);
            setDeleting(null);
            void load();
          }}
        />
      )}
    </Modal>
  );
}

function BlankCard({ on, onPick }: { on: boolean; onPick: () => void }) {
  return (
    <div className={`style-card${on ? " on" : ""}`} role="option" aria-selected={on} tabIndex={0} onClick={onPick} onKeyDown={pickKeys(onPick)}>
      <div className="style-media blank">{t("create.blank")}</div>
      <div className="style-title">{t("create.blank")}</div>
      <div className="style-meta">Remotion · HyperFrames</div>
    </div>
  );
}

const pickKeys = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
};

function StyleCard({ s, on, onPick, onDelete }: { s: StyleInfo; on: boolean; onPick: () => void; onDelete: () => void }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const mine = s.origin === "user";
  const meta = [s.width && s.height ? `${s.width}x${s.height}` : null, s.duration ? seconds(s.duration) : null, s.engine === "remotion" ? "Remotion" : null]
    .filter(Boolean)
    .join(" · ");
  const { handlers, peek } = useHoverPeek({ title: s.title, meta: s.description || meta, poster: s.poster, video: s.preview, width: s.width, height: s.height });
  return (
    <div
      className={`style-card${on ? " on" : ""}`}
      role="option"
      aria-selected={on}
      aria-label={s.title}
      tabIndex={0}
      data-testid={`style-${s.id}`}
      onClick={onPick}
      onKeyDown={pickKeys(onPick)}
      {...handlers}
      onContextMenu={(e) => {
        if (!mine) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, title: s.title, items: [{ label: t("styles.delete"), danger: true, onSelect: onDelete }] });
      }}
    >
      <div className="style-media">
        {s.poster ? <img src={s.poster} alt="" loading="lazy" /> : <span className="style-noimg">{s.title}</span>}
        {(mine || s.footage) && (
          <span className="style-badges">
            {mine && <span className="badge static">{t("styles.mine")}</span>}
            {s.footage && <span className="badge static">{t("styles.footage")}</span>}
          </span>
        )}
      </div>
      <div className="style-title">{s.title}</div>
      <div className="style-meta">{meta}</div>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
      {!menu && peek}
    </div>
  );
}

const STYLE_ERRORS: Record<string, MessageKey> = {
  no_projects: "styles.error.no_projects",
  not_found: "styles.error.not_found",
  invalid: "styles.error.invalid",
  download_failed: "styles.error.download_failed",
};

type AddSource = "computer" | "github";

// Folders that never belong to a style; the server drops them too.
const SKIP_PARTS = new Set(["node_modules", ".git", ".hyperframes", "renders", "exports", "out", ".DS_Store"]);
const UPLOAD_PARALLEL = 4;

// A folder from this computer (sent through the browser, so it also works with the studio in
// Docker) or a github.com address: a repository or a folder in it.
export function AddStyleModal({ onClose, onDone }: { onClose: () => void; onDone: (added: StyleInfo[]) => void }) {
  const [source, setSource] = useState<AddSource>("computer");
  const [url, setUrl] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Not in React's attribute types; lets the file dialog pick a whole folder.
    picker.current?.setAttribute("webkitdirectory", "");
  }, [source]);

  const folderName = files[0]?.webkitRelativePath.split("/")[0] ?? "";
  const ready = source === "github" ? url.trim() !== "" : files.length > 0;

  const choose = (list: FileList | null) => {
    const kept = Array.from(list ?? []).filter((f) => !f.webkitRelativePath.split("/").some((p) => SKIP_PARTS.has(p)));
    setFiles(kept);
    setError(null);
  };

  const upload = async (): Promise<StyleInfo[]> => {
    const { token } = await api.startStyleUpload();
    const queue = [...files];
    let done = 0;
    setProgress({ done, total: files.length });
    const worker = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        await api.uploadStyleFile(token, f.webkitRelativePath, f);
        setProgress({ done: ++done, total: files.length });
      }
    };
    await Promise.all(Array.from({ length: UPLOAD_PARALLEL }, worker));
    return (await api.finishStyleUpload(token)).styles;
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(source === "github" ? (await api.importStyles({ url: url.trim() })).styles : await upload());
    } catch (e) {
      const key = e instanceof ApiError ? STYLE_ERRORS[e.code] : undefined;
      setError(key ? t(key) : (e as Error).message);
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Modal title={t("styles.add")} dirty={ready && !busy} onClose={() => !busy && onClose()}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void submit();
        }}
      >
        <Segmented<AddSource>
          label={t("styles.add")}
          value={source}
          disabled={busy}
          onChange={(v) => {
            setSource(v);
            setError(null);
          }}
          options={[
            { value: "computer", label: t("styles.fromComputer") },
            { value: "github", label: "GitHub" },
          ]}
        />
        {source === "computer" ? (
          <div className="field">
            <span>{t("styles.folder")}</span>
            <div className="row-gap">
              <button type="button" className="btn" disabled={busy} onClick={() => picker.current?.click()}>
                {t("styles.pickFolder")}
              </button>
              {files.length > 0 && (
                <span className="small">
                  {folderName} <span className="muted">· {t("styles.files", { n: files.length })}</span>
                </span>
              )}
            </div>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label={t("styles.folder")}
              data-testid="style-folder"
              onChange={(e) => choose(e.target.files)}
            />
          </div>
        ) : (
          <label className="field">
            <span>{t("styles.githubUrl")}</span>
            <input
              autoFocus
              value={url}
              disabled={busy}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com/owner/repo/tree/main/templates"
              spellCheck={false}
            />
          </label>
        )}
        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          {progress && <span className="muted small">{t("styles.uploading", { done: progress.done, total: progress.total })}</span>}
          <div className="spacer" />
          <button type="submit" className="btn primary" disabled={busy || !ready}>
            {busy ? t("styles.adding") : t("styles.add")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeleteStyleModal({ style, onClose, onDone }: { style: StyleInfo; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={t("styles.delete")} dirty={false} onClose={() => !busy && onClose()}>
      <div className="form">
        <p className="delete-text">{t("styles.deleteText", { name: style.title })}</p>
        {error && <div className="error-box">{error}</div>}
        <div className="form-actions">
          <div className="spacer" />
          <button className="btn" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            className="btn danger"
            autoFocus
            disabled={busy}
            onClick={() => {
              setBusy(true);
              api
                .deleteStyle(style.id)
                .then(onDone)
                .catch((e: Error) => {
                  setError(e.message);
                  setBusy(false);
                });
            }}
          >
            {t("styles.delete")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

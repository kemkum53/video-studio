// Ready-made HyperFrames scenes (registry blocks). Adding one installs it into the project
// and leaves a note mark at the playhead that asks Claude to place it.
import { useEffect, useMemo, useState } from "react";
import type { CatalogBlock } from "../../../shared/contract";
import { api } from "../api";
import { timecode } from "../format";
import { t } from "../i18n";
import { useFrame } from "../playhead";
import type { PlayerController } from "./controller";
import { useHoverPeek } from "../ui/HoverPeek";

let loaded: Promise<CatalogBlock[]> | null = null;
const loadCatalog = () => (loaded ??= api.catalog().catch((e) => ((loaded = null), Promise.reject(e))));

const TOP_TAGS = 14;

interface Props {
  projectId: string;
  controller: PlayerController;
  fps: number;
  onAdded: (block: CatalogBlock, start: number, note: string) => number; // returns the mark number
}

export function BlocksPanel({ projectId, controller, fps, onAdded }: Props) {
  const [items, setItems] = useState<CatalogBlock[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [vertical, setVertical] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    loadCatalog()
      .then((list) => setItems(list.filter((b) => b.type === "block")))
      .catch((e: Error) => setError(e.message));
  }, []);

  const tags = useMemo(() => {
    const n = new Map<string, number>();
    for (const b of items ?? []) for (const x of b.tags) n.set(x, (n.get(x) ?? 0) + 1);
    return [...n.entries()]
      .filter(([x]) => x !== "showcase")
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_TAGS)
      .map(([x]) => x);
  }, [items]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (items ?? [])
      .filter((b) => {
        if (tag && !b.tags.includes(tag)) return false;
        if (vertical && !(b.width && b.height && b.height > b.width)) return false;
        const hay = `${b.name} ${b.title} ${b.description} ${b.tags.join(" ")}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => Number(Boolean(b.poster)) - Number(Boolean(a.poster)));
  }, [items, query, tag, vertical]);

  const block = items?.find((b) => b.name === picked) ?? null;

  const add = async () => {
    if (!block) return;
    const start = controller.frame / fps;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await api.addBlock(projectId, block.name, start);
      const ref = onAdded(block, start, res.note);
      setDone(t("blocks.added", { name: block.title, ref }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="blocks-panel">
      <div className="blocks-filters">
        <input type="search" placeholder={t("blocks.search")} aria-label={t("blocks.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="check small">
          <input type="checkbox" checked={vertical} onChange={(e) => setVertical(e.target.checked)} />
          {t("blocks.vertical")}
        </label>
      </div>
      <div className="blocks-tags">
        <button className={`chip${tag === null ? " on" : ""}`} onClick={() => setTag(null)}>
          {t("blocks.all")}
        </button>
        {tags.map((x) => (
          <button key={x} className={`chip${tag === x ? " on" : ""}`} onClick={() => setTag(tag === x ? null : x)}>
            {x}
          </button>
        ))}
      </div>
      <div className="blocks-grid" role="listbox" aria-label={t("blocks.tab")}>
        {shown.map((b) => (
          <BlockCard key={b.name} b={b} on={picked === b.name} onPick={() => setPicked(b.name)} />
        ))}
        {items && !shown.length && <div className="muted small">{t("blocks.none")}</div>}
        {!items && !error && <div className="muted small">{t("common.loading")}</div>}
      </div>
      {error && <div className="error-text small">{error}</div>}
      {done && <div className="ok-text small">{done}</div>}
      {block && (
        <div className="blocks-foot">
          <div className="small blocks-picked" title={block.description}>
            {block.title}
            <span className="muted">
              {" "}
              {block.width && block.height ? `${block.width}x${block.height}` : ""}
              {block.duration ? ` · ${block.duration} s` : ""}
            </span>
          </div>
          <AddButton controller={controller} fps={fps} busy={busy} onAdd={() => void add()} />
        </div>
      )}
    </div>
  );
}

function BlockCard({ b, on, onPick }: { b: CatalogBlock; on: boolean; onPick: () => void }) {
  const size = b.width && b.height ? `${b.width}x${b.height}` : "";
  const meta = [size, b.duration ? `${b.duration} s` : "", b.description].filter(Boolean).join(" · ");
  const { handlers, peek } = useHoverPeek({ title: b.title, meta, poster: b.poster, video: b.video, width: b.width, height: b.height });
  return (
    <div
      className={`block-card${on ? " on" : ""}`}
      role="option"
      aria-selected={on}
      aria-label={b.title}
      tabIndex={0}
      data-testid={`block-${b.name}`}
      onClick={onPick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick();
        }
      }}
      {...handlers}
    >
      <div className="block-media">
        {b.poster ? <img src={b.poster} alt="" loading="lazy" /> : <span className="style-noimg">{b.title}</span>}
      </div>
      <div className="style-title">{b.title}</div>
      {peek}
    </div>
  );
}

// Only this button follows the playhead, so the grid is not drawn again on every frame.
function AddButton({ controller, fps, busy, onAdd }: { controller: PlayerController; fps: number; busy: boolean; onAdd: () => void }) {
  const frame = useFrame(controller.store);
  return (
    <button className="btn primary sm" disabled={busy} onClick={onAdd}>
      {busy ? t("blocks.adding") : t("blocks.addHere", { time: timecode(frame, fps) })}
    </button>
  );
}

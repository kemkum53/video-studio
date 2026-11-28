import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatEvent, ChatItem, ChatState } from "../../../shared/contract";
import { api, ApiError } from "../api";
import { providerErrorText } from "../providerErrors";

interface Props {
  projectId: string;
  pendingEdits: number;
  buildBrief: () => string | null;
  onTurnEnd: (newRenders: string[]) => void;
  onOpenRender: (renderId: string) => void;
  onRestored: () => void;
  onOpenSettings: () => void;
}

type Confirm = { kind: "reset" } | { kind: "restore"; snapshot: string };

const TOOL_LABEL: Record<string, string> = {
  Read: "Okudu",
  Write: "Yazdı",
  Edit: "Düzenledi",
  MultiEdit: "Düzenledi",
  Bash: "Komut",
  Glob: "Dosya aradı",
  Grep: "İçerik aradı",
  WebFetch: "Sayfa açtı",
  WebSearch: "Web'de aradı",
  TodoWrite: "Plan",
  Task: "Alt görev",
  Agent: "Alt görev",
};

function applyEvent(state: ChatState | null, e: ChatEvent): ChatState | null {
  if (e.type === "state") return e.state;
  if (!state) return state;
  switch (e.type) {
    case "running":
      return { ...state, running: e.running };
    case "item":
      return state.items.some((i) => i.id === e.item.id) ? state : { ...state, items: [...state.items, e.item] };
    case "delta":
      return {
        ...state,
        items: state.items.map((i) => (i.id === e.id && i.kind === "assistant" ? { ...i, text: i.text + e.text } : i)),
      };
    case "tool_error":
      return { ...state, items: state.items.map((i) => (i.id === e.id && i.kind === "tool" ? { ...i, error: true } : i)) };
  }
}

function secondsText(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `${s.toLocaleString("tr-TR", { maximumFractionDigits: 1 })} sn`;
  return `${Math.floor(s / 60)} dk ${Math.round(s % 60)} sn`;
}

export function ChatPanel(props: Props) {
  const { projectId, pendingEdits, buildBrief, onTurnEnd, onOpenRender, onRestored, onOpenSettings } = props;
  const [state, setState] = useState<ChatState | null>(null);
  const [text, setText] = useState("");
  const [attach, setAttach] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const turnEnd = useRef(onTurnEnd);
  turnEnd.current = onTurnEnd;

  // Live updates. EventSource reconnects by itself; every connect starts with a full state.
  useEffect(() => {
    const es = new EventSource(`/api/projects/${projectId}/chat/stream`);
    es.onmessage = (m) => {
      const e = JSON.parse(m.data as string) as ChatEvent;
      setState((s) => applyEvent(s, e));
      if (e.type === "item" && e.item.kind === "result") turnEnd.current(e.item.newRenders ?? []);
    };
    return () => es.close();
  }, [projectId]);

  // Follow new output unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [state]);

  const running = state?.running ?? false;
  const provider = state?.provider ?? null;
  const canSend = Boolean(provider) && !running && (text.trim().length > 0 || (attach && pendingEdits > 0));

  const sendNow = async () => {
    if (!canSend) return;
    const brief = attach && pendingEdits > 0 ? buildBrief() : null;
    setError(null);
    setNotice(null);
    try {
      await api.sendChat(projectId, text.trim(), brief ?? undefined);
      setText("");
      stick.current = true;
    } catch (e) {
      setError(e instanceof ApiError && e.code === "agent_busy" ? "Claude hâlâ çalışıyor." : (e as Error).message);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendNow();
    }
  };

  const doConfirm = async () => {
    if (!confirm) return;
    setError(null);
    try {
      if (confirm.kind === "reset") {
        setState(await api.resetChat(projectId));
        setNotice(null);
      } else {
        const r = await api.restoreSnapshot(projectId, confirm.snapshot);
        setNotice(`${r.restored} dosya bu mesajdan önceki haline döndü.`);
        onRestored();
      }
    } catch (e) {
      setError((e as Error).message);
    }
    setConfirm(null);
  };

  return (
    <div className="chat">
      <div className="panel-head chat-head">
        <span>Claude</span>
        {provider ? (
          <button className="pill link" onClick={onOpenSettings}>
            {provider.name} · {provider.model}
          </button>
        ) : (
          <button className="pill off link" onClick={onOpenSettings}>
            Sağlayıcı yok
          </button>
        )}
        <div className="spacer" />
        {running && (
          <button className="btn sm" onClick={() => void api.stopChat(projectId)}>
            Durdur
          </button>
        )}
        <button
          className="btn ghost sm"
          disabled={running || !state?.items.length}
          onClick={() => setConfirm({ kind: "reset" })}
        >
          Yeni sohbet
        </button>
      </div>

      <div
        className="chat-log selectable"
        ref={logRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {state?.items.map((item) => (
          <ChatRow
            key={item.id}
            item={item}
            running={running}
            onOpenRender={onOpenRender}
            onRestore={(snapshot) => setConfirm({ kind: "restore", snapshot })}
          />
        ))}
        {running && <div className="chat-working">Çalışıyor</div>}
      </div>

      {confirm && (
        <div className="chat-confirm">
          <span>
            {confirm.kind === "reset"
              ? "Claude bu sohbeti unutur. Proje dosyaları değişmez."
              : "Proje dosyaları bu mesaj gönderilmeden önceki haline döner. Şimdiki hali de ayrıca saklanır."}
          </span>
          <div className="row-gap">
            <button className="btn sm" onClick={() => setConfirm(null)}>
              Vazgeç
            </button>
            <button className="btn danger sm" onClick={() => void doConfirm()}>
              {confirm.kind === "reset" ? "Yeni sohbet" : "Geri al"}
            </button>
          </div>
        </div>
      )}

      <div className="chat-input">
        {error && <div className="error-text small">{error}</div>}
        {notice && <div className="muted small">{notice}</div>}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder={provider ? "Mesaj" : "Önce ayarlardan sağlayıcı ekle"}
          rows={3}
          disabled={!provider}
        />
        <div className="chat-actions">
          {pendingEdits > 0 && (
            <button className={`chip${attach ? " on" : ""}`} onClick={() => setAttach((v) => !v)}>
              {pendingEdits} düzenlemeyi ekle
            </button>
          )}
          <div className="spacer" />
          <button className="btn primary" disabled={!canSend} onClick={() => void sendNow()}>
            Gönder
          </button>
        </div>
      </div>
    </div>
  );
}

function ChatRow({
  item,
  running,
  onOpenRender,
  onRestore,
}: {
  item: ChatItem;
  running: boolean;
  onOpenRender: (id: string) => void;
  onRestore: (snapshot: string) => void;
}) {
  const [open, setOpen] = useState(false);
  switch (item.kind) {
    case "user":
      return (
        <div className="msg user">
          {item.text && <div className="msg-text">{item.text}</div>}
          <div className="msg-foot">
            {item.brief && (
              <button className="link-btn" onClick={() => setOpen((v) => !v)}>
                {open ? "Düzenleme listesini gizle" : "Düzenleme listesi eklendi"}
              </button>
            )}
            {item.snapshot && (
              <button className="link-btn" disabled={running} onClick={() => onRestore(item.snapshot!)}>
                Bu mesajdan önceki hale dön
              </button>
            )}
          </div>
          {open && item.brief && <pre className="msg-brief">{item.brief}</pre>}
        </div>
      );
    case "assistant":
      return item.text ? <div className="msg assistant msg-text">{item.text}</div> : null;
    case "tool":
      return (
        <div className={`msg tool${item.error ? " error" : ""}`}>
          <span className="tool-name">{TOOL_LABEL[item.name] ?? item.name}</span>
          {item.detail && <code>{item.detail}</code>}
        </div>
      );
    case "result":
      return (
        <div className={`msg result${item.ok ? "" : " error"}`}>
          <span>
            {item.ok ? "Bitti" : item.message === "stopped" ? "Durduruldu" : `Tamamlanamadı (${providerErrorText(item.message)})`} ·{" "}
            {secondsText(item.durationMs)}
            {item.turns > 0 && ` · ${item.turns} adım`}
          </span>
          {item.newRenders?.map((id) => (
            <button key={id} className="chip on" onClick={() => onOpenRender(id)}>
              Yeni sürüm {id}
            </button>
          ))}
        </div>
      );
    case "error":
      return <div className="msg result error">Hata: {providerErrorText(item.message)}</div>;
  }
}

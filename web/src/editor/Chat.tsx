import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ChatEvent, ChatItem, ChatState, EditItem, PermissionDecision, ProjectUsage, RenderJob } from "../../../shared/contract";
import { useJobs } from "../jobs";
import { api, ApiError } from "../api";
import { providerErrorText } from "../providerErrors";
import { Markdown } from "../ui/Markdown";
import { fmtNumber, t, type MessageKey } from "../i18n";

interface Props {
  projectId: string;
  pendingEdits: number;
  buildBrief: () => { text: string; refs: number[] } | null;
  onEditsChanged: (items: EditItem[]) => void;
  onTurnEnd: (newRenders: string[]) => void;
  onOpenRender: (renderId: string) => void;
  onRestored: () => void;
  onOpenSettings: () => void;
}

type Confirm = { kind: "reset" } | { kind: "restore"; snapshot: string };

const TOOL_KEY: Record<string, MessageKey> = {
  Read: "tool.Read",
  Write: "tool.Write",
  Edit: "tool.Edit",
  MultiEdit: "tool.Edit",
  Bash: "tool.Bash",
  Glob: "tool.Glob",
  Grep: "tool.Grep",
  WebFetch: "tool.WebFetch",
  WebSearch: "tool.WebSearch",
  TodoWrite: "tool.TodoWrite",
  Task: "tool.Task",
  Agent: "tool.Task",
  mcp__studio__render: "tool.render",
  mcp__studio__look: "tool.look",
  mcp__studio__edits: "tool.edits",
  mcp__studio__mark_edits_done: "tool.markDone",
  mcp__studio__export: "tool.export",
  mcp__studio__find_blocks: "tool.findBlocks",
  mcp__studio__add_block: "tool.addBlock",
};

const JOB_TOOLS = new Set(["mcp__studio__render", "mcp__studio__export"]);

export function costText(usd: number): string {
  return usd < 0.01 && usd > 0 ? "<$0.01" : "$" + fmtNumber(usd, 2, 2);
}

function usageTitle(u: ProjectUsage): string {
  return t("chat.usageTitle", {
    turns: u.turns,
    input: fmtNumber(u.inputTokens, 0),
    output: fmtNumber(u.outputTokens, 0),
  });
}

function toolLabel(name: string): string {
  const key = TOOL_KEY[name];
  return key ? t(key) : name;
}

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
    case "usage":
      return { ...state, usage: e.usage };
    case "edits":
      return state;
    case "permission":
      return {
        ...state,
        items: state.items.map((i) => (i.id === e.id && i.kind === "permission" ? { ...i, status: e.status } : i)),
      };
  }
}

function secondsText(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return t("unit.seconds", { v: fmtNumber(s, 1) });
  return t("unit.minSec", { m: String(Math.floor(s / 60)), s: String(Math.round(s % 60)) });
}

export function ChatPanel(props: Props) {
  const { projectId, pendingEdits, buildBrief, onTurnEnd, onOpenRender, onRestored, onOpenSettings, onEditsChanged } = props;
  const [state, setState] = useState<ChatState | null>(null);
  const [text, setText] = useState("");
  const [attach, setAttach] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const turnEnd = useRef(onTurnEnd);
  turnEnd.current = onTurnEnd;
  const editsChanged = useRef(onEditsChanged);
  editsChanged.current = onEditsChanged;

  // Live updates. EventSource reconnects by itself; every connect starts with a full state.
  useEffect(() => {
    const es = new EventSource(`/api/projects/${projectId}/chat/stream`);
    es.onmessage = (m) => {
      const e = JSON.parse(m.data as string) as ChatEvent;
      setState((s) => applyEvent(s, e));
      if (e.type === "item" && e.item.kind === "result") turnEnd.current(e.item.newRenders ?? []);
      if (e.type === "edits") editsChanged.current(e.items);
    };
    return () => es.close();
  }, [projectId]);

  // Grow the input with its text, up to a limit.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(200, el.scrollHeight)}px`;
  }, [text]);

  // Follow new output unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [state]);

  const running = state?.running ?? false;
  const turns = useMemo(() => groupTurns(state?.items ?? []), [state]);
  const agentJob = useJobs(projectId).findLast((j) => j.requestedBy === "agent" && !j.finishedAt) ?? null;
  const provider = state?.provider ?? null;
  const canSend = Boolean(provider) && !running && (text.trim().length > 0 || (attach && pendingEdits > 0));

  const sendNow = async () => {
    if (!canSend) return;
    const brief = attach && pendingEdits > 0 ? buildBrief() : null;
    setError(null);
    setNotice(null);
    try {
      await api.sendChat(projectId, text.trim(), brief?.text, brief?.refs);
      setText("");
      stick.current = true;
    } catch (e) {
      setError(e instanceof ApiError && e.code === "agent_busy" ? t("chat.busy") : (e as Error).message);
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
        setNotice(t("chat.restored", { n: r.restored }));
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
            {t("chat.noProvider")}
          </button>
        )}
        <div className="spacer" />
        {state && state.usage.turns > 0 && (
          <span className="pill usage" title={usageTitle(state.usage)}>
            {costText(state.usage.costUsd)}
          </span>
        )}
        {running && (
          <button className="btn sm" onClick={() => void api.stopChat(projectId)}>
            {t("chat.stop")}
          </button>
        )}
        <button
          className="btn ghost sm"
          disabled={running || !state?.items.length}
          onClick={() => setConfirm({ kind: "reset" })}
        >
          {t("chat.newChat")}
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
        {turns.map((t, i) => (
          <TurnView
            key={t.key}
            turn={t}
            live={running && i === turns.length - 1}
            running={running}
            projectId={projectId}
            renderJob={agentJob}
            onOpenRender={onOpenRender}
            onRestore={(snapshot) => setConfirm({ kind: "restore", snapshot })}
          />
        ))}
      </div>

      {confirm && (
        <div className="chat-confirm">
          <span>
            {confirm.kind === "reset"
              ? t("chat.confirmReset")
              : t("chat.confirmRestore")}
          </span>
          <div className="row-gap">
            <button className="btn sm" onClick={() => setConfirm(null)}>
              {t("common.cancel")}
            </button>
            <button className="btn danger sm" onClick={() => void doConfirm()}>
              {confirm.kind === "reset" ? t("chat.newChat") : t("chat.restore")}
            </button>
          </div>
        </div>
      )}

      <div className="chat-input">
        {error && <div className="error-text small">{error}</div>}
        {notice && <div className="muted small">{notice}</div>}
        <div className="composer">
        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder={provider ? t("chat.placeholder") : t("chat.placeholderNoProvider")}
          rows={2}
          disabled={!provider}
        />
        <div className="chat-actions">
          {pendingEdits > 0 && (
            <button className={`chip${attach ? " on" : ""}`} onClick={() => setAttach((v) => !v)}>
              {t("chat.attachEdits", { n: pendingEdits })}
            </button>
          )}
          <div className="spacer" />
          <button className="btn primary sm" disabled={!canSend} onClick={() => void sendNow()}>
            {t("chat.send")}
          </button>
        </div>
        </div>
      </div>
    </div>
  );
}

type UserItem = Extract<ChatItem, { kind: "user" }>;
type AssistantItem = Extract<ChatItem, { kind: "assistant" }>;
type ResultItem = Extract<ChatItem, { kind: "result" }>;
type ErrorItem = Extract<ChatItem, { kind: "error" }>;
type PermissionItem = Extract<ChatItem, { kind: "permission" }>;
type StepItem = Extract<ChatItem, { kind: "assistant" | "tool" | "permission" }>;

interface Turn {
  key: string;
  user: UserItem | null;
  steps: StepItem[];
  answer: AssistantItem | null;
  errors: ErrorItem[];
  result: ResultItem | null;
  pending: PermissionItem[]; // waiting for the user
}

// One turn per user message. Once the turn ends, the last assistant text is the answer and
// everything before it (interim notes and tool calls) folds into the steps.
function groupTurns(items: ChatItem[]): Turn[] {
  const turns: Turn[] = [];
  let cur: Turn | null = null;
  for (const item of items) {
    if (item.kind === "user" || !cur) {
      cur = { key: item.id, user: null, steps: [], answer: null, errors: [], result: null, pending: [] };
      turns.push(cur);
      if (item.kind === "user") {
        cur.user = item;
        continue;
      }
    }
    if (item.kind === "result") cur.result = item;
    else if (item.kind === "error") cur.errors.push(item);
    else if (item.kind === "permission" && item.status === "pending") cur.pending.push(item);
    else if (item.kind === "assistant" || item.kind === "tool" || item.kind === "permission") cur.steps.push(item);
  }
  for (const t of turns) {
    // While a turn runs, only text written after the last tool call is the answer so far.
    const i = t.result
      ? t.steps.findLastIndex((s) => s.kind === "assistant" && s.text.trim() !== "")
      : t.steps.length - 1;
    if (i >= 0 && t.steps[i].kind === "assistant") {
      t.answer = t.steps[i] as AssistantItem;
      t.steps.splice(i, 1);
    }
  }
  return turns;
}

function statusText(r: ResultItem | null): string {
  if (!r) return t("chat.running");
  if (r.ok) return t("chat.done");
  if (r.message === "stopped") return t("chat.stopped");
  return t("chat.failed", { reason: providerErrorText(r.message) });
}

const PERMISSION_KEY: Record<Exclude<PermissionItem["status"], "pending">, MessageKey> = {
  allowed: "chat.allowed",
  always: "chat.alwaysAllowed",
  denied: "chat.denied",
};

function PermissionCard({ item, projectId }: { item: PermissionItem; projectId: string }) {
  const [busy, setBusy] = useState(false);
  const answer = (d: PermissionDecision) => {
    setBusy(true);
    api.answerPermission(projectId, item.id, d).catch(() => setBusy(false));
  };
  return (
    <div className="permission-card">
      <div className="permission-title">{t("chat.permissionAsk")}</div>
      <pre className="permission-cmd">{item.detail}</pre>
      <div className="permission-actions">
        <button className="btn sm" disabled={busy} onClick={() => answer("deny")}>
          {t("chat.deny")}
        </button>
        <div className="spacer" />
        {item.rule && (
          <button className="btn sm" disabled={busy} onClick={() => answer("always")}>
            {t("chat.allowAlways", { rule: item.rule })}
          </button>
        )}
        <button className="btn primary sm" disabled={busy} onClick={() => answer("once")}>
          {t("chat.allowOnce")}
        </button>
      </div>
    </div>
  );
}

function TurnView({
  turn,
  live,
  running,
  projectId,
  renderJob,
  onOpenRender,
  onRestore,
}: {
  turn: Turn;
  live: boolean;
  running: boolean;
  projectId: string;
  renderJob: RenderJob | null; // the agent's render running in this turn, if any
  onOpenRender: (id: string) => void;
  onRestore: (snapshot: string) => void;
}) {
  const [briefOpen, setBriefOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState<boolean | null>(null);
  const { user, steps, answer, errors, result, pending } = turn;
  const tools = steps.filter((s) => s.kind === "tool").length;
  const open = stepsOpen ?? live;
  const lastRenderStep = steps.findLastIndex((s) => s.kind === "tool" && JOB_TOOLS.has(s.name));
  const hasStatus = live || result !== null;

  return (
    <div className="turn">
      {user && (
        <div className="msg user">
          {user.text && <div className="msg-text">{user.text}</div>}
          {user.brief && !user.text && <div className="msg-text">{t("chat.editList")}</div>}
          {briefOpen && user.brief && <pre className="msg-brief">{user.brief}</pre>}
          {(user.brief || user.snapshot) && (
            <div className="msg-foot">
              {user.brief && (
                <button className="link-btn" onClick={() => setBriefOpen((v) => !v)}>
                  {briefOpen ? t("chat.hideList") : t("chat.editList")}
                </button>
              )}
              {user.frames && <span className="muted small">{t("chat.frames", { n: user.frames })}</span>}
              {user.snapshot && (
                <button className="link-btn" disabled={running} onClick={() => onRestore(user.snapshot!)}>
                  {t("chat.restorePrevious")}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {hasStatus && (
        <div className={`turn-status${result && !result.ok ? " error" : ""}${live ? " live" : ""}`}>
          <button className="turn-toggle" disabled={steps.length === 0} onClick={() => setStepsOpen(!open)}>
            {steps.length > 0 && <span className={`caret${open ? " open" : ""}`}>›</span>}
            <span>{statusText(result)}</span>
            {result && <span className="muted">· {secondsText(result.durationMs)}</span>}
            {result?.costUsd !== undefined && <span className="muted">· {costText(result.costUsd)}</span>}
            {tools > 0 && <span className="muted">· {t("chat.steps", { n: tools })}</span>}
          </button>
        </div>
      )}

      {open && steps.length > 0 && (
        <div className="steps">
          {steps.map((s, i) =>
            s.kind === "permission" ? (
              <div key={s.id} className={`step tool${s.status === "denied" ? " error" : ""}`}>
                <span className="tool-name">{t(PERMISSION_KEY[s.status as keyof typeof PERMISSION_KEY])}</span>
                <code>{s.detail}</code>
              </div>
            ) : s.kind === "tool" ? (
              <div key={s.id} className={`step tool${s.error ? " error" : ""}`}>
                <span className="tool-name">{toolLabel(s.name)}</span>
                {JOB_TOOLS.has(s.name) && live && renderJob && i === lastRenderStep ? (
                  <span className="step-progress">
                    <span className="bar">
                      <i style={{ width: `${Math.round(renderJob.progress * 100)}%` }} />
                    </span>
                    {Math.round(renderJob.progress * 100)}%
                  </span>
                ) : (
                  s.detail && <code>{s.detail}</code>
                )}
              </div>
            ) : s.text.trim() ? (
              <div key={s.id} className="step note">
                {s.text}
              </div>
            ) : null,
          )}
        </div>
      )}

      {pending.map((p) => (
        <PermissionCard key={p.id} item={p} projectId={projectId} />
      ))}

      {errors.map((e) => (
        <div key={e.id} className="msg error-box">
          {providerErrorText(e.message)}
        </div>
      ))}

      {answer && (
        <div className="msg assistant">
          <Markdown text={answer.text} />
        </div>
      )}

      {result?.newRenders && result.newRenders.length > 0 && (
        <div className="turn-renders">
          {result.newRenders.map((id) => (
            <button key={id} className="render-chip" onClick={() => onOpenRender(id)}>
              <span className="muted small">{t("chat.newVersion")}</span> {id}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

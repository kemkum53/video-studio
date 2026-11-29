import { useEffect, useState } from "react";
import type { ProviderInput, ProviderKind, ProviderTest, ProviderView, SettingsView } from "../../../shared/contract";
import { api } from "../api";
import { fmtNumber, LANGS, setLang, t, useLang, type Lang } from "../i18n";
import { providerErrorText } from "../providerErrors";
import { ConnectClaude } from "./ConnectClaude";
import { Modal } from "./Modal";

function kindLabel(kind: ProviderKind): string {
  return t(`settings.kind.${kind}`);
}

// Kinds that can be chosen for a new or edited provider. Existing "claude_login"
// providers still show in the list.
const SELECTABLE_KINDS: ProviderKind[] = ["anthropic", "compatible"];

const DEFAULT_MODEL = "claude-opus-5-5";

interface Draft {
  id: string | null; // null = new provider
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  secret: string;
  configDir: string;
  model: string;
}

function draftOf(p: ProviderView | null): Draft {
  return p
    ? { id: p.id, name: p.name, kind: p.kind, baseUrl: p.baseUrl, secret: "", configDir: p.configDir, model: p.model }
    : { id: null, name: "", kind: "compatible", baseUrl: "", secret: "", configDir: "", model: DEFAULT_MODEL };
}

function same(d: Draft, p: ProviderView | null): boolean {
  const o = draftOf(p);
  return (
    d.name === o.name &&
    d.kind === o.kind &&
    d.baseUrl === o.baseUrl &&
    d.secret === "" &&
    d.configDir === o.configDir &&
    d.model === o.model
  );
}

export function SettingsModal({ onClose, onShortcuts }: { onClose: () => void; onShortcuts: () => void }) {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<(ProviderTest & { id: string }) | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const lang = useLang();

  useEffect(() => {
    api
      .settings()
      .then((s) => {
        setSettings(s);
        if (!s.providers.length) setDraft(draftOf(null));
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const editing = draft?.id ? (settings?.providers.find((p) => p.id === draft.id) ?? null) : null;
  const dirty = draft !== null && !same(draft, editing);

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    const input: ProviderInput = {
      name: draft.name,
      kind: draft.kind,
      baseUrl: draft.baseUrl,
      secret: draft.secret,
      configDir: draft.configDir,
      model: draft.model,
    };
    try {
      const s = draft.id ? await api.updateProvider(draft.id, input) : await api.addProvider(input);
      setSettings(s);
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!draft?.id) return;
    setBusy(true);
    try {
      setSettings(await api.deleteProvider(draft.id));
      setDraft(null);
      setAskDelete(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runTest = async (id: string) => {
    setTesting(id);
    setTest(null);
    try {
      setTest({ id, ...(await api.testProvider(id)) });
    } catch (e) {
      setTest({ id, ok: false, ms: 0, error: (e as Error).message });
    } finally {
      setTesting(null);
    }
  };

  const activate = async (id: string) => {
    try {
      setSettings(await api.setActiveProvider(id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  return (
    <Modal title={t("common.settings")} dirty={dirty} onClose={onClose}>
      <div className="settings">
        <div className="settings-head">
          <h3>{t("settings.language")}</h3>
          <button className="btn ghost sm" onClick={onShortcuts}>
            {t("shortcuts.open")}
          </button>
        </div>
        <label className="field">
          <select value={lang} aria-label={t("settings.language")} onChange={(e) => setLang(e.target.value as Lang)}>
            {LANGS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>

        <div className="settings-head">
          <h3>{t("settings.providers")}</h3>
          {draft === null && (
            <button className="btn sm" onClick={() => setDraft(draftOf(null))}>
              {t("settings.add")}
            </button>
          )}
        </div>

        {settings && settings.providers.length > 0 && (
          <div className="provider-list">
            {settings.providers.map((p) => (
              <div key={p.id} className={`provider-row${draft?.id === p.id ? " editing" : ""}`}>
                <label className="provider-pick">
                  <input
                    type="radio"
                    name="active-provider"
                    checked={settings.activeProvider === p.id}
                    onChange={() => void activate(p.id)}
                  />
                  <span className="provider-name">{p.name}</span>
                  <span className="muted small">
                    {kindLabel(p.kind)} · {p.model}
                  </span>
                </label>
                <div className="row-gap">
                  <button className="btn ghost sm" disabled={testing !== null} onClick={() => void runTest(p.id)}>
                    {testing === p.id ? t("settings.testing") : t("settings.test")}
                  </button>
                  <button
                    className="btn ghost sm"
                    disabled={draft !== null}
                    onClick={() => {
                      setDraft(draftOf(p));
                      setAskDelete(false);
                    }}
                  >
                    {t("settings.edit")}
                  </button>
                </div>
                {test?.id === p.id && (
                  <div className={`provider-test small ${test.ok ? "ok" : "error-text"}`}>
                    {test.ok
                      ? t("settings.connected", {
                          time: t("unit.seconds", { v: fmtNumber(test.ms / 1000, 1) }),
                          model: test.model ?? p.model,
                        })
                      : t("settings.notConnected", { reason: providerErrorText(test.error) })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {draft && (
          <div className="provider-form">
            <label className="field">
              <span>{t("settings.name")}</span>
              <input value={draft.name} onChange={(e) => set("name", e.target.value)} autoFocus />
            </label>
            <label className="field">
              <span>{t("settings.kind")}</span>
              <select value={draft.kind} onChange={(e) => set("kind", e.target.value as ProviderKind)}>
                {SELECTABLE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {kindLabel(k)}
                  </option>
                ))}
                {!SELECTABLE_KINDS.includes(draft.kind) && (
                  <option value={draft.kind} disabled>
                    {kindLabel(draft.kind)}
                  </option>
                )}
              </select>
            </label>
            {draft.kind === "compatible" && (
              <label className="field">
                <span>{t("settings.address")}</span>
                <input
                  value={draft.baseUrl}
                  onChange={(e) => set("baseUrl", e.target.value)}
                  placeholder="https://"
                  spellCheck={false}
                />
              </label>
            )}
            {draft.kind !== "claude_login" && (
              <label className="field">
                <span>{draft.kind === "anthropic" ? t("settings.apiKey") : t("settings.token")}</span>
                <input
                  type="password"
                  value={draft.secret}
                  onChange={(e) => set("secret", e.target.value)}
                  placeholder={editing?.secretSet && editing.kind === draft.kind ? t("settings.secretSaved", { hint: editing.secretHint }) : ""}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
            <label className="field">
              <span>{t("settings.model")}</span>
              <input value={draft.model} onChange={(e) => set("model", e.target.value)} spellCheck={false} />
            </label>
            <label className="field">
              <span>{t("settings.configDir")}</span>
              <input
                value={draft.configDir}
                onChange={(e) => set("configDir", e.target.value)}
                placeholder={t("settings.default")}
                spellCheck={false}
              />
            </label>

            {error && <div className="error-text small">{error}</div>}

            {askDelete ? (
              <div className="provider-actions">
                <span className="small">{t("settings.deleteAsk", { name: draft.name })}</span>
                <div className="spacer" />
                <button className="btn sm" onClick={() => setAskDelete(false)}>
                  {t("common.cancel")}
                </button>
                <button className="btn danger sm" disabled={busy} onClick={() => void remove()}>
                  {t("common.delete")}
                </button>
              </div>
            ) : (
              <div className="provider-actions">
                {draft.id && (
                  <button className="btn ghost sm" onClick={() => setAskDelete(true)}>
                    {t("common.delete")}
                  </button>
                )}
                <div className="spacer" />
                {settings && settings.providers.length > 0 && (
                  <button
                    className="btn sm"
                    onClick={() => {
                      setDraft(null);
                      setError(null);
                    }}
                  >
                    {t("common.cancel")}
                  </button>
                )}
                <button className="btn primary sm" disabled={busy || !dirty} onClick={() => void save()}>
                  {t("common.save")}
                </button>
              </div>
            )}
          </div>
        )}

        {!draft && error && <div className="error-text small">{error}</div>}

        <ConnectClaude />
      </div>
    </Modal>
  );
}

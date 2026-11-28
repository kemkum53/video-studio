// Studio settings: the model providers the agent can use. Stored in
// data/settings.json (data/ is not in git). Secrets never leave the server;
// the UI only sees whether one is set and its last characters.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ProviderInput, ProviderKind, ProviderView, SettingsView } from "../../shared/contract.js";
import { DATA_DIR } from "./config.js";

interface Provider {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  secret: string;
  configDir: string;
  model: string;
}

interface Settings {
  activeProvider: string | null;
  providers: Provider[];
}

const FILE = path.join(DATA_DIR, "settings.json");
// "claude_login" (the local Claude subscription login) is no longer offered: Anthropic does not allow
// third-party tools to use claude.ai login. Old records can still be listed and deleted.
const KINDS: ProviderKind[] = ["anthropic", "compatible"];
export const DEFAULT_MODEL = "claude-opus-5-5";

export class InvalidSettings extends Error {}

let cache: Settings | null = null;

async function load(): Promise<Settings> {
  if (cache) return cache;
  try {
    cache = JSON.parse(await fs.readFile(FILE, "utf8")) as Settings;
  } catch {
    cache = seedFromEnv();
    if (cache.providers.length) await save(cache);
  }
  return cache;
}

// First start: take over a provider from the environment the server was started in.
function seedFromEnv(): Settings {
  const env = process.env;
  const s: Settings = { activeProvider: null, providers: [] };
  if (env.ANTHROPIC_BASE_URL && env.ANTHROPIC_AUTH_TOKEN) {
    s.providers.push({
      id: randomUUID(),
      name: "Environment",
      kind: "compatible",
      baseUrl: env.ANTHROPIC_BASE_URL,
      secret: env.ANTHROPIC_AUTH_TOKEN,
      configDir: env.CLAUDE_CONFIG_DIR ?? "",
      model: DEFAULT_MODEL,
    });
  } else if (env.ANTHROPIC_API_KEY) {
    s.providers.push({
      id: randomUUID(),
      name: "Anthropic",
      kind: "anthropic",
      baseUrl: "",
      secret: env.ANTHROPIC_API_KEY,
      configDir: env.CLAUDE_CONFIG_DIR ?? "",
      model: DEFAULT_MODEL,
    });
  }
  s.activeProvider = s.providers[0]?.id ?? null;
  return s;
}

async function save(s: Settings): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(s, null, 2));
  await fs.rename(tmp, FILE);
  cache = s;
}

function hint(secret: string): string {
  return secret.length > 8 ? secret.slice(-4) : "";
}

function view(p: Provider): ProviderView {
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    baseUrl: p.baseUrl,
    configDir: p.configDir,
    model: p.model,
    secretSet: Boolean(p.secret),
    secretHint: hint(p.secret),
  };
}

export async function settingsView(): Promise<SettingsView> {
  const s = await load();
  return { activeProvider: s.activeProvider, providers: s.providers.map(view) };
}

function validate(input: ProviderInput, existing: Provider | undefined): Provider {
  const name = input.name?.trim() ?? "";
  if (!name) throw new InvalidSettings("name is required");
  if (!KINDS.includes(input.kind)) throw new InvalidSettings(`unknown kind ${String(input.kind)}`);
  const baseUrl = input.kind === "compatible" ? (input.baseUrl ?? "").trim().replace(/\/+$/, "") : "";
  if (input.kind === "compatible") {
    try {
      const u = new URL(baseUrl);
      if (!/^https?:$/.test(u.protocol)) throw new Error();
    } catch {
      throw new InvalidSettings("base URL must be an http(s) address");
    }
  }
  // An omitted or empty secret keeps the stored one.
  const secret = input.secret?.trim() || existing?.secret || "";
  if (!secret) throw new InvalidSettings("a key or token is required");
  return {
    id: existing?.id ?? randomUUID(),
    name,
    kind: input.kind,
    baseUrl,
    secret: existing && existing.kind !== input.kind && !input.secret?.trim() ? "" : secret,
    configDir: (input.configDir ?? "").trim(),
    model: (input.model ?? "").trim() || DEFAULT_MODEL,
  };
}

export async function upsertProvider(id: string | null, input: ProviderInput): Promise<SettingsView> {
  const s = await load();
  const existing = id ? s.providers.find((p) => p.id === id) : undefined;
  if (id && !existing) throw new InvalidSettings("provider not found");
  const next = validate(input, existing);
  if (!next.secret) throw new InvalidSettings("a key or token is required");
  const providers = existing ? s.providers.map((p) => (p.id === next.id ? next : p)) : [...s.providers, next];
  await save({ activeProvider: s.activeProvider ?? next.id, providers });
  return settingsView();
}

export async function deleteProvider(id: string): Promise<SettingsView> {
  const s = await load();
  const providers = s.providers.filter((p) => p.id !== id);
  const activeProvider = s.activeProvider === id ? (providers[0]?.id ?? null) : s.activeProvider;
  await save({ activeProvider, providers });
  return settingsView();
}

export async function setActiveProvider(id: string): Promise<SettingsView> {
  const s = await load();
  if (!s.providers.some((p) => p.id === id)) throw new InvalidSettings("provider not found");
  await save({ ...s, activeProvider: id });
  return settingsView();
}

export interface AgentConnection {
  provider: ProviderView;
  model: string;
  env: Record<string, string | undefined>;
}

const AUTH_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_PROFILE",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];

// Environment for the agent process: inherited auth variables are dropped, so
// only the chosen provider decides where requests go.
export async function connection(providerId?: string): Promise<AgentConnection | null> {
  const s = await load();
  const p = s.providers.find((x) => x.id === (providerId ?? s.activeProvider));
  if (!p || !KINDS.includes(p.kind)) return null;
  const env: Record<string, string | undefined> = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: "video-studio/0.1" };
  for (const k of AUTH_VARS) delete env[k];
  if (p.kind === "anthropic") env.ANTHROPIC_API_KEY = p.secret;
  if (p.kind === "compatible") {
    env.ANTHROPIC_BASE_URL = p.baseUrl;
    env.ANTHROPIC_AUTH_TOKEN = p.secret;
  }
  if (p.configDir) env.CLAUDE_CONFIG_DIR = p.configDir;
  return { provider: view(p), model: p.model, env };
}

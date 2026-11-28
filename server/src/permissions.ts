// What the agent may run without asking. Bash commands are split into simple commands;
// every one of them must be on the safe list (read-only tools, engine checks) and the
// whole line must not redirect output or substitute commands. Anything else waits for
// the user, who can allow it once or allow its command start ("npm install") for good.
import fs from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "./config.js";
import { isInside } from "./fsutil.js";

const READ_ONLY = new Set([
  "ls", "dir", "cat", "head", "tail", "wc", "pwd", "echo", "printf", "grep", "rg", "file", "stat",
  "du", "df", "which", "where", "type", "date", "sort", "uniq", "cut", "tr", "diff", "cmp", "basename",
  "dirname", "realpath", "md5sum", "sha1sum", "sha256sum", "ffprobe", "true", "test", "tree",
]);

// Commands with subcommands: only these forms are safe.
const SAFE_FORMS: RegExp[] = [
  /^git (status|diff|log|show|branch|rev-parse|ls-files)\b/,
  /^(node|npm|npx|ffmpeg|ffprobe|python3?) (-v|--version|-version)$/,
  /^npm (ls|list|view|outdated)\b/,
  /^npm run (check|lint|timeline|typecheck)\b/,
  /^npx (--yes |--no-install )?hyperframes(@[\w.-]+)? (check|lint|info|compositions|snapshot|still)\b/,
  /^npx (--yes |--no-install )?remotion (compositions|still)\b/,
  /^sed -n\b/,
];

// find is read-only unless it executes or deletes.
const FIND_WRITES = /\s-(exec|execdir|delete|ok|okdir|fprint|fprintf|fls)\b/;

// Harmless redirections that are stripped before the check.
const NULL_REDIRECTS = /\s*(2>&1|[12]?>\s*\/dev\/null|[12]?>\s*nul)\b/gi;

export interface Verdict {
  safe: boolean;
  rule: string; // command start offered for "always allow"
}

function unquote(token: string): string {
  return token.replace(/^["']|["']$/g, "");
}

// "always allow" offers the first two words of the first simple command that needs asking
// (one word when the second is a path or flag).
function ruleFor(part: string): string {
  const words = part.split(/\s+/);
  const second = words[1] && /^[a-z][\w:@.-]*$/i.test(words[1]) ? words[1] : "";
  return [words[0], second].filter(Boolean).join(" ");
}

function partIsSafe(part: string, root: string): boolean {
  const words = part.split(/\s+/);
  const cmd = words[0];
  if (cmd === "cd") {
    const abs = path.resolve(root, unquote(words.slice(1).join(" ") || "."));
    return abs === path.resolve(root) || isInside(root, abs);
  }
  if (cmd === "find") return !FIND_WRITES.test(` ${part}`);
  if (cmd === "sed" && /\s-i\b|--in-place/.test(part)) return false;
  return READ_ONLY.has(cmd) || SAFE_FORMS.some((re) => re.test(part));
}

export function checkCommand(command: string, root: string): Verdict {
  const line = command.replace(NULL_REDIRECTS, "").trim();
  // Output redirection, here-docs, command substitution, background jobs and env assignments
  // always ask, and are never offered for "always allow".
  if (/[<>`]|\$\(|(^|[^&])&($|[^&])/.test(line)) return { safe: false, rule: "" };
  for (const raw of line.split(/&&|\|\||;|\|/)) {
    const part = raw.trim();
    if (!part) continue;
    if (/^\w+=/.test(part)) return { safe: false, rule: "" };
    // Leaving the project folder is allowed once at most, never for good.
    if (!partIsSafe(part, root)) return { safe: false, rule: /^cd\b/.test(part) ? "" : ruleFor(part) };
  }
  return { safe: true, rule: "" };
}

// ---------- rules the user allowed for good, per project ----------

const rulesFile = (projectId: string) => path.join(DATA_DIR, "projects", projectId, "permissions.json");

export async function allowedRules(projectId: string): Promise<string[]> {
  try {
    const raw = JSON.parse(await fs.readFile(rulesFile(projectId), "utf8")) as { always?: unknown };
    return Array.isArray(raw.always) ? raw.always.filter((r): r is string => typeof r === "string") : [];
  } catch {
    return [];
  }
}

export async function addRule(projectId: string, rule: string): Promise<void> {
  const rules = await allowedRules(projectId);
  if (rules.includes(rule)) return;
  await fs.mkdir(path.dirname(rulesFile(projectId)), { recursive: true });
  await fs.writeFile(rulesFile(projectId), JSON.stringify({ always: [...rules, rule] }, null, 2));
}

// A stored rule covers a command when every simple command in it starts with an allowed
// rule or is safe on its own.
export function coveredByRules(command: string, root: string, rules: string[]): boolean {
  if (!rules.length) return false;
  const line = command.replace(NULL_REDIRECTS, "").trim();
  if (/[<>`]|\$\(/.test(line)) return false;
  return line
    .split(/&&|\|\||;|\|/)
    .map((p) => p.trim())
    .filter(Boolean)
    .every((part) => rules.some((r) => part === r || part.startsWith(`${r} `)) || partIsSafe(part, root));
}

// Brings a project in front of the user: open studio tabs follow the request; with no tab
// open, the default browser is started on the studio address.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { HOST, PORT } from "./config.js";

export interface ShowEvent {
  type: "show";
  projectId: string;
  render?: string;
  t?: number;
  n: number;
}

const viewers = new Set<(e: ShowEvent) => void>();
let counter = 0;

export function addViewer(fn: (e: ShowEvent) => void): () => void {
  viewers.add(fn);
  return () => viewers.delete(fn);
}

export function studioUrl(): string {
  if (process.env.STUDIO_PUBLIC_URL) return process.env.STUDIO_PUBLIC_URL.replace(/\/$/, "");
  const host = HOST === "0.0.0.0" || HOST === "::" ? "127.0.0.1" : HOST;
  return `http://${host.includes(":") ? `[${host}]` : host}:${PORT}`;
}

export function projectUrl(projectId: string, render?: string, t?: number): string {
  const q = new URLSearchParams();
  if (render) q.set("render", render);
  if (t !== undefined) q.set("t", String(Math.round(t * 1000) / 1000));
  const qs = q.toString();
  return `${studioUrl()}/#/p/${encodeURIComponent(projectId)}${qs ? `?${qs}` : ""}`;
}

// Inside a container there is no desktop to open a browser on, and its paths are not the host's.
export const inContainer = () => existsSync("/.dockerenv");
const canOpenBrowser = () => process.env.STUDIO_NO_BROWSER !== "1" && !inContainer();

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]] // unlike `start`, keeps & in the address
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
  child.on("error", () => undefined);
  child.unref();
}

export function show(projectId: string, render?: string, t?: number): { url: string; via: "tab" | "browser" | "none" } {
  const url = projectUrl(projectId, render, t);
  if (viewers.size) {
    const e: ShowEvent = { type: "show", projectId, render, t, n: ++counter };
    for (const fn of viewers) fn(e);
    return { url, via: "tab" };
  }
  if (!canOpenBrowser()) return { url, via: "none" };
  openBrowser(url);
  return { url, via: "browser" };
}

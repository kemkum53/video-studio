// Starts the studio for the end-to-end tests: fresh data and projects folders under e2e/.run,
// a HyperFrames demo project with two renders made by ffmpeg, a folder to import, and a
// stand-in for the model API. The studio itself runs exactly as with `npm start`.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startMock } from "./mock-anthropic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const run = path.join(here, ".run");
export const PORT = Number(process.env.E2E_PORT ?? 8431);
const MOCK_PORT = PORT + 1;

fs.rmSync(run, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
for (const d of ["data", "projects", "outside", "claude"]) fs.mkdirSync(path.join(run, d), { recursive: true });

function ffmpeg(args) {
  const r = spawnSync(process.env.FFMPEG ?? "ffmpeg", ["-v", "error", "-y", ...args], { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(" ")}`);
}

// ---------- demo project (HyperFrames) ----------

const demo = path.join(run, "projects", "demo");
fs.cpSync(path.join(root, "templates", "sample"), demo, { recursive: true });
const fill = {
  TITLE: "Hello",
  SUBTITLE: "Demo for the tests",
  CARD_TITLE: "Mark a moment",
  CARD_BODY: "Card text",
  OUTRO: "Your turn",
  SCENE1: "Intro",
  SCENE2: "Card",
  SCENE3: "Outro",
  LANG: "en",
  SLUG: "demo",
  HF: "0.8.153",
};
for (const f of ["index.html", "scenes.json", "package.json", "meta.json"]) {
  let s = fs.readFileSync(path.join(demo, f), "utf8");
  for (const [k, v] of Object.entries(fill)) s = s.split(`__${k}__`).join(v);
  fs.writeFileSync(path.join(demo, f), s);
}
const versions = path.join(demo, "renders", "versions");
fs.mkdirSync(versions, { recursive: true });
// testsrc2 carries its own running clock, so frames differ; v2 has its colours inverted.
for (const [n, vf] of [
  [1, "null"],
  [2, "negate"],
]) {
  ffmpeg([
    "-f", "lavfi", "-i", "testsrc2=s=360x640:r=30:d=12",
    "-f", "lavfi", "-i", `sine=frequency=${330 * n}:duration=12`,
    "-vf", vf,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    path.join(versions, `v${n}-12s.mp4`),
  ]);
}
// The second render is the newer one.
const later = new Date(Date.now() + 1000);
fs.utimesSync(path.join(versions, "v2-12s.mp4"), later, later);

// ---------- a folder to import (Remotion) ----------

const outside = path.join(run, "outside", "import-me");
fs.mkdirSync(path.join(outside, "out"), { recursive: true });
fs.writeFileSync(
  path.join(outside, "package.json"),
  JSON.stringify({ name: "import-me", private: true, dependencies: { remotion: "4.0.0" } }, null, 2),
);
ffmpeg(["-f", "lavfi", "-i", "color=c=0x602030:s=320x180:r=25:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(outside, "out", "first.mp4")]);

// ---------- studio ----------

if (!process.env.E2E_NO_MOCK) await startMock(MOCK_PORT);

const env = { ...process.env };
for (const k of Object.keys(env)) if (k.startsWith("ANTHROPIC_") || k.startsWith("CLAUDE_")) delete env[k];
Object.assign(env, {
  STUDIO_DATA_DIR: path.join(run, "data"),
  STUDIO_PROJECTS_DIR: path.join(run, "projects"),
  STUDIO_PORT: String(PORT),
  STUDIO_HOST: "127.0.0.1",
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`,
  ANTHROPIC_AUTH_TOKEN: "test-token",
  CLAUDE_CONFIG_DIR: path.join(run, "claude"),
  LOG_LEVEL: "warn",
  STUDIO_NO_BROWSER: "1", // "show" with no tab open must not start a browser on this machine
  STUDIO_STYLE_POSTERS: "0", // posters of added styles need the HyperFrames CLI and a browser
});

const win = process.platform === "win32";
const child = spawn(win ? "npx.cmd" : "npx", ["tsx", "server/src/index.ts"], { cwd: root, env, stdio: "inherit", shell: win });
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));

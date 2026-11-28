// New projects inside PROJECTS_DIR.
//   remotion:    copied from templates/remotion (dependencies are installed on first render)
//   hyperframes: scaffolded by the official `hyperframes init`, so its agent notes stay current
import fs from "node:fs/promises";
import path from "node:path";
import type { NewFormat } from "../../shared/contract.js";
import { HYPERFRAMES_VERSION, PROJECTS_DIR, TEMPLATES_DIR } from "./config.js";
import { isDir } from "./fsutil.js";
import { run } from "./proc.js";
import { freeProjectDir, listEntries, setDisplayName, type RegistryEntry } from "./registry.js";


const SIZES: Record<NewFormat, [number, number]> = {
  portrait: [1080, 1920],
  landscape: [1920, 1080],
  square: [1080, 1080],
};

export class CreateError extends Error {
  constructor(
    message: string,
    readonly code: "invalid" | "engine_failed",
  ) {
    super(message);
  }
}

// Text placed inside a JS string literal or HTML text.
const jsText = (s: string) => JSON.stringify(s).slice(1, -1);
const htmlText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function replaceIn(file: string, pairs: [string, string][]): Promise<void> {
  let text = await fs.readFile(file, "utf8");
  for (const [from, to] of pairs) text = text.split(from).join(to);
  await fs.writeFile(file, text);
}

async function createRemotion(dir: string, id: string, name: string, format: NewFormat): Promise<void> {
  const [w, h] = SIZES[format];
  await fs.cp(path.join(TEMPLATES_DIR, "remotion"), dir, { recursive: true, errorOnExist: true });
  await replaceIn(path.join(dir, "package.json"), [["__SLUG__", id]]);
  await replaceIn(path.join(dir, "src", "Root.tsx"), [
    ["__WIDTH__", String(w)],
    ["__HEIGHT__", String(h)],
  ]);
  await replaceIn(path.join(dir, "src", "Main.tsx"), [["__NAME__", jsText(name)]]);
  await fs.mkdir(path.join(dir, "out"), { recursive: true });
}

async function createHyperframes(dir: string, id: string, name: string, format: NewFormat): Promise<void> {
  // init writes <cwd>/<name>; run it in a staging folder so a failed run leaves nothing behind.
  const staging = path.join(PROJECTS_DIR, ".staging", id);
  await fs.rm(staging, { recursive: true, force: true });
  await fs.mkdir(staging, { recursive: true });
  try {
    const res = await run(
      "npx",
      ["--yes", `hyperframes@${HYPERFRAMES_VERSION}`, "init", id, "--example", "blank", "--non-interactive", "--resolution", format],
      { cwd: staging, env: { ...process.env, HYPERFRAMES_SKIP_SKILLS: "1" }, timeoutMs: 5 * 60_000 },
    );
    const made = path.join(staging, id);
    if (res.code !== 0 || !(await isDir(made))) {
      throw new CreateError(`hyperframes init failed (${res.code}): ${res.tail.slice(-600)}`, "engine_failed");
    }
    await replaceIn(path.join(made, "index.html"), [[">Title<", `>${htmlText(name)}<`]]);
    await fs.rename(made, dir);
  } finally {
    // Windows can hold the folder briefly after the CLI exits; a leftover staging folder is harmless.
    await fs.rm(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
}

export async function createProject(input: { name?: unknown; engine?: unknown; format?: unknown }): Promise<RegistryEntry> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 80) throw new CreateError("name must be 1-80 characters", "invalid");
  const engine = input.engine;
  if (engine !== "remotion" && engine !== "hyperframes") throw new CreateError("unknown engine", "invalid");
  const format = (input.format ?? "portrait") as NewFormat;
  if (!(format in SIZES)) throw new CreateError("unknown format", "invalid");

  const { id, dir } = await freeProjectDir(name);
  try {
    if (engine === "remotion") await createRemotion(dir, id, name, format);
    else await createHyperframes(dir, id, name, format);
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
  await setDisplayName(id, name);
  const entry = (await listEntries()).find((e) => e.id === id);
  if (!entry) throw new CreateError(`created folder is not a known project: ${dir}`, "engine_failed");
  return entry;
}

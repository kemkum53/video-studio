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
import { writeEdits } from "./edits.js";
import { applyStyle, fillFootage, getStyle } from "./styles.js";
import { freeFileName, safeFileName } from "./fsutil.js";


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

// ---------- sample project ----------
// A short HyperFrames video with a few open marks, to try the whole loop on.

type SampleLang = "en" | "tr";

const SAMPLE_TEXT: Record<SampleLang, Record<string, string>> = {
  en: {
    name: "Sample project",
    TITLE: "Hello",
    SUBTITLE: "A sample to try the studio on",
    CARD_TITLE: "Mark a moment",
    CARD_BODY: "Press M on the timeline, write what should change and send it to Claude.",
    OUTRO: "Your turn",
    SCENE1: "Intro",
    SCENE2: "Card",
    SCENE3: "Outro",
    mark1: "Make the title yellow.",
    mark2: "Make the card corners less round.",
    mark3: "Add a small \"Video Studio\" line under the closing text.",
  },
  tr: {
    name: "Örnek proje",
    TITLE: "Merhaba",
    SUBTITLE: "Stüdyoyu denemek için bir örnek",
    CARD_TITLE: "Bir anı işaretle",
    CARD_BODY: "Zaman çizelgesinde M'ye bas, ne değişsin yaz ve Claude'a gönder.",
    OUTRO: "Sıra sende",
    SCENE1: "Giriş",
    SCENE2: "Kart",
    SCENE3: "Kapanış",
    mark1: "Başlığı sarı yap.",
    mark2: "Kartın köşeleri daha az yuvarlak olsun.",
    mark3: "Kapanış yazısının altına küçük bir \"Video Studio\" satırı ekle.",
  },
};

export async function createSample(lang: SampleLang): Promise<RegistryEntry> {
  const text = SAMPLE_TEXT[lang];
  const { id, dir } = await freeProjectDir(text.name);
  try {
    await fs.cp(path.join(TEMPLATES_DIR, "sample"), dir, { recursive: true, errorOnExist: true });
    const fill = Object.entries(text)
      .filter(([k]) => k === k.toUpperCase())
      .map(([k, v]) => [`__${k}__`, htmlText(v)] as [string, string]);
    await replaceIn(path.join(dir, "index.html"), [...fill, ["__LANG__", lang]]);
    await replaceIn(path.join(dir, "scenes.json"), fill.map(([k, v]) => [k, jsText(v)]));
    await replaceIn(path.join(dir, "package.json"), [["__SLUG__", id], ["__HF__", HYPERFRAMES_VERSION]]);
    await replaceIn(path.join(dir, "meta.json"), [["__SLUG__", id]]);
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
  await setDisplayName(id, text.name);
  const now = new Date().toISOString();
  const mark = (n: number, kind: "note" | "marker", start: number, end: number | undefined, note: string) => ({
    id: `sample${n}`,
    ref: n,
    kind,
    start,
    end,
    note,
    renderId: null,
    createdAt: now,
    updatedAt: now,
    status: "open",
    statusAt: now,
  });
  await writeEdits(id, [
    mark(1, "note", 0, 4, text.mark1),
    mark(2, "marker", 5, undefined, text.mark2),
    mark(3, "note", 8, 12, text.mark3),
  ]);
  const entry = (await listEntries()).find((e) => e.id === id);
  if (!entry) throw new CreateError(`created folder is not a known project: ${dir}`, "engine_failed");
  return entry;
}

// The init preset closest to a style's own size.
function presetFor(width: number | null, height: number | null): NewFormat {
  if (!width || !height) return "landscape";
  return width > height ? "landscape" : width < height ? "portrait" : "square";
}

export async function createProject(input: {
  name?: unknown;
  engine?: unknown;
  format?: unknown;
  style?: unknown;
  video?: unknown; // absolute path of the user's video, for a footage style
}): Promise<RegistryEntry> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 80) throw new CreateError("name must be 1-80 characters", "invalid");
  const styleId = typeof input.style === "string" && input.style ? input.style : null;
  const style = styleId ? (await getStyle(styleId)).info : null;
  const engine = style?.engine ?? input.engine;
  if (engine !== "remotion" && engine !== "hyperframes") throw new CreateError("unknown engine", "invalid");
  // With a style, no format keeps the style's own size.
  const chosen = input.format === undefined || input.format === null || input.format === "" ? null : (input.format as NewFormat);
  if (chosen && !(chosen in SIZES)) throw new CreateError("unknown format", "invalid");
  const format = chosen ?? (style ? presetFor(style.width, style.height) : "portrait");

  const { id, dir } = await freeProjectDir(name);
  try {
    const target = chosen ? { width: SIZES[chosen][0], height: SIZES[chosen][1] } : null;
    if (style && engine === "remotion") {
      await fs.mkdir(dir, { recursive: true });
      await applyStyle(style.id, dir, target);
    } else if (engine === "remotion") {
      await createRemotion(dir, id, name, format);
    } else {
      await createHyperframes(dir, id, name, format);
      if (style) await applyStyle(style.id, dir, target);
      if (style?.footage && typeof input.video === "string" && input.video) {
        const fileName = safeFileName(input.video);
        if (!fileName) throw new CreateError("unusable video file name", "invalid");
        await fs.mkdir(path.join(dir, "assets"), { recursive: true });
        const dest = await freeFileName(path.join(dir, "assets"), fileName);
        await fs.copyFile(input.video, dest);
        await fillFootage(dir, path.relative(dir, dest));
      }
    }
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    throw err;
  }
  await setDisplayName(id, name);
  const entry = (await listEntries()).find((e) => e.id === id);
  if (!entry) throw new CreateError(`created folder is not a known project: ${dir}`, "engine_failed");
  return entry;
}

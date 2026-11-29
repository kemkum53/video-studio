// Downloads the bundled video styles and the HyperFrames block catalog from pinned commits,
// and makes a poster for every style. Run again to update; bump the commits below first.
//   node scripts/vendor-styles.mjs            styles, catalog and posters
//   node scripts/vendor-styles.mjs --posters  posters only
//   node scripts/vendor-styles.mjs --posters --meta  only the footage flags, no posters
// Needs network, tar, ffmpeg, and npx for the HyperFrames CLI.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STYLES = path.join(ROOT, "templates", "styles");
const CATALOG = path.join(ROOT, "templates", "catalog", "hyperframes.json");
const HF_VERSION = /HYPERFRAMES_VERSION = "([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, "server/src/config.ts"), "utf8"))[1];

const OPUS = { repo: "lumian2015/opus-5-5-video-templates", sha: "79bbf5b1940341cd5e29c4c1edfbbd807af639da" };
const HF = { repo: "heygen-com/hyperframes", sha: "da8c087c2e9a1455a067262f6086d419ddab58f9" };

const postersOnly = process.argv.includes("--posters");
const win = process.platform === "win32";

async function get(url, as = "text") {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(url);
    if (res.ok) return as === "json" ? res.json() : as === "buffer" ? Buffer.from(await res.arrayBuffer()) : res.text();
    if (res.status === 404) throw new Error(`404 ${url}`);
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw new Error(`failed ${url}`);
}

async function pool(items, size, fn) {
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

// Upstream texts use long dashes; the studio's own text does not.
const plain = (s) => (s ?? "").replace(/\s+\u2014\s+/g, ": ").replace(/\u2014/g, "-").trim();

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}

// ---------- opus-5-5-video-templates (MIT) ----------

async function vendorOpus() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vs-opus-"));
  const tgz = path.join(tmp, "repo.tgz");
  fs.writeFileSync(tgz, await get(`https://codeload.github.com/${OPUS.repo}/tar.gz/${OPUS.sha}`, "buffer"));
  // Relative name: GNU tar reads "C:\..." as a remote host.
  execFileSync("tar", ["-xzf", "repo.tgz"], { cwd: tmp });
  const base = path.join(tmp, fs.readdirSync(tmp).find((d) => d.startsWith("opus-5-5-video-templates")));

  // Titles, one-line descriptions and preview links come from the catalog table.
  const rows = new Map();
  for (const line of fs.readFileSync(path.join(base, "catalog.md"), "utf8").split("\n")) {
    const m = /^\|\s*\d+\s*\|\s*`([^`]+)`\s*\|\s*\*\*([^*]+)\*\*\s*\u2014\s*(.+?)\s*\|\s*([^|]+?)\s*\|.*\[watch\]\(([^)]+)\)/.exec(line);
    if (m) rows.set(m[1], { title: m[2].trim(), description: plain(m[3]), kind: m[4].trim(), preview: m[5] });
  }

  const licenseDir = path.join(STYLES, "_licenses", "opus-5-5-video-templates");
  fs.rmSync(licenseDir, { recursive: true, force: true });
  fs.mkdirSync(licenseDir, { recursive: true });
  fs.copyFileSync(path.join(base, "LICENSE"), path.join(licenseDir, "LICENSE"));
  fs.cpSync(path.join(base, "licenses"), path.join(licenseDir, "licenses"), { recursive: true });

  const ids = [];
  for (const dir of fs.readdirSync(path.join(base, "templates")).sort()) {
    const src = path.join(base, "templates", dir);
    const tpl = JSON.parse(fs.readFileSync(path.join(src, "template.json"), "utf8"));
    const row = rows.get(dir) ?? {};
    // "1920x1080", sometimes followed by a note.
    const [, width, height] = (/(\d+)\s*[x×]\s*(\d+)/.exec(String(tpl.size)) ?? []).map(Number);
    const id = `opus-${dir.replace(/^\d+-/, "")}`;
    const dest = path.join(STYLES, id);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(src, dest, {
      recursive: true,
      filter: (p) => !["template.json", "package.json", "meta.json"].includes(path.basename(p)),
    });
    writeJson(path.join(dest, "style.json"), {
      id,
      title: row.title ?? plain(tpl.title),
      description: row.description ?? "",
      kind: row.kind ?? tpl.category,
      engine: "hyperframes",
      width,
      height,
      duration: tpl.duration,
      scenes: (tpl.scenes ?? []).map(plain),
      variables: tpl.variables ?? [],
      preview: row.preview ?? null,
      source: {
        name: "opus-5-5-video-templates",
        url: `https://github.com/${OPUS.repo}/tree/${OPUS.sha}/templates/${dir}`,
        license: "MIT",
        remadeFrom: tpl.source?.post ?? null,
      },
    });
    ids.push(id);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  return ids;
}

// ---------- HyperFrames registry (Apache-2.0): examples and the block catalog ----------

const raw = (p) => `https://raw.githubusercontent.com/${HF.repo}/${HF.sha}/registry/${p}`;

async function vendorHyperframes() {
  const registry = await get(raw("registry.json"), "json");
  const items = await pool(registry.items, 16, async (it) => {
    const dir = { "hyperframes:example": "examples", "hyperframes:block": "blocks", "hyperframes:component": "components" }[it.type];
    try {
      return { dir, item: await get(raw(`${dir}/${it.name}/registry-item.json`), "json") };
    } catch {
      return null;
    }
  });

  const ids = [];
  for (const { dir, item } of items.filter((x) => x?.dir === "examples")) {
    const id = `hf-${item.name}`;
    const dest = path.join(STYLES, id);
    fs.rmSync(dest, { recursive: true, force: true });
    for (const f of item.files) {
      const out = path.join(dest, f.target);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, await get(raw(`${dir}/${item.name}/${f.path}`), "buffer"));
    }
    writeJson(path.join(dest, "style.json"), {
      id,
      title: plain(item.title),
      description: plain(item.description),
      kind: "HyperFrames example",
      engine: "hyperframes",
      width: item.dimensions?.width ?? 1920,
      height: item.dimensions?.height ?? 1080,
      duration: item.duration ?? null,
      scenes: [],
      variables: [],
      preview: null,
      source: { name: "HyperFrames", url: `https://github.com/${HF.repo}/tree/${HF.sha}/registry/examples/${item.name}`, license: "Apache-2.0" },
    });
    ids.push(id);
  }
  const licenseDir = path.join(STYLES, "_licenses", "hyperframes");
  fs.mkdirSync(licenseDir, { recursive: true });
  fs.writeFileSync(path.join(licenseDir, "LICENSE"), await get(`https://raw.githubusercontent.com/${HF.repo}/${HF.sha}/LICENSE`));

  const entries = items
    .filter((x) => x && x.dir !== "examples")
    .map(({ dir, item }) => ({
      name: item.name,
      type: dir === "blocks" ? "block" : "component",
      title: plain(item.title ?? item.name),
      description: plain(item.description),
      tags: item.tags ?? [],
      width: item.dimensions?.width ?? null,
      height: item.dimensions?.height ?? null,
      duration: item.duration ?? null,
      poster: item.preview?.poster ?? null,
      video: item.preview?.video ?? null,
    }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  writeJson(CATALOG, { source: `https://github.com/${HF.repo}/tree/${HF.sha}/registry`, license: "Apache-2.0", items: entries });
  return { ids, blocks: entries.filter((e) => e.type === "block").length, components: entries.filter((e) => e.type === "component").length };
}

// Styles built around the user's own video carry __VIDEO_SRC__ (filled by `hyperframes init --video`).
function markFootage(id) {
  const dir = path.join(STYLES, id);
  const html = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".html")) html.push(p);
    }
  };
  walk(dir);
  const file = path.join(dir, "style.json");
  const style = JSON.parse(fs.readFileSync(file, "utf8"));
  style.footage = html.some((f) => fs.readFileSync(f, "utf8").includes("__VIDEO_SRC__"));
  writeJson(file, style);
}

// ---------- posters ----------

function poster(id) {
  const dir = path.join(STYLES, id);
  const style = JSON.parse(fs.readFileSync(path.join(dir, "style.json"), "utf8"));
  const at = Math.max(0.5, (style.duration ?? 10) * 0.6).toFixed(2);
  const res = spawnSync(win ? "npx.cmd" : "npx", ["--yes", `hyperframes@${HF_VERSION}`, "snapshot", ".", "--at", at, "--no-end"], {
    cwd: dir,
    encoding: "utf8",
    shell: win,
    env: { ...process.env, HYPERFRAMES_SKIP_SKILLS: "1" },
  });
  const png = /(\S+frame-00-at-[\d.]+s\.png)/.exec(res.stdout ?? "")?.[1];
  const file = png && (path.isAbsolute(png) ? png : path.join(dir, png));
  if (res.status !== 0 || !file || !fs.existsSync(file)) {
    fs.rmSync(path.join(dir, ".hyperframes"), { recursive: true, force: true });
    return `${id}: no poster (${res.status}) ${(res.stdout + res.stderr).slice(-300)}`;
  }
  const scale = style.width >= style.height ? "480:-2" : "-2:480";
  execFileSync(process.env.FFMPEG ?? "ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", `scale=${scale}`, "-q:v", "4", path.join(dir, "poster.jpg")]);
  fs.rmSync(path.join(dir, ".hyperframes"), { recursive: true, force: true });
  return null;
}

// ---------- main ----------

if (!postersOnly) {
  const t0 = Date.now();
  const opus = await vendorOpus();
  const hf = await vendorHyperframes();
  console.log(`styles: ${opus.length} opus + ${hf.ids.length} HyperFrames; catalog: ${hf.blocks} blocks, ${hf.components} components (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
const ids = fs.readdirSync(STYLES).filter((d) => fs.existsSync(path.join(STYLES, d, "style.json")));
for (const id of ids) markFootage(id);
if (process.argv.includes("--meta")) process.exit(0);
const t1 = Date.now();
const failed = (await pool(ids, 3, async (id) => poster(id))).filter(Boolean);
console.log(`posters: ${ids.length - failed.length}/${ids.length} (${((Date.now() - t1) / 1000).toFixed(1)} s)`);
for (const f of failed) console.log(`  ${f}`);

import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { DATA_DIR, HOST, PORT, STUDIO_HOME, WEB_DIST } from "./config.js";
import { preflight } from "./preflight.js";
import { freeFileName, isFile, isInside, safeFileName, toPosix } from "./fsutil.js";
import { frame, loudness, peaks, probe } from "./media.js";
import { adapterFor, detail, findRender, NotFound, requireEntry, summary, timeline } from "./projects.js";
import { ImportError, importProject, listEntries, removeProject } from "./registry.js";
import { CreateError, createProject, createSample } from "./create.js";
import { cancelJob, compositions, enqueue, enqueueExport, listJobs, RenderError, subscribeJobs } from "./render.js";
import { InvalidEdits, readEdits, writeEdits } from "./edits.js";
import { ExportError, listExports } from "./exporter.js";
import {
  answerPermission,
  renderOrigins,
  AgentBusy,
  AgentNotConfigured,
  broadcastState,
  chatState,
  forgetSession,
  isRunning,
  reset,
  send,
  stop,
  subscribe,
  testProvider,
} from "./agent.js";
import { deleteProvider, InvalidSettings, setActiveProvider, settingsView, upsertProvider } from "./settings.js";
import type { ProviderInput, VersionInfo } from "../../shared/contract.js";
import { listSnapshots, restoreSnapshot, SnapshotNotFound, takeSnapshot } from "./snapshots.js";
import { handleMcp } from "./mcp.js";
import {
  deleteStyle,
  fillFootage,
  finishUpload,
  importStyles,
  listStyles,
  posterFile,
  saveProjectAsStyle,
  startUpload,
  StyleError,
  uploadTarget,
} from "./styles.js";
import { addBlock, BlockError, catalog, placementNote } from "./catalog.js";
import { addViewer, inContainer } from "./show.js";

const problems = preflight();
if (problems.length) {
  for (const p of problems) console.error(`Video Studio cannot start: ${p}`);
  process.exit(1);
}

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

// Used only for reply.sendFile(file, root); nothing is served from DATA_DIR directly.
await app.register(fastifyStatic, { root: DATA_DIR, serve: false });

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof NotFound) return reply.code(404).send({ error: "not_found", message: err.message });
  if (err instanceof ImportError) return reply.code(400).send({ error: err.code, message: err.message });
  if (err instanceof RenderError) return reply.code(400).send({ error: "render", message: err.message });
  if (err instanceof ExportError) return reply.code(400).send({ error: "export", message: err.message });
  if (err instanceof CreateError) {
    return reply.code(err.code === "invalid" ? 400 : 502).send({ error: err.code, message: err.message });
  }
  if (err instanceof StyleError) {
    const code = err.code === "not_found" ? 404 : err.code === "download_failed" ? 502 : 400;
    return reply.code(code).send({ error: err.code, message: err.message });
  }
  if (err instanceof BlockError) {
    return reply.code(err.code === "not_found" ? 404 : err.code === "add_failed" ? 502 : 400).send({ error: err.code, message: err.message });
  }
  if (err instanceof InvalidEdits) return reply.code(400).send({ error: "invalid_edits", message: err.message });
  if (err instanceof AgentBusy) return reply.code(409).send({ error: "agent_busy", message: err.message });
  if (err instanceof AgentNotConfigured) return reply.code(503).send({ error: "agent_not_configured", message: err.message });
  if (err instanceof InvalidSettings) return reply.code(400).send({ error: "invalid_settings", message: err.message });
  if (err instanceof SnapshotNotFound) return reply.code(404).send({ error: "not_found", message: err.message });
  const status = (err as { statusCode?: number }).statusCode;
  if (status && status >= 400 && status < 500) {
    return reply.code(status).send({ error: "bad_request", message: (err as Error).message });
  }
  app.log.error(err);
  return reply.code(500).send({ error: "internal", message: err instanceof Error ? err.message : String(err) });
});

app.get("/api/health", async () => ({ ok: true }));

app.get("/api/projects", async () => {
  const entries = await listEntries();
  const out = [];
  for (const e of entries) {
    try {
      out.push(await summary(e));
    } catch (err) {
      app.log.warn({ err, id: e.id }, "project summary failed");
    }
  }
  return out;
});

// Copy (default) puts the project into the studio projects folder; link reads it in place.
app.post<{ Body: { path?: string; mode?: string } }>("/api/projects/import", async (req, reply) => {
  const dir = req.body?.path?.trim();
  if (!dir) return reply.code(400).send({ error: "path_required", message: "path is required" });
  const mode = req.body?.mode === "link" ? "link" : "copy";
  const { entry, created } = await importProject(dir, mode);
  return reply.code(created ? 201 : 200).send({ created, project: await summary(entry) });
});

// The sample project, with a first draft render queued so there is something to watch.
app.post<{ Body: { lang?: unknown } }>("/api/projects/sample", async (req, reply) => {
  const entry = await createSample(req.body?.lang === "tr" ? "tr" : "en");
  await enqueue(entry.id, { quality: "draft", requestedBy: "user" }).catch(() => undefined);
  return reply.code(201).send({ created: true, project: await summary(entry) });
});

app.post<{ Body: { name?: unknown; engine?: unknown; format?: unknown; style?: unknown } }>("/api/projects", async (req, reply) => {
  const entry = await createProject(req.body ?? {});
  return reply.code(201).send({ created: true, project: await summary(entry) });
});

// ---------- styles ----------

app.get("/api/styles", async () => listStyles());

app.get<{ Params: { id: string } }>("/api/styles/:id/poster.jpg", async (req, reply) => {
  const file = await posterFile(req.params.id);
  if (!file) return reply.code(404).send({ error: "not_found", message: "no poster" });
  return reply.header("cache-control", "max-age=300").sendFile(path.basename(file), path.dirname(file));
});

// From a folder on this computer or a GitHub address; a folder with several projects adds them all.
app.post<{ Body: { path?: unknown; url?: unknown; title?: unknown } }>("/api/styles", async (req, reply) => {
  const b = req.body ?? {};
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const styles = await importStyles({ path: str(b.path), url: str(b.url), title: str(b.title) });
  return reply.code(201).send({ styles });
});

// A folder chosen in the browser: open an upload, send each file, then import it.
app.post("/api/styles/uploads", async (_req, reply) => reply.code(201).send({ token: await startUpload() }));

app.put<{ Params: { token: string }; Querystring: { path?: string } }>(
  "/api/styles/uploads/:token",
  { bodyLimit: 500 * 1024 * 1024 },
  async (req, reply) => {
    const out = await uploadTarget(req.params.token, String(req.query.path ?? ""));
    await pipeline(req.body as NodeJS.ReadableStream, createWriteStream(out));
    return reply.code(201).send({ ok: true });
  },
);

app.post<{ Params: { token: string } }>("/api/styles/uploads/:token/import", async (req, reply) =>
  reply.code(201).send({ styles: await finishUpload(req.params.token) }),
);

app.delete<{ Params: { id: string } }>("/api/styles/:id", async (req) => {
  await deleteStyle(req.params.id);
  return { ok: true };
});

app.post<{ Params: { id: string }; Body: { title?: unknown } }>("/api/projects/:id/style", async (req, reply) => {
  const title = typeof req.body?.title === "string" ? req.body.title : "";
  return reply.code(201).send({ style: await saveProjectAsStyle(req.params.id, title) });
});

// The user's video for a footage style, after it was uploaded into the project.
app.post<{ Params: { id: string }; Body: { path?: unknown } }>("/api/projects/:id/footage", async (req) => {
  const entry = await requireEntry(req.params.id);
  const rel = typeof req.body?.path === "string" ? req.body.path : "";
  return fillFootage(entry.path, rel);
});

// ---------- blocks ----------

app.get("/api/catalog", async () => catalog());

// Installs a block; the UI then places a note mark with the returned text, for Claude.
app.post<{ Params: { id: string }; Body: { name?: unknown; at?: unknown } }>("/api/projects/:id/blocks", async (req) => {
  const name = typeof req.body?.name === "string" ? req.body.name : "";
  const at = typeof req.body?.at === "number" && req.body.at >= 0 ? req.body.at : 0;
  const added = await addBlock(req.params.id, name);
  const d = await detail(req.params.id);
  const size = d.project.format ? { width: d.project.format.width, height: d.project.format.height } : null;
  return { ...added, note: placementNote(added, at, size) };
});

// A linked project leaves the list and keeps its folder; a project inside the projects folder is deleted.
app.delete<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
  const id = req.params.id;
  await requireEntry(id);
  if (isRunning(id)) throw new AgentBusy("stop the agent before removing the project");
  if (listJobs(id).some((j) => j.status === "queued" || j.status === "running")) {
    return reply.code(409).send({ error: "jobs_running", message: "a render or export of this project is still running" });
  }
  forgetSession(id);
  const removed = await removeProject(id);
  if (!removed) return reply.code(404).send({ error: "not_found", message: "project not found" });
  return { ok: true, removed };
});

app.get<{ Params: { id: string } }>("/api/projects/:id", async (req) => detail(req.params.id));

app.get<{ Params: { id: string }; Querystring: { render?: string } }>("/api/projects/:id/timeline", async (req) =>
  timeline(req.params.id, req.query.render),
);

// Any file inside the project folder, with range support for media seeking.
app.get<{ Params: { id: string; "*": string } }>("/api/projects/:id/file/*", async (req, reply) => {
  const entry = await requireEntry(req.params.id);
  const rel = decodeURIComponent(req.params["*"]);
  const abs = path.resolve(entry.path, rel);
  if (!isInside(entry.path, abs) || !(await isFile(abs))) {
    return reply.code(404).send({ error: "not_found", message: "file not found" });
  }
  // `send` rejects backslashes as a malicious path, so hand it a POSIX relative path.
  return reply.sendFile(path.relative(entry.path, abs).split(path.sep).join("/"), entry.path);
});

app.get<{ Params: { id: string }; Querystring: { render?: string; t?: string; w?: string } }>(
  "/api/projects/:id/frame",
  async (req, reply) => {
    const entry = await requireEntry(req.params.id);
    const render = await findRender(entry, req.query.render);
    if (!render) return reply.code(404).send({ error: "no_render", message: "project has no render" });
    let t = Number(req.query.t ?? "0");
    if (req.query.t === undefined) t = (await probe(render.absPath)).duration * 0.4;
    const width = Math.min(1080, Math.max(64, Number(req.query.w ?? "320")));
    const file = await frame(render.absPath, t, width);
    reply.header("Cache-Control", "public, max-age=86400");
    return reply.sendFile(path.basename(file), path.dirname(file));
  },
);

app.get<{ Params: { id: string }; Querystring: { src?: string } }>("/api/projects/:id/peaks", async (req, reply) => {
  const entry = await requireEntry(req.params.id);
  const rel = req.query.src;
  if (!rel) return reply.code(400).send({ error: "src_required", message: "src is required" });
  const abs = path.resolve(entry.path, rel);
  if (!isInside(entry.path, abs) || !(await isFile(abs))) {
    return reply.code(404).send({ error: "not_found", message: "file not found" });
  }
  reply.header("Cache-Control", "public, max-age=86400");
  return peaks(abs);
});

app.get<{ Params: { id: string } }>("/api/projects/:id/edits", async (req) => {
  await requireEntry(req.params.id);
  return readEdits(req.params.id);
});

// Full replace: the UI owns the list and saves it whole (single local user).
app.put<{ Params: { id: string }; Body: { items?: unknown } }>("/api/projects/:id/edits", async (req) => {
  await requireEntry(req.params.id);
  return writeEdits(req.params.id, req.body?.items);
});

// ---------- direct edits ----------

// Writes a clip's text into the project source. The sources are copied first so the
// change can be undone with the returned snapshot id.
app.post<{ Params: { id: string }; Body: { clipId?: unknown; text?: unknown } }>(
  "/api/projects/:id/clip-text",
  async (req, reply) => {
    const entry = await requireEntry(req.params.id);
    const { clipId, text } = req.body ?? {};
    if (typeof clipId !== "string" || typeof text !== "string" || !text.trim() || text.length > 2000) {
      return reply.code(400).send({ error: "bad_request", message: "clipId and text (1-2000 characters) are required" });
    }
    const adapter = adapterFor(entry);
    if (!adapter.setClipText) return reply.code(400).send({ error: "unsupported", message: "engine cannot edit text" });
    const snapshot = await takeSnapshot(entry.id, entry.path);
    try {
      await adapter.setClipText(entry.path, clipId, text.trim());
    } catch (err) {
      return reply.code(400).send({ error: "edit_failed", message: (err as Error).message });
    }
    return { ok: true, snapshot: snapshot.id };
  },
);

// ---------- renders ----------

app.get<{ Params: { id: string } }>("/api/projects/:id/compositions", async (req) => compositions(req.params.id));

app.post<{ Params: { id: string }; Body: { quality?: unknown; composition?: unknown } }>(
  "/api/projects/:id/renders",
  async (req, reply) => {
    const job = await enqueue(req.params.id, { ...req.body, requestedBy: "user" });
    return reply.code(202).send(job);
  },
);

app.get<{ Querystring: { project?: string } }>("/api/jobs", async (req) => listJobs(req.query.project));

app.post<{ Params: { jid: string } }>("/api/jobs/:jid/cancel", async (req, reply) => {
  if (!cancelJob(req.params.jid)) return reply.code(404).send({ error: "not_found", message: "no such running job" });
  return { ok: true };
});

// Server-sent events: the full job list first, then one event per job change.
app.get("/api/jobs/stream", async (req, reply) => {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const off = subscribeJobs((e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  req.raw.on("close", () => {
    clearInterval(ping);
    off();
  });
});

// Requests for the open studio tabs (show a project at a moment), sent by MCP clients.
app.get("/api/events", async (req, reply) => {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const off = addViewer((e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  req.raw.on("close", () => {
    clearInterval(ping);
    off();
  });
});

// ---------- MCP ----------

// What the settings show for connecting Claude Code or Claude Desktop. The stdio bridge
// only helps when the studio runs on this computer, not in a container.
app.get("/api/connect", async () => ({
  bridge: inContainer() ? null : path.join(STUDIO_HOME, "server", "mcp-stdio.mjs"),
}));
// Stateless Streamable HTTP: POST only; there are no sessions to resume or close.
app.post("/mcp", { bodyLimit: 300 * 1024 * 1024 }, async (req, reply) => {
  reply.hijack();
  await handleMcp(req.raw, reply.raw, req.body);
});
for (const method of ["GET", "DELETE"] as const) {
  app.route({
    method,
    url: "/mcp",
    handler: async (_req, reply) =>
      reply.code(405).header("allow", "POST").send({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }),
  });
}

// ---------- exports ----------

app.get<{ Params: { id: string } }>("/api/projects/:id/exports", async (req) => listExports(await requireEntry(req.params.id)));

app.post<{ Params: { id: string }; Body: { preset?: unknown; renderId?: unknown } }>(
  "/api/projects/:id/exports",
  async (req, reply) => {
    const job = await enqueueExport(req.params.id, { ...req.body, requestedBy: "user" });
    return reply.code(202).send(job);
  },
);

app.get<{ Params: { id: string }; Querystring: { render?: string } }>("/api/projects/:id/loudness", async (req, reply) => {
  const entry = await requireEntry(req.params.id);
  const render = await findRender(entry, req.query.render);
  if (!render) return reply.code(404).send({ error: "no_render", message: "project has no render" });
  return loudness(render.absPath);
});

// ---------- version history ----------

app.get<{ Params: { id: string } }>("/api/projects/:id/versions", async (req) => {
  const entry = await requireEntry(req.params.id);
  const [d, origins, exportsList, edits] = await Promise.all([
    detail(entry.id),
    renderOrigins(entry.id),
    listExports(entry),
    readEdits(entry.id),
  ]);
  return d.renders.map((r): VersionInfo => {
    const o = origins.get(r.id);
    return {
      renderId: r.id,
      prompt: o?.text ?? null,
      promptAt: o?.at ?? null,
      edits: o?.edits ?? 0,
      marksOn: edits.items.filter((e) => e.renderId === r.id).length,
      doneRefs: edits.items.filter((e) => e.status === "done" && e.doneIn === r.id).map((e) => e.ref),
      exports: exportsList.filter((x) => x.renderId === r.id),
    };
  });
});

// ---------- uploads ----------

// The raw file is the body; its name comes in the query. It lands in the engine's asset folder.
app.addContentTypeParser("application/octet-stream", (_req, payload, done) => done(null, payload));

const UPLOAD_LIMIT = 2 * 1024 ** 3;

app.post<{ Params: { id: string }; Querystring: { name?: string } }>(
  "/api/projects/:id/assets",
  { bodyLimit: UPLOAD_LIMIT },
  async (req, reply) => {
    const entry = await requireEntry(req.params.id);
    const name = safeFileName(req.query.name ?? "");
    if (!name) return reply.code(400).send({ error: "bad_request", message: "a file name is required" });
    const dir = path.join(entry.path, adapterFor(entry).assetDir);
    await fs.mkdir(dir, { recursive: true });
    const target = await freeFileName(dir, name);
    const tmp = `${target}.part`;
    try {
      await pipeline(req.body as NodeJS.ReadableStream, createWriteStream(tmp));
      await fs.rename(tmp, target);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
    const st = await fs.stat(target);
    const rel = toPosix(path.relative(entry.path, target));
    return reply.code(201).send({ path: rel, sizeBytes: st.size });
  },
);

// ---------- agent chat ----------

app.get<{ Params: { id: string } }>("/api/projects/:id/chat", async (req) => {
  await requireEntry(req.params.id);
  return chatState(req.params.id);
});

// Server-sent events: one "state" event, then items, text deltas and running flags.
app.get<{ Params: { id: string } }>("/api/projects/:id/chat/stream", async (req, reply) => {
  await requireEntry(req.params.id);
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  const off = await subscribe(req.params.id, (e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  req.raw.on("close", () => {
    clearInterval(ping);
    off();
  });
});

app.post<{ Params: { id: string }; Body: { text?: string; brief?: string; lang?: string; editRefs?: unknown } }>(
  "/api/projects/:id/chat",
  async (req, reply) => {
    const text = (req.body?.text ?? "").trim();
    const brief = req.body?.brief?.trim() || undefined;
    if (!text && !brief) return reply.code(400).send({ error: "text_required", message: "text is required" });
    const refs = Array.isArray(req.body?.editRefs)
      ? req.body.editRefs.filter((r): r is number => Number.isInteger(r) && (r as number) > 0)
      : [];
    await send(req.params.id, text, brief, req.body?.lang === "tr" ? "tr" : "en", refs);
    return reply.code(202).send({ ok: true });
  },
);

app.post<{ Params: { id: string }; Body: { id?: string; decision?: string } }>(
  "/api/projects/:id/chat/permission",
  async (req, reply) => {
    const d = req.body?.decision;
    if (!req.body?.id || (d !== "once" && d !== "always" && d !== "deny")) {
      return reply.code(400).send({ error: "bad_request", message: "id and decision (once, always, deny) are required" });
    }
    if (!(await answerPermission(req.params.id, req.body.id, d))) {
      return reply.code(404).send({ error: "not_found", message: "no pending request with that id" });
    }
    return { ok: true };
  },
);

app.post<{ Params: { id: string } }>("/api/projects/:id/chat/stop", async (req) => ({ stopped: await stop(req.params.id) }));

app.post<{ Params: { id: string } }>("/api/projects/:id/chat/reset", async (req) => {
  await requireEntry(req.params.id);
  return reset(req.params.id);
});

app.get<{ Params: { id: string } }>("/api/projects/:id/snapshots", async (req) => {
  await requireEntry(req.params.id);
  return listSnapshots(req.params.id);
});

app.post<{ Params: { id: string; sid: string } }>("/api/projects/:id/snapshots/:sid/restore", async (req) => {
  const entry = await requireEntry(req.params.id);
  if (isRunning(req.params.id)) throw new AgentBusy("stop the agent before restoring");
  return restoreSnapshot(req.params.id, entry.path, req.params.sid);
});

// ---------- settings ----------

app.get("/api/settings", async () => settingsView());

app.post<{ Body: ProviderInput }>("/api/settings/providers", async (req) => {
  const v = await upsertProvider(null, req.body);
  await broadcastState();
  return v;
});

app.put<{ Params: { pid: string }; Body: ProviderInput }>("/api/settings/providers/:pid", async (req) => {
  const v = await upsertProvider(req.params.pid, req.body);
  await broadcastState();
  return v;
});

app.delete<{ Params: { pid: string } }>("/api/settings/providers/:pid", async (req) => {
  const v = await deleteProvider(req.params.pid);
  await broadcastState();
  return v;
});

app.put<{ Body: { id?: string } }>("/api/settings/active", async (req) => {
  const v = await setActiveProvider(req.body?.id ?? "");
  await broadcastState();
  return v;
});

app.post<{ Params: { pid: string } }>("/api/settings/providers/:pid/test", async (req) => testProvider(req.params.pid));

// The built UI (npm run build), when present. In development Vite serves it instead.
if (await isFile(path.join(WEB_DIST, "index.html"))) {
  await app.register(fastifyStatic, { root: WEB_DIST, prefix: "/", decorateReply: false, wildcard: false });
}

await app.listen({ port: PORT, host: HOST });
console.log(`Video Studio is running at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);

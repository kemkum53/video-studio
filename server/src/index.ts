import path from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { DATA_DIR, HOST, PORT } from "./config.js";
import { isFile, isInside } from "./fsutil.js";
import { frame, peaks, probe } from "./media.js";
import { detail, findRender, NotFound, requireEntry, summary, timeline } from "./projects.js";
import { ImportError, importProject, listEntries } from "./registry.js";
import { InvalidEdits, readEdits, writeEdits } from "./edits.js";
import {
  AgentBusy,
  AgentNotConfigured,
  broadcastState,
  chatState,
  isRunning,
  reset,
  send,
  stop,
  subscribe,
  testProvider,
} from "./agent.js";
import { deleteProvider, InvalidSettings, setActiveProvider, settingsView, upsertProvider } from "./settings.js";
import type { ProviderInput } from "../../shared/contract.js";
import { listSnapshots, restoreSnapshot, SnapshotNotFound } from "./snapshots.js";

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

// Used only for reply.sendFile(file, root); nothing is served from DATA_DIR directly.
await app.register(fastifyStatic, { root: DATA_DIR, serve: false });

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof NotFound) return reply.code(404).send({ error: "not_found", message: err.message });
  if (err instanceof ImportError) return reply.code(400).send({ error: err.code, message: err.message });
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

app.post<{ Body: { path?: string } }>("/api/projects/import", async (req, reply) => {
  const dir = req.body?.path?.trim();
  if (!dir) return reply.code(400).send({ error: "path_required", message: "path is required" });
  const { entry, created } = await importProject(dir);
  return reply.code(created ? 201 : 200).send({ created, project: await summary(entry) });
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

app.post<{ Params: { id: string }; Body: { text?: string; brief?: string } }>(
  "/api/projects/:id/chat",
  async (req, reply) => {
    const text = (req.body?.text ?? "").trim();
    const brief = req.body?.brief?.trim() || undefined;
    if (!text && !brief) return reply.code(400).send({ error: "text_required", message: "text is required" });
    await send(req.params.id, text, brief);
    return reply.code(202).send({ ok: true });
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

await app.listen({ port: PORT, host: HOST });

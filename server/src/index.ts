import path from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { DATA_DIR, HOST, PORT } from "./config.js";
import { isFile, isInside } from "./fsutil.js";
import { frame, peaks, probe } from "./media.js";
import { detail, findRender, NotFound, requireEntry, summary, timeline } from "./projects.js";
import { ImportError, importProject, listEntries } from "./registry.js";
import { InvalidEdits, readEdits, writeEdits } from "./edits.js";

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

// Used only for reply.sendFile(file, root); nothing is served from DATA_DIR directly.
await app.register(fastifyStatic, { root: DATA_DIR, serve: false });

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof NotFound) return reply.code(404).send({ error: "not_found", message: err.message });
  if (err instanceof ImportError) return reply.code(400).send({ error: err.code, message: err.message });
  if (err instanceof InvalidEdits) return reply.code(400).send({ error: "invalid_edits", message: err.message });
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

await app.listen({ port: PORT, host: HOST });

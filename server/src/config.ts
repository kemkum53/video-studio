import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const STUDIO_HOME = process.env.STUDIO_HOME ?? path.resolve(here, "..", "..");

// Studio data (marks, chats, settings, caches). Tests point it at a temporary folder.
export const DATA_DIR = process.env.STUDIO_DATA_DIR ?? path.join(STUDIO_HOME, "data");
export const CACHE_DIR = path.join(DATA_DIR, "cache");
export const OVERRIDES_DIR = path.join(DATA_DIR, "overrides");
export const REGISTRY_FILE = path.join(DATA_DIR, "registry.json");
export const SNAPSHOTS_DIR = path.join(DATA_DIR, "snapshots");

// Projects created or copied in by the studio; each subfolder is one project.
export const PROJECTS_DIR = process.env.STUDIO_PROJECTS_DIR ?? path.join(STUDIO_HOME, "projects");
export const TEMPLATES_DIR = path.join(STUDIO_HOME, "templates");
export const WEB_DIST = path.join(STUDIO_HOME, "web", "dist");

// Engine CLI versions the studio was tested with; projects pin their own in package.json.
export const HYPERFRAMES_VERSION = "0.8.153";

export const PORT = Number(process.env.STUDIO_PORT ?? 8420);
export const HOST = process.env.STUDIO_HOST ?? "127.0.0.1";

export const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
export const FFPROBE = process.env.FFPROBE ?? "ffprobe";

// How many ffmpeg/ffprobe processes may run at once.
export const MEDIA_CONCURRENCY = Number(process.env.STUDIO_MEDIA_CONCURRENCY ?? 4);

// Upper bound of agent steps in one chat turn.
export const AGENT_MAX_TURNS = Number(process.env.STUDIO_AGENT_MAX_TURNS ?? 200);

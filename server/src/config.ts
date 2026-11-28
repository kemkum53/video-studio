import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const STUDIO_HOME = process.env.STUDIO_HOME ?? path.resolve(here, "..", "..");

export const DATA_DIR = path.join(STUDIO_HOME, "data");
export const CACHE_DIR = path.join(DATA_DIR, "cache");
export const OVERRIDES_DIR = path.join(DATA_DIR, "overrides");
export const REGISTRY_FILE = path.join(DATA_DIR, "registry.json");
export const SNAPSHOTS_DIR = path.join(DATA_DIR, "snapshots");

export const PORT = Number(process.env.STUDIO_PORT ?? 8420);
export const HOST = process.env.STUDIO_HOST ?? "127.0.0.1";

export const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
export const FFPROBE = process.env.FFPROBE ?? "ffprobe";

// How many ffmpeg/ffprobe processes may run at once.
export const MEDIA_CONCURRENCY = Number(process.env.STUDIO_MEDIA_CONCURRENCY ?? 4);

// Upper bound of agent steps in one chat turn.
export const AGENT_MAX_TURNS = Number(process.env.STUDIO_AGENT_MAX_TURNS ?? 200);

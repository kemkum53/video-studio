// Startup checks with plain messages, so a missing tool is reported before the first request
// fails in an obscure way.
import { spawnSync } from "node:child_process";
import { FFMPEG, FFPROBE } from "./config.js";

const MIN_NODE = [22, 12];

function nodeOk(): boolean {
  const [major, minor] = process.versions.node.split(".").map(Number);
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
}

function toolOk(cmd: string): boolean {
  const res = spawnSync(cmd, ["-version"], { windowsHide: true, stdio: "ignore" });
  return res.status === 0;
}

// Returns the problems found; an empty list means the studio can start.
export function preflight(): string[] {
  const problems: string[] = [];
  if (!nodeOk()) {
    problems.push(`Node.js ${MIN_NODE.join(".")} or newer is required (this is ${process.versions.node}).`);
  }
  for (const [name, cmd, env] of [
    ["ffmpeg", FFMPEG, "FFMPEG"],
    ["ffprobe", FFPROBE, "FFPROBE"],
  ] as const) {
    if (!toolOk(cmd)) {
      problems.push(
        `${name} was not found (tried "${cmd}"). Install ffmpeg (https://ffmpeg.org/download.html) ` +
          `or set ${env} to its full path.`,
      );
    }
  }
  return problems;
}

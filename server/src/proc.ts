// Child process runner for engine CLIs (npx, npm). Streams output line by line and
// keeps the tail for error messages.
import { spawn } from "node:child_process";

export interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
  onLine?: (line: string, stream: "stdout" | "stderr") => void;
}

export interface RunResult {
  code: number | null;
  tail: string; // last lines of combined output
}

const TAIL_LINES = 40;

// On Windows npx/npm are .cmd shims, which Node only starts through a shell.
// Arguments are quoted for cmd.exe so paths with spaces survive.
function quoteForCmd(arg: string): string {
  return /[\s"&|<>^%(),;]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

// ANSI colour codes and carriage-return progress redraws.
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

export function run(cmd: string, args: string[], opts: RunOptions): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const win = process.platform === "win32";
    const child = win
      ? spawn([cmd, ...args].map(quoteForCmd).join(" "), {
          cwd: opts.cwd,
          env: opts.env,
          shell: true,
          windowsHide: true,
        })
      : spawn(cmd, args, { cwd: opts.cwd, env: opts.env });

    const tail: string[] = [];
    const feed = (stream: "stdout" | "stderr") => {
      let buf = "";
      return (chunk: Buffer) => {
        buf += chunk.toString("utf8");
        const parts = buf.split(/\r\n|\n|\r/);
        buf = parts.pop() ?? "";
        for (const raw of parts) {
          const line = raw.replace(ANSI, "").trimEnd();
          if (!line) continue;
          tail.push(line);
          if (tail.length > TAIL_LINES) tail.shift();
          opts.onLine?.(line, stream);
        }
      };
    };
    child.stdout?.on("data", feed("stdout"));
    child.stderr?.on("data", feed("stderr"));

    const kill = () => {
      if (win && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      else child.kill("SIGTERM");
    };
    const timer = opts.timeoutMs ? setTimeout(kill, opts.timeoutMs) : null;
    opts.signal?.addEventListener("abort", kill, { once: true });

    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", kill);
      resolve({ code, tail: tail.join("\n") });
    });
  });
}

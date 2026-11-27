import { hyperframes } from "./hyperframes.js";
import { remotion } from "./remotion.js";
import type { EngineAdapter } from "./types.js";

// Detection order matters: the first adapter that recognises a folder wins.
export const ENGINES: EngineAdapter[] = [hyperframes, remotion];

export function engineById(id: string): EngineAdapter | undefined {
  return ENGINES.find((e) => e.id === id);
}

export async function detectEngine(projectDir: string): Promise<EngineAdapter | null> {
  for (const e of ENGINES) {
    if (await e.detect(projectDir)) return e;
  }
  return null;
}

import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { State } from "./types.js";

const LOCK_WAIT_MS = 10_000;
const LOCK_STALE_MS = 30_000;

/**
 * The plugin (inside the Gateway) and the scheduled check (a separate process)
 * share this directory, so it cannot depend on the plugin runtime.
 */
export function dataDir(): string {
  return process.env.RASTREIO_CORREIOS_DIR ?? join(homedir(), ".openclaw", "rastreio-correios");
}

function statePath(): string {
  return join(dataDir(), "state.json");
}

export async function readState(): Promise<State> {
  try {
    const parsed = JSON.parse(await readFile(statePath(), "utf8")) as State;
    return { version: 1, trackings: parsed.trackings ?? [] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, trackings: [] };
    throw error;
  }
}

async function writeState(state: State): Promise<void> {
  const tmp = `${statePath()}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, statePath());
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function acquireLock(path: string): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const handle = await open(path, "wx");
      await handle.close();
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const age = await stat(path).then((s) => Date.now() - s.mtimeMs, () => 0);
    if (age > LOCK_STALE_MS) {
      await rm(path, { force: true });
      continue;
    }
    if (Date.now() > deadline) throw new Error("Não consegui o lock do estado de rastreio.");
    await sleep(50);
  }
}

/** Reads the state, lets `mutate` change it in place, and writes it back under a lock. */
export async function updateState<T>(mutate: (state: State) => T): Promise<T> {
  await mkdir(dataDir(), { recursive: true, mode: 0o700 });
  const lock = join(dataDir(), "state.lock");
  await acquireLock(lock);
  try {
    const state = await readState();
    const result = mutate(state);
    await writeState(state);
    return result;
  } finally {
    await rm(lock, { force: true });
  }
}

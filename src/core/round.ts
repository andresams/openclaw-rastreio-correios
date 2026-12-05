import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "./store.js";
import { checkTrackings, type CheckOutcome } from "./tracker.js";
import type { Fetcher } from "./types.js";

// Fetch failures never reach the chat before the 6-hour warning, so check.log
// in the data directory is where they show up: one line per round.

const LOG_MAX_BYTES = 200_000;

async function log(line: string): Promise<void> {
  try {
    await mkdir(dataDir(), { recursive: true, mode: 0o700 });
    const path = join(dataDir(), "check.log");
    const size = await stat(path).then((s) => s.size, () => 0);
    if (size > LOG_MAX_BYTES) await rename(path, `${path}.1`);
    await appendFile(path, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
  } catch {
    // the log must never break the check
  }
}

/** Runs one round of checks (every active code, or only `codes`) and logs it. */
export async function runRound(options: { fetcher: Fetcher; codes?: string[]; now?: Date }): Promise<CheckOutcome> {
  try {
    const outcome = await checkTrackings(options);
    const failures = outcome.results.filter((result) => !result.ok);
    await log(
      `checked=${outcome.results.length} changed=${outcome.results.filter((result) => result.newEvents.length > 0).length}` +
        ` failed=${failures.length}` +
        failures.map((failure) => ` [${failure.code}: ${failure.error}]`).join(""),
    );
    return outcome;
  } catch (error) {
    await log(`error ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    throw error;
  }
}

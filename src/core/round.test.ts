import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runRound } from "./round.js";
import { addTracking } from "./tracker.js";
import type { Fetcher, TrackingEvent } from "./types.js";

const CODE = "AA123456785BR";
const posted: TrackingEvent = { status: "Objeto postado", date: "16/11/2026", time: "12:59", location: "País - /" };
const inTransit: TrackingEvent = { status: "Objeto em trânsito", date: "02/12/2026", time: "14:46" };

const answering =
  (...events: TrackingEvent[]): Fetcher =>
  async (codes) =>
    new Map(codes.map((code) => [code, { ok: true as const, events }]));
const failing: Fetcher = async (codes) =>
  new Map(codes.map((code) => [code, { ok: false as const, error: "a página de rastreio não carregou a tempo" }]));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rastreio-test-"));
  process.env.RASTREIO_CORREIOS_DIR = dir;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.RASTREIO_CORREIOS_DIR;
});

const logLines = () => readFileSync(join(dir, "check.log"), "utf8").trim().split("\n");

describe("runRound", () => {
  it("returns the notifications and logs the round", async () => {
    await addTracking(CODE, "Livro", answering(posted));
    const outcome = await runRound({ fetcher: answering(inTransit, posted) });
    expect(outcome.notifications).toHaveLength(1);
    expect(outcome.notifications[0]).toContain("Objeto em trânsito");
    expect(logLines().at(-1)).toMatch(/ checked=1 changed=1 failed=0$/);
  });

  it("logs each failed code", async () => {
    await addTracking(CODE, "Livro", answering(posted));
    const outcome = await runRound({ fetcher: failing });
    expect(outcome.notifications).toEqual([]);
    expect(logLines().at(-1)).toMatch(/ failed=1 \[AA123456785BR: a página de rastreio não carregou a tempo\]$/);
  });

  it("logs an error and rethrows it", async () => {
    writeFileSync(join(dir, "state.json"), "{ not json");
    await expect(runRound({ fetcher: failing })).rejects.toThrow(SyntaxError);
    expect(readFileSync(join(dir, "check.log"), "utf8")).toMatch(/Z error SyntaxError/);
  });
});

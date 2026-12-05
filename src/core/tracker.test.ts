import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readState } from "./store.js";
import { addTracking, checkTrackings, listTrackings, removeTracking } from "./tracker.js";
import type { Fetcher, FetchResult, TrackingEvent } from "./types.js";

const CODE = "AA123456785BR";

const posted: TrackingEvent = { status: "Objeto postado", date: "16/11/2026", time: "12:59", location: "País - /" };
const inTransit: TrackingEvent = {
  status: "Objeto em transferência - por favor aguarde",
  date: "02/12/2026",
  time: "14:46",
  origin: "Curitiba / PR",
  destination: "Sao Paulo / SP",
};
const failedAttempt: TrackingEvent = {
  status: "Objeto não entregue - carteiro não atendido",
  date: "04/12/2026",
  time: "11:00",
  location: "Sao Paulo / SP",
};
const delivered: TrackingEvent = {
  status: "Objeto entregue ao destinatário",
  date: "05/12/2026",
  time: "10:30",
  location: "Sao Paulo / SP",
};

/** A fetcher that answers every code with `result` and counts its calls. */
function fetcherOf(result: FetchResult): Fetcher & { calls: string[][] } {
  const calls: string[][] = [];
  const fetcher = async (codes: string[]) => {
    calls.push(codes);
    return new Map(codes.map((code) => [code, result]));
  };
  return Object.assign(fetcher, { calls });
}
const ok = (...events: TrackingEvent[]) => fetcherOf({ ok: true, events });
const failing = fetcherOf({ ok: false, error: "o desafio do Cloudflare não foi resolvido a tempo" });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rastreio-test-"));
  process.env.RASTREIO_CORREIOS_DIR = dir;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.RASTREIO_CORREIOS_DIR;
});

describe("addTracking", () => {
  it("stores the code with its name and the status fetched right away", async () => {
    const added = await addTracking("aa123456785br", "Cremes da Espanha", ok(inTransit, posted));
    expect(added).toMatchObject({
      result: "added",
      code: CODE,
      name: "Cremes da Espanha",
      latest: inTransit,
      eventsKnown: 2,
      delivered: false,
    });
    expect(added.fetchError).toBeUndefined();
  });

  it("keeps the code when the first fetch fails", async () => {
    const added = await addTracking(CODE, undefined, failing);
    expect(added).toMatchObject({ result: "added", eventsKnown: 0, fetchError: expect.stringContaining("Cloudflare") });
    expect(await listTrackings()).toHaveLength(1);
  });

  it("renames a code that is already tracked instead of duplicating it", async () => {
    await addTracking(CODE, "Cremes", ok(posted));
    const again = await addTracking(CODE, "Cremes da Espanha", ok(posted));
    expect(again).toMatchObject({ result: "already_tracked", name: "Cremes da Espanha" });
    expect(await listTrackings()).toHaveLength(1);
  });

  it("rejects an invalid code before touching the site", async () => {
    const fetcher = ok(posted);
    await expect(addTracking("123", undefined, fetcher)).rejects.toThrow(/código de rastreio/);
    expect(fetcher.calls).toHaveLength(0);
  });
});

describe("checkTrackings", () => {
  it("stays silent when nothing changed", async () => {
    await addTracking(CODE, "Cremes", ok(posted));
    const outcome = await checkTrackings({ fetcher: ok(posted) });
    expect(outcome.notifications).toEqual([]);
    expect(outcome.results).toMatchObject([{ code: CODE, ok: true, newEvents: [] }]);
  });

  it("notifies once when a new event appears", async () => {
    await addTracking(CODE, "Cremes da Espanha", ok(posted));
    const first = await checkTrackings({ fetcher: ok(inTransit, posted) });
    expect(first.notifications).toEqual([
      [
        "✈️**CORREIOS — Cremes da Espanha**",
        "- 02/12/2026 14:46",
        "- Objeto em transferência - por favor aguarde",
        "",
        "https://www.linkcorreios.com.br/?id=AA123456785BR",
      ].join("\n"),
    ]);

    const second = await checkTrackings({ fetcher: ok(inTransit, posted) });
    expect(second.notifications).toEqual([]);
  });

  it("archives on delivery and stops fetching that code", async () => {
    await addTracking(CODE, "Cremes", ok(posted));
    const outcome = await checkTrackings({ fetcher: ok(delivered, posted) });
    expect(outcome.notifications[0]).toMatch(/^✅[\s\S]*Parei de acompanhar/);
    expect(await listTrackings()).toEqual([]);
    expect(await listTrackings(true)).toMatchObject([{ code: CODE, archivedAt: expect.any(String) }]);

    const later = ok(delivered, posted);
    expect(await checkTrackings({ fetcher: later })).toEqual({ results: [], notifications: [] });
    expect(later.calls).toHaveLength(0);
  });

  it("keeps tracking after a failed delivery attempt", async () => {
    await addTracking(CODE, "Cremes", ok(posted));
    const outcome = await checkTrackings({ fetcher: ok(failedAttempt, posted) });
    expect(outcome.notifications[0]).not.toContain("✅");
    expect(await listTrackings()).toHaveLength(1);
  });

  it("counts an empty page as a failed fetch once a history exists, and keeps the history", async () => {
    await addTracking(CODE, "Cremes", ok(inTransit, posted));
    const outcome = await checkTrackings({ fetcher: ok() });
    expect(outcome.notifications).toEqual([]);
    expect(outcome.results).toMatchObject([{ ok: false, error: expect.stringContaining("sem eventos") }]);
    expect((await listTrackings())[0]).toMatchObject({ latest: inTransit, eventsKnown: 2, lastError: expect.any(String) });
  });

  it("accepts an empty page for a code that has no events yet", async () => {
    const added = await addTracking(CODE, "Cremes", ok());
    expect(added).toMatchObject({ result: "added", eventsKnown: 0 });
    expect(added.fetchError).toBeUndefined();
    expect((await checkTrackings({ fetcher: ok() })).results).toMatchObject([{ ok: true, newEvents: [] }]);
  });

  it("warns once after six hours of failed fetches and resets on success", async () => {
    await addTracking(CODE, "Cremes", ok(posted));
    const at = (hours: number) => new Date(Date.UTC(2026, 11, 5, hours));

    expect((await checkTrackings({ fetcher: failing, now: at(0) })).notifications).toEqual([]);
    expect((await checkTrackings({ fetcher: failing, now: at(5) })).notifications).toEqual([]);
    const stale = await checkTrackings({ fetcher: failing, now: at(6) });
    expect(stale.notifications).toHaveLength(1);
    expect(stale.notifications[0]).toContain("há 6 horas");
    expect((await checkTrackings({ fetcher: failing, now: at(7) })).notifications).toEqual([]);

    await checkTrackings({ fetcher: ok(posted), now: at(8) });
    const tracking = (await readState()).trackings[0];
    expect(tracking.lastError).toBeUndefined();
    expect(tracking.failingSince).toBeUndefined();
    expect(tracking.staleNotifiedAt).toBeUndefined();
  });

  it("limits the check to the requested codes", async () => {
    await addTracking(CODE, "Cremes", ok(posted));
    await addTracking("JT987654321BR", "Outra", ok(posted));
    const fetcher = ok(posted);
    await checkTrackings({ fetcher, codes: [CODE] });
    expect(fetcher.calls).toEqual([[CODE]]);
  });
});

describe("removeTracking", () => {
  it("removes a tracked code and reports an unknown one", async () => {
    await addTracking(CODE, "Cremes", ok(posted));
    expect(await removeTracking(CODE)).toMatchObject({ code: CODE, name: "Cremes" });
    expect(await listTrackings(true)).toEqual([]);
    await expect(removeTracking(CODE)).rejects.toThrow(/não está na lista/);
  });
});

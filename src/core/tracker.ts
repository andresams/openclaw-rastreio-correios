import { isDelivered, newEvents, normalizeCode } from "./events.js";
import { formatStale, formatUpdate } from "./messages.js";
import { readState, updateState } from "./store.js";
import type { Fetcher, FetchResult, Tracking, TrackingEvent } from "./types.js";

const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

export interface CodeOutcome {
  code: string;
  name?: string;
  ok: boolean;
  newEvents: TrackingEvent[];
  latest?: TrackingEvent;
  delivered: boolean;
  error?: string;
}

export interface CheckOutcome {
  results: CodeOutcome[];
  /** Messages to send to the user; empty when nothing changed. */
  notifications: string[];
}

export interface TrackingSummary {
  code: string;
  name?: string;
  latest?: TrackingEvent;
  eventsKnown: number;
  addedAt: string;
  lastCheckedAt?: string;
  lastError?: string;
  archivedAt?: string;
}

function summarize(tracking: Tracking): TrackingSummary {
  return {
    code: tracking.code,
    name: tracking.name,
    latest: tracking.events[0],
    eventsKnown: tracking.events.length,
    addedAt: tracking.addedAt,
    lastCheckedAt: tracking.lastCheckedAt,
    lastError: tracking.lastError?.message,
    archivedAt: tracking.archivedAt,
  };
}

/**
 * A page without events after a populated one means the site or its markup
 * changed, not a rollback: the history stays and the fetch counts as failed.
 */
function usableEvents(result: FetchResult, tracking: Tracking): { events: TrackingEvent[] } | { error: string } {
  if (!result.ok) return { error: result.error };
  if (result.events.length === 0 && tracking.events.length > 0) {
    return { error: "a página de rastreio veio sem eventos" };
  }
  return { events: result.events };
}

/**
 * Fetches every active tracking (or only `codes`), stores what changed and
 * archives delivered ones. The fetch runs outside the state lock, so codes
 * added or removed meanwhile are respected when the results are applied.
 */
export async function checkTrackings(options: {
  fetcher: Fetcher;
  codes?: string[];
  now?: Date;
}): Promise<CheckOutcome> {
  const now = options.now ?? new Date();
  const state = await readState();
  const targets = state.trackings
    .filter((tracking) => !tracking.archivedAt)
    .filter((tracking) => !options.codes || options.codes.includes(tracking.code))
    .map((tracking) => tracking.code);
  if (targets.length === 0) return { results: [], notifications: [] };

  const fetched = await options.fetcher(targets);

  return updateState((current) => {
    const outcome: CheckOutcome = { results: [], notifications: [] };
    for (const code of targets) {
      const tracking = current.trackings.find((item) => item.code === code);
      const result = fetched.get(code);
      if (!tracking || tracking.archivedAt || !result) continue;

      const usable = usableEvents(result, tracking);
      if ("error" in usable) {
        const { error } = usable;
        tracking.lastError = { at: now.toISOString(), message: error };
        tracking.failingSince ??= now.toISOString();
        const failingFor = now.getTime() - Date.parse(tracking.failingSince);
        if (failingFor >= STALE_AFTER_MS && !tracking.staleNotifiedAt) {
          tracking.staleNotifiedAt = now.toISOString();
          outcome.notifications.push(formatStale(tracking, Math.floor(failingFor / 3_600_000), error));
        }
        outcome.results.push({
          code,
          name: tracking.name,
          ok: false,
          newEvents: [],
          latest: tracking.events[0],
          delivered: false,
          error,
        });
        continue;
      }

      const fresh = newEvents(tracking.events, usable.events);
      tracking.events = usable.events;
      tracking.lastCheckedAt = now.toISOString();
      delete tracking.lastError;
      delete tracking.failingSince;
      delete tracking.staleNotifiedAt;
      const delivered = isDelivered(tracking.events[0]);
      if (fresh.length > 0) {
        tracking.lastChangedAt = now.toISOString();
        outcome.notifications.push(formatUpdate(tracking, fresh[0], delivered));
      }
      if (delivered) tracking.archivedAt = now.toISOString();
      outcome.results.push({
        code,
        name: tracking.name,
        ok: true,
        newEvents: fresh,
        latest: tracking.events[0],
        delivered,
      });
    }
    return outcome;
  });
}

export interface AddOutcome extends TrackingSummary {
  result: "added" | "already_tracked" | "archived";
  delivered: boolean;
  fetchError?: string;
}

/** Adds a code (or renames one already tracked) and fetches its current status right away. */
export async function addTracking(
  rawCode: string,
  name: string | undefined,
  fetcher: Fetcher,
  now: Date = new Date(),
): Promise<AddOutcome> {
  const code = normalizeCode(rawCode);
  const label = name?.trim() || undefined;
  const result = await updateState((state): AddOutcome["result"] => {
    const existing = state.trackings.find((item) => item.code === code);
    if (existing) {
      if (label) existing.name = label;
      return existing.archivedAt ? "archived" : "already_tracked";
    }
    state.trackings.push({ code, name: label, addedAt: now.toISOString(), events: [] });
    return "added";
  });

  const check = result === "archived" ? undefined : (await checkTrackings({ fetcher, codes: [code], now })).results[0];
  const stored = (await readState()).trackings.find((item) => item.code === code);
  if (!stored) throw new Error(`O código ${code} foi removido durante a consulta.`);
  return {
    ...summarize(stored),
    result,
    delivered: isDelivered(stored.events[0]),
    fetchError: check && !check.ok ? check.error : undefined,
  };
}

export async function removeTracking(rawCode: string): Promise<TrackingSummary> {
  const code = normalizeCode(rawCode);
  return updateState((state) => {
    const index = state.trackings.findIndex((item) => item.code === code);
    if (index === -1) throw new Error(`O código ${code} não está na lista de acompanhamento.`);
    const [removed] = state.trackings.splice(index, 1);
    return summarize(removed);
  });
}

export async function listTrackings(includeArchived = false): Promise<TrackingSummary[]> {
  const state = await readState();
  return state.trackings.filter((tracking) => includeArchived || !tracking.archivedAt).map(summarize);
}

export interface TrackingEvent {
  status: string;
  /** dd/mm/aaaa, exactly as the page shows it. */
  date: string;
  /** hh:mm */
  time: string;
  location?: string;
  origin?: string;
  destination?: string;
}

export interface Tracking {
  code: string;
  name?: string;
  addedAt: string;
  /** Newest first, as the page lists them. */
  events: TrackingEvent[];
  /** Last successful fetch. */
  lastCheckedAt?: string;
  lastChangedAt?: string;
  lastError?: { at: string; message: string };
  /** Start of the current run of failed fetches. */
  failingSince?: string;
  staleNotifiedAt?: string;
  archivedAt?: string;
}

export interface State {
  version: 1;
  trackings: Tracking[];
}

export type FetchResult = { ok: true; events: TrackingEvent[] } | { ok: false; error: string };

export type Fetcher = (codes: string[]) => Promise<Map<string, FetchResult>>;

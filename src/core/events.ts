import type { TrackingEvent } from "./types.js";

const CODE_PATTERN = /^[A-Z]{2}\d{9}[A-Z]{2}$/;
const TRACKING_URL = "https://www.linkcorreios.com.br/?id=";

/** Returns the code in canonical form, or throws with a message meant for the user. */
export function normalizeCode(raw: string): string {
  const code = raw.replace(/[\s.-]/g, "").toUpperCase();
  if (!CODE_PATTERN.test(code)) {
    throw new Error(
      `"${raw}" não parece um código de rastreio dos Correios (esperado: 2 letras, 9 dígitos, 2 letras, como AA123456785BR).`,
    );
  }
  return code;
}

/** The linkcorreios page of a canonical code. */
export function trackingUrl(code: string): string {
  return TRACKING_URL + code;
}

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Parses the `li` texts of one `ul.linha_status`. */
export function parseEventLines(lines: string[]): TrackingEvent | undefined {
  const event: TrackingEvent = { status: "", date: "", time: "" };
  for (const raw of lines) {
    const line = clean(raw);
    const when = /^Data\s*:\s*(\d{2}\/\d{2}\/\d{4})\s*\|\s*Hora\s*:\s*(\d{2}:\d{2})/i.exec(line);
    if (when) {
      event.date = when[1];
      event.time = when[2];
      continue;
    }
    const field = /^(Status|Local|Origem|Destino)\s*:\s*(.+)$/i.exec(line);
    if (!field) continue;
    const value = clean(field[2]);
    switch (field[1].toLowerCase()) {
      case "status":
        event.status = value;
        break;
      case "local":
        event.location = value;
        break;
      case "origem":
        event.origin = value;
        break;
      case "destino":
        event.destination = value;
        break;
    }
  }
  return event.status ? event : undefined;
}

export function eventKey(event: TrackingEvent): string {
  return [event.date, event.time, event.status, event.location, event.origin, event.destination]
    .map((part) => part ?? "")
    .join("|");
}

/** Parses every `ul.linha_status` of a page, dropping repeats such as the "último status" card. */
export function parseEvents(items: string[][]): TrackingEvent[] {
  const seen = new Set<string>();
  const events: TrackingEvent[] = [];
  for (const lines of items) {
    const event = parseEventLines(lines);
    if (!event) continue;
    const key = eventKey(event);
    if (seen.has(key)) continue;
    seen.add(key);
    events.push(event);
  }
  return events;
}

/**
 * True only for a completed delivery. Failed attempts read "Objeto não entregue - ...",
 * so the status has to start with "Objeto entregue".
 */
export function isDelivered(event: TrackingEvent | undefined): boolean {
  if (!event) return false;
  const status = event.status
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  return status.startsWith("objeto entregue");
}

/** Events present in `fetched` that `stored` does not have, newest first. */
export function newEvents(stored: TrackingEvent[], fetched: TrackingEvent[]): TrackingEvent[] {
  const known = new Set(stored.map(eventKey));
  return fetched.filter((event) => !known.has(eventKey(event)));
}

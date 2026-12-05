import { trackingUrl } from "./events.js";
import { TEMPLATES } from "./templates.js";
import type { Tracking, TrackingEvent } from "./types.js";

type Parcel = Pick<Tracking, "code" | "name">;

export function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, field: string) => {
    const value = values[field];
    if (value === undefined) throw new Error(`O template usa {${field}}, que esta mensagem não tem.`);
    return value;
  });
}

function place(event: TrackingEvent): string {
  if (event.origin || event.destination) {
    return `${event.origin ?? "?"} → ${event.destination ?? "?"}`;
  }
  return event.location ?? "";
}

function parcelFields(tracking: Parcel): Record<string, string> {
  return { name: tracking.name ?? tracking.code, code: tracking.code, url: trackingUrl(tracking.code) };
}

/** The message for a new newest event; earlier new events are left to the linked page. */
export function formatUpdate(tracking: Parcel, latest: TrackingEvent, delivered: boolean): string {
  return renderTemplate(delivered ? TEMPLATES.delivered : TEMPLATES.update, {
    ...parcelFields(tracking),
    date: latest.date,
    time: latest.time,
    status: latest.status,
    place: place(latest),
  });
}

export function formatStale(tracking: Parcel, hours: number, reason: string): string {
  return renderTemplate(TEMPLATES.stale, { ...parcelFields(tracking), hours: String(hours), reason });
}

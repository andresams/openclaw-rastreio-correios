import { describe, expect, it } from "vitest";
import { formatStale, formatUpdate, renderTemplate } from "./messages.js";
import type { TrackingEvent } from "./types.js";

const parcel = { code: "AA123456785BR", name: "Cremes da Espanha" };
const inTransit: TrackingEvent = {
  status: "Objeto em transferência - por favor aguarde",
  date: "02/12/2026",
  time: "14:46",
  origin: "Curitiba / PR",
  destination: "Sao Paulo / SP",
};

describe("renderTemplate", () => {
  it("replaces every field, including repeated ones", () => {
    expect(renderTemplate("{a} e {b}, {a}", { a: "1", b: "2" })).toBe("1 e 2, 1");
  });

  it("fails on a field the message does not provide", () => {
    expect(() => renderTemplate("{nome}", { name: "x" })).toThrow(/\{nome\}/);
  });

  it("does not expand braces that come from the values", () => {
    expect(renderTemplate("{status}", { status: "{url}" })).toBe("{url}");
  });
});

describe("formatUpdate", () => {
  it("renders the update template with the newest event", () => {
    expect(formatUpdate(parcel, inTransit, false)).toBe(
      [
        "✈️**CORREIOS — Cremes da Espanha**",
        "- 02/12/2026 14:46",
        "- Objeto em transferência - por favor aguarde",
        "",
        "https://www.linkcorreios.com.br/?id=AA123456785BR",
      ].join("\n"),
    );
  });

  it("uses the code when the parcel has no name", () => {
    expect(formatUpdate({ code: parcel.code }, inTransit, false)).toMatch(/^✈️\*\*CORREIOS — AA123456785BR\*\*\n/);
  });

  it("renders the delivered template on delivery", () => {
    const message = formatUpdate(parcel, { ...inTransit, status: "Objeto entregue ao destinatário" }, true);
    expect(message).toMatch(/^✅\*\*CORREIOS — Cremes da Espanha\*\*\n/);
    expect(message).toContain("Parei de acompanhar");
    expect(message).not.toMatch(/\{\w+\}/);
  });
});

describe("formatStale", () => {
  it("renders the stale template", () => {
    const message = formatStale(parcel, 6, "o desafio do Cloudflare não foi resolvido a tempo");
    expect(message).toMatch(/^⚠️\*\*CORREIOS — Cremes da Espanha\*\*\n/);
    expect(message).toContain("há 6 horas");
    expect(message).toContain("Motivo: o desafio do Cloudflare não foi resolvido a tempo");
    expect(message).toMatch(/https:\/\/www\.linkcorreios\.com\.br\/\?id=AA123456785BR$/);
  });
});

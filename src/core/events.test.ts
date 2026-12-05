import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isDelivered, newEvents, normalizeCode, parseEvents } from "./events.js";

/** Mirrors the in-page probe: the `li` texts of each history `ul.linha_status`. */
function itemsFromFixture(): string[][] {
  const html = readFileSync(new URL("../../test/fixtures/resultado.html", import.meta.url), "utf8");
  const lists = [...html.matchAll(/<ul class="linha_status([^"]*)"[^>]*>([\s\S]*?)<\/ul>/g)];
  return lists.map(([, , body]) =>
    [...body.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, text]) => text.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()),
  );
}

describe("parseEvents", () => {
  it("reads the real result page, newest first, without the repeated header card", () => {
    const events = parseEvents(itemsFromFixture());
    expect(events).toHaveLength(13);
    expect(events[0]).toEqual({
      status: "Objeto em transferência - por favor aguarde",
      date: "02/12/2026",
      time: "14:46",
      origin: "Unidade de Tratamento - Curitiba / PR",
      destination: "Unidade de Tratamento - Sao Paulo / SP",
    });
    expect(events.at(-1)).toEqual({
      status: "Objeto postado",
      date: "16/11/2026",
      time: "12:59",
      location: "País - /",
    });
  });

  it("skips lists without a status", () => {
    expect(parseEvents([["Data : 01/01/2026 | Hora: 10:00"]])).toEqual([]);
  });
});

describe("isDelivered", () => {
  const event = (status: string) => ({ status, date: "01/01/2026", time: "10:00" });

  it("accepts completed deliveries", () => {
    expect(isDelivered(event("Objeto entregue ao destinatário"))).toBe(true);
    expect(isDelivered(event("OBJETO ENTREGUE AO REMETENTE"))).toBe(true);
  });

  it("rejects failed attempts and deliveries still on the way", () => {
    expect(isDelivered(event("Objeto não entregue - carteiro não atendido"))).toBe(false);
    expect(isDelivered(event("Objeto saiu para entrega ao destinatário"))).toBe(false);
    expect(isDelivered(undefined)).toBe(false);
  });
});

describe("newEvents", () => {
  it("returns only what the stored history lacks", () => {
    const all = parseEvents(itemsFromFixture());
    expect(newEvents(all.slice(2), all)).toEqual(all.slice(0, 2));
    expect(newEvents(all, all)).toEqual([]);
  });
});

describe("normalizeCode", () => {
  it("canonicalizes spacing and case", () => {
    expect(normalizeCode(" aa 123456785 br ")).toBe("AA123456785BR");
  });

  it("rejects anything that is not a Correios code", () => {
    expect(() => normalizeCode("12345")).toThrow(/código de rastreio/);
    expect(() => normalizeCode("AA123456785BR/../x")).toThrow();
  });
});

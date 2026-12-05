/**
 * Templates of the WhatsApp messages. `{field}` is replaced by its value; a
 * field the message does not provide fails the render, and the tests render
 * every template. The channel converts the markdown (`**bold**`).
 *
 * Fields of `update` and `delivered`, about the newest event:
 * - `{name}`: the name given to the parcel, or its code when it has none
 * - `{code}`, `{url}` (the linkcorreios page)
 * - `{date}` (dd/mm/aaaa), `{time}` (hh:mm), `{status}`
 * - `{place}`: `Local`, or `Origem → Destino`
 *
 * Fields of `stale`: `{name}`, `{code}`, `{url}`, `{hours}` and `{reason}`.
 */
export const TEMPLATES = {
  /** A new status. */
  update: `✈️**CORREIOS — {name}**
- {date} {time}
- {status}

{url}`,

  /** A new status that is a completed delivery; the code is archived. */
  delivered: `✅**CORREIOS — {name}**
- {date} {time}
- {status}

Parei de acompanhar este código.

{url}`,

  /** Sent once after 6 hours of failed fetches. */
  stale: `⚠️**CORREIOS — {name}**
- Não consigo consultar este rastreio há {hours} horas
- Motivo: {reason}

Continuo tentando a cada 30 minutos.

{url}`,
};

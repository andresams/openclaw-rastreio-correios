import { Type } from "typebox";
import { defineToolPlugin } from "openclaw/plugin-sdk/tool-plugin";
import { fetchTrackingPages } from "./core/browser.js";
import { normalizeCode } from "./core/events.js";
import { runRound } from "./core/round.js";
import { addTracking, listTrackings, removeTracking } from "./core/tracker.js";

const codeParameter = Type.String({
  description: "Código de rastreio dos Correios, por exemplo AA123456785BR.",
});

export default defineToolPlugin({
  id: "rastreio-correios",
  name: "Rastreio Correios",
  description:
    "Acompanha encomendas dos Correios: guarda os códigos de rastreio, consulta o status e arquiva o que já foi entregue.",
  tools: (tool) => [
    tool({
      name: "rastreio_add",
      label: "Adicionar rastreio",
      description:
        "Adiciona um código de rastreio dos Correios à lista de acompanhamento, com um nome opcional, e já consulta o status atual. " +
        "Use quando a pessoa pedir para acompanhar, rastrear ou adicionar uma encomenda. " +
        "Depois disso uma automação consulta a lista a cada 30 minutos e avisa sozinha quando o status muda; não é preciso agendar nada. " +
        "Chamar de novo com um código já acompanhado apenas atualiza o nome.",
      parameters: Type.Object({
        code: codeParameter,
        name: Type.Optional(
          Type.String({ description: 'Nome que a pessoa deu à encomenda, por exemplo "Cremes da Espanha".' }),
        ),
      }),
      execute: ({ code, name }) => addTracking(code, name, fetchTrackingPages),
    }),
    tool({
      name: "rastreio_remove",
      label: "Remover rastreio",
      description:
        "Remove um código de rastreio da lista de acompanhamento e apaga o histórico guardado. " +
        "Use quando a pessoa pedir para parar de acompanhar uma encomenda. Encomendas entregues são arquivadas sozinhas e não precisam ser removidas.",
      parameters: Type.Object({ code: codeParameter }),
      execute: ({ code }) => removeTracking(code),
    }),
    tool({
      name: "rastreio_list",
      label: "Listar rastreios",
      description:
        "Lista as encomendas em acompanhamento com o último status guardado e a hora da última consulta, sem consultar o site. " +
        "Use para responder como estão as encomendas. Passe includeArchived para incluir as já entregues.",
      parameters: Type.Object({
        includeArchived: Type.Optional(
          Type.Boolean({ description: "Inclui as encomendas já entregues e arquivadas." }),
        ),
      }),
      execute: ({ includeArchived }) => listTrackings(includeArchived),
    }),
    tool({
      name: "rastreio_check",
      label: "Consultar rastreios agora",
      description:
        "Consulta o site agora, sem esperar a próxima rodada automática, e devolve o que mudou em cada encomenda (results) " +
        "e o texto dos avisos de mudança (notifications), que a automação não vai mandar de novo. " +
        "Leva cerca de 15 segundos por código. Use só quando a pessoa pedir uma atualização imediata; para ver o status guardado use rastreio_list. " +
        "Sem code, consulta todas as encomendas em acompanhamento.",
      parameters: Type.Object({ code: Type.Optional(codeParameter) }),
      // Also the scheduled automation's entry point: scripts/automation.js calls
      // it with no code and delivers `notifications`.
      execute: async ({ code }) => {
        const codes = code ? [normalizeCode(code)] : undefined;
        const outcome = await runRound({ fetcher: fetchTrackingPages, codes });
        if (codes && outcome.results.length === 0) {
          throw new Error(`O código ${codes[0]} não está em acompanhamento (ou já foi entregue e arquivado).`);
        }
        return outcome;
      },
    }),
  ],
});

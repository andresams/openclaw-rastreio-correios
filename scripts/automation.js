// Payload da automação "Rastreio Correios" (openclaw automations create --script).
// Roda sem chamar o modelo: a tool do plugin consulta as encomendas e devolve
// os avisos, que a automação entrega no chat. Sem avisos, nada é entregue.
const { notifications } = await rastreio_check({});
return notifications.length > 0 ? { notify: notifications.join("\n\n") } : {};

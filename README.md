# Rastreio Correios para OpenClaw

Plugin do [OpenClaw](https://openclaw.ai) que acompanha encomendas dos Correios. Você manda o código de rastreio no chat, o plugin consulta o [linkcorreios.com.br](https://www.linkcorreios.com.br) a cada 30 minutos e avisa quando o status muda. Quando a encomenda é entregue, o código é arquivado e as consultas param.

> Este projeto não tem relação com os Correios nem com o linkcorreios.

```text
Você:    Acompanhe o código AA123456785BR, é o livro que comprei.
Agente:  Pronto, estou acompanhando "Livro". Último status: Objeto postado.

(horas depois, sem você pedir)

✈️ CORREIOS — Livro
- 04/12/2026 09:12
- Objeto em transferência - por favor aguarde

https://www.linkcorreios.com.br/?id=AA123456785BR
```

## O que vem no plugin

Quatro tools que o agente usa quando você pede:

| Tool | O que faz |
| --- | --- |
| `rastreio_add` | Começa a acompanhar um código, com um nome opcional, e já consulta o status atual. |
| `rastreio_list` | Lista as encomendas com o último status guardado, sem consultar o site. |
| `rastreio_check` | Consulta o site na hora, de um código ou de todos. |
| `rastreio_remove` | Para de acompanhar um código e apaga o histórico dele. |

A checagem a cada 30 minutos é uma automação do OpenClaw com um script de duas linhas ([`scripts/automation.js`](scripts/automation.js)) que chama `rastreio_check` sem passar pelo modelo, então não gasta tokens. A tool devolve o texto dos avisos e a automação entrega no chat que você escolher (WhatsApp, Telegram etc.). Quando nada mudou, nada é entregue.

Os avisos são de três tipos:

- **Novo status**: data, hora e status do evento mais recente, com o link da página de rastreio.
- **Entregue**: o mesmo, mais o aviso de que o código foi arquivado. Conta como entregue o status que começa com "Objeto entregue"; "Objeto não entregue" continua sendo acompanhado.
- **Falha**: depois de 6 horas seguidas sem conseguir consultar um código, sai um único aviso com o motivo. Falhas mais curtas ficam só no log.

O texto de cada aviso está em [`src/core/templates.ts`](src/core/templates.ts).

## Como a consulta funciona

O linkcorreios só mostra o rastreio depois que um desafio [Cloudflare Turnstile](https://www.cloudflare.com/products/turnstile/) roda na página. Por isso o plugin não faz uma requisição HTTP simples: ele abre um Google Chrome comum, carrega a página do código e espera o desafio terminar, como acontece com qualquer visitante. Não há serviço de resolução de captcha envolvido. Depois lê os eventos da página pelo DevTools Protocol.

- O Chrome abre com janela. No Linux sem tela, ele roda dentro de um display virtual (Xvfb). Chrome headless é recusado pelo Turnstile.
- O navegador só carrega `linkcorreios.com.br` e `challenges.cloudflare.com`. Anúncios, analytics e qualquer outro domínio são bloqueados.
- Uma rodada abre um único Chrome, consulta os códigos um de cada vez (cerca de 15 segundos cada) e fecha o navegador no fim. As tools e a automação nunca abrem dois Chrome ao mesmo tempo.
- Se o gateway roda como root, o Chrome roda como um usuário sem privilégios (`rastreio`, por padrão), com o sandbox ligado. A página carrega scripts de terceiros e o processo do gateway guarda as credenciais dos seus canais.

## Requisitos

- **OpenClaw** 2026.5.17 ou mais novo. Testado com 2026.12.1.
- **Host do gateway** Linux ou macOS. O uso contínuo foi validado no Ubuntu 24.04, com o gateway como root. Windows não é suportado.
- **Google Chrome** instalado no host do gateway. No Linux, o pacote oficial `google-chrome-stable`; no macOS, o Chrome em `/Applications`.
- **Xvfb** (`xvfb-run`) no Linux sem tela.
- **Gateway como root**: um usuário de sistema para rodar o Chrome.
- Não precisa de chave de API nem de conta em lugar nenhum.

Se o seu gateway roda em contêiner, o Chrome e o Xvfb precisam estar dentro dele.

## Instalação

### 1. Preparar o host do gateway

No macOS basta ter o Chrome instalado. No Debian ou Ubuntu, como root:

```bash
# Google Chrome, pacote oficial (atualiza pelo apt)
curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
apt-get install -y /tmp/chrome.deb && rm /tmp/chrome.deb

# Display virtual
apt-get install -y xvfb

# Só se o gateway roda como root: o usuário que vai rodar o Chrome
useradd --system --home-dir /var/lib/rastreio-correios --create-home --shell /usr/sbin/nologin rastreio
chmod 700 /var/lib/rastreio-correios
```

O mesmo está em [`scripts/setup-host.sh`](scripts/setup-host.sh), que pode ser repetido sem efeito colateral.

### 2. Instalar o plugin

```bash
openclaw plugins install clawhub:@andresams/rastreio-correios
```

Para instalar a partir deste repositório:

```bash
npm install
npm run build
npm pack
openclaw plugins install npm-pack:./<arquivo gerado pelo npm pack>.tgz
```

Depois confira se o plugin ficou ativo, com as quatro tools, em `openclaw plugins inspect rastreio-correios`. Se aparecer desativado, ative com `openclaw plugins enable rastreio-correios`.

### 3. Agendar a checagem

Crie a automação uma vez, trocando `whatsapp` pelo canal onde você quer receber os avisos:

```bash
openclaw automations create \
  --name "Rastreio Correios" \
  --every 30m \
  --session isolated \
  --script - \
  --script-timeout-seconds 900 \
  --tools rastreio_check \
  --announce --channel whatsapp --delivery-target owner <<'EOF'
const { notifications } = await rastreio_check({});
return notifications.length > 0 ? { notify: notifications.join("\n\n") } : {};
EOF
```

O script fica guardado na automação e chama a tool do plugin que estiver carregado, então atualizar o plugin não exige mexer nela. `--tools rastreio_check` limita a automação a essa única tool. Se você tem mais de um agente, acrescente `--agent <id>` com o agente que tem o plugin.

O tempo máximo de um script é de 900 segundos, o que dá cerca de 50 códigos por rodada.

## Como usar

Peça em linguagem natural, no canal onde você fala com o agente:

- "Acompanhe o código AA123456785BR. São os cremes que pedi da Espanha."
- "Como estão minhas encomendas?"
- "Consulta agora o rastreio dos cremes."
- "Pode parar de acompanhar o AA123456785BR."
- "Mostra também as que já foram entregues."

O código aceita espaços, pontos e hífens e pode vir em minúsculas; o formato é o dos Correios, duas letras, nove dígitos e duas letras.

## Dados guardados

Tudo fica no host do gateway, em `~/.openclaw/rastreio-correios/` do usuário que roda o gateway:

- `state.json`: os códigos, os nomes que você deu e o histórico de eventos de cada um.
- `check.log`: uma linha por rodada, com o que mudou e o que falhou. Passa para `check.log.1` ao chegar a 200 KB.
- O perfil do Chrome, com os cookies do linkcorreios. Fica em `/var/lib/rastreio-correios/profile` quando o gateway roda como root e em `~/.openclaw/rastreio-correios/chrome-profile` nos outros casos.

O plugin não envia dados para nenhum outro lugar. O linkcorreios recebe o código de rastreio, como em qualquer consulta pelo site.

## Configuração

Todas as variáveis são opcionais e os padrões servem para a maioria dos casos. Quem as lê é o processo do gateway, onde rodam as tools e, por meio delas, a automação; defina-as no ambiente do serviço do gateway.

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `RASTREIO_CORREIOS_DIR` | `~/.openclaw/rastreio-correios` | Pasta do estado e do log |
| `RASTREIO_CHROME_BIN` | `google-chrome` (no macOS, o Chrome em `/Applications`) | Executável do Chrome |
| `RASTREIO_CHROME_PROFILE` | veja "Dados guardados" | Perfil do Chrome |
| `RASTREIO_CHROME_USER` | `rastreio` | Usuário que roda o Chrome quando o gateway é root |
| `RASTREIO_CHROME_HOME` | `/var/lib/rastreio-correios` | Home desse usuário |
| `RASTREIO_CHROME_PORT` | `9338` | Porta de depuração do Chrome, só em 127.0.0.1 |

A porta é fixa de propósito: com porta aleatória o Chrome se identifica como navegador automatizado e o Turnstile recusa.

## Limitações

- O plugin depende do HTML do linkcorreios e de o Turnstile continuar aceitando um Chrome comum. Se algo mudar, as consultas falham, o histórico guardado é mantido e o aviso de 6 horas aparece. Um código recém-adicionado, ainda sem histórico, apareceria apenas como "sem eventos".
- O linkcorreios não tem página de "código inexistente": um código digitado errado fica como "ainda sem eventos".
- O aviso traz só o evento mais recente. Se dois eventos chegarem entre duas rodadas, o anterior fica só na página de rastreio.
- Uma consulta pedida no chat espera a rodada automática terminar, se houver uma em andamento, por até 2 minutos e meio.

## Desenvolvimento

Requer Node.js 24 ou mais novo. O que foi verificado no site e o porquê de cada decisão estão em [`docs/decisoes.md`](docs/decisoes.md).

```bash
npm install
npm test                 # testes, sem navegador
npm run plugin:validate  # compila e valida o plugin com a CLI do OpenClaw
npm run check            # uma rodada real no terminal: abre o Chrome e usa a pasta de estado local
```

Os testes usam um trecho de uma página de resultado real, salvo em [`test/fixtures/`](test/fixtures/), e um fetcher falso. O código está organizado assim:

- `src/index.ts`: as tools.
- `src/core/round.ts`: uma rodada de consultas com registro no `check.log`, usada por `rastreio_check`.
- `src/core/browser.ts`: o Chrome, o desafio e a leitura da página.
- `src/core/events.ts`: validação do código e leitura dos eventos.
- `src/core/tracker.ts`: adicionar, listar, consultar e arquivar.
- `src/core/store.ts`: o estado em disco, com lock entre consultas simultâneas.
- `src/core/templates.ts`: os textos dos avisos.
- `src/check.ts`: a rodada pelo terminal (`npm run check`).
- `scripts/automation.js`: o script da automação.

### Publicar num gateway remoto

[`scripts/deploy.sh`](scripts/deploy.sh) faz tudo de uma vez num gateway remoto por SSH: valida, empacota, prepara o host, instala o plugin e cria ou atualiza a automação. Ele lê o alvo SSH de `gateway.remote.sshTarget` em `~/.openclaw/openclaw.json` e supõe um gateway systemd rodando como root, com a porta e o token em `/etc/openclaw/openclaw.env`, entregando no WhatsApp. Ajuste antes de usar num ambiente diferente.

## Licença

MIT. Veja [LICENSE](LICENSE).

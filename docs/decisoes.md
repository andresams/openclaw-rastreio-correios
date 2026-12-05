# Decisões e fatos verificados

O porquê de o plugin funcionar como funciona, para quem for mexer no código. O uso está no [README](../README.md).

## O que foi verificado no linkcorreios

Verificado em dezembro de 2026, no macOS e num Ubuntu 24.04 sob Xvfb.

- **Não há WAF na frente do site.** O servidor responde 200 a qualquer cliente, mas a página só traz um widget Cloudflare Turnstile (`.cf-turnstile`). Quando o desafio termina, o JavaScript da página faz `POST` para a mesma URL com `cf-turnstile-response` e o servidor devolve a página com o rastreio. Com `curl` só se obtém a página do desafio.
- **O Turnstile passa sozinho num Chrome com janela**, em 6 a 9 segundos.
- **O Turnstile recusa** ("Verification failed") em dois casos:
  - Chrome headless (`--headless=new`);
  - `--remote-debugging-port=0`: com porta dinâmica o Chrome liga `navigator.webdriver`. Com porta fixa ele fica desligado.
- **A sessão persiste no perfil do navegador**: uma segunda visita minutos depois veio sem desafio. A duração não foi medida.
- **Estrutura do resultado** (trecho real em [`test/fixtures/resultado.html`](../test/fixtures/resultado.html)):
  - cada evento é um `ul.linha_status`; os `li` trazem `Status: <b>…</b>`, `Data  : dd/mm/aaaa | Hora: hh:mm` e depois `Local: …` ou o par `Origem: …` / `Destino: …`;
  - o `ul.linha_status` dentro de `.card-header` é o "Último status" e repete o evento mais recente; os demais vêm do mais novo para o mais antigo;
  - desafio pendente = existe `.cf-turnstile`.
- **Não existe página de "código inexistente"**: até códigos inventados devolveram eventos. Página sem desafio e sem eventos é tratada como "ainda sem eventos".
- O `robots.txt` só bloqueia `/wp-admin/`. O site tem política de privacidade e não foram encontrados termos de uso.

## Decisões

- **Checagem fora do modelo.** Um turno de agente a cada 30 minutos seriam 48 por dia, quase sempre para dizer "nada mudou". A comparação de status é código testado, e a automação é um payload `script`, que chama a tool `rastreio_check` sem iniciar um turno de modelo.
- **Automação por script, não por comando.** O OpenClaw instala cada versão de um plugin numa pasta nova. Um payload `command` precisaria de uma cópia do pacote num caminho fixo, refeita a cada atualização; o script chama a tool do plugin carregado e não depende de caminho. Até a versão 0.1.x a automação rodava `node /opt/rastreio-correios/dist/check.js`.
- **Navegador próprio, não a tool `browser` do OpenClaw.** O navegador gerenciado é headless por padrão, e o Turnstile recusa. O plugin abre o próprio Chrome pelo DevTools Protocol, sem dependências além do Node.
- **Chrome como usuário sem privilégios, com sandbox.** A página carrega scripts de anúncio de terceiros, e o processo do gateway costuma rodar como root e guarda as credenciais dos canais. O driver também bloqueia toda requisição que não seja para `linkcorreios.com.br` ou `challenges.cloudflare.com`.
- **Um Chrome por vez.** As tools e a automação dividem o perfil do navegador; um lock em `browser.lock` faz uma esperar a outra.
- **Mensagens por template** (`src/core/templates.ts`). O aviso de novo status traz só o evento mais recente; se dois eventos chegarem na mesma rodada, o anterior fica só na página. Um campo que a mensagem não tem faz o template falhar nos testes.
- **Arquivar só em `Objeto entregue…`.** Procurar "entregue" em qualquer lugar arquivaria `Objeto não entregue - carteiro não atendido`, que é uma tentativa que falhou.
- **Falha de consulta é silenciosa** e fica em `check.log` e no `lastError` do código. Depois de 6 horas seguidas sem sucesso sai um único aviso. Uma página sem eventos para um código que já tinha histórico conta como falha, para que uma mudança no HTML do site não vire silêncio.

## Riscos conhecidos

- O Turnstile é o controle anti-automação do site. Hoje um Chrome comum passa; se o site endurecer, as consultas falham e o aviso de 6 horas aparece. A alternativa seria a API oficial dos Correios, que exige chave.
- Mudança no HTML do site quebra a leitura. O histórico guardado é mantido e o aviso de 6 horas aparece; um código recém-adicionado, sem histórico, ficaria apenas "sem eventos".

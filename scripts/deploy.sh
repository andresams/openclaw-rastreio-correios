#!/usr/bin/env bash
# Compila, empacota e instala o plugin no gateway, e garante a automação de 30 minutos.
# O alvo SSH vem de ~/.openclaw/openclaw.json (gateway.remote.sshTarget).
set -euo pipefail

cd "$(dirname "$0")/.."

TARGET=$(python3 -c 'import json,os; print(json.load(open(os.path.expanduser("~/.openclaw/openclaw.json")))["gateway"]["remote"]["sshTarget"])')
PACKAGE=$(node -p 'require("./package.json").name')
REMOTE_DIR=/root/rastreio-correios-deploy
SSH=(ssh -o BatchMode=yes "$TARGET")

npm run plugin:validate
npm test
rm -f ./*.tgz
TARBALL=$(npm pack --silent)

"${SSH[@]}" "mkdir -p $REMOTE_DIR"
scp -o BatchMode=yes -q "$TARBALL" scripts/setup-host.sh scripts/automation.js "$TARGET:$REMOTE_DIR/"

"${SSH[@]}" bash -s -- "$REMOTE_DIR" "$TARBALL" "$PACKAGE" <<'REMOTE'
set -euo pipefail
REMOTE_DIR=$1
TARBALL=$2
PACKAGE=$3

bash "$REMOTE_DIR/setup-host.sh"

# A CLI do root está em gateway.mode=remote sem URL; o token e a porta do serviço resolvem.
set -a; . /etc/openclaw/openclaw.env; set +a
GATEWAY_URL="ws://127.0.0.1:${OPENCLAW_GATEWAY_PORT:-18789}"
export OPENCLAW_GATEWAY_URL=$GATEWAY_URL
GATEWAY=(--url "$GATEWAY_URL" --token "$OPENCLAW_GATEWAY_TOKEN")

plugin_field() {
  openclaw plugins inspect rastreio-correios --runtime --json 2>/dev/null | python3 -c '
import json, sys
raw = sys.stdin.read()
print(json.loads(raw[raw.index("{"):])["plugin"].get(sys.argv[1], ""))' "$1"
}

# Até a 0.1.x o pacote se chamava openclaw-plugin-rastreio-correios. Um id de plugin
# vem de um pacote só, então o anterior sai antes. O estado fica em ~/.openclaw/rastreio-correios.
INSTALLED=$(plugin_field packageName || true)
if [ -n "$INSTALLED" ] && [ "$INSTALLED" != "$PACKAGE" ]; then
  openclaw plugins uninstall rastreio-correios --force
  echo "plugin: removido o pacote anterior ($INSTALLED)"
fi

openclaw plugins install "npm-pack:$REMOTE_DIR/$TARBALL" --force

# Uma instalação nova, como a que segue a remoção acima, fica desativada.
if [ "$(plugin_field status)" != loaded ]; then
  openclaw plugins enable rastreio-correios >/dev/null
fi

tar -xzf "$REMOTE_DIR/$TARBALL" -C "$REMOTE_DIR"
LOADED=$(plugin_field rootDir)
if [ "$(plugin_field status)" != loaded ] || ! diff -rq "$REMOTE_DIR/package/dist" "$LOADED/dist" >/dev/null; then
  echo "erro: o gateway não carregou o código deste pacote (carregado: $LOADED, status: $(plugin_field status))" >&2
  exit 1
fi

# A automação é um payload script: chama a tool rastreio_check do plugin carregado,
# então não depende da pasta onde o gateway instalou esta versão.
SCRIPT=(--script "$REMOTE_DIR/automation.js" --script-timeout-seconds 900 --tools rastreio_check)
DESCRIPTION="Consulta os rastreios dos Correios (plugin rastreio-correios) e avisa no WhatsApp quando um status muda. Sem modelo: um script chama a tool rastreio_check."
JOB=$(openclaw automations list --all --json "${GATEWAY[@]}" | python3 -c '
import json, sys
raw = sys.stdin.read()
data = json.loads(raw[raw.index("{"):])
jobs = data.get("jobs", data.get("entries", []))
print(next((job["id"] for job in jobs if job.get("declarationKey") == "rastreio-correios"), ""))')
if [ -n "$JOB" ]; then
  openclaw automations edit "$JOB" "${SCRIPT[@]}" --description "$DESCRIPTION" "${GATEWAY[@]}" >/dev/null
  KIND=$(openclaw automations get "$JOB" --json "${GATEWAY[@]}" | python3 -c '
import json, sys
raw = sys.stdin.read()
print(json.loads(raw[raw.index("{"):])["payload"]["kind"])')
  if [ "$KIND" != script ]; then
    echo "erro: a automação $JOB ficou com payload $KIND" >&2
    exit 1
  fi
  echo "automação: atualizada ($JOB)"
else
  openclaw automations create \
    --name "Rastreio Correios" \
    --description "$DESCRIPTION" \
    --declaration-key rastreio-correios \
    --every 30m \
    --session isolated \
    "${SCRIPT[@]}" \
    --announce --channel whatsapp --delivery-target owner \
    "${GATEWAY[@]}" >/dev/null
  echo "automação: criada"
fi

rm -rf "$REMOTE_DIR"
REMOTE

rm -f "$TARBALL"
echo "deploy concluído"

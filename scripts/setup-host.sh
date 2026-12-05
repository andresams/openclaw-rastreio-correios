#!/usr/bin/env bash
# Prepara o host do gateway para o plugin rastreio-correios. Roda uma vez, como root,
# no próprio host (o deploy.sh envia e executa este arquivo). Pode ser repetido.
set -euo pipefail

RUN_USER=rastreio
RUN_HOME=/var/lib/rastreio-correios

if ! command -v google-chrome >/dev/null; then
  deb=$(mktemp --suffix=.deb)
  curl -fsSL -o "$deb" https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  DEBIAN_FRONTEND=noninteractive apt-get install -y "$deb"
  rm -f "$deb"
fi

if ! command -v xvfb-run >/dev/null; then
  DEBIAN_FRONTEND=noninteractive apt-get install -y xvfb
fi

# O Chrome roda como este usuário, com o sandbox ligado, e nunca como root.
if ! id "$RUN_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$RUN_HOME" --create-home --shell /usr/sbin/nologin "$RUN_USER"
fi
chmod 700 "$RUN_HOME"

echo "chrome: $(google-chrome --version)"
echo "usuário: $(id "$RUN_USER")"

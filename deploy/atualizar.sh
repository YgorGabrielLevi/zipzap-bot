#!/usr/bin/env bash
# Roda a cada 3 minutos (cron): se tiver código novo no GitHub, baixa e religa o bot.
# Os arquivos de dados (auth/, licencas.json etc.) ficam fora do Git e não são tocados.
set -uo pipefail
export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"
cd "$HOME/zipzap" || exit 0
git fetch -q origin main || exit 0
LOCAL=$(git rev-parse HEAD)
REMOTO=$(git rev-parse origin/main)
[ "$LOCAL" = "$REMOTO" ] && exit 0
echo "$(date '+%d/%m %H:%M') atualizando $LOCAL -> $REMOTO"
MUDOU_PACOTE=$(git diff --name-only "$LOCAL" "$REMOTO" | grep -c '^package' || true)
git merge -q --ff-only origin/main || { echo "não deu para atualizar (merge)"; exit 0; }
[ "$MUDOU_PACOTE" != "0" ] && npm install --no-audit --no-fund
pm2 restart zipzap >/dev/null && echo "bot religado"

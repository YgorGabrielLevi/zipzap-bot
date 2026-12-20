#!/usr/bin/env bash
# Liga (ou religa) o ZipZap com o pm2 e mostra o status.
set -euo pipefail
cd "$HOME/zipzap"
if pm2 describe zipzap >/dev/null 2>&1; then
  pm2 restart zipzap
else
  pm2 start index.js --name zipzap --time --max-memory-restart 900M
fi
pm2 save
sleep 15
echo
echo "----- STATUS DO BOT -----"
cat status.txt 2>/dev/null || echo "(ainda iniciando)"
echo "-------------------------"
echo "Se aparecer 'CODIGO DE PAREAMENTO', digite o código no celular do bot:"
echo "WhatsApp > Aparelhos conectados > Conectar aparelho > Conectar com número de telefone."

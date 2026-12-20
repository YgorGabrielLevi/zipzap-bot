#!/usr/bin/env bash
# Instala o ZipZap numa VM Ubuntu (Oracle Cloud, ARM ou x86).
# Roda uma vez. Pode rodar de novo sem problema: ele só completa o que faltar.
set -euo pipefail

REPO="git@github.com:YgorGabrielLevi/zipzap-bo.git"
PASTA="$HOME/zipzap"

echo "==> 1/6 Atualizando o sistema e instalando o básico"
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y git curl ca-certificates build-essential

echo "==> 2/6 Instalando o Node.js 20"
if ! command -v node >/dev/null || ! node -v | grep -qE '^v(2[0-9])'; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v
sudo npm install -g pm2 >/dev/null

echo "==> 3/6 Memória extra (swap de 2 GB) para converter vídeos com folga"
if ! swapon --show | grep -q swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> 4/6 Chave de acesso (só leitura) ao GitHub"
mkdir -p ~/.ssh && chmod 700 ~/.ssh
if [ ! -f ~/.ssh/zipzap_github ]; then
  ssh-keygen -t ed25519 -N "" -C "zipzap-nuvem" -f ~/.ssh/zipzap_github >/dev/null
fi
cat > ~/.ssh/config <<'CFG'
Host github.com
  IdentityFile ~/.ssh/zipzap_github
  IdentitiesOnly yes
  StrictHostKeyChecking accept-new
CFG
chmod 600 ~/.ssh/config

until ssh -T git@github.com 2>&1 | grep -qi "successfully authenticated"; do
  echo
  echo "=================================================================="
  echo " FALTA 1 PASSO NO GITHUB (só na primeira vez):"
  echo " 1. Abra: https://github.com/YgorGabrielLevi/zipzap-bo/settings/keys/new"
  echo " 2. Title: nuvem"
  echo " 3. Key: copie e cole a linha abaixo inteira"
  echo " 4. NÃO marque 'Allow write access'. Clique em 'Add key'."
  echo "------------------------------------------------------------------"
  cat ~/.ssh/zipzap_github.pub
  echo "=================================================================="
  read -rp "Depois de adicionar, aperte ENTER para continuar... " _
done

echo "==> 5/6 Baixando o código do bot"
if [ ! -d "$PASTA/.git" ]; then
  git clone "$REPO" "$PASTA"
else
  git -C "$PASTA" pull --ff-only
fi
cd "$PASTA"
npm install --no-audit --no-fund
chmod +x deploy/*.sh

echo "==> 6/6 Atualização automática a cada 3 minutos e início junto com a VM"
( crontab -l 2>/dev/null | grep -v 'zipzap/deploy/atualizar.sh' ; echo "*/3 * * * * $PASTA/deploy/atualizar.sh >> $PASTA/atualizacoes.log 2>&1" ) | crontab -
sudo env PATH="$PATH" pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null

echo
echo "✅ Instalação pronta."
if [ -d "$PASTA/auth" ]; then
  echo "A sessão do WhatsApp já está aqui. Para ligar: rode  bash ~/zipzap/deploy/ligar.sh"
else
  echo "Agora volte ao PC e rode o arquivo 2-enviar-dados-e-ligar.bat"
fi

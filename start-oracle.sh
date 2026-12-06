#!/bin/bash
# Arranca a app e faz arrancar sozinha quando a máquina reinicia
set -e
cd "$(dirname "$0")"
[ -f .env ] || { echo "Falta o .env: corra primeiro bash setup-oracle.sh DOMINIO"; exit 1; }
for k in OWNER_USER OWNER_PASS OWNER_PIN; do grep -Eq "^$k=.+" .env || { echo "Preencha $k no .env (nano .env)"; exit 1; }; done
chmod 600 .env
sg docker -c 'pm2 delete portal >/dev/null 2>&1 || true; pm2 start server.js --name portal --kill-timeout 20000 --max-memory-restart 1200M --node-args="--env-file=.env"'
pm2 save
sudo env PATH=$PATH pm2 startup systemd -u "$USER" --hp "$HOME" | tail -1 | sudo bash || echo "(pm2 startup já estava configurado)"
sleep 3
curl -fsS http://127.0.0.1:3000/health && echo
echo ">> No ar: https://$(grep BASE_URL .env | cut -d/ -f3)"

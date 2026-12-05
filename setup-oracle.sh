#!/bin/bash
# Uso (na VPS Oracle Ubuntu, dentro da pasta do projeto): bash setup-oracle.sh o-teu-dominio.duckdns.org
set -e; D="$1"; [ -z "$D" ] && { echo "Uso: bash setup-oracle.sh DOMINIO"; exit 1; }
sudo apt-get update -y
sudo apt-get install -y curl unzip gpg docker.io debian-keyring debian-archive-keyring apt-transport-https
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs
sudo npm i -g pm2 && sudo usermod -aG docker "$USER"
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
sudo apt-get update -y && sudo apt-get install -y caddy
printf "%s {\n  reverse_proxy 127.0.0.1:3000\n}\n" "$D" | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT; sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save 2>/dev/null || true
sudo systemctl restart caddy
sudo mkdir -p /opt/portal-data && sudo chown "$USER" /opt/portal-data
sudo docker pull node:20-bookworm
npm install --omit=dev
[ -f .env ] || printf "OWNER_USER=\nOWNER_PASS=\nOWNER_PIN=\nSECRET=$(openssl rand -hex 24)\nBASE_URL=https://$D\nDATA_DIR=/opt/portal-data\nPROVIDER=docker\nMEM_BUDGET_MB=18000\nRESTART_HOURS=0\nMAX_ZIP_MB=100\n" > .env
echo ">> Agora edite o ficheiro .env (nano .env): preencha OWNER_USER, OWNER_PASS e OWNER_PIN. Depois corra: bash start-oracle.sh"

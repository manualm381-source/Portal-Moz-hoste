#!/bin/bash
# Uso (na VPS Oracle Ubuntu, dentro da pasta do projeto): bash setup-oracle.sh o-teu-dominio.duckdns.org
set -e
D="$1"; [ -z "$D" ] && { echo "Uso: bash setup-oracle.sh DOMINIO"; exit 1; }
apt_(){ sudo DEBIAN_FRONTEND=noninteractive apt-get "$@"; }
apt_ update -y
apt_ install -y curl unzip gpg openssl docker.io iptables-persistent debian-keyring debian-archive-keyring apt-transport-https
# Node 22 (LTS). O Node 20 já não tem suporte; o portal precisa de >=20.6 por causa do --env-file
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && apt_ install -y nodejs
sudo npm i -g pm2 && sudo usermod -aG docker "$USER"
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
apt_ update -y && apt_ install -y caddy
printf "%s {\n  reverse_proxy 127.0.0.1:3000\n}\n" "$D" | sudo tee /etc/caddy/Caddyfile >/dev/null
# Firewall do Ubuntu: abre 80/443 (sem duplicar) e impede os bots de chegarem ao serviço de metadados da Oracle
for p in 80 443; do sudo iptables -C INPUT -p tcp --dport $p -j ACCEPT 2>/dev/null || sudo iptables -I INPUT -p tcp --dport $p -j ACCEPT; done
sudo iptables -C DOCKER-USER -d 169.254.169.254 -j DROP 2>/dev/null || sudo iptables -I DOCKER-USER -d 169.254.169.254 -j DROP || true
sudo netfilter-persistent save || echo "AVISO: não consegui guardar as regras do firewall; depois de reiniciar a VPS volta a abrir 80/443."
sudo systemctl restart caddy
sudo mkdir -p /opt/portal-data && sudo chown "$USER" /opt/portal-data
for v in 18 20 22; do sudo docker pull node:$v-bookworm; done
npm install --omit=dev
if [ ! -f .env ]; then
cat > .env <<EOF
OWNER_USER=
OWNER_PASS=
OWNER_PIN=
SECRET=$(openssl rand -hex 24)
BASE_URL=https://$D
DATA_DIR=/opt/portal-data
PROVIDER=docker
MEM_BUDGET_MB=18000
RESTART_HOURS=0
MAX_ZIP_MB=100
EOF
fi
chmod 600 .env
echo ">> Agora edite o ficheiro .env (nano .env): preencha OWNER_USER, OWNER_PASS e OWNER_PIN."
echo ">> Abra também as portas 80 e 443 na consola da Oracle (VCN > Security List/NSG). Depois corra: bash start-oracle.sh"

#!/bin/bash
# Arranca a app e faz arrancar sozinha quando a máquina reinicia
set -e
sg docker -c 'pm2 delete portal 2>/dev/null; pm2 start server.js --name portal --node-args="--env-file=.env"'
pm2 save
sudo env PATH=$PATH pm2 startup systemd -u "$USER" --hp "$HOME" | tail -1 | sudo bash
echo ">> No ar: https://$(grep BASE_URL .env | cut -d/ -f3)"

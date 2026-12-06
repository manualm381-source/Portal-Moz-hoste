# PORTAL MOZ HOST
Hospedagem de bots. Ficheiro principal: `server.js` (apague o antigo `server-v7.js`). Página: `index-v7.html`.

## Render
New Web Service → este repo → Build `npm install` → Start `npm start` → Health Check `/health`.
Em Environment crie as variáveis de `.env.example`. Preencha OWNER_USER, OWNER_PASS, OWNER_PIN e SECRET.
Sem disco pago o Render apaga os dados a cada deploy: use o backup do painel do dono.

## Ligar o WhatsApp pelo portal (QR / código)
Painel → servidor → Console → **Ligar o WhatsApp pelo portal**. Escreve o número (com 258) e carrega em *Gerar código* ou *Gerar QR*. O portal liga ao WhatsApp, mostra o código/QR no ecrã, grava a sessão no formato do bot (Vertex, Porta Moz, Pantera Negra ou padrão) e liga o bot. Se o WhatsApp recusar, o painel mostra o código de erro real (ex.: 405).
Envia o ZIP do bot ANTES (o portal descobre o formato). No Render sem disco pago a sessão perde-se a cada deploy/reinício: use disco (DATA_DIR=/var/data) ou a Oracle.
Ficheiros novos: `wa-connect.js` e `.npmrc` (suba os dois para o GitHub junto com `package.json`).

## Oracle VPS (recomendado)
1. `bash setup-oracle.sh o-teu-dominio.duckdns.org` (instala Node 22, Docker, pm2, Caddy com HTTPS).
2. `nano .env` e preencha OWNER_USER, OWNER_PASS e OWNER_PIN.
3. `bash start-oracle.sh` (arranca com pm2 e volta sozinho após reiniciar a VPS).
4. Na consola da Oracle abra as portas 80 e 443 (VCN → Security List/NSG).

Atenção: `npm start` NÃO lê o `.env`. Na Oracle use sempre `start-oracle.sh`. Para testar à mão: `node --env-file=.env server.js`.

## Migrar do Render para a Oracle
Painel do dono → Planos e Pagamento → Baixar backup. Na Oracle: Restaurar backup. Os clientes enviam o ZIP dos bots outra vez.

## Atualizar
Substitua `server.js` e `index-v7.html`, depois `pm2 restart portal`.

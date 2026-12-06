// wa-connect.js — Ligação do WhatsApp feita PELO PORTAL.
// Gera o QR / código de pareamento no painel (não depende do que o bot escreve na consola),
// e grava a sessão no formato que o bot espera. Mostra o código de erro real se o WhatsApp recusar.
const fs = require('fs'), path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));

let BZ = null;
const lib = () => {
  if (BZ) return BZ;
  try { BZ = require('@whiskeysockets/baileys'); }
  catch { throw Error('O Baileys não está instalado no portal (o npm install falhou). Veja o log do deploy no Render.'); }
  return BZ;
};
const need = n => { try { return require(n); } catch { throw Error('Falta o pacote ' + n + ' no portal (npm install).'); } };

const FORMATS = {
  vertex: 'Vertex (pasta sessoes)',
  portamoz: 'Porta Moz (data.json)',
  single: 'Ficheiro único auth.json (Pantera Negra)',
  generic: 'Pasta auth_info_baileys (padrão)',
};
const HINT = {
  405: 'O WhatsApp recusou a ligação: versão do WhatsApp Web antiga ou IP do servidor bloqueado.',
  408: 'Tempo esgotado a falar com o WhatsApp: rede lenta ou bloqueada.',
  428: 'A ligação ao WhatsApp foi fechada.',
  440: 'Outro servidor/aparelho está a usar esta sessão.',
  401: 'O WhatsApp terminou a sessão (logout).',
  403: 'O WhatsApp recusou este número ou aparelho.',
  500: 'Sessão inválida.',
  503: 'WhatsApp indisponível. Tente daqui a pouco.',
};

// Descobre o formato pelo conteúdo do bot já enviado (null = ainda não há bot)
function detect(dir) {
  const has = f => fs.existsSync(path.join(dir, f));
  if (!has('package.json') && !has('index.js')) return null;
  if (has('sessoes.js')) return 'vertex';
  if (has('sessions.js') && has('baileys.js') && has('db.js')) return 'portamoz';
  let idx = ''; try { idx = fs.readFileSync(path.join(dir, 'index.js'), 'utf8').slice(0, 300000); } catch {}
  if (/useSingleFileAuthState/.test(idx) || has('auth.json')) return 'single';
  return 'generic';
}

// estado de autenticação em memória (mesmo formato que o Porta Moz e o Pantera Negra usam)
function memAuth(Bz) {
  const creds = Bz.initAuthCreds(), keys = {};
  return {
    creds, keys,
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const r = {};
          for (const id of ids) {
            let v = keys[type]?.[id];
            if (type === 'app-state-sync-key' && v) v = Bz.proto.Message.AppStateSyncKeyData.fromObject(v);
            if (v) r[id] = v;
          }
          return r;
        },
        set: async d => {
          for (const t in d) {
            keys[t] = keys[t] || {};
            for (const id in d[t]) { const v = d[t][id]; if (v) keys[t][id] = v; else delete keys[t][id]; }
          }
        },
      },
    },
  };
}

function writeFormat(fmt, dir, A, num, Bz) {
  const js = o => JSON.stringify(o, Bz.BufferJSON.replacer);
  const fix = f => String(f).replace(/\//g, '__').replace(/:/g, '-');
  const atomic = (f, txt) => { fs.writeFileSync(f + '.tmp', txt); fs.renameSync(f + '.tmp', f); };
  const multi = d => { // igual ao useMultiFileAuthState do Baileys
    fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'creds.json'), js(A.creds));
    for (const t in A.keys) for (const id in A.keys[t]) fs.writeFileSync(path.join(d, fix(t + '-' + id) + '.json'), js(A.keys[t][id]));
  };
  fs.mkdirSync(dir, { recursive: true });
  if (fmt === 'vertex') multi(path.join(dir, 'sessoes', num));
  else if (fmt === 'generic') multi(path.join(dir, 'auth_info_baileys'));
  else if (fmt === 'single') atomic(path.join(dir, 'auth.json'), js({ creds: A.creds, keys: A.keys }));
  else if (fmt === 'portamoz') {
    const f = path.join(dir, 'data.json'); let d = {};
    try { d = JSON.parse(fs.readFileSync(f, 'utf8'), Bz.BufferJSON.reviver); } catch {}
    d.auth = d.auth || {}; d.auth[num] = { creds: A.creds, keys: A.keys };
    d.sessions = Array.isArray(d.sessions) ? d.sessions : [];
    if (!d.sessions.includes(num)) d.sessions.push(num);
    atomic(f, js(d));
  } else throw Error('Formato desconhecido: ' + fmt);
}

const S = new Map(); // id do servidor -> pedido de ligação

function begin(sid, o) {
  const old = S.get(sid);
  if (old && old.active) return old;
  if ([...S.values()].filter(x => x.active).length >= 3) throw Error('Há muitos pedidos de ligação ao mesmo tempo. Tente daqui a 1 minuto.');
  lib(); need('pino'); if (o.mode === 'qr') need('qrcode');
  const st = { active: true, state: 'starting', mode: o.mode, number: o.number || '', format: o.format, code: '', qr: '', error: '', hint: '', log: [], t: Date.now() };
  st.L = m => { st.log.push(new Date().toISOString().slice(11, 19) + ' ' + m); if (st.log.length > 40) st.log.shift(); };
  S.set(sid, st);
  run(st, o).catch(e => { st.active = false; st.state = 'error'; st.error = e.message; st.L('ERRO: ' + e.message); });
  return st;
}

async function run(st, o) {
  const Bz = lib(), pino = need('pino'), QR = o.mode === 'qr' ? need('qrcode') : null;
  const mk = Bz.default || Bz.makeWASocket;
  let version;
  try {
    const r = await Bz.fetchLatestBaileysVersion(); version = r.version;
    st.L('Versão do WhatsApp Web: ' + version.join('.') + (r.isLatest === false ? ' (AVISO: não consegui ler a mais recente' + (r.error ? ': ' + r.error.message : '') + ')' : ''));
  } catch (e) { st.L('Não consegui ler a versão (' + e.message + '); uso a do Baileys'); }

  const A = memAuth(Bz);
  let sock = null, done = false, asked = false, retries = 0, restarts = 0, timer = null;
  const end = () => { try { sock && sock.end(undefined); } catch {} };
  const fail = (msg, code) => {
    if (done) return; done = true; clearTimeout(timer); end();
    st.active = false; st.state = 'error'; st.error = msg; st.hint = HINT[code] || '';
    st.L('ERRO: ' + msg + (st.hint ? ' — ' + st.hint : ''));
  };
  timer = setTimeout(() => fail(st.state === 'code' ? 'O código expirou sem ser usado.' : st.state === 'qr' ? 'O QR expirou sem ser lido.' : 'Tempo esgotado a ligar ao WhatsApp.'), 180000);
  st.cancel = () => fail('Cancelado.');

  const connect = () => {
    const me = sock = mk({
      version, auth: A.state, logger: pino({ level: 'silent' }),
      browser: Bz.Browsers.ubuntu('Chrome'), printQRInTerminal: false,
      markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
      getMessage: async () => undefined,
    });
    me.ev.on('connection.update', async u => {
      if (done || me !== sock) return;
      const { connection, lastDisconnect, qr } = u;

      if (qr) {
        if (o.mode === 'code') {
          if (!asked) {
            asked = true;
            try {
              await sleep(1500);
              const c = await me.requestPairingCode(o.number);
              st.code = String(c).replace(/^(.{4})(.{4})$/, '$1-$2'); st.state = 'code';
              st.L('Código gerado: escreva-o no WhatsApp');
            } catch (e) { return fail('Não consegui gerar o código: ' + e.message); }
          }
        } else {
          try { st.qr = await QR.toDataURL(qr, { width: 360, margin: 2 }); st.state = 'qr'; st.L('QR gerado (renova sozinho)'); }
          catch (e) { return fail('Não consegui desenhar o QR: ' + e.message); }
        }
      }

      if (connection === 'open') {
        done = true; clearTimeout(timer); st.state = 'linking'; st.L('WhatsApp ligado! A guardar a sessão...');
        const num = String(me.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '') || o.number;
        await sleep(4000); // deixa o WhatsApp acabar de enviar as chaves
        try { st.result = await o.save(A, num, Bz); st.number = num; st.state = 'saved'; st.L('Sessão guardada (' + FORMATS[o.format] + ')'); }
        catch (e) { st.state = 'error'; st.error = 'Ligou mas não consegui guardar a sessão: ' + e.message; st.L('ERRO: ' + e.message); }
        st.active = false; end();
      }

      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode, msg = lastDisconnect?.error?.message || '';
        st.L('Ligação fechou: código ' + (code ?? '?') + (msg ? ' (' + msg + ')' : ''));
        if (code === 515 && restarts < 5) { restarts++; st.L('Reinício pedido pelo WhatsApp (normal): a religar...'); return void setTimeout(() => !done && connect(), 500); }
        if (code === 401) return fail('O WhatsApp terminou a sessão.', 401);
        if (st.state === 'starting' && retries < 2 && code !== 403) { retries++; st.L('A tentar de novo (' + retries + '/2)...'); return void setTimeout(() => !done && connect(), 3000); }
        fail('A ligação ao WhatsApp falhou (código ' + (code ?? '?') + ').', code);
      }
    });
  };
  connect();
}

const view = sid => {
  const st = S.get(sid);
  if (!st) return { state: 'idle', active: false };
  return { state: st.state, active: st.active, mode: st.mode, code: st.code, qr: st.qr, number: st.number, error: st.error, hint: st.hint, log: st.log.slice(-12), result: st.result || null, format: st.format };
};

module.exports = function register(D) {
  const { app, auth, limit, mine, BOTS, Provider, stopWait } = D;

  app.get('/api/servers/:id/wa/status', auth, (req, res) => { const s = mine(req, res); if (!s) return; res.json(view(s.id)); });

  app.post('/api/servers/:id/wa/cancel', auth, (req, res) => {
    const s = mine(req, res); if (!s) return;
    const st = S.get(s.id); if (st && st.active && st.cancel) st.cancel();
    res.json(view(s.id));
  });

  app.post('/api/servers/:id/wa/start', auth, limit, (req, res) => {
    const s = mine(req, res); if (!s) return;
    const mode = req.body.mode === 'qr' ? 'qr' : 'code';
    let number = String(req.body.number || '').replace(/\D/g, '');
    if (mode === 'code') {
      if (/^8\d{8}$/.test(number)) number = '258' + number;
      if (!/^\d{10,15}$/.test(number)) return res.status(400).json({ e: 'Escreva o número com o código do país, ex.: 258841234567' });
    }
    const dir = path.join(BOTS, s.id);
    let fmt = String(req.body.format || 'auto');
    if (!FORMATS[fmt]) {
      fmt = detect(dir);
      if (!fmt) return res.status(400).json({ e: 'Envie primeiro o ZIP do bot (para eu descobrir o formato) ou escolha o formato manualmente.' });
    }
    try {
      begin(s.id, {
        mode, number, format: fmt,
        save: async (A, num, Bz) => {
          await stopWait(s); // o bot não pode estar a correr enquanto se grava a sessão
          writeFormat(fmt, dir, A, num, Bz);
          let started = false;
          if (s.expires > Date.now()) { try { s.fails = 0; Provider.start(s); started = true; } catch {} }
          return { num, fmt, started };
        },
      });
      res.json(view(s.id));
    } catch (x) { res.status(400).json({ e: x.message }); }
  });

  setInterval(() => { const n = Date.now(); for (const [k, v] of S) if (!v.active && n - v.t > 30 * 60 * 1000) S.delete(k); }, 10 * 60 * 1000).unref();
};
module.exports.detect = detect; module.exports.writeFormat = writeFormat; module.exports.FORMATS = FORMATS;

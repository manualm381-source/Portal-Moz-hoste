// PORTAL MOZ HOST — hospedagem de bots. Provider "local" corre no Render e na VPS Oracle sem mudar código.
const express=require('express'),multer=require('multer'),AdmZip=require('adm-zip'),fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os'),net=require('net'),http=require('http'),{spawn,execFile}=require('child_process');
const E=process.env,DATA=E.DATA_DIR||path.join(__dirname,'data'),BOTS=path.join(DATA,'bots'),PROOFS=path.join(DATA,'proofs'),TMP=path.join(DATA,'tmp');
[BOTS,PROOFS,TMP].forEach(d=>fs.mkdirSync(d,{recursive:true}));
const WAPATCH=path.join(DATA,'wa-patch.js');try{fs.writeFileSync(WAPATCH,String.raw`// Portal Moz Host: o WhatsApp recusa versões antigas do Baileys. Atualiza a versão guardada dentro do Baileys instalado.
const https=require('https'),fs=require('fs'),path=require('path');
const get=u=>new Promise(r=>{const q=https.get(u,{timeout:6000,headers:{'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'}},s=>{let d='';s.on('data',c=>d+=c);s.on('end',()=>r(d))});q.on('error',()=>r(''));q.on('timeout',()=>{q.destroy();r('')})});
const parse=b=>{let m=String(b).match(/client_revision\\?"\s*:\s*(\d+)/);if(m)return[2,3000,+m[1]];m=String(b).match(/"currentVersion"\s*:\s*"(\d+)\.(\d+)\.(\d+)"/);return m?[+m[1],+m[2],+m[3]]:null};
(async()=>{
 const nm=path.join(process.cwd(),'node_modules');if(!fs.existsSync(nm))return;
 const cands=[];for(const e of fs.readdirSync(nm)){const p=path.join(nm,e);if(e.startsWith('@')){try{for(const f of fs.readdirSync(p))cands.push(path.join(p,f))}catch{}}else cands.push(p)}
 const files=[];for(const c of cands)for(const sub of ['lib/Defaults','src/Defaults','Defaults']){const f=path.join(c,sub,'baileys-version.json');if(fs.existsSync(f))files.push(f)}
 if(!files.length)return;
 const gt=(a,b)=>{for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i];return false};
 const put=(f,v)=>{try{let o=[0,0,0];try{o=JSON.parse(fs.readFileSync(f,'utf8')).version||o}catch{}if(gt(v,o))fs.writeFileSync(f,JSON.stringify({version:v}))}catch{}};
 const cf=path.join(__dirname,'wa-version.json');let c=null;try{c=JSON.parse(fs.readFileSync(cf,'utf8'))}catch{}
 if(c&&c.v&&c.v[1]===3000&&Date.now()-c.t<216e5){for(const f of files)put(f,c.v);console.log('[portal] Versão do WhatsApp (cache): '+c.v.join('.'));return}
 let v=parse(await get('https://web.whatsapp.com/sw.js'));if(v&&v[1]!==3000)v=null;
 if(!v){console.log('[portal] Não consegui ler a versão atual do WhatsApp Web; fica a versão do bot.');return}
 try{fs.writeFileSync(cf,JSON.stringify({v,t:Date.now()}))}catch{}for(const f of files)put(f,v);
 console.log('[portal] Versão do WhatsApp atualizada para '+v.join('.')+' ('+files.length+' ficheiro(s) do Baileys)');
})().catch(()=>{});
`)}catch(e){console.log('wa-patch:',e.message)}
const tailLog=(f,n)=>{const fd=fs.openSync(f,'r');try{const st=fs.fstatSync(fd),len=Math.min(st.size,n),b=Buffer.alloc(len);fs.readSync(fd,b,0,len,st.size-len);return b.toString('utf8')}finally{fs.closeSync(fd)}};
const WP=E.PROVIDER==='docker'?'/wa-patch.js':WAPATCH;
const KD=['auth_info_baileys','auth_info','auth','session','sessions','sessoes','.wwebjs_auth'];
const rmBot=id=>{fs.rmSync(path.join(BOTS,id),{recursive:true,force:true});fs.rmSync(path.join(DATA,'backups',id),{recursive:true,force:true})};
const SECRET=(E.SECRET&&E.SECRET.length>=16&&E.SECRET!=='uma-frase-longa-aleatoria')?E.SECRET:(()=>{const f=path.join(DATA,'secret.key');try{return fs.readFileSync(f,'utf8').trim()}catch{const k=crypto.randomBytes(32).toString('hex');try{fs.writeFileSync(f,k,{mode:0o600})}catch{}return k}})(),BASE=E.BASE_URL||'';
const ownerOk=[E.OWNER_USER,E.OWNER_PASS,E.OWNER_PIN].every(v=>v&&v!=='troque-isto');
if(!ownerOk)console.warn('[portal] AVISO: OWNER_USER/OWNER_PASS/OWNER_PIN em falta ou ainda "troque-isto": o painel do dono fica BLOQUEADO até preencheres.');
if(E.SECRET&&(E.SECRET.length<16||E.SECRET==='uma-frase-longa-aleatoria'))console.warn('[portal] AVISO: SECRET fraco/de exemplo ignorado; usa uma chave aleatória longa no .env.');
const PLANS={owner:{name:'Dono',days:0,price:0,ram:0},trial:{name:'Teste 1 dia',days:1,price:0,ram:256},d7:{name:'7 dias',days:7,price:40,ram:256},d15:{name:'15 dias',days:15,price:85,ram:512},d30:{name:'30 dias',days:30,price:180,ram:1024}};
// ---- base de dados (JSON; troque por Postgres/SQLite quando crescer)
const DBF=path.join(DATA,'db.json');let db={users:[],servers:[],payments:[],logs:[]};
try{db=JSON.parse(fs.readFileSync(DBF))}catch(e){if(e.code!=='ENOENT'){try{db=JSON.parse(fs.readFileSync(DBF+'.bak'));console.log('[portal] db.json corrompido: restaurado de db.json.bak')}catch{console.error('[portal] db.json ilegível e sem .bak: a parar para não perder dados');process.exit(1)}}}
let lastBak=0;const save=()=>{const tmp=DBF+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db));if(Date.now()-lastBak>6e5){try{fs.copyFileSync(DBF,DBF+'.bak')}catch{}lastBak=Date.now()}fs.renameSync(tmp,DBF)};
db.settings=db.settings||{};
for(const[k,v]of Object.entries(db.settings.plans||{}))if(PLANS[k]&&k!=='owner')Object.assign(PLANS[k],v);
const supportNo=()=>db.settings.support!==undefined?db.settings.support:'258857449489';
const payInfo=()=>db.settings.pay!==undefined?db.settings.pay:(E.PAY_INFO||'M-Pesa: 857449489 — HELIO');
const log=(m)=>{db.logs.unshift({t:Date.now(),m});db.logs=db.logs.slice(0,200);save()};
const BUDGET=+(E.MEM_BUDGET_MB||(()=>{let t=os.totalmem();try{const m=fs.readFileSync('/sys/fs/cgroup/memory.max','utf8').trim();if(m!=='max')t=Math.min(t,+m)}catch{}return Math.max(400,Math.floor(t/1048576*0.75))})());
const urlOf=s=>BASE+'/c/'+(s.uid==='owner'?'dono':(db.users.find(u=>u.id===s.uid)||{}).slug)+'/'+s.name+'/';
const newUser=o=>{const u={id:id(),slug:'c'+crypto.randomBytes(3).toString('hex'),created:Date.now(),seen:Date.now(),trialUsed:false,...o};db.users.push(u);log('Nova conta '+(u.phone||u.email));save();return u};
const id=()=>crypto.randomBytes(6).toString('hex');
const hash=(p,s=crypto.randomBytes(8).toString('hex'))=>s+':'+crypto.scryptSync(p,s,32).toString('hex');
const check=(p,h)=>{const[s]=h.split(':');const a=Buffer.from(hash(p,s)),b=Buffer.from(h);return a.length===b.length&&crypto.timingSafeEqual(a,b)};
const eq=(a,b)=>{a=Buffer.from(String(a||''));b=Buffer.from(String(b||''));return a.length===b.length&&crypto.timingSafeEqual(a,b)};
const sign=u=>{const b=u+'.'+(Date.now()+7*864e5);return b+'.'+crypto.createHmac('sha256',SECRET).update(b).digest('hex')};
const verify=t=>{const p=String(t||'').split('.');if(p.length!==3)return null;const b=p[0]+'.'+p[1];return eq(p[2],crypto.createHmac('sha256',SECRET).update(b).digest('hex'))&&+p[1]>Date.now()?p[0]:null};
// ---- provider local (para VPS Oracle: troque só este objeto, ex. docker/ssh)
const procs={},rtok={};
const Local={
 running:s=>!!procs[s.id],
 start(s){
  if(procs[s.id]){if(s.desired===false)throw Error('O servidor ainda está a parar. Tente outra vez em alguns segundos.');return}const used=db.servers.filter(x=>procs[x.id]).reduce((a,x)=>a+PLANS[x.plan].ram,0);if(s.plan!=='owner'&&used+PLANS[s.plan].ram>BUDGET)throw Error('Servidor cheio de momento. Tente mais tarde.');const dir=path.join(BOTS,s.id);if(!fs.existsSync(dir))throw Error('Faça upload do ZIP do bot primeiro');
  const sh=(c)=>spawn('sh',['-c',c],{cwd:dir,env:{...(s.env||{}),PATH:process.env.PATH,HOME:dir,LANG:'C.UTF-8',PYTHONUNBUFFERED:'1',PORT:String(s.port),SERVER_URL:urlOf(s),PUBLIC_URL:urlOf(s),NODE_OPTIONS:PLANS[s.plan].ram?'--max-old-space-size='+Math.floor(PLANS[s.plan].ram*0.7):''},detached:true});
  const has=f=>fs.existsSync(path.join(dir,f));
  let cmd=null; // deteta sozinho como instalar e arrancar o bot
  if(has('package.json')){let pj={};try{pj=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'))}catch{}
   const run=pj.scripts&&pj.scripts.start?'npm start':pj.main&&/^[\w./-]+$/.test(pj.main)&&has(pj.main)?'node '+pj.main:has('index.js')?'node index.js':has('server.js')?'node server.js':has('bot.js')?'node bot.js':null;
   if(run)cmd='(test node_modules -nt package.json || npm install --omit=dev --no-audit --no-fund) && (node '+JSON.stringify(WP)+' || true) && '+run}
  else{const py=['main.py','bot.py','app.py'].find(has);if(py)cmd=(has('requirements.txt')?'(pip install -r requirements.txt --break-system-packages || pip install -r requirements.txt) && ':'')+'python3 '+py;else if(has('index.js'))cmd='node index.js'}
  if(s.startCmd){const inst=has('package.json')?'(test node_modules -nt package.json || npm install --omit=dev --no-audit --no-fund) && ':has('requirements.txt')?'(pip install -r requirements.txt --break-system-packages || pip install -r requirements.txt) && ':'';cmd=inst+(has('package.json')?'(node '+JSON.stringify(WP)+' || true) && ':'')+s.startCmd}
   if(!cmd)throw Error('Não encontrei package.json, index.js ou main.py');
  try{if(fs.statSync(path.join(dir,'.bot.log')).size>2e6)fs.truncateSync(path.join(dir,'.bot.log'))}catch{}
  const lf=fs.createWriteStream(path.join(dir,'.bot.log'),{flags:'a'});lf.write('\n[portal] A preparar e iniciar o bot... na primeira vez pode demorar 1-3 minutos (instala dependências).\n');
  const D=E.PROVIDER==='docker';if(D)try{require('child_process').spawnSync('docker',['rm','-f','pmh-'+s.id],{stdio:'ignore',timeout:15000})}catch{}const p=D?spawn('docker',['run','--rm','-i','--name','pmh-'+s.id,...(PLANS[s.plan].ram?['--memory='+PLANS[s.plan].ram+'m','--cpus='+(E.BOT_CPUS||'0.5')]:[]),'--pids-limit=256','--user',process.getuid()+':'+process.getgid(),'-e','HOME=/app','-e','PYTHONUNBUFFERED=1',...(PLANS[s.plan].ram?['-e','NODE_OPTIONS=--max-old-space-size='+Math.floor(PLANS[s.plan].ram*0.7)]:[]),'-p','127.0.0.1:'+s.port+':'+s.port,...Object.entries(s.env||{}).flatMap(([k,v])=>['-e',k+'='+v]),'-e','PORT='+s.port,'-e','SERVER_URL='+urlOf(s),'-e','PUBLIC_URL='+urlOf(s),'-v',dir+':/app','-v',WAPATCH+':/wa-patch.js:ro','-w','/app','node:'+([18,20,22].includes(s.node)?s.node:20)+'-bookworm','sh','-c',cmd]):sh(cmd);p.stdout.pipe(lf,{end:false});p.stderr.pipe(lf,{end:false});procs[s.id]=p;s.desired=true;s.startedAt=Date.now();save();lf.on('error',()=>{});if(p.stdin)p.stdin.on('error',()=>{});p.on('error',e=>{delete procs[s.id];try{lf.write('\n[erro ao arrancar: '+e.message+']\n')}catch{}setTimeout(()=>{try{lf.end()}catch{}},2000)});
  p.on('exit',c=>{delete procs[s.id];lf.write(`\n[processo terminou: ${c}]\n`);
   const cur=db.servers.find(x=>x.id===s.id);
   if(cur&&cur.desired&&cur.mode==='auto'&&cur.expires>Date.now()){cur.fails=Date.now()-cur.startedAt<60000?(cur.fails||0)+1:0;
    if(cur.fails>=5){cur.desired=false;lf.write('\n[PARADO: o bot falhou 5 vezes seguidas. Corrija o erro acima e carregue em Ligar]\n');log('Parado por erros repetidos: '+cur.name);save()}
    else setTimeout(()=>{if(cur.desired&&cur.expires>Date.now())try{Local.start(cur)}catch{}},Math.min(5000*2**cur.fails,3e5))}
   setTimeout(()=>{try{lf.end()}catch{}},2000)});
 },
 stop(s){s.desired=false;rtok[s.id]=0;save();const p=procs[s.id];if(p){if(E.PROVIDER==='docker')execFile('docker',['stop','-t','5','pmh-'+s.id],()=>{});else{const kg=g=>{try{process.kill(-p.pid,g)}catch{}};kg('SIGTERM');setTimeout(()=>kg('SIGKILL'),5000)}}}
};
const Provider=Local; // PROVIDER=local
const stopWait=async s=>{Local.stop(s);for(let i=0;i<100&&procs[s.id];i++)await new Promise(r=>setTimeout(r,100))};
if(E.PROVIDER!=='docker')console.warn('[portal] AVISO: PROVIDER!=docker — os bots correm sem isolamento e podem ler db.json e as variáveis do portal. Use PROVIDER=docker em produção.');
// ---- app
const app=express();app.set('trust proxy',1);
const hits={};const limit=(req,res,next)=>{const n=Date.now();hits[req.ip]=(hits[req.ip]||[]).filter(t=>n-t<6e5);if(hits[req.ip].length>=15)return res.status(429).json({e:'Muitas tentativas. Espere 10 minutos.'});hits[req.ip].push(n);next()};
app.use((q,r,n)=>{r.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin'});n()});
const page=(t,b)=>`<meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${t}</title><body style="font:16px/1.6 system-ui;background:#0a0f1e;color:#eef2ff;max-width:700px;margin:auto;padding:20px"><h1>${t}</h1>${b}<p><a style="color:#60a5fa" href="/">← Voltar</a></p>`;
app.get('/termos',(q,r)=>r.send(page('Termos de Uso — PORTAL MOZ HOST',`<ol><li><b>Serviço.</b> Hospedagem de bots por planos de 1, 7, 15 e 30 dias. O plano pago ativa depois de o dono confirmar o comprovativo.</li><li><b>Pagamento.</b> Transferência em Metical (MT). Planos ativados não são reembolsáveis, salvo falha do serviço.</li><li><b>Uso permitido.</b> É proibido hospedar spam, burlas, malware, ataques, conteúdo ilegal ou que viole direitos de terceiros.</li><li><b>Responsabilidade.</b> O conteúdo e o funcionamento do bot são do cliente.</li><li><b>Suspensão.</b> Servidores que abusem de recursos ou violem estas regras podem ser parados ou apagados sem aviso.</li><li><b>Expiração e inatividade.</b> Quando o plano acaba o servidor desliga. Contas sem uso durante 15 dias são apagadas com todos os ficheiros.</li><li><b>Disponibilidade.</b> Fazemos o possível para manter os bots online, sem garantia de 100%. Os bots podem reiniciar para libertar memória.</li><li><b>Alterações.</b> Estes termos podem mudar; continuar a usar o serviço significa aceitar.</li></ol>`)));
app.get('/privacidade',(q,r)=>r.send(page('Política de Privacidade — PORTAL MOZ HOST',`<ul><li><b>Dados guardados:</b> número de telefone ou email, senha (guardada cifrada), ficheiros do bot, logs do bot, comprovativos de pagamento e datas de acesso.</li><li><b>Para quê:</b> criar a conta, ligar os bots, confirmar pagamentos e dar suporte.</li><li><b>Partilha:</b> não vendemos nem partilhamos os teus dados. Só o dono do portal vê comprovativos e a lista de servidores.</li><li><b>Eliminação:</b> contas inativas há 15 dias são apagadas automaticamente. Podes pedir a eliminação ao dono a qualquer momento.</li><li><b>Segurança:</b> senhas cifradas, sessões assinadas e limite de tentativas de entrada. Nenhum sistema é 100% seguro; não ponhas dados sensíveis nos bots.</li></ul>`)));
app.get('/health',(q,r)=>r.send('ok v7')); // use no UptimeRobot a cada 5 min no Render grátis
// proxy HTTP de cada servidor: /s/:id/*
app.use('/c/:slug/:name',(req,res)=>{const u=db.users.find(x=>x.slug===req.params.slug),uid=req.params.slug==='dono'?'owner':u&&u.id;proxy(uid&&db.servers.find(x=>x.uid===uid&&x.name===req.params.name),req,res)});
app.get('/c/:slug',(req,res)=>{const u=db.users.find(x=>x.slug===req.params.slug);if(!u)return res.sendStatus(404);
 res.send('<meta charset=utf-8><body style="font:16px system-ui;background:#0b1020;color:#eef2ff;padding:20px"><h2>PORTAL MOZ HOST</h2>'+db.servers.filter(s=>s.uid===u.id).map(s=>`<p><a style="color:#60a5fa" href="${urlOf(s)}">${s.name}</a> ${Provider.running(s)?'🟢':'🔴'}</p>`).join(''))});
app.use('/s/:id',(req,res)=>proxy(db.servers.find(x=>x.id===req.params.id),req,res));
function proxy(s,req,res){
 if(!s||!Provider.running(s))return res.status(503).send('Servidor desligado');
 const pr=http.request({host:'127.0.0.1',port:s.port,path:req.url||'/',method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
 pr.on('error',()=>res.status(502).send('Bot sem resposta'));req.pipe(pr);
}
app.use(express.json({limit:'10mb'}));// há 2 index.html (raiz e public): usa sempre o de versão mais nova (marcador <!--v:N-->)
const pickIndex=()=>{const a=path.join(__dirname,'index-v7.html'),b=path.join(__dirname,'public','index.html'),v=f=>{try{const m=fs.readFileSync(f,'utf8').match(/<!--v:(\d+)-->/);return m?+m[1]:0}catch{return -1}};return v(b)>v(a)?b:a};
app.get('/',(q,r,n)=>{const f=pickIndex();if(!fs.existsSync(f))return n();r.set('Cache-Control','no-store');r.sendFile(f)});
app.use(express.static(path.join(__dirname,'public')));
const up=multer({dest:TMP,limits:{fileSize:(+E.MAX_ZIP_MB||100)*1024*1024}});
const auth=(req,res,next)=>{const u=verify((req.headers.authorization||'').slice(7));if(!u)return res.status(401).json({e:'Sessão inválida'});req.uid=u;const x=db.users.find(y=>y.id===u);if(u!=='owner'&&!x)return res.status(401).json({e:'Sessão expirada. Entre outra vez.'});if(x)x.seen=Date.now();next()};
const owner=(req,res,next)=>auth(req,res,()=>req.uid==='owner'?next():res.status(403).json({e:'Só o dono'}));
const pub=s=>({id:s.id,name:s.name,plan:s.plan,planName:PLANS[s.plan].name,ram:PLANS[s.plan].ram,mode:s.mode,expires:s.expires,active:s.expires>Date.now(),now:Date.now(),envText:Object.entries(s.env||{}).map(([k,v])=>k+'='+v).join('\n'),startCmd:s.startCmd||'',restartH:s.restartH===undefined?null:s.restartH,node:s.node||20,online:Provider.running(s),crashed:(s.fails||0)>=5&&!Provider.running(s),url:urlOf(s),port:s.port,hasBot:fs.existsSync(path.join(BOTS,s.id))});
const mine=(req,res)=>{const s=db.servers.find(x=>x.id===req.params.id&&(x.uid===req.uid||req.uid==='owner'));if(!s)res.status(404).json({e:'Servidor não encontrado'});return s};
try{require('./wa-connect')({app,auth,limit,mine,BOTS,Provider,stopWait})}catch(e){console.warn('[portal] wa-connect desligado:',e.message)}
app.get('/api/config',(q,r)=>r.json({google:E.GOOGLE_CLIENT_ID||null,pay:payInfo(),support:supportNo(),phone:db.settings.phoneLogin!==false}));
app.post('/api/google',async(req,res)=>{try{ // login Google: valida o token e confere o Client ID
 const j=await fetch('https://oauth2.googleapis.com/tokeninfo?id_token='+encodeURIComponent(req.body.credential)).then(r=>r.json());
 if(!E.GOOGLE_CLIENT_ID||j.aud!==E.GOOGLE_CLIENT_ID||String(j.email_verified)!=='true')return res.status(401).json({e:'Login Google inválido'});
 const u=db.users.find(x=>x.email===j.email)||newUser({email:j.email});u.seen=Date.now();save();res.json({token:sign(u.id),who:j.email})}catch{res.status(500).json({e:'Falha no Google'})}});
app.get('/api/owner/backup',(req,res,next)=>owner(req,res,()=>res.json(db))); // guarde cópia no Render grátis
app.post('/api/owner/users/:slug/reset',owner,(req,res)=>{const u=db.users.find(x=>x.slug===req.params.slug);if(!u)return res.sendStatus(404);u.reset={code:String(crypto.randomInt(100000,999999)),exp:Date.now()+18e5};save();res.json({code:u.reset.code})});
app.post('/api/reset',limit,(req,res)=>{const{phone,code,password}=req.body,u=db.users.find(x=>x.phone===String(phone||'').replace(/\s/g,''));
 if(!u||!u.reset||u.reset.exp<Date.now()||!eq(code,u.reset.code)||String(password||'').length<6)return res.status(400).json({e:'Código inválido ou expirado'});
 u.pass=hash(password);delete u.reset;save();res.json({ok:true})});
app.post('/api/owner/users/:slug/delete',owner,(req,res)=>{const u=db.users.find(x=>x.slug===req.params.slug);if(!u)return res.sendStatus(404);
 db.servers.filter(s=>s.uid===u.id).forEach(s=>{Provider.stop(s);rmBot(s.id)});
 db.servers=db.servers.filter(s=>s.uid!==u.id);db.users=db.users.filter(x=>x!==u);log('Conta apagada pelo dono: '+(u.phone||u.email));res.json({ok:true})});
app.post('/api/owner/servers/:id/extend',owner,(req,res)=>{const s=db.servers.find(x=>x.id===req.params.id);if(!s)return res.sendStatus(404);
 const d=Math.min(Math.max(+req.body.days||0,0),365);s.expires=Math.max(s.expires,Date.now())+d*864e5;log(`+${d} dias em ${s.name}`);res.json({ok:true})});
app.get('/api/plans',(q,r)=>r.json(Object.fromEntries(Object.entries(PLANS).filter(([k])=>k!=='owner'))));
app.post('/api/login',limit,(req,res)=>{
 if(db.settings.phoneLogin===false)return res.status(403).json({e:'Entrada por número desligada. Use o Google.'}); // entra com número + senha; cria conta se não existir
 const phone=String(req.body.phone||'').replace(/\s/g,''),pw=String(req.body.password||'');
 if(!/^\+?\d{9,13}$/.test(phone)||pw.length<6)return res.status(400).json({e:'Número válido e senha com 6+ caracteres'});
 let u=db.users.find(x=>x.phone===phone);
 if(!u){if(db.users.filter(x=>x.ip===req.ip&&Date.now()-x.created<864e5).length>=3)return res.status(429).json({e:'Muitas contas criadas deste aparelho. Tente amanhã.'});u=newUser({phone,pass:hash(pw),ip:req.ip})}
 else if(!check(pw,u.pass))return res.status(401).json({e:'Senha incorreta'});
 u.seen=Date.now();save();res.json({token:sign(u.id),phone});
});
app.post('/api/owner/login',limit,(req,res)=>{
 const{user,pass,pin}=req.body;
 if(ownerOk&&eq(String(user||'').trim().toLowerCase(),String(E.OWNER_USER).toLowerCase())&&eq(pass,E.OWNER_PASS)&&eq(pin,E.OWNER_PIN))return res.json({token:sign('owner')});
 res.status(401).json({e:'Dados do dono incorretos'});
});
app.get('/api/payments',auth,(req,res)=>res.json(db.payments.filter(p=>p.uid===req.uid).sort((a,b)=>b.t-a.t).slice(0,50).map(p=>({id:p.id,server:(db.servers.find(s=>s.id===p.sid)||{}).name,plan:p.plan,amount:p.amount,status:p.status,t:p.t}))));
app.get('/api/servers',auth,(req,res)=>res.json(db.servers.filter(s=>s.uid===req.uid).map(pub)));
app.post('/api/servers',auth,(req,res)=>{
 let{name,plan}=req.body;const u=db.users.find(x=>x.id===req.uid);
 name=String(name||'').trim().toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,30)||'bot-'+crypto.randomBytes(2).toString('hex');if(name.length<3)name+='-bot';
 if(!/^[a-z0-9-]{3,30}$/.test(name||''))return res.status(400).json({e:'Nome: 3-30 letras minúsculas, números ou hífen'});
 if(!PLANS[plan]||plan==='owner')return res.status(400).json({e:'Plano inválido'});
 if(E.MAX_SERVERS&&db.servers.filter(x=>x.uid===u.id).length>=+E.MAX_SERVERS)return res.status(400).json({e:'Limite de servidores por conta atingido'});
 if(db.servers.some(x=>x.uid===u.id&&x.name===name))return res.status(400).json({e:'Já tens um servidor com esse nome'});
 if(plan==='trial'&&u.trialUsed)return res.status(400).json({e:'Teste grátis já usado'});
 const s={id:id(),uid:u.id,name,plan,mode:'auto',port:(()=>{let p=20000;while(db.servers.some(x=>x.port===p))p++;return p})(),expires:0,created:Date.now()};
 if(plan==='trial'){s.expires=Date.now()+864e5;u.trialUsed=true}
 db.servers.push(s);save();res.json(pub(s));
});
app.post('/api/servers/:id/pay',auth,up.single('proof'),(req,res)=>{ // enviar comprovativo
 res.on('finish',()=>{if(req.file)fs.rmSync(req.file.path,{force:true})});const s=mine(req,res);if(!s)return;const plan=req.body.plan;
 if(!PLANS[plan]||!PLANS[plan].price)return res.status(400).json({e:'Escolha um plano pago'});
 if(!req.file)return res.status(400).json({e:'Anexe o comprovativo'});
 const p={id:id(),sid:s.id,uid:s.uid,plan,amount:PLANS[plan].price,ref:String(req.body.ref||'').replace(/[<>"'&]/g,'').slice(0,60),status:'pending',t:Date.now()};
 fs.renameSync(req.file.path,path.join(PROOFS,p.id));db.payments.push(p);log('Comprovativo '+p.amount+'MT de '+s.name);res.json({ok:true});
});
app.post('/api/servers/:id/upload',auth,up.single('zip'),async(req,res)=>{
 res.on('finish',()=>{if(req.file)fs.rmSync(req.file.path,{force:true})});const s=mine(req,res);if(!s)return;if(!req.file)return res.status(400).json({e:'Envie um .zip'});const kd=path.join(TMP,'keep-'+s.id);
 try{
  const z=new AdmZip(req.file.path),dir=path.join(BOTS,s.id);
  if(z.getEntries().reduce((a,e)=>a+e.header.size,0)>(+E.MAX_UNZIP_MB||500)*1048576)throw Error('ZIP grande demais depois de extrair (máx. 500 MB)');
  Provider.stop(s);
  await stopWait(s);fs.rmSync(kd,{recursive:true,force:true});fs.mkdirSync(kd,{recursive:true});for(const n of KD){try{fs.renameSync(path.join(dir,n),path.join(kd,n))}catch{}}const keep={};for(const f of ['auth.json','db.json','data.json']){try{keep[f]=fs.readFileSync(path.join(dir,f))}catch{}} // não perder sessão/dados do bot ao reenviar o ZIP
  fs.rmSync(dir,{recursive:true,force:true});fs.mkdirSync(dir,{recursive:true});
  for(const e of z.getEntries()){const t=path.resolve(dir,e.entryName);if(!t.startsWith(dir+path.sep))throw Error('ZIP inválido');
   if(e.isDirectory)fs.mkdirSync(t,{recursive:true});else{fs.mkdirSync(path.dirname(t),{recursive:true});fs.writeFileSync(t,e.getData())}}
  const ents=fs.readdirSync(dir).filter(x=>x!=='__MACOSX');
  if(ents.length===1&&fs.statSync(path.join(dir,ents[0])).isDirectory()){const sub=path.join(dir,ents[0]),tmp=path.join(dir,'.__sub');fs.renameSync(sub,tmp);fs.readdirSync(tmp).forEach(f=>fs.renameSync(path.join(tmp,f),path.join(dir,f)));fs.rmdirSync(tmp)}
  for(const f in keep)if(!fs.existsSync(path.join(dir,f)))fs.writeFileSync(path.join(dir,f),keep[f]);
  res.json({ok:true});
 }catch(x){res.status(400).json({e:x.message})}finally{try{if(fs.existsSync(kd)){const d=path.join(BOTS,s.id);fs.mkdirSync(d,{recursive:true});for(const n of KD)if(!fs.existsSync(path.join(d,n)))try{fs.renameSync(path.join(kd,n),path.join(d,n))}catch{}fs.rmSync(kd,{recursive:true,force:true})}}catch{}fs.rmSync(req.file.path,{force:true})}
});
app.post('/api/servers/:id/:act(start|stop|restart)',auth,(req,res)=>{
 const s=mine(req,res);if(!s)return;
 try{if(req.params.act==='start'){if(s.expires<=Date.now())throw Error('Plano expirado. Renove para ligar.');s.fails=0;Provider.start(s)}else if(req.params.act==='restart'){if(s.expires<=Date.now())throw Error('Plano expirado. Renove para ligar.');s.fails=0;restart(s)}else Provider.stop(s);res.json(pub(s))}catch(x){res.status(400).json({e:x.message})}
});
app.post('/api/servers/:id/console',auth,(req,res)=>{const s=mine(req,res);if(!s)return;const p=procs[s.id];
 if(!p||!p.stdin||!p.stdin.writable)return res.status(400).json({e:'Servidor desligado. Ligue primeiro.'});
 const c=String(req.body.cmd||'').slice(0,500);p.stdin.write(c+'\n');try{fs.appendFileSync(path.join(BOTS,s.id,'.bot.log'),'\n> '+c+'\n')}catch{}res.json({ok:true})});

const BAD_ENV=/^(PATH|HOME|LANG|PORT|PUBLIC_URL|SERVER_URL|NODE_OPTIONS|NODE_.*|LD_.*|DYLD_.*|BOT_DATA_DIR|BOT_CLIENT_CONFIG)$/i;
app.post('/api/servers/:id/env',auth,(req,res)=>{const s=mine(req,res);if(!s)return;const env={};
 for(const l of String(req.body.text||'').split('\n').slice(0,40)){const m=l.match(/^\s*([A-Za-z_][A-Za-z0-9_]{0,40})\s*=\s*(.*)$/);if(!m)continue;if(BAD_ENV.test(m[1]))return res.status(400).json({e:'Nome reservado: '+m[1]});env[m[1]]=m[2].slice(0,500)}
 s.env=env;save();res.json({ok:true})});
app.post('/api/servers/:id/delete',auth,(req,res)=>{const s=mine(req,res);if(!s)return;Provider.stop(s);
 setTimeout(()=>rmBot(s.id),6000);db.servers=db.servers.filter(x=>x!==s);log('Servidor apagado: '+s.name);res.json({ok:true})});
const safe=(s,rel,parentOnly)=>{const dir=path.join(BOTS,s.id);let rd;try{rd=fs.realpathSync(dir)}catch{return null}
 const t=path.resolve(dir,String(rel||''));if(t!==dir&&!t.startsWith(dir+path.sep))return null;
 try{const rp=fs.realpathSync(parentOnly?path.dirname(t):t);if(rp!==rd&&!rp.startsWith(rd+path.sep))return null}catch{return null}return t};
app.get('/api/servers/:id/files',auth,(req,res)=>{const s=mine(req,res);if(!s)return;const t=safe(s,req.query.path);if(!t)return res.json({items:[]});
 try{const items=fs.readdirSync(t,{withFileTypes:true}).filter(d=>d.name!=='.bot.log').slice(0,500).map(d=>{let size=0;try{if(!d.isDirectory())size=fs.statSync(path.join(t,d.name)).size}catch{}return{name:d.name,dir:d.isDirectory(),size}}).sort((a,b)=>b.dir-a.dir||a.name.localeCompare(b.name));res.json({items})}catch{res.json({items:[]})}});
app.post('/api/servers/:id/files/delete',auth,(req,res)=>{const s=mine(req,res);if(!s)return;const dir=path.join(BOTS,s.id);
 for(const p of(Array.isArray(req.body.paths)?req.body.paths:[]).slice(0,200)){const t=safe(s,p,true);if(t&&t!==dir)try{fs.rmSync(t,{recursive:true,force:true})}catch{}}res.json({ok:true})});
app.post('/api/servers/:id/files/clear',auth,(req,res)=>{const s=mine(req,res);if(!s)return;const dir=path.join(BOTS,s.id);Provider.stop(s);
 try{for(const f of fs.readdirSync(dir))if(f!=='.bot.log')fs.rmSync(path.join(dir,f),{recursive:true,force:true})}catch{}res.json({ok:true})});
app.get('/api/servers/:id/download',auth,(req,res)=>{const s=mine(req,res);if(!s)return; // o cliente (e o dono) pode sempre baixar os ficheiros
 const t=safe(s,req.query.path||'');if(!t)return res.status(404).json({e:'Não encontrado'});let st;try{st=fs.statSync(t)}catch{return res.status(404).json({e:'Não encontrado'})}
 if(st.isFile())return res.download(t,path.basename(t));
 const z=new AdmZip(),SKIP=new Set(['node_modules','.bot.log','.npm','.cache']);let total=0;
 const walk=(d,rel)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){if(SKIP.has(e.name)||e.isSymbolicLink())continue;const p=path.join(d,e.name),r=rel?rel+'/'+e.name:e.name;
  if(e.isDirectory())walk(p,r);else{const b=fs.readFileSync(p);total+=b.length;if(total>80*1048576)throw Error('Demasiado grande para um só ZIP (máx. 80 MB sem node_modules). Baixe por partes.');z.addFile(r,b)}}};
 try{walk(t,'');res.set({'Content-Type':'application/zip','Content-Disposition':`attachment; filename="${s.name}-backup.zip"`});res.send(z.toBuffer())}catch(x){res.status(400).json({e:x.message})}});
app.get('/api/servers/:id/file',auth,(req,res)=>{const s=mine(req,res);if(!s)return;const t=safe(s,req.query.path);if(!t||t===path.join(BOTS,s.id))return res.status(404).json({e:'Não encontrado'});
 try{const st=fs.statSync(t);if(!st.isFile()||st.size>1048576)return res.status(400).json({e:'Só ficheiros de texto até 1 MB'});const b=fs.readFileSync(t);if(b.includes(0))return res.status(400).json({e:'Ficheiro binário: não dá para editar'});res.json({content:b.toString('utf8')})}catch{res.status(404).json({e:'Não encontrado'})}});
app.post('/api/servers/:id/file',auth,(req,res)=>{const s=mine(req,res);if(!s)return;const t=safe(s,req.body.path,true),c=req.body.content;
 if(!t||t===path.join(BOTS,s.id)||typeof c!=='string'||c.length>1048576)return res.status(400).json({e:'Pedido inválido'});
 try{let ex=false;try{ex=fs.lstatSync(t)}catch{}if(ex&&(ex.isSymbolicLink()||!ex.isFile()))return res.status(400).json({e:'Não é um ficheiro normal'});fs.mkdirSync(path.dirname(t),{recursive:true});fs.writeFileSync(t,c);res.json({ok:true})}catch(x){res.status(400).json({e:x.message})}});
// dono: baixar tudo, em streaming (sem limite de tamanho)
const tarOut=(res,args,name)=>{res.set({'Content-Type':'application/gzip','Content-Disposition':`attachment; filename="${name}"`});const t=spawn('tar',['czf','-',...args]);t.stdout.pipe(res);t.stderr.on('data',()=>{});t.on('error',()=>res.end());res.on('close',()=>{try{t.kill()}catch{}})};
app.get('/api/owner/download/:id',(req,res)=>{if(verify(req.query.t)!=='owner')return res.sendStatus(401);if(!/^[a-f0-9]+$/.test(req.params.id))return res.sendStatus(400);
 const s=db.servers.find(x=>x.id===req.params.id),dir=path.join(BOTS,req.params.id);if(!s||!fs.existsSync(dir))return res.status(404).send('Sem ficheiros');
 tarOut(res,[...(req.query.full==='1'?[]:['--exclude=./node_modules']),'-C',dir,'.'],`${s.name}-completo.tar.gz`)});
app.get('/api/owner/download-all',(req,res)=>{if(verify(req.query.t)!=='owner')return res.sendStatus(401);
 save();tarOut(res,['--exclude=node_modules','-C',DATA,'bots','db.json'],`portal-tudo-${new Date().toISOString().slice(0,10)}.tar.gz`)});
app.get('/api/servers/:id/logs',auth,(req,res)=>{const s=mine(req,res);if(!s)return;
 try{res.type('text').send(tailLog(path.join(BOTS,s.id,'.bot.log'),20000))}catch{res.type('text').send('Sem logs ainda')}});

// ===== ESTATÍSTICAS DO SERVIDOR (RAM, CPU, disco) — como no Lunes =====
const CLK=(()=>{try{return +require('child_process').execSync('getconf CLK_TCK').toString()||100}catch{return 100}})(),PAGE=(()=>{try{return +require('child_process').execSync('getconf PAGESIZE').toString()||4096}catch{return 4096}})();
const cpuPrev={},duCache={};
function procTree(root){ // soma RAM e tempo de CPU do processo do bot e de todos os filhos
 const all={};try{for(const d of fs.readdirSync('/proc')){if(!/^\d+$/.test(d))continue;try{const st=fs.readFileSync('/proc/'+d+'/stat','utf8'),r=st.slice(st.lastIndexOf(')')+2).split(' ');all[d]={pp:r[1],cpu:(+r[11]+ +r[12])/CLK,rss:+r[21]*PAGE}}catch{}}}catch{return null}
 let rss=0,cpu=0;const seen=new Set([String(root)]);let grow=true;
 while(grow){grow=false;for(const [pid,x] of Object.entries(all))if(!seen.has(pid)&&seen.has(x.pp)){seen.add(pid);grow=true}}
 for(const pid of seen)if(all[pid]){rss+=all[pid].rss;cpu+=all[pid].cpu}
 return{rss,cpu}}
const diskOf=dir=>new Promise(r=>{const c=duCache[dir];if(c&&Date.now()-c.t<20000)return r(c.v);execFile('du',['-sk',dir],{timeout:8000},(e,o)=>{const v=e?(c?c.v:0):(+String(o).split(/\s/)[0]||0)*1024;duCache[dir]={t:Date.now(),v};r(v)})});
const machineMem=()=>{try{const m=fs.readFileSync('/sys/fs/cgroup/memory.max','utf8').trim();if(m!=='max')return +m}catch{}return os.totalmem()};
app.get('/api/servers/:id/stats',auth,async(req,res)=>{const s=mine(req,res);if(!s)return;
 const dir=path.join(BOTS,s.id),p=procs[s.id],plan=PLANS[s.plan].ram,out={nodeVersion:process.version,docker:E.PROVIDER==='docker',online:!!p,ramUsed:0,ramLimit:(plan?plan*1048576:machineMem()),cpu:0,cpuLimit:100,diskUsed:await diskOf(dir),diskFree:0};
 try{const f=fs.statfsSync(DATA);out.diskFree=f.bavail*f.bsize;out.diskTotal=f.blocks*f.bsize}catch{}
 if(p&&E.PROVIDER==='docker'){
  await new Promise(r=>execFile('docker',['stats','--no-stream','--format','{{.MemUsage}}|{{.CPUPerc}}','pmh-'+s.id],{timeout:6000},(e,o)=>{if(!e){const[m,c]=String(o).trim().split('|'),n=+(m.match(/[\d.]+/)||[0])[0],u=(m.match(/[KMG]i?B/i)||['MB'])[0].toUpperCase();out.ramUsed=n*({KIB:1024,KB:1e3,MIB:1048576,MB:1e6,GIB:1073741824,GB:1e9}[u]||1048576);out.cpu=parseFloat(c)||0}r()}));
 }else if(p&&p.pid){const t=procTree(p.pid);if(t){out.ramUsed=t.rss;const now=Date.now(),pr=cpuPrev[s.id];if(pr&&now>pr.t&&t.cpu>=pr.c)out.cpu=Math.min(400,(t.cpu-pr.c)/((now-pr.t)/1000)*100);cpuPrev[s.id]={t:now,c:t.cpu}}}
 res.json(out)});

// ===== ARRANQUE e BACKUPS por servidor =====
const BKD=path.join(DATA,'backups');fs.mkdirSync(BKD,{recursive:true});
const bkDir=id=>path.join(BKD,id),BKN=/^backup-\d{8}-\d{6}\.tar\.gz$/;
const bkList=id=>{try{return fs.readdirSync(bkDir(id)).filter(n=>BKN.test(n)).map(n=>{const st=fs.statSync(path.join(bkDir(id),n));return{name:n,size:st.size,t:st.mtimeMs}}).sort((a,b)=>b.t-a.t)}catch{return[]}};
app.post('/api/servers/:id/startup',auth,(req,res)=>{const s=mine(req,res);if(!s)return;
 const c=String(req.body.cmd||'').trim();if(c.length>300||/[\r\n]/.test(c))return res.status(400).json({e:'Comando inválido (máx. 300 caracteres, numa só linha)'});
 const h=req.body.restartH;let rh;if(h===''||h===null||h===undefined)rh=undefined;else{rh=Math.floor(+h);if(!(rh>=0&&rh<=168))return res.status(400).json({e:'Reinício automático: de 0 a 168 horas'})}
 s.startCmd=c;if(rh===undefined)delete s.restartH;else s.restartH=rh;const nv=+req.body.node;if([18,20,22].includes(nv))s.node=nv;save();res.json(pub(s))});
app.get('/api/servers/:id/backups',auth,(req,res)=>{const s=mine(req,res);if(!s)return;res.json({items:bkList(s.id)})});
app.post('/api/servers/:id/backups',auth,(req,res)=>{const s=mine(req,res);if(!s)return;const dir=path.join(BOTS,s.id);if(!fs.existsSync(dir))return res.status(400).json({e:'Ainda não enviaste o bot'});
 fs.mkdirSync(bkDir(s.id),{recursive:true});const d=new Date(),z=n=>String(n).padStart(2,'0'),name=`backup-${d.getFullYear()}${z(d.getMonth()+1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.tar.gz`,f=path.join(bkDir(s.id),name);
 execFile('tar',['czf',f,'--exclude=node_modules','--exclude=.bot.log','--exclude=.npm','--exclude=.cache','-C',dir,'.'],{timeout:120000},e=>{if(e){try{fs.rmSync(f,{force:true})}catch{}return res.status(500).json({e:'Falha ao criar o backup'})}
  bkList(s.id).slice(3).forEach(b=>{try{fs.rmSync(path.join(bkDir(s.id),b.name),{force:true})}catch{}});res.json({ok:true,name})})});
const bkFile=(req,res)=>{const s=mine(req,res);if(!s)return;if(!BKN.test(req.params.n)){res.sendStatus(400);return}const f=path.join(bkDir(s.id),req.params.n);if(!fs.existsSync(f)){res.sendStatus(404);return}return{s,f}};
app.get('/api/servers/:id/backups/:n/download',auth,(req,res)=>{const b=bkFile(req,res);if(!b)return;res.download(b.f)});
app.post('/api/servers/:id/backups/:n/delete',auth,(req,res)=>{const b=bkFile(req,res);if(!b)return;try{fs.rmSync(b.f,{force:true})}catch{}res.json({ok:true})});
app.post('/api/servers/:id/backups/:n/restore',auth,(req,res)=>{const b=bkFile(req,res);if(!b)return;if(Provider.running(b.s))return res.status(400).json({e:'Pare o servidor antes de restaurar'});
 const dir=path.join(BOTS,b.s.id);try{for(const x of fs.readdirSync(dir))if(x!=='.bot.log')fs.rmSync(path.join(dir,x),{recursive:true,force:true})}catch{}
 fs.mkdirSync(dir,{recursive:true});execFile('tar',['xzf',b.f,'-C',dir],{timeout:120000},e=>e?res.status(500).json({e:'Falha ao restaurar o backup'}):res.json({ok:true}))});
// ---- painel do dono
app.get('/api/owner/overview',owner,(req,res)=>{
 const on=db.servers.filter(s=>Provider.running(s)).length,rev=db.payments.filter(p=>p.status==='approved').reduce((a,p)=>a+p.amount,0);
 res.json({ulist:db.users.map(u=>({phone:u.phone||u.email,slug:u.slug,seen:u.seen,n:db.servers.filter(s=>s.uid===u.id).length})),users:db.users.length,servers:db.servers.length,online:on,revenue:rev,
  list:db.servers.map(s=>({...pub(s),user:s.uid==='owner'?'DONO':(db.users.find(u=>u.id===s.uid)||{}).phone})),
  pending:db.payments.filter(p=>p.status==='pending').map(p=>({...p,server:(db.servers.find(s=>s.id===p.sid)||{}).name,user:(db.users.find(u=>u.id===p.uid)||{}).phone})),
  logs:db.logs.slice(0,30)});
});
app.post('/api/owner/servers',owner,(req,res)=>{const{name,mode}=req.body,mine=db.servers.filter(x=>x.uid==='owner');
 if(!/^[a-z0-9-]{3,30}$/.test(name||''))return res.status(400).json({e:'Nome: 3-30 letras minúsculas, números ou hífen'});
 if(mine.some(x=>x.name===name))return res.status(400).json({e:'Esse nome já existe'});
 let port=20000;while(db.servers.some(x=>x.port===port))port++;
 const s={id:id(),uid:'owner',name,plan:'owner',mode:'auto',port,expires:4e12,created:Date.now()};db.servers.push(s);save();res.json(pub(s))});
app.get('/api/owner/settings',owner,(q,r)=>r.json({plans:Object.fromEntries(Object.entries(PLANS).filter(([k])=>k!=='owner')),pay:payInfo(),support:supportNo(),phoneLogin:db.settings.phoneLogin!==false}));
app.post('/api/owner/settings',owner,(req,res)=>{const b=req.body,out={};
 if(typeof b.phoneLogin==='boolean'){if(!b.phoneLogin&&!E.GOOGLE_CLIENT_ID)return res.status(400).json({e:'Configure o Google primeiro (GOOGLE_CLIENT_ID), senão ninguém consegue entrar.'});db.settings.phoneLogin=b.phoneLogin}
 for(const[k,v]of Object.entries(b.plans||{})){if(!PLANS[k]||k==='owner')continue;
  out[k]={name:String(v.name||PLANS[k].name).slice(0,30),days:Math.min(Math.max(+v.days||PLANS[k].days,1),365),price:k==='trial'?0:Math.max(+v.price||0,0),ram:Math.min(Math.max(+v.ram||PLANS[k].ram,64),8192)}}
 Object.keys(out).forEach(k=>Object.assign(PLANS[k],out[k]));db.settings.plans={...(db.settings.plans||{}),...out};
 if(typeof b.support==='string')db.settings.support=b.support.replace(/\D/g,'').slice(0,15);
 if(typeof b.pay==='string')db.settings.pay=b.pay.slice(0,500);log('Dono alterou planos/pagamento');save();res.json({ok:true})});
app.post('/api/owner/restore',owner,(req,res)=>{const d=req.body.db; // migrar Render -> Oracle
 if(!d||!Array.isArray(d.users)||!Array.isArray(d.servers))return res.status(400).json({e:'Backup inválido'});
 db.servers.forEach(s=>Provider.stop(s));
 Object.assign(db,{users:d.users.map(u=>({...u,seen:Date.now()})),servers:d.servers.map(s=>({...s,desired:false})),payments:d.payments||[],logs:d.logs||[],settings:d.settings||{}});
 for(const[k,v]of Object.entries(db.settings.plans||{}))if(PLANS[k]&&k!=='owner')Object.assign(PLANS[k],v);
 log('Backup restaurado');res.json({ok:true})});
app.get('/api/owner/proof/:pid',(req,res)=>{ // imagem: token via query (para <img>)
 if(verify(req.query.t)!=='owner')return res.sendStatus(401);if(!/^[a-f0-9]+$/.test(req.params.pid))return res.sendStatus(400);
 res.sendFile(path.join(PROOFS,req.params.pid));
});
app.post('/api/owner/payments/:pid/:act(approve|reject)',owner,(req,res)=>{
 const p=db.payments.find(x=>x.id===req.params.pid&&x.status==='pending');if(!p)return res.status(404).json({e:'Não encontrado'});
 if(req.params.act==='approve'){const s=db.servers.find(x=>x.id===p.sid);if(!s){p.status='rejected';log('Comprovativo rejeitado: servidor apagado');save();return res.status(400).json({e:'O servidor já foi apagado; comprovativo rejeitado.'})}s.plan=p.plan;s.expires=Math.max(s.expires,Date.now())+PLANS[p.plan].days*864e5;p.status='approved';log('Aprovado '+p.amount+'MT '+s.name)}
 else{p.status='rejected';log('Rejeitado comprovativo '+p.id)}save();res.json({ok:true});
});
app.post('/api/owner/servers/:id/:act(stop|delete)',owner,(req,res)=>{
 const s=db.servers.find(x=>x.id===req.params.id);if(!s)return res.sendStatus(404);Provider.stop(s);
 if(req.params.act==='delete'){db.servers=db.servers.filter(x=>x!==s);rmBot(s.id);save()}res.json({ok:true});
});
// ---- anti-sono, memória, limpeza de contas inativas
const restart=s=>{Provider.stop(s);const tk=rtok[s.id]=Date.now();setTimeout(()=>{if(rtok[s.id]!==tk||s.expires<=Date.now())return;try{Provider.start(s)}catch(x){log('Falha ao reiniciar '+s.name+': '+x.message)}},7000)};
const RH=+(E.RESTART_HOURS||1);
setInterval(()=>db.servers.filter(s=>Provider.running(s)&&s.mode==='auto'&&s.plan!=='owner').forEach((s,i)=>{const h=s.restartH!==undefined?s.restartH:RH;if(h>0&&Date.now()-s.startedAt>h*36e5)setTimeout(()=>restart(s),i*10000)}),6e4);
const memPct=()=>{try{const r=f=>fs.readFileSync(f,'utf8').trim(),m=r('/sys/fs/cgroup/memory.max');return +r('/sys/fs/cgroup/memory.current')/(m==='max'?os.totalmem():+m)}catch{try{const m=fs.readFileSync('/proc/meminfo','utf8'),g=k=>+m.match(new RegExp(k+':\\s+(\\d+)'))[1];return 1-g('MemAvailable')/g('MemTotal')}catch{return 0}}};
const RAMP=+(E.RAM_RESTART_PCT||0);let lastR=0;setInterval(()=>{if(RAMP>0&&memPct()>RAMP&&Date.now()-lastR>12e4){lastR=Date.now();const s=db.servers.filter(x=>Provider.running(x)).sort((a,b)=>a.startedAt-b.startedAt)[0];if(s){log('RAM alta: a reiniciar '+s.name);restart(s)}}},30000);
if(BASE)setInterval(()=>fetch(BASE+'/health').catch(()=>{}),4*60000); // Render grátis dorme após 15 min sem visitas
setInterval(()=>{const n=Date.now();for(const k in hits){hits[k]=hits[k].filter(t=>n-t<6e5);if(!hits[k].length)delete hits[k]}},6e5);
const purge=()=>{const lim=Date.now()-15*864e5;db.users.filter(u=>(u.seen||u.created)<lim&&!db.servers.some(s=>s.uid===u.id&&(Provider.running(s)||s.expires>Date.now()))).forEach(u=>{
 db.servers.filter(s=>s.uid===u.id).forEach(s=>rmBot(s.id));
 db.servers=db.servers.filter(s=>s.uid!==u.id);db.users=db.users.filter(x=>x!==u);log('Conta inativa 15 dias apagada: '+(u.phone||u.email))});save()};
purge();setInterval(purge,6*36e5);setInterval(()=>db.servers.forEach(s=>{try{const f=path.join(BOTS,s.id,'.bot.log');if(fs.statSync(f).size>5e6)fs.truncateSync(f)}catch{}}),36e5);setInterval(save,3e5);
// ---- expiração + religar após reinício
setInterval(()=>db.servers.forEach(s=>{if(s.expires<=Date.now()&&Provider.running(s)){Provider.stop(s);log('Expirou: '+s.name)}}),60000);
app.use((err,req,res,next)=>{console.error(err);res.status(500).json({e:'Erro no servidor: '+(err.message||'desconhecido')})});
const srv=app.listen(E.PORT||3000,()=>{console.log('PORTAL MOZ HOST ativo');
 db.servers.filter(s=>s.desired&&s.expires>Date.now()).forEach((s,i)=>setTimeout(()=>{try{Provider.start(s)}catch(x){log('Falha ao arrancar '+s.name+': '+x.message)}},i*3000))});
['SIGTERM','SIGINT'].forEach(g=>process.on(g,()=>{save();const ks=Object.keys(procs);ks.forEach(k=>{try{process.kill(-procs[k].pid,'SIGKILL')}catch{}});if(E.PROVIDER==='docker'&&ks.length)try{require('child_process').spawnSync('docker',['rm','-f',...ks.map(k=>'pmh-'+k)],{stdio:'ignore',timeout:15000})}catch{}process.exit(0)}));

// WebSocket através do link do servidor (/c/codigo/nome/ ou /s/id/)
srv.on('upgrade',(req,sock,head)=>{
 const m=(req.url||'').match(/^\/(?:c\/([^/?]+)\/([^/?]+)|s\/([^/?]+))([^]*)$/);if(!m){sock.destroy();return}
 let s;if(m[3])s=db.servers.find(x=>x.id===m[3]);else{const u=db.users.find(x=>x.slug===m[1]),uid=m[1]==='dono'?'owner':u&&u.id;s=uid&&db.servers.find(x=>x.uid===uid&&x.name===m[2])}
 if(!s||!Provider.running(s)){sock.destroy();return}
 const c=net.connect(s.port,'127.0.0.1',()=>{const r=m[4]||'/';let h=`${req.method} ${r[0]==='/'?r:'/'+r} HTTP/1.1\r\n`;for(let i=0;i<req.rawHeaders.length;i+=2)h+=req.rawHeaders[i]+': '+req.rawHeaders[i+1]+'\r\n';c.write(h+'\r\n');if(head&&head.length)c.write(head);sock.pipe(c);c.pipe(sock)});
 c.on('error',()=>sock.destroy());sock.on('error',()=>c.destroy())});

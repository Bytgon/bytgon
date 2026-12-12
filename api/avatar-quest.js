// /api/avatar-quest.js — v1 "Dragon Quest" (capa de gamificación del avatar)
// ============================================================================
// NO toca admin-avatar.js (que sigue generando el arte). Esta capa calcula la
// PROGRESIÓN del dragón a partir de datos REALES que ya tenemos:
//   · Tokens gestionados por Bytgon  → data/ai-usage/*.jsonl (in+out)  → XP/nivel
//   · Proveedores/modelos usados, días activos, nº de tareas            → medallas
//   · Dominios tocados (code/design/video/finance/…)                    → pericia
//     (el agente los registra con avatar_award; también se derivan solos)
// Persiste en memory/avatar/quest.json (acumulador). Al subir de nivel, propone
// una evolución (ageDelta) que el cliente/agente ejecuta vía /api/admin-avatar.
//
// GET  ?action=state                     → estado completo (nivel, XP, medallas, pericia)
// POST ?action=award  {domain, amount?, language?, achievement?, xp?}  → suma pericia
// POST ?action=evolve {reason?, ageDelta?}  → marca nivel reclamado, devuelve ageDelta
// GET  ?action=catalog                   → catálogo de medallas/niveles (para la UI)
// Auth: Firebase ID token + ADMIN_EMAILS (idéntico al resto de endpoints admin).
//
// ═══ v145 · XP REAL (aditivo — nada de lo anterior se rompe) ═══════════
// · EXPERIENCIA = tokens REALES de entrada + salida (1 token = 1 XP) ⊕ XP de
//   quests/logros REALES y contabilizables (libro mayor memory/xp/ledger.json).
// · NIVEL con la curva clásica de los juegos de rol:
//       exp(L) = 50/3 · (L³ − 6L² + 17L − 12)   → 0·100·200·400·800·1500·2600·4200…
//   (la curva clásica exacta; el nivel viejo por tokens queda como legacy_level).
// · SKILLS por dominio (base 10, coste geométrico b=1.1) y
//   🔮 NIVEL MÁGICO desde los tokens de SALIDA (el "maná" que habla el dragón).
// · QUESTS con recompensas fijas derivadas de ARTEFACTOS reales de la central:
//   dragones eclosionados y etapas del juego (memory/game/*), diarios, huevos
//   Génesis, misiones del cron, deploys del Launch Lab, evoluciones.
// · POST ?action=award_paired {code, source, kind, xp, detail, key} — la RED
//   SOCIAL y el JUEGO suman logros con el MISMO código de emparejamiento del
//   puente (memory/.desktop/game-devices.json). Idempotente por `key`, sin
//   Firebase, CORS abierto (fire-and-forget desde la web: jamás bloquea nada).
// · Tres plataformas, un libro: fuentes agent · game · social, todo derivado,
//   nada inventado, nada se pisa (xp_floor monótono como tokens_floor).
// ============================================================================

export const config = { runtime: 'nodejs', maxDuration: 30 };

import fs from 'node:fs';                                    /* v145 */
import path from 'node:path';                                /* v145 */
import crypto from 'node:crypto';                            /* v145 */

const QUEST_PATH = 'memory/avatar/quest.json';
const USAGE_DIR = 'data/ai-usage';
const MANIFEST_PATH = 'memory/avatars/manifest.json';
const LEDGER_PATH = 'memory/xp/ledger.json';                 /* v145 */

/* ---------- Firebase verify — v167: verificador COMPARTIDO (api/_bytgon_auth.js) ----------
   Acepta Google/Firebase, el 🎫 Pase de Casa (clave local, sin depender de
   ADMIN_EMAILS) y la sesión del Desktop, con la rotación de claves de Google
   ya resuelta. Antes este archivo tenía su propia copia sin esos arreglos y
   tras un restart el Dragon Lab se quedaba en «Unknown key» / «Not allowed». */
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
async function authAdmin(req){
  try{
    const a = await verifyFirebaseHeaderOrThrow(req);
    const email=(a.email||'').toLowerCase();
    if(!a.payload.__ownerLocal && !a.payload.email_verified) throw Object.assign(new Error('Not allowed: '+email),{status:403});
    return {email};
  }catch(e){
    if(e.status) throw e;
    const msg=String(e?.message||e);
    if(/misconfig/i.test(msg)) throw Object.assign(new Error('Server not configured'),{status:500});
    if(/not admin/i.test(msg)) throw Object.assign(new Error(msg),{status:403});
    throw Object.assign(new Error(/Unauthorized/i.test(msg)?msg:'Invalid token: '+msg),{status:401});
  }
}

/* ---------- GitHub ---------- */
async function gh(path,{method='GET',token,body}={}){ const r=await fetch(`https://api.github.com${path}`,{method,headers:{'Authorization':`Bearer ${token}`,'Accept':'application/vnd.github+json','User-Agent':'bytgon-avatar-quest','X-GitHub-Api-Version':'2022-11-28',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}); const t=await r.text(); let d; try{d=t?JSON.parse(t):null;}catch{d=t;} if(!r.ok)throw Object.assign(new Error(`GH ${r.status}: ${(d&&d.message)||String(t).slice(0,160)}`),{status:r.status}); return d; }
const enc = p => encodeURIComponent(p).replace(/%2F/g,'/');
async function readJson(repo,branch,path,token,def){ try{ const d=await gh(`/repos/${repo}/contents/${enc(path)}?ref=${encodeURIComponent(branch)}`,{token}); return {json:JSON.parse(Buffer.from(d.content||'','base64').toString('utf8')||'null')??def, sha:d.sha}; }catch(e){ if(e.status===404)return {json:def,sha:null}; throw e; } }
async function writeJson(repo,branch,path,obj,msg,token,sha){ return gh(`/repos/${repo}/contents/${enc(path)}`,{method:'PUT',token,body:{message:msg,branch,sha:sha||undefined,content:Buffer.from(JSON.stringify(obj,null,2),'utf8').toString('base64')}}); }
async function listDir(repo,branch,path,token){ try{ const d=await gh(`/repos/${repo}/contents/${enc(path)}?ref=${encodeURIComponent(branch)}`,{token}); return Array.isArray(d)?d:[]; }catch(e){ if(e.status===404)return []; throw e; } }

/* ═══ v145 · Disco de la central (VPS/Desktop) — lecturas de artefactos REALES.
   Mismo ROOT que api/game-bridge.js. En Vercel (sin disco) todo degrada a 0
   con elegancia: suma cuando está, no resta cuando falta. ═══ */
function ROOT(){ return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function diskJson(rel, def){ try{ return JSON.parse(fs.readFileSync(path.join(ROOT(), rel), 'utf8')); }catch{ return def; } }
function diskLines(rel){ try{ return fs.readFileSync(path.join(ROOT(), rel), 'utf8').split('\n').filter(l=>l.trim()).length; }catch{ return 0; } }
function diskList(rel){ try{ return fs.readdirSync(path.join(ROOT(), rel)); }catch{ return []; } }
/* Código de emparejamiento — EXACTAMENTE la validación del puente (id.secret,
   sha256 vs secretHash, kind 'game', no revocado). Solo LECTURA: aquí no se
   toca lastSeen para no escribir en el archivo del puente. */
function validPairCode(code){
  const c = String(code || '').trim();
  const dot = c.indexOf('.');
  if(dot < 1) return null;
  const id = c.slice(0, dot), secret = c.slice(dot + 1);
  const store = diskJson('memory/.desktop/game-devices.json', { devices: [] });
  const dev = (store.devices || []).find(d => d.id === id && !d.revoked && d.kind === 'game');
  if(!dev || sha256(secret) !== dev.secretHash) return null;
  return dev;
}

/* ---------- Señales reales desde el ledger de tokens (v74: + derivación
   automática de pericia por dominio, modelos locales Byt/Génesis y huevos;
   v145: tokens de ENTRADA y SALIDA por separado — completamente reales) ---------- */
function purposeDomain(p){
  const s=String(p||'').toLowerCase();
  if(/image|img/.test(s)) return 'design';
  if(/video/.test(s)) return 'video';
  if(/music|audio|tts|stt|transcrib/.test(s)) return 'music';
  if(/3d|mesh|studio3d/.test(s)) return 'threed';
  if(/vision/.test(s)) return 'research';
  if(/council|agent:/.test(s)) return 'ai';
  return null;
}
async function readSignals(repo,branch,token){
  let tokens=0, events=0, tasks=0, localEvents=0;
  let tokens_in=0, tokens_out=0;                             /* v145 */
  const providers=new Set(), models=new Set(), days=new Set();
  const domCounts={};
  const tally=(ev)=>{
    events++; tokens += (Number(ev.in)||0)+(Number(ev.out)||0);
    tokens_in += Number(ev.in)||0; tokens_out += Number(ev.out)||0;   /* v145 */
    if(ev.provider){ providers.add(ev.provider); if(/byt|local|webllm|genesis|ollama|llama\.?cpp/i.test(String(ev.provider))) localEvents++; }
    if(ev.model)models.add(ev.model);
    if(ev.src&&/cron/i.test(ev.src))tasks++;
    if(ev.ts)days.add(new Date(ev.ts).toISOString().slice(0,10));
    const dm=purposeDomain(ev.purpose||ev.kind); if(dm) domCounts[dm]=(domCounts[dm]||0)+1;
  };
  /* v189 · DISCO PRIMERO: el libro de uso vive en data/ai-usage/ del servidor (lib/usage-ledger.js); GitHub solo si no hay disco */
  let fromDisk=false;
  try{ const L=(await import('../lib/usage-ledger.js')).default; const dir=path.join(process.env.BYTGON_PROJECT_ROOT||process.cwd(),'data','ai-usage'); if(fs.existsSync(dir)){ for(const ev of L.read({days:400,limit:400000})) tally(ev); fromDisk=true; } }catch{}
  if(!fromDisk){
    const files = (await listDir(repo,branch,USAGE_DIR,token)).filter(f=>f.type==='file'&&/\.jsonl$/i.test(f.name)).sort((a,b)=>b.name.localeCompare(a.name)).slice(0,18);
    for(const f of files){
      try{
        const d=await gh(`/repos/${repo}/contents/${enc(USAGE_DIR+'/'+f.name)}?ref=${encodeURIComponent(branch)}`,{token});
        const text=Buffer.from(d.content||'','base64').toString('utf8');
        for(const line of text.split('\n')){ if(!line.trim())continue; let ev; try{ev=JSON.parse(line);}catch{continue;} tally(ev); }
      }catch{}
    }
  }
  if(tasks>0) domCounts.automation=Math.max(domCounts.automation||0,tasks);
  if(localEvents>0) domCounts.ai=(domCounts.ai||0)+localEvents;
  /* huevos Génesis guardados en la central (v65 genesis-store) */
  let eggs=0;
  try{ eggs=(await listDir(repo,branch,'models/bytgon-genesis/eggs',token)).filter(f=>f.type==='file'&&/\.bytgon$/i.test(f.name)&&!/snapshot/i.test(f.name)).length; }catch{}
  /* pericia DERIVADA (suelo automático): la actividad REAL siempre cuenta,
     aunque nadie llame a avatar_award. floor = eventos/3 (monótono, sin inflar). */
  const derived={};
  for(const [k,v] of Object.entries(domCounts)) derived[k]=Math.floor(v/3);
  return { tokens, tokens_in, tokens_out, events, tasks, providers:providers.size, models:models.size, active_days:days.size, local_events:localEvents, eggs, derived };
}

/* ═══ v145 · Quests REALES desde artefactos de la central (disco; idempotente:
   se recalcula de lo que EXISTE, jamás se infla). Recompensas fijas de quest,
   la caza (tokens) manda a la larga; las quests impulsan. ═══ */
const QUEST_BOUNTY = { game_dragon: 5000, game_stage: 3000, diary_line: 25, egg: 2000, cron_task: 50, evolution: 500, deploy: 1000 };
async function readQuestBounties(signals, quest){
  const out = { game: 0, agent: 0, detail: {} };
  try{
    const reg = diskJson('memory/game/dragons.json', null);
    const dragons = (reg && Array.isArray(reg.dragons)) ? reg.dragons : [];
    const stagesSum = dragons.reduce((s,d)=>s+(Number(d.stage)||0),0);
    let diaryLines = 0;
    for(const f of diskList('memory/game/dragons').filter(n=>/\.jsonl$/i.test(n)).slice(0,60)) diaryLines += diskLines('memory/game/dragons/'+f);
    out.detail.game_dragons = dragons.length;
    out.detail.game_stages = stagesSum;
    out.detail.diary_lines = diaryLines;
    out.detail.game_linked = !!diskJson('memory/game/state.json', null);
    out.game = dragons.length*QUEST_BOUNTY.game_dragon + stagesSum*QUEST_BOUNTY.game_stage + diaryLines*QUEST_BOUNTY.diary_line;
  }catch{ }
  let deploys = 0;
  try{ const de = await import('../lib/deploy-engine.js'); const apps = de.listApps ? de.listApps() : []; for(const a of (apps||[])) deploys += ((a.releases||[]).filter(r=>r.ok!==false).length); }catch{}
  const evolutions = (quest && quest.stats && quest.stats.evolutions) || 0;
  out.detail.deploys = deploys;
  out.detail.eggs = signals.eggs||0;
  out.detail.cron_tasks = signals.tasks||0;
  out.detail.evolutions = evolutions;
  out.agent = (signals.eggs||0)*QUEST_BOUNTY.egg + (signals.tasks||0)*QUEST_BOUNTY.cron_task + evolutions*QUEST_BOUNTY.evolution + deploys*QUEST_BOUNTY.deploy;
  return out;
}
function emptyLedger(){ return { totals:{ agent:0, game:0, social:0 }, keys:[], entries:[] }; }

/* ---------- Curva de nivel (legacy v1 — se conserva como referencia) ---------- */
function needTokens(L){ return Math.round(20000 * Math.pow(Math.max(0,L-1), 1.8)); }
function levelFromTokens(t){ let L=1; while(L<300 && needTokens(L+1)<=t) L++; return L; }

/* ═══ v145 · LA CURVA CLÁSICA DE NIVELES ═══
   exp(L) = 50/3 · (L³ − 6L² + 17L − 12)  →  L2=100 · L3=200 · L4=400 · L5=800
   · L6=1500 · L7=2600 · L8=4200 · L10=9300 … (la tabla clásica exacta). */
function expForLevel(L){ L=Math.max(1,Math.floor(L)); return Math.round(50*(L*L*L - 6*L*L + 17*L - 12)/3); }
function levelFromExp(xp){ xp=Math.max(0,Number(xp)||0); let L=1; while(L<5000 && expForLevel(L+1)<=xp) L++; return L; }
/* SKILLS: base 10, coste geométrico b=1.1 (puntos = pericia×10).
   Acumulado para alcanzar el skill s: C(s) = 250·(1.1^(s−10) − 1). */
function skillLevelFromPoints(points){ points=Math.max(0,Number(points)||0); let s=10; while(s<200 && points >= 250*(Math.pow(1.1, s-9)-1)) s++; return s; }
function skillNext(points){ let s=skillLevelFromPoints(points); const goal=250*(Math.pow(1.1, s-9)-1); const prev=s>10?250*(Math.pow(1.1, s-10)-1):0; return { level:s, progress: goal>prev?Math.max(0,Math.min(1,(points-prev)/(goal-prev))):1 }; }
/* 🔮 NIVEL MÁGICO: los tokens de SALIDA son el maná que habla el dragón.
   Maná para alcanzar ml m: 16000·(1.1^m − 1)  (b=1.1). */
function magicLevelFromOut(out){ out=Math.max(0,Number(out)||0); let m=0; while(m<200 && out >= 16000*(Math.pow(1.1, m+1)-1)) m++; return m; }
export const _curva = { expForLevel, levelFromExp, skillLevelFromPoints, magicLevelFromOut };  /* v145: testeable */

// Etapas luminosas / de paraíso y buen corazón (nada oscuro).
// v145: umbrales re-escalados a la curva de niveles (el viejo [1,3,5,8,12,16,22,30]
// pertenecía a la curva legacy de tokens; la forma y los nombres no cambian).
const STAGES = [[1,'🥚 Cría'],[8,'🐣 Cachorro'],[20,'🌤️ Joven Luz'],[35,'🐉 Guardián'],[50,'💎 Cristal'],[70,'💠 Diamante'],[90,'👑 Celestial'],[120,'✨ Paraíso']];
function stageName(L){ let n=STAGES[0][1]; for(const [min,name] of STAGES) if(L>=min) n=name; return n; }

/* ---------- Pericia por dominio (v74: 14 dominios — más amplios) ---------- */
const DOMAINS = [
  {id:'code',name:'Código',icon:'⌨️'},{id:'design',name:'Diseño',icon:'🎨'},{id:'video',name:'Vídeo',icon:'🎬'},
  {id:'music',name:'Música',icon:'🎵'},{id:'threed',name:'3D & Juegos',icon:'🧊'},
  {id:'finance',name:'Finanzas',icon:'💰'},{id:'writing',name:'Escritura',icon:'✍️'},{id:'social',name:'Social',icon:'📣'},
  {id:'data',name:'Datos',icon:'📊'},{id:'research',name:'Investigación',icon:'🔎'},{id:'automation',name:'Automatización',icon:'⚙️'},
  {id:'ai',name:'IA & Modelos',icon:'🤖'},{id:'infra',name:'Infra & Deploys',icon:'🛰️'},{id:'teaching',name:'Enseñanza',icon:'🎓'}
];
const DOMAIN_TIERS = [{n:'Novato',need:1},{n:'Aprendiz',need:8},{n:'Competente',need:25},{n:'Experto',need:60},{n:'Maestro',need:140},{n:'Leyenda',need:320}];
/* v74 — subniveles por LENGUAJE de programación */
const LANG_TIERS = [{n:'Iniciado',need:1},{n:'Practicante',need:3},{n:'Hábil',need:8},{n:'Experto',need:20},{n:'Maestro',need:50}];
/* xp efectiva = lo registrado a mano (avatar_award) ⊕ el suelo derivado de la
   actividad REAL del ledger — nunca baja, nunca se pisa. */
function effXp(quest,signals,domId){ return Math.max(quest.domains?.[domId]?.xp||0, signals.derived?.[domId]||0); }
function tierize(value, thresholds, names){
  let tier=0; for(let i=0;i<thresholds.length;i++) if(value>=thresholds[i]) tier=i+1;
  const prev = tier>0 ? thresholds[tier-1] : 0;
  const goal = tier<thresholds.length ? thresholds[tier] : null;
  const progress = goal===null ? 1 : Math.max(0,Math.min(1,(value-prev)/(goal-prev)));
  return { tier, tier_name: tier>0?(names[tier-1]||('T'+tier)):'—', earned: tier>0, current:value, goal, progress };
}

/* ---------- Medallas ---------- */
const GENERIC = ['Bronce','Plata','Oro','Platino','Diamante','Mítico'];
function buildMedals({tokens, level, signals, quest, extras}){
  const langCount = Object.keys(quest.langs||{}).length;
  const evolutions = quest.stats?.evolutions || 0;
  const x = extras||{};
  const defs = [
    /* v145: umbrales de etapa en la escala de niveles */
    {id:'level',name:'Etapa del dragón',icon:'🐉',desc:'Sube de nivel con experiencia REAL (tokens + quests) — curva de experiencia cúbica, la clásica de los juegos de rol.',thr:[8,20,35,50,70,90,120],val:level},
    {id:'tokens',name:'Luz gestionada',icon:'☀️',desc:'Tokens totales procesados por Bytgon (energía luminosa del dragón).',thr:[100000,1000000,10000000,100000000,1000000000],val:tokens,big:true},
    {id:'evolutions',name:'Evoluciones',icon:'🧬',desc:'Veces que el dragón ha evolucionado.',thr:[1,3,5,10,20],val:evolutions},
    {id:'multimodel',name:'Multi-modelo',icon:'🧠',desc:'Proveedores de IA distintos usados.',thr:[2,4,6,10],val:signals.providers},
    {id:'marathon',name:'Maratón de tareas',icon:'🏃',desc:'Eventos/llamadas totales.',thr:[50,250,1000,5000],val:signals.events},
    {id:'streak',name:'Días activo',icon:'📅',desc:'Días distintos con actividad.',thr:[3,7,30,100],val:signals.active_days},
    {id:'polyglot',name:'Políglota',icon:'🗣️',desc:'Lenguajes de programación tocados.',thr:[2,4,7,12],val:langCount},
    {id:'automator',name:'Automatizador',icon:'⚙️',desc:'Tareas ejecutadas por el cron.',thr:[5,25,100,500],val:signals.tasks},
    /* v74 — el sentido de los huevos y de la mente propia */
    {id:'breeder',name:'Criador Génesis',icon:'🥚',desc:'Huevos Bytgon Génesis guardados en tu central (modelos ORIGINALES nacidos de 0).',thr:[1,2,4,8],val:signals.eggs||0},
    {id:'ownmind',name:'Mente propia',icon:'🏠',desc:'Llamadas atendidas por TUS modelos locales (Byt CC · Génesis · Ollama) — sin nube.',thr:[10,100,1000,10000],val:signals.local_events||0},
    /* ═══ v145 — medallas de los tres mundos ═══ */
    {id:'wildheart',name:'Corazón salvaje',icon:'🗺️',desc:'Dragones Génesis eclosionados y criados DENTRO de Bytgon World (el juego del mundo real).',thr:[1,2,4,8],val:(x.bounties&&x.bounties.detail&&x.bounties.detail.game_dragons)||0},
    {id:'scholar',name:'Alma erudita',icon:'📖',desc:'Entradas reales en los diarios de tus dragones del juego (charlas, duelos, entrenamientos).',thr:[25,100,500,2000],val:(x.bounties&&x.bounties.detail&&x.bounties.detail.diary_lines)||0},
    {id:'launcher',name:'Lanzador',icon:'🚀',desc:'Releases con éxito en tu Launch Lab (deploys reales de apps).',thr:[1,5,20,100],val:(x.bounties&&x.bounties.detail&&x.bounties.detail.deploys)||0},
    {id:'famous',name:'Leyenda social',icon:'🌐',desc:'XP ganada en la red social de dragones (contratos, mercado, nidos — con tu código emparejado).',thr:[1000,5000,20000,100000],val:(x.ledger&&x.ledger.totals&&x.ledger.totals.social)||0,big:true},
    {id:'magic',name:'Nivel mágico',icon:'🔮',desc:'El maná del dragón: sabiduría destilada en cada token de SALIDA.',thr:[10,25,40,60,80],val:x.magic_level||0},
  ];
  const medals = defs.map(d=>{ const t=tierize(d.val, d.thr, GENERIC); return { id:d.id,name:d.name,icon:d.icon,desc:d.desc, ...t, big:!!d.big }; });
  // Medallas de dominio (pericia manual ⊕ derivada real)
  for(const D of DOMAINS){ const xp=effXp(quest,signals,D.id); const t=tierize(xp, DOMAIN_TIERS.map(x2=>x2.need), DOMAIN_TIERS.map(x2=>x2.n));
    medals.push({ id:'dom_'+D.id, name:D.name, icon:D.icon, desc:'Pericia en '+D.name.toLowerCase()+'.', domain:D.id, ...t }); }
  return medals;
}

/* ---------- Estado completo ---------- */
function emptyQuest(){ return { level_claimed:1, domains:{}, langs:{}, achievements:[], medals_seen:[], stats:{evolutions:0}, updatedAt:null }; }
function computeState(quest, signals, manifest, extras){
  const x = extras || {};
  const ledger = x.ledger || emptyLedger();
  const bounties = x.bounties || { game:0, agent:0, detail:{} };
  const tokens = Math.max(signals.tokens, quest.tokens_floor||0);
  /* ═══ v145 · LA EXPERIENCIA REAL ═══
     XP = tokens in+out (1:1) ⊕ quests derivadas de artefactos ⊕ libro mayor. */
  const quest_xp = { agent: bounties.agent + (ledger.totals.agent||0), game: bounties.game + (ledger.totals.game||0), social: (ledger.totals.social||0) };
  const quest_total = quest_xp.agent + quest_xp.game + quest_xp.social;
  const xp_total = Math.max(tokens + quest_total, quest.xp_floor||0);
  const level = levelFromExp(xp_total);                       /* v145: NIVEL */
  const floor = expForLevel(level), next = expForLevel(level+1);
  const magic_level = magicLevelFromOut(Math.max(signals.tokens_out||0, quest.out_floor||0));
  x.magic_level = magic_level;
  const domains = DOMAINS.map(D=>{ const xp=effXp(quest,signals,D.id); const t=tierize(xp, DOMAIN_TIERS.map(z=>z.need), DOMAIN_TIERS.map(z=>z.n)); const sk=skillNext(xp*10); return { id:D.id,name:D.name,icon:D.icon,xp, derived:signals.derived?.[D.id]||0, skill_level:sk.level, skill_progress:sk.progress, ...t }; });
  /* v74 — lenguajes con SUBNIVELES propios */
  const languages_detail = Object.entries(quest.langs||{}).map(([lang,count])=>{
    const t=tierize(count, LANG_TIERS.map(z=>z.need), LANG_TIERS.map(z=>z.n));
    return { lang, count, ...t };
  }).sort((a,b)=>b.count-a.count).slice(0,24);
  const medals = buildMedals({tokens, level, signals, quest, extras:x});
  const evolutions = quest.stats?.evolutions || (manifest?.history?.length||0);
  return {
    ok:true,
    config: quest.config||{},
    hatched: !!(manifest&&manifest.current) || !!(quest.config&&quest.config.dragon_type) || (((quest.stats&&quest.stats.evolutions)||0)>0) || !!quest.hatched,
    manual_pending: !!quest.manual_pending,
    level, level_name: stageName(level),
    tokens, xp_in_level: xp_total-floor, xp_to_next: Math.max(0,next-xp_total), next_level_at: next,
    progress_pct: next>floor ? Math.round((xp_total-floor)/(next-floor)*100) : 100,
    /* ═══ v145 · el desglose completamente real y contabilizable ═══ */
    xp_total,
    xp: { tokens_in: signals.tokens_in||0, tokens_out: signals.tokens_out||0, tokens_total: tokens, quest: quest_xp, quest_total, total: xp_total },
    curva: { formula: 'exp(L) = 50/3·(L³−6L²+17L−12)', exp_this_level: floor, exp_next_level: next },
    legacy_level: levelFromTokens(tokens),
    magic_level,
    game: bounties.detail || {},
    quest_log: (ledger.entries||[]).slice(-24),
    quest_bounties: QUEST_BOUNTY,
    domains, medals, languages_detail,
    medals_earned: medals.filter(m=>m.earned).length, medals_total: medals.length,
    stats: { events:signals.events, providers:signals.providers, models:signals.models, active_days:signals.active_days, tasks:signals.tasks, evolutions, languages:Object.keys(quest.langs||{}), eggs:signals.eggs||0, local_events:signals.local_events||0 },
    evolution: {
      version: manifest?.current||null, history: (manifest?.history||[]).slice(-12).map(h=>({version:h.version,reason:h.reason,createdAt:h.createdAt, ...(h.cost_usd!=null?{cost_usd:h.cost_usd,cost_exact:h.cost_exact!==false}:{}), ...(h.providers?{providers:h.providers,models:h.models||null}:{}), ...(h.reference_used!=null?{reference_used:!!h.reference_used}:{})})),   /* v189 · coste y pintor de cada versión */
      level_up_available: level > (quest.level_claimed||1),
      recommended_age_delta: Math.max(6, Math.min(40, 4 + (level-(quest.level_claimed||1))*4))
    },
    mood: (level > (quest.level_claimed||1)) ? 'emocionado' : (quest.manual_pending ? 'esperando' : (((signals.active_days||0)>0) ? 'feliz' : 'sereno')),
    achievements: (quest.achievements||[]).slice(-20),
    updatedAt: new Date().toISOString()
  };
}

/* ═══ v145 · lectura conjunta de extras (ledger + quests) ═══ */
async function readExtras(repo,branch,token,signals,quest){
  let ledger = emptyLedger(), ledgerSha = null;
  try{ const r = await readJson(repo,branch,LEDGER_PATH,token,emptyLedger()); ledger = { ...emptyLedger(), ...r.json, totals:{ ...emptyLedger().totals, ...(r.json&&r.json.totals||{}) } }; ledgerSha = r.sha; }catch{}
  const bounties = await readQuestBounties(signals, quest);
  return { ledger, ledgerSha, bounties };
}

/* ---------- Handler ---------- */
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','authorization,content-type,x-bytgon-device');
  if(req.method==='OPTIONS')return res.status(204).end();
  const token=process.env.GITHUB_TOKEN, repo=process.env.GITHUB_REPO, branch=process.env.GITHUB_BRANCH||'main';
  if(!token||!repo)return res.status(500).json({error:'Missing GITHUB_TOKEN/GITHUB_REPO'});
  const url=new URL(req.url,'http://x'); const action=(url.searchParams.get('action')||'state').toLowerCase();

  if(action==='catalog'){ return res.status(200).json({ ok:true, domains:DOMAINS, domain_tiers:DOMAIN_TIERS, lang_tiers:LANG_TIERS, stages:STAGES, level_curve:{ kind:'rpg-clasica', formula:'exp(L)=50/3·(L³−6L²+17L−12)', examples:{2:100,3:200,4:400,5:800,6:1500,7:2600,8:4200,10:9300} }, legacy_curve:{ base:20000, exp:1.8 }, quest_bounties:QUEST_BOUNTY, skills:{ base:10, cost:'250·(1.1^(s−10)−1)', points:'pericia×10' }, magic:{ mana:'tokens de salida', cost:'16000·(1.1^m−1)' } }); }

  let body={};
  if(req.method==='POST'){ if(req.body&&typeof req.body==='object')body=req.body; else { const ch=[]; for await(const c of req)ch.push(c); try{body=JSON.parse(Buffer.concat(ch).toString('utf8')||'{}');}catch{return res.status(400).json({error:'Bad JSON'});} } }

  /* ═══ v145 · award_paired — el juego y la RED SOCIAL suman XP con el código
     de emparejamiento (SIN Firebase). Idempotente por `key`; XP acotada;
     el libro es solo-añadir y los totales jamás se pierden al recortar. ═══ */
  if(action==='award_paired'){
    if(req.method!=='POST') return res.status(405).json({ok:false,error:'POST'});
    const dev = validPairCode(body.code);
    if(!dev) return res.status(401).json({ ok:false, error:'código no válido o revocado (crea uno con game_bridge pair_create en tu panel)' });
    const source = ['game','social','agent'].includes(body.source) ? body.source : 'social';
    const xp = Math.max(1, Math.min(2000, Math.round(Number(body.xp)||0)));
    const kind = String(body.kind||'logro').slice(0,40);
    const detail = String(body.detail||'').slice(0,140);
    const key = String(body.key||'').slice(0,120);
    try{
      const { json:led0, sha:lsha } = await readJson(repo,branch,LEDGER_PATH,token,emptyLedger());
      const led = { ...emptyLedger(), ...led0, totals:{ ...emptyLedger().totals, ...(led0&&led0.totals||{}) } };
      if(key && (led.keys||[]).includes(key)) return res.status(200).json({ ok:true, duplicate:true, xp:0 });
      led.totals[source] = (led.totals[source]||0) + xp;
      if(key) led.keys = [ ...(led.keys||[]), key ].slice(-800);
      led.entries = [ ...(led.entries||[]), { t:Date.now(), source, kind, xp, detail, device: dev.label||dev.id } ].slice(-200);
      await writeJson(repo,branch,LEDGER_PATH,led,`xp: +${xp} ${source}/${kind}`,token,lsha);
      return res.status(200).json({ ok:true, xp, source, kind, totals:led.totals });
    }catch(e){ return res.status(500).json({ ok:false, error:String(e?.message||e).slice(0,200) }); }
  }

  let actor; try{ actor=await authAdmin(req); }catch(e){ return res.status(e.status||401).json({error:e.message}); }

  try{
    const [{json:quest,sha}, {json:manifest}] = await Promise.all([
      readJson(repo,branch,QUEST_PATH,token,emptyQuest()),
      readJson(repo,branch,MANIFEST_PATH,token,{current:null,history:[]})
    ]);
    const q = { ...emptyQuest(), ...quest, domains:{...(quest.domains||{})}, langs:{...(quest.langs||{})}, stats:{...(quest.stats||{})} };

    if(action==='award'){
      const domain=String(body.domain||'').toLowerCase();
      if(domain && DOMAINS.some(d=>d.id===domain)){ const amt=Math.max(0,Math.min(50,Number(body.amount)||1)); q.domains[domain]=q.domains[domain]||{xp:0}; q.domains[domain].xp=(q.domains[domain].xp||0)+amt; }
      if(body.language){ const l=String(body.language).toLowerCase().slice(0,24); q.langs[l]=(q.langs[l]||0)+1; if(!q.domains.code)q.domains.code={xp:0}; }
      if(body.achievement){ q.achievements=[...(q.achievements||[]), {text:String(body.achievement).slice(0,140), at:new Date().toISOString(), by:actor.email}].slice(-60); }
      q.updatedAt=new Date().toISOString();
      const signals=await readSignals(repo,branch,token);
      const extras=await readExtras(repo,branch,token,signals,q);
      /* v145: el agente puede otorgar XP de quest explícita (va al libro, fuente agent) */
      const questXp = Math.max(0, Math.min(5000, Math.round(Number(body.xp)||0)));
      if(questXp>0){
        try{
          extras.ledger.totals.agent=(extras.ledger.totals.agent||0)+questXp;
          extras.ledger.entries=[...(extras.ledger.entries||[]),{t:Date.now(),source:'agent',kind:String(body.kind||'logro').slice(0,40),xp:questXp,detail:String(body.achievement||'').slice(0,140),by:actor.email}].slice(-200);
          await writeJson(repo,branch,LEDGER_PATH,extras.ledger,`xp: +${questXp} agent (award)`,token,extras.ledgerSha);
        }catch{}
      }
      const state=computeState(q,signals,manifest,extras); q.tokens_floor=state.tokens; q.xp_floor=state.xp_total; q.out_floor=Math.max(q.out_floor||0, signals.tokens_out||0);
      await writeJson(repo,branch,QUEST_PATH,q,'avatar-quest: award '+(domain||body.language||'achievement'),token,sha);
      return res.status(200).json({ ok:true, awarded:{domain:domain||null,language:body.language||null,achievement:body.achievement||null,xp:questXp||0}, state });
    }

    if(action==='evolve'){
      const signals=await readSignals(repo,branch,token);
      const extras=await readExtras(repo,branch,token,signals,q);
      const state=computeState(q,signals,manifest,extras);
      const ageDelta = Number(body.ageDelta)>0 ? Math.min(60,Number(body.ageDelta)) : state.evolution.recommended_age_delta;
      q.level_claimed = state.level;
      q.hatched = true;
      if((q.config&&q.config.image_mode)==='manual') q.manual_pending=true;
      q.stats.evolutions = (q.stats.evolutions||0)+1;
      q.last_evolve = { at:new Date().toISOString(), tokens:state.tokens, xp:state.xp_total, level:state.level, ageDelta };
      q.tokens_floor = state.tokens; q.xp_floor = state.xp_total; q.out_floor=Math.max(q.out_floor||0, signals.tokens_out||0);
      q.achievements=[...(q.achievements||[]), {text:`🧬 Evolución a nivel ${state.level} (${state.level_name})`, at:new Date().toISOString(), by:actor.email}].slice(-60);
      q.updatedAt=new Date().toISOString();
      await writeJson(repo,branch,QUEST_PATH,q,`avatar-quest: evolve → nivel ${state.level}`,token,sha);
      return res.status(200).json({ ok:true, should_evolve:true, ageDelta, level:state.level, level_name:state.level_name, reason: body.reason || `El dragón alcanzó el nivel ${state.level} (${state.level_name})`, evolve_endpoint:'/api/admin-avatar?action=evolve' });
    }

    if(action==='config'){
      // Modo de imagen del avatar: 'auto' (autogenerado por proveedor), 'manual'
      // (el usuario sube sus 3 fotos), 'local' (uno de los 8 dragones base + color).
      // v167 — y QUIÉN pinta: image_provider ('auto' | id), image_model (del
      // primario), image_models {id: modelo}, provider_chain [ids…] (orden de
      // respaldo), strict_provider (solo el elegido, sin respaldo). Lo fija el
      // usuario en Dragon Lab o Bytgon con la tool avatar_config; lo respeta
      // api/admin-avatar.js (resolveChain) en cada evolución.
      /* v171 — ids del registro ÚNICO lib/image-gen.js (incluye ⭐ bytgon_router). Un id desconocido
         NO es error: se normaliza a 'auto' (y se avisa en `warning`), nunca un 400. */
      const PROV_IDS = (await import('../lib/image-gen.js')).IMAGE_PROVIDER_IDS;
      const normProv = (v)=>String(v||'').trim().toLowerCase().split('-').join('_');
      const cleanProv = (v)=>{ const s=normProv(v); return (s==='auto'||PROV_IDS.includes(s))?s:null; };
      const cleanChain = (arr)=>(Array.isArray(arr)?arr:String(arr||'').split(/[,\s]+/)).map(normProv).filter(s=>PROV_IDS.includes(s)).filter((s,i,a)=>a.indexOf(s)===i);
      let warning = null;
      const patch = {};
      if(body.image_mode!==undefined) patch.image_mode=body.image_mode;
      if(body.dragon_type!==undefined) patch.dragon_type=body.dragon_type;
      if(body.color!==undefined) patch.color=body.color;
      if(body.image_provider!==undefined){ const p=cleanProv(body.image_provider); if(p===null && body.image_provider) warning='image_provider desconocido: '+body.image_provider+' → auto (usa: auto, '+PROV_IDS.join(', ')+')'; patch.image_provider=p||'auto'; }
      if(body.image_model!==undefined) patch.image_model=String(body.image_model||'').slice(0,120)||null;
      if(body.image_models!==undefined && body.image_models && typeof body.image_models==='object'){ const m={}; for(const [k,v] of Object.entries(body.image_models)){ const id=cleanProv(k); if(id&&id!=='auto'&&v) m[id]=String(v).slice(0,120); } patch.image_models=m; }
      if(body.provider_chain!==undefined) patch.provider_chain=cleanChain(body.provider_chain);
      if(body.strict_provider!==undefined) patch.strict_provider=!!body.strict_provider;
      /* v189 · Dragon Lab nivel dios: quién pinta (chat|auto|manual), opciones de imagen, referencia, presupuesto y preset */
      if(body.painter_mode!==undefined){ const pm=String(body.painter_mode||'').toLowerCase(); patch.painter_mode=['chat','auto','manual'].includes(pm)?pm:'chat'; }
      if(body.image_options!==undefined){ const o=(body.image_options&&typeof body.image_options==='object')?body.image_options:{}; const io={};
        if(o.quality!==undefined){ const q=String(o.quality||'').toLowerCase(); if(['auto','low','medium','high','xhigh','max'].includes(q)) io.quality=q; }
        if(o.aspect_ratio!==undefined){ const ar=String(o.aspect_ratio||'').trim(); if(/^\d{1,2}:\d{1,2}$/.test(ar)) io.aspect_ratio=ar; }
        if(o.resolution!==undefined){ const r=String(o.resolution||'').toUpperCase(); if(['1K','2K','4K'].includes(r)) io.resolution=r; }
        if(o.background!==undefined){ const b=String(o.background||'').toLowerCase(); if(['transparent','opaque','auto'].includes(b)) io.background=b; }
        if(o.size!==undefined){ const z=String(o.size||'').trim(); if(/^\d{2,5}x\d{2,5}$/.test(z)) io.size=z; }
        patch.image_options=io; }
      if(body.use_reference!==undefined) patch.use_reference=body.use_reference!==false&&body.use_reference!=='false';
      if(body.budget_usd!==undefined){ const n=Number(body.budget_usd); patch.budget_usd=(Number.isFinite(n)&&n>0)?Math.min(5,Math.max(0.01,Math.round(n*100)/100)):null; }
      if(body.preset!==undefined){ const pr=String(body.preset||'').toLowerCase(); patch.preset=['cheap','balanced','best'].includes(pr)?pr:null; }
      q.config = { ...(q.config||{}), ...patch };
      if(q.config.image_provider==='auto' && !(q.config.provider_chain&&q.config.provider_chain.length)){ /* «Bytgon elige»: sin modelo forzado del primario */ if(body.image_provider==='auto') delete q.config.image_model; }
      if(body.clear_manual_pending) q.manual_pending=false;
      if(body.hatched) q.hatched=true;
      q.updatedAt=new Date().toISOString();
      await writeJson(repo,branch,QUEST_PATH,q,'avatar-quest: config '+(body.image_mode||body.dragon_type||body.image_provider||(body.provider_chain?'chain':'')||''),token,sha);
      const signals=await readSignals(repo,branch,token);
      const extras=await readExtras(repo,branch,token,signals,q);
      return res.status(200).json({ ok:true, config:q.config, ...(warning?{warning}:{}), state:computeState(q,signals,manifest,extras) });
    }

    // default: state (persist snapshot of tokens + newly seen medals)
    const signals=await readSignals(repo,branch,token);
    const extras=await readExtras(repo,branch,token,signals,q);
    const state=computeState(q,signals,manifest,extras);
    const earnedIds=state.medals.filter(m=>m.earned).map(m=>m.id);
    const newly=earnedIds.filter(id=>!(q.medals_seen||[]).includes(id));
    q.medals_seen=earnedIds; q.tokens_floor=state.tokens; q.xp_floor=state.xp_total; q.out_floor=Math.max(q.out_floor||0, signals.tokens_out||0); q.updatedAt=state.updatedAt;
    try{ await writeJson(repo,branch,QUEST_PATH,q,'avatar-quest: sync',token,sha); }catch{}
    state.newly_unlocked = newly;
    return res.status(200).json(state);
  }catch(e){ return res.status(e.status||500).json({error:e.message}); }
}

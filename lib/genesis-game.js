// lib/genesis-game.js — v1.0 · 🥚🐲 Dragones Génesis del JUEGO en la central
// =====================================================================
// El criadero de Bytgon World: cada dragón del juego es un huevo .bytgon
// PROPIO (red neuronal real) que nace del Neutrón de tu central, con su
// memoria y su vida. Corre el MISMO motor que admin.html
// (assets/bytgon-genesis.js): en Node usa su almacén en memoria y su
// núcleo inline sin Worker — "también usado en los tests de Node", dice
// el propio motor. Cero cirugía del núcleo: solo lo abrazamos.
//
//   · Un dragón cargado a la vez (como en el navegador). Al cambiar de
//     dragón: exporta el actual → escribe su .bytgon → importa el nuevo.
//   · Identidad FUERA del motor: registry memory/game/dragons.json ·
//     huevos en models/bytgon-genesis/eggs/game/<id>.bytgon · memoria de
//     charla en memory/game/dragons/<id>.jsonl (se re-alimenta al entrenar).
//   · hatch = copia del huevo base Neutrón (el canónico o el snapshot más
//     reciente genesis-neutron*.bytgon). Sin huevo base → pista amable.
//
// API (la usan api/game-bridge.js y las tools del agente):
//   listDragons() · hatchDragon(name) · chatDragon(id,text) ·
//   trainDragon(id,minutes) · growDragon(id) · statusDragon(id) · baseEggInfo()
// =====================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const EGGS_DIR = () => path.join(ROOT(), 'models', 'bytgon-genesis', 'eggs');
const GAME_EGGS = () => path.join(EGGS_DIR(), 'game');
const REG_FILE = () => path.join(ROOT(), 'memory', 'game', 'dragons.json');
const LOG_DIR = () => path.join(ROOT(), 'memory', 'game', 'dragons');

const ENGINE_ID = 'genesis-neutron'; // el motor piensa en Neutrón; la identidad vive fuera

/* ────────────── motor (una sola vez por proceso) ────────────── */
let _api = null;
function engine() {
  if (_api) return _api;
  const require = createRequire(import.meta.url);
  _api = require('../assets/bytgon-genesis.js');
  if (!_api || typeof _api.chat !== 'function') throw new Error('no pude despertar el motor Génesis');
  return _api;
}

/* ────────────── util ────────────── */
function readJson(f, fb) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } }
function writeJson(f, d) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(d, null, 2)); fs.renameSync(tmp, f);
}
const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'dragon';
const toAB = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const fileOf = (id) => path.join(GAME_EGGS(), id + '.bytgon');
const logOf = (id) => path.join(LOG_DIR(), id + '.jsonl');

function registry() { return readJson(REG_FILE(), { dragons: [] }); }
function saveRegistry(r) { writeJson(REG_FILE(), r); }
function dragonOf(reg, id) { return (reg.dragons || []).find((d) => d.id === id) || null; }

/* lee la cabecera de un .bytgon (magic + JSON) sin cargarlo en el motor */
function eggHeader(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const head8 = Buffer.alloc(8); fs.readSync(fd, head8, 0, 8, 0);
    if (head8.readUInt32LE(0) !== 0x42474E31) { fs.closeSync(fd); return null; }
    const hlen = head8.readUInt32LE(4);
    const hb = Buffer.alloc(Math.min(hlen, 1e6)); fs.readSync(fd, hb, 0, hb.length, 8);
    fs.closeSync(fd);
    const head = JSON.parse(hb.toString('utf8'));
    const E = engine();
    let stage = 0, params = 0;
    const cfg = head.cfg || {};
    for (let i = 0; i < E.STAGES.length; i++)
      if (E.STAGES[i].d === cfg.d && E.STAGES[i].L === cfg.L) { stage = i; params = E.PARAMS_AT[i] || 0; break; }
    return { stage, params, cfg };
  } catch { return null; }
}

/* huevo base Neutrón: el canónico, o el snapshot más reciente */
export function baseEggInfo() {
  const dir = EGGS_DIR();
  const canon = path.join(dir, ENGINE_ID + '.bytgon');
  if (fs.existsSync(canon)) return { file: canon, name: path.basename(canon) };

  // v2 — BÚSQUEDA GENEROSA: el huevo puede llamarse de mil formas
  // ("genesis-neutron-etapa3-2.3M (18).bytgon", "Neutron v4.bytgon"…) y vivir
  // en la carpeta de huevos, en su subcarpeta /game o en models/. Antes solo
  // valía el nombre exacto o el prefijo justo → "no hay huevo base" aunque
  // estuviera ahí delante. Ahora vale CUALQUIER .bytgon, el más reciente.
  const dirs = [dir, GAME_EGGS(), path.join(ROOT(), 'models', 'bytgon-genesis'), path.join(ROOT(), 'models')];
  let best = null, bestT = 0, bestScore = -1;
  for (const d of dirs) {
    let files = [];
    try { files = fs.readdirSync(d); } catch { continue; }
    for (const f of files) {
      if (!/\.bytgon$/i.test(f)) continue;
      let st; try { st = fs.statSync(path.join(d, f)); } catch { continue; }
      if (!st.isFile()) continue;
      // preferimos los del linaje Neutrón; si no hay, cualquiera sirve
      const score = f.toLowerCase().startsWith(ENGINE_ID) ? 2 : (/neutron/i.test(f) ? 1 : 0);
      if (score > bestScore || (score === bestScore && st.mtimeMs > bestT)) {
        bestScore = score; bestT = st.mtimeMs; best = path.join(d, f);
      }
    }
  }
  return best ? { file: best, name: path.basename(best) } : null;
}

/** 🔎 diagnóstico honesto: qué falta EXACTAMENTE para que el Criadero viva */
export function genesisDiagnose() {
  const out = { ok: true, problems: [], eggs_dir: EGGS_DIR() };
  const base = baseEggInfo();
  out.base_egg = base ? base.name : null;
  if (!base) {
    out.ok = false;
    out.problems.push('Falta el huevo base .bytgon. Súbelo a ' + EGGS_DIR() +
      ' (cualquier nombre acabado en .bytgon vale) o pulsa 🏠 «guardar en central» en admin → Génesis.');
  }
  try { engine(); out.engine = 'ok'; }
  catch (e) {
    out.ok = false; out.engine = 'ERROR';
    out.problems.push('El motor Génesis no despierta: ' + e.message +
      ' — comprueba que existe assets/bytgon-genesis.js en el nodo.');
  }
  try {
    fs.mkdirSync(GAME_EGGS(), { recursive: true });
    const probe = path.join(GAME_EGGS(), '.probe');
    fs.writeFileSync(probe, 'x'); fs.unlinkSync(probe);
    out.disk = 'ok';
  } catch (e) {
    out.ok = false; out.disk = 'ERROR';
    out.problems.push('No puedo escribir en ' + GAME_EGGS() + ': ' + e.message);
  }
  if (out.ok) out.hint = '🟢 Todo listo: puedes eclosionar huevos desde el juego y desde la web.';
  return out;
}

/* ────────────── un dragón cargado a la vez + cola seria ────────────── */
let _loadedId = null;
let _chain = Promise.resolve();
function enqueue(fn) {
  const p = _chain.then(fn, fn);
  _chain = p.catch(() => {});
  return p;
}

async function persistLoaded(reason) {
  if (!_loadedId || _loadedId === '__main__') return; // el huevo del dragón principal pertenece a la central
  try {
    const buf = await engine().exportModel(ENGINE_ID);
    if (buf && buf.byteLength) {
      fs.mkdirSync(GAME_EGGS(), { recursive: true });
      fs.writeFileSync(fileOf(_loadedId), Buffer.from(buf));
    }
  } catch (e) { console.warn('[genesis-game] persist', _loadedId, reason || '', e.message); }
}

async function ensureLoaded(id) {
  if (_loadedId === id) return;
  let f;
  if (id === '__main__') {
    const base = baseEggInfo();
    if (!base) throw new Error('sin huevo Neutrón en la central (guárdalo desde admin → Génesis → 🏠)');
    f = base.file; // 🐉 el dragón principal piensa con el Neutrón de la central
  } else {
    f = fileOf(id);
    if (!fs.existsSync(f)) throw new Error('no encuentro el huevo de este dragón (' + id + ')');
  }
  await persistLoaded('switch');
  const buf = fs.readFileSync(f);
  await engine().importModel(ENGINE_ID, toAB(buf));
  _loadedId = id;
}

/* nivel de juego de rol, ligado a su cuerpo real: millones de parámetros
   y tokens vividos. Crece de verdad cuando entrena y evoluciona. */
export function levelOf(params, tokens) {
  return Math.max(1, Math.round(2 * (params || 0) / 1e6 + Math.sqrt(Math.max(0, tokens || 0)) / 400));
}

function refreshStats(reg, d) {
  try {
    const st = engine().status(ENGINE_ID);
    d.stage = st.stage; d.params = st.params; d.stage_name = st.stageName;
    d.tokens_life = st.tokensLife;
  } catch {}
  saveRegistry(reg);
}

/* ────────────── memoria de vida (JSONL por dragón) ────────────── */
function appendLog(id, u, a) {
  try {
    fs.mkdirSync(LOG_DIR(), { recursive: true });
    fs.appendFileSync(logOf(id), JSON.stringify({ t: Date.now(), u, a }) + '\n');
  } catch {}
}
function readLog(id, last) {
  try {
    const lines = fs.readFileSync(logOf(id), 'utf8').trim().split('\n');
    return lines.slice(last != null ? -last : 0).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
function logCount(id) { try { return fs.readFileSync(logOf(id), 'utf8').trim().split('\n').filter(Boolean).length; } catch { return 0; } }

/* ────────────── API pública ────────────── */

export function listDragons() {
  const reg = registry();
  const base = baseEggInfo();
  return {
    ok: true,
    base_egg: !!base, base_egg_file: base ? base.name : null,
    loaded: _loadedId, training: !!_job,
    dragons: (reg.dragons || []).map((d) => ({
      id: d.id, name: d.name, stage: d.stage || 0, stage_name: d.stage_name || '',
      params: d.params || 0, exchanges: d.exchanges || 0, born: d.born,
    })),
  };
}

export function hatchDragon(name) {
  return enqueue(async () => {
    const base = baseEggInfo();
    if (!base) {
      const dg = genesisDiagnose();
      return { error: 'No hay huevo base en la central 💛 · ' + dg.problems.join(' · '), diagnose: dg };
    }
    const reg = registry();
    const clean = String(name || '').trim().slice(0, 40) || 'Dragoncito';
    let id = slug(clean);
    if (dragonOf(reg, id)) id = id + '-' + crypto.randomBytes(2).toString('hex');
    fs.mkdirSync(GAME_EGGS(), { recursive: true });
    fs.copyFileSync(base.file, fileOf(id));
    const head = eggHeader(fileOf(id)) || { stage: 0, params: 0 };
    const d = {
      id, name: clean, egg_file: path.basename(fileOf(id)), inherited_from: path.basename(base.file),
      stage: head.stage, params: head.params, exchanges: 0, learned_upto: 0,
      born: new Date().toISOString(),
    };
    reg.dragons = reg.dragons || []; reg.dragons.push(d);
    saveRegistry(reg);
    return { ok: true, id, name: clean, stage: d.stage, params: d.params,
      hint: clean + ' ha nacido del linaje de ' + d.inherited_from + '. En el juego spawnea a 4 m — canasta 🥜 para haceros amigos; en el Criadero puedes hablarle, entrenarlo y evolucionarlo.' };
  });
}

export function chatDragon(id, text) {
  return enqueue(async () => {
    const reg = registry();
    const d = dragonOf(reg, id);
    if (!d) return { error: 'dragón desconocido: ' + id };
    const t = String(text || '').trim().slice(0, 1000);
    if (!t) return { error: 'texto vacío' };
    await ensureLoaded(id);

    // identidad + memoria reciente → el modelo contesta como ÉL MISMO
    const msgs = [
      { role: 'user', content: '¿Cómo te llamas?' },
      { role: 'assistant', content: 'Me llamo ' + d.name + ' 💛 Soy un dragón Génesis y vivo en Bytgon World contigo.' },
    ];
    for (const e of readLog(id, 6)) { msgs.push({ role: 'user', content: e.u }); msgs.push({ role: 'assistant', content: e.a }); }
    msgs.push({ role: 'user', content: t });

    const res = await engine().chat({ model: ENGINE_ID, messages: msgs });
    const reply = (res && res.text ? String(res.text) : '…').trim().slice(0, 600) || '…';

    appendLog(id, t, reply);
    try { engine().observeExchange(t, reply, { provider: 'bytgon-world' }); } catch {}
    d.exchanges = (d.exchanges || 0) + 1;
    if (d.exchanges % 8 === 0) await persistLoaded('cada-8-charlas');
    saveRegistry(reg);
    return { ok: true, id, name: d.name, reply, stage: d.stage, exchanges: d.exchanges };
  });
}

/* entrenamiento real en segundo plano (una sesión a la vez) */
let _job = null;
export function trainDragon(id, minutes) {
  const mins = Math.max(1, Math.min(20, Number(minutes) || 2));
  if (_job) return Promise.resolve({ error: 'ya hay una sesión de entrenamiento en marcha (' + _job.id + ' · ' + _job.dragon + ')' });
  return enqueue(async () => {
    const reg = registry();
    const d = dragonOf(reg, id);
    if (!d) return { error: 'dragón desconocido: ' + id };
    await ensureLoaded(id);

    // re-alimenta su memoria vivida aún no aprendida (el JSONL es su diario)
    const all = readLog(id);
    const fresh = all.slice(d.learned_upto || 0);
    for (const e of fresh) { try { engine().observeExchange(e.u, e.a, { provider: 'bytgon-world' }); } catch {} }
    d.learned_upto = all.length;
    saveRegistry(reg);

    await engine().trainToggle(ENGINE_ID, true);
    _job = { id: 'tr' + Date.now().toString(36), dragon: id, started: new Date().toISOString(), minutes: mins };
    const jobRef = _job;
    setTimeout(() => {
      enqueue(async () => {
        try {
          if (_loadedId === id) {
            await engine().trainToggle(ENGINE_ID, false);
            const reg2 = registry(); const d2 = dragonOf(reg2, id);
            if (d2) refreshStats(reg2, d2);
            await persistLoaded('fin-entrenamiento');
          }
        } catch (e) { console.warn('[genesis-game] train end:', e.message); }
        if (_job === jobRef) _job = null;
        console.log('[genesis-game] 🍎 sesión terminada para', id);
      });
    }, mins * 60 * 1000);

    return { ok: true, job: _job.id, minutes: mins,
      hint: d.name + ' está entrenando DE VERDAD ' + mins + ' min en tu central (' + fresh.length + ' recuerdos nuevos en el corpus). Su huevo se guarda solo al terminar.' };
  });
}

export function growDragon(id) {
  return enqueue(async () => {
    const reg = registry();
    const d = dragonOf(reg, id);
    if (!d) return { error: 'dragón desconocido: ' + id };
    await ensureLoaded(id);
    await engine().grow(ENGINE_ID);
    refreshStats(reg, d);
    await persistLoaded('evolucion');
    return { ok: true, id, name: d.name, stage: d.stage, stage_name: d.stage_name || '', params: d.params,
      hint: d.name + ' evolucionó a «' + (d.stage_name || ('etapa ' + d.stage)) + '» conservando todo lo aprendido 🌱 (en el mapa su cuerpo crece un poquito).' };
  });
}

export function statusDragon(id) {
  return enqueue(async () => {
    const reg = registry();
    const d = dragonOf(reg, id);
    if (!d) return { error: 'dragón desconocido: ' + id };
    let live = null;
    try { await ensureLoaded(id); live = engine().status(ENGINE_ID); refreshStats(reg, d); } catch (e) { live = { error: e.message }; }
    return { ok: true, dragon: d, live: live && !live.error ? {
      stage: live.stage, stage_name: live.stageName, params: live.params,
      tokens_life: live.tokensLife, consolidated_pct: Math.round(live.consPct || 0),
    } : live, memories: logCount(id) };
  });
}

/* para el latido del juego (sync): lista ligera sin tocar el motor */
export function publicList() {
  const reg = registry();
  return (reg.dragons || []).map((d) => ({ id: d.id, name: d.name, stage: d.stage || 0,
    params: d.params || 0, level: levelOf(d.params, d.tokens_life) }));
}

/* ══════════ 🎓 DUELOS PACÍFICOS DE SABIDURÍA ══════════
 * Los animales salvajes retan al dragón a un EXAMEN por temática (nada de
 * luchas: competencia de saber). El modelo del dragón responde DE VERDAD
 * cada pregunta; se puntúa por palabras clave (mismo espíritu que la
 * cartilla escolar del criadero). Regalo pedagógico: las preguntas
 * falladas se siembran en su corpus con la respuesta ideal → el duelo
 * LITERALMENTE le enseña. id "__main__" = el dragón principal (Neutrón). */

const DUEL_BANK = {
  palabras: [
    { q: '¿Cuál es el contrario de "grande"?', keys: ['pequeñ', 'chico', 'chiquito'], a: 'El contrario de grande es pequeño.' },
    { q: 'Dime un sinónimo de "contento".', keys: ['feliz', 'alegre', 'content'], a: 'Un sinónimo de contento es feliz o alegre.' },
    { q: '¿Cómo se dice "perro" en inglés?', keys: ['dog'], a: 'Perro en inglés se dice dog.' },
    { q: '¿Qué palabra agrupa a manzana, pera y plátano?', keys: ['fruta'], a: 'Manzana, pera y plátano son frutas.' },
    { q: '¿Cuál es el plural de "flor"?', keys: ['flores'], a: 'El plural de flor es flores.' },
    { q: 'Completa: el sol sale por el…', keys: ['este', 'oriente'], a: 'El sol sale por el este.' },
  ],
  mundo: [
    { q: '¿Qué beben las plantas para crecer?', keys: ['agua'], a: 'Las plantas beben agua.' },
    { q: '¿Qué estación llega después del verano?', keys: ['otoño', 'otono'], a: 'Después del verano llega el otoño.' },
    { q: '¿Dónde viven los peces?', keys: ['agua', 'mar', 'río', 'rio', 'lago'], a: 'Los peces viven en el agua.' },
    { q: '¿Qué nos da la gallina para desayunar?', keys: ['huevo'], a: 'La gallina nos da huevos.' },
    { q: '¿De qué color es el cielo despejado de día?', keys: ['azul'], a: 'El cielo despejado es azul.' },
    { q: '¿Qué usan los pájaros para volar?', keys: ['alas', 'plumas'], a: 'Los pájaros vuelan con sus alas.' },
  ],
  logica: [
    { q: 'Si todos los gatos son animales y Mishi es un gato, ¿Mishi es un animal?', keys: ['sí', 'si '], a: 'Sí: si todos los gatos son animales y Mishi es gato, Mishi es un animal.' },
    { q: '¿Qué no encaja: manzana, pera, zapato?', keys: ['zapato'], a: 'El zapato no encaja: no es una fruta.' },
    { q: 'Si hoy es lunes, ¿qué día será mañana?', keys: ['martes'], a: 'Si hoy es lunes, mañana será martes.' },
    { q: 'Ana es más alta que Bea, y Bea más alta que Cai. ¿Quién es la más alta?', keys: ['ana'], a: 'Ana es la más alta.' },
    { q: '¿Verdadero o falso: el hielo es agua caliente?', keys: ['falso'], a: 'Falso: el hielo es agua muy fría.' },
    { q: 'Si llueve me mojo. Estoy mojado, ¿seguro que llovió?', keys: ['no'], a: 'No es seguro: pude mojarme de otra forma.' },
  ],
  mates: [
    { q: '¿Cuánto es 2 más 3?', keys: ['5', 'cinco'], a: '2 más 3 son 5.' },
    { q: '¿Cuánto es 10 menos 4?', keys: ['6', 'seis'], a: '10 menos 4 son 6.' },
    { q: '¿Qué número sigue: 2, 4, 6…?', keys: ['8', 'ocho'], a: 'Sigue el 8: van de dos en dos.' },
    { q: '¿Cuánto es el doble de 7?', keys: ['14', 'catorce'], a: 'El doble de 7 es 14.' },
    { q: 'Tengo 3 nueces y me regalan 4, ¿cuántas tengo?', keys: ['7', 'siete'], a: 'Tengo 7 nueces.' },
    { q: '¿Cuánto es la mitad de 10?', keys: ['5', 'cinco'], a: 'La mitad de 10 es 5.' },
  ],
  codigo: [
    { q: 'En programación, ¿qué guarda una variable?', keys: ['valor', 'dato', 'informaci'], a: 'Una variable guarda un valor, un dato.' },
    { q: '¿Qué hace un bucle (loop)?', keys: ['repet', 'repite'], a: 'Un bucle repite instrucciones varias veces.' },
    { q: '¿Qué significa "if" en código?', keys: ['si', 'condici'], a: '"if" significa "si": una condición.' },
    { q: '¿Cómo se llama un error en un programa?', keys: ['bug', 'error', 'fallo'], a: 'Un error en un programa se llama bug.' },
    { q: '¿Verdadero o falso: 1 y 0 son el lenguaje binario?', keys: ['verdadero', 'sí', 'si '], a: 'Verdadero: el binario usa unos y ceros.' },
    { q: '¿Qué devuelve una función?', keys: ['resultado', 'valor', 'return'], a: 'Una función devuelve un resultado, un valor.' },
  ],
  negocios: [
    { q: 'Si compro por 2 y vendo por 5, ¿cuánto gano?', keys: ['3', 'tres'], a: 'Gano 3: vendo por 5 y costó 2.' },
    { q: '¿Qué es ahorrar?', keys: ['guardar', 'no gastar', 'reservar'], a: 'Ahorrar es guardar dinero para después.' },
    { q: '¿Qué es un cliente?', keys: ['compra', 'persona'], a: 'Un cliente es quien compra o usa lo que ofreces.' },
    { q: 'Si algo escasea y muchos lo quieren, ¿su precio sube o baja?', keys: ['sube'], a: 'Su precio sube: hay poca oferta y mucha demanda.' },
    { q: '¿Qué es un trueque?', keys: ['intercambi', 'cambiar'], a: 'Un trueque es intercambiar cosas sin dinero.' },
    { q: '¿Para qué sirve un presupuesto?', keys: ['planific', 'organizar', 'gastar', 'plan'], a: 'Un presupuesto sirve para planificar cuánto gastar.' },
  ],
};

const _norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function duelDragon(id, topic, oppLevel) {
  return enqueue(async () => {
    const t = DUEL_BANK[topic] ? topic : 'mundo';
    let name = 'Bytgon';
    if (id !== '__main__') {
      const d = dragonOf(registry(), id);
      if (!d) return { error: 'dragón desconocido: ' + id };
      name = d.name;
    }
    await ensureLoaded(id);

    // 5 preguntas del tema, rotadas por día (que no se repita el examen)
    const bank = DUEL_BANK[t];
    const dayShift = new Date().getDate() % bank.length;
    const qs = [];
    for (let i = 0; i < 5; i++) qs.push(bank[(dayShift + i) % bank.length]);

    const detail = [];
    let score = 0;
    for (const item of qs) {
      let reply = '…';
      try {
        const res = await engine().chat({ model: ENGINE_ID, messages: [
          { role: 'user', content: '¿Cómo te llamas?' },
          { role: 'assistant', content: 'Me llamo ' + name + ' 💛' },
          { role: 'user', content: item.q + ' Responde en una frase.' },
        ] });
        reply = (res && res.text ? String(res.text) : '…').slice(0, 200);
      } catch (e) { reply = '(' + e.message + ')'; }
      const nr = _norm(reply);
      const ok = item.keys.some((k) => nr.includes(_norm(k)));
      if (ok) score++;
      detail.push({ q: item.q, reply: reply.trim(), ok });
      // 🌱 el regalo del duelo: lo fallado se siembra con la respuesta ideal
      if (!ok) { try { engine().observeExchange(item.q, item.a, { provider: 'bytgon-world-duelo' }); } catch {} }
    }

    let st = null;
    try { st = engine().status(ENGINE_ID); } catch {}
    const level = st ? levelOf(st.params, st.tokensLife) : 1;
    if (id !== '__main__') {
      const reg = registry(); const d = dragonOf(reg, id);
      if (d) { d.tokens_life = st ? st.tokensLife : d.tokens_life; saveRegistry(reg); }
      if (score < 5) await persistLoaded('duelo'); // las semillas del duelo viajan en su huevo
    }
    return { ok: true, id, name, topic: t, score, total: qs.length, detail, level,
      params: st ? st.params : 0, tokens: st ? st.tokensLife : 0 };
  });
}

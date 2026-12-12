// lib/context-engine.js — v170 «Memoria de tarea + contexto gobernable»
// =====================================================================
// El problema real que resuelve: en conversaciones largas, la compactación
// automática (v46.8) resumía el pasado con recortes por posición. Una
// corrección del usuario que llegaba en medio («no, el puerto es 8443») se
// perdía y la primera versión errónea (protegida como «ancla») sobrevivía: el
// agente retomaba la especificación VIEJA. Aquí:
//
//   📒 LIBRO DE LA TAREA por conversación (history/ctx/<id>.json), determinista:
//      · CORRECCIONES del usuario guardadas VERBATIM (nunca resumidas), con
//        estado vigente/superada (una corrección nueva sobre lo mismo supera a
//        la anterior; lo superado se conserva como «lo que NO hay que hacer»).
//      · VALORES EXACTOS (bóveda): ids, URLs, rutas, claves de configuración,
//        cadenas entrecomilladas, bloques de código → copiados tal cual.
//      · PASOS EJECUTADOS: herramienta + argumentos clave + resultado (ok/error).
//      · OBJETIVO: primera petición + último objetivo explícito.
//      El libro se inyecta en el system prompt de CADA turno (compacto) y,
//      sobre todo, ENCABEZA cualquier resumen de compactación: lo vigente
//      prevalece sobre lo antiguo por construcción, no por suerte.
//
//   🧠 PLAN DE CONTEXTO: qué bloques van en la siguiente llamada (secciones del
//      system prompt, memoria evocada, libro, mensajes recientes, resúmenes,
//      contexto extra) con tokens estimados y procedencia. Modos: auto (por
//      defecto), min (mínimo para preguntas cortas) y custom (presupuesto en
//      miles de tokens). El panel (assets/context-panel.js) puede previsualizar,
//      marcar/desmarcar bloques y añadir contexto manual.
//
//   🧹 COMPACTACIÓN v2: nivel 1 recorta como antes; nivel 2 colapsa el tramo
//      medio en UN mensaje que empieza por el libro (vigente, verbatim), sigue con
//      el resumen determinista de pasos y, si hay un modelo barato disponible,
//      añade un resumen estructurado validado (no puede contradecir lo vigente).
// Sin dependencias. Nunca lanza: todo best-effort con try/catch.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import store from './conv-store.js';

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const CTX_DIR = () => path.join(ROOT(), 'history', 'ctx');
const MAX_LEDGER_BYTES = 90_000;
const MAX_CORRECTIONS = 40, MAX_VAULT = 80, MAX_STEPS = 400;

/* ------------------------------------------------------------------ */
/* tokens                                                              */
/* ------------------------------------------------------------------ */
export function estimateTokens(s) {
  if (s == null) return 0;
  const str = typeof s === 'string' ? s : (() => { try { return JSON.stringify(s); } catch { return String(s); } })();
  // media empírica para español + código + JSON (~3,6 caracteres/token)
  return Math.ceil(str.length / 3.6);
}
export function msgTokens(m) {
  if (!m) return 0;
  let n = 0;
  if (typeof m.content === 'string') n += estimateTokens(m.content);
  else if (Array.isArray(m.content)) for (const p of m.content) n += p?.type === 'text' ? estimateTokens(p.text) : (p?.type === 'image_url' ? 900 : 200);
  if (m.tool_calls) n += estimateTokens(m.tool_calls);
  return n + 4;
}

/* ------------------------------------------------------------------ */
/* extracción determinista                                             */
/* ------------------------------------------------------------------ */
/* disparadores al INICIO de la frase (formas de corregir/ordenar) y en CUALQUIER posición (formas fuertes) */
const CORR_START_RE = /^(no[,.]?\s|no es\b|no era\b|olvida\b|olvídate\b|corrig|correcci[oó]n|error[:,]|en realidad\b|mejor usa\b|cambia(?:lo)?\s|c[aá]mbialo\b|quita\b|sustituye\b|reemplaza\b|ojo[,:]|cuidado[,:]|importante[,:]|recuerda[,:]|atenci[oó]n[,:]|wrong\b|actually\b|instead\b)/i;
const CORR_ANY_RE = /\b(no uses|no utilices|no hagas|no pongas|no (?:lo )?(?:mandes|envíes|repitas|cambies)|nunca|jamás|ya no|debe ser|tiene que ser|tienen que ser|siempre|[uú]nicamente|exactamente|tal cual|obligatorio|prohibido|en vez de|en lugar de|a partir de ahora|de ahora en adelante|don'?t|never|always|must|instead of)\b/i;
const CORRECTION_RE = { test: (s) => CORR_START_RE.test(s) || CORR_ANY_RE.test(s) };
const STOP = new Set('el la los las un una unos unas de del al a en con por para que se su sus es son fue era como más pero sin sobre este esta esto ese esa eso lo le les mi tu ya no si o y e u the and or of to in on for is are was be it this that with as at by from an'.split(' '));
export function keywords(text, max = 12) {
  const out = []; const seen = new Set();
  for (const w of String(text || '').toLowerCase().replace(/[^\p{L}\p{N}_./:-]+/gu, ' ').split(' ')) {
    if (w.length < 4 || STOP.has(w) || seen.has(w)) continue;
    seen.add(w); out.push(w); if (out.length >= max) break;
  }
  return out;
}
function sentences(text) {
  return String(text || '').split(/(?<=[.!?;])\s+|\n+/).map(s => s.trim()).filter(s => s.length >= 8 && s.length <= 600);
}
export function extractCorrections(text) {
  const out = [];
  for (const s of sentences(text)) if (CORRECTION_RE.test(s)) out.push(s.slice(0, 500));
  return out.slice(0, 6);
}
/** valores exactos: URLs, correos, rutas, ids, «cadenas», claves: valor, bloques de código */
export function extractVault(text) {
  const t = String(text || ''); const found = [];
  const VAL_STOP = new Set('no si sí es era ser será sera son fue está esta este ese esa eso lo los las la el un una de del al en con por para que se su mi tu ya hay ahora luego bien mal todo nada algo otro otra mismo misma como cómo donde dónde cuando cuándo debo debe debes deben usa uso usar pon poner tiene tienes tengo sería seria puede pueden quiero necesito hace hacer solo sólo más mas muy tal cual cuál qué'.split(' '));
  const clean = (v) => String(v || '').trim().replace(/[.,;:!?)\]»"']+$/, '');
  const push = (kind, value, key) => { value = clean(value); if (value.length >= 3 && value.length <= 3000) found.push(key ? { kind, value, key } : { kind, value }); };
  const okVal = (v) => { v = clean(v); return v.length >= 2 && !VAL_STOP.has(v.toLowerCase()); };
  const KEYS = 'puerto|port|modelo|model|versi[oó]n|version|id|token|clave|key|dominio|domain|host|ip|ruta|path|carpeta|archivo|file|usuario|user|tier|nivel|proveedor|provider|rama|branch|repo|bucket|tabla|table|endpoint|url|correo|email';
  /* «X no es A, es B» / «X ya no es A sino B»: el valor nuevo entra como kv y el viejo queda superado por clave */
  for (const m of t.matchAll(new RegExp('\\b(' + KEYS + ')\\s+(?:ya\\s+)?no\\s+(?:es|era|ser[aá])\\s+(?:el\\s+|la\\s+)?([\\w.\\-\\/:]{2,80})\\s*[,;.]?\\s*(?:sino(?:\\s+que)?\\s+)?(?:ahora\\s+)?(?:es|ser[aá]|pon|usa)?\\s*(?:el\\s+|la\\s+)?([\\w.\\-\\/:]{2,80})', 'gi'))) { if (okVal(m[3]) && clean(m[3]).toLowerCase() !== clean(m[2]).toLowerCase()) push('kv', m[1].toLowerCase() + '=' + clean(m[3]), m[1].toLowerCase()); }
  for (const m of t.matchAll(/```[\s\S]*?```/g)) push('code', m[0].slice(0, 3000));
  for (const m of t.matchAll(/https?:\/\/[^\s)"'<>»]+/g)) push('url', m[0]);
  for (const m of t.matchAll(/[\w.+-]+@[\w-]+\.[\w.-]+/g)) push('email', m[0]);
  for (const m of t.matchAll(/(?:^|[\s(])((?:\/|~\/|[A-Za-z]:\\)[\w.\-\/\\]{3,120})/g)) push('path', m[1]);
  for (const m of t.matchAll(/«([^»]{2,300})»|"([^"\n]{2,300})"|“([^”]{2,300})”|`([^`\n]{2,300})`/g)) push('quote', m[1] || m[2] || m[3] || m[4]);
  for (const m of t.matchAll(/\b([a-z][\w-]{1,40})\s*[:=]\s*([^\s,;]{2,120})/gi)) { if (!/^(http|https)$/i.test(m[1]) && okVal(m[2])) push('kv', m[1].toLowerCase() + '=' + clean(m[2]), m[1].toLowerCase()); }
  for (const m of t.matchAll(/\b(?=[\w-]*\d)(?=[\w-]*[a-zA-Z])[A-Za-z0-9][\w-]{5,80}\b/g)) { if (!/^\d+$/.test(m[0])) push('id', m[0]); }
  for (const m of t.matchAll(new RegExp('\\b(' + KEYS + ')\\s*(?:es|=|:|→|será|sera)?\\s*(?:el\\s+|la\\s+)?([\\w.\\-\\/:]{2,80})', 'gi'))) { if (okVal(m[2]) && !/^(no|es|era)$/i.test(m[2])) push('kv', m[1].toLowerCase() + '=' + clean(m[2]), m[1].toLowerCase()); }
  // dedupe (por valor)
  const seen = new Set(); const out = [];
  for (const f of found) { const k = f.kind + ':' + f.value; if (seen.has(k)) continue; seen.add(k); out.push(f); }
  return out.slice(0, 30);
}
function briefArgs(args) {
  try {
    const a = args && typeof args === 'object' ? args : {};
    const parts = [];
    for (const [k, v] of Object.entries(a)) {
      if (v == null) continue;
      let s = typeof v === 'string' ? v : JSON.stringify(v);
      if (k === 'content' || k === 'base64' || k === 'data_url' || s.length > 160) s = s.slice(0, 120) + '…(' + s.length + ')';
      parts.push(k + '=' + s);
      if (parts.join(' ').length > 320) break;
    }
    return parts.join(' ').slice(0, 340);
  } catch { return ''; }
}
function stepStatus(result) {
  if (!result || typeof result !== 'object') return 'ok';
  if (result.error) return 'error';
  if (result.ok === false) return 'fallo';
  if (result.interrupted) return 'interrumpido';
  if (result.applied === false || result.skipped) return 'sin-efecto';
  return 'ok';
}

/* ------------------------------------------------------------------ */
/* libro de la tarea                                                   */
/* ------------------------------------------------------------------ */
function ledgerPath(convId) { return path.join(CTX_DIR(), store.safeId(convId) + '.json'); }
function emptyLedger(convId) { return { id: store.safeId(convId), v: 1, goal: '', goal_latest: '', corrections: [], vault: [], steps: [], turns: 0, updatedAt: 0, summaries: [] }; }
export function readLedger(convId) {
  if (!convId) return emptyLedger('');
  try { const j = JSON.parse(fs.readFileSync(ledgerPath(convId), 'utf8')); if (j && typeof j === 'object') return { ...emptyLedger(convId), ...j }; } catch {}
  return emptyLedger(convId);
}
function writeLedger(convId, led) {
  led.updatedAt = Date.now();
  // presupuesto: recortar lo más viejo si el libro crece demasiado
  let txt = JSON.stringify(led);
  let guard = 0;
  while (txt.length > MAX_LEDGER_BYTES && guard++ < 20) {
    if (led.steps.length > 60) led.steps.splice(0, Math.ceil(led.steps.length * 0.3));
    else if (led.vault.length > 20) led.vault.splice(0, 10);
    else if (led.corrections.length > 12) { const i = led.corrections.findIndex(c => c.status !== 'active'); if (i >= 0) led.corrections.splice(i, 1); else led.corrections.splice(0, 1); }
    else break;
    txt = JSON.stringify(led);
  }
  store.atomicWrite(ledgerPath(convId), txt);
}
const sig = (s) => new Set(keywords(s, 10));
function overlap(a, b) { let n = 0; for (const w of a) if (b.has(w)) n++; return n; }

/** Registra un turno (determinista): correcciones/valores del usuario + pasos ejecutados. */
/** Alta en la bóveda: un kv nuevo del usuario con la misma clave y otro valor SUPERA al anterior (queda constancia). */
function upsertVault(led, v, turn, by = 'user') {
  let changed = false;
  const i = led.vault.findIndex(x => x.value === v.value);
  if (i >= 0) { const e = led.vault[i]; e.last_turn = turn; e.count = (e.count || 1) + 1; if (e.status === 'superseded' && by === 'user') { delete e.status; delete e.superseded_by; changed = true; } }
  else { led.vault.push({ ...v, turn, last_turn: turn, count: 1, by }); changed = true; }
  if (v.key && by === 'user') for (const e of led.vault) { if (e !== led.vault[i >= 0 ? i : led.vault.length - 1] && e.kind === 'kv' && (e.key || String(e.value).split('=')[0]) === v.key && e.value !== v.value && e.status !== 'superseded') { e.status = 'superseded'; e.superseded_by = turn; e.superseded_value = v.value; changed = true; } }
  return changed;
}
export async function recordTurn({ convId, userText = '', userMid = '', steps = [], finalText = '', turnUid = '', ts = Date.now() } = {}) {
  if (!convId) return null;
  return store.withLock('ctx:' + store.safeId(convId), async () => {
    const led = readLedger(convId);
    led.turns = (led.turns || 0) + 1;
    const turn = led.turns;
    const ut = String(userText || '').trim();
    if (ut) {
      if (!led.goal) led.goal = ut.slice(0, 400);
      if (/^(objetivo|quiero|necesito|meta|tarea)[:\s]/i.test(ut) || /\b(el objetivo es|lo que quiero es|necesito que)\b/i.test(ut)) led.goal_latest = ut.slice(0, 400);
      // correcciones (verbatim); una nueva sobre el mismo tema supera a las anteriores
      for (const c of extractCorrections(ut)) {
        const s = sig(c);
        for (const old of led.corrections) if (old.status === 'active' && overlap(s, sig(old.text)) >= 2 && old.text !== c) { old.status = 'superseded'; old.superseded_by = turn; }
        if (!led.corrections.some(x => x.text === c)) led.corrections.push({ text: c, turn, mid: userMid || undefined, ts, status: 'active' });
      }
      // valores exactos
      for (const v of extractVault(ut)) upsertVault(led, v, turn, 'user');
    }
    // pasos ejecutados (solo hechos: herramienta, argumentos clave, resultado)
    for (const s of (steps || [])) {
      if (!s || s.type !== 'tool_result') continue;
      led.steps.push({ turn, tool: s.name, args: briefArgs(s.args), status: stepStatus(s.result), err: s.result && s.result.error ? String(s.result.error).slice(0, 160) : undefined, ts });
      // valores que el agente ESCRIBIÓ (rutas/ids creados) también van a la bóveda, marcados como del agente
      try { const a = s.args || {}; for (const k of ['path', 'repo_path', 'local_path', 'file', 'url', 'id', 'name']) if (typeof a[k] === 'string' && a[k].length >= 3 && a[k].length <= 200) { if (!led.vault.some(x => x.value === a[k])) led.vault.push({ kind: 'path', value: a[k], turn, last_turn: turn, count: 1, by: 'agent:' + s.name }); } } catch {}
    }
    if (led.corrections.length > MAX_CORRECTIONS) led.corrections = led.corrections.filter(c => c.status === 'active').slice(-MAX_CORRECTIONS);
    if (led.vault.length > MAX_VAULT) led.vault = led.vault.sort((a, b) => (b.last_turn - a.last_turn) || (b.count - a.count)).slice(0, MAX_VAULT);
    if (led.steps.length > MAX_STEPS) led.steps = led.steps.slice(-MAX_STEPS);
    try { writeLedger(convId, led); } catch {}
    return led;
  });
}
/** Registra correcciones/valores de un mensaje del usuario ANTES de llamar al modelo (el turno actual). */
export function noteUserMessage({ convId, userText, userMid }) {
  if (!convId || !userText) return null;
  try {
    const led = readLedger(convId);
    const turn = (led.turns || 0) + 1;
    let dirty = false;
    for (const c of extractCorrections(userText)) {
      const s = sig(c);
      for (const old of led.corrections) if (old.status === 'active' && overlap(s, sig(old.text)) >= 2 && old.text !== c) { old.status = 'superseded'; old.superseded_by = turn; dirty = true; }
      if (!led.corrections.some(x => x.text === c)) { led.corrections.push({ text: c, turn, mid: userMid || undefined, ts: Date.now(), status: 'active', pending_turn: true }); dirty = true; }
    }
    for (const v of extractVault(userText)) { if (upsertVault(led, v, turn, 'user')) dirty = true; }
    if (!led.goal) { led.goal = String(userText).slice(0, 400); dirty = true; }
    if (dirty) writeLedger(convId, led);
    return led;
  } catch { return null; }
}

/** Bloque de texto del libro para el system prompt / el resumen de compactación. */
export function ledgerBlock(convId, { budgetChars = 6000, includeSteps = 12 } = {}) {
  const led = readLedger(convId);
  const active = led.corrections.filter(c => c.status === 'active').slice(-8);
  const superseded = led.corrections.filter(c => c.status !== 'active').slice(-4);
  const vault = led.vault.filter(v => v.status !== 'superseded').sort((a, b) => (b.last_turn - a.last_turn) || (b.count - a.count)).slice(0, 18);
  const vaultOld = led.vault.filter(v => v.status === 'superseded').slice(-4);
  const steps = includeSteps > 0 ? led.steps.slice(-includeSteps) : [];   /* v204 · slice(-0) devolvía TODOS los pasos */
  if (!active.length && !vault.length && !steps.length && !led.goal) return '';
  const L = [];
  L.push('📒 LIBRO DE LA TAREA (generado automáticamente de ESTA conversación; verbatim, sin resumir):');
  if (led.goal) L.push('• Objetivo inicial: ' + led.goal.replace(/\s+/g, ' ').slice(0, 300));
  if (led.goal_latest && led.goal_latest !== led.goal) L.push('• Objetivo actual: ' + led.goal_latest.replace(/\s+/g, ' ').slice(0, 300));
  if (active.length) {
    /* v204 · estas frases se detectan con reglas (palabras como «siempre», «nunca», «en vez de»): son palabras literales del usuario,
       pero su ALCANCE lo da el mensaje completo. Antes se presentaban como norma absoluta y una frase dicha para un caso se
       aplicaba a todo. */
    L.push('• CORRECCIONES VIGENTES del usuario en esta conversación (sus palabras literales, con el turno en que las dijo; una posterior sobre lo mismo sustituye a la anterior. Valen para aquello de lo que hablaba: si dudas del alcance, relee su mensaje completo):');
    for (const c of active) L.push('   ✔ [turno ' + c.turn + '] «' + c.text.replace(/\s+/g, ' ') + '»');
  }
  if (superseded.length || vaultOld.length) {
    L.push('• SUPERADO (ya NO vale; no lo vuelvas a aplicar):');
    for (const c of superseded) L.push('   ✘ [turno ' + c.turn + '] «' + c.text.replace(/\s+/g, ' ').slice(0, 200) + '»');
    for (const v of vaultOld) L.push('   ✘ [turno ' + v.turn + '] ' + v.value.slice(0, 120) + ' → ahora ' + String(v.superseded_value || '').slice(0, 120) + ' (turno ' + v.superseded_by + ')');
  }
  if (vault.length) {
    L.push('• VALORES EXACTOS (usa estas cadenas literalmente; nunca las reconstruyas de memoria):');
    for (const v of vault) L.push('   · ' + v.kind + ': ' + (v.kind === 'code' ? v.value.slice(0, 400).replace(/\n/g, '⏎') : v.value.slice(0, 220)) + (v.by && v.by !== 'user' ? '  (creado por ' + v.by + ')' : ''));
  }
  if (steps.length) {
    L.push('• ÚLTIMOS PASOS EJECUTADOS (hechos, no suposiciones):');
    for (const s of steps) L.push('   ' + (s.status === 'ok' ? '✓' : s.status === 'error' || s.status === 'fallo' ? '✗' : '○') + ' t' + s.turn + ' ' + s.tool + (s.args ? ' ' + s.args.slice(0, 160) : '') + ' → ' + s.status + (s.err ? ': ' + s.err.slice(0, 100) : ''));
  }
  L.push('Regla: si algo del historial contradice este libro, manda el libro. Si falta un dato, consúltalo (read_file / recall_memory / brain_search) en vez de suponerlo.');
  let txt = L.join('\n');
  if (txt.length > budgetChars) txt = txt.slice(0, budgetChars - 40) + '\n… [libro recortado]';
  return txt;
}

/* ------------------------------------------------------------------ */
/* plan de contexto                                                    */
/* ------------------------------------------------------------------ */
const NOTE_MARKERS = ['🧠 MEMORIA RELEVANTE', '🧭 MISIONES', '🪞 RECETAS APRENDIDAS', '📒 LIBRO DE LA TAREA', '🧭 '];
/** Divide el system prompt en secciones por cabeceras en mayúsculas y notas inyectadas. */
export function splitSystem(text) {
  const lines = String(text || '').split('\n');
  const blocks = []; let cur = { id: 'sys:identidad', title: 'Identidad, manual de estudios y reglas base', lines: [], kind: 'system', core: true };
  const push = () => { if (cur.lines.length) blocks.push({ ...cur, text: cur.lines.join('\n') }); };
  for (const ln of lines) {
    const header = /^([A-Z][A-Z0-9 &/(),.'’\-–—]{5,80}):\s*$/.exec(ln.trim());
    const noteIdx = NOTE_MARKERS.findIndex(m => ln.startsWith(m));
    if (header) { push(); const slug = header[1].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40); cur = { id: 'sys:' + slug, title: header[1].trim(), lines: [ln], kind: 'system', core: /task continuation|other|memory workflow|tool extension/i.test(header[1]) }; }
    else if (noteIdx >= 0 && /^(🧠|🧭|🪞|📒)/.test(ln)) { push(); const title = ln.split('(')[0].trim().slice(0, 60); cur = { id: (ln.startsWith('📒') ? 'ledger' : 'mem:' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30)), title, lines: [ln], kind: ln.startsWith('📒') ? 'ledger' : 'memory', core: ln.startsWith('📒') };
    }
    else cur.lines.push(ln);
  }
  push();
  return blocks.map(b => { const { lines, ...rest } = b; return { ...rest, tokens: estimateTokens(rest.text) }; });
}
function previewOf(m) {
  const c = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.filter(p => p?.type === 'text').map(p => p.text).join(' ') : '';
  const calls = (m.tool_calls || []).map(t => t.name || t.function?.name).filter(Boolean);
  return (calls.length ? '🛠 ' + calls.join(', ') + ' ' : '') + String(c || '').replace(/\s+/g, ' ').slice(0, 140);
}
/** Agrupa los mensajes (menos el system) en «grupos» indivisibles: user | assistant+sus tools */
function groupMessages(msgs) {
  const groups = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === 'tool' && groups.length) { groups[groups.length - 1].items.push(m); continue; }
    groups.push({ items: [m], role: m.role, idx: i });
  }
  return groups.map((g, gi) => ({ id: 'msg:' + gi, gi, role: g.role, items: g.items, tokens: g.items.reduce((n, m) => n + msgTokens(m), 0), preview: previewOf(g.items[0]) + (g.items.length > 1 ? ' (+' + (g.items.length - 1) + ' resultados)' : '') }));
}
/**
 * plan({ system, messages, convId, mode, budget, include, exclude, extras })
 *  mode: 'auto' | 'min' | 'custom'; budget en tokens (custom); include/exclude: ids de bloque.
 *  extras: [{ id, title, text, kind:'extra' }] (contexto manual ya resuelto por el servidor).
 * Devuelve { blocks, convo, totals }.
 */
export function plan({ system = '', messages = [], convId = '', mode = 'auto', budget = 0, include = [], exclude = [], extras = [], ledgerText = null } = {}) {
  mode = ['auto', 'min', 'custom'].includes(mode) ? mode : 'auto';
  const inc = new Set(include || []), exc = new Set(exclude || []);
  const sysBlocks = splitSystem(system);
  const ledger = ledgerText != null ? ledgerText : (convId ? ledgerBlock(convId) : '');
  const groups = groupMessages(messages);
  const lastGroupIdx = groups.length - 1;
  const budgetTok = mode === 'custom' && budget > 0 ? Math.max(1500, budget) : (mode === 'min' ? 4000 : 0);
  // decisión por modo
  const blocks = [];
  for (const b of sysBlocks) {
    let on = true;
    if (mode === 'min') on = !!b.core;
    if (mode === 'custom' && budgetTok < 20000 && !b.core && b.kind === 'system' && b.tokens > 600) on = false;
    blocks.push({ ...b, included: on, source: b.kind === 'memory' ? 'memoria' : 'sistema', locked: b.id === 'sys:identidad' });
  }
  if (ledger) blocks.push({ id: 'ledger', title: '📒 Libro de la tarea (correcciones vigentes, valores exactos, pasos)', kind: 'ledger', text: ledger, tokens: estimateTokens(ledger), included: true, source: 'conversación', locked: false });
  for (const e of extras) blocks.push({ id: e.id || ('extra:' + blocks.length), title: e.title || 'Contexto extra', kind: 'extra', text: String(e.text || '').slice(0, 60_000), tokens: estimateTokens(String(e.text || '').slice(0, 60_000)), included: true, source: e.source || 'manual' });
  // mensajes: de más reciente a más antiguo
  let usedMsgTok = 0;
  const fixed = blocks.filter(b => b.included).reduce((n, b) => n + b.tokens, 0);
  const msgBudget = budgetTok > 0 ? Math.max(800, budgetTok - fixed) : Infinity;
  const msgBlocks = [];
  for (let gi = groups.length - 1; gi >= 0; gi--) {
    const g = groups[gi];
    let on = true;
    if (gi === lastGroupIdx) on = true;                                   // el mensaje actual siempre
    else if (mode === 'min') on = gi >= lastGroupIdx - 1 && usedMsgTok + g.tokens <= msgBudget;   // v170.1 — mensaje actual + el intercambio anterior
    else if (mode === 'custom') on = usedMsgTok + g.tokens <= msgBudget;
    if (gi === 0 && mode !== 'min') on = on || true;                      // el primer mensaje del usuario (ancla) salvo en min
    if (on) usedMsgTok += g.tokens;
    msgBlocks.push({ id: g.id, title: (g.role === 'user' ? '👤 Usuario' : g.role === 'assistant' ? '🐲 Bytgon' : '🛠 ' + g.role) + ' · #' + (gi + 1), kind: 'message', role: g.role, gi, tokens: g.tokens, included: on, source: 'conversación', preview: g.preview, locked: gi === lastGroupIdx });
  }
  msgBlocks.reverse();
  blocks.push(...msgBlocks);
  // overrides explícitos del usuario
  for (const b of blocks) { if (b.locked) { b.included = true; continue; } if (inc.has(b.id)) b.included = true; if (exc.has(b.id)) b.included = false; }
  // ensamblar
  const sysText = blocks.filter(b => (b.kind === 'system' || b.kind === 'memory' || b.kind === 'ledger' || b.kind === 'extra') && b.included).map(b => b.text).join('\n\n');
  const convo = [{ role: 'system', content: sysText }];
  const dropped = [];
  for (const mb of msgBlocks) { const g = groups[mb.gi]; if (mb.included) convo.push(...g.items); else dropped.push(g); }
  if (dropped.length) {
    // nota breve del tramo omitido (para que el modelo sepa que existe y dónde mirar)
    const note = { role: 'user', content: `[CONTEXTO OMITIDO A PROPÓSITO: ${dropped.length} tramo(s) anteriores de esta conversación no se incluyen en esta llamada por el plan de contexto elegido (${mode}). El 📒 libro de la tarea del system prompt conserva las correcciones vigentes y los valores exactos. Si necesitas un detalle omitido, pídelo o usa brain_search.]` };
    // insertar tras el system, antes del primer mensaje incluido
    convo.splice(1, 0, note);
  }
  const totals = { included_tokens: blocks.filter(b => b.included).reduce((n, b) => n + b.tokens, 0) + (dropped.length ? 80 : 0), total_tokens: blocks.reduce((n, b) => n + b.tokens, 0), budget: budgetTok || null, mode, dropped_groups: dropped.length, groups: groups.length };
  return { blocks: blocks.map(({ text, ...b }) => ({ ...b, chars: text ? text.length : undefined })), convo, totals };
}

/* ------------------------------------------------------------------ */
/* compactación v2                                                     */
/* ------------------------------------------------------------------ */
function shrink(s, head, note) { s = String(s ?? ''); if (s.length <= head + 200) return s; return s.slice(0, head) + `\n… [${note || 'recortado'}: ${s.length - head} chars omitidos]`; }
export function convoCharSize(convo) { let n = 0; for (const m of convo) { try { n += JSON.stringify(m).length; } catch { n += String(m?.content || '').length; } } return n; }

export async function compact({ convId = '', convo, level = 1, llmOnce = null, keepRecent = null, timeoutMs = 25000 } = {}) {
  const n = convo.length;
  const keep = keepRecent || (level >= 2 ? 8 : 14);
  let headEnd = 0;
  while (headEnd < n && convo[headEnd] && convo[headEnd].role === 'system') headEnd++;
  if (headEnd < n && convo[headEnd] && convo[headEnd].role === 'user') headEnd++;
  const protectedFrom = Math.max(headEnd, n - keep);
  const ledger = convId ? ledgerBlock(convId, { budgetChars: 7000, includeSteps: 18 }) : '';
  // nivel 1: recortes por posición (como v46.8), pero NUNCA se recorta un mensaje del usuario que contenga una corrección
  for (let i = headEnd; i < protectedFrom; i++) {
    const m = convo[i]; if (!m) continue;
    if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > 1600) m.content = shrink(m.content, 1200, 'resultado antiguo compactado — reejecuta la herramienta si necesitas el dato completo');
    else if (m.role === 'assistant' && typeof m.content === 'string' && m.content.length > 4000) m.content = shrink(m.content, 3000, 'respuesta antigua compactada');
    else if (m.role === 'user' && Array.isArray(m.content)) m.content = m.content.map(p => p?.type === 'image_url' ? { type: 'text', text: '[imagen de un turno anterior omitida al compactar el contexto]' } : (p?.type === 'text' && p.text && p.text.length > 4000 && !extractCorrections(p.text).length ? { type: 'text', text: shrink(p.text, 3000, 'texto antiguo compactado') } : p));
    else if (m.role === 'user' && typeof m.content === 'string' && m.content.length > 6000 && !extractCorrections(m.content).length) m.content = shrink(m.content, 4000, 'mensaje antiguo compactado');
  }
  // el ancla (primer user) se conserva, pero con aviso si hay correcciones posteriores vigentes
  if (convId && headEnd > 0 && convo[headEnd - 1] && convo[headEnd - 1].role === 'user' && typeof convo[headEnd - 1].content === 'string') {
    const led = readLedger(convId);
    if (led.corrections.some(c => c.status === 'active') && !convo[headEnd - 1].content.includes('[⚠ NOTA v170')) convo[headEnd - 1].content += '\n\n[⚠ NOTA v170: partes de esta petición inicial fueron corregidas después. Manda el 📒 LIBRO DE LA TAREA (correcciones vigentes) del system prompt.]';
  }
  if (level < 2 || n <= headEnd + keep + 2) return { convo, level: 1, ledger };
  // nivel 2: colapsar el tramo medio respetando pares assistant↔tools
  let tailStart = Math.max(headEnd, n - keep);
  while (tailStart > headEnd && convo[tailStart] && convo[tailStart].role === 'tool') tailStart--;
  const head = convo.slice(0, headEnd), middle = convo.slice(headEnd, tailStart), tail = convo.slice(tailStart);
  if (!middle.length) return { convo, level: 1, ledger };
  const lines = [];
  for (const m of middle) {
    if (m.role === 'assistant') {
      const calls = (m.tool_calls || []).map(t => t.name || t.function?.name).filter(Boolean);
      if (calls.length) lines.push(`- assistant → tools: ${calls.join(', ')}`);
      if (m.content) lines.push(`- assistant: ${String(m.content).replace(/\s+/g, ' ').slice(0, 220)}`);
    } else if (m.role === 'tool') {
      let brief = '';
      try { const r = typeof m.content === 'string' ? JSON.parse(m.content) : m.content; brief = r?.error ? ('ERROR: ' + String(r.error).slice(0, 160)) : r?.ok === false ? ('fallo: ' + JSON.stringify(r).slice(0, 160)) : r?.interrupted ? 'interrumpido (no ejecutado)' : (r?.applied === false ? 'SIN EFECTO: ' + JSON.stringify(r).slice(0, 140) : 'ok ' + JSON.stringify(r).replace(/\s+/g, ' ').slice(0, 160)); }
      catch { brief = String(m.content || '').replace(/\s+/g, ' ').slice(0, 160); }
      lines.push(`  · ${m.name || 'tool'} ⇒ ${brief}`);
    } else if (m.role === 'user') {
      const txt = Array.isArray(m.content) ? m.content.filter(p => p?.type === 'text').map(p => p.text).join(' ') : String(m.content || '');
      const corr = extractCorrections(txt);
      if (corr.length) lines.push(`- user (CORRECCIÓN, verbatim): ${corr.map(c => '«' + c + '»').join(' ')}`);
      else if (txt.trim()) lines.push(`- user: ${txt.replace(/\s+/g, ' ').slice(0, 220)}`);
    }
  }
  let llmSummary = '';
  /* v186 · resumen PERSISTENTE: el mismo tramo no se vuelve a resumir con el modelo (ni en la misma vuelta ni en turnos siguientes);
     se guarda en el libro de la tarea de ESTA conversación (nunca se mezcla con otra) con la firma del tramo */
  const sigKey = (() => { let h = 5381; const str = middle.map(m => (m.role || '') + ':' + (typeof m.content === 'string' ? m.content.slice(0, 200) : JSON.stringify(m.content || '').slice(0, 200))).join('|'); for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0; return 'c' + h.toString(36) + '_' + middle.length; })();
  let cachedSummary = null;
  if (convId) { try { const led0 = readLedger(convId); cachedSummary = (led0.summaries || []).find(x => x && x.key === sigKey && x.text) || null; } catch {} }
  if (cachedSummary) llmSummary = cachedSummary.text;
  else if (typeof llmOnce === 'function') {
    try {
      const src = middle.map(m => `${m.role}${m.name ? '(' + m.name + ')' : ''}: ${typeof m.content === 'string' ? m.content.slice(0, 1200) : JSON.stringify(m.content).slice(0, 600)}${m.tool_calls ? ' [tools: ' + m.tool_calls.map(t => t.name || t.function?.name).join(',') + ']' : ''}`).join('\n').slice(0, 60_000);
      const prompt = `Resume el siguiente tramo de una conversación de trabajo entre un usuario y un agente, en español, en JSON con esta forma exacta: {"hecho":[...],"decisiones":[...],"pendiente":[...],"cuidado":[...]}. Reglas: (1) copia identificadores, rutas, URLs, modelos, versiones y valores EXACTAMENTE como aparecen, jamás los reconstruyas; (2) las CORRECCIONES del usuario mandan: si el tramo contiene una instrucción y después una corrección, en "decisiones" pon SOLO la corregida y en "cuidado" pon «ya no: <lo viejo>»; (3) nada de suposiciones: si algo no está claro, ponlo en "pendiente"; (4) máximo 12 puntos por lista, frases cortas.\n${ledger ? 'LIBRO VIGENTE (prevalece):\n' + ledger.slice(0, 3000) + '\n\n' : ''}TRAMO:\n${src}\n\nResponde SOLO con el JSON.`;
      const out = await Promise.race([llmOnce(prompt, { maxTokens: 900, temperature: 0 }), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))]);
      const txt = typeof out === 'string' ? out : (out && (out.text || out.content)) || '';
      const j = JSON.parse(String(txt).replace(/^```json\s*|```$/g, '').trim());
      const L = [];
      for (const [k, label] of [['hecho', 'HECHO'], ['decisiones', 'DECISIONES VIGENTES'], ['pendiente', 'PENDIENTE'], ['cuidado', 'CUIDADO (ya no vale)']]) if (Array.isArray(j[k]) && j[k].length) L.push(label + ':\n' + j[k].slice(0, 12).map(x => '  - ' + String(x).slice(0, 240)).join('\n'));
      llmSummary = L.join('\n');
      if (llmSummary && convId) { try { const led1 = readLedger(convId); led1.summaries = (led1.summaries || []).filter(x => x && x.key !== sigKey); led1.summaries.push({ key: sigKey, text: llmSummary.slice(0, 6000), at: Date.now(), n: middle.length }); if (led1.summaries.length > 8) led1.summaries.splice(0, led1.summaries.length - 8); writeLedger(convId, led1); } catch {} }
    } catch { llmSummary = ''; }
  }
  const summary = { role: 'user', content: `[CONTEXTO COMPACTADO AUTOMÁTICAMENTE v170 — ${middle.length} mensajes anteriores de ESTA MISMA tarea. Los pasos listados YA se ejecutaron: NO los repitas; continúa desde el final. Lo que sigue está ordenado por autoridad: primero el libro (vigente, verbatim), luego el registro literal de pasos, luego un resumen.]\n\n${ledger ? ledger + '\n\n' : ''}REGISTRO DE PASOS DEL TRAMO COMPACTADO:\n${lines.join('\n').slice(0, 14_000)}${llmSummary ? '\n\nRESUMEN ESTRUCTURADO (validado contra el libro; si contradice al libro, manda el libro):\n' + llmSummary.slice(0, 6000) : ''}` };
  const next = [...head, summary, ...tail];
  convo.length = 0; convo.push(...next);
  return { convo, level: 2, ledger, llm: !!llmSummary, cached: !!cachedSummary, collapsed: middle.length };
}

/* ------------------------------------------------------------------ */
/* contexto extra (manual / otra conversación / URL)                   */
/* ------------------------------------------------------------------ */
export async function resolveExtras(list, { fetchUrl = null } = {}) {
  const out = [];
  for (const [i, e] of (Array.isArray(list) ? list : []).slice(0, 8).entries()) {
    try {
      if (!e || typeof e !== 'object') continue;
      if (e.type === 'text' && e.text) out.push({ id: 'extra:text:' + i, title: e.title || 'Contexto pegado', text: String(e.text).slice(0, 60_000), source: 'manual' });
      else if (e.type === 'conv' && e.id) {
        const c = await store.readConv(e.id); if (!c) continue;
        const from = Math.max(0, parseInt(e.from || 0, 10) || 0), to = Math.min(c.messages.length, parseInt(e.to || c.messages.length, 10) || c.messages.length);
        const txt = c.messages.slice(from, to).filter(m => m.role === 'user' || m.role === 'assistant').map(m => (m.role === 'user' ? 'Usuario' : 'Bytgon') + ': ' + String(m.content || '').slice(0, 2000)).join('\n');
        out.push({ id: 'extra:conv:' + i, title: 'Conversación «' + (c.summary || e.id).slice(0, 50) + '» (mensajes ' + from + '–' + to + ')', text: txt.slice(0, 60_000), source: 'conversación ' + e.id });
      } else if (e.type === 'url' && e.url && fetchUrl) {
        const txt = await fetchUrl(String(e.url)); if (txt) out.push({ id: 'extra:url:' + i, title: 'Web: ' + String(e.url).slice(0, 80), text: String(txt).slice(0, 40_000), source: String(e.url) });
      }
    } catch {}
  }
  return out;
}

export default { estimateTokens, msgTokens, keywords, extractCorrections, extractVault, readLedger, recordTurn, noteUserMessage, ledgerBlock, splitSystem, plan, compact, convoCharSize, resolveExtras };

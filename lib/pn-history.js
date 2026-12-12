// lib/pn-history.js — v217 · ÍNDICE DEL HISTORIAL del repositorio (history/AAAA-MM-DD/conversation_*.json), hecho en el servidor
// =====================================================================================================================
// Por qué: para pintar la lista «Conversaciones» el panel LEÍA ENTEROS los 60 últimos archivos del historial (uno a uno, por
// /api/admin-save?action=read) solo para sacarles un título y una huella: 36,7 MB con los datos reales del 19-nov-2026. Guardaba el
// resultado en el localStorage del navegador, que en el panel está al límite y se purga, así que se repetía en cada entrada.
// Ahora el servidor calcula lo mismo UNA vez por archivo (lo guarda en data/panel/history-index.json, con la fecha y el tamaño de
// cada archivo: si cambia, se recalcula) y lo entrega en una respuesta de unas decenas de KB.
//   · el título y la huella se calculan EXACTAMENTE como en el panel (`_conversationSummary` y `_msgFingerprint` de admin.html):
//     el banco los compara con los del propio panel;
//   · la elección de archivos es la misma (días del más nuevo al más viejo hasta juntar 60; orden por la hora del nombre);
//   · solo vale cuando el historial vive en el disco de la central (GitHub apagado o en espejo, o modo local). Con GitHub como
//     almacén en caliente, o en serverless, contesta { ok:false, reason } y el panel sigue con el método de siempre.
// Los archivos se leen de uno en uno y cediendo el turno entre lecturas: el servidor no se queda parado.
// =====================================================================================================================
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const HIST_BUILD = '217.0';
export const HIST_MAX = 60;                 // el mismo tope que CONV_MAX en admin.html
const FILE_MAX_BYTES = 64 * 1024 * 1024;    // un archivo mayor no se abre (se enseña con el día como título, como cuando falla la lectura)
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const cacheFile = () => path.join(ROOT(), 'data', 'panel', 'history-index.json');

/* ── las mismas palabras vacías que el panel (copiadas de admin.html; el banco comprueba que siguen iguales) ── */
const _STOPWORDS = new Set((
  // Spanish, English, French, German, Portuguese, Italian — most common stopwords
  "a al algo alguna algunas alguno algunos ante antes aqui aquí así como con contra cual cuando de del desde donde dos durante e el ella ellas ellos en entre era erais eran eras eres es esa esas ese eso esos esta estaba estabais estaban estabas estad estada estadas estado estados estais estamos estan están estar estas este esto estos estoy fue fueron fui fuimos ha habéis haber habia había habían han has hasta hay he hemos hola hoy id la las le les lo los más me mi mis mismo mucho muchos muy nada ni no nos nosotras nosotros nuestra nuestras nuestro nuestros o os otra otras otro otros para pero poco por porque que qué quien quién quienes quiénes se sea seamos sean ser sera será serán seria sería si sí siendo sin sobre sois solo somos son soy su sus también tampoco tan tanto te tendra tendrá tendran tendrán tendre tendré tenemos tener tengo ti tiene tienen toda todas todo todos tu tú tus tuya tuyas tuyo tuyos un una unas uno unos vais ve vosotras vosotros vuestra vuestras vuestro vuestros y ya yo " +
  "the a an and or but if then else when while of in on at by for to from with without into about over after before is are was were be been being am do does did doing have has had having i you he she it we they me him her us them my your his its our their this that these those there here what which who whom whose why how not no yes oh ah um uh ok okay just very really much many some any all most few more less other another such own same so too also up down out off then once " +
  "le la les des un une et ou mais où donc car ni de du au aux par pour avec sans dans sur sous sont est été être avoir tres très " +
  "der die das den dem ein eine einen einem einer und oder aber wenn dann weil dass mit ohne von zu auf in im am ist sind war waren sein haben hat hatte " +
  "o e ou mas se então porque que qual quem quando onde como muito muita pouco pouca para por com sem em no na os as um uma uns umas " +
  "il lo la le i gli un una di da del della dei delle che chi cosa come quando dove perché molto poco con senza per tra fra"
).split(/\s+/).filter(Boolean));

function collatorFor(lang) {
  try { const l = String(lang || '').trim(); if (l && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(l) && Intl.Collator.supportedLocalesOf([l]).length) return new Intl.Collator(l); } catch { /* idioma no válido */ }
  return new Intl.Collator();
}
/** Las palabras más repetidas (igual que `_conversationKeywords` del panel; el desempate alfabético usa el idioma del navegador). */
export function conversationKeywords(history, maxWords = 3, lang = '') {
  const freq = new Map();
  for (const m of (history || [])) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const text = String(m.content || '').toLowerCase();
    const tokens = text.split(/[^\p{L}\p{N}]+/u);
    for (const t of tokens) {
      if (!t) continue;
      if (t.length < 3) continue;
      if (/^\d+$/.test(t)) continue;
      if (_STOPWORDS.has(t)) continue;
      freq.set(t, (freq.get(t) || 0) + 1);
    }
  }
  if (!freq.size) return [];
  const col = collatorFor(lang);
  const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1] || col.compare(a[0], b[0]));
  return sorted.slice(0, maxWords).map(([w]) => w);
}
/** El título de una conversación (igual que `_conversationSummary` del panel). */
export function conversationSummary(history, lang = '') {
  const kws = conversationKeywords(history, 2, lang);
  if (kws.length >= 2) return kws[0] + ' · ' + kws[1];
  if (kws.length === 1) return kws[0];
  const firstUser = (history || []).find((m) => m && m.role === 'user');
  const txt = String((firstUser && firstUser.content) || '').trim();
  if (!txt) return 'conversación';
  return txt.split(/\s+/).slice(0, 3).join(' ').slice(0, 30);
}
/** La huella de una conversación (igual que `_msgFingerprint` del panel): enteros de 32 bits, sin repetir, en orden de aparición. */
export function msgFingerprint(messages) {
  if (!Array.isArray(messages) || !messages.length) return [];
  const out = new Set();
  for (const m of messages) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const raw = typeof m.content === 'string' ? m.content : (m.content ? JSON.stringify(m.content) : '');
    const t = raw.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 160);
    if (t.length < 8) continue;
    let h = 0;
    for (let i = 0; i < t.length; i++) h = ((h << 5) - h + t.charCodeAt(i)) | 0;
    out.add(h);
  }
  return [...out];
}
/** Huella → texto corto (4 bytes por entero, base64) y vuelta. */
export function packFp(arr) { const b = Buffer.alloc((arr || []).length * 4); (arr || []).forEach((v, i) => b.writeInt32LE(v | 0, i * 4)); return b.toString('base64'); }
export function unpackFp(s) { try { const b = Buffer.from(String(s || ''), 'base64'); const out = []; for (let i = 0; i + 4 <= b.length; i += 4) out.push(b.readInt32LE(i)); return out; } catch { return []; } }

/** La hora de un archivo del historial, por su nombre (igual que `_tsFromHistoryPath` del panel). */
export function tsFromHistoryPath(p) {
  const m = String(p).match(/conversation_(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  if (!m) return 0;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`);
  return isFinite(t) ? t : 0;
}

/** ¿El historial de esta instalación vive en el disco? (si no, el índice no vale y el panel usa el método de siempre) */
export async function historyOnDisk() {
  try { const vd = await import('./vps-detect.js'); if (vd.isServerless && vd.isServerless()) return { ok: false, reason: 'serverless' }; } catch { /* sin detector: se sigue */ }
  try { const dl = await import('./desktop-local.js'); if (dl.isLocalStorage && dl.isLocalStorage()) return { ok: true, why: 'local' }; } catch { /* sin modo local */ }
  try {
    const cx = await import('./connections.js'); const eff = cx.effectiveConnections();
    if (!eff.github.configured) return { ok: true, why: 'sin-github' };
    if (eff.autonomous) return { ok: true, why: eff.github.enabled ? 'espejo' : 'github-apagado' };
    return { ok: false, reason: 'github' };
  } catch { return { ok: false, reason: 'desconocido' }; }
}

/** Los archivos que enseña el panel: días del más nuevo al más viejo hasta juntar HIST_MAX; orden por la hora del nombre. */
export async function listEntries(root = ROOT()) {
  const base = path.join(root, 'history'); let days = [];
  try { days = (await fsp.readdir(base, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse(); } catch { return []; }
  let entries = [];
  for (const day of days) {
    if (!/^[.A-Za-z0-9_-]+$/.test(day)) continue;
    let files = []; try { files = await fsp.readdir(path.join(base, day), { withFileTypes: true }); } catch { continue; }
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith('.json') || !/^[.A-Za-z0-9_-]+$/.test(f.name)) continue;
      const rel = 'history/' + day + '/' + f.name;
      entries.push({ path: rel, day, name: f.name, savedAt: tsFromHistoryPath(rel) });
    }
    if (entries.length >= HIST_MAX) break;
  }
  entries.sort((a, b) => b.savedAt - a.savedAt);
  return entries.slice(0, HIST_MAX);
}

let _mem = null;   // { files: { ruta: { m, s, n, f, sum: { idioma: título } } } }
function loadCache() {
  if (_mem) return _mem;
  try { const j = JSON.parse(fs.readFileSync(cacheFile(), 'utf8')); if (j && j.build === HIST_BUILD && j.files && typeof j.files === 'object') { _mem = j; return _mem; } } catch { /* sin caché */ }
  _mem = { build: HIST_BUILD, files: {} }; return _mem;
}
function saveCache() {
  try { const f = cacheFile(); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(_mem), { mode: 0o600 }); fs.renameSync(tmp, f); } catch { /* la caché es opcional */ }
}
const yieldTurn = () => new Promise((r) => setImmediate(r));

let _building = null;
/** El índice: { ok, h, entries: [{ p, t, n, s, f }], total } — o { ok:false, reason }.
 *  p = ruta · t = hora (ms) · n = mensajes · s = título · f = huella (base64). `lang` = idioma del navegador (desempates del título). */
export async function historyIndex({ lang = '', root = ROOT() } = {}) {
  const where = await historyOnDisk(); if (!where.ok) return { ok: false, reason: where.reason };
  if (_building) { try { await _building; } catch { /* la otra petición falló: se intenta de nuevo */ } }
  const run = (async () => {
    const L = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(String(lang || '')) ? String(lang) : '-';   /* clave de caché: solo un idioma bien formado */
    const entries = await listEntries(root); const cache = loadCache(); let dirty = false; const out = []; const sig = crypto.createHash('sha1').update(HIST_BUILD + '|' + L);
    for (const e of entries) {
      const abs = path.join(root, e.path); let st; try { st = await fsp.stat(abs); } catch { continue; }
      const m = Math.floor(st.mtimeMs), s = st.size; let c = cache.files[e.path];
      if (!c || c.m !== m || c.s !== s || !c.sum || typeof c.sum[L] !== 'string') {
        let msgs = null, count = 0;
        if (s <= FILE_MAX_BYTES) { try { const j = JSON.parse(await fsp.readFile(abs, 'utf8')); msgs = Array.isArray(j.messages) ? j.messages : []; count = j.message_count || msgs.length; } catch { msgs = null; } }
        if (msgs) {
          const keep = c && c.m === m && c.s === s ? c : { m, s, n: count, f: packFp(msgFingerprint(msgs)), sum: {} };
          keep.sum[L] = conversationSummary(msgs, lang); c = cache.files[e.path] = keep; dirty = true;
        } else { c = null; }   /* ilegible: sin título propio (el panel enseña el día), y no se guarda para reintentar */
        await yieldTurn();
      }
      sig.update('|' + e.path + ':' + m + ':' + s);
      out.push(c ? { p: e.path, t: e.savedAt, n: c.n || 0, s: c.sum[L], f: c.f || '' } : { p: e.path, t: e.savedAt, n: 0, s: '', f: '' });
    }
    /* lo que ya no está entre los elegidos se olvida (la caché no crece sin fin) */
    const alive = new Set(entries.map((e) => e.path)); for (const k of Object.keys(cache.files)) if (!alive.has(k)) { delete cache.files[k]; dirty = true; }
    if (dirty) saveCache();
    return { ok: true, build: HIST_BUILD, h: sig.digest('hex').slice(0, 20), total: out.length, entries: out };
  })();
  _building = run.finally(() => { if (_building === guard) _building = null; }); const guard = _building;
  return run;
}

export default { HIST_BUILD, HIST_MAX, conversationKeywords, conversationSummary, msgFingerprint, packFp, unpackFp, tsFromHistoryPath, historyOnDisk, listEntries, historyIndex };

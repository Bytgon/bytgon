// lib/cx-catalog.js — v277 · CONVERSACIONES 3: el CATÁLOGO (una lista, una fila por conversación, y abrir siempre)
// =====================================================================================================================
// Hasta la v276 la lista «Conversaciones» del panel mezclaba tres almacenes: las sesiones del navegador, las copias por día
// (history/AAAA-MM-DD/conversation_<hora>_<motivo>.json: la conversación ENTERA cada vez que se cambiaba de chat, se empezaba otro o
// pasaba la medianoche) y las de la central (history/conv-<id>.json, con un índice de 150). La misma conversación salía muchas veces,
// «Sin duplicadas» comparaba por parecido (y una copia que es el principio de otra más larga no se parece), y una conversación
// reanudada desde una copia aparecía con un identificador que el panel tomaba por una ruta que no existe: «No se pudo cargar».
//
// Aquí hay UNA lista, hecha en el servidor con TODO lo que hay en el disco:
//   · cada archivo tiene su ficha (la saca un hilo aparte: lib/cx-catalog-worker.js; se guarda en data/panel/conv-catalog.json);
//   · las fichas se AGRUPAN por contenido: una copia cuyos mensajes están (≥ 90 %) dentro de otra es la MISMA conversación;
//   · de cada grupo se enseña UNA fila, y se abre por la conversación viva de la central (la que sigue creciendo) o, si no la hay, por
//     la copia más completa. «Todas» enseña cada archivo por separado.
//   · ABRIR devuelve siempre los mensajes desde el servidor, ya ligeros (lib/cx-slim.js), y COMPLETOS: si otro archivo del grupo
//     guarda mensajes que la conversación que se abre no tiene (la central iba por detrás del navegador, o perdió su principio por el
//     tope de 800 que hubo hasta la v276), se le devuelven. En una conversación viva quedan guardados (una vez; se anota).
// No borra ni mueve ningún archivo del historial.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import slim from './cx-slim.js';
import { unpackFp, historyOnDisk } from './pn-history.js';

export const CAT_BUILD = '277.0';
const CACHE_V = 2;                  // la forma de las fichas guardadas (si cambia, la caché se rehace)
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const cacheFile = (root) => path.join(root, 'data', 'panel', 'conv-catalog.json');
const DENTRO = 0.9;                 // una copia es «la misma conversación» si el 90 % de sus mensajes está en la otra
const FRESCO_MS = 4000;             // dos peticiones seguidas no repasan el disco dos veces
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let S = null;   // { root, files: { rel: ficha }, at, sig, grupos }
function estado(root) {
  if (S && S.root === root) return S;
  S = { root, files: {}, at: 0, sig: '', grupos: null, listo: false, working: null, last: null };
  try { const j = JSON.parse(fs.readFileSync(cacheFile(root), 'utf8')); if (j && j.build === CAT_BUILD && j.v === CACHE_V && j.files && typeof j.files === 'object') { S.files = j.files; S.listo = true; } } catch { /* sin caché: se hace */ }
  return S;
}
function guardar(st) {
  try { const f = cacheFile(st.root); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ build: CAT_BUILD, v: CACHE_V, at: Date.now(), files: st.files }), { mode: 0o600 }); fs.renameSync(tmp, f); } catch { /* la caché es opcional */ }
}
/** ¿Ha cambiado algo en el disco desde la última pasada? (nombres, fechas y tamaños: barato) */
function huellaDisco(root) {
  const base = path.join(root, 'history'); const h = crypto.createHash('sha1'); let top = [];
  try { top = fs.readdirSync(base, { withFileTypes: true }); } catch { return ''; }
  for (const e of top) {
    if (e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)) { try { const st = fs.statSync(path.join(base, e.name)); h.update(e.name + ':' + Math.round(st.mtimeMs) + ';'); } catch { /* se fue */ } }
    else if (e.isFile() && /^conv-.*\.json$/.test(e.name) && e.name !== 'conv-index.json') { try { const st = fs.statSync(path.join(base, e.name)); h.update(e.name + ':' + Math.round(st.mtimeMs) + ':' + st.size + ';'); } catch { /* se fue */ } }
  }
  return h.digest('hex').slice(0, 20);
}
function pasada(st) {
  const known = {}; for (const [rel, e] of Object.entries(st.files)) known[rel] = [e.m, e.s];
  return new Promise((resolve) => {
    let done = false; const fin = (r) => { if (done) return; done = true; resolve(r); };
    let w; try { w = new Worker(new URL('./cx-catalog-worker.js', import.meta.url), { workerData: { root: st.root, known }, resourceLimits: { maxOldGenerationSizeMb: 768 } }); } catch (e) { return fin({ ok: false, error: String(e && e.message || e) }); }
    w.once('message', (m) => { fin(m); w.terminate().catch(() => {}); });
    w.once('error', (e) => fin({ ok: false, error: String(e && e.message || e).slice(0, 200) }));
    w.once('exit', (c) => fin({ ok: false, error: 'el hilo terminó (' + c + ')' }));
  });
}
/** Pone el catálogo al día (si el disco cambió). `esperar` = cuánto aguantar a que termine (ms); pasado eso se sigue con lo que hay. */
export async function refresh({ root = ROOT(), esperar = 0, forzar = false } = {}) {
  const st = estado(root);
  if (!st.working) {
    if (!forzar && st.listo && Date.now() - st.at < FRESCO_MS) return st;
    const sig = huellaDisco(root);
    if (!forzar && st.listo && sig === st.sig) { st.at = Date.now(); return st; }
    st.working = (async () => {
      const r = await pasada(st);
      if (r && r.ok) {
        for (const rel of r.gone || []) delete st.files[rel];
        for (const [rel, e] of Object.entries(r.entries || {})) st.files[rel] = e;
        st.sig = sig; st.grupos = null; st.listo = true; st.last = r.stats || null;
        if ((r.gone && r.gone.length) || (r.stats && r.stats.read)) guardar(st);
      } else st.last = { error: (r && r.error) || 'sin respuesta' };
      st.at = Date.now(); st.working = null; return st;
    })();
  }
  if (esperar > 0) await Promise.race([st.working, sleep(esperar)]); else if (!st.listo) await st.working;
  return st;
}

/* ───────────────────────── agrupar: una fila por conversación ───────────────────────── */
const refDe = (e) => (e.k === 'viva' ? 'c:' + e.id : 'p:' + e.p);
function agrupar(st) {
  if (st.grupos) return st.grupos;
  const todos = Object.values(st.files).filter((e) => e && !e.mala && e.n > 0);
  const propios = todos.filter((e) => !e.imp), importados = todos.filter((e) => e.imp);
  const sets = new Map(); const set = (e) => { let s = sets.get(e.p); if (!s) { s = new Set(unpackFp(e.f)); sets.set(e.p, s); } return s; };
  /* de la más completa a la menos; a igualdad, la viva antes que la copia y la más reciente antes */
  const orden = propios.slice().sort((a, b) => (set(b).size - set(a).size) || ((a.k === 'viva' ? 0 : 1) - (b.k === 'viva' ? 0 : 1)) || ((b.up || 0) - (a.up || 0)));
  const grupos = []; const donde = new Map();   /* número de la huella → grupos que lo contienen */
  /* ¿el FINAL del archivo c es el PRINCIPIO del archivo v? (v perdió su principio y c lo conserva). La huella va en orden de
     aparición: desde el primer mensaje de c que v también tiene, casi todo (≥ 90 %) tiene que estar en v; tienen que ser al menos 4;
     v tiene que empezar por ahí; y c tiene que traer algo de ANTES. */
  const arrs = new Map(); const arr = (e) => { let a = arrs.get(e.p); if (!a) { a = unpackFp(e.f); arrs.set(e.p, a); } return a; };
  const continua = (c, v) => {
    const a = arr(c), b = arr(v), sb = set(v), sa = set(c); let i0 = -1; for (let i = 0; i < a.length; i++) if (sb.has(a[i])) { i0 = i; break; }
    if (i0 <= 0) return false; let dentro = 0; for (let i = i0; i < a.length; i++) if (sb.has(a[i])) dentro++;
    if (dentro < 4 || dentro / (a.length - i0) < DENTRO) return false;
    let j0 = -1; for (let j = 0; j < b.length; j++) if (sa.has(b[j])) { j0 = j; break; }
    return j0 >= 0 && j0 <= Math.max(2, Math.floor(b.length * 0.05));
  };
  for (const e of orden) {
    const s = set(e); let g = null, porCorte = false;
    if (s.size) {
      const cuenta = new Map(); for (const h of s) { const gs = donde.get(h); if (gs) for (const k of gs) cuenta.set(k, (cuenta.get(k) || 0) + 1); }
      let mejor = -1, max = 0; for (const [k, c] of cuenta) if (c > max) { max = c; mejor = k; }
      if (mejor >= 0 && max / s.size >= DENTRO) g = grupos[mejor];
      else {
        /* una conversación RECORTADA por el principio (la viva, por el tope antiguo; o una copia, porque el navegador también
           recortaba) y el archivo que conserva ese principio no caben el uno en el otro: son la misma conversación si el final de uno
           es el principio del otro. Se mira en los dos sentidos y en los grupos con los que comparte al menos 4 mensajes. */
        const cand = [...cuenta].filter(([, c]) => c >= 4).sort((x, y) => y[1] - x[1]).slice(0, 6);
        for (const [k] of cand) { const G = grupos[k]; if (G.miembros.slice(0, 24).some((x) => continua(e, x) || continua(x, e))) { g = G; porCorte = true; break; } }
      }
    }
    if (g) { g.miembros.push(e); if (porCorte) { const k = grupos.indexOf(g); for (const h of s) { let gs = donde.get(h); if (!gs) donde.set(h, gs = []); if (!gs.includes(k)) gs.push(k); } } continue; }
    const k = grupos.length; g = { cabeza: e, miembros: [e] }; grupos.push(g);
    for (const h of s) { let gs = donde.get(h); if (!gs) donde.set(h, gs = []); gs.push(k); }
  }
  for (const g of grupos) {
    /* se abre por la viva (la que sigue creciendo en la central); si hay varias, la más completa; sin viva, por la cabeza del grupo */
    const vivas = g.miembros.filter((e) => e.k === 'viva').sort((a, b) => (set(b).size - set(a).size) || ((b.up || 0) - (a.up || 0)));
    g.abre = vivas[0] || g.cabeza;
    g.up = Math.max(...g.miembros.map((e) => e.t1 || (e.k === 'viva' ? e.up : 0) || 0), 0) || g.abre.up || g.cabeza.up || 0;   /* la fecha de la fila: su último mensaje */
    g.faltan = g.abre !== g.cabeza ? Math.max(0, set(g.cabeza).size - set(g.abre).size) : 0;
  }
  const porRef = new Map(); for (const g of grupos) for (const e of g.miembros) porRef.set(refDe(e), g);
  st.grupos = { grupos, importados, porRef, set };
  return st.grupos;
}
const fila = (g) => { const a = g.abre; return { ref: refDe(a), ...(a.k === 'viva' ? { id: a.id } : { ruta: a.p }), k: a.k, ti: a.ti || g.cabeza.ti || '', n: a.n, u: a.u, up: g.up, copias: g.miembros.length - 1, ...(g.miembros.length > 1 ? { m: g.miembros.map(refDe) } : {}), ...(g.faltan ? { faltan: g.faltan } : {}), ...(a.cortada && !a.rec ? { cortada: a.cortada } : {}), ...(a.pesada ? { pesada: 1 } : {}), ...(a.br ? { br: 1 } : {}), ...(a.t2 ? { t2: a.t2 } : {}) }; };
const filaSuelta = (e, g) => ({ ref: refDe(e), ...(e.k === 'viva' ? { id: e.id } : { ruta: e.p }), k: e.k, ti: e.ti || '', n: e.n, u: e.u, up: e.up, ...(e.mot ? { mot: e.mot } : {}), ...(e.imp ? { imp: 1 } : {}), ...(g && refDe(g.abre) !== refDe(e) ? { de: refDe(g.abre) } : {}) });

/** La lista. Sin `todas`: una fila por conversación (sin las importadas). Con `todas`: cada archivo. */
export async function lista({ root = ROOT(), todas = false, esperar = 6000, sinMirarAlmacen = false } = {}) {
  /* el catálogo lee el disco: donde el historial no vive en el disco (GitHub como almacén, serverless) vale la lista de siempre */
  if (!sinMirarAlmacen && root === ROOT()) { try { const w = await historyOnDisk(); if (!w.ok) return { ok: false, reason: w.reason || 'sin-disco' }; } catch { /* sin detector: se sigue */ } }
  const st = await refresh({ root, esperar }); const G = agrupar(st);
  let filas;
  if (todas) { filas = []; for (const g of G.grupos) for (const e of g.miembros) filas.push(filaSuelta(e, g)); for (const e of G.importados) filas.push(filaSuelta(e, null)); }
  else {
    filas = G.grupos.map(fila);
    /* el segundo título solo viaja donde hace falta: en las filas cuyo título se repite */
    const veces = new Map(); for (const f of filas) { const k = String(f.ti || '').toLowerCase(); veces.set(k, (veces.get(k) || 0) + 1); }
    for (const f of filas) if (f.t2 && veces.get(String(f.ti || '').toLowerCase()) < 2) delete f.t2;
  }
  filas.sort((a, b) => (b.up || 0) - (a.up || 0));
  const h = crypto.createHash('sha1').update(CAT_BUILD + (todas ? 'T' : 'G') + JSON.stringify(filas)).digest('hex').slice(0, 20);
  return { ok: true, build: CAT_BUILD, h, todas: !!todas, total: filas.length, archivos: Object.keys(st.files).length, conversaciones: G.grupos.length, importadas: G.importados.length, preparando: !!st.working, filas };
}
/** El grupo de una referencia (para saber a qué conversación viva pertenece un id o una ruta). */
export async function grupoDe(ref, { root = ROOT() } = {}) { const st = await refresh({ root, esperar: 4000 }); return agrupar(st).porRef.get(String(ref)) || null; }

/* ───────────────────────── abrir ───────────────────────── */
const RUTA = /^history\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.json$/;
function leerCopia(root, rel) {
  if (!RUTA.test(rel) || rel.includes('..')) return null;
  const abs = path.join(root, rel); let real = ''; try { real = fs.realpathSync(abs); } catch { return null; }
  if (!real.startsWith(fs.realpathSync(path.join(root, 'history')) + path.sep)) return null;
  const r = slim.readJsonSlim(real, { root }); const j = r.json; if (!j || typeof j !== 'object') return null;
  const msgs = Array.isArray(j) ? j : (Array.isArray(j.messages) ? j.messages : null); if (!msgs) return null;
  let la = (j && j.la_log) || null; try { if (la && JSON.stringify(la).length > 1_500_000) la = null; } catch { la = null; }
  return { messages: msgs, la_log: la };
}
/* LEER una conversación viva sin pasar por el almacén: así abrir funciona igual con el servidor recién instalado y sin reiniciar (en
   memoria sigue el almacén de antes). Lo que ESCRIBE (recuperar, aligerar) solo se hace con el almacén nuevo. */
const idSeguro = (id) => String(id || '').replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80).replace(/:/g, '_');
const relViva = (id) => 'history/conv-' + idSeguro(id) + '.json';
function leerViva(root, id) {
  const sid = idSeguro(id); if (!sid) return null; const abs = path.join(root, relViva(id)); let r = null;
  try { if (fs.existsSync(abs)) r = slim.readJsonSlim(abs, { root }); } catch { r = null; }
  if (!r || !r.json) { try { const o = path.join(root, 'data', 'conv-originales', 'conv-' + sid + '.json'); if (fs.existsSync(o)) r = slim.readJsonSlim(o, { root }); } catch { r = null; } }
  const j = r && r.json; if (!j || typeof j !== 'object' || Array.isArray(j) || !Array.isArray(j.messages)) return null;
  if (!j.id) j.id = id; return { cur: j, heavy: !!r.heavy };
}
function leerTramo(root, id, n) { try { const j = JSON.parse(fs.readFileSync(path.join(root, 'history', 'conv-' + idSeguro(id) + '.tramo-' + (Number(n) || 0) + '.json'), 'utf8')); return j && Array.isArray(j.messages) ? j : null; } catch { return null; } }
function claveMsg(m) { if (m && m.mid) return String(m.mid); const c = String((m && m.content) || ''); let h = 0; for (let i = 0; i < Math.min(c.length, 240); i++) h = ((h << 5) - h + c.charCodeAt(i)) | 0; return ((m && m.role) || '?') + ':' + ((m && m.ts) || 0) + ':' + h; }
const almacenNuevo = (s) => !!(s && typeof s.lighten === 'function' && typeof s.readTramo === 'function' && s.caps && s.caps.TRAMO_AT > 0);
/* ───────────────────────── completar: lo que guardan los demás archivos de la misma conversación ─────────────────────────
   Medido en una central real: en 19 de 267 conversaciones, una copia por día guardaba mensajes que la conversación viva no tenía (la
   central iba por detrás del navegador, o había perdido su principio por el tope antiguo): había que ir «a los duplicados» para
   verlos. Al abrir, la conversación se COMPLETA con lo que guardan los demás archivos de su grupo:
     · un mensaje es «el mismo» si lleva el mismo `mid`; o el mismo papel y la misma hora y un texto que es el principio del otro; o el
       mismo papel y el mismo texto a menos de 10 minutos. Si la copia lo tiene más completo (el otro se guardó a medias), vale el suyo;
     · lo demás se añade en su sitio (por hora; un mensaje sin hora va detrás del que le precedía en su archivo).
   En una conversación viva lo añadido queda GUARDADO (una vez; el archivo de antes se aparta en data/conv-originales). En una
   conversación que solo vive en copias no se escribe nada: se entrega unida. */
const cuerpo = (m) => { const c = typeof m.content === 'string' ? m.content : (m.content ? JSON.stringify(m.content) : ''); return c + (m.name || m.tool ? '\u0001' + (m.name || m.tool) : '') + (m.args ? '\u0001' + JSON.stringify(m.args).slice(0, 300) : ''); };
const hCuerpo = (s) => { let h = 0; const n = s.length; for (let i = 0; i < Math.min(n, 400); i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; for (let i = Math.max(400, n - 200); i < n; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; return n + ':' + h; };
export function unir(base, otras) {
  const out = base.slice(); const porMid = new Map(), porRT = new Map(), porH = new Map(); const nuevos = [], mejores = [];
  const apunta = (m, i) => { if (m.mid) porMid.set(String(m.mid), i); const c = cuerpo(m); if (Number(m.ts) > 0) { const k = m.role + ':' + m.ts; let a = porRT.get(k); if (!a) porRT.set(k, a = []); a.push(i); } const k2 = m.role + ':' + hCuerpo(c); let b = porH.get(k2); if (!b) porH.set(k2, b = []); b.push(i); };
  out.forEach((m, i) => { if (m && typeof m === 'object') apunta(m, i); });
  for (const lista of otras) {
    /* la hora de cada mensaje de este archivo (los que no la traen: detrás del anterior; los del principio, delante del primero que sí) */
    const hora = lista.map((m) => (m && Number(m.ts) > 0 ? Number(m.ts) : 0)); const primera = hora.findIndex((x) => x > 0); if (primera < 0) continue;
    for (let i = primera - 1; i >= 0; i--) hora[i] = hora[i + 1] - 1; for (let i = primera + 1; i < hora.length; i++) if (!hora[i]) hora[i] = hora[i - 1] + 1;
    lista.forEach((m, n) => {
      if (!m || typeof m !== 'object' || !m.role) return;
      const ts = Number(m.ts) > 0 ? Number(m.ts) : 0; const c = cuerpo(m); let i = m.mid ? porMid.get(String(m.mid)) : undefined;
      if (i === undefined && ts) { const a = porRT.get(m.role + ':' + ts); if (a) for (const j of a) { const d = cuerpo(out[j]); if (d === c || d.startsWith(c) || c.startsWith(d)) { i = j; break; } } }
      if (i === undefined) { const b = porH.get(m.role + ':' + hCuerpo(c)); if (b) for (const j of b) { const t2 = Number(out[j].ts) || 0; if (!ts || !t2 || Math.abs(ts - t2) <= 600000) { i = j; break; } } }
      if (i !== undefined) {   /* el mismo mensaje: si este archivo lo tiene más completo, vale el suyo (conserva su `mid` y su número) */
        const d = cuerpo(out[i]); if (c.length > d.length && c.startsWith(d)) { const x = { ...m, ts: out[i].ts || hora[n] }; if (out[i].mid) x.mid = out[i].mid; else delete x.mid; if (out[i].seq != null) x.seq = out[i].seq; else delete x.seq; out[i] = x; mejores.push(x); }
        return;
      }
      const x = { ...m, ts: hora[n] }; delete x.seq; apunta(x, out.length); out.push(x); nuevos.push(x);
    });
  }
  if (nuevos.length) { const pos = new Map(out.map((m, i) => [m, i])); out.sort((a, b) => ((Number(a && a.ts) || 0) - (Number(b && b.ts) || 0)) || (pos.get(a) - pos.get(b))); }
  return { messages: out, nuevos, mejores };
}
/* los archivos del grupo que guardan algo que `abre` no tiene (por su huella: barato), del más completo al menos */
const _sinNada = new Map();   // «<abre>|<miembro>» → ya se miró y no aportó nada (para no releerlo en cada apertura)
function conAlgo(G, g, abre) {
  if (!G || !g || !abre || g.miembros.length < 2) return [];
  const sa = G.set(abre); const out = [];
  for (const e of g.miembros) { if (e === abre) continue; const s = G.set(e); let n = 0; for (const h of s) if (!sa.has(h)) n++; if (!n) continue; if (_sinNada.get(abre.p + ':' + abre.m + ':' + abre.s + '|' + e.p + ':' + e.m) ) continue; out.push([e, n, s.size]); }
  return out.sort((a, b) => b[2] - a[2]).slice(0, 8).map((x) => x[0]);
}
const anotaSinNada = (abre, es) => { if (_sinNada.size > 4000) _sinNada.clear(); for (const e of es) _sinNada.set(abre.p + ':' + abre.m + ':' + abre.s + '|' + e.p + ':' + e.m, 1); };
function leerMiembro(root, e) { if (e.k === 'copia') { const c = leerCopia(root, e.p); return c ? c.messages : null; } const v = leerViva(root, e.id); if (!v) return null; let ms = v.cur.messages; if (Array.isArray(v.cur.tramos) && v.cur.tramos.length) { const ant = []; for (const t of v.cur.tramos) { const j = leerTramo(root, e.id, t.n); if (j) ant.push(...j.messages); } ms = ant.concat(ms); } return ms; }
/* aparta (una vez) el archivo de una conversación viva antes de completarla: enlace al mismo contenido, no ocupa más hasta que cambie */
function apartarAntes(root, id) {
  try { const sid = idSeguro(id); const abs = path.join(root, relViva(id)); const dir = path.join(root, 'data', 'conv-originales'); if (!fs.existsSync(abs)) return; if (fs.existsSync(path.join(dir, 'conv-' + sid + '.json'))) return;   /* ya está apartado el original entero */
    const dst = path.join(dir, 'conv-' + sid + '.antes-de-completar.json'); if (fs.existsSync(dst)) return; fs.mkdirSync(dir, { recursive: true }); try { fs.linkSync(abs, dst); } catch { fs.copyFileSync(abs, dst); } } catch { /* sin copia no se completa: lo decide quien llama */ }
}
/**
 * ABRIR. ref = 'c:<id>' (conversación de la central) · 'p:history/…json' (una copia) · un id o una ruta sin prefijo.
 * exacta: abrir ESE archivo aunque su conversación tenga una versión viva (lo que pide «Todas»).
 * Devuelve { ok, id, ref, kind, title, messages, la_log?, total, recuperados?, desde } — o { ok:false, code }.
 */
export async function abrir(ref, { root = ROOT(), tk = '', exacta = false, store = null, _n = 0 } = {}) {
  if (_n > 3) return { ok: false, code: 'no-encontrada' };   /* nunca dar vueltas entre una copia y una viva que ya no está */
  if (!store) store = (await import('./conv-store.js')).default;
  let r = String(ref || '').trim().replace(/\.tramo-\d+$/, ''); if (!r) return { ok: false, code: 'sin-ref' };   /* v278: la referencia a un tramo es la de su conversación */
  if (!/^[cp]:/.test(r)) r = (/^repo:history\//.test(r) ? 'p:' + r.slice(5) : (RUTA.test(r) ? 'p:' + r : 'c:' + r));
  /* el id de una viva, como lo guarda la central (sin barras y cortado a 80): así se encuentra también con la forma del navegador */
  const idPedido = r[0] === 'c' ? r.slice(2) : ''; const clave = r[0] === 'c' ? 'c:' + idPedido.replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80) : r;
  let G = null, g = null; try { const st = await refresh({ root, esperar: 4000 }); G = agrupar(st); g = G.porRef.get(clave) || null; } catch { G = null; g = null; }
  /* una copia —u otra versión viva— de una conversación se abre por SU conversación: la viva más completa del grupo (salvo que se
     pida ESE archivo tal cual). Así nunca se copian mensajes de una viva a otra: solo se completa la que se enseña. */
  if (!exacta && g && g.abre.k === 'viva' && (r[0] === 'p' || idSeguro(g.abre.id) !== idSeguro(idPedido))) r = 'c:' + g.abre.id;
  if (r[0] === 'c') {
    const id = r.slice(2); let v = leerViva(root, id); let cur = v && v.cur;
    if (!cur) {   /* el id que mandó un navegador antiguo para una conversación reanudada desde una copia: 'repo:history/…' → su copia */
      const m = /^repo:(history\/.+\.json)$/.exec(id); if (m) return abrir('p:' + m[1], { root, tk, exacta, store, _n: _n + 1 });
      if (g && g.cabeza && g.cabeza.k === 'copia') return abrir('p:' + g.cabeza.p, { root, tk, exacta: true, store, _n: _n + 1 });
      return { ok: false, code: 'no-encontrada' };
    }
    const nuevo = almacenNuevo(store); const tramosDe = (c) => (Array.isArray(c.tramos) ? c.tramos : []); const enTramosDe = (c) => tramosDe(c).reduce((a, t) => a + (Number(t.count) || 0), 0);
    const entera = (c) => { if (!tramosDe(c).length || c.messages.length + enTramosDe(c) > 9000) return c.messages; const ant = []; for (const t of tramosDe(c)) { const j = leerTramo(root, id, t.n); if (j) ant.push(...slim.slimMessages(j.messages, { root }).list); } return ant.concat(c.messages); };
    let msgs = entera(cur), recuperados = 0;
    /* ¿guarda algún otro archivo de su grupo algo que esta no tiene? (salvo que se pida ESTE archivo tal cual) */
    const yo = g ? g.miembros.find((e) => e.k === 'viva' && e.id === (cur.id || id)) : null; const otros = !exacta && yo ? conAlgo(G, g, yo) : [];
    if (otros.length && msgs.length) {
      const listas = []; const de = []; for (const e of otros) { const ms = leerMiembro(root, e); if (ms && ms.length) { listas.push(ms); de.push(e.p); } }
      const u = unir(msgs, listas);
      if (u.nuevos.length || u.mejores.length) {
        if (nuevo) {   /* queda guardado en la conversación viva (el archivo de antes, apartado) */
          try { apartarAntes(root, id); await store.append(id, [...u.mejores, ...u.nuevos], { meta: { recuperado_at: Date.now(), recuperados: ((cur.meta && cur.meta.recuperados) || 0) + u.nuevos.length, recuperado_de: [...new Set([...((cur.meta && cur.meta.recuperado_de) || []), ...de])].slice(-12) } }); v = leerViva(root, id); cur = (v && v.cur) || cur; msgs = entera(cur); recuperados = u.nuevos.length; }
          catch { msgs = u.messages; recuperados = u.nuevos.length; }
        } else { msgs = u.messages; recuperados = u.nuevos.length; }   /* con el almacén de antes en memoria no se escribe: se entrega unida */
      } else anotaSinNada(yo, otros);
    } else if (nuevo && v.heavy) { store.lighten(id).catch(() => {}); }   /* de paso: el archivo queda ligero en el disco */
    return { ok: true, id: cur.id || id, ref: 'c:' + (cur.id || id), kind: 'viva', title: (g && g.abre.ti) || cur.summary || '', messages: slim.hydrateMessages(msgs, tk), total: Math.max(msgs.length, cur.messages.length + enTramosDe(cur)), last_seq: cur.last_seq || 0, updatedAt: cur.updatedAt || 0, ...(recuperados ? { recuperados } : {}), desde: relViva(id) };
  }
  let rel = r.slice(2); if (!exacta && g && g.abre.k === 'copia' && g.abre.p !== rel) rel = g.abre.p;   /* la fila se abre por su copia más completa */
  const c = leerCopia(root, rel); if (!c) return { ok: false, code: 'no-encontrada' };
  let msgs = c.messages, unidos = 0;
  if (!exacta && g) {   /* una conversación que solo vive en copias: se entrega unida con lo que guarden las demás (no se escribe nada) */
    const yo = g.miembros.find((e) => e.k === 'copia' && e.p === rel); const otros = yo ? conAlgo(G, g, yo) : [];
    if (otros.length) { const listas = []; for (const e of otros) { const ms = leerMiembro(root, e); if (ms && ms.length) listas.push(ms); } const u = unir(msgs, listas); if (u.nuevos.length || u.mejores.length) { msgs = u.messages; unidos = u.nuevos.length; } else anotaSinNada(yo, otros); }
  }
  return { ok: true, id: 'repo:' + rel, ref: 'p:' + rel, kind: 'copia', title: (g && g.cabeza.ti) || '', messages: slim.hydrateMessages(msgs, tk), la_log: c.la_log || undefined, total: msgs.length, ...(unidos ? { recuperados: unidos } : {}), desde: rel };
}

/* ───────────────────────── estado y puesta al día al arrancar ───────────────────────── */
export async function resumen({ root = ROOT() } = {}) {
  const st = await refresh({ root, esperar: 3000 }); const G = agrupar(st); const fs2 = Object.values(st.files);
  let orig = 0, origBytes = 0; try { for (const f of fs.readdirSync(path.join(root, 'data', 'conv-originales'))) { try { origBytes += fs.statSync(path.join(root, 'data', 'conv-originales', f)).size; orig++; } catch { /* se fue */ } } } catch { /* aún no hay */ }
  return { ok: true, build: CAT_BUILD, listo: st.listo, preparando: !!st.working, archivos: fs2.length, vivas: fs2.filter((e) => e.k === 'viva').length, copias: fs2.filter((e) => e.k === 'copia' && !e.imp).length, importadas: G.importados.length,
    conversaciones: G.grupos.length, pesadas: fs2.filter((e) => e.k === 'viva' && e.pesada).length, cortadas: fs2.filter((e) => e.k === 'viva' && e.cortada && !e.rec).length, originales: { files: orig, bytes: origBytes }, ultima: st.last };
}
/** Al arrancar (con calma): se hace el catálogo y se dejan ligeras, una a una, las conversaciones que aún llevan binario dentro. */
export function arrancar({ root = ROOT(), log = () => {}, delayMs = 60000 } = {}) {
  if (globalThis.__bytgonConvCatBoot) return false; globalThis.__bytgonConvCatBoot = true;
  if (process.env.BYTGON_CONV_SWEEP_OFF === '1') return false;
  const env = Number(process.env.BYTGON_CONV_SWEEP_DELAY_S); const delay = Number.isFinite(env) && env >= 0 ? env * 1000 : delayMs;
  const t = setTimeout(async () => {
    try {
      const st = await refresh({ root, forzar: true }); const store = (await import('./conv-store.js')).default;
      if (!almacenNuevo(store)) return;   /* el almacén en memoria es el de antes (instalado sin reiniciar): no se escribe nada */
      const pesadas = Object.values(st.files).filter((e) => e.k === 'viva' && e.pesada).sort((a, b) => (b.up || 0) - (a.up || 0)); let n = 0;
      for (const e of pesadas) { try { const r = await store.lighten(e.id); if (r && r.changed) n++; } catch { /* la siguiente */ } await sleep(400); }
      if (n) { log(n + ' conversación(es) con imágenes dentro ya son ligeras (las imágenes, en data/conv-media; el original entero, en data/conv-originales)'); await refresh({ root, forzar: true }); }
    } catch (e) { try { log('no se pudo poner al día el catálogo: ' + String(e && e.message || e).slice(0, 160)); } catch { /* sin registro */ } }
  }, delay); if (t.unref) t.unref();
  return true;
}

export default { CAT_BUILD, refresh, lista, grupoDe, abrir, unir, resumen, arrancar };

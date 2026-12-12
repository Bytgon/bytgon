// lib/pa-serie.js — 🐲 Bytgon · v253 · «PRIMER ARRANQUE»: el MODELO DE SERIE del ⭐ Bytgon API Router para ESTA instalación
// =====================================================================
// Por qué existe. Quien instala Bytgon y conecta su cuenta gratuita de Bytgon API tiene que poder escribir «hola» y recibir
// respuesta. Hasta la v252 el modelo de serie del Router era uno de pago escrito a fuego: con una cuenta recién creada (sin saldo)
// el primer mensaje fallaba con un 402, y lo mismo las tareas programadas, los ayudantes y los puentes.
//
// Qué hace. Pregunta al propio Router, con la clave principal de este servidor, cómo está la cuenta (GET /v1/me: saldo y los
// modelos GRATUITOS DE SERIE que publica, `free.defaults`) y contesta a todo el que lo necesite:
//   · estado()            → lo que se sabe de la cuenta (sin secretos). `sin_saldo`: true · false · null (= no se sabe).
//   · gratisDeSerie(tipo) → el identificador del gratuito de serie de ese tipo SOLO si la cuenta no tiene saldo ('' si lo tiene o
//                           si no se sabe). Lo usa el registro único (lib/ai-providers.js) para todo lo «automático».
//   · gratisPara(tipo, lista, necesidad) → lo mismo para los medios (lib/media-router.js), sin esperar: usa lo último sabido.
//   · anotarFallo(fallo)  → el Router acaba de decir «sin saldo» (402, leído por lib/pa-fallos.js): lo sabido deja de valer y se vuelve a leer.
// Reglas:
//   · Ningún identificador de modelo gratuito está escrito aquí: se leen en vivo y pueden cambiar de un día para otro.
//   · «No se sabe» (sin clave, sin conexión, una pasarela que no da /v1/me) = NO SE CAMBIA NADA: todo sigue como antes.
//   · Con saldo, todo sigue como antes. Lo que el usuario elige a mano no pasa por aquí: se respeta siempre.
//   · Nunca lanza y nunca hace esperar más de 4 s; mientras refresca sirve lo último sabido.
//   · Se apaga entero con BYTGON_PA_OFF=1 (todo queda como antes de la v253).
// «Sin saldo» = saldo por debajo de 0,01, o saldo que ya no alcanzó para el modelo de pago de serie (el Router lo dijo con un 402
// «saldo insuficiente»): eso se recuerda en data/arranque.json y se olvida en cuanto el saldo sube.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import vault from './provider-keys.js';

export const PA_BUILD = '253.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const FILE = () => path.join(ROOT(), 'data', 'arranque.json');
const CABECERAS = { 'x-bytgon-source': 'bytgon-superagent' };
const TTL = 60000;              // lo leído vale un minuto
const TIBIO = 5 * 60000;        // hasta 5 min se sirve lo sabido mientras se refresca por detrás
const TTL_FALLO = 20000;        // un fallo de lectura se reintenta a los 20 s
const VIEJO_MAX = 6 * 3600e3;   // sin poder leer, lo último sabido se sigue usando hasta 6 h
const ESPERA = 4000;            // tope de la lectura
const TIPOS = ['chat', 'image', 'video', 'music', 'tts', 'stt', '3d'];
const ID_OK = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,159}$/;

export const routerBase = () => String(process.env.BYTGON_ROUTER_BASE_URL || 'https://api.bytgon.com/v1').trim().replace(/\/+$/, '');
export const routerOrigin = () => { try { return new URL(routerBase()).origin; } catch { return 'https://api.bytgon.com'; } };
const saldoMin = () => { const n = Number(process.env.BYTGON_PA_SALDO_MIN); return Number.isFinite(n) && n >= 0 ? n : 0.01; };

/* el modelo de pago de serie lo fija quien lo conoce (lib/ai-providers.js al cargarse); aquí solo se guarda para compararlo */
let DE_PAGO = '';
export function fijarDePago(id) { DE_PAGO = String(id || '').trim(); }
export const dePago = () => DE_PAGO;

let S = null;            // lo último leído: { kid, base, at, ok, http, motivo, saldo, disponible, moneda, plan, gratis, secciones, … }
let _vuelo = null;       // lectura en curso (una sola a la vez)
let _corto;              // undefined = sin cargar · null = nada · { saldo, modelo, at }

/* BYTGON_PA_OFF=1 lo apaga entero: nadie pregunta nada al Router y todo queda como antes de la v253 */
function clave() { try { if (process.env.BYTGON_PA_OFF === '1') return ''; return vault.firstKey('bytgon_router') || ''; } catch { return ''; } }
const idDe = (k) => { try { return vault.idOf(k); } catch { return String(k).length + ':' + String(k).slice(-4); } };

/* ───── lo aprendido de un 402 «saldo insuficiente» con el modelo de pago de serie ───── */
function cortoLeer() {
  if (_corto !== undefined) return _corto;
  _corto = null;
  try { const j = JSON.parse(fs.readFileSync(FILE(), 'utf8')); const c = j && j.corto; if (c && typeof c === 'object' && (c.saldo === null || Number.isFinite(Number(c.saldo)))) _corto = { saldo: c.saldo === null ? null : Number(c.saldo), modelo: String(c.modelo || '').slice(0, 160), at: Number(c.at) || 0 }; } catch { /* sin archivo: nada aprendido */ }
  return _corto;
}
function cortoGuardar(c) {
  _corto = c || null;
  try {
    const f = FILE(); let j = {}; try { j = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch { j = {}; }
    if (_corto) j.corto = _corto; else delete j.corto;
    if (!Object.keys(j).length) { try { fs.unlinkSync(f); } catch { /* no existía */ } return; }
    fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(j, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f);
  } catch { /* sin disco: se queda en memoria */ }
}

/* ───── la lectura (GET /v1/me) ───── */
const idLimpio = (v) => { const s = String(v == null ? '' : v).trim(); return ID_OK.test(s) ? s : ''; };
async function leer(key) {
  const r = { kid: idDe(key), base: routerBase(), at: Date.now(), ok: false, http: 0, motivo: '' };
  try {
    const res = await fetch(r.base + '/me', { headers: { Authorization: 'Bearer ' + key, ...CABECERAS }, signal: AbortSignal.timeout(ESPERA) });
    r.http = res.status;
    let j = null; try { j = await res.json(); } catch { j = null; }
    if (!res.ok) { r.motivo = (res.status === 401 || res.status === 403) ? 'clave' : 'router'; return r; }
    const saldo = j && typeof j === 'object' ? Number(j.balance) : NaN;
    if (!Number.isFinite(saldo)) { r.motivo = 'forma'; return r; }      /* no es el Router (u otra versión): no se deduce nada */
    const disp = Number(j.remaining);
    r.ok = true; r.saldo = saldo; r.disponible = Number.isFinite(disp) ? disp : saldo;
    r.moneda = String(j.currency || j.unit || 'USD').slice(0, 8);
    r.cuenta = { email: String((j.user && j.user.email) || '').slice(0, 200), nombre: String((j.user && j.user.name) || '').slice(0, 120) };
    r.panel = /^https?:\/\//i.test(String(j.panel || '')) ? String(j.panel).slice(0, 300) : routerOrigin() + '/panel';
    r.gratis = {}; r.secciones = {}; r.plan = null; r.recarga = null; r.gratis_on = false;
    const f = j.free && typeof j.free === 'object' ? j.free : null;
    if (f && f.enabled !== false) {
      r.gratis_on = true; r.plan = f.plan ? String(f.plan).slice(0, 20) : null;
      const d = f.defaults && typeof f.defaults === 'object' ? f.defaults : {};
      for (const t of TIPOS) { const id = idLimpio(d[t]); if (id) r.gratis[t] = id; }
      const sec = f.sections && typeof f.sections === 'object' ? f.sections : {};
      for (const t of TIPOS) { const s = sec[t]; if (!s || typeof s !== 'object') continue; r.secciones[t] = s.unlimited ? { sin_tope: true } : { usados: Number(s.used) || 0, tope: Number(s.limit) || 0, quedan: Number(s.remaining) || 0 }; }
      if (f.topup && typeof f.topup === 'object' && /^https?:\/\//i.test(String(f.topup.url || ''))) r.recarga = { url: String(f.topup.url).slice(0, 300), min: Number(f.topup.min) || null, moneda: String(f.topup.currency || r.moneda).slice(0, 8) };
      if (f.resets_at) r.renueva = String(f.resets_at).slice(0, 40);
    }
    return r;
  } catch (e) { r.motivo = 'red'; r.error = String((e && e.message) || e).slice(0, 120); return r; }
}
function asentar(r) {
  if (r.ok) {
    const c = cortoLeer();
    if (c) { if (c.saldo == null) cortoGuardar({ ...c, saldo: r.saldo }); else if (r.saldo > c.saldo + 1e-9) cortoGuardar(null); }   /* ha recargado: se olvida */
    S = r; return;
  }
  /* no se pudo leer: si lo anterior era bueno, de la misma clave y reciente, se conserva (marcado) y se reintenta pronto */
  if (r.motivo !== 'clave' && S && S.ok && S.kid === r.kid && S.base === r.base && Date.now() - (S.leido_at || S.at) < VIEJO_MAX) { S = { ...S, leido_at: S.leido_at || S.at, at: Date.now(), viejo: true, motivo: r.motivo }; return; }
  S = r;
}
function refrescar(key) {
  if (!_vuelo) _vuelo = leer(key).then((r) => { asentar(r); return r; }).finally(() => { _vuelo = null; });
  return _vuelo;
}
const mio = (key) => (S && key && S.kid === idDe(key) && S.base === routerBase()) ? S : null;
/* cuánto vale lo sabido: lo leído bien, 1 min · un fallo de red (o algo viejo que se conserva), 20 s · una pasarela que no da /v1/me
   (contesta otra cosa, o con otra forma: la demo de la web) o una clave rechazada, 5 min: insistir no cambia nada */
const vale = (s) => (s.ok && !s.viejo) ? TTL : ((s.motivo === 'router' || s.motivo === 'forma' || s.motivo === 'clave') && !s.viejo ? TIBIO : TTL_FALLO);

/* ───── lo que se cuenta fuera (sin secretos) ───── */
function sinSaldoDe(s) {
  if (!s || !s.ok) return null;
  if (s.saldo < saldoMin()) return true;
  const c = cortoLeer(); if (c && c.saldo != null && s.saldo <= c.saldo + 1e-9) return true;
  return false;
}
function publico(s, key) {
  const base = { build: PA_BUILD, clave: !!key, router: routerOrigin(), de_pago: DE_PAGO || null };
  if (!s || !s.ok) return { ...base, leido: false, motivo: !key ? 'sin-clave' : (s ? s.motivo || 'router' : 'sin-leer'), sin_saldo: null, saldo: null, moneda: null, gratis: {}, secciones: {}, serie: { chat: DE_PAGO || null, image: null }, panel: routerOrigin() + '/panel', recarga: { url: routerOrigin() + '/panel#pay', min: null, moneda: null }, at: s ? s.at : 0 };
  const sin = sinSaldoDe(s);
  return { ...base, leido: true, ...(s.viejo ? { viejo: true, motivo: s.motivo } : {}), at: s.leido_at || s.at,
    saldo: s.saldo, disponible: s.disponible, moneda: s.moneda, sin_saldo: sin, plan: s.plan, gratis: { ...s.gratis }, secciones: { ...s.secciones },
    serie: { chat: (sin && s.gratis.chat) || DE_PAGO || null, image: (sin && s.gratis.image) || null },
    cuenta: { ...s.cuenta }, panel: s.panel, recarga: s.recarga || { url: routerOrigin() + '/panel#pay', min: null, moneda: s.moneda }, ...(s.renueva ? { renueva: s.renueva } : {}) };
}

/**
 * Estado de la cuenta del Router de esta instalación. Nunca lanza.
 *   · leído hace menos de 1 min → tal cual;
 *   · entre 1 y 5 min → se devuelve lo sabido y se refresca por detrás (el chat no espera);
 *   · más viejo, sin leer aún o `fresh:true` → se lee ahora (espera como mucho 4 s).
 */
export async function estado({ fresh = false } = {}) {
  const key = clave();
  if (!key) { S = null; return publico(null, ''); }
  const s = mio(key); const edad = s ? Date.now() - s.at : Infinity; const bueno = !!(s && s.ok && !s.viejo);
  if (s && !fresh && edad < vale(s)) return publico(s, key);
  const p = refrescar(key);
  if (bueno && !fresh && edad < TIBIO) return publico(s, key);
  try { await p; } catch { /* leer() no lanza */ }
  return publico(mio(key), key);
}
/** Lo último sabido, SIN esperar (refresca por detrás si está viejo). Para los caminos que no pueden esperar. */
export function foto() {
  const key = clave(); if (!key) return publico(null, '');
  const s = mio(key);
  if (!s || Date.now() - s.at >= vale(s)) { try { refrescar(key).catch(() => {}); } catch { /* nada */ } }
  return publico(s, key);
}
/** Deja algo sabido antes de un camino que no puede esperar (lo llama lib/media-router.js al cargar el catálogo del Router). */
export async function calentar() { try { const key = clave(); if (!key) return; if (!mio(key)) await estado(); else foto(); } catch { /* nunca rompe a quien llama */ } }

/** El gratuito de serie de ese tipo, SOLO si la cuenta no tiene saldo. '' = con saldo, sin gratuito publicado o no se sabe. */
export async function gratisDeSerie(tipo = 'chat') {
  try { const e = await estado(); return e.sin_saldo === true ? (e.gratis[tipo] || '') : ''; } catch { return ''; }
}
/** Lo mismo sin esperar (lo último sabido). */
export function gratisAhora(tipo = 'chat') { try { const e = foto(); return e.sin_saldo === true ? (e.gratis[tipo] || '') : ''; } catch { return ''; } }

/**
 * Medios en «automático» (lib/media-router.js → pickBest): si la cuenta no tiene saldo y la lista trae el gratuito de serie de ese
 * tipo, y ese modelo sirve para lo que se pide (referencias, fondo transparente), se devuelve ESE elemento de la lista; si no, null.
 */
export function gratisPara(tipo, lista, need = {}) {
  try {
    const id = gratisAhora(tipo === 'audio' ? 'tts' : tipo); if (!id || !Array.isArray(lista)) return null;
    const m = lista.find((x) => x && String(x.id) === id && (!x.provider || x.provider === 'bytgon_router')); if (!m) return null;
    const o = m.options && typeof m.options === 'object' ? m.options : {};
    if (Number(need.refs) > 0 && o.input_references === undefined) return null;
    if (need.frames && !(Array.isArray(o.frame_images) && o.frame_images.length)) return null;
    if (need.transparent && !(Array.isArray(o.background) && o.background.includes('transparent'))) return null;
    return m;
  } catch { return null; }
}

/**
 * El agente acaba de recibir un fallo del Router, ya leído por lib/pa-fallos.js (delRouter → { status, code, saldo, modelo }: datos,
 * no palabras). Si es un 402 de saldo, lo sabido deja de valer; y si el modelo era el de pago DE SERIE y aún quedaba algo de saldo
 * (no le alcanzó), se recuerda ese saldo: lo automático pasa al gratuito hasta que se recargue. Devuelve true si era un 402 de saldo.
 */
export function anotarFallo(fallo) {
  try {
    const r = fallo && typeof fallo === 'object' ? fallo : null;
    if (!r || r.status !== 402 || (r.code && r.code !== 'insufficient_quota')) return false;   /* el 402 de otra cosa (la demo de la web) no toca nada */
    const mod = String(r.modelo || '');
    if (mod && DE_PAGO && mod.toLowerCase() === DE_PAGO.toLowerCase() && Number.isFinite(r.saldo) && r.saldo >= saldoMin()) cortoGuardar({ saldo: r.saldo, modelo: mod, at: Date.now() });
    if (S) S.at = 0;
    return true;
  } catch { return false; }
}

/** para los bancos: memoria en blanco, como un proceso recién arrancado (lo de data/arranque.json se vuelve a leer) */
export function _reset() { S = null; _vuelo = null; _corto = undefined; }

export default { PA_BUILD, routerBase, routerOrigin, fijarDePago, dePago, estado, foto, calentar, gratisDeSerie, gratisAhora, gratisPara, anotarFallo, _reset };

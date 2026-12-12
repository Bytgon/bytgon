// lib/hv-huevos.js — v252 · ELIGE TU HUEVO: los huevos de fábrica (agua, fuego, tierra, viento) y la eclosión sin coste
// =====================================================================================================================
// Un Bytgon recién instalado no tiene avatar: enseña EL HUEVO. Hasta la v239 ese huevo era un archivo de la central que no viaja en
// ninguna semilla (memory/ y assets/dragons/ son datos), así que una instalación nueva caía en el dibujo antiguo de 18 KB.
// Desde aquí hay cuatro huevos de fábrica, uno por elemento, que SÍ viajan (assets/avatar/huevos/<id>/):
//     huevo.webp · base.webp · thinking.webp · sleeping.webp        y su ficha en assets/avatar/huevos/huevos.json
//   catalogo()            → los huevos disponibles (los que tienen sus cuatro imágenes en disco)
//   elegido()             → { id, origen }  ·  origen: 'eleccion' (lo eligió el dueño en el laboratorio: memory/avatar/huevo.json)
//                                                      'entorno'  (BYTGON_HUEVO del .env: lo escribe el instalador)
//                                                      'defecto'  (agua, el azul de siempre)
//   rutaHuevo()           → la imagen del huevo elegido (ruta relativa) o null — la usa /api/asset como huevo de la casa
//   elegir(id)            → guarda la elección (solo cambia qué huevo se ve mientras no hay avatar)
//   estado()              → todo lo que necesita la página: huevos, elegido, si ya hay avatar, si se puede eclosionar
//   eclosionar({ id })    → SIN PINTOR Y SIN COSTE: las tres poses del elemento pasan a ser la primera versión del avatar
//                           (memory/avatars/v1/<pose>.png) y, si la ficha está vacía, se rellena con la descripción del elemento
//                           (como «importada»: el laboratorio pregunta «¿es correcto?» y el dueño la cambia cuando quiera).
//   cambiar({ id, confirm }) → v260 · CON AVATAR YA PUESTO: una versión NUEVA con las tres poses de ese huevo (otro, o el mismo otra vez)
//                           pasa a ser la actual; las anteriores siguen en la línea evolutiva. Sin `confirm:true`, solo dice el plan.
// REGLAS (no aflojar): · elegir y eclosionar no tocan a quien ya tiene avatar: eclosionar con una versión actual o una candidata → 409
//                        (para eso está cambiar(), v260, que NUNCA borra ni pisa una versión ni lo que el dueño escribió en su ficha);
//                        y el huevo de fábrica solo se enseña si la instalación NO tiene el huevo clásico en su disco.
//                      · no se pinta, no se llama a ningún proveedor y no sale nada del equipo.
//                      · el identificador del huevo es uno de la lista fija; nunca una ruta que venga de fuera.
// Datos que escribe: memory/avatar/huevo.json (la elección) y, al eclosionar, memory/avatars/<vN>/ + el manifiesto + la ficha.
// v259 · IDIOMA: cada huevo puede traer en huevos.json un bloque «en» con sus textos en inglés (nombre, titulo, lema, elemento, resumen
//   y ficha). catalogo(lang), estado(lang) y eclosionar({ lang }) entregan y escriben los textos en ese idioma: 'es' si no se dice; con
//   'en', lo que el bloque no traiga sale en español. Las imágenes, los colores y las reglas son los mismos en los dos idiomas.
// v260 · CAMBIAR DE HUEVO: quien ya tiene avatar puede volver a un huevo de fábrica cuando quiera (se equivocó, o se le quedó el dragón
//   de una semilla anterior y quiere el de la instalada). La versión nueva lleva las poses tal como vienen HOY en assets/avatar/huevos/.
//   La ficha: si la descripción es del dueño, no se toca (la del huevo queda como PROPUESTA en su bandeja); si era la de un huevo de
//   fábrica tal cual —la de hoy en cualquier idioma, o la que escribió una eclosión o un cambio anterior y nadie ha retocado— o estaba
//   vacía, pasa a ser la del huevo nuevo, otra vez sin confirmar. Con una evolución en vista previa o pintándose → 409, como eclosionar.
//   estado() dice si se puede (`puede_cambiar`), de qué huevo es la versión actual (`actual`) y qué pasaría con la ficha (`ficha`).
// =====================================================================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import S from './av-store.js';
import P, { MANIFEST_PATH, POSES } from './av-profile.js';

export const HV_BUILD = '260.0';
export const HUEVOS = ['agua', 'fuego', 'tierra', 'viento'];
export const DEFECTO = 'agua';
export const HUEVOS_DIR = 'assets/avatar/huevos';
export const ELECCION_PATH = 'memory/avatar/huevo.json';
export const IDIOMAS = ['es', 'en'];
const PIEZAS = ['huevo', ...POSES];
const err = (message, status = 400, code = 'huevo') => Object.assign(new Error(message), { status, code });
const okId = (id) => HUEVOS.includes(String(id || ''));
const abs = (rel) => path.join(S.ROOT(), rel);
const isFile = (rel) => { try { return fs.statSync(abs(rel)).isFile(); } catch { return false; } };
const txt = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const lista = (v, n, each) => (Array.isArray(v) ? v : []).map((x) => txt(x, each)).filter(Boolean).slice(0, n);
const color = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : '');
const idioma = (l) => (String(l == null ? '' : l).trim().toLowerCase() === 'en' ? 'en' : 'es');
/** Los textos de un huevo en un idioma (la misma forma en los dos). */
const enIdioma = (h, lang) => { const t = idioma(lang) === 'en' && h.en ? h.en : h; return { nombre: t.nombre, titulo: t.titulo, lema: t.lema, elemento: t.elemento, resumen: t.resumen, ficha: t.ficha }; };

/* ── el catálogo (assets/avatar/huevos/huevos.json), leído una vez por cambio del archivo ── */
let _cat = null, _catKey = '';
function leerCatalogo() {
  const file = abs(HUEVOS_DIR + '/huevos.json'); let key = file;
  try { const st = fs.statSync(file); key = file + ':' + st.mtimeMs + ':' + st.size; } catch { /* sin archivo */ }
  if (_cat && _catKey === key) return _cat;
  let j = null; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { j = null; }
  const src = j && j.huevos && typeof j.huevos === 'object' ? j.huevos : {};
  const out = {};
  for (const id of HUEVOS) {
    const h = src[id] && typeof src[id] === 'object' ? src[id] : {}; const f = h.ficha && typeof h.ficha === 'object' ? h.ficha : {}; const c = h.colores && typeof h.colores === 'object' ? h.colores : {};
    out[id] = { id, nombre: txt(h.nombre, 60) || id, titulo: txt(h.titulo, 40), lema: txt(h.lema, 60), elemento: txt(h.elemento, 40) || id, resumen: txt(h.resumen, 220),
      ficha: { kind: txt(f.kind, 80) || 'dragón', description: txt(f.description, 4000), style: txt(f.style, 800), palette: lista(f.palette, 8, 40), traits: lista(f.traits, 16, 160) },
      colores: { principal: color(c.principal), secundario: color(c.secundario), fondo: color(c.fondo) }, marcador: h.marcador === true };
    /* v259 · los mismos textos en inglés (bloque «en»); lo que no venga se queda con el español */
    const b = out[id]; const e = h.en && typeof h.en === 'object' ? h.en : {}; const ef = e.ficha && typeof e.ficha === 'object' ? e.ficha : {}; const ep = lista(ef.palette, 8, 40); const et = lista(ef.traits, 16, 160);
    b.en = { nombre: txt(e.nombre, 60) || b.nombre, titulo: txt(e.titulo, 40) || b.titulo, lema: txt(e.lema, 60) || b.lema, elemento: txt(e.elemento, 40) || b.elemento, resumen: txt(e.resumen, 220) || b.resumen,
      ficha: { kind: txt(ef.kind, 80) || b.ficha.kind, description: txt(ef.description, 4000) || b.ficha.description, style: txt(ef.style, 800) || b.ficha.style, palette: ep.length ? ep : b.ficha.palette, traits: et.length ? et : b.ficha.traits } };
  }
  _cat = { version: j && Number.isFinite(Number(j.version)) ? Number(j.version) : 0, huevos: out }; _catKey = key;
  return _cat;
}
/** ¿Están en disco las cuatro imágenes de ese huevo? (un huevo a medias no se ofrece) */
export function disponible(id) { return okId(id) && PIEZAS.every((p) => isFile(`${HUEVOS_DIR}/${id}/${p}.webp`)); }
const imagenes = (id) => Object.fromEntries(PIEZAS.map((p) => [p, `${HUEVOS_DIR}/${id}/${p}.webp`]));
/** Los huevos de fábrica que esta instalación puede enseñar, con sus textos en el idioma pedido ('es' si no se dice). */
export function catalogo(lang) { const c = leerCatalogo(); return HUEVOS.filter(disponible).map((id) => { const { en, ...h } = c.huevos[id]; return { ...h, ...enIdioma(c.huevos[id], lang), imagenes: imagenes(id) }; }); }

/* ── cuál es el huevo de esta casa ── */
function eleccionGuardada() { try { const j = JSON.parse(fs.readFileSync(abs(ELECCION_PATH), 'utf8')); return j && typeof j === 'object' ? j : null; } catch { return null; } }
export function elegido() {
  const e = eleccionGuardada(); if (e && disponible(e.id)) return { id: e.id, origen: 'eleccion' };
  const env = String(process.env.BYTGON_HUEVO || '').trim().toLowerCase(); if (disponible(env)) return { id: env, origen: 'entorno' };
  if (disponible(DEFECTO)) return { id: DEFECTO, origen: 'defecto' };
  const otro = HUEVOS.find(disponible); return otro ? { id: otro, origen: 'defecto' } : { id: null, origen: 'ninguno' };
}
/** La imagen del huevo de la casa (ruta relativa a la instalación) o null si no viaja ninguno. */
export function rutaHuevo() { const e = elegido(); return e.id ? `${HUEVOS_DIR}/${e.id}/huevo.webp` : null; }

async function manifest() { const m = (await S.readJson(MANIFEST_PATH, null)) || {}; return { current: null, history: [], ...m, history: Array.isArray(m.history) ? m.history : [] }; }
const nextVersion = (m) => { const nums = (m.history || []).map((h) => parseInt(String(h.version).replace(/\D/g, ''), 10) || 0); return 'v' + ((nums.length ? Math.max(...nums) : 0) + 1); };

/** Guarda qué huevo quiere el dueño. Solo cambia lo que se VE mientras no hay avatar. */
export async function elegir(id) {
  id = String(id || '').toLowerCase(); if (!okId(id)) throw err('Ese huevo no existe. Hay cuatro: agua, fuego, tierra y viento.', 400, 'huevo_desconocido');
  if (!disponible(id)) throw err('Ese huevo no está en esta instalación.', 404, 'huevo_ausente');
  if (!S.diskOk()) throw err('Elegir huevo necesita un servidor u ordenador con disco.', 501, 'no_disk');
  const prev = eleccionGuardada() || {};
  await S.writeJson(ELECCION_PATH, { ...prev, id, elegido_at: new Date().toISOString() }, 'avatar: huevo elegido (' + id + ')');
  return { ok: true, elegido: id };
}

/** Todo lo que necesita la página. */
export async function estado(lang) {
  const m = await manifest(); const e = elegido(); const g = eleccionGuardada() || {}; const { profile } = await P.read();
  const tiene = !!m.current; const cand = !!m.candidate;
  return { ok: true, build: HV_BUILD, lang: idioma(lang), huevos: catalogo(lang), elegido: e.id, origen: e.origen, tiene_avatar: tiene, candidata: cand,
    eclosionado: g.eclosionado && typeof g.eclosionado === 'object' ? g.eclosionado : null,
    puede_eclosionar: !tiene && !cand && !!e.id && S.diskOk(), ficha_vacia: P.isEmpty(profile),
    porque_no: tiene ? 'ya_tiene_avatar' : (cand ? 'hay_candidata' : (!e.id ? 'sin_huevos' : (!S.diskOk() ? 'no_disk' : null))),
    /* v260 · cambiar de huevo con avatar ya puesto: si se puede, de qué huevo es la versión de ahora y qué pasaría con la ficha */
    puede_cambiar: tiene && !cand && !!e.id && S.diskOk(), porque_no_cambiar: !tiene ? 'sin_avatar' : (cand ? 'hay_candidata' : (!e.id ? 'sin_huevos' : (!S.diskOk() ? 'no_disk' : null))),
    actual: tiene ? { version: m.current, siguiente: nextVersion(m), huevo: huevoDe(m, m.current) } : null,
    ficha: { vacia: P.isEmpty(profile), de_fabrica: !P.isEmpty(profile) && deFabrica(profile, 'description', leerCatalogo()), bloqueada: !!profile.locked },
    modo_de_antes: tiene ? await modoDeAntes() : '' };
}

/* ── de WebP a PNG de verdad, si hay con qué (ffmpeg); si no, la imagen se guarda tal cual: los navegadores la pintan igual ── */
async function ffmpegBin() { try { const vm = await import('./video-media.js'); return vm.ffmpegPath() || ''; } catch { return ''; } }
function aPng(bin, src, out) {
  return new Promise((resolve) => {
    execFile(bin, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', src, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'image2', '-c:v', 'png', out], { timeout: 30000, windowsHide: true, maxBuffer: 256 * 1024 }, (e) => {
      if (e) return resolve(false);
      try { const b = fs.readFileSync(out); resolve(b.length > 64 && b.subarray(1, 4).toString('latin1') === 'PNG'); } catch { resolve(false); }
    });
  });
}

/* ── v260 · cambiar de huevo: qué hay en la ficha, el modo de imagen de antes y si se está pintando ── */
const FICHA_CAMPOS = ['description', 'kind', 'palette', 'traits', 'style'];
const NOTA_HUEVO = /^(huevo de |cambio al huevo de )|( egg$)/i;   /* la nota con que una eclosión o un cambio de huevo apuntan lo que escriben en la ficha (español e inglés) */
const plano = (v) => (Array.isArray(v) ? v.map((x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim()).join('\u0001') : String(v == null ? '' : v).replace(/\s+/g, ' ').trim());
/** ¿Ese campo de la ficha es, TAL CUAL, el de un huevo de fábrica? El de hoy (de cualquiera de los cuatro, en español o en inglés) o el
    que escribió una eclosión o un cambio de huevo anterior —de esta semilla o de una más antigua— y nadie ha tocado después. */
function deFabrica(profile, campo, cat) {
  const yo = plano(profile && profile[campo]); if (!yo) return false;
  for (const id of HUEVOS) { const h = cat.huevos[id]; if (!h) continue; for (const f of [h.ficha, h.en && h.en.ficha]) if (f && plano(f[campo]) === yo) return true; }
  const u = [...((profile && profile.history) || [])].reverse().find((x) => x && x.field === campo && !x.undone);
  return !!(u && u.by === 'import' && NOTA_HUEVO.test(String(u.note || '')) && plano(u.after) === yo);
}
/** De qué huevo nació esa versión del avatar (null si no nació de un huevo de fábrica). */
const huevoDe = (m, version) => { const h = (m.history || []).find((x) => x && x.version === version); return h && h.engine === 'huevo' && okId(h.egg) ? h.egg : null; };
/** El modo de imagen «de antes» (laboratorio clásico): 'manual' (sus tres fotos) o 'local' (el huevo) tapan las imágenes de la versión. */
async function modoDeAntes() { try { const q = await S.readJson('memory/avatar/quest.json', null); const md = String((q && q.config && q.config.image_mode) || ''); return md === 'manual' || md === 'local' ? md : ''; } catch { return ''; } }
/** ¿Hay una evolución pintándose ahora mismo? (su versión candidata ocuparía el mismo número de versión) */
async function pintando() { try { const E = (await import('./av-evolve.js')).default; const st = await E.status(); return !!(st && (st.busy || (st.job && st.job.running))); } catch { return false; } }
/** Qué pasaría con la ficha al cambiar a ese huevo (no escribe nada): si la descripción es del usuario, se conserva entera. */
function planFicha(profile, T, cat) {
  const vacia = P.isEmpty(profile); const mia = !vacia && !deFabrica(profile, 'description', cat);
  return { vacia, de_fabrica: !vacia && !mia, bloqueada: !!profile.locked, conservada: mia, campos: FICHA_CAMPOS.filter((c) => plano(T.ficha[c]) && plano(profile[c]) !== plano(T.ficha[c])) };
}

let ocupado = false;
/** ECLOSIONAR: las tres poses del elemento pasan a ser la primera versión del avatar. Sin pintor, sin coste, sin red. */
export async function eclosionar({ id = '', email = '', lang = '' } = {}) {
  if (!S.diskOk()) throw err('Eclosionar necesita un servidor u ordenador con disco.', 501, 'no_disk');
  if (ocupado) throw err('El huevo ya se está abriendo: espera un momento.', 409, 'busy');
  ocupado = true;
  try {
    const m = await manifest();
    if (m.current) throw err('Tu Bytgon ya tiene avatar: el huevo no lo sustituye. Para cambiarlo, usa «Evolución» o pon tus imágenes en «Poses».', 409, 'ya_tiene_avatar');
    if (m.candidate) throw err('Tienes una evolución en vista previa: adóptala o descártala antes de eclosionar un huevo.', 409, 'hay_candidata');
    const want = String(id || '').toLowerCase() || elegido().id;
    if (!okId(want)) throw err('Ese huevo no existe. Hay cuatro: agua, fuego, tierra y viento.', 400, 'huevo_desconocido');
    if (!disponible(want)) throw err('Ese huevo no está en esta instalación.', 404, 'huevo_ausente');
    const h = leerCatalogo().huevos[want]; const L = idioma(lang); const T = enIdioma(h, L); const version = nextVersion(m); const folder = `memory/avatars/${version}`; const now = new Date().toISOString();
    const bin = await ffmpegBin(); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'byt-hv-')); const fmt = {};
    try {
      for (const pose of POSES) {
        const src = abs(`${HUEVOS_DIR}/${want}/${pose}.webp`); const out = path.join(tmp, pose + '.png');
        if (bin && await aPng(bin, src, out)) { await S.adoptFile(`${folder}/${pose}.png`, out, `avatar: ${version} · ${pose} (huevo de ${want})`); fmt[pose] = 'png'; }
        else { await S.adoptFile(`${folder}/${pose}.png`, src, `avatar: ${version} · ${pose} (huevo de ${want})`); fmt[pose] = 'webp'; }
      }
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temporal */ } }
    /* la ficha: solo si está vacía, y como «importada» (ni del usuario ni fijada: él la confirma o la cambia) */
    const { profile } = await P.read(); let ficha = [];
    if (P.isEmpty(profile) && T.ficha.description) {   /* v259 · en el idioma de quien eclosiona */
      const patch = { description: T.ficha.description };
      if (!profile.kind) patch.kind = T.ficha.kind;
      if (!profile.style && T.ficha.style) patch.style = T.ficha.style;
      if (!profile.palette.length && T.ficha.palette.length) patch.palette = T.ficha.palette;
      if (!profile.traits.length && T.ficha.traits.length) patch.traits = T.ficha.traits;
      ficha = (await P.save(patch, { by: 'import', note: L === 'en' ? T.elemento + ' egg' : 'huevo de ' + h.elemento })).changed;
    }
    const m2 = await manifest();
    m2.history = [...m2.history.filter((x) => x.version !== version), { version, createdAt: now, summary: String(T.ficha.description || '').slice(0, 240), reason: L === 'en' ? 'hatched · ' + T.elemento + ' egg' : 'eclosión · huevo de ' + h.elemento, years: 0, cost_usd: 0, cost_exact: true, engine: 'huevo', egg: want, own: true }];
    m2.current = version; m2.ages = { ...(m2.ages || {}), [version]: 0 };
    m2.images = { ...(m2.images || {}), [version]: Object.fromEntries(POSES.map((p) => [p, { at: now, src: 'huevo', egg: want, fmt: fmt[p] }])) };
    m2.updatedAt = now; await S.writeJson(MANIFEST_PATH, m2, `avatar: eclosión del huevo de ${want} (${version})`);
    const prev = eleccionGuardada() || {};
    await S.writeJson(ELECCION_PATH, { ...prev, id: want, eclosionado: { id: want, version, at: now, ...(L !== 'es' ? { lang: L } : {}), ...(email ? { by: String(email).slice(0, 120) } : {}) } }, 'avatar: huevo eclosionado');
    return { ok: true, eclosionado: true, id: want, version, formato: POSES.every((p) => fmt[p] === 'png') ? 'png' : 'webp', ficha_rellenada: ficha, lang: L, coste_usd: 0 };
  } finally { ocupado = false; }
}

/** v260 · CAMBIAR DE HUEVO: quien YA tiene avatar vuelve a un huevo de fábrica —otro, o el mismo para refrescarlo con las imágenes que
    trae su instalación hoy—. Crea una versión NUEVA (vN+1) con las tres poses de ese huevo y la deja de actual; las anteriores siguen
    en la línea evolutiva («Volver a esta»). Sin pintor, sin coste, sin red. Sin `confirm: true` no hace nada: 409 con el plan. */
export async function cambiar({ id = '', email = '', lang = '', confirm = false } = {}) {
  if (!S.diskOk()) throw err('Cambiar de huevo necesita un servidor u ordenador con disco.', 501, 'no_disk');
  if (ocupado) throw err('El huevo ya se está abriendo: espera un momento.', 409, 'busy');
  ocupado = true;
  try {
    const want = String(id || '').toLowerCase();
    if (!okId(want)) throw err('Ese huevo no existe. Hay cuatro: agua, fuego, tierra y viento.', 400, 'huevo_desconocido');
    if (!disponible(want)) throw err('Ese huevo no está en esta instalación.', 404, 'huevo_ausente');
    if (await pintando()) throw err('Se está pintando una evolución: espera a que termine antes de cambiar de huevo.', 409, 'busy');
    const m = await manifest();
    if (!m.current) throw err('Tu Bytgon todavía no tiene avatar: eclosiona tu huevo en «Mi avatar».', 409, 'sin_avatar');
    if (m.candidate) throw err('Tienes una evolución en vista previa: adóptala o descártala antes de cambiar de huevo.', 409, 'hay_candidata');
    const cat = leerCatalogo(); const h = cat.huevos[want]; const L = idioma(lang); const T = enIdioma(h, L);
    const prev = m.current; const version = nextVersion(m); const antes = huevoDe(m, prev); const modo = await modoDeAntes();
    const { profile } = await P.read(); const pf = planFicha(profile, T, cat);
    const videos = Object.keys((m.media && m.media[prev]) || {}).length;
    const plan = { de: prev, version, huevo: want, huevo_anterior: antes, mismo: antes === want, ficha: pf.conservada ? 'se_conserva' : (pf.bloqueada ? 'propuesta' : (pf.campos.length ? 'se_sustituye' : 'igual')), fijadas: !!modo, coste_usd: 0 };
    if (confirm !== true) throw Object.assign(err('Cambiar de huevo crea una versión nueva de tu avatar (la de ahora se conserva): confírmalo.', 409, 'needs_confirm'), { plan });
    /* 1 · las tres poses, tal como vienen HOY en la instalación, a una carpeta de versión NUEVA (lo que hubiera ahí queda en la copia de seguridad) */
    const folder = `memory/avatars/${version}`; const now = new Date().toISOString();
    const bin = await ffmpegBin(); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'byt-hv-')); const fmt = {};
    try {
      for (const pose of POSES) {
        const src = abs(`${HUEVOS_DIR}/${want}/${pose}.webp`); const out = path.join(tmp, pose + '.png');
        if (bin && await aPng(bin, src, out)) { await S.adoptFile(`${folder}/${pose}.png`, out, `avatar: ${version} · ${pose} (huevo de ${want})`); fmt[pose] = 'png'; }
        else { await S.adoptFile(`${folder}/${pose}.png`, src, `avatar: ${version} · ${pose} (huevo de ${want})`); fmt[pose] = 'webp'; }
      }
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temporal */ } }
    /* 2 · la ficha. Lo que escribió el usuario NO se pisa: si la descripción es suya, la ficha se queda como está y la del huevo va a su
       bandeja como PROPUESTA. Si era la de un huevo de fábrica tal cual (o estaba vacía), pasa a ser la del huevo nuevo, como «importada»
       (otra vez sin confirmar); lo que el usuario hubiera retocado en otro campo —o todo, con la ficha bloqueada— lo deja el almacén como propuesta. */
    let cambiada = [], propuesta = [];
    if (pf.conservada) {
      const porque = L === 'en' ? 'From the ' + T.elemento + ' egg you chose. Your profile has not been touched.' : 'Del huevo de ' + h.elemento + ' que elegiste. Tu ficha no se ha tocado.';
      for (const c of pf.campos) { try { const r = await P.propose({ field: c, value: T.ficha[c], why: porque, by: 'import' }); if (r && r.proposal) propuesta.push(c); } catch { /* una propuesta que no entra no impide el cambio */ } }
    } else if (pf.campos.length) {
      const patch = {}; for (const c of pf.campos) patch[c] = T.ficha[c];
      const r = await P.save(patch, { by: 'import', note: L === 'en' ? 'changed to the ' + T.elemento + ' egg' : 'cambio al huevo de ' + h.elemento }); cambiada = r.changed; propuesta = r.proposed;
    }
    /* 3 · el manifiesto: una versión más en la línea, y es la actual. Ninguna versión anterior cambia. */
    const m2 = await manifest();
    m2.history = [...m2.history.filter((x) => x.version !== version), { version, createdAt: now, summary: String(T.ficha.description || '').slice(0, 240), reason: L === 'en' ? 'egg change · ' + T.elemento + ' egg' : 'cambio de huevo · huevo de ' + h.elemento, years: 0, cost_usd: 0, cost_exact: true, engine: 'huevo', egg: want, own: true, from: prev }];
    m2.current = version;
    if (profile.age_estimated || !profile.age_years) m2.ages = { ...(m2.ages || {}), [version]: 0 };   /* recién nacido; si el dueño ha dicho una edad, no se le atribuye otra */
    m2.images = { ...(m2.images || {}), [version]: Object.fromEntries(POSES.map((p) => [p, { at: now, src: 'huevo', egg: want, fmt: fmt[p] }])) };
    /* con un modo de imagen de antes (sus fotos, o «sin arte») las imágenes de la versión no se verían: quedan FIJADAS en esta versión
       (lo fijado gana en todos los modos). Sus fotos y su modo no se tocan; al volver a una versión anterior todo se ve como antes. */
    if (modo) m2.pinned = { ...(m2.pinned || {}), [version]: Object.fromEntries(POSES.map((p) => [p, true])) };
    m2.updatedAt = now; await S.writeJson(MANIFEST_PATH, m2, `avatar: cambio de huevo → ${want} (${version})`);
    const g = eleccionGuardada() || {};
    await S.writeJson(ELECCION_PATH, { ...g, id: want, eclosionado: { id: want, version, at: now, cambio: true, ...(L !== 'es' ? { lang: L } : {}), ...(email ? { by: String(email).slice(0, 120) } : {}) },
      cambios: [...(Array.isArray(g.cambios) ? g.cambios : []), { at: now, de: prev, a: version, huevo: want, huevo_anterior: antes }].slice(-20) }, 'avatar: cambio de huevo');
    return { ok: true, cambiado: true, id: want, version, anterior: prev, huevo_anterior: antes, mismo: antes === want, formato: POSES.every((p) => fmt[p] === 'png') ? 'png' : 'webp',
      ficha: { cambiada, propuesta, conservada: pf.conservada, bloqueada: pf.bloqueada }, videos_anteriores: videos, fijadas: !!modo, lang: L, coste_usd: 0 };
  } finally { ocupado = false; }
}

export default { HV_BUILD, HUEVOS, IDIOMAS, DEFECTO, HUEVOS_DIR, ELECCION_PATH, catalogo, disponible, elegido, rutaHuevo, elegir, estado, eclosionar, cambiar };

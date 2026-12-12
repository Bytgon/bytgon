// lib/av-card.js — v221 · AVATAR LAB 2 (parte 2): LA CARTA del avatar (sus datos) y el enlace para compartirla
// =====================================================================================================================
// La carta junta lo que es el avatar (su ficha y su pose) con lo que el agente ha demostrado (su currículum). El modelo de imagen,
// si se usa, pinta solo el ARTE (lib/av-card-art.js): los datos van siempre aparte, como texto, y por eso la carta está al día,
// se lee bien y todas salen iguales.
//   project({ pub, show })   → los datos de la carta. Con `pub`, la PROYECCIÓN SEGURA que ve cualquiera con el enlace.
//   link() · share(patch)    → el enlace de la carta viva: apagado por defecto, con testigo aleatorio, revocable.
//   byToken(token)           → el enlace, si ese testigo es el vigente (comparación en tiempo constante)
//   prefs() · savePrefs()    → qué pose lleva la carta
//   state() · mutate(fn)     → el archivo de la carta (lo comparte con lib/av-card-art.js; las escrituras van EN FILA)
// Lo que NUNCA sale en la proyección pública: conversaciones, turnos, nombres de procedimientos o herramientas propias, correos,
// costes, el pintor, el texto con que se pintó la ilustración, ni nada de la ficha salvo el nombre, qué es y el titular (y cada cosa
// solo si el dueño la deja a la vista).
// Datos: data/avatar/card.json { v, serial, pose, art, arts:[…], link:{ token, createdAt, show } | null }  — en data/ (no en memory/):
//        lleva el testigo del enlace público y el texto con que se pintó cada ilustración, y data/ no se sirve por URL, ni viaja
//        en semillas, actualizaciones o espejos. Modo 600; cada escritura deja UNA copia previa (card.json.bak).
//        data/avatar/card-views.json { k, views, lastViewAt }  — el contador de visitas, aparte: como mucho una escritura por minuto.
//        memory/avatar/card/art-*.png  — las ilustraciones (son el arte de una carta que puede ser pública: se sirven como las poses).
// Solo usa de los módulos de la v220 lo que ya exportaban.
// =====================================================================================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import S from './av-store.js';
import P from './av-profile.js';
import M from './av-media.js';
import K from './av-skills.js';
import R from './av-resume.js';

export const CARD_BUILD = '221.0';
const FILE = () => path.join(S.ROOT(), 'data', 'avatar', 'card.json');
export const ART_DIR = 'memory/avatar/card';
export const ARTS_MAX = 24;
export const SHOW_KEYS = ['name', 'headline', 'skills', 'stats', 'production', 'motion'];
const SHOW_DEFAULT = { name: true, headline: true, skills: true, stats: true, production: false, motion: true };
const err = (message, status = 400, code = 'card') => Object.assign(new Error(message), { status, code });
const cleanShow = (s, base = SHOW_DEFAULT) => Object.fromEntries(SHOW_KEYS.map((k) => [k, s && typeof s[k] === 'boolean' ? s[k] : base[k]]));
const ART_ID = /^[a-z0-9]{8,24}$/; const ART_FILE = /^memory\/avatar\/card\/art-[a-z0-9-]{8,60}\.(png|jpg|webp)$/;
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const cleanArt = (a) => (a && ART_ID.test(String(a.id || '')) && ART_FILE.test(String(a.file || '')) ? { id: a.id, file: a.file, createdAt: str(a.createdAt, 40) || null, provider: str(a.provider, 60) || null, model: str(a.model, 120) || null, cost: typeof a.cost === 'number' && isFinite(a.cost) ? a.cost : null, from: str(a.from, 12) || null, prompt: str(a.prompt, 8000), wishes: str(a.wishes, 1000), used_refs: !!a.used_refs, with_model: !!a.with_model } : null);

function parse(j) {
  j = j && typeof j === 'object' ? j : {}; const arts = (Array.isArray(j.arts) ? j.arts : []).map(cleanArt).filter(Boolean).slice(0, ARTS_MAX);
  return { v: 1, serial: typeof j.serial === 'string' && /^BYT-[0-9A-F]{6}$/.test(j.serial) ? j.serial : '', pose: P.POSES.includes(j.pose) ? j.pose : 'base',
    art: typeof j.art === 'string' && arts.some((a) => a.id === j.art) ? j.art : null, arts,
    link: j.link && typeof j.link.token === 'string' && j.link.token.length >= 32 ? { token: j.link.token, createdAt: j.link.createdAt || null, show: cleanShow(j.link.show) } : null };
}
async function load() { if (!S.diskOk()) return parse(null); try { return parse(JSON.parse(fs.readFileSync(FILE(), 'utf8'))); } catch { return parse(null); } }
async function save(c) {
  if (!S.diskOk()) throw err('La carta necesita un servidor u ordenador con disco para guardar cambios.', 501, 'no_disk');
  const f = FILE(); fs.mkdirSync(path.dirname(f), { recursive: true }); try { if (fs.statSync(f).isFile()) fs.copyFileSync(f, f + '.bak'); } catch { /* es la primera vez */ }
  const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ ...c, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f); try { fs.chmodSync(f, 0o600); } catch { /* sin permisos POSIX */ }
  return c;
}
/* Las escrituras van en fila: quien pinta una ilustración, quien cambia «qué se ve» y quien cuenta visitas tocan el mismo archivo. */
let chain = Promise.resolve();
/** Lee, cambia y guarda la carta sin pisar a otro. `fn(c)` cambia `c` y devuelve lo que quiera; si devuelve `mutate.SKIP`, no se guarda. */
export function mutate(fn, what = 'cambio') { const run = chain.then(async () => { const c = await load(); if (!c.serial) c.serial = 'BYT-' + crypto.randomBytes(3).toString('hex').toUpperCase(); const out = await fn(c); if (out !== mutate.SKIP) await save(c); return out === mutate.SKIP ? undefined : out; }); chain = run.catch(() => {}); return run; }
mutate.SKIP = Symbol('sin guardar');
/** La carta tal como está guardada (con su número de serie: se crea una vez y no dice nada del equipo ni del dueño). */
export async function state() { const c = await load(); if (c.serial || !S.diskOk()) return c; return mutate((x) => ({ ...x }), 'número de serie'); }

export async function prefs() { const c = await load(); return { pose: c.pose }; }
export async function savePrefs(patch = {}) { if (patch.pose !== undefined && !P.POSES.includes(patch.pose)) throw err('pose: base · thinking · sleeping'); return mutate((c) => { if (patch.pose !== undefined) c.pose = patch.pose; return { pose: c.pose }; }, 'preferencias'); }
/* para enseñarla basta una miniatura WebP de 1024 px (la exportación a PNG pide el original: quita el `&w=`) */
const disp = (u) => (u && /^\/api\/asset\?/.test(u) && !/[?&]w=\d+/.test(u) ? u + '&w=1024' : u);
const assetUrl = (rel) => { const st = S.stat(rel); return '/api/asset?path=' + encodeURIComponent(rel) + (st ? '&m=' + Math.round(st.mtime / 1000).toString(36) : ''); };
/** La ilustración que lleva la carta (si el usuario eligió una y su archivo sigue ahí). */
export function artOf(c, id = c.art) { const a = id ? c.arts.find((x) => x.id === id) : null; return a && S.exists(a.file) ? a : null; }

/** Los datos de la carta. `pub:true` → lo que ve cualquiera con el enlace (según `show`). `art` → enseñarla con ESA ilustración (vista previa). */
export async function project({ pub = false, show = null, resume = null, art = undefined } = {}) {
  const c = await state(); const [{ profile }, view] = await Promise.all([P.read(), M.viewNow()]);
  const cv = resume || (await R.get({ minIntervalMs: pub ? 600000 : 20000 })).resume; const sh = pub ? cleanShow(show, (c.link && c.link.show) || SHOW_DEFAULT) : Object.fromEntries(SHOW_KEYS.map((k) => [k, true]));
  const pose = view.poses[c.pose] && view.poses[c.pose].image ? c.pose : 'base'; const pv = view.poses[pose] || {};
  const by = new Map(((cv && cv.skills) || []).map((s) => [s.id, s]));
  const skills = !cv || !sh.skills ? [] : cv.featured.map((id) => by.get(id)).filter((s) => s && !s.hidden).map((s) => ({ id: s.id, name: s.name, area: (K.areaOf(s.id) || {}).name || '', level: s.level, label: s.label, uses: s.uses, days: s.days, fresh: !!s.fresh, validated: !!s.validated }));
  const T = (cv && cv.totals) || { skills: 0, days: 0, expert: 0, advanced: 0, ok: 0 };
  const stats = !cv || !sh.stats ? [] : [{ id: 'days', label: 'Días de trabajo', value: T.days }, { id: 'skills', label: 'Habilidades', value: T.skills }, { id: 'expert', label: 'Nivel experto', value: T.expert }, { id: 'done', label: 'Trabajos hechos', value: T.ok }];
  const prod = (cv && cv.production) || {};
  const il = artOf(c, pub || art === undefined ? c.art : art);   /* en público, siempre la elegida */
  const artData = il ? { kind: 'art', fit: 'cover', pose, image: disp(assetUrl(il.file)), display: 'image', show: 'image' }
    : { kind: 'pose', fit: 'contain', pose, image: disp(pv.image) || null, ...(sh.motion && (pv.video || pv.webm) ? { video: pv.video || null, webm: pv.webm || null, poster: pv.poster || null, alpha: !!pv.alpha } : {}), display: view.display, show: pv.show || 'auto' };
  /* el titular: el del usuario si lo ha escrito (y lo deja ver); si no, el automático SIN el rango delante (en la carta ya va en su etiqueta) */
  const auto = cv ? (cv.headline_auto.startsWith(cv.rank.name + ' · ') ? cv.headline_auto.slice(cv.rank.name.length + 3) : cv.headline_auto) : '';
  const card = { v: 1, build: CARD_BUILD, serial: c.serial, name: sh.name ? (profile.name || '') : '', kind: profile.kind || '', headline: cv ? (sh.headline && cv.headline !== cv.headline_auto ? cv.headline : auto) : '',
    rank: cv ? cv.rank : { ...K.RANKS[0], level: 1, of: K.RANKS.length }, version: view.version || null, since: T.since || null, updatedAt: (cv && cv.generatedAt) || null,
    skills, stats, areas: !cv || !sh.skills ? [] : cv.areas.slice(0, 4).map((a) => ({ name: a.name, skills: a.skills, top: a.top })),
    production: sh.production ? { videos: prod.videos || 0, images: prod.images || 0, tasks_run: prod.tasks_run || 0, tools_made: prod.tools_made || 0, procedures: prod.procedures || 0 } : null,
    art: artData, empty: !cv || !cv.skills.length };
  if (!pub) { card.owner = { pose: c.pose, art: c.art, hidden: ((cv && cv.skills) || []).filter((s) => s.hidden).length, refreshing: R.busy() }; }
  return card;
}

/* ───────────── el enlace de la carta viva ───────────── */
const pathOf = (token) => '/carta.html?c=' + token;
/* ── las visitas (aparte del archivo de la carta) ── */
const VIEWS = () => path.join(S.ROOT(), 'data', 'avatar', 'card-views.json');
const keyOf = (token) => crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 16);   /* a qué enlace pertenece la cuenta, sin guardar el testigo otra vez */
function viewsOf(token) { try { const j = JSON.parse(fs.readFileSync(VIEWS(), 'utf8')); if (j && j.k === keyOf(token)) return { views: Number(j.views) || 0, lastViewAt: j.lastViewAt || null }; } catch { /* aún no hay */ } return { views: 0, lastViewAt: null }; }
export async function link() { const c = await load(); return c.link ? { ...c.link, ...viewsOf(c.link.token), path: pathOf(c.link.token) } : null; }
/** patch: { enable:true, show? } crea el enlace (o cambia qué enseña) · { regenerate:true } cambia el testigo (el anterior deja de valer)
    · { enable:false } lo revoca. */
export async function share(patch = {}) {
  if (!S.diskOk()) throw err('La carta viva necesita un servidor u ordenador con disco.', 501, 'no_disk');
  if (patch.enable === false) return mutate((c) => { const had = !!c.link; c.link = null; return { link: null, revoked: had }; }, 'enlace revocado');
  return mutate((c) => {
    if (patch.regenerate || !c.link) c.link = { token: crypto.randomBytes(24).toString('base64url'), createdAt: new Date().toISOString(), show: cleanShow(patch.show, (c.link && c.link.show) || SHOW_DEFAULT) };
    else if (patch.show) c.link.show = cleanShow(patch.show, c.link.show);
    return { link: { ...c.link, ...viewsOf(c.link.token), path: pathOf(c.link.token) } };
  }, 'enlace');
}
/** El enlace vigente, si el testigo es ese. No dice por qué no (inexistente y revocado son lo mismo desde fuera). */
export async function byToken(token) {
  const t = String(token || ''); if (!/^[A-Za-z0-9_-]{32,64}$/.test(t)) return null; const c = await load(); if (!c.link) return null;
  const a = Buffer.from(c.link.token), b = Buffer.from(t); if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null; return c.link;
}
/* Las visitas se apuntan como mucho una vez por minuto, en data/ (un contador no es un dato del usuario: no lleva copia de seguridad
   ni espejo). La primera se escribe enseguida; las siguientes se acumulan hasta que pase el minuto. */
let pendingViews = 0, viewTimer = null, lastFlush = 0, viewToken = '';
function flushViews() {
  viewTimer = null; const n = pendingViews; pendingViews = 0; lastFlush = Date.now(); if (!n || !viewToken || !S.diskOk()) return;
  try { const cur = viewsOf(viewToken); const f = VIEWS(); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ k: keyOf(viewToken), views: cur.views + n, lastViewAt: new Date(lastFlush).toISOString() })); fs.renameSync(tmp, f); } catch { /* contar visitas es opcional */ }
}
/** Apunta una visita a la carta pública. `lnk` = el enlace que devolvió byToken(). */
export function noteView(lnk) {
  if (!lnk || !lnk.token) return; if (viewToken && viewToken !== lnk.token) { pendingViews = 0; } viewToken = lnk.token; pendingViews++;
  if (!viewTimer) { viewTimer = setTimeout(flushViews, Math.max(0, 60000 - (Date.now() - lastFlush))); if (viewTimer.unref) viewTimer.unref(); }
}
export default { CARD_BUILD, ART_DIR, ARTS_MAX, SHOW_KEYS, prefs, savePrefs, project, link, share, byToken, noteView, state, mutate, artOf };

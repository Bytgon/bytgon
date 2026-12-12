// lib/av-card-art.js — v221 · AVATAR LAB 2 (parte 2): la ILUSTRACIÓN de la carta, pintada con IA (opcional)
// =====================================================================================================================
// La carta funciona sin gastar nada: su arte es la pose del avatar. Quien quiera, pinta una ILUSTRACIÓN con su pintor (el mismo de la
// evolución, con las mismas reglas): el modelo recibe la imagen del avatar —para que sea ÉL— y, si existe, el «modelo base» (una
// ilustración de ejemplo: de ella se copia solo la composición y el acabado, para que todas las cartas tengan el mismo aire). El
// modelo de imagen NO pinta los datos: van siempre encima, como texto, y por eso la carta sigue viva.
//   plan({ wishes, useModel, body })              → precio, pintor, el texto exacto y qué imágenes se mandan (no gasta)
//   start({ confirm:true, prompt, wishes, … })    → la pinta en segundo plano (UNA imagen); status() dice cómo va
//   list() · use({ id }) · remove({ id })         → las ilustraciones guardadas; cuál lleva la carta (ninguna = la pose)
//   setModel({ id, product }) · clearModel()      → el modelo base: el de esta instalación y, si publica actualizaciones, el del producto
// Reglas (las de la v220, que aquí también hace cumplir el código):
//   · nada se pinta sin `confirm:true`, y antes se ha enseñado el precio;
//   · SOLO pinta el pintor que se enseñó con su precio; si no puede, se dice y no se pinta con otro por detrás;
//   · una generación a la vez (y nunca a la vez que una evolución);
//   · nada se borra: «quitar» manda el archivo a la copia de seguridad.
// Las imágenes van en memory/avatar/card/ (se sirven como las poses); la lista, con el texto de cada una, en data/avatar/card.json.
// Solo usa de los módulos anteriores lo que ya exportaban (funciona recién instalado, sin reiniciar).
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import S from './av-store.js';
import P, { MANIFEST_PATH } from './av-profile.js';
import { prepare as evPrepare, status as evStatus } from './av-evolve.js';
import C, { ART_DIR, ARTS_MAX } from './av-card.js';
import R from './av-resume.js';
import { IMAGE_PROVIDERS_REG as REG, resolveKey, chooseModel, normId, generateWithFallback } from './image-gen.js';

export const ART_BUILD = '221.0';
export const ASPECT = '3:2'; const WIDTH = 1536, HEIGHT = 1024;
const PRODUCT_MODEL = 'assets/avatar/card/base.png';   /* el modelo base que viaja con Bytgon (puede no existir) */
const NO_PAINTER = 'No hay ningún pintor listo: conéctalo o elígelo en «Pintor».';
const err = (message, status = 400, code = 'card_art', extra = {}) => Object.assign(new Error(message), { status, code, ...extra });
const one = (s) => String(s || '').replace(/\s*\n\s*/g, ' ').trim();
const dot = (s) => { s = String(s || '').trim(); return s && !/[.!?…]$/.test(s) ? s + '.' : s; };
const ghx = () => { const g = S.ghCtx(); return { repo: g.repo, branch: g.branch, token: g.token, ghOk: g.ok }; };
const keysOf = (body) => ({ ...((body && body.keys && typeof body.keys === 'object') ? body.keys : {}) });
const assetUrl = (rel) => { const st = S.stat(rel); return '/api/asset?path=' + encodeURIComponent(rel) + (st ? '&m=' + Math.round(st.mtime / 1000).toString(36) : ''); };
/** Qué imagen es de verdad (por sus primeros bytes): no se fía de la extensión ni de lo que diga quien la manda. */
export function kindOf(buf) { if (!buf || buf.length < 12) return null; if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: 'png', mime: 'image/png' }; if (buf[0] === 0xff && buf[1] === 0xd8) return { ext: 'jpg', mime: 'image/jpeg' }; if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' }; return null; }
const dataUrl = (buf) => 'data:' + ((kindOf(buf) || {}).mime || 'image/png') + ';base64,' + buf.toString('base64');

/* ───────────── el modelo base ───────────── */
const productAbs = () => path.join(S.ROOT(), PRODUCT_MODEL);
/** ¿Hay un modelo base del producto y es una imagen de verdad? (se miran sus primeros bytes) */
function productOk() { let fd = null; try { fd = fs.openSync(productAbs(), 'r'); const b = Buffer.alloc(12); return fs.readSync(fd, b, 0, 12, 0) === 12 && !!kindOf(b); } catch { return false; } finally { if (fd != null) { try { fs.closeSync(fd); } catch { /* ya */ } } } }
function ownModelRel() { for (const e of ['png', 'jpg', 'webp']) { const r = `${ART_DIR}/model.${e}`; if (S.exists(r)) return r; } return null; }
/** ¿Esta instalación publica actualizaciones? (solo entonces se ofrece guardar el modelo base «del producto») */
export function canPublish() { try { return fs.readdirSync(path.join(S.ROOT(), '.bytgon-sync', 'releases')).some((n) => /^bytgon-update-[\d.]+\.zip$/.test(n)); } catch { return false; } }
/** El modelo base que se usaría: el de esta instalación si lo hay; si no, el que trae Bytgon; si no, ninguno. */
export function modelBase() {
  const own = ownModelRel(); if (own) return { source: 'own', url: assetUrl(own), read: () => S.diskRead(own) };
  try { const st = fs.statSync(productAbs()); if (st.isFile() && productOk()) return { source: 'product', url: '/' + PRODUCT_MODEL + '?m=' + Math.round(st.mtimeMs / 1000).toString(36), read: () => { try { return fs.readFileSync(productAbs()); } catch { return null; } } }; } catch { /* no hay */ }
  return null;
}
const modelInfo = () => { const m = modelBase(); const product = productOk(); return { source: m ? m.source : null, url: m ? m.url : null, own: !!ownModelRel(), product, can_publish: canPublish() }; };

/* ───────────── el texto para el pintor ───────────── */
const HINT = { prog: 'lines of code and softly glowing screens', sys: 'server racks, cables and network lights', design: 'brushes, colour swatches and floating shapes', av: 'film frames, cameras and sound waves', web: 'screens, megaphones and streams of messages', auto: 'gears, clockwork and small helper machines', biz: 'ledgers, charts and coins', data: 'charts and constellations of data points' };
/**
 * profile  la ficha · areas  ids de las áreas en las que más ha trabajado · wishes  lo que pide el usuario para esta ilustración
 * hasRef   se manda la imagen del avatar · hasModel  se manda además el modelo base
 * Devuelve { prompt, parts:[{ k, label, text }] }. No impone cómo es el personaje: eso lo dicen su ficha y su imagen.
 */
export function buildArtPrompt({ profile, areas = [], wishes = '', hasRef = true, hasModel = false } = {}) {
  const p = profile || {}; const desc = String(p.description || '').trim();
  if (!desc && !hasRef) throw err('Antes de pintar hace falta saber cómo es tu avatar: escribe su descripción en «Identidad».', 409, 'needs_description');
  const parts = []; const add = (k, label, text) => { text = String(text || '').trim(); if (text) parts.push({ k, label, text }); };
  const who = [p.name ? '«' + one(p.name) + '»' : '', one(p.kind)].filter(Boolean).join(', ');
  add('what', 'Qué es', 'An illustration for a collectible card: only the picture. The card frame, the name and every figure are added later, outside the image.');
  if (desc) add('who', 'Quién es', `Character${who ? ' (' + who + ')' : ''}. Description written by its owner — follow it literally; it overrides any default idea of what this kind of character looks like:\n${desc}`);
  else add('who', 'Quién es', `Character${who ? ' (' + who + ')' : ''}: exactly the one shown in reference image (1).`);
  if (Array.isArray(p.traits) && p.traits.length) add('traits', 'Rasgos', 'Distinctive traits: ' + p.traits.map(one).join('; ') + '.');
  if (Array.isArray(p.palette) && p.palette.length) add('palette', 'Paleta', 'Color palette: ' + p.palette.map(one).join(', ') + '.');
  if (hasRef) add('refs', 'Continuidad', `Reference image${hasModel ? 's, in order' : ''}: (1) the character as it is now${hasModel ? '; (2) a STYLE GUIDE — an example of a finished card illustration. From (2) take ONLY the composition, the camera distance, the lighting and the level of finish; never its character, its colours or its scenery' : ''}. Draw the SAME character as in (1) — same species, face, body shape, markings and colors — not a different one.`);
  const hints = areas.map((a) => HINT[a]).filter(Boolean).slice(0, 2);
  add('scene', 'Escena', `Scene: the character in a confident three-quarter pose, caught in the middle of its work.${hints.length ? ' Behind it, a simple, atmospheric backdrop that hints at what it does best: ' + hints.join('; ') + '.' : ' Behind it, a simple, atmospheric backdrop.'} The backdrop stays soft and secondary; the character is the subject.`);
  const w = String(wishes || '').trim(); if (w) add('wishes', 'Lo que pides', `What the owner asked to see in this illustration — required, it must be clearly visible:\n${w}`);
  const style = one(p.style);
  add('style', 'Estilo', style ? 'Art style: ' + dot(style) : (hasRef ? 'Art style: exactly the art style of reference image (1), finished as a polished collectible-card illustration.' : 'Art style: polished collectible-card illustration with clean, readable shapes.'));
  add('tech', 'Técnica', 'Format: horizontal 3:2, full-bleed. The whole character large and centred, completely inside the frame, with a little air around it. Opaque background (no transparency). No text, no letters, no numbers, no logos, no card frame, no border, no watermark.');
  return { prompt: parts.map((x) => x.text).join('\n\n'), parts };
}

/* ───────────── presupuesto ───────────── */
async function current() { const m = (await S.readJson(MANIFEST_PATH, null)) || {}; const v = typeof m.current === 'string' ? m.current : ''; return v && S.exists(`memory/avatars/${v}/base.png`) ? v : null; }
/** Paso 1 · qué se va a pintar, con qué, y cuánto cuesta. No gasta. */
export async function plan({ wishes = '', useModel = true, body = {} } = {}) {
  if (!S.diskOk()) throw err('La ilustración de la carta necesita un servidor u ordenador con disco.', 501, 'no_disk');
  const cur = await current(); if (!cur) throw err('Antes hace falta que tu avatar tenga imagen: ponla en «Poses» o créala en «Evolución».', 409, 'needs_avatar');
  /* el mismo presupuesto y las mismas reglas del pintor que una evolución (una imagen) */
  const pl = await evPrepare({ poses: ['base'], years: 0, changes: '', useRefs: true, body });
  const e = pl.estimate && pl.estimate.provider ? { provider: pl.estimate.provider, label: (REG[pl.estimate.provider] && REG[pl.estimate.provider].label) || pl.estimate.provider, model: pl.estimate.model || null, per_image: pl.estimate.per_image, total: pl.estimate.per_image, images: 1, known: pl.estimate.per_image != null, free: !!pl.estimate.free, refs: !!pl.estimate.refs, budget_usd: pl.estimate.budget_usd || null } : null;
  const notes = (pl.notes || []).filter((n) => !/versión actual: se pintará sin referencia|imágenes fijadas por ti/.test(n)).map((n) => n.replace('el resultado no partirá de tu avatar actual', 'la ilustración no partirá de la imagen de tu avatar'));
  if (e && !e.refs && !notes.some((n) => /no acepta imágenes de referencia/.test(n))) notes.push('El modelo que va a pintar no acepta imágenes de referencia: la ilustración no partirá de la imagen de tu avatar. Elige otro en «Pintor».');
  const hasRef = !e || e.refs; const mb = useModel !== false && hasRef ? modelBase() : null;
  const [{ profile }, got] = await Promise.all([P.read(), R.get({}).catch(() => ({ resume: null }))]);
  const areas = ((got.resume && got.resume.areas) || []).map((a) => a.id).filter(Boolean);
  const built = buildArtPrompt({ profile, areas, wishes: P.tidy(wishes, 1000), hasRef, hasModel: !!mb });
  const st = await C.state();
  return { ok: true, from: cur, aspect: ASPECT, estimate: e, painter: pl.painter || null, notes, prompt: built.prompt, parts: built.parts, wishes: P.tidy(wishes, 1000),
    refs: hasRef ? [{ k: 'avatar', label: 'Tu avatar («en calma»)', url: assetUrl(`memory/avatars/${cur}/base.png`) }, ...(mb ? [{ k: 'model', label: mb.source === 'own' ? 'Tu modelo base' : 'El modelo base de Bytgon', url: mb.url }] : [])] : [],
    model_base: { ...modelInfo(), used: !!mb }, saved: st.arts.length, max: ARTS_MAX };
}

/* ───────────── pintar ───────────── */
let busy = false; let job = null;
function candidates(eff, keys) {
  return (eff.chain || []).map((id) => { id = normId(id); const p = REG[id]; if (!p) return null; const k = resolveKey(id, keys, process.env); const mm = chooseModel(id, eff.models && eff.models[id], {}, { i2i: !!p.i2i });
    return { provider: id, label: p.label, model: mm.model, model_reason: mm.reason, key: k ? k.key : null, ready: !!k, baseUrl: p.baseUrl ? p.baseUrl(process.env) : null, i2i: !!p.i2i, kind: p.kind || id, reason: '' }; }).filter(Boolean);
}
async function ledger(img, meta) { try { const L = (await import('./usage-ledger.js')).default; L.record({ provider: img.provider, model: img.model || '', kind: 'image', purpose: 'avatar', cost: img.cost != null ? img.cost : 0, exact: img.cost != null, ...(img.cost != null ? {} : { unknown: true }), units: { images: 1 }, meta }); } catch { /* el libro es opcional */ } }
/** Paso 2 · pinta UNA ilustración y la guarda (no la pone en la carta: eso lo decide el usuario al verla). */
export async function run({ confirm = false, prompt = '', wishes = '', useModel = true, body = {}, email = '' } = {}) {
  if (confirm !== true) throw err('Pintar puede costar dinero: hace falta confirmarlo con el precio delante.', 400, 'confirm');
  if (busy) throw err('Ya se está pintando una ilustración: espera a que termine.', 409, 'busy');
  let ev = null; try { ev = await evStatus(); } catch { ev = null; } if (ev && ev.busy) throw err('Se está pintando una evolución: espera a que termine.', 409, 'busy');
  busy = true;
  try {
    const st = await C.state(); if (st.arts.length >= ARTS_MAX) throw err(`Ya hay ${ARTS_MAX} ilustraciones guardadas: quita alguna antes de pintar otra.`, 409, 'full');
    const pl = await plan({ wishes, useModel, body }); const e0 = pl.estimate; if (!e0 || !e0.provider) throw err(NO_PAINTER, 409, 'no_painter');
    const text = prompt && String(prompt).trim() ? P.tidy(prompt, 8000) : pl.prompt;
    const refs = []; if (pl.refs.some((r) => r.k === 'avatar')) { const b = S.diskRead(`memory/avatars/${pl.from}/base.png`); if (b) refs.push(b); }
    if (pl.model_base.used) { const mb = modelBase(); const b = mb && mb.read(); if (b && kindOf(b)) refs.push(b); }
    const av = await import('../api/admin-avatar.js'); const cfg = await av.readQuestConfig(ghx()); const [routing] = await Promise.all([av.readRoutingSafe(), av.warmImageModels(body)]);
    const eff = av.resolveChain(body, cfg, { routing, wantI2I: refs.length > 0, transparent: false }); const keys = keysOf(body);
    /* SOLO PINTA EL PINTOR QUE SE ENSEÑÓ CON SU PRECIO */
    const chain = { ...eff, chain: [e0.provider], primary: e0.provider, strict: true, models: { ...(eff.models || {}), ...(e0.model ? { [e0.provider]: e0.model } : {}) } };
    const io = cfg && cfg.image_options && typeof cfg.image_options === 'object' ? cfg.image_options : {};
    const want = { quality: io.quality || undefined, resolution: io.resolution || undefined, aspect_ratio: ASPECT, transparent: false, stream: false };
    const cands = candidates(chain, keys).slice(0, 1);
    let out;
    try { out = await generateWithFallback({ candidates: cands, prompt: text, refBase64: refs.length ? refs[0].toString('base64') : null, refs: refs.map(dataUrl), transparent: false, width: WIDTH, height: HEIGHT, enhance: false, userKeys: keys, env: process.env, want, errorMessage: `El pintor elegido (${e0.label}) no pudo generar la ilustración.` }); }
    catch (e) { throw err(e.message || 'No se pudo pintar la ilustración.', e.status || 502, e.code === 'no_refs' ? 'no_refs' : 'paint', { tried: e.tried }); }
    const buf = Buffer.from(out.base64, 'base64'); const kind = kindOf(buf); if (!kind) throw err('El pintor no devolvió una imagen válida.', 502, 'paint');
    const id = crypto.randomBytes(6).toString('hex'); const file = `${ART_DIR}/art-${new Date().toISOString().slice(0, 10)}-${id}.${kind.ext}`;
    await S.writeBuf(file, buf, 'avatar: ilustración de la carta');
    const img = { provider: out.provider, model: out.model || e0.model || null, cost: typeof out.cost_usd === 'number' && isFinite(out.cost_usd) ? out.cost_usd : null };
    const usedRefs = !!(refs.length && out.i2i); await ledger(img, { card: true, art: id, reference: usedRefs });
    const art = { id, file, createdAt: new Date().toISOString(), provider: img.provider, model: img.model, cost: img.cost, from: pl.from, prompt: text, wishes: pl.wishes, used_refs: usedRefs, with_model: pl.model_base.used && refs.length > 1 };
    await C.mutate((c) => { c.arts.unshift(art); c.arts = c.arts.slice(0, ARTS_MAX); return true; }, 'ilustración nueva');
    const notes = [...(out.notes || [])]; if (refs.length && !usedRefs) notes.push('El modelo que pintó no usó la imagen de tu avatar como referencia.');
    return { ok: true, art: publicArt(art), estimate: e0, notes, by: email || undefined };
  } finally { busy = false; }
}
/** Lanza la pintura en segundo plano (tarda de medio minuto a un par de minutos) y devuelve al momento. */
export function start(args = {}) {
  if (args.confirm !== true) throw err('Pintar puede costar dinero: hace falta confirmarlo con el precio delante.', 400, 'confirm');
  if (busy || (job && job.running)) throw err('Ya se está pintando una ilustración: espera a que termine.', 409, 'busy');
  const mine = { running: true, startedAt: Date.now(), at: Date.now(), error: null, code: null, id: null, notes: [] }; job = mine;
  run(args).then((r) => { Object.assign(mine, { running: false, at: Date.now(), id: r.art.id, notes: r.notes || [] }); }, (e) => { Object.assign(mine, { running: false, at: Date.now(), error: String((e && e.message) || e).slice(0, 400), code: (e && e.code) || 'paint' }); });
  return { ok: true, started: true };
}
const publicArt = (a) => ({ id: a.id, url: assetUrl(a.file), createdAt: a.createdAt, provider: a.provider, model: a.model, cost: a.cost, from: a.from, wishes: a.wishes, used_refs: a.used_refs, with_model: a.with_model, prompt: a.prompt });
/** Las ilustraciones guardadas (solo las que siguen en disco), cuál lleva la carta y cómo va la que se esté pintando. */
export async function list() { const c = await C.state(); return { ok: true, use: C.artOf(c) ? c.art : null, items: c.arts.filter((a) => S.exists(a.file)).map(publicArt), busy, job: job ? { ...job } : null, model_base: modelInfo(), max: ARTS_MAX }; }
export const status = list;
/** Qué arte lleva la carta: una ilustración (id) o la pose (id vacío). */
export async function use({ id = '' } = {}) { return C.mutate((c) => { if (id && !C.artOf(c, id)) throw err('Esa ilustración ya no está.', 404, 'no_art'); c.art = id || null; return { ok: true, use: c.art }; }, id ? 'arte: ilustración' : 'arte: la pose'); }
/** Quitar una ilustración: el archivo va a la copia de seguridad (no se borra). */
export async function remove({ id = '' } = {}) {
  return C.mutate((c) => { const a = c.arts.find((x) => x.id === id); if (!a) throw err('Esa ilustración ya no está.', 404, 'no_art');
    if (S.exists(a.file) && !S.retire(a.file)) throw err('No se pudo guardar la copia de seguridad: no se quita.', 500, 'backup');
    c.arts = c.arts.filter((x) => x.id !== id); if (c.art === id) c.art = null; return { ok: true, removed: id, use: c.art }; }, 'ilustración quitada');
}
/** Usar una ilustración como MODELO BASE (la referencia de estilo de las siguientes). `product:true` → también la que viaja con las
    actualizaciones que publique esta instalación (solo si publica). */
export async function setModel({ id = '', product = false } = {}) {
  const c = await C.state(); const a = C.artOf(c, id); if (!a) throw err('Esa ilustración ya no está.', 404, 'no_art');
  const buf = S.diskRead(a.file); const kind = kindOf(buf); if (!kind) throw err('Esa imagen no se puede leer.', 500, 'read');
  const abs = productAbs();
  if (product) {   /* todo lo que puede impedirlo se mira ANTES de escribir nada: si no se puede, tampoco cambia el modelo propio */
    if (!canPublish()) throw err('Esta instalación no publica actualizaciones: el modelo base queda solo para ella.', 409, 'not_publisher');
    if (kind.ext !== 'png') throw err('El modelo base del producto tiene que ser PNG.', 409, 'not_png');
    /* nunca a través de un enlace que salga de la instalación (una instancia que enlaza assets/ a otro árbol escribiría allí) */
    let dir = path.dirname(abs); while (!fs.existsSync(dir)) dir = path.dirname(dir); if (!(fs.realpathSync(dir) + path.sep).startsWith(fs.realpathSync(S.ROOT()) + path.sep)) throw err('La carpeta de recursos de esta instalación es un enlace a otro sitio: el modelo base del producto no se escribe a través de él.', 409, 'linked');
  }
  const old = ownModelRel(); if (old && old !== `${ART_DIR}/model.${kind.ext}`) { if (!S.retire(old)) throw err('No se pudo guardar la copia de seguridad del modelo anterior.', 500, 'backup'); }
  await S.writeBuf(`${ART_DIR}/model.${kind.ext}`, buf, 'avatar: modelo base de la carta');
  let shipped = false;
  if (product) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    try { if (fs.statSync(abs).isFile()) { const dir = path.join(S.ROOT(), '.bytgon-sync', 'backup', 'avatars'); fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(abs, path.join(dir, new Date().toISOString().replace(/[:.]/g, '-') + '__assets__avatar__card__base.png'), fs.constants.COPYFILE_EXCL); } } catch (e) { if (e && e.code !== 'ENOENT') throw err('No se pudo guardar la copia del modelo base anterior.', 500, 'backup'); }
    const tmp = abs + '.tmp-' + process.pid; fs.writeFileSync(tmp, buf); fs.renameSync(tmp, abs); shipped = true;
  }
  return { ok: true, model_base: modelInfo(), shipped };
}
/** Dejar de usar el modelo base propio (vuelve a valer el que trae Bytgon, si lo hay). No toca el del producto. */
export async function clearModel() { const old = ownModelRel(); if (old && !S.retire(old)) throw err('No se pudo guardar la copia de seguridad.', 500, 'backup'); return { ok: true, model_base: modelInfo() }; }
export const _test = { reset() { busy = false; job = null; } };
export default { ART_BUILD, ASPECT, kindOf, canPublish, modelBase, buildArtPrompt, plan, run, start, list, status, use, remove, setModel, clearModel, _test };

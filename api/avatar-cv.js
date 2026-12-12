// /api/avatar-cv.js — v221 · AVATAR LAB 2 (parte 2): el CURRÍCULUM y la CARTA (lado del dueño)
// =====================================================================================================================
// Manejador NUEVO (funciona nada más instalar, sin reiniciar; lo de la v220 —/api/avatar— no se toca). Pide la sesión del dueño
// en CADA petición.
//   GET  ?action=resume[&wait=1]   → el currículum (lo que hay en caché; si está viejo se refresca en un hilo aparte)
//   POST resume_refresh { force }  → vuelve a leer el historial (devuelve al momento; el avance, en `resume`)
//   POST resume_prefs { validate:{id:bool}, hide:{id:bool}, featured:[ids], headline }
//   GET  ?action=card              → la carta del dueño, el enlace (si lo hay), «lo que verá el público» y sus ilustraciones
//   POST card_prefs { pose }       → qué pose lleva la carta
//   POST card_share { enable, show, regenerate }  → crear / cambiar / revocar el enlace de la carta viva
//   — la ilustración de la carta (opcional; lo único que puede costar dinero, y nunca sin el precio delante) —
//   GET  ?action=card_art          → las ilustraciones guardadas, cuál se usa y cómo va la que se esté pintando
//   POST card_art_plan { wishes, use_model }                     → precio, pintor, texto exacto e imágenes que se mandan. No gasta.
//   POST card_art_run  { wishes, use_model, prompt?, confirm:true } → empieza a pintar UNA (devuelve al momento)
//   POST card_art_use { id } · card_art_remove { id }            → qué arte lleva la carta ('' = la pose) · quitar una (va a la copia)
//   POST card_model { id, product } · card_model_clear           → el modelo base (la referencia de estilo de las siguientes)
// La carta pública (sin sesión, por testigo) es /api/carta.
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 120 };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import R, { RESUME_BUILD } from '../lib/av-resume.js';
import C from '../lib/av-card.js';
import A from '../lib/av-card-art.js';
import K from '../lib/av-skills.js';

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-avatar-cv-build', RESUME_BUILD); res.end(JSON.stringify(body)); }
async function readBody(req, limit = 256 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('demasiado grande'), { status: 413 }); chunks.push(c); }
  const txt = Buffer.concat(chunks).toString('utf8'); if (!txt) return {}; try { const j = JSON.parse(txt); return j && typeof j === 'object' ? j : {}; } catch { throw Object.assign(new Error('el cuerpo no es JSON'), { status: 400 }); }
}
const bad = (message, status = 400, code = 'bad') => Object.assign(new Error(message), { status, code });
const catalog = () => ({ areas: K.AREAS, levels: K.LEVELS.slice(1), ranks: K.RANKS.map((r) => r.name), featured_max: 6 });
/* las claves que el panel guarde en el navegador (si las hay) y el proveedor del chat: lo mismo que acepta la evolución */
const passthrough = (body) => ({ ...(body.keys && typeof body.keys === 'object' ? { keys: body.keys } : {}), ...(body.general_provider ? { general_provider: String(body.general_provider) } : {}) });
async function cardAll() { const card = await C.project({}); const link = await C.link(); return { ok: true, card, link, public_preview: await C.project({ pub: true, show: link ? link.show : null }), show_keys: C.SHOW_KEYS, art: await A.list(), pose_art: card.art.kind === 'pose' ? card.art : (await C.project({ art: null })).art }; }

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET o POST' });
  let who; try { who = await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: String((e && e.message) || e) }); }
  const q = req.query || {};
  try {
    if (req.method === 'GET') {
      const action = String(q.action || 'resume');
      if (action === 'resume') { const r = await R.get({ wait: q.wait === '1' }); return json(res, 200, { ...r, build: RESUME_BUILD, prefs: r.available ? await R.prefs() : null, catalog: catalog() }); }
      if (action === 'card') return json(res, 200, await cardAll());
      if (action === 'card_art') return json(res, 200, await A.list());
      return json(res, 400, { ok: false, error: 'acción desconocida' });
    }
    const body = await readBody(req); const action = String(body.action || q.action || '');
    if (action === 'resume_refresh') { if (!R.available()) throw bad('El currículum necesita el historial en disco (servidor u ordenador).', 501, 'no_history'); R.refresh({ force: body.force === true }).catch(() => {}); return json(res, 200, { ok: true, refreshing: true }); }
    if (action === 'resume_prefs') { const prefs = await R.savePrefs({ validate: body.validate, hide: body.hide, featured: body.featured, headline: body.headline }); return json(res, 200, { ok: true, prefs, resume: await R.recompose() }); }
    if (action === 'card_prefs') { await C.savePrefs({ pose: body.pose }); return json(res, 200, await cardAll()); }
    if (action === 'card_share') { const r = await C.share({ enable: body.enable, show: body.show, regenerate: body.regenerate === true }); return json(res, 200, { ...(await cardAll()), revoked: r.revoked }); }
    /* ── la ilustración ── */
    const art = { wishes: typeof body.wishes === 'string' ? body.wishes : '', useModel: body.use_model !== false, body: passthrough(body) };
    if (action === 'card_art_plan') return json(res, 200, await A.plan(art));
    if (action === 'card_art_run') {
      const plan = await A.plan(art);   /* si falta el avatar, la descripción o el pintor, se dice AHORA y no dentro del trabajo */
      if (body.confirm !== true) return json(res, 409, { ok: false, code: 'needs_confirm', error: 'Antes de pintar hay que aceptar el precio.', estimate: plan.estimate });
      if (!plan.estimate) throw bad('No hay ningún pintor listo: conéctalo o elígelo en «Pintor».', 409, 'no_painter');
      if (plan.saved >= plan.max) throw bad(`Ya hay ${plan.max} ilustraciones guardadas: quita alguna antes de pintar otra.`, 409, 'full');
      const r = A.start({ confirm: true, prompt: typeof body.prompt === 'string' ? body.prompt : '', ...art, email: String((who && who.email) || '').toLowerCase() });
      return json(res, 200, { ...r, estimate: plan.estimate });
    }
    if (action === 'card_art_use') { await A.use({ id: String(body.id || '') }); return json(res, 200, await cardAll()); }
    if (action === 'card_art_remove') { await A.remove({ id: String(body.id || '') }); return json(res, 200, await cardAll()); }
    if (action === 'card_model') { const r = await A.setModel({ id: String(body.id || ''), product: body.product === true }); return json(res, 200, { ...(await cardAll()), shipped: r.shipped }); }
    if (action === 'card_model_clear') { await A.clearModel(); return json(res, 200, await cardAll()); }
    return json(res, 400, { ok: false, error: 'acción desconocida' });
  } catch (e) { return json(res, e && e.status ? e.status : 500, { ok: false, code: (e && e.code) || 'error', error: String((e && e.message) || e).slice(0, 400) }); }
}

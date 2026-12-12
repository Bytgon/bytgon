// lib/av-evolve.js — v220 · AVATAR LAB 2: la EVOLUCIÓN (y el nacimiento) con precio antes y vista previa
// =====================================================================================================================
// Antes: un clic generaba tres imágenes de pago y la versión nueva pasaba a ser la actual sin enseñar nada (y las imágenes fijadas
// de la versión anterior dejaban de verse). Ahora, en cuatro pasos y con vuelta atrás:
//   prepare({ years, changes, useRefs })   → los prompts EXACTOS, quién pinta y cuánto costará. No gasta.
//   run({ …, prompts? })                   → pinta la versión CANDIDATA (vN+1). La actual no cambia.
//   regen({ pose, prompt? })               → repinta una sola pose de la candidata.
//   adopt({ keepVideos }) / discard()      → la candidata pasa a ser la actual (suma los años a la ficha) / va a la copia de seguridad.
// Referencias: a cada pose se le mandan las TRES poses actuales (la suya la primera), para que sea el mismo personaje.
// Los prompts salen de LA FICHA (lib/av-profile.js + lib/av-prompt.js): lo que dice el usuario, literal.
// Usa el pintor de siempre (proveedor, modelo, calidad y tope elegidos en «¿quién pinta?»: api/admin-avatar.js + lib/image-gen.js).
// =====================================================================================================================
import P, { MANIFEST_PATH, POSES } from './av-profile.js';
import PR from './av-prompt.js';
import S from './av-store.js';
import M from './av-media.js';
import { IMAGE_PROVIDERS_REG as REG, resolveKey, chooseModel, normId, generateWithFallback } from './image-gen.js';

export const EVOLVE_BUILD = '220.0';
const err = (message, status = 400, code = 'evolve', extra = {}) => Object.assign(new Error(message), { status, code, ...extra });
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const NO_PAINTER = 'No hay ningún pintor listo: conéctalo o elígelo en «Pintor».';
let busy = false;   /* una generación a la vez (cuesta dinero: nada de dobles clics) */
/* el trabajo en curso (o el último), para que la página pregunte cómo va en vez de esperar una petición de minutos */
let job = null;
const mark = (pose, state) => { if (job && job.running) { job.poses[pose] = state; job.at = Date.now(); } };

async function manifest() { const m = (await S.readJson(MANIFEST_PATH, null)) || {}; return { current: null, history: [], updatedAt: null, ...m, history: Array.isArray(m.history) ? m.history : [] }; }
async function saveManifest(m, what) { m.updatedAt = new Date().toISOString(); await S.writeJson(MANIFEST_PATH, m, 'avatar: ' + what); return m; }
export function nextVersion(m) { const nums = (m.history || []).map((h) => parseInt(String(h.version).replace(/\D/g, ''), 10) || 0); return 'v' + ((nums.length ? Math.max(...nums) : 0) + 1); }
const ghx = () => { const g = S.ghCtx(); return { repo: g.repo, branch: g.branch, token: g.token, ghOk: g.ok }; };
async function engine() { return import('../api/admin-avatar.js'); }   /* el pintor de siempre: solo se usan funciones que ya exportaba */
const keysOf = (body) => { const k = { ...((body && body.keys && typeof body.keys === 'object') ? body.keys : {}) }; return k; };
/** Qué poses de la versión actual existen en disco (sirven de referencia). */
function availableRefs(m) { if (!m.current) return []; return POSES.filter((p) => S.exists(`memory/avatars/${m.current}/${p}.png`)); }
function optionsOf(cfg, body) { const io = { ...((cfg && cfg.image_options && typeof cfg.image_options === 'object') ? cfg.image_options : {}), ...((body && body.image_options && typeof body.image_options === 'object') ? body.image_options : {}) }; return { quality: io.quality || undefined, aspect_ratio: io.aspect_ratio || '1:1', resolution: io.resolution || undefined, size: io.size || undefined, transparent: io.background !== 'opaque', stream: false }; }
const posesOf = (list) => { const l = (Array.isArray(list) ? list : POSES).filter((p) => POSES.includes(p)); return l.length ? [...new Set(l)] : POSES.slice(); };

/** Estado: versión actual, candidata (si hay), línea de versiones con sus edades. */
export async function status() {
  let m = await manifest();
  if (m.candidate && (m.candidate.version === m.current || !POSES.some((p) => S.exists(`memory/avatars/${m.candidate.version}/${p}.png`)))) { delete m.candidate; if (S.diskOk()) await saveManifest(m, 'candidata ya resuelta'); }
  const { profile } = await P.read();
  return { ok: true, current: m.current, candidate: m.candidate || null, busy, job: job ? { ...job } : null, age_years: profile.age_estimated ? null : profile.age_years, next: profile.next,
    versions: m.history.map((h) => ({ version: h.version, createdAt: h.createdAt || null, summary: h.summary || '', reason: h.reason || '', years: h.years != null ? h.years : null, age: m.ages && m.ages[h.version] != null ? m.ages[h.version] : null, cost_usd: h.cost_usd != null ? h.cost_usd : null, pinned: !!(m.pinned && m.pinned[h.version] && Object.keys(m.pinned[h.version]).length) })) };
}

/** Paso 1 · qué se va a pedir, quién lo pinta y cuánto costará. No gasta nada. */
export async function prepare({ years, changes, useRefs = true, poses, body = {} } = {}) {
  const [{ profile }, m] = await Promise.all([P.read(), manifest()]);
  const first = !m.current; const avail = availableRefs(m); const list = posesOf(poses);
  const y = first ? 0 : Math.max(0, Math.min(1000, Math.round(Number(years != null && years !== '' ? years : profile.next.years) || 0)));
  const ch = P.tidy(changes != null ? changes : profile.next.changes, 2000);
  const av = await engine(); const cfg = await av.readQuestConfig(ghx()); const want = optionsOf(cfg, body);
  const refs = !first && useRefs !== false && cfg.use_reference !== false;
  if (P.isEmpty(profile) && !(refs && avail.length)) throw err('Antes de pintar hace falta saber cómo es tu avatar: escribe su descripción en «Identidad».', 409, 'needs_description');
  const built = PR.buildAll({ profile, available: refs ? avail : [], useRefs: refs, years: y, changes: ch, transparent: want.transparent, aspect: want.aspect_ratio, poses: list });
  let painter = null, estimate = null, notes = [];
  try { const [routing] = await Promise.all([av.readRoutingSafe(), av.warmImageModels(body)]); const o = await av.avatarOptions(body, cfg, { routing });
    painter = { mode: o.painter, will: o.estimate ? { provider: o.estimate.provider, model: o.estimate.model } : null, chat: o.chat || null, router_ready: !!(o.router && o.router.ready), plan: o.plan || null };
    if (o.estimate) { const per = typeof o.estimate.per_image === 'number' ? o.estimate.per_image : null; estimate = { provider: o.estimate.provider, model: o.estimate.model, per_image: per, images: list.length, total: per != null ? round6(per * list.length) : null, known: per != null, free: !!o.estimate.free, refs: !!o.estimate.refs, budget_usd: cfg.budget_usd || null };
      if (refs && avail.length && !o.estimate.refs) notes.push('El modelo que va a pintar no acepta imágenes de referencia: el resultado no partirá de tu avatar actual. Elige otro en «Pintor».'); }
    else notes.push('No hay ningún pintor listo: conecta uno en «Pintor» (el Bytgon Router sirve para esto).');
    /* el pintor que se usaría, ¿está de verdad conectado? (uno elegido a mano pero sin clave daba «precio no publicado» y fallaba al pintar) */
    if (estimate) { let wu = null; try { wu = av.listProviders(body, cfg, { routing }).will_use; } catch { wu = null; } if (wu && wu.provider === estimate.provider && wu.ready === false) { notes.push('El pintor elegido (' + ((REG[estimate.provider] && REG[estimate.provider].label) || estimate.provider) + ') no está conectado: falta su clave. Conéctalo en Proveedores o elige otro en «Pintor».'); estimate = null; } }
    /* EL USUARIO ELIGIÓ SU PINTOR («Yo elijo»): si ese no está disponible, el motor de siempre lo cambiaba en silencio por el
       siguiente de la lista —hasta por un servicio externo gratuito, al que se mandaría su descripción—. Aquí no: se dice, y decide
       él en «Pintor». (Lo cazó la pasada con una copia de los datos reales: con la configuración de una instalación real y sin clave del Router a mano,
       el presupuesto decía «Pollinations · gratis».) */
    const label = (id) => (REG[id] && REG[id].label) || id;
    const chosen = String(cfg.painter_mode || '') === 'manual' && cfg.image_provider && cfg.image_provider !== 'auto' && !body.provider ? normId(cfg.image_provider) : '';
    if (estimate && chosen && estimate.provider !== chosen) {
      notes = notes.filter((n) => !/no acepta imágenes de referencia/.test(n));
      notes.push('Tu pintor elegido (' + label(chosen) + (cfg.image_model ? ' · ' + cfg.image_model : '') + ') no está conectado. Conéctalo en Proveedores, o elige otro en «Pintor». No se pinta con otro en su lugar.'); estimate = null;
    } else if (estimate && REG[estimate.provider] && REG[estimate.provider].noKey) {
      /* un pintor gratuito sin clave es un servicio EXTERNO: que se sepa antes de aceptar */
      notes.push('Pintará ' + label(estimate.provider) + ', un servicio externo gratuito: tu descripción se enviará a ese servicio' + (refs && avail.length ? ', y no partirá de tus imágenes' : '') + '. Para más calidad y para partir de tus poses, conecta el Bytgon Router en «Pintor».');
    }
  } catch (e) { notes.push('No se ha podido calcular el precio: ' + String((e && e.message) || e).slice(0, 140)); }
  if (!first && refs && !avail.length) notes.push('No encuentro las imágenes de la versión actual: se pintará sin referencia.');
  if (m.pinned && m.current && m.pinned[m.current] && Object.keys(m.pinned[m.current]).length) notes.push('Tu versión actual tiene imágenes fijadas por ti: no se tocan; seguirán en su versión y podrás volver a ella.');
  return { ok: true, first, from: m.current, version: nextVersion(m), poses: list, years: y, changes: ch, use_refs: refs, refs: built.refs, prompts: built.prompts, parts: built.parts, painter, estimate, options: want, notes, has_candidate: !!m.candidate, age_now: profile.age_estimated ? null : profile.age_years, age_after: profile.age_estimated ? null : profile.age_years + y };
}

function candidates(eff, keys, wantI2I) {
  return (eff.chain || []).map((id) => { id = normId(id); const p = REG[id]; if (!p) return null; const k = resolveKey(id, keys, process.env); const mm = chooseModel(id, eff.models && eff.models[id], {}, { i2i: wantI2I && p.i2i });
    const old = (eff.candidates || []).find((c) => c.provider === id);
    return { provider: id, label: p.label, model: mm.model, model_reason: mm.reason, key: k ? k.key : null, ready: !!k, baseUrl: p.baseUrl ? p.baseUrl(process.env) : null, i2i: !!p.i2i, kind: p.kind || id, reason: old ? old.reason : '' }; }).filter(Boolean);
}
async function paint({ prompt, refs, eff, keys, want }) {
  let cands = candidates(eff, keys, refs.length > 0); if (eff.strict) cands = cands.slice(0, 1);
  const urls = refs.map((b) => 'data:image/png;base64,' + b.toString('base64'));
  const out = await generateWithFallback({ candidates: cands, prompt, refBase64: refs.length ? refs[0].toString('base64') : null, refs: urls, transparent: want.transparent !== false, width: 1024, height: 1024, enhance: false, userKeys: keys, env: process.env, want,
    errorMessage: eff.strict ? `El pintor elegido (${eff.primary}) no pudo generar la imagen.` : 'Ningún pintor pudo generar la imagen: revisa «Pintor».' });
  return { buf: Buffer.from(out.base64, 'base64'), mime: out.mime || 'image/png', provider: out.provider, model: out.model || null, cost: typeof out.cost_usd === 'number' && isFinite(out.cost_usd) ? out.cost_usd : null, used_refs: !!(refs.length && out.i2i), tried: out.tried || [], notes: out.notes || [] };
}
async function ledger(img, meta) { try { const L = (await import('./usage-ledger.js')).default; L.record({ provider: img.provider, model: img.model || '', kind: 'image', purpose: 'avatar', cost: img.cost != null ? img.cost : 0, exact: img.cost != null, ...(img.cost != null ? {} : { unknown: true }), units: { images: 1 }, meta }); } catch { /* el libro es opcional */ } }

/** Paso 2 · pinta la versión candidata. `prompts` (opcional) = «usar exactamente estos». */
export async function run({ years, changes, useRefs = true, poses, prompts = null, body = {}, email = '' } = {}) {
  if (busy) throw err('Ya hay una generación en marcha: espera a que termine.', 409, 'busy');
  if (!S.diskOk()) throw err('La evolución con vista previa necesita un servidor u ordenador con disco.', 501, 'no_disk');
  busy = true;
  try {
    const plan = await prepare({ years, changes, useRefs, poses, body }); const m = await manifest(); const version = plan.version; const folder = `memory/avatars/${version}`;
    const av = await engine(); const cfg = await av.readQuestConfig(ghx()); const [routing] = await Promise.all([av.readRoutingSafe(), av.warmImageModels(body)]);
    const eff = av.resolveChain(body, cfg, { routing, wantI2I: plan.use_refs && Object.values(plan.refs).some((r) => r.length), transparent: plan.options.transparent }); const keys = keysOf(body);
    const final = {}; for (const pose of plan.poses) final[pose] = prompts && typeof prompts[pose] === 'string' && prompts[pose].trim() ? P.tidy(prompts[pose], 8000) : plan.prompts[pose];
    /* SOLO PINTA EL PINTOR QUE SE ENSEÑÓ CON SU PRECIO. Si ese no puede, se dice y no se pinta con otro por detrás: el usuario aceptó
       un pintor y un coste, y su descripción y sus imágenes no se mandan a un servicio que no eligió. */
    const e0 = plan.estimate; if (!e0 || !e0.provider) throw err(NO_PAINTER, 409, 'no_painter');
    let chain = { ...eff, chain: [e0.provider], primary: e0.provider, strict: true, models: { ...(eff.models || {}), ...(e0.model ? { [e0.provider]: e0.model } : {}) } };
    const t0 = Date.now(); const done = {}; const notes = [...plan.notes];
    if (job && job.running) { job.version = version; for (const pose of plan.poses) job.poses[pose] = 'pending'; }
    for (const pose of plan.poses) {
      const refs = (plan.refs[pose] || []).map((p) => S.diskRead(`memory/avatars/${m.current}/${p}.png`)).filter(Boolean);
      let img; mark(pose, 'painting');
      try { img = await paint({ prompt: final[pose], refs, eff: chain, keys, want: plan.options }); }
      catch (e) { mark(pose, 'failed'); if (!Object.keys(done).length) throw err(e.message || 'No se pudo pintar.', e.status || 502, e.code === 'no_refs' ? 'no_refs' : 'paint', { tried: e.tried }); notes.push(`«${pose}» no se pudo pintar (${String(e.message || e).slice(0, 120)}): repítela desde la vista previa.`); continue; }
      await S.writeBuf(`${folder}/${pose}.png`, img.buf, `avatar: candidata ${version} · ${pose}`); await ledger(img, { pose, version, candidate: true, reference: img.used_refs });
      done[pose] = { provider: img.provider, model: img.model, cost: img.cost, used_refs: img.used_refs, refs: plan.refs[pose] || [] }; mark(pose, 'done'); for (const n of img.notes) if (!notes.includes(n)) notes.push(n);
      if (refs.length && !img.used_refs) { const n = `El modelo que pintó «${pose}» no usó las imágenes de referencia.`; if (!notes.includes(n)) notes.push(n); }
      /* las demás poses, con el MISMO modelo que hizo la primera: una evolución no mezcla pintores ni modelos (si falla una pose, se
         avisa y se repite esa; antes caía a otro proveedor —hasta a uno gratuito con logotipo— y salían poses de calidades distintas) */
      if (img.model && (chain.models || {})[img.provider] !== img.model) chain = { ...chain, models: { ...chain.models, [img.provider]: img.model } };
    }
    const costs = summarize(done, Date.now() - t0);
    const meta = { version, candidate: true, createdAt: new Date().toISOString(), from: m.current, years: plan.years, changes: plan.changes, use_refs: plan.use_refs, prompts: final, edited: !!prompts, poses: done, costs, options: plan.options, notes, by: email || undefined,
      profile: await snapshot(), summary: (await snapshot()).description.slice(0, 600), reason: plan.changes || (plan.first ? 'nacimiento' : 'evolución') };
    await S.writeJson(`${folder}/prompt.json`, meta, `avatar: candidata ${version} · datos`);
    const m2 = await manifest(); m2.candidate = { version, createdAt: meta.createdAt, from: m.current, years: plan.years, changes: plan.changes, poses: Object.keys(done), costs, notes, first: plan.first }; await saveManifest(m2, `candidata ${version}`);
    return { ok: true, candidate: m2.candidate, urls: urlsOf(version, Object.keys(done)), costs, notes, prompts: final };
  } finally { busy = false; }
}
async function snapshot() { const { profile } = await P.read(); return { name: profile.name, kind: profile.kind, description: profile.description, style: profile.style, traits: profile.traits, palette: profile.palette, poses: profile.poses, age_years: profile.age_years }; }
function summarize(done, ms) { let total = 0, exact = true; const per = {}; for (const [pose, d] of Object.entries(done)) { per[pose] = { usd: d.cost, exact: d.cost != null, provider: d.provider, model: d.model }; if (d.cost != null) total += d.cost; else exact = false; } return { total: round6(total), exact, unknown: !exact, per_pose: per, ms }; }
const urlsOf = (version, poses) => Object.fromEntries(poses.map((p) => [p, '/api/asset?path=' + encodeURIComponent(`memory/avatars/${version}/${p}.png`) + '&m=' + Date.now()]));

/** Repinta UNA pose de la candidata (con las mismas referencias). */
export async function regen({ pose, prompt = '', body = {}, email = '' } = {}) {
  if (!POSES.includes(pose)) throw err('Pose no válida.');
  if (busy) throw err('Ya hay una generación en marcha: espera a que termine.', 409, 'busy');
  busy = true;                                   /* antes de cualquier espera: dos clics seguidos no pintan dos veces */
  try {
    const m = await manifest(); const c = m.candidate; if (!c) throw err('No hay ninguna evolución en vista previa.', 409, 'no_candidate');
    const folder = `memory/avatars/${c.version}`; const meta = (await S.readJson(`${folder}/prompt.json`, null)) || { prompts: {}, poses: {}, notes: [] };
    const av = await engine(); const cfg = await av.readQuestConfig(ghx()); const [routing] = await Promise.all([av.readRoutingSafe(), av.warmImageModels(body)]); const want = meta.options || optionsOf(cfg, body);
    const order = meta.use_refs && c.from ? [pose, ...POSES.filter((x) => x !== pose)] : []; const refs = order.map((p) => S.diskRead(`memory/avatars/${c.from}/${p}.png`)).filter(Boolean);
    let eff = av.resolveChain(body, cfg, { routing, wantI2I: refs.length > 0, transparent: want.transparent !== false });
    const mate = Object.values(meta.poses || {}).find((x) => x && x.provider);          /* el pintor del resto de la candidata, si no se ha pedido otro */
    let pick = mate && !body.provider && !body.model && eff.chain.includes(mate.provider) ? { provider: mate.provider, model: mate.model } : null;
    if (!pick) { const pl = await prepare({ years: c.years, changes: c.changes, useRefs: !!meta.use_refs, poses: [pose], body }); if (pl.estimate && pl.estimate.provider) pick = { provider: pl.estimate.provider, model: pl.estimate.model }; }   /* …o el que ahora se enseñaría con su precio */
    if (!pick) throw err(NO_PAINTER, 409, 'no_painter');
    eff = { ...eff, chain: [pick.provider], primary: pick.provider, strict: true, models: { ...(eff.models || {}), ...(pick.model ? { [pick.provider]: pick.model } : {}) } };   /* uno solo: sin pintores de reserva */
    const text = prompt && String(prompt).trim() ? P.tidy(prompt, 8000) : (meta.prompts && meta.prompts[pose]) || (await prepare({ years: c.years, changes: c.changes, useRefs: !!meta.use_refs, poses: [pose], body })).prompts[pose];
    const img = await paint({ prompt: text, refs, eff, keys: keysOf(body), want });
    await S.writeBuf(`${folder}/${pose}.png`, img.buf, `avatar: candidata ${c.version} · ${pose} (otra vez)`); await ledger(img, { pose, version: c.version, candidate: true, regen: true, reference: img.used_refs });
    meta.prompts = { ...(meta.prompts || {}), [pose]: text }; meta.poses = { ...(meta.poses || {}), [pose]: { provider: img.provider, model: img.model, cost: img.cost, used_refs: img.used_refs, refs: order, regen: ((meta.poses && meta.poses[pose] && meta.poses[pose].regen) || 0) + 1 } };
    const prev = meta.costs || { total: 0, exact: true }; meta.costs = { ...prev, total: round6((prev.total || 0) + (img.cost || 0)), exact: prev.exact !== false && img.cost != null, unknown: prev.unknown || img.cost == null, extra: round6(((prev.extra) || 0) + (img.cost || 0)) };
    await S.writeJson(`${folder}/prompt.json`, meta, `avatar: candidata ${c.version} · datos`);
    const m2 = await manifest(); if (m2.candidate) { m2.candidate.costs = meta.costs; if (!m2.candidate.poses.includes(pose)) m2.candidate.poses.push(pose); await saveManifest(m2, `candidata ${c.version} · ${pose}`); }
    return { ok: true, pose, url: urlsOf(c.version, [pose])[pose], cost: img.cost, costs: meta.costs, used_refs: img.used_refs, by: email || undefined };
  } finally { busy = false; }
}

/** Lanza `run` sin esperar: devuelve al momento y el avance se lee en status().job  ({ running, poses:{ pose: pending|painting|done|failed }, result | error }). */
export function start(args = {}) {
  if (busy) throw err('Ya hay una generación en marcha: espera a que termine.', 409, 'busy');
  job = { id: 'j' + Date.now().toString(36), kind: 'run', running: true, started: Date.now(), at: Date.now(), poses: {}, version: null, result: null, error: null };
  const mine = job;
  run(args).then((r) => { mine.running = false; mine.result = { candidate: r.candidate, costs: r.costs, notes: r.notes }; mine.at = Date.now(); }, (e) => { mine.running = false; mine.error = { message: String((e && e.message) || e).slice(0, 400), code: (e && e.code) || 'error', status: (e && e.status) || 500 }; mine.at = Date.now(); });
  return { ok: true, started: true, job: { ...mine } };
}
/** Paso 3a · la candidata pasa a ser la versión actual. */
export async function adopt({ keepVideos = true, email = '' } = {}) {
  const m = await manifest(); const c = m.candidate; if (!c) throw err('No hay ninguna evolución en vista previa.', 409, 'no_candidate');
  const have = POSES.filter((p) => S.exists(`memory/avatars/${c.version}/${p}.png`)); if (!have.includes('base')) throw err('A la candidata le falta la pose base: repítela antes de adoptarla.', 409, 'incomplete');
  /* una pose que no llegó a pintarse hereda la base (como hacía el motor de siempre), para que nunca quede un hueco */
  for (const p of POSES) if (!have.includes(p)) await S.writeBuf(`memory/avatars/${c.version}/${p}.png`, S.diskRead(`memory/avatars/${c.version}/base.png`), `avatar: ${c.version} · ${p} = base`);
  const meta = (await S.readJson(`memory/avatars/${c.version}/prompt.json`, null)) || {}; const { profile } = await P.read(); const age = profile.age_years + (c.years || 0);
  if (meta.candidate) { meta.candidate = false; meta.adoptedAt = new Date().toISOString(); await S.writeJson(`memory/avatars/${c.version}/prompt.json`, meta, `avatar: ${c.version} adoptada`); }
  m.history = [...m.history.filter((h) => h.version !== c.version), { version: c.version, createdAt: new Date().toISOString(), summary: String(profile.description || '').slice(0, 240), reason: c.changes || (c.first ? 'nacimiento' : 'evolución'), years: c.years || 0,
    providers: Object.fromEntries(Object.entries(meta.poses || {}).map(([k, v]) => [k, v.provider])), models: Object.fromEntries(Object.entries(meta.poses || {}).map(([k, v]) => [k, v.model])), cost_usd: c.costs ? c.costs.total : null, cost_exact: c.costs ? !!c.costs.exact : false, reference_used: Object.values(meta.poses || {}).some((v) => v.used_refs), engine: 'av2' }];
  const prev = m.current; m.current = c.version; if (!profile.age_estimated) m.ages = { ...(m.ages || {}), [c.version]: age };   /* la edad de cada versión solo se anota si el usuario ha dicho la edad */
  delete m.candidate; await saveManifest(m, `versión actual = ${c.version}`);
  let carried = []; if (keepVideos && prev) { try { carried = (await M.carryVideos({ from: prev, to: c.version })).carried || []; } catch { /* los vídeos son opcionales */ } }
  const prof = await P.evolved({ years: c.years || 0, version: c.version });
  return { ok: true, current: c.version, previous: prev, age_years: prof.age_estimated ? null : prof.age_years, years_added: c.years || 0, carried_videos: carried, by: email || undefined };
}
/** Paso 3b · descartar la candidata (sus imágenes van a la copia de seguridad; lo gastado, gastado está). */
export async function discard() {
  const m = await manifest(); const c = m.candidate; if (!c) return { ok: true, discarded: false };
  if (c.version !== m.current) for (const f of S.list(`memory/avatars/${c.version}`)) S.retire(`memory/avatars/${c.version}/${f}`);
  delete m.candidate; await saveManifest(m, `candidata ${c.version} descartada`); return { ok: true, discarded: true, version: c.version, spent: c.costs ? c.costs.total : null };
}
/** Sin pintar nada: crea la primera versión para ponerle IMÁGENES PROPIAS (subidas por el usuario o puestas por el agente).
    Si había fotos del «modo manual» de antes (memory/avatar/manual/), entran como sus poses y quedan fijadas. No gasta nada. */
export async function ensureVersion() {
  const m = await manifest(); if (m.current) return { ok: true, version: m.current, created: false };
  if (busy) throw err('Hay una generación en marcha: espera a que termine.', 409, 'busy');
  if (m.candidate) throw err('Tienes una evolución en vista previa: adóptala o descártala antes de poner imágenes propias.', 409, 'has_candidate');
  const version = nextVersion(m); const pins = {};
  for (const p of POSES) { const src = `memory/avatar/manual/${p}.png`; if (S.exists(src)) { await S.writeBuf(`memory/avatars/${version}/${p}.png`, S.diskRead(src), `avatar: ${version} · ${p} (tu imagen)`); pins[p] = true; } }
  const { profile } = await P.read();
  m.history = [...m.history, { version, createdAt: new Date().toISOString(), summary: String(profile.description || '').slice(0, 240), reason: 'imágenes propias', years: 0, cost_usd: 0, cost_exact: true, engine: 'av2', own: true }];
  m.current = version; m.ages = { ...(m.ages || {}), [version]: profile.age_years || 0 }; if (Object.keys(pins).length) m.pinned = { ...(m.pinned || {}), [version]: pins };
  await saveManifest(m, `versión ${version} con imágenes propias`); return { ok: true, version, created: true, from_manual: Object.keys(pins) };
}
/** Volver a una versión anterior (no borra nada: solo cambia cuál es la actual). */
export async function setCurrent(version) {
  const m = await manifest(); if (!m.history.some((h) => h.version === version)) throw err('Esa versión no existe.', 404, 'not_found'); if (!S.exists(`memory/avatars/${version}/base.png`)) throw err('A esa versión le faltan sus imágenes.', 409, 'incomplete');
  const prev = m.current; m.current = version; await saveManifest(m, `versión actual = ${version}`); return { ok: true, current: version, previous: prev };
}
export default { EVOLVE_BUILD, nextVersion, status, prepare, run, start, regen, adopt, discard, setCurrent, ensureVersion };

// lib/av-agent.js — v220 · AVATAR LAB 2: las herramientas del AGENTE sobre el avatar
// =====================================================================================================================
//   avatar_profile  { action: get | set | propose, patch?, user_said?, why? }      la FICHA (única fuente de cómo es el avatar)
//   avatar_pose     { action: status | set_video | set_image | remove_video | display, pose?, file? | url?, display?, show? }
//   avatar_evolve   { action: status | prepare | run | regen | adopt | discard, years?, changes?, use_refs?, pose?, confirm? }
//   evolve_avatar   (la de antes) → el mismo motor: sin `confirm:true` solo prepara y dice el precio.
//
// Tres reglas que este módulo hace cumplir (no se dejan a la buena voluntad del modelo):
//   1 · LO QUE EL USUARIO DICE QUE ES SU AVATAR MANDA. El agente rellena lo vacío; lo que escribió el usuario no lo pisa (queda como
//       propuesta en su bandeja). Cuando el usuario lo dice en el chat, el agente lo anota con `user_said` = su frase LITERAL, y aquí se
//       comprueba que esa frase está de verdad en el mensaje del usuario de este turno: solo entonces se aplica como suyo.
//   2 · NADA SE PINTA SIN PRECIO ACEPTADO: `run` y `regen` piden `confirm:true`; sin él devuelven el presupuesto y no gastan.
//   3 · UNA EVOLUCIÓN ES UNA VISTA PREVIA hasta que el usuario la adopta (en el laboratorio, o diciéndoselo al agente).
// Las descargas por `url` no pueden salir a la red interna (se comprueba cada salto) y los archivos locales tienen que ser medios
// de dentro de la instalación, fuera de las carpetas con credenciales.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import S from './av-store.js';
import P from './av-profile.js';
import M from './av-media.js';
import E from './av-evolve.js';

export const AGENT_BUILD = '220.0';
const LAB = '/avatar-lab.html';
const QUEST = 'memory/avatar/quest.json';
const err = (message, status = 400, code = 'bad') => Object.assign(new Error(message), { status, code });
const MEDIA_EXT = /\.(png|jpe?g|webp|gif|mp4|m4v|mov|webm|mkv)$/i;
const PROTECTED = /(^|\/)(\.env[^/]*|\.git|\.skills|\.ssh|node_modules)(\/|$)|^data\/(providers|social|agent|gestoria|files\/secret\.key)(\/|$)|accounts\.local\.json$/i;

/* ───────────── «lo dijo el usuario» ───────────── */
const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** ¿Está esa frase (o el propio valor que se quiere guardar) en el mensaje del usuario de ESTE turno? */
export function saidNow(userText, quote, values = []) {
  const u = ' ' + norm(userText) + ' '; if (u.trim().length < 3) return false;
  const hit = (x) => { const n = norm(Array.isArray(x) ? x.join(' ') : x); return n.length >= 6 && u.includes(' ' + n + ' '); };
  return hit(quote) || values.some(hit);
}
const flatValues = (patch) => Object.values(patch || {}).flatMap((v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.values(v) : [v])).filter((v) => typeof v === 'string' || Array.isArray(v));

const sheet = (p) => ({ name: p.name, kind: p.kind, description: p.description, style: p.style, traits: p.traits, palette: p.palette, poses: p.poses, age_years: p.age_estimated ? null : p.age_years, ...(p.age_estimated ? { age_note: 'the user has not said its age' } : {}), next: p.next, locked: p.locked, confirmed: p.confirmed });
const authors = (p) => Object.fromEntries(P.FIELDS.map((f) => [f, P.author(p, f)]).filter((x) => x[1]));
const RULES = 'The sheet is the ONLY source for how the avatar looks; the painter receives it literally. What the user wrote is theirs: you cannot overwrite it (your change is stored as a proposal they accept or discard in Avatar Lab). You may fill EMPTY fields with what you can honestly tell. When the user tells you in this conversation how their avatar is or should change, call action:"set" with user_said = their exact words: it is then applied as theirs. Never invent a generic description.';

/** avatar_profile — leer, rellenar o proponer la ficha. ctx: { conv, userText, unattended } */
export async function toolProfile(args = {}, ctx = {}) {
  const action = String(args.action || (args.patch ? 'set' : 'get')).toLowerCase();
  if (action === 'get') {
    const { profile, exists, imported } = await P.read(); const st = await E.status();
    return { ok: true, profile: sheet(profile), written_by: authors(profile), needs_description: P.isEmpty(profile), ...(imported && !exists && profile.imported ? { imported_from: profile.imported } : {}),
      proposals: profile.proposals.map((x) => ({ id: x.id, field: x.field, value: x.value, by: x.by })), current_version: st.current, candidate: st.candidate ? st.candidate.version : null, open_url: LAB + '#/identidad', rules: RULES };
  }
  if (action === 'set') {
    const patch = args.patch && typeof args.patch === 'object' && !Array.isArray(args.patch) ? { ...args.patch } : null; if (!patch || !Object.keys(patch).length) throw err('Falta `patch` con los campos de la ficha: name, kind, description, style, traits[], palette[], poses{base,thinking,sleeping}, age_years, next{years,changes}.');
    delete patch.locked; delete patch.confirmed;                                             /* eso solo se decide en el laboratorio */
    const quote = P.tidy(args.user_said, 600); const verified = !!quote && !ctx.unattended && saidNow(ctx.userText, quote, flatValues(patch));
    const note = verified ? 'dicho en el chat: «' + quote.slice(0, 220) + '»' : (quote ? 'el agente cita: «' + quote.slice(0, 180) + '»' : P.tidy(args.why, 200));
    const r = await P.save(patch, { by: verified ? 'chat' : 'agent', conv: ctx.conv || '', note });
    const notes = [];
    if (quote && !verified) notes.push('No encuentro esa frase en el mensaje del usuario de este turno, así que lo he tratado como una idea tuya (rellena lo vacío; lo que escribió el usuario queda como propuesta).');
    if (r.proposed.length) notes.push((r.profile.locked ? 'La ficha está bloqueada por el usuario: ' : 'Eso lo escribió el usuario y no lo cambias tú: ') + 'ha quedado como PROPUESTA en su bandeja (' + r.proposed.join(', ') + '). La acepta o la descarta en ' + LAB + '#/identidad.' + (verified || r.profile.locked ? '' : ' Si te lo acaba de pedir él, repite la llamada con user_said y su frase literal.'));
    if (!r.changed.length && !r.proposed.length) notes.push('La ficha ya decía eso: no ha cambiado nada.');
    return { ok: true, applied: r.changed, proposed: r.proposed, as: verified ? 'user_said_in_chat' : 'agent', profile: sheet(r.profile), needs_description: P.isEmpty(r.profile), ...(notes.length ? { notes } : {}), open_url: LAB + '#/identidad' };
  }
  if (action === 'propose') {
    const r = await P.propose({ field: String(args.field || ''), value: args.value, why: P.tidy(args.why, 300), by: 'agent', conv: ctx.conv || '' });
    return { ok: true, proposal: r.proposal ? { id: r.proposal.id, field: r.proposal.field, value: r.proposal.value } : null, note: r.proposal ? 'Queda en la bandeja del usuario (' + LAB + '#/identidad).' : 'La ficha ya dice eso.' };
  }
  throw err('action: get · set · propose');
}

/* ───────────── de dónde sale un archivo ───────────── */
function privateIp(ip) {
  let v = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0]; if (!v) return true;
  const m4 = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m4) v = m4[1];
  if (net.isIPv4(v)) { const [a, b] = v.split('.').map(Number); return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224; }
  if (net.isIPv6(v)) return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || /^ff/.test(v) || /^64:ff9b:/.test(v);
  return true;
}
/** Solo para los bancos de prueba: un host:puerto local que se deja descargar. No se puede fijar desde fuera del proceso (ni por
    variables de entorno ni por argumentos de la herramienta). */
export const _test = { allowHost: '' };
async function assertPublic(u) {
  if (_test.allowHost && u.host === _test.allowHost) return;
  const host = String(u.hostname || '').replace(/^\[|\]$/g, ''); let addrs = [];
  if (net.isIP(host)) addrs = [host]; else { try { addrs = (await dns.lookup(host, { all: true })).map((a) => a.address); } catch { throw err('No se puede resolver esa dirección: ' + host, 400, 'dns'); } }
  if (!addrs.length || addrs.some(privateIp)) throw err('Esa dirección es de la red interna: no se descarga de ahí. Si el archivo está en este equipo, pásalo con `file`.', 403, 'private');
}
function localFile(rel) {
  const root = fs.realpathSync(S.ROOT()); let real;
  try { real = fs.realpathSync(path.resolve(root, String(rel || '').replace(/^[\\/]+/, ''))); } catch { throw err('No encuentro ese archivo: ' + String(rel).slice(0, 160), 404, 'not_found'); }
  if (!real.startsWith(root + path.sep)) throw err('Ese archivo está fuera de la instalación.', 403, 'outside');
  const r = path.relative(root, real).split(path.sep).join('/');
  if (PROTECTED.test(r)) throw err('De esa carpeta no se toman archivos.', 403, 'protected');
  if (!MEDIA_EXT.test(r)) throw err('Sirven imágenes (PNG, JPG, WebP), GIF y vídeos (MP4, MOV, WebM).', 415, 'type');
  if (!fs.statSync(real).isFile()) throw err('Eso no es un archivo.', 400, 'not_file');
  return { abs: real, temp: false, name: path.basename(real) };
}
async function download(url) {
  let u; try { u = new URL(url); } catch { throw err('Dirección no válida.', 400, 'url'); }
  let r = null; const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 120000);
  try {
    for (let hop = 0; ; hop++) {                                                            /* cada salto se vuelve a comprobar: una redirección no puede llevar a la red interna */
      if (!/^https?:$/.test(u.protocol)) throw err('Solo se descarga por http(s).', 400, 'url');
      await assertPublic(u);
      r = await fetch(u, { redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': 'Bytgon/220 (avatar)' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { if (hop >= 4) throw err('Demasiadas redirecciones.', 502, 'download'); u = new URL(r.headers.get('location'), u); try { await r.arrayBuffer(); } catch { /* cuerpo de la redirección */ } continue; }
      break;
    }
    if (!r.ok) throw err('La descarga ha fallado (HTTP ' + r.status + ').', 502, 'download');
    const type = String(r.headers.get('content-type') || '').toLowerCase(); const len = Number(r.headers.get('content-length') || 0); const max = M.LIMITS.videoBytes;
    if (len > max) throw err('El archivo pesa demasiado: el máximo son ' + Math.round(max / 1048576) + ' MB.', 413, 'too_big');
    const fromPath = (u.pathname.match(/\.[a-z0-9]{2,5}$/i) || [''])[0].toLowerCase();
    const ext = fromPath && MEDIA_EXT.test('x' + fromPath) ? fromPath : (/webm/.test(type) ? '.webm' : /quicktime/.test(type) ? '.mov' : /video\//.test(type) ? '.mp4' : /gif/.test(type) ? '.gif' : /png/.test(type) ? '.png' : /webp/.test(type) ? '.webp' : /jpe?g/.test(type) ? '.jpg' : '');
    if (!ext) throw err('Esa dirección no devuelve una imagen ni un vídeo.', 415, 'type');
    const dir = path.join(S.ROOT(), 'data', 'avatar', 'incoming'); fs.mkdirSync(dir, { recursive: true }); const abs = path.join(dir, 'ag-' + crypto.randomBytes(8).toString('hex') + ext);
    const out = fs.createWriteStream(abs, { mode: 0o600 }); let n = 0;
    try { for await (const chunk of r.body) { n += chunk.length; if (n > max) throw err('El archivo pesa demasiado: el máximo son ' + Math.round(max / 1048576) + ' MB.', 413, 'too_big'); if (!out.write(chunk)) await new Promise((res) => out.once('drain', res)); }
      await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res()))); }
    catch (e) { out.destroy(); try { fs.unlinkSync(abs); } catch { /* no llegó a existir */ } throw e && e.status ? e : err('La descarga se ha cortado.', 502, 'download'); }
    if (!n) { try { fs.unlinkSync(abs); } catch { /* ya */ } throw err('La descarga ha llegado vacía.', 502, 'download'); }
    return { abs, temp: true, name: (decodeURIComponent(path.basename(u.pathname)) || 'descarga' + ext).slice(0, 120) };
  } finally { clearTimeout(timer); }
}
/** `file` (ruta dentro de la instalación) o `url` (https://… · o una dirección de la propia casa: /api/asset?path=… , /assets/generated/…). */
async function source(args) {
  const file = String(args.file || args.path || '').trim(); const url = String(args.url || '').trim();
  if (file) return localFile(file);
  if (url.startsWith('/')) { const u = new URL(url, 'http://casa'); const p = u.pathname === '/api/asset' ? u.searchParams.get('path') : decodeURIComponent(u.pathname); return localFile(p || ''); }
  if (/^https?:\/\//i.test(url)) return download(url);
  throw err('Dime de dónde sale: `file` (ruta dentro de Bytgon, p. ej. assets/generated/live/x.mp4) o `url` (https://…).', 400, 'source');
}
const slim = (v) => ({ version: v.version, display: v.display, poses: Object.fromEntries(Object.entries(v.poses).map(([k, p]) => [k, { image: p.image, ...(p.pinned ? { pinned: true } : {}), ...(p.video || p.webm ? { video: p.video || p.webm, seconds: p.dur, transparent: p.alpha || undefined, put_by: p.src } : {}), ...(p.show && p.show !== 'auto' ? { show: p.show } : {}) }])) });

/** avatar_pose — imagen o vídeo de cada pose, y qué se ve. */
export async function toolPose(args = {}, ctx = {}) {
  const action = String(args.action || 'status').toLowerCase();
  if (action === 'status') return { ok: true, ...slim(await M.viewNow()), limits: { video_seconds: M.LIMITS.seconds, video_mb: Math.round(M.LIMITS.videoBytes / 1048576), image_mb: Math.round(M.LIMITS.imageBytes / 1048576) }, display_options: M.DISPLAYS, open_url: LAB + '#/poses' };
  if (action === 'display') { const r = await M.setDisplay({ display: args.display, show: args.show && typeof args.show === 'object' ? args.show : undefined }); return { ok: true, display: r.display, show: r.show, ...slim(await M.viewNow()) }; }
  const pose = String(args.pose || '').toLowerCase(); if (!P.POSES.includes(pose)) throw err('pose: base · thinking · sleeping');
  if (action === 'remove_video') { const cur = (await E.status()).current; if (!cur) throw err('Todavía no hay ninguna versión del avatar.', 409, 'no_version'); const r = await M.removePoseVideo({ version: cur, pose }); return { ok: true, removed: r.removed, ...slim(await M.viewNow()) }; }
  if (action === 'set_video' || action === 'set_image') {
    if (!S.diskOk()) throw err('Poner medios en las poses necesita un servidor u ordenador con disco.', 501, 'no_disk');
    const src = await source(args);
    try {
      let version = (await E.status()).current, created = false; if (!version) { const ev = await E.ensureVersion(); version = ev.version; created = !!ev.created; }
      const r = action === 'set_video' ? await M.setPoseVideo({ version, pose, fromAbs: src.abs, origin: args.generated === true ? 'generated' : 'agent', name: src.name })
        : await M.setPoseImage({ version, pose, fromAbs: src.abs, origin: 'agent', pin: args.pin !== false });
      return { ok: true, version, ...(created ? { created_version: true } : {}), pose, ...(r.media ? { video: { seconds: r.media.dur, transparent: !!r.media.alpha } } : {}), ...(r.filled && r.filled.length ? { also_filled: r.filled } : {}), ...(r.notes && r.notes.length ? { notes: r.notes } : {}), ...slim(await M.viewNow()), open_url: LAB + '#/poses', by: ctx.email || undefined };
    } finally { if (src.temp) { try { fs.unlinkSync(src.abs); } catch { /* ya no está */ } } }
  }
  throw err('action: status · set_video · set_image · remove_video · display');
}

/** Al adoptar desde el agente: el nivel queda «reclamado» (lo mismo que hacía la evolución de antes), para que deje de avisarse. */
export async function claimLevel({ years = 0 } = {}) {
  const q = (await S.readJson(QUEST, null)) || {}; const need = (L) => Math.round(20000 * Math.pow(Math.max(0, L - 1), 1.8)); const tokens = Number(q.tokens_floor) || 0; let level = 1; while (level < 300 && need(level + 1) <= tokens) level++;
  q.level_claimed = Math.max(Number(q.level_claimed) || 1, level); q.hatched = true; q.stats = { ...(q.stats || {}), evolutions: ((q.stats && q.stats.evolutions) || 0) + 1 };
  q.last_evolve = { at: new Date().toISOString(), tokens, level: q.level_claimed, ageDelta: Number(years) || 0 }; q.updatedAt = new Date().toISOString();
  await S.writeJson(QUEST, q, 'avatar: evolución adoptada'); return { level: q.level_claimed };
}
const money = (e) => (e ? { painter: e.provider, model: e.model, images: e.images, per_image_usd: e.per_image, total_usd: e.total, known: !!e.known, free: !!e.free, accepts_references: !!e.refs } : null);

/** avatar_evolve — preparar (precio y prompts, sin gastar) → pintar la vista previa → adoptar o descartar. ctx: { email, conv, userText, unattended, keys, general_provider } */
export async function toolEvolve(args = {}, ctx = {}) {
  const action = String(args.action || 'status').toLowerCase(); const body = { keys: { ...(ctx.keys || {}) }, general_provider: ctx.general_provider || null };
  const ev = { years: args.years, changes: args.changes, useRefs: args.use_refs !== false, poses: Array.isArray(args.poses) ? args.poses : undefined, body };
  if (action === 'status') {
    const st = await E.status(); const { profile } = await P.read(); const c = st.candidate;
    return { ok: true, current: st.current, age_years: profile.age_estimated ? null : profile.age_years, next: profile.next, needs_description: P.isEmpty(profile) && !st.current, versions: st.versions.length,
      painting: st.job && st.job.running ? { version: st.job.version, poses: st.job.poses } : null, last_error: st.job && st.job.error ? st.job.error.message : undefined,
      preview: c ? { version: c.version, poses: c.poses, years: c.years || 0, changes: c.changes || '', spent_usd: c.costs ? c.costs.total : null, images: Object.fromEntries((c.poses || []).map((p) => [p, '/api/asset?path=' + encodeURIComponent(`memory/avatars/${c.version}/${p}.png`)])), next_step: 'The user looks at it in ' + LAB + '#/evolucion and decides: adopt or discard (or tells you).' } : null, open_url: LAB + '#/evolucion' };
  }
  if (action === 'prepare' || (action === 'run' && args.confirm !== true)) {
    /* lo que el usuario ACABA de pedir para la próxima evolución queda en su ficha (solo si de verdad lo ha dicho en este turno) */
    const quote = P.tidy(args.user_said, 600);
    if (quote && !ctx.unattended && (args.years != null || args.changes != null) && saidNow(ctx.userText, quote, [args.changes].filter(Boolean))) { try { await P.save({ next: { ...(args.years != null ? { years: args.years } : {}), ...(args.changes != null ? { changes: args.changes } : {}) } }, { by: 'chat', conv: ctx.conv || '', note: 'dicho en el chat: «' + quote.slice(0, 220) + '»' }); } catch { /* la ficha es opcional aquí */ } }
    const p = await E.prepare(ev); const e = money(p.estimate);
    return { ok: action === 'prepare', ...(action === 'run' ? { needs_confirm: true, error: 'Nothing was painted. Tell the user the price and what will be asked; only after their yes, call again with confirm:true.' } : {}), first: p.first, from: p.from, would_be: p.version, years: p.years, age_after: p.age_after, changes: p.changes, uses_current_images_as_reference: p.use_refs, estimate: e,
      notes: p.notes, has_preview_pending: p.has_candidate || undefined, prompt_for_base_pose: p.prompts.base || Object.values(p.prompts)[0],
      tell_user: e ? (e.free ? 'It is free with the current painter.' : (e.known ? 'It will cost about ' + e.total_usd + ' USD (' + e.images + ' images × ' + e.per_image_usd + ').' : 'The price is not published; the exact cost is known when it finishes.')) + ' The result is a PREVIEW the user accepts or discards.' : 'There is no painter ready: connect one in ' + LAB + '#/pintor.', open_url: LAB + '#/evolucion' };
  }
  if (action === 'run') {
    if (ctx.unattended) throw err('Una evolución cuesta dinero y la aprueba el usuario: no se pinta desde una tarea sin él delante.', 409, 'unattended');
    const ready = await E.prepare(ev); if (!ready.estimate) throw err('No hay ningún pintor listo: el usuario lo conecta o lo elige en ' + LAB + '#/pintor.', 409, 'no_painter');   /* si falta la descripción o no hay pintor se dice AHORA */
    const r = E.start({ ...ev, prompts: args.prompts && typeof args.prompts === 'object' ? args.prompts : null, email: ctx.email || '' });
    return { ok: true, started: true, job: r.job.id, note: 'Painting in the background (1–3 minutes). Check with action:"status". The result is a PREVIEW: the user sees it in ' + LAB + '#/evolucion and decides whether to adopt it.', open_url: LAB + '#/evolucion' };
  }
  if (action === 'regen') {
    const pose = String(args.pose || '').toLowerCase(); if (!P.POSES.includes(pose)) throw err('pose: base · thinking · sleeping');
    if (args.confirm !== true) { const p = await E.prepare({ ...ev, poses: [pose] }); return { ok: false, needs_confirm: true, estimate: money(p.estimate), error: 'Repainting one pose costs one image: tell the user and call again with confirm:true.' }; }
    if (ctx.unattended) throw err('Repintar cuesta dinero y lo aprueba el usuario.', 409, 'unattended');
    const r = await E.regen({ pose, prompt: args.prompt ? String(args.prompt) : '', body, email: ctx.email || '' }); return { ok: true, pose, cost_usd: r.cost, spent_usd: r.costs ? r.costs.total : null, image: r.url };
  }
  if (action === 'adopt') { const before = (await E.status()).candidate; const r = await E.adopt({ keepVideos: args.keep_videos !== false, email: ctx.email || '' }); try { await claimLevel({ years: before ? before.years : 0 }); } catch { /* el nivel es contabilidad aparte */ } return { ok: true, current: r.current, previous: r.previous, age_years: r.age_years, carried_videos: r.carried_videos, ...slim(await M.viewNow()) }; }
  if (action === 'discard') { const r = await E.discard(); return { ok: true, discarded: r.discarded, version: r.version, spent_usd: r.spent }; }
  if (action === 'set_current') { const r = await E.setCurrent(String(args.version || '')); return { ok: true, current: r.current, previous: r.previous }; }
  throw err('action: status · prepare · run · regen · adopt · discard · set_current');
}

/** La herramienta de antes (evolve_avatar): mismo motor. Sin `confirm:true` prepara y dice el precio; nunca pinta con un clic. */
export async function legacyEvolve(args = {}, ctx = {}) {
  const r = await toolEvolve({ action: args.confirm === true ? 'run' : 'prepare', years: args.years != null ? args.years : (args.ageDelta != null ? args.ageDelta : undefined), changes: args.changes, use_refs: args.use_reference, confirm: args.confirm === true }, ctx);
  return { ...r, renamed: 'evolve_avatar is now avatar_evolve (prepare → run with confirm → the user adopts the preview). The look comes from the avatar sheet (avatar_profile), not from update_personality.' };
}
/** Envoltorio común: los errores con mensaje para el modelo, no una excepción a medias. */
export async function call(tool, args, ctx) {
  try { if (tool === 'avatar_profile') return await toolProfile(args, ctx); if (tool === 'avatar_pose') return await toolPose(args, ctx); if (tool === 'avatar_evolve') return await toolEvolve(args, ctx); if (tool === 'evolve_avatar') return await legacyEvolve(args, ctx); return { ok: false, error: 'herramienta desconocida: ' + tool }; }
  catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 500), code: (e && e.code) || 'error', ...(e && e.tried ? { tried: e.tried } : {}) }; }
}
export default { AGENT_BUILD, saidNow, toolProfile, toolPose, toolEvolve, legacyEvolve, claimLevel, call, _test };

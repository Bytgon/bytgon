// lib/rs-publish.js — 🐲 Bytgon · v213 · REDES 2 · publicar en cada red
// =====================================================================
//   publish({ network, caption, title, media_url, media_type, privacy, mode, link, ai_generated }, { base })  →  { ok, network, id, url, note? }
// Reglas comunes:
//   · el archivo se SUBE desde este equipo siempre que la red lo permite (YouTube, Facebook, TikTok, X, LinkedIn, Bluesky, Mastodon,
//     Telegram, Discord): así un archivo del proyecto se publica aunque la instalación no sea accesible desde internet;
//   · Instagram y Threads solo aceptan una dirección https pública: se usa la de esta instalación si es pública; si no, se dice
//     (Instagram «por la página de Facebook» sí admite subir el vídeo desde este equipo: es la única vía que lo permite);
//   · los errores dicen qué ha pasado y qué hacer, sin tokens ni JSON crudo;
//   · nunca se reintenta a ciegas una publicación (una red puede haberla aceptado aunque la respuesta se perdiera);
//   · v212 — una cuenta conectada «con Composio» (acc.broker) publica por él: YouTube, Facebook e Instagram (más abajo, VIA_COMPOSIO).
// Sin probar contra cuentas reales desde el banco (no hay cuentas de prueba): se ejercita contra los simuladores de scripts/rs-sim.mjs.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import store from './rs-store.js';
import { getNetwork, GRAPH } from './rs-networks.js';
import oauth from './rs-oauth.js';
import composio from './rs-composio.js';
import { http, why, fail, resolveMedia, ensureLocal, dropTmp, readChunk, multipart, sleep, svc, sendFile } from './rs-core.js';

const G = 'https://graph.facebook.com/' + GRAPH;
const GV = 'https://graph-video.facebook.com/' + GRAPH;
const IG = 'https://graph.instagram.com/' + GRAPH;
const TH = 'https://graph.threads.com/v1.0';
const cut = (s, n) => { const t = String(s || ''); return [...t].length > n ? [...t].slice(0, n - 1).join('') + '…' : t; };
const bearer = (t) => ({ Authorization: 'Bearer ' + t });
const netFail = (label, r, what) => fail(label + ' no ha aceptado ' + what + ': ' + why(r) + '.', { status: 502, hint: r && r.status === 401 ? 'Puede que la conexión haya caducado o se haya retirado el permiso: conecta ' + label + ' otra vez en el panel.' : '' });
const hasUrl = (t) => /https?:\/\/\S+/i.test(String(t || ''));
const WAIT = () => Math.max(50, Number(process.env.RS_POLL_MS) || 3000);   /* pausa entre consultas de estado (los bancos la acortan) */

/* multipart con el archivo por flujo (vídeos grandes): cabecera + archivo + cierre, con Content-Length exacto */
async function sendMultipartFile(url, { fields = {}, fileField, file, headers = {}, timeoutMs = 30 * 60e3 }) {
  const boundary = '----bytgon' + Math.random().toString(16).slice(2) + Date.now().toString(16);
  let head = ''; for (const [k, v] of Object.entries(fields)) { if (v === undefined || v === null) continue; head += `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${typeof v === 'object' ? JSON.stringify(v) : String(v)}\r\n`; }
  head += `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${path.basename(file.abs).replace(/["\r\n]/g, '')}"\r\nContent-Type: ${file.mime || 'application/octet-stream'}\r\n\r\n`;
  const H = Buffer.from(head), T = Buffer.from(`\r\n--${boundary}--\r\n`);
  async function* gen() { yield H; for await (const c of fs.createReadStream(file.abs)) yield c; yield T; }
  const { Readable } = await import('node:stream'); const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try { const r = await fetch(svc(url), { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary, 'Content-Length': String(H.length + file.size + T.length), ...headers }, body: Readable.from(gen()), duplex: 'half', signal: ctl.signal }); const text = await r.text(); let j = null; try { j = text ? JSON.parse(text) : null; } catch { j = null; } return { ok: r.ok, status: r.status, json: j, text, headers: r.headers }; }
  catch (e) { throw fail(ctl.signal.aborted ? 'La subida del archivo tardó demasiado.' : 'Se cortó la subida del archivo.', { status: 502 }); }
  finally { clearTimeout(t); }
}
/* ffmpeg, si lo hay: reducir una imagen (Bluesky admite 1 MB) o pasarla a JPEG (Instagram) */
function ffmpeg(args, timeoutMs = 60000) { return new Promise((resolve) => { let done = false; let child; const fin = (ok) => { if (!done) { done = true; clearTimeout(tm); resolve(ok); } }; try { child = spawn('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'ignore' }); } catch { return resolve(false); } const tm = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ya */ } fin(false); }, timeoutMs); child.on('error', () => fin(false)); child.on('close', (c) => fin(c === 0)); }); }
async function jpegUnder(abs, maxBytes, outDir) {
  fs.mkdirSync(outDir, { recursive: true }); const out = path.join(outDir, 'img-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 8) + '.jpg');
  for (const [side, q] of [[2048, 3], [1600, 5], [1280, 7], [1024, 10]]) { const ok = await ffmpeg(['-i', abs, '-vf', `scale='min(${side},iw)':-2`, '-frames:v', '1', '-q:v', String(q), out]); if (ok) { try { const s = fs.statSync(out).size; if (s > 0 && s <= maxBytes) return { abs: out, size: s, mime: 'image/jpeg' }; } catch { /* siguiente */ } } }
  try { fs.unlinkSync(out); } catch { /* no se creó */ } return null;
}

/* ═════════ redes de token ═════════ */
async function telegram(p, acc) {
  const api = 'https://api.telegram.org/bot' + acc.bot_token; const chat = acc.chat; const text = String(p.caption || '').trim();
  const link = (j) => { const id = j && j.result && j.result.message_id; return { id: id != null ? String(id) : null, url: acc.chat_username && id != null ? 'https://t.me/' + acc.chat_username + '/' + id : null }; };
  if (!p.media) { if (!text) throw fail('No hay nada que publicar.', { hint: 'Escribe un texto o pasa un archivo.' }); const r = await http(api + '/sendMessage', { method: 'POST', json: { chat_id: chat, text: cut(text, 4096) } }); if (!r.ok || !r.json || !r.json.ok) throw netFail('Telegram', r, 'el mensaje'); return link(r.json); }
  const isVideo = p.media.kind === 'video'; const method = isVideo ? 'sendVideo' : 'sendPhoto'; const field = isVideo ? 'video' : 'photo'; const cap = text.length <= 1024 ? text : '';
  const limit = isVideo ? 50 * 1024 * 1024 : 10 * 1024 * 1024; let r;
  const f = await ensureLocal(p.media, { maxBytes: 2 * 1024 * 1024 * 1024 });
  try {
    if (f.size > limit) { const u = p.media.publicUrl; if (!u) throw fail('El archivo pesa ' + Math.round(f.size / 1048576) + ' MB y los bots de Telegram solo suben hasta ' + Math.round(limit / 1048576) + ' MB.', { hint: 'Redúcelo o publícalo desde una dirección pública.' }); r = await http(api + '/sendMessage', { method: 'POST', json: { chat_id: chat, text: cut((text ? text + '\n\n' : '') + u, 4096) } }); }
    else r = await sendMultipartFile(api + '/' + method, { fields: { chat_id: chat, caption: cap || undefined, supports_streaming: isVideo ? 'true' : undefined }, fileField: field, file: f });
  } finally { dropTmp(f); }
  if (!r.ok || !r.json || !r.json.ok) throw netFail('Telegram', r, isVideo ? 'el vídeo' : 'la imagen');
  if (text && !cap && f.size <= limit) await http(api + '/sendMessage', { method: 'POST', json: { chat_id: chat, text: cut(text, 4096) } }).catch(() => null);
  return link(r.json);
}
async function discord(p, acc) {
  const text = String(p.caption || '').trim(); const url = acc.webhook_url + '?wait=true'; let r; let note;
  const done = (j) => ({ id: j && j.id ? String(j.id) : null, url: j && j.id && acc.guild_id && (j.channel_id || acc.channel_id) ? 'https://discord.com/channels/' + acc.guild_id + '/' + (j.channel_id || acc.channel_id) + '/' + j.id : null, note });
  if (!p.media) { if (!text) throw fail('No hay nada que publicar.'); r = await http(url, { method: 'POST', json: { content: cut(text, 2000) } }); if (!r.ok) throw netFail('Discord', r, 'el mensaje'); return done(r.json); }
  const f = await ensureLocal(p.media, { maxBytes: 600 * 1024 * 1024 });
  try {
    const MAX = 20 * 1024 * 1024;                                              /* límite de Discord por archivo (más con el servidor mejorado) */
    const asLink = async () => { const u = p.media.publicUrl; if (!u) throw fail('El archivo pesa ' + Math.round(f.size / 1048576) + ' MB y Discord admite 20 MB por archivo.', { hint: 'Redúcelo o publícalo desde una dirección pública (se enviará como enlace).' }); note = 'El archivo supera el tamaño que admite Discord: se ha publicado como enlace.'; return http(url, { method: 'POST', json: { content: cut((text ? text + '\n' : '') + u, 2000) } }); };
    if (f.size <= MAX) { r = await sendMultipartFile(url, { fields: { payload_json: { content: cut(text, 2000) } }, fileField: 'files[0]', file: f }); if (r.status === 413 || (r.json && r.json.code === 40005)) r = await asLink(); }
    else r = await asLink();
  } finally { dropTmp(f); }
  if (!r.ok) throw netFail('Discord', r, 'la publicación'); return done(r.json);
}
/* Bluesky: los enlaces y las etiquetas van como «facetas» con posiciones en BYTES de UTF-8 */
export function bskyFacets(text) {
  const out = []; const enc = (s) => Buffer.byteLength(s, 'utf8'); let m;
  const reU = /https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g; while ((m = reU.exec(text))) out.push({ index: { byteStart: enc(text.slice(0, m.index)), byteEnd: enc(text.slice(0, m.index + m[0].length)) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }] });
  const reT = /(^|\s)#([\p{L}\p{N}_]{1,64})/gu; while ((m = reT.exec(text))) { const st = m.index + m[1].length; out.push({ index: { byteStart: enc(text.slice(0, st)), byteEnd: enc(text.slice(0, st + 1 + m[2].length)) }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: m[2] }] }); }
  return out;
}
async function bluesky(p, acc) {
  const s = await oauth.blueskySession(acc); const H = bearer(s.accessJwt); const text = cut(String(p.caption || '').trim(), 300); let embed; let note;
  if (String(p.caption || '').trim() !== text) note = 'El texto se ha recortado a los 300 caracteres de Bluesky.';
  if (p.media) {
    const f = await ensureLocal(p.media, { maxBytes: 300 * 1024 * 1024 }); let small = null;
    try {
      if (p.media.kind === 'image') {
        let img = f; if (f.size > 1000000 || !/^image\/(jpeg|png|webp)$/.test(f.mime)) { small = await jpegUnder(f.abs, 950000, path.join(path.dirname(f.abs), '.bsky')); if (!small) throw fail('La imagen pesa ' + Math.round(f.size / 1024) + ' KB y Bluesky admite 1 MB.', { hint: 'Redúcela (o instala ffmpeg en este equipo para que se reduzca sola).' }); img = small; }
        const up = await sendFile(s.pds + '/xrpc/com.atproto.repo.uploadBlob', { method: 'POST', headers: { ...H, 'Content-Type': img.mime || 'image/jpeg' }, file: img });
        if (!up.ok || !up.json || !up.json.blob) throw netFail('Bluesky', up, 'la imagen');
        embed = { $type: 'app.bsky.embed.images', images: [{ alt: cut(p.alt || p.title || '', 1000), image: up.json.blob }] };
      } else {
        /* vídeo: se sube al servicio de vídeo con un pase de servicio y se espera a que termine de procesarlo */
        const host = new URL(s.pds).host;
        const sa = await http(s.pds + '/xrpc/com.atproto.server.getServiceAuth?' + new URLSearchParams({ aud: 'did:web:' + host, lxm: 'com.atproto.repo.uploadBlob', exp: String(Math.floor(Date.now() / 1000) + 1800) }), { headers: H });
        if (!sa.ok || !sa.json || !sa.json.token) throw netFail('Bluesky', sa, 'la subida del vídeo');
        const up = await sendFile('https://video.bsky.app/xrpc/app.bsky.video.uploadVideo?' + new URLSearchParams({ did: s.did, name: path.basename(f.abs) }), { method: 'POST', headers: { Authorization: 'Bearer ' + sa.json.token, 'Content-Type': 'video/mp4' }, file: f });
        let job = up.json && (up.json.jobStatus || up.json); if (!job || !(job.jobId || job.blob)) throw netFail('Bluesky', up, 'el vídeo');
        for (let i = 0; i < 100 && !job.blob; i++) { if (job.state === 'JOB_STATE_FAILED') throw fail('Bluesky no ha podido procesar el vídeo' + (job.error ? ' (' + String(job.error).slice(0, 120) + ')' : '') + '.'); await sleep(WAIT()); const st = await http('https://video.bsky.app/xrpc/app.bsky.video.getJobStatus?' + new URLSearchParams({ jobId: job.jobId }), { headers: { Authorization: 'Bearer ' + sa.json.token } }); job = (st.json && st.json.jobStatus) || job; }
        if (!job.blob) throw fail('Bluesky sigue procesando el vídeo.', { hint: 'Inténtalo de nuevo en unos minutos.' });
        embed = { $type: 'app.bsky.embed.video', video: job.blob, alt: cut(p.alt || p.title || '', 1000) };
      }
    } finally { dropTmp(f); if (small) { try { fs.rmSync(path.dirname(small.abs), { recursive: true, force: true }); } catch { /* temporal */ } } }
  }
  if (!text && !embed) throw fail('No hay nada que publicar.');
  const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), langs: ['es'] }; const facets = bskyFacets(text); if (facets.length) record.facets = facets; if (embed) record.embed = embed;
  const r = await http(s.pds + '/xrpc/com.atproto.repo.createRecord', { method: 'POST', headers: H, json: { repo: s.did, collection: 'app.bsky.feed.post', record } });
  if (!r.ok || !r.json || !r.json.uri) throw netFail('Bluesky', r, 'la publicación');
  const rkey = String(r.json.uri).split('/').pop();
  return { id: r.json.uri, url: 'https://bsky.app/profile/' + (s.handle || acc.handle) + '/post/' + rkey, note };
}
async function mastodon(p, acc) {
  const base = 'https://' + acc.instance; const H = bearer(acc.access_token); const text = String(p.caption || '').trim(); const ids = [];
  if (p.media) {
    const f = await ensureLocal(p.media, { maxBytes: 500 * 1024 * 1024 });
    try {
      const up = await sendMultipartFile(base + '/api/v2/media', { fields: { description: p.alt || undefined }, fileField: 'file', file: f, headers: H });
      if (!(up.ok || up.status === 202) || !up.json || !up.json.id) throw netFail('Mastodon', up, 'el archivo');
      let ready = up.status !== 202 && !!up.json.url;
      for (let i = 0; i < 60 && !ready; i++) { await sleep(WAIT()); const st = await http(base + '/api/v1/media/' + up.json.id, { headers: H }); if (st.status === 200 && st.json && st.json.url) ready = true; else if (st.status >= 400 && st.status !== 404) throw netFail('Mastodon', st, 'el archivo'); }
      ids.push(String(up.json.id));
    } finally { dropTmp(f); }
  }
  if (!text && !ids.length) throw fail('No hay nada que publicar.');
  const vis = /^(public|unlisted|private|direct)$/.test(String(p.privacy || '')) ? p.privacy : 'public';
  const r = await http(base + '/api/v1/statuses', { method: 'POST', headers: { ...H, 'Idempotency-Key': p.idem || undefined }, json: { status: text, media_ids: ids, visibility: vis } });
  if (!r.ok || !r.json || !r.json.id) throw netFail('Mastodon', r, 'la publicación');
  return { id: String(r.json.id), url: r.json.url || null };
}

/* ═════════ redes con app ═════════ */
async function youtube(p, acc) {
  if (!p.media || p.media.kind !== 'video') throw fail('YouTube solo publica vídeos.', { hint: 'Pásame un archivo de vídeo.' });
  const f = await ensureLocal(p.media, { maxBytes: 20 * 1024 * 1024 * 1024 });
  try {
    const want = /^(public|unlisted|private)$/.test(String(p.privacy || '')) ? p.privacy : 'public';
    const meta = { snippet: { title: cut(p.title || String(p.caption || '').split('\n')[0] || 'Vídeo', 100), description: cut(p.caption || '', 4900), categoryId: '22' }, status: { privacyStatus: want, selfDeclaredMadeForKids: false, ...(p.ai ? { containsSyntheticMedia: true } : {}) } };   /* privacyStatus SIEMPRE explícito: si falta, YouTube publica en público */
    const init = await http('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', { method: 'POST', headers: { ...bearer(acc.access_token), 'X-Upload-Content-Length': String(f.size), 'X-Upload-Content-Type': f.mime.startsWith('video/') ? f.mime : 'video/*' }, json: meta });
    const loc = init.headers && (init.headers.get('location') || init.headers.get('Location'));
    if (!init.ok || !loc) throw ytReject(init, false);
    const up = await sendFile(loc, { method: 'PUT', headers: { 'Content-Type': f.mime.startsWith('video/') ? f.mime : 'video/*' }, file: f });
    if (!up.ok || !up.json || !up.json.id) throw netFail('YouTube', up, 'el vídeo');
    const got = up.json.status && up.json.status.privacyStatus; let note;
    if (want === 'public' && got && got !== 'public') note = 'YouTube lo ha dejado en «' + got + '» y no en público: suele ser un ajuste de tu canal (la privacidad por defecto de las subidas). Puedes cambiarlo en YouTube Studio.';
    return { id: up.json.id, url: 'https://www.youtube.com/watch?v=' + up.json.id, note, privacy: got || want };
  } finally { dropTmp(f); }
}
async function facebook(p, acc) {
  const page = acc.page_id, tok = acc.page_token; if (!page || !tok) throw fail('No hay ninguna página de Facebook elegida.', { hint: 'Conecta Facebook otra vez y marca tu página.' });
  const text = String(p.caption || '').trim(); let r;
  if (!p.media) { if (!text && !p.link) throw fail('No hay nada que publicar.'); r = await http(G + '/' + page + '/feed', { method: 'POST', form: { message: text, ...(p.link ? { link: p.link } : {}), access_token: tok } }); if (!r.ok || !r.json || !r.json.id) throw netFail('Facebook', r, 'la publicación'); return { id: r.json.id, url: 'https://www.facebook.com/' + r.json.id }; }
  if (p.media.kind === 'image') {
    if (p.media.local) { r = await sendMultipartFile(G + '/' + page + '/photos', { fields: { caption: text || undefined, access_token: tok }, fileField: 'source', file: { abs: p.media.local.abs, size: p.media.local.size, mime: p.media.mime } }); }
    else r = await http(G + '/' + page + '/photos', { method: 'POST', form: { url: p.media.url, ...(text ? { caption: text } : {}), access_token: tok } });
    if (!r.ok || !r.json || !(r.json.post_id || r.json.id)) throw netFail('Facebook', r, 'la imagen');
    const id = r.json.post_id || r.json.id; return { id, url: 'https://www.facebook.com/' + id };
  }
  if (p.media.local) r = await sendMultipartFile(GV + '/' + page + '/videos', { fields: { description: text || undefined, title: p.title ? cut(p.title, 250) : undefined, access_token: tok }, fileField: 'source', file: { abs: p.media.local.abs, size: p.media.local.size, mime: p.media.mime } });
  else r = await http(GV + '/' + page + '/videos', { method: 'POST', form: { file_url: p.media.url, ...(text ? { description: text } : {}), ...(p.title ? { title: cut(p.title, 250) } : {}), access_token: tok }, timeoutMs: 10 * 60e3 });
  if (!r.ok || !r.json || !r.json.id) throw netFail('Facebook', r, 'el vídeo');
  return { id: r.json.id, url: 'https://www.facebook.com/' + page + '/videos/' + r.json.id };
}
async function instagram(p, acc, ctx) {
  const viaFb = acc.flow !== 'instagram';                                      /* conexión antigua (por la página de Facebook) o nueva (inicio de sesión de Instagram) */
  const host = viaFb ? G : IG; const id = acc.ig_id; const tok = viaFb ? (acc.page_token || acc.access_token) : acc.access_token;
  if (!id || !tok) throw fail('Instagram no está bien conectado.', { hint: 'Pulsa Conectar otra vez en el panel.' });
  if (!p.media) throw fail('Instagram necesita una imagen o un vídeo.');
  const caption = cut(p.caption || '', 2200); const story = /^(story|stories)/.test(String(p.media_type || ''));
  const needPublic = () => fail('Instagram solo publica archivos que pueda descargar de una dirección pública (https).', { hint: 'Abre este panel por su dirección https pública (o pon BYTGON_PUBLIC_URL) para que el archivo sea accesible, o pásame una URL pública.' + (!viaFb && p.media && p.media.kind === 'video' ? ' Otra salida para vídeos: conectar Instagram «con tu página de Facebook», que sí deja subirlos desde este equipo.' : ''), code: 'needs_public_url' });
  let create;
  if (p.media.kind === 'image') {
    let url = p.media.publicUrl;
    if (p.media.local && !/^image\/jpeg$/.test(p.media.mime) && ctx.base) { const j = await jpegUnder(p.media.local.abs, 8 * 1024 * 1024, path.join(ctx.root, 'assets', 'generated', 'social')); if (j && p.media.publicUrl) url = ctx.base.replace(/\/+$/, '') + '/api/asset?path=' + encodeURIComponent('assets/generated/social/' + path.basename(j.abs)); }
    if (!url) throw needPublic();
    create = await http(host + '/' + id + '/media', { method: 'POST', form: { image_url: url, ...(story ? { media_type: 'STORIES' } : {}), ...(caption && !story ? { caption } : {}), access_token: tok } });
  } else if (p.media.publicUrl) {
    create = await http(host + '/' + id + '/media', { method: 'POST', form: { media_type: story ? 'STORIES' : 'REELS', video_url: p.media.publicUrl, ...(caption && !story ? { caption } : {}), access_token: tok } });
  } else if (p.media.local && viaFb) {
    /* sin dirección pública: subida reanudable (el vídeo sale de este equipo). Meta solo la admite en apps con inicio de sesión de
       Facebook para empresas; con el inicio de sesión de Instagram no existe y hace falta una dirección pública. */
    create = await http(host + '/' + id + '/media', { method: 'POST', form: { media_type: story ? 'STORIES' : 'REELS', upload_type: 'resumable', ...(caption && !story ? { caption } : {}), access_token: tok } });
    if (create.ok && create.json && create.json.id) { const uri = create.json.uri || ('https://rupload.facebook.com/ig-api-upload/' + GRAPH + '/' + create.json.id); const up = await sendFile(uri, { method: 'POST', headers: { Authorization: 'OAuth ' + tok, offset: '0', file_size: String(p.media.local.size) }, file: { abs: p.media.local.abs, size: p.media.local.size, mime: p.media.mime } }); if (!up.ok) throw netFail('Instagram', up, 'la subida del vídeo'); }
  } else throw needPublic();
  if (!create.ok || !create.json || !create.json.id) throw netFail('Instagram', create, 'el archivo');
  const cid = create.json.id;
  for (let i = 0; i < 100; i++) { const st = await http(host + '/' + cid + '?' + new URLSearchParams({ fields: 'status_code,status', access_token: tok })); const code = st.json && st.json.status_code; if (code === 'FINISHED' || code === 'PUBLISHED') break; if (code === 'ERROR' || code === 'EXPIRED') throw fail('Instagram no ha podido procesar el archivo' + (st.json && st.json.status ? ' (' + String(st.json.status).slice(0, 160) + ')' : '') + '.', { hint: 'Revisa el formato: JPEG para imágenes; MP4/MOV (H.264, AAC) para vídeos.' }); if (p.media.kind === 'image' && i >= 1 && !code) break; await sleep(WAIT()); }
  const pub = await http(host + '/' + id + '/media_publish', { method: 'POST', form: { creation_id: cid, access_token: tok } });
  if (!pub.ok || !pub.json || !pub.json.id) throw netFail('Instagram', pub, 'la publicación');
  const pl = await http(host + '/' + pub.json.id + '?' + new URLSearchParams({ fields: 'permalink', access_token: tok })).catch(() => null);
  return { id: pub.json.id, url: (pl && pl.json && pl.json.permalink) || null };
}
async function threads(p, acc) {
  const id = acc.user_id, tok = acc.access_token; const text = cut(String(p.caption || '').trim(), 500); const f = { access_token: tok };
  if (!p.media) { if (!text) throw fail('No hay nada que publicar.'); f.media_type = 'TEXT'; f.text = text; }
  else { if (!p.media.publicUrl) throw fail('Threads solo publica imágenes y vídeos que pueda descargar de una dirección pública (https).', { hint: 'Abre este panel por su dirección https pública, o pásame una URL pública. El texto solo sí se puede publicar.', code: 'needs_public_url' }); f.media_type = p.media.kind === 'video' ? 'VIDEO' : 'IMAGE'; f[p.media.kind === 'video' ? 'video_url' : 'image_url'] = p.media.publicUrl; if (text) f.text = text; }
  const c = await http(TH + '/' + id + '/threads', { method: 'POST', form: f });
  if (!c.ok || !c.json || !c.json.id) throw netFail('Threads', c, 'la publicación');
  if (p.media) for (let i = 0; i < 100; i++) { const st = await http(TH + '/' + c.json.id + '?' + new URLSearchParams({ fields: 'status,error_message', access_token: tok })); const s = st.json && st.json.status; if (s === 'FINISHED' || s === 'PUBLISHED') break; if (s === 'ERROR' || s === 'EXPIRED') throw fail('Threads no ha podido procesar el archivo' + (st.json.error_message ? ' (' + String(st.json.error_message).slice(0, 160) + ')' : '') + '.'); if (p.media.kind === 'image' && i >= 1 && !s) break; await sleep(WAIT()); }
  const pub = await http(TH + '/' + id + '/threads_publish', { method: 'POST', form: { creation_id: c.json.id, access_token: tok } });
  if (!pub.ok || !pub.json || !pub.json.id) throw netFail('Threads', pub, 'la publicación');
  const pl = await http(TH + '/' + pub.json.id + '?' + new URLSearchParams({ fields: 'permalink', access_token: tok })).catch(() => null);
  return { id: pub.json.id, url: (pl && pl.json && pl.json.permalink) || null };
}
/* TikTok: trozos de 10 MB (mínimo 5, máximo 64); el último se queda con el resto. Un archivo de menos de 5 MB va en un solo trozo. */
export function tiktokChunks(size) { const MB = 1024 * 1024; if (size <= 20 * MB) return { chunk: size, count: 1 }; const chunk = 10 * MB; return { chunk, count: Math.floor(size / chunk) }; }
async function tiktok(p, acc, ctx, via) {
  if (!p.media || p.media.kind !== 'video') throw fail('TikTok solo publica vídeos por su API.', { hint: 'Pásame un archivo de vídeo.' });
  const H = bearer(acc.access_token); const api = 'https://open.tiktokapis.com/v2/post/publish';
  /* `via` (v213): quién firma las llamadas. Sin él, el token de la app propia; con Composio, su proxy (el vídeo en sí va siempre directo a TikTok,
     a la dirección de subida que TikTok da ya autorizada). Por Composio se pregunta poco por el estado: su proxy gratuito es corto. */
  const call = via || ((pathname, json) => http(api + pathname, { method: 'POST', headers: H, json }));
  /* Qué puede hacer esta conexión: «video.upload» = dejar el vídeo en la bandeja como borrador; «video.publish» = publicar directo.
     Una app sin auditar por TikTok solo publica directo en PRIVADO y en cuentas privadas, así que el camino normal con app propia es
     la bandeja. Modo: '' (automático: directo si se puede y, si TikTok lo rechaza por no estar auditada, bandeja) | inbox | direct. */
  const sc = String(acc.scopes || ''); const canDirect = sc ? /video\.publish/.test(sc) : true; const canInbox = sc ? /video\.upload/.test(sc) : true;
  const mode = /^(inbox|draft|borrador)$/i.test(String(p.mode || '')) ? 'inbox' : (/^direct/i.test(String(p.mode || '')) ? 'direct' : '');
  if (mode === 'direct' && !canDirect) throw fail('Esta conexión de TikTok no tiene permiso de publicación directa.', { hint: 'Conecta TikTok otra vez marcando «Mi app tiene Direct Post», o envíalo a borradores.' });
  if (!canDirect && !canInbox) throw fail('Esta conexión de TikTok no tiene permisos de vídeo.', { hint: 'Añade el permiso video.upload en la app de TikTok y conecta otra vez.' });
  const f = await ensureLocal(p.media, { maxBytes: 4 * 1024 * 1024 * 1024 });
  try {
    const { chunk, count } = tiktokChunks(f.size); const source_info = { source: 'FILE_UPLOAD', video_size: f.size, chunk_size: chunk, total_chunk_count: count };
    const bad = (r) => { const ec = r.json && r.json.error && r.json.error.code; return !r.ok || (ec && ec !== 'ok') || !(r.json && r.json.data); };
    const codeOf = (r) => String((r.json && r.json.error && r.json.error.code) || '') + ' ' + why(r);
    const start = async (inbox) => {
      if (inbox) return { inbox: true, init: await call('/inbox/video/init/', { source_info }) };
      const ci = await call('/creator_info/query/', {});       /* obligatorio antes de cada publicación directa */
      if (bad(ci)) return { inbox: false, init: ci, at: 'la consulta de la cuenta' };
      const info = ci.json.data || {}; const opts = Array.isArray(info.privacy_level_options) ? info.privacy_level_options : []; const want = String(p.privacy || '').toUpperCase();
      const map = { PUBLIC: 'PUBLIC_TO_EVERYONE', PUBLIC_TO_EVERYONE: 'PUBLIC_TO_EVERYONE', FRIENDS: 'MUTUAL_FOLLOW_FRIENDS', MUTUAL_FOLLOW_FRIENDS: 'MUTUAL_FOLLOW_FRIENDS', FOLLOWERS: 'FOLLOWER_OF_CREATOR', FOLLOWER_OF_CREATOR: 'FOLLOWER_OF_CREATOR', PRIVATE: 'SELF_ONLY', SELF_ONLY: 'SELF_ONLY' };
      let level = map[want] || 'PUBLIC_TO_EVERYONE'; let note;
      if (opts.length && !opts.includes(level)) { const alt = opts.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : opts[0]; if (alt !== level) note = 'Tu cuenta de TikTok no admite «' + level + '»: se ha publicado como «' + alt + '».'; level = alt; }
      const post_info = { title: cut(p.caption || p.title || '', 2200), privacy_level: level, disable_duet: !!info.duet_disabled, disable_comment: !!info.comment_disabled, disable_stitch: !!info.stitch_disabled, ...(p.ai ? { is_aigc: true } : {}) };
      return { inbox: false, note, level, init: await call('/video/init/', { post_info, source_info }) };
    };
    let st = await start(mode === 'inbox' || !canDirect); let fellBack = false;
    if (!st.inbox && bad(st.init) && mode !== 'direct' && canInbox && /unaudited|scope_not_authorized|privacy_level_option_mismatch/i.test(codeOf(st.init))) { st = await start(true); fellBack = true; }
    const init = st.init; const d = init.json && init.json.data;
    if (bad(init) || !d.upload_url) { const w = codeOf(init); throw fail('TikTok no ha aceptado ' + (st.at || 'el vídeo') + ': ' + why(init) + '.', { hint: /unaudited/i.test(w) ? 'La app de TikTok no está auditada: solo puede publicar directo en privado y con tu cuenta de TikTok en privado. Envíalo a borradores (modo «inbox»).' : (/spam_risk|too_many/i.test(w) ? 'TikTok limita los envíos por día (y a 5 borradores pendientes): publica o descarta los que tengas en la app y espera unas horas.' : (/scope/i.test(w) ? 'Faltan permisos: añade video.upload (y video.publish si quieres publicación directa) en la app de TikTok y conecta otra vez.' : (init.status === 401 || /access_token/i.test(w) ? 'La conexión ha caducado: conecta TikTok otra vez en el panel.' : ''))), status: 502 }); }
    for (let i = 0; i < count; i++) { const from = i * chunk; const end = i === count - 1 ? f.size - 1 : from + chunk - 1; const buf = await readChunk(f.abs, from, end - from + 1); const r = await http(d.upload_url, { method: 'PUT', headers: { 'Content-Type': f.mime.startsWith('video/') ? f.mime : 'video/mp4', 'Content-Length': String(buf.length), 'Content-Range': 'bytes ' + from + '-' + end + '/' + f.size }, body: buf, timeoutMs: 10 * 60e3 }); if (!(r.status === 201 || r.status === 206 || r.ok)) throw netFail('TikTok', r, 'la subida del vídeo'); }
    let status = 'PROCESSING_UPLOAD', pid = null;
    for (let i = 0; i < (via ? 5 : 40); i++) { await sleep(WAIT() * (via ? Math.min(8, 2 ** i) : 1)); const q = await call('/status/fetch/', { publish_id: d.publish_id }); const sd = (q.json && q.json.data) || {}; status = sd.status || status; if (status === 'FAILED') throw fail('TikTok no ha podido procesar el vídeo' + (sd.fail_reason ? ' (' + String(sd.fail_reason).slice(0, 120) + ')' : '') + '.', { hint: 'Formatos admitidos: MP4, MOV o WebM (H.264/H.265), de 3 segundos a 10 minutos.' }); if (status === 'PUBLISH_COMPLETE') { const ids = sd.publicaly_available_post_id || sd.publicly_available_post_id || []; pid = ids[0] != null ? String(ids[0]) : null; break; } if (status === 'SEND_TO_USER_INBOX') break; }
    let note = st.note;
    if (st.inbox) note = (fellBack ? 'TikTok no deja publicar directamente con una app sin auditar, así que el vídeo se ha enviado a tu bandeja de TikTok como borrador. ' : 'El vídeo se ha enviado a tu bandeja de TikTok como borrador. ') + (status === 'SEND_TO_USER_INBOX' ? 'Abre la app de TikTok, toca la notificación y pulsa «Publicar».' : 'TikTok lo está procesando: en unos minutos te llegará la notificación a la app para publicarlo.') + (String(p.caption || '').trim() ? ' El texto no viaja con el borrador (TikTok no lo admite por esta vía): cópialo y pégalo en la app al publicar.' : '');
    else if (status !== 'PUBLISH_COMPLETE') note = (note ? note + ' ' : '') + 'TikTok sigue procesando el vídeo: aparecerá en tu perfil en unos minutos.';
    else if (st.level === 'SELF_ONLY' && !/^(PRIVATE|SELF_ONLY)$/i.test(String(p.privacy || ''))) note = (note ? note + ' ' : '') + 'Ha quedado en privado («Solo yo»).';
    return { id: d.publish_id, url: pid && acc.account && acc.account.handle ? 'https://www.tiktok.com/' + acc.account.handle + '/video/' + pid : null, note, status, mode: st.inbox ? 'inbox' : 'direct' };
  } finally { dropTmp(f); }
}
/* LinkedIn pide una versión de API con fecha (AAAAMM) y las retira al año: por defecto, la de hace dos meses */
export function linkedinVersion(d = new Date()) { if (process.env.RS_LINKEDIN_VERSION) return process.env.RS_LINKEDIN_VERSION; const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 2, 1)); return String(x.getUTCFullYear()) + String(x.getUTCMonth() + 1).padStart(2, '0'); }
async function linkedin(p, acc) {
  const H = { ...bearer(acc.access_token), 'LinkedIn-Version': linkedinVersion(), 'X-Restli-Protocol-Version': '2.0.0' }; const api = 'https://api.linkedin.com/rest'; const author = acc.author; const text = cut(String(p.caption || '').trim(), 3000);
  if (!author) throw fail('LinkedIn no está bien conectado.', { hint: 'Pulsa Conectar otra vez.' });
  let content;
  if (p.media) {
    const f = await ensureLocal(p.media, { maxBytes: 5 * 1024 * 1024 * 1024 });
    try {
      if (p.media.kind === 'image') {
        const init = await http(api + '/images?action=initializeUpload', { method: 'POST', headers: H, json: { initializeUploadRequest: { owner: author } } }); const v = init.json && init.json.value;
        if (!init.ok || !v || !v.uploadUrl) throw netFail('LinkedIn', init, 'la imagen');
        const up = await sendFile(v.uploadUrl, { method: 'PUT', headers: { ...bearer(acc.access_token), 'Content-Type': f.mime }, file: f }); if (!(up.ok || up.status === 201)) throw netFail('LinkedIn', up, 'la imagen');
        content = { media: { id: v.image, ...(p.title ? { title: cut(p.title, 200) } : {}) } };
      } else {
        const init = await http(api + '/videos?action=initializeUpload', { method: 'POST', headers: H, json: { initializeUploadRequest: { owner: author, fileSizeBytes: f.size, uploadCaptions: false, uploadThumbnail: false } } }); const v = init.json && init.json.value;
        if (!init.ok || !v || !Array.isArray(v.uploadInstructions)) throw netFail('LinkedIn', init, 'el vídeo');
        const parts = [];
        for (const ins of v.uploadInstructions) { const buf = await readChunk(f.abs, ins.firstByte, ins.lastByte - ins.firstByte + 1); const r = await http(ins.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.length) }, body: buf, timeoutMs: 15 * 60e3 }); const etag = r.headers && (r.headers.get('etag') || r.headers.get('ETag')); if (!r.ok || !etag) throw netFail('LinkedIn', r, 'la subida del vídeo'); parts.push(String(etag).replace(/"/g, '')); }
        const fin = await http(api + '/videos?action=finalizeUpload', { method: 'POST', headers: H, json: { finalizeUploadRequest: { video: v.video, uploadToken: v.uploadToken || '', uploadedPartIds: parts } } }); if (!fin.ok) throw netFail('LinkedIn', fin, 'el vídeo');
        content = { media: { id: v.video, ...(p.title ? { title: cut(p.title, 200) } : {}) } };
      }
    } finally { dropTmp(f); }
  } else if (p.link) content = { article: { source: p.link, title: cut(p.title || p.link, 200) } };
  if (!text && !content) throw fail('No hay nada que publicar.');
  const r = await http(api + '/posts', { method: 'POST', headers: H, json: { author, commentary: text, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, ...(content ? { content } : {}), lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false } });
  const urn = (r.headers && (r.headers.get('x-restli-id') || r.headers.get('x-linkedin-id'))) || (r.json && r.json.id) || null;
  if (!(r.status === 201 || r.ok) || !urn) throw fail('LinkedIn no ha aceptado la publicación: ' + why(r) + '.', { hint: r.status === 401 ? 'La conexión ha caducado: pulsa Conectar otra vez.' : (r.status === 426 ? 'LinkedIn ha retirado esa versión de su API: actualiza Bytgon.' : ''), status: 502 });
  return { id: urn, url: 'https://www.linkedin.com/feed/update/' + urn + '/' };
}
async function xNet(p, acc) {
  const H = bearer(acc.access_token); const api = 'https://api.x.com/2'; const text = String(p.caption || '').trim(); let media_id = null;
  const payFail = (r, what) => fail('X no ha aceptado ' + what + ': ' + why(r) + '.', { hint: r.status === 403 || r.status === 402 || r.status === 429 ? 'X cobra por uso: puede que tu cuenta de desarrollador se haya quedado sin créditos o haya llegado a su límite. Revísalo en console.x.com.' : (r.status === 401 ? 'La conexión ha caducado: pulsa Conectar otra vez.' : ''), status: 502 });
  if (p.media) {
    const f = await ensureLocal(p.media, { maxBytes: 512 * 1024 * 1024 });
    try {
      const cat = p.media.kind === 'video' ? 'tweet_video' : (f.mime === 'image/gif' ? 'tweet_gif' : 'tweet_image');
      const init = await http(api + '/media/upload/initialize', { method: 'POST', headers: H, json: { media_type: f.mime, total_bytes: f.size, media_category: cat } }); const mid = init.json && init.json.data && (init.json.data.id || init.json.data.media_id_string);
      if (!init.ok || !mid) throw payFail(init, 'el archivo');
      const CH = 4 * 1024 * 1024; let seg = 0;
      for (let off = 0; off < f.size; off += CH, seg++) { const buf = await readChunk(f.abs, off, Math.min(CH, f.size - off)); const mp = multipart({ segment_index: seg }, { name: 'media', filename: 'parte', mime: 'application/octet-stream', data: buf }); const r = await http(api + '/media/upload/' + mid + '/append', { method: 'POST', headers: { ...H, 'Content-Type': mp.contentType }, body: mp.body, timeoutMs: 10 * 60e3 }); if (!r.ok) throw payFail(r, 'la subida del archivo'); }
      const fin = await http(api + '/media/upload/' + mid + '/finalize', { method: 'POST', headers: H }); if (!fin.ok) throw payFail(fin, 'el archivo');
      let info = fin.json && fin.json.data && fin.json.data.processing_info;
      for (let i = 0; i < 60 && info && info.state && info.state !== 'succeeded'; i++) { if (info.state === 'failed') throw fail('X no ha podido procesar el archivo' + (info.error && info.error.message ? ' (' + String(info.error.message).slice(0, 120) + ')' : '') + '.'); await sleep(Math.min(WAIT() * 2, Math.max(WAIT(), (Number(info.check_after_secs) || 2) * (WAIT() / 3))) ); const st = await http(api + '/media/upload?' + new URLSearchParams({ command: 'STATUS', media_id: String(mid) }), { headers: H }); info = st.json && st.json.data && st.json.data.processing_info; }
      media_id = String(mid);
    } finally { dropTmp(f); }
  }
  if (!text && !media_id) throw fail('No hay nada que publicar.');
  const r = await http(api + '/tweets', { method: 'POST', headers: H, json: { text, ...(media_id ? { media: { media_ids: [media_id] } } : {}) } });
  const id = r.json && r.json.data && r.json.data.id; if (!r.ok || !id) throw payFail(r, 'la publicación');
  return { id, url: 'https://x.com/' + ((acc.account && acc.account.handle) ? acc.account.handle.replace(/^@/, '') : 'i/web') + '/status/' + id, note: hasUrl(text) ? 'El texto lleva un enlace: X cobra esta publicación a 0,20 $ en vez de 0,015 $ (precios de X a nov-2026).' : undefined };
}

/* ═════════ por Composio (v212) ═════════
   La app aprobada la pone Composio y los tokens los guarda él: aquí no hay ninguno. Dos piezas suyas (lib/rs-composio.js):
     · proxy  — una llamada a la API de la red firmada por Composio (se usa donde se conoce bien la API de la red);
     · tool   — una herramienta suya ya hecha (donde hace falta algo que el proxy no da: el token de página de Facebook, o dejar un
                archivo de este equipo en una dirección temporal para que Instagram lo recoja).
   El archivo: si esta instalación tiene dirección pública, la red lo descarga de aquí; si no (o si no consigue descargarlo), viaja por
   el almacén de Composio. Sin probar con cuentas reales: contra el simulador (scripts/rs-sim.mjs → backend.composio.dev). */
const STAGE_MAX = 1024 * 1024 * 1024;          /* lo más que se intenta pasar por el almacén de Composio (no publican un tope: depende de cada herramienta) */
const hashtags = (t) => [...String(t || '').matchAll(/#([\p{L}\p{N}_]{2,40})/gu)].map((m) => m[1]).slice(0, 15);
/** YouTube ha rechazado abrir la subida: se dice POR QUÉ. Dos motivos se parecen y no son lo mismo:
 *   · quotaExceeded      → se ha gastado el cupo diario del PROYECTO de Google (100 subidas al día). Con Composio el proyecto es el suyo y lo
 *                          comparten todos sus usuarios: puede estar agotado aunque sea la primera subida de este usuario (le pasó a un usuario el
 *                          19-nov-2026). Con el proyecto propio, es solo del usuario.
 *   · uploadLimitExceeded → el CANAL ha llegado a su límite de subidas del día (lo pone YouTube por canal; cambiar de app no lo salta). */
function ytReject(r, viaComposio) {
  const w = why(r); const reason = String((r.json && r.json.error && Array.isArray(r.json.error.errors) && r.json.error.errors[0] && r.json.error.errors[0].reason) || '');
  const reset = 'Se repone a medianoche, hora del Pacífico (sobre las 9:00 en la España peninsular).';
  const lit = reason ? ' (respuesta de YouTube: ' + reason + ')' : '';   /* la razón literal, para poder diagnosticar */
  if (/uploadLimitExceeded/i.test(reason + ' ' + w)) return fail('YouTube dice que tu canal ha llegado a su límite de subidas de hoy' + lit + '.', { hint: 'Es un límite que YouTube pone por canal (más bajo en canales nuevos o sin verificar) y no depende de la app: espera 24 horas.', status: 502, code: 'channel_limit' });
  if (/quotaExceeded|dailyLimitExceeded/i.test(reason) || /quota/i.test(w)) return viaComposio
    ? fail('YouTube ha rechazado la subida porque el cupo diario de la app de Composio está agotado' + lit + '. Ese cupo es de Composio y lo comparten todos sus usuarios: no es un límite tuyo ni de tu canal, y puede pasar aunque sea tu primera subida.', { hint: reset + ' Para no depender de ese cupo, conecta YouTube por la vía «Con tu proyecto de Google» (Redes sociales → YouTube): 100 subidas al día solo para ti.', status: 502, code: 'shared_quota' })
    : fail('YouTube ha rechazado la subida: se ha agotado el cupo diario de tu proyecto de Google (100 subidas al día)' + lit + '.', { hint: reset, status: 502, code: 'quota' });
  if (/rateLimitExceeded/i.test(reason)) return fail('YouTube pide ir más despacio: demasiadas peticiones seguidas' + (viaComposio ? ' desde la app de Composio, que comparten todos sus usuarios' : '') + lit + '.', { hint: 'No es un límite diario: prueba otra vez dentro de unos minutos.' + (viaComposio ? ' Si se repite, conecta YouTube por la vía «Con tu proyecto de Google».' : ''), status: 502, code: viaComposio ? 'shared_rate' : 'rate_limit' });
  return fail('YouTube no ha aceptado la subida: ' + w + '.', { hint: /youtubeSignupRequired/i.test(reason + ' ' + w) ? 'Esa cuenta no tiene canal de YouTube.' : (r.status === 401 ? 'La conexión ha caducado: conecta YouTube otra vez en el panel.' : (/accessNotConfigured|has not been used|is disabled/i.test(reason + ' ' + w) ? 'Falta activar «YouTube Data API v3» en el proyecto de Google.' : '')), status: 502 });
}
/** Ejecuta una herramienta que admite el archivo por dirección o subido: primero la dirección pública; si no hay, o la red no consigue descargarla, por el almacén. */
async function composioMedia(acc, media, toolkit, slug, args, urlKey, fileKey, opts) {
  let first = null;
  if (media.publicUrl) {
    try { return await composio.tool(acc, slug, { ...args, [urlKey]: media.publicUrl }, opts); }
    catch (e) { if (!(e && e.tool) || !media.local || !/fetch|download|retriev|url|uri|9004|2207052|reach|access/i.test(String(e.raw || ''))) throw e; first = e; }
  }
  const f = await ensureLocal(media, { maxBytes: STAGE_MAX });
  try {
    if (f.size > STAGE_MAX) throw first || fail('El archivo pesa ' + Math.round(f.size / 1048576) + ' MB: es demasiado para pasarlo por Composio.', { hint: 'Redúcelo, publícalo desde una dirección https pública o conecta ' + opts.label + ' con tu propia app.' });
    return await composio.tool(acc, slug, { ...args, [fileKey]: await composio.stage(f, toolkit, slug) }, opts);
  } finally { dropTmp(f); }
}
/** ¿Sigue ahí un vídeo recién subido por la herramienta de Composio? → 'ok' | 'gone' | 'unknown' (tres miradas en unos dos minutos) */
async function ytStillThere(acc, id) {
  let last = 'unknown';
  for (let i = 0; i < 3; i++) {
    await sleep(WAIT() * 12); let items = null;
    try { const r = await composio.proxy(acc, { endpoint: 'https://www.googleapis.com/youtube/v3/videos', query: { part: 'status,processingDetails', id } }); if (r.ok && r.json && Array.isArray(r.json.items)) items = r.json.items; } catch { /* sin proxy: por la herramienta */ }
    if (!items) { try { items = composio.digArray(await composio.tool(acc, 'YOUTUBE_GET_VIDEO_DETAILS_BATCH', { id: [id], parts: ['status', 'processingDetails'] }, { label: 'YouTube' }), 'items'); } catch { /* tampoco */ } }
    if (!items) continue;
    if (!items.length) return 'gone';
    const st = items[0].status || {}, pd = items[0].processingDetails || {};
    if (/^(failed|rejected|deleted)$/.test(String(st.uploadStatus)) || pd.processingStatus === 'failed') return 'gone';
    last = 'ok'; if (st.uploadStatus === 'processed' || pd.processingStatus === 'succeeded') return 'ok';
  }
  return last;
}
/* Facebook, reserva: si la herramienta de Composio manda el token de usuario donde Facebook exige el de la página (descrito en su
   repositorio: «User Access Token Is Not Supported», 2069032), se le pide a Facebook el token de ESA página por el proxy y se publica
   directamente con él. El token no se guarda: se usa y se tira. */
const FB_NEEDS_PAGE_TOKEN = /User Access Token Is Not Supported|2069032|requires? (a )?page access token|page access token is required/i;
async function fbDirect(p, acc) {
  if (!/^\d+$/.test(String(acc.page_id))) return null;
  const r = await composio.proxy(acc, { endpoint: '/' + acc.page_id, query: { fields: 'access_token' } });
  const tok = r.ok && r.json && r.json.access_token; if (!tok) return null;
  return PUBLISHERS.facebook(p, { page_id: acc.page_id, page_token: tok });
}
const VIA_COMPOSIO = {
  /* TikTok: el publicador de siempre, con las llamadas firmadas por Composio. Directo si la app que haya detrás está auditada; si TikTok
     contesta que no lo está, a la bandeja como borrador (lo decide el propio publicador). */
  tiktok: (p, acc, ctx) => tiktok(p, acc, ctx, (pathname, json) => composio.proxy(acc, { endpoint: 'https://open.tiktokapis.com/v2/post/publish' + pathname, method: 'POST', body: json })),
  async youtube(p, acc) {
    if (!p.media || p.media.kind !== 'video') throw fail('YouTube solo publica vídeos.', { hint: 'Pásame un archivo de vídeo.' });
    const f = await ensureLocal(p.media, { maxBytes: 20 * 1024 * 1024 * 1024 });
    try {
      const want = /^(public|unlisted|private)$/.test(String(p.privacy || '')) ? p.privacy : 'public';
      const title = cut(p.title || String(p.caption || '').split('\n')[0] || 'Vídeo', 100); const description = cut(p.caption || '', 4900); const mime = f.mime.startsWith('video/') ? f.mime : 'video/*';
      const done = (id, got) => ({ id, url: 'https://www.youtube.com/watch?v=' + id, privacy: got || want, note: want === 'public' && got && got !== 'public' ? 'YouTube lo ha dejado en «' + got + '» y no en público: suele ser un ajuste de tu canal (la privacidad por defecto de las subidas). Puedes cambiarlo en YouTube Studio.' : undefined });
      /* A · la sesión de subida se pide a través de Composio (él pone la autorización) y el archivo va DIRECTO de este equipo a YouTube:
             sin tope de tamaño y con todos los datos del vídeo (privacidad explícita, «no es para niños», «hecho con IA»). */
      let whyNot = '';
      try {
        const init = await composio.proxy(acc, { endpoint: 'https://www.googleapis.com/upload/youtube/v3/videos', method: 'POST', query: { uploadType: 'resumable', part: 'snippet,status' }, headers: { 'X-Upload-Content-Length': String(f.size), 'X-Upload-Content-Type': mime },
          body: { snippet: { title, description, categoryId: '22' }, status: { privacyStatus: want, selfDeclaredMadeForKids: false, ...(p.ai ? { containsSyntheticMedia: true } : {}) } } });
        let loc = init.headers.get('location'); if (loc && !/^https:\/\/([a-z0-9-]+\.)*googleapis\.com\//i.test(loc)) loc = null;   /* el vídeo solo se envía a Google */
        if (init.ok && loc) {
          const up = await sendFile(loc, { method: 'PUT', headers: { 'Content-Type': mime }, file: f });
          if (up.ok && up.json && up.json.id) return done(up.json.id, up.json.status && up.json.status.privacyStatus);
          if (up.status !== 401 && up.status !== 403) throw netFail('YouTube', up, 'el vídeo');
          whyNot = 'YouTube pide la autorización también al enviar el archivo';
        } else if (!init.ok && init.status !== 404 && init.status !== 405) {
          throw ytReject(init, true);
        } else whyNot = init.ok ? 'Composio no ha devuelto la dirección de subida' : 'la ruta de subida no está disponible por el proxy (HTTP ' + init.status + ')';
      } catch (e) { if (!(e && e.composio) || e.ambiguous) throw e; whyNot = String(e.message || e); }
      /* B · reserva: la herramienta de Composio (el archivo pasa por su almacén), solo si A no ha llegado a enviar nada. De esta herramienta
             hay un fallo descrito en su repositorio (decía «subido» y YouTube descartaba el vídeo al minuto): por eso se COMPRUEBA después. */
      if (f.size > STAGE_MAX) throw fail('No se ha podido subir el vídeo directamente a YouTube (' + whyNot + ') y pesa ' + Math.round(f.size / 1048576) + ' MB: es demasiado para pasarlo por Composio.', { hint: 'Redúcelo, o conecta YouTube con tu propia app de Google, que sube el archivo directo y sin tope.', status: 502 });
      const d = await composio.tool(acc, 'YOUTUBE_UPLOAD_VIDEO', { title, description: description || title, tags: hashtags(p.caption), categoryId: '22', privacyStatus: want, videoFilePath: await composio.stage(f, 'youtube', 'YOUTUBE_UPLOAD_VIDEO') }, { label: 'YouTube', timeoutMs: 25 * 60e3 });
      const id = composio.dig(d, ['id', 'videoId', 'video_id']);
      if (!id) return { id: null, url: (acc.account && acc.account.url) || null, note: 'Composio dice que el vídeo se ha subido, pero no ha devuelto su dirección: míralo en YouTube Studio.' };
      const seen = await ytStillThere(acc, id);
      if (seen === 'gone') throw fail('Composio dio el vídeo por subido, pero YouTube lo ha descartado al procesarlo (es un fallo conocido de la herramienta de subida de Composio).', { hint: 'Conecta YouTube con tu propia app de Google (sube el archivo directo), o inténtalo más tarde.', status: 502 });
      const o = done(id, composio.dig(d, ['privacyStatus'])); o.note = [o.note, seen === 'ok' ? '' : 'Se ha subido por la herramienta de Composio y no he podido comprobar que YouTube lo haya procesado: míralo en YouTube Studio dentro de un par de minutos.'].filter(Boolean).join(' ') || undefined; return o;
    } finally { dropTmp(f); }
  },
  async facebook(p, acc) {
    const page = acc.page_id; if (!page) throw fail('No hay ninguna página de Facebook elegida.', { hint: 'Abre Facebook en Redes sociales y elige la página.' });
    const text = String(p.caption || '').trim(); const L = { label: 'Facebook', timeoutMs: 25 * 60e3 };
    if (!p.media && !text && !p.link) throw fail('No hay nada que publicar.');
    try {
      if (!p.media) { const d = await composio.tool(acc, 'FACEBOOK_CREATE_POST', { page_id: page, message: text || p.link, ...(p.link ? { link: p.link } : {}) }, L); const id = composio.dig(d, ['post_id', 'id']); return { id, url: 'https://www.facebook.com/' + (id || page) }; }
      if (p.media.kind === 'image') { const d = await composioMedia(acc, p.media, 'facebook', 'FACEBOOK_CREATE_PHOTO_POST', { page_id: page, ...(text ? { message: text } : {}) }, 'url', 'photo', L); const id = composio.dig(d, ['post_id', 'id']); return { id, url: 'https://www.facebook.com/' + (id || page) }; }
      const d = await composioMedia(acc, p.media, 'facebook', 'FACEBOOK_CREATE_VIDEO_POST', { page_id: page, ...(text ? { description: text } : {}), ...(p.title ? { title: cut(p.title, 250) } : {}) }, 'file_url', 'video', L);
      const id = composio.dig(d, ['id', 'video_id', 'post_id']); return { id, url: id ? 'https://www.facebook.com/' + page + '/videos/' + id : 'https://www.facebook.com/' + page };
    } catch (e) {
      if (!(e && e.tool && FB_NEEDS_PAGE_TOKEN.test(String(e.raw || '')))) throw e;
      const out = await fbDirect(p, acc).catch(() => null); if (!out) throw e; return out;
    }
  },
  async instagram(p, acc, ctx) {
    const ig = acc.ig_id; if (!ig) throw fail('Instagram no está bien conectado.', { hint: 'Pulsa «Conectar otra cuenta» en el panel.' });
    if (!p.media) throw fail('Instagram necesita una imagen o un vídeo.');
    const L = { label: 'Instagram', timeoutMs: 25 * 60e3 }; const isVideo = p.media.kind === 'video'; const story = /^(story|stories)/.test(String(p.media_type || '')); const caption = cut(p.caption || '', 2200);
    let media = p.media;                                                          /* Instagram solo admite JPEG: lo demás se convierte aquí si hay ffmpeg */
    if (!isVideo && media.local && !/^image\/jpeg$/.test(media.mime)) { const j = await jpegUnder(media.local.abs, 8 * 1024 * 1024, path.join(ctx.root, 'assets', 'generated', 'social')); if (j) { const rel = 'assets/generated/social/' + path.basename(j.abs); media = { ...media, mime: 'image/jpeg', name: path.basename(j.abs), local: { abs: j.abs, size: j.size, rel }, publicUrl: media.publicUrl && ctx.base ? ctx.base.replace(/\/+$/, '') + '/api/asset?path=' + encodeURIComponent(rel) : undefined }; } }
    /* el «#»: la descripción de la herramienta habla de escribirlo como %23 (es una nota copiada de la documentación de Meta para quien arma la
       dirección a mano). Se manda tal cual; después de publicar se LEE el pie publicado y, si Instagram lo ha recortado, se cambia de modo. */
    const encode = store.setting('composio_ig_hash') === 'encode';
    /* el identificador de la cuenta: Instagram da dos (el de la cuenta profesional y el propio de la app) y la herramienta acepta también «me».
       Se prueba el guardado; si Instagram dice que ese objeto no existe, el otro y después «me», y se recuerda el que vale. Crear el borrador
       no publica nada, así que repetirlo es inocuo. */
    const ids = [...new Set([ig, acc.ig_alt, 'me'].filter(Boolean))]; let c = null; let igUse = ig;
    for (let i = 0; i < ids.length; i++) {
      try { c = await composioMedia(acc, media, 'instagram', 'INSTAGRAM_POST_IG_USER_MEDIA', { ig_user_id: ids[i], ...(isVideo ? { media_type: story ? 'STORIES' : 'REELS' } : (story ? { media_type: 'STORIES' } : {})), ...(caption && !story ? { caption: encode ? caption.replace(/#/g, '%23') : caption } : {}) }, isVideo ? 'video_url' : 'image_url', isVideo ? 'video_file' : 'image_file', L); igUse = ids[i]; break; }
      catch (e) { if (!(e && e.tool) || i === ids.length - 1 || !/does not exist|Unsupported (post|get) request|cannot be loaded|nonexisting field|Invalid (user|ig).{0,12}id/i.test(String(e.raw || ''))) throw e; }
    }
    if (igUse !== ig && igUse !== 'me') { try { store.patchAccount('instagram', { ig_id: igUse, ig_alt: ig }); } catch { /* la próxima vez se vuelve a probar */ } }
    const cid = composio.dig(c, ['id', 'creation_id', 'container_id']);
    if (!cid) throw fail('Composio no ha devuelto el borrador de Instagram.', { hint: 'Vuelve a intentarlo.', status: 502 });
    /* la espera a que Instagram termine de procesarlo la hace la herramienta de publicar (una sola llamada); si se le acaba el margen sin
       haber publicado, se le vuelve a pedir: publicar un borrador que no está listo no publica nada */
    let pub = null;
    for (let i = 0; ; i++) {
      try { pub = await composio.tool(acc, 'INSTAGRAM_POST_IG_USER_MEDIA_PUBLISH', { ig_user_id: igUse, creation_id: cid, max_wait_seconds: isVideo ? 150 : 60 }, L); break; }
      catch (e) { if (!(e && e.tool) || i >= 2 || !/not (yet )?(ready|finished|available)|IN_PROGRESS|timed? ?out|9007|still processing/i.test(String(e.raw || ''))) { if (e && e.tool && /ERROR|EXPIRED|2207026|format/i.test(String(e.raw || ''))) e.message += ' Revisa el formato: JPEG para imágenes; MP4/MOV (H.264, AAC) para vídeos.'; throw e; } await sleep(WAIT() * 3); }
    }
    const mid = composio.dig(pub, ['id', 'media_id']); let note;
    const info = mid && /^[A-Za-z0-9_]+$/.test(mid) ? await composio.proxy(acc, { endpoint: '/' + mid, query: { fields: 'permalink,caption' } }).catch(() => null) : null; const got = info && info.ok && info.json ? info.json : {};
    if (caption.includes('#') && !story && typeof got.caption === 'string') {
      if (!encode && !got.caption.includes('#')) { store.setSetting('composio_ig_hash', 'encode'); note = 'Instagram ha publicado el pie sin las etiquetas (#): es una rareza de la herramienta de Composio. Ya queda corregido para la próxima publicación; en esta puedes editar el pie desde Instagram.'; }
      else if (encode && got.caption.includes('%23')) { store.setSetting('composio_ig_hash', 'raw'); note = 'Las etiquetas han salido escritas como «%23»: ya queda corregido para la próxima publicación; en esta puedes editar el pie desde Instagram.'; }
    }
    return { id: mid, url: got.permalink || (acc.account && acc.account.url) || null, note };
  },
};

const PUBLISHERS = { telegram, discord, bluesky, mastodon, youtube, facebook, instagram, threads, tiktok, linkedin, x: xNet };

/** Publica en UNA red. Devuelve { ok:true, network, id, url, note? } o lanza un error legible (e.userFacing). */
export async function publish(input = {}, ctx = {}) {
  const n = getNetwork(input.network); const acc = await oauth.fresh(n.id);
  const root = path.resolve(process.env.BYTGON_PROJECT_ROOT || process.cwd()); const base = ctx.base || '';
  const media_type = String(input.media_type || '').toLowerCase();
  const media = input.media_url && media_type !== 'text' ? resolveMedia(input.media_url, { media_type, base }) : null;
  if (media && media.kind === 'image' && !n.can.image) throw fail(n.label + ' no publica imágenes sueltas por su API.', { hint: 'Pásame un vídeo.' });
  if (media && media.kind === 'video' && !n.can.video) throw fail(n.label + ' no publica vídeos por esta vía.');
  if (!media && !n.can.text) throw fail(n.label + ' necesita ' + (n.can.image ? 'una imagen o un vídeo' : 'un vídeo') + '.', { hint: 'Pásame el archivo que quieres publicar.' });
  const p = { caption: input.caption != null ? String(input.caption) : (input.text != null ? String(input.text) : ''), title: input.title ? String(input.title) : '', privacy: input.privacy || '', mode: input.mode || '', link: input.link || '', alt: input.alt || '', media, media_type, idem: input.idempotency_key || '', ai: input.ai_generated === true || input.ai_generated === 'true' };
  const t0 = Date.now();
  try {
    const fn = acc.broker === 'composio' ? VIA_COMPOSIO[n.id] : PUBLISHERS[n.id];
    if (!fn) throw fail(n.label + ' está conectado por una vía que esta versión no sabe usar para publicar.', { hint: 'Conéctalo otra vez en el panel.' });
    const out = await fn(p, acc, { base, root });
    store.logPublish({ network: n.id, ok: true, id: out.id || null, url: out.url || null, kind: media ? media.kind : 'text', ms: Date.now() - t0, by: ctx.by || null, ...(acc.broker ? { via: acc.broker } : {}) });
    return { ok: true, network: n.id, label: n.label, id: out.id || null, url: out.url || null, ...(acc.broker ? { via: acc.broker } : {}), ...(out.note ? { note: out.note } : {}), ...(out.status ? { status: out.status } : {}), ...(out.mode ? { mode: out.mode } : {}), ...(out.privacy ? { privacy: out.privacy } : {}) };
  } catch (e) {
    store.logPublish({ network: n.id, ok: false, error: String(e && e.message || e).slice(0, 300), kind: media ? media.kind : 'text', ms: Date.now() - t0, by: ctx.by || null, ...(acc.broker ? { via: acc.broker } : {}) });
    throw e;
  }
}
export default { publish, bskyFacets, tiktokChunks, linkedinVersion };

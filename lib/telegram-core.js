// lib/telegram-core.js — v61 FRONTERA · Núcleo del Puente Telegram
// =====================================================================
// Motor compartido entre api/telegram-bridge.js (webhook) y la tool
// telegram_notify de api/admin-ai.js. Autocontenido: API de Telegram,
// estado en el repo (memory/telegram/*), historial por chat, Whisper
// para notas de voz y helpers GitHub mínimos (contents API).
//
// SEGURIDAD: solo chats EMPAREJADOS (código TELEGRAM_PAIR_CODE o ids en
// TELEGRAM_CHAT_IDS) hablan con el agente. El webhook se valida con un
// secret_token derivado (sha256 del bot token + CRON_SECRET). El bot
// token JAMÁS se escribe en el repo ni viaja en URLs hacia los LLM
// (las fotos se convierten a data: URLs).
// =====================================================================

import { createHash } from 'node:crypto';

export const TG_STATE_PATH = 'memory/telegram/paired.json';
export const TG_CHAT_DIR = 'memory/telegram';
const TG_HISTORY_MAX = 28;          // mensajes conservados por chat
const TG_MSG_CAP = 6000;            // caracteres por mensaje guardado
const TG_SPLIT = 3900;              // límite práctico de sendMessage (4096)

/* ---------------- API de Telegram ---------------- */

function apiBase(botToken) { return `https://api.telegram.org/bot${botToken}`; }

export async function tgCall(botToken, method, payload = {}, { timeoutMs = 25000 } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(`${apiBase(botToken)}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ac.signal,
    });
    const data = await r.json().catch(() => ({}));
    if (!data.ok) return { ok: false, error: data.description || `HTTP ${r.status}`, status: r.status };
    return { ok: true, result: data.result };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally { clearTimeout(t); }
}

/* Envía texto troceado en bloques ≤ TG_SPLIT respetando saltos de línea.
 * markdown:true intenta parse_mode Markdown y cae a texto plano si Telegram
 * rechaza el formato (el clásico 400 can't parse entities). */
export async function tgSendText(botToken, chatId, text, { markdown = false } = {}) {
  const full = String(text ?? '').trim() || '(sin texto)';
  const parts = [];
  let rest = full;
  while (rest.length > TG_SPLIT) {
    let cut = rest.lastIndexOf('\n', TG_SPLIT);
    if (cut < TG_SPLIT * 0.5) cut = TG_SPLIT;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) parts.push(rest);
  let last = { ok: false, error: 'nothing sent' };
  for (const p of parts) {
    if (markdown) {
      last = await tgCall(botToken, 'sendMessage', { chat_id: chatId, text: p, parse_mode: 'Markdown', disable_web_page_preview: true });
      if (last.ok) continue;
    }
    last = await tgCall(botToken, 'sendMessage', { chat_id: chatId, text: p, disable_web_page_preview: true });
  }
  return last;
}

export function tgTypingLoop(botToken, chatId) {
  const tick = () => { tgCall(botToken, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {}); };
  tick();
  const iv = setInterval(tick, 4500);
  return () => clearInterval(iv);
}

export async function tgSendPhotoUrl(botToken, chatId, url, caption = '') {
  return tgCall(botToken, 'sendPhoto', { chat_id: chatId, photo: url, caption: String(caption).slice(0, 900) });
}

/* Descarga un archivo de Telegram (voz, foto, documento) → Buffer. */
export async function tgDownloadFile(botToken, fileId, { maxBytes = 20 * 1024 * 1024 } = {}) {
  const info = await tgCall(botToken, 'getFile', { file_id: fileId });
  if (!info.ok) return { ok: false, error: 'getFile: ' + info.error };
  const filePath = info.result?.file_path;
  if (!filePath) return { ok: false, error: 'getFile sin file_path' };
  const r = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`);
  if (!r.ok) return { ok: false, error: `descarga HTTP ${r.status}` };
  const ab = await r.arrayBuffer();
  if (ab.byteLength > maxBytes) return { ok: false, error: `archivo demasiado grande (${ab.byteLength}b)` };
  return { ok: true, buf: Buffer.from(ab), file_path: filePath, size: ab.byteLength };
}

/* secret_token del webhook: derivado y sin estado (no se guarda en ningún sitio). */
export function tgWebhookSecret(botToken, cronSecret) {
  return createHash('sha256').update(`bytgon-tg|${botToken}|${cronSecret || ''}`).digest('hex').slice(0, 40);
}

/* ---------------- GitHub contents API (mínimo y autocontenido) ---------------- */

function ghHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'bytgon-telegram/61',
    'Content-Type': 'application/json',
  };
}

async function ghGetRaw(cfg, path) {
  const { repo, branch, ghToken } = cfg;
  const url = `https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`;
  const r = await fetch(url, { headers: ghHeaders(ghToken) });
  if (r.status === 404) return { ok: false, notFound: true };
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) return { ok: false, error: data?.message || `HTTP ${r.status}` };
  const content = Buffer.from(String(data.content || '').replace(/\n/g, ''), 'base64').toString('utf8');
  return { ok: true, content, sha: data.sha };
}

export async function tgGhReadJson(cfg, path, def) {
  const r = await ghGetRaw(cfg, path);
  if (!r.ok) return { value: def, sha: null };
  try { return { value: JSON.parse(r.content), sha: r.sha }; } catch { return { value: def, sha: r.sha }; }
}

export async function tgGhWriteJson(cfg, path, obj, message) {
  const { repo, branch, ghToken } = cfg;
  const body = {
    message: String(message || `telegram: update ${path}`).slice(0, 180),
    content: Buffer.from(JSON.stringify(obj, null, 2)).toString('base64'),
    branch,
  };
  const url = `https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await ghGetRaw(cfg, path);
    if (cur.ok && cur.sha) body.sha = cur.sha; else delete body.sha;
    const r = await fetch(url, { method: 'PUT', headers: ghHeaders(ghToken), body: JSON.stringify(body) });
    if (r.ok) return { ok: true };
    if (r.status !== 409 && r.status !== 422) {
      const data = await r.json().catch(() => ({}));
      return { ok: false, error: data?.message || `HTTP ${r.status}` };
    }
    // 409/422: sha desfasado → reintenta una vez con sha fresco
  }
  return { ok: false, error: 'conflicto de sha persistente' };
}

/* ---------------- Estado: emparejados + dedup ---------------- */

export async function tgReadState(cfg) {
  const { value } = await tgGhReadJson(cfg, TG_STATE_PATH, null);
  return value && typeof value === 'object'
    ? { chats: Array.isArray(value.chats) ? value.chats : [], last_update_id: value.last_update_id || 0 }
    : { chats: [], last_update_id: 0 };
}

export async function tgSaveState(cfg, state) {
  return tgGhWriteJson(cfg, TG_STATE_PATH, state, 'telegram: estado (emparejados/dedup)');
}

export function tgEnvChatIds() {
  return String(process.env.TELEGRAM_CHAT_IDS || '')
    .split(',').map(s => s.trim()).filter(Boolean);
}

export function tgIsAllowed(chatId, state) {
  const id = String(chatId);
  if (tgEnvChatIds().includes(id)) return true;
  return (state?.chats || []).some(c => String(c.id) === id);
}

export function tgPairCode() {
  const explicit = String(process.env.TELEGRAM_PAIR_CODE || '').trim();
  if (explicit) return explicit;
  return null; // sin código explícito no hay emparejamiento por /start (solo TELEGRAM_CHAT_IDS)
}

/* ---------------- Historial por chat ---------------- */

function chatPath(chatId) { return `${TG_CHAT_DIR}/chat-${String(chatId).replace(/[^0-9-]/g, '')}.json`; }

export async function tgReadChat(cfg, chatId) {
  const { value } = await tgGhReadJson(cfg, chatPath(chatId), { messages: [] });
  const msgs = Array.isArray(value?.messages) ? value.messages : [];
  // Solo texto plano user/assistant: sin tool_calls → historial siempre válido
  return msgs
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-TG_HISTORY_MAX);
}

export async function tgSaveChat(cfg, chatId, messages) {
  const clean = (messages || [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: String(typeof m.content === 'string' ? m.content : summarizeParts(m.content)).slice(0, TG_MSG_CAP), ts: m.ts || Date.now() }))
    .slice(-TG_HISTORY_MAX);
  return tgGhWriteJson(cfg, chatPath(chatId), { messages: clean, updated: new Date().toISOString() }, 'telegram: historial de chat');
}

function summarizeParts(content) {
  if (!Array.isArray(content)) return '';
  return content.map(p => (p?.type === 'text' ? p.text : p?.type === 'image_url' ? '[imagen]' : '')).join(' ').trim();
}

export async function tgClearChat(cfg, chatId) {
  return tgGhWriteJson(cfg, chatPath(chatId), { messages: [], updated: new Date().toISOString() }, 'telegram: /nuevo (historial limpio)');
}

/* ---------------- Whisper (notas de voz) ---------------- */

export async function tgWhisperOnce({ buf, mime = 'audio/ogg', lang = 'es' }) {
  /* v215 · voz a texto única (lib/stt.js): Bytgon Router → keys propias → motor local. Antes solo valía una key DIRECTA de Groq u
     OpenAI leída en crudo del entorno (con dos keys guardadas fallaba) y quien solo tenía el Router no podía mandar notas de voz. */
  try { const STT = await import('./stt.js'); const r = await STT.transcribe(buf, { mime, lang, by: 'telegram' }); if (r.ok) return { ok: true, text: String(r.text || '').trim(), engine: r.engine + (r.model ? ':' + r.model : '') }; if (r.code !== 'no-engine') return { ok: false, error: r.error }; } catch { /* sin el servicio nuevo: sigue el camino de siempre */ }
  const engines = [];
  if (process.env.GROQ_API_KEY) engines.push({ endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions', key: process.env.GROQ_API_KEY, model: 'whisper-large-v3-turbo' });
  if (process.env.OPENAI_API_KEY) engines.push({ endpoint: 'https://api.openai.com/v1/audio/transcriptions', key: process.env.OPENAI_API_KEY, model: 'whisper-1' });
  if (!engines.length) return { ok: false, error: 'Sin GROQ_API_KEY ni OPENAI_API_KEY para transcribir voz.' };
  const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp3') ? 'mp3' : mime.includes('wav') ? 'wav' : 'm4a';
  let lastErr = '';
  for (const eng of engines) {
    try {
      const fd = new FormData();
      fd.append('model', eng.model);
      if (lang) fd.append('language', lang.slice(0, 2));
      fd.append('response_format', 'json');
      fd.append('file', new Blob([buf], { type: mime }), `voz.${ext}`);
      const r = await fetch(eng.endpoint, { method: 'POST', headers: { Authorization: `Bearer ${eng.key}` }, body: fd });
      const data = await r.json().catch(() => ({}));
      if (r.ok && data.text) return { ok: true, text: String(data.text).trim(), engine: eng.model };
      lastErr = data?.error?.message || `HTTP ${r.status}`;
    } catch (e) { lastErr = String(e?.message || e); }
  }
  return { ok: false, error: 'Whisper falló: ' + lastErr };
}

/* ---------------- Notificación proactiva (tool telegram_notify) ---------------- */

export async function tgNotify(cfg, { text, chat_id = null, markdown = false }) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return { error: 'Falta TELEGRAM_BOT_TOKEN en el entorno. Sigue BYTGON_GUIA_TELEGRAM_USUARIO.md para conectar el bot.' };
  const msg = String(text || '').trim();
  if (!msg) return { error: 'text requerido' };
  let targets = [];
  if (chat_id) targets = [String(chat_id)];
  else {
    const state = await tgReadState(cfg);
    targets = [...new Set([...tgEnvChatIds(), ...state.chats.map(c => String(c.id))])];
  }
  if (!targets.length) return { error: 'No hay chats de Telegram emparejados todavía. El usuario debe abrir el bot y enviar /start <código> (ver BYTGON_GUIA_TELEGRAM_USUARIO.md).' };
  const sent = [];
  for (const t of targets.slice(0, 6)) {
    const r = await tgSendText(botToken, t, msg, { markdown });
    sent.push({ chat_id: t, ok: !!r.ok, ...(r.ok ? {} : { error: r.error }) });
  }
  return { ok: sent.some(s => s.ok), sent };
}

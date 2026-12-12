// /api/telegram-bridge.js — v61 FRONTERA · Bytgon en tu bolsillo (Telegram)
// =====================================================================
// Hablar con el SuperAgente
// desde Telegram — texto, NOTAS DE VOZ (Whisper) y fotos — con el MISMO
// cerebro, tools y memoria del panel (el turno viaja a /api/admin-ai con
// la auth de cron). Funciona en VPS y Vercel; server.js lo enruta solo.
//
//   GET  ?action=setup&secret=<CRON_SECRET>   → registra el webhook en Telegram
//   GET  ?action=status&secret=<CRON_SECRET>  → getMe + webhook + emparejados
//   GET  ?action=remove&secret=<CRON_SECRET>  → borra el webhook
//   POST (webhook)                            → update de Telegram (validado
//        con X-Telegram-Bot-Api-Secret-Token derivado, sin estado)
//
// Comandos del chat: /start <código> (emparejar) · /nuevo (limpiar hilo)
// · /status (dónde corro + central) · /ayuda. Todo lo demás = turno del
// agente completo (tools incluidas), con historial propio por chat en
// memory/telegram/chat-<id>.json (solo texto user/assistant, sin tools).
//
// ENV: TELEGRAM_BOT_TOKEN (obligatoria) · TELEGRAM_PAIR_CODE (emparejar
// por /start) · TELEGRAM_CHAT_IDS (allowlist fija opcional) ·
// TELEGRAM_PROVIDER/TELEGRAM_MODEL (opcional: fija el LLM del puente) ·
// TELEGRAM_MAX_STEPS (default 12). Guía: BYTGON_GUIA_TELEGRAM_USUARIO.md
// =====================================================================

import {
  tgCall, tgSendText, tgTypingLoop, tgSendPhotoUrl, tgDownloadFile,
  tgWebhookSecret, tgReadState, tgSaveState, tgIsAllowed, tgPairCode,
  tgReadChat, tgSaveChat, tgClearChat, tgWhisperOnce, tgEnvChatIds,
} from '../lib/telegram-core.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };

const AGENT_TIMEOUT_MS = 275_000;

function ghCfg() {
  return {
    repo: process.env.GITHUB_REPO,
    branch: process.env.GITHUB_BRANCH || 'main',
    ghToken: process.env.GITHUB_TOKEN,
  };
}

function publicBase() {
  const pub = String(process.env.PUBLIC_URL || '').replace(/\/$/, '');
  if (pub) return pub;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return '';
}

function selfBase() {
  return publicBase() || `http://127.0.0.1:${process.env.PORT || 3000}`;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function cronOk(req) {
  const cs = process.env.CRON_SECRET || '';
  if (!cs) return false;
  const got = req.headers['x-cron-secret'] || req.query?.secret || '';
  return got === cs;
}

/* ---------------- Turno del agente (mismo cerebro que el panel) ---------------- */

async function runAgentTurn({ messages, chatId }) {
  const body = {
    messages,
    conv_id: `telegram-${chatId}`,
    maxSteps: Math.max(4, Math.min(parseInt(process.env.TELEGRAM_MAX_STEPS, 10) || 12, 24)),
    stream: false,
  };
  if (process.env.TELEGRAM_PROVIDER) body.provider = process.env.TELEGRAM_PROVIDER;
  if (process.env.TELEGRAM_MODEL) body.model = process.env.TELEGRAM_MODEL;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), AGENT_TIMEOUT_MS);
  try {
    const r = await fetch(`${selfBase()}/api/admin-ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cron-secret': process.env.CRON_SECRET || '',
        'x-bytgon-source': 'telegram-bridge',
      },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: data?.error || `admin-ai HTTP ${r.status}` };
    return { ok: true, text: data.finalText || '(sin respuesta)', steps: data.steps || [] };
  } catch (e) {
    const aborted = e?.name === 'AbortError';
    return { ok: false, error: aborted ? 'La tarea superó el tiempo del puente (sigue el hilo en el panel).' : String(e?.message || e) };
  } finally { clearTimeout(t); }
}

/* Detecta imágenes del repo citadas en la respuesta para enviarlas como foto. */
function extractRepoImages(text) {
  const out = [];
  const re = /(?:^|[\s("'`])((?:assets|memory|research|3d|music)\/[\w\-./]+\.(?:png|jpg|jpeg|webp|gif))/gi;
  let m;
  while ((m = re.exec(String(text))) && out.length < 3) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/* ---------------- Extracción del mensaje entrante ---------------- */

async function buildUserContent(botToken, msg) {
  const notes = [];
  let text = String(msg.text || msg.caption || '').trim();

  if (msg.voice || msg.audio) {
    const media = msg.voice || msg.audio;
    const dl = await tgDownloadFile(botToken, media.file_id);
    if (!dl.ok) return { error: 'No pude descargar la nota de voz: ' + dl.error };
    const tr = await tgWhisperOnce({ buf: dl.buf, mime: media.mime_type || 'audio/ogg', lang: 'es' });
    if (!tr.ok) return { error: tr.error };
    text = (text ? text + '\n' : '') + tr.text;
    notes.push('🎙 transcrito con ' + tr.engine);
  }

  let imagePart = null;
  if (Array.isArray(msg.photo) && msg.photo.length) {
    const best = msg.photo[msg.photo.length - 1];
    const dl = await tgDownloadFile(botToken, best.file_id, { maxBytes: 6 * 1024 * 1024 });
    if (dl.ok) {
      // data: URL → el bot token no viaja jamás al proveedor LLM
      const mime = /\.png$/i.test(dl.file_path || '') ? 'image/png' : 'image/jpeg';
      imagePart = { type: 'image_url', image_url: { url: `data:${mime};base64,${dl.buf.toString('base64')}` } };
      notes.push('📷 foto adjunta');
    } else notes.push('⚠ foto no descargada: ' + dl.error);
  }

  if (!text && !imagePart) return { error: 'vacío' };
  if (!text) text = 'Analiza la imagen adjunta.';
  const content = imagePart ? [imagePart, { type: 'text', text }] : text;
  return { content, text, notes };
}

/* ---------------- Comandos ---------------- */

const HELP = [
  '🐲 *Bytgon en Telegram*',
  'Escríbeme como en el panel: leo el repo, uso mis tools, creo media, programo tareas…',
  '',
  '· Nota de voz 🎙 → la transcribo y actúo',
  '· Foto 📷 (+texto opcional) → la veo y actúo',
  '· /nuevo — empezar hilo limpio',
  '· /status — dónde corro y cuál es la central',
  '· /ayuda — este mensaje',
].join('\n');

async function handleCommand(cmdLine, { botToken, chatId, from, state, cfg }) {
  const [cmd, ...rest] = cmdLine.trim().split(/\s+/);
  const arg = rest.join(' ').trim();
  const c = cmd.toLowerCase().replace(/@[\w_]+$/, '');

  if (c === '/start') {
    if (tgIsAllowed(chatId, state)) {
      await tgSendText(botToken, chatId, '✅ Este chat ya está emparejado con Bytgon.\n\n' + HELP, { markdown: true });
      return { handled: true };
    }
    const code = tgPairCode();
    if (!code) {
      await tgSendText(botToken, chatId, '🔒 Emparejamiento por código desactivado (falta TELEGRAM_PAIR_CODE en el servidor). Pide al dueño que añada tu chat id a TELEGRAM_CHAT_IDS: ' + chatId);
      return { handled: true };
    }
    if (arg && arg === code) {
      state.chats.push({ id: String(chatId), name: [from?.first_name, from?.last_name].filter(Boolean).join(' ') || from?.username || 'usuario', ts: new Date().toISOString() });
      await tgSaveState(cfg, state);
      await tgSendText(botToken, chatId, '🐲✨ ¡Emparejado! Ya puedes hablar conmigo desde aquí.\n\n' + HELP, { markdown: true });
    } else {
      await tgSendText(botToken, chatId, '🔑 Para emparejar este chat envía: /start TU_CÓDIGO\n(el código TELEGRAM_PAIR_CODE que configuraste en el servidor)');
    }
    return { handled: true };
  }

  if (!tgIsAllowed(chatId, state)) return { handled: false }; // el resto exige estar emparejado

  if (c === '/ayuda' || c === '/help') {
    await tgSendText(botToken, chatId, HELP, { markdown: true });
    return { handled: true };
  }
  if (c === '/nuevo' || c === '/new') {
    await tgClearChat(cfg, chatId);
    await tgSendText(botToken, chatId, '🧹 Hilo de Telegram reiniciado. ¿Por dónde empezamos?');
    return { handled: true };
  }
  if (c === '/status') {
    const r = await fetch(`${selfBase()}/api/admin-ai`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': process.env.CRON_SECRET || '', 'x-no-piggyback': '1' },
      body: JSON.stringify({ run_tool: { name: 'env_where', args: {} } }),
    }).then(x => x.json()).catch(e => ({ ok: false, error: String(e?.message || e) }));
    const res = r?.result || {};
    const lines = r?.ok
      ? ['🖥 Entorno: ' + (res.env || '?') + (res.node ? ` (nodo ${res.node})` : ''), '⭐ Central: ' + (res.central || '?'), res.pending_approvals ? `⏳ Pendientes de aprobar: ${res.pending_approvals}` : '✅ Sin cambios pendientes']
      : ['⚠ No pude consultar el estado: ' + (r?.error || 'desconocido')];
    await tgSendText(botToken, chatId, lines.join('\n'));
    return { handled: true };
  }
  return { handled: false };
}

/* ---------------- Handler principal ---------------- */

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
  const cfg = ghCfg();

  /* ----- Acciones de administración (GET con CRON_SECRET) ----- */
  if (req.method === 'GET') {
    const action = String(req.query?.action || 'status');
    if (!cronOk(req)) return res.status(401).json({ ok: false, error: 'secret inválido (usa ?secret=CRON_SECRET o cabecera x-cron-secret)' });
    if (!botToken) return res.status(400).json({ ok: false, error: 'Falta TELEGRAM_BOT_TOKEN en el entorno. Guía: BYTGON_GUIA_TELEGRAM_USUARIO.md' });

    if (action === 'setup') {
      const base = publicBase();
      if (!base) return res.status(400).json({ ok: false, error: 'Define PUBLIC_URL (dominio público del panel) para registrar el webhook.' });
      const secret = tgWebhookSecret(botToken, process.env.CRON_SECRET);
      const r = await tgCall(botToken, 'setWebhook', {
        url: `${base}/api/telegram-bridge`,
        secret_token: secret,
        allowed_updates: ['message'],
        drop_pending_updates: true,
      });
      const me = await tgCall(botToken, 'getMe', {});
      return res.status(200).json({ ok: r.ok, webhook: r.ok ? `${base}/api/telegram-bridge` : undefined, error: r.error, bot: me.result?.username ? '@' + me.result.username : undefined, next: 'Abre el bot en Telegram y envía: /start TU_TELEGRAM_PAIR_CODE' });
    }
    if (action === 'remove') {
      const r = await tgCall(botToken, 'deleteWebhook', { drop_pending_updates: false });
      return res.status(200).json({ ok: r.ok, error: r.error });
    }
    // status
    const me = await tgCall(botToken, 'getMe', {});
    const wh = await tgCall(botToken, 'getWebhookInfo', {});
    const state = await tgReadState(cfg);
    return res.status(200).json({
      ok: true,
      bot: me.ok ? '@' + me.result.username : ('error: ' + me.error),
      webhook: wh.ok ? { url: wh.result.url || '(sin webhook)', pending: wh.result.pending_update_count, last_error: wh.result.last_error_message || null } : ('error: ' + wh.error),
      paired_chats: state.chats.length,
      env_allowlist: tgEnvChatIds().length,
      pair_code_set: !!tgPairCode(),
    });
  }

  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method not allowed' });
  if (!botToken) return res.status(200).json({ ok: true, note: 'TELEGRAM_BOT_TOKEN no configurado' });

  /* ----- Webhook: validación del secret_token derivado ----- */
  const expect = tgWebhookSecret(botToken, process.env.CRON_SECRET);
  const got = req.headers['x-telegram-bot-api-secret-token'] || '';
  if (got !== expect) return res.status(401).json({ ok: false, error: 'secret_token inválido' });

  let update;
  try { update = await readBody(req); } catch { return res.status(200).json({ ok: true, note: 'body inválido' }); }
  const msg = update?.message;
  const updateId = update?.update_id || 0;
  if (!msg || !msg.chat) return res.status(200).json({ ok: true, note: 'sin message' });

  const chatId = msg.chat.id;
  const state = await tgReadState(cfg);

  // Dedup de reintentos de Telegram (el webhook puede reenviar el mismo update)
  if (updateId && state.last_update_id && updateId <= state.last_update_id) {
    return res.status(200).json({ ok: true, note: 'duplicado ignorado' });
  }
  if (updateId) { state.last_update_id = updateId; await tgSaveState(cfg, state); }

  const rawText = String(msg.text || '').trim();

  /* ----- Comandos ----- */
  if (rawText.startsWith('/')) {
    const r = await handleCommand(rawText, { botToken, chatId, from: msg.from, state, cfg });
    if (r.handled) return res.status(200).json({ ok: true });
  }

  /* ----- Solo emparejados hablan con el agente ----- */
  if (!tgIsAllowed(chatId, state)) {
    await tgSendText(botToken, chatId, '🔒 Este chat no está emparejado con Bytgon. Envía /start TU_CÓDIGO para emparejarlo (o pide al dueño que añada tu id ' + chatId + ' a TELEGRAM_CHAT_IDS).');
    return res.status(200).json({ ok: true });
  }

  /* ----- Construir el turno ----- */
  const built = await buildUserContent(botToken, msg);
  if (built.error) {
    if (built.error !== 'vacío') await tgSendText(botToken, chatId, '⚠ ' + built.error);
    return res.status(200).json({ ok: true });
  }

  const stopTyping = tgTypingLoop(botToken, chatId);
  try {
    const history = await tgReadChat(cfg, chatId);
    const messages = [
      ...history.map(m => ({ role: m.role, content: m.content })),
      { role: 'user', content: built.content },
    ];
    const turn = await runAgentTurn({ messages, chatId });
    const replyText = turn.ok ? turn.text : ('⚠ ' + turn.error);

    await tgSendText(botToken, chatId, replyText);
    if (turn.ok) {
      const base = publicBase();
      if (base) {
        for (const p of extractRepoImages(replyText)) {
          await tgSendPhotoUrl(botToken, chatId, `${base}/api/asset?path=${encodeURIComponent(p)}`, p.split('/').pop());
        }
      }
      await tgSaveChat(cfg, chatId, [
        ...history,
        { role: 'user', content: built.text, ts: Date.now() },
        { role: 'assistant', content: replyText, ts: Date.now() },
      ]);
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    try { await tgSendText(botToken, chatId, '⚠ Error del puente: ' + String(e?.message || e).slice(0, 300)); } catch {}
    return res.status(200).json({ ok: true, error: String(e?.message || e) });
  } finally {
    stopTyping();
  }
}

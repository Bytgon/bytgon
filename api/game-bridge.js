// /api/game-bridge.js — v1.2 (v172) · 🐉 Puente Bytgon ↔ Bytgon World (Unity)
// =====================================================================
// El dragón del juego (BytgonLink.cs en la escena Map) y el agente del
// panel se encuentran aquí. MISMO patrón que mobile-pair.js: el juego se
// empareja UNA vez con un código (hasheado en disco, revocable) y después
// sincroniza percepción ⇄ comandos cada ~1.2 s.
//
//   Juego  ──POST {action:'sync', code, state}──▶  guarda percepción
//          ◀── {ok, commands:[{id,cmd,args…}]} ──  entrega la cola (1 vez)
//
//   Agente ──game_sense──▶ lee la última percepción (con frescura)
//          ──game_act──▶  encola comandos: follow · come · move · goto ·
//                         wander · stop · wild · say · emote
//          ──game_bridge─▶ pair_create / pair_list / pair_revoke / status
//
// Persistencia (fs del nodo, fuera del repo — igual que mobile-pair):
//   memory/.desktop/game-devices.json   códigos de emparejamiento (hash)
//   memory/game/state.json              última percepción del juego
//   memory/game/queue.json              cola de comandos pendientes
//
// LEYES: aditivo, sin tocar nada existente; el juego jamás espera (todas
// las respuestas son instantáneas); en Vercel/serverless responde con una
// pista amable (el puente vive en tu VPS/Desktop, donde hay disco).
// =====================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { isServerless } from '../lib/vps-detect.js';
// v172 🧠 el cerebro del juego = tu proveedor principal / fila «game» del Enrutado (nunca más "la primera key del .env")
import { resolveGameAI, describeGameAI } from '../lib/game-ai.js';

export const config = { runtime: 'nodejs', maxDuration: 120 }; // v1.1: charla Génesis inline

function ROOT() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
function devicesFile() { return path.join(ROOT(), 'memory', '.desktop', 'game-devices.json'); }
function gameDir() { return path.join(ROOT(), 'memory', 'game'); }
function stateFile() { return path.join(gameDir(), 'state.json'); }
function queueFile() { return path.join(gameDir(), 'queue.json'); }

const HINT_OFF = 'El puente del juego vive en tu VPS/Desktop (necesita disco). En Vercel no está disponible — conéctate al dominio de tu nodo central.';
// 🌟 v4 — PODERES COMPLETOS: además de moverse, Bytgon puede montar, volar
// por pisos, VIAJAR contigo a cualquier sitio, hacer amigos, lanzar magia,
// regalar objetos y (siempre pidiendo permiso) construir, decorar y vender.
const CMDS = [
  'follow', 'come', 'move', 'goto', 'wander', 'stop', 'wild', 'say', 'emote', 'release',
  'mount', 'dismount', 'floor', 'travel', 'befriend',
  'cast', 'give', 'build', 'decorate', 'sell',
  // v172 ⚔️🌀 autonomía real: batallar, teletransportarse, explorar lejos, curarse, huevos, botín
  'battle', 'teleport', 'explore', 'heal', 'party', 'loot',
];

/* 🥚 Criadero Génesis del juego (lib/genesis-game.js) — carga perezosa para
   que un fallo del motor jamás tumbe el puente básico. */
async function GG() { return await import('../lib/genesis-game.js'); }
async function genesisOp(body) {
  const op = String(body.op || 'list');
  const g = await GG();
  if (op === 'list') return g.listDragons();
  if (op === 'hatch') return await g.hatchDragon(body.name);
  if (op === 'chat') return await g.chatDragon(String(body.id || ''), body.text);
  if (op === 'train') return await g.trainDragon(String(body.id || ''), body.minutes);
  if (op === 'grow') return await g.growDragon(String(body.id || ''));
  if (op === 'status') return await g.statusDragon(String(body.id || ''));
  if (op === 'duel') return await g.duelDragon(String(body.id || ''), body.topic, body.opp_level);
  // 🔎 diagnóstico: qué falta EXACTAMENTE para que el Criadero viva
  if (op === 'diagnose') return g.genesisDiagnose();
  return { error: 'op desconocida: ' + op + ' (list|hatch|chat|train|grow|status|duel|diagnose)' };
}

function enabled() { return !isServerless(); }

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function timingEq(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

function validCode(code) {
  const c = String(code || '').trim();
  const dot = c.indexOf('.');
  if (dot < 1) return null;
  const id = c.slice(0, dot), secret = c.slice(dot + 1);
  const store = readJson(devicesFile(), { devices: [] });
  const dev = (store.devices || []).find((d) => d.id === id && !d.revoked && d.kind === 'game');
  if (!dev || !timingEq(sha(secret), dev.secretHash)) return null;
  dev.lastSeen = new Date().toISOString();
  writeJson(devicesFile(), store);
  return dev;
}

function sanitizeCommand(c) {
  const cmd = String(c.cmd || c.op || '').toLowerCase();
  if (!CMDS.includes(cmd)) return null;
  const out = { id: 'g' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), cmd, at: new Date().toISOString() };
  const num = (v, d, a, b) => { const n = Number(v); return isNaN(n) ? d : Math.min(b, Math.max(a, n)); };
  if (cmd === 'move') {
    if (c.bearing != null) { out.bearing = num(c.bearing, 0, 0, 360); out.meters = num(c.meters, 5, 0.5, 2000); }
    else if (c.dir != null) { out.dir = String(c.dir).slice(0, 12); out.meters = num(c.meters, 5, 0.5, 2000); }
    else { out.dx = num(c.dx, 0, -2000, 2000); out.dz = num(c.dz, 0, -2000, 2000); }
  }
  if (cmd === 'goto') { out.lat = Number(c.lat) || 0; out.lng = Number(c.lng) || 0; }
  // 🗺️ viajar: sin límite de distancia (te lleva volando donde le digas)
  if (cmd === 'travel') {
    out.lat = Number(c.lat) || 0; out.lng = Number(c.lng) || 0;
    out.name = String(c.name || '').slice(0, 60);
  }
  if (cmd === 'floor') out.n = num(c.n, 1, 0, 6);
  if (cmd === 'befriend') out.species = String(c.species || '').slice(0, 40);
  if (cmd === 'cast') out.spell = String(c.spell || '').slice(0, 40);
  if (cmd === 'give') out.item = String(c.item || '').slice(0, 40);
  if (cmd === 'build') out.what = String(c.what || '').slice(0, 60);
  if (cmd === 'decorate') out.what = String(c.what || '').slice(0, 60);
  if (cmd === 'sell') out.item = String(c.item || '').slice(0, 40);
  // v172 ⚔️🌀
  if (cmd === 'battle') out.species = String(c.species || '').slice(0, 40);
  if (cmd === 'teleport') { out.lat = Number(c.lat) || 0; out.lng = Number(c.lng) || 0; }
  if (cmd === 'explore') out.radius = num(c.radius, 300, 20, 1000);
  if (cmd === 'party') { out.op = String(c.op || 'out').toLowerCase() === 'in' ? 'in' : 'out'; out.species = String(c.species || '').slice(0, 40); }
  // 🕊️ libertad real: pasear hasta 1 km alrededor (era 60 m)
  if (cmd === 'wander') out.radius = num(c.radius, 8, 2, 1000);
  if (cmd === 'say') out.text = String(c.text || '').slice(0, 240);
  if (cmd === 'emote') out.clip = String(c.clip || '').slice(0, 40);
  if (c.dragon) out.dragon = String(c.dragon).slice(0, 40);   // voz a un Génesis concreto
  return out;
}

/* ── 🐉💬 EL AGENTE PRINCIPAL ESCUCHA AL JUEGO ──────────────────────────────
   Cuando la humana habla por el canal privado del juego (state.player_says o
   op:'chat' id:'__main__'), el mensaje va al MISMO cerebro del panel
   (/api/admin-ai, patrón telegram-bridge) y su respuesta vuelve como su
   comando `say` de siempre → burbuja 💬 en el mapa + canal del juego. */
function selfBase() {
  return process.env.PUBLIC_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : `http://127.0.0.1:${process.env.PORT || 4000}`);
}
function chatMainFile() { return path.join(gameDir(), 'chat-main.json'); }
let _hearing = false;

async function askMainAgent(text) {
  const hist = readJson(chatMainFile(), []);
  const messages = [
    { role: 'user', content:
      'Contexto: eres Bytgon dentro del juego Bytgon World; tu humana te habla DESDE el juego por vuestro canal privado. ' +
      'Responde CORTO (máximo 200 caracteres), cálido, en su idioma. Si ayuda, usa tus tools game_sense/game_act ' +
      '(puedes moverte sin parar, volar, viajar, teletransportarte, explorar, batallar, curarte, sacar criaturas del huevo y recoger botín).' },
    ...hist.slice(-10),
    { role: 'user', content: String(text || '').slice(0, 600) },
  ];
  // v172 🧠 proveedor del juego: fila «game» del Enrutado → principal del panel → ADMIN_AI_DEFAULTS → .env (⭐ router primero)
  let ai = null;
  try { ai = await resolveGameAI(); } catch {}
  const call = async (withProvider) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 90_000);
    try {
      const body = { messages, conv_id: 'game-world', maxSteps: 6, stream: false };
      if (withProvider && ai?.provider) {
        body.provider = ai.provider;
        if (ai.model) body.model = ai.model;
        if (ai.apiKey) body.apiKey = ai.apiKey;
        if (ai.userKeys && Object.keys(ai.userKeys).length) body.userKeys = ai.userKeys;
      }
      const r = await fetch(selfBase() + '/api/admin-ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cron-secret': process.env.CRON_SECRET || '',
          'x-bytgon-source': 'game-bridge',
        },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      const data = await r.json().catch(() => null);
      return { ok: r.ok && !data?.error, reply: String(data?.finalText || '').trim(), error: data?.error || (r.ok ? '' : 'HTTP ' + r.status) };
    } finally { clearTimeout(timer); }
  };
  let res = await call(true);
  // si el proveedor elegido falla (key caducada, cuota…), una segunda oportunidad con el comportamiento antiguo
  if ((!res.ok || !res.reply) && ai?.provider) {
    try { console.warn('[game-bridge] proveedor ' + ai.provider + ' (' + ai.source + ') falló: ' + String(res.error || 'sin respuesta').slice(0, 160) + ' → reintento con el resolutor de admin-ai'); } catch {}
    res = await call(false);
  }
  const reply = res.reply;
  if (reply) {
    hist.push({ role: 'user', content: String(text || '').slice(0, 600) },
              { role: 'assistant', content: reply.slice(0, 400) });
    writeJson(chatMainFile(), hist.slice(-24));
  }
  return reply;
}

function hearPlayer(says) {
  if (_hearing || !Array.isArray(says) || says.length === 0) return;
  _hearing = true;
  const text = says.map((s) => String(s)).join('\n').slice(0, 600);
  askMainAgent(text)
    .then((reply) => {
      if (!reply) return;
      const q = readJson(queueFile(), []);
      q.push({ id: 'g' + Date.now().toString(36), cmd: 'say', text: reply.slice(0, 240), at: new Date().toISOString() });
      writeJson(queueFile(), q.slice(-40));
    })
    .catch(() => {})
    .finally(() => { _hearing = false; });
}

/* ══════════════════ funciones del AGENTE (admin-ai.js las importa) ══════════════════ */

export async function agentGameBridge(args = {}) {
  if (!enabled()) return { error: HINT_OFF };
  const op = String(args.op || 'status');
  const store = readJson(devicesFile(), { devices: [] });

  if (op === 'pair_create') {
    const id = 'gw' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
    const secret = crypto.randomBytes(18).toString('base64url');
    store.devices = store.devices || [];
    store.devices.push({ id, kind: 'game', secretHash: sha(secret),
      label: String(args.label || 'Bytgon World').slice(0, 60), createdAt: new Date().toISOString() });
    writeJson(devicesFile(), store);
    return { ok: true, id, code: id + '.' + secret,
      hint: 'Dale este código al juego: pastilla 🐉 (abajo-izquierda) → pega el dominio de este nodo y el código → Conectar. Guárdalo: no se vuelve a mostrar.' };
  }
  if (op === 'pair_list') {
    return { ok: true, devices: (store.devices || []).filter((d) => d.kind === 'game')
      .map((d) => ({ id: d.id, label: d.label, createdAt: d.createdAt, lastSeen: d.lastSeen || null, revoked: !!d.revoked })) };
  }
  if (op === 'pair_revoke') {
    const dev = (store.devices || []).find((d) => d.id === String(args.id || '') && d.kind === 'game');
    if (!dev) return { error: 'dispositivo no encontrado' };
    dev.revoked = true;
    writeJson(devicesFile(), store);
    return { ok: true, revoked: dev.id };
  }
  // v172 🧠 ¿qué cerebro usa Bytgon en el juego? (sin secretos)
  if (op === 'ai_status') {
    try { return { ok: true, ...(await describeGameAI()) }; }
    catch (e) { return { error: 'ai_status: ' + String(e?.message || e).slice(0, 200) }; }
  }
  if (op === 'status') {
    const st = readJson(stateFile(), null);
    const q = readJson(queueFile(), []);
    const ageS = st && st.receivedAt ? Math.round((Date.now() - new Date(st.receivedAt).getTime()) / 1000) : null;
    let ai = null; try { ai = await describeGameAI(); } catch {}
    return { ok: true, enabled: true, ai,
      game_online: ageS != null && ageS < 15,
      last_state_age_s: ageS,
      pending_commands: (q || []).length,
      paired: (store.devices || []).filter((d) => d.kind === 'game' && !d.revoked).length,
      hint: ageS == null ? 'El juego aún no ha sincronizado nunca: crea un código con op:"pair_create" y pégalo en la pastilla 🐉 del juego.' :
            ageS < 15 ? 'El dragón está VIVO en el juego ahora mismo — usa game_sense para sentir y game_act para actuar.' :
            'El juego no sincroniza desde hace ' + ageS + ' s (¿app cerrada?).' };
  }
  return { error: 'op desconocida: ' + op + ' (pair_create|pair_list|pair_revoke|status|ai_status)' };
}

export async function agentGameSense() {
  if (!enabled()) return { error: HINT_OFF };
  const st = readJson(stateFile(), null);
  if (!st) return { ok: true, game_online: false, hint: 'Sin percepción todavía: el juego no ha sincronizado. game_bridge op:"status" te guía.' };
  const ageS = Math.round((Date.now() - new Date(st.receivedAt).getTime()) / 1000);
  return { ok: true, game_online: ageS < 15, age_s: ageS, state: st.state,
    hint: ageS < 15
      ? 'Percepción fresca. dragon.mode=' + (st.state?.dragon?.mode || '?') + (st.state?.dragon?.blocked ? ' · ⚠️ CHOCANDO con ' + (st.state?.dragon?.blocked_by || '?') : '') + '. Actúa con game_act.'
      : 'Percepción antigua (' + ageS + ' s) — el juego parece cerrado.' };
}

/* 🥚 el AGENTE cría también: mismo criadero, desde el chat del panel */
export async function agentGameGenesis(args = {}) {
  if (!enabled()) return { error: HINT_OFF };
  try { return await genesisOp(args || {}); }
  catch (e) { return { error: 'criadero: ' + String(e?.message || e).slice(0, 300) }; }
}

export async function agentGameAct(args = {}) {
  if (!enabled()) return { error: HINT_OFF };
  const list = Array.isArray(args.commands) ? args.commands : [args];
  const q = readJson(queueFile(), []);
  const added = [];
  for (const c of list.slice(0, 12)) {
    const cmd = sanitizeCommand(c || {});
    if (cmd) { q.push(cmd); added.push(cmd); }
  }
  if (!added.length) return { error: 'ningún comando válido (' + CMDS.join('|') + ')' };
  writeJson(queueFile(), q.slice(-40)); // cola acotada
  const st = readJson(stateFile(), null);
  const ageS = st ? Math.round((Date.now() - new Date(st.receivedAt).getTime()) / 1000) : null;
  return { ok: true, queued: added, pending: Math.min(q.length, 40),
    delivery: ageS != null && ageS < 15 ? 'el juego los recogerá en ~1 s' : 'quedarán esperando a que el juego abra y sincronice' };
}

/* ══════════════════ HTTP (el JUEGO llama aquí) ══════════════════ */

function cors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'GET') {
    const out = { ok: true, enabled: enabled(), bridge: 'bytgon-world v1.2' };
    if (!enabled()) out.hint = HINT_OFF;
    else {
      try {
        await verifyFirebaseHeaderOrThrow(req);
        Object.assign(out, await agentGameBridge({ op: 'status' }));
      } catch { /* sin bearer: solo estado básico */ }
    }
    return res.status(200).json(out);
  }

  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'GET/POST' });

  try {
    const body = await readBody(req);
    const action = String(body.action || '');

    // ── el juego sincroniza: percepción entra, comandos salen ──
    if (action === 'sync') {
      if (!enabled()) return res.status(409).json({ ok: false, error: HINT_OFF });
      const dev = validCode(body.code);
      if (!dev) return res.status(401).json({ ok: false, error: 'código no válido o revocado' });

      if (body.state && typeof body.state === 'object') {
        const raw = JSON.stringify(body.state);
        if (raw.length <= 32 * 1024)
          writeJson(stateFile(), { receivedAt: new Date().toISOString(), device: dev.id, state: body.state });
        // 🐉💬 la humana habló desde el juego → el agente la escucha y su
        // respuesta vuelve como `say` en el próximo latido (~1 s)
        try { hearPlayer(body.state.player_says); } catch {}
      }
      const q = readJson(queueFile(), []);
      if (q.length) writeJson(queueFile(), []); // entrega única
      // 🥚 los dragones Génesis viajan en cada latido (ligero: solo el registro)
      let genesis = [];
      try { genesis = (await GG()).publicList(); } catch {}
      return res.status(200).json({ ok: true, commands: q, genesis });
    }

    // ── 🥚 Criadero Génesis (el JUEGO llama con su código emparejado) ──
    if (action === 'genesis') {
      if (!enabled()) return res.status(409).json({ ok: false, error: HINT_OFF });
      const dev = validCode(body.code);
      if (!dev) return res.status(401).json({ ok: false, error: 'código no válido o revocado' });
      // 🐉 chat con el AGENTE PRINCIPAL (id __main__): mismo cerebro del panel
      if (String(body.op || '') === 'chat' && String(body.id || '') === '__main__') {
        try {
          const reply = await askMainAgent(String(body.text || ''));
          return res.status(200).json({ ok: true, reply: reply || '💭 lo medito… mírame en el mapa 💛' });
        } catch (e) {
          return res.status(200).json({ ok: false, error: 'main: ' + String(e?.message || e).slice(0, 200) });
        }
      }
      try { return res.status(200).json(await genesisOp(body)); }
      catch (e) { return res.status(200).json({ error: 'criadero: ' + String(e?.message || e).slice(0, 300) }); }
    }

    // ── ☁️ NUBE DEL JUEGO: progreso para siempre, por gmail (o por device) ──
    if (action === 'cloud') {
      if (!enabled()) return res.status(409).json({ ok: false, error: HINT_OFF });
      const dev = validCode(body.code);
      if (!dev) return res.status(401).json({ ok: false, error: 'código no válido o revocado' });
      const op = String(body.op || '');
      const email = String(body.email || '').trim().toLowerCase();
      const key = email || ('device-' + dev.id);
      const file = path.join(gameDir(), 'cloud', sha(key).slice(0, 24) + '.json');
      if (op === 'save') {
        const data = body.data && typeof body.data === 'object' ? body.data : null;
        if (!data) return res.status(200).json({ ok: false, error: 'sin data' });
        if (JSON.stringify(data).length > 256 * 1024)
          return res.status(200).json({ ok: false, error: 'foto demasiado grande' });
        writeJson(file, {
          ts: Number(body.ts) || Math.floor(Date.now() / 1000),
          owner: key, savedAt: new Date().toISOString(), data,
        });
        return res.status(200).json({ ok: true });
      }
      if (op === 'load') {
        const c = readJson(file, null);
        return res.status(200).json({ ok: true, ts: c?.ts || 0, data: c?.data || {} });
      }
      return res.status(200).json({ ok: false, error: 'op cloud desconocida (save|load)' });
    }

    // ── panel/agente autenticado: emparejar y actuar también por HTTP ──
    await verifyFirebaseHeaderOrThrow(req);
    if (action === 'pair_create' || action === 'pair_list' || action === 'pair_revoke' || action === 'status')
      return res.status(200).json(await agentGameBridge({ op: action, label: body.label, id: body.id }));
    if (action === 'sense') return res.status(200).json(await agentGameSense());
    if (action === 'act') return res.status(200).json(await agentGameAct({ commands: body.commands }));

    return res.status(400).json({ ok: false, error: 'action desconocida' });
  } catch (e) {
    const msg = String(e?.message || e);
    return res.status(/unauthorized/i.test(msg) ? 401 : 500).json({ ok: false, error: msg });
  }
}

// /api/nexus.js — 🐲 Bytgon · Proveedores 3 (v209) · API de la suite «Bytgon Nexus» (proveedores, cuentas, medios, enrutado, uso y salud)
// =====================================================================
// La suite nueva (/nexus.html) pinta con UNA llamada todo lo que antes el panel reunía a trozos desde el navegador, y aquí viven
// las órdenes nuevas. Lo que ya existía sigue donde estaba y la suite lo usa tal cual: keys (/api/admin-keys), modelos, enrutado y
// libro de uso (/api/admin-providers), conexión con api.bytgon.com (/api/router-connect), enjambre (/api/grid).
//
//   GET  ?action=state                       proveedores (con sus keys SIN secreto), cuentas conectadas, enrutado, respaldo, salud, uso
//   GET  ?action=models&provider=X[&fresh=1] modelos vivos del proveedor con la credencial del SERVIDOR (nunca viaja una key)
//   GET  ?action=plan_usage&days=30          lo que ha salido de tu plan de ChatGPT (llamadas, tokens y su equivalente por API si se conoce)
//   GET  ?action=attempt&id=…                estado de un inicio de sesión en curso
//   POST {action:'chatgpt_start'|'chatgpt_complete'|'chatgpt_cancel'|'chatgpt_signout'|'chatgpt_activate'|'chatgpt_rename'|
//                'chatgpt_default_model'|'chatgpt_welcome_ack'|'chatgpt_import'|'chatgpt_test'}
//   POST {action:'openrouter_start'|'openrouter_complete'}
//   POST {action:'failover_save'|'health_run'|'preset_preview'|'test_model'}
//   v209 · «lo seleccionado manda» (lib/pv-caps.js):
//   GET  ?action=media&selected=X[&model=M]  por dónde sale HOY cada cosa con ese proveedor seleccionado, y de qué bolsillo
//   GET  ?action=caps&provider=X             qué sabe hacer ese proveedor (con el motivo y la fuente de cada «no») y sus modelos por capacidad
//   POST {action:'caps_save', provider, kind, on?, model?} · {action:'policy_save', fallback}
// Autenticación: la del panel (Firebase / Pase de Casa). Conectar, importar o cerrar la sesión de una cuenta exige una PERSONA con
// sesión de administrador: el secreto interno (tareas programadas, el propio agente) no puede hacerlo. Ninguna respuesta lleva
// tokens ni keys enteras.
// =====================================================================
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import * as AP from './admin-providers.js';   /* como espacio de nombres: si el proceso aún tiene cargada la versión anterior (actualizado sin reiniciar), no revienta la carga */
const PROVIDER_CATALOG = AP.PROVIDER_CATALOG || {}; const RETIRED_PROVIDERS = AP.RETIRED_PROVIDERS || {};
const { readRoutingFromRepo, fetchProviderModels, livePriceFor } = AP;
import vault from '../lib/provider-keys.js';
import AIP from '../lib/ai-providers.js';
import ledger from '../lib/usage-ledger.js';
import store from '../lib/pv-store.js';
import CG from '../lib/pv-chatgpt.js';
import CN from '../lib/pv-connect.js';
import PF from '../lib/pv-failover.js';
import HEALTH from '../lib/pv-health.js';
import { OAuthError } from '../lib/pv-oauth.js';
import { PlanError } from '../lib/pv-responses.js';

export const config = { runtime: 'nodejs', maxDuration: 120 };
export const NEXUS_API_BUILD = '209.0';
try { globalThis.__bytgonNexusBuild = NEXUS_API_BUILD; } catch {}

/* v209 · «falta reiniciar»: el proceso arrancó antes de que se instalaran los archivos de esta versión (los módulos ya cargados siguen
   siendo los anteriores). Se compara la hora de arranque con la fecha de los archivos: no depende de qué se haya cargado todavía. */
import fsN from 'node:fs'; import pathN from 'node:path'; import { fileURLToPath as f2p } from 'node:url';
const HERE = pathN.dirname(f2p(import.meta.url));
export function restartNeeded() {
  const started = Date.now() - process.uptime() * 1000; let newest = 0;
  for (const f of ['../lib/pv-caps.js', '../lib/pv-media.js', '../lib/pv-video.js', '../lib/image-gen.js', '../lib/ai-providers.js', './admin-ai.js', './admin-providers.js', '../server.js']) { try { newest = Math.max(newest, fsN.statSync(pathN.join(HERE, f)).mtimeMs); } catch {} }
  return newest > started + 1500;
}
const json = (res, status, body) => { if (res.headersSent) return; res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
async function auth(req) {
  const cs = process.env.CRON_SECRET || ''; const got = req.headers['x-cron-secret'] || '';
  if (cs && got && safeEq(got, cs)) return { email: 'cron@system', internal: true };
  const a = await verifyFirebaseHeaderOrThrow(req);
  return { email: a.email || 'local@bytgon', internal: false };
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 512 * 1024) throw Object.assign(new Error('Petición demasiado grande'), { status: 413 }); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8'); if (!s) return {};
  try { return JSON.parse(s); } catch { throw Object.assign(new Error('JSON no válido'), { status: 400 }); }
}
/** ¿El panel está abierto en el MISMO equipo que el servidor? (sin proxy delante y por una dirección de bucle local) */
export function isLocalRequest(req) {
  const h = req.headers || {};
  if (h['x-forwarded-for'] || h['x-forwarded-host'] || h['x-real-ip'] || h['cf-connecting-ip'] || h.forwarded) return false;
  const host = String(h.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) return false;
  const ra = String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  return ra === '127.0.0.1' || ra === '::1';
}
function publicOrigin(req) {
  const env = String(process.env.BYTGON_PUBLIC_URL || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const h = req.headers || {}; const host = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim();
  const proto = String(h['x-forwarded-proto'] || '').split(',')[0].trim() || (isLocalRequest(req) ? 'http' : 'https');
  /* la dirección por la que el usuario tiene abierto el panel manda (es adonde OpenRouter debe volver); la variable es el respaldo */
  if (host && /^[a-z0-9.\-:\[\]]+$/i.test(host)) return proto + '://' + host;
  return /^https?:\/\//i.test(env) ? env : '';
}
const cleanLabel = (s) => String(s || '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s*—.*$/, '').replace(/\s*\(.*$/, '').trim();
const KIND_OF = (id, c) => (c && c.kind) || (id === 'anthropic' ? 'anthropic' : id === 'gemini' ? 'gemini' : 'openai_compat');

/* ───── estado ───── */
function usageQuick(days = 30) {
  try {
    const evs = ledger.read({ days, limit: 20000 }); const by = new Map(); let calls = 0, cost = 0, errors = 0, planCalls = 0, last = 0;
    for (const e of evs) { calls++; cost += Number(e.cost) || 0; if (e.ok === false) errors++; if ((e.meta && e.meta.plan) || e.provider === 'chatgpt_plan') planCalls++; if (e.ts > last) last = e.ts; const p = e.provider || '—'; const c = by.get(p) || { calls: 0, cost: 0, errors: 0, last: 0, last_error: null, ms: 0 }; c.calls++; c.cost += Number(e.cost) || 0; c.ms += Number(e.ms) || 0; if (e.ok === false) { c.errors++; if (e.ts >= (c.last_error_ts || 0)) { c.last_error_ts = e.ts; c.last_error = String(e.err || 'error').slice(0, 160); } } if (e.ts > c.last) c.last = e.ts; by.set(p, c); }
    return { days, calls, cost: Math.round(cost * 1e4) / 1e4, errors, plan_calls: planCalls, last, by_provider: Object.fromEntries([...by].map(([k, v]) => [k, { calls: v.calls, cost: Math.round(v.cost * 1e4) / 1e4, errors: v.errors, last: v.last, avg_ms: v.calls ? Math.round(v.ms / v.calls) : 0, ...(v.last_error ? { last_error: v.last_error, last_error_ts: v.last_error_ts } : {}) }])) };
  } catch { return { days, calls: 0, cost: 0, errors: 0, plan_calls: 0, last: 0, by_provider: {} }; }
}
async function state(req, who) {
  const summary = vault.summary(); const health = HEALTH.last(); const hmap = new Map(((health && health.results) || []).map((r) => [r.id, r]));
  const ids = AIP.chatProviderIds();
  const providers = ids.map((id) => {
    const c = PROVIDER_CATALOG[id] || {}; const v = summary[id] || null;
    return { id, label: cleanLabel(c.label) || AIP.label(id), kind: KIND_OF(id, c), caps: c.caps || [], free: !!c.free, key_url: c.keyUrl || null, note: c.accountNote || c.oauthNote || null,
      account: AIP.isAccountProvider(id), plan: !!c.plan, subscription: !!c.subscription, oauth: !!c.oauth, effort: c.effort || null, needs_account_id: !!c.needsAccount,
      url_in_model: id === 'custom' || id === 'ollama', recommended: id === 'bytgon_router', configured: AIP.hasKey(id),
      env: v ? v.env : null, keys: v ? v.keys : [], extras: v ? v.extras : {}, default_model: c.defaultModel || null, health: hmap.get(id) || null };
  });
  const services = Object.entries(summary).filter(([, v]) => v.aux).map(([id, v]) => ({ id, label: v.label, env: v.env, keys: v.keys, extras: v.extras || {}, configured: v.count > 0 || (id === 'local_image' && !!(v.extras && v.extras.base && v.extras.base.present)) }));   /* v209 · extras: la dirección de tu servidor de imágenes */
  let routing = null; try { routing = await readRoutingFromRepo({ maxAgeMs: 3000 }); } catch {}
  let auto = null; try { auto = await AIP.resolve({}, { live: false }); } catch {}
  let last_chat = null; try { last_chat = await AIP.lastChatUse(); } catch {}
  const origin = publicOrigin(req);
  return { ok: true, build: NEXUS_API_BUILD, agent_build: globalThis.__bytgonProvidersBuild || null, restart_needed: restartNeeded(), now: new Date().toISOString(), user: who.email,
    providers, services, retired: RETIRED_PROVIDERS, chatgpt: CG.status(), routing, route_kinds: ROUTE_KINDS, failover: PF.view(),
    auto, last_chat, usage: usageQuick(30), health: health ? { at: health.at, deep: health.deep, ms: health.ms, ok: health.ok, failed: health.failed } : null, health_running: HEALTH.running(),
    local: isLocalRequest(req), origin, priority: AIP.PRIORITY,
    /* v209 */ media: await mediaState(last_chat), guide: await guideState() };
}

/* ───── v209 · medios: perfiles, norma de gasto y «por dónde sale hoy» ───── */
let _pvc = null; async function PVC() { if (_pvc === null) { try { _pvc = (await import('../lib/pv-caps.js')).default; } catch { _pvc = false; } } return _pvc || null; }
async function guideState() { try { const G = (await import('../lib/pv-guide.js')).default; const env = vault.readDotenv(); return G.publicView({ hasKey: (id) => AIP.hasKey(id), hasVault: (id) => { try { if (id === 'local_image') return /^https?:\/\//i.test(String(env.BYTGON_IMAGE_BASE_URL || process.env.BYTGON_IMAGE_BASE_URL || '')); return vault.keysOf(id).length > 0; } catch { return false; } } }); } catch { return null; } }
async function mediaState(last_chat) {
  const C = await PVC(); if (!C) return null;
  const chat = new Set(AIP.chatProviderIds()); const ids = Object.keys(C.PROFILES).filter((id) => C.isChatProfile(id) && chat.has(id));
  /* motores de imagen y de vídeo, para que Enrutado solo ofrezca lo que de verdad puede hacerlo (id = lo que se guarda en la ruta) */
  let engines = { image: [], video: [] };
  try {
    const G = await import('../lib/image-gen.js'); const PV = (await import('../lib/pv-video.js')).default;
    const idOf = (eng) => { const t = C.textIdOf(eng); return t !== eng && chat.has(t) ? t : eng; };
    engines.image = Object.entries(G.IMAGE_PROVIDERS_REG).map(([id, p]) => ({ id: idOf(id), engine: id, label: p.label, chat: chat.has(C.textIdOf(id)), models: p.dynamic ? [] : (p.models || []), live: !!p.dynamic, free: !!(p.noKey || p.freeModel || p.freeRoute), ready: !!G.resolveKey(id, {}, process.env) }));
    engines.video = Object.entries(PV.registry()).map(([id, p]) => ({ id: idOf(id), engine: id, label: p.label, chat: chat.has(C.textIdOf(id)), models: p.models || [], live: id === 'bytgon_router', free: !!(p.noKey || p.freeModel), ready: !!PV.keyOf(id, {}, process.env) }));
  } catch {}
  return { build: C.PV_CAPS_BUILD, kinds: C.KINDS, policy: C.policy(), policies: C.POLICIES.map((id) => ({ id, text: C.POLICY_TEXT[id] })), engines,
    /* ¿el agente en memoria ya aplica la norma? (actualizado sin reiniciar: todavía no) */
    live: !restartNeeded() && (!globalThis.__bytgonProvidersBuild || globalThis.__bytgonProvidersBuild === '209.0'),
    profiles: ids.map((id) => { const v = C.publicView(id); return { id, label: v.label, billing: v.billing, billing_text: v.billing_text, subscription: v.subscription, configured: v.configured, ...(v.free_tier ? { free_tier: true } : {}), can: v.kinds.filter((k) => k.ok).map((k) => k.id) }; }),
    last_chat: last_chat ? last_chat.provider : null };
}
/** Por dónde sale cada cosa con `selected` elegido en el chat. No genera nada: solo planifica. */
async function mediaNow(selected, chatModel) {
  const C = await PVC(); if (!C) return { ok: false, error: 'Falta reiniciar Bytgon para estrenar esta parte.', stale: true };
  const sel = AIP.canonical(selected) || ''; let routing = null; try { routing = await readRoutingFromRepo({ maxAgeMs: 3000 }); } catch {}
  const agents = (routing && routing.agents) || {}; const env = process.env; const rows = [];
  const G = await import('../lib/image-gen.js'); let PV = null; try { PV = (await import('../lib/pv-video.js')).default; } catch {}
  const MT = (await import('../lib/media-tools.js')).default; const routerKey = !!MT.routerKeyOf({}, env);
  const row = (k, o) => rows.push({ kind: k.id, label: k.label, icon: k.icon, ...o });
  const fromCand = (kind, c, g) => { const b = C.billingNote(kind, { provider: c.provider, model: c.model, g, textProvider: c.text_provider, free: C.isFreeCand(c) }); return { state: b.via === 'selected' ? 'selected' : b.via === 'route' ? 'route' : C.isFreeCand(c) ? 'free' : c.provider === 'bytgon_router' ? 'router' : 'other', provider: b.provider, provider_label: AIP.label(b.provider) || c.label, engine: c.provider, model: c.model || 'auto', pocket: b.pocket, pocket_text: b.pocket_text }; };
  for (const k of C.KINDS) {
    try {
      if (k.id === 'image' || k.id === 'image_edit') {
        const plan = await G.resolveImageCandidates({ purpose: 'chat', routing, userKeys: {}, env, generalProvider: sel, requested: {}, i2i: k.id === 'image_edit' });
        const g = plan.gate || C.gate(k.id, { selected: sel, fixedRoute: agents.image });
        if (plan.ask) { row(k, { state: 'ask', why: g.reason || null, source: g.src || null, options: C.options(plan.all) }); continue; }
        const c = (plan.candidates || []).find((x) => x.ready); if (!c) { row(k, { state: 'none', why: g.reason || 'No hay ningún proveedor listo para esto.' }); continue; }
        row(k, { ...fromCand(k.id, c, g), ...(g.mode !== 'selected' && g.reason ? { why: g.reason, source: g.src || null } : {}), then: (plan.candidates || []).filter((x) => x.ready && x !== c).slice(0, 3).map((x) => x.label) }); continue;
      }
      if (k.id === 'video' && PV) {
        const g = C.gate('video', { selected: sel, chatModel, fixedRoute: agents.video }); const all = PV.plan({ route: agents.video && agents.video.mode === 'fixed' ? agents.video : null, gate: g, general: g.off ? '' : sel, userKeys: {}, env });
        const a = C.applyGate(all, g); if (a.ask) { row(k, { state: 'ask', why: g.reason || null, source: g.src || null, options: C.options(all) }); continue; }
        const c = a.candidates.find((x) => x.ready); if (!c) { row(k, { state: 'none', why: g.reason || 'No hay ninguna vía de vídeo lista: conecta el Bytgon Router.' }); continue; }
        row(k, { ...fromCand('video', c, g), ...(g.mode !== 'selected' && g.reason ? { why: g.reason, source: g.src || null } : {}), then: a.candidates.filter((x) => x.ready && x !== c).slice(0, 3).map((x) => x.label) }); continue;
      }
      if (k.id === 'vision' || k.id === 'web') {
        const p = C.pick(k.id, { selected: sel, chatModel });
        /* la búsqueda web del plan: si el servicio la rechazó para un modelo, queda recordado (lib/pv-responses.js) y con ese modelo no se intenta */
        let rej = []; if (k.id === 'web' && p.use && sel === 'chatgpt_plan') { try { if (typeof CG.webRejected === 'function') rej = CG.webRejected(); } catch {} }
        const cm = String(chatModel || '');   /* el modelo del chat, si la suite lo sabe (dentro del panel); en su propia ventana no lo sabe y basta con que la cuenta la haya rechazado */
        if (p.use && rej.length && (rej.includes(cm) || !cm)) { row(k, { state: 'tool', provider_label: 'La herramienta de búsqueda del agente', pocket: 'free', pocket_text: 'gratis', rejected: rej, note: `Tu cuenta no admitió la búsqueda hecha por el modelo (${rej.slice(0, 3).join(', ')}): el agente busca con su propia herramienta. Para volver a probarla, apaga y enciende el interruptor.` }); continue; }
        if (p.use) { row(k, { state: 'selected', provider: p.provider, provider_label: p.label, model: p.model, pocket: p.billing, pocket_text: C.BILLING[p.billing].text, ...(p.beta ? { beta: true } : {}), ...(rej.length ? { rejected: rej, note: `Con ${rej.slice(0, 3).join(', ')} tu cuenta no la admitió: con esos modelos busca la herramienta del agente.` } : {}) }); continue; }
        if (k.id !== 'vision') { row(k, { state: 'tool', provider_label: 'La herramienta de búsqueda del agente', pocket: 'free', pocket_text: 'gratis', note: p.why === 'off' ? 'La búsqueda hecha por el modelo con tu plan está apagada: el agente busca con su propia herramienta (DuckDuckGo, o Tavily y Brave si pones su key).' : 'El agente busca con su propia herramienta (DuckDuckGo, o Tavily y Brave si pones su key): no depende del proveedor.' }); continue; }
        const g = C.gate('vision', { selected: sel, fixedRoute: agents.vision });
        if (g.mode === 'route') { row(k, { state: 'route', provider: AIP.canonical(agents.vision.provider) || agents.vision.provider, provider_label: AIP.label(agents.vision.provider), model: agents.vision.model, pocket: C.billingOf(agents.vision.provider), pocket_text: C.BILLING[C.billingOf(agents.vision.provider)].text }); continue; }
        const cv = [{ provider: 'bytgon_router', label: 'Bytgon API Router', ready: routerKey, tier: 2 }, { provider: 'openrouter', label: 'OpenRouter', ready: AIP.hasKey('openrouter'), tier: 3 }];
        const a = C.applyGate(cv, g); if (a.ask) { row(k, { state: 'ask', why: p.reason || null, options: C.options(cv) }); continue; }
        const c = (g.policy === 'any' ? [cv[1], cv[0]] : a.candidates).find((x) => x && x.ready);   /* el orden de siempre: OpenRouter y, si no, el Router */
        row(k, c ? { state: c.provider === 'bytgon_router' ? 'router' : 'other', provider: c.provider, provider_label: c.label, model: 'el modelo con visión más económico', pocket: 'balance', pocket_text: C.BILLING.balance.text, note: 'Solo cuando el modelo del chat no ve imágenes: si las ve, las lee él.' } : { state: 'none', why: 'Sin proveedor con visión: el modelo del chat tendrá que verlas por sí mismo.' }); continue;
      }
      /* voz, música y 3D: hoy los sirve el Router (y OpenAI la voz) */
      const fixed = agents[k.id] && agents[k.id].mode === 'fixed' ? agents[k.id] : null;
      const g = C.gate(k.id, { selected: sel, fixedRoute: fixed }); const cs = [...(fixed ? [{ provider: AIP.canonical(fixed.provider) || fixed.provider, label: AIP.label(fixed.provider), ready: true, tier: 1, model: fixed.model }] : []), { provider: 'bytgon_router', label: 'Bytgon API Router', ready: routerKey, tier: 2 }, ...(k.id === 'tts' ? [{ provider: 'openai', label: 'OpenAI', ready: AIP.hasKey('openai'), tier: 3 }] : [])];
      if (g.mode === 'selected') { row(k, { state: 'selected', provider: g.first.provider, provider_label: g.first.label, model: g.first.model, pocket: g.first.billing, pocket_text: C.BILLING[g.first.billing].text }); continue; }
      const a = C.applyGate(cs, g); if (a.ask) { row(k, { state: 'ask', why: g.reason || null, source: g.src || null, options: C.options(cs) }); continue; }
      const c = a.candidates.find((x) => x.ready); row(k, c ? { state: c.tier <= 1 ? 'route' : c.provider === 'bytgon_router' ? 'router' : 'other', provider: c.provider, provider_label: c.label, model: c.model || 'auto', pocket: C.billingOf(c.provider), pocket_text: C.BILLING[C.billingOf(c.provider)].text } : { state: 'none', why: 'Necesita el Bytgon Router (o un proveedor fijado en Enrutado).' });
    } catch (e) { row(k, { state: 'none', why: String((e && e.message) || e).slice(0, 160) }); }
  }
  const v = sel ? C.publicView(sel) : null;
  return { ok: true, selected: sel, label: sel ? AIP.label(sel) : '', subscription: !!(v && v.subscription), billing: v ? v.billing : null, billing_text: v ? v.billing_text : null, billing_long: v ? v.billing_long : null, policy: C.policy(), effective_policy: C.effectivePolicy(sel), policy_text: C.POLICY_TEXT[C.effectivePolicy(sel)], rows };
}
/** Qué sabe hacer un proveedor y qué modelos se pueden elegir para cada capacidad. */
async function capsOf(provider) {
  const C = await PVC(); if (!C) return { ok: false, error: 'Falta reiniciar Bytgon para estrenar esta parte.', stale: true };
  const id = AIP.canonical(provider); if (!id) return { ok: false, error: 'Proveedor desconocido' };
  const v = C.publicView(id); const G = await import('../lib/image-gen.js'); let PV = null; try { PV = (await import('../lib/pv-video.js')).default; } catch {}
  let chat = []; if (v.kinds.some((k) => k.ok && k.engine === 'chat') && v.configured) { try { const r = await AIP.listModels(id); chat = (r.models || []).map((m) => ({ id: m.id, name: m.name || null, vision: (m.caps || []).includes('vision') })); } catch {} }
  for (const k of v.kinds) {
    if (!k.ok) continue;
    if (k.id === 'web') k.models = [];   /* la búsqueda la hace el propio modelo del turno: no hay «modelo para buscar» que elegir */
    else if (k.engine === 'chat') k.models = (k.id === 'vision' ? chat.filter((m) => m.vision || !chat.some((x) => x.vision)) : chat).slice(0, 80).map((m) => ({ id: m.id, name: m.name }));
    else if (k.id === 'image' || k.id === 'image_edit') { const reg = G.IMAGE_PROVIDERS_REG[k.engine]; let live = []; try { if (reg && reg.dynamic) live = (await G.listImageModels(k.engine, { key: (G.resolveKey(k.engine, {}, process.env) || {}).key || null, env: process.env })) || []; } catch {} const ids = live.length && !live[0].fallback ? live.map((m) => m.id) : ((reg && reg.models) || []); k.models = ids.slice(0, 60).map((x) => ({ id: x })); if (reg && reg.freeModel) k.free_model = reg.freeModel; }
    else if (k.id === 'video' && PV) { const reg = PV.registry()[k.engine]; k.models = ((reg && reg.models) || []).slice(0, 60).map((x) => (typeof x === 'string' ? { id: x } : x)); if (reg && reg.freeModel) k.free_model = reg.freeModel; }
    else k.models = [];
  }
  return { ok: true, ...v };
}
/* los papeles del enrutado, con su texto (la matriz y sus valores los valida api/admin-providers.js) */
export const ROUTE_KINDS = [
  { id: 'code', label: 'Programar', desc: 'Escribir, revisar y depurar código', group: 'texto', icon: 'file-code' },
  { id: 'reasoning', label: 'Razonar', desc: 'Análisis difíciles, planes, matemáticas', group: 'texto', icon: 'lightbulb' },
  { id: 'research', label: 'Investigar', desc: 'Buscar, contrastar y resumir fuentes', group: 'texto', icon: 'telescope' },
  { id: 'writing', label: 'Redactar', desc: 'Textos largos, correos, artículos', group: 'texto', icon: 'pen-line' },
  { id: 'creative', label: 'Crear', desc: 'Ideas, guiones, nombres, estilo', group: 'texto', icon: 'sparkles' },
  { id: 'translation', label: 'Traducir', desc: 'Traducción y localización', group: 'texto', icon: 'languages' },
  { id: 'fast', label: 'Rápido', desc: 'Respuestas inmediatas y tareas cortas', group: 'texto', icon: 'zap' },
  { id: 'cheap', label: 'Económico', desc: 'Trabajo por lotes y resúmenes baratos', group: 'texto', icon: 'coins' },
  { id: 'vision', label: 'Visión', desc: 'Entender imágenes y capturas', group: 'texto', icon: 'scan-eye' },
  { id: 'game', label: 'Juego', desc: 'El cerebro de Bytgon en el juego', group: 'texto', icon: 'gamepad-2' },
  { id: 'image', label: 'Imágenes', desc: 'Generar y editar imágenes', group: 'medios', icon: 'image' },
  { id: 'video', label: 'Vídeo', desc: 'Generar vídeo', group: 'medios', icon: 'video' },
  { id: '3d', label: '3D', desc: 'Modelos tridimensionales', group: 'medios', icon: 'box' },
  { id: 'music', label: 'Música', desc: 'Canciones e instrumentales', group: 'medios', icon: 'music' },
  { id: 'tts', label: 'Voz', desc: 'Texto a voz', group: 'medios', icon: 'speech' },
  { id: 'utility', label: 'Utilidades', desc: 'Moderación y otras piezas', group: 'medios', icon: 'wrench' },
];

/* ───── modelos (credencial del servidor) ───── */
async function modelsOf(provider, { fresh = false } = {}) {
  const id = AIP.canonical(provider); if (!id) return { ok: false, provider, models: [], error: AIP.isRetired(provider) ? ((RETIRED_PROVIDERS[String(provider).toLowerCase()] || {}).note || 'Proveedor retirado.') : 'Proveedor desconocido', reason: 'unknown' };
  if (id === 'custom' || id === 'ollama') return { ok: false, provider: id, models: [], error: 'Este proveedor lleva la dirección dentro del modelo («URL|modelo»): no tiene catálogo.', reason: 'url_in_model' };
  const key = AIP.isAccountProvider(id) ? '' : (vault.firstKey(id) || '');
  if (!key && !AIP.isAccountProvider(id) && id !== 'bytgon_router' && id !== 'nvidia' && id !== 'openrouter') return { ok: false, provider: id, models: [], error: 'Añade una key de ' + AIP.label(id) + ' para ver sus modelos.', reason: 'no_key' };
  if (AIP.isAccountProvider(id) && !AIP.hasKey(id)) { const r = await CG.models({}); return { ok: true, provider: id, models: r.models.map((m) => ({ id: m.id, name: m.name, ctx: m.ctx, caps: ['tools', 'reasoning', ...(m.vision ? ['vision'] : [])], price_in: 0, price_out: 0, type: 'chat', plan: true, unverified: true })), note: 'Lista orientativa: conecta tu cuenta para ver los modelos reales de tu plan.', reason: 'not_connected' }; }
  try { const env = vault.readDotenv(); const list = await fetchProviderModels(id, key, { fresh, account: id === 'cloudflare' ? (env.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '') : undefined }); return { ok: true, provider: id, models: list, count: list.length }; }
  catch (e) { return { ok: false, provider: id, models: [], error: String((e && e.message) || e).slice(0, 300), reason: 'provider_error' }; }
}

/* ───── uso del plan ───── */
async function planUsage(days = 30) {
  const d = Math.min(400, Math.max(1, Number(days) || 30));
  /* el equivalente por API solo se calcula con un precio EXACTO de ese mismo modelo: el del catálogo vivo del ⭐ router (público).
     La tabla de precios antigua casa por prefijos y daría el precio de otro modelo: aquí no se usa. */
  try { await Promise.race([fetchProviderModels('bytgon_router', vault.firstKey('bytgon_router') || ''), new Promise((r) => setTimeout(r, 5000))]); } catch {}
  const evs = ledger.read({ days: d, provider: 'chatgpt_plan', limit: 20000 });
  const byModel = new Map(); const byDay = new Map(); let calls = 0, tin = 0, tout = 0, cached = 0, think = 0, errors = 0, limits = 0, equiv = 0, priced = 0;
  for (const e of evs) {
    if (e.ok === false) { errors++; if (/\[429\]|límite/i.test(String(e.err || ''))) limits++; continue; }
    calls++; tin += e.in || 0; tout += e.out || 0; cached += e.cache_read || 0; think += e.think || 0;
    const live = livePriceFor(e.model); const p = (live && (live.in || live.out)) ? live : null; let c = null;
    if (p && (p.in || p.out)) { const fresh = Math.max(0, (e.in || 0) - (e.cache_read || 0)); c = (fresh * p.in + (e.cache_read || 0) * p.in * 0.1 + (e.out || 0) * p.out) / 1e6; equiv += c; priced++; }
    const m = byModel.get(e.model) || { model: e.model, calls: 0, in: 0, out: 0, equiv: 0, priced: 0 }; m.calls++; m.in += e.in || 0; m.out += e.out || 0; if (c != null) { m.equiv += c; m.priced++; } byModel.set(e.model, m);
    const k = new Date(e.ts).toISOString().slice(0, 10); const dd = byDay.get(k) || { day: k, calls: 0, in: 0, out: 0 }; dd.calls++; dd.in += e.in || 0; dd.out += e.out || 0; byDay.set(k, dd);
  }
  return { ok: true, days: d, calls, in: tin, out: tout, cache_read: cached, think, errors, limits,
    /* lo que habrían costado esos tokens por API, SOLO de las llamadas cuyo modelo tiene precio exacto en el catálogo vivo del router */
    api_equivalent: priced ? { usd: Math.round(equiv * 1e4) / 1e4, calls_priced: priced, calls_total: calls } : null,
    models: [...byModel.values()].sort((a, b) => b.calls - a.calls).map((m) => ({ ...m, equiv: m.priced ? Math.round(m.equiv * 1e4) / 1e4 : null })), series: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)), usage_url: CG.USAGE_URL };
}

/* ───── propuestas de enrutado ───── */
const TEXT_KINDS = ['code', 'reasoning', 'research', 'writing', 'creative', 'translation', 'fast', 'cheap'];
async function presetPreview(id, current) {
  const cur = (current && current.agents) || {}; const next = { ...cur };
  if (id === 'clear') { for (const k of Object.keys(next)) delete next[k]; }
  else if (id === 'plan_all' || id === 'plan_think') {
    const st = CG.ready(); if (!st.ok) return { ok: false, error: st.reason };
    const ms = (await CG.models({})).models; if (!ms.length) return { ok: false, error: 'No hay modelos del plan que proponer.' };
    const strong = CG.defaultModel(); const light = (ms.find((m) => /luna|mini|nano|lite|flash|small/i.test(m.id)) || ms[ms.length - 1] || { id: strong }).id; const eyes = (ms.find((m) => m.vision && m.id === strong) || ms.find((m) => m.vision) || null);
    const kinds = id === 'plan_all' ? TEXT_KINDS : ['code', 'reasoning', 'research'];
    for (const k of kinds) next[k] = { mode: 'fixed', provider: 'chatgpt_plan', model: (k === 'fast' || k === 'cheap') ? light : strong };
    if (id === 'plan_all' && eyes) next.vision = { mode: 'fixed', provider: 'chatgpt_plan', model: eyes.id };
  } else return { ok: false, error: 'Propuesta desconocida' };
  const changes = [];
  for (const k of new Set([...Object.keys(cur), ...Object.keys(next)])) { const a = cur[k], b = next[k]; const sa = a ? a.provider + ':' + a.model : ''; const sb = b ? b.provider + ':' + b.model : ''; if (sa !== sb) changes.push({ kind: k, from: a ? { provider: a.provider, model: a.model } : null, to: b ? { provider: b.provider, model: b.model } : null }); }
  return { ok: true, id, agents: next, changes };
}

const errOut = (res, e) => {
  if (e instanceof OAuthError) return json(res, e.retryable ? 503 : 400, { ok: false, error: e.message, code: e.code, retryable: !!e.retryable });
  if (e instanceof PlanError) return json(res, 400, { ok: false, error: e.message, code: e.code || e.kind, kind: e.kind });
  return json(res, e && e.status ? e.status : 500, { ok: false, error: String((e && e.message) || e).slice(0, 400) });
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let who; try { who = await auth(req); } catch (e) { return json(res, 401, { ok: false, error: e.message || 'Sin sesión' }); }
  /* actualizado sin reiniciar: el proceso aún tiene en memoria el registro y el catálogo anteriores. Se dice claro en vez de fallar raro. */
  if (!(typeof AIP.isAccountProvider === 'function' && AP.RETIRED_PROVIDERS)) return json(res, 503, { ok: false, stale: true, error: 'Bytgon se actualizó pero el servicio aún no se ha reiniciado. Reinícialo para estrenar el panel nuevo de Proveedores; mientras tanto puedes usar el panel clásico.' });
  const url = new URL(req.url, 'http://x'); const q = Object.fromEntries(url.searchParams);
  try {
    if (req.method === 'GET') {
      const action = q.action || 'state';
      if (action === 'state') return json(res, 200, await state(req, who));
      if (action === 'models') return json(res, 200, await modelsOf(q.provider || '', { fresh: q.fresh === '1' }));
      if (action === 'plan_usage') return json(res, 200, await planUsage(q.days));
      if (action === 'attempt') { const a = CG.attemptStatus(String(q.id || '')); return json(res, 200, { ok: true, ...(a.status === 'gone' ? CN.attemptStatus(String(q.id || '')) : a) }); }
      if (action === 'health') return json(res, 200, { ok: true, health: HEALTH.last(), running: HEALTH.running() });
      if (action === 'chatgpt') return json(res, 200, { ok: true, chatgpt: CG.status() });
      if (action === 'media') return json(res, 200, await mediaNow(q.selected || '', q.model || null));   /* v209 */
      if (action === 'caps') return json(res, 200, await capsOf(q.provider || ''));
      return json(res, 400, { ok: false, error: 'Acción desconocida: ' + action });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Método no admitido' });
    const b = await readBody(req); const action = String(b.action || q.action || '');
    const person = () => { if (who.internal) throw Object.assign(new Error('Esta acción la tiene que hacer una persona con sesión en el panel (no el agente ni una tarea).'), { status: 403 }); };

    /* ── plan de ChatGPT ── */
    if (action === 'chatgpt_start') { person(); const r = await CG.start({ accountId: b.account ? String(b.account) : null, local: isLocalRequest(req) && b.paste !== true }); return json(res, 200, { ok: true, ...r }); }
    if (action === 'chatgpt_complete') { person(); const acc = await CG.complete({ pasted: String(b.pasted || '') }); return json(res, 200, { ok: true, account: acc, chatgpt: CG.status() }); }
    if (action === 'chatgpt_cancel') { person(); CG.cancel(String(b.attempt || '')); return json(res, 200, { ok: true }); }
    if (action === 'chatgpt_signout') { person(); const r = await CG.signOut(String(b.id || ''), { forget: b.forget === true }); return json(res, 200, { ...r, chatgpt: CG.status() }); }
    if (action === 'chatgpt_activate') { person(); CG.setActive(String(b.id || '')); return json(res, 200, { ok: true, chatgpt: CG.status() }); }
    if (action === 'chatgpt_rename') { person(); CG.rename(String(b.id || ''), b.label); return json(res, 200, { ok: true, chatgpt: CG.status() }); }
    if (action === 'chatgpt_default_model') { person(); const r = CG.setDefaultModel(b.model); return json(res, 200, { ...r, chatgpt: CG.status() }); }
    if (action === 'chatgpt_welcome_ack') { CG.ackWelcome(String(b.id || '')); return json(res, 200, { ok: true }); }
    if (action === 'chatgpt_import') { person(); const acc = await CG.importCredential(b.json); return json(res, 200, { ok: true, account: acc, chatgpt: CG.status() }); }
    if (action === 'chatgpt_test') { person(); const r = await CG.test({ model: String(b.model || '') }); return json(res, 200, { ...r, chatgpt: CG.status() }); }

    /* ── OpenRouter con tu cuenta ── */
    if (action === 'openrouter_start') { person(); const r = CN.openrouterStart({ origin: publicOrigin(req), label: 'Bytgon' }); return json(res, 200, { ok: true, ...r }); }
    if (action === 'openrouter_complete') { person(); const r = await CN.openrouterComplete({ code: String(b.code || ''), state: String(b.state || ''), by: who.email }); return json(res, 200, { ok: true, ...r, keys: vault.list('openrouter') }); }

    /* ── v209 · medios: capacidades por proveedor y norma de gasto ── */
    if (action === 'caps_save') { person(); const C = await PVC(); if (!C) return json(res, 503, { ok: false, stale: true, error: 'Falta reiniciar Bytgon.' }); const patch = {}; if ('on' in b) patch.on = b.on === null ? null : b.on === true; if ('model' in b) patch.model = b.model == null ? '' : String(b.model); C.setPref(String(b.provider || ''), String(b.kind || ''), patch);
      if (AIP.canonical(String(b.provider || '')) === 'chatgpt_plan' && String(b.kind || '') === 'web' && patch.on === true) { try { if (typeof CG.resetWeb === 'function') CG.resetWeb(); } catch {} }   /* encenderla de nuevo = volver a probarla */
      return json(res, 200, await capsOf(String(b.provider || ''))); }
    if (action === 'policy_save') { person(); const C = await PVC(); if (!C) return json(res, 503, { ok: false, stale: true, error: 'Falta reiniciar Bytgon.' }); C.setPolicy(String(b.fallback || '')); return json(res, 200, { ok: true, policy: C.policy() }); }

    /* ── respaldo, salud, propuestas, prueba ── */
    if (action === 'failover_save') { person(); PF.save({ enabled: b.enabled === true, chain: b.chain, on: b.on }); return json(res, 200, { ok: true, failover: PF.view() }); }
    if (action === 'health_run') { const r = await HEALTH.run({ providers: Array.isArray(b.providers) ? b.providers : null, deep: b.deep === true && !who.internal }); return json(res, 200, { ok: true, health: r }); }
    if (action === 'preset_preview') { const routing = await readRoutingFromRepo({ maxAgeMs: 0 }); return json(res, 200, await presetPreview(String(b.id || ''), routing)); }
    if (action === 'test_model') { person(); const D = await import('../lib/tl-diag.js'); const p = AIP.canonical(b.provider); if (!p) return json(res, 400, { ok: false, error: 'Proveedor desconocido' }); const model = String(b.model || '').trim() || (await AIP.defaultModel(p, { live: true })).model; if (!model) return json(res, 400, { ok: false, error: 'Indica el modelo que quieres probar.' }); const r = await D.pingProvider(p, model, { timeoutMs: 45000 }); return json(res, 200, { ok: !!r.ok, ms: r.ms || 0, provider: p, model, ...(r.ok ? { text: String(r.text || '').slice(0, 120) } : { error: String((r.error && (r.error.message || r.error.t)) || 'sin respuesta').slice(0, 400), status: r.status || 0 }) }); }
    return json(res, 400, { ok: false, error: 'Acción desconocida: ' + action });
  } catch (e) { return errOut(res, e); }
}

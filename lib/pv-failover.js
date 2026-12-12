// lib/pv-failover.js — 🐲 Bytgon · v207 · RESPALDO ENTRE PROVEEDORES («si este se queda sin límite o se cae, sigue con aquel»)
// =====================================================================
// Hasta la v206 una conversación se quedaba parada cuando el proveedor elegido respondía «sin saldo», «límite alcanzado» o estaba
// caído: había que ir al selector, cambiar de proveedor y repetir la petición. Con el plan de ChatGPT eso es cotidiano (los planes
// tienen ventanas de uso). Aquí vive la regla, que el DUEÑO configura en Proveedores → Respaldo (apagado por defecto):
//
//   settings.failover = { enabled, chain:[{provider, model}], on:{ limit, auth, down } }
//
//   · solo se conmuta ante: límite/cuota/saldo (limit), credencial rechazada o sesión caducada (auth) o proveedor caído / error de
//     red (down). Nunca por un error del modelo, de las herramientas o de contexto: eso no lo arregla otro proveedor;
//   · nunca si la respuesta ya había empezado a escribirse (se duplicaría) ni si el usuario pausó;
//   · se respeta el orden de la cadena, saltando el proveedor que falló y los que no tienen credencial;
//   · un proveedor que acaba de dar «límite» se salta durante 10 minutos (no se le pregunta en cada paso del agente).
// OpenAI pide que el paso a otra forma de pago sea una decisión del usuario y visible: por eso es una opción explícita, apagada de
// fábrica, y cada conmutación se anuncia en el chat y queda en el libro de uso a nombre de quien respondió.
// Sin red ni credenciales: solo decide. Quien ejecuta es api/admin-ai.js.
// =====================================================================
import store from './pv-store.js';
import AIP from './ai-providers.js';

export const PV_FAILOVER_BUILD = '207.0';
const SKIP_MS = 10 * 60e3;
const _skip = new Map();   // proveedor → { until, why }

export function defaults() { return { enabled: false, chain: [], on: { limit: true, auth: true, down: true } }; }
/** Ajustes saneados (nunca lanza). */
export function settings() {
  let raw = null; try { raw = store.settings().failover; } catch {}
  const d = defaults(); if (!raw || typeof raw !== 'object') return d;
  const chain = [];
  for (const e of Array.isArray(raw.chain) ? raw.chain : []) { if (!e || !e.provider) continue; const p = AIP.canonical(e.provider); if (!p || chain.some((x) => x.provider === p && x.model === String(e.model || ''))) continue; chain.push({ provider: p, model: String(e.model || '').slice(0, 200) }); if (chain.length >= 5) break; }
  return { enabled: raw.enabled === true && chain.length > 0, chain, on: { limit: !(raw.on && raw.on.limit === false), auth: !(raw.on && raw.on.auth === false), down: !(raw.on && raw.on.down === false) } };
}
export function save(input) {
  const cur = settings(); const next = { enabled: input && input.enabled === true, chain: [], on: { ...cur.on, ...((input && input.on) || {}) } };
  for (const e of Array.isArray(input && input.chain) ? input.chain : []) { if (!e || !e.provider) continue; const p = AIP.canonical(e.provider); if (!p) continue; if (next.chain.some((x) => x.provider === p && x.model === String(e.model || '').trim())) continue; next.chain.push({ provider: p, model: String(e.model || '').trim().slice(0, 200) }); if (next.chain.length >= 5) break; }
  next.on = { limit: next.on.limit !== false, auth: next.on.auth !== false, down: next.on.down !== false };
  if (!next.chain.length) next.enabled = false;
  store.setSettings({ failover: next });
  return settings();
}

/** Motivo por el que un error admite respaldo: 'limit' | 'auth' | 'down' | null. `classify` = clasificador de texto del agente. */
export function reasonOf(err, classify = null) {
  if (!err || err.name === 'AbortError') return null;
  if (err.started) return null;
  const k = err.kind;
  if (k === 'limit') return 'limit';
  if (k === 'reauth' || k === 'not_connected' || k === 'policy' || k === 'not_eligible') return 'auth';
  if (k === 'unavailable' || k === 'network') return 'down';
  if (k === 'model' || k === 'invalid' || k === 'incomplete' || k === 'interrupted' || k === 'unsupported') return null;
  let c = k; if (!c && typeof classify === 'function') { try { c = classify(String(err.message || '')); } catch { c = null; } }
  if (c === 'balance' || c === 'daily') return 'limit';   /* v253 · clases por código de los fallos del ⭐ Router (lib/pa-fallos.js): como «cuota» */
  if (c === 'quota') return 'limit';
  if (c === 'auth') return 'auth';
  if (c === 'network') return 'down';
  return null;
}
export function noteFailure(provider, reason) { const p = AIP.canonical(provider); if (p && reason === 'limit') _skip.set(p, { until: Date.now() + SKIP_MS, why: reason }); }
export function noteSuccess(provider) { const p = AIP.canonical(provider); if (p) _skip.delete(p); }
/** ¿Conviene ir directamente al respaldo sin preguntar al proveedor principal? (acaba de dar «límite») */
export function shouldSkip(provider) { const p = AIP.canonical(provider); const s = p && _skip.get(p); if (!s) return null; if (Date.now() > s.until) { _skip.delete(p); return null; } const cfg = settings(); if (!cfg.enabled || !cfg.on[s.why]) return null; return s; }
/**
 * Proveedores a probar, en orden, tras un fallo: [{ provider, model, label }]. Vacío = no hay respaldo (apagado, motivo no cubierto,
 * cadena sin credenciales…). No toca la red.
 */
export function plan({ error = null, reason = null, provider = '', classify = null } = {}) {
  const cfg = settings(); if (!cfg.enabled) return [];
  const why = reason || reasonOf(error, classify); if (!why || !cfg.on[why]) return [];
  const failed = AIP.canonical(provider);
  const out = [];
  for (const e of cfg.chain) {
    if (e.provider === failed) continue;
    if (!AIP.hasKey(e.provider)) continue;
    const s = _skip.get(e.provider); if (s && Date.now() <= s.until) continue;
    if (!e.model) continue;
    out.push({ provider: e.provider, model: e.model, label: AIP.label(e.provider), reason: why });
    if (out.length >= 3) break;
  }
  return out;
}
export const REASON_TEXT = { limit: 'llegó a su límite de uso', auth: 'rechazó la credencial o la sesión caducó', down: 'no responde' };
/** Vista para el panel: ajustes + qué eslabones tienen credencial ahora mismo. */
export function view() { const cfg = settings(); return { ...cfg, chain: cfg.chain.map((e) => ({ ...e, label: AIP.label(e.provider), ready: AIP.hasKey(e.provider), paused_until: (_skip.get(e.provider) || {}).until || null })), paused: [..._skip.entries()].filter(([, s]) => Date.now() <= s.until).map(([p, s]) => ({ provider: p, until: s.until, why: s.why })) }; }
export function _reset() { _skip.clear(); }

export default { PV_FAILOVER_BUILD, defaults, settings, save, reasonOf, noteFailure, noteSuccess, shouldSkip, plan, view, REASON_TEXT, _reset };

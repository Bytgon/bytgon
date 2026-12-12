// lib/pv-connect.js — 🐲 Bytgon · v207 · CONECTAR CON TU CUENTA en los proveedores que lo ofrecen oficialmente (sin pegar keys)
// =====================================================================
// OpenRouter · «OAuth PKCE» (openrouter.ai/docs/guides/overview/auth/oauth, leído el 13-nov-2026): el usuario autoriza en
// openrouter.ai y OpenRouter crea una key SUYA para esta aplicación; el gasto va a su cuenta. No hay registro previo de cliente.
//   Antes (v46.9) todo ocurría en el navegador y la key acababa en su localStorage: cada dispositivo tenía la suya y el servidor
//   (tareas programadas, otros dispositivos) no la veía. Ahora el canje lo hace el SERVIDOR —el verificador PKCE no sale de él— y la
//   key va al almacén de siempre (.env, lib/provider-keys.js), marcada como «cuenta conectada».
//     start({ origin })        → { url, attempt }        la página vuelve a <origin>/nexus.html?oauth=openrouter&code=…&state=…
//     complete({ code, state }) → entrada pública de la key (sin secreto)
// El resto de compañías: ver README_PROVEEDORES.md («Qué se puede conectar con lo que ya pagas») — solo se implementa lo que cada
// una permite por escrito. Anthropic y Google prohíben expresamente usar sus suscripciones desde aplicaciones de terceros.
// =====================================================================
import OA, { OAuthError } from './pv-oauth.js';
import vault from './provider-keys.js';

export const PV_CONNECT_BUILD = '207.0';
const loop = (v) => { const s = String(v || '').trim().replace(/\/+$/, ''); return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(s) ? s : ''; };
/* destino real fijo; solo se puede desviar a un simulador en 127.0.0.1 (bancos) */
export const openrouterBase = () => loop(process.env.BYTGON_OPENROUTER_BASE) || 'https://openrouter.ai';

export function openrouterStart({ origin = '', label = 'Bytgon' } = {}) {
  const o = String(origin || '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+$/i.test(o)) throw new OAuthError('origin_unknown', 'No sé cuál es la dirección pública de este Bytgon para que OpenRouter vuelva a ella. Abre el panel por su dirección normal e inténtalo de nuevo.');
  const { verifier, challenge } = OA.pkce(); const state = OA.randomToken(24);
  const at = OA.addAttempt({ provider: 'openrouter', state, verifier, nonce: null, origin: o });
  const cb = o + '/nexus.html?oauth=openrouter';
  const q = new URLSearchParams({ callback_url: cb, code_challenge: challenge, code_challenge_method: 'S256', key_label: String(label).slice(0, 40), state });
  return { attempt: at.id, url: openrouterBase() + '/auth?' + q.toString(), callback: cb, expires_at: OA.attemptExpiresAt(at) };
}
export async function openrouterComplete({ code = '', state = '', by = '' } = {}) {
  const at = OA.attemptByState(state);
  if (!at || at.provider !== 'openrouter') throw new OAuthError('state_unknown', 'Ese regreso de OpenRouter no corresponde a ningún intento en curso (caducan a los 15 minutos). Pulsa «Conectar con OpenRouter» otra vez.');
  if (at.status === 'done') return at.result;
  if (at.status !== 'pending' || at.busy) throw new OAuthError('state_used', 'Ese intento ya se procesó.');
  const c = String(code || '').trim(); if (!c) throw new OAuthError('code_missing', 'OpenRouter no devolvió el código de autorización.');
  at.busy = true;
  try {
    let r, json = null, text = '';
    try { r = await fetch(openrouterBase() + '/api/v1/auth/keys', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'Bytgon/207 (self-hosted)' }, body: JSON.stringify({ code: c, code_verifier: at.verifier, code_challenge_method: 'S256' }), signal: AbortSignal.timeout(20000), redirect: 'error' }); text = await r.text(); try { json = JSON.parse(text); } catch {} }
    catch (e) { throw new OAuthError('network', 'No se pudo contactar con OpenRouter para terminar la conexión. Inténtalo de nuevo.', { retryable: true }); }
    const key = json && typeof json.key === 'string' ? json.key.trim() : '';
    if (!r.ok || !key) throw new OAuthError('exchange_failed', 'OpenRouter no entregó la key (' + r.status + '). ' + OA.oauthErrorText(json, text) + ' El código dura 10 minutos y vale una sola vez: vuelve a pulsar «Conectar».');
    const entry = vault.add('openrouter', key, { label: 'Cuenta conectada (OAuth)', by: String(by || '').slice(0, 120), sso: true, account: (json && (json.user_id || json.user)) ? String(json.user_id || json.user).slice(0, 80) : 'openrouter', primary: true, replace_sso: true });
    const pub = { provider: 'openrouter', key: { id: entry.id, prefix: entry.prefix, label: entry.label, sso: true } };
    OA.finishAttempt(at, { result: pub });
    console.log('[proveedores] OpenRouter: cuenta conectada por OAuth (key ' + entry.id + ')');
    return pub;
  } catch (e) { if (e instanceof OAuthError && e.retryable) at.busy = false; else OA.finishAttempt(at, { error: e }); throw e; }
}
export function attemptStatus(id) { const at = OA.attemptById(id); if (!at) return { status: 'gone' }; return { status: at.status, error: at.error, result: at.result || null, provider: at.provider }; }

export default { PV_CONNECT_BUILD, openrouterBase, openrouterStart, openrouterComplete, attemptStatus };

// /api/admin-keys.js — 🐲 Bytgon · v190 · KEYS DE PROVEEDORES EN EL SERVIDOR (.env) · varias por proveedor · sin secretos hacia el cliente
//
//   GET  ?action=list                                   → { providers: { id: { label, env, count, keys:[{id,prefix,len,label,added_at,last_ok…}], extras } } }
//   POST ?action=add      {provider, key, label?, verify?, primary?} → añade (dedupe) y, si verify, la prueba de verdad contra el proveedor
//   POST ?action=remove   {provider, id}                → borra esa key (por id = hash corto, nunca por valor)
//   POST ?action=remove_all {provider}
//   POST ?action=primary  {provider, id}                → esa key pasa a ser la principal (primera en rotación)
//   POST ?action=verify   {provider, id?}               → prueba real (latencia + nº de modelos); sin id prueba la principal
//   POST ?action=import   {keys:{provider: 'k1\nk2'|[…]}} → migración desde el localStorage del panel
//   POST ?action=extra    {provider, name, value}       → variables auxiliares (CLOUDFLARE_ACCOUNT_ID…)
//
// Auth: Firebase admin / Pase de Casa (igual que el resto del panel) o x-cron-secret.
export const config = { runtime: 'nodejs', maxDuration: 30 };
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import vault from '../lib/provider-keys.js';

function json(res, status, body) { res.statusCode = status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(body)); }
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  return await new Promise((resolve, reject) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 1e6) { reject(new Error('body too large')); try { req.destroy(); } catch {} } }); req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } }); req.on('error', reject); });
}
async function verifyStored(provider, id) {
  const keys = vault.keysOf(provider); if (!keys.length) return { ok: false, error: 'Sin keys guardadas para ' + provider };
  const k = id ? keys.find((x) => vault.idOf(x) === String(id)) : keys[0];
  if (!k) return { ok: false, error: 'Esa key no existe' };
  const { verifyKey } = await import('./admin-providers.js');
  const extras = vault.extrasOf(provider); const env = vault.readDotenv();
  const out = await verifyKey({ provider, key: k, account: extras.account && extras.account.present ? (env.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID) : undefined });
  try { vault.noteVerify(provider, vault.idOf(k), out.ok, out.error); } catch {}
  /* v190.1 · key de organización de Anthropic sin workspace: el panel enseña el campo Workspace ID */
  const hint = !out.ok && /workspace/i.test(String(out.error || '')) ? 'workspace' : undefined;
  return { ...out, id: vault.idOf(k), prefix: vault.maskKey(k), ...(hint ? { hint } : {}) };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Cron-Secret');
  if (req.method === 'OPTIONS') return json(res, 204, {});
  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || '';
  const cronSecret = process.env.CRON_SECRET || ''; const gotCron = req.headers['x-cron-secret'] || '';
  let email = 'cron@system';
  if (!(cronSecret && gotCron && gotCron === cronSecret)) {
    try { const a = await verifyFirebaseHeaderOrThrow(req); email = a.email; } catch (e) { return json(res, 401, { ok: false, error: e.message }); }
  }
  try {
    if (action === 'list') return json(res, 200, { ok: true, providers: vault.summary(), known: Object.keys(vault.PROVIDERS) });
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' });
    const b = await readBody(req);
    const provider = String(b.provider || '').toLowerCase().replace(/-/g, '_');
    if (action === 'add') {
      if (!provider) return json(res, 400, { ok: false, error: 'provider requerido' });
      const entry = vault.add(provider, b.key, { label: b.label, by: email, primary: !!b.primary });
      let verify = null;
      if (b.verify) { try { verify = await verifyStored(provider, entry.id); } catch (e) { verify = { ok: false, error: e.message }; } }
      return json(res, 200, { ok: true, key: vault.list(provider).find((k) => k.id === entry.id) || entry, keys: vault.list(provider), verify });
    }
    if (action === 'remove') { const r = vault.remove(provider, b.id); return json(res, 200, { ok: true, ...r, keys: vault.list(provider) }); }
    if (action === 'remove_all') { vault.removeAll(provider); return json(res, 200, { ok: true, keys: [] }); }
    if (action === 'primary') { const keys = vault.setPrimary(provider, b.id); return json(res, 200, { ok: true, keys }); }
    if (action === 'verify') { const r = await verifyStored(provider, b.id); return json(res, 200, r); }
    if (action === 'import') { const r = vault.importMap(b.keys || {}, { by: email + ' (migración)' }); return json(res, 200, { ok: true, ...r, providers: vault.summary() }); }
    if (action === 'extra') { const r = vault.setExtra(provider, String(b.name || ''), b.value); return json(res, 200, { ok: true, ...r }); }
    return json(res, 400, { ok: false, error: 'Unknown action: ' + action });
  } catch (e) {
    return json(res, e.status || 500, { ok: false, error: e.message });
  }
}

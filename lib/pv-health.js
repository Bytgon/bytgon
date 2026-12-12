// lib/pv-health.js — 🐲 Bytgon · v207 · «COMPROBAR TODO»: ¿responde cada proveedor conectado, y en cuánto tiempo?
// =====================================================================
// Una pasada sobre todos los proveedores con credencial en este servidor. Por defecto es GRATIS: pide a cada uno su lista de
// modelos con la key guardada (una petición real que valida la credencial y mide la latencia, sin generar nada). El plan de
// ChatGPT se comprueba con su sesión. Opcionalmente —y solo si se pide, porque gasta unos pocos tokens o una petición mínima del
// plan— hace además una pregunta de una palabra al modelo por defecto de cada uno («prueba de respuesta»).
// El resultado se guarda en data/providers/health.local.json (sin secretos) para pintarlo al abrir el panel, y la verificación de
// cada key queda anotada en sus metadatos (lib/provider-keys.js). Nunca lanza.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import vault from './provider-keys.js';
import AIP from './ai-providers.js';
import store from './pv-store.js';

export const PV_HEALTH_BUILD = '207.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const FILE = () => path.join(ROOT(), 'data', 'providers', 'health.local.json');
let _running = null;

export function last() { try { const j = JSON.parse(fs.readFileSync(FILE(), 'utf8')); return j && typeof j === 'object' ? j : null; } catch { return null; } }
function save(doc) { try { const f = FILE(); store.ensureDir(); const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), { mode: 0o600 }); fs.renameSync(tmp, f); } catch {} }
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rj) => { const t = setTimeout(() => rj(new Error(what + ' tarda demasiado (más de ' + Math.round(ms / 1000) + ' s)')), ms); t.unref && t.unref(); })]);

async function checkOne(id, { deep = false } = {}) {
  const t0 = Date.now(); const out = { id, label: AIP.label(id), ok: false, ms: 0, models: null, error: null, at: new Date().toISOString() };
  try {
    const M = await import('../api/admin-providers.js');
    if (AIP.isAccountProvider(id)) { const r = await withTimeout(M.verifyKey({ provider: id }), 20000, out.label); Object.assign(out, { ok: !!r.ok, ms: r.ms || Date.now() - t0, models: r.models ?? null, error: r.ok ? null : String(r.error || 'sin respuesta').slice(0, 300), account: true }); }
    else {
      const keys = vault.keysOf(id); if (!keys.length) return { ...out, error: 'sin credencial', skipped: true };
      const env = vault.readDotenv();
      const r = await withTimeout(M.verifyKey({ provider: id, key: keys[0], account: id === 'cloudflare' ? (env.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID) : undefined }), 20000, out.label);
      Object.assign(out, { ok: !!r.ok, ms: r.ms || Date.now() - t0, models: r.models ?? null, error: r.ok ? null : String(r.error || 'sin respuesta').slice(0, 300), keys: keys.length, ...(r.note ? { note: r.note } : {}) });
      try { vault.noteVerify(id, vault.idOf(keys[0]), out.ok, out.error); } catch {}
    }
    if (deep && out.ok) {
      const D = await import('./tl-diag.js'); const dm = await AIP.defaultModel(id, { live: true });
      if (dm.model) { const p = await withTimeout(D.pingProvider(id, dm.model, { timeoutMs: 30000 }), 40000, out.label); out.reply = { ok: !!p.ok, ms: p.ms || 0, model: dm.model, ...(p.ok ? { text: String(p.text || '').slice(0, 60) } : { error: String((p.error && (p.error.message || p.error.t)) || 'sin respuesta').slice(0, 240) }) }; }
      else out.reply = { ok: false, ms: 0, model: '', error: 'no hay un modelo por defecto que probar' };
    }
  } catch (e) { out.ok = false; out.ms = Date.now() - t0; out.error = String((e && e.message) || e).slice(0, 300); }
  return out;
}
/** Comprueba los proveedores indicados (o todos los que tienen credencial). { at, deep, ms, results:[…], ok, failed }. */
export function run({ providers = null, deep = false } = {}) {
  if (_running) return _running;
  _running = (async () => {
    const t0 = Date.now();
    const all = AIP.chatProviderIds().filter((id) => id !== 'ollama' && id !== 'custom' && AIP.hasKey(id));
    const ids = Array.isArray(providers) && providers.length ? providers.map((p) => AIP.canonical(p)).filter((p) => p && all.includes(p)) : all;
    const results = []; let i = 0;
    const worker = async () => { while (i < ids.length) { const id = ids[i++]; results.push(await checkOne(id, { deep })); } };
    await Promise.all(Array.from({ length: Math.min(6, Math.max(1, ids.length)) }, worker));
    results.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    const prev = last(); const merged = new Map(((prev && prev.results) || []).map((r) => [r.id, r])); for (const r of results) merged.set(r.id, r);
    const doc = { at: new Date().toISOString(), deep: !!deep, ms: Date.now() - t0, results: [...merged.values()].filter((r) => all.includes(r.id)), ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, checked: results.map((r) => r.id) };
    save(doc); return doc;
  })().finally(() => { _running = null; });
  return _running;
}
export const running = () => !!_running;

export default { PV_HEALTH_BUILD, last, run, running };

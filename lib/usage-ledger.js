// lib/usage-ledger.js — 🐲 Bytgon · v189 · LIBRO DE USO ÚNICO (disco primero) para TODAS las llamadas de IA
// =====================================================================
// Antes (v46.9): el servidor emitía los eventos de uso por SSE y era el PANEL quien los subía a GitHub
// (data/ai-usage/YYYY-MM.jsonl) cada 90 s → si el panel no estaba abierto, GitHub no respondía o la
// llamada no era de chat (imagen, vídeo, 3D, voz, música, avatar, estudio), NO se anotaba nada: el
// último evento del libro era del 22-09-2026 y solo había chat. Ahora:
//   · el SERVIDOR anota cada llamada en disco (BYTGON_PROJECT_ROOT/data/ai-usage/YYYY-MM.jsonl) en el
//     momento (append atómico, un JSON por línea, dedupe por id), sin GitHub de por medio;
//   · mismo esquema que siempre (id, ts, provider, model, purpose, in, out, cost, est, ms, ok, conv, err,
//     src) + campos nuevos: kind (chat|image|video|3d|music|tts|stt|utility|vision|embedding), exact
//     (coste real informado por el proveedor/router), request_id, units (imágenes, segundos, caracteres…),
//     meta (opciones usadas: calidad, tamaño…), user (correo del dueño si se conoce);
//   · lectura por rango de días con filtros, y agregados (por día, proveedor, modelo, tipo, propósito)
//     para el Nexus y para usage_report;
//   · la acción usage_append del panel sigue existiendo (compatibilidad): escribe aquí mismo.
// Sin dependencias. Español.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const DIR = () => path.join(ROOT(), 'data', 'ai-usage');
export const KINDS = ['chat', 'image', 'video', '3d', 'music', 'tts', 'stt', 'utility', 'vision', 'embedding', 'moderation', 'other'];
const monthKey = (ts) => { const d = new Date(ts || Date.now()); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
export function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

/** normaliza un evento (nunca lanza; null si no tiene ni proveedor ni modelo) */
export function sanitizeEvent(e) {
  if (!e || typeof e !== 'object') return null;
  const kind = KINDS.includes(String(e.kind || '').toLowerCase()) ? String(e.kind).toLowerCase() : (/^(image|video|3d|music|tts|stt|utility|vision|embedding|moderation)/.test(String(e.purpose || '')) ? String(e.purpose).split(':')[0] : 'chat');
  const ev = {
    id: String(e.id || newId()).slice(0, 40),
    ts: num(e.ts, Date.now()) || Date.now(),
    provider: String(e.provider || '').toLowerCase().slice(0, 40),
    model: String(e.model || '').slice(0, 200),
    purpose: String(e.purpose || kind).slice(0, 60),
    kind,
    in: Math.max(0, Math.round(num(e.in))),
    out: Math.max(0, Math.round(num(e.out))),
    cost: Math.max(0, Math.round(num(e.cost) * 1e6) / 1e6),
    est: e.exact === true ? false : e.est !== false,
    exact: e.exact === true,
    ms: Math.max(0, Math.round(num(e.ms))),
    ok: e.ok !== false,
    ...(e.conv ? { conv: String(e.conv).slice(0, 80) } : {}),
    ...(e.err ? { err: String(e.err).slice(0, 200) } : {}),
    ...(e.src ? { src: String(e.src).slice(0, 30) } : {}),
    ...(e.request_id ? { request_id: String(e.request_id).slice(0, 80) } : {}),
    ...(e.user ? { user: String(e.user).slice(0, 120) } : {}),
    ...(e.units && typeof e.units === 'object' ? { units: Object.fromEntries(Object.entries(e.units).filter(([k, v]) => Number.isFinite(Number(v))).slice(0, 8).map(([k, v]) => [String(k).slice(0, 20), Number(v)])) } : {}),
    ...(e.meta && typeof e.meta === 'object' ? { meta: JSON.parse(JSON.stringify(e.meta).slice(0, 1200).replace(/[^\x00-\x7F -￿]/g, '')) } : {}),
    ...(e.turn ? { turn: String(e.turn).slice(0, 60) } : {}),
    ...(e.label ? { label: String(e.label).slice(0, 120) } : {}),
    ...(e.unknown ? { unknown: true } : {}), ...(e.live ? { live: true } : {}), ...(e.provisional ? { provisional: true } : {}),
    /* v204 · desglose de caché de cada llamada (Motor 2): lo no cacheado, lo leído, lo escrito (y a qué duración), el razonamiento */
    ...(Number.isFinite(Number(e.fresh)) && e.fresh !== undefined ? { fresh: Math.max(0, Math.round(num(e.fresh))) } : {}),
    ...(num(e.cache_read) > 0 ? { cache_read: Math.round(num(e.cache_read)) } : {}), ...(num(e.cache_write) > 0 ? { cache_write: Math.round(num(e.cache_write)) } : {}), ...(num(e.cache_write_1h) > 0 ? { cache_write_1h: Math.round(num(e.cache_write_1h)) } : {}),
    ...(num(e.think) > 0 ? { think: Math.round(num(e.think)) } : {}), ...(e.eng ? { eng: Math.round(num(e.eng)) } : {}), ...(e.run ? { run: String(e.run).slice(0, 40) } : {}),
  };
  if (!ev.provider && !ev.model) return null;
  return ev;
}
function safeMeta(m) { try { return m && typeof m === 'object' ? m : null; } catch { return null; } }

const _tail = new Map();   // mes → Set de ids recientes (dedupe barato)
function tailIds(mk) {
  if (_tail.has(mk)) return _tail.get(mk);
  const set = new Set();
  try { const f = path.join(DIR(), mk + '.jsonl'); if (fs.existsSync(f)) { const st = fs.statSync(f); const fd = fs.openSync(f, 'r'); const len = Math.min(st.size, 200_000); const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd); for (const l of buf.toString('utf8').split('\n')) { try { const j = JSON.parse(l); if (j && j.id) set.add(j.id); } catch {} } } } catch {}
  _tail.set(mk, set); if (_tail.size > 6) _tail.delete(_tail.keys().next().value);
  return set;
}
/** anota eventos en disco (síncrono, atómico por línea). Devuelve { ok, appended, skipped } */
export function append(events) {
  const list = (Array.isArray(events) ? events : [events]).map(sanitizeEvent).filter(Boolean).slice(0, 1000);
  if (!list.length) return { ok: true, appended: 0, skipped: 0 };
  const byMonth = new Map(); let skipped = 0;
  for (const ev of list) { const mk = monthKey(ev.ts); const ids = tailIds(mk); if (ids.has(ev.id)) { skipped++; continue; } ids.add(ev.id); if (!byMonth.has(mk)) byMonth.set(mk, []); byMonth.get(mk).push(ev); }
  let appended = 0;
  try { fs.mkdirSync(DIR(), { recursive: true }); } catch {}
  for (const [mk, evs] of byMonth) {
    try { fs.appendFileSync(path.join(DIR(), mk + '.jsonl'), evs.map((e) => JSON.stringify(e)).join('\n') + '\n'); appended += evs.length; }
    catch (e) { console.warn('[usage-ledger] no se pudo escribir', mk, e && e.message); }
  }
  return { ok: true, appended, skipped };
}
/** atajo: un evento de IA terminado (cost en USD; exact=true si lo informó el proveedor/router) */
export function record(ev) { try { return append([{ ...ev, id: ev && ev.id || newId(), ts: ev && ev.ts || Date.now() }]); } catch (e) { return { ok: false, error: String(e && e.message || e) }; } }

/** lee eventos de los últimos `days` días (máx. 400) con filtros opcionales { kind, provider, model, purpose, conv, since, until } */
export function read({ days = 30, since = null, until = null, kind = null, provider = null, model = null, purpose = null, conv = null, limit = 20000 } = {}) {
  const now = Date.now(); const from = since ? Number(since) : now - Math.min(Math.max(1, Number(days) || 30), 400) * 86400e3; const to = until ? Number(until) : now + 86400e3;
  const months = new Set(); for (let t = from; t <= to; t += 20 * 86400e3) months.add(monthKey(t)); months.add(monthKey(to)); months.add(monthKey(from));
  const out = [];
  for (const mk of [...months].sort()) {
    const f = path.join(DIR(), mk + '.jsonl'); if (!fs.existsSync(f)) continue;
    let txt = ''; try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of txt.split('\n')) {
      if (!line.trim()) continue; let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (!ev || ev.ts < from || ev.ts > to) continue;
      if (!ev.kind) ev.kind = sanitizeEvent(ev).kind;
      if (kind && ev.kind !== kind) continue; if (provider && ev.provider !== String(provider).toLowerCase()) continue; if (model && ev.model !== model) continue; if (purpose && ev.purpose !== purpose) continue; if (conv && ev.conv !== conv) continue;
      out.push(ev);
    }
  }
  out.sort((a, b) => a.ts - b.ts);
  return out.length > limit ? out.slice(-limit) : out;
}
/** agregados para el Nexus: totales, por día, por proveedor, por modelo, por tipo, por propósito, por conversación; exactos vs estimados */
export function aggregate(events, { days = 30 } = {}) {
  const tot = { calls: 0, in: 0, out: 0, cost: 0, cost_exact: 0, cost_est: 0, errors: 0, ms: 0, exact_calls: 0 };
  const by = (keyFn) => { const m = new Map(); return { add: (ev) => { const k = keyFn(ev) || '—'; const c = m.get(k) || { key: k, calls: 0, in: 0, out: 0, cost: 0, cost_exact: 0, errors: 0, ms: 0, last: 0 }; c.calls++; c.in += ev.in || 0; c.out += ev.out || 0; c.cost += ev.cost || 0; if (ev.exact) c.cost_exact += ev.cost || 0; if (ev.ok === false) c.errors++; c.ms += ev.ms || 0; c.last = Math.max(c.last, ev.ts || 0); m.set(k, c); }, list: () => [...m.values()].map((c) => ({ ...c, cost: r6(c.cost), cost_exact: r6(c.cost_exact), avg_ms: c.calls ? Math.round(c.ms / c.calls) : 0 })).sort((a, b) => b.cost - a.cost || b.calls - a.calls) }; };
  const prov = by((e) => e.provider), model = by((e) => (e.provider ? e.provider + ' · ' : '') + e.model), kind = by((e) => e.kind || 'chat'), purpose = by((e) => e.purpose || 'chat'), conv = by((e) => e.conv || ''), day = by((e) => new Date(e.ts).toISOString().slice(0, 10));
  for (const ev of events) { tot.calls++; tot.in += ev.in || 0; tot.out += ev.out || 0; tot.cost += ev.cost || 0; if (ev.exact) { tot.cost_exact += ev.cost || 0; tot.exact_calls++; } else tot.cost_est += ev.cost || 0; if (ev.ok === false) tot.errors++; tot.ms += ev.ms || 0; prov.add(ev); model.add(ev); kind.add(ev); purpose.add(ev); if (ev.conv) conv.add(ev); day.add(ev); }
  tot.cost = r6(tot.cost); tot.cost_exact = r6(tot.cost_exact); tot.cost_est = r6(tot.cost_est);
  /* serie diaria completa (días sin uso = 0) para las gráficas */
  const series = []; const dmap = new Map(day.list().map((d) => [d.key, d])); const n = Math.min(Math.max(1, Number(days) || 30), 400);
  const perDay = new Map(); for (const ev of events) { const k = new Date(ev.ts).toISOString().slice(0, 10); const o = perDay.get(k) || { by_kind: {}, by_provider: {} }; const kk = ev.kind || 'chat', pk = ev.provider || '—'; o.by_kind[kk] = r6((o.by_kind[kk] || 0) + (ev.cost || 0)); o.by_provider[pk] = r6((o.by_provider[pk] || 0) + (ev.cost || 0)); perDay.set(k, o); }
  for (let i = n - 1; i >= 0; i--) { const k = new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10); const d = dmap.get(k); const pd = perDay.get(k) || { by_kind: {}, by_provider: {} }; series.push({ day: k, calls: d ? d.calls : 0, cost: d ? d.cost : 0, in: d ? d.in : 0, out: d ? d.out : 0, by_kind: pd.by_kind, by_provider: pd.by_provider }); }
  return { totals: tot, providers: prov.list(), models: model.list().slice(0, 60), kinds: kind.list(), purposes: purpose.list().slice(0, 40), conversations: conv.list().slice(0, 40), days: series, last: events.length ? events[events.length - 1] : null };
}
const r6 = (x) => Math.round(Number(x) * 1e6) / 1e6;
/** eventos crudos más recientes (para la tabla del Nexus) */
export function recent({ days = 7, limit = 300, ...f } = {}) { const evs = read({ days, ...f }); return evs.slice(-limit).reverse(); }
export default { KINDS, newId, sanitizeEvent, append, record, read, aggregate, recent };

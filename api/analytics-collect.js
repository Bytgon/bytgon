// api/analytics-collect.js — Bytgon Analytics 2 · v195 · COLECTOR PÚBLICO (lo llama el script desde las webs)
// =====================================================================
//   POST /api/analytics-collect            cuerpo: JSON en text/plain (sendBeacon) o gzip (CompressionStream) → 204
//   GET  /api/analytics-collect?cfg=KEY    configuración para el script (modo, grabación, muestreo, exclusiones, r.js) → JSON
//   GET  /api/analytics-collect?js=1       redirige al script · ?ping=1 comprobación
// Público por diseño: la clave del sitio debe existir, cuerpo acotado, límite por IP, robots fuera, nunca devuelve datos.
// Acepta el formato v1 (script v191) y el v2 (script v195).
// =====================================================================
import zlib from 'node:zlib';
import ST from '../lib/an-store.js';
import SI from '../lib/an-sites.js';

const MAX_BODY = ST.LIMITS.batch_bytes;
function clientIp(req) { const h = req.headers || {}; return String(h['cf-connecting-ip'] || h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || (req.socket && req.socket.remoteAddress) || '').trim().replace(/^::ffff:/, ''); }
function readBody(req, max) { return new Promise((resolve, reject) => { if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return resolve(Buffer.from(JSON.stringify(req.body))); const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { reject(new Error('too big')); try { req.destroy(); } catch {} return; } chunks.push(c); }); req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject); }); }
let booted = false;
function boot(req) { if (booted) return; booted = true; try { ST.startFlusher(10000); } catch {} try { import('../lib/an-alerts.js').then((A) => A.startScheduler({ origin: SI.publicOrigin(req) })).catch(() => {}); } catch {} }
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Methods', 'POST,GET,OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'content-type,content-encoding');
  if (req.method === 'OPTIONS') return res.status(204).end();
  boot(req);
  const q = req.query || {};
  if (req.method === 'GET') {
    if (q.js != null) { res.statusCode = 302; res.setHeader('Location', '/assets/bytgon-a.js?v=' + SI.SCRIPT_VERSION); return res.end(); }
    if (q.cfg) {
      const site = ST.siteByKey(String(q.cfg)); if (!site) return res.status(404).json({ ok: false });
      const st = site.settings; res.setHeader('Cache-Control', 'public, max-age=300');
      const origin = SI.publicOrigin(null) || ((site.origin && /^https?:\/\//.test(site.origin)) ? String(site.origin).replace(/\/+$/, '') : SI.publicOrigin(req));
      return res.json({ ok: true, v: 2, mode: st.mode, replay: st.replay !== false && ST.replayAllowedByDisk(), sample: st.replay_sample, mask: !!st.replay_mask_text, heat: st.heatmaps !== false, dnt: !!st.respect_dnt, gpc: !!st.respect_gpc, exclude: (st.exclude_paths || []).slice(0, 30), track: st.track, r: origin ? origin + '/assets/bytgon-r.js?v=' + SI.SCRIPT_VERSION : '/assets/bytgon-r.js?v=' + SI.SCRIPT_VERSION, hash: !!(st.track && st.track.hash) });
    }
    return res.json({ ok: true, service: 'bytgon-analytics', collect: 'POST', v: 2 });
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST' });
  const ip = clientIp(req);
  if (!ST.rateOk(ip)) { res.statusCode = 429; return res.end(); }
  let raw; try { raw = await readBody(req, MAX_BODY); } catch { res.statusCode = 413; return res.end(); }
  try { if (raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b) raw = zlib.gunzipSync(raw, { maxOutputLength: MAX_BODY * 4 }); else if (/gzip/i.test(String(req.headers['content-encoding'] || ''))) raw = zlib.gunzipSync(raw, { maxOutputLength: MAX_BODY * 4 }); } catch { res.statusCode = 400; return res.end(); }
  let batch = null; try { batch = JSON.parse(raw.toString('utf8') || '{}'); } catch { res.statusCode = 400; return res.end(); }
  const r = ST.ingest(batch, { ip, ua: String(req.headers['user-agent'] || ''), headers: req.headers });
  if (process.env.BYTGON_AN_DEBUG) console.log('[an-collect]', JSON.stringify({ ua: String(req.headers['user-agent'] || '').slice(0, 60), x: batch.x, s: batch.s, wd: batch.wd, n: (batch.e || []).length, types: (batch.e || []).map((e) => e && e.ty).join(','), r }));
  if (!r.ok) { res.statusCode = r.status || 400; return res.end(); }
  res.statusCode = 204; return res.end();
}

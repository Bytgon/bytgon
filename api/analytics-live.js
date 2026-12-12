// api/analytics-live.js — Bytgon Analytics 2 · v195 · TIEMPO REAL por SSE (ticket firmado de corta duración)
// =====================================================================
//   GET /api/analytics-live?t=<ticket>   ticket = action live_ticket de /api/analytics (dueño). Eventos:
//   hello {counts, ts} · counts {counts} cada 10 s · live {site, active, item?} al instante (agrupado 1/s por web) · goal
// =====================================================================
import ST from '../lib/an-store.js';
import SI from '../lib/an-sites.js';

let CLIENTS = 0; const MAX_CLIENTS = 40;
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {}; const tk = SI.readTicket(String(q.t || ''), 'live');
  if (!tk) return res.status(401).json({ ok: false, error: 'ticket caducado: vuelve a abrir el panel' });
  if (CLIENTS >= MAX_CLIENTS) return res.status(503).json({ ok: false, error: 'demasiadas conexiones' });
  CLIENTS++; res.statusCode = 200; res.setHeader('Content-Type', 'text/event-stream; charset=utf-8'); res.setHeader('Connection', 'keep-alive'); res.setHeader('X-Accel-Buffering', 'no'); try { res.flushHeaders && res.flushHeaders(); } catch {}
  const want = tk.sites === 'all' ? null : new Set(Array.isArray(tk.sites) ? tk.sites : [tk.sites]); const minutes = Math.min(30, Number(tk.minutes) || 5);
  let closed = false; const send = (ev, data) => { if (closed) return; try { res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); } catch { closed = true; } };
  const counts = () => { const all = ST.liveCounts(minutes); return want ? Object.fromEntries(Object.entries(all).filter(([k]) => want.has(k))) : all; };
  send('hello', { counts: counts(), ts: Date.now(), minutes });
  const pending = new Map(); let flushT = null;
  const flushPending = () => { flushT = null; for (const [siteId, items] of pending) { const rt = ST.realtime(siteId, { minutes }); send('live', { site: siteId, active: rt.active, pages: rt.pages.slice(0, 8), items: items.slice(-20), minute: rt.minute_series[rt.minute_series.length - 1], ts: Date.now() }); } pending.clear(); };
  const unsub = ST.subscribe((siteId, ev) => { if (want && !want.has(siteId)) return; if (ev.kind === 'goal') send('goal', { site: siteId, ...ev }); const arr = pending.get(siteId) || []; if (ev.kind === 'feed') arr.push(ev.item); pending.set(siteId, arr); if (!flushT) flushT = setTimeout(flushPending, 900); });
  const beat = setInterval(() => { send('counts', { counts: counts(), ts: Date.now() }); }, 10000);
  const hb = setInterval(() => { if (!closed) { try { res.write(': ping\n\n'); } catch { closed = true; } } }, 20000);
  const maxLife = setTimeout(() => { try { res.end(); } catch {} }, 55 * 60e3);
  const done = () => { if (closed) return; closed = true; CLIENTS--; unsub(); clearInterval(beat); clearInterval(hb); clearTimeout(maxLife); if (flushT) clearTimeout(flushT); try { res.end(); } catch {} };
  req.on('close', done); res.on('close', done); res.on('error', done);
}

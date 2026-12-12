// api/analytics-public.js — Bytgon Analytics 2 · v195 · PANEL COMPARTIDO de solo lectura (enlace con token por web)
// =====================================================================
//   GET /api/analytics-public?t=<token>&range=7d   → resumen (sin sesiones individuales ni grabaciones)
// El token se activa/desactiva en Ajustes → Compartir. Sin token válido no devuelve nada.
// =====================================================================
import ST from '../lib/an-store.js';
import Q from '../lib/an-query.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const q = req.query || {}; const t = String(q.t || ''); if (!t || t.length < 16) return res.status(401).json({ ok: false, error: 'enlace no válido' });
  const site = ST.sites().find((s) => s.settings.public_share && s.settings.public_share.enabled && s.settings.public_share.token === t); if (!site) return res.status(401).json({ ok: false, error: 'Este enlace ya no está activo.' });
  try { const ov = Q.overview(site, { range: String(q.range || '7d'), from: q.from, to: q.to, compare: q.compare }); const { insights, ...rest } = ov; return res.json({ ok: true, site: { id: site.id, name: site.name, host: site.host, url: site.url, timezone: site.settings.timezone }, public: true, ...rest, insights: insights.filter((i) => !['silent'].includes(i.id)) }); }
  catch (e) { return res.status(500).json({ ok: false, error: String(e.message || e) }); }
}

// api/analytics-snapshot.js — Bytgon Analytics 2 · v195 · FONDO de respaldo para mapas de calor (proxy firmado del mismo origen)
// =====================================================================
//   GET /api/analytics-snapshot?u=<url>&x=<caducidad>&s=<firma>
// Cuando aún no hay instantánea del DOM grabada por el script, el panel enseña una copia ESTÁTICA de la página (sin sus
// <script>) servida desde el propio origen del panel. Enlace firmado (HMAC con caducidad): nunca es un proxy abierto.
// =====================================================================
import SI from '../lib/an-sites.js';
import { safeFetch } from '../lib/net-guard.js';   /* v225 */

function shell(msg) { return '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#f9fbff;color:#5a6170;font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center"><div style="max-width:440px;padding:24px">' + msg + '</div></body></html>'; }
export default async function handler(req, res) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Cache-Control', 'no-store'); /* v225 · la copia se sirve SIN poder ejecutar nada (ni guiones, ni manejadores, ni formularios), se abra donde se abra; se conserva
     «allow-same-origin» porque el panel mide la altura de ese documento para pintar encima el mapa de calor */
  res.setHeader('Content-Security-Policy', "sandbox allow-same-origin; frame-ancestors 'self'"); res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    const q = req.query || {}; const target = String(q.u || ''); const exp = String(q.x || ''); const sig = String(q.s || '');
    if (!/^https?:\/\//i.test(target) || !SI.verifySnapshot(target, exp, sig)) { res.statusCode = 403; res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(shell('Este enlace de fondo ha caducado. Cierra y vuelve a abrir el mapa de calor.')); }
    const t = null; let html = '', ctype = 'text/html';
    /* v225 · por la guarda de red: cada salto validado. El sitio firmado (el del dueño) se admite aunque sea local; una redirección
       hacia OTRO servicio interno, no. */
    let own = ''; try { own = new URL(target).origin; } catch {}
    try { const r = await safeFetch(target, { timeoutMs: 12000, maxBytes: 6 * 1024 * 1024, allowOrigins: own ? [own] : [], headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BytgonAnalyticsSnapshot/2.0)', Accept: 'text/html,application/xhtml+xml' } }); ctype = String(r.contentType || 'text/html'); html = r.buffer.toString('utf8').slice(0, 4 * 1024 * 1024); }
    catch (e) { clearTimeout(t); res.statusCode = 200; res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(shell('No se pudo cargar la página para mostrarla de fondo.<br><small>' + String((e && e.message) || e).replace(/[<>&]/g, '') + '</small>')); }
    clearTimeout(t);
    if (!/html/i.test(ctype)) { res.statusCode = 200; res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(shell('Esta dirección no devuelve una página HTML.')); }
    let origin = ''; try { origin = new URL(target).origin; } catch {}
    html = html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<script\b[^>]*\/>/gi, '').replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '').replace(/<base\b[^>]*>/gi, '').replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');
    const baseTag = '<base href="' + origin + '/"><meta name="bytgon-snapshot" content="1"><style>html{scroll-behavior:auto!important}*{animation-play-state:paused!important;transition:none!important}</style>';
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + baseTag) : (/<html[^>]*>/i.test(html) ? html.replace(/<html[^>]*>/i, (m) => m + '<head>' + baseTag + '</head>') : baseTag + html);
    res.statusCode = 200; res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(html);
  } catch { res.statusCode = 500; res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(shell('Error al preparar el fondo.')); }
}

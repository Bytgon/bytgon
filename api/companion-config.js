// /api/companion-config.js — PÚBLICA · dice a la extensión con qué Bytgon habla. No entrega nada reservado.
// v2: ya no hay testigo que anunciar; `legacy` dice solo si esta casa sigue aceptando extensiones 2.1 (transición).
/* módulo entero + repuestos: con el servidor sin reiniciar, el `_companion-auth.js` en memoria es el de antes (ver admin-companion-token.js) */
import * as CA from './_companion-auth.js';
const setCors = CA.setCors;
const legacyOn = typeof CA.legacyOn === 'function' ? CA.legacyOn : () => false;
const BUILD = CA.BUILD || '2.0';

export const config = { runtime: 'nodejs' };

export default function handler(req, res) {
  if (setCors(req, res)) return;
  const host = req.headers['x-forwarded-host'] || req.headers.host || process.env.VERCEL_URL || '';
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const apiBase = host ? `${proto}://${host}` : '';
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    ok: true,
    build: BUILD,
    apiBase,
    /* cómo se empareja la extensión 2.2: por el origen de TU panel, aceptándolo en la ventana de la extensión */
    pairing: 'origin',
    legacy: legacyOn(),
    hasCompanionToken: false,   /* lo leía la extensión 2.1: ya no hay testigo que ofrecer */
    pairUrl: apiBase ? apiBase + '/admin.html?chat=1' : ''
  });
}

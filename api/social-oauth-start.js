// /api/social-oauth-start.js — v38 → v211 · abre la ventana de autorización de una red. GET ?ticket=…
// El «pase» (un solo uso, 15 min) lo da POST /api/social { action:'begin' } con la sesión del dueño: una ventana emergente no puede
// llevar esa sesión en una cabecera, y sin pase cualquiera podía iniciar una conexión contra esta instalación. Lógica en lib/rs-api.js.
import api from '../lib/rs-api.js';
export const config = { runtime: 'nodejs' };
export default function handler(req, res) { return api.handleOAuthStart(req, res); }

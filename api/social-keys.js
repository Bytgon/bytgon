// /api/social-keys.js — v38 → v211 · guardar la app de desarrollador de una red (compatibilidad). POST { network, client_id, client_secret }
// v211: lee de verdad el cuerpo de la petición (en un servidor propio llegaba vacío → «network required»), pide la sesión del dueño y
// guarda en data/social/accounts.local.json. El panel nuevo usa POST /api/social { action:'begin' | 'save_app' }. Lógica en lib/rs-api.js.
import api from '../lib/rs-api.js';
export const config = { runtime: 'nodejs' };
export default function handler(req, res) { return api.handleLegacy('keys', req, res); }

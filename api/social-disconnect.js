// /api/social-disconnect.js — v38 → v211 · desconectar una red (compatibilidad). POST { network } · sesión del dueño. Lógica en lib/rs-api.js.
import api from '../lib/rs-api.js';
export const config = { runtime: 'nodejs' };
export default function handler(req, res) { return api.handleLegacy('disconnect', req, res); }

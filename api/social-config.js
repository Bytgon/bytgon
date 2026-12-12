// /api/social-config.js — v38 → v211 · estado mínimo de las redes (compatibilidad): solo «conectada sí/no», sin nombres ni credenciales.
// El panel nuevo usa GET /api/social (con sesión). Lógica en lib/rs-api.js.
import api from '../lib/rs-api.js';
export const config = { runtime: 'nodejs' };
export default function handler(req, res) { return api.handleLegacy('config', req, res); }

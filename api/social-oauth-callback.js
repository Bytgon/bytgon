// /api/social-oauth-callback.js — v38 → v211 · el retorno de la red: cambia el código por tokens, averigua la cuenta y la guarda.
// Es la «Redirect URI» que se pega en la app de cada red. Solo acepta un retorno que este servidor haya empezado (state de un solo uso).
// Lógica en lib/rs-oauth.js y lib/rs-api.js.
import api from '../lib/rs-api.js';
export const config = { runtime: 'nodejs' };
export default function handler(req, res) { return api.handleOAuthCallback(req, res); }

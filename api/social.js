// /api/social.js — v211 · REDES 2 · estado y acciones de las redes sociales (sesión del dueño; publicar también el planificador)
//   GET  /api/social                    → redes, cuál está conectada y como quién, guía de cada una
//   POST /api/social { action, … }      → save_app · begin · connect · disconnect · forget_app · select · check · publish
// La lógica vive en lib/rs-api.js. Guía: README_REDES.md
import api from '../lib/rs-api.js';
export const config = { runtime: 'nodejs', maxDuration: 300 };
export default function handler(req, res) { return api.handleSocial(req, res); }

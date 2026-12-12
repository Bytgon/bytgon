// /api/social-publish.js — v38 → v211 · publicar en una red. POST { network, caption?, media_url?, media_type?, title?, privacy?, mode? }
//   network: telegram · discord · bluesky · mastodon · youtube · facebook · instagram · threads · tiktok · linkedin · x
//   media_url: un archivo del proyecto (assets/…), /api/asset?path=… o una URL · media_type: video | image | reel | story | text
// Quién puede: el dueño (su sesión) o el propio servidor (el planificador, cabecera x-cron-secret). Antes no pedía nada.
// Devuelve { ok, network, id, url?, note? } o { ok:false, error, hint? }. Lógica en lib/rs-publish.js y lib/rs-api.js.
import api from '../lib/rs-api.js';
export const config = { runtime: 'nodejs', maxDuration: 300 };
export default function handler(req, res) { return api.handleLegacy('publish', req, res); }

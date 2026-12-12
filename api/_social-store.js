// /api/_social-store.js — v38 → v211 (v213: la app de siempre) · compatibilidad. El almacén y el catálogo viven ahora en lib/rs-store.js y lib/rs-networks.js
// (antes las credenciales solo quedaban en la memoria del proceso y, si había GitHub o Vercel, en el .env del repositorio).
// Se conservan los nombres que exportaba este archivo por si algún módulo antiguo los importa.
import store from '../lib/rs-store.js';
import { NETWORKS as CATALOG, getNetwork as get, oauthWay } from '../lib/rs-networks.js';
import { redirectUri } from '../lib/rs-core.js';

export const NETWORKS = CATALOG;
export const getNetwork = get;
export function buildRedirectUri(req, override) { return override || redirectUri(req); }
export async function readNetworkCreds(networkName) {
  const n = get(networkName); const acc = store.accountOf(n.id); const w = (acc && n.ways.find((x) => x.id === acc.way)) || oauthWay(n) || null;   /* sin cuenta: la app «de siempre» de esa red (v213: YouTube tiene además la del proyecto propio) */ const app = w && w.family ? store.appOf(w.family) : null;
  return { network: n.id, def: n, clientId: app ? app.client_id : null, clientSecret: app ? app.client_secret : null, accessToken: acc ? (acc.access_token || acc.page_token || acc.bot_token || acc.webhook_url || acc.app_password || null) : null, refreshToken: acc ? (acc.refresh_token || null) : null, expiresAt: acc ? (acc.expires_at || null) : null };
}
export async function readKey(name) { return process.env[name] || null; }
/** v38: escribía variables de entorno (y el .env del repositorio). Ya no escribe nada fuera del almacén local: se conserva por compatibilidad. */
export async function persistKeys() { return { ok: false, error: 'persistKeys ya no se usa: las redes se guardan en lib/rs-store.js (v211)' }; }

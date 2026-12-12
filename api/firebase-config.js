// /api/firebase-config.js — Bytgon v167 · 🔥 Firebase en un clic
// =====================================================================
// PROBLEMA: las 16 páginas de la casa llevaban el firebaseConfig ESCRITO A
// MANO (apiKey/authDomain/projectId de un proyecto concreto). Si el usuario
// tiene SU PROPIO Firebase (en el .env viven VITE_FIREBASE_* del proyecto
// nativo), no había forma de usarlo sin editar 16 archivos — y el servidor
// (FIREBASE_PROJECT_ID) tenía que coincidir a mano con el navegador.
//
// AHORA: el navegador pide aquí la configuración pública del Firebase que
// el SERVIDOR considera activo, y cada página hace
//     const FIREBASE_CONFIG = window.BYTGON_FIREBASE_CONFIG || { …lo de siempre… }
// tras cargar <script src="/api/firebase-config?js=1"> (síncrono, cacheable).
// Resultado: un solo lugar de verdad, cambiable en caliente desde Setup.
//
//   GET /api/firebase-config         → JSON { ok, active, config|null, source, project_id, candidates }
//   GET /api/firebase-config?js=1    → JS:   window.BYTGON_FIREBASE_CONFIG = {...} (o null)
//
// Resolución (solo valores PÚBLICOS del SDK web; jamás secretos):
//   1) FIREBASE_WEB_API_KEY / FIREBASE_WEB_AUTH_DOMAIN / FIREBASE_WEB_APP_ID …
//      (los escribe Setup al «Usar mi Firebase» o al pegar el snippet)
//   2) VITE_FIREBASE_* (el proyecto nativo del usuario)
//   3) FIREBASE_API_KEY / FIREBASE_AUTH_DOMAIN …
// y SOLO se activa si el projectId de esa config es EXACTAMENTE el
// FIREBASE_PROJECT_ID que verifica el servidor (si no, los tokens de Google
// fallarían con «aud»): entonces la página se queda con su config incrustada.
// Sin FIREBASE_PROJECT_ID real (nodo 🏠 nativo, bytgon-local) → null.
// =====================================================================

export const config = { runtime: 'nodejs', maxDuration: 10 };

const FIELDS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId', 'measurementId'];
const ENV_SUFFIX = { apiKey: 'API_KEY', authDomain: 'AUTH_DOMAIN', projectId: 'PROJECT_ID', storageBucket: 'STORAGE_BUCKET', messagingSenderId: 'MESSAGING_SENDER_ID', appId: 'APP_ID', measurementId: 'MEASUREMENT_ID' };
const PREFIXES = ['FIREBASE_WEB_', 'VITE_FIREBASE_', 'NEXT_PUBLIC_FIREBASE_', 'REACT_APP_FIREBASE_', 'FIREBASE_'];

function readSet(prefix) {
  const out = {};
  for (const f of FIELDS) {
    const v = String(process.env[prefix + ENV_SUFFIX[f]] || '').trim();
    if (v) out[f] = v;
  }
  // FIREBASE_PROJECT_ID «pelado» pertenece al servidor, no es una config web completa
  if (prefix === 'FIREBASE_' && !out.apiKey) return null;
  if (!out.apiKey || !out.projectId) return null;
  if (!out.authDomain) out.authDomain = out.projectId + '.firebaseapp.com';
  return out;
}

/** Candidatas de configuración web presentes en el entorno (sin secretos: son valores públicos del SDK). */
export function firebaseCandidates() {
  const out = [];
  for (const p of PREFIXES) {
    const c = readSet(p);
    if (c && !out.some((x) => x.config.apiKey === c.apiKey && x.config.projectId === c.projectId)) out.push({ source: p, config: c });
  }
  return out;
}

/** Config web ACTIVA: la candidata cuyo projectId coincide con FIREBASE_PROJECT_ID del servidor. */
export function resolveFirebaseWebConfig() {
  const serverProject = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  const cands = firebaseCandidates();
  if (!serverProject || serverProject === 'bytgon-local') return { active: false, config: null, source: null, project_id: serverProject || null, candidates: cands, reason: 'sin FIREBASE_PROJECT_ID real (modo 🏠 nativo)' };
  const hit = cands.find((c) => c.config.projectId === serverProject);
  if (!hit) return { active: false, config: null, source: null, project_id: serverProject, candidates: cands, reason: cands.length ? 'ninguna config web coincide con FIREBASE_PROJECT_ID=' + serverProject + ' (la página usa su config incrustada)' : 'no hay config web en el entorno (la página usa su config incrustada)' };
  return { active: true, config: hit.config, source: hit.source, project_id: serverProject, candidates: cands, reason: null };
}

/* ---------- v167 · ACTIVAR EN UN CLIC (POST, solo instalador/dueño) ----------
   body: { action:'activate', projectId }            → usa la config web ya presente en el .env (p. ej. VITE_FIREBASE_*)
         { action:'activate', snippet:'const firebaseConfig = {…}' | {…} }  → pega el snippet de la consola de Firebase
         admin_emails?: 'a@b.com,c@d.com'            → se SUMAN a ADMIN_EMAILS (y siempre los correos del dueño del pase)
   Efecto inmediato (process.env) + .env local + Vercel/GitHub si están conectados (persistKeys). */
const SNIPPET_KEYS = { apiKey: 'FIREBASE_WEB_API_KEY', authDomain: 'FIREBASE_WEB_AUTH_DOMAIN', projectId: 'FIREBASE_WEB_PROJECT_ID', storageBucket: 'FIREBASE_WEB_STORAGE_BUCKET', messagingSenderId: 'FIREBASE_WEB_MESSAGING_SENDER_ID', appId: 'FIREBASE_WEB_APP_ID', measurementId: 'FIREBASE_WEB_MEASUREMENT_ID' };
export function parseFirebaseSnippet(snippet) {
  if (snippet && typeof snippet === 'object') return FIELDS.reduce((o, f) => { if (snippet[f]) o[f] = String(snippet[f]).trim(); return o; }, {});
  const s = String(snippet || '');
  const out = {};
  for (const f of FIELDS) {
    const m = s.match(new RegExp('["\']?' + f + '["\']?\\s*:\\s*["\']([^"\']+)["\']'));
    if (m) out[f] = m[1].trim();
  }
  return out;
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { const chunks = []; for await (const c of req) chunks.push(c); const raw = Buffer.concat(chunks).toString('utf8'); return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
async function activate(req, res) {
  const { authorizeSetup } = await import('./_setup-auth.js');
  const auth = authorizeSetup(req);
  if (!auth.ok) return res.status(401).json({ ok: false, error: 'Unauthorized', reason: auth.via, hint: 'Entra con tu 🎫 Pase de Casa (/pase.html) y vuelve al instalador.' });
  const body = await readBody(req);
  let cfg = null, source = null;
  if (body.snippet) { cfg = parseFirebaseSnippet(body.snippet); source = 'snippet'; }
  else if (body.projectId) {
    const hit = firebaseCandidates().find((c) => c.config.projectId === String(body.projectId).trim());
    if (!hit) return res.status(400).json({ ok: false, error: 'No hay ninguna configuración web en el entorno para el proyecto ' + body.projectId + '. Pega el snippet de Firebase (Configuración del proyecto → Tus apps → SDK).' });
    cfg = hit.config; source = hit.source;
  }
  if (!cfg || !cfg.apiKey || !cfg.projectId) return res.status(400).json({ ok: false, error: 'Falta apiKey o projectId. Copia el bloque firebaseConfig completo de la consola de Firebase.' });
  if (!/^[a-z0-9-]+$/i.test(cfg.projectId)) return res.status(400).json({ ok: false, error: 'projectId no válido' });
  if (!cfg.authDomain) cfg.authDomain = cfg.projectId + '.firebaseapp.com';

  // claves a persistir: proyecto del servidor + config web en FIREBASE_WEB_* (si vino de snippet o para fijarla explícitamente)
  const keys = { FIREBASE_PROJECT_ID: cfg.projectId };
  for (const f of FIELDS) if (cfg[f]) keys[SNIPPET_KEYS[f]] = cfg[f];

  // ADMIN_EMAILS: los actuales + los que pida el usuario + los correos del dueño del pase
  const set = new Set(String(process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  for (const e of String(body.admin_emails || '').split(/[,\s]+/)) { const x = e.trim().toLowerCase(); if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) set.add(x); }
  try {
    const { isServerless } = await import('../lib/vps-detect.js');
    if (!isServerless()) { const os = await import('../lib/owner-store.js'); for (const e of os.loadOwners().emails) set.add(e.email); }
  } catch {}
  const realEmails = [...set].filter((e) => e !== 'local@bytgon');
  if (realEmails.length) keys.ADMIN_EMAILS = [...set].join(',');

  for (const [k, v] of Object.entries(keys)) process.env[k] = v;   // efecto inmediato
  let remote = { skipped: true };
  try { const ss = await import('./_social-store.js'); remote = await ss.persistKeys(keys); } catch (e) { remote = { ok: false, error: String(e?.message || e) }; }
  let local = { skipped: true };
  try { const sv = await import('./setup-save.js'); local = sv.writeLocalDotenv(keys); } catch (e) { local = { ok: false, error: String(e?.message || e) }; }

  const r = resolveFirebaseWebConfig();
  return res.status(200).json({
    ok: true, activated: r.active, source, project_id: r.project_id, config: r.config, admin_emails: realEmails,
    saved: Object.keys(keys), remote, local,
    next_steps: [
      'En la consola de Firebase (' + cfg.projectId + '): Authentication → Sign-in method → activa Google.',
      'Authentication → Settings → Authorized domains → añade ' + String(req.headers['x-forwarded-host'] || req.headers.host || 'tu dominio').split(',')[0].split(':')[0] + ' (las IPs no se pueden autorizar; usa un dominio).',
      'Recarga el panel: las páginas ya usan tu Firebase (/api/firebase-config). Tu 🎫 Pase de Casa sigue funcionando igual.',
    ],
  });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-setup-token,x-admin-token,x-bytgon-device');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method === 'POST') { res.setHeader('Cache-Control', 'no-store'); return activate(req, res); }
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'GET/POST only' });
  // corto y revalidable: Setup lo cambia en caliente y una recarga basta
  res.setHeader('Cache-Control', 'no-cache, max-age=0');
  const r = resolveFirebaseWebConfig();
  const wantsJs = (req.query && (req.query.js === '1' || req.query.format === 'js')) || /[?&]js=1/.test(req.url || '');
  if (wantsJs) {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    const cfg = r.active ? JSON.stringify(r.config) : 'null';
    return res.status(200).end(
      `/* Bytgon v167 · firebase-config (${r.active ? 'activo · ' + r.source + ' · ' + r.project_id : 'sin override: ' + (r.reason || '')}) */\n` +
      `window.BYTGON_FIREBASE_CONFIG = ${cfg};\n` +
      `window.BYTGON_FIREBASE_PROJECT = ${JSON.stringify(r.project_id || null)};\n`
    );
  }
  return res.status(200).json({ ok: true, ...r, candidates: r.candidates.map((c) => ({ source: c.source, projectId: c.config.projectId, authDomain: c.config.authDomain, appId: c.config.appId || null })) });
}

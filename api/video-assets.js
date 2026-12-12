// /api/video-assets.js — COMPATIBILIDAD v198: mediateca clásica delegada en api/video-studio.js (mismo almacén, papelera,
// derivados nuevos). GET ?action=list | ?action=status&id=A | ?id=A&file=original|proxy|poster|filmstrip|waveform|sprite|peaks
// POST (binario) | ?action=import {url} | ?action=local {path} | ?action=b64 {name,data} | ?action=reanalyze | ?action=rename | ?action=delete
import studio, { VIDEO_ACTIONS as A } from './video-studio.js';
import * as ST from '../lib/video-store.js';
export const config = { runtime: 'nodejs', api: { bodyParser: false } };
const bad = (res, code, msg) => res.status(code).json({ ok: false, error: msg });
async function readBodyJson(req, limit = 5 * 1024 * 1024) { const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > limit) throw new Error('body demasiado grande'); chunks.push(c); } const raw = Buffer.concat(chunks).toString('utf8'); return raw ? JSON.parse(raw) : {}; }
/** importar desde una ruta del VPS (lo usan congelar fotograma y la separación de audio) */
export async function importFromLocal(localPath, name) { const r = await A.asset_import_local({ path: localPath, name }, { who: 'local', via: 'local', req: { socket: { remoteAddress: '127.0.0.1' }, headers: {} } }); return ST.loadAssetMeta(r.asset.id); }
/* v214 · SIEMPRE con credencial. Esta ruta de compatibilidad (mediateca clásica) ejecutaba sus acciones sin comprobar quién llamaba:
   listar la mediateca, descargar una URL al disco, importar archivos de carpetas del servidor, renombrar y mandar medios a la papelera.
   Ahora entra: quien presente el token (VIDEO_STUDIO_TOKEN / ADMIN_TOKEN, si están definidos), el dueño con su sesión o una petición
   hecha desde la propia máquina. Las descargas de medios (?id=…&file=…) siguen admitiendo además su pase de medios (?mt=…). */
function isLocalRequest(req) { const ra = String((req.socket && req.socket.remoteAddress) || ''); return /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(ra) && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'] && !req.headers['x-real-ip']; }
async function hasAccess(req, q) {
  const want = process.env.VIDEO_STUDIO_TOKEN || process.env.ADMIN_TOKEN || '';
  const got = req.headers['x-video-token'] || req.headers['x-admin-token'] || (q && q.token) || '';
  if (want && got && String(got) === String(want)) return true;
  if (/^Bearer\s+\S+/i.test(String(req.headers.authorization || ''))) { try { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); await verifyFirebaseHeaderOrThrow(req); return true; } catch { /* no es el dueño */ } }
  return isLocalRequest(req);
}
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'content-type,x-filename,x-asset-name,x-video-token,x-admin-token,authorization,range'); if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  const u = new URL(req.url || '/', 'http://localhost'); const q = Object.fromEntries(u.searchParams.entries()); const action = String(q.action || '');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  try {
    /* v214 · la descarga de un medio (?id&file) la autoriza api/video-studio.js (sesión, token o pase de medios); todo lo demás, aquí */
    if (!(req.method === 'GET' && q.id && q.file) && !(await hasAccess(req, q))) return bad(res, 401, 'Unauthorized: inicia sesión');
    if (req.method === 'GET') { if (q.id && q.file) { const qs = new URLSearchParams(u.search); qs.set('kind', q.file); qs.delete('file'); req.url = '/api/video-studio/file?' + qs.toString(); return studio(req, res); } if (action === 'status') return res.status(200).json(await A.asset_get({ id: q.id })); return res.status(200).json({ ok: true, assets: (await A.assets_list({})).assets }); }
    if (req.method !== 'POST') return bad(res, 405, 'método no permitido');
    if (!action) { req.headers['x-file-name'] = req.headers['x-asset-name'] || req.headers['x-filename'] || 'subida.bin'; req.url = '/api/video-studio/upload'; return studio(req, res); }
    const ctx = { who: 'compat', via: 'local', req }; const body = await readBodyJson(req).catch(() => ({}));
    const map = { import: () => A.asset_import_url({ url: body.url, name: body.name }), local: () => A.asset_import_local({ path: body.path, name: body.name }, ctx), b64: () => A.asset_b64({ name: body.name, data: body.data }), reanalyze: () => A.asset_reanalyze({ id: body.id }), rename: () => A.asset_rename({ id: body.id, name: body.name }), delete: () => A.asset_delete({ id: body.id, force: !!body.force }) };
    const fn = map[action]; if (!fn) return bad(res, 400, `acción desconocida: ${action}`); const out = await fn(); const status = out && out._status ? out._status : 200; if (out && out._status) delete out._status; return res.status(status).json(out);
  } catch (e) { const status = e.status || 500; if (status >= 500) console.error('[video-assets]', e); return bad(res, status, String(e.message || e)); }
}

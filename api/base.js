// /api/base.js — 🧡 BYTGON BASE · API pública para las apps (v163)
// ============================================================================
// La puerta que usan las apps de los usuarios (vía assets/bytgon-base.js o
// fetch directo). Cubre los tres pilares en su superficie real:
//
//   AUTH     signup · login · code-request/login (6 dígitos, sin contraseña) ·
//            reset-request/confirm · refresh · logout · me · profile-update ·
//            password-change · account-delete
//   DB       db-get · db-query · db-count · db-set · db-add · db-update ·
//            db-delete · watch (SSE en tiempo real, estilo onSnapshot)
//   STORAGE  st-put · st-list · st-delete · file (sirve los bytes)
//   META     config (modo del proyecto: nativo o Firebase externo)
//
// Seguridad: apiKey del proyecto (x-base-key | ?k= | body.apiKey — pública
// por diseño, como la de Firebase: la protección real son las REGLAS y los
// tokens) + JWT de usuario (Authorization: Bearer; en SSE/archivos ?t= porque
// EventSource no admite cabeceras). Un token de Bytgon Base JAMÁS vale como
// token de admin de la casa (aud/iss propios — ver lib/base-core.js).
// Serverless (Vercel): honestidad total — Base vive en la CENTRAL.
// ============================================================================

import {
  assertBaseLocal, getProject, checkApiKey, publicProjectConfig,
  createUser, findUserByEmail, getUser, verifyUserPassword, mutateUser, deleteUser,
  publicUser, mintBaseToken, verifyBaseToken, issueRefreshToken, verifyRefreshToken, revokeRefreshToken,
  requestCode, verifyCode,
  dbGet, dbSet, dbDelete, dbQuery, dbCount, autoId, parsePath,
  loadRules, checkDbAccess, checkStorageAccess,
  sanitizeStoragePath, storagePut, storageGet, storageList, storageDelete,
  subscribe,
} from '../lib/base-core.js';
import { sendMail, mailerReady, codeEmailHtml } from '../lib/mailer.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

/* ---------------- utilidades del handler ---------------- */

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-base-key,x-base-project');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Cache-Control', 'no-store');
}

function readBody(req, maxBytes = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string') { try { return resolve(JSON.parse(req.body)); } catch { return resolve({}); } }
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > maxBytes) { reject(Object.assign(new Error('Cuerpo demasiado grande.'), { status: 413 })); try { req.destroy(); } catch {} } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(Object.assign(new Error('JSON inválido.'), { status: 400 })); } });
    req.on('error', reject);
  });
}

/* rate limit sencillo en memoria para operaciones de auth (por IP) */
const _rl = new Map();
function rateOk(ip, key, max = 30, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const k = key + '|' + ip;
  const rec = _rl.get(k);
  if (!rec || now - rec.t0 > windowMs) { _rl.set(k, { t0: now, n: 1 }); return true; }
  rec.n++;
  if (_rl.size > 5000) { for (const [kk, vv] of _rl) { if (now - vv.t0 > windowMs) _rl.delete(kk); } }
  return rec.n <= max;
}
function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function bearerOf(req, url) {
  const a = req.headers['authorization'] || '';
  const m = /^Bearer\s+(.+)$/i.exec(a);
  if (m) return m[1];
  return url.searchParams.get('t') || '';   // SSE / archivos (EventSource sin cabeceras)
}

async function authResponse(project, user, ua) {
  const refreshToken = await issueRefreshToken(project.id, user, ua);
  return {
    ok: true,
    token: mintBaseToken(project, user),
    expires_in: 3600,
    refreshToken,
    user: publicUser(getUser(project.id, user.uid) || user),
  };
}

async function sendCodeMail(project, email, code, purpose) {
  const titles = { login: 'Tu código para entrar', verify: 'Confirma tu correo', reset: 'Recupera tu cuenta' };
  const intros = {
    login: `Usa este código para entrar en ${project.name}. Caduca en 10 minutos.`,
    verify: `Usa este código para confirmar tu correo en ${project.name}. Caduca en 10 minutos.`,
    reset: `Usa este código para poner una contraseña nueva en ${project.name}. Caduca en 10 minutos.`,
  };
  return sendMail({
    to: email,
    subject: `${code} · ${titles[purpose] || 'Tu código'} — ${project.name}`,
    html: codeEmailHtml({ code, title: titles[purpose], intro: intros[purpose], appName: project.name }),
  });
}

/* watchers SSE vivos (tope por proceso, limpieza al cerrar) */
let _sseCount = 0;
const SSE_MAX = 200;

/* ---------------- handler ---------------- */

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || '';

  try { assertBaseLocal(action || 'base'); }
  catch (e) { return json(res, e.status || 400, { ok: false, error: String(e.message || e), not_local: true }); }

  /* v254 · A-8 · base: antes se leía el cuerpo entero (hasta 40 MB) y DESPUÉS se miraba si el proyecto existía y la clave era la
     suya: cualquiera, sin clave, hacía que el servidor guardase en memoria 40 MB por petición. Ahora, si el proyecto y la clave vienen
     en la dirección o en la cabecera (el SDK los manda siempre así), se comprueban ANTES de leer nada; si solo vienen dentro del
     cuerpo, ese cuerpo se lee con un tope de 1 MB. */
  const pid254 = url.searchParams.get('project') || req.headers['x-base-project'] || '';
  const key254 = req.headers['x-base-key'] || url.searchParams.get('k') || '';
  if (pid254) {
    const p254 = getProject(pid254);
    if (!p254) return json(res, 404, { ok: false, error: 'Proyecto no encontrado: ' + String(pid254) });
    if (key254 && !checkApiKey(p254, key254)) return json(res, 401, { ok: false, error: 'apiKey del proyecto incorrecta.' });
  }
  let body = {};
  if (req.method === 'POST') {
    try { body = await readBody(req, pid254 && key254 ? undefined : 1024 * 1024); }
    catch (e) { return json(res, e.status || 400, { ok: false, error: String(e.message || e) }); }
  }

  // --- proyecto + apiKey ---
  const pid = url.searchParams.get('project') || req.headers['x-base-project'] || body.project || '';
  const project = getProject(pid);
  if (!project) return json(res, 404, { ok: false, error: 'Proyecto no encontrado: ' + String(pid || '(vacío)') });
  const key = req.headers['x-base-key'] || url.searchParams.get('k') || body.apiKey || '';
  if (!checkApiKey(project, key)) return json(res, 401, { ok: false, error: 'apiKey del proyecto incorrecta.' });

  // --- usuario (opcional según acción) ---
  const jwt = bearerOf(req, url);
  const auth = jwt ? verifyBaseToken(project, jwt) : null;
  const needAuth = () => { if (!auth) throw Object.assign(new Error('Necesitas iniciar sesión (token ausente o caducado).'), { status: 401 }); return auth; };

  const ip = clientIp(req);
  const ua = String(req.headers['user-agent'] || '');
  const rules = loadRules(project.id);

  try {
    /* ================= META ================= */

    if (action === 'config') {
      return json(res, 200, { ok: true, ...publicProjectConfig(project), mailer: mailerReady() });
    }

    /* ================= AUTH ================= */

    if (action === 'signup') {
      if (!rateOk(ip, 'auth', 30)) return json(res, 429, { ok: false, error: 'Demasiados intentos — espera unos minutos.' });
      if (!project.auth?.allowSignup) return json(res, 403, { ok: false, error: 'Este proyecto no admite registros nuevos.' });
      if (!body.password || String(body.password).length < 6) return json(res, 400, { ok: false, error: 'La contraseña debe tener al menos 6 caracteres.' });
      const u = await createUser(project.id, { email: body.email, password: body.password, name: body.name });
      return json(res, 200, await authResponse(project, u, ua));
    }

    if (action === 'login') {
      if (!rateOk(ip, 'auth', 30)) return json(res, 429, { ok: false, error: 'Demasiados intentos — espera unos minutos.' });
      const u = verifyUserPassword(project.id, body.email, body.password);
      if (!u) return json(res, 401, { ok: false, error: 'Email o contraseña incorrectos.', code: 'invalid-credential' });
      return json(res, 200, await authResponse(project, u, ua));
    }

    if (action === 'code-request') {
      if (!rateOk(ip, 'code', 10)) return json(res, 429, { ok: false, error: 'Demasiados códigos pedidos — espera unos minutos.' });
      const purpose = ['login', 'verify', 'reset'].includes(body.purpose) ? body.purpose : 'login';
      if (purpose === 'login' && !project.auth?.codeLogin) return json(res, 403, { ok: false, error: 'Este proyecto no admite entrar con código.' });
      if (!mailerReady()) return json(res, 200, { ok: false, needMailer: true, error: 'El servidor no tiene correo configurado (RESEND_API_KEY) — entra con contraseña, o pide al dueño que configure el correo en Setup.' });
      const existing = findUserByEmail(project.id, body.email);
      if ((purpose === 'reset' || purpose === 'verify') && !existing) {
        return json(res, 200, { ok: true, sent: true }); // sin filtrar qué correos existen
      }
      if (purpose === 'login' && !existing && !project.auth?.allowSignup) {
        return json(res, 200, { ok: true, sent: true });
      }
      const { code, email } = await requestCode(project.id, body.email, purpose);
      const r = await sendCodeMail(project, email, code, purpose);
      if (!r.ok) return json(res, 502, { ok: false, error: 'No se pudo enviar el correo: ' + (r.detail || r.reason || '') });
      return json(res, 200, { ok: true, sent: true, fallback: r.fallback || undefined });
    }

    if (action === 'code-login') {
      if (!rateOk(ip, 'auth', 30)) return json(res, 429, { ok: false, error: 'Demasiados intentos — espera unos minutos.' });
      if (!project.auth?.codeLogin) return json(res, 403, { ok: false, error: 'Este proyecto no admite entrar con código.' });
      const v = await verifyCode(project.id, body.email, 'login', body.code);
      if (!v.ok) return json(res, 401, { ok: false, error: v.error });
      let u = findUserByEmail(project.id, v.email);
      if (!u) {
        if (!project.auth?.allowSignup) return json(res, 403, { ok: false, error: 'Este proyecto no admite registros nuevos.' });
        u = await createUser(project.id, { email: v.email, name: body.name, verified: true, provider: 'code' });
      } else {
        if (u.disabled) return json(res, 403, { ok: false, error: 'Cuenta desactivada.' });
        if (!u.verified) await mutateUser(project.id, u.uid, (x) => { x.verified = true; });
      }
      return json(res, 200, await authResponse(project, u, ua));
    }

    if (action === 'verify-email') {
      const v = await verifyCode(project.id, body.email, 'verify', body.code);
      if (!v.ok) return json(res, 400, { ok: false, error: v.error });
      const u = findUserByEmail(project.id, v.email);
      if (u) await mutateUser(project.id, u.uid, (x) => { x.verified = true; });
      return json(res, 200, { ok: true, verified: true });
    }

    if (action === 'reset-confirm') {
      if (!rateOk(ip, 'auth', 30)) return json(res, 429, { ok: false, error: 'Demasiados intentos.' });
      if (!body.newPassword || String(body.newPassword).length < 6) return json(res, 400, { ok: false, error: 'La contraseña nueva debe tener al menos 6 caracteres.' });
      const v = await verifyCode(project.id, body.email, 'reset', body.code);
      if (!v.ok) return json(res, 400, { ok: false, error: v.error });
      const u = findUserByEmail(project.id, v.email);
      if (!u) return json(res, 404, { ok: false, error: 'Cuenta no encontrada.' });
      const crypto = await import('node:crypto');
      await mutateUser(project.id, u.uid, (x) => {
        x.salt = crypto.randomBytes(16).toString('hex');
        x.hash = crypto.scryptSync(String(body.newPassword), x.salt, 64).toString('hex');
        x.verified = true;
        if (!x.providers.includes('password')) x.providers.push('password');
        x.refresh = [];   // cierra sesiones antiguas
      });
      return json(res, 200, { ok: true });
    }

    if (action === 'refresh') {
      const u = verifyRefreshToken(project.id, body.refreshToken);
      if (!u) return json(res, 401, { ok: false, error: 'Sesión caducada — vuelve a entrar.', code: 'invalid-refresh' });
      return json(res, 200, { ok: true, token: mintBaseToken(project, u), expires_in: 3600, user: publicUser(u) });
    }

    if (action === 'logout') {
      await revokeRefreshToken(project.id, body.refreshToken);
      return json(res, 200, { ok: true });
    }

    if (action === 'me') {
      const a = needAuth();
      const u = getUser(project.id, a.uid);
      if (!u || u.disabled) return json(res, 401, { ok: false, error: 'Cuenta no disponible.' });
      return json(res, 200, { ok: true, user: publicUser(u) });
    }

    if (action === 'profile-update') {
      const a = needAuth();
      const u = await mutateUser(project.id, a.uid, (x) => {
        if (body.name !== undefined) x.name = String(body.name || '').slice(0, 80) || null;
        if (body.photoURL !== undefined) x.photoURL = String(body.photoURL || '').slice(0, 500) || null;
      });
      return json(res, 200, { ok: true, user: publicUser(u) });
    }

    if (action === 'password-change') {
      const a = needAuth();
      if (!body.newPassword || String(body.newPassword).length < 6) return json(res, 400, { ok: false, error: 'La contraseña nueva debe tener al menos 6 caracteres.' });
      const u = getUser(project.id, a.uid);
      if (!u) return json(res, 404, { ok: false, error: 'Cuenta no encontrada.' });
      if (u.hash && !verifyUserPassword(project.id, u.email, body.oldPassword || '')) {
        return json(res, 401, { ok: false, error: 'La contraseña actual no es correcta.' });
      }
      const crypto = await import('node:crypto');
      await mutateUser(project.id, a.uid, (x) => {
        x.salt = crypto.randomBytes(16).toString('hex');
        x.hash = crypto.scryptSync(String(body.newPassword), x.salt, 64).toString('hex');
        if (!x.providers.includes('password')) x.providers.push('password');
      });
      return json(res, 200, { ok: true });
    }

    if (action === 'account-delete') {
      const a = needAuth();
      const u = getUser(project.id, a.uid);
      if (!u) return json(res, 404, { ok: false, error: 'Cuenta no encontrada.' });
      if (u.hash && !verifyUserPassword(project.id, u.email, body.password || '')) {
        return json(res, 401, { ok: false, error: 'Confirma con tu contraseña para borrar la cuenta.' });
      }
      await deleteUser(project.id, a.uid);
      return json(res, 200, { ok: true, deleted: true });
    }

    /* ================= DB ================= */

    const colOf = (p) => parsePath(p).slice(0, -1).join('/');

    if (action === 'db-get') {
      const p = String(url.searchParams.get('path') || body.path || '');
      const doc = dbGet(project.id, p);
      /* doc inexistente + usuario identificado → exists:false (el patrón
         ensureUserDoc de las apps reales: leer, y si no está, crearlo). */
      if (!doc && auth) return json(res, 200, { ok: true, doc: null });
      const acc = checkDbAccess(project, rules, { op: 'read', colPath: colOf(p), docId: parsePath(p).pop(), existing: doc, auth });
      if (!acc.ok) return json(res, 403, { ok: false, error: acc.error });
      return json(res, 200, { ok: true, doc });
    }

    if (action === 'db-query' || action === 'db-count') {
      const col = String(url.searchParams.get('col') || body.col || '');
      let where = body.where;
      if (!where && url.searchParams.get('where')) { try { where = JSON.parse(url.searchParams.get('where')); } catch {} }
      where = Array.isArray(where) ? where : [];
      if (action === 'db-count') {
        // el recuento respeta la visibilidad: si la lectura no es pública, filtra
        const r = dbQuery(project.id, col, { where, limit: 100000, maxQueryLimit: 100000 });
        const visible = r.docs.filter((d) => checkDbAccess(project, rules, { op: 'read', colPath: col, docId: d.id, existing: d, auth }).ok);
        return json(res, 200, { ok: true, count: visible.length });
      }
      /* v232 · la visibilidad se aplica ANTES de paginar y de contar. Antes «total» contaba también los documentos que el
         visitante no puede leer (con condiciones servía para averiguar su contenido) y una página podía volver corta. */
      const all = dbQuery(project.id, col, { where, orderBy: Array.isArray(body.orderBy) ? body.orderBy : [], limit: 100000, offset: 0, maxQueryLimit: 100000 });
      const visible = all.docs.filter((d) => checkDbAccess(project, rules, { op: 'read', colPath: col, docId: d.id, existing: d, auth }).ok);
      const lim = Math.max(1, Math.min(Number(project.limits?.maxQueryLimit) || 500, Number(body.limit ?? url.searchParams.get('limit') ?? 100) || 100));
      const off = Math.max(0, Number(body.offset) || 0);
      return json(res, 200, { ok: true, docs: visible.slice(off, off + lim), total: visible.length });
    }

    if (action === 'db-add') {
      const col = String(body.col || '');
      const id = autoId();
      const p = col + '/' + id;
      const acc = checkDbAccess(project, rules, { op: 'create', colPath: col, docId: id, existing: null, incoming: body.data, auth });
      if (!acc.ok) return json(res, 403, { ok: false, error: acc.error });
      const doc = await dbSet(project.id, p, body.data || {}, { uid: auth?.uid || null, maxDocBytes: project.limits?.maxDocBytes });
      return json(res, 200, { ok: true, id, doc });
    }

    if (action === 'db-set' || action === 'db-update') {
      const p = String(body.path || '');
      const segs = parsePath(p);
      const existing = dbGet(project.id, p);
      if (action === 'db-update' && !existing) return json(res, 404, { ok: false, error: 'El documento no existe (updateDoc exige que exista).' });
      const op = existing ? 'update' : 'create';
      const acc = checkDbAccess(project, rules, { op, colPath: segs.slice(0, -1).join('/'), docId: segs[segs.length - 1], existing, incoming: body.data, auth });
      if (!acc.ok) return json(res, 403, { ok: false, error: acc.error });
      const doc = await dbSet(project.id, p, body.data || {}, {
        merge: action === 'db-update' ? true : !!body.merge,
        uid: auth?.uid || null,
        maxDocBytes: project.limits?.maxDocBytes,
      });
      return json(res, 200, { ok: true, doc });
    }

    if (action === 'db-delete') {
      const p = String(body.path || '');
      const segs = parsePath(p);
      const existing = dbGet(project.id, p);
      const acc = checkDbAccess(project, rules, { op: 'delete', colPath: segs.slice(0, -1).join('/'), docId: segs[segs.length - 1], existing, auth });
      if (!acc.ok) return json(res, 403, { ok: false, error: acc.error });
      const r = await dbDelete(project.id, p);
      return json(res, 200, { ok: true, ...r });
    }

    /* ============ TIEMPO REAL (SSE) ============ */

    if (action === 'watch') {
      const col = String(url.searchParams.get('col') || '');
      parsePath(col); // valida
      let where = [];
      try { const w = url.searchParams.get('where'); if (w) where = JSON.parse(w); } catch {}
      if (_sseCount >= SSE_MAX) return json(res, 503, { ok: false, error: 'Demasiadas suscripciones abiertas en este servidor.' });

      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      const send = (event, data) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {} };

      // instantánea inicial (con reglas de lectura)
      try {
        const snap = dbQuery(project.id, col, { where: Array.isArray(where) ? where : [], limit: 1000, maxQueryLimit: 1000 });
        const docs = snap.docs.filter((d) => checkDbAccess(project, rules, { op: 'read', colPath: col, docId: d.id, existing: d, auth }).ok);
        send('snapshot', { col, docs });
      } catch (e) { send('error', { error: String(e?.message || e) }); }

      _sseCount++;
      const un = subscribe(project.id, (entry) => {
        if (entry.col !== col) return;
        try {
          if (entry.type === 'delete') { send('change', { type: 'delete', col, id: entry.id, seq: entry.seq }); return; }
          const doc = dbGet(project.id, col + '/' + entry.id);
          const freshRules = loadRules(project.id);
          const acc = checkDbAccess(project, freshRules, { op: 'read', colPath: col, docId: entry.id, existing: doc, auth });
          if (!acc.ok) { send('change', { type: 'delete', col, id: entry.id, seq: entry.seq, hidden: true }); return; }
          send('change', { type: 'set', col, id: entry.id, doc, seq: entry.seq });
        } catch {}
      });
      const hb = setInterval(() => { try { res.write(': latido\n\n'); } catch {} }, 25000);
      const bye = () => { clearInterval(hb); un(); _sseCount = Math.max(0, _sseCount - 1); try { res.end(); } catch {} };
      req.on('close', bye);
      req.on('error', bye);
      return; // el stream queda abierto
    }

    /* ================= STORAGE ================= */

    if (action === 'st-put') {
      const clean = sanitizeStoragePath(body.path);
      if (!clean) return json(res, 400, { ok: false, error: 'Ruta de storage inválida.' });
      const acc = checkStorageAccess(project, rules, { op: 'write', cleanPath: clean, auth });
      if (!acc.ok) return json(res, 403, { ok: false, error: acc.error });
      let buf;
      try { buf = Buffer.from(String(body.base64 || '').replace(/\s+/g, ''), 'base64'); } catch { return json(res, 400, { ok: false, error: 'base64 inválido.' }); }
      if (!buf.length) return json(res, 400, { ok: false, error: 'Archivo vacío.' });
      const r = await storagePut(project.id, clean, buf, { contentType: body.contentType || 'application/octet-stream', uid: auth?.uid || null, rules, project });
      return json(res, 200, { ok: true, ...r, url: `/api/base?action=file&project=${encodeURIComponent(project.id)}&k=${encodeURIComponent(project.apiKey)}&path=${encodeURIComponent(clean)}` });
    }

    if (action === 'file') {
      const clean = sanitizeStoragePath(url.searchParams.get('path'));
      if (!clean) return json(res, 400, { ok: false, error: 'Ruta inválida.' });
      const acc = checkStorageAccess(project, rules, { op: 'read', cleanPath: clean, auth });
      if (!acc.ok) return json(res, 403, { ok: false, error: acc.error });
      const f = storageGet(project.id, clean);
      if (!f) return json(res, 404, { ok: false, error: 'Archivo no encontrado.' });
      res.statusCode = 200;
      /* v225 · esto lo ha subido un usuario final de una app y se sirve desde el dominio del panel: se trata como contenido AJENO.
         Lo que el navegador solo muestra (imágenes de mapa de bits, audio, vídeo, PDF, texto) se ve en línea; lo que puede llevar
         código (HTML, SVG, XML, guiones…) se DESCARGA si alguien lo abre como página —dentro de <img>, <script> o <link> sigue
         funcionando igual—, y nada se interpreta con un tipo distinto del declarado. */
      const ct = String(f.contentType || 'application/octet-stream').toLowerCase().split(';')[0].trim();
      const inline = /^(image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf|text\/plain|application\/json|font\/[\w.+-]+)$/.test(ct);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (ct !== 'application/pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
      if (!inline) { const base = String(clean).split('/').pop() || 'archivo'; res.setHeader('Content-Disposition', "attachment; filename=\"" + base.replace(/[^\w.\- ]+/g, '_').slice(0, 120) + "\"; filename*=UTF-8''" + encodeURIComponent(base).slice(0, 400)); }
      res.setHeader('Content-Type', f.contentType);
      res.setHeader('Content-Length', String(f.size));
      res.setHeader('Cache-Control', (rules.storage?.read === 'public') ? 'public, max-age=3600' : 'private, no-store');
      return res.end(f.buf);
    }

    if (action === 'st-list') {
      const prefix = String(url.searchParams.get('prefix') || body.prefix || '');
      const acc = checkStorageAccess(project, rules, { op: 'read', cleanPath: prefix ? (sanitizeStoragePath(prefix) || '') : '', auth });
      if (!acc.ok) return json(res, 403, { ok: false, error: acc.error });
      return json(res, 200, { ok: true, files: storageList(project.id, prefix) });
    }

    if (action === 'st-delete') {
      const clean = sanitizeStoragePath(body.path);
      if (!clean) return json(res, 400, { ok: false, error: 'Ruta inválida.' });
      const acc = checkStorageAccess(project, rules, { op: 'write', cleanPath: clean, auth });
      if (!acc.ok) return json(res, 403, { ok: false, error: acc.error });
      const r = await storageDelete(project.id, clean);
      return json(res, 200, { ok: true, ...r });
    }

    return json(res, 400, { ok: false, error: 'action desconocida: ' + action });
  } catch (e) {
    return json(res, e?.status || 500, { ok: false, error: String(e?.message || e).slice(0, 400), code: e?.code });
  }
}

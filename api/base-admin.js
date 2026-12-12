// /api/base-admin.js — 🧡 BYTGON BASE · Gestión del dueño (v163)
// ============================================================================
// La API que usa base-lab.html (el panel). SOLO para el dueño de la casa:
// misma autenticación que todos los endpoints admin (Google/Firebase, 🎫 Pase
// de Casa, sesión local del Desktop — verifyFirebaseHeaderOrThrow).
//
// Acciones: proyectos (crear/editar/borrar/rotar clave/modo nativo⇄firebase),
// usuarios finales (listar/crear/editar/contraseña/código/borrar), explorador
// de datos (colecciones/consultas/editar docs — SALTÁNDOSE las reglas: el
// dueño manda), storage, reglas, estadísticas, journal y export completo.
// El dueño ve la apiKey (es suya). En serverless: honestidad (la central).
// ============================================================================

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import {
  assertBaseLocal, loadProjects, getProject, createProject, updateProject, deleteProject, rotateProjectKey,
  listUsers, getUser, createUser, mutateUser, deleteUser, publicUser, requestCode,
  dbGet, dbSet, dbDelete, dbQuery, dbListCollections, parsePath,
  loadRules, saveRules, defaultRules,
  sanitizeStoragePath, storagePut, storageGet, storageList, storageDelete,
  projectStats, journalTail, exportProject,
} from '../lib/base-core.js';
import { mailerReady } from '../lib/mailer.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}
function cors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
  res.setHeader('Cache-Control', 'no-store');
}
function readBody(req, maxBytes = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string') { try { return resolve(JSON.parse(req.body)); } catch { return resolve({}); } }
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > maxBytes) { reject(new Error('Cuerpo demasiado grande.')); try { req.destroy(); } catch {} } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('JSON inválido.')); } });
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  try { await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return json(res, 401, { ok: false, error: 'auth: ' + (e.message || e) }); }

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || 'summary';

  try { assertBaseLocal(action); }
  catch (e) { return json(res, e.status || 400, { ok: false, error: String(e.message || e), not_local: true }); }

  let body = {};
  if (req.method === 'POST') {
    try { body = await readBody(req); }
    catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
  }
  const pid = String(url.searchParams.get('project') || body.project || '');
  const needProject = () => {
    const p = getProject(pid);
    if (!p) throw Object.assign(new Error('Proyecto no encontrado: ' + (pid || '(vacío)')), { status: 404 });
    return p;
  };

  try {
    /* ---------------- PROYECTOS ---------------- */

    if (action === 'summary') {
      const list = loadProjects().projects.map((p) => {
        let stats = null;
        try { stats = projectStats(p.id); } catch {}
        return { ...p, stats };
      });
      return json(res, 200, { ok: true, projects: list, mailer: mailerReady() });
    }

    if (action === 'project-get') {
      const p = needProject();
      return json(res, 200, { ok: true, project: p, rules: loadRules(p.id), stats: projectStats(p.id) });
    }

    if (action === 'project-create') {
      const p = await createProject({ id: body.id, name: body.name });
      return json(res, 200, { ok: true, project: p });
    }

    if (action === 'project-update') {
      needProject();
      const p = await updateProject(pid, body.patch || body);
      return json(res, 200, { ok: true, project: p });
    }

    if (action === 'project-rotate-key') {
      needProject();
      const p = await rotateProjectKey(pid);
      return json(res, 200, { ok: true, project: p });
    }

    if (action === 'project-delete') {
      needProject();
      const r = await deleteProject(pid);
      return json(res, 200, r);
    }

    /* ---------------- USUARIOS ---------------- */

    if (action === 'users-list') {
      needProject();
      return json(res, 200, { ok: true, users: listUsers(pid, { q: url.searchParams.get('q') || body.q || '', limit: Number(url.searchParams.get('limit') || body.limit || 200) }) });
    }

    if (action === 'user-create') {
      needProject();
      const u = await createUser(pid, { email: body.email, password: body.password, name: body.name, verified: !!body.verified });
      return json(res, 200, { ok: true, user: publicUser(u) });
    }

    if (action === 'user-update') {
      needProject();
      const u = await mutateUser(pid, body.uid, (x) => {
        if (body.name !== undefined) x.name = String(body.name || '').slice(0, 80) || null;
        if (body.photoURL !== undefined) x.photoURL = String(body.photoURL || '').slice(0, 500) || null;
        if (body.verified !== undefined) x.verified = !!body.verified;
        if (body.disabled !== undefined) { x.disabled = !!body.disabled; if (x.disabled) x.refresh = []; }
      });
      return json(res, 200, { ok: true, user: publicUser(u) });
    }

    if (action === 'user-set-password') {
      needProject();
      if (!body.password || String(body.password).length < 6) return json(res, 400, { ok: false, error: 'Mínimo 6 caracteres.' });
      const crypto = await import('node:crypto');
      const u = await mutateUser(pid, body.uid, (x) => {
        x.salt = crypto.randomBytes(16).toString('hex');
        x.hash = crypto.scryptSync(String(body.password), x.salt, 64).toString('hex');
        if (!x.providers.includes('password')) x.providers.push('password');
        x.refresh = [];
      });
      return json(res, 200, { ok: true, user: publicUser(u) });
    }

    /* Sin Resend configurado, el dueño puede generar un código de acceso y
       dárselo al usuario por el canal que quiera (el código solo se muestra
       AQUÍ, al dueño autenticado; en el servidor vive hasheado). */
    if (action === 'user-code-issue') {
      const p = needProject();
      const purpose = ['login', 'verify', 'reset'].includes(body.purpose) ? body.purpose : 'login';
      const { code, email } = await requestCode(pid, body.email, purpose);
      return json(res, 200, { ok: true, email, purpose, code, expiresInMin: 10, hint: `Dale este código al usuario: entra en ${p.name} con "entrar con código".` });
    }

    if (action === 'user-delete') {
      needProject();
      const r = await deleteUser(pid, body.uid);
      return json(res, 200, r);
    }

    /* ---------------- DATOS (el dueño manda: sin reglas) ---------------- */

    if (action === 'db-collections') {
      needProject();
      const parent = String(url.searchParams.get('parent') || body.parent || '');
      return json(res, 200, { ok: true, collections: dbListCollections(pid, parent) });
    }

    if (action === 'db-query') {
      needProject();
      const col = String(url.searchParams.get('col') || body.col || '');
      const r = dbQuery(pid, col, {
        where: Array.isArray(body.where) ? body.where : [],
        orderBy: Array.isArray(body.orderBy) ? body.orderBy : [],
        limit: body.limit || Number(url.searchParams.get('limit')) || 100,
        offset: body.offset || 0,
        maxQueryLimit: 5000,
      });
      return json(res, 200, { ok: true, ...r });
    }

    if (action === 'db-get') {
      needProject();
      const p = String(url.searchParams.get('path') || body.path || '');
      return json(res, 200, { ok: true, doc: dbGet(pid, p) });
    }

    if (action === 'db-set') {
      const project = needProject();
      parsePath(String(body.path || ''));
      const doc = await dbSet(pid, body.path, body.data || {}, { merge: !!body.merge, uid: 'owner', maxDocBytes: Math.max(project.limits?.maxDocBytes || 0, 1024 * 1024) });
      return json(res, 200, { ok: true, doc });
    }

    if (action === 'db-delete') {
      needProject();
      const r = await dbDelete(pid, String(body.path || ''));
      return json(res, 200, { ok: true, ...r });
    }

    /* ---------------- REGLAS ---------------- */

    if (action === 'rules-get') {
      needProject();
      return json(res, 200, { ok: true, rules: loadRules(pid), defaults: defaultRules() });
    }

    if (action === 'rules-set') {
      needProject();
      const clean = await saveRules(pid, body.rules || {});
      return json(res, 200, { ok: true, rules: clean });
    }

    /* ---------------- STORAGE ---------------- */

    if (action === 'st-list') {
      needProject();
      return json(res, 200, { ok: true, files: storageList(pid, String(url.searchParams.get('prefix') || body.prefix || '')) });
    }

    if (action === 'st-put') {
      const project = needProject();
      const clean = sanitizeStoragePath(body.path);
      if (!clean) return json(res, 400, { ok: false, error: 'Ruta inválida.' });
      let buf;
      try { buf = Buffer.from(String(body.base64 || '').replace(/\s+/g, ''), 'base64'); } catch { return json(res, 400, { ok: false, error: 'base64 inválido.' }); }
      // el dueño no está sujeto a los contentTypes de las reglas: reglas amplias ad-hoc
      const r = await storagePut(pid, clean, buf, {
        contentType: body.contentType || 'application/octet-stream', uid: 'owner',
        rules: { storage: { maxBytes: project.limits?.maxUploadBytes || 25 * 1024 * 1024, contentTypes: [] } }, project,
      });
      return json(res, 200, { ok: true, ...r });
    }

    if (action === 'st-get') {
      needProject();
      const clean = sanitizeStoragePath(url.searchParams.get('path') || body.path);
      if (!clean) return json(res, 400, { ok: false, error: 'Ruta inválida.' });
      const f = storageGet(pid, clean);
      if (!f) return json(res, 404, { ok: false, error: 'No encontrado.' });
      res.statusCode = 200;
      res.setHeader('Content-Type', f.contentType);
      res.setHeader('Content-Length', String(f.size));
      return res.end(f.buf);
    }

    if (action === 'st-delete') {
      needProject();
      const clean = sanitizeStoragePath(body.path);
      if (!clean) return json(res, 400, { ok: false, error: 'Ruta inválida.' });
      const r = await storageDelete(pid, clean);
      return json(res, 200, { ok: true, ...r });
    }

    /* ---------------- ACTIVIDAD + EXPORT ---------------- */

    if (action === 'stats') {
      needProject();
      return json(res, 200, { ok: true, stats: projectStats(pid) });
    }

    if (action === 'journal') {
      needProject();
      return json(res, 200, { ok: true, entries: journalTail(pid, Number(url.searchParams.get('n') || body.n || 50)) });
    }

    if (action === 'export') {
      needProject();
      return json(res, 200, { ok: true, dump: exportProject(pid) });
    }

    return json(res, 400, { ok: false, error: 'action desconocida: ' + action });
  } catch (e) {
    return json(res, e?.status || 500, { ok: false, error: String(e?.message || e).slice(0, 400) });
  }
}

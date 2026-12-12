// ═══════════════════════════════════════════════════════════════════════════
// api/video-motions.js — MOTION GRAPHICS del Video Studio
// GET  ?action=list           → integrados (meta) + personalizados del usuario
// GET  ?action=code&name=X    → código fuente del motion X del usuario
// POST ?action=save {name,code} → guarda <DATA>/motions/Name.tsx (crea/actualiza)
// POST ?action=delete {name}  → borra un motion del usuario
//
// Los personalizados son componentes React (.tsx) con export default.
// Se compilan e inyectan en el motor al renderizar (scripts/bvs-render.mjs);
// en el editor se ven como tarjeta y al exportar, de verdad.
// ═══════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensureDirs } from '../lib/video-store.js';
import { BUILTIN_MOTIONS_META } from '../lib/video-motions-meta.js';

export const config = { runtime: 'nodejs' };

const MOTIONS_DIR = path.join(DATA_DIR, 'motions');
const NAME_RE = /^[A-Za-z][\w-]{0,63}$/;

function bad(res, code, error) { return res.status(code).json({ ok: false, error }); }

async function readBodyJson(req, limit = 2 * 1024 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('body demasiado grande'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/* v214 · SIEMPRE con credencial. Hasta la v213, sin VIDEO_STUDIO_TOKEN ni ADMIN_TOKEN definidos esta ruta dejaba pasar a cualquiera
   (instalar herramientas, lanzar trabajos pesados, guardar código de «motions», cambiar la configuración). Ahora entra: quien presente
   el token (si está definido), el dueño con su sesión (Authorization: Bearer …) o una petición hecha desde la propia máquina. */
function isLocalRequest(req) { const ra = String((req.socket && req.socket.remoteAddress) || ''); return /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(ra) && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'] && !req.headers['x-real-ip']; }
async function hasAccess(req) {
  const want = process.env.VIDEO_STUDIO_TOKEN || process.env.ADMIN_TOKEN || '';
  const got = req.headers['x-video-token'] || req.headers['x-admin-token'] || '';
  if (want && got && String(got) === String(want)) return true;
  if (/^Bearer\s+\S+/i.test(String(req.headers.authorization || ''))) { try { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); await verifyFirebaseHeaderOrThrow(req); return true; } catch { /* no es el dueño */ } }
  return isLocalRequest(req);
}
async function checkAuth(req, res) {
  if (await hasAccess(req)) return true;
  bad(res, 401, 'Unauthorized: inicia sesión (o cabecera x-video-token)');
  return false;
}

function listUser() {
  if (!fs.existsSync(MOTIONS_DIR)) return [];
  return fs.readdirSync(MOTIONS_DIR)
    .filter((f) => /\.(tsx|jsx)$/.test(f) && NAME_RE.test(f.replace(/\.(tsx|jsx)$/, '')))
    .map((f) => {
      const st = fs.statSync(path.join(MOTIONS_DIR, f));
      return {
        id: f.replace(/\.(tsx|jsx)$/, ''),
        emoji: '🧩', custom: true, category: 'personalizado',
        name: f.replace(/\.(tsx|jsx)$/, ''),
        description: 'Motion personalizado (.tsx).',
        duration: 4, defaults: {}, size: st.size,
        modified: st.mtime.toISOString(),
      };
    });
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  ensureDirs();
  const q = req.query || {};
  const action = String(q.action || 'list');

  try {
    if (req.method === 'GET') {
      if (!(await checkAuth(req, res))) return;   /* v214: también las lecturas */
      if (action === 'list') {
        return res.status(200).json({
          ok: true, v: '1.4',
          builtin: BUILTIN_MOTIONS_META,
          user: listUser(),
        });
      }
      if (action === 'code') {
        const name = String(q.name || '');
        if (!NAME_RE.test(name)) return bad(res, 400, 'nombre inválido');
        const f = ['tsx', 'jsx'].map((e) => path.join(MOTIONS_DIR, `${name}.${e}`)).find((p) => fs.existsSync(p));
        if (!f) return bad(res, 404, 'motion no encontrado');
        return res.status(200).json({ ok: true, name, code: fs.readFileSync(f, 'utf8') });
      }
      return bad(res, 400, 'acción GET desconocida: ' + action);
    }

    if (req.method === 'POST') {
      if (!(await checkAuth(req, res))) return;
      const body = await readBodyJson(req);

      if (action === 'save') {
        const name = String(body.name || '').replace(/\.(tsx|jsx)$/, '');
        const code = String(body.code || '');
        if (!NAME_RE.test(name)) return bad(res, 400, 'nombre inválido: usa letras/números/guiones y empieza por letra (p.ej. MiIntro)');
        if (BUILTIN_MOTIONS_META.some((m) => m.id.toLowerCase() === name.toLowerCase())) {
          return bad(res, 400, `"${name}" es un motion integrado: elige otro nombre`);
        }
        if (!code.trim()) return bad(res, 400, 'code requerido (contenido del .tsx)');
        if (code.length > 300 * 1024) return bad(res, 400, 'máximo 300KB');
        if (!/export\s+default/.test(code)) {
          return bad(res, 400, 'el componente debe tener "export default" (React.FC que recibe las props del clip)');
        }
        fs.mkdirSync(MOTIONS_DIR, { recursive: true });
        fs.writeFileSync(path.join(MOTIONS_DIR, `${name}.tsx`), code, 'utf8');
        return res.status(200).json({ ok: true, name, user: listUser(), note: 'listo: úsalo con op add_motion o desde el panel Motions; se compila al renderizar' });
      }

      if (action === 'delete') {
        const name = String(body.name || '');
        if (!NAME_RE.test(name)) return bad(res, 400, 'nombre inválido');
        let deleted = false;
        for (const e of ['tsx', 'jsx']) {
          const f = path.join(MOTIONS_DIR, `${name}.${e}`);
          if (fs.existsSync(f)) { fs.unlinkSync(f); deleted = true; }
        }
        if (!deleted) return bad(res, 404, 'motion no encontrado');
        return res.status(200).json({ ok: true, deleted: name, user: listUser() });
      }

      return bad(res, 400, 'acción POST desconocida: ' + action);
    }

    return bad(res, 405, 'método no soportado');
  } catch (e) {
    console.error('[video-motions]', e);
    return bad(res, 500, String(e?.message || e));
  }
}

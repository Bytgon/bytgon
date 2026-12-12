// /api/genesis-store.js — 🥚 v65 · Huevos Bytgon Génesis EN LA CENTRAL
// Guarda/carga/lista los ficheros .bytgon (pesos+optimizador+vida) de los
// huevos en el árbol LOCAL del VPS/Desktop (la central), como espejo/respaldo
// de la copia del navegador. Así el huevo vive también fuera del dispositivo:
// puedes recuperarlo, moverlo entre equipos o entrenarlo en grande.
//
//   POST ?action=save   { id, name?, base64 }         → guarda eggs/<id>.bytgon (+ snapshot con fecha)
//   GET  ?action=list                                  → { eggs:[{id,file,size,mtime}] }
//   GET  ?action=load&id=<id>[&file=<file>]            → { base64, file, size }
//   POST ?action=delete { file }                       → borra un snapshot (con backup)
//
// Solo opera en la central con árbol local (VPS/Desktop). En Vercel serverless
// lo dice honestamente (allí no hay disco persistente). GitHub NO se usa aquí:
// los .bytgon pueden pesar MB — el sitio natural es la central.

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

const EGGS_DIR = 'models/bytgon-genesis/eggs';
const safeId = (s) => String(s || '').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 60);

function json(res, code, obj) { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = ''; req.on('data', c => { b += c; if (b.length > 60e6) { reject(new Error('archivo demasiado grande (>60MB)')); try { req.destroy(); } catch {} } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('JSON inválido')); } });
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  try { await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return json(res, 401, { error: 'auth: ' + (e.message || e) }); }

  // Solo central con árbol local. En serverless (Vercel) no hay disco persistente.
  let lt, isServerless;
  try {
    const vd = await import('../lib/vps-detect.js');
    isServerless = vd.isServerless();
    if (isServerless) return json(res, 400, { error: 'Los huevos se alojan en tu CENTRAL (VPS/Desktop). Este proceso es serverless (Vercel): abre el panel desde tu VPS para guardarlos ahí.', not_local: true });
    lt = await import('../lib/local-tree.js');
  } catch (e) { return json(res, 500, { error: 'entorno: ' + (e.message || e) }); }

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || 'list';

  try {
    /* ---------- listar huevos guardados en la central ---------- */
    if (action === 'list') {
      let items = [];
      try { const t = lt.localTree(EGGS_DIR); items = (t.items || []).filter(i => i.type === 'file' && /\.bytgon$/i.test(i.path)); } catch {}
      const eggs = items.map(i => {
        const file = i.path.replace(EGGS_DIR + '/', '');
        const id = file.replace(/__.*$/, '').replace(/\.bytgon$/i, '');
        return { id, file, path: i.path, size: i.size || 0 };
      }).sort((a, b) => a.file.localeCompare(b.file));
      return json(res, 200, { ok: true, dir: EGGS_DIR, eggs });
    }

    /* ---------- cargar un huevo (por id → el "latest", o por file exacto) ---------- */
    if (action === 'load') {
      let file = url.searchParams.get('file');
      const id = safeId(url.searchParams.get('id') || '');
      if (!file) {
        if (!id) return json(res, 400, { error: 'falta id o file' });
        file = `${EGGS_DIR}/${id}.bytgon`; // el "latest" canónico
      } else {
        file = file.replace(/^\/+/, '');
        if (!file.startsWith(EGGS_DIR + '/') || file.includes('..') || !/\.bytgon$/i.test(file)) return json(res, 400, { error: 'file inválido' });
      }
      let d = null;
      try { d = lt.localReadFile(file); } catch (e) { return json(res, 404, { error: 'no encontrado: ' + file }); }
      return json(res, 200, { ok: true, file, size: d.size, base64: d.base64 });
    }

    /* ---------- guardar (latest + snapshot con fecha) ---------- */
    if (action === 'save' && req.method === 'POST') {
      const b = await readBody(req);
      const id = safeId(b.id);
      if (!id) return json(res, 400, { error: 'falta id' });
      if (!b.base64 || typeof b.base64 !== 'string') return json(res, 400, { error: 'falta base64' });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const latest = `${EGGS_DIR}/${id}.bytgon`;                       // se sobrescribe (última vida)
      const snap = `${EGGS_DIR}/${id}__${stamp}.bytgon`;               // historial inmutable
      const r = lt.localWriteFiles([
        { path: latest, base64: b.base64 },
        { path: snap, base64: b.base64 }
      ], { backup: false });
      // Retención: deja como mucho 6 snapshots por huevo (borra los más viejos).
      try {
        const t = lt.localTree(EGGS_DIR);
        const snaps = (t.items || []).map(i => i.path).filter(p => p.includes(`/${id}__`) && /\.bytgon$/i.test(p)).sort();
        if (snaps.length > 6) for (const old of snaps.slice(0, snaps.length - 6)) { try { lt.localDelete(old); } catch {} }
      } catch {}
      return json(res, 200, { ok: true, id, latest, snapshot: snap, wrote: (r.added || []).length + (r.updated || []).length });
    }

    /* ---------- borrar un snapshot ---------- */
    if (action === 'delete' && req.method === 'POST') {
      const b = await readBody(req);
      let file = String(b.file || '').replace(/^\/+/, '');
      if (!file.startsWith(EGGS_DIR + '/') || file.includes('..') || !/\.bytgon$/i.test(file)) return json(res, 400, { error: 'file inválido' });
      try { lt.localDelete(file); } catch (e) { return json(res, 404, { error: 'no encontrado' }); }
      return json(res, 200, { ok: true, deleted: file });
    }

    return json(res, 400, { error: 'action desconocida: ' + action });
  } catch (e) {
    return json(res, 500, { error: String(e && e.message || e).slice(0, 300) });
  }
}

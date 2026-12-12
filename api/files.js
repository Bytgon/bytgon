// /api/files.js — v218 · FILES LAB 2: la API del escritorio de archivos
// =====================================================================================================================
// Todo trabaja sobre UBICACIONES con nombre (`root` = home | project) y rutas relativas a ellas (lib/fl-paths.js). Pide la sesión
// del dueño. Las dos rutas que un <img>/<video> pide sin cabeceras (`raw`, `thumb`) aceptan además el pase de lectura `tk` que el
// propio servidor entrega en `boot` (12 horas, solo leer: lib/fl-sign.js).
//
//   GET  ?action=boot                               → ubicaciones, escritorio (fijados y preferencias), recientes, más usadas, disco, pase
//   GET  ?action=list&root=&path=[&hidden=1][&see=1] → la carpeta (see=1: cuenta como «abierta» para recientes y más usadas)
//   GET  ?action=info&root=&path=[&size=1]          → un elemento (y el peso de una carpeta)
//   GET  ?action=text&root=&path=                   → texto para ver o editar (tope 1 MB; detecta binario, CRLF y BOM)
//   GET  ?action=raw&root=&path=[&tk=][&dl=1][&img=1][&see=1]  → el archivo por flujo, con rangos (vídeo, audio, PDF, descargas)
//   GET  ?action=thumb&root=&path=&w=320[&tk=]      → miniatura WebP de una imagen o cartel de un vídeo
//   GET  ?action=search&root=&path=&q=              → por nombre, con presupuesto de tiempo
//   GET  ?action=trash                              → la papelera (nueva y antigua)
//   GET  ?action=versions&root=&path=               → versiones guardadas de un archivo de texto
//   POST { action:'mkdir'|'newfile', root, path, name[, text] }
//   POST { action:'rename', root, path, name[, force] }
//   POST { action:'move'|'copy', items:[{root,path}], to:{root,path}[, force] }
//   POST { action:'trash', items:[{root,path}][, force] } · { action:'restore', ids:[…] } · { action:'purge', ids:[…] | all:true }
//   POST { action:'write', root, path, text, ifM, ifS, eol, bom[, force][, create] }   → 409 «changed» si cambió en el disco
//   POST { action:'version_restore', root, path, id }
//   POST { action:'desk', pins?, prefs? } · { action:'touch', root, path, k }
//   POST { action:'upload_plan', root, path, files:[{name,size,dir?}][, replace] }  → dónde subirá cada archivo el transporte de
//        subidas de siempre (/api/upload-stream: por trozos, reanudable)
// Lo que podría ejecutar código en la página (html, svg, js…) se entrega como texto o como descarga, nunca como página.
// Un archivo con credenciales (.env, claves, cuentas) se lista con candado y no se entrega.
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 120 };

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { FlError, FL_BUILD, roots, resolve, isSensitive, mimeFor, extOf, projectRoot } from '../lib/fl-paths.js';
import F from '../lib/fl-fs.js';
import T from '../lib/fl-trash.js';
import S from '../lib/fl-store.js';
import TH from '../lib/fl-thumbs.js';
import { sign, verify } from '../lib/fl-sign.js';
import { typeOf as typeOf254 } from '../lib/fl-paths.js';
/* ═══ v254 · A-16 · ayudas: EL PASE DE LECTURA YA NO ABRE CUALQUIER COSA ═══
   El pase (12 h) viaja en las direcciones de <img>, <video> y las descargas: se queda en el historial, en los registros, en una
   captura. Hasta hoy valía para CUALQUIER archivo de la instalación: con uno filtrado se leía memory/.desktop/identity.json (la
   clave que firma las sesiones del dueño) y, desde ahí, la casa entera para siempre. Ahora:
   · lo que lleva credenciales o da el control de la casa tiene candado, también por su ruta REAL (un enlace no lo saca);
   · el pase GENERAL abre los medios (imagen, vídeo, audio, PDF: lo que pintan <img>, <video> y <audio>) y, de lo demás, solo lo de
     «Mis archivos»; nunca a través de un enlace que salga de su ubicación;
   · para descargar cualquier otra cosa, la página pide con la sesión un pase para ESE archivo, de 15 minutos (?action=pass). */
const MEDIA254 = new Set(['image', 'video', 'audio', 'pdf']);
const real254 = (R) => { try { return fs.realpathSync(R.abs); } catch { return null; } };
const realOf254 = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const within254 = (real, root) => real === root || real.startsWith(root + path.sep);
/** ¿lleva credenciales por su ruta, o por la ruta real a la que lleva un enlace? */
function sensitive254(R) {
  if (isSensitive(R.rel)) return true;
  const real = real254(R); if (!real) return false;
  const pr = realOf254(projectRoot());
  if (within254(real, pr) && isSensitive(path.relative(pr, real).split(path.sep).join('/'))) return true;
  return isSensitive(real);
}
/** ¿su ruta real sigue dentro de su ubicación? */
const inside254 = (R) => { const real = real254(R); return !!real && within254(real, realOf254(R.root.abs)); };
/** ¿se puede abrir con el pase GENERAL? */
const generalOk254 = (R) => inside254(R) && (MEDIA254.has(typeOf254(R.name)) || R.rootId === 'home');
const scope254 = (R) => 'read|' + R.rootId + '|' + R.rel;

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-files-build', FL_BUILD); res.end(JSON.stringify(body)); }
const fail = (res, e) => { if (e instanceof FlError) return json(res, e.status || 400, { ok: false, code: e.code, error: e.message, ...(e.extra || {}) }); return json(res, e && e.status ? e.status : 500, { ok: false, code: 'error', error: String((e && e.message) || e).slice(0, 240) }); };
async function readBody(req, limit) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0, over = false;
  for await (const c of req) { size += c.length; if (size > limit) { over = true; chunks.length = 0; if (size > limit * 8) { try { req.destroy(); } catch { /* ya cerrada */ } break; } continue; } chunks.push(c); }
  if (over) throw new FlError('too_big', 'La petición es demasiado grande.', 413);
  const txt = Buffer.concat(chunks).toString('utf8'); if (!txt) return {};
  try { const j = JSON.parse(txt); return j && typeof j === 'object' ? j : {}; } catch { throw new FlError('json', 'El cuerpo no es JSON.', 400); }
}
async function serverless() { try { const vd = await import('../lib/vps-detect.js'); return !!(vd.isServerless && vd.isServerless()); } catch { return false; } }

/* ── un archivo por flujo, con rangos ── */
function sendFile(req, res, abs, st, { type, name, download = false, cache = 'private, max-age=0, must-revalidate', tag = '' }) {
  const size = st.size; const etag = '"' + size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + tag + '"';
  res.setHeader('Content-Type', type); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('ETag', etag); res.setHeader('Last-Modified', new Date(st.mtimeMs).toUTCString());
  res.setHeader('Cache-Control', cache); res.setHeader('X-Content-Type-Options', 'nosniff'); if (size > 8 * 1024 * 1024) res.setHeader('X-Accel-Buffering', 'no');   /* un archivo grande va directo al navegador: nginx no lo guarda antes en su disco temporal */
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); res.setHeader('x-files-build', FL_BUILD);
  if (type !== 'application/pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'");
  if (download) res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()]/g, escape));
  const inm = String(req.headers['if-none-match'] || '').split(',').map((x) => x.trim().replace(/^W\//, ''));
  if (inm.includes(etag) && !req.headers.range) { res.statusCode = 304; return res.end(); }
  const head = req.method === 'HEAD';
  const pipe = (opts) => { const rs = fs.createReadStream(abs, opts); rs.on('error', () => { try { res.destroy(); } catch { /* ya cerrado */ } }); res.on('close', () => { try { rs.destroy(); } catch { /* nada */ } }); rs.pipe(res); };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim()); const ifr = req.headers['if-range'];
  if (m && (m[1] !== '' || m[2] !== '') && (!ifr || ifr === etag)) {
    let start, end;
    if (m[1] === '') { const n = Math.min(size, Number(m[2])); start = size - n; end = size - 1; } else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2])); }
    if (!(size > 0 && start >= 0 && start <= end && start < size)) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + size); res.setHeader('Content-Length', '0'); return res.end(); }
    res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size); res.setHeader('Content-Length', String(end - start + 1));
    if (head) return res.end(); return pipe({ start, end });
  }
  res.statusCode = 200; res.setHeader('Content-Length', String(size)); if (head) return res.end(); if (!size) return res.end(); return pipe({});
}

async function recentsAlive(list, n) {
  const out = [];
  for (const r of list) { if (out.length >= n) break; try { const R = resolve(r.root, r.path); const st = await fsp.stat(R.abs); if ((r.k === 'd') === st.isDirectory()) out.push({ ...r, x: isSensitive(r.path) ? 1 : undefined }); } catch { /* ya no está: no se enseña (ni se borra del registro) */ } }
  return out;
}

/* el escritorio de fábrica: las carpetas del proyecto que existen en ESTA instalación y que más se usan a mano */
const FACTORY = [['assets/generated', 'Medios generados'], ['images', 'Imágenes'], ['music', 'Música'], ['3d', 'Modelos 3D'], ['history', 'Conversaciones'], ['memory', 'Memoria']];
async function factoryPins() { const out = []; for (const [p, t] of FACTORY) { try { if ((await fsp.stat(path.join(projectRoot(), p))).isDirectory()) out.push({ root: 'project', path: p, t }); } catch { /* no está en esta instalación */ } } return out; }

export default async function handler(req, res) {
  const q = req.query || {}; const method = req.method;
  res.setHeader('x-files-pase', '254');   /* v254 · A-16 · cabecera: con este servidor, el pase de lectura ya no abre cualquier cosa */
  if (method !== 'GET' && method !== 'POST' && method !== 'HEAD') return json(res, 405, { ok: false, error: 'GET o POST' });
  const qAction = String(q.action || '');
  /* lectura con pase (lo que piden <img>, <video> y las descargas): vale el pase firmado o la sesión */
  /* v254 · A-16 · pase: el de UN archivo vale para ese archivo; el general, para lo que dice generalOk254 (se mira más abajo) */
  let pass254 = '';
  if ((qAction === 'raw' || qAction === 'thumb') && (method === 'GET' || method === 'HEAD') && q.tk) {
    let R0 = null; try { R0 = resolve(String(q.root || 'home'), String(q.path || '')); } catch { /* la ruta la juzga quien la lea */ }
    if (R0 && R0.rel && verify(q.tk, scope254(R0))) pass254 = 'archivo'; else if (verify(q.tk, 'read')) pass254 = 'general';
  }
  const passOk = !!pass254;
  if (!passOk) { try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: String((e && e.message) || e) }); } }
  if (await serverless()) return json(res, 200, { ok: false, code: 'not_local', error: 'Files Lab trabaja sobre el disco de tu Bytgon: ábrelo desde tu servidor o tu ordenador, no desde una función sin disco.' });
  try {
    if (method === 'GET' || method === 'HEAD') {
      const action = qAction || 'boot'; const root = String(q.root || 'home'); const rel = String(q.path || '');
      if (action === 'boot') {
        const d = S.read(); const all = roots();
        let trashN = 0; try { trashN += (await fsp.readdir(path.join(projectRoot(), 'data', 'files', 'trash'))).length; } catch { /* vacía */ } try { trashN += (await fsp.readdir(path.join(projectRoot(), '.bytgon-sync', 'trash'))).length; } catch { /* sin papelera antigua */ }
        const used = []; for (const u of S.mostUsed(d, 12)) { if (used.length >= 8) break; try { const R = resolve(u.root, u.path); if ((await fsp.stat(R.abs)).isDirectory()) used.push({ root: u.root, path: u.path, n: u.n }); } catch { /* ya no está */ } }
        return json(res, 200, { ok: true, build: FL_BUILD, roots: Object.values(all).map((r) => ({ id: r.id, name: r.name, icon: r.icon, sub: r.sub, hint: r.hint, priv: !!r.priv })),
          desk: { pins: d.pins, prefs: d.prefs }, recents: await recentsAlive(d.recents, 14), used, disk: await F.disk(), tk: sign('read'), trash: { n: trashN }, factory: await factoryPins(),
          caps: { thumbs: !!TH.ffmpegBin(), classic: fs.existsSync(path.join(projectRoot(), 'files-lab-classic.html')), listMax: F.LIST_MAX } });
      }
      if (action === 'list') { const out = await F.list(root, rel, { hidden: q.hidden === '1' }); if (q.see === '1') { try { S.touch(out.root, out.path, 'd'); } catch { /* el registro es opcional */ } } return json(res, 200, out); }
      if (action === 'info') return json(res, 200, await F.info(root, rel, { size: q.size === '1' }));
      if (action === 'text') { if (sensitive254(resolve(root, rel))) throw new FlError('sensitive', 'Ese archivo lleva credenciales: Files Lab no lo abre. Si necesitas verlo, hazlo desde la terminal.', 403); return json(res, 200, await F.readText(root, rel)); }   /* v254 · A-16 · texto: también por la ruta real */
      if (action === 'pass') {   /* v254 · A-16: un pase para descargar ESE archivo (15 minutos), pedido con la sesión */
        const R = resolve(root, rel); if (!R.rel) throw new FlError('not_file', 'Falta el archivo.', 400);
        if (sensitive254(R)) throw new FlError('sensitive', 'Ese archivo lleva credenciales: Files Lab no lo entrega.', 403);
        let st; try { st = await fsp.stat(R.abs); } catch { throw new FlError('not_found', 'Ese archivo ya no existe.', 404); }
        if (!st.isFile()) throw new FlError('not_file', 'Eso es una carpeta.', 400);
        return json(res, 200, { ok: true, tk: sign(scope254(R), 15 * 60), ttl: 900 });
      }
      if (action === 'search') return json(res, 200, await F.search(root, rel, q.q, { hidden: q.hidden === '1' }));
      if (action === 'trash') return json(res, 200, await T.list());
      if (action === 'versions') return json(res, 200, await F.versions(root, rel));
      if (action === 'raw' || action === 'thumb') {
        const R = resolve(root, rel); if (!R.rel) throw new FlError('not_file', 'Falta el archivo.', 400);
        if (isSensitive(R.rel)) throw new FlError('sensitive', 'Ese archivo lleva credenciales: Files Lab no lo entrega.', 403);
        let st; try { st = await fsp.stat(R.abs); } catch { throw new FlError('not_found', 'Ese archivo ya no existe.', 404); }
        if (!st.isFile()) throw new FlError('not_file', 'Eso es una carpeta.', 400);
        /* v254 · A-16 · lectura: candado también por la ruta real; con pase, nunca a través de un enlace que salga de su ubicación; y el
           pase general solo abre lo suyo (si además viene la sesión, manda la sesión) */
        if (sensitive254(R)) throw new FlError('sensitive', 'Ese archivo lleva credenciales: Files Lab no lo entrega.', 403);
        if (pass254 && !inside254(R)) throw new FlError('pass_scope', 'Ese archivo está fuera de su ubicación: ábrelo desde Files Lab.', 403);
        if (pass254 === 'general' && !generalOk254(R)) { try { await verifyFirebaseHeaderOrThrow(req); } catch { throw new FlError('pass_scope', 'Este pase no abre ese archivo: ábrelo o descárgalo desde Files Lab.', 403); } }
        if (action === 'thumb') {
          const t = await TH.thumbFor(await fsp.realpath(R.abs).catch(() => R.abs), st, q.w, R.name);
          if (!t) return json(res, 404, { ok: false, code: 'no_thumb', error: 'Sin miniatura para este archivo.' });
          return sendFile(req, res, t.file, t.st, { type: 'image/webp', name: R.name + '.webp', cache: 'private, max-age=86400', tag: '-t' + t.w });
        }
        if (q.see === '1') { try { S.touch(R.rootId, R.rel, 'f'); } catch { /* opcional */ } }
        const dl = q.dl === '1'; const type = dl ? 'application/octet-stream' : mimeFor(R.name, { asImage: q.img === '1' });
        return sendFile(req, res, R.abs, st, { type, name: R.name, download: dl });
      }
      return json(res, 400, { ok: false, code: 'action', error: 'acción desconocida' });
    }
    /* ── POST ── */
    const body = await readBody(req, qAction === 'write' || qAction === 'newfile' ? 12 * 1024 * 1024 : 1024 * 1024);
    const action = String(body.action || qAction || ''); const root = String(body.root || ''); const rel = String(body.path || ''); const force = body.force === true;
    if (action === 'mkdir') return json(res, 200, await F.mkdir(root, rel, body.name));
    if (action === 'newfile') return json(res, 200, await F.newFile(root, rel, body.name, typeof body.text === 'string' ? body.text : ''));
    if (action === 'rename') { const out = await F.rename(root, rel, body.name, { force }); try { S.follow(out.root, out.from, out.root, out.path); } catch { /* opcional */ } return json(res, 200, out); }
    if (action === 'move' || action === 'copy') {
      const to = body.to || {}; const out = await F.transfer(action, body.items, String(to.root || ''), String(to.path || ''), { force });
      if (action === 'move') for (const d of out.done) { if (!d.same) { try { S.follow(d.root, d.from, d.toRoot, d.to); } catch { /* opcional */ } } }
      return json(res, 200, out);
    }
    if (action === 'trash') { const out = await T.trash(body.items, { force }); for (const d of out.done) { try { S.follow(d.root, d.path, null, null); } catch { /* opcional */ } } return json(res, 200, out); }
    if (action === 'restore') {
      const ids = Array.isArray(body.ids) ? body.ids.slice(0, 500) : []; const done = [], failed = [];
      for (const id of ids) { try { done.push({ id, ...(await T.restore(String(id))) }); } catch (e) { failed.push({ id, error: e.message }); } }
      return json(res, 200, { ok: failed.length === 0, done, failed });
    }
    if (action === 'purge') return json(res, 200, await T.purge(Array.isArray(body.ids) ? body.ids.map(String) : [], { all: body.all === true }));
    if (action === 'write') return json(res, 200, await F.writeText(root, rel, body.text, { ifM: body.ifM, ifS: body.ifS, eol: body.eol === 'crlf' ? 'crlf' : 'lf', bom: body.bom === true, create: body.create === true, force }));
    if (action === 'version_restore') return json(res, 200, await F.versionRestore(root, rel, body.id));
    if (action === 'desk') { const d = S.patch({ ...('pins' in body ? { pins: body.pins } : {}), ...(body.prefs ? { prefs: body.prefs } : {}) }); return json(res, 200, { ok: true, desk: { pins: d.pins, prefs: d.prefs } }); }
    if (action === 'touch') { const d = S.touch(root, rel, body.k === 'f' ? 'f' : 'd'); return json(res, d ? 200 : 400, d ? { ok: true } : { ok: false, error: 'ruta no válida' }); }
    if (action === 'upload_plan') return json(res, 200, await F.uploadPlan(root, rel, body.files, { replace: body.replace === true }));
    return json(res, 400, { ok: false, code: 'action', error: 'acción desconocida' });
  } catch (e) { return fail(res, e); }
}

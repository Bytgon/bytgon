// /api/retirados.js — 📦 GUARDAR APARTE · la puerta del dueño (v223)
// ============================================================================
// Lo que el manifiesto marca como retirado, visto desde esta instalación.
// Misma credencial que todo lo del dueño (Google, 🎫 Pase de Casa, Desktop).
//
//   GET  ?action=estado                 → qué hay guardado aparte, qué queda
//                                         pendiente, qué se queda porque lo
//                                         cambiaste, y si es seguro construir
//   GET  ?action=fresco                 → solo la comprobación «¿el servidor en
//                                         marcha es el de los archivos del disco?»
//   POST ?action=aplicar  {solo?, forzar?} → guarda aparte lo pendiente (nunca en
//                                         la central que publica)
//   POST ?action=deshacer {lote, rutas?}   → devuelve a su sitio (no pisa nada)
//   POST ?action=permitir {ids}            → «esto no es un secreto» para el
//                                         escáner de semillas (solo huellas)
//
// Nada se borra. Sin sesión del dueño: 401. Sin cabeceras CORS: solo la propia casa.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import * as R from '../lib/retirados.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };
export const BUILD = '223.0';

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('x-retirados-build', BUILD);
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string') { try { return resolve(JSON.parse(req.body)); } catch { return resolve({}); } }
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 2e5) { reject(new Error('Cuerpo demasiado grande.')); try { req.destroy(); } catch {} } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('JSON inválido.')); } });
    req.on('error', reject);
  });
}
const strList = (v, max = 400) => (Array.isArray(v) ? v.map((x) => String(x)).filter((x) => x && x.length < 400).slice(0, max) : null);

/**
 * ¿El servidor EN MARCHA es el de los archivos que hay en el disco? Importa para construir semillas y actualizaciones:
 * un motor anterior a la v223 guarda el manifiesto con el que arrancó y, si después se instaló una versión, decide qué viaja
 * con la lista vieja (deja fuera las carpetas nuevas) → paquete incompleto. El motor nuevo relee el manifiesto: con él da igual.
 * No se mira la fecha de los archivos (un instalador puede conservarla): se compara lo que DECIDE cada manifiesto.
 */
/* la «huella de decisiones» de un manifiesto: sus listas y cómo clasifica lo que hay de verdad en la raíz y en assets/ */
function decisiones(M, root) {
  if (!M || typeof M.classify !== 'function') return '';
  const out = [M.version, JSON.stringify(M._lists || null), Object.keys(M.GROUPS || {}).join(','), (M.RETIRED || []).length];
  const probe = [];
  for (const dir of ['', 'assets']) { try { for (const n of fs.readdirSync(path.join(root, dir)).sort()) probe.push(dir ? dir + '/' + n : n); } catch {} }
  for (const e of (M.RETIRED || [])) probe.push(e.p);
  for (const p of probe) { let c = {}; try { c = M.classify(p) || {}; } catch {} out.push(p + '=' + (c.cat || '?') + ':' + (c.group || '') + ':' + (c.retired ? 'r' : '')); }
  return out.join('|');
}
export async function fresco(root = R.rootDir()) {
  const started = Date.now() - process.uptime() * 1000;
  let RE = null; try { RE = await import('../lib/replica-engine.js'); } catch {}
  const relee = !!(RE && RE.MANIFEST_FRESH === true);
  /* un motor anterior a la v223 guarda el manifiesto con el que arrancó: ¿decide lo mismo que el que hay ahora en el disco? */
  let distinto = false;
  if (RE && !relee) { try { distinto = decisiones(RE.manifest(), root) !== decisiones(R.loadManifest(root), root); } catch { distinto = true; } }
  const mt = (rel) => { try { return fs.statSync(path.join(root, rel)).mtimeMs; } catch { return 0; } };
  const nuevos = ['server.js', 'assets/bytgon-manifest.js', 'lib/replica-engine.js', 'lib/updater.js', 'api/replica.js'].filter((f) => mt(f) > started + 3000);
  const seguro = relee || !distinto;
  return {
    seguro, arrancado: new Date(started).toISOString(), motor: (RE && RE.ENGINE_BUILD) || null, relee_manifiesto: relee, manifiesto_distinto: distinto, posteriores: nuevos,
    aviso: seguro ? '' : 'El servidor que está en marcha arrancó ANTES de instalar la versión que hay en el disco y decide qué viaja con la lista anterior: construiría una semilla o una actualización incompleta. Reinicia Bytgon y vuelve a esta página.',
  };
}

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || 'estado';
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  try { await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return json(res, 401, { ok: false, error: 'auth: ' + (e.message || e) }); }

  const root = R.rootDir();
  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (action === 'fresco') return json(res, 200, { ok: true, ...(await fresco(root)) });
      if (action === 'estado') {
        let permitidos = 0; try { const SC = await import('../lib/sm-scan.js'); permitidos = SC.loadAllowed(root).size; } catch {}
        return json(res, 200, { ...R.resumen({ root }), fresco: await fresco(root), permitidos });
      }
      return json(res, 400, { ok: false, error: 'action desconocida: ' + action });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET o POST' });
    /* un formulario de otra web no puede mandar JSON sin permiso previo: se exige */
    if (!/^application\/json/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, error: 'Content-Type: application/json' });
    let body = {};
    try { body = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }

    if (action === 'aplicar') {
      if (R.esPublicadora(root)) return json(res, 409, { ok: false, code: 'central', error: 'Esta es la central que publica las actualizaciones: aquí lo retirado lo mueve el instalador de cada versión, no este botón.' });
      const r = R.aplicar({ root, motivo: 'a mano', solo: strList(body.solo), force: strList(body.forzar) || [] });
      return json(res, r.ok ? 200 : 400, r);
    }
    if (action === 'deshacer') {
      const r = R.deshacer({ root, lote: String(body.lote || ''), rutas: strList(body.rutas), conservar: true });
      return json(res, r.ok ? 200 : 400, r);
    }
    if (action === 'permitir') {
      const ids = (strList(body.ids, 200) || []).filter((x) => /^[a-f0-9]{12}$/.test(x));
      if (!ids.length) return json(res, 400, { ok: false, error: 'Faltan las huellas (ids) de lo que quieres permitir.' });
      const SC = await import('../lib/sm-scan.js');
      return json(res, 200, { ok: true, permitidos: SC.permitir(root, ids) });
    }
    return json(res, 400, { ok: false, error: 'action desconocida: ' + action });
  } catch (e) {
    return json(res, e?.status || 500, { ok: false, error: String(e?.message || e).slice(0, 400), code: e?.code || 'error' });
  }
}

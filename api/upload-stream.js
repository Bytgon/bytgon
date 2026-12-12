// /api/upload-stream.js — v170 «Transporte DEFINITIVO de subidas»
// ============================================================================
// Streaming por trozos directo al árbol local del VPS/Desktop, sin base64 ni
// JSON: un vídeo de 5GB entra igual de tranquilo que un .txt. Es el ÚNICO
// transporte físico del Files Lab (cualquier tamaño y tipo, por cualquier proxy).
//
// Flujo (cliente sube trozos EN ORDEN, reanudable — trozo adaptativo):
//   POST ?op=begin   {path, size, sys?, extract?}  → { ok, id, received:0, chunk_hint }
//   POST ?op=chunk&id=..&offset=N   (body RAW)      → { ok, received }
//   POST ?op=status&id=..                           → { ok, exists, received, size } (reanudar)
//   POST ?op=list                                   → { ok, sessions:[…] } (pendientes del dueño)
//   POST ?op=finish&id=..[&extract=1]               → { ok, path, size, sha } (backup + move atómico)
//   POST ?op=cancel&id=..  (alias: abort)           → { ok }
//
// v170 · NUEVO frente a v67:
//   · Sesiones PERSISTIDAS en disco (.files-lab/.uploads/<id>.json) — sobreviven
//     a un reinicio del servicio y a media subida. TTL 24 h, se limpian solas.
//   · op=list (pendientes del dueño) y op=cancel.
//   · Comprobación de ESPACIO LIBRE en begin (statfs) con error claro.
//   · Límite de tamaño configurable por env BYTGON_UPLOAD_MAX_BYTES (0 = sin límite).
//   · extract=1 en finish: extrae zips en servidor con unzip (rutas selladas,
//     sin escapar del destino) si unzip existe.
//   · PROPIETARIO CORRECTO: tras escribir/mover/extraer, chown al uid/gid del
//     dueño de la raíz del proyecto cuando el proceso es root.
//
// Seguridad: mismo bearer del admin (verifyFirebaseHeaderOrThrow, honra el pase
// local) · rutas selladas en el árbol (safeLocalAbs) · backup automático de lo
// que se sobrescribe. Solo central (VPS/Desktop); en serverless lo dice claro.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { isServerless, envLabel } from '../lib/vps-detect.js';
import { safeLocalAbs, cleanRel, backupLocal, localIgnored, chownToRootOwner } from '../lib/local-tree.js';

export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 300 };

const MAX_CHUNK = 64 * 1024 * 1024;          // trozo individual máximo aceptado
const SESSION_TTL = 24 * 60 * 60 * 1000;     // v170 — 24h de inactividad → se limpia

function ROOT() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
function tmpDir() { return path.join(ROOT(), '.files-lab', '.uploads'); }
function metaPath(id) { return path.join(tmpDir(), id + '.json'); }
function partPath(id) { return path.join(tmpDir(), id + '.part'); }
function maxBytes() { const n = parseInt(process.env.BYTGON_UPLOAD_MAX_BYTES || '0', 10); return Number.isFinite(n) && n > 0 ? n : 0; }

/* --- sesiones PERSISTIDAS en disco (sobreviven a reinicios) --- */
function saveMeta(m) {
  fs.mkdirSync(tmpDir(), { recursive: true });
  fs.writeFileSync(metaPath(m.id), JSON.stringify(m));
}
function receivedOf(id) { try { return fs.statSync(partPath(id)).size; } catch { return 0; } }
function loadMeta(id) {
  if (!id || /[^A-Za-z0-9._-]/.test(id)) return null;
  let m; try { m = JSON.parse(fs.readFileSync(metaPath(id), 'utf8')); } catch { return null; }
  m.received = receivedOf(id);       // la VERDAD es el tamaño del .part en disco
  return m;
}
function dropSession(id) {
  try { fs.unlinkSync(partPath(id)); } catch {}
  try { fs.unlinkSync(metaPath(id)); } catch {}
}
function gcSessions() {
  const now = Date.now();
  let names = []; try { names = fs.readdirSync(tmpDir()); } catch { return; }
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const id = n.slice(0, -5);
    let m; try { m = JSON.parse(fs.readFileSync(path.join(tmpDir(), n), 'utf8')); } catch { m = null; }
    if (!m || (now - (m.at || 0) > SESSION_TTL)) dropSession(id);
  }
}
function listSessions(owner) {
  const out = [];
  let names = []; try { names = fs.readdirSync(tmpDir()); } catch { return out; }
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const id = n.slice(0, -5);
    let m; try { m = JSON.parse(fs.readFileSync(path.join(tmpDir(), n), 'utf8')); } catch { continue; }
    if (owner && m.owner && m.owner !== owner) continue;
    out.push({ id, path: m.rel, sys: !!m.sys, size: m.size || 0, received: receivedOf(id), at: m.at || 0, extract: !!m.extract });
  }
  out.sort((a, b) => (b.at || 0) - (a.at || 0));
  return out;
}
function newId() { return 'up-' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex'); }

function gitBlobSha(abs) {
  const st = fs.statSync(abs);
  const h = crypto.createHash('sha1');
  h.update(`blob ${st.size}\0`);
  const fd = fs.openSync(abs, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  let n;
  while ((n = fs.readSync(fd, buf, 0, buf.length)) > 0) h.update(buf.subarray(0, n));
  fs.closeSync(fd);
  return h.digest('hex');
}

/* espacio libre en la partición del árbol (statfs). Devuelve bytes o null. */
function freeBytes() {
  try { const s = fs.statfsSync(tmpDir()); return s.bavail * s.bsize; }
  catch { try { const s = fs.statfsSync(ROOT()); return s.bavail * s.bsize; } catch { return null; } }
}

/* Extracción SELLADA de un zip: ninguna entrada puede escapar del destino. */
async function extractZipSafe(zipAbs, baseDir) {
  const { spawnSync } = await import('node:child_process');
  const probe = spawnSync('unzip', ['-v'], { encoding: 'utf8' });
  if (probe.error || probe.status == null) return { extracted: false, note: 'unzip no disponible en el servidor: el .zip se guardó tal cual.' };
  const list = spawnSync('unzip', ['-Z1', '--', zipAbs], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  if (list.status !== 0) throw new Error('no pude leer el índice del zip: ' + String(list.stderr || '').slice(0, 160));
  const entries = String(list.stdout || '').split('\n').map((s) => s.replace(/\r$/, '')).filter(Boolean);
  const baseNorm = path.resolve(baseDir);
  const files = entries.filter((e) => !e.endsWith('/'));
  for (const e of entries) {
    const target = path.resolve(baseNorm, e);
    if (target !== baseNorm && !target.startsWith(baseNorm + path.sep)) {
      throw new Error('zip inseguro: una entrada intenta salir del destino (' + e.slice(0, 80) + ')');
    }
  }
  const r = spawnSync('unzip', ['-o', '-qq', '--', zipAbs, '-d', baseDir], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('unzip falló: ' + String(r.stderr || '').slice(0, 160));
  chownToRootOwner(baseDir, { recursive: true });
  return { extracted: true, files: files.length };
}

function cors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-upload-path,x-upload-size');
}
async function readJsonBody(req) {
  const chunks = []; let total = 0;
  for await (const c of req) { total += c.length; if (total > 1024 * 1024) throw new Error('body demasiado grande'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
  let owner = '';
  try { const a = await verifyFirebaseHeaderOrThrow(req); owner = (a && a.email) || ''; }
  catch (e) { return res.status(401).json({ ok: false, error: String(e?.message || e) }); }
  if (isServerless()) {
    return res.status(400).json({ ok: false, env: envLabel(), error: 'Las subidas van DIRECTAS a tu central (VPS/Desktop): abre el panel desde el dominio del VPS. Serverless no tiene disco persistente — y para eso está tu central.' });
  }

  try {
    const url = new URL(req.url, 'http://x');
    const op = url.searchParams.get('op') || '';
    gcSessions();

    /* pendientes del dueño (para «Reanudar N subidas» tras recargar) */
    if (op === 'list') {
      return res.json({ ok: true, sessions: listSessions(owner) });
    }

    if (op === 'begin') {
      const body = await readJsonBody(req);
      const size = Math.max(0, parseInt(body.size ?? req.headers['x-upload-size'] ?? '0', 10) || 0);
      const extract = body.extract === true || body.extract === 1 || body.extract === '1';
      const MAX = maxBytes();
      if (MAX && size > MAX) return res.status(413).json({ ok: false, error: `El archivo (${size} bytes) supera el límite configurado (BYTGON_UPLOAD_MAX_BYTES=${MAX}).`, max_bytes: MAX });
      if (size > 0) { const free = freeBytes(); if (free != null && free < size + 16 * 1024 * 1024) return res.status(507).json({ ok: false, error: `Espacio insuficiente en la central: quedan ${(free / 1048576).toFixed(0)} MB libres y el archivo pide ${(size / 1048576).toFixed(0)} MB. Libera disco (🧹 Cleaner) e inténtalo de nuevo.`, free_bytes: free }); }
      const id = newId();
      fs.mkdirSync(tmpDir(), { recursive: true });
      /* v72 — modo SYS: subir a CUALQUIER ruta absoluta del VPS (control total). */
      if (body.sys === true) {
        const absSys = path.normalize(String(body.path || ''));
        if (!absSys.startsWith('/')) return res.status(400).json({ ok: false, error: 'modo sys: ruta absoluta requerida' });
        fs.writeFileSync(partPath(id), Buffer.alloc(0));
        saveMeta({ id, rel: absSys, sys: true, size, extract, owner, at: Date.now() });
        return res.json({ ok: true, id, received: 0, sys: true, chunk_hint: 4 * 1024 * 1024, max_bytes: MAX });
      }
      const rel = cleanRel(body.path || req.headers['x-upload-path'] || '');
      const abs = safeLocalAbs(rel);
      if (!rel || !abs) return res.status(400).json({ ok: false, error: 'path inválido' });
      if (localIgnored(rel)) return res.status(400).json({ ok: false, error: 'ruta ignorada por la casa (.git/node_modules/…)' });
      fs.writeFileSync(partPath(id), Buffer.alloc(0));
      saveMeta({ id, rel, sys: false, size, extract, owner, at: Date.now() });
      return res.json({ ok: true, id, received: 0, chunk_hint: 4 * 1024 * 1024, max_bytes: MAX });
    }

    const id = url.searchParams.get('id') || '';
    const s = loadMeta(id);
    if (!s && op !== 'status') return res.status(404).json({ ok: false, error: 'sesión de subida desconocida o caducada — vuelve a empezar (begin)' });

    if (op === 'chunk') {
      const offset = parseInt(url.searchParams.get('offset') || '0', 10) || 0;
      if (offset !== s.received) {
        // trozo repetido o fuera de orden → di dónde vamos (reanudable)
        return res.status(409).json({ ok: false, error: 'offset inesperado', received: s.received });
      }
      const len = parseInt(req.headers['content-length'] || '0', 10) || 0;
      if (len > MAX_CHUNK) return res.status(413).json({ ok: false, error: 'trozo demasiado grande (máx ' + MAX_CHUNK + ' B)', received: s.received });
      const tmp = partPath(id);
      const startSize = receivedOf(id);
      const ws = fs.createWriteStream(tmp, { flags: 'a' });
      await pipeline(req, ws);
      let received = receivedOf(id);
      // guarda anti-abuso también sin content-length: si el trozo excede el máximo, se recorta
      if (received - startSize > MAX_CHUNK) {
        try { fs.truncateSync(tmp, startSize); } catch {}
        return res.status(413).json({ ok: false, error: 'trozo demasiado grande (máx ' + MAX_CHUNK + ' B)', received: startSize });
      }
      s.at = Date.now(); s.received = received; saveMeta(s);
      return res.json({ ok: true, received });
    }

    if (op === 'status') {
      if (!s) return res.json({ ok: true, exists: false });
      return res.json({ ok: true, exists: true, received: s.received, size: s.size, path: s.rel, sys: !!s.sys });
    }

    if (op === 'finish') {
      const wantExtract = s.extract || url.searchParams.get('extract') === '1';
      if (s.size && s.received !== s.size) {
        return res.status(400).json({ ok: false, error: `incompleto: recibidos ${s.received} de ${s.size} bytes`, received: s.received });
      }
      const tmp = partPath(id);
      /* v72 — modo sys: mover a la ruta absoluta con mv (cruza dispositivos) */
      if (s.sys) {
        const absSys = s.rel;
        fs.mkdirSync(path.dirname(absSys), { recursive: true });
        try { fs.renameSync(tmp, absSys); }
        catch {
          const { spawnSync } = await import('node:child_process');
          const r = spawnSync('mv', ['--', tmp, absSys]);
          if (r.status !== 0) { return res.status(500).json({ ok: false, error: 'mv falló: ' + String(r.stderr || '').slice(0, 200) }); }
        }
        chownToRootOwner(absSys);
        let extractRes = null;
        if (wantExtract && /\.zip$/i.test(absSys)) { try { extractRes = await extractZipSafe(absSys, path.dirname(absSys)); } catch (e) { extractRes = { extracted: false, error: String(e?.message || e) }; } }
        dropSession(id);
        return res.json({ ok: true, path: absSys, size: s.received, sys: true, extract: extractRes });
      }
      const abs = safeLocalAbs(s.rel);
      if (!abs) { dropSession(id); return res.status(400).json({ ok: false, error: 'path inválido' }); }
      let backedUp = null;
      try { backedUp = backupLocal(s.rel); } catch {}
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.renameSync(tmp, abs);
      chownToRootOwner(abs);
      chownToRootOwner(path.dirname(abs));
      let extractRes = null;
      if (wantExtract && /\.zip$/i.test(abs)) { try { extractRes = await extractZipSafe(abs, path.dirname(abs)); } catch (e) { extractRes = { extracted: false, error: String(e?.message || e) }; } }
      let sha = null; try { if (s.received < 200 * 1024 * 1024) sha = gitBlobSha(abs); } catch {}
      dropSession(id);
      return res.json({ ok: true, path: s.rel, size: s.received, sha, backed_up: !!backedUp, extract: extractRes });
    }

    if (op === 'cancel' || op === 'abort') {
      dropSession(id);
      return res.json({ ok: true, cancelled: id });
    }

    return res.status(400).json({ ok: false, error: 'op desconocida: ' + op });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}

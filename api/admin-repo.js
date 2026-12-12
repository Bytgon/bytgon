// /api/admin-repo.js — v54 "Files Lab NIVEL DIOS"
// Explorador de archivos + GitHub + árbol LOCAL (VPS/Desktop), ULTRA: listado
// robusto, commit multi-archivo, historial + búsqueda, revert flexible,
// merge de versiones, puente seguro VPS↔GitHub y — v54 — análisis de subida
// con DIFF línea a línea, MERGE automático 3 vías con base histórica,
// clasificación seguro/dudoso y subida MULTI-DESTINO (GitHub / local / ambos).
// Auth: Firebase ID token + ADMIN_EMAILS (idéntico a v37 → 100% compatible).
//
// ENV: FIREBASE_PROJECT_ID, ADMIN_EMAILS, GITHUB_TOKEN, GITHUB_REPO, GITHUB_BRANCH?
//
// GET  ?action= branches | tree | list | read | read_blob | commits | commit | search_commits |
//               compare | vps_status | env_status | local_list | local_tree | local_read
// POST { action: write|upload | commit_files | delete | rename | mkdir |
//                revert_to | revert_paths | undo_commit | merge_refs | vps_git |
//                analyze_files | merge_preview | upload_multi | stage_incoming |
//                local_write | local_delete | local_rename | local_mkdir , ... }
//
// Compatibilidad: TODAS las acciones de v38 siguen existiendo con la misma forma.

export const config = { runtime: 'nodejs', maxDuration: 300 };

import {
  gh, safePath, cleanPath, encPath,
  listDir, listTree, readFile, commitFiles, commits, searchCommits, commitDetail,
  restoreTree, revertPaths, undoCommit, mergeRefs, compareRefs,
  deletePath, renamePath, branches, vpsGit
} from '../lib/repo-core.js';
import { analyzeUpload, pickBase, isProbablyTextBuffer } from '../lib/merge-engine.js';
import {
  localList, localTree, localReadFile, localStat, localWriteFiles,
  localMkdir, localRename, localDelete, cleanRel,
  localTrash, /* v68 — papelera instantánea */
  localTrashList, localTrashRestore, localTrashEmpty, /* v140 — 🗑 papelera visible */
} from '../lib/local-tree.js';
import { isServerless, envLabel, isVps } from '../lib/vps-detect.js';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

/* v170 — guarda de tamaño del cuerpo: admin-repo lleva JSON (base64 de archivos
 * pequeños, listados, merges). Los cuerpos gordos deben ir por el transporte de
 * streaming (api/upload-stream.js), que no tropieza con proxies. Aquí cortamos
 * a 12 MB con un 413 JSON claro que remite a ese modo. */
const ADMIN_REPO_MAX_BODY = (process.env.BYTGON_LOCAL_MODE === '1' || process.env.BYTGON_STATE_DIR || process.env.BYTGON_PROJECT_ROOT) ? (parseInt(process.env.BYTGON_REPO_MAX_BODY_MB, 10) || 256) * 1024 * 1024 : 12 * 1024 * 1024;   /* v187 · VPS primero: 256 MB (serverless: 12) */

/* ================= v54: helpers de análisis/merge ================= */

const ANALYZE_MAX_FILES = 60;          // análisis profundo por lote
const ANALYZE_MAX_BYTES = 2_000_000;   // por archivo (texto)
const BASE_CANDIDATES = 8;             // versiones históricas a considerar como BASE

function b64ToBuf(b64) { return Buffer.from(String(b64 || '').replace(/\s+/g, ''), 'base64'); }

/** Versión actual del archivo en el destino elegido. null si no existe. */
async function currentVersion(dest, repo, branch, token, path) {
  if (dest === 'local') {
    const st = localStat(path);
    if (!st.exists || st.type !== 'file') return null;
    const f = localReadFile(path);
    return { text: f.binary ? null : f.text, sha: f.sha, size: f.size, binary: f.binary };
  }
  try {
    const f = await readFile(repo, branch, token, path);
    return { text: f.binary ? null : f.text, sha: f.sha, size: f.size, binary: f.binary };
  } catch (e) { if (e.status === 404) return null; throw e; }
}

/** Candidatas a BASE: versiones históricas del archivo en GitHub. */
async function baseCandidates(repo, branch, token, path, excludeSha) {
  const out = [];
  try {
    const h = await commits(repo, branch, token, { path, per_page: BASE_CANDIDATES + 2, page: 1 });
    for (const c of (h.commits || [])) {
      if (out.length >= BASE_CANDIDATES) break;
      try {
        const f = await readFile(repo, c.sha, token, path);
        if (f.binary || f.size > ANALYZE_MAX_BYTES) continue;
        if (excludeSha && f.sha === excludeSha) continue; // la versión actual no aporta como base distinta
        out.push({ id: c.sha, text: f.text });
      } catch {}
    }
  } catch {}
  return out;
}

/** Análisis completo de UN archivo entrante contra un destino. */
async function analyzeOne({ repo, branch, token, path, base64, dest, findBase = true, wantHunks = false }) {
  const buf = b64ToBuf(base64);
  const isText = isProbablyTextBuffer(buf);
  const cur = await currentVersion(dest, repo, branch, token, path);

  if (!cur) return { path, status: 'new', binary: !isText, size: buf.length, classification: 'safe', reason: 'Archivo nuevo en el destino.' };

  // idéntico por sha de blob git (vale también para binarios y archivos enormes)
  const crypto = await import('node:crypto');
  const h = crypto.createHash('sha1'); h.update(`blob ${buf.length}\0`); h.update(buf);
  const incSha = h.digest('hex');
  if (incSha === cur.sha) return { path, status: 'identical', binary: !isText, size: buf.length, classification: 'safe', reason: 'Idéntico al del destino.' };

  if (!isText || cur.binary) {
    return { path, status: 'modified', binary: true, size: buf.length, cur_size: cur.size, classification: 'dudoso', mode: 'none', reason: 'Binario distinto al del destino: no hay diff de líneas. Decide sobrescribir, omitir o guardar con otro nombre.' };
  }
  if (buf.length > ANALYZE_MAX_BYTES || (cur.size || 0) > ANALYZE_MAX_BYTES) {
    return { path, status: 'modified', size: buf.length, cur_size: cur.size, classification: 'dudoso', mode: 'none', reason: 'Archivo de texto muy grande: usa "Ver diff" (análisis individual) o pide la comparación al agente.' };
  }

  const incomingText = buf.toString('utf8');
  let baseText, baseInfo = null;
  if (findBase) {
    const cands = await baseCandidates(repo, branch, token, path, null);
    const best = pickBase(cands, cur.text, incomingText);
    if (best) { baseText = cands.find(c => c.id === best.id)?.text; baseInfo = { sha: best.id, score: Math.round(best.score * 100) / 100, exact: best.exact || false }; }
  }
  const a = analyzeUpload({ currentText: cur.text, incomingText, baseText, wantHunks });
  return {
    path, status: a.status, added: a.added, removed: a.removed,
    classification: a.merge?.classification, mode: a.merge?.mode,
    conflicts: a.merge?.conflicts || 0, zones: a.merge?.zones || 0,
    reason: a.merge?.reason, base: baseInfo,
    hunks: wantHunks ? a.hunks : undefined, hunksTruncated: a.hunksTruncated,
    conflictDetail: a.merge?.conflictDetail,
    merged_base64: a.merge?.mergedText != null ? Buffer.from(a.merge.mergedText, 'utf8').toString('base64') : undefined
  };
}

/* ---------------- Firebase JWT verify (idéntico a v37) ---------------- */
let _keysCache = { at: 0, keys: null };
async function getGoogleKeys() {
  const now = Date.now();
  if (_keysCache.keys && now - _keysCache.at < 60 * 60 * 1000) return _keysCache.keys;
  const r = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('Cannot fetch Google public keys');
  const keys = await r.json(); _keysCache = { at: now, keys }; return keys;
}
function b64urlToBuf(s){ s=s.replace(/-/g,'+').replace(/_/g,'/'); while(s.length%4) s+='='; return Buffer.from(s,'base64'); }
async function verifyFirebaseIdToken(idToken, projectId) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  const sig = b64urlToBuf(parts[2]);
  const keys = await getGoogleKeys();
  const certPem = keys[header.kid];
  if (!certPem) throw new Error('Unknown key id');
  const { createPublicKey, createVerify } = await import('node:crypto');
  const pub = createPublicKey(certPem);
  const v = createVerify('RSA-SHA256'); v.update(parts[0] + '.' + parts[1]); v.end();
  if (!v.verify(pub, sig)) throw new Error('Bad signature');
  const now = Math.floor(Date.now()/1000);
  if (payload.exp < now) throw new Error('Token expired');
  if (payload.iat > now + 60) throw new Error('Token iat in future');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  if (!payload.sub) throw new Error('No subject');
  return payload;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    return res.status(204).end();
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const token = process.env.GITHUB_TOKEN;
  const repo  = process.env.GITHUB_REPO;
  const defaultBranch = process.env.GITHUB_BRANCH || 'main';
  if (!projectId || !allowed.length) {
    return res.status(500).json({ error: 'Server not configured (FIREBASE_PROJECT_ID/ADMIN_EMAILS).' });
  }
  /* v61.1 — GitHub OPCIONAL: sin GITHUB_TOKEN/GITHUB_REPO el Files Lab sigue
     operativo sobre el árbol LOCAL (local_list/tree/read/write, env_status,
     análisis contra la central…). Las acciones de GitHub devuelven su error
     individual sin tumbar el endpoint. */
  const _githubOff = (!token || !repo);
  if (_githubOff) { try { console.warn('[admin-repo] GitHub no configurado — modo solo-central (v61.1)'); } catch {} }

  // Auth — v170: coherente con api/_bytgon_auth.js (verifyFirebaseHeaderOrThrow),
  // que HONRA el pase local del dueño (__ownerLocal) aunque ADMIN_EMAILS aún no
  // esté parcheado tras un restart. Igual que el resto de la casa.
  let email = '';
  try { const a = await verifyFirebaseHeaderOrThrow(req); email = a.email || ''; }
  catch (e) { return res.status(401).json({ error: 'Invalid token: ' + (e?.message || e) }); }

  try {
    const url = new URL(req.url, 'http://x');
    let action = url.searchParams.get('action');
    let body = {};
    if (req.method === 'POST') {
      const chunks = []; let total = 0; let tooBig = false;
      for await (const c of req) {
        total += c.length;
        if (total > ADMIN_REPO_MAX_BODY) { tooBig = true; continue; } // drena el resto, no acumula
        chunks.push(c);
      }
      if (tooBig) return res.status(413).json({ error: `Cuerpo demasiado grande (>${Math.round(ADMIN_REPO_MAX_BODY / 1048576)} MB) para /api/admin-repo. Los archivos viajan por el transporte de streaming (api/upload-stream): el Files Lab lo usa solo. Recárgalo y reintenta la subida.`, use_streaming: true });
      const raw = Buffer.concat(chunks).toString('utf8');
      try { body = raw ? JSON.parse(raw) : {}; } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
      action = body.action || action;
    }
    const branch = (body.branch || url.searchParams.get('ref') || defaultBranch).trim();
    const q = url.searchParams;

    /* v66 — 🔌 Conexiones: si el usuario APAGÓ GitHub (interruptor maestro),
       las acciones GitHub responden con claridad y el Files Lab sigue al 100%
       sobre el árbol de la CENTRAL (fuente 🖥 Local). Nada se rompe. */
    let _conn66 = null;
    try { const m = await import('../lib/connections.js'); _conn66 = m.effectiveConnections(); } catch {}
    const _ghHardOff66 = !!(_conn66 && _conn66.github.configured && !_conn66.github.enabled);
    const GH_ACTIONS66 = ['branches','tree','list','read','commits','commit','search_commits','compare','read_blob','write','upload','commit_files','delete','rename','mkdir','revert_to','revert_paths','undo_commit','merge_refs','vps_status','vps_git'];
    if (_ghHardOff66 && (GH_ACTIONS66.includes(action)
        || (action === 'upload_multi' && body?.dest?.github)
        || ((action === 'analyze_files' || action === 'merge_preview' || action === 'stage_incoming') && body.dest !== 'local'))) {
      return res.status(400).json({ error: '🔌 GitHub está APAGADO por ti (Conexiones). El árbol de la central sigue al 100% — usa la fuente 🖥 Local. Enciende GitHub en files-lab/deploy-lab → 🔌 Conexiones para volver a usar el repo.', github_off: true });
    }

    /* ---------- READ-ONLY (GET) ---------- */
    if (req.method === 'GET') {
      switch (action) {
        case 'branches': return res.json(await branches(repo, token));
        case 'tree':     return res.json(await listTree(repo, branch, token, q.get('path') || ''));
        case 'list':     return res.json(await listDir(repo, branch, token, q.get('path') || ''));
        case 'read': {
          const p = q.get('path'); if (!p || !safePath(cleanPath(p))) return res.status(400).json({ error: 'bad path' });
          return res.json(await readFile(repo, branch, token, p));
        }
        case 'commits': return res.json(await commits(repo, branch, token, {
          path: q.get('path') || '', per_page: parseInt(q.get('per_page') || '40', 10), page: parseInt(q.get('page') || '1', 10),
          author: q.get('author') || '', since: q.get('since') || '', until: q.get('until') || ''
        }));
        case 'search_commits': return res.json(await searchCommits(repo, branch, token, { q: q.get('q') || '', path: q.get('path') || '', max: parseInt(q.get('max') || '300', 10) }));
        case 'commit': {
          const sha = q.get('sha'); if (!sha || !/^[a-f0-9]{7,40}$/i.test(sha)) return res.status(400).json({ error: 'bad sha' });
          return res.json(await commitDetail(repo, token, sha));
        }
        case 'compare': {
          const base = q.get('base'), head = q.get('head');
          if (!base || !head) return res.status(400).json({ error: 'base y head requeridos' });
          return res.json(await compareRefs(repo, token, base, head));
        }
        case 'vps_status': return res.json(await vpsGit({ op: 'status', dir: q.get('dir') || undefined }));
        /* ---- v54: entorno + árbol local ---- */
        case 'env_status': {
          const out = { ok: true, env: envLabel(), is_vps: isVps(), local_available: !isServerless(), github_configured: !_githubOff, repo, branch };
          try {
            const sync = await import('../lib/bytgon-sync.js');
            out.node = sync.thisNode();
            out.primary = sync.resolvePrimary();
            out.pending_count = (sync.listPending().items || []).length;
            out.devices = sync.loadDevices().devices || {};
          } catch (e) { out.sync_error = String(e?.message || e); }
          /* v66 — 🔌 Conexiones para el panel (interruptores + modo + hot) */
          if (_conn66) out.connections = _conn66;
          return res.json(out);
        }
        /* ---- v70→v72: RAÍZ DEL VPS — navegar Y CONTROLAR TODO el sistema de
           archivos, desde la raíz más profunda, como un FTP con superpoderes:
           listar, leer, ESCRIBIR, renombrar, crear y tirar a la papelera del
           sistema (/root/.bytgon-trash, recuperable). Es TU VPS. Solo VPS. ---- */
        case 'sys_list': {
          if (!isVps()) return res.status(400).json({ error: 'La raíz del sistema solo existe en tu VPS.' });
          const fsm = await import('node:fs');
          const pathm = await import('node:path');
          let p = String(q.get('path') || '/');
          if (!p.startsWith('/')) p = '/' + p;
          p = pathm.normalize(p);
          let names = [];
          try { names = fsm.readdirSync(p); } catch (e) { return res.status(400).json({ error: 'No pude abrir ' + p + ': ' + e.message }); }
          const items = [];
          for (const name of names.slice(0, 2000)) {
            try {
              const abs = pathm.join(p, name);
              const st = fsm.lstatSync(abs);
              items.push({
                name, path: abs.replace(/\\/g, '/'),
                type: st.isDirectory() ? 'dir' : 'file',
                size: st.isFile() ? st.size : 0, mtime: st.mtimeMs,
                symlink: st.isSymbolicLink() || undefined,
              });
            } catch {}
          }
          items.sort((a, b) => a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true }));
          return res.json({ ok: true, path: p.replace(/\\/g, '/'), items, truncated: names.length > 2000 });
        }
        case 'sys_read': {
          if (!isVps()) return res.status(400).json({ error: 'Solo en tu VPS.' });
          const fsm = await import('node:fs');
          const p = String(q.get('path') || '');
          if (!p.startsWith('/')) return res.status(400).json({ error: 'ruta absoluta requerida' });
          try {
            const st = fsm.statSync(p);
            if (!st.isFile()) return res.status(400).json({ error: 'no es un archivo' });
            if (st.size > 2 * 1024 * 1024) return res.json({ ok: true, path: p, size: st.size, big: true, text: null, note: 'Archivo >2MB: edítalo desde la ⌨ Terminal (nano/sed) o descárgalo.' });
            const buf = fsm.readFileSync(p);
            const binary = buf.includes(0);
            return res.json({ ok: true, path: p, size: st.size, mtime: st.mtimeMs, binary, base64: binary ? buf.toString('base64') : undefined, text: binary ? null : buf.toString('utf8') });
          } catch (e) { return res.status(400).json({ error: e.message }); }
        }
        case 'sys_du': {
          if (!isVps()) return res.status(400).json({ error: 'Solo en tu VPS.' });
          const p = String(q.get('path') || '');
          if (!p.startsWith('/')) return res.status(400).json({ error: 'ruta absoluta requerida' });
          const { spawn } = await import('node:child_process');
          const r = await new Promise((resolve) => {
            const c = spawn('du', ['-sb', '--', p], { stdio: ['ignore', 'pipe', 'pipe'] });
            let so = ''; const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 45000);
            c.stdout.on('data', (d) => so += d);
            c.on('close', () => { clearTimeout(t); resolve(so); });
            c.on('error', () => { clearTimeout(t); resolve(''); });
          });
          const size = parseInt(String(r).trim().split(/\s/)[0], 10) || 0;
          return res.json({ ok: true, path: p, size });
        }
        /* ---- v70: 🧹 FILE CLEANER — escáner de disco con clasificación honesta.
           SOLO LEE Y EXPLICA: jamás borra nada por su cuenta. ---- */
        case 'clean_scan': {
          if (!isVps()) return res.status(400).json({ error: 'El File Cleaner escanea tu VPS.' });
          const { spawn } = await import('node:child_process');
          const fsm = await import('node:fs');
          const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
          const sh = (cmd, ms = 40000) => new Promise((resolve) => {
            const c = spawn('bash', ['-lc', cmd], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
            let so = ''; const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, ms);
            c.stdout.on('data', (d) => { if (so.length < 400000) so += d; });
            c.on('close', () => { clearTimeout(t); resolve(so.trim()); });
            c.on('error', () => { clearTimeout(t); resolve(''); });
          });
          const out = { ok: true, at: Date.now() };
          /* disco total */
          const df = await sh("df -B1 --output=size,used,avail / | tail -1");
          const [dsz, dus, dav] = df.split(/\s+/).map((x) => parseInt(x, 10) || 0);
          out.disk = { size: dsz, used: dus, avail: dav };
          /* proyecto: top archivos y carpetas (sin node_modules/.git) */
          const topF = await sh(`find . -path ./node_modules -prune -o -path ./.git -prune -o -type f -size +5M -printf '%s\\t%p\\n' 2>/dev/null | sort -rn | head -80`);
          out.project_files = topF.split('\n').filter(Boolean).map((l) => { const i = l.indexOf('\t'); return { size: +l.slice(0, i) || 0, path: l.slice(i + 1).replace(/^\.\//, '') }; });
          const topD = await sh(`du -sb ./* ./.bytgon-sync ./.files-lab 2>/dev/null | sort -rn | head -25`);
          out.project_dirs = topD.split('\n').filter(Boolean).map((l) => { const i = l.indexOf('\t'); return { size: +l.slice(0, i) || 0, path: l.slice(i + 1).replace(/^\.\//, '') }; });
          /* objetivos del sistema (fuera del proyecto) */
          const sysTargets = [
            { path: '/var/log', label: 'Logs del sistema', why: 'Se acumulan solos. Recortable con journal --vacuum (los recientes se conservan).', cmd: 'sudo journalctl --vacuum-size=100M' },
            { path: '/var/cache/apt/archives', label: 'Caché de apt', why: 'Paquetes .deb ya instalados. 100% seguro de vaciar.', cmd: 'sudo apt-get clean' },
            { path: (process.env.HOME || '/root') + '/.npm', label: 'Caché de npm', why: 'Se regenera sola al instalar. Segura de vaciar.', cmd: 'npm cache clean --force' },
            { path: (process.env.HOME || '/root') + '/.cache', label: 'Cachés del usuario', why: 'Cachés varias (pip, playwright…). Revisa antes: casi todo regenerable.', cmd: null },
            { path: '/tmp', label: '/tmp del sistema', why: 'Temporales globales. Se limpian al reiniciar; borrables los viejos.', cmd: null },
            { path: '/var/www/automaticas/_launchlab', label: 'Apps del Launch Lab', why: 'Cada app guarda hasta 5 releases. Borra apps que ya no uses desde el Launch Lab.', cmd: null },
            { path: '/var/lib/docker', label: 'Docker', why: 'Si no usas Docker, puede ocupar gigas. (docker system prune si lo usas).', cmd: null },
          ];
          out.system = [];
          for (const t of sysTargets) {
            try { if (!fsm.existsSync(t.path)) continue; } catch { continue; }
            const du = await sh(`du -sb ${JSON.stringify(t.path)} 2>/dev/null | cut -f1`, 45000);
            out.system.push({ ...t, size: parseInt(du, 10) || 0 });
          }
          const j = await sh('journalctl --disk-usage 2>/dev/null');
          const jm = /([\d.]+)\s*([KMGT])B?/i.exec(j || '');
          if (jm) out.journal_bytes = Math.round(parseFloat(jm[1]) * ({ K: 1e3, M: 1e6, G: 1e9, T: 1e12 }[jm[2].toUpperCase()] || 1));
          /* internos del proyecto con veredicto directo */
          out.internal = [];
          for (const [rel, label, why, safe] of [
            ['.bytgon-sync/trash', '🗑 Papelera del Files Lab', 'Lo que tiraste. Vaciar = borrado definitivo.', true],
            ['.bytgon-sync/backup', '🛟 Backups automáticos', 'Copias previas a cada cambio. Los de +30 días rara vez hacen falta.', false],
            ['.files-lab/.uploads', '📦 Subidas a medias', 'Trozos de subidas interrumpidas. Seguros de borrar si no hay ninguna en curso.', true],
            ['tmp', '⏳ tmp del proyecto', 'Temporales de trabajo. Borrables los de +2 días.', true],
            ['_backups', '🗄 _backups antiguos', 'Backups manuales históricos. Candidatos a nube/GitHub aparte.', false],
            ['updates', '🗄 updates históricos', 'Zips de versiones viejas. Candidatos a nube/GitHub aparte.', false],
          ]) {
            const du = await sh(`du -sb ${JSON.stringify(root + '/' + rel)} 2>/dev/null | cut -f1`);
            const size = parseInt(du, 10) || 0;
            if (size > 0) out.internal.push({ path: rel, label, why, size, safe });
          }
          return res.json(out);
        }
        /* ---- v69: búsqueda de CONTENIDO en la central (grep nativo + fallback) ---- */
        case 'local_grep': {
          if (isServerless()) return res.status(400).json({ error: 'La búsqueda de contenido corre sobre el árbol de la central.' });
          const needle = String(q.get('q') || '').slice(0, 200);
          if (needle.length < 2) return res.status(400).json({ error: 'q demasiado corta' });
          const sub = cleanPath(q.get('path') || '');
          const maxN = Math.min(Math.max(parseInt(q.get('max') || '250', 10) || 250, 10), 800);
          const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
          const out = { ok: true, q: needle, matches: [], via: 'grep' };
          try {
            const { spawn } = await import('node:child_process');
            const args = ['-rniI', '--binary-files=without-match', '-m', '3',
              '--exclude-dir=.git', '--exclude-dir=node_modules', '--exclude-dir=.bytgon-sync',
              '--exclude-dir=.bytgon-video', '--exclude-dir=.files-lab', '-e', needle, '--', sub || '.'];
            const r = await new Promise((resolve) => {
              const p = spawn('grep', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
              let so = ''; let done = false;
              const t = setTimeout(() => { if (!done) { try { p.kill('SIGKILL'); } catch {} } }, 20000);
              p.stdout.on('data', (d) => { if (so.length < 2_000_000) so += d; });
              p.on('close', (code) => { done = true; clearTimeout(t); resolve({ code, so }); });
              p.on('error', () => { done = true; clearTimeout(t); resolve({ code: -1, so: '' }); });
            });
            if (r.code === 0 || r.code === 1) {
              for (const line of r.so.split('\n')) {
                if (out.matches.length >= maxN) break;
                const m = /^(?:\.\/)?([^:]+):(\d+):(.*)$/.exec(line);
                if (m) out.matches.push({ path: m[1].replace(/\\/g, '/'), line: +m[2], preview: m[3].trim().slice(0, 220) });
              }
              out.truncated = out.matches.length >= maxN;
              return res.json(out);
            }
          } catch {}
          /* fallback JS (Windows/Desktop sin grep): escaneo capado */
          out.via = 'js';
          const low = needle.toLowerCase();
          const items = localTree(sub || '', 30000).items.filter(i => i.type === 'file' && i.size < 384 * 1024);
          let scanned = 0;
          for (const it of items) {
            if (out.matches.length >= maxN || scanned >= 4000) break;
            scanned++;
            try {
              const f = localReadFile(it.path, { maxBytes: 400 * 1024 });
              if (f.binary) continue;
              const idx = f.text.toLowerCase().indexOf(low);
              if (idx < 0) continue;
              const lineNo = f.text.slice(0, idx).split('\n').length;
              const lineTxt = (f.text.split('\n')[lineNo - 1] || '').trim().slice(0, 220);
              out.matches.push({ path: it.path, line: lineNo, preview: lineTxt });
            } catch {}
          }
          out.scanned = scanned;
          return res.json(out);
        }
        case 'local_list': return res.json(localList(q.get('path') || ''));
        case 'local_trash_list': return res.json(localTrashList()); /* v140 — 🗑 papelera visible */
        /* v56.1: max opcional (hasta 500k entradas) para árboles gigantes */
        case 'local_tree': return res.json(localTree(q.get('path') || '', Math.min(Math.max(parseInt(q.get('max') || '20000', 10) || 20000, 1), 500000)));
        case 'local_read': return res.json(localReadFile(q.get('path') || ''));
        /* ---- v56: blob directo por sha (archivos >1MB del repo, hasta ~100MB) ---- */
        case 'read_blob': {
          const sha = q.get('sha');
          if (!sha || !/^[a-f0-9]{7,40}$/i.test(sha)) return res.status(400).json({ error: 'bad sha' });
          const d = await gh(`/repos/${repo}/git/blobs/${sha}`, { token });
          const base64 = String(d.content || '').replace(/\n/g, '');
          return res.json({ ok: true, sha, size: d.size || Math.floor(base64.length * 3 / 4), base64 });
        }
        /* ---- v67: la CENTRAL como "GitHub propio" — historial de commits del
           VPS (git local + journal del emulador del Modo Autónomo), funcione o
           no un GitHub externo. ---- */
        case 'local_commits': {
          if (isServerless()) return res.status(400).json({ error: 'Los commits locales viven en la central (VPS/Desktop): abre el panel desde su dominio.' });
          const lim = Math.min(Math.max(parseInt(q.get('limit') || '60', 10) || 60, 1), 300);
          const p = q.get('path') || '';
          const out = { ok: true, git: null, journal: [] };
          try { out.git = await vpsGit({ op: 'log', limit: lim, skip: parseInt(q.get('skip') || '0', 10) || 0, path: p || undefined }); }
          catch (e) { out.git = { ok: false, error: e.message }; }
          try {
            const fsm = await import('node:fs');
            const pathm = await import('node:path');
            const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
            const raw = fsm.readFileSync(pathm.join(root, '.bytgon-sync', 'local-commits.jsonl'), 'utf8');
            let list = raw.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
            if (p) list = list.filter(e => (e.files || []).some(f => f.path === p || String(f.path || '').startsWith(p.replace(/\/+$/, '') + '/')));
            out.journal = list.slice(0, lim).map(e => ({ sha: e.sha, short: String(e.sha || '').slice(0, 7), message: e.message || '', author: e.author || '', date: e.date || '', files_count: (e.files || []).length }));
          } catch {}
          return res.json(out);
        }
        case 'local_commit': {
          if (isServerless()) return res.status(400).json({ error: 'Solo en la central.' });
          const sha = q.get('sha') || '';
          try {
            const fsm = await import('node:fs');
            const pathm = await import('node:path');
            const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
            const raw = fsm.readFileSync(pathm.join(root, '.bytgon-sync', 'local-commits.jsonl'), 'utf8');
            const e = raw.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).find(x => x && x.sha && (x.sha === sha || x.sha.startsWith(sha)));
            if (e) return res.json({ ok: true, source: 'journal', commit: { sha: e.sha, short: e.sha.slice(0, 7), message: e.message, author: e.author, date: e.date, files: (e.files || []).map(f => ({ filename: f.path, status: f.status })) } });
          } catch {}
          const g = await vpsGit({ op: 'show', sha, patch: q.get('patch') === '1' });
          if (g.ok) return res.json({ ok: true, source: 'git', ...g });
          return res.status(404).json({ error: 'commit no encontrado ni en el journal ni en git: ' + sha });
        }
        default: return res.status(400).json({ error: 'unknown action' });
      }
    }

    /* ---------- WRITE (POST) ---------- */
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    switch (action) {
      case 'write':
      case 'upload': {
        const path = body.path; if (!path || !safePath(cleanPath(path))) return res.status(400).json({ error: 'bad path' });
        const isB64 = action === 'upload' || body.encoding === 'base64';
        const file = isB64 ? { path, base64: (body.base64 || body.content || '') } : { path, content: String(body.content ?? '') };
        const r = await commitFiles(repo, branch, token, [file], { message: body.message, expectHeadSha: body.expectHeadSha });
        return res.json({ ok: true, path: cleanPath(path), commit: r.commit || null, added: r.added, updated: r.updated });
      }
      case 'commit_files': {
        // MERGE de carpetas: solo cambian estas rutas, el resto del repo intacto.
        const r = await commitFiles(repo, branch, token, body.files || [], {
          message: body.message, onConflict: body.onConflict, expectHeadSha: body.expectHeadSha
        });
        return res.json(r);
      }
      case 'delete': return res.json(await deletePath(repo, branch, token, body.path, body.message));
      case 'rename': return res.json(await renamePath(repo, branch, token, { from: body.from, to: body.to, message: body.message }));
      case 'mkdir': {
        const path = cleanPath(body.path); if (!path || !safePath(path)) return res.status(400).json({ error: 'bad path' });
        const r = await commitFiles(repo, branch, token, [{ path: path + '/.gitkeep', content: '' }], { message: body.message || `mkdir ${path}` });
        return res.json({ ok: true, created: path + '/.gitkeep', commit: r.commit });
      }
      case 'revert_to': {
        const sha = body.sha; if (!sha || !/^[a-f0-9]{7,40}$/i.test(sha)) return res.status(400).json({ error: 'bad sha' });
        return res.json(await restoreTree(repo, branch, token, sha, body.message));
      }
      case 'revert_paths': return res.json(await revertPaths(repo, branch, token, { sha: body.sha, paths: body.paths, message: body.message }));
      case 'undo_commit': return res.json(await undoCommit(repo, branch, token, { sha: body.sha, message: body.message }));
      case 'merge_refs':  return res.json(await mergeRefs(repo, token, { base: body.base, head: body.head, message: body.message }));
      case 'vps_git':     return res.json(await vpsGit({ op: body.op || 'status', dir: body.dir, message: body.message }));

      /* ================= v54: análisis + merge + multi-destino ================= */

      case 'analyze_files': {
        // Lote ligero: estado + clasificación por archivo (sin hunks).
        const dest = body.dest === 'local' ? 'local' : 'github';
        if (dest === 'local' && isServerless()) return res.status(400).json({ error: 'El destino "local" no existe en Vercel. Abre el Files Lab desde el dominio del VPS o el Desktop.' });
        const files = (body.files || []).slice(0, 200);
        const results = [];
        let deep = 0;
        for (const f of files) {
          const p = cleanPath(f?.path || '');
          if (!p || !safePath(p)) { results.push({ path: f?.path, status: 'error', reason: 'ruta inválida' }); continue; }
          try {
            if (deep < ANALYZE_MAX_FILES) {
              const r = await analyzeOne({ repo, branch, token, path: p, base64: f.base64, dest, findBase: body.find_base !== false, wantHunks: false });
              if (r.status === 'modified') deep++;
              results.push(r);
            } else {
              // por encima del cupo profundo: solo nuevo/idéntico/modificado por sha
              const buf = b64ToBuf(f.base64);
              const cur = await currentVersion(dest, repo, branch, token, p);
              if (!cur) results.push({ path: p, status: 'new', classification: 'safe' });
              else {
                const crypto = await import('node:crypto');
                const h = crypto.createHash('sha1'); h.update(`blob ${buf.length}\0`); h.update(buf);
                results.push(h.digest('hex') === cur.sha
                  ? { path: p, status: 'identical', classification: 'safe' }
                  : { path: p, status: 'modified', classification: 'dudoso', mode: 'none', reason: 'Cupo de análisis profundo agotado en este lote: usa "Ver diff" para analizarlo individualmente.' });
              }
            }
          } catch (e) { results.push({ path: p, status: 'error', reason: e.message }); }
        }
        return res.json({ ok: true, dest, results, deep_analyzed: deep });
      }

      case 'merge_preview': {
        // Análisis PROFUNDO de un archivo: hunks + propuesta de merge + base.
        const dest = body.dest === 'local' ? 'local' : 'github';
        if (dest === 'local' && isServerless()) return res.status(400).json({ error: 'El destino "local" no existe en Vercel.' });
        const p = cleanPath(body.path || '');
        if (!p || !safePath(p)) return res.status(400).json({ error: 'bad path' });
        const r = await analyzeOne({ repo, branch, token, path: p, base64: body.base64, dest, findBase: body.find_base !== false, wantHunks: body.want_hunks !== false });
        return res.json({ ok: true, dest, ...r });
      }

      case 'upload_multi': {
        // Subida a UNO o VARIOS destinos en una pasada. files:[{path, base64|content, delete?}]
        const wantGithub = !!(body.dest?.github);
        const wantLocal = !!(body.dest?.local);
        if (!wantGithub && !wantLocal) return res.status(400).json({ error: 'Elige al menos un destino (github y/o local).' });
        if (wantLocal && isServerless()) return res.status(400).json({ error: 'El destino "local" no existe en Vercel: abre el Files Lab desde el dominio del VPS o el Desktop.' });
        const files = (body.files || []).filter(f => f && f.path && safePath(cleanPath(f.path)));
        if (!files.length) return res.status(400).json({ error: 'Sin archivos válidos.' });
        const out = { ok: true, github: null, local: null };
        if (wantLocal) {
          try { out.local = localWriteFiles(files, { onConflict: body.onConflict || 'overwrite', backup: true }); }
          catch (e) { out.local = { ok: false, error: e.message }; out.ok = false; }
        }
        if (wantGithub) {
          try { out.github = await commitFiles(repo, branch, token, files, { message: body.message, onConflict: body.onConflict, expectHeadSha: body.expectHeadSha }); }
          catch (e) { out.github = { ok: false, error: e.message, conflict: e.status === 409 || undefined }; out.ok = false; }
        }
        return res.json(out);
      }

      case 'stage_incoming': {
        // Deja el archivo ENTRANTE en .files-lab/incoming/ para que el AGENTE
        // pueda leerlo con sus tools (merges asistidos de archivos grandes).
        const name = String(body.name || 'archivo').replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'archivo';
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const p = `.files-lab/incoming/${stamp}__${name}`;
        const dest = body.dest === 'local' && !isServerless() ? 'local' : 'github';
        if (dest === 'local') { localWriteFiles([{ path: p, base64: body.base64 }], { backup: false }); }
        else { await commitFiles(repo, branch, token, [{ path: p, base64: body.base64 }], { message: `files-lab: staging entrante ${name}` }); }
        return res.json({ ok: true, path: p, dest });
      }

      /* ---- v54: escritura directa en el árbol local (VPS/Desktop) ---- */
      case 'local_write': {
        const files = Array.isArray(body.files) ? body.files : [{ path: body.path, content: body.content, base64: body.base64 }];
        return res.json(localWriteFiles(files, { onConflict: body.onConflict || 'overwrite', backup: true }));
      }
      case 'local_delete': return res.json(localDelete(body.path));
      case 'local_trash':  return res.json(localTrash(body.path)); /* v68 — borrado instantáneo recuperable */
      /* v140 — 🗑 papelera visible: restaurar a su ruta (o a otra) y vaciar/borrar definitivo */
      case 'local_trash_restore': return res.json(localTrashRestore(body.name, body.to));
      case 'local_trash_empty':   return res.json(localTrashEmpty(body.names));
      case 'local_rename': return res.json(localRename(body.from, body.to));
      case 'local_mkdir':  return res.json(localMkdir(body.path));

      /* ---- v72: ESCRITURA en la raíz del VPS — control total, como tu FTP.
         Papelera del sistema en /root/.bytgon-trash (mv instantáneo,
         recuperable). Solo se protegen las CARPETAS VITALES en sí mismas
         (su contenido es tuyo). Solo VPS. ---- */
      case 'sys_write': case 'sys_mkdir': case 'sys_rename': case 'sys_trash': {
        if (!isVps()) return res.status(400).json({ error: 'La raíz del sistema solo existe en tu VPS.' });
        const fsm = await import('node:fs');
        const pathm = await import('node:path');
        const { spawn } = await import('node:child_process');
        const VITAL = new Set(['/', '/bin', '/boot', '/dev', '/etc', '/home', '/lib', '/lib64', '/proc', '/root', '/run', '/sbin', '/sys', '/usr', '/var']);
        const norm = (p) => pathm.normalize(String(p || '')).replace(/\/+$/, '') || '/';
        const abs = norm(body.path || body.from);
        if (!abs.startsWith('/')) return res.status(400).json({ error: 'ruta absoluta requerida' });
        if (action !== 'sys_write' && VITAL.has(abs)) return res.status(400).json({ error: '🛡 ' + abs + ' es una carpeta VITAL del sistema: su contenido es tuyo, pero ella no se toca desde aquí (Terminal si de verdad lo necesitas).' });
        const run2 = (cmd, args) => new Promise((resolve) => {
          const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
          let se = ''; const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 60000);
          c.stderr.on('data', (d) => se += d);
          c.on('close', (code) => { clearTimeout(t); resolve({ code, se }); });
          c.on('error', (e) => { clearTimeout(t); resolve({ code: -1, se: String(e?.message || e) }); });
        });
        try {
          if (action === 'sys_write') {
            const buf = typeof body.base64 === 'string' ? Buffer.from(body.base64.replace(/\s+/g, ''), 'base64') : Buffer.from(String(body.content ?? ''), 'utf8');
            fsm.mkdirSync(pathm.dirname(abs), { recursive: true });
            fsm.writeFileSync(abs, buf);
            return res.json({ ok: true, path: abs, size: buf.length });
          }
          if (action === 'sys_mkdir') { fsm.mkdirSync(abs, { recursive: true }); return res.json({ ok: true, created: abs }); }
          if (action === 'sys_rename') {
            const to = norm(body.to);
            if (!to.startsWith('/')) return res.status(400).json({ error: 'destino absoluto requerido' });
            if (VITAL.has(to)) return res.status(400).json({ error: 'destino vital protegido' });
            const r = await run2('mv', ['-T', '--', abs, to]);
            if (r.code !== 0) return res.status(400).json({ error: 'mv falló: ' + r.se.slice(0, 300) });
            return res.json({ ok: true, from: abs, to });
          }
          /* sys_trash — instantáneo y recuperable */
          const trashDir = '/root/.bytgon-trash';
          fsm.mkdirSync(trashDir, { recursive: true });
          const dest = pathm.join(trashDir, new Date().toISOString().replace(/[:.]/g, '-') + '__' + abs.split('/').filter(Boolean).join('__'));
          const r = await run2('mv', ['--', abs, dest]);
          if (r.code !== 0) return res.status(400).json({ error: 'mv a la papelera falló: ' + r.se.slice(0, 300) });
          return res.json({ ok: true, trashed: abs, to: dest, note: '🗑 Movido al instante a /root/.bytgon-trash (recuperable con mv; vacíala desde la ⌨ Terminal: rm -rf /root/.bytgon-trash/*).' });
        } catch (e) { return res.status(400).json({ error: e.message }); }
      }

      /* ---- v67: enlaces entre archivos (imports/refs reales) para el 🌳 Árbol vivo ---- */
      case 'local_links': {
        if (isServerless()) return res.status(400).json({ error: 'Los enlaces se calculan sobre el árbol de la central.' });
        const paths = (Array.isArray(body.paths) ? body.paths : []).slice(0, 40).map(cleanPath).filter(pp => pp && safePath(pp));
        const RX = [
          /import\s+[^'"();]*?['"]([^'"]+)['"]/g,
          /import\(\s*['"]([^'"]+)['"]\s*\)/g,
          /require\(\s*['"]([^'"]+)['"]\s*\)/g,
          /(?:src|href)\s*=\s*["']([^"']+)["']/g,
          /fetch\(\s*[`'"](\/api\/[A-Za-z0-9_-]+)/g,
          /url\(\s*['"]?([^'")]+)['"]?\s*\)/g,
        ];
        const links = {};
        for (const pth of paths) {
          try {
            const f = localReadFile(pth, { maxBytes: 1_500_000 });
            if (f.binary) { links[pth] = []; continue; }
            const dir = pth.includes('/') ? pth.slice(0, pth.lastIndexOf('/')) : '';
            const found = new Set();
            for (const rx of RX) {
              let m; rx.lastIndex = 0;
              while ((m = rx.exec(f.text)) && found.size < 80) {
                const t = String(m[1] || '').split(/[?#]/)[0].trim();
                if (!t || /^(https?:|data:|mailto:|javascript:|\/\/|#)/i.test(t)) continue;
                let cand;
                if (t.startsWith('/api/')) cand = 'api/' + t.slice(5) + '.js';
                else if (t.startsWith('/')) cand = t.replace(/^\/+/, '');
                else if (t.startsWith('./') || t.startsWith('../')) {
                  const parts = dir ? dir.split('/') : [];
                  for (const seg of t.split('/')) { if (seg === '.' || seg === '') continue; if (seg === '..') parts.pop(); else parts.push(seg); }
                  cand = parts.join('/');
                } else continue; // nombres pelados (paquetes npm) no son archivos del árbol
                if (!cand || cand === pth) continue;
                for (const c of [cand, cand + '.js', cand + '/index.html']) {
                  try { const st = localStat(c); if (st.exists && st.type === 'file') { found.add(c); break; } } catch {}
                }
              }
            }
            links[pth] = [...found];
          } catch { links[pth] = []; }
        }
        return res.json({ ok: true, links });
      }

      default: return res.status(400).json({ error: 'unknown action' });
    }
  } catch (e) {
    const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
    return res.status(status).json({ error: e.message || String(e), data: e.data || null, conflict: e.status === 409 || undefined });
  }
}

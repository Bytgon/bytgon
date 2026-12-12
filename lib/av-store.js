// lib/av-store.js — v220 · AVATAR LAB 2: el almacén del avatar (la misma regla que el motor de arte de siempre)
// =====================================================================================================================
// DISCO PRIMERO (la central es el propio equipo), GitHub de espejo solo si es la central «en caliente» o no hay disco (serverless).
// Solo toca lo del avatar: `memory/avatar/…`, `memory/avatars/…` y (en lectura) `memory/memory_agent_personality.json`.
// Antes de pisar o retirar un archivo deja copia en `.bytgon-sync/backup/avatars/` (igual que api/admin-avatar.js): nada del
// usuario se pierde por un cambio.
//   readBuf · readJson · writeBuf · writeJson · exists · stat · list · retire (quitar dejando copia) · absOf (ruta real, para ffmpeg)
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { isServerless } from './vps-detect.js';

export const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const diskOk = () => !isServerless();
const ALLOWED = /^(memory\/avatars?\/|memory\/memory_agent_personality\.json$)/;
const WRITABLE = /^memory\/avatars?\//;
const clean = (rel) => String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
export function okRel(rel, { write = false } = {}) { const r = clean(rel); return !!r && !r.includes('..') && !/(^|\/)\./.test(r) && (write ? WRITABLE : ALLOWED).test(r); }
/** Ruta real en disco de algo del avatar (o null si no es del avatar o no hay disco). */
export function absOf(rel, opts) { if (!diskOk() || !okRel(rel, opts)) return null; const abs = path.resolve(ROOT(), clean(rel)); return abs.startsWith(path.resolve(ROOT()) + path.sep) ? abs : null; }

/* ── GitHub (solo cuando es la central o no hay disco) ── */
export function ghCtx() { const token = process.env.GITHUB_TOKEN || '', repo = process.env.GITHUB_REPO || '', branch = process.env.GITHUB_BRANCH || 'main'; return { token, repo, branch, ok: !!(token && repo) }; }
const enc = (p) => encodeURIComponent(p).replace(/%2F/g, '/');
async function gh(p, { method = 'GET', body, token } = {}) {
  const r = await fetch('https://api.github.com' + p, { method, headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'bytgon-admin', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) { const e = new Error('GitHub ' + method + ' → ' + r.status + (data && data.message ? ': ' + data.message : '')); e.status = r.status; throw e; }
  return data;
}
async function ghRead(rel) { const g = ghCtx(); if (!g.ok) return null; try { const d = await gh(`/repos/${g.repo}/contents/${enc(rel)}?ref=${encodeURIComponent(g.branch)}`, { token: g.token }); const c = String((d && d.content) || '').replace(/\s+/g, ''); return c ? Buffer.from(c, 'base64') : null; } catch (e) { if (e.status === 404) return null; throw e; } }
async function ghPut(rel, buf, message) { const g = ghCtx(); let sha = null; try { const d = await gh(`/repos/${g.repo}/contents/${enc(rel)}?ref=${encodeURIComponent(g.branch)}`, { token: g.token }); sha = d && d.sha; } catch (e) { if (e.status !== 404) throw e; } return gh(`/repos/${g.repo}/contents/${enc(rel)}`, { method: 'PUT', token: g.token, body: { message, content: buf.toString('base64'), branch: g.branch, ...(sha ? { sha } : {}) } }); }
async function githubHot() { try { const c = await import('./connections.js'); return !!c.effectiveConnections().github.hot; } catch { return true; } }

/* ── lectura ── */
export function diskRead(rel) { const abs = absOf(rel); if (!abs) return null; try { return fs.statSync(abs).isFile() ? fs.readFileSync(abs) : null; } catch { return null; } }
export async function readBuf(rel) { if (!okRel(rel)) return null; const d = diskRead(rel); if (d) return d; if (diskOk()) return null; return ghRead(clean(rel)); }
export async function readJson(rel, def = null) { const b = await readBuf(rel); if (!b) return def; try { const j = JSON.parse(b.toString('utf8')); return j == null ? def : j; } catch { return def; } }
export function exists(rel) { const abs = absOf(rel); if (!abs) return false; try { return fs.statSync(abs).isFile(); } catch { return false; } }
export function stat(rel) { const abs = absOf(rel); if (!abs) return null; try { const s = fs.statSync(abs); return s.isFile() ? { size: s.size, mtime: Math.round(s.mtimeMs) } : null; } catch { return null; } }
export function list(dir) { const abs = absOf(clean(dir).replace(/\/?$/, '/') + 'x'); if (!abs) return []; try { return fs.readdirSync(path.dirname(abs)); } catch { return []; } }

/* ── escritura (con copia de lo que hubiera) ── */
export function backup(rel) {
  const abs = absOf(rel); if (!abs) return null;
  try { if (!fs.statSync(abs).isFile()) return null; } catch { return null; }
  try { const dir = path.join(ROOT(), '.bytgon-sync', 'backup', 'avatars'); fs.mkdirSync(dir, { recursive: true });
    /* nombre ÚNICO: dos copias del mismo archivo en el mismo milisegundo se llamaban igual y la segunda pisaba a la primera */
    const stamp = new Date().toISOString().replace(/[:.]/g, '-'), tail = '__' + clean(rel).replace(/\//g, '__');
    for (let n = 0; n < 1000; n++) { const dest = path.join(dir, stamp + (n ? '-' + n : '') + tail); try { fs.copyFileSync(abs, dest, fs.constants.COPYFILE_EXCL); return dest; } catch (e) { if (!e || e.code !== 'EEXIST') return null; } }
    return null; } catch { return null; }
}
export async function writeBuf(rel, buf, message = 'avatar') {
  if (!okRel(rel, { write: true })) throw Object.assign(new Error('Ruta del avatar no válida: ' + rel), { status: 400 });
  const r = clean(rel); let disk = false;
  const abs = absOf(r, { write: true });
  if (abs) { backup(r); fs.mkdirSync(path.dirname(abs), { recursive: true }); const tmp = abs + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, buf); fs.renameSync(tmp, abs); disk = true; }
  let mirror = null;
  if (ghCtx().ok && (!disk || await githubHot())) { try { await ghPut(r, buf, message); mirror = true; } catch (e) { mirror = false; if (!disk) throw e; } }
  if (!disk && mirror !== true) throw Object.assign(new Error('No hay dónde guardar el avatar (ni disco ni GitHub).'), { status: 500 });
  return { disk, mirror };
}
export const writeJson = (rel, obj, message) => writeBuf(rel, Buffer.from(JSON.stringify(obj, null, 2), 'utf8'), message);
/** Copia un archivo del disco a su sitio del avatar (para medios grandes ya convertidos: sin pasarlos por memoria dos veces). */
export async function adoptFile(rel, fromAbs, message = 'avatar') {
  const abs = absOf(rel, { write: true }); if (!abs) return writeBuf(rel, fs.readFileSync(fromAbs), message);
  backup(rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); const tmp = abs + '.' + process.pid + '.tmp'; fs.copyFileSync(fromAbs, tmp); fs.renameSync(tmp, abs);
  if (ghCtx().ok && await githubHot()) { try { await ghPut(clean(rel), fs.readFileSync(abs), message); } catch { /* el espejo es opcional con disco */ } }
  return { disk: true };
}
/** Quita un archivo del avatar dejando copia (nunca se borra a secas). */
export function retire(rel) { const abs = absOf(rel, { write: true }); if (!abs) return false; try { if (!fs.statSync(abs).isFile()) return false; } catch { return false; } const kept = backup(rel); if (!kept) return false; try { fs.unlinkSync(abs); return true; } catch { return false; } }
export default { ROOT, diskOk, okRel, absOf, ghCtx, diskRead, readBuf, readJson, exists, stat, list, backup, writeBuf, writeJson, adoptFile, retire };

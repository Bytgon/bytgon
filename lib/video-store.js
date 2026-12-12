// lib/video-store.js — Bytgon Video Studio 2 · capa de almacenamiento (v198, formato bvs-3)
// =====================================================================================
//   <DATA>/projects/<id>.json              proyecto bvs-3 (los bvs-1/2 se migran al leer; el archivo no se toca hasta guardar)
//   <DATA>/projects/<id>.revs/<rev>.json   últimas 80 revisiones («volver aquí»)
//   <DATA>/projects/<id>.versions/<n>.json versiones con nombre (sin límite de antigüedad, máx. 60)
//   <DATA>/assets/<assetId>/original.<ext> | proxy.mp4 | poster.jpg | filmstrip.jpg | sprite.jpg | sprite.json | peaks.json |
//                            waveform.png | reverse.<ext> | stab1..3.mp4 | transcript-<lang>.json | meta.json
//   <DATA>/renders/<renderId>/job.json | status.json | log.txt | out.<ext>
//   <DATA>/jobs/<jobId>.json               trabajos de fondo persistidos (estabilizar, invertir, picos, beats…)
//   <DATA>/trash/projects/… · trash/assets/…  papelera restaurable (nada se borra de verdad sin vaciarla)
//   <DATA>/library.json                    carpetas, etiquetas y favoritos de la mediateca
//   <DATA>/secret                          semilla del token de medios (URLs de <video> sin cabeceras)
// DATA = $BYTGON_VIDEO_DATA || <PROJECT_ROOT>/.bytgon-video || /tmp/.bytgon-video
// =====================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as M from '../assets/video-studio/model.js';

function projectRoot() { if (process.env.BYTGON_PROJECT_ROOT && fs.existsSync(process.env.BYTGON_PROJECT_ROOT)) return process.env.BYTGON_PROJECT_ROOT; if (process.env.VERCEL || process.env.NOW_REGION) return '/tmp'; return process.cwd(); }
export const DATA_DIR = process.env.BYTGON_VIDEO_DATA || path.join(projectRoot(), '.bytgon-video');
export const DIRS = { data: DATA_DIR, projects: path.join(DATA_DIR, 'projects'), assets: path.join(DATA_DIR, 'assets'), renders: path.join(DATA_DIR, 'renders'), engine: path.join(DATA_DIR, 'engine'), tmp: path.join(DATA_DIR, 'tmp'), jobs: path.join(DATA_DIR, 'jobs'), trash: path.join(DATA_DIR, 'trash'), trashProjects: path.join(DATA_DIR, 'trash', 'projects'), trashAssets: path.join(DATA_DIR, 'trash', 'assets'), luts: path.join(DATA_DIR, 'luts'), stickers: path.join(DATA_DIR, 'stickers'), fonts: path.join(DATA_DIR, 'fonts') };
export function ensureDirs() { for (const d of Object.values(DIRS)) { try { fs.mkdirSync(d, { recursive: true }); } catch {} } }
export function newId(prefix = '') { const t = Date.now().toString(36); const r = crypto.randomBytes(4).toString('hex'); return `${prefix}${t}${r}`; }
export function safeId(id) { return /^[a-zA-Z0-9_-]{3,64}$/.test(String(id || '')) ? String(id) : null; }
export const clampNum = M.clamp; export const clampInt = M.clampInt; export const round3 = M.r3;
export const computeDuration = M.computeDuration; export const findClip = M.findClip; export const findTrack = M.findTrack;
export const PROJECT_FORMAT = M.BVS_FORMAT;
/* ------------------------- JSON atómico ------------------------- */
export function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
export function writeJsonAtomic(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.${Date.now()}.tmp`; fs.writeFileSync(tmp, JSON.stringify(obj, null, 1)); fs.renameSync(tmp, file); }
/* --------------------- mutex por clave (in-proc) --------------------- */
const _locks = new Map();
export async function withLock(key, fn) { const prev = _locks.get(key) || Promise.resolve(); let release; const cur = new Promise((r) => { release = r; }); _locks.set(key, prev.then(() => cur)); await prev; try { return await fn(); } finally { release(); if (_locks.get(key) === cur) _locks.delete(key); } }
/* ------------------------- proyectos ------------------------- */
export function defaultProject(opts = {}) { return M.defaultProject(opts); }
export function projectFile(id) { return path.join(DIRS.projects, `${id}.json`); }
export function revsDir(id) { return path.join(DIRS.projects, `${id}.revs`); }
export function versionsDir(id) { return path.join(DIRS.projects, `${id}.versions`); }
export function thumbFile(id) { return path.join(DIRS.projects, `${id}.thumb.jpg`); }
export function listRevs(id) { try { return fs.readdirSync(revsDir(id)).map((f) => /^(\d+)\.json$/.exec(f)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b); } catch { return []; } }
export function loadRev(id, rev) { return readJson(path.join(revsDir(id), `${Number(rev)}.json`), null); }
/** carga y migra (en memoria) cualquier proyecto; devuelve null si no existe */
export function loadProject(id, { raw = false } = {}) { const sid = safeId(id); if (!sid) return null; const p = readJson(projectFile(sid), null); if (!p) return null; if (raw) return p; const m = M.migrate(p); m.rev = p.rev || 1; return m; }
export function saveProject(project, { by = 'system', note = '', snapshot = true } = {}) {
  if (project.format !== PROJECT_FORMAT) { const rev = project.rev; Object.assign(project, M.migrate(project)); project.rev = rev; }
  project.updatedAt = new Date().toISOString(); project.rev = (project.rev || 0) + 1;
  if (note) { project.log = project.log || []; project.log.push({ at: project.updatedAt, by, note }); if (project.log.length > 120) project.log = project.log.slice(-120); }
  if (!Array.isArray(project.history)) project.history = []; project.history.push({ rev: project.rev, at: project.updatedAt, by: String(by || 'system').slice(0, 24), note: String(note || '').slice(0, 140) }); if (project.history.length > 300) project.history = project.history.slice(-300);
  writeJsonAtomic(projectFile(project.id), project);
  if (snapshot) { try { const rd = revsDir(project.id); fs.mkdirSync(rd, { recursive: true }); writeJsonAtomic(path.join(rd, `${project.rev}.json`), project); const revs = listRevs(project.id); for (const r of revs.slice(0, Math.max(0, revs.length - 80))) { try { fs.unlinkSync(path.join(rd, `${r}.json`)); } catch {} } } catch (e) { console.error('[video-store] snapshot:', e.message); } }
  touchEvents(project.id, project.rev); return project;
}
/** versión con nombre (no caduca con las 80 revisiones) */
export function saveVersion(project, name, by = 'ui') { const vd = versionsDir(project.id); fs.mkdirSync(vd, { recursive: true }); const n = Date.now(); const v = { n, rev: project.rev, name: String(name || `Versión ${new Date().toLocaleString('es-ES')}`).slice(0, 80), at: new Date().toISOString(), by }; writeJsonAtomic(path.join(vd, `${n}.json`), { ...v, project }); project.versions = [...(project.versions || []), v].slice(-60); return v; }
export function listVersions(id) { try { return fs.readdirSync(versionsDir(id)).filter((f) => /^\d+\.json$/.test(f)).map((f) => { const j = readJson(path.join(versionsDir(id), f), null); return j ? { n: j.n, rev: j.rev, name: j.name, at: j.at, by: j.by } : null; }).filter(Boolean).sort((a, b) => b.n - a.n); } catch { return []; } }
export function loadVersion(id, n) { const j = readJson(path.join(versionsDir(id), `${Number(n)}.json`), null); return j && j.project ? j.project : null; }
export function deleteVersion(id, n) { try { fs.unlinkSync(path.join(versionsDir(id), `${Number(n)}.json`)); return true; } catch { return false; } }
export function listProjects() { ensureDirs(); const out = []; for (const f of fs.readdirSync(DIRS.projects)) { if (!f.endsWith('.json') || f.endsWith('.thumb.json')) continue; const p = readJson(path.join(DIRS.projects, f), null); if (!p || !p.id) continue; out.push(projectCard(p)); } out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))); return out; }
export function projectCard(p) { const s = p.settings || {}; return { id: p.id, name: p.name, rev: p.rev, format: p.format, updatedAt: p.updatedAt, createdAt: p.createdAt, width: s.width, height: s.height, fps: s.fps, duration: M.computeDuration(p), tracks: (p.tracks || []).length, clips: (p.tracks || []).reduce((n, t) => n + ((t.clips || []).length), 0), thumb: fs.existsSync(thumbFile(p.id)) ? `/api/video-studio/thumb?id=${p.id}&v=${Date.parse(p.updatedAt) || 0}` : null, template: !!(p.template && p.template.slots && p.template.slots.length) }; }
/** papelera: el proyecto y sus revisiones se mueven, no se borran */
export function deleteProject(id) { const sid = safeId(id); if (!sid) return false; ensureDirs(); const src = projectFile(sid); if (!fs.existsSync(src)) return false; const dst = path.join(DIRS.trashProjects, `${sid}.json`); try { fs.renameSync(src, dst); } catch { return false; } for (const [from, to] of [[revsDir(sid), path.join(DIRS.trashProjects, `${sid}.revs`)], [versionsDir(sid), path.join(DIRS.trashProjects, `${sid}.versions`)], [thumbFile(sid), path.join(DIRS.trashProjects, `${sid}.thumb.jpg`)]]) { try { if (fs.existsSync(from)) { fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(from, to); } } catch {} } try { const j = readJson(dst, null); if (j) { j.trashedAt = new Date().toISOString(); writeJsonAtomic(dst, j); } } catch {} touchEvents(sid, -1); return true; }
export function restoreProject(id) { const sid = safeId(id); if (!sid) return null; const src = path.join(DIRS.trashProjects, `${sid}.json`); if (!fs.existsSync(src)) return null; fs.renameSync(src, projectFile(sid)); for (const [from, to] of [[path.join(DIRS.trashProjects, `${sid}.revs`), revsDir(sid)], [path.join(DIRS.trashProjects, `${sid}.versions`), versionsDir(sid)], [path.join(DIRS.trashProjects, `${sid}.thumb.jpg`), thumbFile(sid)]]) { try { if (fs.existsSync(from)) fs.renameSync(from, to); } catch {} } const p = loadProject(sid); if (p) { delete p.trashedAt; saveProject(p, { by: 'papelera', note: 'Restaurado de la papelera', snapshot: false }); } return p; }
export function listTrash() { ensureDirs(); const projects = []; for (const f of fs.readdirSync(DIRS.trashProjects)) { if (!f.endsWith('.json')) continue; const p = readJson(path.join(DIRS.trashProjects, f), null); if (p && p.id) projects.push({ ...projectCard(p), trashedAt: p.trashedAt || null, thumb: null }); } const assets = []; for (const d of fs.readdirSync(DIRS.trashAssets)) { const m = readJson(path.join(DIRS.trashAssets, d, 'meta.json'), null); if (m) assets.push({ ...m, trashed: true }); } return { projects, assets }; }
export function purgeTrash({ olderThanDays = 0 } = {}) { ensureDirs(); const limit = Date.now() - olderThanDays * 86400e3; let n = 0; for (const f of fs.readdirSync(DIRS.trashProjects)) { const fp = path.join(DIRS.trashProjects, f); try { const st = fs.statSync(fp); if (st.mtimeMs <= limit) { fs.rmSync(fp, { recursive: true, force: true }); n++; } } catch {} } for (const d of fs.readdirSync(DIRS.trashAssets)) { const fp = path.join(DIRS.trashAssets, d); try { const st = fs.statSync(fp); if (st.mtimeMs <= limit) { fs.rmSync(fp, { recursive: true, force: true }); n++; } } catch {} } return n; }
/* ------------------------- assets (mediateca) ------------------------- */
export function assetDir(id) { return path.join(DIRS.assets, id); }
export function assetMetaFile(id) { return path.join(assetDir(id), 'meta.json'); }
export function loadAssetMeta(id) { const sid = safeId(id); if (!sid) return null; return readJson(assetMetaFile(sid), null); }
export function saveAssetMeta(meta) { writeJsonAtomic(assetMetaFile(meta.id), meta); return meta; }
export function listAssets() { ensureDirs(); const out = []; for (const d of fs.readdirSync(DIRS.assets)) { const m = readJson(path.join(DIRS.assets, d, 'meta.json'), null); if (m) out.push(m); } out.sort((a, b) => String(b.added || '').localeCompare(String(a.added || ''))); return out; }
export const ASSET_FILES = ['original', 'proxy', 'poster', 'filmstrip', 'sprite', 'spritemeta', 'peaks', 'waveform', 'reverse', 'stab1', 'stab2', 'stab3', 'thumb'];
export function assetFilePath(id, kind = 'original') { const meta = loadAssetMeta(id); if (!meta) return null; const dir = assetDir(id); switch (kind) { case 'original': return path.join(dir, `original.${meta.ext || 'bin'}`); case 'proxy': return path.join(dir, 'proxy.mp4'); case 'poster': return path.join(dir, 'poster.jpg'); case 'filmstrip': return path.join(dir, 'filmstrip.jpg'); case 'sprite': return path.join(dir, 'sprite.jpg'); case 'spritemeta': return path.join(dir, 'sprite.json'); case 'peaks': return path.join(dir, 'peaks.json'); case 'waveform': return path.join(dir, 'waveform.png'); case 'reverse': return path.join(dir, `reverse.${meta.type === 'audio' ? 'm4a' : 'mp4'}`); case 'stab1': case 'stab2': case 'stab3': return path.join(dir, `${kind}.mp4`); case 'thumb': return path.join(dir, 'poster.jpg'); default: return null; } }
/** proyectos (activos) que usan un asset */
export function assetUsage(assetId) { const out = []; try { for (const f of fs.readdirSync(DIRS.projects)) { if (!f.endsWith('.json')) continue; const p = readJson(path.join(DIRS.projects, f), null); if (!p) continue; let n = 0; for (const t of p.tracks || []) for (const c of t.clips || []) if (c.assetId === assetId) n++; for (const comp of Object.values(p.comps || {})) for (const t of comp.tracks || []) for (const c of t.clips || []) if (c.assetId === assetId) n++; if (n) out.push({ id: p.id, name: p.name, clips: n }); } } catch {} return out; }
export function trashAsset(id) { const sid = safeId(id); if (!sid) return false; ensureDirs(); const src = assetDir(sid); if (!fs.existsSync(src)) return false; const dst = path.join(DIRS.trashAssets, sid); fs.rmSync(dst, { recursive: true, force: true }); fs.renameSync(src, dst); try { const m = readJson(path.join(dst, 'meta.json'), null); if (m) { m.trashedAt = new Date().toISOString(); writeJsonAtomic(path.join(dst, 'meta.json'), m); } } catch {} return true; }
export function restoreAsset(id) { const sid = safeId(id); if (!sid) return null; const src = path.join(DIRS.trashAssets, sid); if (!fs.existsSync(src)) return null; fs.renameSync(src, assetDir(sid)); const m = loadAssetMeta(sid); if (m) { delete m.trashedAt; saveAssetMeta(m); } return m; }
/* ------------------------- biblioteca (carpetas, etiquetas, favoritos) ------------------------- */
const LIB_FILE = path.join(DATA_DIR, 'library.json');
export function loadLibrary() { const l = readJson(LIB_FILE, null) || {}; return { folders: Array.isArray(l.folders) ? l.folders : [], items: M.isObj(l.items) ? l.items : {} }; }
export function saveLibrary(lib) { writeJsonAtomic(LIB_FILE, { folders: lib.folders || [], items: lib.items || {} }); return lib; }
/* ------------------------- renders y trabajos ------------------------- */
export function renderDir(id) { return path.join(DIRS.renders, id); }
export function renderStatusFile(id) { return path.join(renderDir(id), 'status.json'); }
export function renderJobFile(id) { return path.join(renderDir(id), 'job.json'); }
export function loadRenderStatus(id) { const sid = safeId(id); if (!sid) return null; return readJson(renderStatusFile(sid), null); }
export function listRenders(projectId = null, limit = 20) { ensureDirs(); const out = []; for (const d of fs.readdirSync(DIRS.renders)) { const st = readJson(path.join(DIRS.renders, d, 'status.json'), null); if (!st) continue; if (projectId && st.projectId !== projectId) continue; out.push(st); } out.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || ''))); return out.slice(0, limit); }
export function deleteRender(id) { const sid = safeId(id); if (!sid) return false; try { fs.rmSync(renderDir(sid), { recursive: true, force: true }); return true; } catch { return false; } }
export function jobFile(id) { return path.join(DIRS.jobs, `${id}.json`); }
export function loadJob(id) { const sid = safeId(id); if (!sid) return null; return readJson(jobFile(sid), null); }
export function saveJob(job) { ensureDirs(); job.updatedAt = new Date().toISOString(); writeJsonAtomic(jobFile(job.id), job); return job; }
export function listJobs({ kind = null, active = false, limit = 50 } = {}) { ensureDirs(); const out = []; for (const f of fs.readdirSync(DIRS.jobs)) { if (!f.endsWith('.json')) continue; const j = readJson(path.join(DIRS.jobs, f), null); if (!j) continue; if (kind && j.kind !== kind) continue; if (active && ['done', 'error', 'cancelled'].includes(j.state)) continue; out.push(j); } out.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || ''))); return out.slice(0, limit); }
/* ------------------------- token de medios (URLs sin cabeceras) ------------------------- */
let _secret = null;
export function mediaSecret() { if (_secret) return _secret; ensureDirs(); const f = path.join(DATA_DIR, 'secret'); try { _secret = fs.readFileSync(f, 'utf8').trim(); } catch { _secret = ''; } if (!_secret || _secret.length < 32) { _secret = crypto.randomBytes(32).toString('hex'); try { fs.writeFileSync(f, _secret, { mode: 0o600 }); } catch {} } return _secret; }
function tokenFor(dayIndex) { return crypto.createHash('sha256').update(mediaSecret() + ':' + dayIndex).digest('hex').slice(0, 32); }
export function mediaToken() { return tokenFor(Math.floor(Date.now() / 86400e3)); }
export function checkMediaToken(t) { if (!t) return false; const d = Math.floor(Date.now() / 86400e3); return [d, d - 1, d + 1].some((k) => tokenFor(k) === String(t)); }
/* ------------------- señal de cambios (SSE/polling) ------------------- */
function eventsFile(id) { return path.join(DIRS.tmp, `ev-${id}.json`); }
export function touchEvents(id, rev) { try { fs.mkdirSync(DIRS.tmp, { recursive: true }); fs.writeFileSync(eventsFile(id), JSON.stringify({ rev, at: Date.now() })); } catch {} }
export function watchEvents(id, onChange) { const file = eventsFile(id); try { if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ rev: 0, at: Date.now() })); } catch {} let watcher = null; try { watcher = fs.watch(file, { persistent: false }, () => { const v = readJson(file, null); if (v) onChange(v); }); } catch {} return () => { try { watcher && watcher.close(); } catch {} }; }
export function projectRev(id) { const sid = safeId(id); if (!sid) return null; const v = readJson(eventsFile(sid), null); if (v && v.rev > 0) return v.rev; const p = readJson(projectFile(sid), null); return p ? p.rev : null; }

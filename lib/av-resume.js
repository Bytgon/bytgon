// lib/av-resume.js — v221 · AVATAR LAB 2 (parte 2): EL CURRÍCULUM VIVO del agente, hecho de evidencias
// =====================================================================================================================
// «Los skills y habilidades deben ser reales, como de un currículum de LinkedIn…» → aquí no hay puntos que se den a mano:
// cada habilidad sale de las llamadas a herramientas que el agente ha hecho de verdad (lib/av-skills.js dice cuáles demuestra
// cada una), contadas UNA vez (el mismo mensaje está en varias copias del historial), con su día y si salió bien.
//   available()                    → ¿hay historial en disco?
//   refresh({ force })             → pasa el hilo aparte por lo que haya cambiado y recompone (una sola pasada a la vez)
//   get({ wait, minIntervalMs })   → { ok, available, resume, refreshing }   (devuelve lo que hay y, si está viejo, lo pone a refrescar)
//   compose(index, prefs, extras)  → el currículum (puro: lo usan los bancos)
//   prefs() · savePrefs(patch)     → lo que decide el usuario: validar, ocultar, destacar, titular
// Datos: data/avatar/resume-index.json (caché: se puede borrar) · data/avatar/resume.json (caché) ·
//        memory/avatar/resume-prefs.json (del usuario).
// Solo usa de los módulos de la v220 lo que ya exportaban (pueden estar en memoria desde antes de instalar esta versión).
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import S from './av-store.js';
import K from './av-skills.js';

export const RESUME_BUILD = '221.0';
const INDEX = () => path.join(S.ROOT(), 'data', 'avatar', 'resume-index.json');
const CACHE = () => path.join(S.ROOT(), 'data', 'avatar', 'resume.json');
const PREFS = 'memory/avatar/resume-prefs.json';
const DAY = 86400000; const STALE_MS = 6 * 3600000; const FEATURED_MAX = 6;
const err = (message, status = 400, code = 'resume') => Object.assign(new Error(message), { status, code });
const readJ = (f, def) => { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j == null ? def : j; } catch { return def; } };
function writeJ(f, obj) { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, f); }

export const available = () => { if (!S.diskOk()) return false; try { return fs.statSync(path.join(S.ROOT(), 'history')).isDirectory(); } catch { return false; } };
const emptyIndex = () => ({ v: 1, files: {}, ev: {}, sig: '', scannedAt: 0, stats: null });
function loadIndex() { const j = readJ(INDEX(), null); return j && j.v === 1 && j.files && j.ev ? j : emptyIndex(); }
/** Una firma barata de «¿ha cambiado el historial?»: el índice de conversaciones y la carpeta. */
function signature() { const base = path.join(S.ROOT(), 'history'); let a = 0, b = 0; try { a = Math.round(fs.statSync(path.join(base, 'conv-index.json')).mtimeMs); } catch { a = 0; } try { b = Math.round(fs.statSync(base).mtimeMs); } catch { b = 0; } return a + ':' + b; }

/* ───────────── lo que decide el usuario ───────────── */
const cleanIds = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((id) => K.skill(id)))];
export async function prefs() {
  const p = (await S.readJson(PREFS, null)) || {};
  return { validated: p.validated && typeof p.validated === 'object' ? Object.fromEntries(Object.entries(p.validated).filter(([id]) => K.skill(id))) : {}, hidden: cleanIds(p.hidden), featured: cleanIds(p.featured).slice(0, FEATURED_MAX), headline: String(p.headline || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160) };
}
/** patch: { validate:{id:bool}, hide:{id:bool}, featured:[ids], headline } */
export async function savePrefs(patch = {}) {
  const p = await prefs(); const now = new Date().toISOString();
  for (const [id, on] of Object.entries(patch.validate || {})) { if (!K.skill(id)) throw err('Habilidad desconocida: ' + id); if (on) p.validated[id] = p.validated[id] || now; else delete p.validated[id]; }
  for (const [id, on] of Object.entries(patch.hide || {})) { if (!K.skill(id)) throw err('Habilidad desconocida: ' + id); p.hidden = p.hidden.filter((x) => x !== id); if (on) { p.hidden.push(id); p.featured = p.featured.filter((x) => x !== id); } }
  if (patch.featured !== undefined) p.featured = cleanIds(patch.featured).filter((id) => !p.hidden.includes(id)).slice(0, FEATURED_MAX);
  if (patch.headline !== undefined) p.headline = String(patch.headline || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 160);
  await S.writeJson(PREFS, { v: 1, ...p, updatedAt: now }, 'avatar: preferencias del currículum'); return p;
}

/* ───────────── otras fuentes (baratas: listados y JSON pequeños) ───────────── */
/** Lo producido y lo aprendido, y las evidencias que no están en las conversaciones (tareas programadas que se ejecutaron solas). */
export function extras() {
  const root = S.ROOT(); const out = { production: {}, training: { procedures: [], tools: [] }, evidence: [] };
  const count = (rel, re) => { try { return fs.readdirSync(path.join(root, rel)).filter((f) => re.test(f)).length; } catch { return 0; } };
  /* tareas programadas ejecutadas (el agente trabajando sin el usuario delante) */
  try { const ix = readJ(path.join(root, 'data', 'tasklab', 'runs', 'index.json'), null); const runs = ix && Array.isArray(ix.runs) ? ix.runs : []; let ok = 0; const days = new Set(); let last = 0;
    for (const r of runs) { if (!r || !/^(ok|done|success|completed)$/i.test(String(r.status || ''))) continue; const t = Date.parse(r.finished_at || r.started_at || '') || 0; if (!t) continue; ok++; days.add(Math.floor(t / DAY)); last = Math.max(last, t); }
    out.production.tasks_run = ok; if (ok) out.evidence.push({ skill: 'scheduling', n: ok, ok, pts: ok, days: [...days], last }); } catch { /* sin planificador */ }
  /* herramientas propias creadas */
  try { const dir = path.join(root, '.skills', 'tools'); const files = fs.readdirSync(dir).filter((f) => /\.json$/.test(f)); out.production.tools_made = files.length; const days = new Set(); let last = 0;
    for (const f of files) { try { const t = Math.round(fs.statSync(path.join(dir, f)).mtimeMs); days.add(Math.floor(t / DAY)); last = Math.max(last, t); out.training.tools.push(f.replace(/\.json$/, '').slice(0, 60)); } catch { /* se fue */ } }
    if (files.length) out.evidence.push({ skill: 'tooling', n: files.length, ok: files.length, pts: files.length * 3, days: [...days], last }); } catch { /* sin herramientas propias */ }
  /* procedimientos aprendidos (memoria de habilidades) */
  try { const j = readJ(path.join(root, 'memory', 'layers', 'skill.json'), null); const list = j && Array.isArray(j.skills) ? j.skills : (Array.isArray(j) ? j : []);
    out.training.procedures = list.filter((x) => x && x.name).map((x) => ({ name: String(x.name).slice(0, 120), tags: Array.isArray(x.tags) ? x.tags.slice(0, 6).map((t) => String(t).slice(0, 30)) : [], ts: x.ts || null })).slice(-200); out.production.procedures = out.training.procedures.length; } catch { /* sin memoria de habilidades */ }
  out.production.videos = count('.bytgon-video/projects', /^p[a-z0-9]+\.json$/i);
  out.production.images = count('assets/generated', /\.(png|jpe?g|webp)$/i) + count('assets/generated/live', /\.(png|jpe?g|webp)$/i);
  out.production.clips = count('assets/generated/live', /\.(mp4|webm|mov)$/i) + count('assets/generated', /\.(mp4|webm|mov)$/i);
  return out;
}

/* ───────────── componer ───────────── */
const monthOf = (dayNum) => new Date(dayNum * DAY).toISOString().slice(0, 7);
const liveRel = (conv) => 'history/conv-' + String(conv).replace(/[^A-Za-z0-9_.-]/g, '_') + '.json';
/** Compone el currículum a partir del índice de evidencias. Puro. */
export function compose(index, pf = {}, ex = { production: {}, training: { procedures: [], tools: [] }, evidence: [] }, now = Date.now()) {
  const acc = new Map(); const allDays = new Set(); const months = new Map(); let evidence = 0, okAll = 0, first = 0, last = 0;
  const slot = (id) => { let a = acc.get(id); if (!a) { a = { n: 0, ok: 0, pts: 0, days: new Set(), last: 0, convs: new Set(), refs: [] }; acc.set(id, a); } return a; };
  for (const v of Object.values((index && index.ev) || {})) {
    const [day, ok, sk, ts, conv, turn] = v; if (!sk) continue; evidence++; if (ok) okAll++; allDays.add(day); const t = ts * 1000; first = first ? Math.min(first, t) : t; last = Math.max(last, t);
    const mo = monthOf(day); let M = months.get(mo); if (!M) { M = { days: new Set(), n: 0, sk: new Map() }; months.set(mo, M); } M.days.add(day); M.n++;
    for (const part of String(sk).split(',')) { const i = part.lastIndexOf(':'); const id = part.slice(0, i); const w = Number(part.slice(i + 1)) || 1; if (!K.skill(id)) continue; const a = slot(id); a.n++;
      if (ok) { a.ok++; a.pts += w; a.days.add(day); a.last = Math.max(a.last, t); M.sk.set(id, (M.sk.get(id) || 0) + w); if (conv) { a.convs.add(conv); if (a.refs.length < 60) a.refs.push([t, conv, turn]); } } }
  }
  for (const e of ex.evidence || []) { if (!K.skill(e.skill)) continue; const a = slot(e.skill); a.n += e.n || 0; a.ok += e.ok || 0; a.pts += e.pts || 0; for (const d of e.days || []) { a.days.add(d); allDays.add(d); } a.last = Math.max(a.last, e.last || 0); }
  const hidden = new Set(pf.hidden || []); const files = (index && index.files) || {};
  const skills = [...acc.entries()].filter(([, a]) => a.ok > 0).map(([id, a]) => { const s = K.skill(id); const lv = K.levelOf({ ok: a.pts, days: a.days.size, last: a.last }, now);
    const refs = a.refs.sort((x, y) => y[0] - x[0]).filter((r) => files[liveRel(r[1])]).filter((r, i, arr) => arr.findIndex((q) => q[1] === r[1]) === i).slice(0, 5).map((r) => ({ conv: r[1], turn: r[2] || 0, ts: r[0] }));
    return { id, name: s.name, area: s.area, level: lv.level, label: lv.label, uses: a.ok, tries: a.n, points: a.pts, days: a.days.size, last: a.last || null, fresh: lv.fresh, stale: lv.stale, next: lv.next, conversations: a.convs.size, validated: !!(pf.validated && pf.validated[id]), hidden: hidden.has(id), refs }; })
    .sort((x, y) => y.level - x.level || y.points - x.points || x.name.localeCompare(y.name));
  const shown = skills.filter((s) => !s.hidden);
  const rank = K.rankOf({ levels: shown.map((s) => s.level), days: allDays.size });
  const areas = K.AREAS.map((a) => { const l = shown.filter((s) => s.area === a.id); return { id: a.id, name: a.name, skills: l.length, top: l.length ? l[0].label : '', points: l.reduce((n, s) => n + s.points, 0) }; }).filter((a) => a.skills).sort((x, y) => y.points - x.points);
  /* destacadas: las que eligió el usuario; si no, las seis mejores, sin que un área se coma la carta entera */
  let featured = (pf.featured || []).filter((id) => shown.some((s) => s.id === id));
  if (!featured.length) {   /* de fábrica: lo mejor, con variedad (hasta tres por área); si con ese tope no se llenan, se completa con las siguientes */
    const per = new Map(); const pick = (cap) => { for (const s of shown) { if (featured.length >= FEATURED_MAX) break; if (featured.includes(s.id)) continue; const c = per.get(s.area) || 0; if (c >= cap) continue; per.set(s.area, c + 1); featured.push(s.id); } };
    pick(3); pick(Infinity); }
  const timeline = [...months.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 24).map(([month, M]) => ({ month, days: M.days.size, evidence: M.n, top: [...M.sk.entries()].filter(([id]) => !hidden.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => id) }));
  const top3 = shown.slice(0, 3).map((s) => s.name);
  const auto = shown.length ? rank.name + ' · ' + (top3.length > 1 ? top3.slice(0, -1).join(', ') + ' y ' + top3[top3.length - 1] : top3[0]) : 'Todavía sin trabajo demostrado';
  return { v: 1, build: RESUME_BUILD, generatedAt: new Date(now).toISOString(), headline: pf.headline || auto, headline_auto: auto, rank,
    totals: { skills: shown.length, evidence, ok: okAll, days: allDays.size, since: first ? new Date(first).toISOString().slice(0, 10) : null, until: last ? new Date(last).toISOString().slice(0, 10) : null, expert: shown.filter((s) => s.level === 4).length, advanced: shown.filter((s) => s.level === 3).length },
    skills, areas, featured, timeline, production: ex.production || {}, training: { procedures: (ex.training && ex.training.procedures) || [], tools: (ex.training && ex.training.tools) || [] },
    source: { files: Object.keys(files).length, scannedAt: (index && index.scannedAt) || 0, sig: (index && index.sig) || '', stats: (index && index.stats) || null } };
}

/* ───────────── refrescar (hilo aparte, una pasada a la vez) ───────────── */
let running = null; let lastError = ''; let lastRunAt = 0;
function runWorker(known) {
  return new Promise((resolve, reject) => {
    let done = false; const w = new Worker(new URL('./av-resume-worker.js', import.meta.url), { workerData: { root: S.ROOT(), known }, resourceLimits: { maxOldGenerationSizeMb: 384 } });
    const timer = setTimeout(() => { if (!done) { done = true; try { w.terminate(); } catch { /* ya */ } reject(new Error('el recorrido del historial ha tardado demasiado')); } }, 180000); if (timer.unref) timer.unref();
    w.once('message', (m) => { if (done) return; done = true; clearTimeout(timer); if (m && m.ok) resolve(m); else reject(new Error((m && m.error) || 'el hilo del currículum ha fallado')); });
    w.once('error', (e) => { if (done) return; done = true; clearTimeout(timer); reject(e); });
    w.once('exit', (code) => { if (done) return; done = true; clearTimeout(timer); reject(new Error('el hilo del currículum ha salido con código ' + code)); });
  });
}
/** Pasa el hilo por lo que haya cambiado, funde las evidencias en el índice y recompone. Devuelve { resume, stats }. */
export function refresh({ force = false } = {}) {
  if (running) return running;
  if (!available()) return Promise.reject(err('El currículum necesita el historial en disco (servidor u ordenador).', 501, 'no_history'));
  lastRunAt = Date.now();
  running = (async () => {
    const index = force ? emptyIndex() : loadIndex(); const sig = signature();
    const r = await runWorker(index.files);
    for (const [key, v] of Object.entries(r.ev)) { const old = index.ev[key]; if (!old || (v[4] && !old[4]) || (old[4] === v[4])) index.ev[key] = v; }   /* la conversación y el turno de la copia viva ganan */
    index.files = r.files; index.sig = sig; index.scannedAt = Date.now(); index.stats = { ...r.stats, total_evidence: Object.keys(index.ev).length };
    writeJ(INDEX(), index);
    const resume = compose(index, await prefs(), extras()); writeJ(CACHE(), resume); lastError = '';
    return { resume, stats: index.stats };
  })().catch((e) => { lastError = String((e && e.message) || e).slice(0, 200); throw e; }).finally(() => { running = null; });
  return running;
}
/** El currículum: lo que hay en caché al momento; si falta o está viejo, se refresca (esperando solo si se pide o si no hay nada). */
export async function get({ wait = false, minIntervalMs = 20000 } = {}) {
  if (!available()) return { ok: true, available: false, reason: 'no_history', resume: null, refreshing: false };
  let cached = readJ(CACHE(), null);
  /* viejo = no hay, es de otra versión, han pasado horas, o el historial ha cambiado (la firma va en la propia caché: no se relee el índice) */
  const stale = !cached || cached.build !== RESUME_BUILD || (Date.now() - (Date.parse(cached.generatedAt) || 0) > STALE_MS) || ((cached.source && cached.source.sig) || '') !== signature();
  /* no más de una pasada cada `minIntervalMs` (la carta pública usa un intervalo largo: ver la carta no puede poner a trabajar al servidor sin parar) */
  if (stale && (wait || !cached || Date.now() - lastRunAt >= minIntervalMs)) { const p = refresh({}).catch(() => null); if (wait || !cached) { const r = await p; if (r) cached = r.resume; } }
  if (!cached) cached = compose(loadIndex(), await prefs(), extras());
  return { ok: true, available: true, resume: cached, refreshing: !!running, stale: stale && !!running, error: lastError || undefined };
}
/** Tras cambiar las preferencias: recompone con el índice que hay (sin leer el historial). */
export async function recompose() { const index = loadIndex(); const resume = compose(index, await prefs(), extras()); if (S.diskOk()) writeJ(CACHE(), resume); return resume; }
export const busy = () => !!running;
export default { RESUME_BUILD, available, prefs, savePrefs, extras, compose, refresh, get, recompose, busy };

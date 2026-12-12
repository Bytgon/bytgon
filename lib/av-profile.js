// lib/av-profile.js — v220 · AVATAR LAB 2: LA FICHA de identidad del avatar (una sola fuente de verdad)
// =====================================================================================================================
// Hasta la v219 la descripción con la que se pintaba al dragón salía de un archivo que el usuario no tenía a mano
// (memory/memory_agent_personality.json), que el agente reescribía recortándolo a 240 caracteres, y si faltaba se usaba
// «Friendly digital dragon hatchling»; lo que el usuario cambiaba en el panel se guardaba donde ningún generador leía.
// Desde aquí: `memory/avatar/profile.json` es LO ÚNICO que lee el generador, y lo escribe el usuario.
//   read()                         → { profile, exists, imported }   (sin ficha: la importa de lo que había, SIN escribir nada)
//   save(patch, { by, conv })      → aplica campos, con historial. QUIÉN PUEDE QUÉ:
//        · el usuario (by:'user', en el laboratorio) escribe lo que quiera;
//        · lo que el usuario DICE en el chat (by:'chat', lo anota el agente con su frase) se aplica y queda protegido como suyo;
//        · el agente (by:'agent') y lo recogido solo (by:'capture') RELLENAN lo vacío y corrigen lo que escribieron ellos,
//          pero lo que escribió el usuario no lo pisan: queda como PROPUESTA en la bandeja;
//        · con la ficha bloqueada, todo lo que no venga del laboratorio es propuesta.
//   author(profile, field)         → quién escribió por última vez ese campo: 'user' | 'agent' | 'capture' | 'import' | ''
//   propose({ field, value, why, by, conv }) · resolve(id, accept) · undo()
//   isEmpty(profile) · brief(profile)
// Campos: name · kind · description · style · palette[] · traits[] · poses.{base,thinking,sleeping} · age_years ·
//         next.years · next.changes · locked · confirmed
// El texto del usuario NO se recorta ni se «limpia» de palabras: solo se quitan bloques de código y caracteres de control.
// =====================================================================================================================
import crypto from 'node:crypto';
import S from './av-store.js';

export const AV_BUILD = '220.0';
export const PROFILE_PATH = 'memory/avatar/profile.json';
export const PERSONALITY_PATH = 'memory/memory_agent_personality.json';
export const MANIFEST_PATH = 'memory/avatars/manifest.json';
export const POSES = ['base', 'thinking', 'sleeping'];
const TEXT = { name: 80, kind: 80, description: 4000, style: 800, 'poses.base': 600, 'poses.thinking': 600, 'poses.sleeping': 600, 'next.changes': 2000 };
export const FIELDS = [...Object.keys(TEXT), 'palette', 'traits', 'age_years', 'next.years', 'locked', 'confirmed'];
const HISTORY_MAX = 80, PROPOSALS_MAX = 20;
const err = (message, status = 400, code = 'bad') => Object.assign(new Error(message), { status, code });

/** Deja el texto del usuario como lo escribió: fuera bloques de código y caracteres de control; nada más. */
export function tidy(value, max = 4000) {
  return String(value == null ? '' : value).replace(/```[\s\S]*?```/g, ' ').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}
const list = (v, n, each) => (Array.isArray(v) ? v : String(v == null ? '' : v).split(/[,\n;]+/)).map((x) => tidy(x, each)).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, n);
const num = (v, lo, hi, def) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : def; };

export function empty() { return { v: 2, name: '', kind: '', description: '', style: '', palette: [], traits: [], poses: { base: '', thinking: '', sleeping: '' }, age_years: 0, age_estimated: false, next: { years: 10, changes: '' }, locked: false, confirmed: false, proposals: [], history: [], createdAt: null, updatedAt: null }; }
export function normalize(p) {
  const o = empty(); if (!p || typeof p !== 'object') return o;
  for (const k of ['name', 'kind', 'description', 'style']) o[k] = tidy(p[k], TEXT[k]);
  o.palette = list(p.palette, 8, 40); o.traits = list(p.traits, 16, 160);
  for (const s of POSES) o.poses[s] = tidy(p.poses && p.poses[s], 600);
  o.age_years = num(p.age_years, 0, 1000000, 0); o.age_estimated = !!p.age_estimated;
  o.next = { years: num(p.next && p.next.years, 0, 1000, 10), changes: tidy(p.next && p.next.changes, 2000) };
  o.locked = !!p.locked; o.confirmed = !!p.confirmed; o.imported = p.imported ? String(p.imported).slice(0, 60) : undefined; o.imported_by = p.imported && (p.imported_by === 'user' || p.imported_by === 'agent') ? p.imported_by : undefined;
  o.proposals = (Array.isArray(p.proposals) ? p.proposals : []).filter((x) => x && x.id && FIELDS.includes(x.field)).slice(-PROPOSALS_MAX);
  o.history = (Array.isArray(p.history) ? p.history : []).filter((x) => x && x.field).slice(-HISTORY_MAX);
  o.createdAt = p.createdAt || null; o.updatedAt = p.updatedAt || null; return o;
}
export const isEmpty = (p) => !p || !String(p.description || '').trim();
const get = (p, field) => field.split('.').reduce((o, k) => (o == null ? undefined : o[k]), p);
function put(p, field, value) { const ks = field.split('.'); let o = p; for (let i = 0; i < ks.length - 1; i++) { if (!o[ks[i]] || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; } o[ks[ks.length - 1]] = value; }
const SKIP = Symbol('no tocar');
function coerce(field, value) {
  if (field in TEXT) return tidy(value, TEXT[field]);
  if (field === 'palette') return list(value, 8, 40); if (field === 'traits') return list(value, 16, 160);
  if (field === 'age_years' || field === 'next.years') { if (value === '' || value == null || !Number.isFinite(Number(value))) return SKIP; return num(value, 0, field === 'age_years' ? 1000000 : 1000, 0); }   /* un número mal escrito no cambia nada */
  if (field === 'locked' || field === 'confirmed') return value === true || value === 'true' || value === 1;
  throw err('Campo de la ficha desconocido: ' + field);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const flat = (patch, pre = '') => Object.entries(patch || {}).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) && (k === 'poses' || k === 'next') ? flat(v, pre + k + '.') : [[pre + k, v]]));

/** Lo que había antes de que existiera la ficha: se importa (sin escribir) para que el usuario lo confirme o lo corrija. */
async function importOld() {
  const p = empty(); const per = (await S.readJson(PERSONALITY_PATH, null)) || null; const man = (await S.readJson(MANIFEST_PATH, null)) || null;
  let desc = '', from = '';
  let who = '';
  if (man && man.current) { const pj = await S.readJson(`memory/avatars/${man.current}/prompt.json`, null); if (pj && pj.editedBy && typeof pj.summary === 'string' && pj.summary.trim()) { desc = pj.summary; from = 'lo que editaste en el panel'; who = 'user'; } }
  if (!desc && per) { desc = per.avatar_visual_summary || per.summary || per.avatar_prompt || per.visual_prompt || ''; if (desc) { from = 'la descripción que tenía el agente'; who = 'agent'; } }
  p.description = tidy(desc, 4000);
  if (p.description) { p.kind = /drag[oó]n|dragon/i.test(p.description) ? 'dragón' : ''; p.imported = from; p.imported_by = who; }
  const n = man && Array.isArray(man.history) ? man.history.length : 0;
  if (n > 1) { p.age_years = (n - 1) * 10; p.age_estimated = true; }
  return p;
}
export async function read() {
  const raw = await S.readJson(PROFILE_PATH, null);
  if (raw && typeof raw === 'object') return { profile: normalize(raw), exists: true, imported: false };
  return { profile: await importOld(), exists: false, imported: true };
}
async function write(p, by) { const now = new Date().toISOString(); p.updatedAt = now; if (!p.createdAt) p.createdAt = now; p.history = p.history.slice(-HISTORY_MAX); p.proposals = p.proposals.slice(-PROPOSALS_MAX); await S.writeJson(PROFILE_PATH, p, 'avatar: ficha (' + by + ')'); return p; }
const cut = (v) => (typeof v === 'string' && v.length > 4000 ? v.slice(0, 4000) : v);

const NUMERIC = new Set(['age_years', 'next.years']);
/** Quién escribió por última vez un campo: 'user' (también lo dicho en el chat) | 'agent' | 'capture' | 'import' | '' (vacío o sin dueño).
    Un texto sin rastro en el historial se respeta como del usuario; lo importado sin confirmar es de quien lo escribió entonces. */
export function author(p, field) {
  const v = get(p, field); if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  const h = [...(p.history || [])].reverse().find((x) => x.field === field && !x.undone);
  if (h) return h.by === 'chat' || !h.by ? 'user' : h.by;
  if (NUMERIC.has(field)) return '';
  if (p.imported && (field === 'description' || field === 'kind')) return p.confirmed || p.imported_by === 'user' ? 'user' : 'import';
  return 'user';
}
/** Aplica cambios a la ficha. by: 'user' | 'chat' | 'agent' | 'capture' | 'import'. Devuelve { profile, changed:[campos], proposed:[campos] }. */
export async function save(patch, { by = 'user', conv = '', note = '' } = {}) {
  const { profile: p } = await read(); const changed = [], proposed = []; const now = new Date().toISOString();
  for (const [field, raw] of flat(patch)) {
    if (!FIELDS.includes(field)) continue;
    const value = coerce(field, raw); if (value === SKIP) continue; const before = get(p, field);
    /* la edad «estimada» (10 años por evolución de antes) no es un dato del usuario: si él la dice —aunque coincida el número—, pasa a serlo */
    if (field === 'age_years' && p.age_estimated && (by === 'user' || by === 'chat') && same(before, value)) { p.age_estimated = false; changed.push(field); p.history.push({ at: now, by, field, before: null, after: value, ...(note ? { note: String(note).slice(0, 200) } : {}) }); continue; }
    if (same(before, value)) continue;
    if (by !== 'user') {
      if (field === 'locked' || field === 'confirmed') continue;                            /* eso solo se decide en el laboratorio */
      /* bloqueada → todo es propuesta; sin bloquear → lo que escribió el usuario solo lo cambia él (o lo que diga en el chat) */
      if (p.locked || (by !== 'chat' && author(p, field) === 'user')) { addProposal(p, { field, value, why: note, by: by === 'chat' ? 'capture' : by, conv }); proposed.push(field); continue; }
    }
    put(p, field, value); changed.push(field);
    if (field === 'age_years') p.age_estimated = false;
    p.history.push({ at: now, by, field, before: cut(before), after: cut(value), ...(conv ? { conv: String(conv).slice(0, 80) } : {}), ...(note ? { note: String(note).slice(0, 200) } : {}) });
  }
  const mine = by === 'user' || by === 'chat';
  if (mine && changed.length && !('confirmed' in (patch || {})) && changed.some((f) => f === 'description' || f === 'kind')) p.confirmed = true;   /* lo ha escrito (o dicho) él: confirmado */
  if (changed.includes('description')) { delete p.imported; delete p.imported_by; if (!mine) p.confirmed = false; }   /* una descripción nueva del agente vuelve a pedir el «¿es correcto?» */
  if (changed.length || proposed.length || !(await S.readJson(PROFILE_PATH, null))) await write(p, by);
  return { profile: p, changed, proposed };
}
function addProposal(p, { field, value, why = '', by = 'agent', conv = '' }) {
  if (same(get(p, field), value)) return null;
  const dup = p.proposals.find((x) => x.field === field && same(x.value, value)); if (dup) return dup;
  const it = { id: 'pr_' + crypto.randomBytes(5).toString('hex'), at: new Date().toISOString(), by, field, value: cut(value), ...(why ? { why: tidy(why, 300) } : {}), ...(conv ? { conv: String(conv).slice(0, 80) } : {}) };
  p.proposals.push(it); return it;
}
/** Deja una propuesta en la bandeja (el usuario la acepta o la descarta). */
export async function propose({ field, value, why = '', by = 'agent', conv = '' } = {}) {
  if (!FIELDS.includes(field) || field === 'locked' || field === 'confirmed') throw err('Campo no válido para una propuesta: ' + field);
  const v = coerce(field, value); if (v === SKIP) throw err('Valor no válido para ' + field);
  const { profile: p } = await read(); const it = addProposal(p, { field, value: v, why, by, conv });
  if (it) await write(p, by); return { profile: p, proposal: it };
}
/** El usuario acepta (se aplica, con historial) o descarta una propuesta. */
export async function resolve(id, accept) {
  const { profile: p } = await read(); const i = p.proposals.findIndex((x) => x.id === id); if (i < 0) throw err('Esa propuesta ya no está.', 404, 'gone');
  const it = p.proposals[i]; p.proposals.splice(i, 1); const now = new Date().toISOString();
  if (accept) { const before = get(p, it.field); put(p, it.field, coerce(it.field, it.value)); if (it.field === 'age_years') p.age_estimated = false; if (it.field === 'description') { p.confirmed = true; delete p.imported; delete p.imported_by; }
    p.history.push({ at: now, by: 'user', field: it.field, before: cut(before), after: cut(it.value), note: 'propuesta de ' + (it.by === 'capture' ? 'lo dicho en el chat' : (it.by === 'import' ? 'tu cambio de huevo' : 'el agente'))   /* v260 · by:'import' = la ficha del huevo elegido al cambiar de huevo */ }); }
  await write(p, 'user'); return { profile: p, applied: !!accept, field: it.field };
}
/** Deshace el último cambio de la ficha (queda anotado como otro cambio: nada se pierde). */
export async function undo() {
  const { profile: p } = await read(); const last = [...p.history].reverse().find((h) => !h.undone && h.note !== 'deshacer'); if (!last) throw err('No hay nada que deshacer.', 409, 'empty');
  const cur = get(p, last.field); put(p, last.field, coerce(last.field, last.before)); last.undone = true;
  p.history.push({ at: new Date().toISOString(), by: 'user', field: last.field, before: cut(cur), after: cut(last.before), note: 'deshacer' });
  await write(p, 'user'); return { profile: p, field: last.field };
}
/** Tras adoptar una evolución: suma los años y vacía «lo pedido para la próxima». */
export async function evolved({ years = 0, version = '' } = {}) {
  const { profile: p } = await read(); const now = new Date().toISOString(); const y = num(years, 0, 1000, 0);
  if (y) { p.history.push({ at: now, by: 'user', field: 'age_years', before: p.age_years, after: p.age_years + y, note: 'evolución ' + version }); p.age_years += y; }
  if (p.next.changes) { p.history.push({ at: now, by: 'user', field: 'next.changes', before: p.next.changes, after: '', note: 'aplicado en ' + version }); p.next.changes = ''; }
  await write(p, 'user'); return p;
}
/** Resumen corto para la interfaz y para el agente. */
export function brief(p) { const bits = [p.name, p.kind].filter(Boolean).join(' · '); return (bits ? bits + ': ' : '') + (p.description ? (p.description.length > 220 ? p.description.slice(0, 220) + '…' : p.description) : '(sin descripción todavía)'); }
export default { AV_BUILD, PROFILE_PATH, PERSONALITY_PATH, MANIFEST_PATH, POSES, FIELDS, tidy, empty, normalize, isEmpty, author, read, save, propose, resolve, undo, evolved, brief };

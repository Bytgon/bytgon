// lib/in-lang.js — v255 · IDIOMAS (servidor): en qué idioma ve el dueño la interfaz, el idioma de la instalación y la nota del turno
// =====================================================================================================================================
// La interfaz se traduce en el navegador (assets/bytgon-i18n.js); aquí solo se GUARDA y se CONSULTA el idioma:
//   · installLang()   idioma de la instalación: BYTGON_LANG=es|en lo fija; BYTGON_LANG=auto (o nada en una instalación NUEVA) deja
//                     decidir al navegador; una instalación que ya existía antes de la v255 (tenía dueño, conversaciones o Inicio) sigue
//                     en español — quien usaba Bytgon en español no nota ningún cambio aunque su navegador esté en otro idioma. Se
//                     decide UNA vez y se guarda en data/i18n/install.json (para cambiarlo: BYTGON_LANG o borrar ese archivo).
//   · ownerLang()     la preferencia del dueño (data/i18n/owner.json), la que pone el selector «Idioma / Language» con su sesión.
//   · uiLangOf(req)   el idioma de la interfaz de quien hace la petición: la cookie by_ui (la pone la capa cuando la interfaz está en
//                     inglés) o by_lang (su elección); si no hay, la del dueño; si no, la de la instalación; si no, null.
//   · turnNote(lang)  la nota del turno para el agente: en inglés, «contesta en inglés salvo que el usuario escriba en otro idioma o pida
//                     otro»; en español, nada (el agente ya contesta en el idioma en que le hablan; el español queda como hoy).
// Datos: data/i18n/ (del dueño; fuera de git, de las semillas y de las actualizaciones). Nunca se lee el registro de dueños: solo se
// mira si EXISTE alguna huella de uso.
// =====================================================================================================================================
import fs from 'node:fs';
import path from 'node:path';

export const IN_BUILD = '255.0';
export const LANGS = ['es', 'en'];
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const DIR = () => path.join(ROOT(), 'data', 'i18n');
export const valid = (l) => l === 'es' || l === 'en';

function readJson(f) { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j && typeof j === 'object' ? j : null; } catch { return null; } }
function writeJson(f, obj) {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  const tmp = f + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, f);
}

/* ¿Había uso de Bytgon antes de esta versión? Solo EXISTENCIA de archivos (nunca se lee nada privado). */
export function looksLegacy(root = ROOT()) {
  const ex = (p) => { try { return fs.existsSync(path.join(root, p)); } catch { return false; } };
  if (ex('memory/.desktop/claimed.flag') || ex('memory/.desktop/owners.json') || ex('data/panel/prefs.json') || ex('data/agent')) return true;
  try { const h = fs.readdirSync(path.join(root, 'history')); if (h.some((n) => /^conv-/.test(n) || /^\d{4}-\d{2}-\d{2}$/.test(n))) return true; } catch { /* sin historial */ }
  return false;
}

export function installLang() {
  const env = String(process.env.BYTGON_LANG || '').trim().toLowerCase();
  if (valid(env)) return { lang: env, why: 'BYTGON_LANG' };
  if (env === 'auto') return { lang: null, why: 'BYTGON_LANG=auto' };
  const f = path.join(DIR(), 'install.json'); const j = readJson(f);
  if (j && (j.lang === null || valid(j.lang))) return { lang: j.lang, why: String(j.why || 'guardado') };
  const legacy = looksLegacy();
  const rec = { lang: legacy ? 'es' : null, why: legacy ? 'anterior' : 'nueva', at: new Date().toISOString() };
  try { writeJson(f, rec); } catch { /* sin disco: se volverá a decidir en la próxima consulta */ }
  return { lang: rec.lang, why: rec.why };
}

export function ownerLang() { const j = readJson(path.join(DIR(), 'owner.json')); return j && valid(j.lang) ? j.lang : null; }
export function setOwnerLang(l) {
  const lang = String(l || '').toLowerCase();
  if (!valid(lang)) { const e = new Error('idioma no válido (es | en)'); e.status = 400; throw e; }
  writeJson(path.join(DIR(), 'owner.json'), { lang, at: new Date().toISOString() });
  return lang;
}

/* lo que contesta GET /api/i18n: la preferencia del dueño y, si no hay, el idioma de la instalación */
export function serverLang() {
  const inst = installLang(); const own = ownerLang();
  return { lang: own || inst.lang || null, owner: own, install: inst.lang || null, why: own ? 'dueño' : inst.why };
}

export function cookieLang(req) {
  const c = String((req && req.headers && req.headers.cookie) || '');
  const m = /(?:^|;\s*)by_ui=(es|en)(?:;|$)/.exec(c) || /(?:^|;\s*)by_lang=(es|en)(?:;|$)/.exec(c);
  return m ? m[1] : null;
}
export function uiLangOf(req) {
  const c = cookieLang(req); if (c) return c;
  try { return serverLang().lang; } catch { return null; }
}

export const NOTE_EN = 'Interface language: the user is using Bytgon in English. Reply in English unless the user writes to you in another language or asks you to use a different one.';
export function turnNote(lang) { return lang === 'en' ? NOTE_EN : ''; }
export function noteFor(req) { try { return turnNote(uiLangOf(req)); } catch { return ''; } }

export default { IN_BUILD, LANGS, valid, looksLegacy, installLang, ownerLang, setOwnerLang, serverLang, cookieLang, uiLangOf, turnNote, noteFor, NOTE_EN };

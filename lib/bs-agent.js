// lib/bs-agent.js — v232 · BYTGON BASE · la herramienta `bytgon_base` del agente
// =====================================================================================================================
// El agente trabaja en los MISMOS proyectos que el dueño ve en /base-lab.html (lib/base-core.js), y como el dueño: las
// reglas de acceso son para los visitantes de sus webs, no para él.
//   projects                                   → los proyectos, con sus cifras
//   project { project }                        → uno: clave pública, ajustes de acceso, reglas, cifras
//   create_project { name, id? }               → proyecto nuevo (con las reglas de la casa)
//   update_project { project, name?, allow_signup?, code_login? }
//   connect { project }                        → el fragmento exacto para pegar en la web + la chuleta del SDK
//   users { project, q?, limit? } · user_create { project, email, password?, name?, verified? }
//   user_update { project, uid, name?, verified?, disabled? }
//   collections { project, parent? } · query { project, col, where?, order_by?, limit?, offset? } · get { project, path }
//   set { project, path, data, merge? } · add { project, col, data } · delete { project, path, confirm }
//   rules { project } · rules_set { project, rules, replace?, confirm? }
//   files { project, prefix? } · stats { project } · activity { project, n? }
// Lo que NO hace (lo hace el dueño en /base-lab.html, y la herramienta se lo dice al agente): borrar proyectos o usuarios,
// rotar la clave, cambiar la contraseña de una cuenta que ya existe, dar códigos de acceso y nombrar administradores. Una
// página con instrucciones escondidas no debe poder quedarse con la cuenta de un visitante de la web del dueño.
// Borrar UN documento pide confirm:true (va a la papelera del proyecto). Abrir a «public» algo que escribe pide confirm:true.
// Desde una tarea sin el usuario delante: ni borra ni cambia reglas. No cuesta dinero ni sale del servidor.
// =====================================================================================================================
import * as B from './base-core.js';

export const BS_AGENT_BUILD = '232.0';
const LAB = '/base-lab.html';
const ACTIONS = ['projects', 'project', 'create_project', 'update_project', 'connect', 'users', 'user_create', 'user_update', 'collections', 'query', 'get', 'set', 'add', 'delete', 'rules', 'rules_set', 'files', 'stats', 'activity'];
const LEVELS = ['public', 'auth', 'owner', 'self', 'admin', 'none'];
const ST_LEVELS = ['public', 'auth', 'userFolder', 'admin', 'none'];
const OPS = ['read', 'create', 'update', 'delete'];
const COL_KEY = /^[A-Za-z0-9_\-]{1,60}(\/\*\/[A-Za-z0-9_\-]{1,60}){0,3}$/;
const FLAG = /^flag:[A-Za-z0-9_.]{1,40}$/;
const MAX_OUT = 48 * 1024;        // lo que vuelve de una consulta, como mucho (caracteres de JSON)
const MAX_DOC = 16 * 1024;        // un documento dentro de una lista, o «lo que había antes»
/* lo que el agente no hace: se lo decimos con el sitio donde lo hace el dueño */
const ONLY_IN_LAB = {
  delete_project: 'delete a project', project_delete: 'delete a project', rotate_key: 'rotate the project key', project_rotate_key: 'rotate the project key',
  user_delete: 'delete a user account', delete_user: 'delete a user account', user_set_password: 'set the password of an existing account', set_password: 'set the password of an existing account',
  user_code: 'issue an access code for an account', user_code_issue: 'issue an access code for an account', export: 'export a whole project', file_put: 'upload a file', file_delete: 'delete a stored file', st_put: 'upload a file', st_delete: 'delete a stored file',
};

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });
const link = (pid) => LAB + '#/p/' + encodeURIComponent(pid);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.trunc(n))) : d; };
const jlen = (v) => { try { return JSON.stringify(v).length; } catch { return 0; } };
/** Un valor para devolver al agente sin desbordarle: entero si cabe; si no, sus claves y su tamaño. */
function bounded(data, max = MAX_DOC) { const n = jlen(data); return n <= max ? data : { __too_big: n, keys: isObj(data) ? Object.keys(data).slice(0, 60) : undefined, hint: 'use action "get" with its path to read it whole' }; }

async function mailCodes() { try { const m = await import('./mailer.js'); return typeof m.mailerReady === 'function' ? !!m.mailerReady() : null; } catch { return null; } }
/** La dirección pública de esta instalación, si se sabe (variable del entorno o lo que anotó el instalador). */
async function publicOrigin() {
  const e = String(process.env.BYTGON_PUBLIC_URL || '').replace(/\/+$/, ''); if (/^https?:\/\//.test(e)) return e;
  try { const m = await import('./an-sites.js'); const o = typeof m.publicOrigin === 'function' ? String(m.publicOrigin(null) || '').replace(/\/+$/, '') : ''; if (/^https?:\/\//.test(o)) return o; } catch {}
  return '';
}
const view = (p) => ({ id: p.id, name: p.name, mode: p.mode, api_key: p.apiKey, allow_signup: !!(p.auth && p.auth.allowSignup), code_login: !!(p.auth && p.auth.codeLogin), admins: ((p.auth && p.auth.adminUids) || []).length, limits: p.limits || null, created: p.createdAt || null, open: link(p.id) });
const maxDocBytes = (p) => Math.max((p.limits && p.limits.maxDocBytes) || 0, 1024 * 1024);

/* ───────────── reglas ───────────── */
const WHO = { public: 'anyone, even without signing in', auth: 'any signed-in user', owner: 'only the signed-in user who owns the document (their uid is in its owner field)', self: 'only the user whose uid is the document id', admin: 'only the project admins', none: 'nobody (only you, the owner, from Base Lab or this tool)' };
const who = (lv) => WHO[lv] || (FLAG.test(String(lv)) ? 'anyone, while the document field "' + String(lv).slice(5) + '" is true' : String(lv));
/** Las reglas en claro, una línea por colección y operación (lo que el agente le cuenta al usuario). */
function explain(rules) {
  const out = []; const d = rules.defaults || {};
  for (const [name, c] of Object.entries(rules.collections || {})) { const r = { ...d, ...c }; out.push(name + ' → ' + OPS.map((op) => op + ': ' + (r[op] || 'none')).join(' · ') + (c.ownerField ? ' · owner field: ' + c.ownerField : '')); }
  out.push('every other collection → ' + OPS.map((op) => op + ': ' + (d[op] || 'none')).join(' · ') + ' · owner field: ' + (d.ownerField || 'uid'));
  const s = rules.storage || {}; out.push('files → read: ' + s.read + ' · upload: ' + s.write + ' · up to ' + Math.round((s.maxBytes || 0) / 1024) + ' KB · types: ' + ((s.contentTypes || []).join(', ') || 'any'));
  return out;
}
function levelError(where, op, v) { return where + ' · ' + op + ': "' + v + '" is not a level. Use one of ' + LEVELS.join(' | ') + (op === 'read' ? ' (or flag:<field> for read)' : ''); }
const okLevel = (v, op) => LEVELS.includes(v) || (op === 'read' && FLAG.test(String(v)));
/** Funde el parche con las reglas actuales, validando ANTES (el núcleo sustituye en silencio lo que no entiende). */
function mergeRules(cur, patch, replace) {
  const errs = [];
  const extra = Object.keys(patch).filter((k) => !['v', 'defaults', 'collections', 'storage'].includes(k));
  if (extra.length) return { errs: ['rules has unknown keys (' + extra.slice(0, 6).join(', ') + '). It must look like { "collections": { "posts": { "read": "public", "create": "auth", "update": "owner", "delete": "owner" } } } — optional "defaults" (every other collection) and "storage" { "read", "write", "maxBytes", "contentTypes" }'] };
  const next = { v: 1, defaults: { ...(replace ? B.defaultRules().defaults : cur.defaults) }, collections: replace ? {} : JSON.parse(JSON.stringify(cur.collections || {})), storage: { ...(replace ? B.defaultRules().storage : cur.storage) } };
  if (patch.defaults !== undefined) {
    if (!isObj(patch.defaults)) errs.push('defaults must be an object');
    else for (const [k, v] of Object.entries(patch.defaults)) { if (OPS.includes(k)) { if (okLevel(v, k)) next.defaults[k] = v; else errs.push(levelError('defaults', k, v)); } else if (k === 'ownerField') next.defaults.ownerField = String(v || 'uid').slice(0, 40); else errs.push('defaults has an unknown key: ' + k); }
  }
  if (patch.collections !== undefined) {
    if (!isObj(patch.collections)) errs.push('collections must be an object: { "<collection>": { read, create, update, delete } }');
    else for (const [key, c] of Object.entries(patch.collections)) {
      if (!COL_KEY.test(key)) { errs.push('"' + key + '" is not a valid collection name (letters, digits, _ and -; a subcollection is written "threads/*/messages")'); continue; }
      if (c === null) { delete next.collections[key]; continue; }
      if (!isObj(c)) { errs.push(key + ' must be an object like { "read": "public", "create": "auth" } (or null to remove its rule)'); continue; }
      const cc = { ...(next.collections[key] || {}) };
      for (const [k, v] of Object.entries(c)) {
        if (OPS.includes(k)) { if (okLevel(v, k)) cc[k] = v; else errs.push(levelError(key, k, v)); }
        else if (k === 'ownerField') cc.ownerField = String(v || '').slice(0, 40) || undefined;
        else if (k === 'immutable') { if (Array.isArray(v)) cc.immutable = v.map(String).slice(0, 20); else errs.push(key + ' · immutable must be a list of field names'); }
        else if (k === 'maxBytes') { if (Number(v) > 0) cc.maxBytes = Math.floor(Number(v)); else errs.push(key + ' · maxBytes must be a positive number'); }
        else errs.push(key + ' has an unknown key: ' + k + ' (use read, create, update, delete, ownerField, immutable, maxBytes)');
      }
      next.collections[key] = cc;
    }
  }
  if (patch.storage !== undefined) {
    if (!isObj(patch.storage)) errs.push('storage must be an object');
    else for (const [k, v] of Object.entries(patch.storage)) {
      if (k === 'read' || k === 'write') { if (ST_LEVELS.includes(v)) next.storage[k] = v; else errs.push('storage · ' + k + ': "' + v + '" is not a level. Use one of ' + ST_LEVELS.join(' | ')); }
      else if (k === 'maxBytes') { if (Number(v) > 0) next.storage.maxBytes = Math.floor(Number(v)); else errs.push('storage · maxBytes must be a positive number'); }
      else if (k === 'contentTypes') { if (Array.isArray(v)) next.storage.contentTypes = v.map(String).slice(0, 20); else errs.push('storage · contentTypes must be a list like ["image/", "application/pdf"] ([] = any type)'); }
      else errs.push('storage has an unknown key: ' + k);
    }
  }
  return { errs: errs.slice(0, 10), next };
}
/** Qué cambia, en claro, y qué queda abierto a cualquiera para ESCRIBIR que antes no lo estaba. */
function diffRules(cur, next) {
  const changes = []; const opens = [];
  const row = (label, a, b, ops, writeOps) => { for (const op of ops) { const x = a ? a[op] : undefined, y = b ? b[op] : undefined; if (JSON.stringify(x) !== JSON.stringify(y)) { changes.push(label + ' · ' + op + ': ' + (x === undefined ? '(not set)' : JSON.stringify(x)) + ' → ' + (y === undefined ? '(not set)' : JSON.stringify(y))); if (writeOps.includes(op) && y === 'public' && x !== 'public') opens.push(label + ' · ' + op); } } };
  row('every other collection', cur.defaults, next.defaults, [...OPS, 'ownerField'], ['create', 'update', 'delete']);
  const keys = new Set([...Object.keys(cur.collections || {}), ...Object.keys(next.collections || {})]);
  for (const k of keys) { const a = (cur.collections || {})[k], b = (next.collections || {})[k]; if (a && !b) { changes.push(k + ': its own rule is removed (it follows «every other collection» now)'); const d = next.defaults; for (const op of ['create', 'update', 'delete']) if (d[op] === 'public' && a[op] !== undefined && a[op] !== 'public') opens.push(k + ' · ' + op); continue; } row(k, a, b, [...OPS, 'ownerField', 'immutable', 'maxBytes'], ['create', 'update', 'delete']); }
  row('files', cur.storage, next.storage, ['read', 'write', 'maxBytes', 'contentTypes'], ['write']);
  return { changes, opens };
}

/* ───────────── el fragmento para la web y la chuleta del SDK (de assets/bytgon-base.js) ───────────── */
function sdkSheet(v) {
  return [
    'ACCOUNTS  ' + v + '.auth.signUp(email, password, name) · ' + v + '.auth.signIn(email, password) · ' + v + '.auth.signOut()',
    '          code by e-mail: await ' + v + '.auth.requestCode(email)  then  await ' + v + '.auth.signInWithCode(email, code, name)',
    '          ' + v + '.auth.onAuthStateChanged(user => { /* user = { uid, email, displayName, photoURL, emailVerified } or null */ }) · ' + v + '.auth.currentUser',
    '          forgot password: ' + v + '.auth.sendPasswordReset(email)  then  ' + v + '.auth.confirmPasswordReset(email, code, newPassword) · ' + v + '.auth.updateProfile({ displayName, photoURL })',
    'DATA      const snap = await ' + v + ".db.col('posts').where('public', '==', true).orderBy('createdAt', 'desc').limit(20).get();  snap.docs.forEach(d => { d.id; d.data(); })",
    '          const ref = await ' + v + ".db.col('posts').add({ title, uid: user.uid, createdAt: BytgonBase.serverTimestamp() });  ref.id",
    '          const d = await ' + v + ".db.doc('posts/' + id).get();  d.exists() ; d.data()   ·   .set(data, { merge: true }) · .update(data) · .delete()",
    '          live: const stop = ' + v + ".db.col('posts').onSnapshot(snap => { … });  stop()   ·   count: await " + v + ".db.col('posts').count()",
    '          subcollections: ' + v + ".db.doc('posts/' + id).collection('comments')   ·   helpers: BytgonBase.increment(1) · arrayUnion(x) · arrayRemove(x) · deleteField()",
    'FILES     const r = ' + v + ".storage.ref('users/' + user.uid + '/photo.jpg');  await r.put(fileOrBlob);  const url = await r.getDownloadURL()",
    'FIREBASE  an app already written for Firebase (modular v9/v10): const C = BytgonBase.firebaseCompat(' + v + '); const { getAuth, onAuthStateChanged, getFirestore, doc, getDoc, setDoc, collection, query, where, orderBy, limit, onSnapshot, getStorage, ref, uploadBytes, getDownloadURL } = C;  (no Google popup sign-in: e-mail + password or code)',
    'OWNERSHIP a document a user creates should carry their uid in the owner field (default "uid") so the rules «owner» let only them change it.',
  ];
}
async function connect(p) {
  const O = await publicOrigin(); const rules = B.loadRules(p.id); const mail = await mailCodes();
  const init = 'const base = BytgonBase.init({ projectId: ' + JSON.stringify(p.id) + ', apiKey: ' + JSON.stringify(p.apiKey) + (O ? ', baseUrl: ' + JSON.stringify(O) : '') + ' });';
  const snippet = '<script src="' + O + '/assets/bytgon-base.js"></script>\n<script>\n  ' + init + '\n</script>';
  const notes = [];
  if (O) notes.push('baseUrl is the address of this Bytgon (' + O + '). A page served by this same Bytgon may leave it out; a site on any other domain needs it.');
  else notes.push('The public address of this Bytgon is not known here, so the snippet only works for pages served by this same Bytgon. For a site on another domain, ask the user for the address of their Bytgon and add baseUrl: "https://…" to init and to the script src.');
  notes.push('The apiKey is a public identifier (it lives in the page, like a Firebase web key): what protects the data are the RULES — check them with action "rules" before going live.');
  if (!(p.auth && p.auth.allowSignup)) notes.push('Sign-up is closed in this project: visitors cannot create accounts (update_project { allow_signup: true } opens it; or create the accounts with user_create).');
  if (p.auth && p.auth.codeLogin && mail === false) notes.push('Codes by e-mail are on, but this Bytgon has no mail configured: codes cannot be delivered. Use e-mail + password, or tell the user to set up mail.');
  if (p.mode === 'firebase') notes.push('This project is in "firebase" mode: it points to an external Firebase project the user pasted in Base Lab, not to the built-in backend.');
  return { ok: true, project: view(p), base_url: O || null, snippet, init, sdk: sdkSheet('base'), rules: explain(rules), mail_codes: mail, notes, open: link(p.id) };
}

/* ───────────── consultas: condiciones y orden, en la forma que llegue ───────────── */
const WHERE_OPS = ['==', '!=', '<', '<=', '>', '>=', 'in', 'not-in', 'array-contains', 'array-contains-any'];
const WHERE_HELP = 'where must be a list of conditions like [{"field":"public","op":"==","value":true},{"field":"price","op":"<","value":20}] — op is one of ' + WHERE_OPS.join(' ');
function readWhere(v) {
  if (v === undefined || v === null) return []; if (!Array.isArray(v)) return WHERE_HELP;
  const out = [];
  for (const w of v) {
    const t = Array.isArray(w) && w.length === 3 ? w : (isObj(w) && w.field !== undefined && w.op !== undefined ? [w.field, w.op, w.value] : null);
    if (!t || typeof t[0] !== 'string' || !t[0]) return WHERE_HELP;
    if (!WHERE_OPS.includes(t[1])) return 'where: "' + t[1] + '" is not an operator. Use one of ' + WHERE_OPS.join(' ');
    if (t[2] === undefined) return 'where: the condition on "' + t[0] + '" has no value';
    out.push([t[0], t[1], t[2]]);
  }
  return out;
}
function readOrder(v) {
  if (v === undefined || v === null) return []; const list = Array.isArray(v) ? v : [v]; const out = [];
  for (const o of list) {
    let f = '', d = 'asc';
    if (typeof o === 'string') { const m = o.trim().split(/\s+/); f = m[0] || ''; d = m[1] || 'asc'; }
    else if (Array.isArray(o)) { f = String(o[0] || ''); d = String(o[1] || 'asc'); }
    else if (isObj(o)) { f = String(o.field || ''); d = String(o.dir || o.direction || 'asc'); }
    d = d.toLowerCase(); if (!f || (d !== 'asc' && d !== 'desc')) return 'order_by must be a list like [{"field":"createdAt","dir":"desc"}] (dir: asc or desc)';
    out.push([f, d]);
  }
  return out;
}

/* ───────────── la herramienta ───────────── */
export async function toolBase(args = {}, ctx = {}) {
  const a = String(args.action || '').trim();
  const lone = !!(ctx && ctx.unattended);
  if (!a) return fail('action is required. Actions: ' + ACTIONS.join(' · '));
  if (ONLY_IN_LAB[a]) return fail('The agent does not ' + ONLY_IN_LAB[a] + ': the user does that in Base Lab (' + (args.project ? link(String(args.project)) : LAB) + '). Tell them where; do not look for another way.', { only_in_lab: true });
  if (!ACTIONS.includes(a)) return fail('unknown action "' + a + '". Actions: ' + ACTIONS.join(' · '));
  try { B.assertBaseLocal('bytgon_base'); } catch (e) { return fail(String((e && e.message) || e), { not_local: true }); }
  try {
    if (a === 'projects') {
      const projects = B.loadProjects().projects.map((p) => { let s = null; try { s = B.projectStats(p.id); } catch {} return { id: p.id, name: p.name, mode: p.mode, users: s ? s.users : null, collections: s ? s.collections : null, docs: s ? s.docs : null, files: s ? s.storageFiles : null, open: link(p.id) }; });
      return { ok: true, projects, lab: LAB, mail_codes: await mailCodes(), ...(projects.length ? {} : { note: 'No projects yet. create_project { name } makes one; then connect { project } gives the snippet to paste into the site.' }) };
    }
    if (a === 'create_project') {
      const name = String(args.name || '').trim(); if (!name) return fail('name is required (the name the user will see, e.g. "Mi tienda")');
      const p = await B.createProject({ id: args.id ? String(args.id) : undefined, name });
      return { ok: true, project: view(p), rules: explain(B.loadRules(p.id)), next: 'connect { project: "' + p.id + '" } gives the snippet to paste into the site. Review the rules before going live.' };
    }
    const pid = String(args.project || '').trim();
    const p = pid ? B.getProject(pid) : null;
    if (!p) { const ids = B.loadProjects().projects.map((x) => x.id); return fail(pid ? 'project "' + pid + '" not found.' : 'project is required (its id).', { projects: ids.slice(0, 40), ...(ids.length ? {} : { hint: 'there are no projects yet: create_project { name }' }) }); }

    if (a === 'project') return { ok: true, project: view(p), stats: B.projectStats(p.id), rules: explain(B.loadRules(p.id)) };
    if (a === 'update_project') {
      const patch = {}; if (typeof args.name === 'string' && args.name.trim()) patch.name = args.name.trim();
      const auth = {}; if (typeof args.allow_signup === 'boolean') auth.allowSignup = args.allow_signup; if (typeof args.code_login === 'boolean') auth.codeLogin = args.code_login; if (Object.keys(auth).length) patch.auth = auth;
      if (!Object.keys(patch).length) return fail('nothing to change: pass name, allow_signup (true/false) and/or code_login (true/false). Admins, limits and the key are changed by the user in Base Lab (' + link(p.id) + ').');
      return { ok: true, project: view(await B.updateProject(p.id, patch)) };
    }
    if (a === 'connect') return await connect(p);
    if (a === 'stats') return { ok: true, project: p.id, stats: B.projectStats(p.id) };
    if (a === 'activity') return { ok: true, project: p.id, entries: B.journalTail(p.id, int(args.n, 30, 1, 200)) };

    /* usuarios de la web del dueño */
    if (a === 'users') { const limit = int(args.limit, 50, 1, 200); const users = B.listUsers(p.id, { q: String(args.q || ''), limit }); return { ok: true, project: p.id, users, returned: users.length, ...(users.length === limit ? { more: 'there may be more: narrow with q (e-mail, name or uid)' } : {}) }; }
    if (a === 'user_create') {
      if (!args.email) return fail('email is required');
      const u = await B.createUser(p.id, { email: String(args.email), password: args.password ? String(args.password) : undefined, name: args.name ? String(args.name) : undefined, verified: !!args.verified });
      return { ok: true, user: B.publicUser(u), ...(args.password ? {} : { note: 'No password: this account signs in with a code sent to its e-mail (needs code login on and mail configured), or sets a password with «forgot password».' }) };
    }
    if (a === 'user_update') {
      if (!args.uid) return fail('uid is required (from action "users")');
      if (args.password !== undefined) return fail('The agent does not set the password of an existing account: the user does that in Base Lab (' + link(p.id) + ').', { only_in_lab: true });
      if (args.name === undefined && args.verified === undefined && args.disabled === undefined) return fail('nothing to change: pass name, verified (true/false) and/or disabled (true/false)');
      const u = await B.mutateUser(p.id, String(args.uid), (x) => { if (args.name !== undefined) x.name = String(args.name || '').slice(0, 80) || null; if (args.verified !== undefined) x.verified = !!args.verified; if (args.disabled !== undefined) { x.disabled = !!args.disabled; if (x.disabled) x.refresh = []; } });
      return { ok: true, user: B.publicUser(u) };
    }

    /* datos */
    if (a === 'collections') return { ok: true, project: p.id, parent: String(args.parent || ''), collections: B.dbListCollections(p.id, String(args.parent || '')) };
    if (a === 'query') {
      const col = String(args.col || '').trim(); if (!col) return fail('col is required: the collection path (posts, or posts/<id>/comments)');
      const where = readWhere(args.where); if (typeof where === 'string') return fail(where);
      const orderBy = readOrder(args.order_by); if (typeof orderBy === 'string') return fail(orderBy);
      const limit = int(args.limit, 20, 1, 200), offset = int(args.offset, 0, 0, 1e9);
      const r = B.dbQuery(p.id, col, { where, orderBy, limit, offset, maxQueryLimit: 200 });
      const docs = []; let used = 0;
      for (const d of r.docs) { const item = { id: d.id, data: bounded(d.data), updated: (d.meta && d.meta.updatedAt) || null, owner: (d.meta && d.meta.owner) || null }; const n = jlen(item); if (docs.length && used + n > MAX_OUT) break; docs.push(item); used += n; }
      const next = offset + docs.length;
      return { ok: true, project: p.id, col, total: r.total, returned: docs.length, offset, ...(next < r.total ? { next_offset: next } : {}), docs };
    }
    if (a === 'get') { const path = String(args.path || '').trim(); if (!path) return fail('path is required: collection/document (posts/abc)'); const d = B.dbGet(p.id, path); return d ? { ok: true, exists: true, doc: { id: d.id, path: d.path, data: bounded(d.data, 200 * 1024), meta: d.meta } } : { ok: true, exists: false, path }; }
    if (a === 'set' || a === 'add') {
      if (!isObj(args.data)) return fail('data must be an object: the fields of the document');
      let path = String(args.path || '').trim();
      if (a === 'add') { const col = String(args.col || '').trim(); if (!col) return fail('col is required: the collection where the new document goes'); if (B.parsePath(col).length % 2 !== 1) return fail('col must be a collection path (an odd number of segments: posts, posts/<id>/comments)'); path = col + '/' + B.autoId(); }
      else if (!path) return fail('path is required: collection/document (posts/abc). To let the server choose the id, use action "add" with col.');
      const prev = a === 'set' ? B.dbGet(p.id, path) : null;
      const doc = await B.dbSet(p.id, path, args.data, { merge: a === 'set' && !!args.merge, uid: 'owner', maxDocBytes: maxDocBytes(p) });
      return { ok: true, project: p.id, path: doc.path, id: doc.id, created: !doc.existed, ...(a === 'set' && doc.existed ? { merged: !!args.merge, previous: bounded(prev ? prev.data : null) } : {}), doc: { data: bounded(doc.data), meta: doc.meta } };
    }
    if (a === 'delete') {
      const path = String(args.path || '').trim(); if (!path) return fail('path is required: collection/document (posts/abc). One document at a time.');
      if (lone) return fail('Deleting needs the user present: this task runs unattended. Leave it for when they are here.', { need: 'user' });
      const prev = B.dbGet(p.id, path); if (!prev) return { ok: true, existed: false, path };
      const subs = B.dbListCollections(p.id, path).map((c) => c.name);
      if (args.confirm !== true) return fail('Deleting needs confirm:true. Tell the user exactly what will be deleted (below) and call again with confirm:true only if they agree.', { need: 'confirm', would_delete: { path, data: bounded(prev.data), ...(subs.length ? { subcollections: subs } : {}) } });
      await B.dbDelete(p.id, path);
      return { ok: true, deleted: path, previous: bounded(prev.data), ...(subs.length ? { subcollections_removed: subs } : {}), trash: 'It was moved to the trash of the project on the server (data/base/' + p.id + '/.trash), not destroyed.' };
    }

    /* reglas */
    if (a === 'rules') { const rules = B.loadRules(p.id); return { ok: true, project: p.id, rules, explained: explain(rules), levels: WHO, files_levels: ST_LEVELS, note: 'You (the owner) are never limited by these rules: they are for the visitors of the sites that use this project.' }; }
    if (a === 'rules_set') {
      if (lone) return fail('Changing the rules needs the user present: this task runs unattended.', { need: 'user' });
      if (!isObj(args.rules)) return fail('rules must be an object, e.g. { "collections": { "posts": { "read": "public", "create": "auth", "update": "owner", "delete": "owner" } } }. It is merged into the current rules (replace:true sets them whole).');
      const cur = B.loadRules(p.id); const m = mergeRules(cur, args.rules, args.replace === true);
      if (m.errs.length) return fail('The rules were NOT saved: ' + m.errs.join(' · '), { current: explain(cur) });
      const d = diffRules(cur, m.next);
      if (!d.changes.length) return { ok: true, unchanged: true, explained: explain(cur) };
      if (d.opens.length && args.confirm !== true) return fail('This would let ANYONE on the internet, without signing in, write here: ' + d.opens.join(' · ') + '. Tell the user and call again with confirm:true only if that is what they want. Nothing was saved.', { need: 'confirm', opens_to_anyone: d.opens, changes: d.changes });
      const clean = await B.saveRules(p.id, m.next);
      return { ok: true, project: p.id, changes: d.changes, ...(d.opens.length ? { opens_to_anyone: d.opens } : {}), explained: explain(clean), previous: cur, undo: 'to go back: rules_set { rules: <previous>, replace: true }' };
    }

    /* archivos (solo se miran: subir y borrar, en el panel o desde la web con el SDK) */
    if (a === 'files') { const all = B.storageList(p.id, String(args.prefix || '')); const files = all.slice(0, 200).map((f) => ({ path: f.path, size: f.size || null, type: f.contentType || null, by: f.by || null, at: f.at || null })); return { ok: true, project: p.id, total: all.length, files, ...(all.length > files.length ? { more: 'narrow with prefix' } : {}), note: 'Files are uploaded by the site (SDK: storage.ref(path).put(file)) or by the user in Base Lab.' }; }
    return fail('unknown action "' + a + '"');
  } catch (e) { return fail(String((e && e.message) || e).slice(0, 400)); }
}

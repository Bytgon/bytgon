// lib/pc2-core.js — CONTROL 2 · LA POLÍTICA (pura: sin disco, sin red y sin reloj propio)
// =====================================================================================================================
// Todo lo que DECIDE el servidor antes de que una acción llegue a un dispositivo (un PC, un navegador, un teléfono):
//   · VOCABULARIO: los nombres y argumentos de las acciones (los del Puente v224, a propósito) y sus alias.
//   · RIESGO: mirar (0) · moverse (1) · cambiar (2) · crítico (3) → dejar pasar, pedir un sí a una persona, o negar.
//   · NO REPETIR: la misma acción con la pantalla igual, a la tercera, no se ejecuta.
//   · RITMO y PRESUPUESTO: pausa mínima entre acciones, asentamiento antes de mirar, tope de acciones y de tiempo.
//   · COORDENADAS: el modelo elige puntos sobre la IMAGEN que vio; aquí se convierten a píxeles reales de la pantalla.
// Nada de aquí toca el dispositivo: lo usan lib/pc2-task.js (la sesión de tarea) y los bancos, tal cual.
// Los criterios (ritmo 250/700 ms, límite 3, «misma pantalla» < 2,5) son los de assets/pc-task.js (v224), llevados al servidor.
// =====================================================================================================================

export const PC2_BUILD = '287.0';
export const CONTRACT = 1;

/* ───────────────────────────── vocabulario ───────────────────────────── */
const N = 'n', S = 's', B = 'b', O = 'o';
/** lvl = nivel de riesgo de partida · sees = devuelve lo que hay en pantalla · changes = puede cambiar la pantalla (antes de mirar
 *  otra vez hay que dejar que se asiente) · pts = parejas de argumentos que son un punto · nav = repetirla es lo normal ·
 *  local = la resuelve el servidor, no llega al dispositivo. */
export const SPEC = {
  screenshot:   { lvl: 0, sees: true, args: { target_screen: S, region: O } },   /* region {x,y,w,h} en píxeles REALES: solo esa zona, a todo detalle (cap screen_region) */
  ui_tree:      { lvl: 0, sees: true, args: { max: N, scope: S } },
  el_read:      { lvl: 0, args: { ref: S, snap: S }, need: ['ref'] },
  list_apps:    { lvl: 0, args: {} },
  release_all:  { lvl: 0, args: {} },
  wait:         { lvl: 0, local: true, args: { ms: N }, need: ['ms'] },
  mouse_move:   { lvl: 1, pts: [['x', 'y']], args: { x: N, y: N }, need: ['x', 'y'] },
  mouse_scroll: { lvl: 1, changes: true, nav: true, pts: [['x', 'y']], args: { x: N, y: N, dx: N, dy: N } },
  click:        { lvl: 1, changes: true, pts: [['x', 'y']], args: { x: N, y: N, button: S, double: B }, need: ['x', 'y'] },
  long_press:   { lvl: 1, changes: true, pts: [['x', 'y']], args: { x: N, y: N, ms: N }, need: ['x', 'y'] },
  mouse_drag:   { lvl: 1, changes: true, pts: [['from_x', 'from_y'], ['to_x', 'to_y']], args: { from_x: N, from_y: N, to_x: N, to_y: N, duration_ms: N, points: O, button: S }, need: ['from_x', 'from_y', 'to_x', 'to_y'] },
  mouse_down:   { lvl: 1, changes: true, pts: [['x', 'y']], args: { x: N, y: N, button: S } },
  mouse_up:     { lvl: 1, changes: true, pts: [['x', 'y']], args: { x: N, y: N, button: S } },
  type:         { lvl: 1, changes: true, args: { text: S }, need: ['text'] },
  key:          { lvl: 1, changes: true, args: { keys: S }, need: ['keys'] },
  key_down:     { lvl: 1, changes: true, args: { key: S }, need: ['key'] },
  key_up:       { lvl: 1, changes: true, args: { key: S }, need: ['key'] },
  open_app:     { lvl: 1, changes: true, args: { app: S, args: S }, need: ['app'] },
  open_url:     { lvl: 1, changes: true, args: { url: S }, need: ['url'] },
  window:       { lvl: 1, changes: true, args: { op: S, title: S, pid: N }, need: ['op'] },
  clipboard:    { lvl: 0, args: { op: S, text: S } },
  close_app:    { lvl: 2, changes: true, args: { name: S, pid: N } },
  exec:         { lvl: 2, changes: true, args: { command: S, cwd: S, timeout_ms: N }, need: ['command'] },
  fs:           { lvl: 0, args: { op: S, path: S, to: S, content: S, encoding: S, append: B, recursive: B, start_line: N, end_line: N }, need: ['op', 'path'] },
  el_click:     { lvl: 1, changes: true, args: { ref: S, snap: S }, need: ['ref'] },
  el_type:      { lvl: 1, changes: true, args: { ref: S, snap: S, text: S, clear: B, submit: B }, need: ['ref', 'text'] },
  el_select:    { lvl: 1, changes: true, args: { ref: S, snap: S, value: S }, need: ['ref'] },
  el_focus:     { lvl: 1, changes: true, args: { ref: S, snap: S }, need: ['ref'] },   /* poner el foco en un elemento sin pulsarlo (para seguir con el teclado) */
  screens:      { lvl: 0, args: {} },                                                  /* las pantallas del equipo (varios monitores): solo leer */
};
const ALIAS = { tap: 'click', touch: 'click', swipe: 'mouse_drag', drag: 'mouse_drag', scroll: 'mouse_scroll', move: 'mouse_move', run: 'exec', shell: 'exec',
  press: 'key', look: 'screenshot', capture: 'screenshot', tree: 'ui_tree', elements: 'ui_tree', open: 'open_app', apps: 'list_apps', write: 'type' };
/* Claves de un paso que NO son argumentos de la acción: action, args (el contenedor, si el modelo los anida), intent, why, again,
   secret y confirmed_by_user. La acción se llama SIEMPRE `action` (nunca `name`: close_app tiene un argumento con ese nombre). */
/** Lo que el modelo puede declarar que pretende. Solo SUBE el riesgo (salvo `search`/`navigate`/`newline`, que explican un Enter). */
export const INTENTS = ['look', 'navigate', 'search', 'newline', 'fill', 'select', 'open', 'submit', 'send', 'login', 'pay', 'delete', 'publish', 'install', 'other'];
const MAX = { text: 8000, keys: 60, key: 40, app: 400, args: 400, url: 2000, command: 4000, cwd: 1000, path: 1000, to: 1000, content: 2 * 1024 * 1024, ref: 80, snap: 80, title: 200, op: 20, button: 10, value: 2000, name: 120, encoding: 10, scope: 20, target_screen: 40 };
const WINDOW_OPS = ['focus', 'minimize', 'maximize', 'restore', 'close'];
const FS_OPS = ['list', 'read', 'stat', 'write', 'mkdir', 'move', 'delete'];
const CLIP_OPS = ['read', 'write'];

export const canon = (name) => { const n = String(name || '').trim().toLowerCase().replace(/^sys_/, ''); return SPEC[n] ? n : (ALIAS[n] && SPEC[ALIAS[n]] ? ALIAS[n] : ''); };
const bad = (error) => ({ ok: false, code: 'bad_args', error });
const fold = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const cut = (t, n) => { t = String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };

/** Una dirección web que se puede pasar a un sistema sin que nada de ella se interprete como orden. `null` si no es http(s).
 *  (El Puente v224 mete la dirección entre comillas dobles en una línea de consola: `$(…)` o un acento grave se ejecutarían.) */
export function safeUrl(url) {
  let u; try { u = new URL(String(url || '').trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const enc = { ' ': '%20', '"': '%22', "'": '%27', '`': '%60', '$': '%24', '\\': '%5C', '|': '%7C', '<': '%3C', '>': '%3E', ';': '%3B', '(': '%28', ')': '%29', '^': '%5E', '\n': '', '\r': '', '\t': '' };
  const href = u.href.replace(/[ "'`$\\|<>;()^\n\r\t]/g, (c) => enc[c]);
  return href.length <= MAX.url ? href : null;
}

/**
 * El paso tal como lo escribe el modelo → { ok, step:{ name, args, intent, why, again, secret } } o { ok:false, code, error }.
 * Solo pasan los argumentos que esa acción conoce, con su tipo; lo demás se descarta. Los textos del error van en inglés
 * porque los lee el modelo.
 */
export function normalizeStep(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('each step must be an object like {"action":"click","x":120,"y":80}');
  const asked = String(raw.action || '').trim();
  const name = canon(asked);
  if (!name) return { ok: false, code: 'unknown_action', error: `unknown action "${cut(asked, 40)}". Actions: ${Object.keys(SPEC).join(', ')}` };
  const spec = SPEC[name]; const src = raw.args && typeof raw.args === 'object' && !Array.isArray(raw.args) ? raw.args : raw;
  const args = {};
  for (const k of Object.keys(spec.args)) {
    let v = k === 'args' && src === raw ? raw.app_args : src[k];           /* open_app.args: en un paso plano se llama app_args (args es el contenedor) */
    if (v === undefined && k === 'duration_ms' && src.ms !== undefined) v = src.ms;   /* comodidad: ms = duration_ms en un arrastre */
    if (v === undefined || v === null) continue;
    const t = spec.args[k];
    if (t === N) { const n = Number(v); if (!Number.isFinite(n)) return bad(`${name}.${k} must be a number`); args[k] = n; }
    else if (t === B) args[k] = v === true || v === 'true' || v === 1;
    else if (t === S) { const s = String(v); if (s.length > (MAX[k] || 400)) return bad(`${name}.${k} is too long (max ${MAX[k] || 400} characters)`); args[k] = s; }
    else if (t === O) {
      if (k === 'region') { const r = { x: Number(v && v.x), y: Number(v && v.y), w: Number(v && v.w), h: Number(v && v.h) }; if (![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.w < 1 || r.h < 1) return bad('screenshot.region must be {x,y,w,h} in real pixels'); args.region = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }; }
      else if (k === 'points') { if (!Array.isArray(v) || v.length > 200) return bad('mouse_drag.points must be an array of up to 200 {x,y}'); const pts = []; for (const p of v) { const x = Number(p && p.x), y = Number(p && p.y); if (!Number.isFinite(x) || !Number.isFinite(y)) return bad('mouse_drag.points: every point needs numeric x and y'); pts.push({ x, y }); } args.points = pts; }
    }
  }
  for (const k of (spec.need || [])) if (args[k] === undefined || (args[k] === '' && !(name === 'el_type' && k === 'text'))) return bad(`${name} needs "${k}"`);   /* el_type con texto vacío = vaciar el campo */
  /* reglas por acción (lo que un tipo no dice) */
  if (name === 'wait') args.ms = Math.max(0, Math.min(10000, Math.round(args.ms)));
  if (name === 'long_press') args.ms = Math.max(200, Math.min(5000, Math.round(args.ms || 700)));
  if (name === 'click' || name === 'mouse_down' || name === 'mouse_up' || name === 'mouse_drag') { if (args.button !== undefined) { args.button = String(args.button).toLowerCase(); if (!['left', 'right', 'middle'].includes(args.button)) return bad(`${name}.button must be left, right or middle`); } }
  if (name === 'mouse_scroll') { if (!args.dx && !args.dy) return bad('mouse_scroll needs dy (positive = down) and/or dx, in wheel notches'); args.dx = Math.max(-100, Math.min(100, Math.round(args.dx || 0))); args.dy = Math.max(-100, Math.min(100, Math.round(args.dy || 0))); if ((args.x === undefined) !== (args.y === undefined)) return bad('mouse_scroll: give both x and y, or neither'); }
  if (name === 'mouse_down' || name === 'mouse_up') { if ((args.x === undefined) !== (args.y === undefined)) return bad(`${name}: give both x and y, or neither`); }
  if (name === 'mouse_drag' && args.duration_ms !== undefined) args.duration_ms = Math.max(0, Math.min(20000, Math.round(args.duration_ms)));
  if (name === 'key') { if (!/^[\x21-\x7e]{1,60}$/.test(args.keys) || /["'`$\\]/.test(args.keys)) return bad('key.keys must look like "enter", "ctrl+c" or "alt+tab" (no spaces or quotes)'); args.keys = args.keys.toLowerCase(); }
  if (name === 'key_down' || name === 'key_up') { if (!/^[A-Za-z0-9_]{1,40}$/.test(args.key)) return bad(`${name}.key must be one key name, like "shift"`); args.key = args.key.toLowerCase(); }
  if (name === 'window') { args.op = String(args.op).toLowerCase(); if (!WINDOW_OPS.includes(args.op)) return bad('window.op must be one of ' + WINDOW_OPS.join(', ') + ' (use list_apps to see what is open)'); if (args.title === undefined && args.pid === undefined) return bad('window needs title or pid'); if (args.title !== undefined && /["`$\\\n\r]/.test(args.title)) return bad('window.title cannot contain quotes, backslashes, $ or line breaks'); }
  if (name === 'clipboard') { args.op = String(args.op || 'read').toLowerCase(); if (!CLIP_OPS.includes(args.op)) return bad('clipboard.op must be read or write'); if (args.op === 'write' && args.text === undefined) return bad('clipboard write needs text'); }
  if (name === 'fs') { args.op = String(args.op).toLowerCase(); if (!FS_OPS.includes(args.op)) return bad('fs.op must be one of ' + FS_OPS.join(', ')); if (args.op === 'move' && !args.to) return bad('fs move needs "to"'); if (args.op === 'write' && args.content === undefined) return bad('fs write needs "content"'); if (/[\0\n\r]/.test(args.path) || (args.to && /[\0\n\r]/.test(args.to))) return bad('fs: a path cannot contain line breaks'); }
  if (name === 'close_app') { if (args.name === undefined && args.pid === undefined) return bad('close_app needs name or pid'); if (args.name !== undefined && !/^[\p{L}\p{N} ._\-()+]{1,120}$/u.test(args.name)) return bad('close_app.name must be a plain program name (letters, digits, spaces, dots, dashes)'); }
  if (name === 'open_url') { const u = safeUrl(args.url); if (!u) return bad('open_url.url must be a plain http(s) address'); args.url = u; }
  if (name === 'open_app') {
    /* un nombre o una ruta, nada más: en el Puente v224 va entre comillas dobles dentro de una línea de consola */
    if (/["`$\n\r\0]/.test(args.app) || /^\s*$/.test(args.app)) return bad('open_app.app must be a program name or a path (no quotes, $ or line breaks). To run a command line use exec');
    if (/^https?:\/\//i.test(args.app.trim())) { const u = safeUrl(args.app); if (!u) return bad('open_app.app is not a valid http(s) address'); args.app = u; }
    if (args.args !== undefined) { if (/[`$;|&<>()^%\n\r\0]/.test(args.args)) return bad('open_app.app_args cannot contain shell characters (; | & $ < > ( ) ^ %). To run a command line use exec'); if (!args.args.trim()) delete args.args; }
  }
  if (name === 'exec') { if (!args.command.trim()) return bad('exec needs a command'); if (/\0/.test(args.command)) return bad('exec.command cannot contain NUL'); if (args.timeout_ms !== undefined) args.timeout_ms = Math.max(1000, Math.min(600000, Math.round(args.timeout_ms))); }
  if (name === 'ui_tree') { args.max = Math.max(20, Math.min(400, Math.round(args.max || 400))); if (args.scope !== undefined && !['focused', 'screen'].includes(args.scope)) return bad('ui_tree.scope must be focused or screen'); }
  let intent = raw.intent == null ? '' : fold(raw.intent).replace(/[^a-z]/g, '');
  if (intent && !INTENTS.includes(intent)) intent = 'other';
  return { ok: true, step: { name, args, intent, why: cut(raw.why, 240), again: raw.again === true, secret: raw.secret === true, asked: asked.toLowerCase() } };
}

/* ───────────────────────────── coordenadas ───────────────────────────── */
/** Tamaño al que se reduce una captura para el modelo: el lado largo, como mucho `edge`; nunca se agranda. */
export function fit(w, h, edge = 1568) {
  w = Math.max(1, Math.round(+w || 0)); h = Math.max(1, Math.round(+h || 0));
  const k = Math.min(1, edge / Math.max(w, h));
  return { iw: Math.max(1, Math.round(w * k)), ih: Math.max(1, Math.round(h * k)), k };
}
/** La referencia de una captura: tamaño REAL de la pantalla (w,h), su origen (ox,oy) y el tamaño de la IMAGEN enseñada (iw,ih). */
export function screenRef(image, screen) {
  const iw = Math.round(Number(image && image.w) || 0), ih = Math.round(Number(image && image.h) || 0);
  const w = Math.round(Number(screen && screen.w) || iw), h = Math.round(Number(screen && screen.h) || ih);
  if (!(iw > 0) || !(ih > 0) || !(w > 0) || !(h > 0)) return null;
  return { w, h, ox: Math.round(Number(screen && screen.ox) || 0), oy: Math.round(Number(screen && screen.oy) || 0), iw, ih };
}
/** Un punto de la IMAGEN → el píxel real (con el origen del escritorio: un monitor a la izquierda tiene x negativa). */
export function mapPoint(x, y, scr) {
  x = +x; y = +y;
  if (!scr || !Number.isFinite(x) || !Number.isFinite(y)) return { x, y };
  let px = Math.round(x * scr.w / scr.iw), py = Math.round(y * scr.h / scr.ih);
  px = Math.max(0, Math.min(scr.w - 1, px)); py = Math.max(0, Math.min(scr.h - 1, py));
  return { x: px + scr.ox, y: py + scr.oy };
}
/** Lo contrario: un rectángulo real [x,y,ancho,alto] → el mismo en la imagen (para enseñarle al modelo dónde está un elemento). */
export function unmapRect(b, scr) {
  if (!Array.isArray(b) || b.length < 4) return null;
  if (!scr) return b.map((n) => Math.round(+n || 0));
  const kx = scr.iw / scr.w, ky = scr.ih / scr.h;
  return [Math.round((b[0] - scr.ox) * kx), Math.round((b[1] - scr.oy) * ky), Math.max(1, Math.round(b[2] * kx)), Math.max(1, Math.round(b[3] * ky))];
}
/** Un rectángulo de la IMAGEN [x,y,ancho,alto] → el mismo en píxeles reales { x,y,w,h } (con el origen), recortado a la pantalla; null si no vale.
 *  Es la zona que se pide al aparato para «acercarse»: lo que el modelo ve pequeño se vuelve a capturar a todo detalle. */
export function mapRect(r, scr, min = 24) {
  if (!scr || !Array.isArray(r) || r.length < 4) return null;
  const n = r.slice(0, 4).map(Number); if (!n.every(Number.isFinite) || n[2] <= 0 || n[3] <= 0) return null;
  const kx = scr.w / scr.iw, ky = scr.h / scr.ih;
  let x = Math.round(Math.max(0, n[0]) * kx), y = Math.round(Math.max(0, n[1]) * ky);
  let w = Math.round(n[2] * kx), h = Math.round(n[3] * ky);
  if (x >= scr.w || y >= scr.h) return null;
  w = Math.max(min, Math.min(scr.w - x, w)); h = Math.max(min, Math.min(scr.h - y, h));
  if (x + w > scr.w) x = Math.max(0, scr.w - w); if (y + h > scr.h) y = Math.max(0, scr.h - h);
  return { x: x + scr.ox, y: y + scr.oy, w: Math.min(w, scr.w), h: Math.min(h, scr.h) };
}
/** ¿Los puntos de un paso caen dentro de la imagen de referencia? Texto del error (para el modelo) o ''. */
export function checkPoints(name, args, scr) {
  const spec = SPEC[name]; if (!spec || !spec.pts) return '';
  const pts = []; for (const [kx, ky] of spec.pts) if (args[kx] !== undefined && args[ky] !== undefined) pts.push([args[kx], args[ky], kx, ky]);
  if (name === 'mouse_drag' && Array.isArray(args.points)) for (const p of args.points) pts.push([p.x, p.y, 'points.x', 'points.y']);
  if (!pts.length) return '';
  if (!scr) return 'there is no screenshot to take coordinates from yet: look first (action "look"), then use pixel coordinates of THAT image';
  for (const [x, y, kx, ky] of pts) if (x < 0 || y < 0 || x >= scr.iw || y >= scr.ih) return `${kx}=${Math.round(x)}, ${ky}=${Math.round(y)} is outside the last screenshot, which is ${scr.iw}×${scr.ih} pixels: coordinates are pixels of that image, from 0,0 at its top-left corner`;
  return '';
}
/** Los argumentos con sus puntos convertidos a píxeles reales. Devuelve una COPIA. */
export function mapArgs(name, args, scr) {
  const a = { ...(args || {}) }; const spec = SPEC[name];
  if (!scr || !spec || !spec.pts) return a;
  for (const [kx, ky] of spec.pts) if (a[kx] !== undefined && a[ky] !== undefined) { const p = mapPoint(a[kx], a[ky], scr); a[kx] = p.x; a[ky] = p.y; }
  if (name === 'mouse_drag' && Array.isArray(a.points)) a.points = a.points.map((q) => mapPoint(q.x, q.y, scr));
  return a;
}

/* ───────────────────────────── árbol de elementos ───────────────────────────── */
const ROLES = new Set(['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'menuitem', 'tab', 'image', 'text', 'list', 'listitem', 'heading', 'window', 'other']);
/** Lo que manda el dispositivo → un árbol limpio (hasta 400 nodos; textos recortados; el valor de un campo secreto, fuera). */
export function cleanTree(raw) {
  const t = raw && raw.tree ? raw.tree : raw; if (!t || !Array.isArray(t.nodes)) return null;
  const nodes = [];
  for (const n of t.nodes.slice(0, 400)) {
    if (!n || typeof n !== 'object') continue; const ref = String(n.ref || '').slice(0, 80); if (!ref) continue;
    const b = Array.isArray(n.bounds) && n.bounds.length >= 4 ? n.bounds.slice(0, 4).map((x) => Math.round(Number(x) || 0)) : null;
    const secret = n.secret === true;
    nodes.push({ ref, parent: n.parent ? String(n.parent).slice(0, 80) : '', role: ROLES.has(n.role) ? n.role : 'other', name: cut(n.name, 200), value: secret ? '' : cut(n.value, 200),
      bounds: b && b[2] > 0 && b[3] > 0 ? b : null, enabled: n.enabled !== false, focused: n.focused === true, editable: n.editable === true, secret, risk: typeof n.risk === 'string' ? fold(n.risk).replace(/[^a-z]/g, '').slice(0, 12) : '' });
  }
  const app = t.app && typeof t.app === 'object' ? { name: cut(t.app.name, 80), id: cut(t.app.id, 120), title: cut(t.app.title, 160) } : null;
  const screen = t.screen && Number(t.screen.w) > 0 && Number(t.screen.h) > 0 ? { w: Math.round(+t.screen.w), h: Math.round(+t.screen.h), ox: Math.round(+t.screen.ox || 0), oy: Math.round(+t.screen.oy || 0) } : null;
  return { snap: String(t.snap || '').slice(0, 80), app, url: cut(t.url, 300), truncated: t.truncated === true || t.nodes.length > 400, screen, nodes };
}
export const findRef = (tree, ref) => (tree && tree.nodes ? tree.nodes.find((n) => n.ref === ref) || null : null);
/** El elemento con nombre más pequeño que contiene ese punto REAL (lo que de verdad hay bajo un clic), o null. */
export function hitTest(tree, x, y) {
  if (!tree || !tree.nodes || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  let best = null, area = Infinity;
  for (const n of tree.nodes) { const b = n.bounds; if (!b || !(n.name || n.risk || n.secret)) continue; if (x < b[0] || y < b[1] || x >= b[0] + b[2] || y >= b[1] + b[3]) continue; const a = b[2] * b[3]; if (a < area) { best = n; area = a; } }
  return best;
}
/** Huella del árbol (para saber si «la pantalla» cambió cuando no hay imagen). */
export function treeHash(tree) {
  if (!tree || !tree.nodes) return '';
  let h = 2166136261 >>> 0; const s = (tree.url || '') + '|' + ((tree.app && tree.app.title) || '') + '|' + tree.nodes.map((n) => n.role + ':' + n.name + ':' + n.value + ':' + (n.bounds ? n.bounds.join(',') : '') + (n.focused ? '*' : '')).join('|');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return 't' + h.toString(16) + '.' + tree.nodes.length;
}
/** Huella de la LISTA que se le enseña al modelo: incluye las referencias (si el aparato las renumera, la lista ya no es la misma). */
export function treeSig(tree) {
  if (!tree || !tree.nodes) return '';
  let h = 2166136261 >>> 0; const s = tree.nodes.map((n) => n.ref + '>' + n.role + ':' + n.name + ':' + n.value + ':' + (n.bounds ? n.bounds.join(',') : '') + (n.focused ? '*' : '') + (n.enabled ? '' : '-')).join('|');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return 'l' + h.toString(16) + '.' + tree.nodes.length;
}
/* lo que se puede PULSAR o RELLENAR (la lista corta que acompaña a una captura); el resto solo sale en la lista entera */
const ACTIONABLE = new Set(['button', 'link', 'textbox', 'checkbox', 'radio', 'combobox', 'menuitem', 'tab']);
export const actionable = (n) => !!n && (ACTIONABLE.has(n.role) || n.editable || n.focused || !!n.risk || n.secret || n.role === 'heading' || n.role === 'window');
/** ¿Lo que hay ahora en un campo es lo que se acaba de escribir? (compara lo primero; un campo puede recortar o dar formato al final) */
export function sameTyped(now, typed) {
  const a = String(now == null ? '' : now).replace(/\s+/g, ' ').trim(), b = String(typed == null ? '' : typed).replace(/\s+/g, ' ').trim();
  if (!b) return a === '';
  const k = Math.min(60, b.length); return a.includes(b.slice(0, k)) || (a.length >= 20 && b.includes(a.replace(/…$/, '')));
}
/** El árbol como texto para el modelo: una línea por elemento, con su caja en coordenadas de la IMAGEN si hay captura.
 *  compact = solo lo que se puede pulsar o rellenar (y títulos): la lista corta que va de fábrica junto a la captura. */
export function treeText(tree, scr, max = 160, { compact = false } = {}) {
  if (!tree || !tree.nodes) return '';
  const L = []; const nodes = compact ? tree.nodes.filter(actionable) : tree.nodes;
  if (compact && nodes.length < tree.nodes.length) L.push(`(${nodes.length} actionable of ${tree.nodes.length} elements; "elements": true lists them all)`);
  for (const n of nodes) {
    if (L.length >= max) { L.push(`… (${nodes.length - max} more elements)`); break; }
    const b = n.bounds ? unmapRect(n.bounds, scr) : null;
    L.push(`${n.ref} ${n.role}${n.name ? ' "' + n.name.replace(/"/g, "'") + '"' : ''}${n.value ? ' = "' + n.value.replace(/"/g, "'") + '"' : ''}${n.secret ? ' [secret field]' : ''}${n.editable && !n.secret ? ' [editable]' : ''}${n.focused ? ' [focused]' : ''}${n.enabled ? '' : ' [disabled]'}${b ? ` @${b[0]},${b[1]} ${b[2]}×${b[3]}` : ''}`);
  }
  return L.join('\n');
}

/* ───────────────────────────── riesgo ───────────────────────────── */
/* Palabras que, en el nombre de lo que se va a pulsar, piden un sí (español e inglés; sin tildes y en minúsculas). */
const W = (list) => new RegExp('(^|[^a-z0-9])(' + list.join('|') + ')($|[^a-z0-9])');
const WORDS = {
  pay: W(['pagar', 'pago', 'paga ya', 'comprar', 'compra ya', 'comprar ahora', 'realizar pedido', 'hacer pedido', 'finalizar compra', 'tramitar pedido', 'confirmar pedido', 'confirmar compra', 'suscribirme', 'suscribirse', 'donar', 'transferir', 'enviar dinero', 'bizum', 'pay', 'pay now', 'buy', 'buy now', 'purchase', 'checkout', 'check out', 'place order', 'place your order', 'order now', 'subscribe', 'donate', 'transfer', 'send money', 'complete purchase']),
  delete: W(['eliminar', 'borrar', 'suprimir', 'vaciar papelera', 'vaciar la papelera', 'descartar', 'formatear', 'restablecer', 'eliminar cuenta', 'darse de baja', 'delete', 'remove', 'erase', 'discard', 'empty trash', 'format', 'reset', 'wipe', 'delete account']),
  publish: W(['publicar', 'postear', 'tuitear', 'twittear', 'publicar ahora', 'compartir publicamente', 'publish', 'post', 'tweet', 'share publicly', 'go live']),
  install: W(['instalar', 'desinstalar', 'install', 'uninstall']),
  send: W(['enviar', 'mandar', 'responder', 'reenviar', 'aceptar', 'confirmar', 'guardar', 'aplicar', 'iniciar sesion', 'registrarse', 'registrarme', 'crear cuenta', 'permitir', 'autorizar', 'conceder', 'firmar', 'send', 'submit', 'reply', 'forward', 'accept', 'confirm', 'save', 'apply', 'sign in', 'log in', 'login', 'sign up', 'create account', 'allow', 'authorize', 'authorise', 'grant', 'sign']),
};
const KIND_LEVEL = { pay: 3, delete: 3, publish: 3, install: 3, send: 2, login: 2, submit: 2, secret: 2 };
/* Comandos de consola. DESTROY = crítico; lo demás, nivel 2 (un comando siempre pide un sí en «Con permiso»). */
const DESTROY = [
  [/\brm\s+-[a-z]*[rf]/i, 'delete'], [/\brmdir\b/i, 'delete'], [/\bdel\s+\/[a-z]/i, 'delete'], [/\b(rd|erase)\s+\/[a-z]/i, 'delete'], [/remove-item/i, 'delete'], [/\bunlink\b/i, 'delete'], [/\bshred\b/i, 'delete'],
  [/\bformat\b/i, 'delete'], [/\bmkfs/i, 'delete'], [/\bdd\b[^\n]*\bof=/i, 'delete'], [/\bdiskpart\b/i, 'delete'], [/>\s*\/dev\//i, 'delete'], [/\bgit\s+(push\b.*--force|reset\s+--hard|clean\s+-[a-z]*f)/i, 'delete'],
  [/\b(shutdown|reboot|poweroff|halt|restart-computer|stop-computer)\b/i, 'system'], [/\b(kill|killall|pkill|taskkill|stop-process)\b/i, 'system'], [/\breg(\.exe)?\s+(delete|add)\b/i, 'system'], [/\bnet\s+(user|localgroup)\b/i, 'system'],
  [/\b(chmod|chown)\s+-[a-z]*r/i, 'system'], [/\b(sudo|su|runas|doas)\b/i, 'system'], [/\b(passwd|chpasswd)\b/i, 'system'], [/\bset-executionpolicy\b/i, 'system'], [/\bschtasks\b|\bcrontab\b/i, 'system'], [/\bsetx?\b[^\n]*\bpath\b/i, 'system'],
  [/\b(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)\b[^\n|]*\|\s*(sh|bash|zsh|iex|invoke-expression|powershell|pwsh|python\d?)\b/i, 'install'], [/\b(iex|invoke-expression)\b/i, 'install'],
  [/\b(apt|apt-get|dnf|yum|pacman|zypper|brew|winget|choco|scoop|snap|flatpak)\s+(-\S+\s+)*(install|remove|uninstall|purge|upgrade)\b/i, 'install'], [/\b(pip\d?|pipx|npm|pnpm|yarn|gem|cargo|go)\s+(-\S+\s+)*(install|uninstall|add|remove|i)\b/i, 'install'],
  [/\bmsiexec\b|\bdpkg\s+-i\b|\brpm\s+-[a-z]*i/i, 'install'], [/\b(pm|adb)\s+(install|uninstall)\b/i, 'install'], [/\bnpm\s+publish\b|\bgit\s+push\b/i, 'publish'],
];
const INSTALLER_EXT = /\.(msi|pkg|dmg|apk|deb|rpm|appx|msix|exe)$/i;
const SCRIPT_EXT = /\.(bat|cmd|ps1|vbs|vbe|js|jse|wsf|sh|command|scr|reg|lnk|hta|jar|py)$/i;
const NAV_KEYS = /^(up|down|left|right|tab|pagedown|pageup|page_down|page_up|home|end|esc|escape|backspace|delete|del|space|volume_up|volume_down|f\d{1,2})$/;
const ENTER = /(^|\+)(enter|return)$/;
const MOBILE_SYSTEM_KEYS = /^(power)$/;

/** ¿A qué familia de riesgo suena este texto (el nombre de un botón)? '' si a ninguna. */
export function wordRisk(text) { const t = fold(text); if (!t) return ''; for (const k of ['pay', 'delete', 'publish', 'install', 'send']) if (WORDS[k].test(t)) return k; return ''; }

/**
 * Clasifica un paso ya normalizado.
 *   ctx.node  = el elemento sobre el que cae (por referencia o por el punto real), si se sabe
 *   ctx.typed = se ha escrito texto desde la última vez que se envió algo (un Enter ahora «envía»)
 *   ctx.focus = el elemento con el foco, si se sabe
 * → { level 0–3, kind, reasons:[frases para la persona], secret }
 */
export function classify(step, ctx = {}) {
  const { name, args } = step; const spec = SPEC[name]; const reasons = []; let level = spec.lvl; let kind = level === 0 ? 'look' : level === 1 ? 'move' : 'change';
  /* sube el nivel (nunca lo baja); a igual nivel se queda la familia más grave (pagar/borrar antes que «un comando») */
  const up = (lv, k, why) => { if (lv > level) { level = lv; kind = k || kind; } else if (lv === level && k && (KIND_LEVEL[k] || 0) > (KIND_LEVEL[kind] || 0)) kind = k; if (why && !reasons.includes(why)) reasons.push(why); };
  let secret = step.secret === true;
  /* por operación */
  if (name === 'fs') { if (args.op === 'delete') up(3, 'delete', 'Borra del disco (no va a la papelera).'); else if (['write', 'mkdir', 'move'].includes(args.op)) up(2, 'files', args.op === 'write' ? 'Escribe un archivo (si existe, lo sustituye).' : args.op === 'move' ? 'Mueve o cambia de nombre un archivo.' : 'Crea una carpeta.'); }
  if (name === 'window' && args.op === 'close') up(2, 'close', 'Cierra una ventana: lo que no esté guardado se puede perder.');
  if (name === 'close_app') { kind = 'close'; reasons.push('Cierra un programa: lo que no esté guardado se puede perder.'); }
  if (name === 'clipboard' && args.op === 'write') up(1, 'move', '');
  if (name === 'exec') {
    kind = 'exec'; reasons.push('Ejecuta un comando en la consola del equipo.');
    for (const [rx, k] of DESTROY) if (rx.test(args.command)) { up(3, k === 'system' ? 'exec' : k, k === 'delete' ? 'El comando borra o sobrescribe.' : k === 'install' ? 'El comando instala, desinstala o ejecuta algo bajado de internet.' : k === 'publish' ? 'El comando publica fuera del equipo.' : 'El comando cambia el sistema (apagar, matar procesos, permisos, registro…).'); }
  }
  if (name === 'open_app') {
    const app = args.app || '';
    if (INSTALLER_EXT.test(app) && /[\\/]/.test(app)) up(3, 'install', 'Abre un instalador o un ejecutable por su ruta.');
    else if (SCRIPT_EXT.test(app)) up(2, 'exec', 'Abre un guion: equivale a ejecutar un comando.');
    if (args.args) up(2, 'exec', 'Abre un programa con argumentos.');
  }
  if (name === 'key' && MOBILE_SYSTEM_KEYS.test(args.keys)) up(2, 'close', 'Pulsa el botón de encendido.');
  /* escribir un secreto */
  const node = ctx.node || null;
  if ((name === 'el_type' || name === 'type') && ((node && node.secret) || (name === 'type' && ctx.focus && ctx.focus.secret))) secret = true;
  if (secret && (name === 'type' || name === 'el_type')) up(2, 'secret', 'Escribe un dato secreto (una contraseña).');
  /* enviar: Enter tras escribir, salto de línea dentro del texto, submit */
  const benignEnter = step.intent === 'search' || step.intent === 'navigate' || step.intent === 'newline';
  if (name === 'key' && ENTER.test(args.keys)) {
    const f = ctx.focus && wordRisk(ctx.focus.name);
    if (f) up(KIND_LEVEL[f], f, `Enter con el foco en «${cut(ctx.focus.name, 60)}».`);
    else if (ctx.typed && !benignEnter) up(2, 'send', 'Enter después de escribir: envía lo escrito.');
  }
  if (name === 'type' && /[\n\r]/.test(args.text || '') && step.intent !== 'newline') up(2, 'send', 'El texto lleva saltos de línea: en muchos sitios, cada salto ENVÍA.');
  if (name === 'el_type' && args.submit) up(2, 'send', 'Escribe y envía el formulario.');
  /* lo que hay debajo (si se sabe) manda sobre lo que diga el modelo */
  if (node && ['click', 'long_press', 'mouse_down', 'el_click', 'el_select'].includes(name)) {
    const k = (node.risk && KIND_LEVEL[node.risk] ? node.risk : '') || wordRisk(node.name);
    if (k) up(KIND_LEVEL[k], k === 'submit' ? 'send' : k, `Va a pulsar «${cut(node.name, 60) || k}».`);
  }
  /* lo que el modelo declara: solo sube */
  const it = step.intent;
  if (it === 'pay' || it === 'delete' || it === 'publish' || it === 'install') up(3, it, 'El agente dice que con esto va a ' + ({ pay: 'pagar o comprar', delete: 'borrar', publish: 'publicar', install: 'instalar o desinstalar' })[it] + '.');
  else if ((it === 'send' || it === 'submit' || it === 'login') && level >= 1) up(2, it === 'login' ? 'login' : 'send', it === 'login' ? 'El agente dice que con esto inicia sesión.' : 'El agente dice que con esto envía.');
  return { level, kind, reasons, secret };
}

/** Qué se hace con un nivel: 'allow' · 'ask' (a una persona) · 'deny'. `granted` = familias a las que la persona dijo «sí durante esta tarea».
 *  `unattended` = no hay nadie delante (una tarea programada): true → solo mirar; 'loose' (el dueño lo permitió para ese aparato) →
 *  mirar y moverse. Lo que pediría un sí se NIEGA: no hay a quién preguntar. */
export function decide(risk, { mode = 'ask', unattended = false, granted = null, trustUntil = 0, now = 0 } = {}) {
  if (unattended) return risk.level <= (unattended === 'loose' ? 1 : 0) ? 'allow' : 'deny';
  if (risk.level <= 1) return 'allow';
  if (risk.level >= 3) return 'ask';
  if (mode === 'trust' && trustUntil > now) return 'allow';
  if (granted && granted.has(risk.kind)) return 'allow';
  return 'ask';
}

/* ───────────────────────────── en palabras de persona ───────────────────────────── */
const DOING = { screenshot: 'mirando la pantalla', ui_tree: 'leyendo lo que hay en pantalla', el_read: 'leyendo un elemento', list_apps: 'mirando los programas abiertos', click: 'pulsando', long_press: 'manteniendo pulsado',
  mouse_move: 'moviendo el ratón', mouse_drag: 'arrastrando', mouse_down: 'pulsando', mouse_up: 'soltando', mouse_scroll: 'desplazando', type: 'escribiendo', key: 'pulsando teclas', key_down: 'pulsando teclas', key_up: 'soltando teclas',
  release_all: 'soltando teclas y botones', open_app: 'abriendo un programa', open_url: 'abriendo una web', window: 'ordenando ventanas', clipboard: 'usando el portapapeles', close_app: 'cerrando un programa', exec: 'ejecutando un comando',
  fs: 'con tus archivos', el_click: 'pulsando', el_type: 'escribiendo', el_select: 'eligiendo', el_focus: 'poniendo el foco', screens: 'mirando las pantallas', wait: 'esperando' };
export const doing = (name) => DOING[name] || String(name || '').replace(/_/g, ' ');
/** Un paso dicho con palabras de persona (para la lista de pasos y para preguntar por él). Un secreto nunca se enseña. */
export function describe(step, { node = null, secret = false } = {}) {
  const a = step.args || {}; const at = a.x != null && a.y != null ? ` en (${Math.round(a.x)}, ${Math.round(a.y)})` : ''; const el = node && node.name ? ` «${cut(node.name, 60)}»` : '';
  const txt = (t) => (secret || step.secret ? 'un dato secreto (no se muestra)' : `«${cut(t, 80)}»`);
  switch (step.name) {
    case 'screenshot': return 'mirar la pantalla';
    case 'ui_tree': return 'leer los elementos de la pantalla';
    case 'el_read': return 'leer' + (el || ' un elemento');
    case 'list_apps': return 'ver qué programas hay abiertos';
    case 'click': return (a.double ? 'hacer doble clic' : a.button === 'right' ? 'pulsar con el botón derecho' : 'pulsar') + (el || at);
    case 'long_press': return 'mantener pulsado' + (el || at);
    case 'el_click': return 'pulsar' + (el || ' un elemento');
    case 'el_select': return 'elegir ' + (a.value != null ? `«${cut(a.value, 50)}»` : 'una opción') + (el ? ' en' + el : '');
    case 'el_focus': return 'poner el foco en' + (el || ' un elemento');
    case 'screens': return 'ver qué pantallas hay';
    case 'mouse_move': return 'mover el ratón' + at;
    case 'mouse_drag': return `arrastrar de (${Math.round(a.from_x)}, ${Math.round(a.from_y)}) a (${Math.round(a.to_x)}, ${Math.round(a.to_y)})`;
    case 'mouse_down': return 'pulsar y mantener el botón' + at;
    case 'mouse_up': return 'soltar el botón' + at;
    case 'mouse_scroll': return (a.dy > 0 ? 'bajar' : a.dy < 0 ? 'subir' : 'desplazar') + ' con la rueda' + at;
    case 'type': return 'escribir ' + txt(a.text);
    case 'el_type': return 'escribir ' + txt(a.text) + (el ? ' en' + el : '') + (a.submit ? ' y enviar' : '');
    case 'key': return 'pulsar ' + cut(a.keys, 30);
    case 'key_down': return 'mantener la tecla ' + cut(a.key, 20);
    case 'key_up': return 'soltar la tecla ' + cut(a.key, 20);
    case 'release_all': return 'soltar todas las teclas y botones';
    case 'open_app': return 'abrir ' + cut(a.app, 70) + (a.args ? ' ' + cut(a.args, 40) : '');
    case 'open_url': return 'abrir ' + cut(a.url, 90);
    case 'window': return ({ focus: 'traer al frente', minimize: 'minimizar', maximize: 'maximizar', restore: 'restaurar', close: 'cerrar' })[a.op] + ' la ventana ' + cut(a.title || ('del proceso ' + a.pid), 50);
    case 'clipboard': return a.op === 'write' ? 'copiar al portapapeles ' + txt(a.text) : 'leer el portapapeles';
    case 'close_app': return 'cerrar ' + cut(a.name || ('el proceso ' + a.pid), 60);
    case 'exec': return 'ejecutar «' + cut(a.command, 160) + '»';
    case 'fs': return ({ list: 'ver la carpeta', read: 'leer', stat: 'mirar', write: a.append ? 'añadir a' : 'escribir', mkdir: 'crear la carpeta', move: 'mover', delete: 'BORRAR' })[a.op] + ' ' + cut(a.path, 90) + (a.op === 'move' ? ' → ' + cut(a.to, 90) : '');
    case 'wait': return 'esperar ' + (a.ms / 1000).toFixed(1).replace('.', ',') + ' s';
    default: return doing(step.name);
  }
}
/** Los argumentos de un paso para el registro y la pantalla: sin secretos y sin textos largos. */
export function redactArgs(step, { secret = false } = {}) {
  const out = {}; const a = step.args || {};
  for (const k of Object.keys(a)) {
    const v = a[k];
    if (k === 'text' && (secret || step.secret)) out[k] = '•••';
    else if (k === 'content') out[k] = `(${String(v).length} caracteres)`;
    else if (typeof v === 'string') out[k] = cut(v, k === 'command' ? 400 : 200);
    else if (k === 'points') out[k] = `(${v.length} puntos)`;
    else out[k] = v;
  }
  return out;
}

/* ───────────────────────────── no repetir ───────────────────────────── */
export const REPEAT_LIMIT = 3;
export const SAME_SCREEN = 2.5;   /* diferencia media (0–255) por debajo de la cual «la pantalla apenas ha cambiado» (un reloj, un cursor) */
/** Diferencia media entre dos miniaturas en grises del mismo tamaño; 999 si no se pueden comparar. */
export function thumbDiff(a, b) { if (!a || !b || a.length !== b.length || !a.length) return 999; let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length; }
/** Una acción partida en «qué» (nombre y lo que no son coordenadas) y «dónde» (sus coordenadas, en la imagen). */
export function splitAction(step, label = '') {
  const a = step.args || {}; const rest = []; const pts = [];
  for (const k of Object.keys(a).sort()) {
    let v = a[k];
    if (typeof v === 'number' && /(^|_)(x|y)$/.test(k)) { pts.push(v); continue; }
    if (k === 'ref' || k === 'snap') { if (label) continue; if (k === 'snap') continue; }   /* una referencia cambia en cada instantánea: si se sabe el nombre del elemento, cuenta el nombre */
    if (v && typeof v === 'object') v = JSON.stringify(v).slice(0, 300); else if (typeof v === 'string') v = v.slice(0, 300);
    rest.push(k + '=' + v);
  }
  return { what: step.name + '(' + rest.join(',') + ')' + (label ? '«' + label + '»' : ''), pts };
}
export function repeatLimit(step, base = REPEAT_LIMIT) {
  if (step.name === 'mouse_scroll') return base * 3;
  if (step.name === 'key') { const last = String(step.args.keys || '').split('+').pop(); if (NAV_KEYS.test(last)) return base * 3; }
  return base;
}
/**
 * «Misma acción, misma pantalla». check() NO apunta nada; commit() apunta lo que de verdad se ejecutó.
 *   check → { verdict:'ok' }                 se puede hacer
 *           { verdict:'tell', n, limit }     sería la n-ésima vez: no se hace y se le dice al MODELO (puede insistir con again:true)
 *           { verdict:'ask', n }             insiste demasiado: se pregunta a la PERSONA
 */
export class Detector {
  constructor({ limit = REPEAT_LIMIT, tol = 12 } = {}) { this.limit = limit; this.tol = tol; this.thumb = null; this.hash = ''; this.list = []; this.shots = 0; }
  /** Una vista nueva de la pantalla (miniatura de una captura, o huella de un árbol). Si cambió de verdad, la cuenta empieza de cero. */
  seen({ thumb = null, hash = '' } = {}) {
    let same = false;
    if (thumb && thumb.length) { same = this.thumb ? thumbDiff(this.thumb, thumb) < SAME_SCREEN : false; this.thumb = thumb; }
    else if (hash) { same = !!this.hash && this.hash === hash; this.hash = hash; }
    else return false;
    if (!same) { this.list = []; this.shots = 0; } else this.shots++;
    return same;
  }
  find(a) {
    for (const e of this.list) { if (e.what !== a.what || e.pts.length !== a.pts.length) continue; let near = true; for (let j = 0; j < e.pts.length; j++) if (Math.abs(e.pts[j] - a.pts[j]) > this.tol) { near = false; break; } if (near) return e; }
    return null;
  }
  check(step, label = '') {
    const spec = SPEC[step.name]; if (!spec || !spec.changes) return { verdict: 'ok', n: 0 };
    const e = this.find(splitAction(step, label)); const lim = repeatLimit(step, this.limit); const n = (e ? e.n : 0) + 1;
    if (n < lim) return { verdict: 'ok', n };
    const looked = !!e && this.shots > e.shots;            /* miró entre medias y la pantalla seguía igual */
    if (n >= lim * 2) return { verdict: 'ask', n, limit: lim, looked };
    if (!step.again) return { verdict: 'tell', n, limit: lim, looked };
    return { verdict: 'ok', n };
  }
  commit(step, label = '') {
    const spec = SPEC[step.name]; if (!spec || !spec.changes) return 0;
    const a = splitAction(step, label); const e = this.find(a);
    if (e) { e.n++; return e.n; }
    this.list.push({ what: a.what, pts: a.pts, n: 1, shots: this.shots }); if (this.list.length > 80) this.list.shift();
    return 1;
  }
  /** La persona ha dicho que sí: esa acción vuelve a empezar la cuenta. */
  forgive(step, label = '') { const e = this.find(splitAction(step, label)); if (e) e.n = 0; }
  reset() { this.list = []; this.shots = 0; this.thumb = null; this.hash = ''; }
}

/* ───────────────────────────── ritmo y presupuesto ───────────────────────────── */
export const PACE = { normal: { gap: 250, settle: 700 }, slow: { gap: 900, settle: 1800 } };
/** Milisegundos que hay que esperar ANTES de mandar este paso. lastEnd = cuándo acabó la acción anterior; changedEnd = cuándo acabó la última que pudo cambiar la pantalla. */
export function waitMs(step, { now, lastEnd = 0, changedEnd = 0, pace = 'normal' }, table = PACE) {
  const p = table[pace] || table.normal; const spec = SPEC[step.name] || {};
  let w = lastEnd ? lastEnd + p.gap - now : 0;
  if (spec.sees && changedEnd) w = Math.max(w, changedEnd + p.settle - now);
  return Math.max(0, Math.min(5000, w));
}
export const BUDGET = { ask: { actions: 120, ms: 30 * 60000 }, trust: { actions: 400, ms: 30 * 60000 } };
export const TRUST_MAX_MS = 30 * 60000;
/** Tiempo máximo que se espera el resultado de una acción (ms). */
export function timeoutFor(step, caps = {}) {
  const a = step.args || {}; let t = 20000;
  if (step.name === 'exec') t = Math.min(600000, a.timeout_ms || 60000);
  else if (step.name === 'mouse_drag') t = 15000 + (a.duration_ms || 400);
  else if (step.name === 'screenshot' || step.name === 'ui_tree') t = 30000;
  else if (step.name === 'open_app' || step.name === 'open_url') t = 30000;
  else if (step.name === 'long_press') t = 10000 + (a.ms || 700);
  if (caps && caps.interruptible === false) t = Math.min(t, 10000);   /* un dispositivo que no puede cortar a medias: acciones cortas */
  return t;
}

/* ───────────────────────────── lo que vuelve del dispositivo ───────────────────────────── */
export const MAX_EDGE = 1568;
const MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
/** El resultado de `screenshot` (forma del contrato, o la del Puente v224 sin reducir) → { ok, image:{mime,base64,w,h}, screen, thumb } o { ok:false, code, error }. */
export function normalizeShot(r) {
  if (!r || typeof r !== 'object') return { ok: false, code: 'failed', error: 'The device returned no screenshot.' };
  let image = null, screen = null;
  if (r.image && typeof r.image === 'object') { image = { mime: String(r.image.mime || ''), base64: r.image.base64, w: Number(r.image.w), h: Number(r.image.h) }; screen = r.screen || null; }
  else if (typeof r.base64 === 'string' && r.width) { image = { mime: String(r.mime || 'image/png'), base64: r.base64, w: Number(r.width), h: Number(r.height) }; screen = { w: Number(r.width), h: Number(r.height), ox: Number(r.origin_x) || 0, oy: Number(r.origin_y) || 0 }; }
  if (!image || typeof image.base64 !== 'string' || !image.base64) return { ok: false, code: 'failed', error: 'The device returned no image.' };
  if (!MIMES.has(image.mime)) return { ok: false, code: 'failed', error: 'The screenshot must be PNG, JPEG or WebP.' };
  if (!(image.w > 0) || !(image.h > 0)) return { ok: false, code: 'failed', error: 'The screenshot did not say its size.' };
  if (Math.max(image.w, image.h) > MAX_EDGE) return { ok: false, code: 'too_large', error: `The screenshot is ${image.w}×${image.h}: the device (or its carrier) must reduce it to ${MAX_EDGE} px on its long side before sending it.` };
  if (image.base64.length > 8 * 1024 * 1024) return { ok: false, code: 'too_large', error: 'The screenshot weighs more than 6 MB.' };
  if (!/^[A-Za-z0-9+/=\s]+$/.test(image.base64.slice(0, 4000))) return { ok: false, code: 'failed', error: 'The screenshot is not valid base64.' };
  const scr = screenRef(image, screen); if (!scr) return { ok: false, code: 'failed', error: 'The screenshot did not say the real screen size.' };
  let thumb = null;
  if (typeof r.thumb === 'string' && r.thumb) { try { const b = Buffer.from(r.thumb, 'base64'); if (b.length === 336) thumb = b; } catch { thumb = null; } }
  return { ok: true, image: { mime: image.mime, base64: image.base64.replace(/\s+/g, ''), w: Math.round(image.w), h: Math.round(image.h) }, scr, thumb, scale: Number(screen && screen.scale) || null };
}
const tail = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? '[… ' + (s.length - n) + ' earlier characters cut …]\n' + s.slice(-n) : s; };
/** El resultado de una acción, recortado para el modelo (lo largo se queda fuera; nunca binario). */
export function briefResult(name, r) {
  if (!r || typeof r !== 'object') return {};
  const o = {};
  if (name === 'exec') { if (r.code != null) o.exit_code = r.code; else if (r.exitCode != null) o.exit_code = r.exitCode; if (r.stdout) o.stdout = tail(r.stdout, 6000); if (r.stderr) o.stderr = tail(r.stderr, 2000); if (r.out && !r.stdout) o.stdout = tail(r.out, 6000); if (r.err && !r.stderr) o.stderr = tail(r.err, 2000); if (r.timed_out || r.timedOut) o.timed_out = true; return o; }
  if (name === 'fs') { for (const k of ['path', 'size', 'total_lines', 'kind', 'modified', 'bytes', 'deleted', 'from', 'to']) if (r[k] != null) o[k] = r[k]; if (typeof r.content === 'string') o.content = r.content.length > 12000 ? r.content.slice(0, 12000) + '\n[… cut: read it by lines with start_line/end_line …]' : r.content; if (Array.isArray(r.entries)) { o.entries = r.entries.slice(0, 200); if (r.entries.length > 200) o.more_entries = r.entries.length - 200; } if (r.base64) o.note = 'binary content omitted'; return o; }
  if (name === 'list_apps') {   /* el Puente v224 da `windows` (Windows), `apps` como textos (macOS) o `processes` (Linux) */
    const apps = Array.isArray(r.apps) ? r.apps : Array.isArray(r.windows) ? r.windows : Array.isArray(r.processes) ? r.processes : [];
    o.apps = apps.slice(0, 80).map((x) => (typeof x === 'string' ? { name: cut(x, 120) } : { name: cut(x && x.name, 80), ...(x && x.pid != null ? { pid: x.pid } : {}), ...(x && x.title ? { title: cut(x.title, 120) } : {}), ...(x && x.id ? { id: cut(x.id, 120) } : {}) }));
    if (apps.length > 80) o.more = apps.length - 80; return o;
  }
  if (name === 'clipboard') { if (typeof r.text === 'string') o.text = cut(r.text, 4000); return o; }
  if (name === 'el_read') { if (typeof r.text === 'string') o.text = cut(r.text, 4000); if (typeof r.value === 'string') o.value = cut(r.value, 1000); return o; }
  if (name === 'open_app' && r.pid != null) o.pid = r.pid;
  if (name === 'window' && Array.isArray(r.windows)) o.windows = r.windows.slice(0, 60);
  if (name === 'screens' && Array.isArray(r.screens)) o.screens = r.screens.slice(0, 8).map((s) => ({ ...(s && s.id != null ? { id: cut(s.id, 40) } : {}), ...(s && s.name ? { name: cut(s.name, 60) } : {}), w: Math.round(Number(s && (s.w ?? s.width)) || 0), h: Math.round(Number(s && (s.h ?? s.height)) || 0), x: Math.round(Number(s && (s.x ?? s.ox ?? s.origin_x)) || 0), y: Math.round(Number(s && (s.y ?? s.oy ?? s.origin_y)) || 0), ...(s && s.primary ? { primary: true } : {}), ...(Number(s && s.scale) > 0 ? { scale: Number(s.scale) } : {}) }));
  if (r.released) o.released = r.released;
  return o;
}
/** Un código de error que da el propio aparato: se acepta si tiene forma de código del contrato (letras minúsculas y guiones bajos). */
export const errorCode = (c) => (typeof c === 'string' && /^[a-z][a-z_]{1,29}$/.test(c) ? c : '');
/** El fallo que cuenta un dispositivo → { code, message }. Acepta la forma del contrato y la del Puente v224 ({ error:'texto', stopped }),
 *  con su `error_code` si lo trae (el Puente 2 lo da también por /act: «stale», «not_found»…). */
export function normalizeError(out) {
  const e = out && out.error; const r = out && out.result;
  if (e && typeof e === 'object') return { code: String(e.code || 'failed').slice(0, 30), message: cut(e.message, 400) };
  if (typeof e === 'string' && e) return { code: 'failed', message: cut(e, 400) };
  if (r && typeof r === 'object' && r.stopped) return { code: 'stopped', message: cut(r.error || 'Detenido.', 400) };
  if (r && typeof r === 'object' && typeof r.error === 'string' && r.error) return { code: errorCode(r.error_code) || (/BLOQUEADO/i.test(r.error) ? 'denied_by_device' : /desconocida/i.test(r.error) ? 'unsupported' : 'failed'), message: cut(r.error, 400) };
  return { code: 'failed', message: 'El dispositivo no dijo por qué.' };
}

export default { PC2_BUILD, CONTRACT, SPEC, INTENTS, canon, safeUrl, normalizeStep, fit, screenRef, mapPoint, mapRect, unmapRect, checkPoints, mapArgs, cleanTree, findRef, hitTest, treeHash, treeSig, treeText, actionable, sameTyped, errorCode,
  wordRisk, classify, decide, doing, describe, redactArgs, REPEAT_LIMIT, SAME_SCREEN, thumbDiff, splitAction, repeatLimit, Detector, PACE, waitMs, BUDGET, TRUST_MAX_MS, timeoutFor, MAX_EDGE, normalizeShot, briefResult, normalizeError };

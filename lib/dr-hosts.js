// lib/dr-hosts.js — v272 · DIRECCIONES CONOCIDAS: un Bytgon solo enseña sus páginas (y solo deja entrar) por los nombres que conoce.
// =====================================================================================================================================
// Qué pasaba: en un servidor, Bytgon contestaba a CUALQUIER nombre que apuntara a su IP. Bastaba que alguien pusiera su dominio
// mirando a ese servidor para que tu Bytgon —su página de entrada, su panel sin sesión, tu web— saliera bajo ese nombre: copias en
// buscadores, y la puerta de entrada de tu casa servida con el nombre de otro.
//
// Qué hace ahora. A un nombre de internet que esta casa NO conoce:
//   · no se le sirven páginas (todo lo que no es /api/ ni /assets/) ni las rutas por las que se entra (/api/owner, /api/entrar):
//     recibe un 421 con una página mínima que dice qué hacer si el nombre es tuyo;
//   · el resto de /api/ y /assets/ sigue igual que siempre: lo usan blogs, analítica y otras webs tuyas que llegan con SU nombre.
// Nunca se rechaza: una IP, «localhost», los nombres de la propia red (sin punto, .local, .lan, .internal…) ni una petición sin nombre.
//
// Qué nombres conoce (cualquiera de estos basta; también valen sus subdominios y, si se conoce www.X, también X):
//   1. aquellos por los que entra EL DUEÑO: una petición con un pase válido enseña el nombre por el que llega (siempre, sin plazo);
//   2. los que añades tú: Pase de casa → Direcciones, o `node scripts/direcciones.mjs --anadir <nombre>`;
//   3. los del servidor: los dominios asignados en el Instalador (registro de dominios), los que nombra nginx (server_name), los que
//      tienen certificado de Let's Encrypt, los sitios dados de alta en Blog y en Analytics, BYTGON_PUBLIC_URL y BYTGON_DIRECCIONES
//      (lista separada por comas; «*.dominio» vale por todos sus subdominios).
//
// Cuándo empieza a exigirlo: SIETE DÍAS después de la primera vez que ve al dueño con su pase (tras instalar o actualizar). Hasta
// entonces atiende todo como antes y aprende. Si nunca ve al dueño, nunca cierra: nadie se queda fuera de una casa por actualizarla.
// El dueño puede cerrar ya o volver a abrir el plazo (pase o consola). BYTGON_DIRECCIONES_OFF=1 lo apaga del todo.
//
// Ante cualquier fallo interno, esta pieza DEJA PASAR: nunca rompe una petición.
// Estado en .bytgon-sync/direcciones.json (de la instalación: no viaja en semillas ni actualizaciones).
// =====================================================================================================================================

import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { loadOwners, verifyDeviceToken, parseCookies, OWNER_CONST } from './owner-store.js';

export const DR_BUILD = 272.0;
export const VENTANA_DIAS = 7;
const DIA = 86400000;
const MAX_ANOTADAS = 60;            // nombres desconocidos que se recuerdan (los más recientes)
const VOLCAR_CADA_MS = 5 * 60000;   // los contadores se escriben como mucho cada 5 min
const EVIDENCIA_MS = 60000;         // lo del servidor se relee como mucho cada minuto…
const EVIDENCIA_FALLO_MS = 15000;   // …o a los 15 s si llega un nombre que no está (acabas de asignar un dominio)

const apagado = () => String(process.env.BYTGON_DIRECCIONES_OFF || '') === '1';
export function raiz() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
const archivo = (root) => path.join(root || raiz(), '.bytgon-sync', 'direcciones.json');
const ahoraIso = () => new Date().toISOString();

/* ───────────────────────────── el nombre por el que preguntan ───────────────────────────── */

/** El nombre de la cabecera Host, limpio: minúsculas, sin puerto ni punto final. '' si no viene. */
export function limpia(h) {
  let s = String(h == null ? '' : h).split(',')[0].trim().toLowerCase();
  if (!s) return '';
  if (s[0] === '[') { const i = s.indexOf(']'); return i > 0 ? s.slice(0, i + 1) : s; }
  s = s.replace(/:\d*$/, '');
  return s.replace(/\.+$/, '');
}
/* nombres que nadie puede registrar en internet: la propia máquina y su red */
const RESERVADOS = /(^|\.)(localhost|local|localdomain|lan|home|internal|intranet|corp|private|test|invalid|example|home\.arpa)$/;
const NOMBRE = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?)+$/;
/** 'vacia' · 'ip' · 'local' (esta máquina o su red) · 'nombre' (un nombre de internet) · 'rara' (no es un nombre válido) */
export function clase(host) {
  const h = limpia(host);
  if (!h) return 'vacia';
  if (h[0] === '[' || net.isIP(h)) return 'ip';
  if (!h.includes('.')) return /^[a-z0-9_-]{1,63}$/.test(h) ? 'local' : 'rara';
  const ult = h.slice(h.lastIndexOf('.') + 1);
  if (/^\d+$/.test(ult) || /^0x[0-9a-f]+$/.test(ult)) return 'ip';      // 127.1, 0x7f.0.0.1…: lo que un navegador toma por una IP
  if (RESERVADOS.test(h)) return 'local';
  if (h.length > 253 || !NOMBRE.test(h)) return 'rara';
  return 'nombre';
}
/** ¿Está `h` en el conjunto? Vale él mismo, ser subdominio de uno conocido, o que se conozca su «www.». */
function enConjunto(h, set, sufijos) {
  if (set.has(h) || set.has('www.' + h)) return true;
  for (let i = h.indexOf('.'); i > 0; i = h.indexOf('.', i + 1)) if (set.has(h.slice(i + 1))) return true;
  if (sufijos) for (const s of sufijos) if (h.endsWith(s) && h.length > s.length) return true;
  return false;
}

/* ───────────────────────────── el estado guardado ───────────────────────────── */

function nuevo() { return { v: 1, desde: ahoraIso(), dueno_visto: '', aprende_hasta: '', hosts: {}, vistas: {}, rechazos: {} }; }
function sano(j) {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = nuevo();
  if (typeof j.desde === 'string' && Date.parse(j.desde)) o.desde = j.desde;
  if (typeof j.dueno_visto === 'string' && Date.parse(j.dueno_visto)) o.dueno_visto = j.dueno_visto;
  if (typeof j.aprende_hasta === 'string' && Date.parse(j.aprende_hasta)) o.aprende_hasta = j.aprende_hasta;
  for (const k of ['hosts', 'vistas', 'rechazos']) if (j[k] && typeof j[k] === 'object' && !Array.isArray(j[k])) for (const [h, v] of Object.entries(j[k])) if (clase(h) === 'nombre' && limpia(h) === h && v && typeof v === 'object') o[k][h] = v;
  return o;
}
let MEM = { root: '', p: null, mt: -1, mirado: 0, set: new Set() };
/** Lo guardado en disco (se relee si el archivo cambia: lo puede tocar la consola). Nunca lanza. */
function leer(root) {
  const now = Date.now();
  if (MEM.p && MEM.root === root && now - MEM.mirado < 2000) return MEM.p;
  let mt = 0; try { mt = fs.statSync(archivo(root)).mtimeMs; } catch { mt = 0; }
  if (MEM.p && MEM.root === root && mt === MEM.mt) { MEM.mirado = now; return MEM.p; }
  let p = null;
  if (mt) { try { p = sano(JSON.parse(fs.readFileSync(archivo(root), 'utf8'))); } catch { p = null; } }
  const estrena = !p;
  if (!p) p = nuevo();
  MEM = { root, p, mt, mirado: now, set: new Set(Object.keys(p.hosts)) };
  if (estrena) { try { escribir(root, p); } catch { /* sin disco: sigue en memoria */ } }   // deja escrito desde cuándo cuenta
  return p;
}
function escribir(root, p) {
  const f = archivo(root), dir = path.dirname(f);
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ya está */ }
  let de = null; try { de = fs.statSync(f); } catch { try { de = fs.statSync(dir); } catch { de = null; } }
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(p, null, 1) + '\n', { mode: 0o600 });
  /* lo escribe root (el servicio o la consola con sudo) pero el archivo es de quien sea la instalación: que su Bytgon lo pueda leer */
  try { if (de && typeof process.getuid === 'function' && process.getuid() === 0 && (de.uid !== 0 || de.gid !== 0)) fs.chownSync(tmp, de.uid, de.gid); } catch { /* se queda de root */ }
  fs.renameSync(tmp, f);
  let mt = 0; try { mt = fs.statSync(f).mtimeMs; } catch { mt = 0; }
  MEM = { root, p, mt, mirado: Date.now(), set: new Set(Object.keys(p.hosts)) };
}
/** Leer lo último del disco, cambiarlo y guardarlo (con los contadores pendientes). */
function cambiar(root, fn) {
  MEM.mirado = 0;
  const p = leer(root);
  fn(p);
  fundir(p);
  recortar(p);
  /* sin poder escribir (disco de solo lectura): lo aprendido vale igual mientras viva el proceso */
  try { escribir(root, p); } catch { MEM = { root, p, mt: MEM.mt, mirado: Date.now(), set: new Set(Object.keys(p.hosts)) }; }
  return p;
}

/* contadores en memoria de lo que llega con nombres desconocidos (se vuelcan de tarde en tarde) */
const PEND = { vistas: new Map(), rechazos: new Map() };
let RELOJ = null, PRONTO = null, ULTIMO_PRONTO = 0;
function anotar(cual, h, { pagina = false, cf = false } = {}) {
  if (!/^[\x21-\x7e]{1,120}$/.test(h)) return;
  const m = PEND[cual]; let o = m.get(h);
  if (!o) {
    if (m.size >= MAX_ANOTADAS * 4) return;
    o = { n: 0, pag: 0, primera: ahoraIso(), ultima: '', cf: false }; m.set(h, o);
    /* un nombre nuevo se escribe pronto (lo ve la consola a los pocos segundos); como mucho una de estas escrituras cada medio minuto */
    if (!PRONTO && Date.now() - ULTIMO_PRONTO > 30000) { PRONTO = setTimeout(() => { PRONTO = null; ULTIMO_PRONTO = Date.now(); try { volcar(); } catch { /* otra vez será */ } }, 3000); if (PRONTO.unref) PRONTO.unref(); }
  }
  o.n++; if (pagina) o.pag++; o.ultima = ahoraIso(); if (cf) o.cf = true;
  if (!RELOJ) { RELOJ = setInterval(() => { try { volcar(); } catch { /* otra vez será */ } }, VOLCAR_CADA_MS); if (RELOJ.unref) RELOJ.unref(); }
}
function fundir(p) {
  for (const cual of ['vistas', 'rechazos']) {
    for (const [h, o] of PEND[cual]) {
      if (p.hosts[h]) continue;
      const a = p[cual][h] || { n: 0, pag: 0, primera: o.primera, ultima: '', cf: false };
      p[cual][h] = { n: (a.n || 0) + o.n, pag: (a.pag || 0) + o.pag, primera: a.primera || o.primera, ultima: o.ultima || a.ultima, cf: !!(a.cf || o.cf) };
    }
    PEND[cual].clear();
  }
}
function recortar(p) {
  for (const cual of ['vistas', 'rechazos']) {
    const ks = Object.keys(p[cual]);
    if (ks.length <= MAX_ANOTADAS) continue;
    ks.sort((a, b) => String(p[cual][b].ultima || '').localeCompare(String(p[cual][a].ultima || '')));
    for (const k of ks.slice(MAX_ANOTADAS)) delete p[cual][k];
  }
}
/** Escribe los contadores pendientes (lo llama el reloj; también la API antes de enseñar el estado). */
export function volcar(root = raiz()) {
  if (!PEND.vistas.size && !PEND.rechazos.size) return false;
  cambiar(root, () => {});
  return true;
}

/* ───────────────────────────── lo que dice el servidor ───────────────────────────── */

let EV = { root: '', at: 0, set: new Set(), sufijos: [], de: new Map() };
function evidencia(root, { fuerza = false } = {}) {
  const now = Date.now();
  if (!fuerza && EV.root === root && now - EV.at < EVIDENCIA_MS) return EV;
  const set = new Set(), sufijos = [], de = new Map();
  const pon = (nombre, por) => {
    let h = String(nombre || '').trim().toLowerCase().replace(/^["']|["']$/g, '');   // nginx admite el nombre entre comillas
    if (!h || h === '_' || h[0] === '~') return;                                       // «_» y las expresiones regulares de nginx no son nombres
    if (h.startsWith('*.')) { const s = h.slice(1); if (clase(s.slice(1)) === 'nombre' && !sufijos.includes(s)) { sufijos.push(s); de.set('*' + s, por); } return; }
    if (h[0] === '.') { const s = h; h = h.slice(1); if (clase(h) === 'nombre' && !sufijos.includes(s)) sufijos.push(s); }   // «.x» en nginx = x y *.x
    h = limpia(h);
    if (clase(h) !== 'nombre') return;
    if (!set.has(h)) { set.add(h); de.set(h, por); }
  };
  /* 1 · lo que pone la configuración de esta instalación */
  try { const u = String(process.env.BYTGON_PUBLIC_URL || '').trim(); if (u) pon(new URL(/^[a-z]+:\/\//i.test(u) ? u : 'https://' + u).hostname, 'entorno'); } catch { /* no es una dirección */ }
  try { for (const x of String(process.env.BYTGON_DIRECCIONES || '').split(/[\s,;]+/)) if (x) pon(x, 'entorno'); } catch { /* nada */ }
  /* 2 · los dominios asignados (Instalador → Dominio): el registro por intención, sea cual sea su papel */
  try {
    const reg = JSON.parse(fs.readFileSync(path.join(process.env.BYTGON_STATE_DIR || '/var/lib/bytgon', 'domains.json'), 'utf8'));
    for (const h of Object.keys((reg && reg.domains) || {})) pon(h, 'registro');
  } catch { /* sin registro (un ordenador, un contenedor) */ }
  /* 3 · los sitios dados de alta en Blog y en Analytics: sus fragmentos llegan aquí con el nombre de cada web */
  for (const [rel, por] of [['data/blog/sites.json', 'blog'], ['data/analytics/sites.json', 'analytics']]) {
    try { const j = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')); for (const s of (Array.isArray(j && j.sites) ? j.sites : [])) if (s && typeof s.host === 'string') pon(s.host, por); } catch { /* sin sitios */ }
  }
  /* 4 · los nombres que el nginx de esta máquina atiende con nombre propio */
  try {
    const ng = process.env.BYTGON_NGINX_DIR || '/etc/nginx';
    for (const dir of ['sites-enabled', 'conf.d']) {
      let fl = []; try { fl = fs.readdirSync(path.join(ng, dir)); } catch { fl = []; }
      for (const f of fl.slice(0, 400)) {
        if (dir === 'conf.d' && !f.endsWith('.conf')) continue;
        let t = ''; try { const st = fs.statSync(path.join(ng, dir, f)); if (!st.isFile() || st.size > 512 * 1024) continue; t = fs.readFileSync(path.join(ng, dir, f), 'utf8'); } catch { continue; }
        t = t.replace(/#[^\n]*/g, '');
        const re = /(?:^|[\s;{])server_name\s+([^;{}]+);/g; let m;
        while ((m = re.exec(t))) for (const n of m[1].split(/\s+/)) if (n) pon(n, 'nginx');
      }
    }
  } catch { /* sin nginx a la vista */ }
  /* 5 · los nombres con certificado de Let's Encrypt en esta máquina (alguien con el servidor en la mano lo pidió) */
  try {
    for (const d of fs.readdirSync(process.env.BYTGON_LETSENCRYPT_DIR || '/etc/letsencrypt/live', { withFileTypes: true }).slice(0, 600)) if (d.isDirectory()) pon(d.name.replace(/-\d{4}$/, ''), 'certificado');
  } catch { /* sin certificados (o sin permiso para verlos) */ }
  EV = { root, at: now, set, sufijos, de };
  return EV;
}
/** ¿Conoce esta casa el nombre `h` (ya limpio y de clase 'nombre')? → '' o por qué: 'lista' · 'servidor' */
function conocida(root, h, p) {
  if (enConjunto(h, MEM.set)) return 'lista';
  let ev = evidencia(root);
  if (enConjunto(h, ev.set, ev.sufijos)) return 'servidor';
  if (Date.now() - ev.at > EVIDENCIA_FALLO_MS) { ev = evidencia(root, { fuerza: true }); if (enConjunto(h, ev.set, ev.sufijos)) return 'servidor'; }
  return '';
}

/* ───────────────────────────── el dueño enseña sus nombres ───────────────────────────── */

function testigos(req) {
  const out = []; const h = (req && req.headers) || {};
  if (h.cookie && String(h.cookie).includes(OWNER_CONST.DEVICE_COOKIE + '=')) { try { const c = parseCookies(req)[OWNER_CONST.DEVICE_COOKIE]; if (c) out.push(String(c)); } catch { /* sin cookie */ } }
  if (h['x-bytgon-device']) { const t = String(h['x-bytgon-device']); if (t && !out.includes(t)) out.push(t); }
  return out;
}
const MALOS = new Map();   /* testigos que no valen, recordados medio minuto: quien insiste con uno falso no hace leer el registro cada vez */
function esDelDueno(root, toks) {
  const now = Date.now(); let data = null;
  for (const t of toks) {
    if (t.length > 400 || (MALOS.get(t) || 0) > now) continue;
    try { if (!data) data = loadOwners(root); if (verifyDeviceToken(data, t)) return true; } catch { return false; }
    if (MALOS.size > 300) MALOS.clear();
    MALOS.set(t, now + 30000);
  }
  return false;
}
function apuntaDueno(root, h) {
  cambiar(root, (p) => {
    const now = Date.now();
    if (!p.dueno_visto) { p.dueno_visto = new Date(now).toISOString(); if (!p.aprende_hasta) p.aprende_hasta = new Date(now + VENTANA_DIAS * DIA).toISOString(); }
    if (h && !p.hosts[h]) { p.hosts[h] = { por: 'dueno', at: new Date(now).toISOString() }; delete p.vistas[h]; delete p.rechazos[h]; }
  });
}

/* ───────────────────────────── la guarda ───────────────────────────── */

const esPagina = (pathname) => !(pathname.startsWith('/api/') || pathname.startsWith('/assets/') || pathname.startsWith('/.well-known/acme-challenge/'));
const esEntrada = (pathname) => /^\/api\/(owner|entrar)(\/|$)/.test(pathname);
const exige = (p) => !!(p.aprende_hasta && Date.now() >= Date.parse(p.aprende_hasta));
const AVISADAS = new Set();

/** La llama server.js con cada petición. Devuelve true si YA ha contestado (un 421): el servidor no sigue con ella. */
export function guarda(req, res, pathname) {
  try {
    if (apagado()) return false;
    const root = raiz();
    const h = limpia(req.headers && req.headers.host);
    const c = clase(h);
    const p = leer(root);
    let sabe = (c === 'nombre') ? conocida(root, h, p) : '';
    /* el dueño, con su pase: apunta que se le ha visto (empieza el plazo) y por qué nombre entra (queda conocido para siempre) */
    if (!p.dueno_visto || (c === 'nombre' && !sabe)) {
      const toks = testigos(req);
      if (toks.length && esDelDueno(root, toks)) { apuntaDueno(root, (c === 'nombre' && !sabe) ? h : ''); if (c === 'nombre') sabe = 'lista'; }
    }
    if (c === 'vacia' || c === 'ip' || c === 'local' || sabe) return false;
    /* un nombre de internet que esta casa no conoce (o algo que no es un nombre) */
    const pagina = esPagina(pathname), entrada = esEntrada(pathname);
    const cierra = exige(leer(root));
    anotar(cierra ? 'rechazos' : 'vistas', h, { pagina, cf: !!(req.headers['cf-ray'] || req.headers['cf-connecting-ip']) });
    if (!cierra || !(pagina || entrada)) return false;
    if (c === 'nombre' && !AVISADAS.has(h) && AVISADAS.size < 40) { AVISADAS.add(h); try { console.warn(`[direcciones] «${h}» apunta a este servidor y no es una dirección de esta casa: no se le sirven páginas ni la entrada. Si es tuya: node scripts/direcciones.mjs --anadir ${h}`); } catch { /* sin consola */ } }
    rechaza(req, res, c === 'nombre' ? h : '', pathname);
    return true;
  } catch { return false; }   // ante cualquier fallo, pasa
}

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
function rechaza(req, res, h, pathname) {
  res.statusCode = 421;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('x-bytgon-direcciones', String(DR_BUILD));
  if (pathname.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ ok: false, code: 'unknown-address', error: 'Esta dirección no está dada de alta en este Bytgon.', hint: 'Entra por la dirección de siempre de tu Bytgon y añádela en Pase de casa → Direcciones.' }));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (String(req.method || '').toUpperCase() === 'HEAD') return res.end();
  const n = h ? '<b>' + esc(h) + '</b>' : 'Este nombre', ne = h ? '<b>' + esc(h) + '</b>' : 'This name';
  const orden = 'node scripts/direcciones.mjs --anadir ' + (h ? esc(h) : '&lt;nombre&gt;');
  res.end('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dirección no dada de alta</title>'
    + '<style>body{margin:0;font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6fb;color:#16213a}main{max-width:620px;margin:9vh auto;padding:0 22px}h1{font-size:22px;margin:0 0 12px}p{margin:0 0 12px}code{display:block;margin:8px 0 0;background:#e6ebf7;border-radius:8px;padding:9px 11px;font-size:13.5px;overflow-wrap:anywhere}hr{border:0;border-top:1px solid #d7deee;margin:22px 0}.en{color:#4a5674}</style></head><body><main>'
    + '<h1>Esta dirección no está dada de alta aquí</h1>'
    + '<p>' + n + ' apunta a este servidor, pero el Bytgon que vive en él no la tiene entre sus direcciones y no la atiende.</p>'
    + '<p>¿Es tuya? Entra por la dirección de siempre de tu Bytgon (o por la IP del servidor) y añádela en <b>Pase de casa → Direcciones</b>. O, en el servidor, desde la carpeta de tu Bytgon: <code>' + orden + '</code></p>'
    + '<hr><div class="en" lang="en"><p><b>This address is not registered here.</b> ' + ne + ' points to this server, but the Bytgon living on it does not list it among its addresses and will not serve it.</p>'
    + '<p>Is it yours? Sign in through your Bytgon’s usual address (or the server’s IP) and add it under <b>House Pass → Addresses</b>. Or, on the server, from your Bytgon’s folder: <code>' + orden + '</code></p></div>'
    + '</main></body></html>');
}

/* ───────────────────────────── para el dueño: ver y decidir ───────────────────────────── */

/** Foto del estado, para la API y la consola. `host` = el nombre por el que pregunta quien mira (opcional). */
export function estado(root = raiz(), { host = '' } = {}) {
  try { volcar(root); } catch { /* sin disco */ }
  MEM.mirado = 0;
  const p = leer(root);
  const ev = evidencia(root, { fuerza: true });
  const now = Date.now();
  const modo = apagado() ? 'apagado' : !p.dueno_visto ? 'esperando' : (p.aprende_hasta && now >= Date.parse(p.aprende_hasta)) ? 'cerrado' : 'aprendiendo';
  const lista = Object.entries(p.hosts).map(([h, v]) => ({ host: h, por: (v && v.por) || 'dueno', at: (v && v.at) || '' })).sort((a, b) => a.host.localeCompare(b.host));
  const servidor = [...ev.de.entries()].filter(([h]) => !p.hosts[h]).map(([h, por]) => ({ host: h, por })).sort((a, b) => a.host.localeCompare(b.host));
  const fila = ([h, v]) => ({ host: h, n: v.n || 0, paginas: v.pag || 0, primera: v.primera || '', ultima: v.ultima || '', cloudflare: !!v.cf });
  const fuera = (h) => !p.hosts[h] && !enConjunto(h, MEM.set) && !enConjunto(h, ev.set, ev.sufijos);
  const orden = (a, b) => String(b.ultima).localeCompare(String(a.ultima));
  const h = limpia(host), c = clase(h);
  return {
    build: DR_BUILD, modo, ventana_dias: VENTANA_DIAS, desde: p.desde, dueno_visto: p.dueno_visto || '', aprende_hasta: p.aprende_hasta || '',
    esta: h ? { host: h, clase: c, conocida: c !== 'nombre' ? c !== 'rara' : !!(enConjunto(h, MEM.set) || enConjunto(h, ev.set, ev.sufijos)) } : null,
    conocidas: lista, servidor,
    vistas: Object.entries(p.vistas).filter(([x]) => fuera(x)).map(fila).sort(orden),
    rechazos: Object.entries(p.rechazos).filter(([x]) => fuera(x)).map(fila).sort(orden),
  };
}
/** Añade un nombre a mano. → { ok, host } | { ok:false, error } */
export function anadir(root, nombre, por = 'mano') {
  let h = limpia(String(nombre || '').replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, ''));
  const c = clase(h);
  if (c === 'ip' || c === 'local' || c === 'vacia') return { ok: false, code: 'no-hace-falta', error: c === 'vacia' ? 'Escribe un nombre, como midominio.com.' : 'Una IP o un nombre de la propia red se atiende siempre: no hace falta añadirlo.' };
  if (c !== 'nombre') return { ok: false, code: 'nombre-raro', error: 'Eso no es un nombre de dominio válido.' };
  cambiar(root, (p) => { if (!p.hosts[h]) p.hosts[h] = { por: por === 'dueno' ? 'dueno' : 'mano', at: ahoraIso() }; delete p.vistas[h]; delete p.rechazos[h]; });
  return { ok: true, host: h };
}
/** Quita un nombre de la lista (los del servidor no se quitan aquí: salen de su configuración). */
export function quitar(root, nombre) {
  const h = limpia(nombre); let estaba = false;
  cambiar(root, (p) => { if (p.hosts[h]) { estaba = true; delete p.hosts[h]; } });
  return estaba ? { ok: true, host: h } : { ok: false, code: 'no-esta', error: 'Ese nombre no está en la lista.' };
}
/** Empieza a exigirlo YA. `host` (por donde está entrando quien lo pide) queda en la lista antes de cerrar. */
export function cerrar(root, { host = '' } = {}) {
  const h = limpia(host);
  cambiar(root, (p) => {
    const t = ahoraIso();
    if (clase(h) === 'nombre' && !p.hosts[h] && !conocida(root, h, p)) p.hosts[h] = { por: 'dueno', at: t };
    if (!p.dueno_visto) p.dueno_visto = t;
    p.aprende_hasta = t;
  });
  return { ok: true };
}
/** Vuelve a atender cualquier nombre durante `dias` días (para apuntar uno nuevo entrando por él). */
export function aprender(root, dias = VENTANA_DIAS) {
  const d = Math.min(30, Math.max(1, Math.round(Number(dias) || VENTANA_DIAS)));
  cambiar(root, (p) => { const now = Date.now(); if (!p.dueno_visto) p.dueno_visto = new Date(now).toISOString(); p.aprende_hasta = new Date(now + d * DIA).toISOString(); });
  return { ok: true, dias: d };
}

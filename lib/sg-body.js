// lib/sg-body.js — v254 · Seguridad mínima · EL CUERPO DE CADA PETICIÓN A /api/, CON TOPE, ANTES DE QUE LA RUTA LO LEA
// =====================================================================================================================
// Qué pasaba (auditoría del 23-nov, A-8): varias rutas leían el cuerpo ENTERO en memoria antes de saber quién llamaba
// (el pase de casa, emparejar el móvil, el Escudo, GitHub, el puente del juego, los logros del avatar…), sin ningún límite.
// El proxy de una instalación admite hasta 200 MB por petición y un servidor pequeño no tiene memoria de intercambio: unas
// pocas peticiones ANÓNIMAS de ese tamaño a la vez agotaban la memoria y el sistema mataba el proceso.
//
// Ahora server.js llama a bodyGuard() en cuanto sabe a qué ruta va una petición, y aquí se decide su tope:
//   · las rutas que leen el cuerpo antes de comprobar la credencial, o que son públicas por diseño, tienen un tope ajustado
//     a lo que de verdad reciben (TOPES);
//   · las rutas que comprueban la credencial ANTES de leer y reciben cuerpos grandes o en flujo (subidas, estudios, el chat
//     con adjuntos…) no tienen tope aquí: llevan el suyo y solo el dueño llega a leer (PROPIAS);
//   · cualquier otra ruta —también las que se añadan en el futuro— nace con un tope de 1 MB.
// El tope se aplica de dos maneras: si la petición dice su tamaño (Content-Length) y se pasa, se contesta 413 sin llamar a
// la ruta; si llega «por trozos» (sin tamaño), se cuentan los bytes según entran y, al pasarse, se corta.
// Además, las rutas públicas que aceptan cuerpos grandes (Bytgon Base) admiten pocos a la vez (PLAZAS): así ni siquiera
// con su clave pública se llena la memoria mandando muchos a la vez.
//
// Para apagarlo (no debería hacer falta): BYTGON_BODY_GUARD=off. Para cambiar el tope de las rutas no listadas:
// BYTGON_BODY_DEFAULT_MB (por defecto 1). Una ruta nueva que necesite más, a PROPIAS (si comprueba la credencial antes de
// leer) o a TOPES con su número.
// =====================================================================================================================

export const SG4_BODY_BUILD = '254.0';
const KB = 1024, MB = 1024 * 1024;

/* Rutas que leen el cuerpo antes de saber quién llama (o públicas por diseño): su tope. */
export const TOPES = Object.freeze({
  // el pase de casa, emparejar, la entrada y el instalador: cuerpos de unos pocos KB
  owner: 64 * KB, 'mobile-pair': 64 * KB, entrar: 64 * KB, 'github-device': 64 * KB, 'domain-register': 64 * KB,
  'admin-nginx-repair': 64 * KB, 'admin-domain-add': 64 * KB, 'vps-env-export': 64 * KB, contact: 64 * KB,
  'setup-save': 256 * KB, 'setup-validate': 256 * KB, 'firebase-config': 256 * KB,
  // el Escudo (el cofre puede importar un .env entero), el puente del juego (partida ≤ 256 KB) y los logros del avatar
  shield: 512 * KB, 'game-bridge': 512 * KB, 'avatar-quest': 256 * KB,
  // públicas por diseño, con su propio límite
  'blog-public': 512 * KB, 'analytics-collect': 1 * MB, update: 1 * MB, 'telegram-bridge': 1 * MB,
  'github-webhook': 2 * MB, replica: 2 * MB,
  // Bytgon Base: la API pública de las webs del dueño (un archivo de hasta 25 MB viaja en base64 dentro del JSON)
  base: 40 * MB,
});

/* Rutas públicas que aceptan cuerpos grandes: cuántas peticiones de más de 1 MB pueden estar entrando a la vez. */
export const PLAZAS = Object.freeze({ base: 4 });
const PLAZA_DESDE = 1 * MB;

/* Rutas que comprueban la credencial ANTES de leer el cuerpo y reciben cuerpos grandes o en flujo: sin tope aquí. */
export const PROPIAS = Object.freeze(new Set([
  'admin-ai', 'admin-avatar', 'admin-browser', 'admin-calendar', 'admin-cron', 'admin-keys', 'admin-mcp', 'admin-memory',
  'admin-memory-layers', 'admin-providers', 'admin-repo', 'admin-save', 'admin-state', 'admin-subagents', 'admin-vercel',
  'agent-engine', 'analytics', '3d-studio', 'avatar', 'avatar-cv', 'base-admin', 'blog', 'browser-proxy', 'connections',
  'conv-live', 'conv-sync', 'deploy-lab', 'files', 'genesis-store', 'gestoria', 'grid', 'image-studio', 'local-llm',
  'memory', 'music-studio', 'nexus', 'panel', 'pc-relay', 'pixel', 'plataformas', 'retirados', 'router-connect',
  'social', 'social-keys', 'social-disconnect', 'social-publish', 'speak', 'sync-primary', 'tasklab', 'term', 'terminal',
  'transcribe', 'upload-stream', 'upload-zip', 'video-assets', 'video-audio', 'video-motions', 'video-projects',
  'video-studio', 'video-subtitles',
]));

function off() { return /^(off|0|no|false)$/i.test(String(process.env.BYTGON_BODY_GUARD || '').trim()); }
function porDefecto() { const mb = Number(process.env.BYTGON_BODY_DEFAULT_MB); return (Number.isFinite(mb) && mb > 0 ? mb : 1) * MB; }

/** Tope en bytes para una ruta (Infinity = sin tope aquí). */
export function topeDe(name) {
  const n = String(name || '');
  if (Object.prototype.hasOwnProperty.call(TOPES, n)) return TOPES[n];
  if (PROPIAS.has(n)) return Infinity;
  return porDefecto();
}

const ocupadas = new Map();   // ruta → peticiones grandes entrando ahora mismo
const legible = (b) => (b >= MB ? (Math.round((b / MB) * 10) / 10) + ' MB' : Math.round(b / KB) + ' KB');

function contestar(res, status, obj, extra = {}) {
  try { res.on('error', () => {}); } catch { /* sin oyente: nada */ }
  try {
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close', ...extra });
    res.end(JSON.stringify(obj));
  } catch { /* la conexión ya no está */ }
}
function demasiado(res, name, cap) {
  contestar(res, 413, { ok: false, code: 'too-large', route: name, max_bytes: cap,
    error: 'La petición es demasiado grande para esta ruta (máximo ' + legible(cap) + ').' });
}

/**
 * Pone el tope a una petición a /api/<name>. Devuelve true si ya contestó (413 o 503): entonces la ruta no se llama.
 * No lee nada del cuerpo: o decide por la cabecera Content-Length, o cuenta los bytes según entran.
 */
export function bodyGuard(req, res, name) {
  if (off()) return false;
  const cap = topeDe(name);
  if (!(cap < Infinity)) return false;
  const h = req.headers || {};
  const cl = h['content-length'] != null && /^\s*\d+\s*$/.test(String(h['content-length'])) ? Number(h['content-length']) : null;
  if (cl != null && cl > cap) { demasiado(res, name, cap); return true; }

  // plazas para las rutas públicas que admiten cuerpos grandes
  const plazas = PLAZAS[name] || 0;
  if (plazas && (cl == null ? !!h['transfer-encoding'] : cl > PLAZA_DESDE)) {
    const usadas = ocupadas.get(name) || 0;
    if (usadas >= plazas) {
      contestar(res, 503, { ok: false, code: 'busy', route: name, error: 'Ahora mismo hay demasiadas subidas grandes a la vez. Vuelve a intentarlo en unos segundos.' }, { 'Retry-After': '5' });
      return true;
    }
    ocupadas.set(name, usadas + 1);
    let suelta = false; const soltar = () => { if (suelta) return; suelta = true; const u = (ocupadas.get(name) || 1) - 1; if (u > 0) ocupadas.set(name, u); else ocupadas.delete(name); };
    res.on('close', soltar); res.on('finish', soltar);
  }

  // sin tamaño declarado (por trozos): se cuentan los bytes según entran, ANTES de que lleguen a la ruta
  if (cl == null && (h['transfer-encoding'] || req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH')) {
    let n = 0, cortada = false; const push = req.push;
    req.push = function push254(chunk, encoding) {
      if (cortada) return false;
      if (chunk != null) {
        n += chunk.length;
        if (n > cap) {
          cortada = true;
          demasiado(res, name, cap);
          const t = setTimeout(() => { try { req.socket && req.socket.destroy(); } catch { /* ya cerrada */ } }, 300);
          if (t && typeof t.unref === 'function') t.unref();
          return false;
        }
      }
      return push.call(this, chunk, encoding);
    };
  }
  return false;
}

export default { bodyGuard, topeDe, TOPES, PROPIAS, PLAZAS, SG4_BODY_BUILD };

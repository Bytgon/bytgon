// lib/pt-portada.js — v275 · LA PORTADA: la página de inicio de una instalación mientras su dueño no publique una web propia.
// ============================================================================================================================
// La web de la raíz («/», index.html) es DEL DUEÑO: no viaja en las actualizaciones. Una instalación nueva nace con una portada
// genérica que genera la semilla (lib/replica-engine.js → genIndexGeneric). Hasta la v274 era una tarjeta con emojis; desde la
// v275 es una página de la casa (logotipo, tema de día y de noche, iconos propios, español e inglés) cuya plantilla vive en
// assets/entrada/portada.html — un solo origen para la semilla y para este módulo.
//
// ponerAlDia(): en una instalación que YA existía, si su index.html sigue siendo EXACTAMENTE la portada genérica que repartió una
// semilla anterior (se reconoce por su huella), se sustituye por la de hoy. Una web propia —cualquier index.html que no sea una de
// esas portadas, aunque solo cambie una letra— no se toca jamás. La que había se guarda en .bytgon-sync/portada-anterior.html.
// Lo llama lib/retirados.js al arrancar (minutos después de escuchar, cuando una actualización ya se ha dado por buena); nunca en la
// central que publica. Se apaga con BYTGON_PORTADA_OFF=1.
//
// AL CAMBIAR LA PLANTILLA en una versión futura: añadir a ANTERIORES la huella de la plantilla que deja de valer (la da huella()
// de este módulo sobre ese archivo; el banco de la portada la imprime con --huella), para que quien la tenga intacta reciba la nueva.
// ============================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const PORTADA_BUILD = '275.0';
export const PLANTILLA = 'assets/entrada/portada.html';
export const GUARDADA = '.bytgon-sync/portada-anterior.html';

/* huellas (sha256 del texto con los saltos de línea normalizados) de las portadas genéricas que han repartido las semillas */
export const ANTERIORES = new Set([
  '05b9a60d620070d3df2a34f2999352b067e5bdabbb850d29d9401e4f54f46652',   /* v164–v274 · la tarjeta con emojis (la misma en todas las semillas) */
]);

export function rootDir() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
export function huella(texto) { return crypto.createHash('sha256').update(String(texto == null ? '' : texto).replace(/\r\n/g, '\n'), 'utf8').digest('hex'); }

/** ¿Parece la portada de la casa? (lleva sus tres puertas y es una página pequeña) */
function valida(t) { return typeof t === 'string' && t.length > 1500 && t.length < 60000 && /<!DOCTYPE html>/i.test(t) && t.includes('/setup.html') && t.includes('/pase.html') && t.includes('/admin.html'); }

/** La portada genérica de hoy (la plantilla de la casa), o '' si esta instalación no la tiene. */
export function generica(root = rootDir()) {
  try { const t = fs.readFileSync(path.join(root, PLANTILLA), 'utf8'); return valida(t) ? t : ''; } catch { return ''; }
}

/** Qué hay en la raíz: 'sin-pagina' | 'antigua' (una portada genérica de antes, intacta) | 'actual' (la de hoy) | 'propia' (una web del dueño) */
export function estado(root = rootDir()) {
  const f = path.join(root, 'index.html');
  let st; try { st = fs.lstatSync(f); } catch { return { es: 'sin-pagina' }; }
  if (!st.isFile()) return { es: 'propia', motivo: 'no es un archivo normal' };
  if (st.size > 60000) return { es: 'propia' };
  let cur; try { cur = fs.readFileSync(f, 'utf8'); } catch { return { es: 'propia', motivo: 'no se puede leer' }; }
  const h = huella(cur);
  if (ANTERIORES.has(h)) return { es: 'antigua', huella: h, texto: cur, st };
  const hoy = generica(root);
  if (hoy && huella(hoy) === h) return { es: 'actual', huella: h };
  return { es: 'propia', huella: h };
}

/**
 * Pone al día la portada genérica si sigue intacta. Nunca toca una web propia ni crea una página donde no la hay.
 * → { ok, hecho, es, motivo? }
 */
export function ponerAlDia({ root = rootDir(), log = () => {}, ensayo = false } = {}) {
  try {
    if (process.env.BYTGON_PORTADA_OFF === '1') return { ok: true, hecho: false, motivo: 'apagado' };
    const e = estado(root);
    if (e.es !== 'antigua') return { ok: true, hecho: false, es: e.es };
    const nueva = generica(root);
    if (!nueva) return { ok: true, hecho: false, es: e.es, motivo: 'sin-plantilla' };
    if (huella(nueva) === e.huella) return { ok: true, hecho: false, es: 'actual' };
    if (ensayo) return { ok: true, hecho: false, es: e.es, motivo: 'ensayo', cambiaria: true };
    const f = path.join(root, 'index.html');
    /* la de antes, guardada (una sola copia: no crece) */
    try { const g = path.join(root, GUARDADA); fs.mkdirSync(path.dirname(g), { recursive: true }); fs.writeFileSync(g, e.texto); } catch { /* sin sitio donde guardarla: se sigue (es una página que repartió la casa, no del dueño) */ }
    /* escritura de una vez, con el mismo dueño y los mismos permisos que tenía */
    const tmp = f + '.v275.tmp';
    fs.writeFileSync(tmp, nueva);
    try { fs.chmodSync(tmp, e.st.mode & 0o7777); } catch { /* permisos: los de fábrica */ }
    try { fs.chownSync(tmp, e.st.uid, e.st.gid); } catch { /* sin privilegios para cambiar el dueño: ya es el nuestro */ }
    fs.renameSync(tmp, f);
    try { log('la portada de inicio (index.html) era la genérica de una semilla anterior y estaba intacta: puesta al día con la de la casa. La de antes queda en ' + GUARDADA); } catch { /* sin registro */ }
    return { ok: true, hecho: true, es: 'antigua' };
  } catch (err) {
    try { fs.rmSync(path.join(root, 'index.html.v275.tmp'), { force: true }); } catch { /* nada que recoger */ }
    return { ok: false, hecho: false, motivo: String((err && err.message) || err).slice(0, 160) };
  }
}

export default { PORTADA_BUILD, PLANTILLA, GUARDADA, ANTERIORES, huella, generica, estado, ponerAlDia };

// lib/mc-mascota.js — v281 · LA MASCOTA, UNA SOLA: lo que el servidor sabe de ella, junto
// =====================================================================================================================
// La mascota es el Bytgon de píxeles del chat: el dragón de la casa con los colores del dueño o el dibujo que eligió en el Pixel
// Lab. Hasta la v281 el servidor solo guardaba el DIBUJO (data/pixel, lib/px-store.js); los COLORES vivían en el navegador del
// panel. Ahora el panel los sube a sus preferencias (lib/pn-store.js → mascot = { palette, user, at }) y aquí se juntan las dos
// cosas en UNA respuesta con huella, para las páginas de la casa (GET /api/panel?action=mascota) y para quien la necesite sin el
// panel delante (un dispositivo emparejado).
//
//   mascotaDeLaCasa() → { build, etag, doc, docEtag, name, decided, palette, user, at }
//     doc      el dibujo del Pixel Lab (formato 2) o null → se pinta el dragón de la casa
//     docEtag  la huella del dibujo ('' si no hay)
//     decided  el dueño ya eligió mascota alguna vez (aunque fuera «ninguna»)
//     palette  los ocho colores del dragón de la casa, o null si el panel aún no los ha subido (quien pinta usa los de fábrica)
//     user     los eligió alguien a mano (true) o salen del avatar (false) · at = cuándo se guardaron (lo pone el servidor)
//     etag     cambia si cambia el dibujo o cambian los colores: con ella, quien ya lo tiene no lo baja otra vez
// Lo que sale de aquí ya está validado: el dibujo, por el almacén del Pixel Lab (y por el núcleo, si es el publicado a mano de
// antes); los colores, por pn-store (solo #hex). No cuesta dinero ni sale del servidor.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';

export const MC_BUILD = '281.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();

/* El núcleo de la mascota es un guion de navegador (assets/companion/mascota.js: lo usan el panel, los labs y la extensión). Se evalúa
   aislado —como el registro de labs en api/panel.js— y una vez por versión del archivo. No moverlo de assets/. */
let nucleo = { mtime: 0, M: null };
export function nucleoMascota() {
  const f = path.join(ROOT(), 'assets', 'companion', 'mascota.js');
  try {
    const st = fs.statSync(f); if (nucleo.M && st.mtimeMs === nucleo.mtime) return nucleo.M;
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(f, 'utf8'), { module: mod, exports: mod.exports, atob: globalThis.atob, Buffer, JSON, Math, String, Array, Object, parseInt }, { timeout: 500, filename: 'mascota.js' });
    nucleo = { mtime: st.mtimeMs, M: mod.exports && typeof mod.exports.normaliza === 'function' ? mod.exports : null };
  } catch { nucleo = { mtime: 0, M: null }; }
  return nucleo.M;
}

/* el dibujo «publicado a mano» por el Pixel Lab de antes (assets/dragon-custom.json): solo cuenta mientras el dueño no haya elegido */
function publicado(M) {
  try {
    const f = path.join(ROOT(), 'assets', 'dragon-custom.json'), st = fs.statSync(f);
    if (!st.isFile() || st.size > (M ? M.TOPES.bytes : 400000)) return null;
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!M || !M.normaliza(doc)) return null;
    return { doc, etag: 'pub-' + Math.round(st.mtimeMs).toString(36) };
  } catch { return null; }
}

export async function mascotaDeLaCasa() {
  const px = await import('./px-store.js'), pn = await import('./pn-store.js');
  const m = px.mascot(), prefs = (pn.get || pn.read)();
  let doc = m && m.doc ? m.doc : null, docEtag = doc ? String(m.etag || '') : '', name = doc ? String(m.name || '') : '';
  if (!doc && m && m.published) { const p = publicado(nucleoMascota()); if (p) { doc = p.doc; docEtag = p.etag; } }
  const pm = prefs && prefs.mascot && prefs.mascot.palette ? prefs.mascot : null;
  const palette = pm ? pm.palette : null, user = !!(pm && pm.user === true), at = pm ? Number(pm.at) || 0 : 0;
  const etag = 'm' + crypto.createHash('sha1').update(JSON.stringify([docEtag, palette, user, m && m.decided === true])).digest('hex').slice(0, 15);
  return { build: MC_BUILD, etag, doc, docEtag, name, decided: !!(m && m.decided === true), palette, user, at };
}

export default { MC_BUILD, mascotaDeLaCasa, nucleoMascota };

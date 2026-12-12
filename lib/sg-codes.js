// lib/sg-codes.js — v254 · Seguridad mínima · A-24: EL CÓDIGO DE 6 DÍGITOS YA NO SE PUEDE ADIVINAR A FUERZA DE PEDIRLO
// =====================================================================================================================
// Qué pasaba (auditoría del 23-nov, A-24): para entrar con un código al correo bastaba con saber el correo del dueño. Cada código
// admite 5 intentos y se puede pedir otro cada 60 s: pidiendo y probando sin parar salen 7.200 intentos al día sobre un millón de
// códigos posibles (≈ 0,7 % al día, ≈ 20 % al mes). Además, cada petición manda un correo al dueño (hasta 1.440 al día) y una
// petición a medias podía devolver a 0 los intentos de un código (el registro se reescribía con la copia de antes).
//
// Ahora, por cada correo (exista o no como dueño, para no delatar cuáles lo son):
//   · como mucho FALLOS_HORA intentos fallidos por hora y FALLOS_DIA por día, sumando todos sus códigos; al llegar, ni se prueba
//     ni se pide otro código hasta que pase la ventana (429 con «retry_after»): 20 al día ≈ 0,002 % al día;
//   · como mucho PEDIDOS_HORA códigos por hora y PEDIDOS_DIA por día (el resto, 429 sin mandar correo).
// Las cuentas viven en su propio archivo (memory/.desktop/code-guard.json, 0600): un reinicio no las borra y ninguna otra
// escritura del registro de dueños las pisa. Cada lectura-cambio-escritura es síncrona (no la parte ningún await).
// Entrar con el código bueno limpia los fallos de ese correo. El dueño tiene otras puertas (contraseña, Google, sus aparatos, el
// propio equipo): bloquear el código no le deja fuera.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SG4_CODES_BUILD = '254.0';
export const FALLOS_HORA = 10, FALLOS_DIA = 20, PEDIDOS_HORA = 6, PEDIDOS_DIA = 20;
const H = 3600e3, D = 24 * H;

const root = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const fileOf = () => path.join(root(), 'memory', '.desktop', 'code-guard.json');
/* el correo no se guarda en claro: su huella basta para contar */
const keyOf = (email) => crypto.createHash('sha256').update('bytgon-code-guard|' + String(email || '').trim().toLowerCase()).digest('hex').slice(0, 32);

function leer() {
  try { const j = JSON.parse(fs.readFileSync(fileOf(), 'utf8')); return j && typeof j === 'object' && j.e && typeof j.e === 'object' ? j : { e: {} }; }
  catch { return { e: {} }; }
}
function guardar(d) {
  const f = fileOf(); const now = Date.now();
  for (const [k, v] of Object.entries(d.e)) {   // poda: solo lo de las últimas 24 h
    v.f = (v.f || []).filter((t) => now - t < D); v.p = (v.p || []).filter((t) => now - t < D);
    if (!v.f.length && !v.p.length) delete d.e[k];
  }
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    const tmp = f + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(d), { mode: 0o600 }); fs.renameSync(tmp, f);
  } catch (e) { try { console.warn('[código] no se pudo guardar la cuenta de intentos:', (e && e.message) || e); } catch { /* nada */ } }
}
function ventana(lista, maxHora, maxDia, now) {
  const hora = lista.filter((t) => now - t < H), dia = lista.filter((t) => now - t < D);
  if (dia.length >= maxDia) return Math.max(1, Math.ceil((Math.min(...dia) + D - now) / 1000));
  if (hora.length >= maxHora) return Math.max(1, Math.ceil((Math.min(...hora) + H - now) / 1000));
  return 0;
}
const espera = (s) => (s >= 3600 ? 'unas ' + Math.ceil(s / 3600) + ' h' : s >= 60 ? Math.ceil(s / 60) + ' min' : s + ' s');

/** ¿Se puede PROBAR un código para este correo ahora? → { ok } o { ok:false, retry_after, error } */
export function antesDeProbar(email) {
  const d = leer(); const v = d.e[keyOf(email)]; if (!v) return { ok: true };
  const s = ventana(v.f || [], FALLOS_HORA, FALLOS_DIA, Date.now());
  return s ? { ok: false, retry_after: s, error: 'Demasiados intentos fallidos con códigos para ese correo: espera ' + espera(s) + ' o entra de otra forma (contraseña, Google o un aparato tuyo).' } : { ok: true };
}
/** Anota un intento FALLIDO. */
export function fallo(email) { const d = leer(); const k = keyOf(email); const v = d.e[k] || (d.e[k] = { f: [], p: [] }); (v.f = v.f || []).push(Date.now()); guardar(d); }
/** Entró con el código bueno: sus fallos se olvidan. */
export function acierto(email) { const d = leer(); const k = keyOf(email); if (d.e[k]) { d.e[k].f = []; guardar(d); } }
/** ¿Se puede PEDIR otro código para este correo? Si sí, lo anota. → { ok } o { ok:false, retry_after, error } */
export function pedir(email) {
  const d = leer(); const k = keyOf(email); const v = d.e[k] || { f: [], p: [] }; const now = Date.now();
  const bloq = ventana(v.f || [], FALLOS_HORA, FALLOS_DIA, now);
  if (bloq) return { ok: false, retry_after: bloq, error: 'Demasiados intentos fallidos con códigos para ese correo: espera ' + espera(bloq) + ' o entra de otra forma (contraseña, Google o un aparato tuyo).' };
  const s = ventana(v.p || [], PEDIDOS_HORA, PEDIDOS_DIA, now);
  if (s) return { ok: false, retry_after: s, error: 'Se han pedido demasiados códigos para ese correo: espera ' + espera(s) + ' o entra de otra forma.' };
  (v.p = v.p || []).push(now); d.e[k] = v; guardar(d);
  return { ok: true };
}

export default { antesDeProbar, fallo, acierto, pedir, SG4_CODES_BUILD, FALLOS_HORA, FALLOS_DIA, PEDIDOS_HORA, PEDIDOS_DIA };

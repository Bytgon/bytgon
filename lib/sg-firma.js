// lib/sg-firma.js — v254 · Seguridad mínima · E-4: LAS ACTUALIZACIONES LLEVAN LA FIRMA DE BYTGON
// =====================================================================================================================
// Qué pasaba (auditoría del 23-nov, E-4): cada instalación aplicaba —como root— cualquier paquete que le sirviera Bytgon Cloud.
// La única comprobación era un sha256 que llegaba EN LA MISMA respuesta que el enlace de descarga, y el manifiesto que trae el
// paquete se ejecutaba antes de mirar nada. Quien controlara el servicio de actualizaciones, o la clave con la que se publica,
// podía mandar código a todas las instalaciones.
//
// Ahora la central (la instalación que publica las versiones) FIRMA cada paquete al construirlo (Ed25519) y cada instalación lleva
// las claves PÚBLICAS con que comprobarlo (lib/sg-firma-claves.json, viaja con Bytgon). La firma va DENTRO del paquete: en
// VERSION-SEMILLA.json, que ya lista cada archivo con su sha256 —se firma ese documento entero (sin el campo «firma»), así que la
// firma cubre la versión y el contenido exacto de cada archivo—. No hace falta tocar Bytgon Cloud: guarda y sirve el mismo zip.
//   · Firmar: solo donde existe la clave PRIVADA (.bytgon-sync/firma/clave.json, 0600; nunca viaja: .bytgon-sync/ no entra en
//     paquetes ni semillas). Se crea con `node scripts/sg4-firma.mjs --crear` en la central.
//   · Comprobar: si la instalación tiene alguna clave pública, el actualizador EXIGE la firma (sin ella, o mala, no instala nada).
//     Sin claves (instalaciones que aún no han recibido ninguna), todo sigue como antes: así la primera versión con firma llega
//     a todas por el camino de siempre y desde la siguiente ya se comprueba.
//   · BYTGON_UPDATE_FIRMA=no en el .env de UNA instalación la deja aceptar paquetes sin firma (decisión de su dueño; para quien
//     se construye sus propias versiones). BYTGON_UPDATE_FIRMA=exigir la exige aunque no tenga claves (no instalará nada).
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SG4_FIRMA_BUILD = '254.0';
export const ALG = 'ed25519';
const root = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const clavesFile = () => process.env.BYTGON_FIRMA_CLAVES || path.join(root(), 'lib', 'sg-firma-claves.json');
export const privadaFile = () => process.env.BYTGON_FIRMA_PRIVADA || path.join(root(), '.bytgon-sync', 'firma', 'clave.json');

/** JSON canónico: claves de objeto ordenadas, sin espacios (lo que se firma y lo que se comprueba es siempre el mismo texto). */
export function canon(x) {
  if (x === null || typeof x !== 'object') return JSON.stringify(x);
  if (Array.isArray(x)) return '[' + x.map((v) => canon(v === undefined ? null : v)).join(',') + ']';
  return '{' + Object.keys(x).filter((k) => x[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(x[k])).join(',') + '}';
}
/** Lo que se firma de un VERSION-SEMILLA.json: todo menos la propia firma, con un prefijo de dominio. */
export function mensaje(meta) { const m = { ...(meta || {}) }; delete m.firma; return Buffer.from('bytgon-actualizacion-v1\n' + canon(m), 'utf8'); }

const pubFromRaw = (b64) => crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(String(b64), 'base64')]), format: 'der', type: 'spki' });
export const rawFromPub = (keyObj) => keyObj.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
export const kidOf = (rawB64) => crypto.createHash('sha256').update(Buffer.from(String(rawB64), 'base64')).digest('hex').slice(0, 16);

/** Las claves públicas en las que confía ESTA instalación: [{ kid, pub }] (las que no se pueden leer se ignoran). */
export function claves() {
  let j = null; try { j = JSON.parse(fs.readFileSync(clavesFile(), 'utf8')); } catch { return []; }
  const out = [];
  for (const c of (j && Array.isArray(j.claves) ? j.claves : [])) {
    try { const pub = String(c.pub || ''); if (Buffer.from(pub, 'base64').length !== 32) continue; pubFromRaw(pub); out.push({ kid: kidOf(pub), pub, nota: String(c.nota || '').slice(0, 120) }); } catch { /* mal escrita: no cuenta */ }
  }
  return out;
}
/** ¿Exige esta instalación la firma? */
export function exigida() {
  const m = String(process.env.BYTGON_UPDATE_FIRMA || '').trim().toLowerCase();
  if (/^(no|off|0|false)$/.test(m)) return false;
  if (m === 'exigir' || m === 'si' || m === 'sí') return true;
  return claves().length > 0;
}

/** Comprueba la firma de un VERSION-SEMILLA.json ya leído. → { ok, kid } | { ok:false, code, error } */
export function verificar(meta) {
  const f = meta && meta.firma;
  if (!f || typeof f !== 'object') return { ok: false, code: 'sin-firma', error: 'el paquete no lleva la firma de Bytgon' };
  if (String(f.alg || '') !== ALG) return { ok: false, code: 'firma-alg', error: 'firma de un tipo que no se acepta' };
  const ks = claves(); const k = ks.find((x) => x.kid === String(f.kid || ''));
  if (!k) return { ok: false, code: 'firma-clave', error: 'el paquete está firmado con una clave en la que esta instalación no confía' };
  let ok = false; try { ok = crypto.verify(null, mensaje(meta), pubFromRaw(k.pub), Buffer.from(String(f.sig || ''), 'base64')); } catch { ok = false; }
  return ok ? { ok: true, kid: k.kid } : { ok: false, code: 'firma-mala', error: 'la firma del paquete no es válida (lo han cambiado después de firmarlo)' };
}

/** La clave privada de esta instalación, si la hay (solo en la central que publica). */
export function privada() {
  try {
    const j = JSON.parse(fs.readFileSync(privadaFile(), 'utf8'));
    const key = crypto.createPrivateKey(String(j.privada || ''));
    const raw = rawFromPub(crypto.createPublicKey(key));
    return { key, kid: kidOf(raw), pub: raw };
  } catch { return null; }
}
/** Firma un VERSION-SEMILLA.json (devuelve el campo «firma») o null si aquí no hay clave privada. */
export function firmar(meta, p = privada()) {
  if (!p) return null;
  const sig = crypto.sign(null, mensaje(meta), p.key).toString('base64');
  return { alg: ALG, kid: p.kid, sig };
}
/** Estado para la API y los avisos (nada secreto). */
export function estado() {
  const ks = claves(); const p = privada();
  return { build: SG4_FIRMA_BUILD, claves: ks.map((k) => ({ kid: k.kid, nota: k.nota })), exigida: exigida(), puede_firmar: !!p, kid_firma: p ? p.kid : null, firma_de_confianza: !!(p && ks.some((k) => k.kid === p.kid)) };
}
/** Crea un par de claves nuevo: la privada en su archivo (0600) y la pública añadida a las de confianza. No pisa una privada que ya exista. */
export function crear({ nota = 'principal', privadaEn = privadaFile(), clavesEn = clavesFile(), forzar = false } = {}) {
  if (fs.existsSync(privadaEn) && !forzar) throw Object.assign(new Error('ya hay una clave privada en ' + privadaEn + ' (no se pisa)'), { code: 'existe' });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pub = rawFromPub(publicKey); const kid = kidOf(pub);
  fs.mkdirSync(path.dirname(privadaEn), { recursive: true, mode: 0o700 });
  const tmp = privadaEn + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ alg: ALG, kid, nota, creada: new Date().toISOString(), privada: privateKey.export({ format: 'pem', type: 'pkcs8' }) }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, privadaEn);
  let j = { claves: [] }; try { j = JSON.parse(fs.readFileSync(clavesEn, 'utf8')); if (!Array.isArray(j.claves)) j.claves = []; } catch { /* nuevo */ }
  if (!j.claves.some((c) => kidOf(c.pub) === kid)) j.claves.push({ pub, nota, alta: new Date().toISOString().slice(0, 10) });
  j.leeme = 'Claves PÚBLICAS con las que esta instalación comprueba la firma de cada actualización (lib/sg-firma.js). Viaja con Bytgon. La privada vive solo en la central que publica.';
  fs.mkdirSync(path.dirname(clavesEn), { recursive: true });
  fs.writeFileSync(clavesEn, JSON.stringify(j, null, 2) + '\n');
  return { kid, pub, privada: privadaEn, claves: clavesEn };
}

export default { canon, mensaje, claves, exigida, verificar, privada, firmar, estado, crear, kidOf, clavesFile, privadaFile, SG4_FIRMA_BUILD, ALG };

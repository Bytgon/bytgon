#!/usr/bin/env node
// instaladores/ci/semilla-y-servidor.mjs — para las pruebas: empaqueta ESTA copia del código como semilla y hace de bytgon.com.
//   node instaladores/ci/semilla-y-servidor.mjs [puerto]        (por defecto 4680; se queda escuchando)
// Sirve lo justo para los instaladores: /api/estado · /api/semilla · /instalar.sh · /instalar.ps1 · /instalar.cmd · /instalar-termux.sh
// (con la versión y la huella de la semilla escritas dentro, como hace el servicio de verdad). Solo escucha en 127.0.0.1.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import zlib from 'node:zlib'; import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'); const PUERTO = Number(process.argv[2]) || 4680;
const FUERA = new Set(['.git', 'node_modules', 'memory', 'data', 'history', '.bytgon-sync', '.env', 'updates', 'tmp']);
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function archivos(dir, rel = '') { let out = []; for (const d of fs.readdirSync(dir, { withFileTypes: true })) { if (!rel && FUERA.has(d.name)) continue; if (d.name === 'node_modules' || d.name === '.git') continue; const r = rel ? rel + '/' + d.name : d.name; if (d.isDirectory()) out = out.concat(archivos(path.join(dir, d.name), r)); else if (d.isFile()) out.push(r); } return out; }
function zip(lista) {
  const partes = []; const central = []; let off = 0;
  for (const rel of lista.sort()) {
    const data = fs.readFileSync(path.join(RAIZ, rel)); const name = Buffer.from(rel, 'utf8'); const crc = crc32(data); let st = data, m = 0;
    if (data.length > 256) { const d = zlib.deflateRawSync(data, { level: 6 }); if (d.length < data.length) { st = d; m = 8; } }
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(m, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(st.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    partes.push(lh, name, st); central.push({ name, crc, c: st.length, u: data.length, m, off }); off += 30 + name.length + st.length;
  }
  const cd = off;
  for (const e of central) { const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(e.m, 10); ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(e.crc, 16); ch.writeUInt32LE(e.c, 20); ch.writeUInt32LE(e.u, 24); ch.writeUInt16LE(e.name.length, 28); ch.writeUInt32LE(e.off, 42); partes.push(ch, e.name); off += 46 + e.name.length; }
  const eo = Buffer.alloc(22); eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(central.length, 8); eo.writeUInt16LE(central.length, 10); eo.writeUInt32LE(off - cd, 12); eo.writeUInt32LE(cd, 16); partes.push(eo);
  return Buffer.concat(partes);
}
const lista = archivos(RAIZ); const SEM = zip(lista); const SHA = crypto.createHash('sha256').update(SEM).digest('hex');
let VER = '0'; try { VER = String(JSON.parse(fs.readFileSync(path.join(RAIZ, 'VERSION-SEMILLA.json'), 'utf8')).version || '0'); } catch { /* una copia sin ficha */ }
const ORIGEN = 'http://127.0.0.1:' + PUERTO;
const guion = (n, clave) => fs.readFileSync(path.join(RAIZ, 'instaladores', n), 'utf8').replace(/__BYTGON_(ORIGEN|SEMILLA_VERSION|SEMILLA_SHA256|SEMILLA_BYTES|CLAVE|SESION_DOMINIO|HUEVO|LANG|SESION)__/g, (k) => ({ __BYTGON_ORIGEN__: ORIGEN, __BYTGON_SEMILLA_VERSION__: VER, __BYTGON_SEMILLA_SHA256__: SHA, __BYTGON_SEMILLA_BYTES__: String(SEM.length), __BYTGON_CLAVE__: /^[A-Za-z0-9._~-]{1,64}$/.test(clave) ? clave : '' }[k] || ''));
http.createServer((req, res) => {
  const u = new URL(req.url, ORIGEN); const p = u.pathname;
  if (p === '/api/estado') { const b = JSON.stringify({ ok: true, version: 'ci', descargas: 'abiertas', semilla: { version: VER, bytes: SEM.length, sha256: SHA } }); res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); return res.end(b); }
  if (p === '/api/semilla') { res.writeHead(200, { 'content-type': 'application/zip', 'content-length': SEM.length }); return res.end(req.method === 'HEAD' ? undefined : SEM); }
  const m = /^\/(instalar\.sh|instalar\.ps1|instalar\.cmd|instalar-termux\.sh)$/.exec(p);
  /* el de cmd, SIEMPRE con saltos CRLF (como el servicio de verdad): un checkout de git puede haberlos dejado en LF */
  if (m) { let t = guion(m[1], u.searchParams.get('clave') || ''); if (m[1] === 'instalar.cmd') t = t.replace(/\r?\n/g, '\r\n'); const b = Buffer.from(t, 'utf8'); res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-length': b.length }); return res.end(req.method === 'HEAD' ? undefined : b); }
  res.writeHead(404); res.end('no');
}).listen(PUERTO, '127.0.0.1', () => console.log(`servidor de pega en ${ORIGEN} · semilla ${VER}: ${lista.length} archivos, ${(SEM.length / 1048576).toFixed(1)} MB, sha256 ${SHA.slice(0, 16)}… (${os.platform()})`));

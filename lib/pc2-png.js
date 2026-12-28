// lib/pc2-png.js — CONTROL 2 · la miniatura de una captura PNG (sin dependencias)
// =====================================================================================================================
// El detector «misma acción, misma pantalla» compara miniaturas de 24×14 en grises. Lo normal es que la mande el
// dispositivo (contrato §5, `thumb`); si no la manda y la captura es un PNG corriente, se saca aquí: se descomprime con
// zlib, se deshacen los filtros de línea y se promedia cada celda. Solo PNG de 8 o 16 bits sin entrelazar (lo que da
// cualquier captura de pantalla); con cualquier otra cosa devuelve null y el detector se queda con la comparación exacta.
// =====================================================================================================================
import zlib from 'node:zlib';

export const THUMB_W = 24, THUMB_H = 14;
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Buffer de un PNG → { w, h } o null (sin descomprimir nada). */
export function pngSize(buf) { return buf && buf.length > 24 && buf.subarray(0, 8).equals(SIG) && buf.toString('ascii', 12, 16) === 'IHDR' ? { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) } : null; }

/** Buffer de un PNG → Buffer de 336 bytes (24×14 en grises, por filas), o null si no se puede. */
export function pngThumb(buf, { maxBytes = 96 * 1024 * 1024 } = {}) {
  try {
    if (!buf || buf.length < 57 || !buf.subarray(0, 8).equals(SIG)) return null;
    let off = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0, palette = null; const idat = [];
    while (off + 12 <= buf.length) {
      const len = buf.readUInt32BE(off); const tag = buf.toString('ascii', off + 4, off + 8); const data = buf.subarray(off + 8, off + 8 + len);
      if (tag === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
      else if (tag === 'PLTE') palette = data;
      else if (tag === 'IDAT') idat.push(data);
      else if (tag === 'IEND') break;
      off += 12 + len;
    }
    const ch = CHANNELS[type];
    if (!w || !h || !ch || interlace !== 0 || (depth !== 8 && depth !== 16) || (type === 3 && (depth !== 8 || !palette)) || !idat.length) return null;
    const bps = depth / 8; const bpp = ch * bps; const stride = w * bpp;
    if ((stride + 1) * h > maxBytes) return null;
    const raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * h + 64 });
    if (raw.length < (stride + 1) * h) return null;
    /* deshacer los filtros, línea a línea, sobre el propio búfer */
    let prev = null;
    for (let y = 0; y < h; y++) {
      const p = y * (stride + 1); const f = raw[p]; const line = raw.subarray(p + 1, p + 1 + stride);
      if (f === 1) { for (let i = bpp; i < stride; i++) line[i] = (line[i] + line[i - bpp]) & 255; }
      else if (f === 2) { if (prev) for (let i = 0; i < stride; i++) line[i] = (line[i] + prev[i]) & 255; }
      else if (f === 3) { for (let i = 0; i < stride; i++) line[i] = (line[i] + (((i >= bpp ? line[i - bpp] : 0) + (prev ? prev[i] : 0)) >> 1)) & 255; }
      else if (f === 4) { for (let i = 0; i < stride; i++) { const a = i >= bpp ? line[i - bpp] : 0, b = prev ? prev[i] : 0, c = i >= bpp && prev ? prev[i - bpp] : 0; const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); line[i] = (line[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; } }
      else if (f !== 0) return null;
      prev = line;
    }
    const gray = (x, y) => {
      const i = y * (stride + 1) + 1 + x * bpp;
      if (type === 0 || type === 4) return raw[i];
      if (type === 3) { const k = raw[i] * 3; return k + 2 < palette.length ? (palette[k] * 299 + palette[k + 1] * 587 + palette[k + 2] * 114) / 1000 : 0; }
      return (raw[i] * 299 + raw[i + bps] * 587 + raw[i + 2 * bps] * 114) / 1000;
    };
    const out = Buffer.alloc(THUMB_W * THUMB_H);
    for (let ty = 0; ty < THUMB_H; ty++) for (let tx = 0; tx < THUMB_W; tx++) {
      const x0 = Math.floor(tx * w / THUMB_W), x1 = Math.max(x0 + 1, Math.floor((tx + 1) * w / THUMB_W)); const y0 = Math.floor(ty * h / THUMB_H), y1 = Math.max(y0 + 1, Math.floor((ty + 1) * h / THUMB_H));
      const sx = Math.max(1, Math.floor((x1 - x0) / 8)), sy = Math.max(1, Math.floor((y1 - y0) / 8));   /* hasta 8×8 muestras por celda: de sobra para «¿ha cambiado?» */
      let sum = 0, n = 0; for (let y = y0; y < y1 && y < h; y += sy) for (let x = x0; x < x1 && x < w; x += sx) { sum += gray(x, y); n++; }
      out[ty * THUMB_W + tx] = n ? Math.round(sum / n) : 0;
    }
    return out;
  } catch { return null; }
}
export default { THUMB_W, THUMB_H, pngSize, pngThumb };

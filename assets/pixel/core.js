// assets/pixel/core.js — v226 · PIXEL LAB 2: el núcleo (sin pantalla; lo usan la página y el servidor, y se prueba en Node)
// ============================================================================
// Un dibujo es una rejilla pequeña (4–64 de lado), una paleta de hasta 255 colores y uno o más fotogramas.
//   en memoria   { v:2, id, name, w, h, fps, palette:['#rrggbb'…], frames:[{ ms, px:Int16Array(w*h) }] }   · px: índice de paleta, −1 = transparente
//   guardado     { v:2, id, name, w, h, fps, palette, frames:[{ ms, d:'<base64 de un byte por celda: índice+1, 0 = transparente>' }] }
//   formato 1    { w, h, cell, fps, frames:[[ '#rrggbb' | null … ]] }   (el del Pixel Lab de antes y el que lee la mascota del panel)
// Aquí viven: las herramientas (lápiz, línea, rectángulo, elipse, relleno, espejo, mover, voltear, girar, cambiar el tamaño),
// leer y escribir los tres formatos, pasar una imagen a rejilla y paleta, y exportar (RGBA para PNG, GIF animado, CSS).
// ============================================================================
export const PX_BUILD = '226.0';
export const MIN_SIDE = 4, MAX_SIDE = 64, MAX_FRAMES = 60, MAX_COLORS = 255, T = -1;
export const DEF_PALETTE = ['#1a1030', '#ffffff', '#7fd4ff', '#5cb0e6', '#3f6bd6', '#00bcd4', '#8ef0c0', '#2fa36b', '#f6c948', '#ff9800', '#e5484d', '#ff9ec4', '#b79bff', '#6b4a2b', '#8a93a6', '#2b3350'];
const clampI = (n, a, b) => Math.min(b, Math.max(a, n | 0));

/* ───────────────────────────── colores ───────────────────────────── */
/** '#abc', 'ABCDEF', 'rgb(1,2,3)' → '#rrggbb' en minúsculas; null si no es un color (o es «transparente»). */
export function normHex(c) {
  if (c == null) return null; let s = String(c).trim().toLowerCase(); if (!s || s === 'transparent' || s === 'none') return null;
  let m = /^#?([0-9a-f]{3})$/.exec(s); if (m) return '#' + m[1].split('').map((x) => x + x).join('');
  m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s); if (m) return (m[2] && parseInt(m[2], 16) < 128) ? null : '#' + m[1];
  m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) { if (m[4] != null) { const a = /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : parseFloat(m[4]); if (a < 0.5) return null; } return '#' + [m[1], m[2], m[3]].map((x) => clampI(+x, 0, 255).toString(16).padStart(2, '0')).join(''); }
  return null;
}
export const hexToRgb = (hex) => { const n = parseInt(String(hex).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const rgbToHex = (r, g, b) => '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
/** El color de la paleta más parecido (distancia con peso de luminosidad). */
export function nearestIndex(palette, hex) {
  const [r, g, b] = hexToRgb(hex); let best = -1, bd = Infinity;
  for (let i = 0; i < palette.length; i++) { const [pr, pg, pb] = hexToRgb(palette[i]); const d = 2 * (pr - r) ** 2 + 4 * (pg - g) ** 2 + 3 * (pb - b) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}
/** Índice de `hex` en la paleta del dibujo; si no está y cabe, lo añade; si no cabe, el más parecido. */
export function colorIndex(doc, hex) {
  const c = normHex(hex); if (!c) return T;
  let i = doc.palette.indexOf(c); if (i >= 0) return i;
  if (doc.palette.length < MAX_COLORS) { doc.palette.push(c); return doc.palette.length - 1; }
  return nearestIndex(doc.palette, c);
}

/* ───────────────────────────── el documento ───────────────────────────── */
export function newDoc({ w = 16, h = 16, name = 'Mi dibujo', palette = DEF_PALETTE, fps = 4 } = {}) {
  w = clampI(w, MIN_SIDE, MAX_SIDE); h = clampI(h, MIN_SIDE, MAX_SIDE);
  return { v: 2, id: '', name: String(name || 'Mi dibujo').slice(0, 60), w, h, fps: clampI(fps, 1, 30), palette: palette.map(normHex).filter(Boolean).slice(0, MAX_COLORS), frames: [{ ms: 0, px: new Int16Array(w * h).fill(T) }] };
}
export function cloneDoc(doc) { return { ...doc, palette: doc.palette.slice(), frames: doc.frames.map((f) => ({ ms: f.ms | 0, px: f.px.slice() })) }; }
export const frameMs = (doc, i) => { const f = doc.frames[i]; return (f && f.ms > 0) ? f.ms : Math.round(1000 / Math.max(1, doc.fps || 4)); };
export const totalMs = (doc) => doc.frames.reduce((a, f, i) => a + frameMs(doc, i), 0);
/** ¿Está vacío (todo transparente)? */
export const isBlank = (px) => { for (let i = 0; i < px.length; i++) if (px[i] !== T) return false; return true; };

/* ───────────────────────────── herramientas (todas sobre un fotograma) ───────────────────────────── */
/** Pinta una celda (y su espejo horizontal si `mirror`). Devuelve true si cambió algo. */
export function setPx(px, w, h, x, y, v, mirror = false) {
  let ch = false;
  if (x >= 0 && y >= 0 && x < w && y < h) { const i = y * w + x; if (px[i] !== v) { px[i] = v; ch = true; } }
  if (mirror) { const mx = w - 1 - x; if (mx !== x && mx >= 0 && y >= 0 && mx < w && y < h) { const i = y * w + mx; if (px[i] !== v) { px[i] = v; ch = true; } } }
  return ch;
}
/** Línea de (x0,y0) a (x1,y1), sin huecos (Bresenham). */
export function line(px, w, h, x0, y0, x1, y1, v, mirror = false) {
  x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0; let ch = false;
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1; let err = dx + dy;
  for (let guard = 0; guard < 4096; guard++) {
    if (setPx(px, w, h, x0, y0, v, mirror)) ch = true;
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return ch;
}
export function rect(px, w, h, x0, y0, x1, y1, v, fill = false, mirror = false) {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1); let ch = false;
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) if (fill || y === ay || y === by || x === ax || x === bx) if (setPx(px, w, h, x, y, v, mirror)) ch = true;
  return ch;
}
/** Elipse inscrita en el rectángulo (x0,y0)-(x1,y1). */
export function ellipse(px, w, h, x0, y0, x1, y1, v, fill = false, mirror = false) {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1); let ch = false;
  const rx = (bx - ax) / 2, ry = (by - ay) / 2, cx = ax + rx, cy = ay + ry;
  if (rx < 0.5 || ry < 0.5) return rect(px, w, h, ax, ay, bx, by, v, true, mirror);
  const inside = (x, y) => ((x - cx) / (rx + 0.5)) ** 2 + ((y - cy) / (ry + 0.5)) ** 2 <= 1;
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) {
    if (!inside(x, y)) continue;
    if (fill || !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) if (setPx(px, w, h, x, y, v, mirror)) ch = true;
  }
  return ch;
}
/** Relleno de la zona contigua (4 vecinos) del mismo color. */
export function flood(px, w, h, x, y, v) {
  if (x < 0 || y < 0 || x >= w || y >= h) return false; const from = px[y * w + x]; if (from === v) return false;
  const stack = [y * w + x]; px[y * w + x] = v;
  while (stack.length) { const i = stack.pop(); const cx = i % w, cy = (i / w) | 0;
    if (cx > 0 && px[i - 1] === from) { px[i - 1] = v; stack.push(i - 1); }
    if (cx < w - 1 && px[i + 1] === from) { px[i + 1] = v; stack.push(i + 1); }
    if (cy > 0 && px[i - w] === from) { px[i - w] = v; stack.push(i - w); }
    if (cy < h - 1 && px[i + w] === from) { px[i + w] = v; stack.push(i + w); }
  }
  return true;
}
/** Cambia un color por otro en todo el fotograma. */
export function replaceColor(px, from, to) { let n = 0; for (let i = 0; i < px.length; i++) if (px[i] === from) { px[i] = to; n++; } return n; }
/** Desplaza el dibujo (lo que sale por un lado entra por el otro). */
export function shift(px, w, h, dx, dy) {
  const out = new Int16Array(w * h); dx = ((dx % w) + w) % w; dy = ((dy % h) + h) % h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[((y + dy) % h) * w + ((x + dx) % w)] = px[y * w + x];
  return out;
}
export function flip(px, w, h, horizontal = true) {
  const out = new Int16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[(horizontal ? y : h - 1 - y) * w + (horizontal ? w - 1 - x : x)] = px[y * w + x];
  return out;
}
/** Gira 90° a la derecha. Devuelve { px, w, h } (ancho y alto se intercambian). */
export function rotate(px, w, h) {
  const out = new Int16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + (h - 1 - y)] = px[y * w + x];
  return { px: out, w: h, h: w };
}
/** Recorta un rectángulo: devuelve { px, w, h, x, y } (copia) y, si `clear`, lo deja transparente en el original. */
export function cut(px, w, h, x0, y0, x1, y1, clear = false) {
  const ax = clampI(Math.min(x0, x1), 0, w - 1), bx = clampI(Math.max(x0, x1), 0, w - 1), ay = clampI(Math.min(y0, y1), 0, h - 1), by = clampI(Math.max(y0, y1), 0, h - 1);
  const sw = bx - ax + 1, sh = by - ay + 1; const out = new Int16Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) { const i = (ay + y) * w + ax + x; out[y * sw + x] = px[i]; if (clear) px[i] = T; }
  return { px: out, w: sw, h: sh, x: ax, y: ay };
}
/** Pega un recorte en (x,y); lo transparente del recorte no tapa. */
export function paste(px, w, h, sel, x, y) {
  let ch = false;
  for (let sy = 0; sy < sel.h; sy++) for (let sx = 0; sx < sel.w; sx++) { const v = sel.px[sy * sel.w + sx]; if (v === T) continue; const tx = x + sx, ty = y + sy; if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue; if (px[ty * w + tx] !== v) { px[ty * w + tx] = v; ch = true; } }
  return ch;
}
/** Cambia el tamaño del lienzo conservando el dibujo (centrado o desde la esquina). Devuelve un documento nuevo. */
export function resizeDoc(doc, w, h, anchor = 'center') {
  w = clampI(w, MIN_SIDE, MAX_SIDE); h = clampI(h, MIN_SIDE, MAX_SIDE);
  const ox = anchor === 'corner' ? 0 : Math.floor((w - doc.w) / 2), oy = anchor === 'corner' ? 0 : Math.floor((h - doc.h) / 2);
  const out = cloneDoc(doc); out.w = w; out.h = h;
  out.frames = doc.frames.map((f) => { const px = new Int16Array(w * h).fill(T);
    for (let y = 0; y < doc.h; y++) for (let x = 0; x < doc.w; x++) { const tx = x + ox, ty = y + oy; if (tx >= 0 && ty >= 0 && tx < w && ty < h) px[ty * w + tx] = f.px[y * doc.w + x]; }
    return { ms: f.ms | 0, px }; });
  return out;
}
/** Quita de la paleta los colores que ningún fotograma usa (y recoloca los índices). `keep` = índices que se conservan aunque no se usen. */
export function compactPalette(doc, keep = []) {
  const used = new Set(keep); for (const f of doc.frames) for (let i = 0; i < f.px.length; i++) if (f.px[i] !== T) used.add(f.px[i]);
  const map = new Map(); const pal = [];
  doc.palette.forEach((c, i) => { if (used.has(i)) { map.set(i, pal.length); pal.push(c); } });
  for (const f of doc.frames) for (let i = 0; i < f.px.length; i++) if (f.px[i] !== T) f.px[i] = map.get(f.px[i]);
  doc.palette = pal; return map;
}

/* ───────────────────────────── base64 (igual en el navegador y en Node) ───────────────────────────── */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function b64enc(u8) {
  let out = ''; const n = u8.length;
  for (let i = 0; i < n; i += 3) { const a = u8[i], b = i + 1 < n ? u8[i + 1] : 0, c = i + 2 < n ? u8[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < n ? B64[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < n ? B64[c & 63] : '='); }
  return out;
}
export function b64dec(s) {
  s = String(s || '').replace(/[^A-Za-z0-9+/]/g, ''); const n = Math.floor(s.length * 3 / 4); const out = new Uint8Array(n); let o = 0;
  for (let i = 0; i < s.length; i += 4) { const a = B64.indexOf(s[i]), b = B64.indexOf(s[i + 1] || 'A'), c = B64.indexOf(s[i + 2] || 'A'), d = B64.indexOf(s[i + 3] || 'A');
    if (o < n) out[o++] = (a << 2) | (b >> 4); if (o < n && i + 2 < s.length) out[o++] = ((b & 15) << 4) | (c >> 2); if (o < n && i + 3 < s.length) out[o++] = ((c & 3) << 6) | d; }
  return out.subarray(0, o);
}

/* ───────────────────────────── leer y escribir ───────────────────────────── */
export function packFrame(px) { const u = new Uint8Array(px.length); for (let i = 0; i < px.length; i++) u[i] = px[i] < 0 ? 0 : px[i] + 1; return b64enc(u); }
export function unpackFrame(d, n, colors) { const u = b64dec(d); const px = new Int16Array(n).fill(T); for (let i = 0; i < n && i < u.length; i++) { const v = u[i] - 1; px[i] = (v >= 0 && v < colors) ? v : T; } return px; }
/** Documento → lo que se guarda. */
export function toJSON(doc) {
  return { v: 2, id: doc.id || '', name: String(doc.name || '').slice(0, 60), w: doc.w, h: doc.h, fps: clampI(doc.fps || 4, 1, 30), palette: doc.palette.slice(), frames: doc.frames.map((f) => ({ ms: f.ms | 0, d: packFrame(f.px) })) };
}
/** ¿Es un dibujo válido (en formato 2 o en el de antes)? Devuelve '' o el motivo. */
export function problem(o) {
  if (!o || typeof o !== 'object') return 'no es un dibujo';
  const w = o.w | 0, h = (o.h | 0) || w;
  if (w < MIN_SIDE || h < MIN_SIDE || w > MAX_SIDE || h > MAX_SIDE) return 'el tamaño tiene que estar entre ' + MIN_SIDE + ' y ' + MAX_SIDE + ' de lado';
  if (!Array.isArray(o.frames) || !o.frames.length) return 'no tiene fotogramas'; if (o.frames.length > MAX_FRAMES) return 'tiene más de ' + MAX_FRAMES + ' fotogramas';
  if (o.v === 2) { if (!Array.isArray(o.palette) || o.palette.length > MAX_COLORS) return 'la paleta no es válida'; if (o.palette.some((c) => !normHex(c))) return 'la paleta lleva algo que no es un color';
    for (const f of o.frames) { if (!f || typeof f.d !== 'string' || f.d.length > Math.ceil(w * h * 4 / 3) + 8) return 'un fotograma no tiene los datos que tocan'; } }
  else { for (const f of o.frames) if (!Array.isArray(f) || f.length !== w * h) return 'un fotograma no tiene ' + (w * h) + ' celdas'; }
  return '';
}
/** Lo guardado (formato 2) o un dibujo del Pixel Lab de antes (formato 1) → documento en memoria. Lanza si no vale. */
export function fromJSON(o) {
  const why = problem(o); if (why) throw new Error(why);
  const w = o.w | 0, h = (o.h | 0) || w;
  if (o.v === 2) {
    const palette = o.palette.map(normHex);
    return { v: 2, id: String(o.id || ''), name: String(o.name || 'Mi dibujo').slice(0, 60), w, h, fps: clampI(o.fps || 4, 1, 30), palette, frames: o.frames.map((f) => ({ ms: clampI(f.ms || 0, 0, 10000), px: unpackFrame(f.d, w * h, palette.length) })) };
  }
  const doc = { v: 2, id: String(o.id || ''), name: String(o.name || 'Mi dibujo').slice(0, 60), w, h, fps: clampI(o.fps || 4, 1, 30), palette: [], frames: [] };
  if (Array.isArray(o.palette)) for (const c of o.palette) { const x = normHex(c); if (x && doc.palette.indexOf(x) < 0 && doc.palette.length < MAX_COLORS) doc.palette.push(x); }
  for (const f of o.frames) { const px = new Int16Array(w * h).fill(T); for (let i = 0; i < w * h; i++) { const c = normHex(f[i]); if (c) px[i] = colorIndex(doc, c); } doc.frames.push({ ms: 0, px }); }
  if (Array.isArray(o.durs)) o.durs.forEach((ms, i) => { if (doc.frames[i]) doc.frames[i].ms = clampI(ms, 0, 10000); });
  return doc;
}
/** Documento → formato 1 (el que entiende la mascota del panel): colores por celda, y la duración de cada fotograma en `durs`. */
export function toV1(doc, cell = 10) {
  return { w: doc.w, h: doc.h, cell, fps: clampI(doc.fps || 4, 1, 30), name: doc.name || '', frames: doc.frames.map((f) => Array.from(f.px, (v) => (v === T ? null : doc.palette[v] || null))), durs: doc.frames.map((f, i) => frameMs(doc, i)), palette: doc.palette.slice() };
}

/* ───────────────────────────── imágenes ───────────────────────────── */
/** Un fotograma como RGBA (para un <canvas> o un PNG), ampliado `scale` veces. */
export function toRGBA(doc, fi = 0, scale = 1) {
  scale = clampI(scale, 1, 64); const W = doc.w * scale, H = doc.h * scale; const data = new Uint8ClampedArray(W * H * 4); const px = doc.frames[fi].px;
  const rgb = doc.palette.map(hexToRgb);
  for (let y = 0; y < doc.h; y++) for (let x = 0; x < doc.w; x++) { const v = px[y * doc.w + x]; if (v === T) continue; const c = rgb[v]; if (!c) continue;
    for (let sy = 0; sy < scale; sy++) { let o = ((y * scale + sy) * W + x * scale) * 4; for (let sx = 0; sx < scale; sx++) { data[o++] = c[0]; data[o++] = c[1]; data[o++] = c[2]; data[o++] = 255; } } }
  return { width: W, height: H, data };
}
/** Reduce una imagen RGBA (sw×sh) a una rejilla w×h tomando el punto central de cada celda (sin suavizar: es pixel-art). */
export function downscale(rgba, sw, sh, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = Math.min(sw - 1, Math.floor((x + 0.5) * sw / w)), sy = Math.min(sh - 1, Math.floor((y + 0.5) * sh / h)); const s = (sy * sw + sx) * 4, o = (y * w + x) * 4; out[o] = rgba[s]; out[o + 1] = rgba[s + 1]; out[o + 2] = rgba[s + 2]; out[o + 3] = rgba[s + 3]; }
  return out;
}
/** RGBA (w×h) → índices sobre la paleta del documento (añade los colores que falten; si no caben, el más parecido). Transparente si alfa < 128. */
export function fromRGBA(doc, rgba, w, h) {
  const px = new Int16Array(w * h).fill(T); const count = new Map();
  for (let i = 0; i < w * h; i++) { if (rgba[i * 4 + 3] < 128) continue; const hex = rgbToHex(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]); count.set(hex, (count.get(hex) || 0) + 1); }
  /* los más usados primero: si la imagen trae más colores de los que caben, se conservan los importantes */
  const order = Array.from(count.entries()).sort((a, b) => b[1] - a[1]).map((e) => e[0]); const idx = new Map();
  for (const hex of order) idx.set(hex, colorIndex(doc, hex));
  for (let i = 0; i < w * h; i++) { if (rgba[i * 4 + 3] < 128) continue; px[i] = idx.get(rgbToHex(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2])); }
  return px;
}
/** Los colores que más pesan en una imagen (para «sacar la paleta de mi avatar»): hasta `n`, agrupando los casi iguales. */
export function dominantColors(rgba, n = 12) {
  const buckets = new Map();
  for (let i = 0; i < rgba.length; i += 4) { if (rgba[i + 3] < 128) continue; const k = ((rgba[i] >> 4) << 8) | ((rgba[i + 1] >> 4) << 4) | (rgba[i + 2] >> 4); let b = buckets.get(k); if (!b) { b = [0, 0, 0, 0]; buckets.set(k, b); } b[0] += rgba[i]; b[1] += rgba[i + 1]; b[2] += rgba[i + 2]; b[3]++; }
  const all = Array.from(buckets.values()).sort((a, b) => b[3] - a[3]).map((b) => [Math.round(b[0] / b[3]), Math.round(b[1] / b[3]), Math.round(b[2] / b[3]), b[3]]);
  const out = [];
  for (const c of all) { if (out.length >= n) break; if (out.some((o) => (o[0] - c[0]) ** 2 + (o[1] - c[1]) ** 2 + (o[2] - c[2]) ** 2 < 40 * 40)) continue; out.push(c); }
  return out.map((c) => rgbToHex(c[0], c[1], c[2]));
}

/* ───────────────────────────── GIF animado ───────────────────────────── */
function lzwEncode(indexes, minCode) {
  const out = []; let cur = 0, bits = 0; const emit = (code, size) => { cur |= code << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>= 8; bits -= 8; } };
  const CLEAR = 1 << minCode, END = CLEAR + 1; let size = minCode + 1, next = END + 1; let dict = new Map();
  emit(CLEAR, size); let prev = indexes[0];
  for (let i = 1; i < indexes.length; i++) { const k = indexes[i]; const key = prev * 4096 + k; const hit = dict.get(key);
    if (hit !== undefined) { prev = hit; continue; }
    emit(prev, size); if (next < 4096) { dict.set(key, next++); if (next > (1 << size) && size < 12) size++; } else { emit(CLEAR, size); dict = new Map(); size = minCode + 1; next = END + 1; }
    prev = k; }
  emit(prev, size); emit(END, size); if (bits > 0) out.push(cur & 255);
  return out;
}
/** El dibujo como GIF animado (transparencia incluida), ampliado `scale` veces. Devuelve Uint8Array. */
export function encodeGif(doc, { scale = 8, loop = true } = {}) {
  scale = clampI(scale, 1, 32); const W = doc.w * scale, H = doc.h * scale;
  const colors = doc.palette.length + 1; let bitsN = 1; while ((1 << bitsN) < colors) bitsN++; const tableSize = 1 << bitsN; const TR = doc.palette.length;   /* el último índice usado = transparente */
  const out = []; const w16 = (n) => { out.push(n & 255, (n >> 8) & 255); }; const str = (s) => { for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); };
  str('GIF89a'); w16(W); w16(H); out.push(0x80 | ((bitsN - 1) << 4) | (bitsN - 1), TR, 0);
  for (let i = 0; i < tableSize; i++) { const c = i < doc.palette.length ? hexToRgb(doc.palette[i]) : [0, 0, 0]; out.push(c[0], c[1], c[2]); }
  if (loop && doc.frames.length > 1) { out.push(0x21, 0xff, 11); str('NETSCAPE2.0'); out.push(3, 1, 0, 0, 0); }
  const minCode = Math.max(2, bitsN);
  doc.frames.forEach((f, fi) => {
    out.push(0x21, 0xf9, 4, 0x09); w16(Math.max(2, Math.round(frameMs(doc, fi) / 10))); out.push(TR, 0);   /* 0x09: restaurar el fondo + hay transparente */
    out.push(0x2c); w16(0); w16(0); w16(W); w16(H); out.push(0);
    const idx = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) { const row = ((y / scale) | 0) * doc.w; for (let x = 0; x < W; x++) { const v = f.px[row + ((x / scale) | 0)]; idx[y * W + x] = v === T ? TR : v; } }
    out.push(minCode); const data = lzwEncode(idx, minCode);
    for (let i = 0; i < data.length; i += 255) { const n = Math.min(255, data.length - i); out.push(n); for (let j = 0; j < n; j++) out.push(data[i + j]); }
    out.push(0);
  });
  out.push(0x3b); return Uint8Array.from(out);
}
/** Lee un GIF (animado o no): { w, h, frames:[{ ms, rgba }] } con cada fotograma ya compuesto. Lanza si no es un GIF. */
export function decodeGif(bytes, { maxFrames = MAX_FRAMES } = {}) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); let p = 0;
  const sig = String.fromCharCode(...b.subarray(0, 6)); if (sig !== 'GIF89a' && sig !== 'GIF87a') throw new Error('no es un GIF');
  const r16 = () => { const v = b[p] | (b[p + 1] << 8); p += 2; return v; }; p = 6;
  const W = r16(), H = r16(); const flags = b[p++]; p += 2; if (!W || !H || W > 4096 || H > 4096) throw new Error('GIF de tamaño no admitido');
  const readTable = (n) => { const t = []; for (let i = 0; i < n; i++) { t.push([b[p], b[p + 1], b[p + 2]]); p += 3; } return t; };
  let gct = null; if (flags & 0x80) gct = readTable(1 << ((flags & 7) + 1));
  const frames = []; let delay = 100, trans = -1, disposal = 0; const canvas = new Uint8ClampedArray(W * H * 4); let prevCanvas = null;
  const subBlocks = () => { const parts = []; let total = 0; for (;;) { const n = b[p++]; if (!n || p > b.length) break; parts.push(b.subarray(p, p + n)); total += n; p += n; } const out = new Uint8Array(total); let o = 0; for (const x of parts) { out.set(x, o); o += x.length; } return out; };
  while (p < b.length) {
    const blk = b[p++];
    if (blk === 0x3b) break;
    if (blk === 0x21) { const label = b[p++];
      if (label === 0xf9) { p++; const f = b[p++]; delay = r16() * 10; const ti = b[p++]; p++; trans = (f & 1) ? ti : -1; disposal = (f >> 2) & 7; }
      else subBlocks();
      continue; }
    if (blk !== 0x2c) break;
    const x0 = r16(), y0 = r16(), fw = r16(), fh = r16(); const lf = b[p++]; let table = gct; if (lf & 0x80) table = readTable(1 << ((lf & 7) + 1)); const interlaced = !!(lf & 0x40);
    if (!table) throw new Error('GIF sin paleta');
    const minCode = b[p++]; const data = subBlocks();
    /* descompresión LZW */
    const idx = new Uint8Array(fw * fh); let o = 0; const CLEAR = 1 << minCode, END = CLEAR + 1; let size = minCode + 1, next = END + 1; let cur = 0, bits = 0, dp = 0, prev = -1;
    const pre = new Int32Array(4096), suf = new Uint8Array(4096), stack = new Uint8Array(4097); let first = 0;
    for (let i = 0; i < CLEAR; i++) suf[i] = i;
    while (o < idx.length) {
      while (bits < size && dp < data.length) { cur |= data[dp++] << bits; bits += 8; }
      if (bits < size) break; let code = cur & ((1 << size) - 1); cur >>= size; bits -= size;
      if (code === CLEAR) { size = minCode + 1; next = END + 1; prev = -1; continue; } if (code === END) break;
      if (prev === -1) { idx[o++] = suf[code]; prev = code; first = suf[code]; continue; }
      const inCode = code; let sp = 0;
      if (code >= next) { stack[sp++] = first; code = prev; }
      while (code >= CLEAR) { stack[sp++] = suf[code]; code = pre[code]; if (sp > 4096) throw new Error('GIF dañado'); }
      first = suf[code]; stack[sp++] = first;
      if (next < 4096) { pre[next] = prev; suf[next] = first; next++; if (next === (1 << size) && size < 12) size++; }
      prev = inCode; while (sp > 0 && o < idx.length) idx[o++] = stack[--sp];
    }
    if (disposal === 3) prevCanvas = canvas.slice();
    const rows = []; if (interlaced) { for (const [st, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = st; y < fh; y += step) rows.push(y); } else for (let y = 0; y < fh; y++) rows.push(y);
    for (let ry = 0; ry < fh; ry++) { const y = rows[ry] + y0; if (y < 0 || y >= H) continue; for (let x = 0; x < fw; x++) { const tx = x + x0; if (tx < 0 || tx >= W) continue; const v = idx[ry * fw + x]; if (v === trans) continue; const c = table[v] || [0, 0, 0]; const q = (y * W + tx) * 4; canvas[q] = c[0]; canvas[q + 1] = c[1]; canvas[q + 2] = c[2]; canvas[q + 3] = 255; } }
    frames.push({ ms: Math.max(20, delay || 100), rgba: canvas.slice() });
    if (frames.length >= maxFrames) break;
    if (disposal === 2) { for (let y = y0; y < y0 + fh && y < H; y++) for (let x = x0; x < x0 + fw && x < W; x++) { const q = (y * W + x) * 4; canvas[q] = canvas[q + 1] = canvas[q + 2] = canvas[q + 3] = 0; } }
    else if (disposal === 3 && prevCanvas) canvas.set(prevCanvas);
    delay = 100; trans = -1; disposal = 0;
  }
  if (!frames.length) throw new Error('el GIF no tiene imágenes');
  return { w: W, h: H, frames };
}

/* ───────────────────────────── CSS (dibujo hecho con sombras, sin imágenes) ───────────────────────────── */
function shadows(doc, fi, cell) { const px = doc.frames[fi].px; const out = []; for (let i = 0; i < px.length; i++) { if (px[i] === T) continue; out.push(((i % doc.w) * cell) + 'px ' + (((i / doc.w) | 0) * cell) + 'px 0 0 ' + doc.palette[px[i]]); } return out.join(',') || '0 0 0 0 transparent'; }
/** El dibujo como una regla CSS autosuficiente (un elemento de `cell` px con sombras; animado si hay más de un fotograma). */
export function toCss(doc, { cell = 8, name = 'pixel-art' } = {}) {
  const cls = String(name || 'pixel-art').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'pixel-art';
  let css = '.' + cls + '{display:block;width:' + cell + 'px;height:' + cell + 'px;margin:0 ' + ((doc.w - 1) * cell) + 'px ' + ((doc.h - 1) * cell) + 'px 0;box-shadow:' + shadows(doc, 0, cell) + (doc.frames.length > 1 ? ';animation:' + cls + ' ' + (totalMs(doc) / 1000) + 's steps(1,end) infinite' : '') + '}';
  if (doc.frames.length > 1) { const total = totalMs(doc); let at = 0, kf = ''; doc.frames.forEach((f, i) => { kf += (Math.round(at / total * 10000) / 100) + '%{box-shadow:' + shadows(doc, i, cell) + '}'; at += frameMs(doc, i); }); css += '\n@keyframes ' + cls + '{' + kf + '100%{box-shadow:' + shadows(doc, 0, cell) + '}}'; }
  return css;
}

/* ───────────────────────────── texto ↔ dibujo (para el agente) ───────────────────────────── */
const GLYPHS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Un fotograma como filas de texto: «.» transparente y un carácter por color; con su leyenda. */
export function toRows(doc, fi = 0) {
  const px = doc.frames[fi].px; const rows = [];
  for (let y = 0; y < doc.h; y++) { let r = ''; for (let x = 0; x < doc.w; x++) { const v = px[y * doc.w + x]; r += v === T ? '.' : (GLYPHS[v] || '?'); } rows.push(r); }
  const legend = {}; doc.palette.slice(0, GLYPHS.length).forEach((c, i) => { legend[GLYPHS[i]] = c; });
  return { rows, legend };
}
/** Filas de texto + leyenda { carácter: color } → fotograma (añade a la paleta lo que falte). «.» o espacio = transparente. */
export function fromRows(doc, rows, legend = {}) {
  const px = new Int16Array(doc.w * doc.h).fill(T); const idx = new Map();
  for (const k of Object.keys(legend || {})) { const c = normHex(legend[k]); if (c && k.length === 1) idx.set(k, colorIndex(doc, c)); }
  (rows || []).slice(0, doc.h).forEach((r, y) => { const s = String(r || ''); for (let x = 0; x < doc.w && x < s.length; x++) { const ch = s[x]; if (ch === '.' || ch === ' ') continue; if (idx.has(ch)) px[y * doc.w + x] = idx.get(ch); } });
  return px;
}

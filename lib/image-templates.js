// lib/image-templates.js — Bytgon Image Studio 2 · plantillas REALES (ims-2) con contenido y «slots» rellenables por el agente.
// Cada plantilla devuelve un documento completo; los slots (title, subtitle, body, cta, image, logo, date, name, price, tag…)
// se marcan en las capas con `slot`, y OPS.fill_slot(doc,{slot,text|src|color}) los rellena. Fuentes del pack OFL de la casa.
import { createDoc, applyOps, solid, linear, dropShadow, findLayer, artboards } from '../assets/image-studio/model.js';

const F = { display: 'Montserrat', serif: 'Playfair Display', sans: 'Inter', condensed: 'Bebas Neue', script: 'Pacifico', mono: 'JetBrains Mono', round: 'Fredoka' };
export const TEMPLATES = [
  { id: 'ig_post', name: 'Post Instagram · cita', w: 1080, h: 1080, group: 'Redes', desc: 'Fondo degradado, cita grande y firma', build: igPost },
  { id: 'ig_story', name: 'Story / Reel · promo', w: 1080, h: 1920, group: 'Redes', desc: 'Zonas seguras, foto, titular y botón', build: igStory },
  { id: 'yt_thumb', name: 'Miniatura YouTube', w: 1280, h: 720, group: 'Redes', desc: 'Titular impactante, foto recortada y etiqueta', build: ytThumb },
  { id: 'x_banner', name: 'Cabecera X / LinkedIn', w: 1500, h: 500, group: 'Redes', desc: 'Marca, claim y zona segura del avatar', build: xBanner },
  { id: 'fb_cover', name: 'Portada Facebook', w: 1640, h: 924, group: 'Redes', desc: 'Foto de fondo, titular y logo', build: fbCover },
  { id: 'pinterest', name: 'Pin Pinterest', w: 1000, h: 1500, group: 'Redes', desc: 'Imagen alta, titular y marca', build: pinterestPin },
  { id: 'cartel', name: 'Cartel A3 · evento', w: 1191, h: 1684, group: 'Impresión', desc: 'Título, fecha, lugar, foto y detalles', build: poster },
  { id: 'tarjeta', name: 'Tarjeta de visita', w: 1050, h: 600, group: 'Impresión', desc: 'Nombre, cargo, contacto y marca', build: businessCard },
  { id: 'flyer', name: 'Flyer A5 · oferta', w: 1240, h: 1748, group: 'Impresión', desc: 'Oferta destacada, precio y condiciones', build: flyer },
  { id: 'presentacion', name: 'Diapositiva 16:9 · portada', w: 1920, h: 1080, group: 'Presentación', desc: 'Título, subtítulo, autor y bloque de color', build: slideCover },
  { id: 'logo', name: 'Logo · marca + símbolo', w: 1024, h: 1024, group: 'Marca', desc: 'Símbolo geométrico y wordmark editable', build: logoMark },
  { id: 'storyboard', name: 'Storyboard 6 viñetas', w: 1920, h: 1080, group: 'Creación', desc: 'Seis cuadros numerados con notas', build: storyboard },
  { id: 'personaje', name: 'Ficha de personaje', w: 1600, h: 1000, group: 'Creación', desc: 'Tres vistas, nombre y rasgos', build: characterSheet },
  { id: 'moodboard', name: 'Moodboard 3×2', w: 1600, h: 1100, group: 'Creación', desc: 'Rejilla de imágenes y paleta', build: moodboard },
  { id: 'blank', name: 'En blanco', w: 1080, h: 1080, group: 'Básico', desc: 'Una mesa vacía', build: (o) => createDoc({ ...o }) },
];
export const TEMPLATE_IDS = TEMPLATES.map((t) => t.id);
export function templateList() { return TEMPLATES.map(({ build, ...t }) => t); }
export function buildTemplate(id, { name, brand = null, width, height, background } = {}) {
  const t = TEMPLATES.find((x) => x.id === id || x.id === String(id).replace(/^poster_ig$/, 'ig_post').replace(/^story$/, 'ig_story').replace(/^miniatura_yt$/, 'yt_thumb').replace(/^banner_x$/, 'x_banner')) || TEMPLATES.find((x) => x.id === 'blank');
  const doc = t.build({ name: name || t.name, width: width || t.w, height: height || t.h, background: background || '#ffffff', preset: t.id, brand });
  doc.template = t.id; doc.name = name || t.name;
  if (brand) { try { applyOps(doc, [{ op: 'apply_brand', brand, recolor: false }]); } catch {} }
  return doc;
}
/* ─── ayudas ─── */
function base(o, bg) { const d = createDoc({ name: o.name, width: o.width, height: o.height, background: bg || o.background || '#ffffff', preset: o.preset }); return d; }
function ops(doc, list) { const r = applyOps(doc, list); const bad = r.filter((x) => !x.ok); if (bad.length) throw new Error('plantilla: ' + JSON.stringify(bad[0])); return r; }
function slot(doc, id, name) { const L = findLayer(doc, id); if (L) L.slot = name; }
function text(id, slotName, t, x, y, w, size, extra = {}) { return { op: 'add_text', id, text: t, x, y, w, fontSize: size, fontFamily: extra.family || F.sans, fontWeight: extra.weight || 400, fill: extra.fill || '#0c0d0d', align: extra.align || 'left', lineHeight: extra.lineHeight || 1.15, letterSpacing: extra.letterSpacing || 0, name: extra.name || slotName, autoSize: 'auto-height', italic: !!extra.italic, props: extra.case ? { case: extra.case } : undefined, _slot: slotName }; }
function finish(doc, list) { const r = ops(doc, list); for (const [i, o] of list.entries()) if (o._slot && o.id) slot(doc, o.id, o._slot); return r; }
function photo(id, slotName, x, y, w, h, label = 'Arrastra aquí tu foto') { return [{ op: 'add_rect', id, x, y, w, h, fill: '#dfe4ee', r: 0, name: 'Foto (' + slotName + ')', _slot: slotName }, { op: 'add_text', id: id + '_hint', text: label, x: x + 20, y: y + h / 2 - 16, w: w - 40, fontSize: Math.max(18, Math.min(32, w / 18)), fill: '#5a6170', align: 'center', name: 'ayuda foto', fontFamily: F.sans }]; }
const GRAD_A = linear([{ offset: 0, color: '#0c36ad' }, { offset: 1, color: '#27d3f5' }], { x: 0, y: 0 }, { x: 1, y: 1 });
const GRAD_B = linear([{ offset: 0, color: '#7c3aed' }, { offset: 1, color: '#ee6fa8' }], { x: 0, y: 0 }, { x: 1, y: 1 });
const GRAD_C = linear([{ offset: 0, color: '#0f172a' }, { offset: 1, color: '#1e3a8a' }], { x: 0, y: 0 }, { x: 0, y: 1 });

/* ─── plantillas ─── */
function igPost(o) {
  const d = base(o, '#0c36ad'); const ab = artboards(d)[0]; ab.fills = [GRAD_A];
  finish(d, [
    { op: 'add_ellipse', id: 'deco1', x: 760, y: -140, w: 520, h: 520, fill: 'rgba(255,255,255,0.10)', name: 'círculo decorativo' },
    { op: 'add_ellipse', id: 'deco2', x: -200, y: 780, w: 520, h: 520, fill: 'rgba(255,255,255,0.08)', name: 'círculo decorativo 2' },
    text('quote', 'title', '“La creatividad es la inteligencia divirtiéndose.”', 100, 300, 880, 76, { family: F.serif, weight: 700, fill: '#ffffff', align: 'center', lineHeight: 1.12 }),
    text('author', 'subtitle', '— Albert Einstein', 100, 700, 880, 34, { family: F.sans, weight: 400, fill: 'rgba(255,255,255,0.85)', align: 'center' }),
    { op: 'add_rect', id: 'rule', x: 490, y: 650, w: 100, h: 4, fill: '#FFDA40', r: 2, name: 'línea' },
    text('handle', 'brand', '@tumarca', 100, 960, 880, 28, { family: F.sans, weight: 600, fill: '#ffffff', align: 'center', letterSpacing: 2, case: 'upper' }),
  ]);
  return d;
}
function igStory(o) {
  const d = base(o, '#0f172a'); const ab = artboards(d)[0]; ab.fills = [GRAD_C];
  finish(d, [
    ...photo('photo', 'image', 90, 330, 900, 820, 'Tu foto o vídeo aquí'),
    { op: 'add_rect', id: 'frame', x: 90, y: 330, w: 900, h: 820, fill: null, stroke: '#ffffff', strokeWidth: 6, r: 28, name: 'marco' },
    text('tag', 'tag', 'NUEVO', 90, 260, 300, 30, { family: F.sans, weight: 800, fill: '#FFDA40', letterSpacing: 4 }),
    text('title', 'title', 'Titular que engancha en dos líneas', 90, 1200, 900, 88, { family: F.display, weight: 800, fill: '#ffffff', lineHeight: 1.05 }),
    text('sub', 'subtitle', 'Una frase corta que explica la promo o la novedad.', 90, 1420, 900, 36, { family: F.sans, fill: 'rgba(255,255,255,0.85)' }),
    { op: 'add_rect', id: 'cta_bg', x: 90, y: 1560, w: 420, h: 96, fill: '#FFDA40', r: 48, name: 'botón' },
    text('cta', 'cta', 'Desliza para ver más', 90, 1588, 420, 30, { family: F.sans, weight: 700, fill: '#0c0d0d', align: 'center' }),
  ]);
  const cta = findLayer(d, 'cta_bg'); cta.effects = [dropShadow({ color: 'rgba(0,0,0,0.35)', y: 12, blur: 30 })];
  return d;
}
function ytThumb(o) {
  const d = base(o, '#111827');
  finish(d, [
    ...photo('photo', 'image', 640, 0, 640, 720, 'Foto del protagonista'),
    { op: 'add_rect', id: 'shade', x: 0, y: 0, w: 760, h: 720, fill: linear([{ offset: 0, color: '#111827' }, { offset: 1, color: 'rgba(17,24,39,0)' }], { x: 0.6, y: 0 }, { x: 1, y: 0 }), name: 'degradado' },
    text('title', 'title', 'EL TRUCO QUE NADIE TE CUENTA', 60, 150, 640, 104, { family: F.condensed, fill: '#ffffff', lineHeight: 0.98 }),
    { op: 'add_rect', id: 'tag_bg', x: 60, y: 520, w: 300, h: 72, fill: '#ef4444', r: 12, name: 'etiqueta' },
    text('tag', 'tag', 'PASO A PASO', 60, 538, 300, 34, { family: F.display, weight: 800, fill: '#ffffff', align: 'center' }),
    { op: 'add_arrow', id: 'arrow', x1: 400, y1: 560, x2: 600, y2: 420, stroke: '#FFDA40', strokeWidth: 14 },
  ]);
  const t = findLayer(d, 'title'); t.strokes = [{ color: '#0c0d0d', width: 6, align: 'outside', cap: 'round', join: 'round', dash: [], opacity: 1, on: true }]; t.effects = [dropShadow({ color: 'rgba(0,0,0,0.6)', y: 8, blur: 16 })];
  return d;
}
function xBanner(o) {
  const d = base(o, '#0c36ad'); const ab = artboards(d)[0]; ab.fills = [GRAD_A];
  finish(d, [
    { op: 'add_rect', id: 'safe', x: 60, y: 300, w: 400, h: 200, fill: 'rgba(0,0,0,0.0)', stroke: 'rgba(255,255,255,0.25)', strokeWidth: 2, r: 12, name: 'zona del avatar (no poner nada)' },
    text('brand', 'brand', 'Tu marca', 520, 140, 900, 92, { family: F.display, weight: 800, fill: '#ffffff' }),
    text('claim', 'subtitle', 'Lo que haces, en una frase que se recuerda.', 520, 260, 900, 40, { family: F.sans, fill: 'rgba(255,255,255,0.9)' }),
    text('url', 'cta', 'tumarca.com', 520, 340, 900, 30, { family: F.mono, fill: '#FFDA40' }),
  ]);
  return d;
}
function fbCover(o) {
  const d = base(o, '#0f172a');
  finish(d, [
    ...photo('photo', 'image', 0, 0, 1640, 924, 'Foto de fondo'),
    { op: 'add_rect', id: 'shade', x: 0, y: 0, w: 1640, h: 924, fill: linear([{ offset: 0, color: 'rgba(15,23,42,0.85)' }, { offset: 1, color: 'rgba(15,23,42,0)' }], { x: 0, y: 1 }, { x: 0, y: 0.3 }), name: 'sombra' },
    text('title', 'title', 'Titular de la portada', 90, 600, 1000, 84, { family: F.display, weight: 800, fill: '#ffffff' }),
    text('sub', 'subtitle', 'Subtítulo o llamada a la acción breve', 90, 720, 1000, 36, { family: F.sans, fill: 'rgba(255,255,255,0.85)' }),
    { op: 'add_ellipse', id: 'logo_bg', x: 1400, y: 90, w: 150, h: 150, fill: '#ffffff', name: 'logo (fondo)' },
    text('logo', 'logo', 'LOGO', 1400, 150, 150, 30, { family: F.display, weight: 800, fill: '#0c36ad', align: 'center' }),
  ]);
  return d;
}
function pinterestPin(o) {
  const d = base(o, '#ffffff');
  finish(d, [
    ...photo('photo', 'image', 0, 0, 1000, 1000, 'Imagen principal'),
    { op: 'add_rect', id: 'card', x: 0, y: 1000, w: 1000, h: 500, fill: '#ffffff', name: 'tarjeta' },
    text('title', 'title', '10 ideas que querrás guardar', 70, 1080, 860, 72, { family: F.serif, weight: 700, fill: '#0c0d0d', lineHeight: 1.1 }),
    text('sub', 'subtitle', 'Una descripción corta que invita a hacer clic.', 70, 1270, 860, 32, { family: F.sans, fill: '#5a6170' }),
    { op: 'add_rect', id: 'rule', x: 70, y: 1400, w: 90, h: 6, fill: '#e60023', r: 3, name: 'línea' },
    text('brand', 'brand', 'tumarca.com', 180, 1388, 600, 28, { family: F.sans, weight: 700, fill: '#0c0d0d' }),
  ]);
  return d;
}
function poster(o) {
  const d = base(o, '#fafaf9');
  finish(d, [
    { op: 'add_rect', id: 'band', x: 0, y: 0, w: 1191, h: 420, fill: GRAD_B, name: 'banda superior' },
    text('kicker', 'tag', 'FESTIVAL · 3.ª EDICIÓN', 90, 90, 1010, 32, { family: F.sans, weight: 700, fill: 'rgba(255,255,255,0.9)', letterSpacing: 4 }),
    text('title', 'title', 'Noches de Verano', 90, 150, 1010, 150, { family: F.condensed, fill: '#ffffff', lineHeight: 0.95 }),
    ...photo('photo', 'image', 90, 480, 1010, 640, 'Foto del evento'),
    text('date', 'date', '12 · 13 · 14 de julio', 90, 1180, 600, 56, { family: F.display, weight: 800, fill: '#0c0d0d' }),
    text('place', 'subtitle', 'Plaza Mayor · 20:00 h · Entrada libre', 90, 1260, 800, 34, { family: F.sans, fill: '#5a6170' }),
    text('body', 'body', 'Conciertos, gastronomía y talleres para toda la familia. Programa completo en nuestra web.', 90, 1340, 1010, 28, { family: F.sans, fill: '#0c0d0d', lineHeight: 1.4 }),
    { op: 'add_rect', id: 'footer', x: 0, y: 1560, w: 1191, h: 124, fill: '#0c0d0d', name: 'pie' },
    text('url', 'cta', 'tumarca.com · @tumarca', 90, 1604, 1010, 30, { family: F.mono, fill: '#FFDA40' }),
  ]);
  return d;
}
function businessCard(o) {
  const d = base(o, '#ffffff');
  finish(d, [
    { op: 'add_rect', id: 'side', x: 0, y: 0, w: 360, h: 600, fill: GRAD_A, name: 'banda' },
    { op: 'add_ellipse', id: 'mark', x: 105, y: 225, w: 150, h: 150, fill: '#ffffff', name: 'símbolo' },
    text('initial', 'logo', 'B', 105, 258, 150, 84, { family: F.display, weight: 800, fill: '#0c36ad', align: 'center' }),
    text('name', 'name', 'Nombre Apellido', 420, 170, 580, 54, { family: F.display, weight: 800, fill: '#0c0d0d' }),
    text('role', 'subtitle', 'Cargo · Empresa', 420, 240, 580, 28, { family: F.sans, fill: '#5a6170' }),
    text('contact', 'body', '+34 600 000 000\nhola@tumarca.com\ntumarca.com', 420, 360, 580, 26, { family: F.sans, fill: '#0c0d0d', lineHeight: 1.5 }),
  ]);
  return d;
}
function flyer(o) {
  const d = base(o, '#fff7ed');
  finish(d, [
    { op: 'add_ellipse', id: 'burst', x: 760, y: 120, w: 380, h: 380, fill: '#ef4444', name: 'círculo oferta' },
    text('price', 'price', '-50%', 760, 240, 380, 120, { family: F.display, weight: 800, fill: '#ffffff', align: 'center' }),
    text('title', 'title', 'Rebajas de temporada', 90, 160, 640, 96, { family: F.display, weight: 800, fill: '#0c0d0d', lineHeight: 1.0 }),
    text('sub', 'subtitle', 'Solo esta semana en tienda y online', 90, 400, 640, 36, { family: F.sans, fill: '#5a6170' }),
    ...photo('photo', 'image', 90, 520, 1060, 760, 'Producto o foto'),
    text('body', 'body', 'Condiciones: promoción válida del 1 al 7. No acumulable a otras ofertas.', 90, 1340, 1060, 24, { family: F.sans, fill: '#5a6170', lineHeight: 1.4 }),
    { op: 'add_rect', id: 'cta_bg', x: 90, y: 1500, w: 520, h: 110, fill: '#0c0d0d', r: 16, name: 'botón' },
    text('cta', 'cta', 'tumarca.com', 90, 1534, 520, 40, { family: F.mono, fill: '#FFDA40', align: 'center' }),
  ]);
  return d;
}
function slideCover(o) {
  const d = base(o, '#ffffff');
  finish(d, [
    { op: 'add_rect', id: 'block', x: 0, y: 0, w: 760, h: 1080, fill: GRAD_C, name: 'bloque de color' },
    { op: 'add_ellipse', id: 'deco', x: 520, y: 700, w: 520, h: 520, fill: 'rgba(255,218,64,0.9)', name: 'círculo' },
    text('kicker', 'tag', 'PRESENTACIÓN · 2026', 860, 300, 960, 28, { family: F.sans, weight: 700, fill: '#5a6170', letterSpacing: 4 }),
    text('title', 'title', 'Título de la presentación', 860, 360, 960, 96, { family: F.display, weight: 800, fill: '#0c0d0d', lineHeight: 1.05 }),
    text('sub', 'subtitle', 'Subtítulo que resume la idea principal', 860, 600, 960, 40, { family: F.sans, fill: '#5a6170' }),
    text('author', 'name', 'Nombre · Cargo', 860, 920, 960, 30, { family: F.sans, weight: 600, fill: '#0c0d0d' }),
  ]);
  return d;
}
function logoMark(o) {
  const d = base(o, 'transparent');
  finish(d, [
    { op: 'add_polygon', id: 'hex', x: 262, y: 160, w: 500, h: 500, sides: 6, fill: GRAD_A, name: 'símbolo' },
    { op: 'add_ellipse', id: 'dot', x: 437, y: 335, w: 150, h: 150, fill: '#FFDA40', name: 'punto' },
    text('word', 'brand', 'MARCA', 112, 720, 800, 120, { family: F.display, weight: 800, fill: '#0c0d0d', align: 'center', letterSpacing: 12 }),
    text('tag', 'subtitle', 'eslogan corto', 112, 860, 800, 36, { family: F.sans, fill: '#5a6170', align: 'center', letterSpacing: 6, case: 'upper' }),
  ]);
  const hex = findLayer(d, 'hex'); hex.rotation = 30;
  return d;
}
function storyboard(o) {
  const d = base(o, '#f4f4f5'); const W = 1920, cols = 3, rows = 2, m = 60, gap = 36; const cw = (W - m * 2 - gap * (cols - 1)) / cols, ch = (1080 - 150 - m - gap) / rows;
  const list = [text('title', 'title', 'STORYBOARD — Escena 1', m, 36, 1200, 44, { family: F.display, weight: 800, fill: '#18181b' })];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const i = r * cols + c, x = m + c * (cw + gap), y = 120 + r * (ch + gap); list.push({ op: 'add_rect', id: 'panel' + (i + 1), x, y, w: cw, h: ch - 70, fill: '#ffffff', stroke: '#a1a1aa', strokeWidth: 2, r: 10, name: 'viñeta ' + (i + 1), _slot: 'image' + (i + 1) }); list.push({ op: 'add_ellipse', id: 'num_bg' + (i + 1), x: x + 12, y: y + 12, w: 44, h: 44, fill: '#18181b', name: 'número' }); list.push(text('num' + (i + 1), 'num' + (i + 1), String(i + 1), x + 12, y + 20, 44, 24, { family: F.display, weight: 800, fill: '#ffffff', align: 'center' })); list.push(text('note' + (i + 1), 'note' + (i + 1), 'Acción / diálogo / plano', x + 6, y + ch - 56, cw - 12, 22, { family: F.sans, fill: '#52525b' })); }
  finish(d, list); return d;
}
function characterSheet(o) {
  const d = base(o, '#fafaf9'); const W = 1600; const views = ['Frente', 'Perfil', 'Espalda']; const list = [text('name', 'name', 'NOMBRE DEL PERSONAJE', 40, 24, 1200, 56, { family: F.display, weight: 800, fill: '#1c1917' })];
  const w = (W - 80 - 2 * 24) / 3; for (let i = 0; i < 3; i++) { const x = 40 + i * (w + 24); list.push({ op: 'add_rect', id: 'view' + i, x, y: 110, w, h: 640, fill: '#ffffff', stroke: '#d6d3d1', strokeWidth: 2, r: 12, name: 'vista ' + views[i], _slot: 'image' + (i + 1) }); list.push(text('lbl' + i, 'label' + (i + 1), views[i], x, 760, w, 28, { family: F.sans, weight: 600, fill: '#57534e', align: 'center' })); }
  list.push(text('traits', 'body', 'Edad: ·  Rol: ·  Personalidad: ·  Paleta: ·  Objetos:', 40, 830, W - 80, 26, { family: F.sans, fill: '#44403c', lineHeight: 1.5 }));
  list.push(text('tag', 'tag', 'Hoja de personaje · v1', 40, 940, 600, 20, { family: F.mono, fill: '#a8a29e' }));
  finish(d, list); return d;
}
function moodboard(o) {
  const d = base(o, '#ffffff'); const list = [text('title', 'title', 'Moodboard', 60, 40, 800, 60, { family: F.serif, weight: 700, fill: '#0c0d0d' })];
  const cw = (1600 - 120 - 2 * 24) / 3, ch = (1100 - 150 - 24 - 90) / 2; for (let i = 0; i < 6; i++) { const x = 60 + (i % 3) * (cw + 24), y = 130 + Math.floor(i / 3) * (ch + 24); list.push({ op: 'add_rect', id: 'img' + (i + 1), x, y, w: cw, h: ch, fill: ['#dfe4ee', '#e9e4d8', '#d9e7e3', '#efe0e6', '#e3e3f2', '#f0ead6'][i], r: 14, name: 'imagen ' + (i + 1), _slot: 'image' + (i + 1) }); }
  const pal = ['#0c36ad', '#27d3f5', '#FFDA40', '#ee6fa8', '#0c0d0d']; pal.forEach((c, i) => list.push({ op: 'add_ellipse', id: 'sw' + i, x: 60 + i * 76, y: 1020, w: 56, h: 56, fill: c, name: 'color ' + (i + 1), _slot: 'color' + (i + 1) }));
  finish(d, list); return d;
}
export default { TEMPLATES, templateList, buildTemplate };

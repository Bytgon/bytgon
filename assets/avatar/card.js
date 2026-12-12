// assets/avatar/card.js — v221 · AVATAR LAB 2 (parte 2): LA CARTA (componente)
// Una carta de proporción 5:7 —la de las cartas de juego— dibujada como SVG: el ARTE es la pose del avatar (o una ilustración pintada
// con IA) y los DATOS (nombre, rango, habilidades demostradas, cifras) van encima como texto vectorial. Por eso está siempre al día,
// se lee perfecta a cualquier tamaño y todas salen iguales.
//   cardSvg(card, { art })        → el SVG como texto (750 × 1050)
//   fitCard(svg)                  → ajusta cada texto a su hueco midiendo de verdad (baja la letra y, si no basta, corta con «…»)
//   mountCard(el, card, { live }) → la pinta dentro de `el`, con brillo al inclinar y —si la pose tiene vídeo— el avatar en movimiento
//   cardPng(card, { scale })      → un PNG (1500 × 2100 por defecto) para descargar: sin dependencias, del SVG a un lienzo
// La usan el laboratorio (pestaña «Carta») y la página pública de la carta viva (/carta.html).
export const CARD_W = 750, CARD_H = 1050;
const ART = { x: 46, y: 136, w: 658, h: 420 };
/* el color de la carta lo da el rango (por trabajo demostrado) */
export const RANK_COLORS = { aprendiz: ['#64748b', '#cbd5e1'], junior: ['#059669', '#6ee7b7'], profesional: ['#2563eb', '#93c5fd'], senior: ['#7c3aed', '#d8b4fe'], maestro: ['#b45309', '#fcd34d'] };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const nf = (n) => { n = Number(n) || 0; return n >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace('.', ',').replace(/,0$/, '') + ' k' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const _t = (s) => { try { return s && typeof window !== 'undefined' && window.BytgonI18n ? window.BytgonI18n.t(String(s)) : s; } catch (e) { return s; } };   /* v255 · idiomas: la carta se escribe ya traducida (y la capa no la toca) */
const dateEs = (iso) => { const d = new Date(iso); if (isNaN(d)) return ''; return d.getUTCDate() + ' ' + ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };

/** El SVG de la carta. `art` (opcional) = dirección o data: de la imagen (por defecto, card.art.image). */
export function cardSvg(card, { art = null, uid = 'c' } = {}) {
  card = card || {}; const rk = (card.rank && card.rank.id) || 'aprendiz'; const [c1, c2] = RANK_COLORS[rk] || RANK_COLORS.aprendiz; const img = art || (card.art && card.art.image) || '';
  const name = cut(card.name || (card.kind ? card.kind[0].toUpperCase() + card.kind.slice(1) : _t('Avatar de Bytgon')), 44); const nameSize = name.length > 26 ? 26 : (name.length > 18 ? 31 : 38);
  const sub = cut([card.kind && card.name ? card.kind : '', card.version ? _t('versión ' + String(card.version).replace(/^v/, '')) : ''].filter(Boolean).join(' · '), 48);
  const rankName = _t((card.rank && card.rank.name) || 'Aprendiz'); const lvl = (card.rank && card.rank.level) || 1, of = (card.rank && card.rank.of) || 5;
  const pillW = Math.max(120, 44 + rankName.length * 12.5); const headW = CARD_W - 52 - 50 - pillW - 20;   /* el hueco del nombre: hasta donde empieza el rango */
  const skills = (card.skills || []).slice(0, 6); const stats = (card.stats || []).slice(0, 4);
  let o = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_W} ${CARD_H}" width="${CARD_W}" height="${CARD_H}" font-family="${FONT}" role="img" data-i18n="no" aria-label="${esc(_t('Carta de ' + name + ': ' + rankName))}">`;
  o += `<defs><linearGradient id="${uid}f" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c2}"/><stop offset=".45" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>`
    + `<linearGradient id="${uid}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#111a33"/><stop offset="1" stop-color="#070c1a"/></linearGradient>`
    + `<radialGradient id="${uid}a" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="${c1}" stop-opacity=".55"/><stop offset=".6" stop-color="#141d3a" stop-opacity=".9"/><stop offset="1" stop-color="#0a1022"/></radialGradient>`
    + `<clipPath id="${uid}c"><rect x="${ART.x - 10}" y="${ART.y - 10}" width="${ART.w + 20}" height="${ART.h + 20}" rx="22"/></clipPath></defs>`;
  o += `<rect width="${CARD_W}" height="${CARD_H}" rx="40" fill="url(#${uid}f)"/><rect x="14" y="14" width="${CARD_W - 28}" height="${CARD_H - 28}" rx="30" fill="url(#${uid}b)"/>`;
  /* cabecera: nombre, qué es, rango */
  o += `<text data-max="${headW}" x="52" y="${sub ? 80 : 92}" font-size="${nameSize}" font-weight="800" fill="#f8fafc" letter-spacing="-.5">${esc(name)}</text>`;
  if (sub) o += `<text data-max="${headW}" x="54" y="110" font-size="17" font-weight="500" fill="#94a3b8">${esc(sub)}</text>`;
  o += `<rect x="${CARD_W - 50 - pillW}" y="44" width="${pillW}" height="40" rx="20" fill="url(#${uid}f)"/><text x="${CARD_W - 50 - pillW / 2}" y="71" text-anchor="middle" font-size="20" font-weight="800" fill="#0b1220">${esc(rankName)}</text>`;
  for (let i = 0; i < of; i++) o += `<circle cx="${CARD_W - 60 - (of - 1 - i) * 20}" cy="103" r="6" fill="${i < lvl ? c2 : '#263154'}"/>`;
  /* el arte */
  o += `<rect x="${ART.x - 10}" y="${ART.y - 10}" width="${ART.w + 20}" height="${ART.h + 20}" rx="22" fill="url(#${uid}a)" stroke="url(#${uid}f)" stroke-width="3"/>`;
  /* una pose se enseña entera sobre el fondo del rango; una ilustración llena la ventana (y el filete del marco se repinta encima) */
  if (img && card.art && card.art.fit === 'cover') o += `<image data-art="1" x="${ART.x - 10}" y="${ART.y - 10}" width="${ART.w + 20}" height="${ART.h + 20}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${uid}c)" href="${esc(img)}"/><rect x="${ART.x - 10}" y="${ART.y - 10}" width="${ART.w + 20}" height="${ART.h + 20}" rx="22" fill="none" stroke="url(#${uid}f)" stroke-width="3"/>`;
  else if (img) o += `<image data-art="1" x="${ART.x}" y="${ART.y}" width="${ART.w}" height="${ART.h}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${uid}c)" href="${esc(img)}"/>`;
  /* titular */
  o += `<rect x="36" y="582" width="678" height="50" rx="14" fill="#ffffff" fill-opacity=".06"/><text data-max="646" x="375" y="614" text-anchor="middle" font-size="20" font-weight="600" fill="#e2e8f0">${esc(cut(_t(card.headline || ''), 96))}</text>`;
  /* habilidades demostradas */
  o += `<text x="40" y="664" font-size="13" font-weight="800" fill="#7f8db0" letter-spacing="2">${esc(_t('HABILIDADES DEMOSTRADAS'))}</text>`;
  if (!skills.length) o += `<text x="375" y="775" text-anchor="middle" font-size="20" fill="#7f8db0">${esc(_t(card.empty ? 'Todavía sin trabajo demostrado' : 'Habilidades no compartidas'))}</text>`;
  skills.forEach((s, i) => { const x = i % 2 ? 383 : 36, y = 680 + Math.floor(i / 2) * 74; const lv = Math.max(0, Math.min(4, s.level || 0)); const nm = String(_t(s.name || '')); const mark = s.validated ? 2 : 0;
    /* el nombre va a todo el ancho de la casilla (299 px): la letra baja un punto si es largo y, si aun así no cabe, se corta */
    const fs = nm.length + mark > 27 ? 15.5 : (nm.length + mark > 23 ? 17 : 18.5); const max = Math.floor(296 / (fs * 0.56)) - mark;
    o += `<rect x="${x}" y="${y}" width="331" height="64" rx="14" fill="#ffffff" fill-opacity=".055"/>`
      + `<text data-max="299" x="${x + 16}" y="${y + 27}" font-size="${fs}" font-weight="700" fill="#f1f5f9"><tspan data-cut="1">${esc(cut(nm, max + 8))}</tspan>${s.validated ? `<tspan fill="${c2}" font-size="${fs - 3}"> ✓</tspan>` : ''}</text>`
      + `<text data-max="222" data-nocut="1" x="${x + 16}" y="${y + 49}" font-size="14" fill="#94a3b8"><tspan fill="${c2}" font-weight="700">${esc(_t(s.label || ''))}</tspan> · ${nf(s.uses)} ${_t(s.uses === 1 ? 'vez' : 'veces')} · ${nf(s.days)} ${_t(s.days === 1 ? 'día' : 'días')}</text>`;
    for (let k = 0; k < 4; k++) o += `<circle cx="${x + 331 - 20 - (3 - k) * 15}" cy="${y + 44}" r="5" fill="${k < lv ? c2 : '#263154'}"/>`; });
  /* cifras */
  const bw = stats.length ? (678 - (stats.length - 1) * 12) / stats.length : 0;
  stats.forEach((s, i) => { const x = 36 + i * (bw + 12); o += `<rect x="${x}" y="908" width="${bw}" height="76" rx="14" fill="#ffffff" fill-opacity=".055"/><text data-max="${Math.floor(bw - 16)}" data-nocut="1" x="${x + bw / 2}" y="944" text-anchor="middle" font-size="29" font-weight="800" fill="#f8fafc">${esc(nf(s.value))}</text><text data-max="${Math.floor(bw - 12)}" x="${x + bw / 2}" y="968" text-anchor="middle" font-size="12.5" font-weight="600" fill="#94a3b8">${esc(cut(_t(s.label), 26))}</text>`; });
  /* pie */
  o += `<text x="40" y="1014" font-size="12.5" font-weight="800" fill="#66739a" letter-spacing="2.2">${esc(_t('BYTGON · CARTA VIVA'))}</text><text data-max="360" data-nocut="1" x="710" y="1014" text-anchor="end" font-size="12.5" font-weight="600" fill="#66739a">${esc([card.serial || '', card.updatedAt ? _t(dateEs(card.updatedAt)) : ''].filter(Boolean).join(' · '))}</text>`;
  return o + '</svg>';
}

/** Ajusta cada texto de la carta a su hueco MIDIENDO (la letra del sistema cambia de un aparato a otro): primero baja la letra hasta un
    22 % y, si aun así no cabe, corta con «…». El SVG tiene que estar en el documento (aunque sea invisible). Devuelve cuántos tocó. */
export function fitCard(svg) {
  let n = 0; if (!svg || !svg.querySelectorAll) return n;
  for (const t of svg.querySelectorAll('text[data-max]')) {
    const max = Number(t.getAttribute('data-max')); if (!(max > 0) || typeof t.getComputedTextLength !== 'function') continue;
    let len = t.getComputedTextLength(); if (!(len > max)) continue; n++;
    const fs0 = parseFloat(t.getAttribute('font-size')) || 16; const min = fs0 * 0.78; let fs = fs0;
    while (len > max && fs > min) { fs = Math.max(min, fs - 0.5); t.setAttribute('font-size', fs.toFixed(1)); len = t.getComputedTextLength(); }
    if (len <= max || t.hasAttribute('data-nocut')) continue;
    const node = t.querySelector('[data-cut]') || t; let s = node.textContent.replace(/…$/, ''); let guard = 200;
    while (s.length > 3 && t.getComputedTextLength() > max && guard-- > 0) { s = s.slice(0, -1).trimEnd(); node.textContent = s + '…'; }
  }
  return n;
}
/** El SVG ya ajustado, como texto (lo usa la exportación a PNG: una imagen no puede medirse a sí misma). */
export function cardSvgFitted(card, opts = {}) {
  const host = document.createElement('div'); host.setAttribute('aria-hidden', 'true'); host.style.cssText = `position:fixed;left:-99999px;top:0;width:${CARD_W}px;height:${CARD_H}px;visibility:hidden;pointer-events:none`;
  host.innerHTML = cardSvg(card, opts); document.body.appendChild(host);
  try { fitCard(host.firstChild); return new XMLSerializer().serializeToString(host.firstChild); } finally { host.remove(); }
}
let seq = 0;
/** Pinta la carta dentro de `el`. Devuelve { update(card), el }. `live:true` pone el vídeo de la pose encima del arte si lo hay. */
export function mountCard(el, card, { live = true, tilt = true } = {}) {
  const uid = 'k' + (++seq); el.classList.add('avc'); el.innerHTML = `<div class="avc-in"><div class="avc-svg"></div><div class="avc-shine"></div></div>`;
  const inner = el.firstChild, holder = inner.firstChild; let vid = null;
  let _c = card, _svg = '';
  const update = (c) => {
    _c = c; _svg = cardSvg(c, { uid }); holder.innerHTML = _svg; fitCard(holder.firstChild); if (vid) { vid.remove(); vid = null; }
    const AP = window.BytgonAvatarPose; const a = (c && c.art) || {};
    if (live && AP && a.kind !== 'art' && (a.video || a.webm)) { const want = AP.pick({ display: a.display || 'auto', poses: { p: { image: a.image, video: a.video, webm: a.webm, poster: a.poster, show: a.show } } }, 'p');
      if (want.kind === 'video') { vid = document.createElement('video'); vid.className = 'avc-vid'; vid.muted = true; vid.loop = true; vid.playsInline = true; vid.setAttribute('muted', ''); vid.setAttribute('playsinline', ''); vid.preload = 'auto'; vid.style.cssText = `left:${(ART.x / CARD_W) * 100}%;top:${(ART.y / CARD_H) * 100}%;width:${(ART.w / CARD_W) * 100}%;height:${(ART.h / CARD_H) * 100}%`;
        vid.addEventListener('loadeddata', () => { const im = holder.querySelector('image[data-art]'); if (im) im.style.visibility = 'hidden'; vid.classList.add('on'); }); vid.addEventListener('error', () => { if (vid) { vid.remove(); vid = null; } });
        vid.src = want.src; inner.appendChild(vid); const p = vid.play(); if (p && p.catch) p.catch(() => {}); } }
  };
  update(card);
  try { const I = window.BytgonI18n; if (I && I.lang === 'en' && I.ready && I.ready.then) I.ready.then(() => { if (holder.isConnected && cardSvg(_c, { uid }) !== _svg) update(_c); }); } catch (e) { /* sin capa, como siempre */ }   /* v255 · idiomas */
  if (tilt && window.matchMedia && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const move = (e) => { const r = el.getBoundingClientRect(); const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height; if (px < 0 || px > 1 || py < 0 || py > 1) return; inner.style.setProperty('--rx', ((0.5 - py) * 9).toFixed(2) + 'deg'); inner.style.setProperty('--ry', ((px - 0.5) * 11).toFixed(2) + 'deg'); inner.style.setProperty('--sx', (px * 100).toFixed(1) + '%'); inner.style.setProperty('--sy', (py * 100).toFixed(1) + '%'); inner.classList.add('tilt'); };
    const rest = () => { inner.classList.remove('tilt'); inner.style.removeProperty('--rx'); inner.style.removeProperty('--ry'); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', rest); el.addEventListener('pointercancel', rest);
  }
  return { update, el };
}

const toDataUrl = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(blob); });
/** La carta como PNG (para descargar o imprimir). El arte se incrusta: un SVG convertido en imagen no puede pedir nada fuera. */
export async function cardPng(card, { scale = 2 } = {}) {
  let art = ''; const src = card && card.art && card.art.image;
  if (src) { try { const r = await fetch(String(src).replace(/&w=\d+/, ''), { credentials: 'same-origin' }); if (r.ok) art = await toDataUrl(await r.blob()); } catch { art = ''; } }
  const svg = cardSvgFitted({ ...card, art: { ...(card.art || {}), image: art || null } }, { uid: 'x', art: art || null });
  const img = new Image(); img.decoding = 'sync'; const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('No se ha podido componer la carta.')); img.src = url; });
  const cv = document.createElement('canvas'); cv.width = Math.round(CARD_W * scale); cv.height = Math.round(CARD_H * scale); const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('El navegador no ha podido crear la imagen.'))), 'image/png'));
}
/* los estilos del contenedor (el laboratorio y la página pública los comparten) */
export const CARD_CSS = `.avc{position:relative;width:100%;max-width:420px;aspect-ratio:${CARD_W}/${CARD_H};margin:0 auto;perspective:1100px;user-select:none;-webkit-user-select:none;touch-action:pan-y}
.avc-in{position:absolute;inset:0;border-radius:5.3% / 3.8%;transform:rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg));transition:transform .5s cubic-bezier(.2,.8,.2,1);transform-style:preserve-3d;box-shadow:0 18px 40px rgba(2,6,23,.38),0 2px 6px rgba(2,6,23,.3);overflow:hidden;will-change:transform}
.avc-in.tilt{transition:transform .08s linear}
.avc-svg,.avc-svg svg{display:block;width:100%;height:100%}
.avc-vid{position:absolute;object-fit:contain;opacity:0;transition:opacity .3s;pointer-events:none}.avc-vid.on{opacity:1}
.avc-shine{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .4s;mix-blend-mode:screen;background:radial-gradient(60% 45% at var(--sx,50%) var(--sy,30%),rgba(255,255,255,.34),rgba(255,255,255,0) 70%),linear-gradient(115deg,rgba(255,0,128,.10),rgba(0,200,255,.10) 45%,rgba(255,220,0,.10))}
.avc-in.tilt .avc-shine{opacity:1}
@media print{.avc{max-width:63mm}.avc-in{box-shadow:none;transform:none!important}.avc-shine,.avc-vid{display:none!important}}`;
export function ensureCardCss() { if (document.getElementById('avcCss')) return; const st = document.createElement('style'); st.id = 'avcCss'; st.textContent = CARD_CSS; document.head.appendChild(st); }

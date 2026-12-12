// assets/avatar/huevos.js — v252 · ELIGE TU HUEVO (tarjeta del Avatar Lab mientras tu Bytgon no tiene avatar)
// La página del laboratorio (assets/avatar/app.js) no se toca: este módulo se cuelga de ella. Cuando «Mi avatar» está a la vista y
// todavía no hay ninguna versión del avatar, pone arriba una tarjeta con los huevos de fábrica (agua, fuego, tierra, viento):
//   · tocar un huevo lo ELIGE (es el que se ve en el panel mientras no haya avatar);
//   · «Eclosionar» pone las tres poses de ese elemento como tu avatar — sin pintor y sin coste — y rellena la ficha si estaba vacía.
// Quien ya tiene avatar no ve nada de esto. Habla solo con /api/huevo, con la sesión del dueño.
// v259 · IDIOMA: le dice al servidor en qué idioma está la interfaz y este devuelve ya los textos de cada huevo en ese idioma (y en él
// escribe la ficha al eclosionar); esos textos van marcados data-i18n="no" para que la capa de idiomas no los toque. Lo fijo de la
// tarjeta (título, botones, avisos) lo traduce la capa con assets/i18n/en/avatar-lab.json, como el resto del laboratorio.
// v260 · CAMBIAR DE HUEVO: con avatar ya puesto la tarjeta «Elige tu huevo» sigue sin salir, pero hay una entrada siempre a mano
// —una tarjeta «Huevo» al final de «Mi avatar» y «Cambiar de huevo» en el menú «⋯» (window.BytgonHuevos.cambiar)— que enseña los cuatro
// huevos, cuenta ANTES qué va a pasar (versión nueva, la de ahora se conserva, gratis, qué pasa con la ficha) y, al aceptar, llama a
// POST /api/huevo { action:'cambiar', id, confirm:true }. Con un servidor anterior a la v260 (sin reiniciar) no se ofrece nada.
import { icon, esc, toast, confirm, el, dialog } from '/assets/studio-kit/kit.js?v=2550';

const V = '260';    /* la versión de este módulo */
const VI = '259';   /* el sello de las imágenes de los huevos (no cambian en la v260: no se vuelven a bajar) */
const lab = () => (window.__av && window.__av.S) || null;
let st = null, pending = false, gone = false, obs = null;

const CSS = `
.hv-card{margin-bottom:14px}
.hv-card > p{color:var(--muted);line-height:1.5;margin:-4px 0 14px}
.hv-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.hv-egg{appearance:none;border:0;background:var(--soft);border-radius:16px;padding:12px 8px 10px;min-height:44px;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:8px;color:inherit;font:inherit;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;transition:transform .16s ease,box-shadow .16s ease,background .16s ease}
.hv-egg img{width:100%;max-width:150px;aspect-ratio:1/1;object-fit:contain;pointer-events:none}
.hv-egg b{font-weight:800;font-size:14.5px}
.hv-egg small{color:var(--muted);font-size:12px;font-weight:600}
.hv-egg:hover{transform:translateY(-2px)}
.hv-egg:focus-visible{outline:3px solid var(--ring);outline-offset:2px}
.hv-egg[aria-pressed="true"]{background:var(--panel);box-shadow:0 0 0 3px var(--hv,var(--blue-ink)),var(--shadow)}
.hv-sel{margin-top:14px}
.hv-sel .acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.hv-sel .sk-btn{min-height:44px;max-width:100%}
.hv-sel .grow{min-width:0}
@media (max-width:620px){.hv-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.hv-sel .acts .sk-btn{flex:1 1 100%;white-space:normal;text-align:center;justify-content:center;height:auto;padding-top:10px;padding-bottom:10px}}
@media (prefers-reduced-motion:reduce){.hv-egg{transition:none}.hv-egg:hover{transform:none}}
.hv-change > p{color:var(--muted);line-height:1.5;margin:-4px 0 12px}
.hv-change .acts .sk-btn{min-height:44px}
.hv-dlg .hv-grid{margin-top:2px}
.hv-dlg .hv-egg img{max-width:112px;height:auto}
.hv-dlg .hv-sel .grow{display:flex;flex-direction:column;gap:2px}
.hv-mismo{color:var(--blue-ink);font-weight:650;margin-top:4px}
.hv-que{list-style:none;margin:14px 0 0;padding:0;display:grid;gap:9px}
.hv-que li{display:flex;gap:10px;align-items:flex-start;line-height:1.45;font-size:14px}
.hv-que li > svg{flex:none;width:18px;height:18px;margin-top:2px;color:var(--blue-ink)}
.hv-dialog .ft .sk-btn{min-height:44px}
@media (max-width:620px){.hv-dlg .hv-grid{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.hv-dlg .hv-egg{padding:8px 2px;gap:4px;border-radius:12px;min-height:88px}.hv-dlg .hv-egg img{max-width:60px}.hv-dlg .hv-egg b{font-size:13px}.hv-dlg .hv-egg small{display:none}.hv-que{gap:7px;margin-top:10px}.hv-que li{font-size:13.5px}}`;

const idiomaUI = () => { const i = window.BytgonI18n; return i && i.lang === 'en' ? 'en' : 'es'; };   /* v259 · el idioma en que la capa enseña la página */
async function call(method, body) {
  try {
    const t = await lab().token(); const L = idiomaUI();
    const r = await fetch('/api/huevo' + (body ? '' : '?lang=' + L), { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + t, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify({ ...body, lang: L }) : undefined });
    let j = {}; try { j = await r.json(); } catch { /* sin cuerpo */ } j = j && typeof j === 'object' ? j : {}; j.http = r.status; return j;
  } catch { return { ok: false, http: 0, error: 'Sin conexión con tu Bytgon.' }; }
}
const src = (rel) => '/' + rel + '?v=' + VI;
const cur = () => (st && st.huevos || []).find((h) => h.id === st.elegido) || (st && st.huevos || [])[0] || null;

function html() {
  const h = cur(); const no = st.lang ? ' data-i18n="no"' : '';   /* v259 · el servidor ya los da en el idioma de la interfaz */
  return `<div class="av-card hv-card" id="hvCard" data-hv="${V}"><h3>${icon('sparkles')} Elige tu huevo</h3>
    <p>Tu Bytgon nace de un huevo. Elige su elemento: es el que verás en tu panel. Cuando quieras, ábrelo y tendrás a tu dragón con sus tres poses. <b>Es gratis</b>: no se pinta nada ni sale nada de tu equipo.</p>
    <div class="hv-grid" role="group" aria-label="Huevos">${st.huevos.map((x) => `<button type="button" class="hv-egg" data-hv-id="${esc(x.id)}" aria-pressed="${String(x.id === st.elegido)}" style="--hv:${esc(x.colores.principal || '#0c36ad')}"><img src="${src(x.imagenes.huevo)}" alt="" width="150" height="150" loading="lazy"><b${no}>${esc(x.titulo || x.nombre)}</b><small${no}>${esc(x.lema || x.elemento)}</small></button>`).join('')}</div>
    ${h ? `<div class="hv-sel" aria-live="polite"><div class="av-note">${icon('info')}<div class="grow"><b${no}>${esc(h.nombre)}</b><span${no}>${esc(h.resumen || '')}</span><div class="acts"><button class="sk-btn primary" type="button" data-hv-act="eclosionar">${icon('sparkles')} Eclosionar este huevo · gratis</button><a class="sk-btn" href="#/identidad">Prefiero describir el mío</a></div></div></div></div>` : ''}
  </div>`;
}
function refreshEggImages() {   /* el huevo que enseña el propio laboratorio (y cualquier otra imagen del huevo de la casa) se vuelve a pedir */
  for (const im of document.querySelectorAll('img')) { const s = im.getAttribute('src') || ''; if (s.indexOf('bytgon_sphere.png') < 0) continue; im.src = s.replace(/&hv=\d+/, '') + '&hv=' + Date.now(); }
}
function paint() {
  const main = document.getElementById('avMain'); const L = lab(); if (!main || !L || !L.boot) return;
  const has = !!(L.boot.view && L.boot.view.version); const old = document.getElementById('hvCard');
  if (has) gone = true;
  paintCambio(main, L, has);   /* v260 · con avatar: la entrada «Cambiar de huevo» */
  if (gone || L.route !== '' || !st || !st.puede_eclosionar || !st.huevos.length) { if (old) old.remove(); return; }
  if (old && old.dataset.sel === st.elegido) return;
  const card = el(html()); card.dataset.sel = st.elegido || '';
  if (old) old.replaceWith(card); else { const head = main.querySelector('.av-head'); if (head && head.parentNode === main) head.after(card); else main.prepend(card); }
}
/* ── v260 · CAMBIAR DE HUEVO (con avatar ya puesto) ── */
const puedeCambiar = () => !!(st && 'puede_cambiar' in st && st.tiene_avatar);
const num = (v) => String(v || '').replace(/^v/, '');
const POR_QUE_NO = { hay_candidata: 'Tienes una evolución en vista previa: adóptala o descártala antes de cambiar de huevo.', sin_huevos: 'Esta instalación no trae los huevos de fábrica.', no_disk: 'Cambiar de huevo necesita un servidor u ordenador con disco.', sin_avatar: 'Tu Bytgon todavía no tiene avatar: eclosiona tu huevo en «Mi avatar».' };
/** La entrada siempre a mano: una tarjeta al final de «Mi avatar» (y «Cambiar de huevo» en el menú «⋯» del laboratorio). Solo texto fijo. */
function paintCambio(main, L, has) {
  const old = document.getElementById('hvChange');
  if (!has || L.route !== '' || !puedeCambiar()) { if (old) old.remove(); return; }
  if (old && old.isConnected) return;
  const col = main.querySelector('.av-grid > div:last-child'); if (!col) return;
  col.appendChild(el(`<div class="av-card hv-change" id="hvChange" data-hv="${V}"><h3>${icon('egg')} Huevo</h3>
    <p>¿Te equivocaste de huevo, o quieres el dragón de fábrica tal como viene ahora? Vuelve a elegir cuando quieras: se crea una versión nueva de tu avatar y la de ahora se conserva.</p>
    <div class="acts"><button class="sk-btn sm" type="button" data-hv-act="cambiar">${icon('egg')} Cambiar de huevo</button></div></div>`));
}
/* qué pasará con la ficha, dicho ANTES (lo sabe el servidor: st.ficha) */
function fichaAntes() {
  const f = (st && st.ficha) || {};
  if (f.vacia) return 'La descripción de este dragón se escribirá en tu ficha sin darla por buena: después podrás cambiarla.';
  if (f.bloqueada) return 'Tu ficha está bloqueada y no se toca: la descripción de este dragón quedará en «Identidad», como propuesta.';
  if (f.de_fabrica) return 'La descripción de tu ficha (la del huevo de antes) pasará a ser la de este dragón, sin darla por buena: después podrás cambiarla.';
  return 'Tu ficha no se toca, porque la descripción la escribiste tú: la de este dragón quedará en «Identidad», como propuesta.';
}
function cuerpoCambio(sel) {
  const no = st.lang ? ' data-i18n="no"' : ''; const h = st.huevos.find((x) => x.id === sel) || st.huevos[0]; const a = st.actual || {}; const linea = (ic, t) => `<li>${icon(ic)}<span>${esc(t)}</span></li>`;
  return `<div class="hv-dlg" data-sel="${esc(h.id)}">
    <div class="hv-grid" role="group" aria-label="Huevos">${st.huevos.map((x) => `<button type="button" class="hv-egg" data-hv-pick="${esc(x.id)}" aria-pressed="${String(x.id === h.id)}" style="--hv:${esc(x.colores.principal || '#0c36ad')}"><img src="${src(x.imagenes.huevo)}" alt="" width="150" height="150"><b${no}>${esc(x.titulo || x.nombre)}</b><small${no}>${esc(x.lema || x.elemento)}</small></button>`).join('')}</div>
    <div class="hv-sel" aria-live="polite"><div class="av-note">${icon('info')}<div class="grow"><b${no}>${esc(h.nombre)}</b><span${no}>${esc(h.resumen || '')}</span>${a.huevo === h.id ? '<span class="hv-mismo">Es el huevo de tu avatar de ahora: volverá a salir, con las imágenes que trae tu Bytgon hoy.</span>' : ''}</div></div></div>
    <ul class="hv-que">${linea('sparkles', 'Se crea la versión ' + num(a.siguiente) + ' de tu avatar con las tres poses de este dragón, y pasa a ser la actual.')}${linea('history', 'La versión de ahora (la ' + num(a.version) + ') no se borra: sigue en «Evolución → Línea evolutiva» y puedes volver a ella con «Volver a esta».')}${linea('circle-check', 'Es gratis: no se pinta nada ni sale nada de tu equipo.')}${linea('id-card', fichaAntes())}${st.modo_de_antes ? linea('pin', 'Tu panel está en un modo de imagen de antes (tus fotos, o «sin arte»): las imágenes de este dragón quedarán fijadas en la versión nueva para que se vean. Tus fotos no se tocan.') : ''}</ul>
  </div>`;
}
/* lo que ha pasado, dicho DESPUÉS (lo cuenta la respuesta del servidor) */
function cuerpoHecho(r, h) {
  const f = r.ficha || {}; const cam = f.cambiada || [], pro = f.propuesta || []; const linea = (ic, t) => `<li>${icon(ic)}<span>${esc(t)}</span></li>`;
  const ficha = f.conservada ? 'Tu ficha no se ha tocado, porque la descripción la escribiste tú. La de este dragón te espera en «Identidad», como propuesta: acéptala solo si quieres.'
    : (cam.includes('description') ? 'Su descripción está ya en tu ficha, sin darla por buena: el laboratorio te preguntará si es correcta y puedes cambiarla en «Identidad».'
      : (pro.length ? (f.bloqueada ? 'Tu ficha está bloqueada y no se ha tocado: lo de este dragón te espera en «Identidad», como propuesta.' : 'Lo que habías retocado tú en la ficha no se ha tocado: lo de este dragón te espera en «Identidad», como propuesta.')
        : (cam.length ? 'Los rasgos y los colores de tu ficha son ya los de este dragón.' : 'Tu ficha ya decía lo mismo: no ha hecho falta tocarla.')));
  return `<div class="hv-dlg"><ul class="hv-que">${linea('sparkles', 'Ahora es ' + h.nombre + ' (versión ' + num(r.version) + ').')}${linea('history', 'La versión ' + num(r.anterior) + ' sigue en «Evolución → Línea evolutiva»: puedes volver a ella cuando quieras.')}${linea('id-card', ficha)}${cam.includes('description') && pro.length ? linea('inbox', 'Lo que habías retocado tú en la ficha no se ha tocado: lo de este dragón te espera en «Identidad», como propuesta.') : ''}${r.videos_anteriores ? linea('film', 'Los vídeos que tenías en las poses se quedan en la versión ' + num(r.anterior) + '.') : ''}${r.fijadas ? linea('pin', 'Tu panel estaba en un modo de imagen de antes: las imágenes de este dragón han quedado fijadas en esta versión para que se vean. Tus fotos no se han tocado.') : ''}</ul></div>`;
}
let abierto = false;
/** Abre el cambio de huevo: enseña los cuatro, cuenta ANTES qué va a pasar y, al aceptar, crea la versión nueva. */
async function abrirCambio() {
  if (abierto || pending || !lab()) return false;
  abierto = true;
  try {
    const x = await call('GET'); if (x.ok && Array.isArray(x.huevos) && 'puede_cambiar' in x) st = x;      /* el estado de AHORA, en el idioma de ahora */
    if (!puedeCambiar()) return false;
    if (!st.puede_cambiar || !st.huevos.length) { toast(POR_QUE_NO[st.porque_no_cambiar] || 'Ahora mismo no se puede cambiar de huevo.', { kind: 'warn', ms: 7000 }); return false; }
    const a = st.actual || {}; let sel = (st.huevos.find((h) => h.id === a.huevo) || st.huevos.find((h) => h.id === st.elegido) || st.huevos[0]).id;
    const body = el(cuerpoCambio(sel));
    /* elegir otro huevo dentro del diálogo: se marca y cambian su nombre, su resumen y lo que va a pasar (las imágenes no se vuelven a pintar) */
    body.addEventListener('click', (e) => { const b = e.target.closest('[data-hv-pick]'); if (!b || b.dataset.hvPick === sel) return; sel = b.dataset.hvPick; body.dataset.sel = sel; const nuevo = el(cuerpoCambio(sel));
      for (const x of body.querySelectorAll('[data-hv-pick]')) x.setAttribute('aria-pressed', String(x.dataset.hvPick === sel));
      for (const k of ['.hv-sel', '.hv-que']) { const a0 = body.querySelector(k), b0 = nuevo.querySelector(k); if (a0 && b0) a0.replaceWith(b0); }
      try { b.focus(); } catch { /* sin foco */ } });
    const v = await dialog({ title: 'Cambiar de huevo', sub: 'Elige el huevo del que quieres que nazca tu avatar: otro, o el mismo otra vez.', width: 700, cls: 'hv-dialog', body, buttons: [{ label: 'Ahora no', value: null }, { label: 'Cambiar a este huevo · gratis', value: 'cambiar', primary: true, icon: 'egg' }] });
    if (v !== 'cambiar') return false;
    const h = st.huevos.find((q) => q.id === sel); if (!h) return false;
    pending = true; const r = await call('POST', { action: 'cambiar', id: sel, confirm: true }); pending = false;
    if (!r.ok) { toast(r.error || 'No se ha podido cambiar de huevo.', { kind: 'bad', ms: 8000 }); if (r.estado) st = r.estado; return false; }
    if (r.estado) st = r.estado;
    await dialog({ title: '¡Hecho! Tu avatar ha cambiado', width: 520, cls: 'hv-dialog', dismiss: false, body: el(cuerpoHecho(r, h)), buttons: [{ label: 'Ver mi avatar', value: true, primary: true }] });
    location.hash = '#/'; location.reload();                                  /* el laboratorio se abre de nuevo con el avatar nuevo */
    return true;
  } finally { abierto = false; pending = false; }
}
async function onClick(e) {
  const egg = e.target.closest('[data-hv-id]'); const act = e.target.closest('[data-hv-act]');
  if (!egg && !act) return; if (pending) return;
  if (act && act.dataset.hvAct === 'cambiar') { e.preventDefault(); abrirCambio(); return; }   /* v260 */
  if (egg) {
    const id = egg.dataset.hvId; if (id === st.elegido) return;
    pending = true; const r = await call('POST', { action: 'elegir', id }); pending = false;
    if (!r.ok) { toast(r.error || 'No se ha podido elegir ese huevo.', { kind: 'bad', ms: 6000 }); return; }
    st = r.estado || { ...st, elegido: id }; paint(); refreshEggImages();
    const b = document.querySelector('[data-hv-id="' + id + '"]'); if (b) b.focus();
    return;
  }
  const h = cur(); if (!h) return;
  if (!(await confirm({ title: 'Eclosionar el huevo de ' + h.elemento, text: 'Las tres poses de ' + h.nombre + ' pasarán a ser tu avatar. No cuesta nada, no se pinta con ningún modelo y nada sale de tu equipo. Después podrás cambiar su descripción, ponerle tus propias imágenes o evolucionarlo.', ok: 'Eclosionar', cancel: 'Todavía no' }))) return;
  pending = true; const r = await call('POST', { action: 'eclosionar', id: h.id }); pending = false;
  if (!r.ok) { toast(r.error || 'No se ha podido abrir el huevo.', { kind: 'bad', ms: 7000 }); if (r.estado) { st = r.estado; paint(); } return; }
  toast('¡Ha nacido ' + h.nombre + '!', { kind: 'ok', ms: 2500 });
  setTimeout(() => { location.hash = '#/'; location.reload(); }, 900);   /* el laboratorio se abre de nuevo con el avatar ya puesto */
}
async function start() {
  for (let i = 0; i < 300 && !(lab() && lab().boot); i++) await new Promise((r) => setTimeout(r, 100));
  const L = lab(); if (!L || !L.boot) return;
  const con = !!(L.boot.view && L.boot.view.version);                   /* v260 · con avatar no sale «Elige tu huevo», pero se puede CAMBIAR de huevo */
  try { const i = window.BytgonI18n; if (i && i.ready) await Promise.race([i.ready, new Promise((ok) => setTimeout(ok, 3000))]); } catch { /* sin capa de idiomas */ }   /* v259 · con el idioma ya decidido */
  const r = await call('GET'); if (!r.ok || !Array.isArray(r.huevos)) return;   /* un servidor sin la API de los huevos: el laboratorio de siempre */
  if (con && !('puede_cambiar' in r)) return;                             /* v260 · con avatar y un servidor anterior (aún sin reiniciar): no hay nada que ofrecer */
  st = r;
  if (!document.getElementById('hvCss')) { const s = document.createElement('style'); s.id = 'hvCss'; s.textContent = CSS; document.head.appendChild(s); }
  const main = document.getElementById('avMain'); if (!main) return;
  main.addEventListener('click', onClick);
  let t = 0; obs = new MutationObserver(() => { clearTimeout(t); t = setTimeout(paint, 30); }); obs.observe(main, { childList: true });
  paint();
  /* v259 · cambiar de idioma con la tarjeta a la vista: se piden los textos en el idioma nuevo y se vuelve a pintar */
  try { const i = window.BytgonI18n; if (i && i.on) i.on(async () => { if (gone || pending || !st || !st.lang || st.lang === idiomaUI()) return; const x = await call('GET'); if (!x.ok || !Array.isArray(x.huevos)) return; st = x; const old = document.getElementById('hvCard'); if (old) old.dataset.sel = ''; paint(); }); } catch { /* sin capa de idiomas */ }
}
window.BytgonHuevos = { v: V, estado: () => st, repintar: paint, puedeCambiar, cambiar: abrirCambio };   /* v260 · el menú «⋯» del laboratorio usa las dos últimas */
start();

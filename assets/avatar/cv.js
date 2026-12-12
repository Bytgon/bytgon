// assets/avatar/cv.js — v221 · AVATAR LAB 2 (parte 2): las pestañas «Currículum» y «Carta» del laboratorio.
// El currículum sale del trabajo real del agente (cada habilidad con sus veces, sus días y sus pruebas); el usuario lo cura: valida,
// oculta y destaca. La carta lo resume en una carta de juego que se descarga, se imprime o se comparte «viva» con un enlace revocable.
import { icon, esc, toast, confirm, prompt, menu, fmtAgo } from '/assets/studio-kit/kit.js?v=2550';
import { mountCard, cardPng, ensureCardCss } from '/assets/avatar/card.js?v=255';

let X = null;   /* lo que presta la aplicación: { S, $, $$, call, head, note, seg, render } */
export function initCv(ctx) { X = ctx; X.S.cv = X.S.cv || { data: null, open: {}, poll: null, more: false }; X.S.carta = X.S.carta || { data: null, pub: false, view: null, art: { sel: undefined, plan: null, planning: false, wishes: '', prompt: null, useModel: true, poll: null, err: null } }; }
const api = (action, body) => (body === undefined ? X.call('/api/avatar-cv?action=' + action) : X.call('/api/avatar-cv', { method: 'POST', body: JSON.stringify({ action, ...body }) }));
const fail = (r, what) => { toast((r && r.error) || what || 'No se ha podido.', { kind: 'bad', ms: 6500 }); return null; };
const nf = (n) => String(Number(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const times = (n) => (n === 1 ? '1 vez' : nf(n) + ' veces'); const daysTxt = (n) => (n === 1 ? '1 día' : nf(n) + ' días');
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const monthEs = (ym) => { const [y, m] = String(ym).split('-'); const n = MONTHS[Number(m) - 1] || ym; return n[0].toUpperCase() + n.slice(1) + ' de ' + y; };
/* cuándo fue la última vez, dicho entero («2 d» a secas no se entiende) */
const lastEs = (ts) => { const d = Math.floor((Date.now() - Number(ts)) / 86400000); if (!isFinite(d)) return ''; if (d <= 0) return 'hoy'; if (d === 1) return 'ayer'; if (d < 31) return 'hace ' + d + ' días'; const x = new Date(Number(ts)); return 'en ' + x.toLocaleDateString('es-ES', x.getFullYear() === new Date().getFullYear() ? { month: 'long' } : { month: 'short', year: 'numeric' }); };
const dateEs = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }); };
const AREA_ICON = { prog: 'file-code', sys: 'server', design: 'palette', av: 'film', web: 'megaphone', auto: 'bot', biz: 'landmark', data: 'database' };
const PROD = [['tasks_run', 'Tareas programadas ejecutadas'], ['videos', 'Proyectos de vídeo'], ['clips', 'Vídeos generados'], ['images', 'Imágenes generadas'], ['tools_made', 'Herramientas propias'], ['procedures', 'Procedimientos aprendidos']];

/* ═════════════════════════ Currículum ═════════════════════════ */
export async function loadResume({ wait = false } = {}) { const r = await api('resume' + (wait ? '&wait=1' : '')); if (r.ok) X.S.cv.data = r; return r; }
function watchResume() { clearTimeout(X.S.cv.poll); X.S.cv.poll = setTimeout(async () => { const was = X.S.cv.data && X.S.cv.data.resume ? X.S.cv.data.resume.generatedAt : ''; const r = await loadResume(); if (X.S.route !== 'curriculum') return; if (r.ok && (!r.refreshing || (r.resume && r.resume.generatedAt !== was))) { paintResume(); if (r.refreshing) watchResume(); } else watchResume(); }, 1500); }
const chip = (s) => `<span class="cv-lv" data-l="${s.level}">${esc(s.label)}</span>`;
function skillRow(s, featured, canFeature) {
  const open = !!X.S.cv.open[s.id]; const star = featured.includes(s.id);
  const state = s.stale ? `<span class="cv-st old" title="Hace más de seis meses que no la usa">hace tiempo</span>` : (s.fresh ? `<span class="cv-st now" title="La ha usado en las últimas semanas">en forma</span>` : '');
  const next = s.next ? `Para <strong>${esc(s.next.label)}</strong>: ${[s.next.ok > 0 ? nf(s.next.ok) + ' ' + (s.next.ok === 1 ? 'trabajo más' : 'trabajos más') : '', s.next.days > 0 ? 'en ' + daysTxt(s.next.days) + ' distintos más' : ''].filter(Boolean).join(' ') || 'ya cumple; se actualiza al refrescar'}.` : 'Es el nivel más alto.';
  const refs = (s.refs || []).map((r) => `<a class="cv-ref" href="/admin.html?c=${encodeURIComponent(r.conv)}" target="_blank" rel="noopener">${icon('message-square')} Conversación del ${esc(dateEs(r.ts))} ${icon('external-link')}</a>`).join('');
  return `<div class="cv-row${open ? ' open' : ''}" data-skill="${esc(s.id)}">
    <button class="cv-main" type="button" data-cv="toggle" aria-expanded="${open}"><span class="cv-name">${esc(s.name)}${s.validated ? ` <span class="cv-ok" title="Validada por ti">${icon('badge-check')}</span>` : ''}</span>${chip(s)}<span class="cv-meta">${times(s.uses)} · ${daysTxt(s.days)}${s.last ? ' · última vez, ' + esc(lastEs(s.last)) : ''}</span>${state}<span class="cv-car">${icon(open ? 'chevron-down' : 'chevron-right')}</span></button>
    ${open ? `<div class="cv-more"><p class="av-dim">${next}${s.tries > s.uses ? ` De ${nf(s.tries)} intentos, ${nf(s.uses)} salieron bien.` : ''}</p>
      ${refs ? `<div class="cv-refs"><b>Pruebas</b>${refs}</div>` : `<p class="av-dim">Sus pruebas están en conversaciones que ya no se conservan (la experiencia cuenta igual).</p>`}
      <div class="cv-acts"><button class="sk-btn sm" type="button" data-cv="star" aria-pressed="${star}" ${!star && !canFeature ? 'disabled title="Ya hay seis destacadas: quita una antes"' : ''}>${icon('star')} ${star ? 'Quitar de la carta' : 'Destacar en la carta'}</button><button class="sk-btn sm" type="button" data-cv="validate" aria-pressed="${!!s.validated}">${icon('badge-check')} ${s.validated ? 'Quitar mi validación' : 'Validarla'}</button><button class="sk-btn sm" type="button" data-cv="hide">${icon('eye-off')} Ocultarla</button></div></div>` : ''}
  </div>`;
}
function paintResume() {
  const main = X.$('#avMain'); const d = X.S.cv.data;
  const refreshBtn = `<button class="sk-btn sm" type="button" data-cv="refresh" ${d && d.refreshing ? 'disabled' : ''}>${d && d.refreshing ? '<span class="sk-spin"></span> Leyendo el historial…' : icon('refresh-cw') + ' Actualizar'}</button>`;
  const top = X.head('Currículum', 'Lo que el agente ha demostrado <b>haciendo</b>. Sale de su trabajo real: aquí nadie reparte puntos.', d && d.available ? `<div class="cv-headacts">${refreshBtn}<button class="sk-btn sm" type="button" data-cv="print" title="Imprimir o guardar en PDF">${icon('printer')} Imprimir</button></div>` : '');
  if (!d) { main.innerHTML = top + `<div class="av-load"><span class="sk-spin"></span> Abriendo el currículum…</div>`; return; }
  if (!d.available) { main.innerHTML = top + `<div class="av-card">${X.note('', 'info', `<b>El currículum necesita el historial de conversaciones en este equipo.</b>En una instalación sin disco propio no hay de dónde sacarlo.`)}</div>`; return; }
  const cv = d.resume; if (!cv) { main.innerHTML = top + `<div class="av-load"><span class="sk-spin"></span> Leyendo el historial por primera vez…</div>`; return; }
  const T = cv.totals; const shown = cv.skills.filter((s) => !s.hidden), hidden = cv.skills.filter((s) => s.hidden); const canFeature = cv.featured.length < ((d.catalog && d.catalog.featured_max) || 6);
  const areas = ((d.catalog && d.catalog.areas) || []).map((a) => ({ ...a, list: shown.filter((s) => s.area === a.id) })).filter((a) => a.list.length).sort((a, b) => b.list.reduce((n, s) => n + s.points, 0) - a.list.reduce((n, s) => n + s.points, 0));
  const prod = PROD.filter(([k]) => cv.production && cv.production[k] > 0).map(([k, l]) => `<div class="cv-num"><b>${nf(cv.production[k])}</b><span>${esc(l)}</span></div>`).join('');
  const procs = (cv.training && cv.training.procedures) || []; const moreP = X.S.cv.more ? procs : procs.slice(-8);
  main.innerHTML = top + (d.error ? `<div class="av-card" style="margin-bottom:14px">${X.note('warn', 'triangle-alert', 'La última lectura del historial falló: ' + esc(d.error))}</div>` : '') +
    `<div class="av-card cv-hero" data-rank="${esc(cv.rank.id)}"><div class="cv-rank"><span class="cv-badge">${esc(cv.rank.name)}</span><span class="cv-pips">${Array.from({ length: cv.rank.of }, (_, i) => `<i${i < cv.rank.level ? ' class="on"' : ''}></i>`).join('')}</span></div>
       <div class="cv-headline"><p class="sel-ok">${esc(cv.headline)}</p><button class="av-ib" type="button" data-cv="headline" title="Cambiar el titular" aria-label="Cambiar el titular">${icon('pencil')}</button></div>
       <div class="cv-nums"><div class="cv-num"><b>${nf(T.skills)}</b><span>habilidades demostradas</span></div><div class="cv-num"><b>${nf(T.days)}</b><span>días de trabajo</span></div><div class="cv-num"><b>${nf(T.ok)}</b><span>trabajos que salieron bien</span></div><div class="cv-num"><b>${nf(T.expert)}</b><span>a nivel experto</span></div></div>
       <p class="av-dim" style="font-size:12.5px;margin-top:10px">${T.since ? 'Desde el ' + esc(dateEs(T.since)) + '. ' : ''}Actualizado ${esc(fmtAgo(Date.parse(cv.generatedAt)))}. En la carta salen las ${cv.featured.length} destacadas${cv.featured.length ? ' (★)' : ''}.</p></div>` +
    (shown.length ? areas.map((a) => `<div class="av-card"><h3>${icon(AREA_ICON[a.id] || 'layers')} ${esc(a.name)}</h3><div class="cv-list">${a.list.map((s) => skillRow(s, cv.featured, canFeature)).join('')}</div></div>`).join('')
      : `<div class="av-card">${X.note('', 'info', '<b>Todavía no hay trabajo demostrado.</b>En cuanto el agente use sus herramientas (consola, archivos, imágenes, vídeo, redes, tareas…), las habilidades aparecerán aquí solas, con sus pruebas.')}</div>`) +
    (cv.timeline.length ? `<div class="av-card"><h3>${icon('calendar-days')} Experiencia, mes a mes</h3><div class="cv-time">${cv.timeline.slice(0, 12).map((m) => `<div><b>${esc(monthEs(m.month))}</b><span>${daysTxt(m.days)} de trabajo</span><em>${m.top.map((id) => esc((cv.skills.find((s) => s.id === id) || {}).name || id)).join(' · ')}</em></div>`).join('')}</div></div>` : '') +
    (prod ? `<div class="av-card"><h3>${icon('layers')} Lo que ha producido</h3><div class="cv-nums">${prod}</div></div>` : '') +
    (procs.length ? `<div class="av-card"><h3>${icon('graduation-cap')} Formación: procedimientos aprendidos</h3><div class="av-chips">${moreP.map((p) => `<span class="av-chip">${esc(p.name)}</span>`).join('')}</div>${procs.length > 8 ? `<div class="acts" style="margin-top:10px"><button class="sk-btn sm" type="button" data-cv="more">${X.S.cv.more ? 'Ver menos' : 'Ver los ' + procs.length}</button></div>` : ''}<p class="av-dim" style="font-size:12.5px;margin-top:8px">Solo los ves tú: no salen en la carta.</p></div>` : '') +
    (hidden.length ? `<div class="av-card"><h3>${icon('eye-off')} Ocultas (${hidden.length})</h3><div class="av-chips">${hidden.map((s) => `<button class="av-chip cv-unhide" type="button" data-cv="unhide" data-id="${esc(s.id)}" title="Volver a enseñarla">${esc(s.name)} ${icon('eye')}</button>`).join('')}</div></div>` : '') +
    `<div class="av-card">${X.note('', 'info', `<b>Cómo se mide</b>Cada vez que el agente usa una herramienta y sale bien, cuenta como evidencia de las habilidades que demuestra (un comando de <i>git</i>, un archivo <i>.py</i> escrito, un vídeo montado, una entrada publicada…). El nivel pide <strong>veces y días distintos</strong>: Intermedio, 8 trabajos en 3 días; Avanzado, 40 en 8; Experto, 150 en 20. De cada evidencia solo se guarda la habilidad, el día y en qué conversación fue: nunca el comando ni el contenido.`)}</div>`;
}
export function viewCurriculum() { paintResume(); const d = X.S.cv.data; if (!d || Date.now() - (X.S.cv.at || 0) > 15000) { X.S.cv.at = Date.now(); loadResume().then((r) => { if (X.S.route !== 'curriculum') return; paintResume(); if (r.ok && (r.refreshing || (r.available && !r.resume))) watchResume(); }); } else if (d.refreshing) watchResume(); }
async function prefsPatch(patch, okText) { const r = await api('resume_prefs', patch); if (!r.ok) return fail(r); X.S.cv.data = { ...X.S.cv.data, resume: r.resume, prefs: r.prefs }; X.S.carta.data = null; if (okText) toast(okText, { kind: 'ok', ms: 2000 }); paintResume(); return r; }

/* ═════════════════════════ Carta ═════════════════════════ */
const SHOW_LABEL = { name: ['El nombre', 'Si no, sale solo «qué es».'], headline: ['Mi titular', 'Si no, el automático.'], skills: ['Las habilidades destacadas', 'Las seis de la carta, con su nivel.'], stats: ['Las cifras', 'Días de trabajo, habilidades, trabajos hechos.'], production: ['Lo que ha producido', 'Vídeos, imágenes, tareas (solo en los datos del enlace).'], motion: ['El vídeo de la pose', 'Si la pose tiene vídeo, la carta se mueve.'] };
export async function loadCard() { const r = await api('card'); if (r.ok) X.S.carta.data = r; return r; }
/* ── la ilustración de la carta (opcional): se elige entre la pose y las ilustraciones guardadas; pintar una enseña antes el precio ── */
const AR = () => X.S.carta.art;
/* la miniatura de una imagen servida por la API de recursos (otra dirección —el huevo, una imagen externa— se deja como está) */
const thumb = (u, w) => (/^\/api\/asset\?/.test(String(u)) ? String(u).replace(/&w=\d+/, '') + '&w=' + w : String(u || ''));
const artSel = () => { const d = X.S.carta.data; const use = (d.art && d.art.use) || ''; return AR().sel === undefined ? use : AR().sel; };
/** La carta que se enseña: la del público, la guardada, o la guardada con el arte que se está mirando (vista previa). */
function shownCard() {
  const d = X.S.carta.data; if (X.S.carta.pub) return d.public_preview; const use = (d.art && d.art.use) || ''; const sel = artSel(); if (sel === use) return d.card;
  if (!sel) return { ...d.card, art: d.pose_art };
  const it = ((d.art && d.art.items) || []).find((x) => x.id === sel); return it ? { ...d.card, art: { kind: 'art', fit: 'cover', pose: d.card.art.pose, image: it.url + '&w=1024', display: 'image', show: 'image' } } : d.card;
}
function planBox(pl) {
  const e = pl.estimate; const A = AR(); const who = e ? `${esc(e.label || e.provider)}${e.model ? ' · ' + esc(e.model) : ''}` : 'ningún pintor listo';
  const price = !e ? '' : (e.free ? '<b>Gratis</b>' : (e.known ? `<b>≈ ${X.usd(e.total)}</b><span class="av-dim">una imagen</span>` : '<b>Precio no publicado</b><span class="av-dim">el pintor dirá el coste exacto al terminar</span>'));
  const model = pl.refs.find((r) => r.k === 'model'); const mb = pl.model_base || {};
  return `<div class="cv-plan"><h4 class="cv-h4">${icon('coins')} Lo que va a costar</h4><div class="av-price">${price}</div>
    <p class="av-dim" style="margin:6px 0 12px">Pinta: <b style="color:var(--ink)">${who}</b>. <a href="#/pintor" style="color:var(--blue-ink);font-weight:650">Cambiar de pintor</a></p>
    ${(pl.notes || []).length ? X.note(e ? '' : 'warn', e ? 'info' : 'triangle-alert', pl.notes.map(esc).join('<br>')) + '<div style="height:12px"></div>' : ''}
    <label class="cv-lab" for="cvWishes">Cómo la quieres <small>(opcional)</small></label>
    <textarea class="av-in small" id="cvWishes" maxlength="1000" placeholder="Por ejemplo: en su taller, de noche, con chispas alrededor">${esc(A.wishes)}</textarea>
    <div class="cv-refsent"><b>Se le manda:</b>${pl.refs.length ? pl.refs.map((r) => `<span class="cv-refimg"><img src="${esc(r.url)}${/^\/api\/asset/.test(r.url) ? '&w=128' : ''}" alt="" loading="lazy"><em>${esc(r.label)}</em></span>`).join('') : '<span class="av-dim">solo el texto (este pintor no acepta imágenes)</span>'}</div>
    ${mb.source ? `<label class="av-switch"><input type="checkbox" id="cvUseModel" ${A.useModel ? 'checked' : ''}><span><b>Usar el modelo base</b><small>Una ilustración de ejemplo: de ella se copia solo la composición y el acabado, para que todas las cartas tengan el mismo aire.</small></span></label>` : ''}
    <details class="cv-det"${A.prompt != null ? ' open' : ''}><summary>Ver el texto exacto que recibe el pintor</summary><textarea class="av-in mono" id="cvPrompt" rows="12" spellcheck="false">${esc(A.prompt != null ? A.prompt : pl.prompt)}</textarea><p class="av-dim" style="font-size:12.5px;margin-top:6px">Puedes cambiarlo: se usará tal cual lo dejes.${A.prompt != null ? ' <button class="cv-linkbtn" type="button" data-cv="art-reset">Volver al texto propuesto</button>' : ''}</p></details>
    <div class="acts cv-shareacts"><button class="sk-btn primary" type="button" data-cv="art-run" ${e ? '' : 'disabled'}>${icon('paintbrush')} Pintar${e && e.known && !e.free ? ' · ' + X.usd(e.total) : ''}</button><button class="sk-btn" type="button" data-cv="art-cancel">Cancelar</button></div></div>`;
}
function artHtml(d) {
  const a = d.art || { items: [], use: null }; const A = AR(); const use = a.use || ''; const sel = artSel(); const job = a.job; const running = !!(a.busy || (job && job.running)); const mb = a.model_base || {};
  const pose = d.pose_art || {}; const it = a.items.find((x) => x.id === sel);
  const thumbs = `<div class="cv-art" role="group" aria-label="Arte de la carta"><button type="button" data-cv="art-pick" data-id="" aria-pressed="${sel === ''}" class="pose">${pose.image ? `<img src="${esc(thumb(pose.image, 256))}" alt="">` : ''}<span>${use === '' ? 'La pose · en la carta' : 'La pose'}</span></button>${a.items.map((x) => `<button type="button" data-cv="art-pick" data-id="${esc(x.id)}" aria-pressed="${sel === x.id}"><img src="${esc(x.url)}&w=256" alt="Ilustración del ${esc(dateEs(x.createdAt))}" loading="lazy"><span>${x.id === use ? 'En la carta' : esc(dateEs(x.createdAt))}</span></button>`).join('')}</div>`;
  let acts = '';
  if (it) { const cost = it.cost != null ? ' · costó ' + X.usd(it.cost) : ''; acts = `<p class="av-dim" style="font-size:12.5px;margin:2px 0 10px">${sel === use ? 'Es la que lleva la carta.' : '<b style="color:var(--ink)">Vista previa:</b> así queda la carta con esta ilustración.'} Pintada por ${esc(it.model || it.provider || 'el pintor')}${cost}.${it.used_refs ? '' : ' No partió de la imagen de tu avatar.'}</p>
      <div class="acts cv-shareacts">${sel === use ? `<button class="sk-btn sm" type="button" data-cv="art-use" data-id="">${icon('undo-2')} Volver a la pose</button>` : `<button class="sk-btn primary sm" type="button" data-cv="art-use" data-id="${esc(it.id)}">${icon('check')} Usar en la carta</button>`}<button class="sk-btn sm" type="button" data-cv="art-more" data-id="${esc(it.id)}" aria-haspopup="menu">${icon('ellipsis')} Más</button></div>`; }
  else if (sel === '' && use !== '') acts = `<p class="av-dim" style="font-size:12.5px;margin:2px 0 10px"><b style="color:var(--ink)">Vista previa:</b> así queda la carta con la pose.</p><div class="acts cv-shareacts"><button class="sk-btn primary sm" type="button" data-cv="art-use" data-id="">${icon('check')} Usar la pose</button></div>`;
  const state = running ? X.note('', 'loader-circle', '<b>Pintando la ilustración…</b>Suele tardar alrededor de un minuto. Puedes seguir con otra cosa: aparecerá aquí sola.') + '<div style="height:12px"></div>'
    : (A.err ? X.note('warn', 'triangle-alert', '<b>No se pudo pintar</b>' + esc(A.err.text) + (A.err.code === 'paint' ? ' No se ha pintado con otro pintor en su lugar.' : '')) + '<div style="height:12px"></div>' : '');
  const more = A.plan ? planBox(A.plan) : (running ? '' : `<div class="acts cv-shareacts"><button class="sk-btn" type="button" data-cv="art-plan" ${A.planning ? 'disabled' : ''}>${A.planning ? '<span class="sk-spin"></span> Preparando…' : icon('sparkles') + ' Pintar una ilustración con IA'}</button></div><p class="av-dim" style="font-size:12.5px;margin-top:8px">Opcional: la carta ya funciona con la pose, sin gastar nada. Antes de pintar verás el precio.</p>`);
  const mbLine = mb.source ? `<p class="av-dim" style="font-size:12.5px;margin-top:10px">Modelo base: ${mb.source === 'own' ? 'el tuyo' : 'el que trae Bytgon'}.${mb.own ? ' <button class="cv-linkbtn" type="button" data-cv="art-model-clear">Dejar de usar el mío</button>' : ''}</p>` : '';
  /* donde se publican actualizaciones y aún no hay modelo base del producto: cómo crearlo (una vez) */
  const pubHint = mb.can_publish && !mb.product ? `<p class="av-dim" style="font-size:12.5px;margin-top:10px">Esta instalación publica actualizaciones y aún no hay <b style="color:var(--ink)">modelo base del producto</b>: pinta una ilustración que te guste y márcala en «Más → Modelo base del producto»; desde la siguiente actualización, las cartas de todos saldrán con ese acabado.</p>` : '';
  return `<div class="av-card" id="cvArtCard"><h3>${icon('image')} Arte de la carta</h3>${thumbs}${acts}${state}${more}${mbLine}${pubHint}</div>`;
}
function paintCard() {
  const main = X.$('#avMain'); const d = X.S.carta.data; const top = X.head('Carta', 'Tu avatar y lo que su agente ha demostrado, en una carta. Se descarga, se imprime o se comparte «viva»: los datos se ponen al día solos.');
  if (!d) { main.innerHTML = top + `<div class="av-load"><span class="sk-spin"></span> Preparando la carta…</div>`; return; }
  const keep = { y: window.scrollY, wishes: X.$('#cvWishes') && document.activeElement === X.$('#cvWishes') };
  const link = d.link; const pub = X.S.carta.pub; const show = (link && link.show) || X.S.carta.show || { name: true, headline: true, skills: true, stats: true, production: false, motion: true };
  const url = link ? location.origin + link.path : ''; const usesArt = d.card.art.kind === 'art';
  const switches = (d.show_keys || Object.keys(SHOW_LABEL)).map((k) => `<label class="av-switch"><input type="checkbox" data-show="${k}" ${show[k] ? 'checked' : ''}><span><b>${esc(SHOW_LABEL[k][0])}</b><small>${esc(SHOW_LABEL[k][1])}</small></span></label>`).join('');
  main.innerHTML = top + `<div class="av-grid cv-cardgrid"><div class="av-card av-print"><div id="avCard"></div>
      <div style="margin-top:14px"${usesArt && artSel() !== '' ? ' hidden' : ''}>${X.seg('cardpose', d.card.owner.pose, [['base', 'En calma'], ['thinking', 'Pensando'], ['sleeping', 'Durmiendo']])}</div>
      <div class="acts cv-cardacts"><button class="sk-btn primary" type="button" data-cv="png">${icon('download')} Descargar (PNG)</button><button class="sk-btn" type="button" data-cv="print">${icon('printer')} Imprimir o guardar en PDF</button></div>
      <label class="av-switch" style="margin-top:8px"><input type="checkbox" id="cvPub" ${pub ? 'checked' : ''}><span><b>Verla como la verá el público</b><small>Con lo que hayas dejado a la vista en «Carta viva».</small></span></label></div>
    <div>${artHtml(d)}<div class="av-card"><h3>${icon('share-2')} Carta viva</h3>
        ${link ? `<p>Cualquiera con este enlace ve tu carta con los datos al día. No necesita cuenta.</p>
          <div class="cv-link"><input class="av-in sel-ok" id="cvUrl" readonly value="${esc(url)}" aria-label="Enlace de la carta viva"><button class="sk-btn" type="button" data-cv="copy">${icon('copy')} Copiar</button></div>
          <p class="av-dim" style="font-size:12.5px;margin:8px 0 14px">${link.views ? 'Vista ' + times(link.views) + (link.lastViewAt ? ' · la última, ' + esc(fmtAgo(Date.parse(link.lastViewAt))) : '') : 'Todavía no la ha visto nadie'} · creada el ${esc(dateEs(link.createdAt))}</p>`
        : `<p><b>Ahora mismo no se comparte.</b> Si creas un enlace, quien lo tenga verá la carta —y nada más— con los datos siempre al día. Lo puedes cambiar o retirar cuando quieras.</p><div style="height:12px"></div>`}
        <h4 class="cv-h4">Qué se ve</h4>${switches}
        <div class="acts cv-shareacts">${link ? `<a class="sk-btn sm" href="${esc(link.path)}" target="_blank" rel="noopener">${icon('external-link')} Abrirla</a><button class="sk-btn sm" type="button" data-cv="regen">${icon('rotate-cw')} Cambiar el enlace</button><button class="sk-btn sm" type="button" data-cv="unshare">${icon('lock')} Dejar de compartir</button>` : `<button class="sk-btn primary" type="button" data-cv="share">${icon('link')} Crear el enlace</button>`}</div>
        <p class="av-dim" style="font-size:12.5px;margin-top:10px">Nunca salen tus conversaciones, tus archivos, la descripción de la ficha, lo que gastas ni con qué pintas.</p></div>
      <div class="av-card"><h3>${icon('star')} Qué habilidades salen</h3><p>Las <b>${d.card.skills.length}</b> destacadas del currículum${d.card.owner.hidden ? ` (tienes ${d.card.owner.hidden} oculta${d.card.owner.hidden === 1 ? '' : 's'})` : ''}. El color de la carta lo da el rango: <b>${esc(d.card.rank.name)}</b>.</p><div class="acts" style="margin-top:12px"><a class="sk-btn sm" href="#/curriculum">${icon('briefcase')} Elegirlas en el currículum</a></div></div></div></div>`;
  ensureCardCss(); X.S.carta.view = mountCard(X.$('#avCard'), shownCard(), { live: true });
  if (keep.wishes && X.$('#cvWishes')) { const w = X.$('#cvWishes'); w.focus(); try { w.setSelectionRange(w.value.length, w.value.length); } catch { /* da igual */ } }
  if (keep.y) window.scrollTo(0, keep.y);
  const a = d.art; if (a && (a.busy || (a.job && a.job.running))) watchArt();
}
/* mientras se pinta: se pregunta cada 2 s; al terminar, la ilustración nueva aparece seleccionada (vista previa) */
function watchArt() { const A = AR(); clearTimeout(A.poll); A.poll = setTimeout(async () => { const r = await api('card_art'); if (!r.ok) { if (X.S.route === 'carta') watchArt(); return; }
    if (r.busy || (r.job && r.job.running)) { X.S.carta.data.art = r; if (X.S.route === 'carta') watchArt(); return; }
    const full = await loadCard(); if (!full.ok) return; const job = r.job || {};
    if (job.id) { A.sel = job.id; A.err = null; toast('Ilustración lista: mírala en la carta y decide si la usas.', { kind: 'ok', ms: 5000 }); for (const n of job.notes || []) toast(n, { ms: 7000 }); }
    else if (job.error) A.err = { text: job.error, code: job.code || '' };   /* el fallo se enseña a quien lo ha visto ocurrir (no al abrir la página otro día) */
    if (X.S.route === 'carta') paintCard(); }, 2000); }
async function artPlan({ quiet = false } = {}) { const A = AR(); if (!quiet) { A.planning = true; A.err = null; paintCard(); } const r = await api('card_art_plan', X.withKeys({ wishes: A.wishes, use_model: A.useModel })); A.planning = false; if (!r.ok) { A.plan = null; fail(r); if (X.S.route === 'carta') paintCard(); return null; } A.plan = r; if (X.S.route === 'carta') paintCard(); return r; }
export function viewCard() { paintCard(); loadCard().then((r) => { if (X.S.route !== 'carta') return; if (!r.ok) { X.$('#avMain').innerHTML = X.head('Carta', '') + `<div class="av-card">${X.note('warn', 'triangle-alert', esc(r.error || 'No se ha podido preparar la carta.'))}</div>`; return; } paintCard(); }); }
const showNow = () => Object.fromEntries(X.$$('[data-show]').map((i) => [i.dataset.show, i.checked]));
async function shareDo(body, okText) { const r = await api('card_share', body); if (!r.ok) return fail(r); X.S.carta.data = r; if (okText) toast(okText, { kind: 'ok', ms: 2600 }); paintCard(); return r; }

/* ═════════════════════════ eventos (los reparte la aplicación) ═════════════════════════ */
export async function cvClick(e) {
  const b = e.target.closest('[data-cv]'); if (!b) return false; const a = b.dataset.cv; const row = b.closest('[data-skill]'); const id = row ? row.dataset.skill : b.dataset.id; const d = X.S.cv.data; const cv = d && d.resume;
  if (a === 'toggle') { X.S.cv.open[id] = !X.S.cv.open[id]; paintResume(); }
  else if (a === 'refresh') { const r = await api('resume_refresh', {}); if (!r.ok) return fail(r), true; X.S.cv.data = { ...d, refreshing: true }; paintResume(); watchResume(); }
  else if (a === 'star') { const cur = cv.featured.slice(); const i = cur.indexOf(id); if (i >= 0) cur.splice(i, 1); else cur.push(id); await prefsPatch({ featured: cur }, i >= 0 ? 'Quitada de la carta.' : 'Destacada en la carta.'); }
  else if (a === 'validate') { const s = cv.skills.find((x) => x.id === id); await prefsPatch({ validate: { [id]: !s.validated } }, s.validated ? 'Validación retirada.' : 'Validada.'); }
  else if (a === 'hide') { if (!(await confirm({ title: 'Ocultar «' + (cv.skills.find((x) => x.id === id) || {}).name + '»', text: 'Deja de salir en el currículum y en la carta, y no cuenta para el rango. La puedes volver a enseñar cuando quieras.', ok: 'Ocultarla' }))) return true; delete X.S.cv.open[id]; await prefsPatch({ hide: { [id]: true } }, 'Oculta.'); }
  else if (a === 'unhide') await prefsPatch({ hide: { [id]: false } }, 'Vuelve a verse.');
  else if (a === 'more') { X.S.cv.more = !X.S.cv.more; paintResume(); }
  else if (a === 'headline') { const v = await prompt({ title: 'Titular del currículum', label: 'Una línea que lo resuma (vacío: el automático)', value: d.prefs && d.prefs.headline ? d.prefs.headline : '', placeholder: cv.headline_auto, ok: 'Guardar' }); if (v == null) return true; await prefsPatch({ headline: v }, 'Titular guardado.'); }
  else if (a === 'png') { b.disabled = true; try { const c = shownCard(); const blob = await cardPng(c); const u = URL.createObjectURL(blob); const l = document.createElement('a'); l.href = u; l.download = 'carta-' + (c.name || c.kind || 'bytgon').toLowerCase().replace(/[^a-z0-9áéíóúñü]+/gi, '-').replace(/^-|-$/g, '') + '.png'; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); X.S.carta.lastPng = { size: blob.size, type: blob.type }; toast('Carta descargada.', { kind: 'ok', ms: 2200 }); } catch (err) { toast(String(err.message || err), { kind: 'bad' }); } finally { b.disabled = false; } }
  else if (a === 'print') window.print();
  else if (a === 'copy') { const u = X.$('#cvUrl'); try { await navigator.clipboard.writeText(u.value); toast('Enlace copiado.', { kind: 'ok', ms: 2000 }); } catch { u.focus(); u.select(); toast('Selecciona y copia el enlace.', { ms: 3500 }); } }
  else if (a === 'share') await shareDo({ enable: true, show: showNow() }, 'Enlace creado: ya se puede compartir.');
  else if (a === 'regen') { if (!(await confirm({ title: 'Cambiar el enlace', text: 'El enlace de ahora deja de funcionar al momento y se crea otro. Quien tuviera el anterior ya no verá la carta.', ok: 'Cambiarlo' }))) return true; await shareDo({ enable: true, regenerate: true, show: showNow() }, 'Enlace nuevo creado.'); }
  else if (a === 'art-pick') { AR().sel = b.dataset.id || ''; paintCard(); }
  else if (a === 'art-use') { const r = await api('card_art_use', { id: b.dataset.id || '' }); if (!r.ok) return fail(r), true; X.S.carta.data = r; AR().sel = undefined; toast(b.dataset.id ? 'La carta lleva ahora esta ilustración.' : 'La carta vuelve a llevar la pose.', { kind: 'ok', ms: 2400 }); paintCard(); }
  else if (a === 'art-more') { const aid = b.dataset.id; const mb = (X.S.carta.data.art && X.S.carta.data.art.model_base) || {};
    const setModel = async (product) => { if (!(await confirm({ title: product ? 'Modelo base del producto' : 'Usar como modelo base', text: product ? 'Esta ilustración será la referencia de estilo de esta instalación Y viajará en las actualizaciones que publiques: las cartas de quien se actualice saldrán con este mismo acabado.' : 'Las próximas ilustraciones de esta instalación copiarán de esta la composición y el acabado (no el personaje).', ok: 'Usarla' }))) return; const r = await api('card_model', { id: aid, product }); if (!r.ok) return fail(r); X.S.carta.data = r; toast(r.shipped ? 'Modelo base guardado: viajará en la próxima actualización que publiques.' : 'Modelo base guardado.', { kind: 'ok', ms: 3800 }); paintCard(); };
    menu([{ label: 'Usar como modelo base', icon: 'layout-template', run: () => setModel(false) }, ...(mb.can_publish ? [{ label: 'Modelo base del producto (viaja en tus actualizaciones)', icon: 'package', run: () => setModel(true) }] : []), { sep: true },
      { label: 'Quitar esta ilustración', icon: 'trash-2', danger: true, run: async () => { if (!(await confirm({ title: 'Quitar la ilustración', text: 'Deja de estar en la carta. El archivo va a la copia de seguridad: no se borra.', ok: 'Quitar', danger: true }))) return; const r = await api('card_art_remove', { id: aid }); if (!r.ok) return fail(r); X.S.carta.data = r; AR().sel = undefined; toast('Ilustración quitada.', { kind: 'ok', ms: 2200 }); paintCard(); } }], { anchor: b, align: 'end' }); }
  else if (a === 'art-plan') await artPlan();
  else if (a === 'art-cancel') { const A = AR(); A.plan = null; A.prompt = null; paintCard(); }
  else if (a === 'art-reset') { AR().prompt = null; paintCard(); }
  else if (a === 'art-run') { const A = AR(); b.disabled = true; const w = X.$('#cvWishes'); if (w) A.wishes = w.value;
    const r = await api('card_art_run', X.withKeys({ wishes: A.wishes, use_model: A.useModel, ...(A.prompt != null && A.prompt.trim() ? { prompt: A.prompt } : {}), confirm: true }));
    if (!r.ok) { b.disabled = false; return fail(r), true; } A.plan = null; A.prompt = null; X.S.carta.data.art = { ...(X.S.carta.data.art || {}), busy: true, job: { running: true } }; paintCard(); }
  else if (a === 'art-model-clear') { const r = await api('card_model_clear', {}); if (!r.ok) return fail(r), true; X.S.carta.data = r; paintCard(); }
  else if (a === 'unshare') { if (!(await confirm({ title: 'Dejar de compartir la carta', text: 'El enlace deja de funcionar al momento. Podrás crear otro cuando quieras.', ok: 'Dejar de compartir', danger: true }))) return true; await shareDo({ enable: false }, 'La carta ya no se comparte.'); }
  return true;
}
export async function cvChange(e) {
  if (e.target.id === 'cvUseModel') { AR().useModel = e.target.checked; await artPlan({ quiet: true }); return true; }
  if (e.target.id === 'cvWishes') { const A = AR(); A.wishes = e.target.value; if (A.plan && A.prompt == null) await artPlan({ quiet: true }); return true; }
  if (e.target.id === 'cvPub') { X.S.carta.pub = e.target.checked; paintCard(); return true; }
  if (e.target.dataset && e.target.dataset.show) { const show = showNow(); if (X.S.carta.data && X.S.carta.data.link) await shareDo({ enable: true, show }); else { X.S.carta.show = show; } return true; }
  return false;
}
/** Lo que se escribe en el plan de la ilustración (se guarda para que un repintado no lo pierda). */
export function cvInput(e) { const A = AR(); if (e.target.id === 'cvWishes') A.wishes = e.target.value; else if (e.target.id === 'cvPrompt') A.prompt = e.target.value; }
export async function cvSeg(name, v) { if (name !== 'cardpose') return false; const r = await api('card_prefs', { pose: v }); if (!r.ok) return fail(r), true; X.S.carta.data = r; paintCard(); return true; }
/** Resumen para «Mi avatar»: rango y lo mejor del currículum (se pide una vez; si falla, no sale). */
export async function cvSummary(box) { if (!box) return; let d = X.S.cv.data; if (!d) { const r = await loadResume(); if (!r.ok) return; d = r; } const cv = d.resume; if (!d.available || !cv || !box.isConnected) return; const best = cv.skills.filter((s) => !s.hidden).slice(0, 3);
  box.innerHTML = `<div class="av-card cv-sum" data-rank="${esc(cv.rank.id)}"><h3>${icon('briefcase')} Currículum</h3><div class="cv-rank"><span class="cv-badge">${esc(cv.rank.name)}</span><span class="av-dim">${nf(cv.totals.skills)} habilidades · ${daysTxt(cv.totals.days)} de trabajo</span></div>${best.length ? `<div class="av-chips" style="margin-top:10px">${best.map((s) => `<span class="av-chip">${esc(s.name)} ${chip(s)}</span>`).join('')}</div>` : '<p class="av-dim" style="margin-top:8px">Todavía sin trabajo demostrado.</p>'}<div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><a class="sk-btn sm" href="#/curriculum">Ver el currículum</a><a class="sk-btn sm" href="#/carta">${icon('wallet-cards')} Su carta</a></div></div>`; }

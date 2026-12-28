// assets/pc2/app.js — CONTROL 2 · la página (/pc2.html)
// =====================================================================================================================
// «En directo» (lo que ve y hace el agente en un aparato tuyo, paso a paso; confirmar lo delicado; PARAR), tus
// dispositivos (emparejar con un código de un solo uso, apagar, quitar), el historial y la guía.
//   · PARAR está siempre a la vista mientras hay una tarea, mide 48 px y para de verdad (lo hace el servidor).
//   · Una sola espera larga (25 s) trae los sucesos: nada de sondeos rápidos. Con la pestaña oculta no se pide nada.
//   · Se escribe en el DOM solo si cambia (cada zona recuerda lo último que pintó).
//   · Lo que viene de un aparato (texto de su pantalla) se pinta SIEMPRE escapado: es dato, no HTML.
//   · IDIOMAS (capa de la casa, assets/bytgon-i18n.js + assets/i18n/en/pc2.json): cada frase fija va SOLA en su nodo de texto, y lo que
//     no es de la casa (el nombre de un aparato, lo que escribió el modelo o la persona, un código) va en un <span translate="no">.
//     Aquí nunca se compara con lo que hay pintado (en inglés ya no es lo que se escribió): cada zona recuerda el HTML que pidió.
// =====================================================================================================================
import { icon, esc, toast, menu, confirm, prompt, theme } from '/assets/studio-kit/kit.js?v=2550';
import * as N from './nucleo.js?v=287';
import { createPorteador, hasBridge, wantsCarry, setCarry, LS_CARRY } from './porteador.js?v=287';

const $ = (s, r = document) => r.querySelector(s);
const TABS = [['directo', 'En directo', 'radio'], ['dispositivos', 'Dispositivos', 'laptop'], ['historial', 'Historial', 'history'], ['guia', 'Guía', 'book-open']];
const S = { token: null, tab: 'directo', live: N.emptyLive(), boot: null, open: '', shotUrl: {}, shotSeq: {}, pairing: null, polling: false, fails: 0, porteador: null, carry: { phase: 'idle', reason: '' }, old: null };
window.__pc2 = { S, N };
/** Escribir en el DOM solo si cambia. */
const put = (el, html) => { if (!el || el.__h === html) return false; el.__h = html; el.innerHTML = html; return true; };
const KIND_ICON = { pc: 'laptop', android: 'smartphone', iphone: 'smartphone', browser: 'globe', other: 'plug' };
/** Lo que NO es de la casa: se enseña tal cual, en cualquier idioma. */
const raw = (s) => `<span translate="no">${esc(s)}</span>`;
/** Una frase fija, sola en su nodo (así la capa de idiomas la encuentra entera). Varias se unen con « · ». */
const seg = (s) => `<span>${esc(s)}</span>`;
const dots = (list) => list.filter(Boolean).join(' · ');
const fmtDate = (t) => { if (!t) return '—'; const d = new Date(t); return isNaN(d) ? '—' : d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

/* ───────────────────────────── servidor ───────────────────────────── */
async function call(url, opts = {}) {
  try { const t = await S.token(); const r = await fetch(url, { cache: 'no-store', ...opts, headers: { Authorization: 'Bearer ' + t, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } }); let j = null; try { j = await r.json(); } catch { j = null; } if (j && typeof j === 'object') { j.status = r.status; return j; } return { ok: r.ok, status: r.status }; }
  catch { return { ok: false, status: 0, error: 'Sin conexión con tu Bytgon.' }; }
}
const get = (action, params) => call('/api/pc2?' + new URLSearchParams({ action, ...(params || {}) }));
const post = (action, body) => call('/api/pc2', { method: 'POST', body: JSON.stringify({ action, ...(body || {}) }) });
const say = (r, okText) => { if (r && r.ok) { if (okText) toast(okText, { kind: 'ok', ms: 1800 }); return true; } toast((r && r.error) || 'No se ha podido.', { kind: 'bad', ms: 6000 }); return false; };

async function loadBoot() {
  const b = await get('boot');
  if (!b.ok) { if (b.status === 404) put($('#v-directo'), `<div class="pc2-note warn">${icon('triangle-alert')}<div>Control está apagado en esta instalación.</div></div>`); return false; }
  S.boot = b; S.live = N.liveFromBoot(b);
  if (S.pairing && !b.pairing) S.pairing = null;                 /* el código ya se ha usado (o ha caducado): su tarjeta sobra */
  try { if (b.devices.length) localStorage.setItem('bytgon_pc2', '1'); else localStorage.removeItem('bytgon_pc2'); } catch { /* modo privado */ }
  paintAll(); return true;
}
/** La espera larga: una petición abierta hasta 25 s; al volver, se aplica lo que traiga y se pide otra. Oculta la pestaña, se para. */
async function poll() {
  if (S.polling) return; S.polling = true;
  while (!document.hidden && S.boot) {
    const r = await get('events', { since: S.live.seq, wait: 25 });
    if (r.status === 401 || r.status === 403 || r.status === 404) break;            /* sin sesión o apagado: no insistir */
    if (!r.ok) { S.fails++; await new Promise((res) => setTimeout(res, N.backoff(S.fails))); continue; }
    S.fails = 0;
    if (r.reset) { await loadBoot(); continue; }
    const dirty = new Set(); let closed = false; for (const ev of r.events || []) { const d = N.applyEvent(S.live, ev); if (d) dirty.add(d); if (N.closes(ev)) closed = true; }
    /* un aparato se ha conectado o se ha ido (suceso «device»), o lo que la página tiene pintado ya no casa con quién está conectado
       de verdad (se cayó sin despedirse y venció su plazo): se vuelve a pedir el estado entero */
    if (dirty.has('reload') || N.presenceChanged(S.live, r)) { await loadBoot(); continue; }
    if (dirty.size) { paintLive(); for (const d of dirty) if (d.startsWith('shot:')) loadShot(d.slice(5)); }
    if (closed) refreshHistory();                                /* una tarea se ha cerrado: el historial tiene una fila nueva */
  }
  S.polling = false;
}
async function refreshHistory() { const h = await get('history'); if (h.ok && S.boot && Array.isArray(h.history)) { S.boot.history = h.history; put($('#v-historial'), historyHtml()); } }
/** La imagen de una tarea: se baja con la sesión (no cabe en un <img src> a secas) y se enseña desde memoria. */
async function loadShot(id) {
  const t = S.live.tasks[id]; if (!t || !t.shot) return; if (S.shotSeq[id] === t.shot.seq && S.shotUrl[id]) return;
  const seq = t.shot.seq;
  try { const tok = await S.token(); const r = await fetch('/api/pc2?action=shot&id=' + encodeURIComponent(id), { cache: 'no-store', headers: { Authorization: 'Bearer ' + tok } }); if (!r.ok) return; const blob = await r.blob(); if (!/^image\//.test(blob.type)) return;
    const old = S.shotUrl[id]; S.shotUrl[id] = URL.createObjectURL(blob); S.shotSeq[id] = seq; if (old) setTimeout(() => URL.revokeObjectURL(old), 4000); paintLive(); } catch { /* se verá en la siguiente */ }
}

/* ───────────────────────────── En directo ───────────────────────────── */
const devOf = (id) => S.live.devices[id] || null;
function stepHtml(s) { const k = N.stepLook(s); return `<div class="pc2-step ${k.tone}">${icon(k.icon)}<div class="tx"><span>${esc(s.text || s.name)}</span>${s.status !== 'ok' ? `<small>${seg(({ denied: s.code === 'unattended' ? 'no permitido sin nadie delante' : 'has dicho que no', blocked: 'repetido: no se ha hecho', stopped: 'parado', fail: 'no ha salido' })[s.status] || s.status)}${s.code && s.status === 'fail' ? ' · ' + raw(s.code) : ''}</small>` : (s.asked ? '<small>con tu permiso</small>' : '')}</div>${s.ms != null ? `<span class="ms" translate="no">${s.ms < 1000 ? s.ms + ' ms' : (s.ms / 1000).toFixed(1) + ' s'}</span>` : ''}</div>`; }
function confirmHtml(t) {
  const c = t.confirm; if (!c) return '';
  const left = Math.max(1000, (c.expires || 0) - Date.now());
  return `<section class="pc2-confirm l${c.level}" role="alertdialog" aria-live="assertive" aria-label="El agente pide permiso">
    <h2>${c.type === 'repeat' ? 'Está repitiendo lo mismo. ¿Sigue?' : c.level >= 3 ? 'Necesita tu permiso para algo delicado' : 'Necesita tu permiso'}</h2>
    <div class="what"><span>Va a ${esc(c.text)}</span></div>
    ${c.reasons && c.reasons.length ? `<ul>${c.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    ${c.why ? `<div class="why"><span>Dice que es para:</span> ${raw('«' + c.why + '»')}</div>` : ''}
    <div class="acts"><button type="button" class="pc2-btn pri" data-ans="yes">${icon('check')} Sí, hazlo</button>
      ${c.can_always ? `<button type="button" class="pc2-btn" data-ans="always">Sí a esto durante esta tarea</button>` : ''}
      <button type="button" class="pc2-btn" data-ans="no">${icon('x')} No</button>
      <button type="button" class="pc2-btn danger" data-ans="stop">${icon('square')} No, y para</button></div>
    <div class="pc2-drain" aria-hidden="true"><i style="animation-duration:${left}ms"></i></div></section>`;
}
function liveHtml() {
  const t = S.open && S.live.tasks[S.open] ? S.live.tasks[S.open] : N.mainTask(S.live);
  if (!t) return `<h1>En directo</h1><p class="lead">Aquí ves lo que el agente hace en tus aparatos mientras lo hace: qué mira, dónde pulsa, qué te pide. Ahora mismo no hay nada en marcha.</p>
    ${Object.keys(S.live.devices).length ? '' : `<div class="pc2-note">${icon('info')}<div>Todavía no has emparejado ningún aparato. <a href="#/dispositivos">Añade uno</a> y pídele al agente, en el chat, que haga algo en él.</div></div>`}`;
  const d = devOf(t.device); const live = N.isLive(t); const url = S.shotUrl[t.id]; const mk = live ? N.marker(t.point, t.shot) : null;
  const name = (d && d.name) || t.device_name || ''; const nameHtml = name ? raw(name) : seg('Dispositivo');
  const why = live ? '' : (t.reason in N.REASON_TEXT ? N.REASON_TEXT[t.reason] : '');
  const sub = dots([t.goal ? raw('«' + t.goal + '»') : '', live ? seg(N.fmtLeft(t.left)) : (why ? seg(why) : (t.reason && !(t.reason in N.REASON_TEXT) ? raw(t.reason) : ''))]);
  return `${live ? `<div class="pc2-stopbar"><span class="pc2-dot ${t.state === 'running' ? 'busy' : ''}" aria-hidden="true"></span>
      <div class="who"><b>${nameHtml} · ${seg(N.STATE_TEXT[t.state] || t.state)}</b><small>${sub}</small></div>
      ${t.state === 'paused' ? `<button type="button" class="pc2-btn" data-act="resume">${icon('play')} Seguir</button>` : `<button type="button" class="pc2-btn" data-act="pause">${icon('pause')} Pausar</button>`}
      <button type="button" class="pc2-btn ic" data-act="more" aria-label="Más opciones de esta tarea" aria-haspopup="menu">${icon('ellipsis-vertical')}</button>
      <button type="button" class="pc2-stop" data-act="stop">${icon('square')} Parar</button></div>` : `<div class="pc2-head"><a class="pc2-back" href="#/directo">${icon('chevron-left')} En directo</a><h1>${nameHtml}</h1><span class="pc2-pill ${t.state === 'done' ? 'ok' : 'warn'}">${esc(N.STATE_TEXT[t.state] || t.state)}</span></div><p class="lead">${sub}</p>`}
    ${confirmHtml(t)}
    <div class="pc2-live"><div><div class="pc2-screen">${url ? `<img src="${url}" alt="Lo último que ha visto el agente en ${esc(name || 'el aparato')}" draggable="false">${mk ? `<span class="pc2-mark" style="left:${mk.left};top:${mk.top}" aria-hidden="true"></span>` : ''}` : `<div class="none">${t.shot ? 'Cargando la imagen…' : 'Todavía no ha mirado la pantalla.'}</div>`}</div>
        <div class="pc2-doing" aria-live="polite">${t.doing ? `<span class="sk-spin"></span> ${seg(t.doingText ? 'Va a ' + t.doingText : t.doing)}<span aria-hidden="true">…</span>` : (t.shot ? seg('Imagen de ' + N.fmtAgo(t.shot.at)) : '')}</div>
        ${live ? `<form class="pc2-say" id="pc2Note"><input class="pc2-in" name="t" maxlength="600" autocomplete="off" placeholder="Dile algo al agente mientras trabaja…" aria-label="Nota para el agente"><button class="pc2-btn" type="submit">${icon('send')} Enviar</button></form>` : ''}</div>
      <div><div class="pc2-steps" id="pc2Steps" aria-label="Pasos de la tarea">${(t.steps || []).length ? t.steps.map(stepHtml).join('') : '<div class="pc2-empty">Aún no ha hecho ningún paso.</div>'}</div></div></div>`;
}
function paintLive() {
  const v = $('#v-directo'); if (!v) return; const box = $('#pc2Steps'); const atEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const focusNote = document.activeElement && document.activeElement.name === 't' ? document.activeElement.value : null;
  if (!put(v, liveHtml())) return;
  const nb = $('#pc2Steps'); if (nb && atEnd) nb.scrollTop = nb.scrollHeight;
  if (focusNote != null) { const i = $('#pc2Note input'); if (i) { i.value = focusNote; i.focus(); } }
  const t = S.open && S.live.tasks[S.open] ? S.live.tasks[S.open] : N.mainTask(S.live); if (t && t.shot && S.shotSeq[t.id] !== t.shot.seq) loadShot(t.id);
  const c = $('.pc2-confirm [data-ans="no"]'); if (c && !focusNote && document.activeElement === document.body) c.focus();   /* el foco, en lo prudente */
}
function bindLive() {
  const v = $('#v-directo');
  v.addEventListener('click', async (e) => {
    const t = S.open && S.live.tasks[S.open] ? S.live.tasks[S.open] : N.mainTask(S.live); if (!t) return;
    const a = e.target.closest('[data-ans]'); if (a) { a.disabled = true; say(await post('confirm', { task: t.id, confirm: t.confirm && t.confirm.id, answer: a.dataset.ans })); return; }
    const b = e.target.closest('[data-act]'); if (!b) return; const act = b.dataset.act;
    if (act === 'stop') { b.disabled = true; say(await post('stop', { task: t.id }), 'Parado.'); return; }                      /* sin preguntar: parar es parar */
    if (act === 'pause') return void say(await post('pause', { task: t.id }));
    if (act === 'resume') return void say(await post('resume', { task: t.id }));
    if (act === 'more') menu([
      { label: t.pace === 'slow' ? 'Ritmo normal' : 'Ritmo pausado (más despacio)', icon: 'gauge', run: async () => say(await post('pace', { task: t.id, pace: t.pace === 'slow' ? 'normal' : 'slow' })) },
      t.mode === 'trust' ? { label: 'Volver a pedirme permiso', icon: 'shield-check', run: async () => say(await post('mode', { task: t.id, mode: 'ask' })) }
        : { label: 'Confío en esta tarea (30 min)', icon: 'shield', run: async () => { if (await confirm({ title: '¿Confiar en esta tarea durante 30 minutos?', text: 'Dejará de pedirte permiso para enviar, escribir archivos o ejecutar comandos. Para pagar, borrar, publicar o instalar te seguirá preguntando SIEMPRE.', ok: 'Confiar 30 minutos', cancel: 'Cancelar' })) say(await post('mode', { task: t.id, mode: 'trust', minutes: 30 })); } },
      { sep: true }, { label: 'Dar la tarea por terminada', icon: 'circle-check', run: async () => say(await post('finish', { task: t.id })) }], { anchor: b, align: 'end' });
  });
  v.addEventListener('submit', async (e) => { if (e.target.id !== 'pc2Note') return; e.preventDefault(); const t = N.mainTask(S.live); const inp = e.target.elements.t; const text = inp.value.trim(); if (!t || !text) return; inp.value = ''; const r = await post('note', { task: t.id, text }); if (say(r)) toast(r.delivered ? 'Se lo he pasado: lo leerá entre un paso y el siguiente.' : 'Anotado. Ahora mismo no está trabajando: lo verá en el registro.', { kind: 'ok', ms: 2600 }); });
}

/* ───────────────────────────── Dispositivos ───────────────────────────── */
async function qr(text) {
  try { if (!window.qrcode) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/assets/vendor/qrcode/qrcode.js?v=222'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    const q = window.qrcode(0, 'M'); q.addData(String(text)); q.make(); const n = q.getModuleCount(); const m = 4; let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
    const s = n + m * 2; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges" role="img" aria-label="Código QR para emparejar"><rect width="${s}" height="${s}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  } catch { return ''; }
}
function devHtml(d) {
  const caps = d.caps && d.caps.actions ? d.caps.actions : null; const can = caps ? [caps.includes('screenshot') && 'ver la pantalla', (caps.includes('click') || caps.includes('el_click')) && 'pulsar', caps.includes('type') && 'escribir', caps.includes('ui_tree') && 'leer los elementos', caps.includes('exec') && 'comandos'].filter(Boolean) : [];
  return `<article class="pc2-dev" data-dev="${esc(d.id)}"><div class="ic">${icon(KIND_ICON[d.kind] || 'plug')}</div><div class="bd">
    <h3>${raw(d.name)} <span class="pc2-pill ${d.online ? 'ok' : ''}"><span class="pc2-dot ${d.online ? 'on' : ''}"></span> ${d.online ? 'conectado' : 'sin conexión'}</span>${d.carrier ? '<span class="pc2-pill blue">lo lleva una pestaña</span>' : ''}</h3>
    <p>${dots([d.agent ? raw(d.agent + (d.agent_version ? ' ' + d.agent_version : '')) : '', seg(d.last_seen ? 'visto ' + N.fmtAgo(d.last_seen) : 'aún no se ha conectado'), can.length ? seg('sabe:') + ' ' + can.map(seg).join(' · ') : ''])}</p>
    <button type="button" class="pc2-sw" role="switch" aria-checked="${d.enabled ? 'true' : 'false'}" data-flag="enabled"><span class="t"><b>El agente puede manejarlo</b><small>Si lo apagas, no puede ni mirarlo. Lo que estuviera haciendo se para.</small></span><i aria-hidden="true"></i></button>
    <button type="button" class="pc2-sw" role="switch" aria-checked="${d.unattended ? 'true' : 'false'}" data-flag="unattended"><span class="t"><b>También en tareas programadas</b><small>Sin nadie delante solo podrá mirar y moverse; nunca enviar, borrar, pagar ni ejecutar comandos.</small></span><i aria-hidden="true"></i></button>
    <button type="button" class="pc2-sw" role="switch" aria-checked="${d.talk ? 'true' : 'false'}" data-flag="talk"><span class="t"><b>Puede hablar con Bytgon</b><small>Desde ese aparato podrás preguntar a Bytgon y seguir tus conversaciones SIN tener el panel abierto (lo usan los aparatos que saben hablar por su cuenta). El agente solo podrá consultar; lo delicado se sigue confirmando aquí.</small></span><i aria-hidden="true"></i></button>
    <div class="pc2-row" style="margin-top:10px"><button type="button" class="pc2-btn" data-dact="rename">${icon('pencil')} Cambiar el nombre</button><button type="button" class="pc2-btn danger" data-dact="revoke">${icon('trash')} Quitar</button></div></div></article>`;
}
function pairHtml() {
  const p = S.pairing; if (!p) return '';
  return `<section class="pc2-card" id="pc2Pair" aria-live="polite"><div class="pc2-head"><h2 style="margin:0">Empareja el aparato</h2><span class="sp" style="flex:1"></span><button type="button" class="pc2-btn" data-pact="cancel">Cancelar</button></div>
    <p class="lead" style="margin-top:0">Abre el Puente de Bytgon (o su app) en ese aparato y escribe este código, o apunta su cámara al dibujo. Vale una sola vez y caduca en 10 minutos.</p>
    <div class="pc2-code" aria-label="Código de emparejado" translate="no">${esc(p.pretty)}</div>
    ${p.qr ? `<div class="pc2-qr">${p.qr}</div>` : ''}
    ${p.link ? `<p class="pc2-row"><span class="mono" style="overflow-wrap:anywhere;flex:1;min-width:0" translate="no">${esc(p.link)}</span><button type="button" class="pc2-btn" data-pact="copy">${icon('copy')} Copiar</button></p>` : ''}
    <div class="pc2-drain" aria-hidden="true"><i style="animation-duration:${Math.max(1000, p.expires - Date.now())}ms"></i></div></section>`;
}
function carryHtml() {
  if (!hasBridge()) return '';
  const on = wantsCarry(); const c = S.carry || {}; const state = ({ waiting: 'esperando órdenes', acting: 'trabajando', connecting: 'conectando…', backoff: 'reintentando…', needs_bridge: 'no ve el Puente', needs_pair: 'sin credencial', elsewhere: 'lo lleva otra pestaña de este navegador', stopped: 'apagado', idle: 'apagado' })[c.phase] || '';
  return `<section class="pc2-card"><h2 style="margin:0 0 6px">El Puente de este equipo</h2>
    <p class="lead" style="margin-top:0">Este navegador ya tiene conectado el Puente de este equipo (el de «Control del PC»). Ese Puente no sabe salir a internet: si quieres usarlo con Control, esta pestaña le lleva las órdenes mientras esté abierta.</p>
    <button type="button" class="pc2-sw" role="switch" aria-checked="${on ? 'true' : 'false'}" id="pc2Carry"><span class="t"><b>Usar este equipo con Control</b><small>${on ? dots([seg('Encendido'), state ? seg(state) : '', c.reason ? seg(c.reason) : '']) : seg('Apagado.')}</small></span><i aria-hidden="true"></i></button></section>`;
}
function devicesHtml() {
  const list = Object.values(S.live.devices);
  return `<div class="pc2-head"><h1>Dispositivos</h1><span class="sp" style="flex:1"></span><button type="button" class="pc2-btn go" id="pc2Add">${icon('plus')} Añadir</button></div>
    <p class="lead">Los aparatos tuyos que el agente puede manejar. Cada uno tiene su propia credencial: quitar uno no afecta a los demás.</p>
    ${pairHtml()}${carryHtml()}
    <div class="pc2-list">${list.length ? list.map(devHtml).join('') : '<div class="pc2-empty">Ninguno todavía. Pulsa «Añadir» y escribe el código en el Puente del aparato.</div>'}</div>`;
}
const paintDevices = () => put($('#v-dispositivos'), devicesHtml());
async function startCarry(on) {
  setCarry(on);
  if (!on) { if (S.porteador) await S.porteador.stop(); S.porteador = null; S.carry = { phase: 'stopped', reason: '' }; paintDevices(); return; }
  if (!S.porteador) S.porteador = createPorteador({ api: post, onState: (s) => { S.carry = s; paintDevices(); } });
  if (await S.porteador.start()) loadBoot();
}
function bindDevices() {
  const v = $('#v-dispositivos');
  v.addEventListener('click', async (e) => {
    if (e.target.closest('#pc2Add')) { const r = await post('pair_start'); if (!say(r)) return; S.pairing = { ...r, qr: '' }; paintDevices(); if (r.link) { S.pairing.qr = await qr(r.link); paintDevices(); } return; }
    const pa = e.target.closest('[data-pact]'); if (pa) { if (pa.dataset.pact === 'cancel') { await post('pair_cancel'); S.pairing = null; paintDevices(); } else { try { await navigator.clipboard.writeText(S.pairing.link); toast('Copiado', { kind: 'ok', ms: 1500 }); } catch { toast('Selecciona el texto y cópialo a mano.', { kind: 'warn' }); } } return; }
    if (e.target.closest('#pc2Carry')) return void startCarry(!wantsCarry());
    const card = e.target.closest('[data-dev]'); if (!card) return; const id = card.dataset.dev; const d = S.live.devices[id]; if (!d) return;
    const sw = e.target.closest('[data-flag]'); if (sw) { const k = sw.dataset.flag; const r = await post('device_flags', { id, [k]: !d[k] }); if (say(r)) { S.live.devices[id] = { ...d, ...r.device }; paintDevices(); } return; }
    const da = e.target.closest('[data-dact]'); if (!da) return;
    if (da.dataset.dact === 'rename') { const name = await prompt({ title: 'Nombre del dispositivo', value: d.name, ok: 'Guardar' }); if (name && name.trim()) { const r = await post('device_rename', { id, name: name.trim() }); if (say(r)) { S.live.devices[id] = { ...d, ...r.device }; paintDevices(); } } return; }
    if (da.dataset.dact === 'revoke') { if (!(await confirm({ title: '¿Quitar «' + d.name + '»?', text: 'Su credencial deja de valer en el acto y lo que el agente estuviera haciendo en él se para. Para volver a usarlo habrá que emparejarlo otra vez.', ok: 'Quitar', cancel: 'Cancelar', danger: true }))) return; if (say(await post('device_revoke', { id }), 'Quitado.')) { delete S.live.devices[id]; paintDevices(); } }
  });
}

/* ───────────────────────────── Historial y guía ───────────────────────────── */
const historyHtml = () => { const h = (S.boot && S.boot.history) || []; return `<h1>Historial</h1><p class="lead">Las últimas tareas, con todo lo que se hizo en cada una. Lo tecleado en campos de contraseña no se guarda.</p>
  <div class="pc2-list">${h.length ? h.map((x) => `<a class="pc2-item" href="#/t/${esc(x.id)}" style="text-decoration:none;color:inherit">${icon(x.state === 'done' ? 'circle-check' : x.state === 'stopped' ? 'square' : x.state === 'interrupted' ? 'unplug' : 'clock')}<div style="flex:1;min-width:0"><b>${x.goal ? raw(x.goal) : 'Tarea sin describir'}</b><div style="color:var(--muted);font-size:13px">${dots([x.device_name ? raw(x.device_name) : '', seg(fmtDate(x.opened)), seg(N.STATE_TEXT[x.state] || x.state), x.actions != null ? seg(x.actions + ' acciones') : ''])}</div></div>${icon('chevron-right')}</a>`).join('') : '<div class="pc2-empty">Aún no hay ninguna.</div>'}</div>`; };
const guideHtml = () => `<h1>Cómo funciona</h1><section class="pc2-card pc2-guide">
  <p><b>Qué es.</b> Con Control, el agente maneja un aparato tuyo —tu ordenador, tu navegador, tu teléfono— como lo harías tú: mira la pantalla, pulsa, escribe. Tú se lo pides en el chat y aquí lo ves mientras lo hace.</p>
  <p><b>Una cosa cada vez.</b> Cada acción espera a que termine la anterior y deja una pausa antes de la siguiente. Si repite lo mismo y la pantalla no cambia, a la tercera se le corta; si insiste, te pregunta a ti.</p>
  <p><b>Parar.</b> El botón rojo corta lo que esté haciendo el aparato, suelta teclas y botones y cierra la tarea. Funciona desde cualquier pantalla donde tengas tu Bytgon abierto, también desde el teléfono.</p>
  <p><b>Lo que pide permiso.</b></p>
  <div class="pc2-levels"><b>Mirar</b><span>Ver la pantalla, leer un archivo o la lista de programas: no pregunta.</span><b>Moverse</b><span>Mover el ratón, desplazarse, pulsar o escribir donde no hay señal de riesgo, abrir un programa o una web: no pregunta.</span><b>Cambiar</b><span>Enviar algo, escribir o mover archivos, cerrar programas, ejecutar un comando: te pregunta, salvo que digas «confío en esta tarea» (30 minutos como mucho).</span><b>Crítico</b><span>Pagar o comprar, borrar, publicar, instalar: te pregunta SIEMPRE.</span></div>
  <p style="margin-top:12px"><b>Lo que no puede saberse.</b> Cuando el aparato solo da la imagen de la pantalla, no hay certeza de qué hay bajo un clic: por eso la pregunta te enseña el punto exacto. Con un aparato que da la lista de elementos, manda el nombre del botón.</p>
  <p><b>Sin nadie delante.</b> En una tarea programada el agente solo puede mirar (y moverse, si lo permites para ese aparato).</p>
  <p><b>Tus aparatos.</b> Cada uno se empareja con un código de un solo uso y recibe su propia credencial. Puedes apagarlo o quitarlo cuando quieras.</p></section>`;

/* ═════════════════════════════ arranque ═════════════════════════════ */
function paintAll() { paintLive(); paintDevices(); put($('#v-historial'), historyHtml()); const w = $('#pc2Where'); if (w) { const n = Object.values(S.live.devices).filter((d) => d.online).length; put(w, n ? n + (n === 1 ? ' conectado' : ' conectados') : ''); } }
async function route() {
  const m = location.hash.match(/^#\/t\/([A-Za-z0-9_-]{4,48})/); let t = m ? 'directo' : (location.hash.match(/^#\/([a-z]+)/) || [])[1]; if (!TABS.some((x) => x[0] === t)) t = 'directo'; S.tab = t;
  S.open = m ? m[1] : '';
  if (S.open && !S.live.tasks[S.open]) { const r = await get('task', { id: S.open }); if (r.ok && r.task) { S.live.tasks[S.open] = r.task; if (!S.live.order.includes(S.open)) S.live.order.push(S.open); } else S.open = ''; }
  for (const [id] of TABS) { const sec = $('#v-' + id); if (sec) sec.hidden = id !== t; }
  document.querySelectorAll('#pc2Nav a, #pc2Tabs a').forEach((a) => { if (a.dataset.tab === t) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  document.title = (TABS.find((x) => x[0] === t) || [])[1] + ' · Control · Bytgon';
  paintLive(); if (S.open) loadShot(S.open);
}
function toggleTheme() { theme.toggle(); $('#pc2Theme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); }
/* las plantillas, a mano de quien quiera medirlas (el banco comprueba que cada frase fija está en el diccionario inglés) */
window.__pc2.html = { stepHtml, confirmHtml, liveHtml, devHtml, pairHtml, carryHtml, devicesHtml, historyHtml, guideHtml };
window.__pc2.TABS = TABS;
window.Pc2Boot = async function ({ token }) {
  S.token = token;
  /* un enlace de emparejar abierto por una persona: el código es para el Puente del aparato, no para esta página */
  const code = N.pairCodeOf(location.hash);
  $('#pc2Nav').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}">${icon(ic)} ${t}</a>`).join('');
  $('#pc2Tabs').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}" aria-label="${t}">${icon(ic)}<span>${t}</span></a>`).join('');
  $('#pc2Theme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); $('#pc2Theme').onclick = toggleTheme;
  $('#pc2More').innerHTML = icon('ellipsis-vertical'); $('#pc2More').onclick = (e) => menu([{ label: 'Recargar', icon: 'refresh-cw', run: () => loadBoot() }, { label: 'Parar TODO lo que el agente esté manejando', icon: 'square', run: async () => say(await post('stop', { all: true }), 'Parado todo.') }, { sep: true }, { label: theme.isNight() ? 'Pasar a modo día' : 'Pasar a modo noche', icon: theme.isNight() ? 'sun' : 'moon', run: toggleTheme }, { label: 'Ir al chat', icon: 'send', run: () => { location.href = '/admin.html?chat=1'; } }], { anchor: e.currentTarget, align: 'end' });
  $('#pc2Main').innerHTML = TABS.map(([id]) => `<section class="pc2-view" id="v-${id}" hidden></section>`).join('');
  put($('#v-guia'), guideHtml()); bindLive(); bindDevices();
  document.body.classList.add('ready');
  if (code) { location.hash = '#/dispositivos'; toast('Ese enlace es para el Puente del aparato que quieres emparejar: escribe allí el código ' + code.slice(0, 4) + '-' + code.slice(4) + '.', { kind: 'info', ms: 9000 }); }
  window.addEventListener('hashchange', route);
  if (await loadBoot()) { await route(); poll(); if (wantsCarry() && hasBridge()) startCarry(true); }
  document.addEventListener('visibilitychange', async () => { if (!document.hidden) { await loadBoot(); poll(); } });
  /* el interruptor «Usar este equipo con Control» es de todo el navegador: si cambia en OTRA pestaña, esta lo sigue (deja de llevarlo o de
     esperar su turno si se apagó; se pone a la cola si se encendió) */
  window.addEventListener('storage', (e) => { if (!e || e.key !== LS_CARRY) return; if (wantsCarry()) { if (hasBridge() && !S.porteador) startCarry(true); else paintDevices(); } else if (S.porteador) startCarry(false); else paintDevices(); });
};

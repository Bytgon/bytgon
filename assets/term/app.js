// assets/term/app.js — v219 · TERMINAL DE BYTGON: la página (/terminal.html).
// Una terminal de verdad en el navegador: cada pestaña es una SESIÓN que vive en el servidor (no se corta al cerrar la página, al
// perder la red ni al reiniciar Bytgon); lo que pinta el programa llega tal cual a xterm.js. Pestañas, pantalla completa, otra
// ventana, teclas para el teléfono, comandos a un clic y las tareas de Claude Code.
import { icon, esc, toast, menu, dialog, confirm, prompt, form, theme, copyText, isTouch, el, fmtAgo } from '/assets/studio-kit/kit.js?v=2550';
import { createApi, Link } from './link.js?v=219';
import { PALETTE } from './palette.js?v=219';

const $ = (s, r = document) => r.querySelector(s);
const EMBED = document.documentElement.classList.contains('tm-embed');
const QS = new URLSearchParams(location.search);
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } } };
const P = Object.assign({ font: 0, theme: 'auto', copySel: false, keys: 'auto', bell: true }, LS.get('bt2_prefs', {}));
const savePrefs = () => LS.set('bt2_prefs', P);
const narrow = () => window.innerWidth <= 820;
/* ¿puede la terminal coger el foco por su cuenta? En el teléfono abriría el teclado; incrustada en el panel se lo quitaría al chat. */
const AUTOFOCUS = !isTouch && !EMBED;
const okName = (n) => /^[a-z0-9][a-z0-9_-]{0,31}$/.test(String(n || ''));
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const S = { api: null, caps: null, tabs: [], cur: null, side: '', ctrl: 0, alt: 0, claude: null, claudeAt: 0, lastTabs: '', lastStatus: '', lastPick: '', tick: 0 };
window.__tm = { S };

/* ── colores: la terminal sigue el día y la noche de la casa (o se fija en Opciones) ── */
const THEMES = {
  dark: { background: '#0b1220', foreground: '#d6e2f5', cursor: '#8ab4ff', cursorAccent: '#0b1220', selectionBackground: '#2b4a7a', selectionInactiveBackground: '#223a5e',
    black: '#1b2538', red: '#ff6b6b', green: '#5ad67d', yellow: '#f4c95d', blue: '#6aa9ff', magenta: '#c792ea', cyan: '#5fd7e6', white: '#c9d6ea',
    brightBlack: '#62728f', brightRed: '#ff8f8f', brightGreen: '#86e6a1', brightYellow: '#ffdc85', brightBlue: '#94c2ff', brightMagenta: '#dbb3ff', brightCyan: '#8ce9f3', brightWhite: '#ffffff' },
  light: { background: '#ffffff', foreground: '#1f2328', cursor: '#0c36ad', cursorAccent: '#ffffff', selectionBackground: '#b6d6fc', selectionInactiveBackground: '#d8e6fa',
    black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#7d4e00', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
    brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f' },
};
const themeName = () => (P.theme === 'dark' || P.theme === 'light') ? P.theme : (theme.isNight() ? 'dark' : 'light');
const fontSize = () => P.font || (window.innerWidth < 340 ? 12 : (narrow() ? 13 : 14));   /* 12 en una barra lateral estrecha: caben más columnas */
const FONT = 'ui-monospace, "SFMono-Regular", "JetBrains Mono", "Cascadia Mono", "DejaVu Sans Mono", Menlo, Consolas, "Liberation Mono", monospace';
function applyLook() { const th = THEMES[themeName()]; $('#tmMain').style.setProperty('--tm-bg', th.background); for (const t of S.tabs) if (t.term) { t.term.options.theme = th; t.term.options.fontSize = fontSize(); } requestAnimationFrame(() => claim(S.cur, true)); }

/* ── mensajes a pantalla completa (sin terminal) ── */
function message(title, text, extra = '') { if (S.cur && S.cur.el) S.cur.el.classList.remove('on'); const l = $('#tmLoad') || $('#tmScreens').appendChild(el('<div class="tm-load" id="tmLoad"></div>')); l.className = 'tm-load msg'; l.innerHTML = `<b>${esc(title)}</b><span>${esc(text)}</span>${extra}`; l.hidden = false; }

/* ── pestañas ── */
function tabOf(name) { return S.tabs.find((t) => t.name === name) || null; }
function addTab(name) { let t = tabOf(name); if (t) return t; t = { name, el: null, term: null, fit: null, search: null, link: null, title: '', state: 'off', ended: null, unseen: false, bell: false, bells: -1, pending: 0, waiter: null, info: null, asks: [], askedAt: 0, replaying: false, foreign: false }; S.tabs.push(t); return t; }
function ensureTerm(t) {
  if (t.term) return;
  const term = t.term = new Terminal({ allowProposedApi: true, cursorBlink: true, fontFamily: FONT, fontSize: fontSize(), lineHeight: 1.15, scrollback: 8000, theme: THEMES[themeName()], macOptionIsMeta: true, rightClickSelectsWord: true, drawBoldTextInBrightColors: true });
  t.fit = new FitAddon.FitAddon(); term.loadAddon(t.fit);
  try { term.loadAddon(new Unicode11Addon.Unicode11Addon()); term.unicode.activeVersion = '11'; } catch { /* sin complemento: anchuras de Unicode 6 */ }
  try { term.loadAddon(new WebLinksAddon.WebLinksAddon((ev, uri) => { if (!isTouch && !(ev.ctrlKey || ev.metaKey)) { hintOnce('link', 'Ctrl + clic para abrir el enlace'); return; } window.open(uri, '_blank', 'noopener'); })); } catch { /* sin enlaces */ }
  try { t.search = new SearchAddon.SearchAddon(); term.loadAddon(t.search); } catch { /* sin búsqueda */ }
  t.el = el('<div class="tm-screen"></div>'); $('#tmScreens').appendChild(t.el); term.open(t.el);
  term.onData((d) => onInput(t, d)); term.onBinary((b) => { if (t.ended == null && !t.replaying) t.link.sendBin(btoa(b)); });
  term.onTitleChange((x) => { t.title = String(x || '').slice(0, 200); paintStatus(); });
  term.onBell(() => { if (!t.replaying) attention(t); });
  term.onSelectionChange(() => { if (P.copySel && term.hasSelection()) { const s = term.getSelection(); if (s) copyText(s); } });
  term.attachCustomKeyEventHandler((ev) => keys(t, ev));
  t.link = new Link({ api: S.api, name: t.name, size: () => { const d = measure(t); if (d) noteAsk(t, d); return d; }, on: {
    hello(h) { if (h.reset) { term.reset(); t.pending = 0; if (h.cols0 && h.rows0) setSize(t, h.cols0, h.rows0); } t.replaying = true; t.ended = null; },
    piece(k, v) {
      if (k === 'z') { term.write('', () => { setSize(t, v[0], v[1]); if (!t.replaying) foreignSize(t); }); return null; }
      const n = v.length; t.pending += n; term.write(v, () => { t.pending -= n; if (t.waiter && t.pending < 262144) { const w = t.waiter; t.waiter = null; w(); } });
      if (t !== S.cur || document.hidden) { if (!t.replaying) t.unseen = true; }
      return t.pending > 2097152 ? new Promise((r) => { t.waiter = r; }) : null;
    },
    live() { term.write('', () => { t.replaying = false; term.scrollToBottom(); claim(t, true); paintStatus(); }); },
    state(s, info) { t.state = s; if (s === 'gone') { t.ended = t.ended == null ? -1 : t.ended; term.write('\r\n\x1b[0m\x1b[2m[' + (window.BytgonI18n ? window.BytgonI18n.t('Esta sesión ya no existe. Pulsa Enter para abrir otra aquí.') : 'Esta sesión ya no existe. Pulsa Enter para abrir otra aquí.') + ']\x1b[0m\r\n'); } if (s === 'denied') denied(info); paintTabs(); paintStatus(); },
    exit(code) { t.ended = code; term.write('\r\n\x1b[0m\x1b[2m[' + (window.BytgonI18n ? window.BytgonI18n.t('La sesión ha terminado' + (code ? ' (código ' + code + ')' : '') + '. Pulsa Enter para abrir otra aquí, o cierra la pestaña.') : 'La sesión ha terminado' + (code ? ' (código ' + code + ')' : '') + '. Pulsa Enter para abrir otra aquí, o cierra la pestaña.') + ']\x1b[0m\r\n'); paintTabs(); paintStatus(); },
  } });
}
function show(t, { focus = AUTOFOCUS } = {}) {
  if (!t) return; const l = $('#tmLoad'); if (l) l.hidden = true;
  if (S.cur && S.cur !== t) { if (S.cur.el) S.cur.el.classList.remove('on'); if (S.cur.link && S.cur.ended == null) S.cur.link.close(); S.cur.paused = false; }
  S.cur = t; ensureTerm(t); t.el.classList.add('on'); t.unseen = false; t.bell = false; t.paused = false;
  if (t.ended == null && t.state !== 'live' && t.state !== 'replay' && t.state !== 'connecting') t.link.open();
  LS.set('bt2_last', t.name); try { const u = new URL(location.href); u.searchParams.set('s', t.name); history.replaceState(null, '', u); } catch { /* sin historial */ }
  paintTabs(); paintStatus(); closeFind(); $('#tmChip').hidden = true;
  requestAnimationFrame(() => { claim(t, true); if (focus) t.term.focus(); });
}
function measure(t) { if (!t || t !== S.cur || !t.fit || document.hidden) return null; try { const d = t.fit.proposeDimensions(); if (d && d.cols > 1 && d.rows > 1 && isFinite(d.cols) && isFinite(d.rows)) return { cols: Math.max(20, Math.min(400, d.cols)), rows: Math.max(5, Math.min(200, d.rows)) }; } catch { /* aún sin medidas */ } return null; }
function setSize(t, c, r) { try { c = Number(c) | 0; r = Number(r) | 0; if (c > 1 && r > 1 && (t.term.cols !== c || t.term.rows !== r)) t.term.resize(c, r); } catch { /* tamaño raro */ } if (t === S.cur) paintStatus(); }
/** Esta ventana pide su tamaño (el último que lo pide manda, como en cualquier terminal compartida). */
function claim(t, force) { if (!t || t !== S.cur || !t.term || t.replaying) return; const d = measure(t); if (!d) return; if (d.cols !== t.term.cols || d.rows !== t.term.rows || force) { const same = d.cols === t.term.cols && d.rows === t.term.rows; setSize(t, d.cols, d.rows); if (!same) { noteAsk(t, d); t.link.resize(d.cols, d.rows); } } t.foreign = false; $('#tmChip').hidden = true; }
/** Otro aparato ha fijado el tamaño: se avisa y se ofrece recuperarlo. */
function noteAsk(t, d) { const at = Date.now(); t.asks = t.asks.filter((a) => at - a.at < 3000); t.asks.push({ k: d.cols + 'x' + d.rows, at }); t.askedAt = at; }
function foreignSize(t, again) { if (t !== S.cur || !t.term) return; const d = measure(t); if (!d) return; const now = t.term.cols + 'x' + t.term.rows;
  if (d.cols === t.term.cols && d.rows === t.term.rows) { t.foreign = false; $('#tmChip').hidden = true; return; }
  /* ¿es el eco de un tamaño que pidió esta misma ventana hace un momento (y ya ha pedido otro)? se espera un segundo a que llegue el bueno */
  if (!again && t.asks.some((a) => a.k === now && Date.now() - a.at < 3000)) { clearTimeout(t.fT); t.fT = setTimeout(() => foreignSize(t, true), 1000); return; }
  t.foreign = true; const c = $('#tmChip'); c.innerHTML = `<span>Otro dispositivo ha fijado el tamaño (${t.term.cols}×${t.term.rows})</span><button type="button">Ajustar a esta pantalla</button>`; c.hidden = false; $('button', c).onclick = () => { claim(t, true); t.term.focus(); }; }

/* ── lo que se teclea ── */
/* Lo que el emulador contesta SOLO a las preguntas de los programas (tipo de terminal, posición del cursor, colores, foco): no es
   tecleo. Al reproducir lo guardado no se manda (serían respuestas a preguntas viejas, que acabarían escritas en el shell), y en
   directo viaja aparte para que, con varios aparatos en la misma sesión, el programa reciba una sola respuesta. */
const RESP = /^(?:\x1b\[[?>]?[\d;]*(?:[cRnt]|\$y)|\x1b\](?:4;\d+|1[0-2]);[^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\|\x1b\[[IO])+$/;
function mods(data) {
  if (S.ctrl && data.length === 1) { const ch = data.toUpperCase(); const code = ch.charCodeAt(0); if (code >= 64 && code <= 95) data = String.fromCharCode(code - 64); else if (ch === ' ') data = '\x00'; else if (ch === '?') data = '\x7f'; }
  if (S.alt) data = '\x1b' + data;
  if (S.ctrl === 1) S.ctrl = 0; if (S.alt === 1) S.alt = 0; paintKeys(); return data;
}
function onInput(t, data) {
  if (RESP.test(data)) { if (!t.replaying && t.ended == null) t.link.sendResp(data); return; }
  if (t.ended != null) { if (/[\r\n]/.test(data)) reopen(t); return; }
  if (S.ctrl || S.alt) data = mods(data);
  t.link.send(data);
  if (/[\r\n\x03\x04]/.test(data)) infoSoon();                                         /* puede haber empezado o acabado un programa: la pestaña lo dirá */
  if (t.foreign && Date.now() - t.askedAt > 1500) claim(t, true);                      /* el último que escribe manda (sin pelearse a cada tecla) */
}
function keys(t, ev) {
  if (ev.type !== 'keydown') return true; const k = ev.key, cs = (ev.ctrlKey || ev.metaKey) && ev.shiftKey, c = (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey;
  if (cs && (k === 'C' || k === 'c')) { ev.preventDefault(); copySel(t); return false; }
  if ((cs || c) && (k === 'V' || k === 'v')) return false;                              /* el navegador pega: xterm recibe el evento de pegado */
  if (c && (k === 'c' || k === 'C') && t.term.hasSelection()) { ev.preventDefault(); copySel(t); t.term.clearSelection(); return false; }
  if (cs && (k === 'F' || k === 'f')) { ev.preventDefault(); openFind(); return false; }
  if (cs && (k === 'ArrowRight' || k === 'ArrowLeft')) { ev.preventDefault(); const i = S.tabs.indexOf(t); const n = S.tabs[(i + (k === 'ArrowRight' ? 1 : S.tabs.length - 1)) % S.tabs.length]; if (n && n !== t) show(n); return false; }
  if (k === 'Enter' && ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey) { ev.preventDefault(); onInput(t, '\n'); return false; }   /* Mayús+Enter: línea nueva (en Claude Code no envía) */
  return true;
}
async function copySel(t) { const s = t.term.getSelection(); if (!s) { toast('No hay nada seleccionado.', { ms: 1800 }); return; } (await copyText(s)) ? toast('Copiado', { kind: 'ok', ms: 1400 }) : toast('No se pudo copiar.', { kind: 'bad' }); }
async function paste(t) {
  let text = null; try { text = await navigator.clipboard.readText(); } catch { text = null; }
  if (text == null) { text = await prompt({ title: 'Pegar en la terminal', label: 'Pega aquí el texto (mantén pulsado → Pegar)', multiline: true, ok: 'Enviar a la terminal', width: 520 }); if (text == null) return; }
  if (text && t.ended == null) { t.term.paste(text); t.term.focus(); }
}
function bufferText(t, max = 3000) { const b = t.term.buffer.active; const out = []; for (let i = Math.max(0, b.length - max); i < b.length; i++) { const l = b.getLine(i); out.push(l ? l.translateToString(true) : ''); } while (out.length && !out[out.length - 1]) out.pop(); return out.join('\n'); }
window.__tm.text = () => (S.cur && S.cur.term ? bufferText(S.cur) : '');
window.__tm.refresh = () => refreshList(); window.__tm.refreshClaude = () => refreshClaude();
function showText(t) { const ta = el('<textarea class="tm-sel" readonly spellcheck="false"></textarea>'); ta.value = bufferText(t); dialog({ title: 'Texto de la terminal', sub: 'Selecciona lo que quieras copiar, o cópialo todo.', body: ta, width: 760, buttons: [{ label: 'Cerrar', value: null }, { label: 'Copiar todo', icon: 'copy', primary: true, async onClick() { (await copyText(ta.value)) ? toast('Copiado', { kind: 'ok', ms: 1400 }) : toast('No se pudo copiar.', { kind: 'bad' }); return false; } }], onOpen() { requestAnimationFrame(() => { ta.scrollTop = ta.scrollHeight; }); } }); }

/* ── buscar ── */
function openFind() { const f = $('#tmFind'); f.hidden = false; const q = $('#tmFindQ'); q.focus(); q.select(); }
function closeFind() { const f = $('#tmFind'); if (f.hidden) return; f.hidden = true; try { S.cur && S.cur.search && S.cur.search.clearDecorations && S.cur.search.clearDecorations(); } catch { /* nada */ } }
function find(dir) { const t = S.cur, q = $('#tmFindQ').value; if (!t || !t.search || !q) return; dir < 0 ? t.search.findPrevious(q) : t.search.findNext(q); }

/* ── sesiones: abrir, cerrar, renombrar ── */
async function newSession({ name = '', cwd = '', cmd = '', label = '', auto = false } = {}) {
  const sz = measure(S.cur) || {}; const r = await S.api.post({ action: 'open', name, cwd: cwd || (S.caps && S.caps.project) || '', cmd, cols: sz.cols, rows: sz.rows });
  if (!r.ok) { toast(r.error || 'No se pudo abrir la sesión.', { kind: 'bad', ms: 6000 }); return null; }
  const t = addTab(r.name); if (label) t.label = label; if (r.persist === 'service' && S.caps.persist !== 'service') { S.caps.persist = 'service'; }
  if (t.ended != null) { t.ended = null; if (t.link) t.link.forget(); }
  show(t, { focus: auto ? AUTOFOCUS : true }); refreshList(); return t;
}
async function reopen(t) { if (t.reopening) return; t.reopening = true; try { const r = await S.api.post({ action: 'open', name: t.name, cwd: (S.caps && S.caps.project) || '' }); if (!r.ok) { toast(r.error || 'No se pudo abrir la sesión.', { kind: 'bad' }); return; } t.ended = null; t.term.reset(); t.link.forget(); t.link.open(); paintTabs(); paintStatus(); } finally { t.reopening = false; } }
async function closeTab(t) {
  if (!t) return;
  if (t.ended == null) {
    const l = await S.api.get('list'); const info = l.ok ? (l.sessions || []).find((x) => x.name === t.name) : null;
    if (info && !info.idle && !(await confirm({ title: 'Cerrar «' + t.name + '»', text: 'En esta sesión está corriendo ' + (info.cmd || 'un programa') + '. Si la cierras, se para.', ok: 'Cerrar y parar', danger: true }))) return;
    if (info) { const r = await S.api.post({ action: 'kill', name: t.name }); if (!r.ok) { toast(r.error || 'No se pudo cerrar.', { kind: 'bad' }); return; } }
  }
  try { t.link && t.link.close(); } catch { /* ya */ } try { t.term && t.term.dispose(); } catch { /* ya */ } if (t.el) t.el.remove();
  const i = S.tabs.indexOf(t); S.tabs.splice(i, 1);
  if (S.cur === t) { S.cur = null; const n = S.tabs[Math.min(i, S.tabs.length - 1)]; if (n) show(n); else { paintTabs(); paintStatus(); message('No hay ninguna sesión abierta', 'Abre una con el botón + de arriba.', '<button class="sk-btn primary" type="button" id="tmFirst">Nueva sesión</button>'); const b = $('#tmFirst'); if (b) b.onclick = () => newSession(); } }
  else { paintTabs(); }
}
async function renameTab(t) {
  if (!t || t.ended != null) return; const to = await prompt({ title: 'Nombre de la sesión', value: t.name, help: 'Letras minúsculas, números y guiones.', validate: (v) => (okName(v.trim()) ? '' : 'Usa letras minúsculas, números y guiones (hasta 32).') }); if (to == null) return; const n = to.trim(); if (n === t.name) return;
  const r = await S.api.post({ action: 'rename', name: t.name, to: n }); if (!r.ok) { toast(r.error || 'No se pudo cambiar el nombre.', { kind: 'bad' }); return; }
  if (LS.get('bt2_last', '') === t.name) LS.set('bt2_last', n); t.name = n; t.link.name = n; if (t === S.cur) show(t); else paintTabs();
}
function tabMenu(t, anchor, x, y) { return menu([{ label: 'Renombrar…', icon: 'pencil', run: () => renameTab(t), disabled: t.ended != null }, { label: 'Sacar a otra ventana', icon: 'external-link', run: () => popOut(t) }, { sep: true }, { label: 'Cerrar la sesión', icon: 'x', danger: true, run: () => closeTab(t) }], anchor ? { anchor } : { x, y }); }
function popOut(t) { const u = '/terminal.html' + (t ? '?s=' + encodeURIComponent(t.name) : ''); const w = window.open(u, 'bytgon-terminal-' + (t ? t.name : ''), 'popup=yes,width=1060,height=700'); if (!w) toast('El navegador no ha dejado abrir la ventana: permite las ventanas emergentes de esta página.', { kind: 'warn', ms: 6000 }); }
function fullscreen() { try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); } catch { toast('Este navegador no deja ponerla a pantalla completa.', { kind: 'warn' }); } }

/* ── pintar (solo si cambia: nada se reescribe en reposo) ── */
function tabSub(t) { const i = t.info; if (t.label) return t.label; return i && !i.idle && i.cmd ? i.cmd : ''; }
function paintTabs() {
  const html = S.tabs.map((t) => { const sub = tabSub(t); return `<div class="tm-tab" role="tab" tabindex="0" data-n="${esc(t.name)}" aria-selected="${t === S.cur}"${t.ended != null ? ' data-dead="1"' : (t.bell ? ' data-bell="1"' : (t.unseen && t !== S.cur ? ' data-new="1"' : (t.info && !t.info.idle ? ' data-busy="1"' : '')))} title="${esc(t.name + (sub ? ' · ' + sub : ''))}"><i class="dot"></i><span class="nm">${esc(t.name)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}<button class="x" type="button" tabindex="-1" aria-label="Cerrar la sesión ${esc(t.name)}">${icon('x')}</button></div>`; }).join('');
  if (html !== S.lastTabs) { S.lastTabs = html; $('#tmTabs').innerHTML = html; }
  const cur = S.cur; const others = S.tabs.filter((t) => t !== cur && (t.bell || t.unseen)).length;
  const pick = `<i class="dot"></i><span class="nm"${cur ? ' data-i18n="no"' : ''}>${cur ? esc(cur.name) : 'Sin sesión'}</span>${S.tabs.length > 1 ? `<span class="dim small">${S.tabs.indexOf(cur) + 1}/${S.tabs.length}${others ? ' ·' : ''}</span>` : ''}${icon('chevron-down')}`;
  if (pick !== S.lastPick) { S.lastPick = pick; $('#tmPick').innerHTML = pick; }
  const title = (S.tabs.some((t) => t.bell) ? '● ' : '') + (cur ? cur.name + ' · ' : '') + 'Terminal · Bytgon'; if (document.title !== title) document.title = title;
}
const STATE = { live: 'en directo', connecting: 'conectando…', replay: 'recuperando la sesión…', retry: 'reconectando…', off: 'en pausa', gone: 'la sesión ya no existe', ended: 'terminada', denied: 'sin permiso' };
function paintStatus() {
  const t = S.cur; let html = '';
  if (t) { const st = t.ended != null ? (t.state === 'gone' ? 'gone' : 'ended') : t.state; const keep = S.caps && S.caps.persist === 'service' ? '<span class="keep warn" title="Este equipo no puede separar las sesiones del servidor de Bytgon">se cierra si se reinicia Bytgon</span>' : '<span class="keep" title="Lo que corra aquí sigue aunque cierres la página, pierdas la conexión o se reinicie Bytgon">la sesión sigue viva aunque cierres</span>';
    html = `<span class="st" data-s="${st}"><i></i>${STATE[st] || st}</span><span class="ti">${esc(t.title || '')}</span><span class="sz">${t.term ? t.term.cols + '×' + t.term.rows : ''}</span>${keep}${t.ended == null ? `<button class="tm-stop" type="button" id="tmStop" title="Parar lo que está corriendo (Ctrl+C)">${icon('circle-stop')}<span>Parar</span></button>` : ''}`; }
  if (html !== S.lastStatus) { S.lastStatus = html; $('#tmStatus').innerHTML = html; }
}
function hintOnce(key, text) { if (S['h_' + key]) return; S['h_' + key] = 1; toast(text, { ms: 2600 }); }
function denied(info) { if (info && info.status === 401) message('Tu sesión ha caducado', 'Vuelve a entrar en tu Bytgon y abre de nuevo la terminal.', EMBED ? '' : '<a class="sk-btn primary" href="/admin.html?chat=1">Ir al panel</a>'); else message('La terminal solo se abre desde tu propio Bytgon', (info && info.error) || 'Ábrela desde la dirección principal de tu instalación.'); }

/* ── avisos: el programa llama (timbre) ── */
function attention(t) { if (!P.bell) return; if (t === S.cur && !document.hidden) return; t.bell = true; paintTabs(); if (document.hidden && 'Notification' in window && Notification.permission === 'granted') { try { const n = new Notification('Terminal · ' + t.name, { body: (t.title || 'Un programa te reclama') + '', tag: 'bytgon-term-' + t.name }); n.onclick = () => { window.focus(); show(t); n.close(); }; } catch { /* sin avisos */ } } }

/* ── barra de teclas (teléfono) ── */
const KEYS = [{ l: 'Esc', s: '\x1b' }, { l: 'Tab', s: '\t' }, { l: 'Ctrl', mod: 'ctrl' }, { l: 'Alt', mod: 'alt' }, { i: 'arrow-left', k: 'D', a: 'Flecha izquierda', rep: 1 }, { i: 'arrow-down', k: 'B', a: 'Flecha abajo', rep: 1 }, { i: 'arrow-up', k: 'A', a: 'Flecha arriba', rep: 1 }, { i: 'arrow-right', k: 'C', a: 'Flecha derecha', rep: 1 },
  { l: '^C', s: '\x03', cls: 'bad', a: 'Ctrl+C: parar' }, { l: '⇧Tab', s: '\x1b[Z', a: 'Mayús+Tab' }, { i: 'corner-down-right', s: '\n', a: 'Línea nueva sin enviar (Ctrl+J)' }, { l: '/', s: '/', m: 1 }, { l: '-', s: '-', m: 1 }, { l: '|', s: '|', m: 1 }, { l: '~', s: '~', m: 1 }, { l: '_', s: '_', m: 1 }, { l: '*', s: '*', m: 1 }, { l: '$', s: '$', m: 1 },
  { l: 'Inicio', k: 'H' }, { l: 'Fin', k: 'F' }, { l: 'RePág', s: '\x1b[5~', rep: 1 }, { l: 'AvPág', s: '\x1b[6~', rep: 1 }, { l: '^D', s: '\x04' }, { l: '^Z', s: '\x1a' }, { l: '^L', s: '\x0c' }, { l: '^R', s: '\x12' }, { i: 'clipboard-paste', act: 'paste', a: 'Pegar' }, { i: 'text-select', act: 'text', a: 'Ver el texto para copiar' }];
function keysOn() { return P.keys === 'on' || (P.keys !== 'off' && isTouch); }   /* automático = donde no hay teclado físico (pantallas táctiles) */
function paintKeys() { const box = $('#tmKeys'); const on = keysOn(); if (box.hidden === on) box.hidden = !on; if (!on) return; if (!box.firstChild) { box.innerHTML = KEYS.map((k, i) => `<button class="tm-key${k.m ? ' mono' : ''}${k.cls ? ' ' + k.cls : ''}" type="button" tabindex="-1" data-i="${i}" aria-label="${esc(k.a || k.l)}"${k.mod ? ' aria-pressed="false"' : ''}>${k.i ? icon(k.i) : esc(k.l)}</button>`).join(''); }
  for (const b of box.querySelectorAll('[aria-pressed]')) { const k = KEYS[b.dataset.i]; const v = String(!!S[k.mod]); if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v); } }
function pressKey(k) { const t = S.cur; if (!t || !t.term) return;
  if (k.mod) { S[k.mod] = S[k.mod] ? 0 : 1; paintKeys(); return; }
  if (k.act === 'paste') { paste(t); return; } if (k.act === 'text') { showText(t); return; }
  let s = k.s; if (k.k) s = (t.term.modes && t.term.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[') + k.k;
  if (S.alt) { s = '\x1b' + s; if (S.alt === 1) { S.alt = 0; paintKeys(); } } if (S.ctrl === 1 && !k.k) { S.ctrl = 0; paintKeys(); }
  if (t.ended != null) { if (s === '\r' || s === '\n') reopen(t); return; } t.link.send(s); }

/* ── panel lateral: comandos y Claude Code ── */
function side(which) { S.side = S.side === which ? '' : which; const box = $('#tmSide'); box.hidden = !S.side; $('#tmCmds').setAttribute('aria-pressed', String(S.side === 'cmds')); $('#tmClaude').setAttribute('aria-pressed', String(S.side === 'claude')); if (S.side === 'cmds') paintCmds(); else if (S.side === 'claude') { paintClaude(); refreshClaude(); } if (!S.side && S.cur && !isTouch) S.cur.term.focus(); }   /* (tras un clic del usuario en el panel lateral) */
const custom = () => { const c = LS.get('bt_custom', []); return Array.isArray(c) ? c.filter((x) => x && x.c) : []; };
function sideHead(title) { return `<header><h2>${esc(title)}</h2><button class="tm-ib" type="button" data-act="close" aria-label="Cerrar el panel">${icon('x')}</button></header>`; }
function paintCmds() {
  const mine = custom(); const row = (it, g, i) => `<button class="tm-cmd" type="button" data-g="${g}" data-i="${i}" title="${esc(it.c)}"><span class="t"><b>${esc(it.l)}</b><small>${esc(it.d || it.c)}</small></span>${it.ask ? '<span class="tag" title="Queda escrito: lo lanzas tú con Enter">Enter</span>' : ''}${g === 'mine' ? `<span class="del" role="button" data-del="${i}" aria-label="Quitar">${icon('trash-2')}</span>` : ''}</button>`;
  $('#tmSide').innerHTML = sideHead('Comandos') + `<div class="body"><div class="hint">Un clic lo escribe en la terminal y lo lanza. Los marcados con «Enter» quedan escritos para que los lances tú.</div>` +
    `<h3>${icon('star')} Mis comandos</h3>${mine.map((it, i) => row(it, 'mine', i)).join('') || '<div class="hint">Guarda aquí los que más uses.</div>'}<button class="sk-btn sm" type="button" data-act="add">${icon('plus')} Añadir comando</button>` +
    PALETTE.map((g, gi) => `<h3>${icon(g.icon)} ${esc(g.g)}</h3>` + g.items.map((it, i) => row(it, gi, i)).join('')).join('') + '</div>';
}
async function typeCmd(it) {
  const t = S.cur; if (!t || t.ended != null) { toast('Abre antes una sesión.', { kind: 'warn' }); return; }
  const l = await S.api.get('list'); const info = l.ok ? (l.sessions || []).find((x) => x.name === t.name) : null;
  if (info && !info.idle) { const v = await dialog({ title: 'En esta sesión está corriendo ' + (info.cmd || 'un programa'), body: '<div class="bigtext">Si escribes el comando aquí, lo recibirá ese programa, no la línea de comandos.</div>', width: 460, buttons: [{ label: 'Cancelar', value: null }, { label: 'Escribirlo aquí', value: 'here' }, { label: 'Abrir otra sesión', value: 'new', primary: true }] }); if (!v) return; if (v === 'new') { const n = await newSession(); if (!n) return; await new Promise((r) => setTimeout(r, 700)); return typeCmdIn(n, it); } }
  typeCmdIn(t, it);
}
function typeCmdIn(t, it) { const c = it.p && S.caps && S.caps.project ? '(cd ' + shq(S.caps.project) + ' && ' + it.c + ')' : it.c; t.link.send(c + (it.ask ? '' : '\r')); if (narrow()) side(S.side); t.term.focus(); if (it.ask) hintOnce('ask', 'Escrito: pulsa Enter para lanzarlo.'); }
async function addCmd() { const o = await form({ title: 'Guardar un comando', fields: [{ key: 'l', label: 'Nombre', placeholder: 'Ver el registro de mi app' }, { key: 'c', label: 'Comando', type: 'textarea', rows: 3, placeholder: 'journalctl -u mi-app -n 50 --no-pager' }, { key: 'ask', type: 'check', label: 'Dejarlo escrito y lanzarlo yo con Enter' }], ok: 'Guardar', validate: (v) => (!String(v.c || '').trim() ? 'Escribe el comando.' : '') }); if (!o) return; const list = custom(); list.push({ l: String(o.l || '').trim() || String(o.c).trim().slice(0, 40), c: String(o.c).trim(), ask: !!o.ask }); LS.set('bt_custom', list.slice(0, 40)); paintCmds(); }

const CSTATE = (s) => { s = String(s || '').toLowerCase(); if (/work|busy|run/.test(s)) return ['trabajando', 'work']; if (/input|ask|wait|perm|block|need/.test(s)) return ['te espera', 'ask']; if (/done|complete|finish/.test(s)) return ['terminada', '']; if (/stop|kill|exit/.test(s)) return ['parada', '']; if (/idle/.test(s)) return ['en espera', '']; return [s || '—', '']; };
function paintClaude() {
  const c = S.claude; let body;
  if (!S.caps.claude) body = '<div class="tm-empty">Claude Code no está instalado en este equipo.</div>';
  else if (!c) body = '<div class="tm-empty"><span class="sk-spin"></span> Mirando las sesiones…</div>';
  else if (!c.length) body = '<div class="tm-empty">No hay ninguna sesión de Claude Code en marcha.</div>';
  else body = c.map((a, i) => { const [st, cls] = CSTATE(a.state || a.status); const where = a.term ? 'en la pestaña «' + a.term + '»' : (a.kind === 'background' ? 'en segundo plano' : 'en otra terminal'); const live = !/done|stop|exit|complete/i.test(a.state || a.status || '');
    return `<div class="tm-cc"><div class="h"><b title="${esc(a.name)}">${esc(a.name || 'Sin nombre')}</b><span class="st ${cls}">${esc(st)}</span></div><div class="m" title="${esc(a.cwd)}">${esc(where)} · ${esc(a.cwd || '')}${a.started ? ' · ' + esc(fmtAgo(a.started)) : ''}</div><div class="a">` +
      (a.term ? `<button class="sk-btn sm" type="button" data-cc="go" data-i="${i}">${icon('arrow-right')} Ir a su pestaña</button>` : '') +
      (!a.term && a.kind === 'background' && a.id ? `<button class="sk-btn sm blue" type="button" data-cc="attach" data-i="${i}">${icon('play')} Abrir aquí</button><button class="sk-btn sm" type="button" data-cc="logs" data-i="${i}">${icon('scroll-text')} Registro</button>${live ? `<button class="sk-btn sm danger" type="button" data-cc="stop" data-i="${i}">${icon('circle-stop')} Parar</button>` : ''}` : '') +
      (!a.term && a.kind !== 'background' ? '<span class="small muted">Se maneja desde la terminal donde se abrió.</span>' : '') + '</div></div>'; }).join('');
  $('#tmSide').innerHTML = sideHead('Claude Code') + `<div class="body">${S.caps.claude ? `<button class="sk-btn primary block" type="button" data-act="cc-new" style="min-height:44px;margin:2px 0 12px">${icon('plus')} Nueva tarea</button>` : ''}${body}${S.caps.claude ? '<div class="hint" style="padding-top:10px">Una tarea abierta en una pestaña sigue trabajando aunque cierres esta página: vuelve cuando quieras y estará donde la dejaste.</div>' : ''}</div>`;
}
async function refreshClaude() { if (!S.caps.claude) return; const r = await S.api.get('claude'); if (!r.ok) return; S.claude = r.sessions || []; S.claudeAt = Date.now(); const n = S.claude.filter((a) => /work|busy|run|input|ask|wait/i.test(a.state || a.status || '')).length; const b = $('#tmClaude'); const lab = `${icon('bot')}<span>Claude Code</span>${n ? `<span class="n">${n}</span>` : ''}`; if (b.dataset.h !== lab) { b.dataset.h = lab; b.innerHTML = lab; } if (S.side === 'claude') paintClaude(); }
async function claudeNew() {
  const last = LS.get('bt2_claude', {}); const o = await form({ title: 'Nueva tarea de Claude Code', sub: 'Se abre en una sesión que no se corta: puedes cerrar la página y volver.', width: 540, ok: 'Abrir',
    fields: [{ key: 'cwd', label: 'Carpeta', value: last.cwd || S.caps.project || S.caps.home || '' }, { key: 'name', label: 'Nombre (opcional)', placeholder: 'Para reconocerla en la lista' }, { key: 'model', label: 'Modelo', value: last.model || '', placeholder: 'El de tu configuración', help: 'Por ejemplo: claude-fable-5-2, fable, opus, sonnet.' }, { key: 'effort', label: 'Esfuerzo', type: 'select', value: last.effort || '', options: [{ v: '', l: 'El de tu configuración' }, 'low', 'medium', 'high', 'xhigh', 'max'] },
      { key: 'mode', label: 'Cómo', type: 'seg', value: 'tab', options: [{ v: 'tab', l: 'En una pestaña, hablando con ella' }, { v: 'bg', l: 'En segundo plano, con un encargo' }] }, { key: 'prompt', label: 'Encargo (solo en segundo plano)', type: 'textarea', rows: 4, placeholder: 'Qué quieres que haga' }],
    validate: (v) => (!String(v.cwd || '').trim() ? 'Indica la carpeta.' : (v.model && !/^[A-Za-z0-9._:[\]-]{1,80}$/.test(v.model.trim()) ? 'El modelo solo puede llevar letras, números, puntos y guiones.' : (v.mode === 'bg' && !String(v.prompt || '').trim() ? 'Escribe el encargo para lanzarla en segundo plano.' : ''))) });
  if (!o) return; const model = String(o.model || '').trim(), name = String(o.name || '').trim().slice(0, 80); LS.set('bt2_claude', { cwd: o.cwd.trim(), model, effort: o.effort });
  let cmd = 'claude' + (o.mode === 'bg' ? ' --bg' : '') + (model ? ' --model ' + shq(model) : '') + (o.effort ? ' --effort ' + o.effort : '') + (name ? ' -n ' + shq(name) : '') + (o.mode === 'bg' ? ' ' + shq(String(o.prompt).trim()) : '');
  let i = 1; while (tabOf('claude-' + i)) i++; const t = await newSession({ name: 'claude-' + i, cwd: o.cwd.trim(), cmd, label: name || 'Claude Code' }); if (t && narrow() && S.side) side(S.side); setTimeout(refreshClaude, 4000);
}
async function claudeAct(act, a) {
  if (act === 'go') { const t = tabOf(a.term) || addTab(a.term); show(t, { focus: true }); if (narrow()) side(S.side); return; }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(a.id)) return;
  if (act === 'attach') { const nm = ('claude-' + a.id.toLowerCase().replace(/[^a-z0-9-]/g, '')).slice(0, 32); const t = await newSession({ name: nm, cwd: a.cwd, cmd: 'claude attach ' + a.id, label: a.name || 'Claude Code' }); if (t && narrow() && S.side) side(S.side); return; }
  if (act === 'stop') { if (!(await confirm({ title: 'Parar «' + (a.name || a.id) + '»', text: 'La conversación se conserva: se puede retomar después.', ok: 'Parar', danger: true }))) return; const r = await S.api.post({ action: 'claude_stop', id: a.id }); r.ok ? toast('Parada.', { kind: 'ok' }) : toast(r.error || 'No se pudo parar.', { kind: 'bad' }); refreshClaude(); return; }
  if (act === 'logs') { const r = await S.api.get('claude_logs', { id: a.id }); if (!r.ok) { toast(r.error || 'No hay registro.', { kind: 'bad' }); return; } const box = el('<div class="tm-log"></div>'); let lt = null;
    await dialog({ title: a.name || 'Registro', sub: 'Lo último que pintó esta sesión.', body: box, width: 900, onOpen() { requestAnimationFrame(() => { lt = new Terminal({ fontFamily: FONT, fontSize: 13, theme: THEMES.dark, disableStdin: true, convertEol: true, scrollback: 20000, cursorBlink: false }); const f = new FitAddon.FitAddon(); lt.loadAddon(f); lt.open(box); try { f.fit(); } catch { /* sin medidas */ } lt.write(r.text || '(vacío)'); }); } }); try { lt && lt.dispose(); } catch { /* ya */ } }
}

/* ── la lista de sesiones del servidor (otras pestañas, otros aparatos) ── */
let infoT = null, infoAt = 0;
/** Poco después de un Enter (como mucho una vez cada 3 s) se pregunta qué corre en cada sesión, para que la pestaña lo diga sin sondear en reposo. */
function infoSoon() { if (infoT) return; infoT = setTimeout(() => { infoT = null; infoAt = Date.now(); if (!document.hidden) refreshList(); }, Math.max(1200, 3000 - (Date.now() - infoAt))); }
async function refreshList() {
  const r = await S.api.get('list'); if (!r.ok) return; const live = r.sessions || []; let changed = false;
  for (const s of live) { let t = tabOf(s.name); if (!t) { t = addTab(s.name); changed = true; } const was = t.info; t.info = s;
    if (t.ended != null && t !== S.cur && t.state !== 'live') { t.ended = null; if (t.link) t.link.forget(); changed = true; }
    if (t !== S.cur) { const seen = t.link && t.link.seq != null ? t.link.seq : (t.seen0 != null ? t.seen0 : (t.seen0 = s.seq)); if (s.seq > seen && !t.unseen) { t.unseen = true; changed = true; } if (t.bells >= 0 && s.bells > t.bells && P.bell) { t.bell = true; changed = true; } }
    t.bells = s.bells; if (!was || was.cmd !== s.cmd || was.idle !== s.idle) changed = true; }
  for (const t of S.tabs.slice()) { if (t === S.cur || live.some((s) => s.name === t.name)) continue;       /* la cerraron desde otro sitio */
    if (!t.term) { S.tabs.splice(S.tabs.indexOf(t), 1); changed = true; } else if (t.ended == null) { t.ended = -1; try { t.link.close(); } catch { /* ya */ } t.term.write('\r\n\x1b[0m\x1b[2m[' + (window.BytgonI18n ? window.BytgonI18n.t('Esta sesión ya no existe. Pulsa Enter para abrir otra aquí.') : 'Esta sesión ya no existe. Pulsa Enter para abrir otra aquí.') + ']\x1b[0m\r\n'); changed = true; } }
  if (changed) paintTabs();
}

/* ── menús ── */
function pickMenu(anchor) { const items = S.tabs.map((t) => ({ label: t.name, sub: t.ended != null ? 'terminada' : (tabSub(t) || (t.bell ? 'te reclama' : (t.unseen && t !== S.cur ? 'hay novedades' : ''))), checked: t === S.cur, run: () => show(t) })); items.push({ sep: true }, { label: 'Nueva sesión', icon: 'plus', run: () => newSession() }); if (S.cur) items.push({ label: 'Renombrar esta…', icon: 'pencil', run: () => renameTab(S.cur), disabled: S.cur.ended != null }, { label: 'Cerrar esta sesión', icon: 'x', danger: true, run: () => closeTab(S.cur) }); const pm = menu(items, { anchor }); const ms = document.querySelectorAll('.sk-menu'), mm = ms[ms.length - 1]; if (mm) mm.querySelectorAll('.it > .lbl').forEach((x, i) => { if (i < S.tabs.length) x.setAttribute('data-i18n', 'no'); }); return pm; }
function moreMenu(anchor) {
  const t = S.cur; const nw = narrow() || EMBED; const items = [];
  if (nw) { items.push({ label: 'Comandos a un clic', icon: 'command', run: () => side('cmds') }); if (S.caps.claude) items.push({ label: 'Tareas de Claude Code', icon: 'bot', run: () => side('claude') }); items.push({ label: 'Sacar a otra ventana', icon: 'external-link', run: () => popOut(t) }, { label: document.fullscreenElement ? 'Salir de pantalla completa' : 'Pantalla completa', icon: 'fullscreen', run: fullscreen }, { sep: true }); }
  items.push({ label: 'Buscar en la terminal', icon: 'search', key: 'mod+shift+f', run: openFind, disabled: !t }, { label: 'Copiar lo seleccionado', icon: 'copy', key: 'mod+shift+c', run: () => t && copySel(t), disabled: !t }, { label: 'Pegar', icon: 'clipboard-paste', run: () => t && paste(t), disabled: !t }, { label: 'Ver el texto para copiar…', icon: 'text-select', run: () => t && showText(t), disabled: !t }, { label: 'Limpiar la pantalla', icon: 'eraser', run: () => { if (t) { t.term.clear(); t.term.focus(); } }, disabled: !t }, { sep: true },
    { label: 'Letra más grande', icon: 'zoom-in', run: () => { P.font = Math.min(26, fontSize() + 1); savePrefs(); applyLook(); } }, { label: 'Letra más pequeña', icon: 'zoom-out', run: () => { P.font = Math.max(9, fontSize() - 1); savePrefs(); applyLook(); } },
    { label: 'Colores de la terminal', icon: 'palette', children: [{ label: 'Como el resto de Bytgon (día / noche)', checked: P.theme === 'auto', run: () => { P.theme = 'auto'; savePrefs(); applyLook(); } }, { label: 'Siempre oscura', checked: P.theme === 'dark', run: () => { P.theme = 'dark'; savePrefs(); applyLook(); } }, { label: 'Siempre clara', checked: P.theme === 'light', run: () => { P.theme = 'light'; savePrefs(); applyLook(); } }] },
    { label: theme.isNight() ? 'Pasar a modo día' : 'Pasar a modo noche', icon: theme.isNight() ? 'sun' : 'moon', run: () => theme.toggle() },
    { label: 'Teclas en pantalla', icon: 'keyboard', children: [{ label: 'En el teléfono y la tableta', checked: P.keys === 'auto', run: () => { P.keys = 'auto'; savePrefs(); paintKeys(); } }, { label: 'Siempre', checked: P.keys === 'on', run: () => { P.keys = 'on'; savePrefs(); paintKeys(); } }, { label: 'Nunca', checked: P.keys === 'off', run: () => { P.keys = 'off'; savePrefs(); paintKeys(); } }] },
    { label: 'Copiar al seleccionar', checked: !!P.copySel, run: () => { P.copySel = !P.copySel; savePrefs(); } },
    { label: 'Avisarme cuando un programa me reclame', checked: !!P.bell, run: async () => { P.bell = !P.bell; savePrefs(); if (P.bell && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* sin avisos */ } } } }, { sep: true },
    { label: 'Nueva sesión en una carpeta…', icon: 'folder-plus', run: async () => { const d = await prompt({ title: 'Nueva sesión', label: 'Carpeta donde empieza', value: S.caps.home || '/', ok: 'Abrir' }); if (d != null) newSession({ cwd: d.trim() }); } });
  if (!EMBED) items.push({ sep: true }, { label: 'Inicio de Bytgon', icon: 'home', run: () => { location.href = '/home.html'; } }, { label: 'Ir al chat', icon: 'message-square', run: () => { location.href = '/admin.html?chat=1'; } });
  return menu(items, { anchor, align: 'end' });
}

/* ── pausa al no verse: un directo abierto ocupa una de las pocas conexiones del navegador y trabajo del servidor ── */
let hideT = null; const boxHidden = () => { const r = $('#tmMain').getBoundingClientRect(); return r.width < 2 || r.height < 2; };
const notifying = () => !!P.bell && 'Notification' in window && Notification.permission === 'granted';
function unseenSoon() { if (hideT || notifying()) return; hideT = setTimeout(() => { hideT = null; const t = S.cur; if (!t || !t.link || t.ended != null || !(document.hidden || boxHidden())) return; t.paused = true; t.link.close(); paintStatus(); }, window.__tm.hideMs || 60000); }
function seenAgain() { clearTimeout(hideT); hideT = null; const t = S.cur; if (!t || !t.link) return; if (t.paused) { t.paused = false; if (t.ended == null) t.link.open(); } else { t.link.kick(); t.link.check(); } }

/* ── arranque ── */
function wire() {
  $('#tmNew').innerHTML = icon('plus'); $('#tmCmds').innerHTML = icon('command'); $('#tmFull').innerHTML = icon('fullscreen'); $('#tmPop').innerHTML = icon('external-link'); $('#tmMore').innerHTML = icon('ellipsis-vertical');
  $('#tmFindPrev').innerHTML = icon('chevron-up'); $('#tmFindNext').innerHTML = icon('chevron-down'); $('#tmFindX').innerHTML = icon('x');
  const pick = el('<button class="tm-pick" id="tmPick" type="button" aria-haspopup="menu" aria-label="Cambiar de sesión"></button>'); $('#tmNew').before(pick); pick.onclick = () => pickMenu(pick);
  $('#tmNew').onclick = () => newSession(); $('#tmCmds').onclick = () => side('cmds'); $('#tmClaude').onclick = () => side('claude'); $('#tmFull').onclick = fullscreen; $('#tmPop').onclick = () => popOut(S.cur); $('#tmMore').onclick = () => moreMenu($('#tmMore'));
  const tabs = $('#tmTabs'); const tabAt = (e) => { const n = e.target.closest('.tm-tab'); return n ? tabOf(n.dataset.n) : null; };
  tabs.addEventListener('click', (e) => { const t = tabAt(e); if (!t) return; if (e.target.closest('.x')) closeTab(t); else if (t !== S.cur) show(t); });
  tabs.addEventListener('dblclick', (e) => { const t = tabAt(e); if (t && !e.target.closest('.x')) renameTab(t); });
  tabs.addEventListener('contextmenu', (e) => { const t = tabAt(e); if (!t) return; e.preventDefault(); tabMenu(t, null, e.clientX, e.clientY); });
  tabs.addEventListener('keydown', (e) => { if (e.key !== 'Enter' && e.key !== ' ') return; const t = tabAt(e); if (t) { e.preventDefault(); show(t); } });
  tabs.addEventListener('auxclick', (e) => { if (e.button !== 1) return; const t = tabAt(e); if (t) { e.preventDefault(); closeTab(t); } });
  $('#tmStatus').addEventListener('click', (e) => { if (e.target.closest('#tmStop') && S.cur) { S.cur.link.signal('INT'); S.cur.term.focus(); } });
  $('#tmStatus').addEventListener('contextmenu', (e) => { if (!e.target.closest('#tmStop') || !S.cur) return; e.preventDefault(); const t = S.cur; menu([{ label: 'Interrumpir (Ctrl+C)', run: () => t.link.signal('INT') }, { label: 'Pedir que termine (TERM)', run: () => t.link.signal('TERM') }, { label: 'Forzar el cierre del programa (KILL)', danger: true, run: () => t.link.signal('KILL') }], { x: e.clientX, y: e.clientY }); });
  const keysBox = $('#tmKeys'); let rep = null; const stopRep = () => { clearTimeout(rep); clearInterval(rep); rep = null; };
  keysBox.addEventListener('mousedown', (e) => { if (e.target.closest('.tm-key')) e.preventDefault(); });     /* el teclado del teléfono no se cierra al tocar una tecla */
  keysBox.addEventListener('click', (e) => { const b = e.target.closest('.tm-key'); if (!b) return; if (b.dataset.held) { delete b.dataset.held; return; } pressKey(KEYS[b.dataset.i]); });
  keysBox.addEventListener('pointerdown', (e) => { const b = e.target.closest('.tm-key'); if (!b || !KEYS[b.dataset.i].rep) return; stopRep(); rep = setTimeout(() => { b.dataset.held = '1'; pressKey(KEYS[b.dataset.i]); rep = setInterval(() => pressKey(KEYS[b.dataset.i]), 70); }, 420); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) keysBox.addEventListener(ev, stopRep);
  $('#tmSide').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]'); if (act) { const a = act.dataset.act; if (a === 'close') side(S.side); else if (a === 'add') addCmd(); else if (a === 'cc-new') claudeNew(); return; }
    const del = e.target.closest('[data-del]'); if (del) { e.stopPropagation(); const list = custom(); list.splice(Number(del.dataset.del), 1); LS.set('bt_custom', list); paintCmds(); return; }
    const cmd = e.target.closest('.tm-cmd'); if (cmd) { const it = cmd.dataset.g === 'mine' ? custom()[Number(cmd.dataset.i)] : PALETTE[Number(cmd.dataset.g)].items[Number(cmd.dataset.i)]; if (it) typeCmd(it); return; }
    const cc = e.target.closest('[data-cc]'); if (cc && S.claude) { const a = S.claude[Number(cc.dataset.i)]; if (a) claudeAct(cc.dataset.cc, a); }
  });
  $('#tmFind').addEventListener('submit', (e) => { e.preventDefault(); find(1); }); $('#tmFindPrev').onclick = () => find(-1); $('#tmFindX').onclick = () => { closeFind(); S.cur && S.cur.term.focus(); };
  $('#tmFindQ').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeFind(); S.cur && S.cur.term.focus(); } else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); find(-1); } });
  $('#tmFindQ').addEventListener('input', () => find(1));
  let rt = null; const refit = () => { clearTimeout(rt); rt = setTimeout(() => { if (boxHidden()) { unseenSoon(); return; } if (!document.hidden) seenAgain(); claim(S.cur); }, 90); };
  try { new ResizeObserver(refit).observe($('#tmMain')); } catch { window.addEventListener('resize', refit); }
  const vv = window.visualViewport; const vh = () => { if (!vv || Math.abs(vv.scale - 1) > 0.01) return; const h = Math.round(vv.height); if (document.body.style.getPropertyValue('--tm-h') !== h + 'px') document.body.style.setProperty('--tm-h', h + 'px'); if (window.scrollY) window.scrollTo(0, 0); };
  if (vv) { vv.addEventListener('resize', vh); vv.addEventListener('scroll', vh); vh(); }
  window.addEventListener('resize', () => { paintKeys(); });
  document.addEventListener('fullscreenchange', () => { $('#tmFull').innerHTML = icon(document.fullscreenElement ? 'minimize' : 'fullscreen'); refit(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { unseenSoon(); return; } seenAgain(); const t = S.cur; if (t) { t.unseen = false; t.bell = false; paintTabs(); } refreshList(); });
  window.addEventListener('online', () => { if (S.cur && S.cur.link) S.cur.link.kick(); });
  theme.on(() => applyLook());
  setInterval(() => { if (document.hidden) return; S.tick++; const t = S.cur; if (t && t.link) t.link.check(); if (S.tick % (S.tabs.length > 1 ? 2 : 8) === 0) refreshList(); if (S.side === 'claude' && S.tick % 3 === 0) refreshClaude(); }, 6000);
}

window.TermBoot = async function ({ token }) {
  S.api = createApi(token); wire();
  const b = await S.api.get('boot');
  if (b.status === 401) { if (EMBED) message('Inicia sesión en el panel', 'La terminal necesita tu sesión de dueño.'); else location.replace('/admin.html?chat=1'); return; }
  if (b.status === 404) { message('Tu Bytgon aún no tiene la terminal nueva', 'Actualiza la instalación y vuelve a abrir esta página.'); return; }
  if (!b.ok) { message(b.code === 'not_local' ? 'Aquí no hay máquina donde abrir una terminal' : 'No se ha podido abrir la terminal', b.error || 'Vuelve a intentarlo en un momento.'); return; }
  S.caps = b.caps || {};
  if (!S.caps.ok) { message('Este equipo no puede abrir una terminal en directo', S.caps.platform === 'win32' ? 'En Windows todavía no está disponible.' : 'Falta python3, que es quien abre la pseudoterminal. Instálalo (por ejemplo: apt install python3) y vuelve.'); return; }
  applyLook(); paintKeys(); $('#tmClaude').hidden = !S.caps.claude; if (S.caps.claude) { $('#tmClaude').innerHTML = $('#tmClaude').dataset.h = `${icon('bot')}<span>Claude Code</span>`; refreshClaude(); }
  for (const s of b.sessions || []) { const t = addTab(s.name); t.info = s; t.bells = s.bells; }
  const want = QS.get('s'); let first = null;
  if (want && okName(want)) { first = tabOf(want); if (!first) { await newSession({ name: want, auto: true }); return; } }
  if (!first) first = tabOf(LS.get('bt2_last', '')) || S.tabs[0];
  if (!first) { await newSession({ name: 'principal', auto: true }); return; }
  show(first);
};

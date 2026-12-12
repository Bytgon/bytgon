// assets/entrada/pair.js — v222 · EMPAREJAR otro aparato: un código de un solo uso, enseñado como QR y como enlace.
// Lo usan el pase (/pase.html → «Otro aparato») y Emparejar (/mobile-pair.html). El QR lo calcula la librería de
// assets/vendor/qrcode/ (se carga solo al pedirlo); aquí se dibuja, se cuenta atrás y se pregunta si ya lo han abierto.
//   mountPair(el, { headers, onPaired })  → pinta el bloque dentro de `el`; devuelve { stop() }
//   qrSvg(text)                           → el SVG del QR (con su margen blanco), como texto
//   qrFor(text)                           → lo mismo, cargando antes el generador
import { icon, esc, toast, copyText } from '/assets/studio-kit/kit.js?v=2550';

let qrLib = null;
function loadQr() { if (window.qrcode) return Promise.resolve(window.qrcode); if (qrLib) return qrLib; qrLib = new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/assets/vendor/qrcode/qrcode.js?v=222'; s.onload = () => (window.qrcode ? res(window.qrcode) : rej(new Error('sin generador de QR'))); s.onerror = () => rej(new Error('no se pudo cargar el generador de QR')); document.head.appendChild(s); }); return qrLib; }
/** El QR de `text`: cuadros oscuros en un solo trazo, sobre blanco y con el margen que piden los lectores (4 cuadros). */
export function qrSvg(text, { level = 'M' } = {}) {
  const q = window.qrcode(0, level); q.addData(String(text)); q.make(); const n = q.getModuleCount(); const m = 4; let d = '';
  for (let r = 0; r < n; r++) { let c = 0; while (c < n) { if (!q.isDark(r, c)) { c++; continue; } let e = c; while (e + 1 < n && q.isDark(r, e + 1)) e++; d += `M${c + m} ${r + m}h${e - c + 1}v1h-${e - c + 1}z`; c = e + 1; } }
  const s = n + m * 2; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" shape-rendering="crispEdges" role="img" aria-label="Código QR para emparejar"><rect width="${s}" height="${s}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
/** Carga el generador si hace falta y devuelve el SVG del QR de `text` ('' si aquí no se puede dibujar). */
export async function qrFor(text, opt) { try { await loadQr(); return qrSvg(text, opt); } catch { return ''; } }
const mmss = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

/**
 * Monta «emparejar otro aparato» dentro de `el`.
 * headers()  → cabeceras de respaldo del pase (x-bytgon-device), si las hay · onPaired(device) → cuando el otro aparato ha entrado
 */
export function mountPair(el, { headers = () => ({}), onPaired = null, label = '' } = {}) {
  let cur = null, tick = null, poll = null, stopped = false;
  const call = async (method, url, body) => { try { const r = await fetch(url, { method, credentials: 'include', cache: 'no-store', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers() }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch { /* sin cuerpo */ } return { st: r.status, j: j || {} }; } catch { return { st: 0, j: { ok: false, error: 'Sin conexión con tu Bytgon.' } }; } };
  const stopTimers = () => { clearInterval(tick); clearTimeout(poll); tick = null; poll = null; };
  const idle = (msg = '', kind = '') => { stopTimers(); cur = null; el.innerHTML = `<p>Abre tu Bytgon en el teléfono, la tableta u otro ordenador <b>sin escribir correo ni contraseña</b>: se crea un código que vale una sola vez y caduca en 3 minutos.</p>
    <div class="en-acts"><button class="sk-btn primary" type="button" data-pair="new">${icon('qr-code')} Emparejar otro aparato</button></div>${msg ? `<div class="en-msg ${kind}" role="status">${msg}</div>` : ''}`; };
  const done = (device) => { stopTimers(); cur = null; el.innerHTML = `<div class="en-note ok">${icon('circle-check')}<div class="grow"><b>¡Listo!</b>«${esc((device && device.label) || 'El otro aparato')}» ya tiene tu pase. Lo verás en «Dispositivos»: desde ahí lo puedes quitar cuando quieras.</div></div>
    <div class="en-acts"><button class="sk-btn" type="button" data-pair="new">${icon('qr-code')} Emparejar otro más</button></div>`; if (onPaired) { try { onPaired(device); } catch { /* es de quien llama */ } } };
  async function start() {
    el.innerHTML = `<div class="en-load" style="padding:30px 10px"><span class="sk-spin"></span> Preparando el código…</div>`;
    let lib = null; try { lib = await loadQr(); } catch { lib = null; }
    const r = await call('POST', '/api/entrar', { action: 'pair-create', label });
    if (stopped) return;
    if (r.st === 404 || (r.st === 200 && !r.j.path)) return idle('Este Bytgon aún no tiene el emparejado por código (hace falta la actualización 222).', 'warn');
    if (!r.j.ok) return idle(esc(r.j.error || 'No se ha podido crear el código.'), 'bad');
    cur = r.j; const total = cur.expires_in || 180; const until = Date.now() + total * 1000;
    el.innerHTML = `<div class="en-pair"><div class="en-qr" id="enQr">${lib ? qrSvg(cur.url) : '<span class="en-dim en-sm" style="text-align:center">Aquí no se puede dibujar el QR:<br>usa el enlace.</span>'}</div>
      <div><ol class="en-steps"><li>En el otro aparato, abre la <b>cámara</b> y apunta al código.</li><li>Toca el enlace que aparece.</li><li>Entra directo en tu Bytgon, con su propio pase.</li></ol>
        <div class="en-kv" style="margin-top:12px"><span>Caduca en <b class="en-count" id="enCount">${mmss(total)}</b></span></div><div class="en-bar"><i id="enBar" style="width:100%"></i></div>
        ${cur.local ? (cur.reachable ? `<p class="en-dim en-sm" style="margin-top:10px">${icon('info')} Estás en el propio equipo: el código lleva su dirección en tu red (<span class="sel-ok">${esc(cur.base || '')}</span>). El otro aparato tiene que poder llegar a ella.</p>` : `<p class="en-dim en-sm" style="margin-top:10px">${icon('triangle-alert')} Este equipo no tiene dirección de red: el enlace solo vale aquí mismo. Abre tu Bytgon por su dirección de fuera y empareja desde ahí.</p>`)
          : (cur.https === false ? `<p class="en-dim en-sm" style="margin-top:10px">${icon('triangle-alert')} Estás entrando por <b>http://</b>: úsalo solo en una red de confianza (con tu dominio y HTTPS va cifrado).</p>` : '')}</div></div>
      ${cur.short ? `<div class="en-short"><span class="en-dim en-sm">¿El otro aparato no tiene cámara? Ábrele <b class="sel-ok">${esc(cur.where || (location.host + '/pase.html'))}</b>, pulsa «Tengo un código» y escribe:</span><b class="en-code sel-ok" id="enShortCode">${esc(cur.short)}</b></div>` : ''}
      <details class="en-more"><summary>O copiar el enlace</summary><p class="en-dim en-sm">Mándatelo por un canal tuyo y ábrelo en el otro aparato antes de que caduque. Quien lo abra primero, entra: no lo compartas.</p>
        <div class="en-link"><input class="en-in" id="enPairUrl" readonly value="${esc(cur.url)}" aria-label="Enlace de un solo uso"><button class="sk-btn" type="button" data-pair="copy">${icon('copy')} Copiar</button></div></details>
      <div class="en-acts"><button class="sk-btn sm" type="button" data-pair="new">${icon('rotate-cw')} Otro código</button><button class="sk-btn sm" type="button" data-pair="cancel">Cancelar</button></div>`;
    const id = cur.id;
    tick = setInterval(() => { const left = Math.max(0, Math.round((until - Date.now()) / 1000)); const c = el.querySelector('#enCount'), b = el.querySelector('#enBar'); if (c) c.textContent = mmss(left); if (b) b.style.width = (left / total * 100).toFixed(1) + '%'; if (left <= 0) { const q = el.querySelector('#enQr'); if (q) q.classList.add('off'); stopTimers(); idle('El código ha caducado sin usarse. Pide otro cuando lo tengas a mano.', 'warn'); } }, 1000);
    const ask = async () => { if (stopped || !cur || cur.id !== id) return; const s = await call('GET', '/api/entrar?action=pair-status&id=' + encodeURIComponent(id)); if (stopped || !cur || cur.id !== id) return; if (s.j.state === 'used') return done(s.j.device); if (s.j.state === 'expired') return idle('El código ha caducado sin usarse. Pide otro cuando lo tengas a mano.', 'warn'); poll = setTimeout(ask, 2000); };
    poll = setTimeout(ask, 2000);
  }
  el.addEventListener('click', async (e) => { const b = e.target.closest('[data-pair]'); if (!b) return; const a = b.dataset.pair;
    if (a === 'new') { stopTimers(); await start(); }
    else if (a === 'cancel') { stopTimers(); await call('POST', '/api/entrar', { action: 'pair-cancel' }); idle(); }
    else if (a === 'copy') { const u = el.querySelector('#enPairUrl'); if (await copyText(u.value)) toast('Enlace copiado. Caduca enseguida.', { kind: 'ok', ms: 2600 }); else { u.focus(); u.select(); toast('Selecciona y copia el enlace.', { ms: 3500 }); } } });
  idle();
  return { stop() { stopped = true; stopTimers(); if (cur) call('POST', '/api/entrar', { action: 'pair-cancel' }); }, get current() { return cur; } };
}

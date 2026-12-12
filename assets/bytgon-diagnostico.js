// assets/bytgon-diagnostico.js — v215 · Diagnóstico de Bytgon (módulo de /diagnostico.html)
// Tres pruebas que cualquiera pasa en su aparato y un informe que se puede copiar o compartir (no sale de aquí si no se envía):
//   · Aparato y pantalla  · Toques (¿cae el toque donde apuntas?, ¿recibe el control el toque?)  · Micrófono (paso a paso)
// Sin dependencias fuera del kit de estudios. Lo pide la capa de toque (assets/bytgon-touch.js) cuando hace falta ver qué falla.
import { el, esc, icon, toast, copyText } from '/assets/studio-kit/kit.js?v=2550';

const $ = (s, r = document) => r.querySelector(s);
const R = { device: {}, touch: null, mic: {}, at: new Date().toISOString() };          // el informe
const view = $('#dgView');
const row = (ok, title, detail = '') => `<div class="dg-row ${ok === true ? 'ok' : ok === false ? 'bad' : ok === 'warn' ? 'warn' : ''}"><span class="dg-ic">${icon(ok === true ? 'circle-check' : ok === false ? 'circle-x' : ok === 'warn' ? 'triangle-alert' : 'info')}</span><div><b>${esc(title)}</b>${detail ? `<div class="muted small">${detail}</div>` : ''}</div></div>`;

/* ───────────────────────── 1 · aparato y pantalla ───────────────────────── */
function safeInsets() { const p = document.createElement('div'); p.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'; document.body.appendChild(p); const cs = getComputedStyle(p); const o = { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 }; p.remove(); return o; }
async function deviceInfo() {
  const vv = window.visualViewport; const ua = navigator.userAgent || ''; let model = '', brand = '';
  try { if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) { const h = await navigator.userAgentData.getHighEntropyValues(['model', 'platformVersion', 'fullVersionList']); model = h.model || ''; brand = (h.fullVersionList || []).filter((b) => !/Not.A.Brand/i.test(b.brand)).map((b) => b.brand + ' ' + b.version).join(', '); } } catch { /* sin datos de alta precisión */ }
  const mq = (q) => { try { return matchMedia(q).matches; } catch { return null; } };
  const d = {
    navegador: brand || (/(Chrome|Firefox|Safari|Edg|OPR|SamsungBrowser)\/[\d.]+/.exec(ua) || [''])[0] || 'desconocido', modelo: model || (/\(([^)]+)\)/.exec(ua) || [, ''])[1].split(';').slice(-1)[0].trim(), sistema: (/Android [\d.]+|iPhone OS [\d_]+|Windows NT [\d.]+|Mac OS X [\d_.]+|Linux/.exec(ua) || [''])[0],
    pantalla_css: screen.width + '×' + screen.height, ventana: innerWidth + '×' + innerHeight, visual: vv ? Math.round(vv.width) + '×' + Math.round(vv.height) : '—', escala: vv ? Math.round(vv.scale * 100) / 100 : 1, desplazamiento_visual: vv ? Math.round(vv.offsetLeft) + ',' + Math.round(vv.offsetTop) : '0,0',
    densidad: Math.round(devicePixelRatio * 100) / 100, pixeles_fisicos: Math.round(screen.width * devicePixelRatio) + '×' + Math.round(screen.height * devicePixelRatio), margenes_seguros: safeInsets(), orientacion: (screen.orientation && screen.orientation.type) || (innerWidth > innerHeight ? 'horizontal' : 'vertical'),
    puntero: mq('(pointer: coarse)') ? 'dedo' : mq('(pointer: fine)') ? 'ratón' : '—', pasa_el_raton: mq('(hover: hover)') ? 'sí' : 'no', puntos_tactiles: navigator.maxTouchPoints || 0,
    pagina_segura: window.isSecureContext, instalada_como_app: mq('(display-mode: standalone)') || !!navigator.standalone, tema: document.documentElement.getAttribute('data-bytheme') || '', idioma: navigator.language, zona: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; } })(),
    conexion: (navigator.connection && [navigator.connection.effectiveType, navigator.connection.downlink ? navigator.connection.downlink + ' Mb/s' : '', navigator.connection.saveData ? 'ahorro de datos' : ''].filter(Boolean).join(' · ')) || '—', capa_de_toque: (window.BytgonTouch && window.BytgonTouch.version) || 'no cargada', ua,
  };
  R.device = d; return d;
}
async function renderDevice() {
  const d = await deviceInfo(); const ins = d.margenes_seguros;
  view.innerHTML = `<section class="dg-card"><h2>${icon('smartphone')} Tu aparato</h2>
    <div class="dg-grid">
      <div><span class="muted small">Navegador</span><b>${esc(d.navegador)}</b></div><div><span class="muted small">Aparato</span><b>${esc(d.modelo || '—')} · ${esc(d.sistema || '')}</b></div>
      <div><span class="muted small">Pantalla (px de diseño)</span><b>${esc(d.ventana)}</b></div><div><span class="muted small">Densidad</span><b>×${d.densidad} · ${esc(d.pixeles_fisicos)} px reales</b></div>
      <div><span class="muted small">Se maneja con</span><b>${esc(d.puntero)}</b></div><div><span class="muted small">Ampliación de la página</span><b>${d.escala === 1 ? 'ninguna' : '×' + d.escala}</b></div>
      <div><span class="muted small">Márgenes seguros</span><b>${ins.top}/${ins.right}/${ins.bottom}/${ins.left} px</b></div><div><span class="muted small">Conexión</span><b>${esc(d.conexion)}</b></div>
    </div>
    ${d.pagina_segura ? '' : row(false, 'Esta página no es segura (http)', 'Sin https el navegador no deja usar el micrófono, la cámara ni instalar Bytgon como aplicación. Entra por la dirección https de tu Bytgon o conéctale un dominio.')}
    ${d.escala !== 1 ? row('warn', 'La página está ampliada (×' + d.escala + ')', 'Con la página ampliada los botones se ven más grandes pero también se mueven: vuelve a tamaño normal juntando dos dedos antes de probar los toques.') : ''}
    ${d.capa_de_toque === 'no cargada' ? row(false, 'La capa de toque no se ha cargado', 'Vacía la caché del navegador (o recarga dos veces) y vuelve a entrar.') : row(true, 'Capa de toque fiable activa (v' + esc(d.capa_de_toque) + ')')}
    <div class="row wrap" style="margin-top:14px"><button class="sk-btn primary" data-go="touch">${icon('hand')} Probar los toques</button><button class="sk-btn" data-go="mic">${icon('mic')} Probar el micrófono</button></div>
  </section>`;
}

/* ───────────────────────── 2 · toques ───────────────────────── */
const SPOTS = [[0.5, 0.5, 44], [0.12, 0.14, 44], [0.88, 0.14, 32], [0.5, 0.86, 44], [0.1, 0.9, 32], [0.9, 0.9, 32], [0.5, 0.3, 24], [0.24, 0.6, 24], [0.76, 0.62, 24], [0.5, 0.965, 44], [0.035, 0.5, 44], [0.965, 0.5, 44]];
function renderTouch() {
  view.innerHTML = `<section class="dg-card"><h2>${icon('hand')} Toques</h2>
    <p class="muted">Van a salir 12 círculos, uno cada vez, en distintos sitios y tamaños. <b>Toca cada uno como lo harías normalmente</b>, sin apuntar con cuidado. Al final verás si tus toques caen donde apuntas y si algún control no los recibe.</p>
    <div class="row wrap"><button class="sk-btn primary" id="dgTouchGo">${icon('play')} Empezar</button><button class="sk-btn ghost" data-go="device">${icon('arrow-left')} Volver</button></div></section>`;
  $('#dgTouchGo').onclick = runTouch;
}
function runTouch() {
  const stage = el('<div class="dg-stage" data-bt-surface><div class="dg-stage-hint">Toca el círculo</div><button type="button" class="dg-stage-x" aria-label="Salir">✕</button></div>'); document.body.appendChild(stage);
  const taps = []; let i = 0, target = null, down = 0;
  const vvNow = () => { const vv = window.visualViewport; return vv ? { h: Math.round(vv.height), top: Math.round(vv.offsetTop), left: Math.round(vv.offsetLeft), scale: Math.round(vv.scale * 100) / 100 } : null; };
  const place = () => { if (target) target.remove(); if (i >= SPOTS.length) return finish(); const [fx, fy, size] = SPOTS[i]; const W = stage.clientWidth, H = stage.clientHeight; const cx = Math.round(Math.min(W - size / 2 - 2, Math.max(size / 2 + 2, fx * W))), cy = Math.round(Math.min(H - size / 2 - 2, Math.max(size / 2 + 2, fy * H)));
    target = el(`<button type="button" class="dg-dot" style="left:${cx}px;top:${cy}px;width:${size}px;height:${size}px" aria-label="Diana ${i + 1}"></button>`); target._c = { cx, cy, size }; stage.appendChild(target); stage.querySelector('.dg-stage-hint').textContent = 'Toca el círculo · ' + (i + 1) + ' de ' + SPOTS.length; };
  const onDown = (e) => { down = performance.now(); stage._pt = e.pointerType || ''; };
  const onClick = (e) => { if (e.target.closest('.dg-stage-x')) { cleanup(); renderTouch(); return; } if (!target) return; const sr = stage.getBoundingClientRect(); const x = e.clientX - sr.left, y = e.clientY - sr.top; const c = target._c; const dx = Math.round(x - c.cx), dy = Math.round(y - c.cy); const dist = Math.round(Math.hypot(dx, dy));
    if (dist > 140) return;                                             /* un toque en otra parte de la pantalla no cuenta para esta diana */
    taps.push({ n: i + 1, size: c.size, at: [c.cx, c.cy], tap: [Math.round(x), Math.round(y)], dx, dy, dist, hit: e.target === target, inside: dist <= c.size / 2, edge: SPOTS[i][0] < 0.06 || SPOTS[i][0] > 0.94 || SPOTS[i][1] > 0.94, ms: down ? Math.round(performance.now() - down) : null, pointer: stage._pt, vv: vvNow(), scrollY: Math.round(scrollY) });
    i++; place(); };
  const cleanup = () => { stage.removeEventListener('click', onClick, true); stage.removeEventListener('pointerdown', onDown, true); stage.remove(); };
  const finish = () => { cleanup(); R.touch = summarize(taps); renderTouchResult(); };
  stage.addEventListener('pointerdown', onDown, true); stage.addEventListener('click', onClick, true); place();
}
function summarize(taps) {
  const n = taps.length || 1; const mean = (k) => Math.round(taps.reduce((a, t) => a + t[k], 0) / n * 10) / 10; const sd = (k, m) => Math.round(Math.sqrt(taps.reduce((a, t) => a + (t[k] - m) ** 2, 0) / n) * 10) / 10;
  const mdx = mean('dx'), mdy = mean('dy'); const missed = taps.filter((t) => !t.hit); const small = taps.filter((t) => t.size <= 24), big = taps.filter((t) => t.size >= 44);
  return { taps, mean_dx: mdx, mean_dy: mdy, sd_dx: sd('dx', mdx), sd_dy: sd('dy', mdy), missed: missed.length, missed_small: small.filter((t) => !t.hit).length, missed_big: big.filter((t) => !t.hit).length, missed_edge: taps.filter((t) => t.edge && !t.hit).length, slow: taps.filter((t) => t.ms != null && t.ms > 350).length, not_inside_but_hit: taps.filter((t) => t.hit && !t.inside).length, inside_not_hit: taps.filter((t) => t.inside && !t.hit).length };
}
function renderTouchResult() {
  const s = R.touch; const bias = Math.hypot(s.mean_dx, s.mean_dy); const dir = (Math.abs(s.mean_dy) >= Math.abs(s.mean_dx) ? (s.mean_dy > 0 ? 'por debajo' : 'por encima') : (s.mean_dx > 0 ? 'a la derecha' : 'a la izquierda'));
  const lines = [];
  lines.push(bias >= 9 ? row(false, `Tus toques caen ${Math.round(bias)} px ${dir} de donde apuntas`, `Desviación media: ${s.mean_dx} px en horizontal y ${s.mean_dy} px en vertical (en los 12 toques). Es un desfase entre lo que se dibuja y lo que recibe el toque: copia el informe y envíalo, porque esto no debería pasar.`) : bias >= 5 ? row('warn', `Tus toques se desvían un poco (${Math.round(bias)} px ${dir})`, 'Dentro de lo normal con el dedo; con dianas de 44 px no se nota.') : row(true, 'Tus toques caen donde apuntas', `Desviación media: ${s.mean_dx} px / ${s.mean_dy} px.`));
  lines.push(s.inside_not_hit ? row(false, `${s.inside_not_hit} toque(s) cayeron DENTRO del círculo y no los recibió`, 'Algo encima del control se queda con el toque. Envía el informe.') : row(true, 'Los controles reciben el toque cuando cae dentro'));
  lines.push(s.missed_big ? row('warn', `Fallaste ${s.missed_big} de las dianas grandes (44 px)`, s.missed_edge ? 'Las del borde de la pantalla son las que más fallan: algunos teléfonos reservan esa franja para sus gestos.' : '') : row(true, 'Las dianas de 44 px, todas acertadas'));
  if (s.missed_small) lines.push(row('warn', `Fallaste ${s.missed_small} de las 3 dianas pequeñas (24 px)`, 'Es lo esperable: por eso los controles de Bytgon tienen que medir al menos 44 px. La capa de toque corrige los fallos por poco.'));
  if (s.slow) lines.push(row('warn', `${s.slow} toque(s) tardaron más de un tercio de segundo`, 'Un toque largo se toma por «mantener pulsado» y selecciona texto. Puede ser el aparato cargado.'));
  view.innerHTML = `<section class="dg-card"><h2>${icon('hand')} Resultado de los toques</h2>${lines.join('')}
    <h3>Texto que parece un botón</h3><p class="muted small">Toca las dos pastillas. Si con alguna se abre una búsqueda de Google de la palabra, márcalo.</p>
    <div class="row wrap"><span class="dg-pill" data-bt-off id="dgFakeA">Pastilla sin proteger</span><span class="dg-pill" id="dgFakeB" onclick="void 0">Pastilla protegida</span></div>
    <div class="row wrap" style="margin-top:8px"><label class="sk-check"><input type="checkbox" id="dgSearchA"> La primera abrió una búsqueda</label><label class="sk-check"><input type="checkbox" id="dgSearchB"> La segunda abrió una búsqueda</label></div>
    <div class="row wrap" style="margin-top:14px"><button class="sk-btn primary" data-go="report">${icon('copy')} Ver el informe</button><button class="sk-btn" id="dgTouchAgain">${icon('refresh-cw')} Repetir</button><button class="sk-btn ghost" data-go="device">${icon('arrow-left')} Volver</button></div></section>`;
  $('#dgTouchAgain').onclick = runTouch;
  /* la pastilla «sin proteger» no cambia NADA en el mismo clic (lo hace un momento después): así se comporta un «botón» que solo es texto,
     y es cuando Chrome puede abrir «Tocar para buscar». La protegida la convierte en control la capa de toque. */
  const mk = (id, key) => { const p = $('#' + id); p.addEventListener('click', () => { R.touch[key + '_tocada'] = true; setTimeout(() => { p.classList.add('on'); setTimeout(() => p.classList.remove('on'), 400); }, 180); }); };
  mk('dgFakeA', 'sin_proteger'); mk('dgFakeB', 'protegida');
  $('#dgSearchA').onchange = (e) => { R.touch.busqueda_sin_proteger = e.target.checked; }; $('#dgSearchB').onchange = (e) => { R.touch.busqueda_protegida = e.target.checked; };
}

/* ───────────────────────── 3 · micrófono ───────────────────────── */
async function token() { try { if (window.BYTGON_LOCAL_SESSION && window.BYTGON_LOCAL_SESSION.token) return window.BYTGON_LOCAL_SESSION.token; } catch { /* sin sesión local */ } try { const u = window.firebase && firebase.auth && firebase.auth().currentUser; if (u) return await u.getIdToken(false); } catch { /* sin sesión */ } return ''; }
const MIC_HELP = { 'not-allowed': 'El navegador tiene bloqueado el micrófono para esta página: pulsa el candado de la barra de direcciones, permite el micrófono y repite.', 'audio-capture': 'No hay ningún micrófono disponible (o lo está usando otra aplicación).', network: 'El dictado del navegador no ha podido conectar con su servicio de voz. Bytgon pasará solo a su propio motor.', 'service-not-allowed': 'Este navegador no deja usar su dictado. Bytgon usará su propio motor.', 'no-speech': 'No se oyó nada: habla más cerca del micrófono.', 'language-not-supported': 'El dictado no admite ese idioma.' };
async function renderMic() {
  R.mic = {}; const out = []; const paint = (extra = '') => { view.innerHTML = `<section class="dg-card"><h2>${icon('mic')} Micrófono</h2>${out.join('')}${extra}<div class="row wrap" style="margin-top:14px"><button class="sk-btn ghost" data-go="device">${icon('arrow-left')} Volver</button><button class="sk-btn" data-go="report">${icon('copy')} Ver el informe</button></div></section>`; };
  const step = (ok, title, detail) => { out.push(row(ok, title, detail)); paint(); };
  R.mic.pagina_segura = window.isSecureContext;
  if (!window.isSecureContext) { step(false, 'La página no es segura (http)', 'El micrófono solo funciona con https. Entra por la dirección https de tu Bytgon o conéctale un dominio. Sin esto, ninguna de las pruebas siguientes puede salir bien.'); return; }
  step(true, 'Página segura (https)');
  const hasGum = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); R.mic.puede_grabar = hasGum;
  if (!hasGum) { step(false, 'Este navegador no deja grabar audio', 'Prueba con Chrome, Edge, Firefox o Safari al día.'); return; }
  let perm = ''; try { perm = (await navigator.permissions.query({ name: 'microphone' })).state; } catch { perm = 'desconocido'; } R.mic.permiso = perm;
  if (perm === 'denied') { step(false, 'El micrófono está bloqueado para esta página', MIC_HELP['not-allowed']); return; }
  step(perm === 'granted' ? true : null, perm === 'granted' ? 'Permiso de micrófono concedido' : 'El navegador te pedirá permiso ahora');
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch (e) { R.mic.error_al_abrir = e.name; step(false, 'No se ha podido abrir el micrófono', e.name === 'NotAllowedError' ? MIC_HELP['not-allowed'] : e.name === 'NotFoundError' ? MIC_HELP['audio-capture'] : esc(e.message)); return; }
  try { R.mic.dispositivo = (stream.getAudioTracks()[0] || {}).label || ''; } catch { /* sin etiqueta */ }
  step(true, 'Micrófono abierto', esc(R.mic.dispositivo || ''));
  /* nivel: 4 s de escucha */
  let peak = 0, voiced = 0, frames = 0;
  try { const AC = window.AudioContext || window.webkitAudioContext; const ctx = new AC(); const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an); const buf = new Float32Array(an.fftSize);
    paint(`<div class="dg-meter"><i id="dgLevel"></i></div><p class="muted small">Di algo durante cuatro segundos…</p>`);
    const t0 = Date.now(); await new Promise((res) => { const tick = () => { an.getFloatTimeDomainData(buf); let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]; const rms = Math.sqrt(s / buf.length); peak = Math.max(peak, rms); frames++; if (rms > 0.014) voiced++; const b = $('#dgLevel'); if (b) b.style.width = Math.min(100, Math.round(rms * 800)) + '%'; if (Date.now() - t0 < 4000) setTimeout(tick, 60); else res(); }; tick(); }); try { ctx.close(); } catch { /* ya cerrado */ } } catch { /* sin medidor */ }
  R.mic.pico = Math.round(peak * 1000) / 1000; R.mic.con_voz = frames ? Math.round(voiced / frames * 100) : 0;
  step(peak > 0.02 ? true : peak > 0.006 ? 'warn' : false, peak > 0.02 ? 'Se te oye bien' : peak > 0.006 ? 'Se te oye muy bajo' : 'No llega sonido del micrófono', `Nivel máximo ${R.mic.pico} · voz en el ${R.mic.con_voz} % del tiempo.` + (peak <= 0.006 ? ' Comprueba que el micrófono no está silenciado ni tapado, y que el sistema usa el micrófono correcto.' : ''));
  /* grabación de 4 s para el motor del propio Bytgon */
  let blob = null;
  try { const mr = new MediaRecorder(stream); const chunks = []; mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); }; paint(`<p class="muted small">Ahora di una frase corta (por ejemplo: «hola Bytgon, ¿me oyes?»)…</p><div class="dg-meter"><i style="width:100%;animation:dgbar 4s linear forwards"></i></div>`); mr.start(250); await new Promise((r) => setTimeout(r, 4000)); await new Promise((r) => { mr.onstop = r; mr.stop(); }); blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' }); } catch (e) { R.mic.grabacion = 'error: ' + e.message; }
  try { stream.getTracks().forEach((t) => t.stop()); } catch { /* ya parado */ }
  /* dictado del navegador */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition; R.mic.dictado_del_navegador = !!SR;
  if (!SR) step(null, 'Este navegador no trae dictado propio', 'No pasa nada: Bytgon usa su propio motor de voz.');
  else { paint(`<p class="muted small">Probando el dictado del navegador (5 s): di «probando uno dos tres»…</p>`);
    const res = await new Promise((resolve) => { let done = false, heard = ''; const fin = (o) => { if (done) return; done = true; try { rec.abort(); } catch { /* ya parado */ } resolve(o); }; let rec; try { rec = new SR(); } catch (e) { return resolve({ error: 'no arranca: ' + e.message }); } rec.lang = navigator.language || 'es-ES'; rec.interimResults = true; rec.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) heard = e.results[i][0].transcript; }; rec.onerror = (e) => { if (e.error !== 'aborted') fin({ error: e.error }); }; rec.onend = () => fin({ text: heard }); try { rec.start(); } catch (e) { return resolve({ error: e.message }); } setTimeout(() => fin({ text: heard }), 5200); });
    R.mic.dictado = res;
    if (res.error) step(res.error === 'no-speech' ? 'warn' : false, 'El dictado del navegador ha fallado: ' + res.error, (MIC_HELP[res.error] || 'Bytgon pasará solo a su propio motor de voz.'));
    else step(res.text ? true : 'warn', res.text ? 'El dictado del navegador funciona' : 'El dictado del navegador no ha escrito nada', res.text ? 'Ha oído: «' + esc(res.text) + '»' : 'No ha dado error, pero tampoco texto.'); }
  /* motor del propio Bytgon */
  const tk = await token(); R.mic.sesion = !!tk;
  if (!tk) { step(null, 'Entra en tu Bytgon para probar su motor de voz', 'Esta parte necesita tu sesión. Abre el panel, entra, y vuelve a esta página.'); return; }
  let eng = null; try { const r = await fetch('/api/transcribe?action=engines', { headers: { Authorization: 'Bearer ' + tk } }); eng = await r.json(); R.mic.servidor = r.status === 200 ? { build: eng.build || 'anterior a la v215', policy: eng.policy, engines: (eng.engines || []).map((e) => ({ id: e.id, ready: e.ready, why: e.why })) } : { status: r.status }; } catch (e) { R.mic.servidor = { error: e.message }; }
  if (!eng || !eng.engines) { step('warn', 'El servidor no dice qué motores de voz tiene', 'Puede que falte reiniciar Bytgon tras actualizar.'); }
  else { const ready = eng.engines.filter((e) => e.ready); step(ready.length ? true : false, ready.length ? 'Motor de voz de tu Bytgon: ' + ready.map((e) => e.label).join(' → ') : 'Tu Bytgon no tiene todavía ningún motor de voz a texto', ready.length ? 'Se usan en ese orden. ' + (eng.policy === 'free' ? 'Norma de gasto: solo gratis.' : '') : 'Conecta el Bytgon Router (o una key de Groq u OpenAI) en Proveedores, o instala el motor local desde el Video Studio → Subtítulos.'); }
  if (blob && blob.size > 1200 && eng && (eng.engines || []).some((e) => e.ready)) {
    paint(`<p class="muted small">Pasando a texto lo que has grabado con el motor de tu Bytgon…</p>`);
    try { const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); }); const t0 = Date.now(); const r = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk }, body: JSON.stringify({ audio_base64: b64, mime: blob.type, lang: navigator.language || '' }) }); const j = await r.json().catch(() => ({}));
      R.mic.transcripcion = { status: r.status, ok: !!j.ok, engine: j.engine, model: j.model, ms: Date.now() - t0, texto: j.text, code: j.code, error: j.error };
      if (j.ok) step(j.text ? true : 'warn', j.text ? 'El motor de tu Bytgon te ha entendido' : 'El motor de tu Bytgon no ha oído palabras', j.text ? `«${esc(j.text)}» · por ${esc(j.engine || '')}${j.model ? ' (' + esc(j.model) + ')' : ''} en ${R.mic.transcripcion.ms} ms` : 'La grabación llegó, pero no se distinguían palabras.');
      else step(false, 'El motor de voz de tu Bytgon ha fallado', esc(j.error || ('HTTP ' + r.status))); } catch (e) { step(false, 'No se ha podido llegar al servidor', esc(e.message)); }
  }
  paint();
}

/* ───────────────────────── informe ───────────────────────── */
function reportText() {
  const d = R.device, t = R.touch, m = R.mic; const L = [];
  L.push('DIAGNÓSTICO DE BYTGON · ' + R.at, '', '[Aparato]'); for (const k of Object.keys(d)) L.push('  ' + k + ': ' + (typeof d[k] === 'object' ? JSON.stringify(d[k]) : d[k]));
  if (t) { L.push('', '[Toques]', `  desviación media: dx ${t.mean_dx} px · dy ${t.mean_dy} px (dispersión ${t.sd_dx} / ${t.sd_dy})`, `  fallados: ${t.missed} de ${t.taps.length} (grandes ${t.missed_big}, pequeños ${t.missed_small}, en el borde ${t.missed_edge})`, `  dentro del círculo y no recibidos: ${t.inside_not_hit} · toques lentos: ${t.slow}`, `  «tocar para buscar»: sin proteger=${t.busqueda_sin_proteger ? 'SÍ' : 'no'} · protegida=${t.busqueda_protegida ? 'SÍ' : 'no'}`); for (const x of t.taps) L.push(`  #${x.n} ${x.size}px diana(${x.at}) toque(${x.tap}) d=(${x.dx},${x.dy}) ${x.hit ? 'recibido' : 'NO recibido'} ${x.ms}ms ${x.pointer} vv=${JSON.stringify(x.vv)}`); }
  if (m && Object.keys(m).length) { L.push('', '[Micrófono]'); for (const k of Object.keys(m)) L.push('  ' + k + ': ' + (typeof m[k] === 'object' ? JSON.stringify(m[k]) : m[k])); }
  return L.join('\n');
}
function renderReport() {
  const txt = reportText();
  view.innerHTML = `<section class="dg-card"><h2>${icon('copy')} Informe</h2><p class="muted">Esto es todo lo que se ha medido. No se ha enviado a ningún sitio: cópialo o compártelo tú con quien te esté ayudando.</p><textarea class="sk-in mono" id="dgReport" readonly rows="14">${esc(txt)}</textarea>
    <div class="row wrap" style="margin-top:12px"><button class="sk-btn primary" id="dgCopy">${icon('copy')} Copiar</button>${navigator.share ? `<button class="sk-btn" id="dgShare">${icon('share-2')} Compartir</button>` : ''}<button class="sk-btn ghost" data-go="device">${icon('arrow-left')} Volver</button></div></section>`;
  $('#dgCopy').onclick = async () => { toast((await copyText(txt)) ? 'Informe copiado' : 'No se ha podido copiar: selecciónalo a mano', { kind: 'ok' }); };
  if ($('#dgShare')) $('#dgShare').onclick = () => navigator.share({ title: 'Diagnóstico de Bytgon', text: txt }).catch(() => {});
}

/* ───────────────────────── navegación ───────────────────────── */
const GO = { device: renderDevice, touch: renderTouch, mic: renderMic, report: renderReport };
document.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b && GO[b.dataset.go]) { e.preventDefault(); GO[b.dataset.go](); scrollTo(0, 0); } });
const first = (/[?&#]ver=(touch|mic|report)/.exec(location.href) || [])[1];
(GO[first] || renderDevice)();
window.BytgonDiag = { report: () => R, text: reportText };

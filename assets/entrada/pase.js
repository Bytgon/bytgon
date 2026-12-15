// assets/entrada/pase.js — v222 · PASE DE CASA: la puerta de todos los días.
//   · sin dueño        → «Crea tu acceso» (con el pase de instalación si el instalador lo dejó)
//   · con dueño, fuera → entrar con Google, con un código al correo o con contraseña; o emparejar este aparato (#par=<código>)
//   · dentro           → quién puede entrar: otro aparato (QR), dispositivos, correos, seguridad, actividad; y (v272) por qué
//                        direcciones atiende este Bytgon
// Conserva lo que ya usaban el panel y los enlaces antiguos: ?next= (solo rutas de la casa), los avisos de vuelta de Google
// (?google=…), el pase traído de otro subdominio (#tok=…), y las marcas localStorage.bytgon_device / bytgon_owner.
import { icon, esc, toast, confirm, prompt } from '/assets/studio-kit/kit.js?v=2550';
import { $, $$, QS, NEXT, safeNext, call, ownerApi, errText, saveDevice, clearDevice, googleButton, googleDown, pwField, wireEyes, setMsg, agoEs, topbar, mountClaim } from '/assets/entrada/core.js?v=255';
import { mountPair } from '/assets/entrada/pair.js?v=255';

const root = $('#enMain');
topbar($('#enTop'));
let ST = {};          /* /api/owner?action=status */
let PAIR = '';        /* código de emparejar traído en el fragmento */
let pairUi = null;
const HOST = location.host;
const goNext = (to) => { location.replace(safeNext(to) || NEXT || '/admin.html'); };

/* ─── lo que viene en la dirección ─── */
try { const h = location.hash || ''; const mt = h.match(/tok=([\w.-]+)/); if (mt) localStorage.setItem('bytgon_device', mt[1]); const mp = h.match(/par=([A-Za-z0-9_-]{24,64})/); if (mp) PAIR = mp[1]; if (mt || mp) history.replaceState(null, '', location.pathname + location.search); } catch { /* sin fragmento */ }
const WHY = { expired: 'la sesión de Google caducó', nonce: 'la sesión no coincide: abre el enlace en la misma pestaña y vuelve a intentarlo', aud: 'la respuesta no era para este dominio', 'bad-signature': 'firma no válida', 'unknown-kid': 'clave de firma desconocida', 'unverified-email': 'el correo de Google no está verificado', 'no-token': 'Google no devolvió ninguna respuesta', network: 'no se pudo contactar con Bytgon Cloud', iss: 'emisor desconocido', malformed: 'respuesta mal formada', alg: 'algoritmo no admitido', 'needs-pass': 'para crear el acceso hace falta el enlace que te dio el instalador' };
/** El aviso con el que se vuelve aquí (de Google o de un enlace de emparejar), ya como tarjeta. Limpia la dirección. */
const BACK = (() => {
  let out = '';
  try {
    const g = QS.get('google') || '', par = QS.get('par') || '';
    if (g === 'unavailable') out = note('warn', 'Entrar con Google no está disponible ahora mismo', 'Entra con tu correo.');
    else if (g === 'denied') out = note('warn', 'Esa cuenta de Google no es de aquí', `${QS.get('email') ? '<b>' + esc(QS.get('email')) + '</b> no' : 'No'} está entre los correos del dueño de este Bytgon. Entra con tu correo de dueño y, si quieres usarla, añádela en «Correos de dueño».`);
    else if (g === 'needs-pass') out = note('warn', 'Falta el pase de instalación', 'Para crear el acceso de este Bytgon con Google, abre antes el enlace que te dio el instalador.');
    else if (g === 'error') out = note('warn', 'No se ha completado el acceso con Google', esc(WHY[QS.get('reason') || ''] || QS.get('reason') || 'error') + '. Vuelve a intentarlo o entra con tu correo.');
    if (par === 'caducado') out = note('warn', 'Ese código ya no vale', 'Ha caducado o ya se usó. Pide otro en el aparato donde ya tienes tu Bytgon abierto.');
    if (g || par || QS.get('emparejado')) { const q = new URLSearchParams(location.search); for (const k of ['google', 'reason', 'email', 'par', 'emparejado']) q.delete(k); const rest = q.toString(); history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '')); }
  } catch { /* sin aviso */ }
  return out;
})();
function note(kind, title, html) { return `<div class="en-note ${kind}" role="status">${icon(kind === 'ok' ? 'circle-check' : kind === 'warn' ? 'triangle-alert' : 'info')}<div class="grow"><b>${esc(title)}</b>${html}</div></div>`; }
const hero = (state, title, sub) => `<section class="en-hero">${state || ''}<h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</section>`;
const stateOk = (t) => `<span class="en-state ok">${icon('circle-check')} ${esc(t)}</span>`;

/* ═════════════════ arranque ═════════════════ */
boot();
async function boot() {
  root.innerHTML = `<div class="en-load"><span class="sk-spin"></span> Comprobando tu pase…</div>`;
  const r = await ownerApi('status'); ST = r.j || {};
  if (r.st === 0 || (r.st >= 500 && !ST.enabled)) return viewDown(r);
  if (ST.enabled === false) return viewOff();
  if (ST.is_owner) { const s = await ownerApi('session'); if (s.j && s.j.ok) { saveDevice({}); if (PAIR) { PAIR = ''; toast('Este aparato ya tenía tu pase.', { kind: 'ok' }); } if (NEXT) return goNext(NEXT); return viewOwner(); } }
  if (PAIR) return viewPair();
  if (!ST.claimed || ST.claim_open) return viewClaim();
  return viewLogin();
}
function viewDown(r) {
  root.innerHTML = hero('', 'No se puede hablar con tu Bytgon', esc((r.j && r.j.error) || 'El servidor no contesta.')) + `<section class="en-card"><p>Si acabas de reiniciarlo, espera unos segundos.</p><div class="en-acts"><button class="sk-btn primary" type="button" id="enRetry">${icon('refresh-cw')} Reintentar</button></div></section>`;
  $('#enRetry').onclick = boot;
}
function viewOff() {
  root.innerHTML = hero('', 'Aquí no se entra con el pase', 'Este despliegue usa otro tipo de acceso.') + `<section class="en-card"><p>${esc(ST.hint || ST.reason || 'El pase de casa no está activo en este servidor.')}</p><div class="en-acts"><a class="sk-btn primary" href="/admin.html?chat=1">Ir al panel</a></div></section>`;
}

/* ═════════════════ emparejar ESTE aparato (se abrió un enlace #par=…) ═════════════════ */
function viewPair(msg = '') {
  root.innerHTML = hero('', 'Abrir tu Bytgon en este aparato', `Vas a entrar en <b>${esc(HOST)}</b> con el código que acabas de pedir desde otro aparato. Este quedará con su propio pase.`)
    + `<section class="en-card"><div class="en-acts"><button class="sk-btn primary big wide" type="button" id="enPairGo">${icon('arrow-right')} Entrar en mi Bytgon</button></div><div class="en-msg${msg ? ' bad' : ''}" id="enPairMsg" role="status">${msg}</div>
      <p class="en-dim en-sm" style="margin-top:12px">¿No has pedido tú este código? Cierra esta página: sin pulsar el botón no pasa nada.</p>
      <div class="en-acts"><button class="sk-btn sm" type="button" id="enPairNo">Entrar de otra forma</button></div></section>`;
  const other = () => { PAIR = ''; if (!ST.claimed || ST.claim_open) viewClaim(); else viewLogin(); };
  $('#enPairNo').onclick = other;
  $('#enPairGo').onclick = async () => {
    const b = $('#enPairGo'); b.disabled = true; setMsg($('#enPairMsg'), 'Entrando…');
    const r = await call('/api/entrar', { action: 'pair-redeem', code: PAIR });
    if (r.j && r.j.ok) { PAIR = ''; saveDevice(r.j); setMsg($('#enPairMsg'), 'Hecho. Abriendo tu Bytgon…', 'ok'); return goNext(r.j.next || '/admin.html'); }
    b.disabled = false;
    if (r.st === 410 || r.st === 403 || r.st === 404) { PAIR = ''; other(); root.insertAdjacentHTML('afterbegin', note('warn', r.st === 403 ? 'Esta casa solo admite entrar con Google' : 'Ese código ya no vale', r.st === 403 ? 'Entra con la cuenta de Google del dueño.' : 'Ha caducado (duran 3 minutos) o ya se usó. Pide otro en el aparato donde ya tienes tu Bytgon abierto: Pase → «Emparejar otro aparato».')); return; }
    setMsg($('#enPairMsg'), esc(errText(r.j, 'No se ha podido entrar.')), 'bad');
  };
}

/* ═════════════════ sin dueño: crea tu acceso ═════════════════ */
function viewClaim() {
  root.innerHTML = BACK + hero('', 'Este Bytgon aún no tiene dueño', 'Crea tu acceso: es solo la primera vez.') + `<section class="en-card" id="enClaim"></section>`;
  mountClaim($('#enClaim'), { st: ST, next: NEXT || '/admin.html', label: 'Primer acceso', onDone: () => setTimeout(() => goNext(NEXT || '/admin.html'), 500) });
}

/* ═════════════════ con dueño, desde fuera: entrar ═════════════════ */
function viewLogin() {
  const mailOk = !!ST.mailer; const gOnly = !!(ST.security && ST.security.google_only);
  const g = googleButton(ST, NEXT || '/admin.html');
  if (gOnly) {
    root.innerHTML = BACK + hero('', 'Entra con Google', `El dueño de <b>${esc(HOST)}</b> ha cerrado la entrada por código y por contraseña: solo entra quien inicie sesión con su cuenta de Google.`)
      + `<section class="en-card">${g ? `<div class="en-acts">${g}</div>` : note('warn', 'Google no está disponible ahora mismo', 'Vuelve a intentarlo en unos minutos, o entra desde un aparato que ya tenga el pase.')}</section>`;
    return;
  }
  root.innerHTML = BACK + hero('', 'Entra en tu Bytgon', `Estás en <b>${esc(HOST)}</b>.`)
    + `<section class="en-card">
      ${g ? `<div class="en-acts">${g}</div><div class="en-or">o con tu correo de dueño</div>` : ''}
      <div class="en-seg" role="tablist" aria-label="Cómo entrar"><button type="button" role="tab" id="enTabCode" aria-selected="true" aria-controls="enPaneCode">${icon('mail')} Código<span class="en-wide-only">&nbsp;al correo</span></button><button type="button" role="tab" id="enTabPw" aria-selected="false" aria-controls="enPanePw">${icon('key-round')} Contraseña</button></div>
      <div id="enPaneCode" role="tabpanel" aria-labelledby="enTabCode">
        ${mailOk ? '<p class="en-dim en-sm" style="margin-top:12px">Te mandamos un código de 6 dígitos. Caduca en 10 minutos.</p>' : note('warn', 'Este servidor no puede enviar códigos', 'No tiene correo configurado. Entra con tu contraseña o empareja este aparato desde otro que ya esté dentro.')}
        <label class="en-lab" for="enEm">Tu correo</label>
        <div class="en-row" style="margin-top:0"><input class="en-in" id="enEm" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="tu@correo.com"><button class="sk-btn primary" type="button" id="enCodeAsk" ${mailOk ? '' : 'disabled'}>Enviarme un código</button></div>
        <div id="enCodeRow" hidden><label class="en-lab" for="enCode">El código que te ha llegado</label><div class="en-row" style="margin-top:0"><input class="en-in code" id="enCode" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="000000" autocomplete="one-time-code" aria-label="Código de 6 dígitos"><button class="sk-btn primary" type="button" id="enCodeGo">Entrar</button></div></div>
        <div class="en-msg" id="enCodeMsg" role="status"></div>
      </div>
      <div id="enPanePw" role="tabpanel" aria-labelledby="enTabPw" hidden>
        <label class="en-lab" for="enEm2">Tu correo</label><input class="en-in" id="enEm2" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="tu@correo.com">
        <label class="en-lab" for="enPw">Contraseña</label>${pwField('enPw', { placeholder: 'tu contraseña' })}
        <div class="en-acts"><button class="sk-btn primary wide" type="button" id="enPwGo">Entrar</button></div>
        <div class="en-msg" id="enPwMsg" role="status"></div>
      </div>
      <details class="en-more" id="enShortBox"><summary>Tengo un código de otro aparato</summary><p class="en-dim en-sm">En un aparato donde ya tengas tu Bytgon abierto: <b>Pase de casa</b> → «Emparejar otro aparato». Sale un código QR (apúntale con la cámara de este y entras sin escribir nada) y, debajo, un código corto para escribirlo aquí:</p>
        <div class="en-row"><input class="en-in" id="enShort" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="11" placeholder="ABCD-EFGH" aria-label="Código de emparejar" style="letter-spacing:.12em;font-weight:700;text-transform:uppercase"><button class="sk-btn primary" type="button" id="enShortGo">Entrar con el código</button></div>
        <div class="en-msg" id="enShortMsg" role="status"></div></details>
    </section>`;
  wireEyes(root);
  const tabs = (code) => { $('#enPaneCode').hidden = !code; $('#enPanePw').hidden = code; $('#enTabCode').setAttribute('aria-selected', String(code)); $('#enTabPw').setAttribute('aria-selected', String(!code)); };
  $('#enTabCode').onclick = () => { if (!$('#enEm').value) $('#enEm').value = $('#enEm2').value; tabs(true); };
  $('#enTabPw').onclick = () => { if (!$('#enEm2').value) $('#enEm2').value = $('#enEm').value; tabs(false); };
  if (!mailOk) tabs(false);
  const hint = (j) => (j && j.hint ? `<br><span class="en-dim" style="font-weight:400">${esc(j.hint)}</span>` : '');
  /* cuenta atrás en un botón (reenviar el código, o el freno a la contraseña) */
  const cool = (btn, secs, label) => { const base = label || btn.textContent; let left = Math.max(1, Math.round(secs)); btn.disabled = true; const paint = () => { btn.textContent = base + ' (' + (left >= 90 ? Math.ceil(left / 60) + ' min' : left + ' s') + ')'; }; paint(); const iv = setInterval(() => { left--; if (left <= 0 || !btn.isConnected) { clearInterval(iv); btn.disabled = false; btn.textContent = base; } else paint(); }, 1000); };
  /* código corto de emparejar, escrito a mano (lo ha creado el dueño en otro aparato) */
  const sgo = $('#enShortGo'), smsg = $('#enShortMsg');
  const shortGo = async () => { if (sgo.disabled) return; const v = $('#enShort').value.toUpperCase().replace(/[\s-]/g, ''); if (v.length !== 8) { $('#enShort').focus(); return setMsg(smsg, 'El código tiene 8 letras y cifras.', 'bad'); }
    sgo.disabled = true; setMsg(smsg, 'Entrando…'); const r = await call('/api/entrar', { action: 'pair-redeem', code: v }); sgo.disabled = false;
    if (r.j && r.j.ok) { saveDevice(r.j); setMsg(smsg, 'Dentro. Abriendo tu Bytgon…', 'ok'); return goNext(NEXT || r.j.next || '/admin.html'); }
    setMsg(smsg, r.st === 429 ? esc(errText(r.j)) : r.st === 403 ? 'Esta casa solo admite entrar con Google.' : 'Ese código no vale: está mal escrito, ha caducado (duran 3 minutos) o ya se usó. Pide otro en el aparato donde tienes tu Bytgon abierto.', r.st === 429 ? 'warn' : 'bad'); $('#enShort').select(); };
  sgo.onclick = shortGo; $('#enShort').onkeydown = (e) => { if (e.key === 'Enter') shortGo(); };
  $('#enShort').oninput = () => { const el = $('#enShort'); const raw = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); const v = raw.length > 4 ? raw.slice(0, 4) + '-' + raw.slice(4) : raw; if (v !== el.value) el.value = v; };
  /* código */
  const ask = $('#enCodeAsk'), cmsg = $('#enCodeMsg');
  ask.onclick = async () => {
    const em = $('#enEm').value.trim(); if (!/^\S+@\S+\.\S+$/.test(em)) { $('#enEm').focus(); return setMsg(cmsg, 'Escribe tu correo de dueño.', 'bad'); }
    ask.disabled = true; setMsg(cmsg, 'Enviando…');
    const r = await ownerApi('code-request', { email: em }); ask.disabled = false;
    if (r.j && r.j.ok) { $('#enCodeRow').hidden = false; setMsg(cmsg, 'Si ese correo es de aquí, te acaba de llegar un código. Mira la bandeja de entrada (y la de no deseado).', 'ok'); ask.textContent = 'Enviar otro'; cool(ask, 60, 'Enviar otro');   /* el servidor deja pedir otro al minuto */ try { $('#enCode').focus(); } catch { /* sin foco */ } }
    else setMsg(cmsg, esc((r.j && r.j.error) || 'No se ha podido enviar.') + hint(r.j), r.st === 429 ? 'warn' : 'bad');
  };
  $('#enEm').onkeydown = (e) => { if (e.key === 'Enter' && !ask.disabled) ask.click(); };
  let entering = false;
  const codeGo = async () => {
    if (entering) return; const code = $('#enCode').value.replace(/\D/g, ''); if (code.length !== 6) return setMsg(cmsg, 'El código tiene 6 dígitos.', 'bad');
    entering = true; $('#enCodeGo').disabled = true; setMsg(cmsg, 'Entrando…');
    const r = await ownerApi('code-login', { email: $('#enEm').value.trim(), code, label: deviceWord() }); entering = false; $('#enCodeGo').disabled = false;
    if (r.j && r.j.ok) { saveDevice(r.j); setMsg(cmsg, 'Dentro. Abriendo tu Bytgon…', 'ok'); return goNext(NEXT || '/admin.html'); }
    setMsg(cmsg, esc(errText(r.j, 'Ese código no vale.')), 'bad'); $('#enCode').select();
  };
  $('#enCodeGo').onclick = codeGo;
  $('#enCode').oninput = () => { const v = $('#enCode').value.replace(/\D/g, '').slice(0, 6); if (v !== $('#enCode').value) $('#enCode').value = v; if (v.length === 6) codeGo(); };
  $('#enCode').onkeydown = (e) => { if (e.key === 'Enter') codeGo(); };
  /* contraseña */
  const pmsg = $('#enPwMsg'), pgo = $('#enPwGo');
  const pwGo = async () => {
    if (pgo.disabled) return; const em = $('#enEm2').value.trim(), pw = $('#enPw').value;
    if (!/^\S+@\S+\.\S+$/.test(em)) { $('#enEm2').focus(); return setMsg(pmsg, 'Escribe tu correo de dueño.', 'bad'); }
    if (!pw) { $('#enPw').focus(); return setMsg(pmsg, 'Escribe tu contraseña.', 'bad'); }
    pgo.disabled = true; setMsg(pmsg, 'Entrando…');
    const r = await ownerApi('email-login', { email: em, password: pw, label: deviceWord() }); pgo.disabled = false;
    if (r.j && r.j.ok) { saveDevice(r.j); setMsg(pmsg, 'Dentro. Abriendo tu Bytgon…', 'ok'); return goNext(NEXT || '/admin.html'); }
    if (r.st === 429 && r.j && r.j.retry_after_s) { setMsg(pmsg, 'Demasiados intentos seguidos. Por seguridad, hay que esperar un poco antes de volver a probar.' + (mailOk ? ' También puedes entrar con un código al correo.' : ''), 'warn'); return cool(pgo, r.j.retry_after_s, 'Entrar'); }
    setMsg(pmsg, esc((r.j && r.j.no_password) ? 'Ese correo aún no tiene contraseña.' : errText(r.j, 'No se ha podido entrar.')), 'bad');
    if (r.j && r.j.no_password && mailOk) { pmsg.insertAdjacentHTML('beforeend', ` <button class="sk-btn sm" type="button" id="enToCode">Pedir un código</button>`); $('#enToCode').onclick = () => { $('#enEm').value = em; tabs(true); ask.click(); }; }
  };
  pgo.onclick = pwGo; $('#enPw').onkeydown = $('#enEm2').onkeydown = (e) => { if (e.key === 'Enter') pwGo(); };
}
function deviceWord() { return uaName(navigator.userAgent) || 'Este aparato'; }
function uaName(ua) { const u = String(ua || ''); const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : ''; const br = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : ''; return [os, br].filter(Boolean).join(' · '); }

/* ═════════════════ dentro: quién puede entrar ═════════════════ */
const EVK = { claim: 'acceso creado', password: 'entrada con contraseña', 'code-request': 'código pedido', code: 'entrada con código', google: 'entrada con Google', session: 'uso del pase', security: 'seguridad', revoke: 'acceso quitado', logout: 'pase cerrado', pair: 'aparato emparejado' };
const BY = (v) => { const s = String(v || ''); if (s === 'claim') return 'creó el acceso'; if (s.startsWith('email:')) return 'entró con ' + s.slice(6); if (s.startsWith('code:')) return 'entró con un código a ' + s.slice(5); if (s.startsWith('google:')) return 'entró con Google'; if (s.startsWith('emparejado')) return 'emparejado desde otro aparato'; return ''; };
const dayEs = (iso) => { try { return new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };
const uniq = (a) => a.filter((x, i) => x && a.indexOf(x) === i);
const sum = () => ST.summary || { emails: [], devices: [], ips: [], events: [], security: {} };
let actsAll = false;
function viewOwner() {
  const local = ST.via === 'local';   /* se entra desde el propio equipo: no hay pase que cerrar */
  root.innerHTML = BACK + hero(stateOk(local ? 'Estás en el propio equipo' : 'Pase activo en este aparato'), 'Tu Bytgon está abierto aquí', (local ? 'Desde el equipo donde está instalado se entra sin pase. ' : 'El panel y todos los laboratorios entran directos. ') + 'Desde esta página decides quién más puede entrar.')
    + `<div class="en-acts" style="margin:-4px 2px 4px"><a class="sk-btn primary big" href="/admin.html" id="enOpen">${icon('arrow-right')} Abrir Bytgon</a></div>
    <section class="en-card" id="enCardPair"><h2>${icon('qr-code')} Otro aparato</h2><div id="enPair"></div></section>
    <section class="en-card" id="enCardDev"><h2>${icon('smartphone')} Dispositivos con pase</h2><div id="enDevs"></div></section>
    <section class="en-card" id="enCardMail"><h2>${icon('mail')} Correos de dueño</h2><div id="enMails"></div></section>
    <section class="en-card" id="enCardSec"><h2>${icon('shield')} Seguridad</h2><div id="enSec"></div></section>
    <section class="en-card" id="enCardAct"><h2>${icon('activity')} Actividad</h2><div id="enActs"></div></section>
    <section class="en-card" id="enCardDir"><h2>${icon('globe')} Direcciones</h2><div id="enDirs"></div></section>
    <section class="en-card" id="enCardMore"><h2>${icon('settings')} Más</h2><div class="en-acts" style="margin-top:0"><a class="sk-btn" href="/setup.html">${icon('settings')} Instalador</a><button class="sk-btn" type="button" data-act="update">${icon('refresh-cw')} Buscar actualizaciones</button><a class="sk-btn" href="/diagnostico.html">${icon('activity')} Diagnóstico</a></div><div class="en-msg" id="enUpdMsg" role="status"></div>
      ${local ? '' : `<div class="en-acts"><button class="sk-btn danger" type="button" data-act="logout">${icon('lock')} Cerrar el pase en este aparato</button></div><p class="en-dim en-sm" style="margin-top:8px">Cerrarlo retira el pase de este aparato: para volver a entrar habrá que usar el correo, Google u otro aparato.</p>`}</section>`;
  if (pairUi) pairUi.stop();
  if (sum().security && sum().security.google_only) $('#enPair').innerHTML = `<p class="en-dim">Con «solo Google» activado no se emparejan aparatos: cada uno entra con «Continuar con Google».</p>`;
  else pairUi = mountPair($('#enPair'), { onPaired: () => refresh() });
  paintDevs(); paintMails(); paintSec(); paintActs(); loadDirs();
}
async function refresh() { const r = await ownerApi('status'); if (r.j && r.j.summary) { ST = r.j; paintDevs(); paintMails(); paintSec(); paintActs(); } else if (r.j && r.j.enabled && !r.j.is_owner) location.reload(); }
function take(r) { if (r.j && r.j.summary) { ST.summary = r.j.summary; if (r.j.security) ST.security = r.j.security; if (r.j.mail) ST.mail = r.j.mail; paintDevs(); paintMails(); paintSec(); paintActs(); return true; } return false; }

function paintDevs() {
  const s = sum(); const el = $('#enDevs'); if (!el) return;
  const row = (d) => { const what = uaName(d.ua); const bits = [d.current ? 'en uso ahora' + (d.lastIp ? ' desde ' + d.lastIp : '') : d.lastSeenAt ? 'último uso ' + agoEs(d.lastSeenAt) + (d.lastIp ? ' desde ' + d.lastIp : '') : 'sin usar todavía', what && what !== d.label ? what : '', BY(d.addedBy), d.addedAt ? 'desde el ' + dayEs(d.addedAt) : ''].filter(Boolean);
    return `<div class="en-item" data-dev="${esc(d.id)}"><div class="grow"><b>${esc(d.label || 'Dispositivo')}</b>${d.current ? ' <span class="en-pill ok">este aparato</span>' : ''}<span class="sub">${esc(bits.join(' · '))}</span></div>
      <button class="sk-btn" type="button" data-act="dev-rename" data-id="${esc(d.id)}" aria-label="Cambiar el nombre de ${esc(d.label || 'este dispositivo')}">${icon('pencil')} Nombre</button>
      <button class="sk-btn danger" type="button" data-act="dev-rm" data-id="${esc(d.id)}">${d.current ? 'Cerrar' : 'Quitar'}</button></div>`; };
  const devs = (s.devices || []).slice().sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || (Date.parse(b.lastSeenAt || b.addedAt || 0) || 0) - (Date.parse(a.lastSeenAt || a.addedAt || 0) || 0));
  el.innerHTML = (devs.length ? `<div class="en-list">${devs.map(row).join('')}</div>` : `<p class="en-dim">Ningún aparato tiene pase guardado: estás entrando desde el propio equipo.</p>`)
    + ((s.ips || []).length ? `<p class="en-lab">Conexiones que entran sin pase</p><div class="en-list">${s.ips.map((i) => `<div class="en-item"><div class="grow"><b>${esc(i.value)}</b>${i.label ? `<span class="sub">${esc(i.label)}</span>` : ''}</div><button class="sk-btn danger" type="button" data-act="ip-rm" data-v="${esc(i.value)}">Quitar</button></div>`).join('')}</div>` : '')
    + `<div class="en-msg" id="enDevMsg" role="status"></div>`;
}
function paintMails() {
  const s = sum(); const mail = ST.mail || {}; const el = $('#enMails'); if (!el) return;
  const row = (e) => `<div class="en-item"><div class="grow"><b>${esc(e.email)}</b> ${e.hasPassword ? '<span class="en-pill ok">con contraseña</span>' : '<span class="en-pill warn">sin contraseña</span>'}${e.google ? ' <span class="en-pill ok">Google</span>' : ''}</div>
    <button class="sk-btn" type="button" data-act="em-pw" data-v="${esc(e.email)}">${e.hasPassword ? 'Cambiar contraseña' : 'Poner contraseña'}</button><button class="sk-btn" type="button" data-act="em-test" data-v="${esc(e.email)}">${icon('send')} Probar</button><button class="sk-btn danger" type="button" data-act="em-rm" data-v="${esc(e.email)}">Quitar</button></div>`;
  const keep = { em: ($('#enNewEm') || {}).value || '', pw: ($('#enNewPw') || {}).value || '' };
  el.innerHTML = `<p class="en-dim en-sm" style="margin-bottom:10px">Con un correo aquí entras desde cualquier aparato: te llega un código de 6 dígitos, o usas su contraseña.</p>`
    + ((s.emails || []).length ? `<div class="en-list">${s.emails.map(row).join('')}</div>` : note('warn', 'Todavía no hay ningún correo', 'Añade el tuyo: si pierdes este aparato, es tu forma de volver a entrar.'))
    + `<label class="en-lab" for="enNewEm">Añadir un correo</label><div class="en-row" style="margin-top:0"><input class="en-in" id="enNewEm" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="tu@correo.com">${pwField('enNewPw', { placeholder: 'contraseña (opcional, 6+)', autocomplete: 'new-password' })}<button class="sk-btn primary" type="button" data-act="em-add">${icon('plus')} Añadir</button></div>
    <div class="en-msg" id="enMailMsg" role="status"></div>
    <p class="en-dim en-sm" style="margin-top:6px">${mail.ready ? `Los códigos salen por tu propio correo${mail.from ? ' (<span class="sel-ok">' + esc(mail.from) + '</span>)' : ''}.` : (mail.relay ? 'Los códigos salen por Bytgon Cloud, sin configurar nada.' : `<b>Este servidor no puede enviar códigos</b>: no tiene correo. Pon contraseña a tu correo, o configúralo en el <a href="/setup.html#avanzado">Instalador</a>.`)}</p>`;
  if (keep.em) $('#enNewEm').value = keep.em; if (keep.pw) $('#enNewPw').value = keep.pw;
  wireEyes(el);
  $('#enNewEm').onkeydown = $('#enNewPw').onkeydown = (e) => { if (e.key === 'Enter') act('em-add', {}); };
}
function paintSec() {
  const s = sum(); const el = $('#enSec'); if (!el) return; const on = !!(s.security && s.security.google_only); const gm = (s.emails || []).filter((e) => e.google);
  const list = gm.map((e) => `<b>${esc(e.email)}</b>`).join(', ');
  el.innerHTML = on
    ? `${note('ok', 'Solo se entra con Google', `Únicamente ${gm.length === 1 ? 'la cuenta' : 'las cuentas'} ${list || '—'}. El código al correo y la contraseña están cerrados.`)}<div class="en-acts"><button class="sk-btn" type="button" data-act="sec-off">Volver a permitir código y contraseña</button></div>`
    : `<p>Hoy se puede entrar con un código al correo, con contraseña o con Google. Si prefieres que tu cuenta de Google —con su verificación en dos pasos y sus avisos— sea la <b>única</b> llave, puedes cerrar las otras dos puertas.</p>
       ${gm.length ? `<label class="en-check"><input type="checkbox" id="enKeep"> <span>Mantener los pases de los aparatos que ya están dentro <span class="en-dim">(si no, se cierran todos, este incluido, y cada uno vuelve a entrar con Google)</span></span></label>
       <div class="en-acts"><button class="sk-btn" type="button" data-act="sec-on">${icon('shield-check')} Proteger solo con Google</button></div>` : `<p class="en-dim en-sm" style="margin-top:8px">Para poder activarlo, entra antes una vez con Google (cierra el pase y usa «Continuar con Google» con tu correo de dueño).</p>`}`
  + `<div class="en-msg" id="enSecMsg" role="status"></div>`;
}
function paintActs() {
  const s = sum(); const el = $('#enActs'); if (!el) return; const evs = (s.events || []).slice(0, 60); const shown = actsAll ? evs : evs.slice(0, 6);
  el.innerHTML = `<p class="en-dim en-sm" style="margin-bottom:10px">Quién ha intentado entrar, cómo y si pudo. Si ves algo que no reconoces, quita ese acceso arriba.</p>`
    + (evs.length ? `<div class="en-list">${shown.map((e) => `<div class="en-item"><div class="grow">${e.ok ? '<span class="en-pill ok">bien</span>' : '<span class="en-pill bad">fallo</span>'} <b>${esc(EVK[e.kind] || e.kind)}</b>${e.email ? ` <span class="en-dim">· ${esc(e.email)}</span>` : ''}<span class="sub">${esc(uniq([agoEs(e.at), e.detail, e.ip, uaName(e.ua)]).join(' · '))}</span></div></div>`).join('')}</div>${evs.length > shown.length ? `<div class="en-acts"><button class="sk-btn sm" type="button" data-act="acts-all">Ver los ${evs.length} últimos</button></div>` : ''}` : `<p class="en-dim">Sin movimientos todavía.</p>`);
}

/* v272 · DIRECCIONES: por qué nombres atiende este Bytgon (lib/dr-hosts.js · /api/direcciones) */
let DIR = null;
const dayLoc = (iso) => { try { return new Date(iso).toLocaleDateString((window.BytgonI18n && window.BytgonI18n.lang === 'en') ? 'en-GB' : 'es-ES', { day: 'numeric', month: 'long' }); } catch { return ''; } };
async function loadDirs() { paintDirs(); const r = await call('/api/direcciones'); DIR = (r.j && r.j.ok) ? r.j : { ok: false, st: r.st, error: (r.j && r.j.error) || '' }; paintDirs(); }
function paintDirs() {
  const el = $('#enDirs'); if (!el) return; const d = DIR;
  if (!d) { el.innerHTML = `<p class="en-dim">Comprobando…</p>`; return; }
  if (!d.ok) { el.innerHTML = `<p class="en-dim">${d.st === 404 ? 'Este apartado llega al reiniciar Bytgon.' : esc(d.error || 'No se ha podido leer.')}</p>`; return; }
  const keep = ($('#enNewDir') || {}).value || '';
  const aqui = (d.esta && d.esta.host) || '';
  let top;
  if (d.modo === 'apagado') top = note('warn', 'Apagado en este servidor', 'Este Bytgon atiende cualquier nombre que apunte a él: así lo dice su configuración.');
  else if (!d.activo) top = note('warn', 'Entra en vigor al reiniciar Bytgon', 'Hasta entonces atiende cualquier nombre que apunte a este servidor, como antes.');
  else if (d.modo === 'cerrado') top = note('ok', 'Solo atiende sus direcciones', 'A cualquier otro nombre que apunte a este servidor no le enseña tus páginas ni le deja entrar.');
  else if (d.modo === 'aprendiendo') top = note('ok', 'Aprendiendo tus direcciones', `Atiende cualquier nombre y apunta aquellos por los que entras tú. Dejará de atender los que no estén en la lista el <b class="sel-ok">${esc(dayLoc(d.aprende_hasta))}</b>.`);
  else top = `<p class="en-dim">Atiende cualquier nombre que apunte a este equipo. Cuando entres con tu pase desde fuera empezará a apuntar por dónde entras y, unos días después, dejará de atender los nombres que no conozca.</p>`;
  const POR = { dueno: 'entras por ella', mano: 'añadida a mano' };
  const SRV = { registro: 'del servidor: dominio asignado en el Instalador', nginx: 'del servidor: la atiende con nombre propio', certificado: 'del servidor: tiene certificado', blog: 'del servidor: sitio de tu Blog', analytics: 'del servidor: sitio de tu Analytics', entorno: 'del servidor: está en su configuración' };
  const here = (h) => (h === aqui ? ' <span class="en-pill ok">estás aquí</span>' : '');
  const fila = (c) => `<div class="en-item"><div class="grow"><b class="sel-ok">${esc(c.host)}</b>${here(c.host)}<span class="sub">${esc(POR[c.por] || 'añadida a mano')}</span></div>${c.host === aqui ? '' : `<button class="sk-btn danger" type="button" data-act="dir-rm" data-v="${esc(c.host)}">Quitar</button>`}</div>`;
  const filaS = (c) => `<div class="en-item"><div class="grow"><b class="sel-ok">${esc(c.host)}</b>${here(c.host)}<span class="sub">${esc(SRV[c.por] || 'del servidor')}</span></div></div>`;
  const filaO = (v) => `<div class="en-item"><div class="grow"><b class="sel-ok">${esc(v.host)}</b><span class="sub"><span class="sel-ok">${Number(v.n) || 0}</span> <span>${Number(v.n) === 1 ? 'petición' : 'peticiones'}</span>${v.ultima ? ' · <span>' + esc(agoEs(v.ultima)) + '</span>' : ''}${v.cloudflare ? ' · <span class="sel-ok">Cloudflare</span>' : ''}</span></div><button class="sk-btn" type="button" data-act="dir-add" data-v="${esc(v.host)}">Es mía</button></div>`;
  const todas = (d.conocidas || []).map(fila).concat((d.servidor || []).map(filaS));
  const otras = (d.modo === 'cerrado' ? d.rechazos : d.vistas) || [];
  el.innerHTML = top
    + `<p class="en-lab">Direcciones que conoce</p>` + (todas.length ? `<div class="en-list">${todas.join('')}</div>` : `<p class="en-dim">Todavía ningún nombre.</p>`)
    + `<p class="en-dim en-sm" style="margin-top:8px">También valen sus subdominios. Por la IP del servidor, por «localhost» y por los nombres de tu propia red se entra siempre.</p>`
    + (otras.length ? (d.modo === 'cerrado'
        ? `<p class="en-lab">Nombres rechazados</p><p class="en-dim en-sm" style="margin-bottom:8px">Apuntan a este servidor y no son de esta casa. Si alguno es tuyo, pulsa «Es mía».</p>`
        : `<p class="en-lab">Han llegado con otros nombres</p><p class="en-dim en-sm" style="margin-bottom:8px">Si alguno es tuyo, pulsa «Es mía». Los demás dejarán de atenderse.</p>`)
      + `<div class="en-list">${otras.slice(0, 12).map(filaO).join('')}</div>` : '')
    + `<label class="en-lab" for="enNewDir">Añadir una dirección</label><div class="en-row" style="margin-top:0"><input class="en-in" id="enNewDir" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="midominio.com"><button class="sk-btn primary" type="button" data-act="dir-add">${icon('plus')} Añadir</button></div>`
    + `<p class="en-dim en-sm" style="margin-top:6px">En un servidor, un dominio nuevo se añade mejor en el <a href="/setup.html">Instalador</a> (Dominio y HTTPS): queda conocido y con su certificado.</p>`
    + (d.modo === 'apagado' ? '' : `<div class="en-acts">${d.modo === 'cerrado' ? `<button class="sk-btn" type="button" data-act="dir-learn">${icon('refresh-cw')} Volver a aprender unos días</button>` : `<button class="sk-btn" type="button" data-act="dir-close">${icon('lock')} Atender ya solo estas</button>`}</div>`)
    + `<div class="en-msg" id="enDirMsg" role="status"></div>`;
  if (keep && $('#enNewDir')) $('#enNewDir').value = keep;
  if ($('#enNewDir')) $('#enNewDir').onkeydown = (e) => { if (e.key === 'Enter') act('dir-add', {}); };
}

/* ─── acciones del dueño ─── */
root.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (!b || b.disabled) return; act(b.dataset.act, b.dataset, b); });
async function act(a, d = {}, btn = null) {
  const busy = (on) => { if (btn) btn.disabled = on; };
  if (a === 'acts-all') { actsAll = true; return paintActs(); }
  if (a === 'dev-rename') { const dev = (sum().devices || []).find((x) => x.id === d.id); const v = await prompt({ title: 'Nombre del dispositivo', label: 'Cómo quieres verlo en la lista', value: (dev && dev.label) || '', placeholder: 'El móvil de casa', ok: 'Guardar', validate: (x) => (x.trim() ? '' : 'Escribe un nombre.') }); if (v == null) return; const r = await ownerApi('rename-device', { id: d.id, label: v.trim() }); if (!take(r)) toast(errText(r.j), { kind: 'bad' }); return; }
  if (a === 'dev-rm') { const dev = (sum().devices || []).find((x) => x.id === d.id) || {}; if (dev.current) return act('logout', {}, btn);
    if (!(await confirm({ title: 'Quitar este dispositivo', text: `«${dev.label || 'Dispositivo'}» dejará de poder entrar con su pase.`, ok: 'Quitar', danger: true }))) return; busy(true); const r = await ownerApi('revoke', { kind: 'device', id: d.id }); busy(false); if (take(r)) toast('Dispositivo quitado.', { kind: 'ok' }); else setMsg($('#enDevMsg'), esc(errText(r.j)), 'bad'); return; }
  if (a === 'ip-rm') { if (!(await confirm({ title: 'Quitar esta conexión', text: `Desde ${d.v} habrá que entrar con pase, como desde cualquier otro sitio.`, ok: 'Quitar', danger: true }))) return; const r = await ownerApi('revoke', { kind: 'ip', value: d.v }); if (!take(r)) setMsg($('#enDevMsg'), esc(errText(r.j)), 'bad'); return; }
  if (a === 'em-add') { const em = $('#enNewEm').value.trim(), pw = $('#enNewPw').value, m = $('#enMailMsg'); if (!/^\S+@\S+\.\S+$/.test(em)) { $('#enNewEm').focus(); return setMsg(m, 'Escribe un correo.', 'bad'); } if (pw && pw.length < 6) { $('#enNewPw').focus(); return setMsg(m, 'La contraseña necesita 6 caracteres o más (o déjala vacía).', 'bad'); }
    setMsg(m, 'Guardando…'); const r = await ownerApi('email-register', { email: em, password: pw, label: 'Añadido desde el pase' }); if (r.j && r.j.ok) { $('#enNewEm').value = ''; $('#enNewPw').value = ''; take(r); setMsg($('#enMailMsg'), 'Correo guardado' + (r.j.hasPassword ? ', con contraseña.' : '.'), 'ok'); } else setMsg(m, esc(errText(r.j, 'No se ha podido guardar.')), 'bad'); return; }
  if (a === 'em-pw') { const v = await prompt({ title: 'Contraseña para entrar', label: d.v, type: 'password', placeholder: '6 caracteres o más', ok: 'Guardar', validate: (x) => (x.length >= 6 ? '' : 'Necesita 6 caracteres o más.') }); if (v == null) return; const r = await ownerApi('email-password', { email: d.v, password: v }); if (take(r)) toast('Contraseña guardada.', { kind: 'ok' }); else setMsg($('#enMailMsg'), esc(errText(r.j, 'No se ha podido guardar.')), 'bad'); return; }
  if (a === 'em-rm') { if (!(await confirm({ title: 'Quitar este correo', text: `Con ${d.v} ya no se podrá entrar.`, ok: 'Quitar', danger: true }))) return; const r = await ownerApi('revoke', { kind: 'email', value: d.v }); if (!take(r)) setMsg($('#enMailMsg'), esc(errText(r.j)), 'bad'); return; }
  if (a === 'em-test') { busy(true); setMsg($('#enMailMsg'), 'Enviando un correo de prueba a ' + esc(d.v) + '…'); const r = await ownerApi('mail-test', { email: d.v }); busy(false); const m = $('#enMailMsg');
    if (r.j && r.j.ok) setMsg(m, `Enviado a ${esc(d.v)}${r.j.via === 'bytgon-cloud' ? ' por Bytgon Cloud' : (r.j.from ? ' desde ' + esc(r.j.from) : '')}. Mira la bandeja de entrada (y la de no deseado).${r.j.warning ? '<br><span class="en-dim" style="font-weight:400">' + esc(r.j.warning) + '</span>' : ''}`, 'ok');
    else setMsg(m, 'No se ha podido enviar' + (r.j && (r.j.detail || r.j.error) ? ': ' + esc(r.j.detail || r.j.error) : '.') + (r.j && r.j.hint ? '<br><span class="en-dim" style="font-weight:400">' + esc(r.j.hint) + '</span>' : ''), 'bad'); return; }
  if (a === 'sec-on') { const keep = !!($('#enKeep') && $('#enKeep').checked); const gm = (sum().emails || []).filter((e) => e.google).map((e) => e.email).join(', ');
    if (!(await confirm({ title: 'Proteger solo con Google', text: `Desde ahora solo se podrá entrar con Google (${gm}). El código al correo y la contraseña quedan cerrados.`, detail: keep ? 'Los aparatos que ya están dentro conservan su pase.' : 'Se cierran todos los pases, también el de este aparato: vas a entrar ahora mismo con Google.', ok: 'Activar' }))) return;
    busy(true); const r = await ownerApi('security', { google_only: true, keep_devices: keep }); busy(false);
    if (r.j && r.j.ok) { if (!keep) clearDevice(); if (r.j.next) { location.href = r.j.next; return; } if (!take(r)) refresh(); if (pairUi) { pairUi.stop(); pairUi = null; } viewOwner(); } else setMsg($('#enSecMsg'), esc(errText(r.j, 'No se ha podido activar.')), 'bad'); return; }
  if (a === 'sec-off') { busy(true); const r = await ownerApi('security', { google_only: false }); busy(false); if (r.j && r.j.ok) { take(r); viewOwner(); } else setMsg($('#enSecMsg'), esc(errText(r.j, 'No se ha podido cambiar.')), 'bad'); return; }
  if (a === 'dir-add') { const v = String(d.v || ($('#enNewDir') || {}).value || '').trim(); if (!v) { if ($('#enNewDir')) $('#enNewDir').focus(); return setMsg($('#enDirMsg'), 'Escribe un nombre, como midominio.com.', 'bad'); }
    busy(true); const r = await call('/api/direcciones', { action: 'anadir', host: v }); busy(false);
    if (r.j && r.j.ok) { DIR = r.j; if ($('#enNewDir')) $('#enNewDir').value = ''; paintDirs(); setMsg($('#enDirMsg'), 'Dirección añadida.', 'ok'); } else setMsg($('#enDirMsg'), esc(errText(r.j, 'No se ha podido añadir.')), 'bad'); return; }
  if (a === 'dir-rm') { if (!(await confirm({ title: 'Quitar esta dirección', text: `Tu Bytgon dejará de conocer ${d.v}.`, detail: 'Cuando solo atienda sus direcciones, por ese nombre ya no enseñará tus páginas ni dejará entrar.', ok: 'Quitar', danger: true }))) return;
    busy(true); const r = await call('/api/direcciones', { action: 'quitar', host: d.v }); busy(false);
    if (r.j && r.j.ok) { DIR = r.j; paintDirs(); } else setMsg($('#enDirMsg'), esc(errText(r.j, 'No se ha podido quitar.')), 'bad'); return; }
  if (a === 'dir-close') { if (!(await confirm({ title: 'Atender solo estas direcciones', text: 'Desde ahora, por un nombre que no esté en la lista tu Bytgon no enseñará tus páginas ni dejará entrar.', detail: 'Por la IP del servidor se entra siempre. Si te dejas fuera un dominio tuyo, entra por otra dirección y añádelo aquí.', ok: 'Atender solo estas' }))) return;
    busy(true); const r = await call('/api/direcciones', { action: 'cerrar' }); busy(false);
    if (r.j && r.j.ok) { DIR = r.j; paintDirs(); toast('Hecho: solo atiende sus direcciones.', { kind: 'ok' }); } else setMsg($('#enDirMsg'), esc(errText(r.j, 'No se ha podido cambiar.')), 'bad'); return; }
  if (a === 'dir-learn') { busy(true); const r = await call('/api/direcciones', { action: 'aprender' }); busy(false);
    if (r.j && r.j.ok) { DIR = r.j; paintDirs(); toast('Vuelve a atender cualquier nombre unos días.', { kind: 'ok' }); } else setMsg($('#enDirMsg'), esc(errText(r.j, 'No se ha podido cambiar.')), 'bad'); return; }
  if (a === 'update') { const m = $('#enUpdMsg'); busy(true); setMsg(m, 'Comprobando…');
    try { const s = await ownerApi('session'); const tok = s.j && s.j.token; if (!tok) throw new Error('No se ha podido abrir la sesión.'); const r = await fetch('/api/update?action=check', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: '{"force":true}' }); const j = await r.json();
      if (j.publisher) setMsg(m, 'Esta instalación es la que publica las actualizaciones: no se actualiza a sí misma.', 'ok'); else if (j.latest && j.available) setMsg(m, `Hay una actualización: la ${esc(j.latest.version)}. Abre el panel y pulsa «Actualizar ahora».`, 'ok'); else if (j.latest && j.dismissed) setMsg(m, `La ${esc(j.latest.version)} está disponible, pero la silenciaste en el panel.`); else if (j.ok === false) setMsg(m, esc(j.error || 'No se ha podido comprobar.'), 'bad'); else setMsg(m, 'Estás al día' + (j.current ? ' (versión ' + esc(j.current) + ').' : '.'), 'ok'); }
    catch (err) { setMsg(m, esc(err.message || 'No se ha podido comprobar.'), 'bad'); } busy(false); return; }
  if (a === 'logout') {
    if (!(await confirm({ title: 'Cerrar el pase en este aparato', text: 'Este aparato dejará de entrar directo. Para volver, usa tu correo, Google u otro aparato que siga dentro.', ok: 'Cerrar el pase', danger: true }))) return;
    let r = await ownerApi('logout', {});
    if (r.st === 409 && r.j && r.j.code === 'last-access') { if (!(await confirm({ title: 'Es tu único acceso', text: 'No hay ningún correo ni otro aparato con pase. Si lo cierras, desde fuera no se podrá volver a entrar en este Bytgon.', detail: 'Lo seguro es cancelar y añadir antes tu correo en «Correos de dueño».', ok: 'Cerrarlo igualmente', cancel: 'Cancelar', danger: true }))) return; r = await ownerApi('logout', { force: true }); }
    if (r.j && r.j.ok) { clearDevice(); try { sessionStorage.removeItem('bytgon_no_owner'); } catch { /* nada */ } location.replace('/pase.html'); } else toast(errText(r.j, 'No se ha podido cerrar.'), { kind: 'bad' }); return; }
}

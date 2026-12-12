// assets/entrada/core.js — v222 · LA PUERTA DE ENTRADA, lo común de sus tres páginas (pase, emparejar, instalador):
// el pase de instalación (se recoge de la dirección y se quita de la barra), las llamadas a /api/owner, las marcas que usa el panel
// (localStorage.bytgon_device / bytgon_owner), y la tarjeta «Crea tu acceso» (una sola, para el pase y para el instalador).
import { icon, esc, theme } from '/assets/studio-kit/kit.js?v=2550';

export const BUILD = '222';
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

/* ─── a dónde volver (solo rutas de esta misma casa) ─── */
export const safeNext = (n) => { const s = String(n || ''); return /^\/[^\/\\]/.test(s) && s.length < 300 ? s : ''; };
export const QS = (() => { try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(''); } })();
export const NEXT = safeNext(QS.get('next'));

/* ─── el pase de instalación: llega en la dirección que da el instalador (…?token=…); vive en esta pestaña y sale de la barra ─── */
const PASS_KEY = 'bytgon_setup_token';   /* la clave de siempre del instalador */
export function installPass() { try { return sessionStorage.getItem(PASS_KEY) || ''; } catch { return ''; } }
export function setInstallPass(v) { try { if (v) sessionStorage.setItem(PASS_KEY, v); else sessionStorage.removeItem(PASS_KEY); } catch { /* sin almacenamiento: vale para esta carga */ } }
/** Saca el pase de un texto pegado: vale el pase a secas o la dirección entera del instalador. */
export function passFromText(t) { const s = String(t || '').trim(); const m = s.match(/[?&#](?:token|setup_token)=([^&#\s]+)/); let v = m ? m[1] : s; try { v = decodeURIComponent(v); } catch { /* tal cual */ } return /^[\w.~+/=-]{8,200}$/.test(v) ? v : ''; }
(function takeFromUrl() { try { const v = (QS.get('token') || QS.get('setup_token') || '').trim(); if (!v) return; setInstallPass(v); const q = new URLSearchParams(location.search); q.delete('token'); q.delete('setup_token'); const rest = q.toString(); history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash); } catch { /* la dirección se queda como está */ } })();

/* ─── llamadas ─── */
export function devHeaders() { try { const t = localStorage.getItem('bytgon_device'); return t ? { 'x-bytgon-device': t } : {}; } catch { return {}; } }
export async function call(url, body, { headers = {}, method = '' } = {}) {
  const opts = { method: method || (body ? 'POST' : 'GET'), credentials: 'include', cache: 'no-store', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...devHeaders(), ...headers } };
  if (body) opts.body = JSON.stringify(body);
  let r; try { r = await fetch(url, opts); } catch (e) { return { st: 0, j: { ok: false, error: 'Sin conexión con tu Bytgon. Comprueba la red y vuelve a intentarlo.' }, r: null }; }
  let j = null; try { j = await r.json(); } catch { /* no era JSON */ }
  return { st: r.status, j: j || { ok: false, error: 'El servidor ha contestado algo que no se entiende (HTTP ' + r.status + ').' }, r };
}
export const ownerApi = (action, body, opt) => call('/api/owner?action=' + encodeURIComponent(action), body, opt);
export function errText(j, fallback) { if (!j) return fallback || 'No se ha podido.'; let t = j.error || fallback || 'No se ha podido.'; if (j.hint) t += ' — ' + j.hint; return t; }
/** Lo que el panel mira para entrar sin esperas: el pase de respaldo y la marca de «aquí hay dueño». */
export function saveDevice(j) { try { if (j && j.device_token) localStorage.setItem('bytgon_device', j.device_token); localStorage.setItem('bytgon_owner', '1'); sessionStorage.removeItem('bytgon_no_owner'); } catch { /* sin almacenamiento, queda la cookie */ } }
export function clearDevice() { try { localStorage.removeItem('bytgon_device'); localStorage.removeItem('bytgon_owner'); } catch { /* nada que quitar */ } }

/* ─── piezas de pantalla ─── */
export const GSVG = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-7.9-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.3 0 11.7-2.1 15.6-5.7l-7.7-6c-2.1 1.4-4.8 2.3-7.9 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';
/** La dirección de «Continuar con Google». En el primer arranque lleva el pase de instalación (el servidor lo pide antes de salir). */
export function googleHref(next, { withPass = false } = {}) { const p = withPass ? installPass() : ''; return '/api/owner?action=google-start&next=' + encodeURIComponent(safeNext(next) || '/admin.html') + (p ? '&token=' + encodeURIComponent(p) : ''); }
export function googleButton(st, next, { withPass = false, label = 'Continuar con Google' } = {}) {
  if (st && st.google_login) return `<a class="sk-btn wide en-google" id="enGoogle" href="${esc(googleHref(next, { withPass }))}">${GSVG} ${esc(label)}</a>`;
  return '';
}
export const googleDown = (st) => !!(st && st.cloud && st.cloud.enabled && st.cloud.google === false);
/** Campo de contraseña con «ver / ocultar». */
export function pwField(id, { placeholder = '', autocomplete = 'current-password' } = {}) { return `<span class="en-pw"><input class="en-in" id="${id}" type="password" placeholder="${esc(placeholder)}" autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false"><button class="en-ib en-eye" type="button" data-eye="${id}" aria-label="Ver la contraseña" aria-pressed="false">${icon('eye')}</button></span>`; }
export function wireEyes(root = document) { for (const b of $$('[data-eye]', root)) b.onclick = () => { const i = $('#' + b.dataset.eye, root); if (!i) return; const show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.innerHTML = icon(show ? 'eye-off' : 'eye'); b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', show ? 'Ocultar la contraseña' : 'Ver la contraseña'); i.focus(); }; }
export function setMsg(el, html, kind = '') { if (!el) return; el.className = 'en-msg' + (kind ? ' ' + kind : ''); el.innerHTML = html || ''; }
export function agoEs(iso) { const t = Date.parse(iso); if (!t) return ''; const s = Math.max(0, Math.round((Date.now() - t) / 1000)); if (s < 60) return 'hace un momento'; if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min'; if (s < 86400) return 'hace ' + Math.round(s / 3600) + ' h'; const d = Math.round(s / 86400); return d < 60 ? 'hace ' + d + (d === 1 ? ' día' : ' días') : 'hace ' + Math.round(d / 30) + ' meses'; }
/** Cabecera común: marca (lleva a la entrada de la casa) y el botón de día / noche. */
export function topbar(el, { home = '/admin.html' } = {}) {
  el.innerHTML = `<a class="en-brand" href="${esc(home)}" aria-label="Bytgon"><img src="/assets/bytgon-mark.svg?v=216" alt="" width="28" height="28"><b>Bytgon</b></a><span class="sp"></span><span class="en-lang" data-by-lang="compact"></span><button class="en-ib" type="button" id="enTheme" aria-label="Cambiar entre día y noche"></button>`;
  try { if (window.BytgonI18n) window.BytgonI18n.mount(el); } catch (e) { /* v255 · sin capa de idiomas: sin selector */ }
  const b = $('#enTheme', el); const paint = () => { b.innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); }; paint(); b.onclick = () => { theme.toggle(); paint(); };
}

/* ─── «Crea tu acceso» (primer arranque): la misma tarjeta en el pase y en el instalador ─── */
const HOW_LINK = `<details class="en-more"><summary>¿No tienes ese enlace a mano?</summary><p class="en-dim en-sm">Entra por SSH en el servidor y lanza, dentro de la carpeta de Bytgon:</p><p style="margin-top:6px"><code>sudo bash scripts/instalar-bytgon.sh --enlace</code></p><p class="en-dim en-sm" style="margin-top:6px">Te lo vuelve a enseñar, sin reinstalar nada. Desde el propio equipo (<code>http://127.0.0.1:4000</code>) no hace falta pase.</p></details>`;
/**
 * Pinta en `el` la creación del acceso del dueño.
 *   st      → respuesta de /api/owner?action=status (claim_needs_pass, google_login, cloud)
 *   next    → a dónde ir al terminar (ruta de la casa)      onDone(j) → acceso creado (ya guardadas las marcas)
 *   onPass(v) → (opcional) se ha pegado un pase de instalación válido: quien llama decide qué pintar (si falta, sale el formulario)
 */
export function mountClaim(el, { st = {}, next = '', label = 'Primer acceso', onDone = null, onPass = null } = {}) {
  const needPass = () => !!st.claim_needs_pass && !installPass();
  function askPass(msg = '') {
    el.innerHTML = `<div class="en-note warn">${icon('key-round')}<div class="grow"><b>Falta el pase de instalación</b>Este Bytgon está recién instalado y todavía no tiene dueño. Para que nadie se te adelante, el acceso solo se puede crear con <b>el enlace que te dio el instalador</b> al terminar (acaba en <code>?token=…</code>).</div></div>
      <label class="en-lab" for="enPassIn">Pega aquí ese enlace, o el pase</label>
      <div class="en-row"><input class="en-in" id="enPassIn" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://tu-servidor/setup.html?token=…"><button class="sk-btn primary" type="button" id="enPassGo">Continuar</button></div>
      <div class="en-msg${msg ? ' bad' : ''}" id="enPassMsg" role="status">${msg}</div>${HOW_LINK}`;
    const go = async () => { const v = passFromText($('#enPassIn', el).value); const m = $('#enPassMsg', el); if (!v) return setMsg(m, 'Pega el enlace completo del instalador, o el pase tal cual.', 'bad');
      $('#enPassGo', el).disabled = true; setMsg(m, 'Comprobando…');
      const r = await call('/api/setup-status', null, { headers: { 'x-setup-token': v } }); $('#enPassGo', el).disabled = false;
      if (r.st === 200 && r.j && r.j.ok !== false) { setInstallPass(v); if (onPass) return onPass(v); return form(); }
      setMsg(m, r.st === 0 ? esc(r.j.error) : 'Ese pase no es el de este Bytgon. Cópialo otra vez, entero, del enlace que te dio el instalador.', 'bad'); };
    $('#enPassGo', el).onclick = go; $('#enPassIn', el).onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }
  function form() {
    const g = googleButton(st, next || '/admin.html', { withPass: true });
    el.innerHTML = `<p>Tu correo será tu llave: desde cualquier otro aparato entras con un <b>código de 6 dígitos</b> que te llega al correo, o con tu contraseña.</p>
      <label class="en-lab" for="enClaimEm">Tu correo</label><input class="en-in" id="enClaimEm" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="tu@correo.com">
      <label class="en-lab" for="enClaimPw">Contraseña <small>· opcional, 6 caracteres o más</small></label>${pwField('enClaimPw', { placeholder: 'para entrar también sin código', autocomplete: 'new-password' })}
      <div class="en-acts"><button class="sk-btn primary big wide" type="button" id="enClaimGo">Crear mi acceso y entrar</button></div>
      <div class="en-msg" id="enClaimMsg" role="status"></div>
      ${g ? `<div class="en-or">o</div><div class="en-acts">${g}</div><p class="en-dim en-sm" style="margin-top:8px">Con Google, esa cuenta queda como dueña.</p>` : (googleDown(st) ? '<p class="en-dim en-sm" style="margin-top:10px">Entrar con Google no está disponible ahora mismo: crea tu acceso con el correo.</p>' : '')}
      <p class="en-dim en-sm" style="margin-top:12px">Sin claves ni configuración: entras ya. La IA y todo lo demás se conectan después, desde el panel.</p>`;
    wireEyes(el);
    const em = $('#enClaimEm', el), pw = $('#enClaimPw', el), btn = $('#enClaimGo', el), m = $('#enClaimMsg', el);
    const go = async () => {
      const e = em.value.trim(), p = pw.value;
      if (!/^\S+@\S+\.\S+$/.test(e)) { em.focus(); return setMsg(m, 'Escribe tu correo: es tu llave para volver a entrar.', 'bad'); }
      if (p && p.length < 6) { pw.focus(); return setMsg(m, 'La contraseña necesita 6 caracteres o más (o déjala vacía).', 'bad'); }
      btn.disabled = true; setMsg(m, 'Creando tu acceso…');
      const pass = installPass();
      const r = await ownerApi('claim', { label, bindIp: false, email: e, password: p, ...(pass ? { setup_token: pass } : {}) }, { headers: pass ? { 'x-setup-token': pass } : {} });
      btn.disabled = false;
      if (r.j && r.j.ok) { saveDevice(r.j); setInstallPass(''); setMsg(m, 'Acceso creado. Entrando…', 'ok'); if (onDone) onDone(r.j); return; }
      if (r.j && r.j.code === 'needs-install-pass') { setInstallPass(''); return askPass(pass ? 'El pase de instalación que traía esta pestaña no vale. Pega el enlace otra vez.' : ''); }
      setMsg(m, esc(errText(r.j, 'No se ha podido crear el acceso.')), 'bad');
    };
    btn.onclick = go; em.onkeydown = pw.onkeydown = (ev) => { if (ev.key === 'Enter') go(); };
    if (!('ontouchstart' in window)) setTimeout(() => { try { em.focus(); } catch { /* sin foco */ } }, 60);
  }
  if (needPass()) askPass(); else form();
  return { askPass, form };
}

// assets/entrada/emparejar.js — v222 · EMPAREJAR (/mobile-pair.html): abrir tu Bytgon en otro aparato con un código QR de un solo uso.
// Lo principal es el QR (el otro aparato entra en el panel desde su navegador, con su propio pase). La app de Bytgon para el móvil
// —que se conecta con un código largo— queda como opción avanzada, con lo que la v222 arregla: los códigos revocados se ven como
// revocados y uno que no se estrena caduca a los 15 minutos.
import { icon, esc, toast, confirm, copyText } from '/assets/studio-kit/kit.js?v=2550';
import { $, ownerApi, call, saveDevice, errText, setMsg, agoEs, topbar } from '/assets/entrada/core.js?v=255';
import { mountPair, qrFor } from '/assets/entrada/pair.js?v=255';

const root = $('#enMain'); topbar($('#enTop'));
let ST = {}, TOKEN = '', APP = null;
const hero = (title, sub) => `<section class="en-hero"><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</section>`;
const note = (kind, title, html) => `<div class="en-note ${kind}" role="status">${icon(kind === 'ok' ? 'circle-check' : kind === 'warn' ? 'triangle-alert' : 'info')}<div class="grow"><b>${esc(title)}</b>${html}</div></div>`;
const dayEs = (iso) => { try { return new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };

boot();
async function boot() {
  root.innerHTML = `<div class="en-load"><span class="sk-spin"></span> Comprobando tu pase…</div>`;
  const r = await ownerApi('status'); ST = r.j || {};
  if (r.st === 0 || (r.st >= 500 && !ST.enabled)) { root.innerHTML = hero('No se puede hablar con tu Bytgon', esc((r.j && r.j.error) || 'El servidor no contesta.')) + `<section class="en-card"><div class="en-acts" style="margin-top:0"><button class="sk-btn primary" type="button" id="enRetry">${icon('refresh-cw')} Reintentar</button></div></section>`; $('#enRetry').onclick = boot; return; }
  if (ST.enabled === false) { root.innerHTML = hero('Emparejar no está disponible aquí', 'Solo existe en un Bytgon instalado en tu equipo o en tu servidor.') + `<section class="en-card"><p>${esc(ST.hint || ST.reason || '')}</p><div class="en-acts"><a class="sk-btn primary" href="/admin.html?chat=1">Ir al panel</a></div></section>`; return; }
  let s = null; if (ST.is_owner) { s = await ownerApi('session'); if (s.j && s.j.ok) { saveDevice({}); TOKEN = s.j.token || ''; } }
  if (!ST.is_owner || !s || !s.j || !s.j.ok) {
    root.innerHTML = hero('Emparejar otro aparato', 'Para dar entrada a otro aparato, primero tienes que estar dentro tú.') + `<section class="en-card">${note('info', 'Entra con tu pase', (!ST.claimed || ST.claim_open) ? 'Este Bytgon aún no tiene dueño: crea antes tu acceso.' : 'Con tu correo, con Google o desde un aparato que ya esté dentro.')}<div class="en-acts"><a class="sk-btn primary big" href="/pase.html?next=%2Fmobile-pair.html">${icon('ticket')} Ir al pase de casa</a></div></section>`;
    return;
  }
  render();
}

function render() {
  const gOnly = !!(ST.security && ST.security.google_only);
  root.innerHTML = hero('Emparejar otro aparato', 'Tu teléfono, tu tableta u otro ordenador entran en tu Bytgon sin escribir correo ni contraseña.')
    + `<section class="en-card" id="enCardPair"><h2>${icon('qr-code')} Con un código QR</h2><div id="enPair"></div></section>
    <section class="en-card" id="enCardDev"><h2>${icon('smartphone')} Aparatos que ya están dentro</h2><div id="enDevs"></div></section>
    <section class="en-card" id="enCardApp"><h2>${icon('smartphone')} La app de Bytgon para el móvil</h2>
      <p class="en-dim en-sm">Solo si usas la aplicación instalada en el teléfono (no hace falta para abrir el panel en su navegador: para eso, el código QR de arriba).</p>
      <details class="en-more" id="enAppMore"><summary>Conectar la app con un código</summary><div id="enApp"><div class="en-load" style="padding:20px"><span class="sk-spin"></span></div></div></details></section>`;
  if (gOnly) $('#enPair').innerHTML = note('info', 'Esta casa solo admite entrar con Google', 'Por eso no se emparejan aparatos con código: en el otro aparato, abre tu Bytgon y pulsa «Continuar con Google».');
  else mountPair($('#enPair'), { onPaired: async () => { const r = await ownerApi('status'); if (r.j && r.j.summary) { ST = r.j; paintDevs(); } } });
  paintDevs();
  $('#enAppMore').addEventListener('toggle', () => { if ($('#enAppMore').open && !APP) loadApp(); });
}
function paintDevs() {
  const devs = ((ST.summary && ST.summary.devices) || []).slice().sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || (Date.parse(b.lastSeenAt || b.addedAt || 0) || 0) - (Date.parse(a.lastSeenAt || a.addedAt || 0) || 0));
  $('#enDevs').innerHTML = (devs.length ? `<div class="en-list">${devs.map((d) => `<div class="en-item"><div class="grow"><b>${esc(d.label || 'Dispositivo')}</b>${d.current ? ' <span class="en-pill ok">este aparato</span>' : ''}<span class="sub">${esc(d.current ? 'en uso ahora' : d.lastSeenAt ? 'último uso ' + agoEs(d.lastSeenAt) : 'sin usar todavía')}</span></div></div>`).join('')}</div>` : `<p class="en-dim">Todavía ninguno: estás entrando desde el propio equipo.</p>`)
    + `<div class="en-acts"><a class="sk-btn" href="/pase.html">${icon('ticket')} Gestionar accesos</a></div>`;
}

/* ─── la app nativa (código largo) ─── */
const appCall = async (body) => { const r = await call('/api/mobile-pair', body || null, { headers: TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {} }); return r; };
async function loadApp(keepCode = null) {
  const r = await appCall(); APP = r.j || {};
  const el = $('#enApp'); if (!el) return;
  if (r.st === 401 || r.st === 403) { el.innerHTML = note('warn', 'No se ha podido comprobar', 'Recarga la página y vuelve a intentarlo.'); return; }
  if (!APP.enabled) { el.innerHTML = note('info', 'No está activado en este Bytgon', esc(APP.hint || 'El emparejado de la app solo funciona en un Bytgon instalado en tu equipo o tu servidor.')); return; }
  const list = (APP.devices || []).slice().sort((a, b) => (Date.parse(b.createdAt || 0) || 0) - (Date.parse(a.createdAt || 0) || 0));
  const row = (d) => { const off = d.revoked || d.expired; const pill = d.revoked ? '<span class="en-pill bad">revocado</span>' : d.expired ? '<span class="en-pill warn">caducó sin usarse</span>' : d.lastSeen ? '<span class="en-pill ok">conectada</span>' : '<span class="en-pill">esperando a la app</span>';
    return `<div class="en-item${off ? ' off' : ''}"><div class="grow"><b>${esc(d.label || 'Móvil')}</b> ${pill}<span class="sub">${esc(['creado el ' + dayEs(d.createdAt), d.lastSeen ? 'último uso ' + agoEs(d.lastSeen) : '', d.device || '', d.revoked && d.revokedAt ? 'revocado el ' + dayEs(d.revokedAt) : ''].filter(Boolean).join(' · '))}</span></div>${off ? '' : `<button class="sk-btn danger" type="button" data-app="revoke" data-id="${esc(d.id)}" data-label="${esc(d.label || 'Móvil')}">Revocar</button>`}</div>`; };
  el.innerHTML = `<label class="en-lab" for="enAppLabel">Nombre para reconocerla</label>
    <div class="en-row" style="margin-top:0"><input class="en-in" id="enAppLabel" type="text" maxlength="60" placeholder="Mi teléfono" autocomplete="off"><button class="sk-btn primary" type="button" data-app="create">${icon('plus')} Generar código</button></div>
    <div class="en-msg" id="enAppMsg" role="status"></div><div id="enAppCode"></div>
    ${list.length ? `<p class="en-lab">Códigos de la app</p><div class="en-list">${list.map(row).join('')}</div>` : ''}`;
  if (keepCode) await showCode(keepCode);
}
async function showCode(j) {
  const box = $('#enAppCode'); if (!box) return; const link = 'bytgon://pair?u=' + encodeURIComponent(location.origin) + '&c=' + encodeURIComponent(j.code); const qr = await qrFor(link);
  box.innerHTML = `<div class="en-note ok" style="margin-top:4px">${icon('circle-check')}<div class="grow"><b>Código creado</b>Úsalo antes de ${Math.round((j.expires_in || 900) / 60)} minutos; si no, caduca. Solo se enseña esta vez.</div></div>
    <div class="en-pair" style="margin-top:12px">${qr ? `<div class="en-qr" id="enAppQr">${qr}</div>` : ''}<div><ol class="en-steps"><li>En el teléfono con la app instalada, apunta con la cámara al código (o pulsa «Abrir en la app» si estás en ese mismo teléfono).</li><li>La app queda conectada a este Bytgon, con su propia sesión.</li></ol>
      <div class="en-link"><input class="en-in" id="enAppCodeTxt" readonly value="${esc(j.code)}" aria-label="Código para pegar en la app"><button class="sk-btn" type="button" data-app="copy">${icon('copy')} Copiar</button></div>
      <div class="en-acts"><a class="sk-btn" id="enAppDeep" href="${esc(link)}">${icon('smartphone')} Abrir en la app</a></div></div></div>`;
}
root.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-app]'); if (!b || b.disabled) return; const a = b.dataset.app;
  if (a === 'create') { b.disabled = true; setMsg($('#enAppMsg'), 'Creando el código…'); const r = await appCall({ action: 'create', label: ($('#enAppLabel').value || '').trim() || 'Móvil' }); b.disabled = false;
    if (r.j && r.j.ok) { setMsg($('#enAppMsg'), ''); await loadApp(r.j); } else setMsg($('#enAppMsg'), esc(errText(r.j, 'No se ha podido crear el código.')), 'bad'); return; }
  if (a === 'copy') { const ok = await copyText($('#enAppCodeTxt').value); toast(ok ? 'Código copiado.' : 'Selecciona y copia el código.', { kind: ok ? 'ok' : 'info' }); return; }
  if (a === 'revoke') { if (!(await confirm({ title: 'Revocar este código', text: `«${b.dataset.label}» dejará de estar conectada a este Bytgon.`, ok: 'Revocar', danger: true }))) return; b.disabled = true; const r = await appCall({ action: 'revoke', id: b.dataset.id }); if (r.j && r.j.ok) { toast('Revocado.', { kind: 'ok' }); await loadApp(); } else { b.disabled = false; toast(errText(r.j, 'No se ha podido revocar.'), { kind: 'bad' }); } }
});

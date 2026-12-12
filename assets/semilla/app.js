// assets/semilla/app.js — v227 · SEMILLA LAB 2: la página (/seed-lab.html)
// ============================================================================
// Reproducir y poner al día Bytgon, desde la central: lanzar una ACTUALIZACIÓN para todas las instalaciones (y ver qué cambia antes
// de publicarla), crear SEMILLAS, PLANTARLAS en un servidor nuevo, ver las INSTALACIONES, y QUÉ VIAJA (inventario, lo guardado
// aparte y el escáner). El motor es el de siempre (/api/replica, /api/retirados): esta página es su interfaz nueva.
// Con un servidor anterior a la v227 todo funciona igual, salvo «qué cambia» y «proponer notas», que llegan al reiniciar.
// ============================================================================
import { icon, esc, toast, menu, dialog, confirm, theme, el, download, debounce } from '/assets/studio-kit/kit.js?v=2550';

const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const TABS = [['actualizar', 'Actualizar', 'rocket'], ['semillas', 'Semillas', 'egg'], ['plantar', 'Plantar', 'house:sprout'], ['instalaciones', 'Instalaciones', 'radio-tower'], ['viaja', 'Qué viaja', 'package'], ['guia', 'Guía', 'book-open']];
const SHORT = { instalaciones: 'Instal.', viaja: 'Qué viaja' };
const S = { token: null, tab: '', loaded: {}, info: null, inv: null, seeds: [], preset: 'clean', groups: {}, upGroups: null, built: null, poll: {}, fresco: null, ticket: null };
window.__sm = { S };
const VER = /^\d{1,6}(\.\d{1,6}){0,3}$/;
const fmtMB = (b) => { const n = Number(b) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B'; };
const fmtDate = (t) => { if (!t) return '—'; const d = new Date(t); return isNaN(d) ? '—' : d.toLocaleString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const ago = (t) => { if (!t) return '—'; const ms = Date.now() - new Date(t).getTime(); if (!(ms >= 0)) return fmtDate(t); const m = Math.round(ms / 60000); if (m < 1) return 'ahora'; if (m < 60) return 'hace ' + m + ' min'; const h = Math.round(m / 60); if (h < 48) return 'hace ' + h + ' h'; return 'hace ' + Math.round(h / 24) + ' d'; };
const shortSha = (s) => (s ? String(s).slice(0, 12) + '…' : '—');
const plural = (n, a, b) => n + ' ' + (n === 1 ? a : b);
const cloudBase = () => String((S.info && S.info.cloud_url) || 'https://api.bytgon.com/api/cloud').replace(/\/api\/cloud$/, '');
const server227 = () => !!(S.info && S.info.lab_build >= 227);

/* ───────────────────────────── servidor ───────────────────────────── */
async function call(url, opts = {}) {
  try { const t = await S.token(); const r = await fetch(url, { cache: 'no-store', ...opts, headers: { Authorization: 'Bearer ' + t, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } }); let j = null; try { j = await r.json(); } catch {} if (j && typeof j === 'object') { if (!r.ok && j.ok === undefined) j.ok = false; j.status = r.status; return j; } return { ok: false, status: r.status, error: 'El servidor no ha contestado bien (' + r.status + ').' }; }
  catch (e) { return { ok: false, status: 0, error: 'Sin conexión con tu Bytgon.' }; }
}
const api = (action, body, params) => (body !== undefined ? call('/api/replica?action=' + encodeURIComponent(action), { method: 'POST', body: JSON.stringify(body) }) : call('/api/replica?' + new URLSearchParams({ action, ...(params || {}) })));
const ret = (action, body) => call('/api/retirados?action=' + encodeURIComponent(action), body !== undefined ? { method: 'POST', body: JSON.stringify(body) } : {});
/** Copia al portapapeles. El portapapeles moderno solo existe en https (o en el propio equipo): en un Bytgon servido por http://IP se
    usa el método clásico. Solo dice «copiado» si de verdad se copió. */
const copy = async (txt, what = 'Copiado') => {
  let done = false;
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(txt); done = true; } } catch { /* sin permiso: se prueba el otro */ }
  if (!done) { try { const ta = document.createElement('textarea'); ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'; document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, txt.length); done = document.execCommand('copy') === true; ta.remove(); } catch { done = false; } }
  toast(done ? what : 'No he podido copiar: selecciona el texto y cópialo a mano.', done ? { kind: 'ok', ms: 1800 } : { kind: 'warn', ms: 5000 });
  return done;
};
/** Descarga con la sesión en la cabecera (la dirección no lleva el pase: no queda en ningún registro). */
async function fetchDownload(url, name) {
  const t0 = toast('Descargando ' + name + '…', { sticky: true });
  try { const t = await S.token(); const r = await fetch(url, { headers: { Authorization: 'Bearer ' + t } }); if (!r.ok) throw new Error('el servidor contestó ' + r.status); const b = await r.blob(); download(b, name); toast('Descargado: ' + name + ' (' + fmtMB(b.size) + ')', { kind: 'ok' }); }
  catch (e) { toast('No se pudo descargar: ' + String(e.message || e), { kind: 'bad', ms: 6000 }); }
  finally { try { t0.close(); } catch {} }
}
/** Sigue un trabajo largo del servidor (construir, publicar, plantar): registro en vivo y barra. */
function follow(key, id, { bar, log, every = 1200, step = 2.5, onDone }) {
  clearInterval(S.poll[key]); let ticks = 0; if (bar) { bar.hidden = false; bar.firstElementChild.style.width = '6%'; } if (log) { log.hidden = false; log.textContent = 'arrancando…'; }
  const end = (job) => { clearInterval(S.poll[key]); delete S.poll[key]; if (bar) bar.firstElementChild.style.width = '100%'; try { onDone(job); } catch (e) { console.error(e); } };
  S.poll[key] = setInterval(async () => {
    ticks++; const d = await api('status', undefined, { id });
    if (!d.ok || !d.job) return end({ state: 'error', error: d.status === 404 ? 'El servidor se ha reiniciado y el trabajo se ha perdido: vuelve a lanzarlo.' : (d.error || 'no se pudo seguir el trabajo') });
    const j = d.job; if (log) { const txt = (j.log || []).join('\n'); if (log.textContent !== txt) { log.textContent = txt; log.scrollTop = log.scrollHeight; } }
    if (bar) bar.firstElementChild.style.width = Math.min(94, 6 + ticks * step) + '%';
    if (j.state !== 'running') end(j);
  }, every);
}
const sw = (attrs, title, sub = '', meta = '', on = false, disabled = false) => `<button type="button" class="sm-sw" role="switch" aria-checked="${on ? 'true' : 'false'}" ${attrs} ${disabled ? 'disabled' : ''}><span class="t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>${meta ? `<span class="m">${meta}</span>` : ''}<i aria-hidden="true"></i></button>`;
const note = (kind, ic, html) => `<div class="sm-note ${kind}">${icon(ic)}<div>${html}</div></div>`;
function bindSwitches(root, onChange) { root.addEventListener('click', (e) => { const b = e.target.closest('.sm-sw'); if (!b || b.disabled || !root.contains(b)) return; b.setAttribute('aria-checked', b.getAttribute('aria-checked') === 'true' ? 'false' : 'true'); onChange && onChange(b); }); }

/* ───────────────────────────── ¿se puede construir? (v223) ───────────────────────────── */
function paintFresco() {
  const f = S.fresco; const html = (f && f.seguro === false) ? note('warn', 'triangle-alert', `<b>Reinicia Bytgon antes de crear una semilla o lanzar una actualización.</b> ${esc(f.aviso || '')} <span class="muted">(el servidor arrancó el ${esc(fmtDate(f.arrancado))}${(f.posteriores || []).length ? '; en el disco hay archivos más nuevos: ' + esc((f.posteriores || []).slice(0, 4).join(', ')) : ''})</span>`) : '';
  $$('[data-fresco]').forEach((b) => { b.innerHTML = html; });
}
/** true = adelante. Si el servidor no sabe contestar (anterior a la v223) no se bloquea nada. */
async function guard() {
  const f = await ret('fresco'); if (f.status === 404 || f.status === 0 || f.seguro === undefined) return true;
  S.fresco = f; paintFresco();
  if (f.seguro === false) { toast('Reinicia Bytgon antes de construir: el servidor en marcha es anterior a lo instalado.', { kind: 'warn', ms: 8000 }); const b = $('[data-fresco]:not(:empty)'); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'center' }); return false; }
  return true;
}
/** El escáner paró una construcción: qué encontró y «esto no es un secreto». */
function renderScan(host, scan, again) {
  if (!host || !scan || !scan.blocking) return false;
  const list = (scan.secrets || []).filter((s) => !s.allowed);
  host.innerHTML = note('bad', 'triangle-alert', `<b>El escáner ha parado la construcción: ${plural(list.length, 'posible secreto', 'posibles secretos')} en lo que iba a viajar.</b>
    <p class="muted" style="margin:6px 0 10px">Lo normal es que lo sean: quita el valor del archivo (o saca el archivo de lo que viaja) y vuelve a construir. Si esa clave llegó a salir en una semilla o actualización anterior, <b>cámbiala en el servicio que la emitió</b>. Marca «no es un secreto» solo si es un ejemplo o un valor público. Aquí nunca se enseña el valor entero.</p>
    <div data-scan>${list.map((s) => sw(`data-allow="${esc(s.id)}"`, `<span class="mono">${esc(s.path)}:${esc(s.line)}</span>`, `${esc(s.que)} <span class="mono">${esc(s.hint || '')}</span> · marcar: no es un secreto`)).join('')}</div>
    <div class="sm-row" style="margin-top:10px"><button type="button" class="sm-btn" data-allow-go disabled>Permitir los marcados y volver a construir</button></div>`);
  const go = $('[data-allow-go]', host); bindSwitches($('[data-scan]', host), () => { go.disabled = !$('[data-allow][aria-checked="true"]', host); });
  go.onclick = async () => { const ids = $$('[data-allow][aria-checked="true"]', host).map((b) => b.dataset.allow); if (!ids.length) return; go.disabled = true; const r = await ret('permitir', { ids }); if (r.ok === false) { toast('No se pudo: ' + (r.error || ''), { kind: 'bad' }); go.disabled = false; return; } toast('Anotado. Volviendo a construir…'); again && again(); };
  return true;
}

/* ═════════════════════════════ ACTUALIZAR ═════════════════════════════ */
function viewActualizar() {
  return `<h2>Lanzar una actualización</h2>
  <p class="lead">Construye una versión con lo que hay en esta central —sin tus datos, tus claves ni tus conversaciones—, la verifica y la publica para todas las instalaciones. Cada dueño ve el aviso en su panel y decide cuándo aplicarla; nunca se pisan sus datos.</p>
  <div data-fresco></div>
  <section class="sm-card"><h3>${icon('info')} Dónde estamos</h3><div class="sm-stats" id="upStats"><div class="sm-stat"><small>Cargando…</small><b>…</b></div></div><div id="upCloud" style="margin-top:12px"></div></section>
  <section class="sm-card" id="upForm"><h3>${icon('rocket')} Nueva versión</h3>
    <div class="sm-grid2">
      <div class="sm-f"><label for="upVersion">Número de versión</label><input class="sm-in" id="upVersion" inputmode="decimal" autocomplete="off" placeholder="226"><div class="help" id="upVerHelp"></div></div>
      <div class="sm-f"><label for="upPass">Contraseña (opcional)</label><input class="sm-in" id="upPass" type="password" autocomplete="new-password" placeholder="sin contraseña"><div class="help">Si la pones, cada instalación la pedirá antes de actualizarse.</div></div>
    </div>
    <div class="sm-f" style="margin-top:12px"><label for="upNotes">Notas de la versión (lo que verá cada dueño en su aviso)</label><textarea class="sm-in" id="upNotes" rows="5" placeholder="Qué mejora, qué arregla…"></textarea>
      <div class="sm-row"><button type="button" class="sm-btn" id="upDraft">${icon('scroll-text')} Proponer notas</button><span class="help" id="upDraftHelp"></span></div></div>
    <div class="sm-f" style="margin-top:14px"><div class="lbl">Qué viaja además del sistema (el sistema va siempre)</div><div id="upGroups"><div class="sm-empty">Cargando…</div></div></div>
    <div class="sm-row" style="margin-top:16px"><button type="button" class="sm-btn pri" id="upBuild">${icon('microscope')} Construir y verificar</button><button type="button" class="sm-btn go" id="upPublish" disabled>${icon('rocket')} Publicar…</button><span class="help" id="upHint">Primero se construye y se verifica; publicar es otro paso.</span></div>
    <div class="sm-bar" id="upBar" hidden><i></i></div><div class="sm-log" id="upLog" hidden tabindex="0" aria-label="Registro de la construcción"></div>
    <div id="upResult" style="margin-top:12px" aria-live="polite"></div>
  </section>
  <section class="sm-card"><h3>${icon('package')} Versiones construidas <span class="n" id="upTotals"></span><span class="sp"></span><button type="button" class="sm-btn" id="upPrune" hidden>${icon('eraser')} Liberar espacio</button></h3>
    <p class="sub">Viven en esta central (fuera de la web y de GitHub). Lo publicado sigue disponible en el Bytgon Cloud aunque borres aquí su copia.</p>
    <div class="sm-list" id="upReleases"><div class="sm-empty">Cargando…</div></div></section>`;
}
async function loadActualizar() {
  const d = await api('release-info');
  if (!d.ok && !d.current_version) { $('#upStats').innerHTML = `<div class="sm-stat"><small>No se pudo leer</small><span>${esc(d.error || '')}</span></div>`; $('#upReleases').innerHTML = '<div class="sm-empty">—</div>'; return; }
  S.info = d; $('#smWhere').textContent = 'central · v' + d.current_version;
  $('#upStats').innerHTML = `<div class="sm-stat"><small>Esta central</small><b>v${esc(d.current_version)}</b><span>lo que hay instalado aquí</span></div>
    <div class="sm-stat"><small>Última publicada</small><b>${d.last_published ? 'v' + esc(d.last_published) : '—'}</b><span>${d.last_published ? 'lo que tienen las instalaciones al día' : 'todavía no has publicado ninguna'}</span></div>
    <div class="sm-stat"><small>Próxima</small><b>v${esc(d.next_version)}</b><span>${d.last_published && Number(d.current_version) - Number(d.last_published) > 1 ? 'lleva dentro todo lo instalado desde la v' + esc(d.last_published) : 'el número que se propone'}</span></div>`;
  $('#upCloud').innerHTML = d.publish_token_set ? note('ok', 'cloud', `<b>Lista para publicar.</b> Clave de publicación configurada · ${esc(String(d.cloud_url || '').split('://').pop())}`)
    : note('warn', 'lock', `<b>Falta la clave de publicación.</b> Se puede construir y verificar, pero no publicar: añade <code>BYTGON_CLOUD_PUBLISH_TOKEN=…</code> (la misma clave que tiene el Bytgon Cloud) al <code>.env</code> de la central y reinicia el servicio.`);
  const v = $('#upVersion'); if (!v.value) v.value = d.next_version; $('#upVerHelp').textContent = 'Se propone la v' + d.next_version + '.';
  if (!server227()) { $('#upDraft').hidden = true; $('#upDraftHelp').textContent = '«Proponer notas» y «qué cambia» llegan al reiniciar Bytgon.'; } else { $('#upDraft').hidden = false; $('#upDraftHelp').textContent = 'Junta los títulos de lo instalado desde la última publicada; revísalas antes de publicar.'; }
  paintUpGroups(d.groupsMeta || {}); paintReleases(d.releases || []);
}
function paintUpGroups(gm) {
  const st = (S.inv && S.inv.groups) || {}; if (!S.upGroups) { S.upGroups = {}; for (const [id, g] of Object.entries(gm)) S.upGroups[id] = !!(g.def && g.def.clean); }
  $('#upGroups').innerHTML = Object.entries(gm).map(([id, g]) => { const n = (st[id] && st[id].files) || 0; const has = !S.inv || n > 0; return sw(`data-ug="${esc(id)}"`, esc(g.label), esc(g.desc || '') + (id === 'web' ? ' <span class="warnt">Ojo: es tu portada personal; pisaría la de cada instalación.</span>' : ''), S.inv ? plural(n, 'archivo', 'archivos') : '', has && !!S.upGroups[id], !has); }).join('') || '<div class="sm-empty">Sin grupos opcionales.</div>';
}
function upVersion() { const v = $('#upVersion').value.trim(); if (!VER.test(v)) { toast('Versión no válida: usa un número como 226 o 226.1', { kind: 'warn' }); $('#upVersion').focus(); return null; } return v; }
async function buildRelease() {
  const version = upVersion(); if (!version) return; if (!(await guard())) return;
  const bB = $('#upBuild'), bP = $('#upPublish'); bB.disabled = true; bP.disabled = true; S.built = null; $('#upResult').innerHTML = '';
  const d = await api('release-build', { version, notes: $('#upNotes').value, groups: S.upGroups || {} });
  if (!d.ok || !d.id) { bB.disabled = false; return toast('No se pudo empezar: ' + (d.error || ''), { kind: 'bad', ms: 7000 }); }
  follow('up', d.id, { bar: $('#upBar'), log: $('#upLog'), step: 2, onDone: (j) => {
    bB.disabled = false;
    if (j.state === 'done' && j.result) { S.built = j.result; paintBuilt(j.result); bP.disabled = false; $('#upHint').textContent = 'Construida y verificada: revisa qué cambia y publica.'; toast('v' + j.result.version + ' construida y verificada', { kind: 'ok' }); loadActualizar(); }
    else { $('#upResult').innerHTML = note('bad', 'circle-alert', `<b>No se ha construido.</b> ${esc(j.error || 'falló')}`); if (j.result && j.result.scan) renderScan($('#upResult'), j.result.scan, buildRelease); toast(j.error || 'la construcción falló', { kind: 'bad', ms: 7000 }); }
  } });
}
function paintBuilt(r) {
  const files = (r.filesList || []).map((f) => `${f.path}  ${(f.size / 1024).toFixed(1)} KB  ${String(f.sha256).slice(0, 10)}`).join('\n');
  $('#upResult').innerHTML = `<div class="sm-item ok">${icon('circle-check')}<div class="b"><b>v${esc(r.version)} lista y verificada</b>
      <small>${esc(r.name)} · ${plural(r.files, 'archivo', 'archivos')} · ${fmtMB(r.size)} · sha256 <span class="mono">${esc(shortSha(r.sha256))}</span> · ${r.verify ? r.verify.checked + ' guiones comprobados' : ''}${r.sanFiles ? ' · ' + r.sanFiles + ' saneados' : ''}${r.changelog ? ' · notas en ' + esc(r.changelog) : ''}</small>
      <div id="upDiff"></div>
      <details style="margin-top:6px"><summary>Ver los ${r.files} archivos</summary><div class="sm-files">${esc(files)}</div></details></div></div>`;
  loadDiff(r.version, $('#upDiff'));
}
async function loadDiff(version, host) {
  if (!host) return; if (!server227()) { host.innerHTML = '<small>Qué cambia respecto a la versión anterior se verá aquí al reiniciar Bytgon.</small>'; return; }
  host.innerHTML = '<small>Comparando con la versión publicada anterior…</small>';
  const d = await api('release-diff', undefined, { version }); if (!d.ok) { host.innerHTML = `<small>No se ha podido comparar: ${esc(d.error || '')}</small>`; return; }
  if (!d.against) { host.innerHTML = `<small>${esc(d.note || 'No hay una versión publicada anterior con la que comparar.')}</small>`; return; }
  const lst = (title, arr, n, fmt) => (n ? `<details><summary>${title} (${n})</summary><div class="sm-files">${esc(arr.map(fmt).join('\n'))}${n > arr.length ? '\n… y ' + (n - arr.length) + ' más' : ''}</div></details>` : '');
  host.innerHTML = `<div class="sm-diff" data-against="${esc(d.against)}"><div class="add"><b>${d.counts.added}</b><small>nuevos</small></div><div class="chg"><b>${d.counts.changed}</b><small>cambiados</small></div><div class="rem"><b>${d.counts.removed}</b><small>dejan de viajar</small></div><div><b>${d.same}</b><small>iguales</small></div></div>
    <small>Respecto a la v${esc(d.against)}, la versión publicada anterior. Lo nuevo y lo cambiado suman ${fmtMB(d.bytes_changed)}.${d.counts.removed ? ' Lo que deja de viajar no se borra en las instalaciones: se queda como está (o se guarda aparte, si está en la lista de retirados).' : ''}</small>
    ${lst('Nuevos', d.added, d.counts.added, (f) => f.path + '  ' + fmtMB(f.size))}${lst('Cambiados', d.changed, d.counts.changed, (f) => f.path + '  ' + fmtMB(f.was) + ' → ' + fmtMB(f.size))}${lst('Dejan de viajar', d.removed, d.counts.removed, (f) => f.path)}`;
}
async function publishVersion(version) {
  if (!version) return; if (!(await guard())) return;
  if (S.info && !S.info.publish_token_set) return toast('Falta la clave de publicación en el .env de la central (y reiniciar el servicio).', { kind: 'warn', ms: 7000 });
  const pass = $('#upPass').value;
  const yes = await confirm({ title: '¿Publicar la v' + version + ' para todas las instalaciones?', text: pass ? 'Con contraseña: cada instalación la pedirá antes de actualizarse.' : 'Sin contraseña: cualquier instalación podrá actualizarse al pulsar.', detail: 'Cada dueño verá el aviso en su panel y decide cuándo aplicarla. Una versión publicada no se retira con un clic.', ok: 'Publicar la v' + version, cancel: 'Todavía no' });
  if (!yes) return;
  const bB = $('#upBuild'), bP = $('#upPublish'); bB.disabled = true; bP.disabled = true;
  const d = await api('release-publish', { version, password: pass, notes: $('#upNotes').value || undefined });
  if (!d.ok || !d.id) { bB.disabled = false; bP.disabled = !S.built; return toast('No se pudo publicar: ' + (d.error || ''), { kind: 'bad', ms: 8000 }); }
  follow('up', d.id, { bar: $('#upBar'), log: $('#upLog'), step: 2, onDone: (j) => {
    bB.disabled = false; bP.disabled = !S.built;
    if (j.state === 'done' && j.result) { const r = j.result; $('#upPass').value = ''; const n = r.notified;
      $('#upResult').innerHTML = `<div class="sm-item ok">${icon('circle-check')}<div class="b"><b>v${esc(r.version)} publicada para todas las instalaciones</b>${r.requires_password ? ' <span class="sm-pill">' + icon('lock') + ' con contraseña</span>' : ''}
        <small>${fmtMB(r.size)} en ${r.parts} partes · sha256 <span class="mono">${esc(shortSha(r.sha256))}</span></small>
        ${n ? `<small>Aviso enviado al momento (solo el aviso: cada dueño decide si actualiza y cuándo): ${n.done.filter((x) => x.ok).length} de ${n.targets} instalaciones${n.pending ? ' (' + n.pending + ' sin responder aún)' : ''}. Las que no lo reciban lo verán al abrir su panel.</small><div style="margin-top:6px">${n.done.map((x) => `<span class="sm-pill ${x.ok ? 'ok' : 'warn'}">${esc(x.domain || x.seed_id || '')} · ${esc(x.code || (x.ok ? 'recibido' : 'sin respuesta'))}</span>`).join(' ')}</div>` : ''}</div></div>`;
      toast('v' + r.version + ' publicada', { kind: 'ok', ms: 6000 }); loadActualizar(); S.loaded.instalaciones = false; }
    else { $('#upResult').innerHTML = note('bad', 'circle-alert', `<b>No se ha publicado.</b> ${esc(j.error || 'falló')}`); toast(j.error || 'no se pudo publicar', { kind: 'bad', ms: 8000 }); }
  } });
}
function paintReleases(list) {
  const total = list.reduce((a, r) => a + (r.size || 0), 0); $('#upTotals').textContent = list.length ? '· ' + list.length + ' · ' + fmtMB(total) : ''; $('#upPrune').hidden = list.length < 2;
  if (!list.length) { $('#upReleases').innerHTML = '<div class="sm-empty">Todavía no hay ninguna. Construye la primera arriba.</div>'; return; }
  $('#upReleases').innerHTML = list.map((r) => { const link = cloudBase() + '/cloud/update/' + r.version; return `<div class="sm-item ${r.published ? 'ok' : ''}" data-rel="${esc(r.version)}">${icon(r.published ? 'circle-check' : 'package')}<div class="b"><b>v${esc(r.version)}</b> ${r.published ? `<span class="sm-pill ok">publicada ${esc(fmtDate(r.published.at))}</span>${r.published.requires_password ? ' <span class="sm-pill">' + icon('lock') + ' contraseña</span>' : ''}` : '<span class="sm-pill">sin publicar</span>'}
      <small>${fmtMB(r.size)} · ${r.files || '?'} archivos · construida ${esc(fmtDate(r.built_at || r.mtime))} · sha256 <span class="mono">${esc(shortSha(r.sha256))}</span></small>
      ${r.notes ? `<div class="notes">${esc(String(r.notes).slice(0, 400))}</div>` : ''}${r.published ? `<small>Página pública (notas y descarga manual): <a href="${esc(link)}" target="_blank" rel="noopener" class="mono">${esc(link)}</a></small>` : ''}</div>
      <div class="acts">${r.published ? `<button type="button" class="sm-btn ic" data-ra="link" title="Copiar el enlace público" aria-label="Copiar el enlace público de la v${esc(r.version)}">${icon('link')}</button>` : ''}<button type="button" class="sm-btn ic" data-ra="diff" title="Qué cambió respecto a la anterior" aria-label="Qué cambió en la v${esc(r.version)}">${icon('list')}</button><button type="button" class="sm-btn ic" data-ra="pub" title="${r.published ? 'Volver a publicar' : 'Publicar'}" aria-label="Publicar la v${esc(r.version)}">${icon('rocket')}</button><button type="button" class="sm-btn ic" data-ra="dl" title="Descargar el zip" aria-label="Descargar la v${esc(r.version)}">${icon('download')}</button><button type="button" class="sm-btn ic danger" data-ra="del" title="Borrar de esta central" aria-label="Borrar la v${esc(r.version)} de esta central">${icon('trash-2')}</button></div></div>`; }).join('');
}
async function releaseAction(a, version) {
  const r = ((S.info && S.info.releases) || []).find((x) => x.version === version); if (!r) return;
  if (a === 'link') return copy(cloudBase() + '/cloud/update/' + version, 'Enlace copiado');
  if (a === 'pub') return publishVersion(version);
  if (a === 'dl') return fetchDownload('/api/replica?action=release-download&version=' + encodeURIComponent(version), 'bytgon-update-' + version + '.zip');
  if (a === 'diff') { const body = el('<div><small>Comparando…</small></div>'); dialog({ title: 'Qué cambió en la v' + version, body, width: 640 }); return loadDiff(version, body); }
  if (a === 'del') { const yes = await confirm({ title: '¿Borrar la v' + version + ' de esta central?', text: 'Se borra el zip (' + fmtMB(r.size) + ').' + (r.published ? ' Lo publicado en el Bytgon Cloud sigue disponible.' : ' No está publicada: si la borras habrá que construirla otra vez.'), ok: 'Borrar', cancel: 'Cancelar', danger: true }); if (!yes) return; const d = await api('release-delete', { version }); if (!d.ok) return toast('No se pudo borrar: ' + (d.error || ''), { kind: 'bad' }); toast('Borrada de esta central.', { kind: 'ok' }); loadActualizar(); }
}
/** Liberar espacio: marcar varias copias y borrarlas a la vez. Nunca solo: lo decide quien pulsa. */
async function pruneDialog(kind) {
  const rel = kind === 'releases'; const list = (rel ? ((S.info && S.info.releases) || []) : S.seeds).slice();
  const key = (x) => (rel ? x.version : x.name); const body = el('<div></div>'); const marked = new Set();
  const paint = () => { const bytes = list.filter((x) => marked.has(key(x))).reduce((a, x) => a + (x.size || 0), 0);
    body.innerHTML = `<p class="muted" style="margin-bottom:10px">${rel ? 'Se borra el zip de esta central. Lo publicado sigue en el Bytgon Cloud, y de cada versión se conserva la lista de archivos para poder comparar.' : 'Se borra el zip de la semilla de esta central. Los enlaces de siembra que apunten a ella dejarán de funcionar.'}</p>
      <div class="sm-row" style="margin-bottom:10px"><button type="button" class="sm-btn" data-pa="old">Marcar todas menos las 3 últimas</button><button type="button" class="sm-btn" data-pa="none">Desmarcar</button></div>
      <div data-list>${list.map((x) => sw(`data-k="${esc(key(x))}"`, rel ? 'v' + esc(x.version) : esc(x.name), rel ? (x.published ? 'publicada ' + esc(fmtDate(x.published.at)) : 'sin publicar · construida ' + esc(fmtDate(x.built_at || x.mtime))) : esc(fmtDate(x.mtime)), fmtMB(x.size), marked.has(key(x)))).join('')}</div>
      <p style="margin-top:12px"><b data-sum>${marked.size ? plural(marked.size, 'marcada', 'marcadas') + ' · ' + fmtMB(bytes) : 'Nada marcado'}</b></p>`; };
  paint();
  body.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.pa === 'old') { marked.clear(); list.slice(3).forEach((x) => marked.add(key(x))); paint(); } else if (b.dataset.pa === 'none') { marked.clear(); paint(); } else if (b.dataset.k != null) { if (marked.has(b.dataset.k)) marked.delete(b.dataset.k); else marked.add(b.dataset.k); paint(); } });
  const v = await dialog({ title: 'Liberar espacio', sub: rel ? 'Versiones construidas en esta central' : 'Semillas guardadas en esta central', body, width: 560, buttons: [{ label: 'Cancelar', value: null }, { label: 'Borrar las marcadas', value: 'go', danger: true, onClick: () => { if (!marked.size) { toast('No hay nada marcado.', { kind: 'warn' }); return false; } return true; } }] });
  if (v !== 'go' || !marked.size) return;
  let done = 0, bytes = 0; for (const x of list) { if (!marked.has(key(x))) continue; const d = rel ? await api('release-delete', { version: x.version }) : await api('semilla-delete', { name: x.name }); if (d.ok) { done++; bytes += x.size || 0; } }
  toast(done ? 'Borradas ' + done + ' · liberados ' + fmtMB(bytes) : 'No se ha borrado nada.', { kind: done ? 'ok' : 'warn', ms: 5000 }); if (rel) loadActualizar(); else loadSeeds();
}
function bindActualizar() {
  bindSwitches($('#upGroups'), (b) => { S.upGroups[b.dataset.ug] = b.getAttribute('aria-checked') === 'true'; });
  $('#upBuild').onclick = buildRelease; $('#upPublish').onclick = () => publishVersion((S.built && S.built.version) || upVersion());
  $('#upPrune').onclick = () => pruneDialog('releases');
  $('#upDraft').onclick = async () => { const d = await api('release-notes-draft'); if (!d.ok || !d.items) return toast('No se pudo: ' + (d.error || ''), { kind: 'bad' }); if (!d.text) return toast('No hay nada instalado después de la última versión publicada.', { ms: 5000 }); const t = $('#upNotes'); if (t.value.trim() && !(await confirm({ title: '¿Sustituir las notas que has escrito?', text: 'Se pondrán los títulos de ' + plural(d.items.length, 'versión instalada', 'versiones instaladas') + ' desde la v' + (d.since || '—') + '.', ok: 'Sustituir', cancel: 'Dejar las mías' }))) return; t.value = d.text; t.focus(); toast('Notas propuestas: revísalas antes de publicar.', { kind: 'ok' }); };
  $('#upReleases').addEventListener('click', (e) => { const b = e.target.closest('[data-ra]'); if (b) releaseAction(b.dataset.ra, b.closest('[data-rel]').dataset.rel); });
}

/* ═════════════════════════════ SEMILLAS ═════════════════════════════ */
const PRESETS = [['clean', 'globe', 'Oficial limpia', 'La versión para el mundo: sistema, documentación y registros de cambios, saneada (sin tus correos ni tu Firebase), con su manual de bienvenida y su portada genérica.'], ['friend', 'gift', 'Para un amigo', 'Igual de limpia, pensada para regalar: tu amigo la planta y en minutos tiene SU Bytgon con todas tus mejoras.'], ['backup', 'save', 'Respaldo completo', 'TU copia de seguridad: el sistema, todo lo opcional y tus datos (chats, memoria, medios). Sin sanear. Los secretos (.env, claves) nunca viajan en un zip: cópialos aparte.']];
function viewSemillas() {
  return `<h2>Semillas</h2>
  <p class="lead">Una semilla es tu Bytgon listo para nacer en otro sitio: el sistema entero con tus mejoras y sin tus cosas. Antes de empaquetarse pasa el escáner de secretos, la comprobación de todo su código y un ensayo de arranque real.</p>
  <div data-fresco></div>
  <section class="sm-card"><h3>${icon('egg')} Crear una semilla</h3>
    <div class="sm-presets" role="radiogroup" aria-label="Tipo de semilla" id="sdPresets">${PRESETS.map(([id, ic, t, d]) => `<button type="button" class="sm-preset" role="radio" aria-checked="${id === S.preset}" data-preset="${id}"><b>${icon(ic)} ${t}</b><small>${d}</small></button>`).join('')}</div>
    <div class="sm-f"><div class="lbl">Grupos opcionales</div><div id="sdGroups"><div class="sm-empty">Inventariando el árbol… (la primera vez puede tardar un poco)</div></div></div>
    <div style="margin-top:12px">${sw('id="sdSan"', 'Sanear datos personales del código', 'Retira lo tuyo incrustado en el código (correos, dominio, configuración propia) y lo cuenta en SANEADO.md', '', true)}${sw('id="sdEnsayo"', 'Ensayo de arranque real', 'Monta la semilla en una carpeta temporal, arranca su servidor de verdad y comprueba que responde', '', true)}</div>
    <div class="sm-grid2" style="margin-top:12px"><div class="sm-f"><label for="sdLic">Licencia</label><select class="sm-in" id="sdLic"><option value="none" selected>Sin licencia (por ahora)</option><option value="mit">MIT</option><option value="apache2">Apache 2.0</option></select></div>
      <div class="sm-f"><label for="sdCredit">Créditos</label><input class="sm-in" id="sdCredit" value="Bytgon" autocomplete="off"></div></div>
    <div class="sm-row" style="margin-top:16px"><button type="button" class="sm-btn pri" id="sdCreate">${icon('house:sprout')} Crear mi semilla</button><span class="help" id="sdPlan" aria-live="polite"></span></div>
    <div class="sm-bar" id="sdBar" hidden><i></i></div><div class="sm-log" id="sdLog" hidden tabindex="0" aria-label="Registro de la creación"></div><div id="sdResult" style="margin-top:12px" aria-live="polite"></div>
  </section>
  <section class="sm-card"><h3>${icon('archive')} Semillas guardadas <span class="n" id="sdTotals"></span><span class="sp"></span><button type="button" class="sm-btn" id="sdPrune" hidden>${icon('eraser')} Liberar espacio</button></h3>
    <p class="sub">Viven en esta central (fuera de la web y de GitHub). Descárgalas por aquí y compártelas como quieras.</p>
    <div class="sm-list" id="sdList"><div class="sm-empty">Cargando…</div></div></section>`;
}
async function loadInventory() { if (S.inv) return S.inv; const d = await api('inventory'); if (d.ok && d.cats) { S.inv = d; return d; } return d; }
function paintSeedGroups() {
  const gm = (S.inv && S.inv.groupsMeta) || {}; const host = $('#sdGroups'); if (!host) return;
  host.innerHTML = Object.entries(gm).map(([id, g]) => { const st = (S.inv.groups && S.inv.groups[id]) || { files: 0, bytes: 0 }; const on = S.groups[id] !== undefined ? S.groups[id] : !!(g.def && g.def[S.preset]); S.groups[id] = on && st.files > 0; return sw(`data-g="${esc(id)}"`, esc(g.label), esc(g.desc || ''), st.files + ' · ' + fmtMB(st.bytes), S.groups[id], !st.files); }).join('') || '<div class="sm-empty">Sin grupos opcionales.</div>';
}
const seedOpts = () => ({ preset: S.preset, groups: { ...S.groups }, sanitize: $('#sdSan').getAttribute('aria-checked') === 'true', licencia: $('#sdLic').value, credit: $('#sdCredit').value });
const refreshPlan = debounce(async () => { if (!S.inv) return; const d = await api('plan', seedOpts()); const p = $('#sdPlan'); if (!p) return; p.textContent = d.ok ? `Saldrán ${d.files} archivos (${fmtMB(d.bytes)}) + ${d.generated.length} generados (${d.generated.join(', ')})` : ''; }, 400);
async function loadSemillas() {
  const inv = await loadInventory(); if (!inv.ok) { $('#sdGroups').innerHTML = `<div class="sm-empty">${inv.not_local ? 'Las semillas nacen en tu central (un servidor o tu ordenador): abre este laboratorio desde ella.' : 'No se pudo leer el inventario: ' + esc(inv.error || '')}</div>`; $('#sdCreate').disabled = true; }
  else { paintSeedGroups(); refreshPlan(); if (S.info) paintUpGroups(S.info.groupsMeta || {}); }
  loadSeeds();
}
async function loadSeeds() {
  const d = await api('semillas'); S.seeds = (d.ok && d.semillas) || [];
  const tot = S.seeds.reduce((a, s) => a + (s.size || 0), 0); const t = $('#sdTotals'); if (t) t.textContent = S.seeds.length ? '· ' + S.seeds.length + ' · ' + fmtMB(tot) : ''; const pr = $('#sdPrune'); if (pr) pr.hidden = S.seeds.length < 2;
  const host = $('#sdList'); if (host) host.innerHTML = S.seeds.length ? S.seeds.map((s) => `<div class="sm-item" data-seed="${esc(s.name)}">${icon('egg')}<div class="b"><b>${esc(s.name)}</b><small>${fmtMB(s.size)} · ${esc(fmtDate(s.mtime))}</small></div><div class="acts"><button type="button" class="sm-btn" data-sa="dl">${icon('download')} Descargar</button><button type="button" class="sm-btn ic danger" data-sa="del" title="Borrar" aria-label="Borrar ${esc(s.name)}">${icon('trash-2')}</button></div></div>`).join('') : '<div class="sm-empty">Aún no hay semillas. Crea la primera arriba.</div>';
  fillSeedSelect();
}
async function createSeed() {
  if (!(await guard())) return; const b = $('#sdCreate'); b.disabled = true; $('#sdResult').innerHTML = '';
  const d = await api('start', { ...seedOpts(), ensayo: $('#sdEnsayo').getAttribute('aria-checked') === 'true' });
  if (!d.ok || !d.id) { b.disabled = false; return toast('No se pudo empezar: ' + (d.error || ''), { kind: 'bad', ms: 7000 }); }
  follow('seed', d.id, { bar: $('#sdBar'), log: $('#sdLog'), step: 3, onDone: (j) => {
    b.disabled = false;
    if (j.state === 'done' && j.result && j.result.pack) { const r = j.result;
      $('#sdResult').innerHTML = `<div class="sm-item ok" data-seed="${esc(r.pack.name)}">${icon('circle-check')}<div class="b"><b>${esc(r.pack.name)}</b><small>${r.pack.files} archivos · ${fmtMB(r.pack.bytes)} · ${r.verify ? r.verify.checked + ' guiones comprobados' : ''}${r.ensayo ? ' · arranca en ' + r.ensayo.seconds + ' s' : ''}${r.pack.sanFiles ? ' · ' + r.pack.sanFiles + ' archivos saneados' : ''}</small></div><div class="acts"><button type="button" class="sm-btn pri" data-sa="dl">${icon('download')} Descargar</button></div></div>`;
      toast('Semilla creada y verificada', { kind: 'ok' }); loadSeeds(); }
    else { $('#sdResult').innerHTML = note('bad', 'circle-alert', `<b>No se ha creado.</b> ${esc(j.error || 'falló')}`); if (j.result && j.result.scan) renderScan($('#sdResult'), j.result.scan, createSeed); toast(j.error || 'la creación falló', { kind: 'bad', ms: 7000 }); }
  } });
}
async function seedAction(a, name) {
  if (a === 'dl') return fetchDownload('/api/replica?action=download&name=' + encodeURIComponent(name), name);
  if (a === 'del') { const s = S.seeds.find((x) => x.name === name); const yes = await confirm({ title: '¿Borrar esta semilla?', text: name + (s ? ' (' + fmtMB(s.size) + ')' : '') + '. El zip se elimina de la central; los enlaces de siembra que apunten a ella dejarán de funcionar.', ok: 'Borrar', cancel: 'Cancelar', danger: true }); if (!yes) return; const d = await api('semilla-delete', { name }); if (!d.ok) return toast('No se pudo borrar: ' + (d.error || ''), { kind: 'bad' }); toast('Semilla borrada.', { kind: 'ok' }); loadSeeds(); }
}
function bindSemillas() {
  $('#sdPresets').addEventListener('click', (e) => { const b = e.target.closest('[data-preset]'); if (!b) return; S.preset = b.dataset.preset; S.groups = {}; $$('#sdPresets [data-preset]').forEach((x) => x.setAttribute('aria-checked', x === b ? 'true' : 'false')); $('#sdSan').setAttribute('aria-checked', S.preset !== 'backup' ? 'true' : 'false'); paintSeedGroups(); refreshPlan(); });
  bindSwitches($('#sdGroups'), (b) => { S.groups[b.dataset.g] = b.getAttribute('aria-checked') === 'true'; refreshPlan(); });
  for (const id of ['sdSan', 'sdEnsayo']) $('#' + id).onclick = (e) => { const b = e.currentTarget; b.setAttribute('aria-checked', b.getAttribute('aria-checked') === 'true' ? 'false' : 'true'); if (id === 'sdSan') refreshPlan(); };
  $('#sdLic').onchange = refreshPlan; $('#sdCredit').onchange = refreshPlan; $('#sdCreate').onclick = createSeed; $('#sdPrune').onclick = () => pruneDialog('seeds');
  const acts = (e) => { const b = e.target.closest('[data-sa]'); if (b) seedAction(b.dataset.sa, b.closest('[data-seed]').dataset.seed); };
  $('#sdList').addEventListener('click', acts); $('#sdResult').addEventListener('click', acts);
}

/* ═════════════════════════════ PLANTAR ═════════════════════════════ */
const seg = (id, opts, cur, label) => `<div class="sm-seg" id="${id}" role="group" aria-label="${label}">${opts.map((o) => `<button type="button" aria-pressed="${String(o) === String(cur)}" data-v="${o}">${o}</button>`).join('')}</div>`;
function viewPlantar() {
  return `<h2>Plantar</h2>
  <p class="lead">Que una semilla nazca en un servidor nuevo. Los tres caminos acaban igual: el servidor instala lo que hace falta, queda vivo en <code>http://SU-IP/</code> y enseña <b>un enlace con el pase de instalación</b>; quien lo abre escribe su correo y ya está dentro.</p>
  <section class="sm-card"><h3>${icon('egg')} Qué se planta</h3>
    <div class="sm-grid2"><div class="sm-f"><label for="plSeed">Semilla</label><select class="sm-in" id="plSeed"><option value="">— crea una semilla primero —</option></select></div>
      <div class="sm-f"><label for="plDominio">Dominio (opcional)</label><input class="sm-in" id="plDominio" placeholder="mibytgon.com" autocomplete="off" inputmode="url"></div></div>
    <div class="sm-row" style="margin-top:12px"><div class="sm-f"><div class="lbl">El enlace vale (días)</div>${seg('plDias', [1, 7, 30], 7, 'Días de validez')}</div><div class="sm-f"><div class="lbl">Usos</div>${seg('plUsos', [1, 3, 10], 3, 'Número de usos')}</div><span class="sp"></span><span class="sm-pill" id="plSsh">…</span></div>
  </section>
  <section class="sm-card"><h3>${icon('house:sprout')} Tres caminos</h3><div class="sm-ways">
    <div class="sm-way"><b>A · Una sola línea</b><p>Para quien tiene la consola web del proveedor o un SSH abierto: pegar, Intro y esperar. Al final el propio servidor escribe su dirección.</p>
      <button type="button" class="sm-btn pri" id="plTicket">${icon('ticket')} Crear enlace de siembra</button><div class="sm-copy" id="plCmd" hidden tabindex="0"></div><div class="sm-row"><button type="button" class="sm-btn" id="plCopyCmd" hidden>${icon('copy')} Copiar el comando</button><span class="help" id="plCmdInfo"></span></div></div>
    <div class="sm-way"><b>B · Sin terminal: cloud-init</b><p>Al CREAR el servidor, pega este texto en el campo «user data / cloud-init» del proveedor. Cuando encienda, Bytgon ya vive. Necesita el enlace de siembra (camino A).</p>
      <textarea class="sm-in mono" id="plCloud" rows="6" readonly placeholder="crea primero el enlace de siembra (A)" style="font-size:13px"></textarea><div class="sm-row"><button type="button" class="sm-btn" id="plCopyCloud">${icon('copy')} Copiar cloud-init</button></div></div>
    <div class="sm-way"><b>C · Lo planto yo por SSH</b><p>Escribe la dirección, el usuario y la contraseña (o la clave privada) del servidor nuevo: la central sube la semilla y ejecuta el instalador allí, con el registro en vivo. La contraseña no se guarda.</p>
      <div class="sm-f"><label for="plHost">Dirección del servidor</label><input class="sm-in" id="plHost" placeholder="IP o nombre" autocomplete="off"></div>
      <div class="sm-grid2" style="grid-template-columns:1fr 1fr"><div class="sm-f"><label for="plPort">Puerto</label><input class="sm-in" id="plPort" value="22" inputmode="numeric"></div><div class="sm-f"><label for="plUser">Usuario</label><input class="sm-in" id="plUser" value="root" autocomplete="off"></div></div>
      <div class="sm-f"><label for="plPass">Contraseña</label><input class="sm-in" id="plPass" type="password" autocomplete="new-password"></div>
      <div class="sm-f"><label for="plKey">…o la clave privada SSH (sin frase de paso)</label><textarea class="sm-in mono" id="plKey" rows="2" style="font-size:13px;min-height:60px"></textarea></div>
      <div class="sm-f"><label for="plDir">Carpeta de destino</label><input class="sm-in" id="plDir" value="/opt/bytgon" autocomplete="off"></div>
      <div class="sm-row"><button type="button" class="sm-btn" id="plCheck">${icon('search')} Probar conexión</button><button type="button" class="sm-btn pri" id="plSow">${icon('house:sprout')} Plantar ahora</button></div><div class="help" id="plCheckMsg" aria-live="polite"></div></div>
  </div><div class="sm-bar" id="plBar" hidden><i></i></div><div class="sm-log" id="plLog" hidden tabindex="0" aria-label="Registro de la siembra"></div><div id="plResult" style="margin-top:12px" aria-live="polite"></div></section>
  <section class="sm-card"><h3>${icon('ticket')} Enlaces de siembra creados</h3><p class="sub">Cada enlace: su semilla, cuándo caduca, cuántas veces se ha usado y los servidores que avisaron al nacer.</p><div class="sm-list" id="plTickets"><div class="sm-empty">Cargando…</div></div></section>`;
}
function fillSeedSelect() { const sel = $('#plSeed'); if (!sel) return; const cur = sel.value; sel.innerHTML = S.seeds.length ? S.seeds.map((s) => `<option value="${esc(s.name)}">${esc(s.name)} (${fmtMB(s.size)})</option>`).join('') : '<option value="">— crea una semilla primero —</option>'; if (cur && S.seeds.some((s) => s.name === cur)) sel.value = cur; }
const segVal = (id) => { const b = $('#' + id + ' [aria-pressed="true"]'); return b ? b.dataset.v : ''; };
async function loadPlantar() { if (!S.seeds.length) await loadSeeds(); else fillSeedSelect(); loadTickets(); }
async function loadTickets() {
  const d = await api('tickets'); const host = $('#plTickets'); if (!host) return;
  if (!d.ok || !d.tickets) { host.innerHTML = `<div class="sm-empty">${esc(d.error || '—')}</div>`; return; }
  const sshOk = !!(d.ssh && d.ssh.ssh && d.ssh.scp); const pill = $('#plSsh'); pill.className = 'sm-pill ' + (sshOk ? 'ok' : 'warn'); pill.textContent = sshOk ? 'la central puede plantar por SSH' : 'la central no tiene ssh/scp';
  host.innerHTML = d.tickets.length ? d.tickets.map((t) => `<div class="sm-item" data-ticket="${esc(t.id)}">${icon('ticket')}<div class="b"><b>${esc(t.label || t.seed)}</b> <span class="sm-pill ${t.status === 'activo' ? 'ok' : 'bad'}">${esc(t.status)}</span>
      <small>${esc(t.seed)} · ${t.downloads}/${t.maxUses} usos · caduca ${esc(fmtDate(t.expiresAt))}</small>${t.links ? `<div class="sm-copy" style="margin-top:8px" tabindex="0">${esc(t.links.comando)}</div>` : ''}
      ${(t.sprouts || []).map((s) => `<small>${icon('house:sprout')} <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a> · ${esc(fmtDate(s.at))}${s.node ? ' · Node ' + esc(s.node) : ''}</small>`).join('')}</div>
      <div class="acts">${t.links ? `<button type="button" class="sm-btn ic" data-ta="copy" title="Copiar el comando" aria-label="Copiar el comando">${icon('copy')}</button>` : ''}<button type="button" class="sm-btn ic danger" data-ta="del" title="Borrar el enlace" aria-label="Borrar el enlace">${icon('trash-2')}</button></div></div>`).join('') : '<div class="sm-empty">Aún no hay enlaces. Crea uno con el camino A.</div>';
  S.tickets = d.tickets;
}
const plDestino = () => ({ host: $('#plHost').value.trim(), port: $('#plPort').value.trim() || '22', user: $('#plUser').value.trim() || 'root', dir: $('#plDir').value.trim() || '/opt/bytgon', dominio: $('#plDominio').value.trim() });
function bindPlantar() {
  for (const id of ['plDias', 'plUsos']) $('#' + id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; $$('#' + id + ' button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); });
  $('#plTicket').onclick = async () => { const seed = $('#plSeed').value; if (!seed) return toast('Crea (o elige) una semilla primero.', { kind: 'warn' }); const b = $('#plTicket'); b.disabled = true;
    const d = await api('ticket', { seed, dias: segVal('plDias'), usos: segVal('plUsos'), origin: location.origin, dominio: $('#plDominio').value.trim(), label: 'enlace · ' + seed.replace(/^semilla-bytgon-/, '').replace(/\.zip$/, '') }); b.disabled = false;
    if (!d.ok || !d.ticket) return toast('No se pudo crear: ' + (d.error || ''), { kind: 'bad' });
    S.ticket = d; $('#plCmd').textContent = d.ticket.links.comando; $('#plCmd').hidden = false; $('#plCopyCmd').hidden = false; $('#plCmdInfo').textContent = `Vale ${segVal('plDias')} días y ${segVal('plUsos')} usos · central: ${d.ticket.base}`; $('#plCloud').value = d.cloud_init || '';
    toast('Enlace de siembra creado: cópialo y pégalo en la consola del servidor.', { kind: 'ok', ms: 5000 }); loadTickets(); };
  $('#plCopyCmd').onclick = () => copy($('#plCmd').textContent, 'Comando copiado'); $('#plCopyCloud').onclick = () => ($('#plCloud').value ? copy($('#plCloud').value, 'cloud-init copiado') : toast('Crea primero el enlace de siembra (camino A).', { kind: 'warn' }));
  $('#plCheck').onclick = async () => { const dst = plDestino(); if (!dst.host) return toast('Escribe la dirección del servidor.', { kind: 'warn' }); const m = $('#plCheckMsg'); m.textContent = 'Probando…'; const d = await api('plantar-check', dst);
    if (!d.ok || !d.tcp) { m.textContent = d.error || 'No se pudo probar.'; return; } m.innerHTML = (d.tcp.ok ? `<span class="sm-pill ok">${esc(dst.host)}:${esc(dst.port)} responde (${d.tcp.ms} ms)</span>` : `<span class="sm-pill bad">${esc(dst.host)}:${esc(dst.port)} no responde</span> ${esc(d.tcp.error || '')} — ¿la dirección es correcta?, ¿tiene el SSH abierto?`) + ((d.ssh && d.ssh.ssh && d.ssh.scp) ? '' : ' · a la central le falta ssh/scp'); };
  $('#plSow').onclick = async () => { const seed = $('#plSeed').value; if (!seed) return toast('Crea (o elige) una semilla primero.', { kind: 'warn' }); const dst = plDestino(); if (!dst.host) return toast('Escribe la dirección del servidor.', { kind: 'warn' });
    const password = $('#plPass').value, privateKey = $('#plKey').value.trim(); if (!password && !privateKey) return toast('Hace falta la contraseña o la clave privada de ese servidor.', { kind: 'warn' });
    if (!(await confirm({ title: '¿Plantar en ' + dst.user + '@' + dst.host + '?', text: 'Se subirá «' + seed + '» a ' + dst.dir + ' y en ese servidor se instalarán Node, el servicio, nginx y el cortafuegos.', ok: 'Plantar', cancel: 'Cancelar' }))) return;
    const b = $('#plSow'); b.disabled = true; $('#plResult').innerHTML = ''; const d = await api('plantar-ssh', { ...dst, seed, password, privateKey, origin: location.origin }); $('#plPass').value = '';
    if (!d.ok || !d.id) { b.disabled = false; return toast('No se pudo empezar: ' + (d.error || ''), { kind: 'bad', ms: 7000 }); }
    follow('plant', d.id, { bar: $('#plBar'), log: $('#plLog'), every: 1500, step: 1.2, onDone: (j) => { b.disabled = false;
      if (j.state === 'done' && j.result) { const r = j.result; $('#plResult').innerHTML = `<div class="sm-item ok">${icon('circle-check')}<div class="b"><b>Bytgon vive en <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a></b><small>${r.setupUrl ? 'Dale a su dueño ESTE enlace: lleva su pase de instalación, y solo con él se crea el acceso. Lo abre, escribe su correo y entra.' : 'Su dueño abre esa dirección, escribe su correo y entra.'}${r.httpsUrl ? ' Con micrófono: ' + esc(r.httpsUrl) + ' (acepta el aviso una vez).' : ''}</small>${r.setupUrl ? `<div class="sm-copy" style="margin-top:8px" tabindex="0">${esc(r.setupUrl)}</div>` : ''}</div></div>`; toast('Plantado: Bytgon ya vive en ' + r.url, { kind: 'ok', ms: 7000 }); loadTickets(); }
      else { $('#plResult').innerHTML = note('bad', 'circle-alert', `<b>No se ha plantado.</b> ${esc(j.error || 'falló')}`); toast(j.error || 'la siembra falló', { kind: 'bad', ms: 7000 }); } } }); };
  $('#plTickets').addEventListener('click', async (e) => { const b = e.target.closest('[data-ta]'); if (!b) return; const id = b.closest('[data-ticket]').dataset.ticket; const t = (S.tickets || []).find((x) => x.id === id); if (!t) return;
    if (b.dataset.ta === 'copy') return copy(t.links.comando, 'Comando copiado');
    if (!(await confirm({ title: '¿Borrar este enlace de siembra?', text: 'Dejará de funcionar para quien lo tenga.', ok: 'Borrar', cancel: 'Cancelar', danger: true }))) return; const d = await api('ticket-delete', { id }); if (!d.ok) return toast('No se pudo borrar: ' + (d.error || ''), { kind: 'bad' }); toast('Enlace borrado.', { kind: 'ok' }); loadTickets(); });
}

/* ═════════════════════════════ INSTALACIONES ═════════════════════════════ */
function viewInstalaciones() {
  return `<h2>Instalaciones</h2><p class="lead">Cada Bytgon plantado se apunta en el Bytgon Cloud con un identificador anónimo y avisa cuando reclama una versión. Sin credenciales ni datos personales.</p>
  <section class="sm-card"><h3>${icon('radio-tower')} Quién reclama tus actualizaciones <span class="n" id="inInfo"></span><span class="sp"></span><button type="button" class="sm-btn" id="inReload">${icon('refresh-cw')} Actualizar</button></h3><div id="inBody"><div class="sm-empty">Consultando el Cloud…</div></div></section>`;
}
async function loadInstalaciones() {
  const host = $('#inBody'); const info = $('#inInfo'); info.textContent = ''; host.innerHTML = '<div class="sm-empty">Consultando el Cloud…</div>';
  const d = await api('release-claims');
  if (d.code === 'no-token') { host.innerHTML = note('warn', 'lock', 'Sin clave de publicación el Cloud no contesta: configura <code>BYTGON_CLOUD_PUBLISH_TOKEN</code> en el <code>.env</code> de la central para ver tus instalaciones.'); return; }
  if (!d.seeds && !d.claims) { host.innerHTML = `<div class="sm-empty">No se pudo consultar: ${esc(d.error || '')}</div>`; return; }
  const seeds = d.seeds || [], claims = d.claims || []; const by = new Map();
  for (const s of seeds) { const id = s.seed_id || s.id; if (id) by.set(id, { ...s, seed_id: id, claims: [] }); }
  for (const c of claims) { const id = c.seed_id || c.id; if (!id) continue; if (!by.has(id)) by.set(id, { seed_id: id, domain: c.domain, ip: c.ip, version: c.version_from, claims: [] }); by.get(id).claims.push(c); }
  const rows = [...by.values()].map((s) => { s.claims.sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))); const last = s.claims[0]; return { id: s.seed_id, me: !!(d.self_seed_id && s.seed_id === d.self_seed_id), domain: s.domain || '—', ip: s.ip || (last && last.ip) || '—', version: s.version || s.current || (last && last.version_from) || '—', last, notify: s.notify || null, beat: s.last_seen || s.updated_at || s.seen_at || s.registered_at || s.created_at || '' }; })
    .sort((a, b) => String((b.last && b.last.at) || b.beat).localeCompare(String((a.last && a.last.at) || a.beat)));
  info.textContent = '· ' + plural(rows.length, 'instalación', 'instalaciones') + ' · ' + plural(claims.length, 'reclamación', 'reclamaciones') + ((d.errors || []).length ? ' · avisos: ' + d.errors.join(' · ') : '');
  const latest = S.info && S.info.last_published;
  host.innerHTML = (rows.length ? `<div class="sm-inst">${rows.map((r) => `<div class="sm-item"><div class="b"><b>${esc(r.domain)}</b> ${r.me ? '<span class="sm-pill blue" title="Esta misma central: se apunta en el Cloud como cualquier instalación, pero nunca se actualiza sola">esta central</span>' : ''} <span class="sm-pill ${latest && String(r.version) === String(latest) ? 'ok' : ''}">v${esc(r.version)}</span></div>
      <dl><dt>Identificador</dt><dd class="mono" title="${esc(r.id)}">${esc(String(r.id).slice(0, 8))}</dd><dt>Dirección</dt><dd class="mono">${esc(r.ip)}</dd><dt>Última reclamación</dt><dd>${r.last ? 'v' + esc(r.last.version || '?') + ' · ' + esc(ago(r.last.at)) : '—'}</dd><dt>Último aviso</dt><dd>${r.notify ? 'v' + esc(r.notify.version) + ' · ' + (r.notify.ok ? 'recibido' : 'sin respuesta' + (r.notify.code ? ' (' + esc(r.notify.code) + ')' : '')) + ' · ' + esc(ago(r.notify.at)) : '—'}</dd><dt>Latido</dt><dd title="${esc(r.beat)}">${esc(ago(r.beat))}</dd></dl></div>`).join('')}</div>` : '<div class="sm-empty">Todavía ninguna instalación se ha apuntado en el Cloud. Cuando una abra su panel, aparecerá aquí.</div>')
    + ((d.attempts || []).length ? `<details style="margin-top:10px"><summary>Intentos fallidos y descargas manuales (${d.attempts.length})</summary><div class="sm-files">${esc(d.attempts.slice(0, 80).map((a) => [ago(a.at), a.ip || '—', a.seed_id ? String(a.seed_id).slice(0, 8) : '—', 'v' + (a.version || '—'), a.reason || ''].join('  ·  ')).join('\n'))}</div></details>` : '<p class="muted" style="margin-top:12px;font-size:13px">Solo aparecen las instalaciones que hablan con el Bytgon Cloud (nacidas de una semilla v170 o posterior y con salida a internet).</p>');
}

/* ═════════════════════════════ QUÉ VIAJA ═════════════════════════════ */
const CATS = [['system', 'Sistema Bytgon', 'va siempre, en toda semilla y en toda actualización'], ['optional', 'Grupos opcionales', 'los eliges tú al crear o al publicar'], ['docs', 'Documentación', ''], ['runtime', 'Tus datos', 'solo en el respaldo completo'], ['secret', 'Secretos', 'no viajan jamás'], ['heavy', 'Peso muerto', 'nunca hace falta'], ['otros', 'Sin clasificar', 'no viajan: revísalos']];
function viewViaja() {
  return `<h2>Qué viaja</h2><p class="lead">Todo el árbol de esta central, clasificado por el manifiesto: qué es sistema, qué son tus datos y qué no sale nunca. Y lo que ya no es parte de Bytgon: se guarda aparte, no se borra.</p>
  <section class="sm-card"><h3>${icon('package')} Inventario <span class="n" id="vjInfo"></span></h3><div id="vjCats"><div class="sm-empty">Inventariando el árbol…</div></div>
    <details style="margin-top:8px"><summary>Sin clasificar (<span id="vjOtrosN">…</span>)</summary><div class="sm-files" id="vjOtros">…</div></details></section>
  <section class="sm-card"><h3>${icon('archive')} Guardado aparte</h3><p class="sub">Cuando una herramienta antigua se sustituye por otra mejor, la antigua no se borra: deja de viajar y cada instalación la mueve a <code>.archivo/</code> (una carpeta que ni se sirve ni viaja), con un índice para devolverla a su sitio. Solo se aparta lo que está exactamente como se repartió.</p><div data-fresco></div><div id="vjAparte"><div class="sm-empty">Cargando…</div></div></section>`;
}
async function loadViaja() {
  const inv = await loadInventory();
  if (inv.ok && inv.cats) { const max = Math.max(1, ...Object.values(inv.cats).map((c) => c.bytes || 0)); $('#vjInfo').textContent = '· ' + inv.total + ' archivos';
    $('#vjCats').innerHTML = CATS.filter(([k]) => inv.cats[k]).map(([k, l, n]) => { const c = inv.cats[k]; return `<div class="sm-cat"><div class="nm"><b>${l}</b>${n ? `<small>${n}</small>` : ''}</div><div class="bar"><i style="width:${Math.max(2, Math.round((c.bytes || 0) / max * 100))}%"></i></div><div class="nn">${c.files} · ${fmtMB(c.bytes)}</div></div>`; }).join('');
    $('#vjOtrosN').textContent = (inv.cats.otros && inv.cats.otros.files) || 0; $('#vjOtros').textContent = (inv.otros || []).map((o) => '/' + o.path).join('\n') || '— nada: todo clasificado —'; }
  else $('#vjCats').innerHTML = `<div class="sm-empty">No se pudo leer el inventario: ${esc(inv.error || '')}</div>`;
  loadAparte();
}
async function loadAparte() {
  const host = $('#vjAparte'); const d = await ret('estado');
  if (d.status === 404) { host.innerHTML = '<div class="sm-empty">Esta parte llega al reiniciar Bytgon.</div>'; return; }
  if (!d.lotes && !d.pendientes) { host.innerHTML = `<div class="sm-empty">No se pudo leer: ${esc(d.error || '')}</div>`; return; }
  S.fresco = d.fresco || S.fresco; paintFresco();
  const row = (p) => `${p.path}${p.size ? '  ' + fmtMB(p.size) : ''}${p.why ? '\n    ' + p.why : ''}`; const files = (arr) => `<div class="sm-files">${esc(arr.map(row).join('\n'))}</div>`;
  let guardados = 0; (d.lotes || []).forEach((l) => { guardados += (l.items || []).length; });
  let h = `<div class="sm-row" style="margin-bottom:12px"><span class="sm-pill">${d.lista} en la lista de retirados</span><span class="sm-pill">${guardados} guardados aparte aquí</span>${d.pendientes.length ? `<span class="sm-pill blue">${d.pendientes.length} pendientes</span>` : ''}${d.cambiados.length ? `<span class="sm-pill">${d.cambiados.length} se quedan (los cambiaste)</span>` : ''}${d.conservados.length ? `<span class="sm-pill">${d.conservados.length} devueltos por ti</span>` : ''}</div>`;
  if (d.central) h += `<p class="muted" style="margin-bottom:10px;font-size:13.5px">Esta es la central que publica: aquí lo retirado lo mueve el instalador de cada versión. Lo que se queda en su sitio porque es tuyo (${d.pendientes.length}) <b>ya no viaja</b> en semillas ni actualizaciones.</p>`;
  if (d.pendientes.length && !d.central) h += `<div class="sm-item"><div class="b"><b>Pendientes de guardar aparte</b><small>Se hace solo unos minutos después de arrancar; o ahora.</small>${files(d.pendientes)}</div><div class="acts"><button type="button" class="sm-btn pri" id="vjNow">${icon('archive')} Guardar aparte ahora</button></div></div>`;
  else if (d.pendientes.length) h += `<details><summary>Lo que se queda en su sitio en esta central (${d.pendientes.length})</summary>${files(d.pendientes)}</details>`;
  if (d.cambiados.length) h += `<details><summary>Se quedan porque los has cambiado (${d.cambiados.length})</summary>${files(d.cambiados)}<p class="muted" style="font-size:13px;margin-top:6px">Para apartarlos igualmente: <code>node scripts/retirar.mjs --aplicar --forzar ruta</code></p></details>`;
  if (d.conservados.length) h += `<details><summary>Los devolviste a su sitio: no se vuelven a retirar (${d.conservados.length})</summary>${files(d.conservados)}</details>`;
  h += '<div class="sm-list" style="margin-top:10px">' + ((d.lotes || []).length ? d.lotes.map((l) => (l.manual ? `<div class="sm-item">${icon('archive')}<div class="b"><b class="mono">${esc(d.carpeta + '/' + l.lote)}</b><small>Guardado a mano por una versión anterior${l.indice ? ' · su INDICE.md dice qué es cada cosa y de dónde venía' : ''}</small></div></div>`
    : `<div class="sm-item" data-lote="${esc(l.lote)}">${icon('archive')}<div class="b"><b class="mono">${esc(d.carpeta + '/' + l.lote)}</b><small>${plural(l.items.length, 'archivo', 'archivos')} · al llegar a la v${esc(l.version || '?')}${l.at ? ' · ' + esc(fmtDate(l.at)) : ''}</small><details><summary>Ver los ${l.items.length} archivos</summary>${files(l.items)}</details></div><div class="acts"><button type="button" class="sm-btn" data-undo>${icon('history')} Devolver a su sitio</button></div></div>`)).join('') : '<div class="sm-empty">Aquí no hay nada guardado aparte todavía.</div>') + '</div>';
  if (d.permitidos) h += `<p class="muted" style="font-size:13px;margin-top:10px">El escáner tiene ${plural(d.permitidos, 'hallazgo marcado', 'hallazgos marcados')} por ti como «no es un secreto» (<code>.bytgon-sync/semilla-permitidos.json</code>).</p>`;
  host.innerHTML = h;
  const now = $('#vjNow', host); if (now) now.onclick = async () => { now.disabled = true; const r = await ret('aplicar', {}); toast(r.archivados ? (r.archivados.length ? 'Guardados aparte ' + r.archivados.length + ' archivos (nada se ha borrado).' : 'No había nada que guardar aparte.') : 'No se pudo: ' + (r.error || ''), { kind: r.archivados ? 'ok' : 'bad', ms: 6000 }); loadAparte(); };
  $$('[data-undo]', host).forEach((b) => { b.onclick = async () => { const lote = b.closest('[data-lote]').dataset.lote; if (!(await confirm({ title: '¿Devolver a su sitio los archivos de ' + lote + '?', text: 'No se pisa nada: si en el sitio ya hay otro archivo, ese se queda. Lo que devuelvas no se volverá a retirar.', ok: 'Devolver', cancel: 'Cancelar' }))) return; b.disabled = true; const r = await ret('deshacer', { lote }); toast(r.devueltos ? 'Devueltos ' + r.devueltos.length + ' archivos' + ((r.ocupados || []).length ? ' · ' + r.ocupados.length + ' se quedan en el lote (su sitio está ocupado)' : '') : 'No se pudo: ' + (r.error || ''), { kind: r.devueltos ? 'ok' : 'bad', ms: 6000 }); loadAparte(); }; });
}

/* ═════════════════════════════ GUÍA ═════════════════════════════ */
function viewGuia() {
  return `<h2>Guía</h2><section class="sm-card sm-guide">
    <p><b>Plantar un Bytgon nuevo, sin terminal:</b> en <a href="#/plantar">Plantar</a> creas un enlace de siembra (una línea para la consola del proveedor), o el texto de cloud-init para pegarlo al crear el servidor, o lo plantas tú por SSH desde aquí.</p>
    <p><b>Con el zip a mano:</b></p>
    <ol><li><code>unzip semilla-bytgon-*.zip -d /opt/bytgon && cd /opt/bytgon</code></li><li><code>sudo bash scripts/instalar-bytgon.sh</code> — instala Node 22 y npm si faltan, las dependencias, el servicio, nginx en el puerto 80 y el cortafuegos.</li><li>Abre el enlace que enseña al terminar (<code>http://SU-IP/setup.html?token=…</code>: lleva el pase de instalación), escribe tu correo y «Crear mi acceso y entrar». La IA se conecta después, desde el panel.</li></ol>
    <p>¿Perdiste el enlace? <code>sudo bash scripts/instalar-bytgon.sh --enlace</code></p>
    <p><b>¿Dirección, dominio, HTTPS?</b> Con la IP basta: queda en <code>http://SU-IP/</code>. Para micrófono y cámara, <code>https://SU-IP/</code> (certificado propio: acepta el aviso una vez). Y si un día le apuntas un dominio, Bytgon crea el HTTPS de verdad él solo.</p>
    <p>Cada semilla lleva dentro <b>README_BYTGON.md</b> con todo esto, <b>.env.example</b> y <b>SANEADO.md</b>. En Windows o Mac: <code>npm install</code> y <code>node server.js</code>.</p>
    <p><b>Actualizar las que ya existen:</b> en <a href="#/actualizar">Actualizar</a> construyes la versión, miras qué cambia y la publicas. Cada instalación ve «Nueva versión disponible» en su panel; al aceptar descarga, verifica, guarda una copia, aplica, reinicia y comprueba — y vuelve atrás sola si algo falla. Nunca se pisan <code>.env</code>, memoria, historial ni datos de su dueño.</p>
    <p><b>Lo que nunca viaja:</b> tus claves y tu <code>.env</code>, tus conversaciones, tu memoria y tus archivos. Antes de construir, un escáner repasa todo lo que va a salir y para la construcción si ve algo con pinta de clave.</p></section>`;
}

/* ═════════════════════════════ arranque ═════════════════════════════ */
const VIEWS = { actualizar: [viewActualizar, bindActualizar, loadActualizar], semillas: [viewSemillas, bindSemillas, loadSemillas], plantar: [viewPlantar, bindPlantar, loadPlantar], instalaciones: [viewInstalaciones, () => { $('#inReload').onclick = loadInstalaciones; }, loadInstalaciones], viaja: [viewViaja, null, loadViaja], guia: [viewGuia, null, null] };
function route() {
  let t = (location.hash.match(/^#\/([a-z]+)/) || [])[1]; if (!VIEWS[t]) t = 'actualizar'; S.tab = t;
  for (const [id] of TABS) { const sec = $('#v-' + id); if (sec) sec.hidden = id !== t; }
  $$('#smNav a, #smTabs a').forEach((a) => { if (a.dataset.tab === t) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  document.title = (TABS.find((x) => x[0] === t) || [])[1] + ' · Semilla Lab · Bytgon';
  if (!S.loaded[t]) { S.loaded[t] = true; const load = VIEWS[t][2]; if (load) load(); }
  window.scrollTo(0, 0);
}
function moreMenu(anchor) {
  menu([{ label: 'Recargar los datos', icon: 'refresh-cw', run: () => { S.inv = null; S.loaded = {}; S.loaded[S.tab] = true; const load = VIEWS[S.tab][2]; if (load) load(); if (S.tab !== 'actualizar') loadActualizar(); } }, { label: theme.isNight() ? 'Pasar a modo día' : 'Pasar a modo noche', icon: theme.isNight() ? 'sun' : 'moon', run: toggleTheme },
    { sep: true }, { label: 'Versión clásica del Semilla Lab', icon: 'history', run: () => { location.href = '/seed-lab-classic.html'; } }, { label: 'Files Lab', icon: 'folder', run: () => { location.href = '/files-lab.html'; } }, { label: 'Ir al panel', icon: 'send', run: () => { location.href = '/admin.html?chat=1'; } }], { anchor, align: 'end' });
}
function toggleTheme() { theme.toggle(); $('#smTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); }
window.SemillaLabBoot = async function ({ token }) {
  S.token = token;
  $('#smNav').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}">${icon(ic)} ${t}</a>`).join('');
  $('#smTabs').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}" aria-label="${t}">${icon(ic)}<span>${SHORT[id] || t}</span></a>`).join('');
  $('#smTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); $('#smTheme').onclick = toggleTheme; $('#smMore').innerHTML = icon('ellipsis-vertical'); $('#smMore').onclick = (e) => moreMenu(e.currentTarget);
  $('#smMain').innerHTML = TABS.map(([id]) => `<section class="sm-view" id="v-${id}" hidden>${VIEWS[id][0]()}</section>`).join('');
  for (const [id] of TABS) { const bind = VIEWS[id][1]; if (bind) bind(); }
  document.body.classList.add('ready');
  window.addEventListener('hashchange', route); route();
  /* lo que hace falta en más de una pestaña, sin bloquear la primera pintura */
  if (S.tab !== 'actualizar') loadActualizar();
  ret('fresco').then((f) => { if (f && f.seguro !== undefined) { S.fresco = f; paintFresco(); } });
  loadInventory().then((inv) => { if (inv && inv.ok && S.info) paintUpGroups(S.info.groupsMeta || {}); });
};

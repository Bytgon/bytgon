// assets/nexus/app.js — Bytgon Nexus · Proveedores 3 (v209) · concha (barra, carril, pestañas), arranque y las vistas
// Inicio · Proveedores · Modelos. Cuentas vive en cuentas.js, Medios en medios.js, Enrutado en rutas.js, Uso y Salud en uso.js.
// v209: el ⭐ Bytgon Router es siempre lo primero y lo resaltado; la suite funciona también en su propia ventana (/nexus.html).
// Cada vista es una función que devuelve HTML a partir del estado del servidor; los botones llevan data-act y un único
// oyente en la vista los despacha (así repintar no acumula oyentes ni pierde ninguno).
import { $, $$, el, esc, icon, toast, confirm, prompt as ask, dialog, menu, debounce, copyText, installTooltips } from '/assets/studio-kit/kit.js?v=2550';
import { app, VIEWS, BUILD, ACTS, on, keysCall, refresh, load, act, loadModels, go, post, useInChat, askAgent, changed, isFav, toggleFav, brand, brandOfModel, prov, provLabel, connected, money, tok, dur, ago, plural, chip, empty, skeleton, ext, statusOf, store } from './core.js?v=2550';
import * as CU from './cuentas.js?v=2550';
import * as RU from './rutas.js?v=2550';
import * as US from './uso.js?v=2550';
import * as ME from './medios.js?v=2550';

const view = () => $('#pvView');

/* ───────── concha ───────── */
function planPill() {
  const c = app.data && app.data.chatgpt; if (!c || !c.accounts.length) return '';
  const a = c.accounts.find((x) => x.active) || c.accounts[0];
  if (c.connected && a.limited_at) return `<button class="pv-pill warn" data-go="cuentas" title="Tu plan de ChatGPT llegó a su límite ${esc(ago(a.limited_at))}"><i class="dot"></i><span class="lg">Plan de ChatGPT: límite</span><span class="sh">Plan: límite</span></button>`;
  if (c.connected) return `<button class="pv-pill ok" data-go="cuentas" title="${esc(a.email || '')}"><i class="dot"></i><span class="lg">Plan de ChatGPT</span><span class="sh">Plan</span></button>`;
  return `<button class="pv-pill bad" data-go="cuentas" title="${esc(c.reason || '')}"><i class="dot"></i><span class="lg">Plan de ChatGPT: reconectar</span><span class="sh">Plan: reconectar</span></button>`;
}
function routerPill() {
  const br = prov('bytgon_router'); const R = app.router; const bal = R && R.connected && R.live && R.live.balance_fmt;
  if (br && br.configured) return `<button class="pv-pill gold" data-go="cuentas" title="Bytgon API Router: el principal"><i class="dot"></i><span class="lg">Router${bal ? ' · ' + esc(bal) : ' conectado'}</span><span class="sh">Router</span></button>`;
  return `<button class="pv-pill gold off" data-go="cuentas" title="Conecta el Bytgon API Router: una cuenta y un saldo para todo">${icon('star')}<span class="lg">Conectar el Router</span><span class="sh">Router</span></button>`;
}
function renderTop() {
  const n = connected().length; const bad = app.data ? app.data.providers.filter((p) => statusOf(p).kind === 'bad').length : 0;
  $('#pvTop').innerHTML = `
    <div class="pv-brand"><div class="logo">${icon('plug')}</div><span>Nexus</span><small>Proveedores</small></div>
    <div class="mid">${app.data ? `${routerPill()}<button class="pv-pill ${bad ? 'bad' : n ? 'ok' : 'warn'}" data-go="proveedores"><i class="dot"></i><span class="lg">${n ? plural(n, 'proveedor conectado', 'proveedores conectados') : 'Ningún proveedor conectado'}${bad ? ' · ' + bad + ' con problemas' : ''}</span><span class="sh">${n ? plural(n, 'conectado', 'conectados') : 'Sin conectar'}</span></button>${planPill()}` : ''}</div>
    <div class="right">
      <button class="sk-btn sm" data-act="health-run" data-tip="Comprueba que cada proveedor conectado responde (no gasta nada)" ${app.health.running ? 'disabled' : ''}>${icon(app.health.running ? 'loader-circle' : 'activity')}<span>${app.health.running ? 'Comprobando…' : 'Comprobar todo'}</span></button>
      ${app.embed ? `<a class="sk-ib" href="/nexus.html${esc(location.hash || '')}" target="bytgon-nexus" rel="noopener" aria-label="Abrir en su propia ventana" data-tip="Abrir Proveedores en su propia ventana">${icon('external-link')}</a>` : `<a class="sk-btn sm ghost pv-topanel" href="/admin.html" data-tip="Volver al panel de Bytgon">${icon('arrow-left')}<span>Panel</span></a>`}
      <button class="sk-ib" data-act="reload" aria-label="Actualizar" data-tip="Actualizar">${icon('refresh-cw')}</button>
      <button class="sk-ib" id="pvTheme" data-act="theme" aria-label="Cambiar entre día y noche" data-tip="Día / noche">${icon('sun-moon')}</button>
    </div>`;
}
function badges() { const c = app.data && app.data.chatgpt; const out = {}; if (c && c.accounts.length && !c.connected) out.cuentas = '!'; const bad = app.data ? app.data.providers.filter((p) => statusOf(p).kind === 'bad').length : 0; if (bad) out.salud = bad; if (app.routingDirty || app.failoverDirty) out.enrutado = '•'; return out; }
function renderNav() {
  const b = badges();
  const btn = (v, short) => `<button type="button" class="${app.view === v.id ? 'on' : ''}" data-go="${v.id}" ${app.view === v.id ? 'aria-current="page"' : ''}>${icon(v.ic)}<span>${esc(short && v.s ? v.s : v.l)}</span>${b[v.id] ? `<span class="n">${esc(b[v.id])}</span>` : ''}</button>`;
  $('#pvRail').innerHTML = VIEWS.map((v) => btn(v, false)).join('');
  $('#pvTabs').innerHTML = VIEWS.map((v) => btn(v, true)).join('');
}
const PAGES = { inicio: viewInicio, cuentas: CU.view, proveedores: viewProveedores, modelos: viewModelos, medios: ME.view, enrutado: RU.view, uso: US.viewUso, salud: US.viewSalud };
function renderView() {
  const root = view(); const keep = root.scrollTop;
  if (app.stale || (!app.data && app.loadError)) root.innerHTML = `<div class="pv-page">${staleOrError()}</div>`;
  else if (!app.data) root.innerHTML = `<div class="pv-page">${skeleton(5)}</div>`;
  else root.innerHTML = `<div class="pv-page">${(PAGES[app.view] || viewInicio)()}</div>`;
  root.scrollTop = app._scrollTop ? 0 : keep; app._scrollTop = false;
  const after = { inicio: afterInicio, cuentas: CU.after, medios: ME.after, enrutado: RU.after, uso: US.afterUso, salud: US.afterSalud, modelos: afterModelos }[app.view]; if (after && app.data && !app.stale) after(root);
}
function staleOrError() {
  if (app.stale) return `<div class="pv-banner">${icon('triangle-alert')}<div class="grow"><b>Falta reiniciar Bytgon.</b> Se instaló la versión nueva de Proveedores, pero el servicio sigue con la anterior en memoria. Reinícialo (<span class="pv-mono">sudo systemctl restart bytgon</span>) y vuelve a abrir esta ventana.<div class="acts"><button class="sk-btn sm" data-act="reload">${icon('refresh-cw')}Reintentar</button>${app.embed ? `<button class="sk-btn sm" data-act="classic">${icon('history')}Abrir el panel anterior</button>` : ''}</div></div></div>`;
  return `<div class="pv-banner bad">${icon('circle-alert')}<div class="grow"><b>No se pudo cargar.</b> ${esc(app.loadError || '')}<div class="acts"><button class="sk-btn sm" data-act="reload">${icon('refresh-cw')}Reintentar</button></div></div></div>`;
}
export function render() { renderTop(); renderNav(); renderView(); }
app.hooks.render = render;
app.hooks.go = (v, sub = '') => { if (!VIEWS.some((x) => x.id === v)) v = 'inicio'; const same = app.view === v; app.view = v; app.sub = sub || ''; app._scrollTop = !same; const h = '#/' + v + (sub ? '/' + sub : ''); if (location.hash !== h) { try { history.replaceState(null, '', location.pathname + location.search + h); } catch { location.hash = h; } } render(); };
function fromHash() { const m = /^#\/([a-z]+)(?:\/(.+))?$/.exec(location.hash || ''); if (m && VIEWS.some((x) => x.id === m[1])) { app.view = m[1]; app.sub = m[2] ? decodeURIComponent(m[2]) : ''; } }

/* ───────── Inicio ───────── */
function alerts() {
  const d = app.data; const out = []; const c = d.chatgpt;
  if (d.restart_needed === true || (d.restart_needed === undefined && d.agent_build && d.agent_build !== BUILD) || (d.build && d.build !== BUILD)) out.push(`<div class="pv-banner">${icon('triangle-alert')}<div class="grow"><b>Falta reiniciar Bytgon para estrenar lo nuevo.</b> El panel ya es el de esta versión, pero el agente que está en memoria es el anterior: la norma de «lo seleccionado manda», las vías nuevas de imagen y vídeo y las correcciones entran cuando se reinicie el servicio (<span class="pv-mono">sudo systemctl restart bytgon</span>).</div></div>`);
  if (c.accounts.length && !c.connected) out.push(`<div class="pv-banner bad">${icon('unplug')}<div class="grow"><b>Tu plan de ChatGPT necesita atención.</b> ${esc(c.reason || '')}<div class="acts"><button class="sk-btn sm blue" data-go="cuentas">Ir a Cuentas</button></div></div></div>`);
  const lim = c.accounts.find((a) => a.active && a.limited_at); if (c.connected && lim) out.push(`<div class="pv-banner">${icon('gauge')}<div class="grow"><b>Tu plan de ChatGPT llegó a su límite ${esc(ago(lim.limited_at))}.</b> Puede ser el límite de tu plan o el tope semanal que le pusiste a Bytgon. ${ext(c.usage_url, 'Gestionar uso en ChatGPT')}${d.failover.enabled ? '' : ` · <a href="#/enrutado/respaldo" data-go="enrutado" data-sub="respaldo">Activar un respaldo</a>`}</div></div>`);
  const bad = d.providers.filter((p) => statusOf(p).kind === 'bad'); if (bad.length) out.push(`<div class="pv-banner bad">${icon('circle-alert')}<div class="grow"><b>${bad.length === 1 ? esc(bad[0].label) + ' no responde' : plural(bad.length, 'proveedor no responde', 'proveedores no responden')}.</b> ${esc(bad.map((p) => (p.health && p.health.error) || 'key rechazada').slice(0, 1).join(''))}<div class="acts"><button class="sk-btn sm" data-go="salud">Ver salud</button></div></div></div>`);
  if (!connected().length) out.push(`<div class="pv-banner info">${icon('info')}<div class="grow"><b>Todavía no hay ningún proveedor de IA conectado.</b> El agente no puede responder hasta que conectes uno. Lo más sencillo es el Bytgon API Router (un clic, arriba); también vale una suscripción que ya pagues o una key de cualquier proveedor.<div class="acts"><button class="sk-btn sm" data-go="cuentas">${icon('user-round')}Cuentas y suscripciones</button><button class="sk-btn sm" data-go="proveedores">${icon('key-round')}Añadir una key</button></div></div></div>`);
  return out.join('');
}
function viewInicio() {
  const d = app.data; const u = d.usage; const on = connected(); const c = d.chatgpt; const h = app.host;
  const chatNow = h && h.provider ? `${brand(h.provider, 18)} <span class="pv-ell">${esc(provLabel(h.provider))}${h.model ? ' · ' + esc(h.model) : ''}</span>` : '<span class="pv-dim">Se elige en el selector del chat</span>';
  const auto = d.auto && d.auto.ok ? `${brand(d.auto.provider, 18)} <span class="pv-ell">${esc(d.auto.label || d.auto.provider)} · ${esc(d.auto.model)}</span>` : `<span class="pv-dim">${esc((d.auto && d.auto.reason) || 'Sin proveedor')}</span>`;
  const fixed = Object.keys((d.routing && d.routing.agents) || {}).length;
  return `
    <div class="pv-h"><h1>Proveedores de IA</h1><span class="sub">Con qué piensa tu Bytgon, cuánto gasta y cómo está de salud</span></div>
    ${alerts()}
    ${CU.routerHero({ compact: !!(prov('bytgon_router') && prov('bytgon_router').configured) })}
    <div class="pv-stats">
      <button class="pv-stat" data-go="proveedores"><div class="k">${icon('plug')}Conectados</div><div class="v">${on.length}</div><div class="s">${esc(on.slice(0, 3).map((p) => p.label).join(', ') || 'ninguno todavía')}${on.length > 3 ? '…' : ''}</div></button>
      <button class="pv-stat" data-go="uso"><div class="k">${icon('coins')}Gasto de API · 30 días</div><div class="v">${money(u.cost)}</div><div class="s">${plural(u.calls, 'llamada', 'llamadas')}${u.errors ? ' · ' + plural(u.errors, 'error', 'errores') : ''}</div></button>
      <button class="pv-stat" data-go="${u.plan_calls ? 'uso' : 'cuentas'}"><div class="k">${icon('wallet')}Con suscripciones · 30 días</div><div class="v">${u.plan_calls || '—'}</div><div class="s">${u.plan_calls ? 'llamadas sin gastar saldo de API' : 'usa lo que ya pagas: ver Cuentas'}</div></button>
      <button class="pv-stat" data-go="enrutado"><div class="k">${icon('route')}Enrutado</div><div class="v">${fixed}</div><div class="s">${fixed === 1 ? 'tipo de tarea con modelo fijo' : 'tipos de tarea con modelo fijo'}${d.failover.enabled ? ' · respaldo activo' : ''}</div></button>
    </div>
    <div class="pv-sec"><h2>Ahora mismo</h2>
      <div class="pv-grid two">
        <div class="pv-card"><h3>${icon('message-square')}<span>El chat responde con</span></h3><div class="pv-row" style="min-height:26px">${chatNow}</div><p class="pv-small" style="margin-top:6px">Lo eliges en el selector de la barra lateral del chat; aquí puedes cambiarlo con «Usar en el chat».</p></div>
        <div class="pv-card"><h3>${icon('calendar-clock')}<span>Las tareas en «automático» usan</span></h3><div class="pv-row" style="min-height:26px">${auto}</div><p class="pv-small" style="margin-top:6px">${d.auto && d.auto.ok ? ({ last_used: 'Lo último que funcionó en el chat.', settings: 'Lo fijado en los ajustes del Task Lab.', first_configured: 'El primer proveedor conectado, por orden de preferencia.', task: '' }[d.auto.source && d.auto.source.provider] || '') : 'Conecta un proveedor para que las tareas puedan ejecutarse.'}</p></div>
      </div>
    </div>
    ${medioTeaser()}
    <div class="pv-sec"><h2>Proveedores conectados <span class="c">${on.length}</span><span class="grow"></span><button class="sk-btn xs ghost" data-go="proveedores">Ver todos ${icon('chevron-right')}</button></h2>
      ${on.length ? `<div class="pv-grid">${on.map((p) => { const s = statusOf(p); const us = u.by_provider[p.id]; return `<button class="pv-card" style="text-align:left" data-go="proveedores" data-sub="${esc(p.id)}"><h3>${brand(p.id, 22)}<span>${esc(p.label)}</span><span style="flex:1"></span>${chip(s.text, s.kind)}</h3><p class="pv-small">${p.account ? 'Tu cuenta, sin saldo de API' : plural(p.keys.length, 'key', 'keys')}${us ? ' · ' + plural(us.calls, 'llamada', 'llamadas') + ' · ' + money(us.cost) + ' en 30 días' : ' · sin uso en 30 días'}</p></button>`; }).join('')}</div>` : empty('plug', 'Aquí aparecerán los proveedores que conectes.')}
    </div>
    <div class="pv-sec"><h2>Atajos</h2><div class="pv-row wrap">
      <button class="sk-btn" data-go="cuentas">${icon('user-round')}Cuentas y suscripciones</button>
      <button class="sk-btn" data-go="proveedores">${icon('key-round')}Añadir una key</button>
      <button class="sk-btn" data-go="modelos">${icon('cpu')}Buscar un modelo</button>
      <button class="sk-btn" data-go="medios">${icon('clapperboard')}Imágenes y vídeo: gratis y barato</button>
      <button class="sk-btn" data-act="autodesign" data-tip="El agente mira qué tienes conectado y en qué gastas, y te propone el enrutado">${icon('wand-sparkles')}Que el agente diseñe el enrutado</button>
    </div></div>`;
}

/* en Inicio: una línea de por dónde salen ahora los medios con lo seleccionado (el detalle, en Medios) */
function medioTeaser() {
  const m = app.data.media; if (!m) return '';
  const sel = ME.selectedId(); const now = app.medios && app.medios.nowFor === sel ? app.medios.now : null;
  const cell = (r) => `<div class="pv-mini ${r.state}"><span class="k">${icon(r.icon || 'circle')}${esc(r.label)}</span><span class="v">${r.state === 'ask' ? 'te preguntaré' : (r.state === 'none' || r.state === 'off') ? '—' : esc(r.provider_label || '')}</span><span class="s">${r.state === 'ask' ? 'sin gastar' : esc(r.pocket_text || '')}</span></div>`;
  return `<div class="pv-sec"><h2>Medios con lo seleccionado <span class="grow"></span><button class="sk-btn xs ghost" data-go="medios">Cambiar ${icon('chevron-right')}</button></h2>
    <p class="lead">Con <b>${esc((m.profiles.find((p) => p.id === sel) || {}).label || provLabel(sel))}</b> en el chat, esto es lo que hará cada cosa y de qué bolsillo sale.</p>
    ${now && now.ok ? `<div class="pv-minis">${now.rows.filter((r) => ['vision', 'image', 'video', 'tts'].includes(r.kind)).map(cell).join('')}</div>` : skeleton(1)}</div>`;
}
function afterInicio() { CU.loadRouter(); ME.after(); }

/* ───────── Proveedores ───────── */
const EXTRA_TXT = { account: 'Identificador de cuenta', workspace: 'Workspace (keys de organización)', base: 'Dirección del servidor (por ejemplo http://127.0.0.1:8080/v1)', model: 'Modelo (opcional)' };
const CAP_TXT = { chat: 'chat', tools: 'herramientas', vision: 'visión', image: 'imágenes', reasoning: 'razonamiento', cache: 'caché', web: 'búsqueda web' };
function keyRow(p, k) {
  const st = k.last_ok === true ? chip('verificada ' + ago(k.last_verified_at), 'ok') : k.last_ok === false ? chip('rechazada', 'bad') : '';
  return `<div class="pv-key"><span class="p" title="Solo se muestra el principio y el final">${esc(k.prefix)}</span>${k.primary ? chip('principal', 'blue') : ''}${k.sso ? chip('cuenta conectada', 'gold') : ''}${st}<span class="l" title="${esc(k.last_error || '')}">${esc(k.label || '')}${k.last_ok === false && k.last_error ? ' · ' + esc(k.last_error) : ''}</span>
    <span class="acts">${k.primary ? '' : `<button class="sk-ib sm" data-act="key-primary" data-p="${esc(p.id)}" data-id="${esc(k.id)}" data-tip="Hacerla la principal" aria-label="Hacer principal">${icon('star')}</button>`}<button class="sk-ib sm" data-act="key-verify" data-p="${esc(p.id)}" data-id="${esc(k.id)}" data-tip="Probarla ahora contra el proveedor" aria-label="Verificar">${icon('badge-check')}</button><button class="sk-ib sm" data-act="key-del" data-p="${esc(p.id)}" data-id="${esc(k.id)}" data-tip="Borrar esta key" aria-label="Borrar">${icon('trash-2')}</button></span></div>`;
}
function keysPanel(p) {
  if (p.account) return `<div class="bd"><p class="pv-small pv-muted">${esc(p.note || '')}</p><div class="pv-row wrap"><button class="sk-btn sm blue" data-go="cuentas">${icon('user-round')}${p.configured ? 'Gestionar la cuenta' : 'Conectar mi cuenta'}</button></div></div>`;
  const ex = Object.entries(p.extras || {});
  return `<div class="bd">
    ${p.keys.length ? `<div class="pv-keys">${p.keys.map((k) => keyRow(p, k)).join('')}</div>` : `<p class="pv-small pv-muted">Todavía no hay ninguna key de ${esc(p.label)} en este servidor.</p>`}
    ${p.url_in_model ? '' : `<form class="pv-add" data-form="key-add" data-p="${esc(p.id)}" autocomplete="off"><input class="sk-in mono" type="password" name="key" placeholder="Pega aquí la key" autocomplete="off" spellcheck="false" aria-label="Key nueva de ${esc(p.label)}"><button class="sk-btn primary" type="submit">${icon('plus')}Añadir y verificar</button></form>`}
    ${ex.map(([name, v]) => `<div class="pv-row wrap pv-small" style="margin-top:8px"><span class="pv-muted">${esc(EXTRA_TXT[name] || name)}:</span> <span class="pv-mono">${v.present ? esc(v.prefix) : 'sin poner'}</span><button class="sk-btn xs" data-act="extra" data-p="${esc(p.id)}" data-name="${esc(name)}">${v.present ? 'Cambiar' : 'Poner'}</button></div>`).join('')}
    <p class="pv-xs pv-dim" style="margin:8px 0 0">Las keys se guardan en el archivo <span class="pv-mono">.env</span> de tu servidor (${esc(p.env || '')}); con varias, si una falla se prueba la siguiente. Nunca vuelven enteras al navegador.${p.key_url ? ' ' + ext(p.key_url, 'Conseguir una key') : ''}</p>
    ${p.note && !p.account ? `<p class="pv-small" style="margin-top:8px">${icon('info')} ${esc(p.note)}</p>` : ''}
  </div>`;
}
function provCard(p) {
  const s = statusOf(p); const open = app.pf.open === p.id; const us = app.data.usage.by_provider[p.id];
  const tags = [p.recommended ? chip('principal', 'gold', 'star') : '', p.plan ? chip('tu plan, sin saldo de API', 'blue') : '', p.subscription ? chip('usa tu suscripción', 'blue') : '', p.free ? chip('tiene opción gratis', 'ok') : '', p.oauth && !p.account ? chip('se conecta con tu cuenta') : ''].filter(Boolean).join('');
  const sub = p.configured ? (p.account ? 'Tu cuenta' : plural(p.keys.length, 'key', 'keys')) + (us ? ' · ' + plural(us.calls, 'llamada', 'llamadas') + ' · ' + money(us.cost) : '') : (p.caps || []).map((c) => CAP_TXT[c] || c).join(' · ');
  return `<div class="pv-prov ${open ? 'open' : ''} ${p.recommended ? 'star' : ''}" data-prov="${esc(p.id)}">
    <div class="hd">${brand(p.id, 28)}<div class="t"><b>${esc(p.label)}</b><span>${esc(sub)}</span></div>${chip(s.text, s.kind)}</div>
    ${tags ? `<div class="tags">${tags}</div>` : ''}
    ${open ? keysPanel(p) : ''}
    <div class="ft">
      <button class="sk-btn sm ${open ? 'on' : ''}" data-act="prov-open" data-p="${esc(p.id)}">${icon(p.account ? 'user-round' : 'key-round')}${p.account ? 'Cuenta' : 'Keys'}</button>
      ${p.url_in_model ? '' : `<button class="sk-btn sm" data-go="modelos" data-sub="${esc(p.id)}">${icon('cpu')}Modelos</button>`}
      ${p.configured && !p.url_in_model ? `<button class="sk-btn sm" data-act="use-prov" data-p="${esc(p.id)}">${icon('message-square')}Usar en el chat</button>` : ''}
      ${!p.configured && p.id === 'openrouter' ? `<button class="sk-btn sm blue" data-act="or-connect">${icon('link')}Conectar con mi cuenta</button>` : ''}
      ${!p.configured && p.id === 'bytgon_router' ? `<button class="sk-btn sm blue" data-act="router-connect">${icon('link')}Conectar con un clic</button>` : ''}
    </div></div>`;
}
function viewProveedores() {
  const d = app.data; if (app.sub && prov(app.sub)) { app.pf.open = app.sub; app.sub = ''; }
  const q = app.pf.q.trim().toLowerCase();
  const list = d.providers.filter((p) => (app.pf.show === 'on' ? p.configured : app.pf.show === 'off' ? !p.configured : true) && (!q || p.label.toLowerCase().includes(q) || p.id.includes(q)));
  const first = (a, b) => (b.recommended ? 1 : 0) - (a.recommended ? 1 : 0);   /* v209 · el Router, siempre el primero */
  const on = list.filter((p) => p.configured && !p.url_in_model).sort(first), off = list.filter((p) => !p.configured && !p.url_in_model).sort(first), own = list.filter((p) => p.url_in_model);
  const retired = Object.entries(d.retired || {}).filter(([, r]) => r && r.since);
  return `
    <div class="pv-h"><h1>Proveedores</h1><span class="sub">Claves y cuentas con las que tu agente llama a los modelos</span></div>
    <div class="pv-filters">
      <input class="sk-in" type="search" id="pvProvQ" placeholder="Buscar proveedor…" value="${esc(app.pf.q)}" aria-label="Buscar proveedor">
      <div class="pv-seg" role="tablist">${[['all', 'Todos'], ['on', 'Conectados'], ['off', 'Sin conectar']].map(([v, l]) => `<button type="button" class="${app.pf.show === v ? 'on' : ''}" data-act="prov-show" data-v="${v}">${l}</button>`).join('')}</div>
    </div>
    ${on.length ? `<div class="pv-sec"><h2>Conectados <span class="c">${on.length}</span></h2><div class="pv-grid">${on.map(provCard).join('')}</div></div>` : ''}
    ${off.length ? `<div class="pv-sec"><h2>Disponibles <span class="c">${off.length}</span></h2><div class="pv-grid">${off.map(provCard).join('')}</div></div>` : ''}
    ${!on.length && !off.length && !own.length ? empty('search', 'Ningún proveedor coincide con la búsqueda.') : ''}
    ${own.length ? `<div class="pv-sec"><h2>Tu propio servidor de modelos</h2><p class="lead">Ollama, LM Studio, vLLM o cualquier pasarela compatible con OpenAI. El «modelo» lleva la dirección dentro: <span class="pv-mono">URL|modelo</span>.</p>
      <div class="pv-card"><form class="pv-row wrap" data-form="custom" autocomplete="off">
        <input class="sk-in mono" name="base" style="flex:2 1 220px" placeholder="http://127.0.0.1:11434/v1" aria-label="Dirección del servidor de modelos">
        <input class="sk-in mono" name="model" style="flex:1 1 140px" placeholder="nombre-del-modelo" aria-label="Modelo">
        <input class="sk-in mono" name="key" type="password" style="flex:1 1 140px" placeholder="key (si la pide)" autocomplete="off" aria-label="Key del servidor">
        <button class="sk-btn primary" type="submit">${icon('message-square')}Usar en el chat</button></form>
        <p class="pv-xs pv-dim" style="margin-top:8px">Si la dirección es <span class="pv-mono">api.anthropic.com</span> se usa el formato nativo de Claude. La key, si la pones, se guarda en el servidor como «Custom».</p></div></div>` : ''}
    <div class="pv-sec"><h2>Servicios auxiliares <span class="c">${d.services.filter((s) => s.configured).length} de ${d.services.length}</span></h2><p class="lead">Buscadores, imagen, vídeo y voz que el agente usa como herramientas. Son opcionales; cuáles salen gratis o baratos, en ${`<a href="#/medios" data-go="medios">Medios</a>`}.</p>
      <div class="pv-grid">${d.services.map((s) => `<div class="pv-prov ${app.pf.open === s.id ? 'open' : ''}"><div class="hd">${brand(s.id, 24)}<div class="t"><b>${esc(s.label)}</b><span>${s.configured ? (s.keys.length ? plural(s.keys.length, 'key', 'keys') : 'configurado') : (s.id === 'local_image' ? 'sin dirección' : 'sin key')}</span></div>${chip(s.configured ? 'Conectado' : (s.id === 'local_image' ? 'Sin configurar' : 'Sin key'), s.configured ? 'ok' : '')}</div>${app.pf.open === s.id ? keysPanel({ ...s, extras: s.extras || {}, account: false, url_in_model: false, key_url: null, note: s.id === 'local_image' ? 'Aquí no hace falta key: basta la dirección del servidor. Bytgon le habla con el formato de imágenes de OpenAI (/images/generations).' : null }) : ''}<div class="ft"><button class="sk-btn sm ${app.pf.open === s.id ? 'on' : ''}" data-act="prov-open" data-p="${esc(s.id)}">${icon(s.id === 'local_image' ? 'server' : 'key-round')}${s.id === 'local_image' ? 'Configurar' : 'Keys'}</button></div></div>`).join('')}</div></div>
    ${retired.length ? `<div class="pv-sec"><h2>Retirados</h2>${retired.map(([id, r]) => `<div class="pv-what no">${brand(id, 24)}<div><div class="t">${esc(r.label)}</div><div class="d">${esc(r.note)}</div></div>${r.source ? `<div class="act">${ext(r.source, 'Fuente')}</div>` : '<span></span>'}</div>`).join('')}</div>` : ''}`;
}

/* ───────── Modelos ───────── */
const CAPS = [['', 'Todos'], ['tools', 'Herramientas'], ['vision', 'Visión'], ['reasoning', 'Razonamiento'], ['image', 'Imagen'], ['free', 'Gratis']];
const CAP_IC = { vision: ['eye', 'Entiende imágenes'], tools: ['wrench', 'Usa herramientas'], reasoning: ['lightbulb', 'Razonamiento'], image: ['image', 'Genera imágenes'], web: ['globe', 'Búsqueda web'], video: ['video', 'Vídeo'], audio: ['audio-lines', 'Audio'], cache: ['database', 'Caché de prompt'] };
function modelRow(pid, m) {
  const price = m.plan ? '<span title="Incluido en tu plan">tu plan</span>' : m.price_in != null ? `${money(m.price_in)} / ${money(m.price_out)}<br><span class="pv-dim">por millón</span>` : (m.price_call != null ? money(m.price_call) + '<br><span class="pv-dim">por uso</span>' : '<span class="pv-dim">—</span>');
  const now = app.host && app.host.provider === pid && app.host.model === m.id;
  return `<div class="pv-model"><div class="id">${brandOfModel(m.id, pid, 20)}<div style="min-width:0"><b title="${esc(m.id)}">${esc(m.id)}</b>${m.name && m.name !== m.id ? `<small>${esc(m.name)}</small>` : ''}</div>${now ? chip('en el chat', 'blue') : ''}${m.unverified ? chip('sin comprobar', 'warn') : ''}</div>
    <div class="num">${m.ctx ? tok(m.ctx) + '<br><span class="pv-dim">contexto</span>' : ''}</div><div class="num">${price}</div>
    <div class="caps">${(m.caps || []).filter((c) => CAP_IC[c]).map((c) => `<span data-tip="${CAP_IC[c][1]}">${icon(CAP_IC[c][0])}</span>`).join('')}</div>
    <div class="acts"><button class="sk-ib sm fav ${isFav(pid, m.id) ? 'on' : ''}" data-act="fav" data-id="${esc(m.id)}" data-tip="${isFav(pid, m.id) ? 'Quitar del selector del chat' : 'Añadir al selector del chat'}" aria-label="Favorito">${icon('star')}</button><button class="sk-ib sm" data-act="copy" data-id="${esc(m.id)}" data-tip="Copiar el identificador" aria-label="Copiar">${icon('copy')}</button><button class="sk-ib sm" data-act="model-menu" data-id="${esc(m.id)}" aria-label="Más acciones">${icon('ellipsis-vertical')}</button><button class="sk-btn sm" data-act="use-model" data-id="${esc(m.id)}">Usar</button></div></div>`;
}
function viewModelos() {
  const d = app.data; if (app.sub && prov(app.sub)) { if (app.mf.provider !== app.sub) { app.mf.q = ''; app.mf.cap = ''; } app.mf.provider = app.sub; app.sub = ''; }
  if (!app.mf.provider || !prov(app.mf.provider) || prov(app.mf.provider).url_in_model) app.mf.provider = (app.host && prov(app.host.provider) && !prov(app.host.provider).url_in_model ? app.host.provider : null) || (connected()[0] || d.providers[0]).id;
  const pid = app.mf.provider; const p = prov(pid); const list = app.models[pid]; const q = app.mf.q.trim().toLowerCase(); const cap = app.mf.cap;
  const shown = (list || []).filter((m) => (!q || m.id.toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q)) && (!cap || (cap === 'free' ? (m.price_in === 0 && !m.plan) || /:free$/.test(m.id) : (m.caps || []).includes(cap))));
  const opts = d.providers.filter((x) => !x.url_in_model);
  return `
    <div class="pv-h"><h1>Modelos</h1><span class="sub">El catálogo vivo de cada proveedor, con la credencial de tu servidor</span></div>
    <div class="pv-filters">
      <select class="sk-in" id="pvModProv" style="max-width:260px" aria-label="Proveedor">${opts.filter((x) => x.configured).map((x) => `<option value="${esc(x.id)}" ${x.id === pid ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}<optgroup label="Sin conectar">${opts.filter((x) => !x.configured).map((x) => `<option value="${esc(x.id)}" ${x.id === pid ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</optgroup></select>
      <input class="sk-in" type="search" id="pvModQ" placeholder="Filtrar… (flash, sonnet, :free)" value="${esc(app.mf.q)}" aria-label="Filtrar modelos">
      <button class="sk-btn sm" data-act="models-reload">${icon('refresh-cw')}Recargar</button>
      <span class="pv-small pv-muted">${list ? `${shown.length} de ${list.length}` : ''}</span>
    </div>
    <div class="pv-row wrap" style="margin:0 0 12px">${CAPS.map(([v, l]) => `<button type="button" class="pv-fchip ${cap === v ? 'on' : ''}" data-act="models-cap" data-v="${v}">${l}</button>`).join('')}</div>
    ${app.modelsErr[pid] ? `<div class="pv-banner ${list && list.length ? 'info' : ''}">${icon('info')}<div class="grow">${esc(app.modelsErr[pid])}${!p.configured ? `<div class="acts"><button class="sk-btn sm blue" data-go="${p.account ? 'cuentas' : 'proveedores'}" data-sub="${esc(pid)}">${p.account ? 'Conectar mi cuenta' : 'Añadir una key'}</button></div>` : ''}</div></div>` : ''}
    ${list === undefined ? skeleton(6) : shown.length ? `<div class="pv-models" id="pvModList">${shown.slice(0, 250).map((m) => modelRow(pid, m)).join('')}</div>${shown.length > 250 ? `<p class="pv-small pv-muted" style="margin-top:8px">Se muestran los primeros 250: afina el filtro para ver el resto.</p>` : ''}` : (list.length ? empty('search', 'Ningún modelo coincide con el filtro.') : (app.modelsErr[pid] ? '' : empty('cpu', 'Este proveedor no ha devuelto modelos.')))}`;
}
function afterModelos() { const pid = app.mf.provider; if (app.models[pid] === undefined) loadModels(pid).then(() => { if (app.view === 'modelos' && app.mf.provider === pid) render(); }); }

/* ───────── órdenes ───────── */
on('reload', async () => { app.models = {}; app.modelsErr = {}; app.usage.stats = null; app.usage.plan = null; await load(); render(); });
on('theme', () => { try { window.byToggleTheme(); } catch {} });
on('classic', () => post({ type: 'classic' }));
on('autodesign', () => askAgent('Diseña el enrutado óptimo de modelos: 1) usa provider_status para ver qué proveedores y cuentas tengo; 2) usage_report(30) para ver en qué gasto; 3) list_provider_models de los 2 o 3 proveedores más potentes para elegir modelos exactos (mira precio y contexto; el Bytgon Router es el principal y, si tengo conectada una suscripción, úsala donde convenga porque no gasta saldo de API); 4) aplica set_routing_config asignando a cada tipo de tarea el mejor modelo calidad/precio; 5) explícame el diseño, por qué cada elección y el impacto estimado en coste.'));
on('health-run', () => US.runHealth(false));
on('prov-show', (b) => { app.pf.show = b.dataset.v; render(); });
on('prov-open', (b) => { app.pf.open = app.pf.open === b.dataset.p ? null : b.dataset.p; render(); if (app.pf.open) { const c = $(`[data-prov="${CSS.escape(app.pf.open)}"]`); if (c) c.scrollIntoView({ block: 'nearest' }); } });
on('use-prov', (b) => useInChat(b.dataset.p, ''));
on('key-primary', async (b) => { if (await keysCall('primary', { provider: b.dataset.p, id: b.dataset.id })) { toast('Esa key es ahora la principal', { kind: 'ok' }); await refresh('keys'); } });
on('key-verify', async (b) => { b.disabled = true; const r = await app.call('/api/admin-keys?action=verify', { provider: b.dataset.p, id: b.dataset.id }); toast(r.ok ? `La key funciona · ${dur(r.ms)}${r.models ? ' · ' + plural(r.models, 'modelo', 'modelos') : ''}` : 'La key no funciona: ' + (r.error || 'sin respuesta'), { kind: r.ok ? 'ok' : 'bad', ms: r.ok ? 3200 : 8000 }); await refresh(); });
on('key-del', async (b) => { if (!await confirm({ title: 'Borrar esta key', text: 'Se quita del archivo .env del servidor. El agente dejará de usarla al momento.', ok: 'Borrar', danger: true })) return; if (await keysCall('remove', { provider: b.dataset.p, id: b.dataset.id })) { toast('Key borrada', { kind: 'ok' }); await refresh('keys'); } });
on('extra', async (b) => { const name = b.dataset.name; const v = await ask({ title: (EXTRA_TXT[name] || name).replace(/ \(.*$/, ''), label: name === 'account' ? 'Identificador de tu cuenta en el proveedor' : name === 'base' ? 'Dirección http(s) de tu servidor, hasta /v1' : name === 'model' ? 'Nombre del modelo que debe usar tu servidor' : 'Identificador del workspace', placeholder: 'déjalo vacío para quitarlo', ok: 'Guardar' }); if (v === null) return; if (await keysCall('extra', { provider: b.dataset.p, name, value: v.trim() })) { toast('Guardado', { kind: 'ok' }); await refresh('keys'); } });
on('or-connect', () => CU.connectOpenRouter());
on('router-connect', () => CU.connectRouter());
on('models-reload', async (b) => { b.disabled = true; await loadModels(app.mf.provider, { fresh: true }); render(); });
on('models-cap', (b) => { app.mf.cap = b.dataset.v; render(); });
on('copy', async (b) => { await copyText(b.dataset.id); toast('Copiado: ' + b.dataset.id, { kind: 'ok', ms: 1800 }); });
on('fav', (b) => toggleFav(app.mf.provider, b.dataset.id));
on('use-model', (b) => useInChat(app.mf.provider, b.dataset.id));
on('model-menu', (b) => { const id = b.dataset.id, pid = app.mf.provider; menu([
  { label: 'Usar en el chat', icon: 'message-square', run: () => useInChat(pid, id) },
  { label: 'Fijarlo para un tipo de tarea…', icon: 'route', run: () => RU.pinModel(pid, id) },
  { label: 'Probar con una pregunta mínima', icon: 'flask-conical', run: () => testModel(pid, id) },
  { label: 'Copiar el identificador', icon: 'copy', run: async () => { await copyText(id); toast('Copiado', { kind: 'ok', ms: 1500 }); } },
], { anchor: b, align: 'end' }); });
export async function testModel(pid, id) {
  const p = prov(pid); if (!p || !p.configured) return toast('Conecta primero ' + provLabel(pid) + '.', { kind: 'warn' });
  if (!await confirm({ title: 'Probar ' + id, text: p.plan ? 'Se hace una pregunta de una palabra con tu plan de ChatGPT: cuenta como una petición mínima de tu plan.' : 'Se hace una pregunta de una palabra al modelo: gasta unos pocos tokens de tu saldo en ' + p.label + '.', ok: 'Probar' })) return;
  const t = toast('Preguntando a ' + id + '…', { sticky: true }); const r = await app.api('test_model', { provider: pid, model: id }); t.close();
  toast(r.ok ? `Responde en ${dur(r.ms)}: «${String(r.text || '').slice(0, 60)}»` : 'No responde: ' + (r.error || 'sin respuesta'), { kind: r.ok ? 'ok' : 'bad', ms: r.ok ? 5000 : 9000 });
}

/* formularios (delegados) */
async function onSubmit(e) {
  const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault(); const kind = f.dataset.form; const fd = new FormData(f); const btn = f.querySelector('button[type=submit]');
  if (kind === 'key-add') {
    const key = String(fd.get('key') || '').trim(); if (!key) return toast('Pega la key primero.', { kind: 'warn' });
    if (btn) btn.disabled = true; const r = await app.call('/api/admin-keys?action=add', { provider: f.dataset.p, key, verify: true }); if (btn) btn.disabled = false;
    if (!r.ok) return toast(r.error || 'No se pudo guardar', { kind: 'bad', ms: 7000 });
    const v = r.verify; toast(v && v.ok ? `Key guardada y verificada · ${dur(v.ms)}` : v ? 'Key guardada, pero el proveedor la rechaza: ' + (v.error || 'sin respuesta') : 'Key guardada', { kind: v && !v.ok ? 'warn' : 'ok', ms: v && !v.ok ? 9000 : 3500 });
    delete app.models[f.dataset.p]; await refresh('keys');
  } else if (kind === 'custom') {
    const base = String(fd.get('base') || '').trim().replace(/\/+$/, ''), model = String(fd.get('model') || '').trim(), key = String(fd.get('key') || '').trim();
    if (!/^https?:\/\//i.test(base) || !model) return toast('Hacen falta la dirección (http…) y el nombre del modelo.', { kind: 'warn' });
    if (key) { const r = await app.call('/api/admin-keys?action=add', { provider: 'custom', key, label: 'endpoint propio' }); if (!r.ok) return toast(r.error || 'No se pudo guardar la key', { kind: 'bad' }); changed('keys'); }
    await useInChat('custom', base + '|' + model);
  } else if (ACTS['form:' + kind]) await ACTS['form:' + kind](f, fd, btn);
}

/* ───────── arranque ───────── */
function wire() {
  const app_ = $('#pvApp');
  app_.addEventListener('click', async (e) => {
    const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); return go(g.dataset.go, g.dataset.sub || ''); }
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return; const fn = ACTS[b.dataset.act]; if (!fn) return;
    e.preventDefault(); try { await fn(b, e); } catch (err) { console.error(err); toast('Algo ha fallado: ' + String((err && err.message) || err).slice(0, 160), { kind: 'bad' }); }
  });
  app_.addEventListener('submit', (e) => { onSubmit(e).catch((err) => toast(String((err && err.message) || err), { kind: 'bad' })); });
  const typing = debounce(() => render(), 220);
  app_.addEventListener('input', (e) => { const t = e.target; if (t.id === 'pvProvQ') { app.pf.q = t.value; keepFocus('pvProvQ', typing); } else if (t.id === 'pvModQ') { app.mf.q = t.value; keepFocus('pvModQ', typing); } });
  app_.addEventListener('change', (e) => { const t = e.target; if (t.id === 'pvModProv') { app.mf.provider = t.value; app.mf.q = ''; render(); } const fn = t.dataset && t.dataset.change && ACTS['change:' + t.dataset.change]; if (fn) fn(t, e); });
  window.addEventListener('hashchange', () => { fromHash(); render(); });
  /* dentro de la ventana del panel, Esc (sin diálogo ni menú abiertos) la cierra: el foco está en este marco y el panel no lo oiría */
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && app.embed && !e.defaultPrevented && !document.querySelector('.sk-dim, .sk-menu')) post({ type: 'close' }); });
  window.addEventListener('bytheme', () => render());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && app.data) load({ quiet: true }).then(render); });
  try { installTooltips(document); } catch {}
}
/* repintar mientras se escribe sin perder el cursor */
function keepFocus(id, fn) { fn.cancel && fn.cancel(); clearTimeout(keepFocus.t); keepFocus.t = setTimeout(() => { const cur = document.getElementById(id); const pos = cur ? cur.selectionStart : null; render(); const nx = document.getElementById(id); if (nx) { nx.focus(); try { if (pos != null) nx.setSelectionRange(pos, pos); } catch {} } }, 200); }

window.BytgonNexusBoot = async (ctx) => {
  Object.assign(app, { api: ctx.api, call: ctx.call, fetch: ctx.fetch, user: ctx.user });
  fromHash(); wire(); render();
  post({ type: 'hello' });
  const cb = new URLSearchParams(location.search);
  await load(); render();
  if (cb.get('oauth') === 'openrouter') await CU.finishOpenRouter(cb);
  if (app.data) CU.maybeWelcome();
  setInterval(() => { if (!document.hidden && app.data && !app.routingDirty) load({ quiet: true }).then(() => { if (!document.querySelector('.sk-dim') && !document.activeElement?.matches?.('input,textarea,select')) render(); }); }, 60000);
};

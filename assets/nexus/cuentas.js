// assets/nexus/cuentas.js — Bytgon Nexus · Proveedores 3 (v209) · vista «Cuentas»: el Bytgon Router y lo que ya pagas.
// Orden de la casa (decisión del dueño, 16-nov-2026): el ⭐ Bytgon API Router es SIEMPRE lo primero y lo resaltado. Las suscripciones
// de otras compañías van debajo, todas con el mismo peso, y la invitación a conectar ChatGPT solo aparece cuando se abre ChatGPT o
// cuando «ChatGPT · tu plan» es lo seleccionado en el chat. Qué permite cada compañía sale del servidor (lib/pv-guide.js), con su
// fuente oficial; README_PROVEEDORES.md lleva las citas.
import { $, el, esc, icon, toast, confirm, prompt as ask, dialog, menu, copyText } from '/assets/studio-kit/kit.js?v=2550';
import { app, on, load, act, refresh, loadModels, go, render, useInChat, changed, brand, prov, money, tok, dur, ago, when, plural, chip, empty, ext } from './core.js?v=2550';

const PLAN = 'chatgpt_plan';
const cg = () => (app.data && app.data.chatgpt) || { accounts: [], connected: false };
/* el botón oficial: rótulo «Continue with ChatGPT» (no se traduce) con el logotipo, en negro (blanco de noche) */
const cgptBtn = (attrs = '', label = 'Continue with ChatGPT') => `<button type="button" class="pv-cgpt" data-oai-siwc-button ${attrs}>${brand('openai', 20)}<span>${label}</span></button>`;

/* ───────── ⭐ Bytgon API Router: lo primero y lo resaltado, en Inicio y en Cuentas ───────── */
export function loadRouter() { if (app.router === null && !loadRouter.busy) { loadRouter.busy = true; app.call('/api/router-connect?action=status').then((r) => { loadRouter.busy = false; app.router = r.ok ? r : { connected: false }; if (app.view === 'cuentas' || app.view === 'inicio') render(); }); } }
export function routerHero({ compact = false } = {}) {
  const R = app.router; const br = prov('bytgon_router'); const on = !!(br && br.configured); const linked = !!(R && R.connected);
  const line = R ? routerLine(R) : (on ? 'Conectado con una key.' : 'Una cuenta y un saldo para todo: los mejores modelos de texto, imágenes, vídeo, voz, música y 3D, sin dar de alta nada más.');
  const acts = linked ? `<button class="sk-btn sm" data-act="router-menu">${icon('settings')}Cuenta</button><a class="sk-btn sm primary" href="${esc((R && R.panel) || 'https://api.bytgon.com/panel')}" target="_blank" rel="noopener noreferrer">${icon('wallet')}Saldo y recargas</a>`
    : `<button class="sk-btn ${on ? 'sm' : 'primary'}" data-act="router-connect">${icon('link')}${on ? 'Enlazar mi cuenta' : 'Conectar con un clic'}</button>${on ? '' : `<button class="sk-btn sm ghost" data-go="proveedores" data-sub="bytgon_router">${icon('key-round')}Tengo una key</button>`}`;
  return `<div class="pv-star ${compact ? 'compact' : ''} ${on ? 'on' : ''}" data-router-hero>
    <div class="lg">${brand('bytgon_router', compact ? 30 : 40)}</div>
    <div class="tx"><div class="t">Bytgon API Router ${chip('principal', 'gold', 'star')}${on ? chip('conectado', 'ok', 'circle-check') : ''}</div>
      <div class="d" id="pvRouterLine">${line}</div>
      ${compact ? '' : `<div class="cp">${['Texto y agente', 'Leer imágenes', 'Imágenes', 'Vídeo', 'Voz', 'Música', '3D'].map((x) => `<span>${icon('check')}${x}</span>`).join('')}</div>`}</div>
    <div class="ac">${acts}</div></div>`;
}

/* ───────── ChatGPT: su explicación y el botón oficial, solo dentro de su propia fila ───────── */
function chatgptIntro() {
  return `<div class="pv-hero" style="margin-top:10px">
    <div><h3>Tu plan de ChatGPT en tu Bytgon</h3>
      <p>Si ya pagas ChatGPT (Plus, Pro…), tu agente puede responder con los modelos de tu plan, <b>sin gastar saldo de API</b>. Es la vía oficial de OpenAI para aplicaciones de código abierto que cada uno aloja: no se copia ninguna clave y lo controlas desde ChatGPT.</p>
      ${cgptBtn('data-act="cg-connect"')}
      <p class="pv-xs" style="margin:10px 0 0">Tu Bytgon no ve tus conversaciones ni tus memorias de ChatGPT. ${ext('https://help.openai.com/en/articles/20001542', 'Cómo funciona, según OpenAI')}</p></div>
    <ul>
      <li>${icon('circle-check')}<span><b>Qué sale por tu plan:</b> conversar y usar herramientas, leer imágenes y buscar en la web.</span></li>
      <li>${icon('ban')}<span><b>Qué no:</b> crear imágenes, vídeo ni voz. OpenAI no lo permite por esta vía; para eso decides tú en ${`<a href="#/medios" data-go="medios">Medios</a>`}.</span></li>
      <li>${icon('circle-check')}<span><b>Tú mandas.</b> En ChatGPT → Ajustes → Uso ves lo que gasta Bytgon y le pones un tope semanal.</span></li>
    </ul></div>`;
}
/** Compatibilidad: Inicio ya no lleva el cartel de ChatGPT. */
export function teaser() { return ''; }

/* ───────── vista ───────── */
function accountCard(a, list) {
  const c = cg(); const ms = app.models[PLAN] || []; const def = c.default_model;
  const st = a.usable ? (a.limited_at ? chip('Límite alcanzado ' + ago(a.limited_at), 'warn', 'gauge') : chip(a.active || list.length === 1 ? 'Conectada · en uso' : 'Conectada', 'ok', 'circle-check'))
    : a.plan_enabled === false ? chip('Sin permiso para usar el plan', 'warn', 'triangle-alert') : chip('Hay que volver a conectarla', 'bad', 'unplug');
  const meta = [a.label ? esc(a.label) : '', a.name && a.name !== a.email ? esc(a.name) : '', 'conectada el ' + esc(when(a.created_at)), a.imported ? 'credenciales importadas' : '', a.last_ok_at ? 'última respuesta ' + esc(ago(a.last_ok_at)) : ''].filter(Boolean).join(' · ');
  const err = !a.usable || a.limited_at ? '' : (a.last_error ? `<div class="meta" style="color:var(--bad-ink)">${icon('circle-alert')} Último error (${esc(ago(a.last_error_at))}): ${esc(a.last_error)}</div>` : '');
  return `<div class="pv-acct" data-acct="${esc(a.id)}">
    <div class="av">${brand('openai', 26)}</div>
    <div style="min-width:0">
      <div class="pv-row wrap"><span class="who">${esc(a.email || 'Cuenta de ChatGPT')}</span>${st}</div>
      <div class="meta">${meta}</div>${err}
      ${a.usable && a.limited_at ? `<div class="pv-banner" style="margin:10px 0 0">${icon('gauge')}<div class="grow"><b>Límite de uso alcanzado.</b> Puede ser el de tu plan o el tope semanal que le pusiste a Bytgon; OpenAI no indica cuándo se restablece.<div class="acts"><a class="sk-btn sm blue" href="${esc(c.usage_url)}" target="_blank" rel="noopener noreferrer">${icon('external-link')}Gestionar uso</a>${app.data.failover.enabled ? '' : `<button class="sk-btn sm" data-go="enrutado" data-sub="respaldo">Configurar un respaldo</button>`}</div></div></div>` : ''}
      ${!a.usable && a.plan_enabled === false ? `<div class="pv-banner" style="margin:10px 0 0">${icon('info')}<div class="grow">Iniciaste sesión, pero sin aceptar «Usar tu plan de ChatGPT». Vuelve a conectar y acepta ese permiso, o usa OpenAI con una key de API.</div></div>` : ''}
      ${a.usable ? `<div class="line"><span class="pv-small pv-muted">Modelo por defecto</span><select class="sk-in sm" data-change="cg-model" aria-label="Modelo por defecto del plan">${(ms.length ? ms : [{ id: def }]).map((m) => `<option value="${esc(m.id)}" ${m.id === def ? 'selected' : ''}>${esc(m.name && m.name !== m.id ? m.name + ' — ' + m.id : m.id)}</option>`).join('')}</select><span class="pv-using" title="Así se indica en el chat cuando responde tu plan">${brand('openai', 14)}Usando tu plan de ChatGPT</span></div>` : ''}
      <div class="acts">
        ${a.usable ? `<button class="sk-btn sm primary" data-act="cg-use">${icon('message-square')}Usar en el chat</button><button class="sk-btn sm" data-act="cg-test" data-tip="Hace una pregunta de una palabra: cuenta como una petición mínima de tu plan">${icon('flask-conical')}Probar</button><a class="sk-btn sm" href="${esc(c.usage_url)}" target="_blank" rel="noopener noreferrer">${icon('external-link')}Gestionar uso</a>` : cgptBtn(`data-act="cg-connect" data-id="${esc(a.id)}"`)}
        ${a.usable && !a.active && list.length > 1 ? `<button class="sk-btn sm" data-act="cg-activate" data-id="${esc(a.id)}">Usar esta cuenta</button>` : ''}
        <button class="sk-ib" data-act="cg-menu" data-id="${esc(a.id)}" aria-label="Más acciones de la cuenta">${icon('ellipsis-vertical')}</button>
      </div>
    </div></div>`;
}
/* reserva por si el servidor aún no trae la guía (actualizado sin reiniciar): lo comprobado el 13-nov-2026 */
const SUBS_FALLBACK = [
  { id: 'chatgpt_plan', name: 'ChatGPT (Plus, Pro, Business…)', what: 'Conversar, leer imágenes y buscar en la web con los modelos de tu plan. No crea imágenes ni vídeo por esta vía.', account: true, src: 'https://developers.openai.com/siwc/token-sharing-open-source' },
  { id: 'poe', name: 'Poe', what: 'Su API gasta los puntos de tu suscripción, sin coste aparte.', src: 'https://creator.poe.com/docs/external-applications/openai-compatible-api' },
  { id: 'mistral', name: 'Mistral (Le Chat)', what: 'El uso mensual incluido en tu plan es compartido con su API.', src: 'https://docs.mistral.ai/admin/billing-usage/subscriptions' },
  { id: 'anthropic', name: 'Claude Max, Ultra o Team', what: 'Tu plan incluye créditos mensuales para la API; tu key de Anthropic de siempre los gasta primero.', src: 'https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers' },
  { id: 'ollama_cloud', name: 'Ollama', what: 'Con tu cuenta, una key da acceso a sus modelos abiertos en la nube.', src: 'https://docs.ollama.com/api/authentication' },
];
const NOT_FALLBACK = [
  { id: 'anthropic', name: 'Iniciar sesión con tu cuenta de Claude (Pro, Max…)', why: 'Anthropic no permite que aplicaciones de terceros ofrezcan el inicio de sesión de Claude.ai ni que usen las credenciales de sus planes. Por eso Claude va en Bytgon solo por API.', src: 'https://code.claude.com/docs/en/legal-and-compliance' },
  { id: 'google', name: 'Iniciar sesión con Gemini CLI o Antigravity', why: 'Google considera una infracción de sus condiciones usar ese inicio de sesión desde herramientas de terceros.', src: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md' },
];
const CAN_TXT = { vision: 'leer imágenes', web: 'búsqueda web', image: 'imágenes', image_edit: 'edición', video: 'vídeo', tts: 'voz', music: 'música', '3d': '3D' };
const C = (app.cu = app.cu || { open: '' });
function subRow(w) {
  const d = app.data; const c = cg(); const isPlan = w.id === PLAN; const p = prov(w.id);
  const prof = d.media ? d.media.profiles.find((x) => x.id === w.id) : null;
  const connected = isPlan ? c.connected : !!(p && p.configured);
  const selected = app.host && app.host.provider === w.id;
  /* ChatGPT solo se despliega (y solo entonces se ve su botón de conectar) si lo abres, si ya tienes una cuenta suya o si es lo seleccionado en el chat */
  const open = C.open === w.id || (C.open !== '-' + w.id && isPlan && (c.accounts.length > 0 || selected));
  const can = prof ? ['chat', ...prof.can].map((k) => (k === 'chat' ? 'texto y agente' : CAN_TXT[k])).filter(Boolean) : (w.kinds || []);
  const state = connected ? chip(isPlan ? 'conectada' : 'conectado', 'ok', 'circle-check') : (isPlan && c.accounts.length ? chip('hay que reconectar', 'bad', 'unplug') : '');
  let act = '';
  if (isPlan) act = `<button class="sk-btn sm ${open ? 'on' : ''}" data-act="cu-open" data-id="${PLAN}">${icon(open ? 'chevron-up' : 'chevron-down')}${c.accounts.length ? 'Mi cuenta' : 'Ver cómo se conecta'}</button>`;
  else if (w.id === 'openrouter') act = `<button class="sk-btn sm" data-act="or-connect">${icon('link')}${p && p.keys.some((k) => k.sso) ? 'Volver a conectar' : 'Conectar con mi cuenta'}</button>`;
  else if (p) act = `<button class="sk-btn sm" data-go="proveedores" data-sub="${esc(w.id)}">${icon('key-round')}${connected ? 'Ver sus keys' : 'Añadir mi key'}</button>`;
  return `<div class="pv-sub ${open ? 'open' : ''} ${selected ? 'sel' : ''}" data-sub-id="${esc(w.id)}">
    <div class="pv-what">${brand(w.brand || (isPlan ? 'openai' : w.id), 26)}<div><div class="t">${esc(w.name)} ${state}${selected ? chip('en el chat ahora', 'blue') : ''}</div>
      <div class="d">${esc(w.what)} ${w.src ? ext(w.src, 'Fuente oficial') : ''}</div>
      ${can.length ? `<div class="pv-cans">${can.map((x) => `<span>${esc(x)}</span>`).join('')}${prof && prof.subscription ? `<em>sale de ${esc(prof.billing_text)}</em>` : ''}</div>` : ''}</div>
      <div class="act">${act}${connected ? `<button class="sk-ib" data-act="cu-medios" data-id="${esc(w.id)}" data-tip="Qué hace y con qué modelos mientras esté seleccionado" aria-label="Ver en Medios">${icon('clapperboard')}</button>` : ''}</div></div>
    ${open && isPlan ? planPanel() : ''}</div>`;
}
function planPanel() {
  const c = cg(); const list = c.accounts;
  return `<div class="pv-sub-body">${list.length ? `${list.map((a) => accountCard(a, list)).join('')}
      <div id="pvPlanMini"></div>
      <div class="pv-row wrap" style="margin-top:8px"><button class="sk-btn xs ghost" data-act="cg-connect">${icon('plus')}Añadir otra cuenta</button></div>
      <p class="pv-xs pv-dim" style="margin:8px 2px 0">Conexión oficial «Sign in with ChatGPT». El uso cuenta para los límites de tu plan; lo ves y lo limitas en ${ext(c.usage_url, 'ChatGPT → Ajustes → Uso')}. Para cortar el acceso desde ChatGPT: ${esc(c.security_path || '')}. La conexión es personal: es para tu propio uso de este Bytgon.</p>` : chatgptIntro()}
    <details style="margin-top:12px"><summary class="pv-small pv-muted" style="cursor:pointer">Avanzado: traer las credenciales de ChatGPT desde otro equipo</summary>
      <div class="pv-card" style="margin-top:8px"><p>Es el procedimiento que OpenAI describe para máquinas remotas: completas el inicio de sesión en un ordenador con Bytgon y traes aquí el registro de credenciales de esa cuenta. Este servidor las renueva en el acto y pasa a ser quien lleva la sesión; en el otro equipo dejarán de valer.</p>
        <form data-form="cg-import"><textarea class="sk-in mono" name="json" rows="5" placeholder='{"email":"…","issuer":"https://auth.openai.com","subject":"…","client_id":"oaiapp_…","refresh_token":"…","scopes":[…]}' aria-label="Registro de credenciales en JSON" spellcheck="false"></textarea>
        <div class="pv-row" style="margin-top:8px"><button class="sk-btn" type="submit">${icon('import')}Importar</button><span class="pv-xs pv-dim">Se envía solo a tu propio servidor y no se guarda en el navegador.</span></div></form></div>
    </details></div>`;
}
export function view() {
  const d = app.data; const g = d.guide || null;
  if (app.sub === 'conectar') { app.sub = ''; C.open = PLAN; setTimeout(() => connectChatGPT(null), 30); }
  else if (app.sub) { C.open = app.sub === 'chatgpt' ? PLAN : app.sub; app.sub = ''; }
  const profs = (d.media && d.media.profiles) || []; const isOn = (w) => (w.id === PLAN ? cg().connected : !!(prov(w.id) && prov(w.id).configured)) ? 1 : 0;
  const weight = (w) => { const p = profs.find((x) => x.id === w.id); return p ? ['image', 'image_edit', 'video'].filter((k) => p.can.includes(k)).length : 0; };
  const subs = (g && g.subs && g.subs.length ? g.subs : SUBS_FALLBACK).map((w, i) => ({ w, i })).sort((a, b) => isOn(b.w) - isOn(a.w) || weight(b.w) - weight(a.w) || a.i - b.i).map((x) => x.w); const not = (g && g.not_accounts && g.not_accounts.length ? g.not_accounts : NOT_FALLBACK);
  return `
    <div class="pv-h"><h1>Cuentas y suscripciones</h1><span class="sub">El Bytgon Router para todo, y lo que ya pagas en otras compañías sin gastar saldo de API</span></div>
    ${routerHero()}
    <div class="pv-sec"><h2>Suscripciones y cuentas que también valen aquí <span class="c">${subs.length}</span></h2>
      <p class="lead">Si ya pagas alguna de estas, tu Bytgon puede usar lo que incluye. Mientras la tengas seleccionada en el chat, todo lo que esa suscripción sepa hacer sale por ella; lo que no, lo decides tú en ${`<a href="#/medios" data-go="medios">Medios</a>`}.</p>
      ${subs.map(subRow).join('')}
    </div>
    <div class="pv-sec"><h2>Lo que no se puede, y por qué</h2><p class="lead">Solo se conecta lo que cada compañía permite por escrito. Así tu cuenta no corre riesgos.</p>
      ${not.map((w) => `<div class="pv-what no">${brand(w.brand || w.id, 26)}<div><div class="t">${esc(w.name)}</div><div class="d">${esc(w.why)} ${w.src ? ext(w.src, 'Fuente oficial') : ''}</div></div><span></span></div>`).join('')}
    </div>`;
}
function routerLine(R) { const br = prov('bytgon_router'); if (!R.connected) return br && br.configured ? 'Conectado con una key que pegaste. Si enlazas tu cuenta verás aquí el saldo y no tendrás que copiar claves.' : 'Una cuenta y un saldo para todos los modelos (GPT, Claude, Gemini, DeepSeek, Kimi…).'; const l = R.live || {}; const who = (l.email || (R.account && R.account.email) || 'tu cuenta'); return `Conectado como <b>${esc(who)}</b>${l.balance_fmt ? ' · saldo ' + esc(l.balance_fmt) : ''}${R.live_error ? ' · no se pudo leer el saldo ahora' : ''}`; }
export function after(root) {
  if (cg().accounts.some((a) => a.usable) && app.models[PLAN] === undefined) loadModels(PLAN).then(() => { if (app.view === 'cuentas' && !document.querySelector('.sk-dim')) render(); });
  loadRouter();
  const box = $('#pvPlanMini', root); if (!box) return;
  const paint = (p) => { if (!p || !p.ok || !box.isConnected) return; box.innerHTML = p.calls ? `<div class="pv-stats" style="margin:10px 0 0"><div class="pv-stat"><div class="k">Llamadas con tu plan · 30 días</div><div class="v">${p.calls}</div><div class="s">${p.limits ? plural(p.limits, 'aviso de límite', 'avisos de límite') : 'sin avisos de límite'}</div></div><div class="pv-stat"><div class="k">Tokens</div><div class="v">${tok(p.in + p.out)}</div><div class="s">${tok(p.in)} de entrada · ${tok(p.out)} de salida</div></div>${p.api_equivalent ? `<div class="pv-stat"><div class="k">Por API habría costado</div><div class="v">${money(p.api_equivalent.usd)}</div><div class="s">estimación sobre ${p.api_equivalent.calls_priced} de ${p.api_equivalent.calls_total} llamadas</div></div>` : ''}</div>` : ''; };
  if (app.usage.plan) paint(app.usage.plan); else app.api('plan_usage&days=30').then((p) => { if (p.ok) app.usage.plan = p; paint(p); });
}

/* ───────── conectar el plan de ChatGPT ───────── */
let connecting = false;
export async function connectChatGPT(accountId = null) {
  if (connecting) return; connecting = true;
  /* la pestaña se abre en el propio clic (si se abriera después de esperar al servidor, el navegador la bloquearía) */
  let w = null; try { w = window.open('about:blank', '_blank'); } catch {}
  /* ?paste=1 en la dirección fuerza el modo «pegar» aunque el panel esté abierto en el mismo equipo (diagnóstico y bancos) */
  const r = await app.api('chatgpt_start', { ...(accountId ? { account: accountId } : {}), ...(/[?&]paste=1/.test(location.search) ? { paste: true } : {}) });
  if (!r.ok) { connecting = false; try { w && w.close(); } catch {} toast(r.error || 'No se pudo empezar', { kind: 'bad', ms: 8000 }); return; }
  if (w) { try { w.opener = null; } catch {} try { w.location.href = r.url; } catch { w = null; } }
  const local = r.mode === 'local';
  const body = el(`<div class="pv-dlg">
    <ol class="pv-steps">
      <li class="${w ? 'done' : ''}"><div><b>${w ? 'Se ha abierto ChatGPT en otra pestaña' : 'Abre la página de ChatGPT'}</b><div class="d">Inicia sesión con la cuenta de tu plan, revisa los permisos (verás «Usar tu plan de ChatGPT») y pulsa <b>Continuar</b>. <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" id="pvCgOpen">${w ? '¿No se abrió? Ábrela aquí' : 'Abrir la página de ChatGPT'}</a></div></div></li>
      ${local ? `<li><div><b>Vuelve a esta ventana</b><div class="d">Al terminar verás «Cuenta de ChatGPT conectada» en la otra pestaña y aquí se actualizará sola. <span id="pvCgWait">${icon('loader-circle')} Esperando…</span></div></div></li>`
        : `<li><div><b>Verás una página que no carga. Es lo esperado</b><div class="d">ChatGPT te devuelve a una dirección de tu propio equipo (127.0.0.1) y tu Bytgon está en un servidor, así que esa pestaña dirá «No se puede acceder a este sitio». Lo que importa es su <b>dirección</b>:</div><div class="pv-fakebar" style="margin-top:6px">${icon('globe')}<span><b>${esc(r.redirect)}</b>?code=…&amp;state=…</span></div></div></li>
      <li><div><b>Copia esa dirección entera y pégala aquí</b>
        <div class="pv-paste"><textarea class="sk-in" id="pvCgPaste" placeholder="http://127.0.0.1:…/auth/callback?code=…&state=…" spellcheck="false" autocomplete="off" aria-label="Dirección de la pestaña que no cargó"></textarea>
        <div class="pv-row wrap"><button class="sk-btn sm" type="button" id="pvCgClip">${icon('clipboard-paste')}Pegar del portapapeles</button><span class="pv-xs pv-dim">La dirección vale una sola vez y caduca en unos minutos.</span></div></div></div></li>`}
    </ol>
    ${local ? `<details style="margin-top:10px"><summary class="pv-small pv-muted" style="cursor:pointer">¿No se actualiza sola?</summary><div class="pv-paste"><textarea class="sk-in" id="pvCgPaste" placeholder="Pega aquí la dirección de la otra pestaña" spellcheck="false" autocomplete="off"></textarea></div></details>` : ''}
    <div class="err" id="pvCgErr" style="color:var(--bad-ink);font-size:12.5px;min-height:18px;margin-top:8px"></div></div>`);
  let done = false; let timer = null; let dlg = null;
  const finish = async (account) => { if (done) return; done = true; clearInterval(timer); connecting = false; dlg && dlg.close('ok'); app.models[PLAN] = undefined; app.usage.plan = null; await refresh('accounts'); if (account && account.usable) welcome(account); else if (account && account.plan_enabled === false) toast('Sesión iniciada, pero sin permiso para usar el plan. Vuelve a conectar y acepta «Usar tu plan de ChatGPT».', { kind: 'warn', ms: 9000 }); };
  const submit = async () => { const ta = $('#pvCgPaste', body); const v = ta ? ta.value.trim() : ''; const err = $('#pvCgErr', body); if (!v) { err.textContent = 'Pega primero la dirección de la otra pestaña.'; ta && ta.focus(); return false; } err.textContent = 'Conectando…'; const c = await app.api('chatgpt_complete', { pasted: v }); if (!c.ok) { err.textContent = c.error || 'No se pudo conectar.'; return false; } await finish(c.account); return true; };
  timer = setInterval(async () => { if (done) return; const a = await app.api('attempt&id=' + encodeURIComponent(r.attempt)); if (done) return; if (a.status === 'done') finish(a.account); else if (a.status === 'error' && local) { const err = $('#pvCgErr', body); if (err) err.textContent = (a.error && a.error.message) || 'No se pudo conectar.'; clearInterval(timer); } else if (a.status === 'gone') clearInterval(timer); }, local ? 1500 : 4000);
  await dialog({ title: accountId ? 'Volver a conectar tu cuenta de ChatGPT' : 'Conectar tu plan de ChatGPT', sub: local ? 'Un clic: se completa sola' : 'Tres pasos, un minuto', body, width: 560,
    buttons: local ? [{ label: 'Cancelar', value: null }] : [{ label: 'Cancelar', value: null }, { label: 'Conectar', primary: true, value: 'ok', onClick: submit }],
    onOpen: (api) => { dlg = api; const ta = $('#pvCgPaste', body); const clip = $('#pvCgClip', body);
      if (ta) ta.addEventListener('paste', () => setTimeout(() => { if (/[?&]code=/.test(ta.value) && /[?&]state=/.test(ta.value)) submit(); }, 60));
      if (clip) clip.onclick = async () => { try { const t = await navigator.clipboard.readText(); if (t) { ta.value = t.trim(); if (/[?&]code=/.test(t) && /[?&]state=/.test(t)) submit(); else ta.focus(); } } catch { $('#pvCgErr', body).textContent = 'El navegador no deja leer el portapapeles: pega con Ctrl+V (o mantén pulsado → Pegar).'; ta.focus(); } }; } });
  if (!done) { done = true; clearInterval(timer); connecting = false; app.api('chatgpt_cancel', { attempt: r.attempt }); }
}
/* aviso de la primera vez (lo pide la guía de OpenAI: una sola vez, con «Entendido») */
function welcome(a) {
  const c = cg();
  return dialog({ title: 'Estás usando tu plan de ChatGPT', width: 480, body: `<div class="pv-dlg"><p>${brand('openai', 18)} Cuando elijas <b>ChatGPT · tu plan</b>, las peticiones de IA de este Bytgon usarán el uso incluido en tu plan${a.email ? ' (' + esc(a.email) + ')' : ''}, no saldo de API. Puedes ver ese uso y ponerle un tope en los ajustes de ChatGPT.</p><p>${ext(c.usage_url || 'https://chatgpt.com/settings/usage', 'Gestionar uso en ChatGPT')}</p></div>`,
    buttons: [{ label: 'Proponer enrutado con mi plan', value: 'route' }, { label: 'Usar en el chat', value: 'use' }, { label: 'Entendido', value: 'ok', primary: true }] })
    .then(async (v) => { app.api('chatgpt_welcome_ack', { id: a.id }); a.welcome_pending = false; if (v === 'use') useInChat(PLAN, cg().default_model || ''); else if (v === 'route') go('enrutado', 'plan'); });
}
export function maybeWelcome() { const a = cg().accounts.find((x) => x.welcome_pending && x.usable); if (a && !document.querySelector('.sk-dim')) welcome(a); }

/* ───────── OpenRouter y api.bytgon.com ───────── */
export async function connectOpenRouter() {
  let w = null; try { w = window.open('about:blank', '_blank'); } catch {}
  const r = await app.api('openrouter_start', {});
  if (!r.ok) { try { w && w.close(); } catch {} return toast(r.error || 'No se pudo empezar', { kind: 'bad', ms: 8000 }); }
  if (w) { try { w.location.href = r.url; } catch { w = null; } }
  const t = toast(w ? 'Autoriza en la pestaña de OpenRouter; al terminar se conectará sola.' : 'Abre OpenRouter para autorizar.', { sticky: true, action: w ? null : { label: 'Abrir', run: () => { window.open(r.url, '_blank'); } } });
  const t0 = Date.now(); const timer = setInterval(async () => { const a = await app.api('attempt&id=' + encodeURIComponent(r.attempt)); if (a.status === 'done') { clearInterval(timer); t.close(); toast('OpenRouter conectado con tu cuenta', { kind: 'ok' }); delete app.models.openrouter; await refresh('keys'); } else if (a.status === 'error' || a.status === 'gone' || Date.now() - t0 > 15 * 60e3) { clearInterval(timer); t.close(); if (a.status === 'error') toast((a.error && a.error.message) || 'No se pudo conectar con OpenRouter', { kind: 'bad', ms: 8000 }); } }, 2500);
}
/** La pestaña que OpenRouter devuelve (nexus.html?oauth=openrouter&code=…&state=…) termina aquí la conexión. */
export async function finishOpenRouter(q) {
  const code = q.get('code'), state = q.get('state'); try { history.replaceState(null, '', location.pathname + '#/cuentas'); } catch {}
  if (!code || !state) return toast('OpenRouter no devolvió el código de autorización (¿cancelaste?).', { kind: 'warn', ms: 8000 });
  const r = await app.api('openrouter_complete', { code, state });
  if (!r.ok) return dialog({ title: 'No se pudo conectar OpenRouter', body: `<div class="pv-dlg"><p>${esc(r.error || '')}</p></div>`, width: 440 });
  await load(); go('cuentas');
  await dialog({ title: 'OpenRouter conectado', width: 440, body: `<div class="pv-dlg"><p>${brand('openrouter', 18)} OpenRouter ha creado una key de tu cuenta para este Bytgon (<span class="pv-mono">${esc(r.key.prefix)}</span>) y ya está guardada en tu servidor. Puedes cerrar esta pestaña y volver a Bytgon.</p></div>`, buttons: [{ label: 'Cerrar esta pestaña', value: 'x', primary: true }] });
  try { window.close(); } catch {}
}
export async function connectRouter() {
  let w = null; try { w = window.open('about:blank', '_blank'); } catch {}
  const r = await app.call('/api/router-connect?action=start', {});
  if (!r.ok || !r.url) { try { w && w.close(); } catch {} return toast(r.error || 'No se pudo empezar la conexión', { kind: 'bad', ms: 8000 }); }
  if (w) { try { w.location.href = r.url; } catch { w = null; } } else window.open(r.url, '_blank');
  toast('Acepta la conexión en la pestaña de api.bytgon.com; al volver, pulsa Actualizar.', { ms: 9000 });
  const t0 = Date.now(); const timer = setInterval(async () => { const s = await app.call('/api/router-connect?action=status'); if (s.ok && s.connected) { clearInterval(timer); app.router = s; toast('api.bytgon.com conectado', { kind: 'ok' }); await refresh('keys'); } else if (Date.now() - t0 > 10 * 60e3) clearInterval(timer); }, 3000);
}

/* ───────── órdenes ───────── */
on('cu-open', (b) => { const id = b.dataset.id; const isOpen = !!document.querySelector('[data-sub-id="' + id + '"].open'); C.open = isOpen ? '-' + id : id; render(); });
on('cu-medios', (b) => { const M = (app.medios = app.medios || {}); M.selected = b.dataset.id; M.nowFor = ''; go('medios'); });
on('cg-connect', (b) => connectChatGPT(b.dataset.id || null));
on('cg-use', () => useInChat(PLAN, cg().default_model || ''));
on('cg-activate', async (b) => { if (await act('chatgpt_activate', { id: b.dataset.id }, 'Esta cuenta es ahora la que se usa')) { app.models[PLAN] = undefined; await refresh('accounts'); } });
on('cg-test', async (b) => { b.disabled = true; const t = toast('Preguntando a tu plan…', { sticky: true }); const r = await app.api('chatgpt_test', {}); t.close(); b.disabled = false; toast(r.ok ? `Tu plan responde en ${dur(r.ms)} con ${r.model}` : 'No responde: ' + (r.error || 'sin respuesta'), { kind: r.ok ? 'ok' : 'bad', ms: r.ok ? 4500 : 10000 }); await refresh(); });
on('change:cg-model', async (sel) => { if (await act('chatgpt_default_model', { model: sel.value }, 'Modelo por defecto del plan: ' + sel.value)) await refresh('accounts'); });
on('cg-menu', (b) => { const id = b.dataset.id; const a = cg().accounts.find((x) => x.id === id); if (!a) return; menu([
  { label: 'Ponerle un nombre', icon: 'pencil', run: async () => { const v = await ask({ title: 'Nombre de la cuenta', label: 'Para distinguirla (por ejemplo «Personal» o «Trabajo»)', value: a.label || '', ok: 'Guardar' }); if (v !== null && await act('chatgpt_rename', { id, label: v })) await refresh(); } },
  { label: 'Volver a autorizar', icon: 'refresh-cw', run: () => connectChatGPT(id) },
  { sep: true },
  a.usable || !a.needs_login ? { label: 'Cerrar sesión', icon: 'unplug', run: () => signOut(a, false) } : null,
  { label: 'Olvidar esta cuenta', icon: 'trash-2', danger: true, run: () => signOut(a, true) },
].filter(Boolean), { anchor: b, align: 'end' }); });
async function signOut(a, forget) {
  if (!await confirm({ title: forget ? 'Olvidar esta cuenta' : 'Cerrar la sesión de ChatGPT', text: forget ? 'Se revoca la sesión en OpenAI y se borra de este Bytgon todo lo de esta cuenta.' : 'Se revoca la sesión en OpenAI y se borran sus credenciales de este servidor. El registro se conserva para volver a entrar con un clic.', detail: 'El chat, los ayudantes y las tareas que usen «ChatGPT · tu plan» dejarán de poder responder hasta que conectes otra vez.', ok: forget ? 'Olvidar' : 'Cerrar sesión', danger: true })) return;
  const r = await app.api('chatgpt_signout', { id: a.id, forget });
  if (!r.ok) return toast(r.error || 'No se pudo', { kind: 'bad' });
  app.models[PLAN] = undefined; await refresh('accounts');
  if (r.revoked === false) dialog({ title: 'Sesión cerrada aquí', width: 460, body: `<div class="pv-dlg"><p>Las credenciales ya no están en este servidor, pero OpenAI no ha confirmado la revocación (puede ser un fallo de red).</p><p>Para cortar el acceso del todo, hazlo desde ChatGPT: <b>${esc(cg().security_path || 'Ajustes → Seguridad e inicio de sesión → Sign in with ChatGPT')}</b> → Bytgon → Desconectar.</p></div>` });
  else toast(forget ? 'Cuenta olvidada' : 'Sesión cerrada y revocada en OpenAI', { kind: 'ok' });
}
on('form:cg-import', async (f, fd, btn) => {
  const txt = String(fd.get('json') || '').trim(); if (!txt) return toast('Pega el registro de credenciales.', { kind: 'warn' });
  if (btn) btn.disabled = true; const r = await app.api('chatgpt_import', { json: txt }); if (btn) btn.disabled = false;
  if (!r.ok) return toast(r.error || 'No se pudieron importar', { kind: 'bad', ms: 10000 });
  f.reset(); app.models[PLAN] = undefined; await refresh('accounts'); if (r.account && r.account.usable) welcome(r.account);
});
on('router-menu', (b) => menu([
  { label: 'Abrir mi panel de api.bytgon.com', icon: 'external-link', run: () => { window.open((app.router && app.router.panel) || 'https://api.bytgon.com/panel', '_blank', 'noopener'); } },
  { label: 'Conectar otra cuenta', icon: 'refresh-cw', run: () => connectRouter() },
  { sep: true },
  { label: 'Desconectar', icon: 'unplug', danger: true, run: async () => { if (!await confirm({ title: 'Desconectar api.bytgon.com', text: 'Se retira de este servidor la key de la cuenta conectada y se revoca en el router.', ok: 'Desconectar', danger: true })) return; const r = await app.call('/api/router-connect?action=disconnect', {}); if (!r.ok) return toast(r.error || 'No se pudo', { kind: 'bad' }); app.router = null; toast('Cuenta desconectada', { kind: 'ok' }); await refresh('keys'); } },
], { anchor: b, align: 'end' }));

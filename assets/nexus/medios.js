// assets/nexus/medios.js — Bytgon Nexus · Proveedores 3 (v209) · vista «Medios»: por dónde salen las imágenes, el vídeo, la voz y lo
// demás, y de qué bolsillo. Tres bloques:
//   1. «Con lo que tienes seleccionado»: una fila por capacidad con quién lo hará HOY (lo dice el servidor: /api/nexus?action=media),
//      y, si el proveedor seleccionado sabe hacerlo, el interruptor y el modelo que usará para eso (action=caps / caps_save).
//   2. «Si lo seleccionado no puede»: la norma de gasto del dueño (policy_save).
//   3. «Gratis y barato»: vías comprobadas en la documentación oficial de cada servicio, con su fuente (state.guide).
// Nada de esto genera ni gasta: solo planifica y guarda preferencias.
import { $, esc, icon, toast, confirm, menu } from '/assets/studio-kit/kit.js?v=2550';
import { app, on, load, refresh, go, render, post, askAgent, brand, prov, provLabel, chip, empty, skeleton, ext, plural } from './core.js?v=2550';
import * as RU from './rutas.js?v=2550';

const M = (app.medios = app.medios || { selected: '', now: null, nowFor: '', caps: {}, loading: false, gf: { kind: '', cost: '' } });
const media = () => (app.data && app.data.media) || null;
/* enlace directo: /nexus.html?sel=<proveedor>#/medios abre la vista con ese proveedor elegido */
try { const q = new URLSearchParams(location.search).get('sel'); if (q && !M.selected) M.selected = q.toLowerCase().replace(/[^a-z0-9_]/g, ''); } catch {}
const POCKET = { plan: 'blue', points: 'blue', credits: 'blue', flat: 'blue', local: 'blue', free: 'ok', balance: '' };

/** Proveedor del que se habla: el elegido aquí, el del chat del panel, lo último que respondió o el primero conectado. */
export function selectedId() {
  const m = media(); const ids = new Set((m ? m.profiles : []).map((p) => p.id));
  const cands = [M.selected, app.host && app.host.provider, m && m.last_chat, (app.data.providers.find((p) => p.configured && !p.url_in_model) || {}).id, 'bytgon_router'];
  return cands.find((x) => x && (ids.has(x) || prov(x))) || 'bytgon_router';
}
const label = (id) => { const m = media(); const p = m && m.profiles.find((x) => x.id === id); return (p && p.label) || provLabel(id); };

async function loadNow(id) {
  if (M.loading) return; M.loading = true;
  const model = app.host && app.host.provider === id ? (app.host.model || '') : '';
  const [now, caps] = await Promise.all([app.api('media&selected=' + encodeURIComponent(id) + (model ? '&model=' + encodeURIComponent(model) : '')), M.caps[id] ? Promise.resolve(M.caps[id]) : app.api('caps&provider=' + encodeURIComponent(id))]);
  M.loading = false; M.now = now; M.nowFor = id; if (caps && caps.ok) M.caps[id] = caps;
  if (app.view === 'medios' || app.view === 'inicio') render();
}

/* ───────── 1 · con lo seleccionado ───────── */
function who(r) {
  if (r.state === 'ask') return `<span class="pv-now-who ask">${icon('circle-help')}<span>Te preguntaré antes</span></span>`;
  if (r.state === 'none' || r.state === 'off') return `<span class="pv-now-who none">${icon('ban')}<span>${r.state === 'off' ? 'Apagado' : 'Sin vía'}</span></span>`;
  if (r.state === 'tool') return `<span class="pv-now-who">${icon('wrench')}<span class="pv-ell"><b>${esc(r.provider_label)}</b></span></span>`;
  return `<span class="pv-now-who">${brand(r.provider, 20)}<span class="pv-ell"><b>${esc(r.provider_label || r.provider)}</b>${r.model && r.model !== 'auto' ? ` · <span class="pv-dim">${esc(r.model)}</span>` : ''}</span></span>`;
}
function pocketChip(r) {
  if (r.state === 'ask') return chip('sin gastar hasta que elijas', 'warn');
  if (r.state === 'none' || r.state === 'off') return '';
  if (r.state === 'tool') return chip('gratis', 'ok');
  const txt = { selected: 'lo seleccionado', route: 'ruta fija', router: 'principal', free: '', other: 'otra key' }[r.state] || '';
  return chip(r.pocket_text || '', POCKET[r.pocket] || '') + (txt ? `<span class="pv-xs pv-dim">${esc(txt)}</span>` : '');
}
function control(r, caps, sel) {
  const k = caps && caps.kinds ? caps.kinds.find((x) => x.id === r.kind) : null;
  /* el interruptor y el modelo «mientras esté seleccionado» son de las suscripciones y cuentas con uso incluido; con un proveedor de pago
     por uso manda Enrutado (ahí se fija el proveedor y el modelo de cada medio) */
  if (k && k.ok && caps.subscription) {
    const ms = k.models || []; const cur = k.model || '';
    const opts = `<option value="">${esc(k.engine === 'chat' ? 'el modelo del chat' : (k.def || 'el mejor disponible'))}</option>` + ms.map((m) => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.name && m.name !== m.id ? m.name : m.id)}${k.free_model === m.id ? ' · gratis' : ''}</option>`).join('') + (cur && !ms.some((m) => m.id === cur) ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : '');
    return `<div class="pv-now-ctl"><label class="pv-sw" title="Usar ${esc(label(sel))} para esto mientras esté seleccionado"><input type="checkbox" data-change="md-on" data-k="${esc(r.kind)}" ${k.on ? 'checked' : ''}><i></i><span>${k.on ? (r.state === 'tool' ? 'Activada · tu cuenta no la admitió' : 'Por ' + esc(label(sel))) : 'Apagado'}</span></label>
      ${k.on && r.state !== 'tool' && r.kind !== 'web' ? `<select class="sk-in sm" data-change="md-model" data-k="${esc(r.kind)}" aria-label="Modelo para ${esc(r.label)}">${opts}</select>` : ''}${k.beta ? chip('sin probar con cuenta real', 'warn') : ''}</div>${k.note && !r.note ? `<div class="pv-xs pv-dim">${esc(k.note)}</div>` : ''}`;
  }
  if (r.state === 'ask' && (r.options || []).length) return `<div class="pv-now-ctl"><span class="pv-xs pv-muted">Puedo hacerlo con:</span>${r.options.map((o) => `<button class="pv-fchip" data-act="md-fix" data-k="${esc(r.kind)}" data-p="${esc(o.provider)}" data-tip="Usar siempre ${esc(o.label)} para esto (lo fija en Enrutado)">${esc(o.label)} · ${esc(o.cost)}</button>`).join('')}</div>`;
  if (r.state === 'route' || (['image', 'image_edit', 'video', 'tts', 'music', '3d', 'vision'].includes(r.kind) && ['router', 'other', 'free', 'selected'].includes(r.state))) return `<div class="pv-now-ctl"><button class="sk-btn xs ghost" data-go="enrutado" data-tip="Fijar otro proveedor o un modelo concreto para esto">${icon('route')}${r.state === 'route' ? 'Cambiar en Enrutado' : 'Elegir proveedor y modelo en Enrutado'}</button></div>`;
  return '';
}
function nowRow(r, caps, sel) {
  const why = r.why ? `<div class="pv-now-why">${esc(r.why)}${r.source ? ' ' + ext(r.source, 'Fuente') : ''}</div>` : (r.note ? `<div class="pv-now-why">${esc(r.note)}</div>` : '');
  const then = (r.then || []).length ? `<div class="pv-xs pv-dim">Si falla: ${esc(r.then.join(' → '))}</div>` : '';
  return `<div class="pv-now ${r.state}" data-kind="${esc(r.kind)}">
    <div class="k">${icon(r.icon || 'circle')}<b>${esc(r.label)}</b></div>
    <div class="w">${who(r)}<div class="pv-row wrap" style="gap:6px;margin-top:4px">${pocketChip(r)}</div>${then}</div>
    <div class="c">${control(r, caps, sel)}${why}</div></div>`;
}
function blockNow() {
  const m = media(); const sel = selectedId(); const now = M.nowFor === sel ? M.now : null; const caps = M.caps[sel] || null;
  const chat = app.host && app.host.provider; const p = m.profiles.find((x) => x.id === sel);
  const opt = (x) => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.label)}${x.id === chat ? ' — en el chat ahora' : ''}${x.subscription ? ' · ' + esc(x.billing_text) : ''}</option>`;
  const on = m.profiles.filter((x) => x.configured), off = m.profiles.filter((x) => !x.configured);
  return `<div class="pv-sec"><h2>Con lo que tienes seleccionado</h2>
    <p class="lead">Lo que eliges en el selector del chat manda: si ese proveedor sabe hacer algo, lo hace él. Aquí ves quién hará cada cosa y de qué bolsillo sale.</p>
    <div class="pv-filters"><select class="sk-in" id="pvMdSel" style="max-width:340px" aria-label="Proveedor seleccionado">${on.map(opt).join('')}${off.length ? `<optgroup label="Sin conectar">${off.map(opt).join('')}</optgroup>` : ''}</select>
      ${now && now.ok ? `<span class="pv-small pv-muted">${esc(now.billing_long || '')}</span>` : ''}</div>
    ${p && !p.configured ? `<div class="pv-banner info">${icon('info')}<div class="grow">${esc(label(sel))} todavía no está conectado: esto es lo que haría una vez conectado.<div class="acts"><button class="sk-btn sm" data-go="${p.subscription ? 'cuentas' : 'proveedores'}" data-sub="${esc(sel)}">Conectarlo</button></div></div></div>` : ''}
    ${!now ? skeleton(4) : !now.ok ? `<div class="pv-banner bad">${icon('circle-alert')}<div class="grow">${esc(now.error || 'No se pudo calcular.')}</div></div>` : `<div class="pv-nows">${now.rows.map((r) => nowRow(r, caps, sel)).join('')}</div>`}
  </div>`;
}

/* ───────── 2 · la norma ───────── */
function blockPolicy() {
  const m = media(); const sel = selectedId(); const now = M.nowFor === sel ? M.now : null;
  const HELP = { auto: 'Recomendado. Con una suscripción seleccionada nunca gasto saldo de otra API sin preguntarte; con un proveedor de pago por uso, todo sigue como siempre.', ask: 'Siempre te lo pregunto en el chat, con las opciones y lo que cuesta cada una. No se gasta nada hasta que eliges.', router: 'Sin preguntar: el Bytgon Router si tiene saldo y, si no, una vía gratuita. Ninguna otra key de pago.', free: 'Nunca se gasta saldo: solo vías gratuitas (calidad y límites más modestos).', any: 'Como antes de esta versión: Router primero y, si falla, cualquier otro proveedor con key.' };
  return `<div class="pv-sec"><h2>Si lo seleccionado no puede</h2>
    <p class="lead">Qué hago cuando pides algo que el proveedor seleccionado no sabe hacer${now && now.ok && now.label ? ` (ahora, con ${esc(now.label)}: <b>${esc(now.policy_text || '')}</b>)` : ''}.</p>
    <div class="pv-pol" role="radiogroup" aria-label="Norma de gasto">${m.policies.map((o) => `<label class="${m.policy === o.id ? 'on' : ''}"><input type="radio" name="pvPol" value="${esc(o.id)}" data-change="md-policy" ${m.policy === o.id ? 'checked' : ''}><div><b>${esc(o.text.split(':')[0])}</b><span>${esc(HELP[o.id] || '')}</span></div></label>`).join('')}</div>
    <p class="pv-xs pv-dim" style="margin-top:8px">Lo que fijes en ${`<a href="#/enrutado" data-go="enrutado">Enrutado</a>`} para un tipo de medio se respeta siempre: es una elección tuya, no un gasto por sorpresa.</p></div>`;
}

/* ───────── 3 · gratis y barato ───────── */
const GK = [['', 'Todo'], ['image', 'Imágenes'], ['video', 'Vídeo'], ['text', 'Texto y agente'], ['voice', 'Voz']];
const GC = [['', 'Todo'], ['free', 'Gratis'], ['sub', 'Con suscripción'], ['cheap', 'Barato']];
const COST_CHIP = { free: ['gratis', 'ok'], sub: ['con tu suscripción', 'blue'], cheap: ['barato', ''] };
function guideAction(r) {
  if (r.in_bytgon === false) return chip('todavía no integrado en Bytgon');
  if (r.via === 'mcp') return r.connected ? chip('conectado', 'ok', 'circle-check') + `<button class="sk-btn sm" data-act="md-ask" data-id="${esc(r.id)}">${icon('message-square')}Pedírselo al agente</button>` : `<button class="sk-btn sm blue" data-act="md-hub" data-id="${esc(r.id)}">${icon('link')}Conectar con mi cuenta</button>`;
  if (r.via === 'cli') return r.connected ? chip('instalado en este servidor', 'ok', 'circle-check') + `<button class="sk-btn sm" data-act="md-ask" data-id="${esc(r.id)}">${icon('message-square')}Pedírselo al agente</button>` : `<a class="sk-btn sm blue" href="${esc(r.src)}" target="_blank" rel="noopener noreferrer">${icon('external-link')}Cómo se instala</a><button class="sk-btn sm" data-act="md-cli" data-id="${esc(r.id)}" data-tip="El agente te enseña el comando oficial y espera tu visto bueno antes de ejecutar nada">${icon('file-code')}Que me guíe el agente</button>`;
  if (r.connected || r.no_key) return `<button class="sk-btn sm" data-act="md-guide-use" data-id="${esc(r.id)}">${icon('route')}Usar para…</button>${r.no_key && r.vault && !r.connected ? `<button class="sk-btn sm ghost" data-go="proveedores" data-sub="${esc(r.vault)}">${icon('key-round')}Poner mi clave</button>` : ''}`;
  const acc = r.via === 'provider' && (media().profiles.find((p) => p.id === r.provider) || {}).subscription;
  return `<button class="sk-btn sm blue" data-go="${acc ? 'cuentas' : 'proveedores'}" data-sub="${esc(r.provider || r.vault || '')}">${icon(acc ? 'user-round' : 'key-round')}${r.vault === 'local_image' ? 'Poner su dirección' : 'Añadir su key'}</button>`;
}
function guideCard(r) {
  const state = r.via === 'mcp' || r.via === 'cli' ? '' : r.connected ? chip('conectado', 'ok') : (r.no_key ? chip('sin key', 'ok') : '');
  const kinds = (r.kinds || []).map((k) => ({ image: 'imágenes', video: 'vídeo', text: 'texto y agente', voice: 'voz', music: 'música', '3d': '3D' }[k] || k)).join(' · ');
  return `<div class="pv-guide ${r.cost}" data-guide="${esc(r.id)}"><div class="hd">${brand(r.brand || r.provider || r.vault || r.id, 26)}<div class="t"><b>${esc(r.name)}</b><span>${esc(kinds)}</span></div>${chip(COST_CHIP[r.cost][0], COST_CHIP[r.cost][1])}${state}</div>
    <p>${esc(r.what)}</p>
    ${r.limit ? `<p class="pv-small pv-muted">${icon('gauge')} ${esc(r.limit)}</p>` : ''}
    ${r.caveat ? `<p class="pv-small pv-muted">${icon('info')} ${esc(r.caveat)}</p>` : ''}
    ${r.how && !r.connected ? `<p class="pv-small pv-muted">${icon('route')} ${esc(r.how)}</p>` : ''}
    <div class="ft">${guideAction(r)}<span style="flex:1"></span>${r.src ? ext(r.src, 'Fuente oficial') : ''}</div></div>`;
}
function blockGuide() {
  const g = app.data.guide; if (!g || !(g.routes || []).length) return '';
  const f = M.gf; const list = g.routes.filter((r) => (!f.kind || (r.kinds || []).includes(f.kind)) && (!f.cost || r.cost === f.cost));
  return `<div class="pv-sec"><h2>Gratis y barato <span class="c">${list.length}</span></h2>
    <p class="lead">Vías para hacer muchas imágenes y vídeos gastando poco o nada. Cada dato sale de la documentación oficial del servicio, comprobada el ${esc(g.verified_text || g.verified)}; los precios y los límites cambian, así que cada tarjeta lleva su fuente.</p>
    <div class="pv-row wrap" style="margin:0 0 8px">${GK.map(([v, l]) => `<button type="button" class="pv-fchip ${f.kind === v ? 'on' : ''}" data-act="md-gk" data-v="${v}">${l}</button>`).join('')}<span class="pv-vsep"></span>${GC.map(([v, l]) => `<button type="button" class="pv-fchip ${f.cost === v ? 'on' : ''}" data-act="md-gc" data-v="${v}">${l}</button>`).join('')}</div>
    ${list.length ? `<div class="pv-grid">${list.map(guideCard).join('')}</div>` : empty('search', 'Ninguna vía coincide con ese filtro.')}
    ${(g.not || []).length ? `<h2 style="margin-top:22px">Lo que no se puede, y por qué</h2>${g.not.map((w) => `<div class="pv-what no">${brand(w.brand || w.id, 24)}<div><div class="t">${esc(w.name)}</div><div class="d">${esc(w.why)} ${w.src ? ext(w.src, 'Fuente oficial') : ''}</div></div><span></span></div>`).join('')}` : ''}</div>`;
}

export function view() {
  const m = media();
  const head = `<div class="pv-h"><h1>Medios</h1><span class="sub">Imágenes, vídeo, voz y lo demás: quién lo hace, de qué bolsillo sale y cómo gastar menos</span></div>`;
  if (!m) return head + `<div class="pv-banner">${icon('triangle-alert')}<div class="grow"><b>Falta reiniciar Bytgon para estrenar esta parte.</b> La versión nueva está instalada, pero el servicio sigue con la anterior en memoria (<span class="pv-mono">sudo systemctl restart bytgon</span>). El resto de Proveedores funciona como siempre.</div></div>`;
  return head + (m.live !== false ? '' : `<div class="pv-banner">${icon('triangle-alert')}<div class="grow"><b>Lo que elijas aquí se aplicará cuando se reinicie Bytgon.</b> El agente que está en memoria es el de la versión anterior y todavía no mira esta norma.</div></div>`)
    + blockNow() + blockPolicy() + blockGuide();
}
export function after() { const sel = selectedId(); if (media() && M.nowFor !== sel && !M.loading) loadNow(sel); }

/* ───────── órdenes ───────── */
const reloadNow = async () => { const sel = selectedId(); delete M.caps[sel]; M.nowFor = ''; await loadNow(sel); };
on('change:md-on', async (inp) => { const sel = selectedId(); const r = await app.api('caps_save', { provider: sel, kind: inp.dataset.k, on: inp.checked }); if (!r.ok) { toast(r.error || 'No se pudo guardar', { kind: 'bad' }); inp.checked = !inp.checked; return; } M.caps[sel] = r; toast(inp.checked ? `${label(sel)} hará esto mientras esté seleccionado` : `${label(sel)} ya no se usará para esto`, { kind: 'ok' }); M.nowFor = ''; await loadNow(sel); });
on('change:md-model', async (s) => { const sel = selectedId(); const r = await app.api('caps_save', { provider: sel, kind: s.dataset.k, model: s.value }); if (!r.ok) return toast(r.error || 'No se pudo guardar', { kind: 'bad' }); M.caps[sel] = r; toast(s.value ? 'Modelo guardado: ' + s.value : 'Se usará el modelo por defecto', { kind: 'ok' }); M.nowFor = ''; await loadNow(sel); });
on('change:md-policy', async (inp) => { const r = await app.api('policy_save', { fallback: inp.value }); if (!r.ok) return toast(r.error || 'No se pudo guardar', { kind: 'bad' }); app.data.media.policy = r.policy; toast('Norma guardada', { kind: 'ok' }); M.nowFor = ''; render(); });
/* fijar un tipo de medio a un proveedor (lo guarda en Enrutado, que es donde vive esa elección) */
async function fixKind(kind, provider) {
  const rk = kind === 'image_edit' ? 'image' : kind; const kl = (app.data.route_kinds.find((x) => x.id === rk) || {}).label || rk;
  if (!await confirm({ title: `Usar siempre ${provLabel(provider)} para «${kl}»`, text: 'Se fija en Enrutado. A partir de ahora no se te preguntará para esto y saldrá por ese proveedor, sea cual sea el que tengas seleccionado en el chat.', detail: 'Lo puedes quitar cuando quieras en Enrutado → Papeles.', ok: 'Fijarlo' })) return;
  app.routing = app.routing || { agents: {}, council: { members: [], chair: null, mode: 'synthesis', enabled: false } };
  app.routing.agents[rk] = { mode: 'fixed', provider, model: 'auto' }; app.routingDirty = true;
  if (await RU.saveRouting()) { M.nowFor = ''; await loadNow(selectedId()); }
}
on('md-fix', (b) => fixKind(b.dataset.k, b.dataset.p));
const route = (id) => ((app.data.guide || {}).routes || []).find((x) => x.id === id) || null;
/* conectores oficiales (Runway, Luma, Suno…): viven en el Centro de conexiones del panel */
on('md-hub', (b) => { const r = route(b.dataset.id); if (post({ type: 'hub' })) { if (!app.embed) toast('He abierto el Centro de conexiones en el panel de Bytgon: busca «' + (r ? r.name : '') + '» y pulsa Conectar.', { ms: 8000 }); return; } window.open('/admin.html', '_blank', 'noopener'); toast('Abre el panel de Bytgon → menú lateral → «Hub de Conexiones», busca «' + (r ? r.name : '') + '» y pulsa Conectar.', { ms: 10000 }); });
on('md-ask', (b) => { const r = route(b.dataset.id); if (!r) return; askAgent(r.via === 'cli' ? 'Quiero usar mi suscripción de Dreamina: lee las instrucciones del CLI oficial que está instalado en este servidor, dime cuántos créditos tengo y qué modelos de imagen y de vídeo puedo usar. No generes nada todavía.' : `Quiero usar mi suscripción de ${r.name}: mira con mcp_list_tools qué puede hacer su conector y explícame en pocas líneas qué modelos tengo y cuánto cuesta cada cosa. No generes nada todavía.`); });
on('md-cli', (b) => { const r = route(b.dataset.id); if (!r) return; askAgent(`Quiero usar mi suscripción de Dreamina con su CLI oficial para agentes. Lee su página oficial (${r.src}), enséñame el comando de instalación EXACTO que indica y qué hace, y ESPERA mi visto bueno antes de ejecutar nada. Después me guías para iniciar sesión (te dará un enlace y un código que abro yo).`); });
on('md-gk', (b) => { M.gf.kind = b.dataset.v; render(); });
on('md-gc', (b) => { M.gf.cost = b.dataset.v; render(); });
on('md-guide-use', (b) => { const r = route(b.dataset.id); if (!r) return; const eng = r.provider || r.vault || r.id; const items = [];
  if ((r.kinds || []).includes('image') && r.engine_image !== false) items.push({ label: 'Usarlo siempre para imágenes', icon: 'image', run: () => fixKind('image', r.engine_image || eng) });
  if ((r.kinds || []).includes('video') && r.engine_video !== false) items.push({ label: 'Usarlo siempre para vídeo', icon: 'video', run: () => fixKind('video', r.engine_video || eng) });
  if ((r.kinds || []).includes('text') && r.provider && prov(r.provider)) items.push({ label: 'Usarlo en el chat', icon: 'message-square', run: () => import('./core.js?v=2550').then((c) => c.useInChat(r.provider, r.model || '')) }, { label: 'Ver sus modelos', icon: 'cpu', run: () => go('modelos', r.provider) });
  if (!items.length) return toast('Esta vía se usa pidiéndola por su nombre al agente.', { ms: 5000 });
  menu(items, { anchor: b, align: 'start' }); });
document.addEventListener('change', (e) => { const t = e.target; if (t && t.id === 'pvMdSel') { M.selected = t.value; M.nowFor = ''; render(); } });

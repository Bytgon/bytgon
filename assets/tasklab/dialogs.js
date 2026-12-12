// assets/tasklab/dialogs.js — Bytgon Task Lab 2 (v202) · diálogos: menú «Nueva», avisos, ficha de tarea, editor, diario de una
// ejecución (en vivo) y editor de notas. Recibe `app` (assets/tasklab/app.js) en cada llamada: no guarda estado propio.
import { $, $$, el, esc, icon, toast, undoToast, dialog, confirm, menu, debounce } from '/assets/studio-kit/kit.js?v=2550';
import S from './tl-schedule.js?v=2110';

const KIND = { agent: { l: 'Tarea del agente', ic: 'bot', d: 'El agente hace el trabajo a esa hora' }, reminder: { l: 'Recordatorio', ic: 'bell', d: 'Solo te avisa; sin IA y sin coste' }, social: { l: 'Publicación en redes', ic: 'megaphone', d: 'Publica directamente, sin IA' }, check: { l: 'Comprobación web', ic: 'activity', d: 'Vigila que una dirección responde; sin IA' } };
const pad = (n) => String(n).padStart(2, '0');
const money = (n) => (n == null || !isFinite(n) ? '—' : n === 0 ? '0 $' : n < 0.01 ? '<0,01 $' : n.toFixed(n < 1 ? 3 : 2).replace('.', ',') + ' $');
const dur = (ms) => { if (ms == null) return '—'; if (ms < 1000) return ms + ' ms'; const s = Math.round(ms / 1000); if (s < 90) return s + ' s'; const m = Math.round(s / 60); return m < 90 ? m + ' min' : (Math.round(m / 6) / 10) + ' h'; };
const when = (iso, tz) => (iso ? S.fmtWhen(Date.parse(iso), tz) : '—');
const st = (state, label) => `<span class="tl-st ${esc(state)}">${esc(label || state)}</span>`;
const cls = (t) => (t.state === 'blocked' || t.state === 'failed' ? 'bad' : t.attention || t.state === 'retrying' ? 'warn' : t.state === 'completed' ? 'ok' : '');
const FLOW = [
  { name: 'Redactar', prompt: 'Con las fuentes y los datos del paso anterior, redacta el texto completo. Empieza por una respuesta directa, cita las fuentes con su enlace y no inventes cifras. Déjalo guardado como BORRADOR (no publiques todavía) y devuelve su identificador.' },
  { name: 'Revisar', prompt: 'Revisa el borrador del paso anterior: comprueba cada dato contra su fuente, corrige estilo y ortografía, y confirma que no falta nada de lo pedido. Devuelve el identificador del borrador ya corregido y un resumen de los cambios.' },
  { name: 'Publicar y verificar', prompt: 'Publica el borrador revisado del paso anterior. Después abre su dirección pública y comprueba que responde y muestra el contenido. Devuelve la dirección pública como artefacto de tipo "url".' },
];

/* ───────── menú «Nueva» ───────── */
export function newMenu(app, anchor) {
  return menu([
    ...Object.entries(KIND).map(([k, v]) => ({ label: v.l, sub: v.d, icon: v.ic, run: () => taskEditor(app, null, { kind: k }) })),
    { sep: true },
    { label: 'Flujo: investigar → redactar → revisar → publicar', sub: 'cuatro pasos encadenados, con comprobación final', icon: 'list-checks', run: () => taskEditor(app, null, { kind: 'agent', flow: true }) },
    { label: 'Nota', icon: 'sticky-note', run: () => noteEditor(app, null) },
  ], { anchor, align: 'end' });
}

/* ───────── avisos ───────── */
export async function inboxSheet(app) {
  const r = await app.api('inbox'); const items = r.ok ? r.items : (app.data.inbox.items || []);
  const body = el(`<div class="tl-list">${items.length ? items.map((i) => `<button class="tl-item" data-t="${esc(i.task_id || '')}" data-r="${esc(i.run_id || '')}" style="${i.read ? 'opacity:.72' : ''}"><span class="ic">${icon(i.level === 'bad' ? 'circle-alert' : i.level === 'warn' ? 'triangle-alert' : i.level === 'good' ? 'circle-check' : 'bell')}</span><div class="mid"><div class="t">${esc(i.title)}</div><div class="d wrap">${esc(i.text)}</div></div><span class="tm" style="min-width:74px">${esc(S.fmtWhen(Date.parse(i.at), app.tz, { weekday: false }))}</span></button>`).join('') : `<div class="tl-empty">${icon('bell')}<h3>Sin avisos</h3><p>Aquí aparecerá lo que falle, se bloquee o necesite tu aprobación.</p></div>`}</div>`);
  app.api('inbox_read', {}).then(() => { app.data.inbox.unread = 0; app.data.inbox.items.forEach((i) => (i.read = true)); const b = document.querySelector('#tlBell .tl-badge'); if (b) b.remove(); });
  await dialog({ title: 'Avisos', sub: 'lo último que ha pasado con tus tareas', body, width: 560, buttons: [{ label: 'Cerrar', value: null }], onOpen: (api) => $$('[data-t]', api.box).forEach((b) => (b.onclick = () => { api.close(null); if (b.dataset.r) runSheet(app, b.dataset.r); else if (b.dataset.t) taskSheet(app, b.dataset.t); })) });
}

/* ───────── ficha de tarea ───────── */
export async function taskSheet(app, id) {
  const r = await app.api('task&id=' + encodeURIComponent(id)); if (!r.ok) return toast(r.error || 'Esa tarea ya no existe', { kind: 'warn' });
  const t = r.task; const k = KIND[t.kind] || KIND.agent; const z = (t.schedule && t.schedule.tz) || app.tz;
  const btn = (act, label, ic, extra = '') => `<button class="sk-btn sm ${extra}" data-act="${act}">${icon(ic)}${label}</button>`;
  const acts = [];
  if (t.state === 'waiting') acts.push(btn('approve', 'Aprobar', 'check', 'primary'), btn('reject', 'Rechazar', 'x'));
  if (['blocked', 'failed'].includes(t.state)) acts.push(btn('retry', 'Reintentar', 'rotate-cw', 'primary'));
  if (t.state === 'incomplete') acts.push(btn('retry', 'Continuar', 'play', 'primary'));
  if (t.state === 'retrying') acts.push(btn('retry', 'Reintentar ya', 'rotate-cw'));
  if (['running', 'queued'].includes(t.state)) acts.push(btn('cancel', 'Detener', 'square', 'danger'));
  if (!['running', 'queued'].includes(t.state)) acts.push(btn('run', 'Ejecutar ahora', 'play'));
  if (t.state === 'paused') acts.push(btn('resume', 'Reanudar', 'circle-play')); else if (!t.final) acts.push(btn('pause', 'Pausar', 'circle-pause'));
  if (t.schedule.kind !== 'once' && t.next_run && !t.paused) acts.push(btn('skip', 'Saltar la próxima', 'skip-forward'));
  acts.push(btn('edit', 'Editar', 'pencil'), btn('duplicate', 'Duplicar', 'copy'), btn('delete', 'Eliminar', 'trash-2', 'danger'));
  const ai = t.kind !== 'agent' ? 'sin IA' : t.ai.provider ? `${t.ai.provider} · ${t.ai.model || 'modelo por defecto'}` : `automático (${app.data.providers.auto.ok ? app.data.providers.auto.label + ' · ' + app.data.providers.auto.model : 'sin proveedor'})`;
  const body = el(`<div>
    <div class="row wrap" style="margin-bottom:8px">${st(t.state, t.state_label)}<span class="tl-pill">${icon(k.ic)} ${k.l}</span>${(t.tags || []).map((x) => `<span class="tl-pill">#${esc(x)}</span>`).join('')}</div>
    <div class="tl-explain ${cls(t)}">${esc(t.explain || t.schedule_text)}</div>
    <div class="tl-sheet-acts">${acts.join('')}</div>
    <div class="tl-kv">
      <div><div class="k">Horario</div><div class="v" title="${esc(t.schedule_text)}">${esc(t.schedule_text)}</div></div>
      <div><div class="k">Próxima</div><div class="v">${esc(t.next_run ? when(t.next_run, z) : (t.occ && t.occ.retry_at ? 'reintento ' + when(t.occ.retry_at, z) : '—'))}</div></div>
      <div><div class="k">IA</div><div class="v" title="${esc(ai)}">${esc(ai)}</div></div>
      <div><div class="k">Hechas / intentos</div><div class="v">${t.stats.completed} / ${t.stats.attempts}${t.stats.skipped ? ` · ${t.stats.skipped} omitidas` : ''}</div></div>
      <div><div class="k">Gasto acumulado</div><div class="v">${money(t.stats.cost_usd)}</div></div>
      ${t.limits.budget_usd ? `<div><div class="k">Tope por ejecución</div><div class="v">${money(t.limits.budget_usd)}</div></div>` : ''}
    </div>
    ${t.expect && t.expect.type !== 'none' ? `<div class="sk-hint">${icon('shield-check')} Se da por hecha solo si ${esc(({ artifact_url: 'la dirección que devuelva el agente responde' + (t.expect.contains ? ` y contiene «${t.expect.contains}»` : ''), url: `${t.expect.url} responde` + (t.expect.contains ? ` y contiene «${t.expect.contains}»` : ''), file: `existe el archivo ${t.expect.path}`, text: `el resultado contiene «${t.expect.text}»` })[t.expect.type])}.</div>` : ''}
    ${(r.effects || []).length ? `<div class="tl-sec" style="margin-top:12px"><h2>${icon('repeat')}Ya hecho en esta ejecución (no se repetirá)</h2><div class="tl-list">${r.effects.map((e) => `<div class="tl-item" style="cursor:default"><span class="ic">${icon('check')}</span><div class="mid"><div class="t">${esc(e.label)}</div><div class="d">${esc(when(e.at, z))}${e.result && (e.result.url || e.result.public_url) ? ' · ' + esc(e.result.url || e.result.public_url) : ''}</div></div></div>`).join('')}</div></div>` : ''}
    ${t.prompt ? `<details class="tl-adv" style="margin-top:10px"><summary>Instrucción</summary><div class="tl-explain" style="white-space:pre-wrap">${esc(t.prompt)}</div></details>` : ''}
    ${(t.chain || []).length ? `<div class="sk-hint">${icon('list-checks')} Flujo: después vienen ${t.chain.length} paso(s): ${esc(t.chain.map((c, i) => c.name || 'paso ' + (i + 2)).join(' → '))}</div>` : ''}
    <div class="tl-sec" style="margin-top:14px"><h2>${icon('history')}Ejecuciones <span class="c">${r.runs.length}</span></h2>${r.runs.length ? `<div class="tl-list">${r.runs.slice(0, 12).map((x) => `<button class="tl-item" data-run="${esc(x.id)}"><span class="tm" style="min-width:96px">${esc(S.fmtWhen(Date.parse(x.started_at || x.queued_at), z, { weekday: false }))}</span><div class="mid"><div class="t">Intento ${x.attempt}${x.legacy ? ' (planificador anterior)' : ''}</div><div class="d">${esc(x.error ? app.errText(x.error) : (x.summary || '').slice(0, 140))}</div></div>${st(x.status, app.label('runs', x.status))}</button>`).join('')}</div>` : '<div class="muted small">Todavía no se ha ejecutado.</div>'}</div>
  </div>`);
  await dialog({ title: t.name, sub: `creada ${when(t.created_at, z)} · ${t.created_by || ''}`, body, width: 640, buttons: [{ label: 'Cerrar', value: null }], onOpen: (api) => {
    $$('[data-act]', api.box).forEach((b) => (b.onclick = async () => { const a = b.dataset.act; if (a === 'edit') { api.close(null); return taskEditor(app, t); } if (a === 'delete' || a === 'duplicate') api.close(null); const { doAction } = await import('./app.js?v=2550'); await doAction(a, t.id, b); if (!['delete', 'duplicate', 'cancel'].includes(a) && api.box.isConnected) { api.close(null); taskSheet(app, t.id); } }));
    $$('[data-run]', api.box).forEach((b) => (b.onclick = () => { api.close(null); runSheet(app, b.dataset.run); }));
  } });
}

/* ───────── editor de tarea ───────── */
function schedToForm(s, tz) {
  const f = { mode: 'once', date: '', time: '09:00', every: 'day', days: [1], dom: 1, minute: 0, n: 30, unit: 60, cron: '0 9 * * *', tz: (s && s.tz) || tz };
  const setDT = (ms) => { const p = S.partsAt(ms, f.tz); f.date = p.y + '-' + pad(p.mo) + '-' + pad(p.d); f.time = pad(p.h) + ':' + pad(p.mi); };
  setDT(Date.now() + 3600000);
  if (!s) return f;
  if (s.kind === 'once') { f.mode = 'once'; const ms = Date.parse(s.run_at); if (isFinite(ms)) setDT(ms); }
  else if (s.kind === 'interval') { f.mode = 'interval'; const sec = Number(s.interval_seconds) || 1800; if (sec % 86400 === 0) { f.unit = 86400; f.n = sec / 86400; } else if (sec % 3600 === 0) { f.unit = 3600; f.n = sec / 3600; } else { f.unit = 60; f.n = Math.max(1, Math.round(sec / 60)); } }
  else if (s.kind === 'cron') { f.cron = s.cron; const r = S.readCron(s.cron); if (r) { f.mode = 'repeat'; f.every = r.every; if (r.time) f.time = r.time; if (r.days) f.days = r.days; if (r.dom) f.dom = r.dom; if (r.minute != null) f.minute = r.minute; } else f.mode = 'cron'; }
  return f;
}
function formToSched(f) {
  if (f.mode === 'once') { const [y, mo, d] = String(f.date || '').split('-').map(Number); const [h, mi] = String(f.time || '').split(':').map(Number); if (!y || !mo || !d || !isFinite(h)) return { kind: 'once', run_at: '', tz: f.tz }; return { kind: 'once', run_at: new Date(S.zonedTime(y, mo, d, h, mi || 0, f.tz)).toISOString(), tz: f.tz }; }
  if (f.mode === 'interval') return { kind: 'interval', interval_seconds: Math.round((Number(f.n) || 0) * f.unit), tz: f.tz };
  if (f.mode === 'repeat') return { kind: 'cron', cron: S.buildCron({ every: f.every, time: f.time, days: f.days, dom: f.dom, minute: f.minute }), tz: f.tz };
  return { kind: 'cron', cron: f.cron, tz: f.tz };
}
export async function taskEditor(app, task, prefill = {}) {
  const isNew = !task; const src = task || {}; const P = app.data.providers; const defaults = app.data.settings.defaults;
  const F = {
    kind: src.kind || prefill.kind || 'agent', name: src.name || prefill.name || '', prompt: src.prompt || prefill.prompt || '',
    s: schedToForm(src.schedule || prefill.schedule || null, (app.data.settings.tz || app.tz)),
    ai: { provider: (src.ai && src.ai.provider) || '', model: (src.ai && src.ai.model) || '', effort: (src.ai && src.ai.effort) || '', fallback: !!(src.ai && src.ai.fallback) },
    expect: { type: 'none', url: '', contains: '', path: '', text: '', ...(src.expect || {}) },
    max_attempts: (src.retry && src.retry.max_attempts) || defaults.max_attempts, catchup: src.catchup || defaults.catchup, budget: src.limits && src.limits.budget_usd != null ? src.limits.budget_usd : (defaults.budget_usd ?? ''), max_minutes: (src.limits && src.limits.max_minutes) || defaults.max_minutes,
    approval: !!src.approval, chain: (src.chain || []).map((c) => ({ ...c })), max_runs: (src.limits && src.limits.max_runs) || '', until: src.limits && src.limits.until ? src.limits.until : '', tags: (src.tags || []).join(', '), notes: src.notes || '',
    social: { networks: [], media_type: 'video', media_url: '', title: '', caption: '', privacy: 'public', ...(src.social_publish || {}) }, check: { url: '', contains: '', expect_status: '2xx', ...(src.check || {}) }, rnotes: (src.reminder && src.reminder.notes) || '',
  };
  if (isNew && prefill.flow) { F.chain = FLOW.map((c) => ({ ...c, name: (window.BytgonI18n ? window.BytgonI18n.t(c.name) : c.name), prompt: (window.BytgonI18n ? window.BytgonI18n.t(c.prompt) : c.prompt), delay_seconds: 0, approval: c.name.startsWith('Publicar') })); F.expect.type = 'artifact_url'; if (!F.prompt) F.prompt = (window.BytgonI18n ? window.BytgonI18n.t('Investiga el tema: [escribe aquí el tema]. Reúne fuentes fiables y recientes con su enlace, los datos clave y las fechas. Devuelve un informe breve con todo ello para el paso de redacción.') : 'Investiga el tema: [escribe aquí el tema]. Reúne fuentes fiables y recientes con su enlace, los datos clave y las fechas. Devuelve un informe breve con todo ello para el paso de redacción.'); }
  const schedTouched = { v: isNew };
  const body = el('<div class="tl-form"></div>');
  const html = () => {
    const s = F.s; const cfg = P.providers.filter((p) => !p.url_in_model);
    const seg = (cur, opts, key) => `<div class="tl-seg" data-seg="${key}">${opts.map(([v, l, ic]) => `<button type="button" class="${cur === v ? 'on' : ''}" data-v="${v}">${ic ? icon(ic) : ''}${l}</button>`).join('')}</div>`;
    return `
    ${isNew ? `<div class="f"><div class="lb">Qué quieres programar</div>${seg(F.kind, Object.entries(KIND).map(([k, v]) => [k, v.l, v.ic]), 'kind')}<div class="help">${KIND[F.kind].d}</div></div>` : ''}
    <div class="f"><label for="eName">Nombre</label><input class="sk-in" id="eName" maxlength="200" value="${esc(F.name)}" placeholder="${F.kind === 'reminder' ? 'Llamar al gestor' : F.kind === 'check' ? 'La web responde' : 'Informe diario de ventas'}"></div>
    ${F.kind === 'agent' ? `<div class="f"><label for="ePrompt">Instrucción para el agente</label><textarea class="sk-in" id="ePrompt" rows="5" placeholder="Escríbela como se la pedirías en el chat, con el resultado que esperas. Ejemplo: «Investiga las novedades de hoy sobre X, escribe una noticia de 600 palabras con fuentes y publícala en el blog».">${esc(F.prompt)}</textarea><div class="help">Se ejecuta en una conversación nueva: di todo lo que necesita saber.</div></div>` : ''}
    ${F.kind === 'reminder' ? `<div class="f"><label for="eRNotes">Notas (opcional)</label><textarea class="sk-in" id="eRNotes" rows="2">${esc(F.rnotes)}</textarea></div>` : ''}
    ${F.kind === 'check' ? `<div class="tl-box"><div class="f"><label for="eCUrl">Dirección que hay que comprobar</label><input class="sk-in" id="eCUrl" type="url" value="${esc(F.check.url)}" placeholder="https://tu-web.com/"></div><div class="g2"><div class="f"><label for="eCCont">Debe contener (opcional)</label><input class="sk-in" id="eCCont" value="${esc(F.check.contains || '')}"></div><div class="f"><label for="eCSt">Respuesta esperada</label><select class="sk-in" id="eCSt">${[['2xx', 'Correcta (2xx)'], ['200', '200 exacto'], ['3xx', 'Redirección (3xx)'], ['404', '404']].map(([v, l]) => `<option value="${v}" ${String(F.check.expect_status) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div></div>` : ''}
    ${F.kind === 'social' ? `<div class="tl-box"><div class="f"><div class="lb">Redes</div><div class="tl-days" id="eNets">${[['youtube', 'YouTube'], ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['threads', 'Threads'], ['linkedin', 'LinkedIn'], ['x', 'X'], ['telegram', 'Telegram'], ['discord', 'Discord'], ['bluesky', 'Bluesky'], ['mastodon', 'Mastodon']].map(([n, l]) => `<button type="button" style="width:auto;padding:0 12px" class="${F.social.networks.includes(n) ? 'on' : ''}" data-net="${n}">${l}</button>`).join('')}</div><div class="help">Conecta cada red en el panel → Redes sociales.</div></div><div class="g2"><div class="f"><label for="eSType">Tipo</label><select class="sk-in" id="eSType">${[['video', 'Vídeo'], ['reel', 'Reel / Short'], ['image', 'Imagen'], ['text', 'Solo texto']].map(([v, l]) => `<option value="${v}" ${F.social.media_type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="f"><label for="eSPriv">Privacidad</label><select class="sk-in" id="eSPriv">${[['public', 'Pública'], ['unlisted', 'No listada'], ['private', 'Privada'], ['SELF_ONLY', 'Solo yo (TikTok)']].map(([v, l]) => `<option value="${v}" ${F.social.privacy === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div><div class="f"><label for="eSUrl">Dirección del vídeo o la imagen</label><input class="sk-in" id="eSUrl" type="text" inputmode="url" autocapitalize="off" spellcheck="false" value="${esc(F.social.media_url || '')}" placeholder="https://…  o un archivo del proyecto: assets/…"></div><div class="f"><label for="eSTitle">Título</label><input class="sk-in" id="eSTitle" value="${esc(F.social.title || '')}"></div><div class="f"><label for="eSCap">Texto</label><textarea class="sk-in" id="eSCap" rows="2">${esc(F.social.caption || '')}</textarea></div></div>` : ''}
    <div class="tl-box"><div class="f"><div class="lb">Cuándo</div>${seg(s.mode, [['once', 'Una vez'], ['repeat', 'Se repite'], ['interval', 'Cada cierto tiempo'], ['cron', 'Cron']], 'mode')}</div>
      ${s.mode === 'once' ? `<div class="g2"><div class="f"><label for="eDate">Día</label><input class="sk-in" id="eDate" type="date" value="${esc(s.date)}"></div><div class="f"><label for="eTime">Hora</label><input class="sk-in" id="eTime" type="time" value="${esc(s.time)}"></div></div>` : ''}
      ${s.mode === 'repeat' ? `<div class="g2"><div class="f"><label for="eEvery">Frecuencia</label><select class="sk-in" id="eEvery">${[['day', 'Cada día'], ['weekdays', 'De lunes a viernes'], ['week', 'Ciertos días de la semana'], ['month', 'Un día de cada mes'], ['hour', 'Cada hora']].map(([v, l]) => `<option value="${v}" ${s.every === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>${s.every === 'hour' ? `<div class="f"><label for="eMin">En el minuto</label><input class="sk-in" id="eMin" type="number" min="0" max="59" value="${s.minute}"></div>` : `<div class="f"><label for="eTime">Hora</label><input class="sk-in" id="eTime" type="time" value="${esc(s.time)}"></div>`}</div>${s.every === 'week' ? `<div class="tl-days" id="eDays">${(window.BytgonI18n && window.BytgonI18n.lang === 'en' ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'] : ['L', 'M', 'X', 'J', 'V', 'S', 'D']).map((l, i) => { const d = (i + 1) % 7; return `<button type="button" class="${s.days.includes(d) ? 'on' : ''}" data-d="${d}">${l}</button>`; }).join('')}</div>` : ''}${s.every === 'month' ? `<div class="f"><label for="eDom">Día del mes</label><input class="sk-in" id="eDom" type="number" min="1" max="31" value="${s.dom}" style="max-width:120px"></div>` : ''}` : ''}
      ${s.mode === 'interval' ? `<div class="g2"><div class="f"><label for="eN">Cada</label><input class="sk-in" id="eN" type="number" min="1" value="${s.n}"></div><div class="f"><label for="eUnit">Unidad</label><select class="sk-in" id="eUnit">${[[60, 'minutos'], [3600, 'horas'], [86400, 'días']].map(([v, l]) => `<option value="${v}" ${s.unit === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>` : ''}
      ${s.mode === 'cron' ? `<div class="f"><label for="eCron">Expresión cron (minuto hora día mes día-de-la-semana)</label><input class="sk-in mono" id="eCron" value="${esc(s.cron)}" placeholder="0 9 * * 1-5" spellcheck="false"><div class="help">En la zona horaria de abajo. Ejemplos: <span class="mono">*/15 * * * *</span> cada 15 min · <span class="mono">30 14 * * 1-5</span> laborables a las 14:30.</div></div>` : ''}
      <div class="f"><label for="eTz">Zona horaria</label><select class="sk-in" id="eTz">${S.tzList().map((z) => `<option ${z === s.tz ? 'selected' : ''}>${z}</option>`).join('')}</select></div>
      <div id="ePrev"></div></div>
    ${F.kind === 'agent' ? `<div class="tl-box"><div class="lb">Con qué IA</div><div class="g2"><div class="f"><label for="eProv">Proveedor</label><select class="sk-in" id="eProv"><option value="">Automático${P.auto.ok ? ' · ahora ' + esc(P.auto.label) : ''}</option>${cfg.map((p) => `<option value="${p.id}" ${F.ai.provider === p.id ? 'selected' : ''} ${p.configured ? '' : 'disabled'}>${esc(p.label)}${p.configured ? '' : ' — sin key'}</option>`).join('')}${F.ai.provider && !cfg.some((p) => p.id === F.ai.provider) ? `<option value="${esc(F.ai.provider)}" selected>${esc(F.ai.provider)}</option>` : ''}</select></div><div class="f"><label for="eModel">Modelo</label><input class="sk-in" id="eModel" list="eModels" value="${esc(F.ai.model)}" placeholder="${F.ai.provider ? 'el modelo por defecto del proveedor' : esc(P.auto.ok ? P.auto.model : '')}" ${F.ai.provider ? '' : 'disabled'} autocomplete="off"><datalist id="eModels"></datalist></div></div><div id="eAiMsg" class="help"></div><label class="row" style="cursor:pointer"><input type="checkbox" class="sk-check" id="eFallback" ${F.ai.fallback ? 'checked' : ''}><span class="small">Si mi modelo deja de existir, usar el modelo por defecto del proveedor en vez de bloquearse</span></label></div>
    <div class="tl-box"><div class="f"><label for="eExp">Cómo se sabe que ha salido bien</label><select class="sk-in" id="eExp">${[['none', 'Me fío del agente (sin comprobación)'], ['artifact_url', 'La dirección que devuelva tiene que responder'], ['url', 'Esta dirección tiene que responder'], ['file', 'Este archivo tiene que existir'], ['text', 'El resultado tiene que contener un texto']].map(([v, l]) => `<option value="${v}" ${F.expect.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${F.expect.type === 'url' ? `<div class="f"><input class="sk-in" id="eExpUrl" type="url" placeholder="https://…" value="${esc(F.expect.url || '')}"></div>` : ''}${F.expect.type === 'url' || F.expect.type === 'artifact_url' ? `<div class="f"><input class="sk-in" id="eExpCont" placeholder="y debe contener este texto (opcional)" value="${esc(F.expect.contains || '')}"></div>` : ''}${F.expect.type === 'file' ? `<div class="f"><input class="sk-in mono" id="eExpPath" placeholder="ruta dentro del proyecto, p. ej. tmp/informe.md" value="${esc(F.expect.path || '')}"></div>` : ''}${F.expect.type === 'text' ? `<div class="f"><input class="sk-in" id="eExpText" placeholder="texto que debe aparecer en el resultado" value="${esc(F.expect.text || '')}"></div>` : ''}
      <div class="help">Para todo lo que publique o envíe algo, elige una comprobación: «completada» significará que el resultado existe de verdad.</div></div>
    <div class="tl-box"><div class="row between"><div class="lb">Pasos siguientes (flujo)</div><button type="button" class="sk-btn xs" id="eFlow">${icon('list-checks')}Plantilla</button></div>${F.chain.map((c, i) => `<div class="tl-step" data-step="${i}"><div class="row"><input class="sk-in" data-c="name" placeholder="Nombre del paso ${i + 2}" value="${esc(c.name || '')}"><button type="button" class="sk-ib sm" data-del="${i}" aria-label="Quitar paso">${icon('x')}</button></div><textarea class="sk-in" data-c="prompt" rows="2" placeholder="Qué hace este paso (recibe el resultado del anterior)">${esc(c.prompt || '')}</textarea><div class="row wrap"><label class="row small" style="cursor:pointer"><input type="checkbox" class="sk-check" data-c="approval" ${c.approval ? 'checked' : ''}>Esperar mi aprobación antes</label><span class="grow"></span><span class="small muted">esperar</span><input class="sk-in" data-c="delay" type="number" min="0" value="${Math.round((c.delay_seconds || 0) / 60)}" style="max-width:76px"><span class="small muted">min</span></div></div>`).join('')}<button type="button" class="sk-btn sm" id="eAddStep">${icon('plus')}Añadir paso</button></div>` : ''}
    <details class="tl-adv" ${task && (F.max_runs || F.until || F.approval || F.tags) ? 'open' : ''}><summary>Límites, reintentos y más</summary><div class="tl-form" style="margin-top:8px">
      ${F.kind === 'agent' ? `<div class="g3"><div class="f"><label for="eAtt">Intentos si falla</label><input class="sk-in" id="eAtt" type="number" min="1" max="10" value="${F.max_attempts}"></div><div class="f"><label for="eBud">Tope de gasto ($)</label><input class="sk-in" id="eBud" type="number" min="0" step="0.05" value="${F.budget}" placeholder="sin tope"></div><div class="f"><label for="eMaxMin">Tiempo máximo (min)</label><input class="sk-in" id="eMaxMin" type="number" min="1" max="240" value="${F.max_minutes}"></div></div>` : ''}
      <div class="g2">${s.mode !== 'once' ? `<div class="f"><label for="eMaxRuns">Máximo de ejecuciones</label><input class="sk-in" id="eMaxRuns" type="number" min="1" value="${F.max_runs}" placeholder="sin límite"></div><div class="f"><label for="eUntil">Hasta</label><input class="sk-in" id="eUntil" type="datetime-local" value="${F.until ? (() => { const p = S.partsAt(Date.parse(F.until), s.tz); return p.y + '-' + pad(p.mo) + '-' + pad(p.d) + 'T' + pad(p.h) + ':' + pad(p.mi); })() : ''}"></div>` : ''}<div class="f"><label for="eCatch">Si el servidor estaba parado a su hora</label><select class="sk-in" id="eCatch"><option value="run" ${F.catchup === 'run' ? 'selected' : ''}>Ejecutar al volver</option><option value="skip" ${F.catchup === 'skip' ? 'selected' : ''}>Omitir</option></select></div></div>
      ${F.kind === 'agent' || F.kind === 'social' ? `<label class="row" style="cursor:pointer"><input type="checkbox" class="sk-check" id="eAppr" ${F.approval ? 'checked' : ''}><span>Pedir mi aprobación antes de cada ejecución</span></label>` : ''}
      <div class="f"><label for="eTags">Etiquetas</label><input class="sk-in" id="eTags" value="${esc(F.tags)}" placeholder="blog, ventas"></div></div></details>
    <div id="eErr" class="err"></div>`;
  };
  const read = () => {
    const g = (id) => { const n = $('#' + id, body); return n ? n.value : undefined; }; const s = F.s;
    if (g('eName') !== undefined) F.name = g('eName'); if (g('ePrompt') !== undefined) F.prompt = g('ePrompt'); if (g('eRNotes') !== undefined) F.rnotes = g('eRNotes');
    for (const [id, key, num] of [['eDate', 'date'], ['eTime', 'time'], ['eEvery', 'every'], ['eMin', 'minute', 1], ['eDom', 'dom', 1], ['eN', 'n', 1], ['eUnit', 'unit', 1], ['eCron', 'cron'], ['eTz', 'tz']]) { const v = g(id); if (v !== undefined) s[key] = num ? Number(v) : v; }
    if (g('eProv') !== undefined) F.ai.provider = g('eProv'); if (g('eModel') !== undefined) F.ai.model = g('eModel').trim(); const fb = $('#eFallback', body); if (fb) F.ai.fallback = fb.checked;
    if (g('eExp') !== undefined) F.expect.type = g('eExp'); for (const [id, key] of [['eExpUrl', 'url'], ['eExpCont', 'contains'], ['eExpPath', 'path'], ['eExpText', 'text']]) { const v = g(id); if (v !== undefined) F.expect[key] = v; }
    for (const [id, key] of [['eAtt', 'max_attempts'], ['eBud', 'budget'], ['eMaxMin', 'max_minutes'], ['eMaxRuns', 'max_runs'], ['eCatch', 'catchup'], ['eTags', 'tags']]) { const v = g(id); if (v !== undefined) F[key] = v; }
    const un = g('eUntil'); if (un !== undefined) { if (!un) F.until = ''; else { const [d, t2] = un.split('T'); const [y, mo, dd] = d.split('-').map(Number); const [h, mi] = t2.split(':').map(Number); F.until = new Date(S.zonedTime(y, mo, dd, h, mi, s.tz)).toISOString(); } }
    const ap = $('#eAppr', body); if (ap) F.approval = ap.checked;
    for (const [id, key] of [['eCUrl', 'url'], ['eCCont', 'contains'], ['eCSt', 'expect_status']]) { const v = g(id); if (v !== undefined) F.check[key] = v; }
    for (const [id, key] of [['eSType', 'media_type'], ['eSPriv', 'privacy'], ['eSUrl', 'media_url'], ['eSTitle', 'title'], ['eSCap', 'caption']]) { const v = g(id); if (v !== undefined) F.social[key] = v; }
    $$('[data-step]', body).forEach((n) => { const c = F.chain[+n.dataset.step]; if (!c) return; c.name = $('[data-c=name]', n).value; c.prompt = $('[data-c=prompt]', n).value; c.approval = $('[data-c=approval]', n).checked; c.delay_seconds = Math.max(0, Number($('[data-c=delay]', n).value) || 0) * 60; });
  };
  const preview = () => {
    const box = $('#ePrev', body); if (!box) return; const sch = formToSched(F.s); const v = S.validateSchedule(sch, { tz: F.s.tz, allowPast: !schedTouched.v });
    if (!v.ok) { box.innerHTML = `<div class="err">${esc(v.errors.join(' · '))}</div>`; return v; }
    const other = F.s.tz !== app.tz;
    box.innerHTML = `<div class="tl-next"><b>${esc(S.describe(v.schedule))}</b></div><div class="tl-next">${v.next.slice(0, 4).map((iso) => `<span>${esc(S.fmtWhen(Date.parse(iso), F.s.tz))}${other ? ` <span class="dim">(${esc(S.fmtWhen(Date.parse(iso), app.tz, { withDate: false }))} aquí)</span>` : ''}</span>`).join('')}${v.next.length > 4 ? '<span>…</span>' : ''}</div>${v.warnings.map((w) => `<div class="wrn">${esc(w)}</div>`).join('')}`;
    return v;
  };
  const checkModel = debounce(async () => {
    const msg = $('#eAiMsg', body); if (!msg) return; const want = { provider: F.ai.provider, model: F.ai.model };
    const r = await app.api('check_model', want); if (!$('#eAiMsg', body) || want.provider !== F.ai.provider || want.model !== F.ai.model) return;
    if (!r.ok) { msg.innerHTML = `<span class="err">${esc((r.resolved && r.resolved.reason) || r.error || '')}</span>`; return; }
    const price = r.price && (r.price.in != null || r.price.out != null) ? ` · ${r.price.in ?? '?'} $ / ${r.price.out ?? '?'} $ por millón de tokens` : '';
    if (r.known === false) msg.innerHTML = `<span class="err">«${esc(r.resolved.model)}» no está en el catálogo de ${esc(r.resolved.label)}.</span> ${r.suggestions.length ? 'Disponibles: ' + r.suggestions.map((m) => `<a href="#" data-sug="${esc(m)}">${esc(m)}</a>`).join(', ') : ''}`;
    else msg.innerHTML = `${icon(r.known ? 'circle-check' : 'info')} Se ejecutará con <b>${esc(r.text)}</b>${r.known ? ' (comprobado en el catálogo)' : ''}${esc(price)}${F.ai.provider ? '' : ' — en «automático» se decide en cada ejecución'}`;
    $$('[data-sug]', msg).forEach((a) => (a.onclick = (e) => { e.preventDefault(); F.ai.model = a.dataset.sug; $('#eModel', body).value = F.ai.model; checkModel(); }));
  }, 350);
  const loadModels = async () => { const dl = $('#eModels', body); if (!dl || !F.ai.provider) return; const r = await app.api('models&provider=' + encodeURIComponent(F.ai.provider)); if (r.ok && $('#eModels', body)) { $('#eModels', body).innerHTML = r.models.slice(0, 500).map((m) => `<option value="${esc(m.id)}">${m.price_in != null ? esc(m.price_in + ' $ / ' + m.price_out + ' $') : ''}</option>`).join(''); const inp = $('#eModel', body); if (inp && !inp.value && r.default) inp.placeholder = r.default + ' (por defecto)'; } };
  const paint = (focusId) => {
    const sc = body.parentElement ? body.parentElement.scrollTop : 0; body.innerHTML = html(); if (body.parentElement) body.parentElement.scrollTop = sc;
    $$('[data-seg]', body).forEach((sg) => $$('button', sg).forEach((b) => (b.onclick = () => { read(); if (sg.dataset.seg === 'kind') F.kind = b.dataset.v; else { F.s.mode = b.dataset.v; schedTouched.v = true; } paint(); })));
    for (const id of ['eDate', 'eTime', 'eEvery', 'eMin', 'eDom', 'eN', 'eUnit', 'eCron', 'eTz']) { const n = $('#' + id, body); if (n) { const h = () => { read(); schedTouched.v = true; if (id === 'eEvery') paint(id); else preview(); }; n.addEventListener('input', h); n.addEventListener('change', h); } }
    $$('#eDays button', body).forEach((b) => (b.onclick = () => { read(); const d = +b.dataset.d; F.s.days = F.s.days.includes(d) ? F.s.days.filter((x) => x !== d) : [...F.s.days, d]; if (!F.s.days.length) F.s.days = [d]; schedTouched.v = true; paint(); }));
    $$('#eNets button', body).forEach((b) => (b.onclick = () => { read(); const n = b.dataset.net; F.social.networks = F.social.networks.includes(n) ? F.social.networks.filter((x) => x !== n) : [...F.social.networks, n]; paint(); }));
    const prov = $('#eProv', body); if (prov) prov.onchange = () => { read(); F.ai.model = ''; paint(); };
    const mod = $('#eModel', body); if (mod) mod.addEventListener('input', () => { read(); checkModel(); });
    const exp = $('#eExp', body); if (exp) exp.onchange = () => { read(); paint(); };
    const add = $('#eAddStep', body); if (add) add.onclick = () => { read(); F.chain.push({ name: '', prompt: '', delay_seconds: 0, approval: false }); paint(); };
    $$('[data-del]', body).forEach((b) => (b.onclick = () => { read(); F.chain.splice(+b.dataset.del, 1); paint(); }));
    const fl = $('#eFlow', body); if (fl) fl.onclick = (e) => menu([{ label: 'Redactar → revisar → publicar y verificar', sub: 'tres pasos tras tu instrucción (que hace de investigación)', icon: 'list-checks', run: () => { read(); F.chain = FLOW.map((c) => ({ ...c, name: (window.BytgonI18n ? window.BytgonI18n.t(c.name) : c.name), prompt: (window.BytgonI18n ? window.BytgonI18n.t(c.prompt) : c.prompt), delay_seconds: 0, approval: c.name.startsWith('Publicar') })); F.expect.type = 'artifact_url'; paint(); } }, { label: 'Quitar todos los pasos', icon: 'x', disabled: !F.chain.length, run: () => { read(); F.chain = []; paint(); } }], { anchor: e.currentTarget, align: 'end' });
    preview(); if (F.kind === 'agent') { loadModels(); checkModel(); }
    if (focusId) { const n = $('#' + focusId, body); if (n) n.focus(); }
  };
  const payload = () => {
    read(); const p = { kind: F.kind, name: F.name.trim(), schedule: formToSched(F.s), catchup: F.catchup, tags: F.tags, approval: F.approval };
    if (F.kind === 'agent') { p.prompt = F.prompt.trim(); p.ai = { ...F.ai }; p.expect = { ...F.expect }; p.chain = F.chain.filter((c) => (c.prompt || '').trim()); p.retry = { max_attempts: Number(F.max_attempts) || 3 }; p.limits = { budget_usd: F.budget === '' ? null : Number(F.budget), max_minutes: Number(F.max_minutes) || 30 }; }
    if (F.kind === 'reminder') p.reminder = { notes: F.rnotes };
    if (F.kind === 'check') p.check = { ...F.check };
    if (F.kind === 'social') { p.social_publish = { enabled: true, ...F.social }; p.prompt = 'Publicar en redes: ' + p.name; }
    p.max_runs = F.s.mode === 'once' || F.max_runs === '' ? null : Number(F.max_runs); p.until = F.s.mode === 'once' ? null : (F.until || null);
    return p;
  };
  await dialog({ title: isNew ? 'Nueva tarea' : 'Editar tarea', sub: isNew ? '' : task.name, body, width: 680, focus: isNew ? '#eName' : '#__none', buttons: [{ label: 'Cancelar', value: null }, { label: isNew ? 'Crear' : 'Guardar', primary: true, value: true, onClick: async (api) => {
    const err = $('#eErr', body); const p = payload(); const v = preview();
    if (!p.name) { err.textContent = 'Ponle un nombre'; $('#eName', body).focus(); return false; }
    if (v && !v.ok) { err.textContent = v.errors.join(' · '); return false; }
    if (!isNew && !schedTouched.v) delete p.schedule;
    const r = isNew ? await app.api('create', { task: p }) : await app.api('update', { id: task.id, patch: p });
    if (!r.ok) { err.textContent = (r.errors || [r.error]).join(' · '); return false; }
    const i = app.data.tasks.findIndex((x) => x.id === r.task.id); if (i >= 0) app.data.tasks[i] = r.task; else app.data.tasks.push(r.task);
    toast(isNew ? `Programada: ${r.task.schedule_text}` : 'Guardada', { kind: 'ok', ms: 4000 }); if (r.warnings && r.warnings.length) toast(r.warnings[0], { kind: 'warn', ms: 7000 });
    if (prefill.onSaved) { try { await prefill.onSaved(r.task); } catch {} }
    (await import('./app.js?v=2550')).render(); return true;
  } }], onOpen: () => paint() });
}

/* ───────── diario de una ejecución ───────── */
const watchers = new Map();
export function onRun(app, run) { const w = watchers.get(run.id); if (w) w(run); }
function evHtml(e, tz, app) {
  const at = S.fmtWhen(e.ts, tz, { withDate: false, seconds: true }); const row = (c, ic, tx, extra = '') => `<div class="tl-e ${c}"><span class="at">${at}</span>${icon(ic)}<div class="tx">${tx}${extra}</div></div>`;
  const pre = (label, v) => { if (v === undefined || v === null || v === '') return ''; let s2; try { s2 = typeof v === 'string' ? v : JSON.stringify(v, null, 2); } catch { s2 = String(v); } return `<details><summary>${label}</summary><pre>${esc(s2.slice(0, 20000))}</pre></details>`; };
  if (e.t === 'start') return row('', 'play', `<b>Empieza</b> · ${esc(e.text || '')}${typeof e.lag_ms === 'number' ? ` · ${e.lag_ms < 2000 ? 'puntual' : 'con ' + dur(e.lag_ms) + ' de retraso'}` : ''}`);
  if (e.t === 'ai') return row('', 'cpu', `Modelo: <b>${esc(e.label || e.provider)} · ${esc(e.model)}</b>${e.source && e.source.provider !== 'task' ? ' <span class="muted">(elegido en automático)</span>' : ''}`);
  if (e.t === 'context') return row('', 'info', `<span class="muted">Contexto: ${e.messages ?? '?'} mensajes · ${e.tools ?? '?'} herramientas${e.window ? ' · ventana de ' + Math.round(e.window / 1000) + 'k' : ''}</span>`);
  if (e.t === 'round') return e.n > 1 ? row('', 'repeat', `<span class="muted">Tanda ${e.n}: continúa donde lo dejó</span>`) : '';
  if (e.t === 'assistant') { const calls = (e.calls || []).map((c) => `<div class="muted mono small">→ ${esc(c.name)}</div>`).join(''); return (e.text || calls) ? row('', 'bot', esc(e.text || ''), calls) : ''; }
  if (e.t === 'tool_start') return '';
  if (e.t === 'tool_end') return row('tool ' + (e.ok === false ? 'err' : ''), e.ok === false ? 'x' : 'check', `<b class="mono">${esc(e.name)}</b>${e.ms ? ` <span class="muted">· ${dur(e.ms)}</span>` : ''}`, pre('Lo que pidió', e.args) + pre('Lo que devolvió' + (e.result_ref ? ' (recortado)' : ''), e.result));
  if (e.t === 'notice') return row('', 'info', `<span class="muted">${esc(e.text || '')}</span>`);
  if (e.t === 'provider_error' || e.t === 'error') return row('err', 'triangle-alert', esc((e.code && app.data.labels.errors[e.code] ? app.data.labels.errors[e.code].t + ': ' : '') + (e.text || '')));
  if (e.t === 'verify') return e.skipped ? '' : row(e.ok ? 'ok' : 'err', 'shield-check', `<b>Comprobación ${e.ok ? 'superada' : 'NO superada'}</b>: ${esc(e.text || '')}`);
  if (e.t === 'effect') return row('ok', 'repeat', esc(e.text || ''));
  if (e.t === 'round_end') return e.truncated ? row('', 'hourglass', '<span class="muted">Tanda cortada por límite de pasos o de tiempo: sigue en la siguiente</span>') : '';
  if (e.t === 'end') return row(e.status === 'completed' ? 'ok' : e.status === 'running' ? '' : 'err', 'flag', `<b>${esc(app.label('runs', e.status))}</b>${e.text ? ' · ' + esc(String(e.text).slice(0, 400)) : ''}`);
  return '';
}
export async function runSheet(app, id) {
  const r = await app.api('run&id=' + encodeURIComponent(id)); if (!r.ok) return toast(r.error || 'Esa ejecución ya no existe', { kind: 'warn' });
  let run = r.run; const t = r.task; const z = (t && t.schedule && t.schedule.tz) || app.tz; const seen = new Set(r.events.map((e) => e.seq));
  const head = () => { const u = run.usage || {}; const live = run.status === 'running';
    return `<div class="row wrap" style="margin-bottom:8px">${st(run.status, app.label('runs', run.status))}<span class="tl-pill">intento ${run.attempt}</span>${run.trigger && run.trigger !== 'schedule' ? `<span class="tl-pill">${esc(({ manual: 'lanzada a mano', retry: 'reintento', continue: 'continuación', resume: 'retomada tras reinicio', unblocked: 'desbloqueada', manual_retry: 'reintento a mano' })[run.trigger] || run.trigger)}</span>` : ''}</div>
    ${run.error ? `<div class="tl-explain ${['failed', 'blocked'].includes(run.status) ? 'bad' : 'warn'}"><b>${esc(app.errText(run.error))}</b>${app.errHint(run.error) ? `<div style="margin-top:4px">${esc(app.errHint(run.error))}</div>` : ''}${run.retry_at ? `<div style="margin-top:4px">Próximo reintento: ${esc(when(run.retry_at, z))}</div>` : ''}</div>` : run.summary ? `<div class="tl-explain ${run.status === 'completed' ? 'ok' : ''}" style="white-space:pre-wrap">${esc(run.summary)}</div>` : live ? `<div class="tl-explain" id="rLive">${icon('activity')} Trabajando…</div>` : ''}
    ${run.verification ? `<div class="sk-hint">${icon('shield-check')} Comprobación ${run.verification.ok ? 'superada' : 'no superada'}: ${esc(run.verification.detail)}</div>` : run.status === 'completed' && run.kind === 'agent' && run.goal_satisfied == null ? `<div class="sk-hint">${icon('info')} El agente dio el trabajo por hecho; esta tarea no tiene comprobación automática.</div>` : ''}
    ${(run.artifacts || []).length ? `<div class="row wrap" style="margin:8px 0">${run.artifacts.map((a) => (/^https?:\/\//.test(a.ref) ? `<a class="tl-pill" href="${esc(a.ref)}" target="_blank" rel="noopener">${icon('external-link')} ${esc(a.title || a.ref.replace(/^https?:\/\//, '').slice(0, 48))}</a>` : `<span class="tl-pill mono">${icon('link')} ${esc(String(a.ref).slice(0, 60))}</span>`)).join('')}</div>` : ''}
    <div class="tl-kv"><div><div class="k">Prevista</div><div class="v">${esc(when(run.scheduled_at, z))}</div></div><div><div class="k">Empezó</div><div class="v">${esc(when(run.started_at, z))}${typeof run.lag_ms === 'number' ? ` · ${run.lag_ms < 2000 ? 'puntual' : '+' + dur(run.lag_ms)}` : ''}</div></div><div><div class="k">Duración</div><div class="v">${live ? 'en curso' : dur(run.duration_ms)}</div></div><div><div class="k">Modelo</div><div class="v" title="${esc((run.provider || '') + ' ' + (run.model || ''))}">${esc(run.model || (run.kind === 'agent' ? '—' : 'sin IA'))}</div></div><div><div class="k">Tokens</div><div class="v">${u.in != null ? (u.in + u.out).toLocaleString('es') : '—'}</div></div><div><div class="k">Coste</div><div class="v">${u.cost != null ? money(u.cost) + (u.exact ? '' : ' aprox.') : '—'}</div></div></div>
    <div class="tl-sheet-acts">${live ? `<button class="sk-btn sm danger" data-a="cancel">${icon('square')}Detener</button>` : ''}${t && ['blocked', 'failed', 'incomplete', 'retrying'].includes(t.state) ? `<button class="sk-btn sm primary" data-a="retry">${icon(t.state === 'incomplete' ? 'play' : 'rotate-cw')}${t.state === 'incomplete' ? 'Continuar' : 'Reintentar'}</button>` : ''}${t ? `<button class="sk-btn sm" data-a="task">${icon('external-link')}Abrir la tarea</button>` : ''}</div>`; };
  const body = el(`<div><div id="rHead">${head()}</div><div class="tl-sec" style="margin-top:14px"><h2>${icon('list')}Paso a paso</h2><div class="tl-tl" id="rTl">${r.events.map((e) => evHtml(e, z, app)).join('') || '<div class="muted small">Sin eventos registrados.</div>'}</div></div></div>`);
  const ctl = new AbortController();
  const wire = (api) => $$('[data-a]', api.box).forEach((b) => (b.onclick = async () => { const a = b.dataset.a; if (a === 'task') { api.close(null); return taskSheet(app, run.task_id); } const { doAction } = await import('./app.js?v=2550'); await doAction(a, run.task_id, b); if (a === 'retry') api.close(null); }));
  const stream = async (api) => {
    try { const res = await app.fetch('/api/tasklab?action=events&watch=' + encodeURIComponent(id), { signal: ctl.signal }); const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i;
        while ((i = buf.indexOf('\n\n')) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2); let ev = '', data = ''; for (const l of block.split('\n')) { if (l.startsWith('event:')) ev = l.slice(6).trim(); else if (l.startsWith('data:')) data += l.slice(5).trim(); } if (!data) continue; let d; try { d = JSON.parse(data); } catch { continue; }
          if (ev === 'journal' && d.run_id === id) { const tl = $('#rTl', api.box); if (tl) { tl.insertAdjacentHTML('beforeend', evHtml(d.ev, z, app)); const sc = api.bd; if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 260) sc.scrollTop = sc.scrollHeight; } }
          else if (ev === 'live' && d.run_id === id) { const lv = $('#rLive', api.box); const txt = d.ev.t === 'tool_progress' || d.ev.t === 'tool_slow' ? 'usando ' + (d.ev.name || 'una herramienta') + '…' : d.ev.t === 'phase' ? `pensando (paso ${d.ev.iter || '?'} de ${d.ev.maxIters || '?'})…` : d.ev.text ? d.ev.text : ''; if (txt) { app.live[id] = txt.slice(0, 160); if (lv) lv.innerHTML = icon('activity') + ' ' + esc(txt.slice(0, 300)); } } } }
    } catch {} };
  await dialog({ title: run.task_name || 'Ejecución', sub: when(run.started_at || run.queued_at, z), body, width: 760, buttons: [{ label: 'Cerrar', value: null }], onOpen: (api) => {
    wire(api); watchers.set(id, async (nr) => { run = nr; const tt = await app.api('task&id=' + encodeURIComponent(run.task_id)); if (tt.ok) Object.assign(t || {}, tt.task); const hd = $('#rHead', api.box); if (hd) { hd.innerHTML = head(); wire(api); } });
    if (run.status === 'running') stream(api);
  } });
  ctl.abort(); watchers.delete(id);
}

/* ───────── notas ───────── */
const NOTE_COLORS = { yellow: '#F6D75A', green: '#7FD8AB', blue: '#7FB1F0', pink: '#F08BBB', violet: '#A78BFA', gray: '#9ca3af' };
export async function noteEditor(app, note) {
  const N = { id: note ? note.id : null, title: note ? note.title : '', body: note ? note.body : '', color: note ? note.color : 'yellow', tags: note ? (note.tags || []).join(', ') : '', pinned: note ? !!note.pinned : false, base: note ? note.updated_at : null, task_id: note ? note.task_id : null };
  const body = el(`<div class="tl-form"><div class="f"><input class="sk-in" id="nTitle" placeholder="Título (opcional)" value="${esc(N.title)}" style="font-weight:650"></div>
    <div class="f"><textarea class="sk-in" id="nBody" rows="10" placeholder="Escribe aquí. Una lista con casillas: «- [ ] comprar dominio».">${esc(N.body)}</textarea></div><div id="nChecks" class="tl-rowset"></div>
    <div class="row wrap"><div class="tl-colors">${Object.entries(NOTE_COLORS).map(([k, c]) => `<button type="button" class="${N.color === k ? 'on' : ''}" data-col="${k}" style="background:${c}" aria-label="${k}"></button>`).join('')}</div><span class="grow"></span><label class="row small" style="cursor:pointer"><input type="checkbox" class="sk-check" id="nPin" ${N.pinned ? 'checked' : ''}>Fijar arriba</label></div>
    <div class="f"><input class="sk-in" id="nTags" placeholder="etiquetas, separadas por comas" value="${esc(N.tags)}"></div>
    ${N.task_id && app.task(N.task_id) ? `<div class="sk-hint">${icon('link')} Enlazada a la tarea «${esc(app.task(N.task_id).name)}»</div>` : ''}</div>`);
  const paintChecks = () => { const box = $('#nChecks', body); const lines = $('#nBody', body).value.split('\n'); const items = lines.map((l, i) => ({ m: /^(\s*[-*]\s+)\[( |x|X)\]\s?(.*)$/.exec(l), i })).filter((x) => x.m); box.innerHTML = items.length ? items.map((x) => `<label class="ln" style="cursor:pointer"><input type="checkbox" class="sk-check" data-line="${x.i}" ${x.m[2] !== ' ' ? 'checked' : ''}><span class="grow" style="${x.m[2] !== ' ' ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(x.m[3])}</span></label>`).join('') : '';
    $$('[data-line]', box).forEach((c) => (c.onchange = () => { const ta = $('#nBody', body); const ls = ta.value.split('\n'); ls[+c.dataset.line] = ls[+c.dataset.line].replace(/\[( |x|X)\]/, c.checked ? '[x]' : '[ ]'); ta.value = ls.join('\n'); paintChecks(); })); };
  const collect = () => ({ ...(N.id ? { id: N.id, base: N.base } : {}), title: $('#nTitle', body).value, body: $('#nBody', body).value, color: N.color, tags: $('#nTags', body).value, pinned: $('#nPin', body).checked, task_id: N.task_id });
  const save = async () => { const n = collect(); if (!n.title.trim() && !n.body.trim()) return true; const r = await app.api('note_save', { note: n }); if (!r.ok) { toast(r.error, { kind: 'bad' }); return false; } if (r.conflict) toast('Otro dispositivo había cambiado esta nota: su versión se ha guardado como copia', { kind: 'warn', ms: 8000 }); await app.refreshNotes(); return r.note; };
  const buttons = [{ label: 'Cancelar', value: null }];
  if (note) buttons.unshift({ label: 'Eliminar', danger: true, left: true, value: 'del', onClick: async () => { const r = await app.api('note_delete', { id: note.id }); if (!r.ok) { toast(r.error, { kind: 'bad' }); return false; } await app.refreshNotes(); undoToast('Nota eliminada', async () => { await app.api('note_restore', { id: note.id }); app.refreshNotes(); }); return true; } });
  buttons.push({ label: 'Convertir en tarea', icon: 'calendar-clock', value: 'task', onClick: async () => { const saved = await save(); if (!saved) return false; const n = saved === true ? collect() : saved; setTimeout(() => taskEditor(app, null, { kind: 'agent', name: (n.title || String(n.body).split('\n')[0]).slice(0, 80), prompt: n.body || n.title, onSaved: async (task) => { if (n.id) { await app.api('note_save', { note: { id: n.id, task_id: task.id } }); app.refreshNotes(); } } }), 60); return true; } });
  buttons.push({ label: 'Guardar', primary: true, value: true, onClick: async () => !!(await save()) });
  await dialog({ title: note ? 'Nota' : 'Nueva nota', body, width: 560, focus: note ? '#__none' : '#nBody', buttons, onOpen: (api) => {
    $$('[data-col]', api.box).forEach((b) => (b.onclick = () => { N.color = b.dataset.col; $$('[data-col]', api.box).forEach((x) => x.classList.toggle('on', x === b)); }));
    $('#nBody', body).addEventListener('input', debounce(paintChecks, 200)); paintChecks();
    api.box.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); const p = api.ft && api.ft.querySelector('[data-primary]'); if (p) p.click(); } });
  } });
}

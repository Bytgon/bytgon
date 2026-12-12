// assets/memoria/sheets.js — Bytgon Memoria 2 (v205) · hojas y diálogos compartidos: ficha y editor de un recuerdo, conversación en su
// contexto, visor de archivos, bandeja de sugerencias, historial de cambios (con «deshacer»), repaso y «probar evocación».
import { $, $$, el, esc, icon, toast, undoToast, confirm, dialog, menu } from '/assets/studio-kit/kit.js?v=2550';
import { app, KIND, TYPE, BLOCK, fdate, ago, hl, hlWords, short, tag, who, provLabel, md, nfmt } from './util.js?v=2550';

const refresh = () => app.refresh && app.refresh();
const fail = (r, msg = 'No se pudo') => { toast((r && r.error) || msg, { kind: 'bad', ms: 6000 }); return null; };
export const stateTags = (it) => [it.pin ? tag('fijado', 'pin', 'pin') : '', it.state === 'superseded' ? tag('sustituido', 'gone') : it.state === 'archived' ? tag('archivado', 'gone') : it.state === 'expired' ? tag('caducado', 'gone') : '', it.state === 'active' && it.vol === 'volatile' ? tag('volátil', 'vol') : '', it.state === 'active' && it.stale ? tag('antiguo', 'old') : '', it.until && it.state === 'active' ? tag('hasta ' + fdate(it.until), 'blue') : ''].join('');
export const itemTitle = (it) => (it.type === 'skill' ? it.name : it.type === 'fact' ? `${it.subject} ${it.predicate} ${it.object}` : it.text);

/* ───────── alta y edición ───────── */
export async function itemEditor(item = null, preset = {}) {
  const it = item || { type: preset.type || 'episodic', text: preset.text || '', imp: 3, tags: [], kind: '', vol: '' };
  const isNew = !item; let type = it.type;
  const body = el(`<div class="mm-form">
    ${isNew ? `<div class="f"><div class="lb">Qué es</div><div class="mm-seg" data-type>${['episodic', 'fact', 'skill'].map((t) => `<button type="button" data-t="${t}" class="${t === type ? 'on' : ''}">${icon(TYPE[t].ic)}${TYPE[t].l}</button>`).join('')}</div></div>` : ''}
    <div data-fields></div>
    <div class="g2">
      <div class="f"><label>Importancia</label><select class="sk-in" data-imp>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${n === (it.imp || 3) ? 'selected' : ''}>${n} · ${['baja', 'normal', 'media', 'alta', 'crítica'][n - 1]}</option>`).join('')}</select></div>
      <div class="f"><label>Vigencia</label><select class="sk-in" data-vol><option value="">Automática</option><option value="stable" ${it.vol === 'stable' ? 'selected' : ''}>Estable (dura años)</option><option value="versioned" ${it.vol === 'versioned' ? 'selected' : ''}>Con versión (puede cambiar)</option><option value="volatile" ${it.vol === 'volatile' ? 'selected' : ''}>Volátil (estado de un momento)</option></select></div>
    </div>
    <div class="g2">
      <div class="f"><label>Etiquetas</label><input class="sk-in" data-tags value="${esc((it.tags || []).join(', '))}" placeholder="blog, metricool"></div>
      <div class="f"><label>Deja de valer el</label><input class="sk-in" type="date" data-until value="${it.until ? String(it.until).slice(0, 10) : ''}"></div>
    </div>
    <label class="sk-check"><input type="checkbox" data-pin ${it.pin ? 'checked' : ''}> <span>Fijar (prioridad al evocar)</span></label>
    <div class="err" data-err></div></div>`);
  const fields = $('[data-fields]', body);
  const paint = () => {
    fields.innerHTML = type === 'fact' ? `<div class="mm-form"><div class="f"><label>Sujeto</label><input class="sk-in" data-s value="${esc(it.subject || '')}" placeholder="El usuario"></div><div class="g2"><div class="f"><label>Relación</label><input class="sk-in" data-p value="${esc(it.predicate || '')}" placeholder="prefiere"></div><div class="f"><label>Valor</label><input class="sk-in" data-o value="${esc(it.object || '')}" placeholder="respuestas cortas"></div></div><div class="help">Un hecho nuevo con el mismo sujeto y relación sustituye al anterior.</div></div>`
      : type === 'skill' ? `<div class="mm-form"><div class="f"><label>Nombre de la receta</label><input class="sk-in" data-n value="${esc(it.name || '')}" placeholder="Publicar un artículo en el blog"></div><div class="f"><label>Pasos (uno por línea)</label><textarea class="sk-in" rows="6" data-steps placeholder="1. …">${esc((it.steps || []).join('\n'))}</textarea></div></div>`
      : `<div class="f"><label>Qué hay que recordar</label><textarea class="sk-in" rows="5" data-text placeholder="Escríbelo como se lo dirías a alguien que llega nuevo.">${esc(it.text || '')}</textarea><div class="help">Las claves y contraseñas se ocultan solas: la memoria no guarda secretos.</div></div>`;
  };
  paint(); const seg = $('[data-type]', body); if (seg) $$('button', seg).forEach((b) => (b.onclick = () => { type = b.dataset.t; $$('button', seg).forEach((x) => x.classList.toggle('on', x === b)); paint(); }));
  let out = null;
  const v = await dialog({ title: isNew ? 'Nuevo recuerdo' : 'Editar ' + TYPE[type].l.toLowerCase(), body, width: 560, buttons: [{ label: 'Cancelar', value: null }, { label: 'Guardar', value: true, primary: true, async onClick() {
    const err = $('[data-err]', body); const g = (s) => { const n = $(s, body); return n ? n.value.trim() : ''; };
    const common = { tags: g('[data-tags]').split(/[,\s]+/).filter(Boolean), until: g('[data-until]') || '', pin: $('[data-pin]', body).checked };
    let r;
    if (isNew) {
      const base = { type, importance: Number(g('[data-imp]')), pinned: common.pin, tags: common.tags, until: common.until, volatile: g('[data-vol]') === 'volatile' ? true : g('[data-vol]') === 'stable' ? false : undefined };
      if (type === 'fact') Object.assign(base, { subject: g('[data-s]'), predicate: g('[data-p]') || 'es', object: g('[data-o]') }); else if (type === 'skill') Object.assign(base, { name: g('[data-n]'), steps: g('[data-steps]').split('\n').map((x) => x.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean) }); else base.text = g('[data-text]');
      r = await app.api('item_add', { item: base });
    } else {
      const patch = { imp: Number(g('[data-imp]')), tags: common.tags, until: common.until, pin: common.pin }; if (g('[data-vol]')) patch.vol = g('[data-vol]');
      if (type === 'fact') Object.assign(patch, { subject: g('[data-s]'), predicate: g('[data-p]'), object: g('[data-o]') }); else if (type === 'skill') Object.assign(patch, { name: g('[data-n]'), steps: g('[data-steps]').split('\n').map((x) => x.trim()).filter(Boolean) }); else patch.text = g('[data-text]');
      r = await app.api('item_update', { id: item.id, patch });
    }
    if (!r.ok) { err.textContent = r.error || 'No se pudo guardar'; return false; } out = r; return true;
  } }] });
  if (v !== true || !out) return null;
  toast(out.same ? 'Ya lo tenía: confirmado con la fecha de hoy' : isNew ? 'Guardado' + (out.superseded && out.superseded.length ? ' · sustituye a ' + out.superseded.length + ' anterior' : '') : 'Cambios guardados', { kind: 'ok' });
  if (out.scrubbed) toast('Se ocultó un dato con pinta de clave o contraseña', { kind: 'warn', ms: 6000 });
  refresh(); return out.item;
}
export async function forgetItem(it) {
  const r = await app.api('item_forget', { id: it.id }); if (!r.ok) return fail(r);
  undoToast('Olvidado: «' + short(itemTitle(it), 60) + '»', async () => { const u = await app.api('item_restore', { eid: r.undo }); if (u.ok) { toast('Recuperado', { kind: 'ok' }); refresh(); } else fail(u); }); refresh(); return true;
}

/* ───────── ficha de un recuerdo ───────── */
export async function itemSheet(id) {
  const r = await app.api('item&id=' + encodeURIComponent(id)); if (!r.ok) return fail(r, 'Ese recuerdo ya no existe');
  const it = r.item; const k = KIND[it.kind] || KIND.note; const T = TYPE[it.type] || TYPE.episodic;
  const opLabel = { add: 'Guardado', update: 'Editado', confirm: 'Confirmado', forget: 'Olvidado', restore: 'Recuperado' };
  const body = el(`<div class="col" style="gap:12px">
    <div class="row wrap">${tag(T.l, 'blue', T.ic)}${it.kind && it.type === 'episodic' ? tag(k.l, '', k.ic) : ''}${stateTags(it)}</div>
    ${it.type === 'skill' ? `<ol style="margin:0;padding-left:20px;line-height:1.55">${(it.steps || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : `<div class="mm-prev" style="padding:0;background:transparent">${md(it.type === 'fact' ? `**${it.subject}** ${it.predicate} **${it.object}**` : it.text)}</div>`}
    ${(it.tags || []).length ? `<div class="mm-chips">${it.tags.map((t) => `<span class="mm-chip">#${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="mm-kv2">
      <div><div class="k">Guardado</div><div class="v" title="${esc(it.ts)}">${fdate(it.ts, { year: true })}</div></div>
      <div><div class="k">Lo apuntó</div><div class="v">${esc(who(it.by))}</div></div>
      ${it.prov ? `<div><div class="k">Procedencia</div><div class="v">${esc(provLabel(it.prov))}</div></div>` : ''}
      <div><div class="k">Importancia</div><div class="v">${it.imp || 2} de 5</div></div>
      <div><div class="k">Evocado</div><div class="v">${it.rc ? it.rc + (it.rc === 1 ? ' vez' : ' veces') : 'nunca'}</div></div>
      ${it.seen ? `<div><div class="k">Confirmado</div><div class="v">${ago(it.seen)}</div></div>` : ''}
    </div>
    ${it.stale && it.state === 'active' ? `<div class="mm-banner">${icon('triangle-alert')}<div class="grow">${it.vol === 'volatile' ? 'Era el estado de un momento concreto: seguramente ya cambió.' : 'Es un apunte antiguo: el agente lo trata con cautela.'} Si sigue siendo verdad, confírmalo.</div><button class="sk-btn sm" data-confirm>Sigue vigente</button></div>` : ''}
    ${r.chain.length ? `<div><div class="xs dim b" style="text-transform:uppercase;letter-spacing:.06em;margin-bottom:5px">Cadena</div><div class="col" style="gap:5px">${r.chain.map((c) => `<button class="mm-ctx" data-open="${esc(c.id)}"><div class="m"><b>${esc(c.rel)}</b><span>${fdate(c.ts, { year: true })}</span></div>${esc(short(itemTitle(c), 200))}</button>`).join('')}</div></div>` : ''}
    ${it.conv ? `<button class="sk-btn sm" data-conv style="align-self:flex-start">${icon('message-square')}Ver la conversación donde se aprendió</button>` : ''}
    <details><summary class="small muted" style="cursor:pointer">Historial y usos (${r.history.length + r.uses.length})</summary><div class="col" style="gap:4px;margin-top:6px">
      ${r.history.map((e) => `<div class="small"><span class="dim mono">${fdate(e.t, { time: true })}</span> · ${esc(opLabel[e.op] || e.op)} por ${esc(who(e.by))}</div>`).join('')}
      ${r.uses.map((u) => `<div class="small"><span class="dim mono">${fdate(u.t, { time: true })}</span> · evocado ${u.auto ? 'solo' : 'a petición'} para «${esc(short(u.q, 70))}»</div>`).join('') || ''}
      ${!r.history.length && !r.uses.length ? '<div class="small dim">Sin movimientos registrados.</div>' : ''}</div></details></div>`);
  let action = null;
  await dialog({ title: short(itemTitle(it), 70), body, width: 620, onOpen(api) {
    $$('[data-open]', body).forEach((b) => (b.onclick = () => { action = { open: b.dataset.open }; api.close(null); }));
    const c = $('[data-conv]', body); if (c) c.onclick = () => { action = { conv: it.conv, mid: it.mid }; api.close(null); };
    const cf = $('[data-confirm]', body); if (cf) cf.onclick = async () => { const u = await app.api('item_update', { id: it.id, patch: { confirm: true } }); if (u.ok) { toast('Confirmado con la fecha de hoy', { kind: 'ok' }); refresh(); api.close(null); } else fail(u); };
  }, buttons: [
    { label: 'Olvidar', danger: true, left: true, icon: 'trash-2', onClick: async () => { action = { forget: true }; return true; } },
    ...(it.state !== 'active' ? [{ label: 'Volver a activar', icon: 'rotate-ccw', onClick: async () => { const u = await app.api('item_update', { id: it.id, patch: { status: 'active' } }); if (u.ok) { toast('Vuelve a estar vigente', { kind: 'ok' }); refresh(); } else fail(u); return true; } }] : [{ label: 'Archivar', icon: 'archive', onClick: async () => { const u = await app.api('item_update', { id: it.id, patch: { status: 'archived' } }); if (u.ok) { toast('Archivado: deja de evocarse', { kind: 'ok' }); refresh(); } else fail(u); return true; } }]),
    { label: 'Editar', primary: true, icon: 'pencil', onClick: async () => { action = { edit: true }; return true; } }] });
  if (!action) return;
  if (action.open) return itemSheet(action.open); if (action.conv) return convSheet(action.conv, action.mid, { ts: Date.parse(it.ts) });
  if (action.forget) return forgetItem(it); if (action.edit) return itemEditor(it);
}

/* ───────── una conversación, en su contexto ───────── */
export async function convSheet(conv, mid = '', { words = [], ts = 0 } = {}) {
  let r = await app.api(`conv&conv=${encodeURIComponent(conv)}&mid=${encodeURIComponent(mid || '')}${ts ? '&ts=' + ts : ''}&before=8&after=12`);
  if (!r.ok || !r.found) return toast('Esa conversación ya no está en el índice', { kind: 'warn' });
  const body = el('<div class="col" style="gap:0"></div>');
  const paint = () => {
    body.innerHTML = `${r.from > 0 ? `<button class="sk-btn sm ghost" data-more="up" style="align-self:center;margin-bottom:8px">${icon('chevron-up')}Mensajes anteriores</button>` : ''}` +
      r.messages.map((m, i) => `<div class="mm-msg ${m.role === 'user' ? 'user' : ''} ${m.auto ? 'auto' : ''} ${i === r.at && (mid || ts) ? 'hit' : ''}" data-i="${i}"><div class="who"><span>${m.auto === 'auto' ? (m.role === 'user' ? 'Automático (no lo escribiste tú)' : 'Aviso del sistema') : m.role === 'user' ? 'Tú' : 'Agente'}</span>${m.auto === 'dup' ? '<span class="dim">repetido</span>' : ''}<span class="dim">${fdate(m.ts, { time: true, year: true })}</span></div>${m.auto === 'auto' ? esc(short(m.text, 160)) : hlWords(m.text, words)}</div>`).join('') +
      `${r.from + r.messages.length < r.total ? `<button class="sk-btn sm ghost" data-more="down" style="align-self:center">${icon('chevron-down')}Mensajes siguientes</button>` : ''}`;
    $$('[data-more]', body).forEach((b) => (b.onclick = async () => { const up = b.dataset.more === 'up'; const anchor = up ? r.messages[0] : r.messages[r.messages.length - 1]; const more = await app.api(`conv&conv=${encodeURIComponent(conv)}&mid=${encodeURIComponent(anchor.mid)}&before=${up ? 20 : 0}&after=${up ? 0 : 20}`); if (!more.ok) return; const hitMid = r.messages[r.at] && r.messages[r.at].mid; const seen = new Set(r.messages.map((m) => m.mid)); const add = more.messages.filter((m) => !seen.has(m.mid)); r.messages = up ? add.concat(r.messages) : r.messages.concat(add); if (up) r.from = more.from; r.at = r.messages.findIndex((m) => m.mid === hitMid); paint(); }));
  };
  paint();
  await dialog({ title: r.title ? short(r.title, 70) : 'Conversación', sub: `${nfmt(r.total)} mensajes`, body, width: 760, onOpen(api) { requestAnimationFrame(() => { const h = $('.mm-msg.hit', body); if (h) h.scrollIntoView({ block: 'center' }); }); },
    buttons: [{ label: 'Cerrar', value: null }, { label: 'Guardar algo de aquí', icon: 'bookmark', primary: true, onClick: async () => { const sel = String(window.getSelection() || '').trim(); const hit = r.messages[r.at]; setTimeout(() => itemEditor(null, { text: sel || (hit ? short(hit.text, 600) : '') }), 60); return true; } }] });
}

/* ───────── visor de archivo ───────── */
export async function fileSheet(p, line = 1) {
  const r = await app.api('file&path=' + encodeURIComponent(p)); if (!r.ok) return fail(r, 'No se pudo abrir');
  const lines = r.content.split('\n'); const max = 4000; const from = Math.max(0, Math.min(line - 60, lines.length - max)); const part = lines.slice(from, from + max);
  const body = el(`<div class="mm-file" style="counter-reset:ln ${from}">${part.map((l, i) => `<div class="${from + i + 1 === line ? 'hit' : ''}">${esc(l) || ' '}</div>`).join('')}</div>`);
  await dialog({ title: r.path, sub: `${nfmt(r.lines)} líneas · solo lectura`, body, width: 900, onOpen() { requestAnimationFrame(() => { const h = $('.hit', body); if (h) h.scrollIntoView({ block: 'center' }); }); }, buttons: [{ label: 'Cerrar', value: null }] });
}
/** abre cualquier resultado (búsqueda, contexto de una idea) donde toca */
export function openHit(h, words = []) {
  if (h.type === 'chat' || h.type === 'tool') return convSheet(h.conv, h.mid, { words, ts: h.ts });
  if (h.type === 'mem') { if (h.ref && h.ref.startsWith('core:')) return app.go('esencial'); if (h.ref && h.ref.startsWith('d:')) return diaryEntry(h.ref); return itemSheet(h.ref); }
  if (h.type === 'note') { app.notes.path = h.path; return app.go('notas'); }
  if (h.path) return fileSheet(h.path, h.line || 1);
}
async function diaryEntry(ref) { const r = await app.api('diary'); const e = r.ok && r.entries.find((x) => x.id === ref); if (!e) return; await dialog({ title: 'Diario · ' + fdate(e.date, { year: true }), sub: 'Entrada del diario anterior (solo lectura)', body: `<div class="mm-prev" style="padding:0;background:transparent">${md(e.text)}</div>`, width: 680, buttons: [{ label: 'Cerrar', value: null }, { label: 'Convertir en recuerdo', primary: true, onClick: async () => { setTimeout(() => itemEditor(null, { text: e.text.slice(0, 5800) }), 60); return true; } }] }); }

/* ───────── bandeja ───────── */
export async function inboxSheet() {
  const body = el('<div class="col" style="gap:8px"></div>');
  const load = async () => {
    const r = await app.api('inbox'); if (!r.ok) { body.innerHTML = `<div class="mm-empty">${esc(r.error || 'No se pudo cargar')}</div>`; return; }
    body.innerHTML = r.pending.length ? r.pending.map((s) => `<div class="mm-item" data-id="${esc(s.id)}" style="cursor:default"><div class="ic ${s.kind === 'core' ? 'fact' : 'user'}">${icon(s.block ? (BLOCK[s.block] || {}).ic || 'fingerprint' : 'bookmark')}</div><div class="mid"><div class="t" style="-webkit-line-clamp:6">${esc(s.text)}</div><div class="d"><span>${s.block ? 'Para «' + esc(app.data.labels.core[s.block]) + '»' : 'Como recuerdo'}</span><span>${esc(s.why || '')}</span><span>${ago(s.t)}</span></div><div class="row" style="margin-top:8px;gap:6px"><button class="sk-btn sm primary" data-do="accept">${icon('check')}Guardar</button><button class="sk-btn sm" data-do="edit">${icon('pencil')}Retocar</button><button class="sk-btn sm ghost" data-do="dismiss">Descartar</button></div></div></div>`).join('')
      : `<div class="mm-empty">${icon('inbox')}<h3>Nada pendiente</h3><p>Aquí llegan las cosas que parecen dignas de recordar pero que prefiero que decidas tú, y las propuestas del agente que no salen de tus palabras.</p></div>`;
    $$('[data-do]', body).forEach((b) => (b.onclick = async () => { const id = b.closest('[data-id]').dataset.id; const s = r.pending.find((x) => x.id === id); let edit = null; if (b.dataset.do === 'edit') { const t = await (await import('/assets/studio-kit/kit.js?v=2550')).prompt({ title: 'Retocar antes de guardar', value: s.text, multiline: true, ok: 'Guardar' }); if (t == null) return; edit = { text: t }; } const x = await app.api('inbox_resolve', { id, do: b.dataset.do === 'dismiss' ? 'dismiss' : 'accept', edit }); if (!x.ok) return fail(x); toast(b.dataset.do === 'dismiss' ? 'Descartada' : 'Guardado', { kind: 'ok' }); await load(); refresh(); }));
  };
  await load(); await dialog({ title: 'Bandeja de la memoria', sub: 'Tú decides qué se queda', body, width: 620, buttons: [{ label: 'Cerrar', value: null }] });
}

/* ───────── historial de cambios ───────── */
const OP = { add: ['plus', 'Guardado'], update: ['pencil', 'Editado'], confirm: ['check', 'Confirmado'], forget: ['trash-2', 'Olvidado'], restore: ['rotate-ccw', 'Recuperado'], core_add: ['fingerprint', 'Esencial: línea nueva'], core_replace: ['fingerprint', 'Esencial: línea cambiada'], core_remove: ['fingerprint', 'Esencial: línea quitada'], core_set: ['fingerprint', 'Esencial: bloque editado'], capture: ['sparkles', 'Captado de tu mensaje'], consolidate: ['recycle', 'Repaso'], note_new: ['notebook-pen', 'Nota nueva'], note_save: ['notebook-pen', 'Nota guardada'], note_delete: ['trash-2', 'Nota a la papelera'], note_restore: ['rotate-ccw', 'Nota recuperada'], import: ['download', 'Importación'], kv_set: ['key-round', 'Clave-valor'], kv_delete: ['key-round', 'Clave borrada'], clean_legacy: ['recycle', 'Limpieza'], knowledge_add: ['file-up', 'Archivo añadido'], knowledge_delete: ['trash-2', 'Archivo quitado'] };
export function historyList(events) {
  return events.map((e) => { const o = OP[e.op] || (String(e.op).startsWith('kw_') ? ['tag', 'Idea: ' + e.op.slice(3)] : ['circle', e.op]); const text = e.text || e.before || (e.after && e.after.text) || e.id || ''; return `<div class="mm-item" style="cursor:default"><div class="ic">${icon(o[0])}</div><div class="mid"><div class="t one">${esc(o[1])}${e.block ? ' · ' + esc((app.data.labels.core || {})[e.block] || e.block) : ''}</div><div class="sn">${esc(short(typeof text === 'string' ? text : JSON.stringify(text), 220))}</div><div class="d"><span>${fdate(e.t, { time: true, year: true })}</span><span>por ${esc(who(e.by))}</span></div></div>${e.can_undo ? `<div class="acts"><button class="sk-btn sm" data-undo="${esc(e.eid)}">${icon('rotate-ccw')}Deshacer</button></div>` : ''}</div>`; }).join('');
}
export function wireHistory(root) { $$('[data-undo]', root).forEach((b) => (b.onclick = async (ev) => { ev.stopPropagation(); const u = await app.api('item_restore', { eid: b.dataset.undo }); if (u.ok) { toast(u.already ? 'Ya estaba recuperado' : 'Recuperado', { kind: 'ok' }); refresh(); } else fail(u); })); }

/* ───────── repaso ───────── */
export async function reviewSheet() {
  const r = await app.api('review'); if (!r.ok) return fail(r); const rv = r.review, p = r.plan.plan;
  const sec = (t, n, html) => (n ? `<div><div class="b small" style="margin-bottom:5px">${esc(t)} <span class="mm-tag">${n}</span></div><div class="col" style="gap:4px">${html}</div></div>` : '');
  const row = (x, extra = '') => `<button class="mm-ctx" data-open="${esc(x.id || x.drop)}">${extra ? `<div class="m">${extra}</div>` : ''}${esc(short(x.text, 180))}</button>`;
  const total = p.merge.length + p.archive.length + p.scrub.length;
  const body = el(`<div class="col" style="gap:14px">
    ${total ? `<div class="mm-banner info">${icon('recycle')}<div class="grow">El repaso une <b>${p.merge.length}</b> duplicado(s), archiva <b>${p.archive.length}</b> estado(s) caducado(s) y tapa <b>${p.scrub.length}</b> secreto(s). No borra nada: todo se puede volver a activar.</div></div>` : `<div class="mm-banner ok">${icon('circle-check')}<div class="grow">La memoria está limpia: nada que repasar.</div></div>`}
    ${sec('Dicen casi lo mismo', rv.duplicates.length, rv.duplicates.slice(0, 12).map((d) => row(d, `parecido ${Math.round(d.similarity * 100)} %`)).join(''))}
    ${sec('Hechos que se contradicen', rv.conflicts.length, rv.conflicts.slice(0, 8).map((c) => c.map((f) => row(f, fdate(f.ts, { year: true }))).join('')).join(''))}
    ${sec('Estados de un momento que ya pasó', rv.expired_volatile.length, rv.expired_volatile.slice(0, 12).map((e) => row(e, `hace ${e.age_days} días${e.pin ? ' · fijado' : ''}`)).join(''))}
    ${sec('Caducados por fecha', rv.expired.length, rv.expired.slice(0, 12).map((e) => row(e, 'hasta ' + fdate(e.until, { year: true }))).join(''))}
    ${sec('Fijados hace mucho', rv.old_pins.length, rv.old_pins.slice(0, 12).map((e) => row(e, `hace ${e.age_days} días`)).join(''))}
    ${sec('Con algo que parece una clave', rv.secrets.length, rv.secrets.slice(0, 12).map((e) => row(e)).join(''))}
    ${sec('Antiguos y nunca usados', rv.unused.length, rv.unused.slice(0, 12).map((e) => row(e, `hace ${e.age_days} días`)).join(''))}</div>`);
  let open = null;
  const v = await dialog({ title: 'Repaso de la memoria', sub: `${nfmt(rv.counts.live)} recuerdos vigentes`, body, width: 660, onOpen(api) { $$('[data-open]', body).forEach((b) => (b.onclick = () => { open = b.dataset.open; api.close(null); })); },
    buttons: total ? [{ label: 'Ahora no', value: null }, { label: 'Hacer el repaso', primary: true, icon: 'recycle', value: 'go' }] : [{ label: 'Cerrar', value: null }] });
  if (open) return itemSheet(open);
  if (v === 'go') { const x = await app.api('consolidate', {}); if (!x.ok) return fail(x); toast(`Repaso hecho: ${x.done.merge} unidos · ${x.done.archive} archivados · ${x.done.scrub} secretos tapados`, { kind: 'ok', ms: 6000 }); refresh(); }
}

/* ───────── probar evocación ───────── */
export async function explainSheet(q0 = '') {
  const body = el(`<div class="col" style="gap:10px"><div class="row"><input class="sk-in" data-q value="${esc(q0)}" placeholder="Escribe un mensaje como se lo dirías al agente…" style="height:36px"><button class="sk-btn primary" data-go>${icon('sparkles')}Probar</button></div><div class="sk-hint">Verás exactamente qué recuerdos le llegarían al agente con ese mensaje, por qué, y cuáles se quedan fuera por no venir al caso.</div><div data-out class="col" style="gap:6px"></div></div>`);
  const run = async () => { const q = $('[data-q]', body).value.trim(); const out = $('[data-out]', body); if (!q) return; out.innerHTML = '<div class="mm-skel"></div>'; const r = await app.api('explain&q=' + encodeURIComponent(q)); if (!r.ok) { out.innerHTML = `<div class="mm-empty">${esc(r.error)}</div>`; return; }
    const would = new Set(r.would);
    out.innerHTML = `<div class="small muted">Palabras que cuentan: ${r.terms.slice(0, 14).map((t) => `<span class="mm-tag ${t.known ? 'blue' : ''}" title="peso ${t.idf}">${esc(t.t)}${t.via ? ' ≈' + esc(t.via) : ''}</span>`).join(' ') || '—'}</div>` + (r.hits.length ? r.hits.map((h) => `<button class="mm-item ${would.has(h.id) ? '' : 'dim'}" data-open="${esc(h.id)}"><div class="ic ${(TYPE[h.type] || {}).cls || ''}">${icon((TYPE[h.type] || TYPE.episodic).ic)}</div><div class="mid"><div class="t">${esc(short(h.text, 200))}</div><div class="d">${would.has(h.id) ? tag('se evocaría', 'ok', 'check') : tag('no llega (' + h.score.toFixed(2) + ' < ' + r.min + ')', 'gone')}<span>${fdate(h.ts, { year: true })}</span><span>casó: ${esc(h.why.join(', '))}</span></div><div class="d"><span title="pertinencia">pertinencia ${h.parts.rel}</span><span>frescura ${h.parts.fresh}</span><span>importancia ${h.parts.imp}</span>${h.parts.pin ? `<span>fijado ${h.parts.pin}</span>` : ''}${h.parts.pen ? `<span>penalización ${h.parts.pen}</span>` : ''}</div></div></button>`).join('') : `<div class="mm-empty">${icon('search')}<h3>Nada viene al caso</h3><p>Con ese mensaje el agente no recibiría ningún recuerdo (y así debe ser cuando nada tiene que ver).</p></div>`);
    $$('[data-open]', out).forEach((b) => (b.onclick = () => { if (!b.dataset.open.startsWith('d:')) itemSheet(b.dataset.open); })); };
  await dialog({ title: 'Probar evocación', sub: 'Lo que recordaría el agente', body, width: 700, onOpen() { $('[data-go]', body).onclick = run; $('[data-q]', body).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); run(); } }); if (q0) run(); }, buttons: [{ label: 'Cerrar', value: null }] });
}

/* ───────── menú «Nuevo» ───────── */
export function newMenu(anchor) {
  menu([{ label: 'Recuerdo', icon: 'bookmark', run: () => itemEditor(null, { type: 'episodic' }) }, { label: 'Hecho', icon: 'diamond', run: () => itemEditor(null, { type: 'fact' }) }, { label: 'Receta', icon: 'list-checks', run: () => itemEditor(null, { type: 'skill' }) }, { sep: true }, { label: 'Nota', icon: 'notebook-pen', run: () => { app.notes.path = '__new__'; app.go('notas'); } }, { label: 'Nota de hoy', icon: 'calendar-days', run: () => { app.notes.path = '__daily__'; app.go('notas'); } }, { sep: true }, { label: 'Línea esencial…', icon: 'fingerprint', run: () => app.go('esencial') }], { anchor, align: 'end' });
}

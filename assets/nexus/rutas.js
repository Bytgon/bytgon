// assets/nexus/rutas.js — Bytgon Nexus · Proveedores 2 (v207) · vista «Enrutado»: Papeles (qué modelo hace cada tipo de
// trabajo), Consejo (varios modelos responden y uno preside) y Respaldo (a quién se pasa si el elegido llega a su límite o se cae).
// El enrutado se guarda en el servidor (data/ai-routing.json) y manda sobre cualquier copia del navegador; nada se aplica hasta
// pulsar Guardar, y la barra inferior avisa de que hay cambios pendientes.
import { $, $$, el, esc, icon, toast, confirm, prompt as ask, dialog, menu } from '/assets/studio-kit/kit.js?v=2550';
import { app, on, load, act, refresh, loadModels, go, render, useInChat, askAgent, changed, brand, prov, provLabel, connected, plural, chip, empty, ext, providerOptions } from './core.js?v=2550';

const MEDIA = ['image', 'video', '3d', 'music', 'tts', 'utility'];
const TABS = [['papeles', 'Papeles', 'route'], ['consejo', 'Consejo', 'users-round'], ['respaldo', 'Respaldo', 'git-compare']];
const R = () => app.routing || (app.routing = { agents: {}, council: { members: [], chair: null, mode: 'synthesis', enabled: false } });
const dirty = () => { app.routingDirty = true; };
const EXTRA_MEDIA = [{ id: 'replicate', label: 'Replicate (vídeo)' }, { id: 'fal', label: 'fal.ai (vídeo)' }, { id: 'pollinations', label: 'Pollinations (gratis, último recurso)' }];
/* v209 · para imágenes y vídeo, la lista sale del servidor: solo los motores que de verdad lo hacen (con las vías nuevas), listos primero */
const engines = (kind) => (app.data && app.data.media && app.data.media.engines && app.data.media.engines[kind]) || null;
const engineOf = (pid, kind) => (engines(kind) || []).find((e) => e.id === pid) || null;
function mediaProviderOptions(kind, sel) {
  const list = engines(kind); if (!list) return providerOptions(sel, { extra: EXTRA_MEDIA });   /* servidor sin reiniciar: lo de antes */
  const opt = (e) => `<option value="${esc(e.id)}" ${e.id === sel ? 'selected' : ''}>${esc(e.label)}${e.free ? ' · gratis' : ''}</option>`;
  const star = list.filter((e) => e.id === 'bytgon_router'), on = list.filter((e) => e.ready && e.id !== 'bytgon_router'), off = list.filter((e) => !e.ready && e.id !== 'bytgon_router');
  return `<option value="">— proveedor —</option>${star.map(opt).join('')}${on.map(opt).join('')}${off.length ? `<optgroup label="Sin conectar">${off.map(opt).join('')}</optgroup>` : ''}${sel && !list.some((e) => e.id === sel) ? `<option value="${esc(sel)}" selected>${esc(sel)} (no hace ${kind === 'image' ? 'imágenes' : 'vídeo'})</option>` : ''}`;
}

/* modelos de un proveedor que sirven para un papel */
function modelsFor(pid, kind) {
  const eng = (kind === 'image' || kind === 'video') ? engineOf(pid, kind) : null;
  if (eng && !eng.live) return (eng.models || []).map((id) => ({ id }));   /* v209 · lista propia del motor (Poe, BytePlus, AI Horde…) */
  const list = app.models[pid]; if (!list) return null;
  if (kind === 'image') return list.filter((m) => (m.caps || []).includes('image') || m.type === 'image');
  if (MEDIA.includes(kind)) return list.filter((m) => { const t = String(m.type || ''); return t === kind || (kind === 'utility' && (t === 'moderation' || t === 'utility')) || (kind === 'tts' && t === 'audio') || (kind === 'video' && !t && (m.caps || []).includes('video')); });
  const chat = list.filter((m) => !m.type || m.type === 'chat');
  if (kind === 'vision') { const v = chat.filter((m) => (m.caps || []).includes('vision')); return v.length ? v : chat; }
  return chat;
}
/** <select> de modelo: el valor actual, «auto» en medios, los del catálogo vivo y «Escribir a mano…». */
function modelSelect(attrs, pid, value, kind, disabled = false) {
  const ms = pid ? modelsFor(pid, kind) : []; const media = MEDIA.includes(kind); const cur = value || (media ? 'auto' : '');
  const ids = new Set(); let h = '';
  if (media) { h += `<option value="auto" ${cur === 'auto' ? 'selected' : ''}>automático — el mejor del proveedor</option>`; ids.add('auto'); }
  else if (!cur) h += `<option value="" selected>${pid ? (ms === null ? 'cargando modelos…' : '— elige el modelo —') : '— primero el proveedor —'}</option>`;
  for (const m of (ms || []).slice(0, 400)) { if (ids.has(m.id)) continue; ids.add(m.id); h += `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.id)}</option>`; }
  if (cur && !ids.has(cur)) h += `<option value="${esc(cur)}" selected>${esc(cur)}${ms && ms.length ? ' (escrito a mano)' : ''}</option>`;
  h += `<option value="__manual__">Escribir a mano…</option>`;
  return `<select class="sk-in" ${attrs} ${disabled ? 'disabled' : ''} aria-label="Modelo">${h}</select>`;
}
async function manualModel(sel, current) { const v = await ask({ title: 'Identificador del modelo', label: 'Escríbelo tal como lo publica el proveedor', value: current && current !== 'auto' ? current : '', placeholder: 'por ejemplo gpt-6.1-sol', ok: 'Usar' }); return v === null ? null : v.trim(); }
function needModels(ids) { const miss = [...new Set(ids.filter((p) => p && prov(p) && !prov(p).url_in_model && app.models[p] === undefined))]; if (!miss.length) return; Promise.all(miss.map((p) => loadModels(p))).then(() => { if (app.view === 'enrutado' && !document.querySelector('.sk-dim') && !document.activeElement?.matches?.('input,textarea')) render(); }); }

/* ───────── Papeles ───────── */
/* v209 · aviso en la fila: con una suscripción seleccionada en el chat que sabe hacer esto, sale por ella aunque haya una ruta fija */
function whileSelNote(kind) {
  const m = app.data && app.data.media; const sel = app.host && app.host.provider; if (!m || !sel) return '';
  const p = m.profiles.find((x) => x.id === sel); if (!p || !p.subscription || !p.configured || !p.can.includes(kind)) return '';
  return `Ahora tienes <b>${esc(p.label)}</b> en el chat: mientras siga seleccionado, esto sale por él (${esc(p.billing_text)}). <a href="#/medios" data-go="medios">Cambiarlo en Medios</a>`;
}
function routeRow(k) {
  const a = R().agents[k.id]; const fixed = !!(a && a.mode === 'fixed'); const media = MEDIA.includes(k.id); const nOpt = a && a.options ? Object.keys(a.options).length : 0;
  return `<div class="pv-route ${fixed ? '' : 'general'}" data-kind="${esc(k.id)}">
    <div class="what"><div class="ic">${icon(k.icon || 'route')}</div><div><b>${esc(k.label)}</b><small>${esc(k.desc)}</small></div></div>
    <div class="mode"><div class="pv-seg" role="group" aria-label="Modo de ${esc(k.label)}"><button type="button" class="${fixed ? '' : 'on'}" data-act="rt-mode" data-k="${esc(k.id)}" data-v="general" data-tip="Usa el proveedor y el modelo que tenga el chat">General</button><button type="button" class="${fixed ? 'on' : ''}" data-act="rt-mode" data-k="${esc(k.id)}" data-v="fixed" data-tip="Usa siempre este proveedor y este modelo">Fijo</button></div></div>
    ${fixed ? `<div class="prov"><select class="sk-in" data-change="rt-prov" data-k="${esc(k.id)}" aria-label="Proveedor de ${esc(k.label)}">${(k.id === 'image' || k.id === 'video') ? mediaProviderOptions(k.id, a.provider) : providerOptions(a.provider, { extra: media ? EXTRA_MEDIA : [] })}</select></div>
    <div class="mdl">${modelSelect(`data-change="rt-model" data-k="${esc(k.id)}"`, a.provider, a.model, k.id)}</div>` : `<div class="gen">${k.id === 'image' ? 'Lo decide el resolutor de imágenes (abajo)' : media ? 'Lo elige el agente entre lo que tengas conectado' : 'Con el modelo que tengas en el chat'}</div>`}
    <div class="acts">${media ? `<button class="sk-btn sm ${nOpt ? 'on' : ''}" data-act="rt-opts" data-k="${esc(k.id)}" ${fixed ? '' : 'disabled'} data-tip="Opciones fijas de este modelo (calidad, formato, duración…): se aplican siempre que tu orden no diga otra cosa">${icon('sliders-horizontal')}${nOpt ? nOpt : ''}</button>` : ''}${fixed ? `<button class="sk-ib sm" data-act="rt-clear" data-k="${esc(k.id)}" data-tip="Volver a General" aria-label="Volver a General">${icon('rotate-ccw')}</button>` : ''}</div>
    ${k.id === 'image' ? `<div class="note" id="pvImgPlan"></div>` : ''}
    ${fixed && a.provider && ((k.id === 'image' || k.id === 'video') && engineOf(a.provider, k.id) ? !engineOf(a.provider, k.id).ready : (prov(a.provider) && !prov(a.provider).configured)) ? `<div class="note" style="color:var(--warn-ink)">${icon('triangle-alert')} ${esc((engineOf(a.provider, k.id) || {}).label || provLabel(a.provider))} no está conectado: este papel fallará hasta que lo conectes.</div>` : ''}
    ${(k.id === 'image' || k.id === 'video' || k.id === 'vision') && whileSelNote(k.id) ? `<div class="note">${icon('info')} ${whileSelNote(k.id)}</div>` : ''}
  </div>`;
}
function viewPapeles() {
  const kinds = app.data.route_kinds; const text = kinds.filter((k) => k.group === 'texto'), media = kinds.filter((k) => k.group === 'medios');
  const plan = app.data.chatgpt.connected; const n = Object.keys(R().agents).length;
  return `
    <p class="pv-muted" style="margin:0 0 12px;max-width:820px"><b>General</b> = ese tipo de trabajo lo hace el modelo que tengas en el chat. <b>Fijo</b> = lo hace siempre el proveedor y el modelo que elijas aquí (ayudantes del agente, visión, imágenes, vídeo…). Se guarda en tu servidor y lo respetan el chat y las tareas programadas.</p>
    <div class="pv-row wrap" style="margin:0 0 14px">
      ${plan ? `<button class="sk-btn sm" data-act="rt-preset" data-id="plan_all" data-tip="Todos los trabajos de texto con los modelos de tu plan de ChatGPT">${brand('openai', 15)}Todo con mi plan</button><button class="sk-btn sm" data-act="rt-preset" data-id="plan_think" data-tip="Programar, razonar e investigar con tu plan; el resto como esté">${brand('openai', 15)}Mi plan para pensar</button>` : ''}
      <button class="sk-btn sm" data-act="autodesign">${icon('wand-sparkles')}Que lo diseñe el agente</button>
      ${n ? `<button class="sk-btn sm ghost" data-act="rt-preset" data-id="clear">${icon('rotate-ccw')}Quitar todo</button>` : ''}
    </div>
    <div class="pv-sec"><h2>Texto y agentes <span class="c">${text.filter((k) => R().agents[k.id]).length} fijos</span></h2>${text.map(routeRow).join('')}</div>
    <div class="pv-sec"><h2>Medios <span class="c">${media.filter((k) => R().agents[k.id]).length} fijos</span></h2>${media.map(routeRow).join('')}</div>`;
}
async function imagePlan() {
  const box = $('#pvImgPlan'); if (!box) return; const a = R().agents.image; const body = { purpose: 'chat', general: (app.host && app.host.provider) || '' };
  if (a && a.mode === 'fixed' && a.provider) { body.provider = a.provider; body.model = a.model || 'auto'; }
  const r = await app.call('/api/admin-providers?action=image_plan', body); if (!box.isConnected) return;
  box.innerHTML = r.ok && r.text ? `${icon('target')} ${esc(r.text)}${body.provider && app.routingDirty ? ' <span class="pv-dim">· con lo elegido en esta fila (guarda para aplicarlo)</span>' : ''}` : '';
}

/* opciones fijas de un modelo de medios (esquema publicado por el ⭐ router) */
const SKIP = /^(prompt|text|lyrics|image_urls?|images|video_urls?|audio_urls?|reference_[a-z_]+|mask_url|input_references|frame_images|webhook_url|callback_url|first_frame|last_frame|photo_url)$/;
async function editOptions(kind) {
  const a = R().agents[kind]; if (!a) return; const label = (app.data.route_kinds.find((k) => k.id === kind) || {}).label || kind; const cur = { ...(a.options || {}) };
  const body = el(`<div class="pv-dlg"><p>Lo que fijes aquí se aplica <b>siempre</b> que tu orden en el chat no diga otra cosa.</p><div id="pvOptBody" class="pv-muted">Leyendo las opciones del modelo…</div></div>`);
  let ficha = null;
  const fill = () => {
    const props = ficha && ficha.input_schema && ficha.input_schema.properties ? ficha.input_schema.properties : null; const plain = !props && ficha && ficha.options && typeof ficha.options === 'object' ? ficha.options : null;
    const req = new Set(ficha && ficha.input_schema && Array.isArray(ficha.input_schema.required) ? ficha.input_schema.required : []);
    const field = (key, p) => { const v = cur[key]; const has = v !== undefined && v !== null && v !== ''; const en = p && (p.enum || (p.items && p.items.enum)); const d = p && p.description ? `<small>${esc(String(p.description).slice(0, 160))}</small>` : ''; const nm = `<span>${esc(key)}${req.has(key) ? ' *' : ''}</span>`;
      if (Array.isArray(en)) return `<label>${nm}<select class="sk-in" data-opt="${esc(key)}" data-t="${p && (p.type === 'integer' || p.type === 'number') ? 'number' : 'string'}"><option value="">por defecto</option>${en.map((x) => `<option value="${esc(String(x))}" ${has && String(v) === String(x) ? 'selected' : ''}>${esc(String(x))}</option>`).join('')}</select>${d}</label>`;
      if (p && p.type === 'boolean') return `<label>${nm}<select class="sk-in" data-opt="${esc(key)}" data-t="boolean"><option value="">por defecto</option><option value="true" ${v === true ? 'selected' : ''}>sí</option><option value="false" ${v === false ? 'selected' : ''}>no</option></select>${d}</label>`;
      if (p && (p.type === 'integer' || p.type === 'number')) return `<label>${nm}<input class="sk-in" type="number" data-opt="${esc(key)}" data-t="number" ${p.minimum != null ? `min="${p.minimum}"` : ''} ${p.maximum != null ? `max="${p.maximum}"` : ''} value="${has ? esc(String(v)) : ''}" placeholder="por defecto${p.default !== undefined ? ' ' + esc(JSON.stringify(p.default)) : ''}">${d}</label>`;
      if (p && p.type === 'array') return `<label>${nm}<input class="sk-in" data-opt="${esc(key)}" data-t="array" value="${has ? esc(Array.isArray(v) ? v.join(', ') : String(v)) : ''}" placeholder="lista separada por comas">${d}</label>`;
      return `<label>${nm}<input class="sk-in" data-opt="${esc(key)}" data-t="string" value="${has ? esc(String(v)) : ''}" placeholder="por defecto${p && p.default !== undefined ? ' ' + esc(JSON.stringify(p.default)) : ''}">${d}</label>`; };
    const rows = []; const known = new Set();
    if (props) for (const [key, p] of Object.entries(props)) { known.add(key); if (!SKIP.test(key)) rows.push(field(key, p)); }
    else if (plain) for (const [key, p] of Object.entries(plain)) { known.add(key); if (SKIP.test(key)) continue; rows.push(field(key, Array.isArray(p) ? { enum: p } : (p === true ? { type: 'string' } : (p && typeof p === 'object' ? { type: 'number', minimum: p.min, maximum: p.max } : { type: 'string' })))); }
    const extra = Object.entries(cur).filter(([key]) => !known.has(key)).map(([key, v]) => key + '=' + (Array.isArray(v) ? v.join(',') : v)).join('\n');
    $('#pvOptBody', body).innerHTML = `<p class="pv-small">${a.model === 'auto' || !a.model ? 'Con «automático» solo valen las opciones comunes (resolution, aspect_ratio, quality, duration…). Elige un modelo concreto para ver todas sus variables.' : (rows.length ? `Variables de ${esc(a.model)} según su ficha.` : 'Este modelo no publica sus opciones: escríbelas a mano abajo.')}</p>${rows.length ? `<div class="pv-optgrid">${rows.join('')}</div>` : ''}<h4>Otras opciones</h4><textarea class="sk-in mono" data-opt-extra rows="3" placeholder="clave=valor, una por línea" spellcheck="false">${esc(extra)}</textarea>`;
  };
  const read = () => { const out = {}; $$('[data-opt]', body).forEach((e) => { const key = e.dataset.opt, t = e.dataset.t; const v = String(e.value ?? '').trim(); if (!v) return; if (t === 'boolean') out[key] = v === 'true'; else if (t === 'number') { const n = Number(v); if (Number.isFinite(n)) out[key] = n; } else if (t === 'array') out[key] = v.split(',').map((x) => x.trim()).filter(Boolean); else out[key] = v; }); const ex = $('[data-opt-extra]', body); if (ex) for (const line of String(ex.value || '').split('\n')) { const i = line.indexOf('='); if (i > 0) { const key = line.slice(0, i).trim(), v = line.slice(i + 1).trim(); if (/^[a-zA-Z0-9_]{1,40}$/.test(key) && v) out[key] = v === 'true' ? true : v === 'false' ? false : (Number.isFinite(Number(v)) ? Number(v) : v); } } return out; };
  const p = dialog({ title: 'Opciones fijas · ' + label, sub: provLabel(a.provider) + ' · ' + (a.model || 'automático'), body, width: 640, buttons: [{ label: 'Quitar todas', value: 'clear', left: true }, { label: 'Cancelar', value: null }, { label: 'Aplicar', value: 'ok', primary: true }] });
  if (a.provider === 'bytgon_router' && a.model && a.model !== 'auto') { try { const r = await fetch('https://api.bytgon.com/v1/models/' + encodeURIComponent(a.model)); if (r.ok) { const j = await r.json(); ficha = j && j.bytgon ? j.bytgon : null; } } catch {} }
  if (body.isConnected) fill();
  const v = await p; if (v === null || v === undefined) return;
  const out = v === 'clear' ? {} : read(); if (Object.keys(out).length) a.options = out; else delete a.options;
  dirty(); render(); toast(Object.keys(out).length ? 'Opciones fijas: ' + Object.keys(out).join(', ') + ' (guarda para aplicarlas)' : 'Sin opciones fijas', { kind: 'ok' });
}
/** Desde Modelos: «fijar este modelo para un tipo de tarea». */
export async function pinModel(pid, model) {
  const kinds = app.data.route_kinds; const items = kinds.map((k) => ({ label: k.label, sub: R().agents[k.id] ? 'ahora: ' + R().agents[k.id].model : 'general', icon: k.icon, run: async () => { R().agents[k.id] = { mode: 'fixed', provider: pid, model, ...(R().agents[k.id] && R().agents[k.id].options ? { options: R().agents[k.id].options } : {}) }; dirty(); go('enrutado', 'papeles'); toast(`${k.label} → ${provLabel(pid)} · ${model}. Pulsa Guardar para aplicarlo.`, { kind: 'ok', ms: 5000 }); } }));
  menu([{ title: 'Fijar ' + model + ' para…' }, ...items], { x: Math.max(12, innerWidth / 2 - 140), y: 90 });
}
async function preset(id) {
  const r = await app.api('preset_preview', { id }); if (!r.ok) return toast(r.error || 'No se pudo preparar', { kind: 'bad' });
  if (!r.changes.length) return toast('El enrutado ya está así.', { kind: 'info' });
  const lab = (k) => (app.data.route_kinds.find((x) => x.id === k) || {}).label || k; const side = (s) => s ? `${esc(provLabel(s.provider))} · <span class="pv-mono">${esc(s.model)}</span>` : '<span class="pv-dim">General (el modelo del chat)</span>';
  const ok = await dialog({ title: id === 'clear' ? 'Quitar todo el enrutado' : 'Propuesta de enrutado', sub: plural(r.changes.length, 'cambio', 'cambios'), width: 600, body: `<div class="pv-dlg"><div class="pv-tablewrap"><table class="pv-table"><thead><tr><th>Trabajo</th><th>Ahora</th><th>Quedaría</th></tr></thead><tbody>${r.changes.map((c) => `<tr><td><b>${esc(lab(c.kind))}</b></td><td class="w">${side(c.from)}</td><td class="w">${side(c.to)}</td></tr>`).join('')}</tbody></table></div><p style="margin-top:10px">Los trabajos que no aparecen se quedan como están. Puedes retocar cada fila después.</p></div>`, buttons: [{ label: 'Cancelar', value: null }, { label: 'Aplicar y guardar', value: true, primary: true }] });
  if (!ok) return;
  const keepOpts = R().agents; for (const [k, v] of Object.entries(r.agents)) if (keepOpts[k] && keepOpts[k].options && !v.options) v.options = keepOpts[k].options;
  R().agents = r.agents; dirty(); await saveRouting();
}
function validate() { for (const k of app.data.route_kinds) { const a = R().agents[k.id]; if (!a) continue; if (!a.provider) return `Elige el proveedor de «${k.label}» o vuelve a ponerlo en General.`; if (!MEDIA.includes(k.id) && !a.model) return `Elige el modelo de «${k.label}» o vuelve a ponerlo en General.`; }
  const c = R().council; for (const m of c.members) if ((m.provider && !m.model) || (!m.provider && m.model)) return 'A un miembro del consejo le falta el proveedor o el modelo.'; if (c.chair && ((c.chair.provider && !c.chair.model) || (!c.chair.provider && c.chair.model))) return 'Al presidente del consejo le falta el proveedor o el modelo.'; return null; }
export async function saveRouting() {
  const bad = validate(); if (bad) { toast(bad, { kind: 'warn', ms: 6000 }); return false; }
  const c = R().council; const members = c.members.filter((m) => m.provider && m.model); const chair = c.chair && c.chair.provider && c.chair.model ? c.chair : null;
  const routing = { agents: R().agents, council: { members, chair, mode: c.mode || 'synthesis', enabled: members.length >= 2 } };
  const r = await app.call('/api/admin-providers?action=routing_set', { routing });
  if (!r.ok || !r.routing) { toast(r.error || 'No se pudo guardar el enrutado', { kind: 'bad', ms: 7000 }); return false; }
  app.routingDirty = false; app.routing = structuredClone(r.routing); await refresh('routing'); toast('Enrutado guardado: ya lo usan el chat y las tareas', { kind: 'ok' }); return true;
}

/* ───────── Consejo ───────── */
function viewConsejo() {
  const c = R().council; const ms = c.members; const chair = c.chair || { provider: '', model: '' };
  const row = (m, i) => `<div class="pv-link-row"><div class="n">${'ABCDE'[i]}</div><select class="sk-in" data-change="cn-prov" data-i="${i}" aria-label="Proveedor del miembro ${'ABCDE'[i]}">${providerOptions(m.provider || '')}</select><div class="m pv-row">${modelSelect(`data-change="cn-model" data-i="${i}"`, m.provider, m.model, 'reasoning')}<input class="sk-in" data-change="cn-role" data-i="${i}" value="${esc(m.role || '')}" placeholder="papel (opcional): crítico, creativo…" aria-label="Papel del miembro" style="flex:1 1 120px"></div><button class="sk-ib sm" data-act="cn-del" data-i="${i}" aria-label="Quitar miembro">${icon('trash-2')}</button></div>`;
  return `
    <p class="pv-muted" style="margin:0 0 12px;max-width:820px">Hasta cinco modelos responden <b>a la vez</b> a la misma pregunta y un presidente decide. El agente lo convoca cuando la tarea lo merece o cuando se lo pides («pregúntale al consejo…»). Cuesta una llamada por miembro más la del presidente.</p>
    <div class="pv-sec"><h2>Miembros <span class="c">${ms.length} de 5</span></h2>
      <div class="pv-chain">${ms.map(row).join('') || empty('users-round', 'Todavía no hay miembros. Hacen falta al menos dos.')}</div>
      <div class="pv-row" style="margin-top:8px"><button class="sk-btn sm" data-act="cn-add" ${ms.length >= 5 ? 'disabled' : ''}>${icon('plus')}Añadir miembro</button></div></div>
    <div class="pv-sec"><h2>${icon('crown')} Presidente</h2>
      <div class="pv-link-row"><div class="n">${icon('crown')}</div><select class="sk-in" data-change="cn-chair-prov" aria-label="Proveedor del presidente">${providerOptions(chair.provider || '')}</select><div class="m">${modelSelect('data-change="cn-chair-model"', chair.provider, chair.model, 'reasoning')}</div><span></span></div>
      <div class="pv-row wrap" style="margin-top:10px"><span class="pv-small pv-muted">Cómo decide</span><div class="pv-seg">${[['synthesis', 'Síntesis', 'Funde lo mejor de cada respuesta'], ['debate', 'Debate', 'Una ronda de crítica cruzada antes de decidir'], ['vote', 'Voto', 'Elige la mejor respuesta tal cual']].map(([v, l, t]) => `<button type="button" class="${(c.mode || 'synthesis') === v ? 'on' : ''}" data-act="cn-mode" data-v="${v}" data-tip="${t}">${l}</button>`).join('')}</div></div></div>
    <div class="pv-row wrap"><button class="sk-btn" data-act="cn-test" ${ms.filter((m) => m.provider && m.model).length < 2 ? 'disabled' : ''}>${icon('flask-conical')}Guardar y probar el consejo</button><span class="pv-small pv-muted">${ms.filter((m) => m.provider && m.model).length >= 2 ? 'El consejo está activo.' : 'Con menos de dos miembros completos el consejo está apagado.'}</span></div>`;
}

/* ───────── Respaldo ───────── */
const F = () => app.failover || (app.failover = { enabled: false, chain: [], on: { limit: true, auth: true, down: true } });
function viewRespaldo() {
  const f = F(); const paused = (app.data.failover.paused || []);
  const row = (e, i) => `<div class="pv-link-row"><div class="n">${i + 1}</div><select class="sk-in" data-change="fo-prov" data-i="${i}" aria-label="Proveedor del eslabón ${i + 1}">${providerOptions(e.provider || '')}</select><div class="m">${modelSelect(`data-change="fo-model" data-i="${i}"`, e.provider, e.model, 'reasoning')}</div><div class="pv-row">${e.provider && prov(e.provider) && !prov(e.provider).configured ? `<span data-tip="Sin credencial: se saltará">${icon('triangle-alert')}</span>` : ''}<button class="sk-ib sm" data-act="fo-up" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Subir">${icon('arrow-up')}</button><button class="sk-ib sm" data-act="fo-del" data-i="${i}" aria-label="Quitar">${icon('trash-2')}</button></div></div>`;
  return `
    <p class="pv-muted" style="margin:0 0 12px;max-width:820px">Si el proveedor que tienes en el chat <b>llega a su límite, rechaza la credencial o se cae</b>, el agente puede seguir con otro en vez de pararse. Es útil con el plan de ChatGPT (los planes tienen ventanas de uso). Cada cambio se avisa en el chat y queda en el libro de uso a nombre de quien respondió.</p>
    <div class="pv-card"><div class="pv-row"><button type="button" class="sk-switch ${f.enabled ? 'on' : ''}" data-act="fo-toggle" role="switch" aria-checked="${f.enabled ? 'true' : 'false'}" aria-label="Activar el respaldo"></button><div class="grow"><b>${f.enabled ? 'Respaldo activo' : 'Respaldo apagado'}</b><div class="pv-small pv-muted">${f.enabled ? 'Al fallar el elegido se prueba esta lista, de arriba abajo.' : 'Viene apagado: pasar a otra forma de pago es una decisión tuya.'}</div></div></div></div>
    <div class="pv-sec" style="margin-top:14px"><h2>A quién se pasa, en orden <span class="c">${f.chain.length} de 5</span></h2>
      <div class="pv-chain">${f.chain.map(row).join('') || empty('git-compare', 'Añade al menos un proveedor con su modelo.')}</div>
      <div class="pv-row" style="margin-top:8px"><button class="sk-btn sm" data-act="fo-add" ${f.chain.length >= 5 ? 'disabled' : ''}>${icon('plus')}Añadir</button></div>
      <p class="pv-xs pv-dim" style="margin-top:8px">El proveedor que haya fallado se salta él solo, igual que los que no tengan credencial. Nunca se cambia a mitad de una respuesta que ya se estaba escribiendo, ni por un error que otro proveedor no arreglaría (modelo inexistente, contexto demasiado largo).</p></div>
    <div class="pv-sec"><h2>Cuándo</h2><div class="pv-row wrap">
      ${[['limit', 'Límite de uso o saldo agotado'], ['auth', 'Credencial rechazada o sesión caducada'], ['down', 'Proveedor caído o sin red']].map(([k, l]) => `<label class="sk-check"><input type="checkbox" data-change="fo-on" data-k="${k}" ${f.on[k] !== false ? 'checked' : ''}> <span>${l}</span></label>`).join('')}</div></div>
    ${paused.length ? `<div class="pv-banner info">${icon('clock')}<div class="grow">${paused.map((p) => `<b>${esc(provLabel(p.provider))}</b> acaba de dar «límite»: se salta hasta las ${esc(new Date(p.until).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }))}.`).join(' ')}</div></div>` : ''}`;
}
async function saveFailover() {
  const f = F(); if (f.enabled && !f.chain.some((e) => e.provider && e.model)) { toast('Para activar el respaldo añade al menos un proveedor con su modelo.', { kind: 'warn' }); return false; }
  const r = await app.api('failover_save', { enabled: f.enabled, chain: f.chain.filter((e) => e.provider && e.model), on: f.on });
  if (!r.ok) { toast(r.error || 'No se pudo guardar', { kind: 'bad' }); return false; }
  app.failoverDirty = false; app.failover = structuredClone(r.failover); await refresh(); toast(r.failover.enabled ? 'Respaldo guardado y activo' : 'Respaldo guardado (apagado)', { kind: 'ok' }); return true;
}

/* ───────── vista ───────── */
export function view() {
  let tab = app.sub || app._rtTab || 'papeles'; let auto = null;
  if (tab === 'plan') { tab = 'papeles'; auto = 'plan_all'; app.sub = ''; }
  if (!TABS.some((t) => t[0] === tab)) tab = 'papeles'; app._rtTab = tab;
  if (auto) setTimeout(() => preset(auto), 60);
  const isDirty = tab === 'respaldo' ? app.failoverDirty : app.routingDirty;
  return `
    <div class="pv-h"><h1>Enrutado</h1><span class="sub">Qué modelo hace cada trabajo</span><span class="grow"></span>
      <div class="pv-seg" role="tablist">${TABS.map(([id, l, ic]) => `<button type="button" role="tab" class="${tab === id ? 'on' : ''}" data-go="enrutado" data-sub="${id}">${icon(ic)} ${l}${(id === 'respaldo' ? app.failoverDirty : (id !== 'respaldo' && app.routingDirty && id === tab)) ? ' •' : ''}</button>`).join('')}</div></div>
    ${tab === 'consejo' ? viewConsejo() : tab === 'respaldo' ? viewRespaldo() : viewPapeles()}
    ${isDirty ? `<div class="pv-savebar" role="status"><span class="grow">${icon('circle-dot')} Hay cambios sin guardar</span><button class="sk-btn sm ghost" data-act="rt-discard">Descartar</button><button class="sk-btn sm primary" data-act="rt-save">${icon('save')}Guardar</button></div>` : ''}`;
}
export function after() {
  const tab = app._rtTab || 'papeles';
  if (tab === 'papeles') { needModels(Object.values(R().agents).map((a) => a && a.provider)); imagePlan(); }
  else if (tab === 'consejo') needModels([...R().council.members.map((m) => m.provider), R().council.chair && R().council.chair.provider]);
  else needModels(F().chain.map((e) => e.provider));
}

/* ───────── órdenes ───────── */
const firstReady = () => (connected()[0] || {}).id || '';
on('rt-mode', (b) => { const k = b.dataset.k; if (b.dataset.v === 'fixed') { if (!R().agents[k]) { const st = (app._rtStash || {})[k]; R().agents[k] = st || { mode: 'fixed', provider: firstReady(), model: MEDIA.includes(k) ? 'auto' : '' }; } } else { if (R().agents[k]) { (app._rtStash = app._rtStash || {})[k] = R().agents[k]; delete R().agents[k]; } } dirty(); render(); });
on('rt-clear', (b) => { delete R().agents[b.dataset.k]; dirty(); render(); });
on('rt-opts', (b) => editOptions(b.dataset.k));
on('rt-preset', (b) => preset(b.dataset.id));
on('rt-save', () => ((app._rtTab === 'respaldo') ? saveFailover() : saveRouting()));
on('rt-discard', async () => { if (app._rtTab === 'respaldo') app.failoverDirty = false; else app.routingDirty = false; await load({ quiet: true }); render(); });
on('change:rt-prov', (sel) => { const a = R().agents[sel.dataset.k]; if (!a) return; a.provider = sel.value; a.model = MEDIA.includes(sel.dataset.k) ? 'auto' : ''; delete a.options; dirty(); render(); });
on('change:rt-model', async (sel) => { const a = R().agents[sel.dataset.k]; if (!a) return; if (sel.value === '__manual__') { const v = await manualModel(sel, a.model); if (v) a.model = v; } else a.model = sel.value; dirty(); render(); });
on('cn-add', () => { R().council.members.push({ provider: '', model: '' }); dirty(); render(); });
on('cn-del', (b) => { R().council.members.splice(Number(b.dataset.i), 1); dirty(); render(); });
on('cn-mode', (b) => { R().council.mode = b.dataset.v; dirty(); render(); });
on('change:cn-prov', (sel) => { const m = R().council.members[Number(sel.dataset.i)]; if (!m) return; m.provider = sel.value; m.model = ''; dirty(); render(); });
on('change:cn-model', async (sel) => { const m = R().council.members[Number(sel.dataset.i)]; if (!m) return; if (sel.value === '__manual__') { const v = await manualModel(sel, m.model); if (v) m.model = v; } else m.model = sel.value; dirty(); render(); });
on('change:cn-role', (inp) => { const m = R().council.members[Number(inp.dataset.i)]; if (!m) return; const v = inp.value.trim(); if (v) m.role = v.slice(0, 120); else delete m.role; app.routingDirty = true; const bar = document.querySelector('.pv-savebar'); if (!bar) render(); });
on('change:cn-chair-prov', (sel) => { R().council.chair = sel.value ? { provider: sel.value, model: '' } : null; dirty(); render(); });
on('change:cn-chair-model', async (sel) => { const c = R().council.chair; if (!c) return; if (sel.value === '__manual__') { const v = await manualModel(sel, c.model); if (v) c.model = v; } else c.model = sel.value; dirty(); render(); });
on('cn-test', async () => { if (app.routingDirty && !(await saveRouting())) return; askAgent('Convoca al consejo con council_deliberate para responder: «¿Cuál es la mejor mejora que podríamos hacer a este proyecto ahora mismo y por qué?». Enséñame el veredicto final y un resumen de lo que aportó cada miembro.'); });
on('fo-toggle', () => { F().enabled = !F().enabled; app.failoverDirty = true; render(); });
on('fo-add', () => { F().chain.push({ provider: '', model: '' }); app.failoverDirty = true; render(); });
on('fo-del', (b) => { F().chain.splice(Number(b.dataset.i), 1); app.failoverDirty = true; render(); });
on('fo-up', (b) => { const i = Number(b.dataset.i); if (i > 0) { const c = F().chain; [c[i - 1], c[i]] = [c[i], c[i - 1]]; app.failoverDirty = true; render(); } });
on('change:fo-prov', (sel) => { const e = F().chain[Number(sel.dataset.i)]; if (!e) return; e.provider = sel.value; e.model = ''; app.failoverDirty = true; render(); });
on('change:fo-model', async (sel) => { const e = F().chain[Number(sel.dataset.i)]; if (!e) return; if (sel.value === '__manual__') { const v = await manualModel(sel, e.model); if (v) e.model = v; } else e.model = sel.value; app.failoverDirty = true; render(); });
on('change:fo-on', (cb) => { F().on[cb.dataset.k] = cb.checked; app.failoverDirty = true; render(); });

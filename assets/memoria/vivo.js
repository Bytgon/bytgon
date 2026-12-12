// assets/memoria/vivo.js — Bytgon Memoria 2 (v206 «Cerebro vivo») · EN VIVO: el cerebro del agente mientras piensa.
// Sigue la conversación abierta (o la tarea en segundo plano) frase a frase: cada idea que tú o él nombráis se enciende, crece
// cuanto más se repite y se une a las que la acompañan; las herramientas que usa aparecen como neuronas propias; lo que le viene a
// la memoria destella. A la derecha, EL PULSO: todo lo que dice y hace, al momento. Y abajo, una caja para DEJARLE NOTAS (guía,
// idea, recuerda, énfasis) que le llegan sin interrumpir lo que está haciendo.
// Los datos vienen de /api/memory?action=live (foto) y del canal en vivo (evento «pulse»); el dibujo, de cerebro.js.
import { $, $$, el, esc, icon, toast, menu, dialog, narrow } from '/assets/studio-kit/kit.js?v=2550';
import { app, short, ago, nfmt, saveRed, RESTART } from './util.js?v=2550';

const V = { root: null, B: null, api: null, on: false, conv: '', follow: true, list: [], ideas: new Map(), edges: new Map(), tools: new Map(), toolLinks: new Map(), recent: [], beats: [], run: false, phase: '', model: '', since: 0, base: null, baseKey: '', rebuildT: 0, sel: '', tick: null, sheet: null, kind: 'guia', task: '', title: '', req: 0 };
const KINDS = [['guia', 'Guía', 'compass', 'Cómo quieres que lo haga'], ['enfasis', 'Énfasis', 'circle-alert', 'En qué debe poner más atención'], ['idea', 'Idea', 'lightbulb', 'Algo que se te ha ocurrido (se guarda)'], ['recuerda', 'Recuerda', 'bookmark', 'Algo que no debe olvidar (se guarda)']];
const HOW = { flight: 'entregada en vuelo', next_step: 'la verá en su siguiente paso', next_turn: 'la verá en su próximo mensaje', ok: 'recibida' };
const R = () => app.red;
const side = () => V.root && $('#mmSide', V.root);
const mobile = () => { const s = side(); return narrow() || !s || getComputedStyle(s).display === 'none'; };

export function attach({ root, B, api }) { V.root = root; V.B = B; V.api = api; }
export function detach() { V.on = false; clearTimeout(V.rebuildT); clearInterval(V.tick); V.root = null; V.B = null; V.sheet = null; }
export function leave() { V.on = false; clearInterval(V.tick); const st0 = V.root && $('#mmStage', V.root); if (st0) st0.classList.remove('living'); const sd0 = side(); if (sd0) sd0.classList.remove('living'); const lb = V.root && $('#mmLiveBar', V.root); if (lb) lb.classList.add('hidden'); for (const id of ['mmLegend', 'mmRedInfo']) { const n = V.root && $('#' + id, V.root); if (n) n.style.display = ''; } const z = V.root && $('[data-z="story"]', V.root); if (z) z.style.display = ''; if (V.B) { V.B.select(null, { fly: false }); V.B.setOptions({ big: false }); V.B.setData({ nodes: [], edges: [], clusters: [] }); V.B.fitted = false; } }
export function refresh() { /* la foto llega por el canal: nada que recargar */ }

export async function enter() {
  if (!V.root) return; V.on = true; V.sel = ''; const my = ++V.req; const st0 = $('#mmStage', V.root); if (st0) st0.classList.add('living');
  for (const id of ['mmLegend']) { const n = $('#' + id, V.root); if (n) n.style.display = 'none'; } const z = $('[data-z="story"]', V.root); if (z) z.style.display = 'none';
  const m = $('#mmRedMsg', V.root); if (m) m.classList.add('hidden');
  paintSide(); V.B.setOptions({ big: true }); V.B.setData({ nodes: [], edges: [], clusters: [] }); V.B.fitted = false;
  const [snap, base] = await Promise.all([app.api('live' + (V.conv && !V.follow ? '&conv=' + encodeURIComponent(V.conv) : '')), loadBase()]); if (my !== V.req || !V.on || !V.root) return;
  V.base = base; V.blocked = snap.ok ? '' : (snap.restart || app.oldServer ? 'restart' : 'error'); if (snap.ok) adopt(snap); else { V.list = []; rebuild(true); paintSide(); liveBar(); }
  clearInterval(V.tick); V.tick = setInterval(status, 1000);
}
async function loadBase() { const key = V.api.query(); if (V.base && V.baseKey === key) return V.base; const r = await app.api('graph&' + key); V.baseKey = key; return r.ok ? r : null; }
function adopt(snap) {
  V.list = snap.convs || []; const c = snap.conv; V.ideas = new Map(); V.edges = new Map(); V.tools = new Map(); V.toolLinks = new Map(); V.beats = []; V.recent = [];
  if (c) { V.conv = c.id; V.run = !!c.running; V.phase = c.phase || ''; V.model = c.model || ''; V.since = c.startedAt || 0; V.task = c.task ? c.task.name : ''; V.title = c.title || '';
    for (const i of c.ideas || []) V.ideas.set(i.id, { ...i }); for (const [a, b, n] of c.edges || []) V.edges.set(a + '\u0001' + b, n); for (const t of c.tools || []) V.tools.set(t.name, t.n); V.beats = (c.beats || []).slice();
    for (const b of V.beats) if (b.k === 'tool') linkTool(b.tool, lastIdeas(b)); }
  else { V.conv = ''; V.run = false; V.phase = ''; V.task = ''; V.title = ''; }
  app.liveRun = V.list.some((x) => x.running); rebuild(true); paintSide(); liveBar();
}
const shown = (i) => i.known || i.total >= 2;
function lastIdeas(upTo) { const out = []; for (let q = V.beats.length - 1; q >= 0 && out.length < 2; q--) { const b = V.beats[q]; if (upTo && b.s > upTo.s) continue; if ((b.k === 'user' || b.k === 'say') && b.ideas) for (const i of b.ideas) { if (out.length < 2 && !out.includes(i.id)) out.push(i.id); } } return out; }
function linkTool(name, ids) { if (!name) return; let s = V.toolLinks.get(name); if (!s) V.toolLinks.set(name, (s = new Set())); for (const id of ids) { if (s.size < 4) s.add(id); } }

/* ───────── el dibujo de la sesión ───────── */
function compose() {
  const act = [...V.ideas.values()].filter(shown).sort((a, b) => b.total - a.total).slice(0, 150); const actIds = new Set(act.map((i) => i.id)); const base = R().fondo !== false && V.base && V.base.nodes.length ? V.base : null;
  const nodes = [], idx = new Map(); const mx = Math.max(3, ...act.map((i) => i.total)); const byId = new Map(act.map((i) => [i.id, i]));
  if (base) for (const n of base.nodes) { const a = byId.get(n.id); idx.set(n.id, nodes.length); nodes.push(a ? { id: n.id, label: n.label, v: a.total, c: n.c, t: n.t, df: n.df } : { id: n.id, label: n.label, v: act.length ? mx * 0.03 : n.v, c: n.c, t: n.t, df: n.df, dim: act.length > 0 }); }
  const baseEdges = base ? base.edges : [];
  for (const a of act) { if (idx.has(a.id)) continue; idx.set(a.id, nodes.length); nodes.push({ id: a.id, label: a.label, v: a.total, c: -1, t: a.t, df: a.df || 0, color: a.known ? (V.B.night ? '#9fb0d0' : '#5b6b8c') : 'accent' }); }   /* de tu cerebro pero fuera del dibujo: pizarra · idea nueva de esta sesión: ámbar */
  for (const [name, n] of V.tools) { const id = 'tool:' + name; idx.set(id, nodes.length); nodes.push({ id, label: name, v: Math.min(mx * 0.5, 0.6 + n * 0.7), c: -1, t: 'tool', tool: true }); }
  if (base && act.length) { /* con sesión, el fondo pesa poco: el tamaño lo manda lo que se está diciendo */ }
  const edges = []; const seen = new Set(); const add = (i, j, w, soft) => { if (i === undefined || j === undefined || i === j) return; const k = i < j ? i + '|' + j : j + '|' + i; if (seen.has(k)) return; seen.add(k); edges.push([i, j, w, 0, soft ? 1 : 0]); };
  for (const [k, n] of V.edges) { const [a, b] = k.split('\u0001'); if (actIds.has(a) && actIds.has(b)) add(idx.get(a), idx.get(b), Math.min(1, 0.25 + n * 0.18)); }
  for (const e of baseEdges) add(e[0], e[1], e[2] * 0.6, true);
  for (const [name, ids] of V.toolLinks) for (const id of ids) if (actIds.has(id)) add(idx.get('tool:' + name), idx.get(id), 0.3, true);
  return { nodes, edges, clusters: base ? base.clusters : [], vmax: act.length ? mx : 0 };
}
function rebuild(fit = false) { clearTimeout(V.rebuildT); V.rebuildT = 0; if (!V.on || !V.B) return; const g = compose(); const sel = V.sel; V.B.setData(g, { reheat: fit ? 0.9 : 0.35 }); if (g.vmax) V.B.setWeights({}, g.vmax); if (fit) V.B.fit(true); else if (!V.B.userCam && !sel) V.B.follow = Math.max(V.B.follow || 0, 200);   /* la sesión crece: la cámara acompaña, salvo que hayas movido tú el zoom */ if (sel && V.B.has(sel) && V.B.sel < 0) V.B.select(sel, { fly: false }); info(); }
const later = () => { if (!V.rebuildT) V.rebuildT = setTimeout(() => rebuild(false), 240); };
function info() { const i = V.root && $('#mmRedInfo', V.root); if (!i) return; const n = [...V.ideas.values()].filter(shown).length; i.style.display = ''; i.textContent = V.conv ? `${n} idea${n === 1 ? '' : 's'} en esta sesión${V.tools.size ? ' · ' + V.tools.size + ' herramienta' + (V.tools.size === 1 ? '' : 's') : ''}${R().fondo !== false && V.base ? ' · sobre tu cerebro de siempre' : ''}` : ''; }

/* ───────── cada latido ───────── */
export function onPulse(b) {
  if (!V.on || !V.B || !b) return;
  if (b.c && b.c !== V.conv) { /* otra conversación o tarea se ha puesto en marcha: se la sigue (si no has fijado una) */ const known = V.list.find((x) => x.id === b.c); if (known) known.running = !!b.run; else if (b.c) V.list.unshift({ id: b.c, title: b.title || '', task: b.task ? { name: b.task } : null, running: !!b.run, lastAt: b.t });
    if (V.follow && (b.k === 'user' || (b.run && !V.run))) { const my = ++V.req; app.api('live&conv=' + encodeURIComponent(b.c)).then((s) => { if (my === V.req && V.on && s.ok) adopt(s); }); } else chips(); return; }
  if (!V.conv && b.c) { V.conv = b.c; V.title = b.title || ''; V.task = b.task || ''; }
  if (b.k === 'phase') { V.run = true; V.phase = b.phase || V.phase; if (b.model) V.model = b.model; status(); return; }
  if (b.k === 'guide_ok') { const g = V.beats.find((x) => x.gid === b.gid); if (g) { g.how = 'ok'; tick(g, true); } return; }
  V.beats.push(b); if (V.beats.length > 400) V.beats.splice(0, V.beats.length - 400);
  if (b.k === 'user') { V.run = true; V.since = b.t; V.phase = 'thinking'; if (!V.title) V.title = short(b.x || '', 70); } else if (b.k === 'done') { V.run = false; V.phase = ''; } else if (b.run != null && b.k !== 'guide') V.run = !!b.run;
  app.liveRun = V.run || V.list.some((x) => x.running && x.id !== V.conv);
  let fresh = false; const lit = [];
  for (const i of b.ideas || []) { const r = V.ideas.get(i.id); const was = r ? shown(r) : false; const rec = r || { id: i.id, label: i.label, total: 0, known: i.known, t: i.t, df: 0 }; rec.total = i.total; rec.known = rec.known || i.known; rec.label = i.label; V.ideas.set(i.id, rec); if (shown(rec)) { lit.push(i.id); if (!was || !V.B.has(i.id)) fresh = true; } }
  if ((b.k === 'user' || b.k === 'say') && lit.length > 1) for (let p = 0; p < Math.min(lit.length, 6); p++) for (let q = p + 1; q < Math.min(lit.length, 6); q++) { const a = lit[p] < lit[q] ? lit[p] : lit[q], c = lit[p] < lit[q] ? lit[q] : lit[p]; const k = a + '\u0001' + c; if (!V.edges.has(k)) fresh = true; V.edges.set(k, (V.edges.get(k) || 0) + 1); }
  if (b.k === 'tool') { const had = V.tools.has(b.tool); V.tools.set(b.tool, (V.tools.get(b.tool) || 0) + 1); linkTool(b.tool, lastIdeas(null)); if (!had) fresh = true; }
  const fire = () => { if (!V.B) return; const col = b.k === 'user' || b.k === 'guide' ? V.B.accent : b.k === 'recall' ? '#a070f0' : b.k === 'think' ? V.B.muted : null; let mx = 3; for (const r of V.ideas.values()) if (shown(r) && r.total > mx) mx = r.total;
    for (const id of lit) { const r = V.ideas.get(id); if (V.B.has(id)) { const i = V.B.indexOf(id); if (V.B.nodes[i].dim) { later(); } else if (mx > V.B.vmax) V.B.setWeights({ [id]: r.total }, mx); else V.B.setWeight(id, r.total); V.B.fire(id, { strength: b.k === 'user' ? 1 : b.k === 'think' ? 0.4 : 0.7, color: col }); } }
    for (let q = 0; q + 1 < Math.min(4, lit.length); q++) V.B.spark(lit[q], lit[q + 1]);
    if (b.k === 'tool') { V.B.fire('tool:' + b.tool, { strength: 0.9 }); const l = lastIdeas(null); if (l[0]) V.B.spark(l[0], 'tool:' + b.tool); } };
  if (fresh) { rebuild(false); fire(); } else fire();
  tick(b); status(); liveBar(); info();
}

/* ───────── el panel: estado, pulso y notas ───────── */
function paintSide() {
  const s = side(); if (!s) return; s.classList.add('living');
  s.innerHTML = `<div class="mm-live"><div class="mm-now" id="mmNow"></div><div class="mm-convs" id="mmConvs"></div>
    <div class="mm-ticks" id="mmTicks"></div>
    <div class="mm-guide" id="mmGuide"></div></div>`;
  chips(); status(); ticks(); guideBox($('#mmGuide', s));
}
function status() {
  const paintInto = (n) => { if (!n) return; const el2 = V.run ? Math.max(0, Math.round((Date.now() - (V.since || Date.now())) / 1000)) : 0; const what = !V.conv ? 'En reposo' : V.run ? (V.phase === 'tool' ? 'Usando una herramienta…' : V.phase === 'writing' ? 'Escribiendo…' : 'Pensando…') : 'En reposo';
    const last = V.beats.length ? V.beats[V.beats.length - 1].t : 0;
    n.innerHTML = `<i class="mm-dotlive ${V.run ? 'run' : ''}"></i><div class="grow"><b>${what}</b><div class="xs muted ell">${V.run ? `${el2 >= 60 ? Math.floor(el2 / 60) + ' min ' : ''}${el2 % 60} s${V.model ? ' · ' + esc(V.model) : ''}` : V.conv ? (last ? 'último movimiento ' + ago(last) : 'sin actividad') : 'esperando a que tu agente se ponga a trabajar'}</div></div>`; };
  paintInto(V.root && $('#mmNow', V.root)); if (V.sheet) paintInto($('#mmNow', V.sheet)); liveBar(true);
}
function chips() {
  const paintInto = (n) => { if (!n) return; const l = V.list.slice(0, 6);
    n.innerHTML = (l.length > 1 || !V.follow ? `<button class="mm-fchip ${V.follow ? 'on' : ''}" data-auto data-tip="Seguir siempre lo último que se mueva">${icon('radio')}Auto</button>` : '') + l.map((c) => `<button class="mm-fchip ${c.id === V.conv ? 'on' : ''}" data-c="${esc(c.id)}"><i class="mm-dotlive ${c.running ? 'run' : ''}"></i>${icon(c.task ? 'calendar-clock' : 'message-square')}<span class="ell" style="max-width:150px">${esc(short(c.task ? c.task.name : c.title || 'Conversación', 34))}</span></button>`).join('') +
      `<span class="grow"></span><button class="mm-fchip ${R().fondo !== false ? 'on' : ''}" data-fondo data-tip="Dibujar la sesión sobre tu cerebro de siempre, o sola">${icon('layers')}Fondo</button>`;
    $$('[data-c]', n).forEach((b) => (b.onclick = () => { V.follow = false; const my = ++V.req; app.api('live&conv=' + encodeURIComponent(b.dataset.c)).then((s) => { if (my === V.req && V.on && s.ok) adopt(s); }); }));
    const au = $('[data-auto]', n); if (au) au.onclick = () => { V.follow = true; chips(); const my = ++V.req; app.api('live').then((s) => { if (my === V.req && V.on && s.ok) adopt(s); }); };
    $('[data-fondo]', n).onclick = () => { R().fondo = R().fondo === false; saveRed(); chips(); rebuild(true); }; };
  paintInto(V.root && $('#mmConvs', V.root)); if (V.sheet) paintInto($('#mmConvs', V.sheet));
}
const boxes = () => [V.root && $('#mmTicks', V.root), V.sheet && $('#mmTicks', V.sheet)].filter(Boolean);
function rowHTML(b) {
  const ideas = (b.ideas || []).filter((i) => i.known || i.total >= 2).slice(0, 5); const chipsH = ideas.length ? `<div class="ch">${ideas.map((i) => `<span>${esc(i.label)}</span>`).join('')}</div>` : '';
  if (b.k === 'user') return `<div class="tk user" data-s="${b.s}"><div class="who">${icon(b.auto ? 'calendar-clock' : 'user')}${b.auto ? 'Tarea' : 'Tú'}</div><div class="tx">${esc(short(b.x || '', 420))}</div>${chipsH}</div>`;
  if (b.k === 'say') return `<div class="tk say" data-s="${b.s}"><div class="who">${icon('bot')}Agente</div><div class="tx">${esc(b.x || '')}</div>${chipsH}</div>`;
  if (b.k === 'think') return `<div class="tk think" data-s="${b.s}"><div class="who">${icon('brain')}Pensando</div><div class="tx">${esc(b.x || '')}</div></div>`;
  if (b.k === 'tool') return `<div class="tk tool" data-s="${b.s}" data-tid="${esc(b.id || '')}"><div class="who">${icon('wrench')}<b>${esc(b.tool)}</b><span class="st"><span class="sk-spin" style="width:11px;height:11px;border-width:2px"></span></span></div>${b.x ? `<div class="tx mono">${esc(short(b.x, 160))}</div>` : ''}</div>`;
  if (b.k === 'recall') return `<div class="tk recall" data-s="${b.s}"><div class="who">${icon('sparkles')}Le han venido ${b.n} recuerdo${b.n === 1 ? '' : 's'}</div>${(b.items || []).map((m) => `<div class="tx sm">• ${esc(m.text)}</div>`).join('')}</div>`;
  if (b.k === 'guide') return `<div class="tk guide" data-s="${b.s}" data-gid="${esc(b.gid || '')}"><div class="who">${icon('compass')}Tu nota · ${esc((KINDS.find((k) => k[0] === b.kind) || KINDS[0])[1])}<span class="st">${esc(HOW[b.how] || '')}</span></div><div class="tx">${esc(b.x || '')}</div></div>`;
  if (b.k === 'note') return `<div class="tk sys" data-s="${b.s}"><div class="tx sm">${esc(b.x || '')}</div></div>`;
  if (b.k === 'error') return `<div class="tk err" data-s="${b.s}"><div class="who">${icon('triangle-alert')}Fallo del proveedor</div><div class="tx sm">${esc(b.x || '')}</div></div>`;
  if (b.k === 'done') return `<div class="tk end" data-s="${b.s}">${b.stopped ? 'turno pausado' : b.ok ? 'fin del turno' : 'el turno terminó con error'}</div>`;
  if (b.k === 'agent') return `<div class="tk agent" data-s="${b.s || 0}"><div class="who">${icon('bot')}El agente mueve tu cerebro</div><div class="tx">${esc(b.x || '')}</div></div>`;
  return '';
}
function ticks() { for (const box of boxes()) { if (V.blocked) { box.innerHTML = `<div class="mm-empty" style="background:transparent" id="mmLiveBlocked">${icon(V.blocked === 'restart' ? 'rotate-cw' : 'triangle-alert')}<h3>${V.blocked === 'restart' ? 'Falta reiniciar Bytgon' : 'El directo no responde'}</h3><p class="small">${V.blocked === 'restart' ? 'El directo del agente llega con esta actualización y se activa al reiniciar el servicio una vez (<span class="mono">sudo systemctl restart bytgon</span>). Hasta entonces el agente en marcha no emite su pulso.' : 'No se pudo leer el estado del agente. Vuelve a entrar en unos segundos.'}</p></div>`; continue; } if (!V.beats.length) { box.innerHTML = `<div class="mm-empty" style="background:transparent">${icon('activity')}<h3>El pulso del agente</h3><p class="small">Aquí verás, al momento, lo que tu agente piensa, dice y hace en la conversación abierta o en cualquier tarea en segundo plano. Escríbele en el chat y este cerebro se enciende.</p></div>`; continue; } box.innerHTML = ''; for (const b of V.beats.slice(-140)) append(box, b, false); box.scrollTop = box.scrollHeight; } }
function append(box, b, live) {
  const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 80; const empty = $('.mm-empty', box); if (empty) empty.remove();
  if (b.k === 'result') { const rows = $$('.tk.tool', box); const row = rows.reverse().find((r) => (b.id && r.dataset.tid === b.id) || (!r.dataset.done && $('b', r) && $('b', r).textContent === b.tool)); if (row) { row.dataset.done = '1'; row.classList.add(b.ok ? 'ok' : 'bad'); $('.st', row).innerHTML = `${icon(b.ok ? 'check' : 'x')}${b.ms ? '<small>' + (b.ms >= 1000 ? (b.ms / 1000).toFixed(1).replace('.', ',') + ' s' : b.ms + ' ms') + '</small>' : ''}`; if (b.x && b.x !== 'hecho') row.insertAdjacentHTML('beforeend', `<div class="tx sm">${esc(short(b.x, 170))}</div>`); } if (stick) box.scrollTop = box.scrollHeight; return; }
  const last = box.lastElementChild; /* el agente habla a trozos: las frases seguidas se juntan en un mismo bocadillo */
  if ((b.k === 'say' || b.k === 'think') && last && last.classList.contains(b.k)) { const tx = $('.tx', last); tx.textContent = (tx.textContent + ' ' + (b.x || '')).slice(-2400); last.dataset.s = b.s; const ch = $('.ch', last); const ideas = (b.ideas || []).filter((i) => i.known || i.total >= 2).slice(0, 4); if (ideas.length) { const have = ch ? new Set($$('span', ch).map((s) => s.textContent)) : new Set(); const html = ideas.filter((i) => !have.has(i.label)).map((i) => `<span>${esc(i.label)}</span>`).join(''); if (ch) { if ($$('span', ch).length < 9) ch.insertAdjacentHTML('beforeend', html); } else if (html) last.insertAdjacentHTML('beforeend', `<div class="ch">${html}</div>`); } }
  else { const h = rowHTML(b); if (!h) return; box.insertAdjacentHTML('beforeend', h); const row = box.lastElementChild; if (live) row.classList.add('new'); row.onclick = () => { const bb = V.beats.find((x) => String(x.s) === row.dataset.s) || b; const ids = (bb.ideas || []).map((i) => i.id).filter((id) => V.B && V.B.has(id)); if (ids.length && V.B) { V.B.select(null, { fly: false }); V.B.highlight(ids); setTimeout(() => { if (V.B && V.B.hi) V.B.highlight(null); }, 4200); } }; while (box.children.length > 220) box.firstElementChild.remove(); }
  if (stick) box.scrollTop = box.scrollHeight;
}
function tick(b, update = false) { if (update) { for (const box of boxes()) { const row = $(`.tk.guide[data-gid="${b.gid}"]`, box); if (row) $('.st', row).textContent = HOW[b.how] || ''; } return; } for (const box of boxes()) append(box, b, true); }
function guideBox(n) {
  if (!n) return;
  n.innerHTML = `<div class="kinds">${KINDS.map(([k, l, ic, d]) => `<button class="mm-fchip ${V.kind === k ? 'on' : ''}" data-k="${k}" data-tip="${esc(d)}">${icon(ic)}${l}</button>`).join('')}</div>
    <div class="in"><textarea rows="2" placeholder="Déjale una nota sin interrumpirle…" aria-label="Nota para el agente"></textarea><button class="sk-btn primary" data-send aria-label="Enviar la nota">${icon('send')}</button></div>
    <div class="sk-hint">Le llega mientras trabaja, entre un paso y el siguiente. «Idea» y «Recuerda» se guardan además en tu memoria.</div>`;
  const ta = $('textarea', n); const send = async () => { const text = ta.value.trim(); if (!text) return ta.focus(); ta.disabled = true; const r = await app.api('guide', { conv: V.conv || '', text, kind: V.kind }); ta.disabled = false; if (!r.ok) { toast(r.restart || app.oldServer ? RESTART : (r.error || 'No se pudo enviar'), { kind: r.restart || app.oldServer ? 'warn' : 'bad', ms: 7000 }); return; } ta.value = ''; ta.focus(); toast(r.how === 'flight' ? 'Entregada en vuelo: la tiene ya' : r.how === 'next_step' ? 'La verá en su siguiente paso' : 'El agente está en reposo: la verá en su próximo mensaje' + ((r.saved || []).length ? ' · guardada en Recuerdos' : ''), { kind: 'ok', ms: 4200 }); };
  $('[data-send]', n).onclick = send; ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  $$('[data-k]', n).forEach((b) => (b.onclick = () => { V.kind = b.dataset.k; $$('[data-k]', n).forEach((x) => x.classList.toggle('on', x === b)); ta.focus(); }));
}
/* teléfono: una barra sobre el cerebro con lo último y dos botones */
function liveBar(onlyText = false) {
  const lb = V.root && $('#mmLiveBar', V.root); if (!lb) return; if (!V.on || !mobile()) { lb.classList.add('hidden'); return; } lb.classList.remove('hidden'); const last = [...V.beats].reverse().find((b) => b.x && (b.k === 'say' || b.k === 'user' || b.k === 'tool' || b.k === 'think'));
  if (onlyText && $('.tx', lb)) { $('.tx', lb).textContent = last ? (last.k === 'tool' ? last.tool + ' · ' : '') + short(last.x, 90) : V.run ? 'Pensando…' : 'En reposo'; $('.mm-dotlive', lb).classList.toggle('run', V.run); return; }
  lb.innerHTML = `<i class="mm-dotlive ${V.run ? 'run' : ''}"></i><div class="tx ell">${esc(last ? (last.k === 'tool' ? last.tool + ' · ' : '') + short(last.x, 90) : V.run ? 'Pensando…' : 'En reposo')}</div><button class="sk-btn sm" data-p>${icon('activity')}Pulso</button><button class="sk-btn sm primary" data-n aria-label="Dejar una nota">${icon('compass')}</button>`;
  $('[data-p]', lb).onclick = () => sheet(false); $('[data-n]', lb).onclick = () => sheet(true);
}
function sheet(focusNote) {
  const body = el(`<div class="mm-live in-sheet"><div class="mm-now" id="mmNow"></div><div class="mm-convs" id="mmConvs"></div><div class="mm-ticks" id="mmTicks"></div><div class="mm-guide" id="mmGuide"></div></div>`);
  dialog({ title: 'En vivo', body, width: 560, sheet: true, buttons: [{ label: 'Cerrar', value: null }], onOpen() { V.sheet = body; chips(); status(); ticks(); guideBox($('#mmGuide', body)); if (focusNote) setTimeout(() => { const t = $('textarea', body); if (t) t.focus(); }, 200); } }).then(() => { V.sheet = null; });
}

/* ───────── tocar una idea mientras el agente trabaja ───────── */
export function pick(id) {
  if (!V.B) return; if (!id) { V.sel = ''; V.B.select(null); const c = V.root && $('#mmLiveSel', V.root); if (c) c.remove(); return; }
  V.sel = id; V.B.select(id); if (id.startsWith('tool:')) { const name = id.slice(5); card(`<h4>${icon('wrench')}${esc(name)}</h4><div class="small muted">Herramienta usada ${V.tools.get(name) || 0} ${V.tools.get(name) === 1 ? 'vez' : 'veces'} en esta sesión.</div>`, []); return; }
  const r = V.ideas.get(id); const i = V.B.indexOf(id); const label = r ? r.label : (i >= 0 ? V.B.nodes[i].label : id);
  card(`<h4>${esc(label)}</h4><div class="small muted">${r ? `Dicha ${nfmt(Math.round(r.total))} ${Math.round(r.total) === 1 ? 'vez' : 'veces'} en esta sesión${r.u || r.a ? ` · tú ${r.u || 0}, el agente ${r.a || 0}` : ''}${r.known ? '' : ' · idea nueva'}` : 'De tu cerebro de siempre: aún no ha salido en esta sesión.'}</div>`,
    [['Céntrate en esto', 'enfasis', `Céntrate sobre todo en «${label}».`], ['Explícame esto', 'guia', `Cuando puedas, explícame mejor lo de «${label}».`], ['Déjalo fuera', 'guia', `Deja fuera «${label}»: no sigas por ahí.`]], label, id);
}
function card(html, quick, label = '', id = '') {
  const acts = quick.map(([l], q) => `<button class="sk-btn xs" data-q="${q}">${esc(l)}</button>`).join('') + (id ? `<button class="sk-btn xs ghost" data-x>${icon('waypoints')}Ver en mi cerebro</button>` : '');
  const wire = (root, close) => { $$('[data-q]', root).forEach((b) => (b.onclick = async () => { const [, kind, text] = quick[Number(b.dataset.q)]; const r = await app.api('guide', { conv: V.conv || '', text: (window.BytgonI18n ? window.BytgonI18n.t(text) : text), kind }); if (r.ok) toast(r.how === 'flight' ? 'Se lo he dicho: lo tiene ya' : r.how === 'next_step' ? 'Se lo he dicho: lo verá en su siguiente paso' : 'Lo verá en su próximo mensaje', { kind: 'ok' }); else toast(r.error || 'No se pudo', { kind: 'bad' }); close && close(); })); const x = $('[data-x]', root); if (x) x.onclick = () => { close && close(); V.api.goExplore(id); }; };
  if (mobile()) { const body = el(`<div class="mm-livesel">${html}<div class="row wrap" style="gap:6px;margin-top:10px">${acts}</div></div>`); dialog({ title: label || 'Idea', body, width: 460, buttons: [{ label: 'Cerrar', value: null }], onOpen(api) { wire(body, () => api.close(null)); } }); return; }
  const s = side(); if (!s) return; let c = $('#mmLiveSel', s); if (!c) { c = el('<div class="mm-livesel" id="mmLiveSel"></div>'); const tk = $('#mmTicks', s); tk.parentElement.insertBefore(c, tk); }
  c.innerHTML = `<button class="sk-ib sm x" aria-label="Cerrar">${icon('x')}</button>${html}<div class="row wrap" style="gap:5px;margin-top:8px">${acts}</div>`; $('.x', c).onclick = () => pick(null); wire(c, null);
}
export function nodeMenu(id, x, y) { const i = V.B ? V.B.indexOf(id) : -1; if (i < 0 || id.startsWith('tool:')) return; const label = V.B.nodes[i].label; const say = async (kind, text) => { const r = await app.api('guide', { conv: V.conv || '', text: (window.BytgonI18n ? window.BytgonI18n.t(text) : text), kind }); toast(r.ok ? 'Nota enviada al agente' : (r.error || 'No se pudo'), { kind: r.ok ? 'ok' : 'bad' }); };
  menu([{ title: label }, { label: 'Dile: céntrate en esto', icon: 'circle-alert', run: () => say('enfasis', `Céntrate sobre todo en «${label}».`) }, { label: 'Dile: explícame esto', icon: 'message-circle-question', run: () => say('guia', `Cuando puedas, explícame mejor lo de «${label}».`) }, { label: 'Dile: déjalo fuera', icon: 'ban', run: () => say('guia', `Deja fuera «${label}»: no sigas por ahí.`) }, { sep: true }, { label: 'Ver en mi cerebro', icon: 'waypoints', run: () => V.api.goExplore(id) }], { x, y }); }
/** el agente ha movido el Cerebro mientras se miraba el directo */
export function agentSays(cmd) { const text = cmd.op === 'focus' ? `Te enseña «${cmd.label || cmd.key}».` : cmd.op === 'path' ? `Te enseña el camino ${(cmd.labels || cmd.ideas || []).join(' → ')}.` : cmd.op === 'report' ? `Ha escrito el informe «${cmd.title || ''}».` : cmd.op === 'insights' ? 'Repasa lo que revela tu cerebro.' : ''; const b = { k: 'agent', s: 0, t: Date.now(), x: (text + ' ' + (cmd.note || '')).trim() }; if (!b.x) return; V.beats.push(b); tick(b); if (cmd.op === 'report') toast('El agente ha escrito un informe', { kind: 'info', ms: 9000, icon: 'file-text', action: { label: 'Abrir', run: () => { app.notes.path = cmd.path; app.go('notas'); } } }); }

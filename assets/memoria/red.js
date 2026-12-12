// assets/memoria/red.js — Bytgon Memoria 2 (v206 «Cerebro vivo») · LA RED: explorar tu cerebro de ideas.
// El dibujo y el movimiento son de cerebro.js; aquí están los datos y lo que se puede hacer con ellos:
//   · fuentes a la vista (por defecto solo mensajes enviados y recibidos) · periodo · cuántas ideas
//   · BUSCAR una idea mueve el cerebro hasta ella; si no estaba dibujada, se la trae con todo su vecindario
//   · ELEGIR una idea despliega TODO lo que va con ella (también lo que no cabía en el dibujo) en una constelación
//   · CAMINO entre dos ideas, con los mensajes que prueban cada salto · INFORME de una idea o de un camino (sin modelo)
//   · DESCUBRIMIENTOS: en alza, nuevas, puentes, uniones entre temas, dormidas…
//   · el AGENTE puede mover esta vista en tiempo real (brain_view) · modo EN VIVO (vivo.js)
import { $, $$, el, esc, icon, toast, undoToast, confirm, prompt, menu, dialog, debounce, narrow } from '/assets/studio-kit/kit.js?v=2550';
import { app, SOURCE, SRC_KEY, fdate, ago, hl, short, tag, nfmt, saveRed, RESTART } from './util.js?v=2550';
import * as SH from './sheets.js?v=2550';
import { Brain } from './cerebro.js?v=2550';
import * as VIVO from './vivo.js?v=2550';

const PERIODS = [[0, 'Siempre'], [7, '7 días'], [30, '30 días'], [90, '3 meses'], [365, '1 año']];
const X = { root: null, B: null, base: null, extra: { center: '', nodes: [], links: [] }, detail: null, pathMode: null, pathData: null, pathIdx: 0, insights: null, insKey: '', reqId: 0, expReq: 0, sug: { items: [], i: -1, req: 0 }, replay: null, banner: null };
const enc = encodeURIComponent; const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const old = (r) => !!((r && r.restart) || app.oldServer);   /* la página es nueva y el servidor aún no se ha reiniciado */
const fail = (r, m = 'No se pudo') => { if (old(r)) toast(RESTART, { kind: 'warn', ms: 8000, icon: 'rotate-cw' }); else toast((r && r.error) || m, { kind: 'bad', ms: 6000 }); return null; };
const defNodes = () => (narrow() ? 40 : 140);
const R = () => app.red;
function sources() { const s = app.data.settings; const def = (s.graph && s.graph.sources) || ['chat']; return (R().sources && R().sources.length ? R().sources : def).filter((x) => SOURCE[x]); }
function available(cls) { const s = app.data.settings.index || {}; return s[SRC_KEY[cls]] !== false && s[SRC_KEY[cls]] !== undefined ? !!s[SRC_KEY[cls]] : cls === 'chat' || cls === 'note' || cls === 'mem'; }
export function query(withNodes = true) { const r = R(); const src = sources(); const p = new URLSearchParams(); p.set('sources', src.join(',')); if (src.includes('chat') && r.roles && r.roles.length && r.roles.length < 2) p.set('roles', r.roles.join(',')); if (r.exts && r.exts.length) p.set('exts', r.exts.join(',')); if (r.period) p.set('since', String(Date.now() - r.period * 86400000)); if (withNodes) p.set('nodes', String(r.nodes || defNodes())); if (r.common === 'hide') p.set('common', 'hide'); if (r.generic) p.set('generic', '1'); return p.toString(); }
const engineOpts = () => ({ spread: R().spread || 1, text: R().text || 1, labels: R().labels || 'auto', motion: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'quieto' : (R().motion || 'vivo'), hulls: R().hulls !== false });
const nodeOf = (id) => { const i = X.B ? X.B.indexOf(id) : -1; return i >= 0 ? X.B.nodes[i] : null; };
export const brain = () => X.B;
export const baseGraph = () => X.base;

/* ───────── montaje ───────── */
export function mount(view) {
  unmount(); X.root = view; view.classList.add('fill');
  view.innerHTML = `<div class="mm-red"><div class="bar" id="mmRedBar"></div>
    <div class="mm-stage" id="mmStage"><canvas id="mmCanvas" aria-label="Cerebro de ideas" tabindex="0"></canvas>
      <div class="info" id="mmRedInfo"></div><div class="mm-agent hidden" id="mmAgent"></div><div class="mm-play hidden" id="mmPlay"></div>
      <div class="legend" id="mmLegend"></div>
      <div class="zoom"><button data-z="story" aria-label="Historia" data-tip="Reproducir la historia de tu cerebro">${icon('history')}</button><button data-z="in" aria-label="Acercar" data-tip="Acercar">${icon('plus')}</button><button data-z="out" aria-label="Alejar" data-tip="Alejar">${icon('minus')}</button><button data-z="fit" aria-label="Encajar" data-tip="Ver todo">${icon('maximize')}</button></div>
      <div class="mm-live-bar hidden" id="mmLiveBar"></div>
      <div class="msg hidden" id="mmRedMsg"></div></div>
    <aside class="mm-side" id="mmSide"></aside></div>`;
  X.B = new Brain($('#mmCanvas', view), { onPick: (id) => (R().view === 'vivo' ? VIVO.pick(id) : pick(id)), onBackground: () => (R().view === 'vivo' ? VIVO.pick(null) : clearSel()), onOpen: (id) => { const n = nodeOf(id); app.search.q = '"' + (n ? n.label : id) + '"'; app.search.res = null; app.go('buscar'); }, onMenu: (id, x, y) => nodeMenu(id, x, y), onHover: () => {} });
  X.B.pad = narrow() ? { t: 46, b: 96, l: 10, r: 10 } : { t: 38, b: 78, l: 22, r: 22 }; X.B.setOptions(engineOpts());
  try { window.__mmBrain = X.B; } catch {}   /* para los bancos y para diagnosticar desde la consola */
  X.base = null; X.extra = { center: '', nodes: [], links: [] }; X.detail = null; X.pathMode = null; X.pathData = null;
  bar(); wireStage(); VIVO.attach({ root: view, B: X.B, api: { goExplore, query, sources } });
  if (R().view === 'vivo') VIVO.enter(); else { side(null); load(); }
  if (app.pendingBrain) { const c = app.pendingBrain; app.pendingBrain = null; setTimeout(() => onBrain(c), 400); }
  else if (app.oldServer) banner({ kind: 'warn', icon: 'rotate-cw', html: '<b>Falta reiniciar Bytgon.</b> Mientras tanto ves tu cerebro con lo que ya está dibujado; buscar ideas de fuera, caminos, descubrimientos y el directo se activan al reiniciar.', actions: [{ label: 'Vale', run: () => banner(null) }] });
}
export function unmount() { stopReplay(); VIVO.detach(); if (X.B) { try { X.B.destroy(); } catch {} X.B = null; } if (X.root) X.root.classList.remove('fill'); closeSug(); X.root = null; }
export function refresh() { if (!X.root) return; if (R().view === 'vivo') VIVO.refresh(); else load(true); }

/* ───────── barra ───────── */
function bar() {
  const b = $('#mmRedBar', X.root); if (!b) return; const src = sources(); const r = R(); const cls = (app.data.index && app.data.index.index && app.data.index.index.classes) || {}; const live = r.view === 'vivo';
  const chip = (k) => `<button class="mm-fchip ${src.includes(k) ? 'on' : ''}" data-src="${k}" data-tip="${esc(SOURCE[k].d)}">${icon(SOURCE[k].ic)}${SOURCE[k].l}${cls[k] && cls[k].docs && available(k) ? ` <span class="c">${nfmt(cls[k].docs)}</span>` : ''}</button>`;
  b.innerHTML = `<div class="mm-seg mm-modes" id="mmModes"><button data-mode="explorar" class="${live ? '' : 'on'}">${icon('waypoints')}<span>Explorar</span></button><button data-mode="vivo" class="${live ? 'on' : ''}"><i class="mm-dotlive ${app.liveRun ? 'run' : ''}" id="mmLiveDot"></i><span>En vivo</span></button></div>` +
    (live ? `<span class="grow"></span><button class="mm-fchip" data-more>${icon('sliders-horizontal')}Ver</button>` :
      `<div class="chips">` + ['chat', 'note', 'mem', 'doc', 'code', 'tool'].map(chip).join('') +
      (src.includes('chat') ? `<span class="sep"></span><button class="mm-fchip ${r.roles.includes('user') ? 'on' : ''}" data-role="user" data-tip="Lo que escribes tú">${icon('user')}Enviados</button><button class="mm-fchip ${r.roles.includes('assistant') ? 'on' : ''}" data-role="assistant" data-tip="Lo que responde el agente">${icon('bot')}Recibidos</button>` : '') +
      (src.includes('doc') ? `<span class="sep"></span>${['md', 'txt'].map((x) => `<button class="mm-fchip ${!r.exts.length || r.exts.includes(x) ? 'on' : ''}" data-ext="${x}">.${x}</button>`).join('')}` : '') +
      `<span class="sep"></span><button class="mm-fchip" data-period>${icon('calendar-days')}${esc((PERIODS.find((p) => p[0] === (r.period || 0)) || PERIODS[0])[1])}</button>
       <button class="mm-fchip" data-more>${icon('sliders-horizontal')}Ver</button></div>
       <div class="mm-search mm-find" id="mmFindBox" style="max-width:270px;flex:1 1 170px"><input id="mmRedFind" type="search" placeholder="Buscar una idea en tu cerebro…" autocomplete="off" aria-label="Buscar una idea en el cerebro" enterkeyhint="search">${icon('search')}<div class="mm-drop hidden" id="mmSug"></div></div>`);
  $$('[data-mode]', b).forEach((x) => (x.onclick = () => setMode(x.dataset.mode)));
  $('[data-more]', b).onclick = (e) => tune(e.currentTarget);
  if (live) return;
  $$('[data-src]', b).forEach((x) => (x.onclick = () => toggleSource(x.dataset.src)));
  $$('[data-role]', b).forEach((x) => (x.onclick = () => { const k = x.dataset.role; let rs = R().roles.slice(); if (rs.includes(k)) rs = rs.filter((y) => y !== k); else rs.push(k); if (!rs.length) rs = [k === 'user' ? 'assistant' : 'user']; R().roles = rs; saveRed(); bar(); load(); }));
  $$('[data-ext]', b).forEach((x) => (x.onclick = () => { const k = x.dataset.ext; let e = R().exts.length ? R().exts.slice() : ['md', 'txt']; if (e.includes(k)) e = e.filter((y) => y !== k); else e.push(k); if (!e.length || e.length === 2) e = []; R().exts = e; saveRed(); bar(); load(); }));
  $('[data-period]', b).onclick = (e) => menu(PERIODS.map(([d, l]) => ({ label: l, checked: (R().period || 0) === d, run: () => { R().period = d; saveRed(); bar(); load(); } })), { anchor: e.currentTarget });
  wireFind();
}
export function setMode(m) { if ((R().view || 'explorar') === m) return; stopReplay(); R().view = m; saveRed(); X.pathMode = null; X.pathData = null; banner(null); bar(); if (m === 'vivo') { clearExtra(); VIVO.enter(); } else { VIVO.leave(); X.base = null; side(null); load(); } }
function goExplore(id) { setMode('explorar'); const go = () => { if (!X.root) return; if (X.base) goIdea(id); else setTimeout(go, 150); }; if (id) setTimeout(go, 200); }
async function toggleSource(k) {
  let src = sources().slice();
  if (src.includes(k)) { src = src.filter((x) => x !== k); if (!src.length) return toast('Deja al menos una fuente', { kind: 'warn' }); }
  else {
    if (!available(k)) { const ok = await confirm({ title: 'Activar «' + SOURCE[k].l + '»', text: SOURCE[k].d + '.', detail: k === 'tool' ? 'Se leerá lo que el agente ejecutó en tus conversaciones (órdenes y resultados resumidos). Tarda unos segundos la primera vez y ocupa algo más de memoria. Puedes apagarlo cuando quieras en Ajustes.' : 'Se indexará en segundo plano, sin frenar nada. Puedes apagarlo cuando quieras en Ajustes.', ok: 'Activar' }); if (!ok) return;
      toast('Indexando ' + SOURCE[k].l.toLowerCase() + '…', { kind: 'info' }); const r = await app.api('settings', { patch: { index: { [SRC_KEY[k]]: true } } }); if (!r.ok) return fail(r); app.data.settings = r.settings; await app.api('sync', {}); await app.reloadState(); }
    src.push(k);
  }
  R().sources = src; saveRed(); bar(); load();
}
/* ajustes de la vista: separación, nombres, movimiento… (se aplican al instante) */
function tune() {
  const r = R(); const live = r.view === 'vivo'; const seg = (key, opts, cur) => `<div class="mm-seg" data-seg="${key}">${opts.map(([v, l]) => `<button data-val="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const body = el(`<div class="mm-tune">
    <div class="f"><label>Separación <span class="num" data-o="spread">${Math.round((r.spread || 1) * 100)} %</span></label><input class="sk-range" type="range" min="60" max="220" step="5" value="${Math.round((r.spread || 1) * 100)}" data-r="spread"><div class="sk-hint">Más separación = más aire entre ideas y nombres. También puedes arrastrar cualquier idea: se queda donde la sueltes.</div></div>
    <div class="f"><label>Tamaño de los nombres <span class="num" data-o="text">${Math.round((r.text || 1) * 100)} %</span></label><input class="sk-range" type="range" min="70" max="160" step="5" value="${Math.round((r.text || 1) * 100)}" data-r="text"></div>
    <div class="f"><label>Nombres</label>${seg('labels', [['all', 'Todos'], ['auto', 'Los que caben'], ['main', 'Principales']], r.labels || 'auto')}</div>
    <div class="f"><label>Movimiento</label>${seg('motion', [['vivo', 'Vivo'], ['calmado', 'Calmado'], ['quieto', 'Quieto']], r.motion || 'vivo')}</div>
    ${live ? '' : `<div class="f"><label>Cuántas ideas</label>${seg('nodes', [[60, '60'], [140, '140'], [250, '250'], [400, '400']], r.nodes || defNodes())}</div>`}
    <label class="sk-check"><input type="checkbox" data-c="hulls" ${r.hulls !== false ? 'checked' : ''}> <span>Colorear el fondo de cada tema</span></label>
    ${live ? '' : `<label class="sk-check"><input type="checkbox" data-c="common" ${r.common === 'hide' ? 'checked' : ''}> <span>Ocultar las que salen en casi todo</span></label>
    <label class="sk-check"><input type="checkbox" data-c="generic" ${r.generic ? 'checked' : ''}> <span>Incluir palabras corrientes (archivo, error…)</span></label>`}
    <div class="row wrap" style="gap:6px;margin-top:4px"><button class="sk-btn sm" data-a="relayout" data-tip="Volver a distribuir todo desde cero para esta pantalla">${icon('refresh-cw')}Recolocar</button><button class="sk-btn sm" data-a="unpin">${icon('pin-off')}<span>Soltar las que he movido (${X.B ? X.B.pinned() : 0})</span></button>${live ? '' : `<button class="sk-btn sm" data-a="list">${icon(r.mode === 'lista' ? 'waypoints' : 'list')}${r.mode === 'lista' ? 'Ver como red' : 'Ver como lista'}</button><button class="sk-btn sm" data-a="kw">${icon('tags')}Fijadas e ignoradas…</button>`}</div></div>`);
  let api = null; const apply = () => { saveRed(); if (X.B) X.B.setOptions(engineOpts()); };
  $$('[data-r]', body).forEach((inp) => (inp.oninput = () => { const k = inp.dataset.r; R()[k] = Number(inp.value) / 100; $(`[data-o="${k}"]`, body).textContent = inp.value + ' %'; apply(); }));
  $$('[data-seg]', body).forEach((sg) => $$('button', sg).forEach((bt) => (bt.onclick = () => { const k = sg.dataset.seg; $$('button', sg).forEach((y) => y.classList.toggle('on', y === bt)); if (k === 'nodes') { R().nodes = Number(bt.dataset.val); saveRed(); load(); } else { R()[k] = bt.dataset.val; apply(); } })));
  $$('[data-c]', body).forEach((cb) => (cb.onchange = () => { const k = cb.dataset.c; if (k === 'hulls') { R().hulls = cb.checked; apply(); } else if (k === 'common') { R().common = cb.checked ? 'hide' : 'show'; saveRed(); load(); } else { R().generic = cb.checked; saveRed(); load(); } }));
  $$('[data-a]', body).forEach((bt) => (bt.onclick = () => { const a = bt.dataset.a; if (a === 'relayout') { if (X.B) { if (R().view !== 'vivo') clearSel(true); X.B.relayout(); const u = $('[data-a="unpin"] span', body); if (u) u.textContent = 'Soltar las que he movido (0)'; } } else if (a === 'unpin') { if (X.B) X.B.unpinAll(); $('span', bt).textContent = 'Soltar las que he movido (0)'; } else if (a === 'list') { R().mode = R().mode === 'lista' ? 'red' : 'lista'; saveRed(); if (api) api.close(null); listMode(R().mode === 'lista'); } else if (a === 'kw') { if (api) api.close(null); kwManager(); } }));
  dialog({ title: 'Cómo se ve tu cerebro', body, width: 430, cls: 'mm-tunedlg', buttons: [{ label: (window.BytgonI18n && window.BytgonI18n.lang === 'en' ? 'Done' : 'Hecho'), value: null, primary: true }], onOpen(a) { api = a; } });
}

/* ───────── datos ───────── */
function compose() {
  const g = X.base; if (!g) return { nodes: [], edges: [], clusters: [] };
  const nodes = g.nodes.map((n) => ({ ...n })); const idx = new Map(nodes.map((n, i) => [n.id, i])); const edges = g.edges.map((e) => [e[0], e[1], e[2]]); const seen = new Set(g.edges.map((e) => (e[0] < e[1] ? e[0] + '|' + e[1] : e[1] + '|' + e[0])));
  for (const n of X.extra.nodes) { if (idx.has(n.id)) continue; idx.set(n.id, nodes.length); nodes.push({ ...n, ghost: true }); }
  for (const [a, b, w, soft] of X.extra.links) { const i = idx.get(a), j = idx.get(b); if (i === undefined || j === undefined || i === j) continue; const k = i < j ? i + '|' + j : j + '|' + i; if (seen.has(k)) continue; seen.add(k); edges.push([i, j, w, 0, soft ? 1 : 0]); }
  return { nodes, edges, clusters: g.clusters };
}
function clearExtra() { X.extra = { center: '', nodes: [], links: [] }; X.expReq++; }
async function load(silent = false) {
  if (!X.root || R().view === 'vivo') return; const q = query(); const my = ++X.reqId; if (!silent) msg(X.base ? '' : 'loading');
  const r = await app.api('graph&' + q); if (my !== X.reqId || !X.root || R().view === 'vivo') return;
  if (!r.ok) return msg('error', r.error);
  const first = !X.base; X.base = r; if (!r.nodes.length) { X.B.setData({ nodes: [], edges: [], clusters: [] }); legend(); info(); return msg(r.docs ? 'none' : 'empty'); }
  msg(''); const selId = X.B.sel >= 0 ? X.B.nodes[X.B.sel].id : null; if (selId && !r.nodes.some((n) => n.id === selId) && !X.extra.nodes.some((n) => n.id === selId)) clearExtra();
  X.B.setData(compose(), { reheat: first ? 1 : 0.5 }); if (!first && !silent) X.B.fit(true);
  legend(); info(); if (!X.detail && !X.pathData) side(null);
  if (R().mode === 'lista') listMode(true);
}
function msg(kind, text = '') {
  const m = $('#mmRedMsg', X.root); if (!m) return; if (!kind) { m.classList.add('hidden'); return; } m.classList.remove('hidden'); const prog = (app.data.index || {}).progress;
  m.innerHTML = kind === 'loading' ? `<div class="box"><div class="sk-spin"></div><div style="margin-top:8px">${prog ? 'Leyendo tus conversaciones… ' + (prog.total ? Math.round(prog.done / prog.total * 100) + ' %' : '') : 'Despertando tu cerebro…'}</div></div>`
    : kind === 'empty' ? `<div class="box">${icon('waypoints')}<h3 style="margin:6px 0;color:var(--ink)">Aún no hay nada que dibujar</h3><p class="small">La red se forma sola con lo que hables con tu agente. Aquí verás las ideas que más se repiten y cómo se relacionan.</p></div>`
    : kind === 'none' ? `<div class="box">${icon('filter')}<h3 style="margin:6px 0;color:var(--ink)">Sin ideas con estos filtros</h3><p class="small">Prueba otro periodo u otra fuente.</p></div>`
    : `<div class="box">${icon('triangle-alert')}<h3 style="margin:6px 0;color:var(--ink)">No se pudo cargar la red</h3><p class="small">${esc(text)}</p><button class="sk-btn sm" id="mmRedRetry">${icon('refresh-cw')}Reintentar</button></div>`;
  const rt = $('#mmRedRetry', m); if (rt) rt.onclick = () => load();
}
function info() { const i = $('#mmRedInfo', X.root); if (!i || !X.base) return; const d = X.base; const bs = d.by_source || {}; const parts = []; if (bs['chat:user']) parts.push(nfmt(bs['chat:user']) + ' enviados'); if (bs['chat:assistant']) parts.push(nfmt(bs['chat:assistant']) + ' recibidos'); for (const k of ['note', 'mem', 'doc', 'code', 'tool']) if (bs[k]) parts.push(nfmt(bs[k]) + ' ' + SOURCE[k].l.toLowerCase()); i.textContent = d.nodes.length ? `${d.nodes.length} ideas de ${nfmt(d.candidates)} · ${parts.join(' · ')}${d.generic_hidden ? ' · ' + d.generic_hidden + ' palabras corrientes ocultas' : ''}` : ''; }
function legend() {
  const l = $('#mmLegend', X.root); if (!l || !X.base || !X.B) return; const p = X.B.pal; const cur = X.B.cluster;
  l.innerHTML = (X.base.clusters || []).slice(0, 9).map((c) => `<button data-c="${c.id}" class="${cur >= 0 && cur !== c.id ? 'off' : ''}" data-tip="${esc(c.top.join(', '))} · ${c.size} ideas"><i style="background:${p[c.id % p.length]}"></i>${esc(c.label)}</button>`).join('');
  $$('[data-c]', l).forEach((b) => (b.onclick = () => { const c = Number(b.dataset.c); const on = X.B.cluster === c; clearSel(true); X.B.setCluster(on ? -1 : c); if (!on) { const ids = []; X.B.nodes.forEach((n, i) => { if (n.c === c) ids.push(i); }); X.B.fit(true, ids, { maxK: 1.3, pad: 30 }); } else X.B.fit(true); legend(); }));
}
function wireStage() {
  $$('[data-z]', X.root).forEach((b) => (b.onclick = () => { const z = b.dataset.z; if (z === 'fit') { if (X.B.focus) X.B.focusFit(); else X.B.fit(true); } else if (z === 'story') toggleReplay(); else X.B.zoomAt(X.B.w / 2, X.B.h / 2, z === 'in' ? 1.35 : 0.74); }));
  $('#mmCanvas', X.root).addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (X.pathMode) { X.pathMode = null; banner(null); } else if (R().view === 'vivo') VIVO.pick(null); else clearSel(); } else if (e.key === '+' || e.key === '=') X.B.zoomAt(X.B.w / 2, X.B.h / 2, 1.25); else if (e.key === '-') X.B.zoomAt(X.B.w / 2, X.B.h / 2, 0.8); else if (e.key === 'f' || e.key === '0') X.B.fit(true); });
}

/* ───────── buscar una idea: el cerebro va hasta ella (y si no estaba, se la trae) ───────── */
function wireFind() {
  const f = $('#mmRedFind', X.root); if (!f) return; const box = $('#mmSug', X.root);
  const paint = () => { const s = X.sug; if (!s.items.length || document.activeElement !== f) { box.classList.add('hidden'); return; } box.classList.remove('hidden'); box.innerHTML = s.items.map((it, i) => `<button data-i="${i}" class="${i === s.i ? 'on' : ''}">${icon(it.here ? 'circle-dot' : 'circle-dashed')}<span class="grow ell">${esc(it.label)}</span><small>${it.here ? '' : 'traer · '}${nfmt(it.df || 0)}</small></button>`).join(''); $$('[data-i]', box).forEach((b) => (b.onmousedown = (e) => { e.preventDefault(); choose(s.items[Number(b.dataset.i)]); })); };
  const choose = (it) => { if (!it) return; f.value = it.label; closeSug(); f.blur(); goIdea(it.id, it.label); };
  const local = (q) => (X.base ? X.base.nodes.concat(X.extra.nodes) : []).filter((n) => norm(n.label).includes(q)).sort((a, b) => (norm(a.label).startsWith(q) ? 0 : 1) - (norm(b.label).startsWith(q) ? 0 : 1) || b.df - a.df).slice(0, 8).map((n) => ({ id: n.id, label: n.label, df: n.df, here: true }));
  const remote = debounce(async (q, my) => { const r = await app.api('ideas&q=' + enc(q) + '&' + query(false) + '&limit=10'); if (my !== X.sug.req || !X.root || !r.ok) return; const have = new Set(X.sug.items.map((x) => x.id)); for (const it of r.items) if (!have.has(it.id)) X.sug.items.push({ ...it, here: X.B.has(it.id) }); X.sug.items = X.sug.items.slice(0, 12); if (X.sug.i < 0 && X.sug.items.length) X.sug.i = 0; paint(); }, 150);
  f.oninput = () => { const q = norm(f.value); const my = ++X.sug.req; if (q.length < 1) { X.sug.items = []; X.sug.i = -1; paint(); if (X.B.hi) X.B.highlight(null); return; } const loc = local(q); X.sug.items = loc; X.sug.i = loc.length ? 0 : -1; paint();
    /* mientras escribes, el cerebro ilumina lo que coincide y vuela hasta ello */ if (X.B.sel < 0 && !X.B.chain) X.B.highlight(loc.map((x) => x.id), { fly: loc.length > 0 && loc.length <= 12 }); if (q.length >= 2) remote(q, my); };
  f.onfocus = () => { if (f.value) f.oninput(); };
  f.onblur = () => setTimeout(() => box.classList.add('hidden'), 160);
  f.onkeydown = (e) => { const s = X.sug; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!s.items.length) return; e.preventDefault(); s.i = (s.i + (e.key === 'ArrowDown' ? 1 : -1) + s.items.length) % s.items.length; paint(); } else if (e.key === 'Enter') { e.preventDefault(); if (s.items[s.i]) choose(s.items[s.i]); else if (f.value.trim()) { const v = f.value.trim(); closeSug(); f.blur(); goIdea(norm(v), v); } } else if (e.key === 'Escape') { f.value = ''; closeSug(); if (X.B.hi) X.B.highlight(null); f.blur(); } };
}
function closeSug() { X.sug.items = []; X.sug.i = -1; X.sug.req++; const b = X.root && $('#mmSug', X.root); if (b) b.classList.add('hidden'); }
/** ir a una idea, esté o no dibujada */
export async function goIdea(id, label = '') { if (!X.root || !X.B) return; if (R().mode === 'lista') { R().mode = 'red'; saveRed(); listMode(false); } if (X.B.hi) X.B.highlight(null); if (X.B.cluster >= 0) { X.B.setCluster(-1); legend(); } return pick(id, { label }); }

/* ───────── elegir una idea: su constelación completa ───────── */
async function pick(id, { label = '' } = {}) {
  if (X.pathMode && X.pathMode.from !== id) return goPath(X.pathMode.from, id);
  X.pathData = null; banner(null, 'path'); const here = X.B.has(id); if (here) X.B.select(id); const node = nodeOf(id); if (here) detail(id, node, label); else side('loading', null, label || id);   /* la que no está dibujada: su ficha llega cuando ya ha entrado en la red */
  const my = ++X.expReq; const r = await app.api('neighbors&key=' + enc(id) + '&' + query(false) + '&limit=26'); if (my !== X.expReq || !X.root) return;
  if (!r.ok || !r.found) { if (!here) { side(null); if (!r.ok && old(r)) fail(r); else if (!r.ok) fail(r); else toast('«' + (label || id) + '» no aparece con las fuentes elegidas', { kind: 'warn' }); } return; }
  const present = new Set(X.base.nodes.map((n) => n.id)); const center = X.base.nodes.find((n) => n.id === r.key); const cOf = center ? center.c : -1; const exNodes = [], links = [];
  if (!center) exNodes.push({ ...r.node, c: -1, summoned: true });
  let ghosts = 0; for (const x of r.related) { if (!present.has(x.id)) { if (ghosts >= 16) continue; ghosts++; exNodes.push({ ...x, c: cOf, near: r.key }); } links.push([r.key, x.id, Math.max(0.12, Math.min(1, x.w * 1.6))]); }
  for (const [i, j, w] of r.edges) links.push([r.related[i].id, r.related[j].id, w * 0.6, 1]);
  X.extra = { center: r.key, nodes: exNodes, links, total: r.total, more: r.more };
  X.B.setData(compose(), { reheat: 0.45 }); X.B.select(r.key, { fly: false }); X.B.focusFit();
  if (!here || r.key !== id) detail(r.key, nodeOf(r.key));
}
function clearSel(quiet = false) { const had = X.B && (X.B.sel >= 0 || X.B.chain || X.B.hi || X.extra.nodes.length); X.detail = null; X.pathData = null; X.pathMode = null; banner(null); if (!X.B) return; if (X.B.cluster >= 0 && !quiet) { X.B.setCluster(-1); legend(); } if (!had) { if (!quiet) side(null); return; } clearExtra(); if (X.B.hi) X.B.highlight(null); X.B.select(null); if (X.base) X.B.setData(compose(), { reheat: 0.3 }); if (!quiet) side(null); }
function nodeMenu(id, x, y) { const n = nodeOf(id); if (!n) return; if (R().view === 'vivo') return VIVO.nodeMenu(id, x, y);
  menu([{ title: n.label }, { label: 'Abrir su constelación', icon: 'waypoints', run: () => pick(id) }, { label: 'Camino desde aquí hasta…', icon: 'route', run: () => startPath(id) }, { label: 'Buscar en las conversaciones', icon: 'search', run: () => { app.search.q = n.label.includes(' ') ? '"' + n.label + '"' : n.label; app.search.res = null; app.go('buscar'); } }, { label: 'Informe de esta idea', icon: 'file-text', run: () => report({ key: id }) }, { sep: true },
    { label: n.pin ? 'Soltar (ya no fija)' : 'Fijar: que salga siempre', icon: n.pin ? 'pin-off' : 'pin', run: async () => { const r = await app.api('kwconfig', { op: n.pin ? 'unpin' : 'pin', word: id }); if (r.ok) { toast(n.pin ? 'Ya no está fijada' : 'Fijada', { kind: 'ok' }); load(true); } } },
    { label: 'No mostrar esta idea', icon: 'eye-off', run: () => banIdea(id, n.label) }], { x, y }); }
async function banIdea(id, label) { const r = await app.api('kwconfig', { op: 'ban', word: id }); if (!r.ok) return fail(r); clearSel(); undoToast('«' + label + '» ya no aparece en la red', async () => { await app.api('kwconfig', { op: 'unban', word: id }); load(true); }); load(true); }

/* ───────── ficha de una idea ───────── */
async function detail(key, node = null, label = '') {
  const sideEl = $('#mmSide', X.root); const mobile = narrow() || !sideEl || getComputedStyle(sideEl).display === 'none';
  if (!mobile) side('loading', node, label || key);
  const my = ++X.detReq; const r = await app.api('keyword&key=' + enc(key) + '&' + query(false) + '&limit=24'); if (!X.root || my !== X.detReq) return;
  if (!r.ok || !r.found) { if (!mobile) side(null); return; }
  X.detail = r; const html = detailHTML(r, node || nodeOf(r.key));
  if (!mobile) { sideEl.innerHTML = html; wireDetail(sideEl, r); sideEl.scrollTop = 0; }
  else { const body = el('<div></div>'); body.innerHTML = html; await dialog({ title: r.label, body, width: 560, buttons: [{ label: 'Cerrar', value: null }], onOpen(api) { wireDetail(body, r, api); } }); }
}
X.detReq = 0;
function detailHTML(r, node) {
  const tl = r.timeline || []; const mx = Math.max(1, ...tl.map((t) => t.c)); const by = r.by || {}; const ex = X.extra.center === r.key ? X.extra : null;
  return `<h3>${esc(r.label)}</h3><div class="row wrap" style="gap:5px">${r.pinned ? tag('fijada', 'pin', 'pin') : ''}${node && node.up ? tag('en alza', 'ok', 'trending-up') : ''}${node && node.common ? tag('sale en casi todo', 'old') : ''}${node && (node.ghost || node.summoned) ? tag('traída a la red', 'blue', 'circle-dashed') : ''}${(r.forms || []).length ? `<span class="xs dim">también: ${esc(r.forms.slice(0, 5).join(', '))}</span>` : ''}</div>
    <div class="kv"><div><div class="k">Mensajes</div><div class="v">${nfmt(r.total)}</div></div><div><div class="k">Conversaciones</div><div class="v">${nfmt(r.convs || 0)}</div></div><div><div class="k">Última vez</div><div class="v" title="${esc(fdate(r.last, { year: true }))}">${r.last ? ago(r.last).replace('hace ', '') : '—'}</div></div></div>
    ${by.user || by.assistant ? `<div class="xs muted">${by.user ? nfmt(by.user) + ' veces lo dijiste tú' : ''}${by.user && by.assistant ? ' · ' : ''}${by.assistant ? nfmt(by.assistant) + ' el agente' : ''}${['note', 'mem', 'doc', 'code', 'tool'].filter((k) => by[k]).map((k) => ' · ' + nfmt(by[k]) + ' ' + SOURCE[k].l.toLowerCase()).join('')}</div>` : ''}
    ${tl.length > 1 ? `<div class="mm-spark" aria-label="Evolución por meses">${tl.map((t) => `<i style="height:${Math.max(6, Math.round(t.c / mx * 100))}%" title="${t.m}: ${t.c}"></i>`).join('')}</div><div class="mm-spark-l"><span>${esc(tl[0].m)}</span><span>${esc(tl[tl.length - 1].m)}</span></div>` : ''}
    <div class="row wrap" style="gap:5px;margin:10px 0"><button class="sk-btn sm primary" data-a="path">${icon('route')}Camino hasta…</button><button class="sk-btn sm" data-a="report">${icon('file-text')}Informe</button><button class="sk-btn sm" data-a="search">${icon('search')}Buscar</button><button class="sk-btn sm" data-a="more" aria-label="Más">${icon('ellipsis')}</button></div>
    ${r.related.length ? `<div class="xs dim b mm-cap">Va con${ex && ex.more ? ` <span class="mm-tag">${ex.links.filter((l) => l[0] === r.key).length} en la constelación · ${ex.more} más</span>` : ''}</div><div class="mm-chips">${r.related.map((x) => `<button class="mm-chip" data-kw="${esc(x.id)}">${esc(x.label)} <small>${x.c}</small></button>`).join('')}</div>` : ''}
    <div class="xs dim b mm-cap">Dónde aparece</div><div class="col" style="gap:5px">${r.contexts.map((c, i) => `<button class="mm-ctx" data-ctx="${i}"><div class="m"><span>${c.type === 'chat' ? (c.role === 'user' ? 'Tú' : 'Agente') : esc((SOURCE[c.type] || {}).l || c.type)}</span><span>${fdate(c.ts, { year: true })}</span>${c.conv_title ? `<span class="ell" style="max-width:150px">${esc(short(c.conv_title, 40))}</span>` : c.title ? `<span class="ell" style="max-width:150px">${esc(short(c.title, 40))}</span>` : ''}</div>${hl(c.snippet, c.marks)}</button>`).join('')}${r.total > r.contexts.length ? `<button class="sk-btn sm ghost" data-a="search">Ver las ${nfmt(r.total)} apariciones</button>` : ''}</div>`;
}
function wireDetail(root, r, dlg = null) {
  const close = () => dlg && dlg.close(null);
  $$('[data-kw]', root).forEach((b) => (b.onclick = () => { close(); goIdea(b.dataset.kw); }));
  $$('[data-ctx]', root).forEach((b) => (b.onclick = () => { close(); SH.openHit(r.contexts[Number(b.dataset.ctx)], r.key.split(' ')); }));
  $$('[data-a]', root).forEach((b) => (b.onclick = async (e) => { const a = b.dataset.a;
    if (a === 'search') { close(); app.search.q = r.key.includes(' ') ? '"' + r.key + '"' : r.key; app.search.sources = sources(); app.search.res = null; return app.go('buscar'); }
    if (a === 'path') { close(); return startPath(r.key, r.label); }
    if (a === 'report') { close(); return report({ key: r.key }); }
    if (a === 'more') menu([
      { label: r.pinned ? 'Soltar (ya no fija)' : 'Fijar: que salga siempre', icon: r.pinned ? 'pin-off' : 'pin', run: async () => { const x = await app.api('kwconfig', { op: r.pinned ? 'unpin' : 'pin', word: r.key }); if (!x.ok) return fail(x); toast(r.pinned ? 'Ya no está fijada' : 'Fijada: siempre aparecerá en la red', { kind: 'ok' }); close(); await load(true); detail(r.key); } },
      { label: 'No mostrar esta idea', icon: 'eye-off', run: () => { close(); banIdea(r.key, r.label); } },
      { label: 'Es lo mismo que…', icon: 'combine', run: async () => { const to = await prompt({ title: 'Fundir «' + r.label + '» con otra idea', label: 'Se contarán juntas bajo el nombre que escribas', placeholder: 'p. ej. vídeo', ok: 'Fundir' }); if (!to || !to.trim()) return; const x = await app.api('kwconfig', { op: 'alias', word: r.key, to: to.trim() }); if (!x.ok) return fail(x); toast('Fundidas', { kind: 'ok' }); close(); clearSel(); load(true); } },
      { label: 'Crear una nota sobre esto', icon: 'notebook-pen', run: () => { close(); app.notes.path = '__new__:' + r.label; app.go('notas'); } },
      { label: 'Guardar un recuerdo sobre esto', icon: 'bookmark', run: () => { close(); SH.itemEditor(null, { text: r.label + ': ' }); } }], { anchor: e.currentTarget }); }));
}

/* ───────── camino entre dos ideas ───────── */
function startPath(from, label = '') { const n = nodeOf(from); X.pathMode = { from, label: label || (n ? n.label : from) }; banner({ kind: 'path', icon: 'route', html: `Camino desde <b>${esc(X.pathMode.label)}</b>: toca la idea de destino o búscala arriba.`, actions: [{ label: 'Cancelar', run: () => { X.pathMode = null; banner(null); } }] }); const f = $('#mmRedFind', X.root); if (f && !narrow()) { f.value = ''; f.focus(); } }
export async function goPath(from, to) {
  X.pathMode = null; banner({ kind: 'path', icon: 'route', html: 'Buscando el camino…' }); const r = await app.api('path&from=' + enc(from) + '&to=' + enc(to) + '&' + query(false)); if (!X.root) return;
  if (!r.ok) { banner(null); return fail(r); }
  if (!r.found) { banner(null); return toast(r.missing ? 'Una de las dos ideas no aparece con las fuentes elegidas' : r.reason === 'apart' ? `«${r.from.label}» y «${r.to.label}» no se tocan: no comparten conversaciones ni ideas intermedias` : `«${(r.which === 'from' ? r.from : r.to).label}» ${r.reason === 'rare' ? 'sale muy pocas veces' : 'es demasiado corriente'} para trazar un camino`, { kind: 'warn', ms: 7000 }); }
  X.pathData = r; X.detail = null; X.detReq++; showPath(0);
}
function showPath(pi) {
  const r = X.pathData; if (!r) return; X.pathIdx = pi; const p = r.paths[pi]; const present = new Set(X.base.nodes.map((n) => n.id));
  X.extra = { center: '', nodes: p.ideas.filter((n) => !present.has(n.id)).map((n) => ({ ...n, c: -1 })), links: p.hops.map((h) => [h.a, h.b, Math.max(0.2, Math.min(1, h.w * 1.6))]) }; X.expReq++;
  X.B.setData(compose(), { reheat: 0.4 }); X.B.showPath(p.ideas.map((n) => n.id));
  banner({ kind: 'path', icon: 'route', html: p.ideas.map((n) => `<b>${esc(n.label)}</b>`).join(' → '), actions: [{ label: 'Informe', run: () => report({ from: r.from.id, to: r.to.id }) }, { label: 'Cerrar', run: () => clearSel() }] });
  const s = $('#mmSide', X.root); const html = pathHTML(r, pi); const mobile = narrow() || !s || getComputedStyle(s).display === 'none';
  if (!mobile) { s.innerHTML = html; wirePath(s); s.scrollTop = 0; } else { const body = el('<div></div>'); body.innerHTML = html; dialog({ title: 'Camino', body, width: 560, buttons: [{ label: 'Cerrar', value: null }], onOpen(api) { wirePath(body, api); } }); }
}
function pathHTML(r, pi) { const p = r.paths[pi];
  return `<h3>${esc(r.from.label)} → ${esc(r.to.label)}</h3><p class="small muted" style="margin:4px 0 10px">La cadena de ideas que más une estas dos en lo que habéis hablado. Cada salto está probado por mensajes reales.</p>
    ${r.paths.length > 1 ? `<div class="mm-seg" style="margin-bottom:10px">${r.paths.map((x, i) => `<button data-pi="${i}" class="${i === pi ? 'on' : ''}">${i === 0 ? 'El más fuerte' : 'Otro camino'}</button>`).join('')}</div>` : ''}
    <div class="col" style="gap:8px">${p.hops.map((h, i) => `<div class="mm-hop"><div class="h"><button class="mm-chip" data-kw="${esc(h.a)}">${esc(p.ideas[i].label)}</button>${icon('arrow-right')}<button class="mm-chip" data-kw="${esc(h.b)}">${esc(p.ideas[i + 1].label)}</button><span class="grow"></span><span class="xs dim">${nfmt(h.total)} mensaje${h.total === 1 ? '' : 's'} con las dos</span></div>${h.evidence.map((e, j) => `<button class="mm-ctx" data-ev="${i}:${j}"><div class="m"><span>${e.type === 'chat' ? (e.role === 'user' ? 'Tú' : 'Agente') : esc((SOURCE[e.type] || {}).l || e.type)}</span><span>${fdate(e.ts, { year: true })}</span>${e.conv_title ? `<span class="ell" style="max-width:150px">${esc(short(e.conv_title, 40))}</span>` : ''}</div>${hl(e.snippet, e.marks)}</button>`).join('')}</div>`).join('')}</div>
    ${p.hops.length === 0 ? '<div class="small muted">Es la misma idea.</div>' : ''}
    <div class="row wrap" style="gap:6px;margin-top:12px"><button class="sk-btn sm primary" data-a="report">${icon('file-text')}Guardar como informe</button><button class="sk-btn sm" data-a="close">${icon('x')}Cerrar el camino</button></div>`; }
function wirePath(root, dlg = null) { const close = () => dlg && dlg.close(null); const r = X.pathData; const p = r.paths[X.pathIdx];
  $$('[data-pi]', root).forEach((b) => (b.onclick = () => { close(); showPath(Number(b.dataset.pi)); })); $$('[data-kw]', root).forEach((b) => (b.onclick = () => { close(); clearSel(true); goIdea(b.dataset.kw); }));
  $$('[data-ev]', root).forEach((b) => (b.onclick = () => { const [i, j] = b.dataset.ev.split(':').map(Number); close(); SH.openHit(p.hops[i].evidence[j], (p.hops[i].a + ' ' + p.hops[i].b).split(' ')); }));
  $$('[data-a]', root).forEach((b) => (b.onclick = () => { close(); if (b.dataset.a === 'report') report({ from: r.from.id, to: r.to.id }); else clearSel(); })); }
async function report(what) { toast('Escribiendo el informe…', { kind: 'info', ms: 1500 }); const r = await app.api('brain_report', { ...what, sources: sources() }); if (!r.ok) return fail(r); toast('Informe guardado en Notas → informes', { kind: 'ok', ms: 7000, action: { label: 'Abrir', run: () => { app.notes.path = r.note.path; app.go('notas'); } } }); }

/* ───────── aviso sobre el cerebro (camino en curso, el agente te enseña algo) ───────── */
function banner(b, onlyKind = '') { const n = X.root && $('#mmAgent', X.root); if (!n) return; if (!b) { if (onlyKind && X.banner && X.banner.kind !== onlyKind) return; X.banner = null; n.className = 'mm-agent hidden'; n.innerHTML = ''; return; } X.banner = b; n.className = 'mm-agent ' + (b.kind || '');
  n.innerHTML = `${icon(b.icon || 'bot')}<div class="tx">${b.html}</div>${(b.actions || []).map((a, i) => `<button class="sk-btn xs" data-i="${i}">${esc(a.label)}</button>`).join('')}`; $$('[data-i]', n).forEach((bt) => (bt.onclick = () => b.actions[Number(bt.dataset.i)].run())); }
/** el agente mueve el Cerebro (herramienta brain_view) */
export function onBrain(cmd) {
  if (!X.root || !X.B || !cmd) return; if (R().view === 'vivo') { VIVO.agentSays(cmd); if (cmd.op === 'say' || cmd.op === 'report') return; setMode('explorar'); }
  const run = () => { if (!X.root) return; if (!X.base) return setTimeout(run, 160); const note = cmd.note ? esc(cmd.note) : '';
    if (cmd.op === 'focus') { goIdea(cmd.key, cmd.label).then(() => banner({ kind: 'agent', icon: 'bot', html: `<b>El agente te enseña «${esc(cmd.label || cmd.key)}».</b> ${note}`, actions: [{ label: 'Vale', run: () => banner(null) }] })); }
    else if (cmd.op === 'path') { goPath(cmd.from, cmd.to).then(() => { if (cmd.note) toast('Agente: ' + cmd.note, { kind: 'info', ms: 9000, icon: 'bot' }); }); }
    else if (cmd.op === 'highlight') { clearSel(true); const ids = (cmd.keys || []).filter((k) => X.B.has(k)); X.B.highlight(ids); banner({ kind: 'agent', icon: 'bot', html: `<b>El agente resalta ${ids.length} idea${ids.length === 1 ? '' : 's'}.</b> ${note}`, actions: [{ label: 'Quitar', run: () => { X.B.highlight(null); banner(null); } }] }); }
    else if (cmd.op === 'insights') { clearSel(); X.insights = null; side(null); banner({ kind: 'agent', icon: 'bot', html: `<b>El agente repasa lo que revela tu cerebro.</b> ${note}`, actions: [{ label: 'Vale', run: () => banner(null) }] }); }
    else if (cmd.op === 'report') { banner({ kind: 'agent', icon: 'file-text', html: `<b>El agente ha escrito un informe: «${esc(cmd.title || '')}».</b> ${note}`, actions: [{ label: 'Abrir', run: () => { app.notes.path = cmd.path; app.go('notas'); } }, { label: 'Luego', run: () => banner(null) }] }); if ((cmd.keys || []).length) X.B.highlight(cmd.keys.filter((k) => X.B.has(k))); }
    else if (cmd.op === 'say') banner({ kind: 'agent', icon: 'bot', html: note, actions: [{ label: 'Vale', run: () => banner(null) }] });
    else if (cmd.op === 'clear') clearSel(); };
  run();
}
/** un latido del agente mientras miras tu cerebro: las ideas que nombra se encienden */
export function onPulse(b) {
  if (!X.root || !X.B) return; const dot = $('#mmLiveDot', X.root); if (dot) dot.classList.toggle('run', !!app.liveRun);
  if (R().view === 'vivo') return VIVO.onPulse(b);
  if (!b.ideas || !b.ideas.length || X.replay) return; const hit = []; for (const i of b.ideas) if (X.B.fire(i.id, { strength: b.k === 'user' ? 0.9 : 0.6, color: b.k === 'user' || b.k === 'guide' ? X.B.accent : null })) hit.push(i.id); for (let q = 0; q + 1 < Math.min(3, hit.length); q++) X.B.spark(hit[q], hit[q + 1]);
}

/* ───────── panel lateral: descubrimientos ───────── */
function side(state, node = null, label = '') {
  const s = X.root && $('#mmSide', X.root); if (!s) return;
  if (state === 'loading') { s.innerHTML = `<h3>${esc(node ? node.label : label || '…')}</h3><div class="mm-skel" style="margin-top:12px"></div><div class="mm-skel"></div><div class="mm-skel"></div>`; return; }
  X.detail = null; X.detReq++; const d = X.base; const top = d && d.nodes.length ? d.nodes.slice(0, 12) : [];
  s.innerHTML = `<h3>Tu cerebro</h3><p class="small muted" style="margin:4px 0 12px">Cada círculo es una idea; el color, su tema. Toca una y todo lo que va con ella se ordena a su alrededor. Arrástralas: se quedan donde las sueltes.</p>
    ${top.length ? `<div class="xs dim b mm-cap">Las más presentes</div><div class="mm-chips">${top.map((n) => `<button class="mm-chip" data-kw="${esc(n.id)}">${esc(n.label)} <small>${n.df}</small></button>`).join('')}</div>` : ''}
    <div id="mmIns"><div class="xs dim b mm-cap">Descubrimientos</div><div class="mm-skel"></div><div class="mm-skel"></div></div>
    ${d && d.commons && d.commons.length && R().common !== 'hide' ? `<div class="mm-banner info" style="margin-top:14px">${icon('lightbulb')}<div class="grow small">${esc(d.commons.slice(0, 4).map((c) => c.label).join(', '))} ${d.commons.length === 1 ? 'aparece' : 'aparecen'} en casi todo. <button class="sk-btn xs" data-hidec>Ocultarlas</button></div></div>` : ''}
    <div class="sk-hint" style="margin-top:14px">Rueda o pellizco: acercar · arrastrar el fondo: mover · doble clic en una idea: buscarla · botón derecho: más · <kbd>F</kbd> ver todo · <kbd>Esc</kbd> soltar</div>`;
  $$('[data-kw]', s).forEach((b) => (b.onclick = () => goIdea(b.dataset.kw)));
  const hc = $('[data-hidec]', s); if (hc) hc.onclick = () => { R().common = 'hide'; saveRed(); load(); };
  insights();
}
async function insights() {
  const key = query(false); if (!X.insights || X.insKey !== key) { const r = await app.api('insights&' + key); if (!X.root) return; if (!r.ok) { const bx = $('#mmIns', X.root); if (bx) bx.innerHTML = `<div class="xs dim b mm-cap">Descubrimientos</div><div class="small dim">${old(r) ? esc(RESTART) : 'No se pudieron calcular ahora.'}</div>`; return; } X.insights = r; X.insKey = key; }
  const box = X.root && $('#mmIns', X.root); if (!box) return; const r = X.insights;
  box.innerHTML = r.sections.length ? r.sections.map((sec) => `<div class="mm-ins"><div class="xs dim b mm-cap" data-tip="${esc(sec.hint)}">${icon(sec.icon)}${esc(sec.title)}</div><div class="mm-chips">${sec.items.map((it) => (it.a && it.b && it.a.id ? `<button class="mm-chip pair" data-pa="${esc(it.a.id)}" data-pb="${esc(it.b.id)}" data-tip="${esc(it.themes.join(' ↔ '))} · juntas en ${it.c} mensajes">${esc(it.a.label)} ${icon('link')} ${esc(it.b.label)}</button>` : `<button class="mm-chip" data-kw="${esc(it.id)}" ${it.links ? `data-tip="une: ${esc(it.links.join(' · '))}"` : it.days ? `data-tip="hace ${it.days} días que no sale"` : ''}>${esc(it.label)}${it.n ? ` <small>${it.n}</small>` : it.days ? ` <small>${it.days} d</small>` : ''}</button>`)).join('')}</div></div>`).join('') : '<div class="small dim">Cuando haya más conversaciones aparecerán aquí las ideas en alza, los puentes entre temas y lo que se va quedando dormido.</div>';
  $$('[data-kw]', box).forEach((b) => (b.onclick = () => goIdea(b.dataset.kw))); $$('[data-pa]', box).forEach((b) => (b.onclick = () => goPath(b.dataset.pa, b.dataset.pb)));
}

/* ───────── la historia: cómo ha ido creciendo cada idea ───────── */
function stopReplay() { if (!X.replay) return; clearInterval(X.replay.timer); const base = X.replay.base; X.replay = null; if (X.B && base) X.B.setWeights(base.w, base.vmax); const p = X.root && $('#mmPlay', X.root); if (p) p.classList.add('hidden'); const b = X.root && $('[data-z="story"]', X.root); if (b) b.classList.remove('on'); }
async function toggleReplay() {
  if (X.replay) return stopReplay(); if (!X.base || !X.base.nodes.length || R().view === 'vivo') return; clearSel(true);
  const ids = X.base.nodes.map((n) => n.id); const r = await app.api('series', { ...Object.fromEntries(new URLSearchParams(query(false))), ids: ids.join('|') }); if (!X.root) return; if (!r.ok) return fail(r); if (!r.buckets || r.buckets.length < 3) return toast('Aún no hay bastante historia para reproducirla', { kind: 'info' });
  const base = { w: Object.fromEntries(X.base.nodes.map((n) => [n.id, n.v])), vmax: X.B.vmax }; const NB = r.buckets.length; const WIN = r.step === 'day' ? 5 : 3; let mx = 1; const win = (id, b) => { const row = r.rows[id]; if (!row) return 0; let s = 0; for (let q = Math.max(0, b - WIN + 1); q <= b; q++) s += row[q]; return s; }; for (const id of ids) for (let b = 0; b < NB; b++) { const v = win(id, b); if (v > mx) mx = v; }
  const p = $('#mmPlay', X.root); p.classList.remove('hidden'); $('[data-z="story"]', X.root).classList.add('on'); let b = 0; const fmt = (t) => new Date(t).toLocaleDateString('es-ES', r.step === 'month' ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' });
  const tick = () => { if (!X.replay || !X.root) return; if (b >= NB) { p.innerHTML = `${icon('history')}<b>Hoy</b><button class="sk-btn xs" id="mmPlayX">Cerrar</button>`; $('#mmPlayX', p).onclick = stopReplay; clearInterval(X.replay.timer); X.B.setWeights(base.w, base.vmax); return; }
    const w = {}; const hot = []; for (const id of ids) { const v = win(id, b); w[id] = Math.max(0.02 * mx, v); if (r.rows[id] && r.rows[id][b] > 0 && v >= mx * 0.25) hot.push(id); } X.B.setWeights(w, mx); for (const id of hot.slice(0, 6)) X.B.fire(id, { strength: 0.5 });
    p.innerHTML = `${icon('history')}<b>${esc(fmt(r.buckets[b].t))}</b><span class="xs dim">${r.buckets[b].n} mensajes</span><div class="bar"><i style="width:${Math.round((b + 1) / NB * 100)}%"></i></div><button class="sk-btn xs" id="mmPlayX">Parar</button>`; $('#mmPlayX', p).onclick = stopReplay; b++; };
  X.replay = { base, timer: setInterval(tick, 620) }; tick();
}

/* ───────── vista de lista ───────── */
function listMode(on) {
  const st = $('#mmStage', X.root); if (!st) return; let l = $('#mmRedList', st); st.classList.toggle('listing', !!on); const cv = $('#mmCanvas', st); if (!on) { if (l) l.remove(); cv.style.display = ''; if (X.B) X.B.wake(); return; }
  const d = X.base; if (!l) { l = el('<div id="mmRedList" class="mm-redlist"></div>'); st.appendChild(l); } cv.style.display = 'none'; if (!d || !d.nodes.length) { l.innerHTML = ''; return; }
  const mx = Math.max(...d.nodes.map((n) => n.df)); const p = X.B.pal; const inf = $('#mmRedInfo', X.root);
  l.innerHTML = `<div class="xs dim" style="padding:0 2px 8px">${esc(inf ? inf.textContent : '')}</div><table class="mm-kwlist"><thead><tr><th>Idea</th><th>Tema</th><th class="num">Mensajes</th><th class="num">Conv.</th><th style="width:28%"></th></tr></thead><tbody>${d.nodes.map((n) => `<tr data-kw="${esc(n.id)}"><td><b>${esc(n.label)}</b> ${n.pin ? icon('pin') : ''}${n.up ? icon('trending-up') : ''}</td><td>${n.c >= 0 && d.clusters[n.c] ? `<span class="mm-tag"><i style="width:8px;height:8px;border-radius:50%;background:${p[n.c % p.length]};display:inline-block"></i>${esc(short(d.clusters[n.c].label, 22))}</span>` : ''}</td><td class="num">${nfmt(n.df)}</td><td class="num">${nfmt(n.cv || 0)}</td><td><div class="mm-bar" style="width:${Math.max(2, Math.round(n.df / mx * 100))}%;background:${n.c >= 0 ? p[n.c % p.length] : 'var(--dim)'}"></div></td></tr>`).join('')}</tbody></table>`;
  $$('[data-kw]', l).forEach((tr) => (tr.onclick = () => detail(tr.dataset.kw, d.nodes.find((n) => n.id === tr.dataset.kw))));
}
async function kwManager() {
  const r = await app.api('kwconfig'); if (!r.ok) return fail(r); const c = r.config; const al = Object.entries(c.aliases || {});
  const sec = (t, list, op, lab) => `<div><div class="b small" style="margin-bottom:5px">${t} <span class="mm-tag">${list.length}</span></div>${list.length ? `<div class="mm-chips">${list.map((w) => `<button class="mm-chip" data-op="${op}" data-w="${esc(Array.isArray(w) ? w[0] : w)}" data-tip="${lab}">${esc(Array.isArray(w) ? w[0] + ' → ' + w[1] : w)} ${icon('x')}</button>`).join('')}</div>` : '<div class="small dim">Ninguna.</div>'}</div>`;
  const body = el(`<div class="col" style="gap:14px">${sec('Fijadas (siempre visibles)', c.pins, 'unpin', 'Soltar')}${sec('Ignoradas (nunca aparecen)', c.banned, 'unban', 'Volver a mostrar')}${sec('Fundidas', al, 'unalias', 'Separar')}</div>`);
  await dialog({ title: 'Ideas fijadas, ignoradas y fundidas', body, width: 560, buttons: [{ label: 'Cerrar', value: null }], onOpen() { $$('[data-op]', body).forEach((b) => (b.onclick = async () => { const x = await app.api('kwconfig', { op: b.dataset.op, word: b.dataset.w }); if (x.ok) { b.remove(); load(true); } })); } });
}

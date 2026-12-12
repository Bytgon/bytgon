// lib/mm-live.js — Bytgon Memoria 2 (v206 «Cerebro vivo») · EL PULSO.
// Todo lo que el agente hace y dice, convertido en «latidos» que el Cerebro dibuja en vivo: lo que le escribes, cada frase que va
// diciendo (mientras la dice), lo que piensa, las herramientas que usa y cómo le salen, lo que le viene a la memoria y el final del
// turno. De cada texto se sacan sus ideas con el índice (en su hilo: aquí no se recorre nada) y se reparte todo por el canal de la
// memoria. También guarda las NOTAS que el usuario deja para la tarea en curso («guías») y las entrega sin cortar el turno, y la
// última vista que el agente ha pedido enseñar en el Cerebro.
//
// Entradas: pulse({ conv, job, task, ev, data }) desde api/admin-ai.js (los mismos eventos que ya van al panel) y desde el motor
// de memoria (ev:'turn'). Nada de esto puede fallar hacia fuera: un error aquí jamás debe tocar un turno del agente.
import path from 'node:path';
import ST from './mm-store.js';
import IDX from './mm-index.js';

export const LIVE_BUILD = '206.0';
const MAX_CONVS = 24, MAX_BEATS = 320, MAX_IDEAS = 500, SEP = '\u0001';
const QUIET_MS = 90 * 1000, LOST_MS = 45 * 60 * 1000;   /* sin señales: a los 90 s se pregunta al canal de la conversación; sin canal, se da por perdida a los 45 min */
const KIND = { guia: 'Guía', idea: 'Idea', recuerda: 'Recuerda', enfasis: 'Énfasis' };
/* mensajes que escribe el sistema en nombre del usuario (los mismos que el índice no cuenta como ideas) */
const AUTO_USER = /^(contin[uú]a exactamente donde te quedaste|contin[uú]a: las herramientas de mi pc|resultado de las acciones \(ronda \d+|\[bytgon ·|\[sistema\]|<system-reminder>)/i;
const L = { convs: new Map(), seq: 0, brain: null, pending: null, sweepT: null };
const now = () => Date.now();
const short = (s, n = 200) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const flat = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const scrub = (s) => { try { return ST.scrubSecrets(String(s || '')).text; } catch { return String(s || ''); } };
/* un trozo de JSON pegado en un mensaje (o el guion de una prueba) son datos, no ideas: fuera antes de sacar las ideas del texto */
export const stripData = (s) => { let t = String(s == null ? '' : s); for (let i = 0; i < 5; i++) { const n = t.replace(/[\[{][^\[\]{}]{0,6000}[\]}]/g, (m) => (/"\s*:/.test(m) || /^\[\s*(["{\d]|\])/.test(m) || /^\{\s*\}$/.test(m) ? ' ' : m)); if (n === t) break; t = n; } return t; };
const timeout = (p, ms) => Promise.race([p, new Promise((r) => { const t = setTimeout(() => r(null), ms); if (t.unref) t.unref(); })]);

/* ───────────── conversaciones (o tareas) que se están siguiendo ───────────── */
function conv(id, create = true) {
  const k = String(id || '_').slice(0, 120); let c = L.convs.get(k);
  if (!c && create) {
    c = { id: k, title: '', task: null, running: false, job: '', phase: '', model: '', iter: 0, startedAt: 0, lastAt: 0, turns: 0, beats: [], ideas: new Map(), edges: new Map(), tools: new Map(), say: '', sayAt: 0, think: '', thinkAt: 0, streamed: 0, timer: null, chain: Promise.resolve(), queue: [], aliveAt: 0 };
    L.convs.set(k, c);
    if (L.convs.size > MAX_CONVS) { const old = [...L.convs.values()].filter((x) => !x.running && x !== c).sort((a, b) => a.lastAt - b.lastAt)[0]; if (old) L.convs.delete(old.id); }
  }
  return c || null;
}
const outBeat = (c, b) => ({ ...b, c: c.id, run: c.running, ...(c.task ? { task: c.task.name } : {}), title: c.title || undefined });

/** suma las ideas de un latido a la sesión: cuántas veces se ha dicho cada una, quién, y con cuáles va */
function absorb(c, ideas, role, t, weight) {
  const out = [];
  for (const x of ideas) {
    let r = c.ideas.get(x.id); const born = !r;
    if (!r) { r = { id: x.id, label: x.label, n: 0, first: t, last: 0, known: !!x.known, df: x.df || 0, t: x.t || 'w', u: 0, a: 0, k: 0, m: 0 }; c.ideas.set(x.id, r); }
    const inc = Math.min(3, x.n || 1) * weight; r.n = Math.round((r.n + inc) * 100) / 100; r.last = t; if (role === 'u') r.u++; else if (role === 'a' || role === 'h') r.a++; else if (role === 't') r.k++; else if (role === 'm') r.m++;
    if (x.known && !r.known) { r.known = true; r.df = x.df || r.df; r.label = x.label; }
    out.push({ id: r.id, label: r.label, n: Math.round(inc * 100) / 100, total: r.n, known: r.known, t: r.t, ...(born ? { born: 1 } : {}) });
  }
  if (role === 'u' || role === 'a') { const top = out.slice(0, 6); for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) { const a = top[i].id < top[j].id ? top[i].id : top[j].id, b = top[i].id < top[j].id ? top[j].id : top[i].id; const k = a + SEP + b; c.edges.set(k, (c.edges.get(k) || 0) + 1); } }
  if (c.ideas.size > MAX_IDEAS) { const drop = [...c.ideas.values()].sort((a, b) => a.n - b.n || a.last - b.last).slice(0, c.ideas.size - MAX_IDEAS + 40); for (const d of drop) c.ideas.delete(d.id); if (c.edges.size > 4000) for (const k of [...c.edges.keys()]) { const [a, b] = k.split(SEP); if (!c.ideas.has(a) || !c.ideas.has(b)) c.edges.delete(k); } }
  return out;
}
/** un latido: se le sacan las ideas (en el hilo del índice) y se reparte. El orden de cada conversación se respeta siempre. */
function beat(c, b, text = '', { role = '', weight = 1, max = 12 } = {}) {
  b.t = b.t || now(); if (text && b.x === undefined) b.x = scrub(short(flat(text), 700));
  c.lastAt = b.t;
  c.chain = c.chain.then(async () => {
    let ideas = [];
    if (role && role !== 'none' && text && text.length >= 3) { try { const r = await timeout(IDX.ideasOf({ text: stripData(String(text).slice(0, 12000)).slice(0, 8000), max }), 1500); ideas = (r && r.ideas) || []; } catch { ideas = []; } }
    b.s = ++L.seq; b.ideas = ideas.length ? absorb(c, ideas, role, b.t, weight) : [];
    c.beats.push(b); if (c.beats.length > MAX_BEATS) c.beats.splice(0, c.beats.length - MAX_BEATS);
    try { ST.bus.emit('pulse', outBeat(c, b)); } catch {}
  }).catch(() => {});
}

/* ───────────── texto que llega a trozos: se corta por frases para que el cerebro se encienda mientras el agente habla ───────────── */
function schedule(c) { if (c.timer) return; c.timer = setTimeout(() => { c.timer = null; flush(c, false); }, 260); if (c.timer.unref) c.timer.unref(); }
function take(c, key, all) {
  const buf = c[key]; if (!buf) return ''; const at = key + 'At';
  if (all || buf.length > 700) { c[key] = ''; c[at] = now(); return buf; }
  const m = /^[\s\S]*[.!?…:;\n](?=\s|$)/.exec(buf);
  if (m && m[0].trim().length >= 24) { c[key] = buf.slice(m[0].length); c[at] = now(); return m[0]; }
  if (now() - (c[at] || 0) > 1600 && buf.trim().length > 40) { c[key] = ''; c[at] = now(); return buf; }
  return '';
}
function flush(c, all) {
  if (all && c.timer) { clearTimeout(c.timer); c.timer = null; }
  const th = take(c, 'think', all); if (th && th.trim()) beat(c, { k: 'think' }, th, { role: 'h', weight: 0.4, max: 8 });
  const sy = take(c, 'say', all); if (sy && sy.trim()) beat(c, { k: 'say' }, sy, { role: 'a', weight: 1, max: 12 });
  if (!all && (c.say || c.think)) schedule(c);
}

/* ───────────── herramientas: qué hace y cómo le sale, en una línea ───────────── */
function briefArgs(a) {
  a = a && typeof a === 'object' ? a : {}; let s = a.command || a.cmd || a.query || a.q || a.url || a.path || a.file || a.title || a.name || a.key || a.text || a.prompt || a.op || '';
  if (s && typeof s !== 'string') { try { s = JSON.stringify(s); } catch { s = ''; } }
  if (!s) { try { s = JSON.stringify(a); } catch { s = ''; } if (s === '{}') s = ''; }
  return scrub(short(flat(s), 200));
}
/* de los argumentos, solo lo que es lenguaje (una búsqueda, un texto): las órdenes y rutas no son ideas */
function toolText(a) { a = a && typeof a === 'object' ? a : {}; return [a.query, a.q, a.text, a.title, a.subject, a.object, a.key, a.from, a.to, a.note, a.prompt].filter((x) => typeof x === 'string' && x).join('. ').slice(0, 2000); }
function briefResult(r) {
  if (r == null) return ''; if (typeof r === 'string') return scrub(short(flat(r), 180)); if (r.error) return 'error: ' + scrub(short(flat(r.error), 180));
  const s = r.summary || r.message || r.note || r.saved || r.title || (typeof r.stdout === 'string' && r.stdout) || (Array.isArray(r.hits) ? r.hits.length + ' resultado(s)' : '') || (Array.isArray(r.results) ? r.results.length + ' resultado(s)' : '') || (r.path ? String(r.path) : '') || 'hecho';
  return scrub(short(flat(typeof s === 'string' ? s : JSON.stringify(s)), 180));
}

/* lo que le viene a la memoria al empezar el turno */
function recallBeat(c, mems) { beat(c, { k: 'recall', n: mems.length, items: mems.slice(0, 8).map((m) => ({ id: m.id, text: scrub(short(flat(m.text), 150)) })), x: '' }, mems.map((m) => m.text).join('\n').slice(0, 3000), { role: 'm', weight: 0.5, max: 10 }); }

/* ───────────── entrada: los eventos del agente ───────────── */
export function pulse(p) { try { handle(p || {}); } catch {} }
function handle({ conv: id = '', job = '', task = null, ev = '', data = null }) {
  if (!ev) return; data = data && typeof data === 'object' ? data : {};
  const key = id || (task && task.id ? 'task:' + task.id : '_');
  const passive = ev === 'done' || ev === 'alive';   /* el final y las señales de vida no abren una sesión que nunca empezó */
  const c = conv(key, !passive); if (!c) return;
  if (ev === 'alive') { c.aliveAt = now(); return; }
  if (ev === 'done' && (data.steered || data.stopped_reason === 'steered' || data.stopped_reason === 'busy')) return;   /* un mensaje entregado «en vuelo»: el turno que trabaja sigue */
  if (task && task.name && !c.task) c.task = { id: String(task.id || ''), name: short(flat(task.name), 80) };
  if (job && ev !== 'done') c.job = job;
  c.aliveAt = now();
  switch (ev) {
    case 'turn': {
      flush(c, true); c.running = true; c.turns++; c.startedAt = now(); c.streamed = 0; c.phase = 'thinking'; watch();
      const text = String(data.userText || '');
      if (!text.trim()) { /* un turno que retoma (sin mensaje nuevo): solo se pone en marcha */ }
      else if (AUTO_USER.test(text.slice(0, 200).trimStart())) beat(c, { k: 'note', x: '↻ Continuación automática' }, '', { role: 'none' });
      else { if (!c.title) c.title = short(flat(text), 70); beat(c, { k: 'user', ...(data.unattended ? { auto: 1 } : {}) }, text, { role: 'u', weight: 1, max: 14 }); }
      if (Array.isArray(data.memories) && data.memories.length) recallBeat(c, data.memories);
      break;
    }
    case 'recall': { if (Array.isArray(data.memories) && data.memories.length) recallBeat(c, data.memories); break; }
    case 'assistant_delta': { const ch = String(data.text || ''); if (!ch) break; if (!c.say) c.sayAt = now(); c.say += ch; c.streamed += ch.length; c.running = true; c.phase = 'writing'; schedule(c); break; }
    case 'thinking': { const ch = String(data.text || ''); if (!ch) break; if (!c.think) c.thinkAt = now(); c.think += ch; c.phase = 'thinking'; schedule(c); break; }
    case 'assistant': {
      const text = String(data.text || ''); const had = c.streamed; flush(c, true); c.streamed = 0;
      if (text.trim() && had < text.length * 0.5) beat(c, { k: 'say' }, text, { role: 'a', weight: 1, max: 14 });   /* no llegó a trozos: se cuenta entero */
      break;
    }
    case 'tool_start': { flush(c, true); const name = String(data.name || 'tool'); c.tools.set(name, (c.tools.get(name) || 0) + 1); c.phase = 'tool'; if (!c.running) { c.running = true; watch(); } beat(c, { k: 'tool', tool: name, id: String(data.toolCallId || data.id || ''), x: briefArgs(data.args) }, toolText(data.args), { role: 't', weight: 0.25, max: 6 }); break; }
    case 'tool_end': { const name = String(data.name || 'tool'); const ok = data.ok !== false && !(data.result && data.result.error); if (c.running) c.phase = 'thinking'; beat(c, { k: 'result', tool: name, id: String(data.toolCallId || ''), ok, ...(data.ms ? { ms: data.ms } : {}), x: briefResult(data.result) }, '', { role: 'none' }); break; }
    case 'notice': { const t = flat(data.text); if (t) beat(c, { k: 'note', x: scrub(short(t, 300)) }, '', { role: 'none' }); break; }
    case 'provider_error': beat(c, { k: 'error', x: scrub(short(flat(data.error), 300)) }, '', { role: 'none' }); break;
    case 'phase': { c.phase = String(data.phase || c.phase); if (data.model) c.model = String(data.model); if (data.iter) c.iter = data.iter; if (!c.running) { c.running = true; watch(); } try { ST.bus.emit('pulse', { c: c.id, k: 'phase', phase: c.phase, iter: c.iter, model: c.model, run: true, t: now() }); } catch {} break; }
    case 'done': {
      close(c, { ok: data.ok !== false, ...(data.stopped ? { stopped: 1 } : {}), ...(data.stopped_reason ? { why: String(data.stopped_reason) } : {}) });
      break;
    }
    default: break;
  }
}

/** fin de un turno: lo que quedaba por decir sale, y las notas que no llegaron a entrar esperan al siguiente turno */
function close(c, info) {
  flush(c, true); c.running = false; c.phase = '';
  if (c.queue.length) { const late = c.queue.splice(0); for (const g of late) pending().push({ ...g, conv: c.id }); savePending(); for (const g of late) beat(c, { k: 'guide_wait', gid: g.id }, '', { role: 'none' }); }
  beat(c, { k: 'done', ...info }, '', { role: 'none' });
}
/* Un turno puede morir sin despedirse (un reinicio a medias, una excepción fuera del bucle). Mientras haya alguno en marcha se
   repasa cada 30 s: si lleva un rato en silencio se pregunta al canal de la conversación si sigue vivo; sin canal (tareas
   programadas), se da por perdido tras 45 minutos sin una sola señal. Nunca deja un «trabajando…» eterno. */
async function sweep() {
  const t = now(); let any = false;
  for (const c of L.convs.values()) {
    if (!c.running) continue; const quiet = t - Math.max(c.lastAt || 0, c.aliveAt || 0, c.startedAt || 0);
    let lost = false;
    if (quiet >= QUIET_MS) { if (c.job) { try { const hub = (await import('./conv-live.js')).default; lost = !(hub.jobStatus(c.id).jobs || []).some((j) => j.id === c.job); } catch { lost = quiet >= LOST_MS; } } else lost = quiet >= LOST_MS; }
    if (lost && c.running) close(c, { ok: false, why: 'lost' }); else any = true;
  }
  if (!any && L.sweepT) { clearInterval(L.sweepT); L.sweepT = null; }
}
function watch() { if (L.sweepT) return; L.sweepT = setInterval(() => { sweep().catch(() => {}); }, 30000); if (L.sweepT.unref) L.sweepT.unref(); }
export const _sweep = sweep;

/* ───────────── foto del momento (para quien abre el Cerebro con la tarea ya empezada) ───────────── */
const ideaOut = (r) => ({ id: r.id, label: r.label, total: r.n, known: r.known, df: r.df, t: r.t, first: r.first, last: r.last, u: r.u, a: r.a, k: r.k, m: r.m });
export function snapshot({ conv: id = '', beats = 90 } = {}) {
  const list = [...L.convs.values()].filter((c) => c.lastAt).sort((a, b) => (b.running ? 1 : 0) - (a.running ? 1 : 0) || b.lastAt - a.lastAt);
  const one = (c, full) => ({ id: c.id, title: c.title, task: c.task, running: c.running, phase: c.phase, model: c.model, iter: c.iter, startedAt: c.startedAt, lastAt: c.lastAt, turns: c.turns, n_ideas: c.ideas.size, tools: [...c.tools.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([name, n]) => ({ name, n })),
    ...(full ? { ideas: [...c.ideas.values()].sort((a, b) => b.n - a.n).slice(0, 180).map(ideaOut), edges: [...c.edges.entries()].sort((a, b) => b[1] - a[1]).slice(0, 500).map(([k, n]) => { const [a, b] = k.split(SEP); return [a, b, n]; }), beats: c.beats.slice(-Math.max(1, Math.min(MAX_BEATS, beats))).map((b) => outBeat(c, b)), queued: c.queue.length } : {}) });
  const focus = (id && L.convs.get(String(id))) || list[0] || null;
  return { build: LIVE_BUILD, seq: L.seq, now: now(), convs: list.slice(0, 12).map((c) => one(c, false)), conv: focus ? one(focus, true) : null, waiting: pending().length, brain: L.brain };
}
export const isRunning = (id) => { const c = L.convs.get(String(id || '_')); return !!(c && c.running); };

/* ───────────── guías: notas del usuario para la tarea en curso, sin interrumpirla ───────────── */
const pendingFile = () => path.join(ST.P.data(), 'guides.json');
function pending() { if (L.pending) return L.pending; let l = []; try { l = ST.readJson(pendingFile(), []) || []; } catch { l = []; } const old = now() - 7 * 86400000; L.pending = (Array.isArray(l) ? l : []).filter((g) => g && g.text && g.at > old).slice(-40); return L.pending; }
function savePending() { try { ST.writeAtomic(pendingFile(), JSON.stringify(pending().slice(-40))); } catch {} }
const wrap = (g) => `[Nota desde el Cerebro · ${KIND[g.kind] || 'Guía'}] ${g.text}\n(Es una nota al margen del usuario, escrita mientras trabajas: no hace falta que la contestes ni que pares. Tenla en cuenta desde ahora y sigue con lo que estabas.)`;
/**
 * El usuario deja una nota desde el Cerebro. Si hay una tarea en marcha, entra entre el paso que está dando y el siguiente (los
 * dos motores recogen la cola con takeGuides); si el turno acaba antes, o el agente está en reposo, espera al próximo turno de
 * esa conversación. «recuerda» e «idea» se guardan además en la memoria.
 */
export async function guide({ conv: id = '', text = '', kind = 'guia', by = 'user' } = {}) {
  const k = KIND[kind] ? kind : 'guia'; const clean = scrub(flat(text)).slice(0, 2000); if (!clean) return { error: 'Escribe la nota.' };
  let c = id ? conv(id, false) : null;
  if (!c) c = [...L.convs.values()].filter((x) => x.running).sort((a, b) => b.lastAt - a.lastAt)[0] || null;
  if (!c && !id) c = [...L.convs.values()].filter((x) => x.lastAt).sort((a, b) => b.lastAt - a.lastAt)[0] || null;
  const g = { id: ST.uid(), text: clean, kind: k, at: now(), by: String(by || 'user').slice(0, 80) }; const saved = [];
  if (k === 'recuerda' || k === 'idea') { try { const r = ST.addItem({ text: clean, prov: 'user', conv: c ? c.id : '', ...(k === 'idea' ? { tags: ['idea'] } : {}) }, { by: g.by, src: 'cerebro' }); if (r.ok) saved.push({ where: 'Recuerdos', id: r.item.id, same: !!r.same }); } catch {} }
  let how = 'next_turn';
  if (c && c.running) { c.queue.push(g); how = 'next_step'; }
  else { pending().push({ ...g, conv: c ? c.id : String(id || '') }); savePending(); }
  if (c) beat(c, { k: 'guide', kind: k, how, gid: g.id, x: clean }, clean, { role: 'u', weight: 1, max: 8 });
  else { try { ST.bus.emit('pulse', { c: '', k: 'guide', kind: k, how, gid: g.id, x: clean, t: now(), s: ++L.seq, ideas: [] }); } catch {} }
  return { ok: true, how, conv: c ? c.id : '', id: g.id, saved };
}
/** (bucle clásico, entre dos pasos) las notas que esperaban: salen de la cola y entran en la conversación del modelo */
export function takeGuides(convId) {
  const c = conv(convId, false); if (!c || !c.queue.length) return null; const list = c.queue.splice(0);
  for (const g of list) { try { ST.bus.emit('pulse', { c: c.id, k: 'guide_ok', gid: g.id, t: now(), s: ++L.seq, ideas: [], run: c.running }); } catch {} }
  return { n: list.length, text: list.map(wrap).join('\n\n'), label: list.length === 1 ? 'Nota tuya recibida mientras trabajaba' : list.length + ' notas tuyas recibidas mientras trabajaba' };
}
/** (inicio de turno) las notas que se dejaron con el agente en reposo */
export function turnNotes(convId, { peek = false } = {}) {
  const mine = [], rest = []; for (const g of pending()) { if (!g.conv || g.conv === String(convId || '')) mine.push(g); else rest.push(g); }
  if (!mine.length) return [];
  if (!peek) { L.pending = rest; savePending(); const c = conv(convId, false); for (const g of mine) { try { ST.bus.emit('pulse', { c: c ? c.id : String(convId || ''), k: 'guide_ok', gid: g.id, t: now(), s: ++L.seq, ideas: [] }); } catch {} } }
  return ['Notas que el usuario dejó en el Cerebro mientras no estabas trabajando (tenlas en cuenta en este turno; no hace falta contestarlas una a una):\n' + mine.map((g) => `• [${KIND[g.kind] || 'Guía'}] ${g.text}`).join('\n')];
}

/* ───────────── el agente mueve el Cerebro ───────────── */
export function brainCommand(cmd) { L.brain = { ...cmd, at: now(), s: ++L.seq }; try { ST.bus.emit('brain', L.brain); } catch {} return L.brain; }
export const lastBrain = () => L.brain;
export function _reset() { for (const c of L.convs.values()) if (c.timer) clearTimeout(c.timer); L.convs.clear(); L.seq = 0; L.brain = null; L.pending = null; if (L.sweepT) { clearInterval(L.sweepT); L.sweepT = null; } }

export default { LIVE_BUILD, pulse, snapshot, isRunning, guide, takeGuides, turnNotes, brainCommand, lastBrain, stripData, _reset, _sweep };

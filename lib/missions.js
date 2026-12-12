// lib/missions.js — v61 FRONTERA · Misiones (Plan Mode estilo ChatGPT Work)
// =====================================================================
// Para tareas grandes el agente PROPONE un plan por pasos, el usuario lo
// aprueba («adelante»), y la misión se ejecuta marcando ✅ cada paso con
// check-ins. Todo persiste en el repo (memory/missions/) → cualquier
// dispositivo/sesión puede reanudar exactamente donde quedó.
//
// Lo usan las tools mission_plan / mission_update / mission_status de
// api/admin-ai.js, que inyectan sus helpers GitHub (readJsonFile /
// writeJsonFile) para no duplicar motor. Datos = runtime (no código).
// =====================================================================

const INDEX_PATH = 'memory/missions/index.json';
const DIR = 'memory/missions';
const MAX_INDEX = 60;

function uid() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function nowIso() { return new Date().toISOString(); }
function missionPath(id) { return `${DIR}/${String(id).replace(/[^a-z0-9_-]/gi, '')}.json`; }

const STEP_ICON = { pending: '⬜', doing: '▶️', done: '✅', failed: '❌', skipped: '⏭' };
const MISSION_ICON = { proposed: '📋', active: '🚀', done: '🏁', failed: '💥', cancelled: '🛑' };

/* ---------------- Render (lo que ve el usuario en el chat) ---------------- */

export function renderMission(m, { compact = false } = {}) {
  const head = `${MISSION_ICON[m.status] || '📋'} MISIÓN «${m.title}» — ${m.status.toUpperCase()} (${m.steps.filter(s => s.status === 'done').length}/${m.steps.length} pasos) · id: ${m.id}`;
  if (compact) return head;
  const lines = [head];
  if (m.goal) lines.push(`🎯 ${m.goal}`);
  for (const s of m.steps) {
    lines.push(`${STEP_ICON[s.status] || '⬜'} ${s.n}. ${s.desc}${s.note ? ` — ${s.note}` : ''}`);
  }
  if (m.status === 'proposed') lines.push('⏳ Esperando tu aprobación: di «adelante» (o pide cambios al plan).');
  return lines.join('\n');
}

/* ---------------- Índice ---------------- */

async function readIndex(gh) {
  const idx = await gh.readJsonFile(gh.repo, gh.branch, INDEX_PATH, gh.token, { missions: [] });
  if (!Array.isArray(idx.missions)) idx.missions = [];
  return idx;
}

async function writeIndex(gh, idx, msg) {
  idx.missions = idx.missions.slice(-MAX_INDEX);
  return gh.writeJsonFile(gh.repo, gh.branch, INDEX_PATH, idx, msg, gh.token);
}

function indexEntry(m) {
  return {
    id: m.id, title: m.title, status: m.status,
    steps_total: m.steps.length,
    steps_done: m.steps.filter(s => s.status === 'done').length,
    current: (m.steps.find(s => s.status === 'doing') || {}).n || null,
    ts: m.ts, updated: m.updated,
  };
}

async function syncIndex(gh, m) {
  const idx = await readIndex(gh);
  const i = idx.missions.findIndex(x => x.id === m.id);
  if (i >= 0) idx.missions[i] = indexEntry(m); else idx.missions.push(indexEntry(m));
  await writeIndex(gh, idx, `misión ${m.id}: ${m.status}`);
}

/* ---------------- API principal ---------------- */

export async function createMission(gh, { title, goal = '', steps = [], activate = false, created_by = 'agent' }) {
  const t = String(title || '').trim().slice(0, 140);
  if (!t) return { error: 'title requerido' };
  const list = (Array.isArray(steps) ? steps : []).map(s => String(s?.desc || s || '').trim()).filter(Boolean).slice(0, 30);
  if (!list.length) return { error: 'steps requeridos: array de descripciones de paso (2-12 recomendado)' };
  const m = {
    id: uid(), title: t, goal: String(goal || '').slice(0, 800),
    status: activate ? 'active' : 'proposed',
    steps: list.map((desc, i) => ({ n: i + 1, desc: desc.slice(0, 300), status: 'pending' })),
    log: [{ ts: nowIso(), ev: activate ? 'creada y activada (usuario ya había aprobado)' : 'plan propuesto, esperando aprobación' }],
    created_by, ts: nowIso(), updated: nowIso(),
  };
  if (activate && m.steps.length) m.steps[0].status = 'doing';
  await gh.writeJsonFile(gh.repo, gh.branch, missionPath(m.id), m, `misión nueva: ${t}`, gh.token);
  await syncIndex(gh, m);
  return { ok: true, id: m.id, status: m.status, rendered: renderMission(m) };
}

export async function getMission(gh, id) {
  const m = await gh.readJsonFile(gh.repo, gh.branch, missionPath(id), gh.token, null);
  if (!m || !m.id) return { error: 'misión no encontrada: ' + id };
  return { ok: true, mission: m, rendered: renderMission(m) };
}

export async function listMissions(gh, { status = null } = {}) {
  const idx = await readIndex(gh);
  let list = idx.missions.slice().reverse();
  if (status) list = list.filter(m => m.status === status);
  return { ok: true, missions: list.slice(0, 25) };
}

export async function updateMission(gh, { id, op, n, note = '', desc = '' }) {
  const got = await getMission(gh, id);
  if (got.error) return got;
  const m = got.mission;
  const step = n ? m.steps.find(s => s.n === parseInt(n, 10)) : null;
  const log = (ev) => m.log.push({ ts: nowIso(), ev: String(ev).slice(0, 300) });

  switch (String(op || '')) {
    case 'approve':
      if (m.status !== 'proposed') return { error: `la misión está «${m.status}», no «proposed»` };
      m.status = 'active';
      if (m.steps.length && !m.steps.some(s => s.status === 'doing')) m.steps[0].status = 'doing';
      log('aprobada por el usuario → activa');
      break;
    case 'step_start': {
      if (!step) return { error: 'paso n no encontrado' };
      for (const s of m.steps) if (s.status === 'doing') s.status = 'pending';
      step.status = 'doing';
      log(`paso ${step.n} en curso: ${step.desc.slice(0, 80)}`);
      break;
    }
    case 'step_done': {
      if (!step) return { error: 'paso n no encontrado' };
      step.status = 'done';
      if (note) step.note = String(note).slice(0, 300);
      log(`paso ${step.n} ✅${note ? ' — ' + note.slice(0, 120) : ''}`);
      const next = m.steps.find(s => s.status === 'pending');
      if (next) next.status = 'doing';
      else if (m.steps.every(s => ['done', 'skipped'].includes(s.status))) { m.status = 'done'; log('todos los pasos completados → misión 🏁'); }
      break;
    }
    case 'step_fail': {
      if (!step) return { error: 'paso n no encontrado' };
      step.status = 'failed';
      if (note) step.note = String(note).slice(0, 300);
      log(`paso ${step.n} ❌${note ? ' — ' + note.slice(0, 120) : ''}`);
      break;
    }
    case 'step_skip': {
      if (!step) return { error: 'paso n no encontrado' };
      step.status = 'skipped';
      if (note) step.note = String(note).slice(0, 300);
      log(`paso ${step.n} ⏭`);
      break;
    }
    case 'add_step': {
      if (!desc) return { error: 'desc requerido para add_step' };
      const nn = m.steps.length + 1;
      m.steps.push({ n: nn, desc: String(desc).slice(0, 300), status: 'pending' });
      log(`paso ${nn} añadido`);
      break;
    }
    case 'edit_step': {
      if (!step || !desc) return { error: 'n y desc requeridos para edit_step' };
      step.desc = String(desc).slice(0, 300);
      log(`paso ${step.n} editado`);
      break;
    }
    case 'complete': m.status = 'done'; log('marcada como completada' + (note ? ' — ' + note : '')); break;
    case 'fail': m.status = 'failed'; log('marcada como fallida' + (note ? ' — ' + note : '')); break;
    case 'cancel': m.status = 'cancelled'; log('cancelada' + (note ? ' — ' + note : '')); break;
    case 'note': {
      if (!note) return { error: 'note requerido' };
      log('📝 ' + note);
      break;
    }
    default:
      return { error: 'op desconocida. Usa: approve | step_start | step_done | step_fail | step_skip | add_step | edit_step | complete | fail | cancel | note' };
  }

  m.updated = nowIso();
  m.log = m.log.slice(-80);
  await gh.writeJsonFile(gh.repo, gh.branch, missionPath(m.id), m, `misión ${m.id}: ${op}`, gh.token);
  await syncIndex(gh, m);
  return { ok: true, id: m.id, status: m.status, rendered: renderMission(m) };
}

/* ---------------- Nota de turno (inyección junto al auto-recall) ---------------- */

export async function activeMissionsNote(gh, { budgetMs = 1500 } = {}) {
  try {
    const idx = await Promise.race([
      readIndex(gh),
      new Promise(r => setTimeout(() => r(null), budgetMs)),
    ]);
    if (!idx) return null;
    const act = idx.missions.filter(m => m.status === 'active').slice(-3);
    const prop = idx.missions.filter(m => m.status === 'proposed').slice(-2);
    if (!act.length && !prop.length) return null;
    const lines = [];
    for (const m of act) lines.push(`• 🚀 «${m.title}» (${m.steps_done}/${m.steps_total}, paso actual ${m.current ?? '?'}) — id ${m.id}`);
    for (const m of prop) lines.push(`• 📋 «${m.title}» propuesta SIN aprobar — id ${m.id}`);
    return `🧭 MISIONES EN CURSO (retómalas con mission_status/mission_update; no las repitas desde cero):\n${lines.join('\n')}`;
  } catch { return null; }
}

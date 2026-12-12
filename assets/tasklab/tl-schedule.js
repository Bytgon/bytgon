// assets/tasklab/tl-schedule.js — Bytgon Task Lab 2 · HORARIOS (v202)
// =====================================================================
// La ÚNICA implementación de horarios de Bytgon: la importan el servidor (lib/tl-*.js, api/admin-ai.js,
// api/admin-calendar.js) y el navegador (task-lab.html). Antes había cinco copias del mismo cron de 5 campos
// (admin-cron, admin-ai, task-lab, admin y scheduler-recovery), todas en UTC y todas con el mismo fallo:
// un paso 0 («*/0») dejaba el bucle girando para siempre.
//
// Qué resuelve:
//   · cron de 5 campos VALIDADO (pasos ≥ 1, rangos, nombres JAN-DEC / SUN-SAT, 7 = domingo, atajos @daily…,
//     fechas que no existen nunca como «31 de febrero»), con mensajes en claro;
//   · ZONA HORARIA IANA por tarea: «cada día a las 08:00 de Madrid» sigue siendo las 08:00 de Madrid al cambiar
//     la hora. Política explícita en los cambios: una hora local que no existe (salto de primavera) se ejecuta
//     en el primer instante válido posterior (02:30 → 03:30); una hora local repetida (otoño) se ejecuta UNA vez
//     si la tarea tiene hora fija y en las dos pasadas si es «cada N minutos/horas»;
//   · intervalos anclados (no se desplazan con lo que tarda cada ejecución);
//   · vista previa de las próximas ejecuciones, descripción en lenguaje natural y alta rápida por texto
//     («mañana a las 9», «cada lunes 8:30», «en 20 minutos»).
// Sin dependencias. ES module (el package.json del proyecto es "type":"module").
// =====================================================================

export const TL_SCHEDULE_BUILD = '202.0';

const MIN = 60000, HOUR = 3600000, DAY = 86400000;

/* ───────────────────────── zonas horarias ───────────────────────── */
const _fmt = new Map();
function fmtFor(tz) {
  let f = _fmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    _fmt.set(tz, f);
  }
  return f;
}
export function isValidTz(tz) {
  if (!tz || typeof tz !== 'string') return false;
  if (tz === 'UTC') return true;
  try { fmtFor(tz); return true; } catch { return false; }
}
export const normTz = (tz) => (isValidTz(tz) ? tz : 'UTC');
export function systemTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } }
export function tzList() {
  try { const l = Intl.supportedValuesOf('timeZone'); return l.includes('UTC') ? l : ['UTC', ...l]; } catch { return ['UTC', 'Europe/Madrid', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Mexico_City', 'America/Bogota', 'America/Lima', 'America/Santiago', 'America/Argentina/Buenos_Aires', 'America/Sao_Paulo', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland']; }
}
/** Reloj local {y,mo,d,h,mi,s,dow} de un instante en una zona. */
export function partsAt(ms, tz) {
  let y, mo, d, h, mi, s;
  if (!tz || tz === 'UTC') { const x = new Date(ms); y = x.getUTCFullYear(); mo = x.getUTCMonth() + 1; d = x.getUTCDate(); h = x.getUTCHours(); mi = x.getUTCMinutes(); s = x.getUTCSeconds(); }
  else {
    const o = {}; for (const p of fmtFor(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = +p.value;
    y = o.year; mo = o.month; d = o.day; h = o.hour === 24 ? 0 : o.hour; mi = o.minute; s = o.second;
  }
  return { y, mo, d, h, mi, s, dow: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() };
}
/** Desfase en ms de la zona en ese instante (local = utc + desfase). */
export function offsetAt(ms, tz) {
  if (!tz || tz === 'UTC') return 0;
  const p = partsAt(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}
/** Reloj local «sin zona» (ms como si fuera UTC) → instantes reales. 0 instantes válidos = hora que no existe (salto):
 *  se devuelve el instante desplazado hacia delante y gap:true. 2 instantes = hora repetida (otoño), en orden. */
export function naiveToUtc(naiveMs, tz) {
  if (!tz || tz === 'UTC') return { instants: [naiveMs], gap: false };
  const before = offsetAt(naiveMs - 26 * HOUR, tz), after = offsetAt(naiveMs + 26 * HOUR, tz);
  const offs = before === after ? [before] : [before, after];
  const mid = offsetAt(naiveMs - before, tz); if (!offs.includes(mid)) offs.push(mid);
  const ok = [];
  for (const o of offs) { const c = naiveMs - o; if (offsetAt(c, tz) === o && !ok.includes(c)) ok.push(c); }
  ok.sort((a, b) => a - b);
  if (ok.length) return { instants: ok, gap: false };
  return { instants: [naiveMs - before], gap: true };
}
/** Fecha y hora de pared en una zona → instante (el primero si la hora se repite). */
export function zonedTime(y, mo, d, h = 0, mi = 0, tz = 'UTC') { return naiveToUtc(Date.UTC(y, mo - 1, d, h, mi, 0, 0), normTz(tz)).instants[0]; }
/** ¿Hay un cambio de hora en la zona entre dos instantes? */
export function hasTransition(aMs, bMs, tz) { return !!tz && tz !== 'UTC' && offsetAt(aMs, tz) !== offsetAt(bMs, tz); }
/** Desfase legible: «UTC+1», «UTC−3:30». */
export function offsetLabel(ms, tz) {
  const o = Math.round(offsetAt(ms, normTz(tz)) / MIN); if (!o) return 'UTC';
  const a = Math.abs(o), hh = Math.floor(a / 60), mm = a % 60;
  return 'UTC' + (o > 0 ? '+' : '−') + hh + (mm ? ':' + String(mm).padStart(2, '0') : '');
}

/* ───────────────────────── cron ───────────────────────── */
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DOWS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MACROS = { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' };
const FIELDS = [
  { n: 'minuto', min: 0, max: 59, top: 59 },
  { n: 'hora', min: 0, max: 23, top: 23 },
  { n: 'día del mes', min: 1, max: 31, top: 31 },
  { n: 'mes', min: 1, max: 12, top: 12, names: MONTHS },
  { n: 'día de la semana', min: 0, max: 7, top: 6, names: DOWS },
];
export class CronError extends Error { constructor(m) { super(m); this.name = 'CronError'; } }

function parseField(raw, f, idx) {
  if (raw === '*' || raw === '?') return { any: true, vals: null, set: null, stepped: false };
  const set = new Set(); let stepped = false;
  const val = (s) => {
    const k = String(s).toLowerCase();
    if (f.names && Object.prototype.hasOwnProperty.call(f.names, k)) return f.names[k];
    if (!/^\d{1,4}$/.test(s)) throw new CronError(`Campo «${f.n}»: «${s}» no es un valor válido`);
    return parseInt(s, 10);
  };
  for (const part of String(raw).split(',')) {
    if (!part) throw new CronError(`Campo «${f.n}»: sobra una coma en «${raw}»`);
    const sl = part.split('/');
    if (sl.length > 2) throw new CronError(`Campo «${f.n}»: «${part}» tiene más de una barra`);
    let step = 1;
    if (sl.length === 2) {
      if (!/^\d{1,4}$/.test(sl[1])) throw new CronError(`Campo «${f.n}»: el paso «${sl[1]}» no es un número`);
      step = parseInt(sl[1], 10);
      if (step < 1) throw new CronError(`Campo «${f.n}»: el paso tiene que ser 1 o mayor (has puesto ${sl[1]})`);
      stepped = true;
    }
    const range = sl[0]; let lo, hi;
    if (range === '*' || range === '?' || range === '') {
      if (range === '' ) throw new CronError(`Campo «${f.n}»: falta el valor antes de la barra en «${part}»`);
      lo = f.min; hi = f.top;
    } else if (range.includes('-')) {
      const seg = range.split('-');
      if (seg.length !== 2 || seg[0] === '' || seg[1] === '') throw new CronError(`Campo «${f.n}»: el rango «${range}» no es válido`);
      lo = val(seg[0]); hi = val(seg[1]);
    } else { lo = val(range); hi = sl.length === 2 ? f.top : lo; }
    if (lo < f.min || lo > f.max || hi < f.min || hi > f.max) throw new CronError(`Campo «${f.n}»: fuera de rango (admite de ${f.min} a ${f.max})`);
    if (lo > hi) throw new CronError(`Campo «${f.n}»: el rango «${range}» va al revés`);
    for (let v = lo; v <= hi; v += step) set.add(idx === 4 && v === 7 ? 0 : v);
  }
  if (!set.size) throw new CronError(`Campo «${f.n}»: no selecciona ningún valor`);
  return { any: false, vals: [...set].sort((a, b) => a - b), set, stepped };
}

/** Analiza y valida un cron de 5 campos. Lanza CronError con un mensaje en claro. */
export function parseCron(expr) {
  let s = String(expr == null ? '' : expr).trim().replace(/\s+/g, ' ');
  if (!s) throw new CronError('El cron está vacío');
  if (s.length > 200) throw new CronError('El cron es demasiado largo');
  if (s[0] === '@') { const m = MACROS[s.toLowerCase()]; if (!m) throw new CronError(`Atajo desconocido «${s}» (valen @hourly, @daily, @weekly, @monthly, @yearly)`); s = m; }
  const parts = s.split(' ');
  if (parts.length !== 5) throw new CronError(`El cron necesita 5 campos (minuto hora día mes día-de-la-semana) y tiene ${parts.length}`);
  const f = parts.map((p, i) => parseField(p, FIELDS[i], i));
  const c = { expr: s, min: f[0], hour: f[1], dom: f[2], mon: f[3], dow: f[4] };
  /* «por progreso» (cada N minutos/horas) frente a «hora fija»: decide qué pasa en la hora repetida de otoño */
  c.hourWild = f[1].any || f[1].stepped;
  if (nextNaive(c, Date.UTC(2024, 0, 1), true) == null) throw new CronError('Esa combinación de día y mes no ocurre nunca (por ejemplo, un 31 en un mes de 30 días)');
  return c;
}
export function isValidCron(expr) { try { parseCron(expr); return true; } catch { return false; } }

function dayOk(c, d) {
  const domOk = c.dom.any || c.dom.set.has(d.getUTCDate());
  const dowOk = c.dow.any || c.dow.set.has(d.getUTCDay());
  if (!c.dom.any && !c.dow.any) return domOk || dowOk;   /* cron clásico: los dos restringidos = uno U otro */
  return domOk && dowOk;
}
/** Siguiente coincidencia en reloj «sin zona» (ms como UTC). inclusive: vale el propio minuto de partida. */
function nextNaive(c, fromNaive, inclusive) {
  let t = Math.floor(fromNaive / MIN) * MIN;
  if (!inclusive || t < fromNaive) t += MIN;
  const d = new Date(t); const limit = t + 10 * 366 * DAY;
  for (let guard = 0; guard < 8000; guard++) {
    if (d.getTime() > limit) return null;
    if (!c.mon.any && !c.mon.set.has(d.getUTCMonth() + 1)) { d.setUTCMonth(d.getUTCMonth() + 1, 1); d.setUTCHours(0, 0, 0, 0); continue; }
    if (!dayOk(c, d)) { d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(0, 0, 0, 0); continue; }
    if (!c.hour.any && !c.hour.set.has(d.getUTCHours())) {
      const h = d.getUTCHours(); const nh = c.hour.vals.find((v) => v > h);
      if (nh === undefined) { d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(0, 0, 0, 0); } else d.setUTCHours(nh, 0, 0, 0);
      continue;
    }
    if (!c.min.any && !c.min.set.has(d.getUTCMinutes())) {
      const m = d.getUTCMinutes(); const nm = c.min.vals.find((v) => v > m);
      if (nm === undefined) d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0); else d.setUTCMinutes(nm, 0, 0);
      continue;
    }
    return d.getTime();
  }
  return null;
}
/* barrido con cambios de hora cerca: reúne candidatos y se queda con el instante más temprano posterior a fromMs */
function scanTz(c, naiveStart, inclusive, fromMs, tz) {
  let naive = naiveStart, best = null, first = null;
  for (let i = 0; i < 4000; i++) {
    const n = nextNaive(c, naive, inclusive); if (n == null) break;
    if (first != null && n > first + 5 * HOUR) break;
    const r = naiveToUtc(n, tz);
    const usable = c.hourWild ? r.instants : r.instants.slice(0, 1);
    for (const u of usable) if (u > fromMs) { if (first == null) first = n; if (best == null || u < best) best = u; }
    naive = n; inclusive = false;
  }
  return best;
}
/** Próximo instante (ms) estrictamente posterior a fromMs en el que toca el cron, en la zona dada. null = nunca. */
export function cronNext(cron, fromMs, tz = 'UTC') {
  const c = typeof cron === 'string' ? parseCron(cron) : cron; tz = normTz(tz);
  if (tz === 'UTC') return nextNaive(c, fromMs, false);
  const off = offsetAt(fromMs, tz);
  const calm = offsetAt(fromMs - 4 * HOUR, tz) === off && offsetAt(fromMs + 30 * HOUR, tz) === off;
  if (calm) {
    const naive = fromMs + off; const n = nextNaive(c, naive, false);
    if (n == null) return null;
    if (n - naive <= 24 * HOUR) return n - off;
    if (!hasTransition(n - off - 30 * HOUR, n - off + 30 * HOUR, tz)) return naiveToUtc(n, tz).instants[0];
    return scanTz(c, n, true, fromMs, tz);
  }
  const minOff = Math.min(off, offsetAt(fromMs - 4 * HOUR, tz), offsetAt(fromMs + 30 * HOUR, tz));
  return scanTz(c, fromMs + minOff - 3 * HOUR, true, fromMs, tz);
}

/* ───────────────────────── horarios de tarea ───────────────────────── */
export const MIN_INTERVAL_S = 60;
/** Siguiente instante de un intervalo anclado, estrictamente posterior a fromMs. */
export function intervalNext(sched, fromMs) {
  const step = Math.max(MIN_INTERVAL_S, Math.round(Number(sched && sched.interval_seconds) || 0)) * 1000;
  const anchor = Date.parse((sched && sched.anchor) || '');
  if (!isFinite(anchor)) return fromMs + step;
  if (fromMs < anchor) return anchor;
  return anchor + (Math.floor((fromMs - anchor) / step) + 1) * step;
}
/** Próxima ejecución (ms) estrictamente posterior a fromMs. null si no hay más. */
export function nextRun(sched, fromMs = Date.now()) {
  if (!sched || typeof sched !== 'object') return null;
  if (sched.kind === 'once') { const t = Date.parse(sched.run_at || ''); return isFinite(t) && t > fromMs ? t : null; }
  if (sched.kind === 'interval') return intervalNext(sched, fromMs);
  if (sched.kind === 'cron') { try { return cronNext(sched.cron, fromMs, sched.tz || 'UTC'); } catch { return null; } }
  return null;
}
/** Hasta `count` próximas ejecuciones (ms) posteriores a fromMs, sin pasar de untilMs. */
export function nextRuns(sched, count = 5, fromMs = Date.now(), untilMs = Infinity) {
  const out = []; let t = fromMs; let c = null;
  if (sched && sched.kind === 'cron') { try { c = parseCron(sched.cron); } catch { return out; } }
  for (let i = 0; i < count; i++) {
    const n = c ? cronNext(c, t, sched.tz || 'UTC') : nextRun(sched, t);
    if (n == null || n > untilMs) break;
    out.push(n); t = n;
    if (sched.kind === 'once') break;
  }
  return out;
}
/** Ejecuciones dentro de [fromMs, toMs] (para pintar calendarios). Devuelve {times, more}. */
export function occurrencesBetween(sched, fromMs, toMs, cap = 400) {
  const times = []; if (!sched) return { times, more: false };
  if (sched.kind === 'once') { const t = Date.parse(sched.run_at || ''); if (isFinite(t) && t >= fromMs && t <= toMs) times.push(t); return { times, more: false }; }
  let c = null; if (sched.kind === 'cron') { try { c = parseCron(sched.cron); } catch { return { times, more: false }; } }
  let t = fromMs - 1;
  while (times.length < cap) {
    const n = c ? cronNext(c, t, sched.tz || 'UTC') : intervalNext(sched, t);
    if (n == null || n > toMs) return { times, more: false };
    times.push(n); t = n;
  }
  return { times, more: true };
}
/** Identificador estable de una ocurrencia: la misma hora prevista da siempre el mismo id (clave de idempotencia). */
export function occurrenceId(taskId, whenMs) { return String(taskId) + '@' + new Date(Math.floor(whenMs / 1000) * 1000).toISOString().replace(/\.000Z$/, 'Z'); }

/**
 * Valida y normaliza un horario. No lanza: devuelve { ok, schedule, errors[], warnings[], next[] (ISO) }.
 * opts: { now, tz (zona por defecto de quien lo crea), allowPast (para editar una tarea ya ejecutada) }
 */
export function validateSchedule(input, opts = {}) {
  const now = opts.now != null ? +opts.now : Date.now();
  const errors = [], warnings = []; const s = (input && typeof input === 'object') ? input : {};
  const tzIn = s.tz || opts.tz || 'UTC';
  if (s.tz && !isValidTz(s.tz)) errors.push(`La zona horaria «${s.tz}» no existe`);
  const tz = normTz(tzIn);
  let schedule = null;
  if (s.kind === 'once') {
    const t = Date.parse(s.run_at || '');
    if (!isFinite(t)) errors.push('Falta la fecha y la hora');
    else {
      if (!opts.allowPast && t < now - 90 * 1000) errors.push('Esa fecha ya ha pasado');
      else if (t > now + 5 * 366 * DAY) warnings.push('La fecha queda a más de cinco años');
      schedule = { kind: 'once', run_at: new Date(Math.floor(t / 1000) * 1000).toISOString(), tz };
    }
  } else if (s.kind === 'interval') {
    const sec = Math.round(Number(s.interval_seconds));
    if (!isFinite(sec) || sec <= 0) errors.push('Indica cada cuánto se repite');
    else if (sec < MIN_INTERVAL_S) errors.push('El intervalo mínimo es de 1 minuto');
    else if (sec > 366 * 86400) errors.push('El intervalo máximo es de un año');
    else {
      let anchor = Date.parse(s.anchor || ''); if (!isFinite(anchor)) anchor = now + sec * 1000;
      schedule = { kind: 'interval', interval_seconds: sec, anchor: new Date(Math.floor(anchor / 1000) * 1000).toISOString(), tz };
      if (sec < 300) warnings.push('Un intervalo tan corto con el agente puede gastar mucho: revisa el presupuesto');
    }
  } else if (s.kind === 'cron') {
    try {
      const c = parseCron(s.cron); schedule = { kind: 'cron', cron: c.expr, tz };
      const a = cronNext(c, now, tz), b = a != null ? cronNext(c, a, tz) : null;
      if (a == null) errors.push('Ese cron no vuelve a ocurrir');
      else if (b != null && b - a < 5 * MIN) warnings.push('Se ejecutará con mucha frecuencia (menos de 5 minutos entre ejecuciones)');
    } catch (e) { errors.push(e instanceof CronError ? e.message : 'Cron no válido'); }
  } else errors.push('Elige cuándo: una vez, cada cierto tiempo o un horario que se repite');
  const ok = !errors.length && !!schedule;
  const next = ok ? nextRuns(schedule, opts.preview || 5, schedule.kind === 'once' ? Date.parse(schedule.run_at) - 1 : now).map((t) => new Date(t).toISOString()) : [];
  return { ok, schedule: ok ? schedule : null, errors, warnings, next };
}

/* ───────────────────────── constructor de repeticiones (sin escribir cron) ───────────────────────── */
/** { every:'day'|'weekdays'|'week'|'month'|'hour', time:'HH:MM', days:[0-6], dom:1-31, minute } → cron de 5 campos */
export function buildCron(r) {
  const [hh, mm] = String(r.time || '09:00').split(':').map((x) => parseInt(x, 10));
  const h = Math.min(23, Math.max(0, hh || 0)), m = Math.min(59, Math.max(0, mm || 0));
  if (r.every === 'hour') return `${Math.min(59, Math.max(0, parseInt(r.minute, 10) || 0))} * * * *`;
  if (r.every === 'weekdays') return `${m} ${h} * * 1-5`;
  if (r.every === 'week') { const days = [...new Set((r.days || []).map(Number).filter((d) => d >= 0 && d <= 6))].sort((a, b) => a - b); return `${m} ${h} * * ${days.length ? days.join(',') : '1'}`; }
  if (r.every === 'month') { const dom = String(r.dom) === 'L' ? '28-31' : Math.min(31, Math.max(1, parseInt(r.dom, 10) || 1)); return `${m} ${h} ${dom} * *`; }
  return `${m} ${h} * * *`;
}
/** Intenta leer un cron como repetición sencilla (lo contrario de buildCron). null si es un cron «avanzado». */
export function readCron(expr) {
  let c; try { c = parseCron(expr); } catch { return null; }
  const one = (f) => !f.any && f.vals.length === 1 && !f.stepped;
  if (c.hour.any && one(c.min) && c.dom.any && c.mon.any && c.dow.any) return { every: 'hour', minute: c.min.vals[0] };
  if (!one(c.min) || !one(c.hour) || !c.mon.any) return null;
  const time = String(c.hour.vals[0]).padStart(2, '0') + ':' + String(c.min.vals[0]).padStart(2, '0');
  if (c.dom.any && c.dow.any) return { every: 'day', time };
  if (c.dom.any && !c.dow.any) { const d = c.dow.vals; if (d.join(',') === '1,2,3,4,5') return { every: 'weekdays', time }; return { every: 'week', time, days: d }; }
  if (!c.dom.any && c.dow.any && c.dom.vals.length === 1) return { every: 'month', time, dom: c.dom.vals[0] };
  return null;
}

/* ───────────────────────── textos ───────────────────────── */
const DOW_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const DOW_ES_S = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
export function cityOf(tz) { return !tz || tz === 'UTC' ? 'UTC' : String(tz).split('/').pop().replace(/_/g, ' '); }
export function fmtDuration(sec) {
  sec = Math.round(Number(sec) || 0);
  if (sec % 86400 === 0) { const n = sec / 86400; return n === 1 ? 'día' : n + ' días'; }
  if (sec % 3600 === 0) { const n = sec / 3600; return n === 1 ? 'hora' : n + ' horas'; }
  if (sec % 60 === 0) { const n = sec / 60; return n === 1 ? 'minuto' : n + ' minutos'; }
  return sec + ' s';
}
/** Fecha y hora legibles en una zona. */
export function fmtWhen(ms, tz = 'UTC', { withDate = true, withYear = 'auto', weekday = true, seconds = false } = {}) {
  if (ms == null || !isFinite(ms)) return '—';
  const p = partsAt(ms, normTz(tz)); const time = String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0') + (seconds ? ':' + String(p.s).padStart(2, '0') : '');
  if (!withDate) return time;
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const yNow = partsAt(Date.now(), normTz(tz)).y; const showY = withYear === true || (withYear === 'auto' && p.y !== yNow);
  return (weekday ? DOW_ES_S[p.dow] + ' ' : '') + p.d + ' ' + MES[p.mo - 1] + (showY ? ' ' + p.y : '') + ', ' + time;
}
/** Descripción en lenguaje natural de un horario. */
export function describe(sched, { withTz = true } = {}) {
  if (!sched || typeof sched !== 'object') return '—';
  const tz = normTz(sched.tz || 'UTC'); const zone = withTz ? ' (' + cityOf(tz) + ')' : '';
  if (sched.kind === 'once') { const t = Date.parse(sched.run_at || ''); return isFinite(t) ? 'Una vez · ' + fmtWhen(t, tz) + zone : 'Una vez'; }
  if (sched.kind === 'interval') return 'Cada ' + fmtDuration(sched.interval_seconds);
  if (sched.kind === 'cron') {
    const r = readCron(sched.cron);
    if (!r) return 'Cron ' + String(sched.cron || '').trim() + zone;
    if (r.every === 'hour') return 'Cada hora, en el minuto ' + String(r.minute).padStart(2, '0');
    if (r.every === 'day') return 'Cada día a las ' + r.time + zone;
    if (r.every === 'weekdays') return 'De lunes a viernes a las ' + r.time + zone;
    if (r.every === 'week') { const names = r.days.map((d) => DOW_ES[d]); return (names.length === 1 ? 'Cada ' + names[0] : 'Cada ' + names.slice(0, -1).join(', ') + ' y ' + names[names.length - 1]) + ' a las ' + r.time + zone; }
    if (r.every === 'month') return 'El día ' + r.dom + ' de cada mes a las ' + r.time + zone;
  }
  return '—';
}

/* ───────────────────────── alta rápida por texto ───────────────────────── */
const NUM_ES = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20, treinta: 30, media: 0.5, medio: 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, half: 0.5 };
const DOW_WORDS = { domingo: 0, domingos: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6, sabados: 6, sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const MONTH_WORDS = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12, january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const strip = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
const UNIT_S = (u) => /^(s|seg|segs|segundo|segundos|sec|secs|second|seconds)$/.test(u) ? 1 : /^(m|min|mins|minuto|minutos|minute|minutes)$/.test(u) ? 60 : /^(h|hr|hrs|hora|horas|hour|hours)$/.test(u) ? 3600 : /^(d|dia|dias|day|days)$/.test(u) ? 86400 : /^(semana|semanas|week|weeks)$/.test(u) ? 604800 : 0;
const numOf = (w) => (/^\d+([.,]\d+)?$/.test(w) ? parseFloat(w.replace(',', '.')) : NUM_ES[w]);
/* hora: «9», «9:30», «9.30», «9h», «21h30», «9am», «9 pm», «9 de la mañana/tarde/noche», «mediodía», «medianoche» */
const TIME_RE = '(?:(mediodia|medianoche|noon|midnight)|(\\d{1,2})(?:\\s*[:.h]\\s*(\\d{2}))?\\s*(h|hs|horas)?\\s*(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)?(?:\\s*de la\\s+(manana|tarde|noche|madrugada))?)';
function readTime(m, i) {
  if (m[i]) return /mediodia|noon/.test(m[i]) ? { h: 12, mi: 0 } : { h: 0, mi: 0 };
  let h = parseInt(m[i + 1], 10); const mi = m[i + 2] ? parseInt(m[i + 2], 10) : 0;
  const ap = (m[i + 4] || '').replace(/[.\s]/g, ''); const part = m[i + 5] || '';
  if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0;
  if ((part === 'tarde' || part === 'noche') && h < 12) h += 12;
  if (part === 'madrugada' && h === 12) h = 0;
  if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) return null;
  return { h, mi };
}
/**
 * Lee una frase y saca de ella el horario. Devuelve { schedule, rest, label } o null si no reconoce un cuándo.
 * `rest` es la frase sin la parte del horario (sirve de nombre e instrucción). Solo patrones inequívocos.
 */
export function parseQuick(text, { now = Date.now(), tz = 'UTC' } = {}) {
  const raw = String(text || '').trim(); if (!raw) return null;
  tz = normTz(tz);
  const low = strip(raw.toLowerCase());
  const cut = (m) => (raw.slice(0, m.index) + ' ' + raw.slice(m.index + m[0].length)).replace(/\s{2,}/g, ' ').replace(/^[\s,;:.\-–]+|[\s,;:\-–]+$/g, '').trim();
  const P = partsAt(now, tz);
  const at = (y, mo, d, t) => zonedTime(y, mo, d, t.h, t.mi, tz);
  const addDays = (n) => { const x = new Date(Date.UTC(P.y, P.mo - 1, P.d + n)); return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, d: x.getUTCDate() }; };
  const once = (ms, m) => ({ schedule: { kind: 'once', run_at: new Date(ms).toISOString(), tz }, rest: cut(m) });
  const cron = (expr, m) => ({ schedule: { kind: 'cron', cron: expr, tz }, rest: cut(m) });
  let m;
  /* cada N unidades · «cada hora» · «cada media hora» */
  if ((m = low.match(/\b(?:cada|every)\s+(\d+(?:[.,]\d+)?|[a-z]+)?\s*(segundos?|seg|secs?|seconds?|minutos?|mins?|minutes?|horas?|hrs?|hours?|dias?|days?|semanas?|weeks?)\b(?!\s+(?:a las|at)\b)/))) {
    const n = m[1] ? numOf(m[1]) : 1; const u = UNIT_S(m[2]);
    if (n && u && !(m[1] && numOf(m[1]) === undefined)) { const sec = Math.round(n * u); if (sec >= MIN_INTERVAL_S) return { schedule: { kind: 'interval', interval_seconds: sec, anchor: new Date(now + sec * 1000).toISOString(), tz }, rest: cut(m) }; }
  }
  /* de lunes a viernes a las H · entre semana */
  if ((m = low.match(new RegExp('\\b(?:de lunes a viernes|entre semana|los dias laborables|dias laborables|weekdays|on weekdays|every weekday)\\b(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?')))) { const t = m[1] || m[2] ? readTime(m, 1) : { h: 9, mi: 0 }; if (t) return cron(`${t.mi} ${t.h} * * 1-5`, m); }
  /* cada lunes [y miércoles] a las H · todos los lunes */
  if ((m = low.match(new RegExp('\\b(?:cada|todos los|los|every)\\s+((?:(?:domingos?|lunes|martes|miercoles|jueves|viernes|sabados?|sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?(?:\\s*(?:,|y|e|and)\\s*)?)+)(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?')))) {
    const days = [...new Set((m[1].match(/[a-z]+/g) || []).map((w) => DOW_WORDS[w.replace(/s$/, '')] ?? DOW_WORDS[w]).filter((d) => d !== undefined))].sort((a, b) => a - b);
    const t = m[2] || m[3] ? readTime(m, 2) : { h: 9, mi: 0 };
    if (days.length && t) return cron(`${t.mi} ${t.h} * * ${days.join(',')}`, m);
  }
  /* cada día / todos los días / a diario a las H */
  if ((m = low.match(new RegExp('\\b(?:cada dia|todos los dias|a diario|diariamente|daily|every day|each day)\\b(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?')))) { const t = m[1] || m[2] ? readTime(m, 1) : { h: 9, mi: 0 }; if (t) return cron(`${t.mi} ${t.h} * * *`, m); }
  /* cada mes el día D a las H · el día D de cada mes */
  if ((m = low.match(new RegExp('\\b(?:cada mes|todos los meses|mensualmente|monthly|every month)(?:\\s*(?:el|on the)?\\s*(?:dia\\s*)?(\\d{1,2}))?(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?'))) || (m = low.match(new RegExp('\\bel dia (\\d{1,2}) de cada mes(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?')))) {
    const dom = m[1] ? parseInt(m[1], 10) : 1; const t = m[2] || m[3] ? readTime(m, 2) : { h: 9, mi: 0 };
    if (dom >= 1 && dom <= 31 && t) return cron(`${t.mi} ${t.h} ${dom} * *`, m);
  }
  /* cada semana (sin día): el mismo día de la semana de hoy */
  if ((m = low.match(new RegExp('\\b(?:cada semana|semanalmente|weekly|every week)\\b(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?')))) { const t = m[1] || m[2] ? readTime(m, 1) : { h: 9, mi: 0 }; if (t) return cron(`${t.mi} ${t.h} * * ${P.dow}`, m); }
  /* en N unidades · dentro de N unidades · in N units */
  if ((m = low.match(/\b(?:en|dentro de|in)\s+(\d+(?:[.,]\d+)?|[a-z]+)\s*(segundos?|seg|secs?|seconds?|minutos?|mins?|minutes?|horas?|hrs?|hours?|dias?|days?|semanas?|weeks?)\b/))) {
    const n = numOf(m[1]); const u = UNIT_S(m[2]);
    if (n && u) return once(now + Math.max(60, Math.round(n * u)) * 1000, m);
  }
  /* hoy / mañana / pasado mañana [a las H] · esta tarde/noche */
  if ((m = low.match(new RegExp('\\b(pasado manana|manana|hoy|esta noche|esta tarde|tomorrow|today|tonight)\\b(?:\\s*(?:a las|a la|at|por la manana a las|por la tarde a las)?\\s*' + TIME_RE + ')?')))) {
    const w = m[1]; const off = w === 'pasado manana' ? 2 : (w === 'manana' || w === 'tomorrow') ? 1 : 0;
    let t = m[2] || m[3] ? readTime(m, 2) : null;
    if (t && /tarde|noche|tonight/.test(w) && t.h < 12) t = { h: t.h + 12, mi: t.mi };
    if (!t) t = /noche|tonight/.test(w) ? { h: 21, mi: 0 } : /tarde/.test(w) ? { h: 17, mi: 0 } : { h: 9, mi: 0 };
    const dd = addDays(off); let ms = at(dd.y, dd.mo, dd.d, t);
    if (off === 0 && ms <= now) { if (!(m[2] || m[3])) ms = now + HOUR; else return null; }
    return once(ms, m);
  }
  /* el lunes [a las H] · el próximo viernes */
  if ((m = low.match(new RegExp('\\b(?:el|este|el proximo|proximo|next|on)\\s+(domingo|lunes|martes|miercoles|jueves|viernes|sabado|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\\b(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?')))) {
    const dow = DOW_WORDS[m[1]]; const t = m[2] || m[3] ? readTime(m, 2) : { h: 9, mi: 0 };
    if (t) { let add = (dow - P.dow + 7) % 7; let dd = addDays(add); let ms = at(dd.y, dd.mo, dd.d, t); if (ms <= now) { dd = addDays(add + 7); ms = at(dd.y, dd.mo, dd.d, t); } return once(ms, m); }
  }
  /* el 25 de diciembre [de 2027] [a las H] · 25/12[/2027] [a las H] · una fecha que no existe no se reinterpreta: null */
  const realDate = (y, mo, d) => { const x = new Date(Date.UTC(y, mo - 1, d)); return x.getUTCMonth() === mo - 1 && x.getUTCDate() === d; };
  if ((m = low.match(new RegExp('\\b(?:el\\s+)?(\\d{1,2})\\s+de\\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\\s+de\\s+(\\d{4}))?(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?')))) {
    const d = parseInt(m[1], 10), mo = MONTH_WORDS[m[2]]; let y = m[3] ? parseInt(m[3], 10) : P.y; const t = m[4] || m[5] ? readTime(m, 4) : { h: 9, mi: 0 };
    if (!t) return null;
    if (!m[3] && (!realDate(y, mo, d) || at(y, mo, d, t) <= now)) y += 1;
    if (!realDate(y, mo, d)) return null;
    const ms = at(y, mo, d, t); return ms > now ? once(ms, m) : null;
  }
  if ((m = low.match(new RegExp('\\b(?:el\\s+)?(\\d{1,2})[/-](\\d{1,2})(?:[/-](\\d{2,4}))?(?:\\s*(?:a las|a la|at)?\\s*' + TIME_RE + ')?')))) {
    const d = parseInt(m[1], 10), mo = parseInt(m[2], 10); let y = m[3] ? parseInt(m[3], 10) : P.y; if (y < 100) y += 2000; const t = m[4] || m[5] ? readTime(m, 4) : { h: 9, mi: 0 };
    if (!t || mo < 1 || mo > 12) return null;
    if (!m[3] && (!realDate(y, mo, d) || at(y, mo, d, t) <= now)) y += 1;
    if (!realDate(y, mo, d)) return null;
    const ms = at(y, mo, d, t); return ms > now ? once(ms, m) : null;
  }
  /* el día 25 [a las H] · el 25 a las H (de este mes o del siguiente). Un número suelto («el 3 por ciento») no es una fecha. */
  if ((m = low.match(new RegExp('\\bel dia (\\d{1,2})\\b(?!\\s+de\\s+cada)(?:\\s*(?:a las|a la|at)\\s*' + TIME_RE + ')?'))) || (m = low.match(new RegExp('\\bel (\\d{1,2})\\s+(?:a las|a la|at)\\s*' + TIME_RE)))) {
    const d = parseInt(m[1], 10); const t = m[2] || m[3] ? readTime(m, 2) : { h: 9, mi: 0 };
    if (t && d >= 1 && d <= 31) { for (let k = 0; k < 3; k++) { const x = new Date(Date.UTC(P.y, P.mo - 1 + k, d)); if (x.getUTCDate() !== d) continue; const ms = at(x.getUTCFullYear(), x.getUTCMonth() + 1, d, t); if (ms > now) return once(ms, m); } }
    return null;
  }
  /* a las H (hoy si aún no ha pasado; si no, mañana) */
  if ((m = low.match(new RegExp('\\b(?:a las|a la|at)\\s+' + TIME_RE)))) {
    const t = readTime(m, 1);
    if (t) { let ms = at(P.y, P.mo, P.d, t); if (ms <= now) { const dd = addDays(1); ms = at(dd.y, dd.mo, dd.d, t); } return once(ms, m); }
  }
  return null;
}

export default { TL_SCHEDULE_BUILD, isValidTz, normTz, systemTz, tzList, partsAt, offsetAt, naiveToUtc, zonedTime, hasTransition, offsetLabel, CronError, parseCron, isValidCron, cronNext, intervalNext, nextRun, nextRuns, occurrencesBetween, occurrenceId, validateSchedule, buildCron, readCron, cityOf, fmtDuration, fmtWhen, describe, parseQuick, MIN_INTERVAL_S };

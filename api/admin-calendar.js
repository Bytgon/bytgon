// /api/admin-calendar.js — v1 "Planner Calendar bridge"
// Conecta el planificador de Bytgon con tus calendarios personales, SIN tocar
// el scheduler (admin-cron.js sigue siendo el motor). Dos direcciones:
//   · EXPORT  → un feed .ics (webcal) suscribible con TODAS tus tareas cron:
//               añádelo a Google/Apple/Outlook y verás Bytgon en tu calendario.
//   · IMPORT  → suscríbete a los .ics de tus calendarios (la "dirección secreta
//               en formato iCal" de Google, etc.); Bytgon los lee y los muestra
//               en el planner para que planifiques alrededor de tus eventos.
//
// Almacenamiento de fuentes externas: .skills/calendars.json (en el repo).
// Auth: Firebase ID token + ADMIN_EMAILS (igual que admin-cron/admin-repo),
// salvo la descarga del .ics propio (action=ics) que va por ?token= porque la
// piden apps de calendario que no envían cabeceras (token = CRON_SECRET).
//
// GET  ?action=ics&token=...            → text/calendar (feed suscribible)
// GET  ?action=ics_url                  → { url, webcal } (admin) para suscribir
// GET  ?action=sources                  → { sources:[...] } (admin)
// GET  ?action=events&days=30           → { events:[...] } eventos externos combinados (admin)
// POST { action:'add_source', url, name?, color? }   (admin)
// POST { action:'remove_source', id }                (admin)
// POST { action:'preview', url }        → parse rápido de un .ics remoto sin guardarlo (admin)

export const config = { runtime: 'nodejs', maxDuration: 30 };

const SOURCES_PATH = '.skills/calendars.json';
const SCHED_PATH = '.skills/scheduled.json';

/* ---------------- Firebase verify (idéntico al resto de endpoints admin) ---------------- */
let _keysCache = { at: 0, keys: null };
async function getGoogleKeys() {
  const now = Date.now();
  if (_keysCache.keys && now - _keysCache.at < 3600_000) return _keysCache.keys;
  const r = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('Cannot fetch Google public keys');
  const keys = await r.json(); _keysCache = { at: now, keys }; return keys;
}
function b64urlToBuf(s){ s=s.replace(/-/g,'+').replace(/_/g,'/'); while(s.length%4) s+='='; return Buffer.from(s,'base64'); }
async function verifyFirebaseIdToken(idToken, projectId) {
  const p = idToken.split('.'); if (p.length !== 3) throw new Error('Malformed token');
  const header = JSON.parse(b64urlToBuf(p[0]).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(p[1]).toString('utf8'));
  const keys = await getGoogleKeys(); const cert = keys[header.kid];
  if (!cert) throw new Error('Unknown key id');
  const { createPublicKey, createVerify } = await import('node:crypto');
  const v = createVerify('RSA-SHA256'); v.update(p[0]+'.'+p[1]); v.end();
  if (!v.verify(createPublicKey(cert), b64urlToBuf(p[2]))) throw new Error('Bad signature');
  const now = Math.floor(Date.now()/1000);
  if (payload.exp < now) throw new Error('Token expired');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  return payload;
}
async function authAdmin(req) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  if (!projectId || !allowed.length) throw Object.assign(new Error('Server not configured'), { status: 500 });
  const m = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (!m) throw Object.assign(new Error('Missing bearer token'), { status: 401 });
  const claims = await verifyFirebaseIdToken(m[1], projectId);
  const email = (claims.email || '').toLowerCase();
  if (!claims.email_verified || !allowed.includes(email)) throw Object.assign(new Error('Not allowed: '+email), { status: 403 });
  return { email };
}

/* ---------------- GitHub helpers ---------------- */
async function gh(path, { method='GET', token, body } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method, headers: { 'Authorization':`Bearer ${token}`, 'Accept':'application/vnd.github+json', 'User-Agent':'bytgon-calendar', 'X-GitHub-Api-Version':'2022-11-28', ...(body?{'Content-Type':'application/json'}:{}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const t = await r.text(); let d; try { d = t?JSON.parse(t):null; } catch { d = t; }
  if (!r.ok) throw Object.assign(new Error(`GitHub ${method} ${path} ${r.status}: ${(d&&d.message)||t.slice(0,200)}`), { status:r.status });
  return d;
}
async function ghReadJson(repo, branch, path, token, def) {
  try {
    const d = await gh(`/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g,'/')}?ref=${encodeURIComponent(branch)}`, { token });
    return { json: JSON.parse(Buffer.from(d.content||'', 'base64').toString('utf8') || 'null') ?? def, sha: d.sha };
  } catch (e) { if (e.status === 404) return { json: def, sha: null }; throw e; }
}
async function ghWriteJson(repo, branch, path, obj, msg, token, sha) {
  return gh(`/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g,'/')}`, { method:'PUT', token,
    body: { message: msg, branch, sha: sha || undefined, content: Buffer.from(JSON.stringify(obj,null,2),'utf8').toString('base64') } });
}

/* ---------------- ICS: build (export) ---------------- */
function icsDate(d) { return new Date(d).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,''); }
function icsEsc(s){ return String(s||'').replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n'); }
function intervalToRRule(sec) {
  if (!sec) return null;
  if (sec % 86400 === 0) return `FREQ=DAILY;INTERVAL=${sec/86400}`;
  if (sec % 3600 === 0)  return `FREQ=HOURLY;INTERVAL=${sec/3600}`;
  if (sec % 60 === 0)    return `FREQ=MINUTELY;INTERVAL=${sec/60}`;
  return null;
}
function cronToRRule(cron) {
  // best-effort para patrones simples "m h * * d"
  const p = String(cron).trim().split(/\s+/); if (p.length !== 5) return null;
  const [mn, hr, dom, mo, dow] = p;
  const simple = (x) => /^\d+$/.test(x);
  if (dom === '*' && mo === '*' && dow === '*' && simple(mn) && simple(hr)) return 'FREQ=DAILY';
  if (dom === '*' && mo === '*' && simple(mn) && simple(hr) && /^[0-6](,[0-6])*$/.test(dow)) {
    const map = ['SU','MO','TU','WE','TH','FR','SA'];
    return 'FREQ=WEEKLY;BYDAY=' + dow.split(',').map(n=>map[+n]).join(',');
  }
  return null;
}
function buildIcs(tasks) {
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Bytgon//Planner//ES','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:Bytgon · Tareas','X-WR-TIMEZONE:UTC'];
  const now = icsDate(new Date());
  for (const t of tasks) {
    if (!t) continue;
    const start = t.next_run || t.schedule?.run_at;
    if (!start) continue;
    const s = t.schedule || {};
    let rrule = null;
    if (s.kind === 'interval') rrule = intervalToRRule(Number(s.interval_seconds));
    else if (s.kind === 'cron' && s.cron) rrule = cronToRRule(s.cron);
    const social = t.social_publish?.enabled ? ` [social: ${(t.social_publish.networks||[]).join(', ')}]` : '';
    lines.push('BEGIN:VEVENT',
      `UID:${(t.id||'task')}@bytgon`,
      `DTSTAMP:${now}`,
      `DTSTART:${icsDate(start)}`,
      'DURATION:PT30M',
      `SUMMARY:${icsEsc((t.social_publish?.enabled?'📣 ':'🤖 ') + (t.name||'Tarea') + social)}`,
      `DESCRIPTION:${icsEsc((t.prompt||t.last_result_summary||'').slice(0,300))}`,
      ...(rrule ? [`RRULE:${rrule}`] : []),
      `STATUS:${t.enabled === false ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/* ---------------- v202 · ICS desde el Task Lab 2 (citas reales, con su zona horaria) ---------------- */
import cryptoNode from 'node:crypto';
const LOCAL_TREE = !(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY);
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && cryptoNode.timingSafeEqual(x, y); };
async function buildIcsV2(tasks, { warnOldLink = false } = {}) {
  const { default: S } = await import('../assets/tasklab/tl-schedule.js');
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Bytgon//Task Lab 2//ES','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:Bytgon · Tareas','X-WR-TIMEZONE:UTC','REFRESH-INTERVAL;VALUE=DURATION:PT1H','X-PUBLISHED-TTL:PT1H'];
  const stamp = icsDate(new Date()); const now = Date.now(); const from = now - 86400_000, to = now + 45 * 86400_000;
  const KIND = { agent: 'Agente', social: 'Publicación', reminder: 'Recordatorio', check: 'Comprobación' };
  const ev = (uid, startMs, summary, desc, mins = 15) => lines.push('BEGIN:VEVENT', `UID:${uid}@bytgon`, `DTSTAMP:${stamp}`, `DTSTART:${icsDate(startMs)}`, `DURATION:PT${mins}M`, `SUMMARY:${icsEsc(summary)}`, `DESCRIPTION:${icsEsc(desc)}`, 'STATUS:CONFIRMED', 'END:VEVENT');
  if (warnOldLink) ev('aviso-enlace-antiguo-' + new Date().toISOString().slice(0, 10), now + 3600_000, 'Bytgon: cambia el enlace de este calendario', 'Este enlace de suscripción es antiguo y contiene un secreto interno de tu Bytgon. Abre Task Lab → Calendarios, copia el enlace nuevo y sustituye este en tu aplicación de calendario.', 30);
  let total = 0;
  for (const t of tasks || []) {
    if (!t || t.final || t.paused || t.source === 'diag' || !t.schedule) continue;
    const label = (KIND[t.kind] || 'Tarea') + ' · ' + (t.name || 'Tarea'); const desc = (S.describe(t.schedule) + (t.prompt ? '\n\n' + String(t.prompt).slice(0, 300) : '')).slice(0, 600);
    let times = [];
    if (t.schedule.kind === 'once') { const ms = Date.parse(t.next_run || t.schedule.run_at); if (Number.isFinite(ms) && ms >= from) times = [ms]; }
    else { times = S.occurrencesBetween(t.schedule, Math.max(from, Date.parse(t.next_run || 0) || from), Math.min(to, t.limits && t.limits.until ? Date.parse(t.limits.until) : to), 1500).times; }
    if (!times.length) continue;
    const tz = t.schedule.tz || 'UTC'; const byDay = new Map();
    for (const ms of times) { const p = S.partsAt(ms, tz); const k = p.y + '-' + p.mo + '-' + p.d; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(ms); }
    const dense = [...byDay.values()].some((l) => l.length > 12);
    for (const [k, list] of byDay) {
      if (total > 900) break;
      if (dense) { ev(`${t.id}-${k}`, list[0], `${label} (×${list.length} este día)`, desc, 15); total++; }
      else for (const ms of list.slice(0, 12)) { ev(`${t.id}-${ms}`, ms, label, desc, 15); total++; }
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/* ---------------- ICS: parse (import) ---------------- */
function unfoldIcs(text) { return String(text).replace(/\r\n/g,'\n').replace(/\n[ \t]/g,''); }
function parseIcsDate(v) {
  // formatos: 20240131T090000Z | 20240131T090000 | 20240131 (all-day)
  const m = String(v).match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
  if (!m) return null;
  const [_, Y, Mo, D, h='00', mi='00', s='00', z] = m;
  if (!m[4]) return new Date(Date.UTC(+Y, +Mo-1, +D)).toISOString();
  return z ? new Date(Date.UTC(+Y,+Mo-1,+D,+h,+mi,+s)).toISOString()
           : new Date(+Y,+Mo-1,+D,+h,+mi,+s).toISOString();
}
function parseIcs(text, { max = 500 } = {}) {
  const events = []; let cur = null;
  for (const raw of unfoldIcs(text).split('\n')) {
    const line = raw.trim();
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') { if (cur && cur.start) events.push(cur); cur = null; if (events.length>=max) break; }
    else if (cur) {
      const i = line.indexOf(':'); if (i < 0) continue;
      const key = line.slice(0, i).split(';')[0].toUpperCase();
      const val = line.slice(i+1);
      if (key === 'DTSTART') cur.start = parseIcsDate(val);
      else if (key === 'DTEND') cur.end = parseIcsDate(val);
      else if (key === 'SUMMARY') cur.title = val.replace(/\\,/g,',').replace(/\\;/g,';').replace(/\\n/gi,' ').replace(/\\\\/g,'\\');
      else if (key === 'LOCATION') cur.location = val;
      else if (key === 'UID') cur.uid = val;
    }
  }
  return events;
}
async function fetchIcs(url) {
  if (!/^https?:\/\//i.test(url) && !/^webcal:\/\//i.test(url)) throw Object.assign(new Error('URL inválida'), { status:400 });
  const httpUrl = url.replace(/^webcal:\/\//i, 'https://');
  const r = await fetch(httpUrl, { headers: { 'User-Agent':'bytgon-calendar', 'Accept':'text/calendar,*/*' }, redirect:'follow' });
  if (!r.ok) throw Object.assign(new Error('No pude descargar el calendario ('+r.status+')'), { status:502 });
  const text = await r.text();
  if (!/BEGIN:VCALENDAR/i.test(text)) throw Object.assign(new Error('La URL no es un calendario iCal (.ics)'), { status:400 });
  return text;
}

/* ---------------- Handler ---------------- */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    return res.status(204).end();
  }
  const token = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPO, branch = process.env.GITHUB_BRANCH || 'main';
  if (!token || !repo) return res.status(500).json({ error: 'Missing GITHUB_TOKEN/GITHUB_REPO' });
  const url = new URL(req.url, 'http://x');
  const action = (url.searchParams.get('action') || '').toLowerCase();

  try {
    /* ---- Public-ish ICS feed (token-gated; calendar apps can't send Firebase) ---- */
    if (action === 'ics') {
      const got = url.searchParams.get('token') || '';
      /* v202 · el enlace del calendario llevaba dentro el CRON_SECRET: el mismo secreto con el que el planificador se identifica ante
         el agente, guardado para siempre en Google/Apple/Outlook. Ahora el feed tiene su PROPIO testigo (data/tasklab, rotable).
         Un enlace antiguo sigue respondiendo, pero con un aviso bien visible para que se cambie. */
      if (LOCAL_TREE) {
        const { default: ST } = await import('../lib/tl-store.js');
        const own = ST.icsToken(); const envTok = process.env.CALENDAR_ICS_TOKEN || ''; const legacy = process.env.CRON_SECRET || '';
        const isOwn = !!got && (safeEq(got, own) || (envTok && safeEq(got, envTok))); const isLegacy = !isOwn && !!got && !!legacy && safeEq(got, legacy);
        if (!isOwn && !isLegacy) return res.status(401).send('Unauthorized: bad token');
        res.setHeader('Content-Type', 'text/calendar; charset=utf-8'); res.setHeader('Content-Disposition', 'inline; filename="bytgon.ics"');
        return res.status(200).send(await buildIcsV2(ST.peek('tasks').tasks, { warnOldLink: isLegacy }));
      }
      const secret = process.env.CALENDAR_ICS_TOKEN || process.env.CRON_SECRET || '';
      if (!secret || got !== secret) return res.status(401).send('Unauthorized: bad token');
      const { json } = await ghReadJson(repo, branch, SCHED_PATH, token, { tasks: [] });
      const tasks = Array.isArray(json) ? json : (json.tasks || []);
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', 'inline; filename="bytgon.ics"');
      return res.status(200).send(buildIcs(tasks));
    }

    // Todo lo demás requiere admin
    /* v202 · autenticación común del panel (api/_bytgon_auth.js): entiende el Pase de Casa sin depender del interceptor de claves */
    let actor; try { if (LOCAL_TREE) { const A = await import('./_bytgon_auth.js'); const a = await A.verifyFirebaseHeaderOrThrow(req); actor = { email: a.email || 'local@bytgon' }; } else actor = await authAdmin(req); } catch (e) { return res.status(e.status || 401).json({ error: e.message }); }

    if (req.method === 'GET' && action === 'ics_url') {
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const proto = req.headers['x-forwarded-proto'] || 'https';
      let secret = process.env.CALENDAR_ICS_TOKEN || '';
      if (LOCAL_TREE && !secret) { const { default: ST } = await import('../lib/tl-store.js'); secret = ST.icsToken({ rotate: url.searchParams.get('rotate') === '1' }); }   /* v202 · testigo propio */
      else if (!secret) secret = process.env.CRON_SECRET || '';
      if (!secret) return res.status(200).json({ ok:false, error:'Falta CALENDAR_ICS_TOKEN para publicar el feed .ics.' });
      const u = `${proto}://${host}/api/admin-calendar?action=ics&token=${encodeURIComponent(secret)}`;
      return res.status(200).json({ ok:true, url: u, webcal: u.replace(/^https?:\/\//, 'webcal://') });
    }

    if (req.method === 'GET' && action === 'sources') {
      const { json } = await ghReadJson(repo, branch, SOURCES_PATH, token, { sources: [] });
      return res.status(200).json({ ok:true, sources: json.sources || [] });
    }

    if (req.method === 'GET' && action === 'events') {
      const days = Math.min(Math.max(parseInt(url.searchParams.get('days')||'40',10)||40, 1), 400);
      const from = Date.now() - 2*86400_000, to = Date.now() + days*86400_000;
      const { json } = await ghReadJson(repo, branch, SOURCES_PATH, token, { sources: [] });
      const out = [];
      for (const src of (json.sources || [])) {
        if (src.enabled === false) continue;
        try {
          const ics = await fetchIcs(src.url);
          for (const ev of parseIcs(ics)) {
            const t = new Date(ev.start).getTime();
            if (t >= from && t <= to) out.push({ ...ev, source_id: src.id, source: src.name, color: src.color || '#64748b' });
          }
        } catch (e) { out.push({ error: String(e.message), source: src.name, source_id: src.id }); }
      }
      return res.status(200).json({ ok:true, events: out });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'POST required for ' + action });
    let body = {};
    if (req.body && typeof req.body === 'object') body = req.body;
    else { const chunks = []; for await (const c of req) chunks.push(c); try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return res.status(400).json({ error:'Bad JSON' }); } }

    if (action === 'preview') {
      const ics = await fetchIcs(body.url);
      const events = parseIcs(ics, { max: 50 });
      return res.status(200).json({ ok:true, count: events.length, events: events.slice(0, 50) });
    }
    if (action === 'add_source') {
      if (!body.url) return res.status(400).json({ error:'url requerida' });
      await fetchIcs(body.url); // valida que se puede leer
      const { json, sha } = await ghReadJson(repo, branch, SOURCES_PATH, token, { sources: [] });
      const sources = json.sources || [];
      const id = 'cal_' + Math.random().toString(36).slice(2,10);
      sources.push({ id, url: String(body.url), name: String(body.name||'Mi calendario').slice(0,80), color: body.color || '#64748b', enabled: true, added_by: actor.email, added_at: new Date().toISOString() });
      await ghWriteJson(repo, branch, SOURCES_PATH, { sources }, `calendar: add source ${id}`, token, sha);
      return res.status(200).json({ ok:true, id, sources });
    }
    if (action === 'remove_source') {
      const { json, sha } = await ghReadJson(repo, branch, SOURCES_PATH, token, { sources: [] });
      const sources = (json.sources || []).filter(s => s.id !== body.id);
      await ghWriteJson(repo, branch, SOURCES_PATH, { sources }, `calendar: remove source ${body.id}`, token, sha);
      return res.status(200).json({ ok:true, sources });
    }
    return res.status(400).json({ error: 'unknown action: ' + action });
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.message || String(e) });
  }
}

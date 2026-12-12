// /api/replica.js — 🥚 SEMILLA LAB · API del dueño (v164)
// ============================================================================
// La puerta de seed-lab.html. SOLO para el dueño de la casa (misma auth que
// todos los endpoints admin: Google, 🎫 Pase de Casa, Desktop).
//
//   GET  ?action=inventory                    → inventario clasificado (sin la lista completa)
//   POST ?action=plan {preset,groups,…}       → vista previa del plan (conteos, sin empaquetar)
//   POST ?action=start {preset,groups,sanitize,licencia,credit,ensayo}
//                                             → arranca el trabajo (verifica→ensayo→zip)
//   GET  ?action=status&id=…                  → progreso/log/resultado del trabajo
//   GET  ?action=download&name=…              → descarga la semilla (stream autenticado)
//   GET  ?action=semillas                     → semillas guardadas
//   POST ?action=semilla-delete {name}        → borrar una semilla
//
// Las semillas viven en .bytgon-sync/semillas/ (fuera de GitHub y de los
// estáticos). En serverless: honestidad total (la central).
//
// v166 🌱 PLANTAR — que la semilla nazca en un VPS nuevo sin terminal:
//   PÚBLICAS (ticket en ?t=, sin sesión; las llama el VPS nuevo):
//   GET  ?action=instalador                   → scripts/instalar-bytgon.sh (sin ticket: no lleva secretos)
//   GET  ?action=plantar&t=…                  → script de siembra de una línea (curl … | sudo bash)
//   GET  ?action=cloud-init&t=…[&dominio=]    → #cloud-config para el «user data» del proveedor
//   GET  ?action=semilla-publica&t=…          → la semilla (zip); cuenta un uso del ticket
//   POST ?action=plantar-listo&t=… {url,…}    → el VPS nuevo avisa: «ya vivo en http://IP/»
//   SOLO DUEÑO:
//   GET  ?action=tickets · POST ?action=ticket {seed,dias,usos,origin,dominio}
//   POST ?action=ticket-delete {id} · POST ?action=plantar-check {host,port}
//   POST ?action=plantar-ssh {host,port,user,password|privateKey,seed,dir,dominio}
//                                             → trabajo en segundo plano (mismo ?action=status)
//
// v170 🚀 LANZAR UPDATE — actualizaciones para TODAS las semillas (solo dueño):
//   GET  ?action=release-info                 → cloud, clave de publicación (solo si está), versión actual/siguiente, releases
//   POST ?action=release-build {version,notes,groups} → trabajo: plan (sistema + grupos) → node --check → zip con sha256
//   POST ?action=release-publish {version,password?}  → trabajo: sube por partes al Bytgon Cloud y publica
//   GET  ?action=release-list · POST ?action=release-delete {version} · GET ?action=release-download&version=&t=
//   GET  ?action=release-claims[&version=]    → 📡 instalaciones registradas + reclamaciones (ip/dominio/versión)
// v227 · Semilla Lab 2 (solo dueño):
//   GET  ?action=release-diff&version=[&against=] → qué cambia respecto a la última publicada: nuevos, cambiados, quitados
//   GET  ?action=release-notes-draft          → borrador de notas con los títulos de los changelogs sin publicar
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import {
  assertReplicaLocal, manifest, scanInventory, buildPlan,
  startSeedJob, getJob, listSemillas, semillaPath, deleteSemilla, createJob,
  releaseInfo, startReleaseJob, startPublishJob, cloudInstallations, listReleases, releaseFile, deleteRelease,   /* v170 🚀 */
  releaseDiff, releaseNotesDraft, forgetRelease,   /* v227 */
} from '../lib/replica-engine.js';
import {
  checkTicket, createTicket, deleteTicket, listTickets, ticketView, noteDownload, noteSprout,
  requestBase, genBootstrap, genCloudInit, sshAvailable, probeTcp, validarDestino, sowBySsh,
} from '../lib/plantar.js';
import { clientIp } from '../lib/owner-store.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };

/* v166 — puertas públicas con ticket + un respiro por IP (el token tiene 192
   bits: no se adivina; el límite solo evita el abuso tonto). */
const PUBLIC = new Set(['instalador', 'plantar', 'cloud-init', 'semilla-publica', 'plantar-listo']);
const _rate = new Map();
function rateOk(ip, max = 40) {
  const now = Date.now();
  const r = _rate.get(ip) || { n: 0, at: now };
  if (now - r.at > 60000) { r.n = 0; r.at = now; }
  r.n++; _rate.set(ip, r);
  if (_rate.size > 5000) _rate.clear();
  return r.n <= max;
}
function text(res, code, body, type = 'text/plain; charset=utf-8') {
  res.statusCode = code;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}
function cors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
  res.setHeader('Cache-Control', 'no-store');
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string') { try { return resolve(JSON.parse(req.body)); } catch { return resolve({}); } }
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 2e6) { reject(new Error('Cuerpo demasiado grande.')); try { req.destroy(); } catch {} } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('JSON inválido.')); } });
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || 'inventory';

  try { assertReplicaLocal(action); }
  catch (e) { return json(res, e.status || 400, { ok: false, error: String(e.message || e), not_local: true }); }

  /* ═══ v166 🌱 PUERTAS PÚBLICAS (ticket, sin sesión) — las llama el VPS nuevo ═══ */
  if (PUBLIC.has(action)) {
    const ip = clientIp(req);
    if (!rateOk(ip)) return json(res, 429, { ok: false, error: 'demasiadas peticiones; espera un minuto' });
    try {
      if (action === 'instalador') {
        // el instalador viaja dentro de TODA semilla y no lleva secretos: público
        const file = path.join(process.env.BYTGON_PROJECT_ROOT || process.cwd(), 'scripts', 'instalar-bytgon.sh');
        return text(res, 200, fs.readFileSync(file, 'utf8'), 'text/x-shellscript; charset=utf-8');
      }
      const chk = checkTicket(url.searchParams.get('t') || '');
      if (!chk.ok) {
        if (action === 'plantar' || action === 'cloud-init') {
          return text(res, 410, `#!/usr/bin/env bash\necho "✕ Enlace de siembra ${chk.status}: pide otro en el 🥚 Semilla Lab de la central (🌱 Plantar)."; exit 1\n`);
        }
        return json(res, 410, { ok: false, error: 'enlace de siembra ' + chk.status });
      }
      const t = chk.ticket;
      const base = requestBase(req, t.origin);
      if (action === 'plantar') return text(res, 200, genBootstrap({ base, token: t.token }), 'text/x-shellscript; charset=utf-8');
      if (action === 'cloud-init') return text(res, 200, genCloudInit({ base, token: t.token, dominio: url.searchParams.get('dominio') || '' }));
      if (action === 'semilla-publica') {
        const p = semillaPath(t.seed);
        if (!p || !fs.existsSync(p)) return json(res, 404, { ok: false, error: 'la semilla de este enlace ya no existe en la central' });
        noteDownload(t.token, { ip, ua: req.headers['user-agent'] || '' });
        const st = fs.statSync(p);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Length', String(st.size));
        res.setHeader('Content-Disposition', 'attachment; filename="' + t.seed + '"');
        res.setHeader('Cache-Control', 'no-store');
        return fs.createReadStream(p).pipe(res);
      }
      if (action === 'plantar-listo') {
        let b = {}; try { b = await readBody(req); } catch {}
        const anotado = noteSprout(t.token, { url: b.url, ip: b.ip || ip, node: b.node, instalador: b.instalador, nginx: b.nginx });
        return json(res, 200, { ok: anotado, mensaje: anotado ? '🌱 brote anotado en la central' : 'url no válida' });
      }
    } catch (e) {
      return json(res, e?.status || 500, { ok: false, error: String(e?.message || e).slice(0, 300) });
    }
  }

  /* la descarga autentica también por ?t= (los <a href> no llevan cabeceras) */
  try {
    if ((action === 'download' || action === 'release-download') && url.searchParams.get('t')) {
      req.headers['authorization'] = 'Bearer ' + url.searchParams.get('t');
    }
    await verifyFirebaseHeaderOrThrow(req);
  } catch (e) { return json(res, 401, { ok: false, error: 'auth: ' + (e.message || e) }); }

  let body = {};
  if (req.method === 'POST') {
    try { body = await readBody(req); }
    catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
  }

  try {
    if (action === 'inventory') {
      const inv = scanInventory();
      const M = manifest();
      const groupsMeta = {};
      for (const [id, g] of Object.entries(M.GROUPS)) groupsMeta[id] = { emoji: g.emoji, label: g.label, desc: g.desc, def: g.def };
      // sin la lista completa de archivos (pesada); sí los «otros» para revisar
      return json(res, 200, {
        ok: true, manifestVersion: inv.manifestVersion, total: inv.total,
        cats: inv.cats, groups: inv.groups, groupsMeta, otros: inv.otros,
      });
    }

    if (action === 'plan') {
      const plan = buildPlan(body || {});
      return json(res, 200, {
        ok: true, preset: plan.preset, sanitize: plan.sanitize, licencia: plan.licencia, credit: plan.credit,
        groups: plan.groups, files: plan.entries.length, generated: plan.generated.map((g) => g.path),
        bytes: plan.bytes, skipped: plan.skipped,
      });
    }

    if (action === 'start') {
      const { id } = startSeedJob(body || {});
      return json(res, 200, { ok: true, id });
    }

    if (action === 'status') {
      const job = getJob(url.searchParams.get('id'));
      if (!job) return json(res, 404, { ok: false, error: 'trabajo no encontrado (¿reinició el servidor?)' });
      return json(res, 200, { ok: true, job });
    }

    if (action === 'download') {
      const p = semillaPath(url.searchParams.get('name'));
      if (!p || !fs.existsSync(p)) return json(res, 404, { ok: false, error: 'semilla no encontrada' });
      const st = fs.statSync(p);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(st.size));
      res.setHeader('Content-Disposition', 'attachment; filename="' + p.split(/[\\/]/).pop() + '"');
      return fs.createReadStream(p).pipe(res);
    }

    if (action === 'semillas') {
      return json(res, 200, { ok: true, semillas: listSemillas() });
    }

    if (action === 'semilla-delete') {
      const r = deleteSemilla(body.name);
      return json(res, r.ok ? 200 : 404, r);
    }

    /* ═══ v166 🌱 PLANTAR (solo dueño) ═══ */
    if (action === 'tickets') {
      const base = requestBase(req, '');
      return json(res, 200, { ok: true, base, ssh: sshAvailable(), tickets: listTickets(base) });
    }
    if (action === 'ticket') {
      const base = requestBase(req, String(body.origin || ''));
      const t = createTicket({ seed: body.seed, days: body.dias, maxUses: body.usos, origin: base, label: body.label });
      return json(res, 200, { ok: true, ticket: ticketView(t, base), cloud_init: genCloudInit({ base, token: t.token, dominio: body.dominio || '' }) });
    }
    if (action === 'ticket-delete') {
      const r = deleteTicket(body.id);
      return json(res, r.ok ? 200 : 404, r);
    }
    if (action === 'plantar-check') {
      const d = validarDestino(body);
      const tcp = await probeTcp(d.host, d.port, 7000);
      return json(res, 200, { ok: true, destino: d, ssh: sshAvailable(), tcp });
    }
    if (action === 'plantar-ssh') {
      const d = validarDestino(body);                       // 400 si algo no vale
      const base = requestBase(req, String(body.origin || ''));
      const { id, log, done, fail } = createJob('plantar');
      log(`🌱 siembra de «${String(body.seed || '')}» en ${d.user}@${d.host}:${d.dir}`);
      sowBySsh({ ...d, password: body.password, privateKey: body.privateKey, seed: body.seed, base, label: body.label }, log)
        .then((r) => { if (r.ok) done(r); else fail(r.error || 'la siembra falló', r); })
        .catch((e) => fail(e));
      return json(res, 200, { ok: true, id });
    }

    /* ═══ v170 🚀 LANZAR UPDATE (solo dueño) — releases para todas las semillas ═══ */
    if (action === 'release-info') return json(res, 200, { ok: true, ...(await releaseInfo()) });
    if (action === 'release-build') {
      const { id } = startReleaseJob({ version: String(body.version || ''), notes: String(body.notes || ''), groups: body.groups || {} });
      return json(res, 200, { ok: true, id });
    }
    if (action === 'release-publish') {
      const { id } = startPublishJob({ version: String(body.version || ''), password: String(body.password || ''), notes: body.notes });
      return json(res, 200, { ok: true, id });
    }
    if (action === 'release-list') return json(res, 200, { ok: true, releases: listReleases() });
    if (action === 'release-delete') { const r = await forgetRelease(body.version); return json(res, r.ok ? 200 : 404, r); }   /* v227: conserva la lista de archivos */
    if (action === 'release-claims') return json(res, 200, await cloudInstallations({ version: String(url.searchParams.get('version') || '') }));
    if (action === 'release-diff') { const r = await releaseDiff(String(url.searchParams.get('version') || ''), String(url.searchParams.get('against') || '')); return json(res, r.ok ? 200 : 404, r); }   /* v227 */
    if (action === 'release-notes-draft') return json(res, 200, releaseNotesDraft());   /* v227 */
    if (action === 'release-download') {
      const v = String(url.searchParams.get('version') || '');
      const p = /^\d{1,6}(\.\d{1,6}){0,3}$/.test(v) ? releaseFile(v) : null;
      if (!p || !fs.existsSync(p)) return json(res, 404, { ok: false, error: 'release no encontrado' });
      const st = fs.statSync(p);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(st.size));
      res.setHeader('Content-Disposition', 'attachment; filename="' + p.split(/[\\/]/).pop() + '"');
      return fs.createReadStream(p).pipe(res);
    }

    return json(res, 400, { ok: false, error: 'action desconocida: ' + action });
  } catch (e) {
    return json(res, e?.status || 500, { ok: false, error: String(e?.message || e).slice(0, 400) });
  }
}

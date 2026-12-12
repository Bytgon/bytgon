// /api/terminal.js — v68 «🖥 Terminal del VPS» — tu consola, en el panel
// ============================================================================
// Ejecuta CUALQUIER comando en tu VPS desde files-lab/deploy-lab: restart de
// bytgon, journalctl, git, borrar carpetas de golpe (rm -rf), df -h… Tu
// máquina, tu poder. Con red de seguridad mínima (solo lo catastrófico).
//
// POST { command, cwd?, detach?, timeout_ms? }
//   · cwd: relativo al proyecto o absoluto (default: raíz del proyecto).
//   · detach:true → lanza el comando SUELTO (setsid) y responde al instante.
//     Imprescindible para `systemctl restart bytgon` (el server se reinicia
//     sin cortar la respuesta) o procesos largos.
//   · timeout_ms: default 120000, máx 170000 (sin detach).
// Respuesta: { ok, code, stdout, stderr, cwd, ms, detached? }
// Auth: mismo bearer del admin. Solo VPS/Desktop (en serverless lo dice).
// ============================================================================

import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { isServerless, envLabel } from '../lib/vps-detect.js';

export const config = { runtime: 'nodejs', maxDuration: 180 };

const MAX_OUT = 200 * 1024; // por canal
// Solo lo verdaderamente catastrófico (el resto es TU VPS y TU decisión):
const FORBIDDEN = [
  { rx: /(^|[;&|]\s*)rm\s+(-[A-Za-z]+\s+)*("\/"|\/)\s*($|[;&|])/, why: 'borrar la raíz del sistema' },
  { rx: /(^|[;&|]\s*)rm\s+(-[A-Za-z]+\s+)*\/(bin|boot|etc|lib|usr|var|root|home)(\/)?(\s|$|[;&|])/, why: 'borrar carpetas vitales del sistema' },
  { rx: /mkfs(\.|\s)/, why: 'formatear discos' },
  { rx: /dd\s+[^|]*of=\/dev\/(sd|vd|nvme|xvd)/, why: 'machacar un disco con dd' },
  { rx: /:\(\)\s*\{\s*:\|\:&\s*\}\s*;\s*:/, why: 'fork bomb' },
  { rx: /(^|\s)(shutdown|halt|poweroff)(\s|$)/, why: 'apagar el servidor (usa reboot si de verdad quieres reiniciar la máquina)' },
];

function stripAnsi(s) { return String(s || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, ''); }

function cors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
  try { await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return res.status(401).json({ ok: false, error: String(e?.message || e) }); }
  if (isServerless()) {
    return res.status(400).json({ ok: false, env: envLabel(), error: 'La 🖥 Terminal corre EN tu VPS/central: abre el panel desde su dominio. (En serverless no hay máquina tuya que mandar.)' });
  }

  try {
    const url = new URL(req.url, 'http://x');
    /* v71 — 🤖 COLA DEL AGENTE: Bytgon escribe comandos (una línea cada uno)
       en .bytgon-sync/terminal-queue.txt y la terminal ABIERTA los recoge,
       los muestra y los ejecuta EN VIVO delante del usuario. Aquí solo se
       lee y se vacía la cola (la ejecución la hace el widget, visible). */
    if (url.searchParams.get('op') === 'queue') {
      const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
      const qf = path.join(root, '.bytgon-sync', 'terminal-queue.txt');
      let lines = [];
      try {
        const raw = fs.readFileSync(qf, 'utf8');
        lines = raw.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 20);
        if (raw.trim()) fs.writeFileSync(qf, '');
      } catch {}
      return res.json({ ok: true, lines });
    }
    const body = await readBody(req);
    const command = String(body.command || '').trim();
    if (!command) return res.status(400).json({ ok: false, error: 'command requerido' });
    if (command.length > 4000) return res.status(400).json({ ok: false, error: 'comando demasiado largo' });
    for (const f of FORBIDDEN) {
      if (f.rx.test(command)) return res.status(400).json({ ok: false, error: '🛡 Bloqueado por el Escudo: ese comando podría ' + f.why + '. Todo lo demás está permitido — es tu VPS.' });
    }

    const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
    let cwd = String(body.cwd || '') || root;
    if (!path.isAbsolute(cwd)) cwd = path.normalize(path.join(root, cwd));
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) cwd = root;

    // detach — para restart de bytgon / reboot / procesos largos
    if (body.detach) {
      const child = spawn('bash', ['-lc', command], { cwd, detached: true, stdio: 'ignore', env: process.env });
      child.unref();
      return res.json({ ok: true, detached: true, pid: child.pid, cwd, note: '🚀 Lanzado en segundo plano (setsid). Si era un restart de bytgon, el panel se reconecta solo en unos segundos.' });
    }

    const timeoutMs = Math.min(Math.max(parseInt(body.timeout_ms, 10) || 120000, 1000), 170000);
    const t0 = Date.now();
    const out = await new Promise((resolve) => {
      const child = spawn('bash', ['-lc', command], { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      let so = '', se = '', done = false, killed = false;
      const finish = (code) => { if (done) return; done = true; clearTimeout(tt); resolve({ code, so, se, killed }); };
      const tt = setTimeout(() => { killed = true; try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
      child.stdout.on('data', (d) => { if (so.length < MAX_OUT) so += d; });
      child.stderr.on('data', (d) => { if (se.length < MAX_OUT) se += d; });
      child.on('close', (code) => finish(code));
      child.on('error', (e) => { se += String(e?.message || e); finish(-1); });
    });

    return res.json({
      ok: out.code === 0,
      code: out.code,
      stdout: stripAnsi(out.so).slice(0, MAX_OUT) + (out.so.length >= MAX_OUT ? '\n…(recortado)' : ''),
      stderr: stripAnsi(out.se).slice(0, MAX_OUT) + (out.se.length >= MAX_OUT ? '\n…(recortado)' : ''),
      timed_out: out.killed || undefined,
      cwd, ms: Date.now() - t0,
      ...(out.killed ? { note: `⏱ Cortado a los ${Math.round(timeoutMs / 1000)}s. Para procesos largos usa el modo ⚡ suelto (detach) o el scheduler del agente.` } : {}),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}

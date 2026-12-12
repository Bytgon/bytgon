// /api/local-llm.js — v52 — Puente de LLMs LOCALES (VPS / desktop)
// =====================================================================
// Convierte tu VPS (o tu PC con Bytgon Desktop) en tu propio "Ollama de
// Bytgon": modelos open-source gigantes corriendo en TU máquina, cero
// APIs de pago, y el navegador/móvil solo streamea tokens.
//
//   GET  ?action=status          → detecta Ollama (11434) o llama.cpp (8080),
//                                  lista modelos y si bytgon-cc está creado.
//   POST ?action=chat            → {model,messages,temperature,max_tokens,stream}
//                                  proxy OpenAI-compat con passthrough SSE.
//   GET  ?action=pull&model=X    → ollama pull con progreso (SSE data:{...}).
//   POST ?action=create_bytgon   → {variant:'core'|'nano'|'max'|'coder'}
//                                  pull de la base + create bytgon-cc con la
//                                  persona de models/bytgon-cc/persona.md.
//
// Backends (por orden): OLLAMA_URL | localhost:11434 → LLAMACPP_URL | :8080.
// En Vercel serverless no hay localhost → status responderá not-detected
// (esta feature brilla en VPS y en Bytgon Desktop, donde sí lo hay).
// =====================================================================
export const config = { runtime: 'nodejs', maxDuration: 300 };

import fs from 'node:fs';
import path from 'node:path';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

const ROOT = process.env.BYTGON_PROJECT_ROOT || process.cwd();

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  return await new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => { s += c; });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function sseHead(res) {
  res.statusCode = 200;
  res.setHeader('content-type', 'text/event-stream; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('connection', 'keep-alive');
  res.setHeader('x-accel-buffering', 'no'); // nginx: sin buffering
  if (res.flushHeaders) res.flushHeaders();
}
async function fetchTimeout(url, opts = {}, ms = 2500) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ac.signal }); }
  finally { clearTimeout(t); }
}

/* -------------------- Detección de backend -------------------- */
const OLLAMA_URLS = [process.env.OLLAMA_URL, 'http://127.0.0.1:11434', 'http://localhost:11434'].filter(Boolean);
const LCPP_URLS   = [process.env.LLAMACPP_URL, 'http://127.0.0.1:8080'].filter(Boolean);

let _backend = null; // { kind:'ollama'|'llamacpp', url } cache por proceso (~30s)
let _backendTs = 0;

async function detectBackend(force) {
  if (_backend && !force && Date.now() - _backendTs < 30_000) return _backend;
  for (const base of OLLAMA_URLS) {
    try {
      const r = await fetchTimeout(base.replace(/\/$/, '') + '/api/tags', {}, 2000);
      if (r.ok) { _backend = { kind: 'ollama', url: base.replace(/\/$/, '') }; _backendTs = Date.now(); return _backend; }
    } catch {}
  }
  for (const base of LCPP_URLS) {
    try {
      const r = await fetchTimeout(base.replace(/\/$/, '') + '/v1/models', {}, 2000);
      if (r.ok) { _backend = { kind: 'llamacpp', url: base.replace(/\/$/, '') }; _backendTs = Date.now(); return _backend; }
    } catch {}
  }
  _backend = null; _backendTs = Date.now();
  return null;
}

async function listModels(be) {
  try {
    if (be.kind === 'ollama') {
      const r = await fetchTimeout(be.url + '/api/tags', {}, 4000);
      const d = await r.json();
      return (d.models || []).map((m) => ({ name: m.name, sizeMB: Math.round((m.size || 0) / 1048576), family: m.details && m.details.family }));
    }
    const r = await fetchTimeout(be.url + '/v1/models', {}, 4000);
    const d = await r.json();
    return (d.data || []).map((m) => ({ name: m.id, sizeMB: 0 }));
  } catch { return []; }
}

/* -------------------- Persona / Modelfile -------------------- */
function readPersona() {
  for (const p of [
    path.join(ROOT, 'models/bytgon-cc/persona.md'),
    path.join(process.cwd(), 'models/bytgon-cc/persona.md')
  ]) {
    try { const t = fs.readFileSync(p, 'utf-8'); if (t && t.length > 60) return t.trim(); } catch {}
  }
  return 'Eres Bytgon CC (Compact Cognition), el modelo propio, local y open-source del agente Bytgon: compacto, veloz y ultra razonador. Responde en el idioma del usuario, primero lo esencial en 1-3 frases y luego el detalle solo si aporta. Calcula paso a paso, sé honesto con tus límites y usa el contexto [MEMORIA BYTGON]/[PLAN]/[COUNCIL] sin citarlo literalmente.';
}
const BYTGON_BASES = {
  core:  'qwen2.5:1.5b-instruct',
  nano:  'qwen2.5:0.5b-instruct',
  max:   'qwen2.5:3b-instruct',
  coder: 'qwen2.5-coder:1.5b-instruct'
};
const bytgonName = (variant) => variant === 'core' ? 'bytgon-cc' : `bytgon-cc-${variant}`;

/* -------------------- NDJSON upstream → SSE downstream -------------------- */
async function pipeNdjsonAsSSE(upstream, res, mapLine) {
  sseHead(res);
  const reader = upstream.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const j = JSON.parse(line);
          const out = mapLine ? mapLine(j) : j;
          if (out) res.write('data: ' + JSON.stringify(out) + '\n\n');
        } catch {}
      }
    }
  } catch {}
  res.write('data: [DONE]\n\n');
  res.end();
}

/* ==================================================================== */
export default async function handler(req, res) {
  // CORS mínimo (mismo estilo que el resto de endpoints)
  res.setHeader('access-control-allow-origin', req.headers.origin || '*');
  res.setHeader('access-control-allow-headers', 'authorization, content-type');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  try { await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return json(res, 401, { error: 'auth: ' + (e && e.message || e) }); }

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || 'status';

  /* ---------------- STATUS ---------------- */
  if (action === 'status') {
    const be = await detectBackend(url.searchParams.get('force') === '1');
    if (!be) {
      return json(res, 200, {
        ok: false, detected: false,
        hint: 'No hay Ollama (11434) ni llama.cpp (8080) accesibles desde este servidor. En el VPS: bash scripts/install-local-llm-vps.sh · o define OLLAMA_URL en .env. (En Vercel serverless no existe localhost: esto es para VPS/desktop.)'
      });
    }
    const models = await listModels(be);
    const names = models.map((m) => String(m.name).split(':')[0]);
    return json(res, 200, {
      ok: true, detected: true, kind: be.kind,
      url: be.url.replace(/\/\/([^:/]+)/, '//$1'),
      models,
      bytgon_installed: names.includes('bytgon-cc'),
      bytgon_variants: ['core', 'nano', 'max', 'coder'].filter((v) => names.includes(bytgonName(v)) || (v === 'core' && names.includes('bytgon-cc')))
    });
  }

  /* ---------------- CHAT (proxy OpenAI-compat, streaming passthrough) ---------------- */
  if (action === 'chat' && req.method === 'POST') {
    const be = await detectBackend();
    if (!be) return json(res, 503, { error: 'Sin backend local. Instala Ollama en el VPS (scripts/install-local-llm-vps.sh) o define OLLAMA_URL.' });
    let body;
    try { body = await readBody(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
    const payload = {
      model: String(body.model || 'bytgon-cc'),
      messages: Array.isArray(body.messages) ? body.messages : [],
      temperature: typeof body.temperature === 'number' ? body.temperature : 0.6,
      max_tokens: Math.min(4096, parseInt(body.max_tokens, 10) || 1024),
      stream: body.stream !== false
    };
    if (!payload.messages.length) return json(res, 400, { error: 'messages vacío' });

    let upstream;
    try {
      upstream = await fetch(be.url + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      return json(res, 502, { error: 'Backend local no responde: ' + (e && e.message || e) });
    }
    if (!upstream.ok) {
      let msg = 'HTTP ' + upstream.status;
      try { const j = await upstream.json(); msg = (j.error && (j.error.message || j.error)) || msg; } catch {}
      if (/not found|no such model/i.test(String(msg)) && be.kind === 'ollama') {
        msg += ` · El modelo "${payload.model}" no está en Ollama. Créalo con ?action=create_bytgon o descárgalo con ?action=pull&model=${payload.model}.`;
      }
      return json(res, 502, { error: msg });
    }

    if (!payload.stream) {
      const j = await upstream.json().catch(() => null);
      return json(res, 200, j || { error: 'respuesta vacía del backend' });
    }
    // Passthrough del SSE OpenAI-compat tal cual (chunk a chunk).
    sseHead(res);
    const reader = upstream.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
    } catch {}
    return res.end();
  }

  /* ---------------- PULL (solo Ollama) ---------------- */
  if (action === 'pull') {
    const be = await detectBackend();
    if (!be) return json(res, 503, { error: 'Sin backend local.' });
    if (be.kind !== 'ollama') return json(res, 400, { error: 'pull solo está soportado con Ollama (llama.cpp carga GGUF por arranque).' });
    const model = url.searchParams.get('model') || '';
    if (!model) return json(res, 400, { error: 'Falta ?model=' });
    let upstream;
    try {
      upstream = await fetch(be.url + '/api/pull', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: model, stream: true })
      });
    } catch (e) { return json(res, 502, { error: 'Ollama no responde: ' + (e && e.message || e) }); }
    if (!upstream.ok || !upstream.body) return json(res, 502, { error: 'pull HTTP ' + upstream.status });
    return pipeNdjsonAsSSE(upstream, res, (j) => ({ status: j.status || '', completed: j.completed || 0, total: j.total || 0 }));
  }

  /* ---------------- CREATE BYTGON-CC ---------------- */
  if (action === 'create_bytgon' && req.method === 'POST') {
    const be = await detectBackend();
    if (!be) return json(res, 503, { error: 'Sin backend local. Instala Ollama primero (scripts/install-local-llm-vps.sh).' });
    if (be.kind !== 'ollama') return json(res, 400, { error: 'create_bytgon requiere Ollama. Con llama.cpp usa el GGUF directo + persona desde el cliente.' });
    let body = {};
    try { body = await readBody(req); } catch {}
    const variant = ['core', 'nano', 'max', 'coder'].includes(body.variant) ? body.variant : 'core';
    const base = BYTGON_BASES[variant];
    const name = bytgonName(variant);
    const persona = readPersona();

    sseHead(res);
    const emit = (o) => { try { res.write('data: ' + JSON.stringify(o) + '\n\n'); } catch {} };

    // 1) pull de la base (idempotente; streamea progreso)
    emit({ status: `⬇️ Descargando base ${base} en el servidor…` });
    try {
      const pu = await fetch(be.url + '/api/pull', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: base, stream: true })
      });
      if (pu.ok && pu.body) {
        const reader = pu.body.getReader(); const dec = new TextDecoder(); let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (!line) continue;
            try { const j = JSON.parse(line); emit({ status: j.status || '', completed: j.completed || 0, total: j.total || 0 }); } catch {}
          }
        }
      }
    } catch (e) { emit({ status: '⚠️ pull: ' + (e && e.message || e) }); }

    // 2) create con la persona. API moderna {from, system, parameters}; si el
    //    Ollama es antiguo (4xx), reintento con {modelfile}.
    emit({ status: `🐉 Creando ${name} con la persona de Bytgon…` });
    const params = { temperature: 0.6, num_ctx: 8192, top_p: 0.9, repeat_penalty: 1.08 };
    let ok = false, errMsg = '';
    try {
      const r1 = await fetch(be.url + '/api/create', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: name, from: base, system: persona, parameters: params, stream: false })
      });
      ok = r1.ok;
      if (!ok) errMsg = 'HTTP ' + r1.status;
    } catch (e) { errMsg = String(e && e.message || e); }
    if (!ok) {
      try {
        const modelfile = `FROM ${base}\nPARAMETER temperature ${params.temperature}\nPARAMETER num_ctx ${params.num_ctx}\nPARAMETER top_p ${params.top_p}\nPARAMETER repeat_penalty ${params.repeat_penalty}\nSYSTEM """${persona.replace(/"""/g, '\\"\\"\\"')}"""\n`;
        const r2 = await fetch(be.url + '/api/create', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, modelfile, stream: false })
        });
        ok = r2.ok;
        if (!ok) errMsg += ' · legacy HTTP ' + r2.status;
      } catch (e) { errMsg += ' · legacy: ' + String(e && e.message || e); }
    }
    emit(ok ? { status: `✅ ${name} creado. Ya puedes usarlo desde el panel (runtime VPS) o con: ollama run ${name}`, done: true, ok: true }
            : { status: '❌ No se pudo crear: ' + errMsg, done: true, ok: false });
    res.write('data: [DONE]\n\n');
    return res.end();
  }

  return json(res, 400, { error: 'action desconocida: ' + action });
}

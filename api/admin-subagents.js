// /api/admin-subagents.js — v42 — Sub-agentes en paralelo (spawn_agent)
//
// POST /api/admin-subagents
// Body: {
//   tasks: [{ id?, prompt, system?, model?, max_tokens?, tools?: 'web'|'none' }],
//   parallelism?: 5,                 // máx concurrencia
//   provider?: 'openrouter'|'groq'|'gemini'|'openai'|'cerebras',
//   shared_context?: string          // se inyecta al system de cada sub-agente
// }
//
// Devuelve: { ok, results: [{ id, ok, text, usage, ms }], aggregate: '...' }
//
// Cada sub-agente es una llamada LLM independiente con un sistema mínimo,
// herramienta opcional `web_search` (DuckDuckGo HTML scrape, sin API key).
//
// Pensado para tareas tipo: "investiga estas 10 webs y devuélveme resumen".
// El LLM del agente principal (admin-ai) llama a este endpoint con N tareas
// y obtiene N respuestas en paralelo en una sola llamada HTTP.

export const config = { runtime: 'nodejs', maxDuration: 120 };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

function json(res, status, body) { res.statusCode = status; res.setHeader('content-type','application/json'); res.setHeader('cache-control','no-store'); res.end(JSON.stringify(body)); }
async function readBody(req) { return await new Promise((res, rej) => { let s=''; req.on('data',c=>s+=c); req.on('end',()=>{ try{ res(s?JSON.parse(s):{}); }catch(e){rej(e);} }); req.on('error',rej); }); }

/* -------- LLM call (multi-provider, OpenAI-compatible) -------- */
/* v202 · faltaba el ⭐ Bytgon API Router: una instalación que solo tuviera su key respondía «no provider configured». */
const PROVIDERS = {
  bytgon_router: { url: (process.env.BYTGON_ROUTER_BASE_URL || 'https://api.bytgon.com/v1').replace(/\/$/, '') + '/chat/completions', envKey: 'BYTGON_ROUTER_API_KEY', defModel: null, headers: { 'x-bytgon-source': 'bytgon-subagents' } },
  openrouter:  { url: 'https://openrouter.ai/api/v1/chat/completions', envKey: 'OPENROUTER_API_KEY', defModel: 'meta-llama/llama-3.1-8b-instruct:free' },
  groq:        { url: 'https://api.groq.com/openai/v1/chat/completions', envKey: 'GROQ_API_KEY', defModel: 'llama-3.1-8b-instant' },
  openai:      { url: 'https://api.openai.com/v1/chat/completions', envKey: 'OPENAI_API_KEY', defModel: 'gpt-4o-mini' },
  gemini:      { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', envKey: 'GEMINI_API_KEY', defModel: 'gemini-2.0-flash' },
  cerebras:    { url: 'https://api.cerebras.ai/v1/chat/completions', envKey: 'CEREBRAS_API_KEY', defModel: 'llama3.1-8b' },
  deepseek:    { url: 'https://api.deepseek.com/v1/chat/completions', envKey: 'DEEPSEEK_API_KEY', defModel: 'deepseek-chat' }
};

function pickProvider(name) {
  if (name && PROVIDERS[name] && process.env[PROVIDERS[name].envKey]) return name;
  for (const k of ['bytgon_router','groq','cerebras','openrouter','gemini','deepseek','openai']) {
    if (process.env[PROVIDERS[k].envKey]) return k;
  }
  return null;
}

async function callLLM({ provider, model, system, user, max_tokens }) {
  const p = PROVIDERS[provider];
  const key = String(process.env[p.envKey] || '').split(/[\n,;]+/)[0].trim();   /* v190 · varias keys por proveedor: la primera */
  const headers = { 'Content-Type': 'application/json', ...(p.headers || {}) };
  if (!model && !p.defModel) { try { const AIP = (await import('../lib/ai-providers.js')).default; model = (await AIP.defaultModel(provider, { live: false })).model || ''; } catch {} }   /* v202 · modelo por defecto del registro único */
  if (p.headerName) headers[p.headerName] = key; else headers['Authorization'] = `Bearer ${key}`;
  const body = {
    model: model || p.defModel,
    messages: [
      ...(system ? [{ role: 'system', content: system }] : []),
      { role: 'user', content: user }
    ],
    max_tokens: max_tokens || 800,
    temperature: 0.4
  };
  const r = await fetch(p.url, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${provider} ${r.status}: ${(await r.text()).slice(0,180)}`);
  const d = await r.json();
  return { text: d.choices?.[0]?.message?.content || '', usage: d.usage || null };
}

/* -------- Free DuckDuckGo search (HTML scrape) -------- */
async function webSearch(query, limit = 5) {
  const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers: { 'User-Agent': 'Mozilla/5.0 bytgon-subagent' } });
  const html = await r.text();
  const results = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([^<]+)<\/a>[\s\S]{0,400}?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m; while ((m = re.exec(html)) && results.length < limit) {
    const url = decodeURIComponent((m[1].match(/uddg=([^&]+)/) || [,m[1]])[1]);
    results.push({ url, title: m[2].replace(/<[^>]+>/g,'').trim(), snippet: m[3].replace(/<[^>]+>/g,'').trim() });
  }
  return results;
}

/* -------- Runner -------- */
async function runTask(task, { provider, sharedCtx }) {
  const t0 = Date.now();
  try {
    let userPrompt = task.prompt;
    if (task.tools === 'web') {
      const hits = await webSearch(task.prompt, 5);
      userPrompt = `Investiga y resume basándote en estos resultados web:\n\n${hits.map((h,i)=>`[${i+1}] ${h.title}\n${h.url}\n${h.snippet}`).join('\n\n')}\n\nPregunta: ${task.prompt}`;
    }
    const sys = [sharedCtx, task.system || 'Eres un sub-agente especializado. Responde conciso y útil. Cita fuentes [n] si las usas.'].filter(Boolean).join('\n\n');
    const { text, usage } = await callLLM({ provider, model: task.model, system: sys, user: userPrompt, max_tokens: task.max_tokens });
    return { id: task.id || '', ok: true, text, usage, ms: Date.now() - t0 };
  } catch (e) {
    return { id: task.id || '', ok: false, error: e.message, ms: Date.now() - t0 };
  }
}

async function runWithConcurrency(items, n, worker) {
  const results = new Array(items.length);
  let i = 0;
  async function next() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, next));
  return results;
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method' });
    await verifyFirebaseHeaderOrThrow(req);
    const body = await readBody(req);
    const tasks = Array.isArray(body.tasks) ? body.tasks : [];
    if (!tasks.length) return json(res, 400, { ok: false, error: 'tasks required' });
    if (tasks.length > 20) return json(res, 400, { ok: false, error: 'max 20 tasks' });

    const provider = pickProvider(body.provider);
    if (!provider) return json(res, 500, { ok: false, error: 'no provider configured (set GROQ_API_KEY / OPENROUTER_API_KEY / etc.)' });

    const par = Math.min(Math.max(1, body.parallelism || 5), 10);
    const t0 = Date.now();
    const results = await runWithConcurrency(tasks, par, t => runTask(t, { provider, sharedCtx: body.shared_context || '' }));
    const aggregate = results.filter(r => r.ok).map((r,i) => `### Sub-agent ${i+1}${r.id?` (${r.id})`:''}\n${r.text}`).join('\n\n');
    return json(res, 200, { ok: true, provider, total_ms: Date.now() - t0, results, aggregate });
  } catch (e) {
    const status = e.message?.includes('Unauthorized') ? 401 : 500;
    return json(res, status, { ok: false, error: e.message });
  }
}

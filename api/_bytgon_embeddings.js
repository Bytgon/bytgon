// /api/_bytgon_embeddings.js — v42 — Embeddings multi-proveedor GRATIS, sin Lovable
//
// Cadena de fallback (todos free tier, sin tarjeta):
//   1. HuggingFace Inference API     (HF_TOKEN)      — sentence-transformers/all-MiniLM-L6-v2 (384d)
//   2. Jina AI Embeddings v3         (JINA_API_KEY)  — jina-embeddings-v3 (1024d)  — 1M tokens/mes free
//   3. Cohere Embed v3 light         (COHERE_API_KEY)— embed-english-light-v3.0 (384d) — trial gratis
//   4. Voyage AI                     (VOYAGE_API_KEY)— voyage-3-lite (512d) — 50M tokens/mes free
//   5. Mistral Embed                 (MISTRAL_API_KEY) (1024d)
//   6. Ollama local                  (OLLAMA_URL)    — nomic-embed-text (768d) — 100% offline
//   7. Lovable Gateway               (LOVABLE_API_KEY) — sólo si existe
//   8. Hash determinístico (256d)    — fallback final, sin red
//
// Todos los vectores se normalizan a la primera dimensión vista en este worker
// (truncar/repad con ceros) para que las comparaciones cosine sigan funcionando
// cuando el proveedor cambia entre llamadas.
//
// Uso:
//   import { embedTexts, cosine, EMBED_PROVIDER_USED } from './_bytgon_embeddings.js';
//   const vecs = await embedTexts(['hola', 'mundo']);

let _dim = 0;
export let EMBED_PROVIDER_USED = 'none';

function setDim(d) { if (!_dim) _dim = d; }
function pad(vec) {
  if (!_dim) setDim(vec.length);
  if (vec.length === _dim) return vec;
  const out = new Array(_dim).fill(0);
  for (let i = 0; i < Math.min(_dim, vec.length); i++) out[i] = vec[i];
  return out;
}
function normalize(vec) {
  let n = 0; for (let i = 0; i < vec.length; i++) n += vec[i] * vec[i];
  n = Math.sqrt(n) || 1;
  const out = new Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / n;
  return out;
}

export function cosine(a, b) {
  if (!a || !b) return 0;
  const len = Math.min(a.length, b.length);
  let s = 0, na = 0, nb = 0;
  for (let i = 0; i < len; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return s / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

async function tryHF(texts) {
  const tok = process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY;
  if (!tok) return null;
  const model = process.env.HF_EMBED_MODEL || 'sentence-transformers/all-MiniLM-L6-v2';
  const r = await fetch(`https://api-inference.huggingface.co/pipeline/feature-extraction/${model}`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ inputs: texts, options: { wait_for_model: true } })
  });
  if (!r.ok) throw new Error(`HF ${r.status}: ${(await r.text()).slice(0,200)}`);
  const d = await r.json();
  // HF returns either [vec] for 1 text or [[vec],[vec]] for many
  const arr = Array.isArray(d[0]) && Array.isArray(d[0][0]) ? d : (texts.length === 1 ? [d] : d);
  return arr.map(v => Array.isArray(v[0]) ? v[0] : v);
}

async function tryJina(texts) {
  const key = process.env.JINA_API_KEY;
  if (!key) return null;
  const r = await fetch('https://api.jina.ai/v1/embeddings', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'jina-embeddings-v3', task: 'retrieval.passage', input: texts })
  });
  if (!r.ok) throw new Error(`Jina ${r.status}`);
  const d = await r.json();
  return d.data.map(x => x.embedding);
}

async function tryCohere(texts) {
  const key = process.env.COHERE_API_KEY;
  if (!key) return null;
  const r = await fetch('https://api.cohere.com/v2/embed', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'embed-english-light-v3.0', input_type: 'search_document', embedding_types: ['float'], texts })
  });
  if (!r.ok) throw new Error(`Cohere ${r.status}`);
  const d = await r.json();
  return d.embeddings.float;
}

async function tryVoyage(texts) {
  const key = process.env.VOYAGE_API_KEY;
  if (!key) return null;
  const r = await fetch('https://api.voyageai.com/v1/embeddings', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'voyage-3-lite', input: texts })
  });
  if (!r.ok) throw new Error(`Voyage ${r.status}`);
  const d = await r.json();
  return d.data.map(x => x.embedding);
}

async function tryMistral(texts) {
  const key = process.env.MISTRAL_API_KEY;
  if (!key) return null;
  const r = await fetch('https://api.mistral.ai/v1/embeddings', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'mistral-embed', input: texts })
  });
  if (!r.ok) throw new Error(`Mistral ${r.status}`);
  const d = await r.json();
  return d.data.map(x => x.embedding);
}

async function tryOllama(texts) {
  const url = process.env.OLLAMA_URL;
  if (!url) return null;
  const model = process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text';
  const out = [];
  for (const t of texts) {
    const r = await fetch(`${url.replace(/\/$/,'')}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: t })
    });
    if (!r.ok) throw new Error(`Ollama ${r.status}`);
    const d = await r.json();
    out.push(d.embedding);
  }
  return out;
}

async function tryLovable(texts) {
  const key = process.env.LOVABLE_API_KEY;
  if (!key) return null;
  const r = await fetch('https://ai.gateway.lovable.dev/v1/embeddings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Lovable-API-Key': key },
    body: JSON.stringify({ model: 'google/gemini-embedding-001', input: texts })
  });
  if (!r.ok) throw new Error(`Lovable ${r.status}`);
  const d = await r.json();
  return d.data.map(x => x.embedding);
}

const HASH_DIM = 256;
function hashEmbed(text) {
  const v = new Float32Array(HASH_DIM);
  const tokens = String(text || '').toLowerCase().split(/[^a-záéíóúüñ0-9_]+/i).filter(Boolean);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) { h ^= tok.charCodeAt(i); h = Math.imul(h, 16777619); }
    v[Math.abs(h) % HASH_DIM] += 1;
    v[Math.abs(h >>> 8) % HASH_DIM] += 0.5;
  }
  let n = 0; for (let i = 0; i < HASH_DIM; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  const out = new Array(HASH_DIM); for (let i = 0; i < HASH_DIM; i++) out[i] = v[i] / n;
  return out;
}

const PREFERENCE = (process.env.EMBED_PROVIDER_ORDER || 'hf,jina,cohere,voyage,mistral,ollama')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const PROVIDERS = { hf: tryHF, jina: tryJina, cohere: tryCohere, voyage: tryVoyage, mistral: tryMistral, ollama: tryOllama };   /* v190.1 · Lovable retirado */

export async function embedTexts(texts) {
  const inputs = (Array.isArray(texts) ? texts : [texts]).map(t => String(t ?? '').slice(0, 8000));
  if (!inputs.length) return [];
  for (const name of PREFERENCE) {
    const fn = PROVIDERS[name]; if (!fn) continue;
    try {
      const out = await fn(inputs);
      if (out && out.length === inputs.length && Array.isArray(out[0])) {
        EMBED_PROVIDER_USED = name;
        setDim(out[0].length);
        return out.map(v => normalize(pad(v)));
      }
    } catch (e) {
      console.warn(`[embeddings] ${name} failed:`, e.message);
    }
  }
  EMBED_PROVIDER_USED = 'hash';
  return inputs.map(t => normalize(pad(hashEmbed(t))));
}

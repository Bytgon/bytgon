// lib/pv-responses.js — 🐲 Bytgon · v207 · ADAPTADOR DE LA «RESPONSES API» DE OPENAI (para el plan de ChatGPT)
// =====================================================================
// El agente de Bytgon habla por dentro un formato propio (mensajes system/user/assistant/tool y herramientas con esquema JSON) y
// hasta hoy solo sabía llamar a «Chat Completions». El uso del plan de ChatGPT en aplicaciones de terceros («Sign in with ChatGPT»)
// va por la Responses API pública —POST https://api.openai.com/v1/responses— con reglas propias, documentadas por OpenAI en
// developers.openai.com/siwc/token-sharing-open-source (leídas el 13-nov-2026):
//   · store:false y stream:true siempre; el historial completo viaja en `input` (sin previous_response_id por HTTP);
//   · el prompt de sistema va en `instructions` o como mensajes «developer» (un mensaje «system» explícito se rechaza);
//   · no se admiten max_output_tokens, temperature, top_p, metadata, user, truncation… (no se envía ninguno);
//   · las herramientas propias (function) van agrupadas en un «namespace» o en un elemento `additional_tools` de la entrada;
//   · la respuesta solo es válida al recibir `response.completed`; un límite de uso puede llegar a mitad como `response.failed`.
// Este módulo es PURO salvo sendResponses(): convierte la conversación, declara las herramientas en el dialecto que toque, lee el
// flujo SSE y traduce los errores a frases que el dueño entiende. Devuelve el mismo contrato que el resto de adaptadores del agente:
//   { text, toolCalls:[{id,name,args}], usage:{in,out,cache_read,think,cost:0,exact:true,plan:'chatgpt'} }
// No guarda nada en disco ni conoce credenciales: quien llama (lib/pv-chatgpt.js) le pasa el token de acceso ya renovado.
// =====================================================================
import zlib from 'node:zlib';

export const PV_RESPONSES_BUILD = '209.0';
export const USAGE_URL = 'https://chatgpt.com/settings/usage';
/* Formas de declarar las herramientas que la documentación admite, más la clásica. Se prueba en este orden según el modelo y se
   recuerda la primera que el servicio acepta (un 400 por la forma no consume uso del plan). */
export const DIALECTS = ['additional', 'namespace', 'plain'];
export const TOOL_NAMESPACE = 'bytgon';
const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

export class PlanError extends Error {
  /** kind: not_connected | reauth | limit | not_eligible | unsupported | policy | unavailable | network | invalid | incomplete | interrupted | model | aborted */
  constructor(kind, message, extra = {}) { super(message); this.name = 'PlanError'; this.kind = kind; Object.assign(this, extra); }
}

/* ───── perfil de petición (lo que este servicio/modelo acepta) ───── */
export function defaultProfile(model) {
  const lite = /^gpt-(5\.[6-9]|[6-9])/i.test(String(model || ''));   /* familias actuales: herramientas como elemento de entrada */
  return { dialect: lite ? 'additional' : 'plain', tried: [], summary: true, include: true, replay: true, effort: true, zstd: true, web: true };
}
export function normalizeProfile(p, model) {
  const d = defaultProfile(model); const o = (p && typeof p === 'object') ? p : {};
  return { dialect: DIALECTS.includes(o.dialect) ? o.dialect : d.dialect, tried: Array.isArray(o.tried) ? o.tried.filter((x) => DIALECTS.includes(x)) : [], summary: o.summary !== false, include: o.include !== false, replay: o.replay !== false, effort: o.effort === undefined ? true : o.effort, zstd: o.zstd !== false, web: o.web !== false };   /* v209 · web:false = el servicio rechazó la búsqueda web para esta cuenta/modelo */
}
/** Solo lo que merece recordarse entre peticiones (sin la lista de intentos). */
export function profileToStore(p) { return { dialect: p.dialect, summary: p.summary, include: p.include, replay: p.replay, effort: p.effort, zstd: p.zstd, ...(p.web === false ? { web: false } : {}) }; }

/* ───── conversación → `instructions` + `input` ───── */
const cleanCallId = (id, i) => { const s = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64); return s || ('call_bytgon_' + i); };
function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (p && p.type === 'text') ? (p.text || '') : (typeof p === 'string' ? p : '')).filter(Boolean).join('\n');
  if (content == null) return '';
  try { return JSON.stringify(content); } catch { return String(content); }
}
function userContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return textOf(content);
  const parts = [];
  for (const p of content) {
    if (!p) continue;
    if (typeof p === 'string') { parts.push({ type: 'input_text', text: p }); continue; }
    if (p.type === 'text' || p.type === 'input_text') { if (p.text) parts.push({ type: 'input_text', text: String(p.text) }); continue; }
    const url = p.type === 'image_url' ? (typeof p.image_url === 'string' ? p.image_url : p.image_url && p.image_url.url) : (p.type === 'input_image' ? p.image_url : null);
    if (url && /^(data:image\/|https?:\/\/)/i.test(url)) { parts.push({ type: 'input_image', image_url: url }); continue; }
    parts.push({ type: 'input_text', text: '[Adjunto que este modelo no recibe por esta vía: ' + String(p.type || 'desconocido') + ']' });
  }
  if (!parts.length) return '';
  return parts.every((x) => x.type === 'input_text') ? parts.map((x) => x.text).join('\n') : parts;
}
/**
 * Convierte la conversación interna en { instructions, input }. `reasoningFor(callIds, model)` devuelve los elementos de
 * razonamiento (cifrados) que el modelo produjo justo antes de esas llamadas, si se conservan; `toolNs` añade el espacio de nombres
 * a las llamadas repetidas cuando el dialecto es «namespace».
 */
export function convertConversation(messages, { reasoningFor = null, toolNs = null } = {}) {
  const list = Array.isArray(messages) ? messages.filter(Boolean) : [];
  const sys = []; let i = 0;
  while (i < list.length && list[i].role === 'system') { const t = textOf(list[i].content).trim(); if (t) sys.push(t); i++; }
  const input = []; const used = new Set(); const consumed = new Set();
  const uniq = (raw, n) => { let id = cleanCallId(raw, n); let k = 1; while (used.has(id)) id = (cleanCallId(raw, n).slice(0, 58) + '_' + (k++)); used.add(id); return id; };
  for (; i < list.length; i++) {
    const m = list[i]; if (!m || consumed.has(i)) continue;
    if (m.role === 'system' || m.role === 'developer') { const t = textOf(m.content).trim(); if (t) input.push({ role: 'developer', content: t }); continue; }
    if (m.role === 'user') { const c = userContent(m.content); if ((typeof c === 'string' && c.trim()) || (Array.isArray(c) && c.length)) input.push({ role: 'user', content: c }); continue; }
    if (m.role === 'assistant') {
      const calls = Array.isArray(m.tool_calls) ? m.tool_calls.filter((tc) => tc && tc.name) : [];
      const text = textOf(m.content);
      if (!calls.length) { if (text.trim()) input.push({ role: 'assistant', content: text }); continue; }
      const rs = reasoningFor ? (reasoningFor(calls.map((tc) => String(tc.id || ''))) || []) : [];
      for (const r of rs) input.push(r);
      if (text.trim()) input.push({ role: 'assistant', content: text });
      /* resultados de estas llamadas: los mensajes «tool» que siguen, hasta el siguiente mensaje que no lo sea */
      const results = new Map();
      for (let j = i + 1; j < list.length && list[j] && list[j].role === 'tool'; j++) { const key = String(list[j].tool_call_id || ''); if (!results.has(key)) { results.set(key, list[j]); consumed.add(j); } }
      const pairs = calls.map((tc, n) => ({ tc, id: uniq(tc.id, n) }));
      for (const { tc, id } of pairs) input.push({ type: 'function_call', call_id: id, name: String(tc.name), ...(toolNs ? { namespace: toolNs } : {}), arguments: typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args == null ? {} : tc.args) });
      for (const { tc, id } of pairs) { const r = results.get(String(tc.id || '')); input.push({ type: 'function_call_output', call_id: id, output: r ? (textOf(r.content) || '(sin contenido)') : '(Sin resultado: la ejecución de esta herramienta se interrumpió antes de terminar.)' }); }
      continue;
    }
    if (m.role === 'tool') {   /* resultado suelto (su llamada ya no está en el historial): se conserva como nota, no como salida de función */
      const t = textOf(m.content); if (t.trim()) input.push({ role: 'developer', content: 'Resultado de una herramienta anterior' + (m.name ? ' («' + m.name + '»)' : '') + ':\n' + t });
      continue;
    }
  }
  if (!input.length) input.push({ role: 'user', content: '…' });   /* la API exige al menos un elemento de entrada */
  return { instructions: sys.join('\n\n'), input };
}

/* ───── herramientas ───── */
const cleanToolName = (n) => String(n || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
export function functionTools(tools) {
  const out = []; const seen = new Set();
  for (const t of Array.isArray(tools) ? tools : []) {
    if (!t || !t.name) continue; const name = cleanToolName(t.name); if (!name || seen.has(name)) continue; seen.add(name);
    const params = (t.parameters && typeof t.parameters === 'object' && !Array.isArray(t.parameters)) ? t.parameters : { type: 'object', properties: {} };
    out.push({ type: 'function', name, description: String(t.description || '').slice(0, 8000), parameters: params.type === 'object' ? params : { type: 'object', properties: {} }, strict: false });
  }
  return out;
}
/** Coloca las herramientas según el dialecto: { top: [...] | null, first: elemento de entrada | null }. */
export function placeTools(fnTools, dialect) {
  if (!fnTools.length) return { top: null, first: null };
  if (dialect === 'additional') return { top: null, first: { type: 'additional_tools', role: 'developer', tools: fnTools } };
  if (dialect === 'namespace') return { top: [{ type: 'namespace', name: TOOL_NAMESPACE, description: 'Herramientas de Bytgon: archivos, terminal, web, memoria, medios y tareas del servidor del usuario.', tools: fnTools }], first: null };
  return { top: fnTools, first: null };
}
/** Esfuerzo de razonamiento que se envía: el pedido en el panel, acotado a lo que el modelo declara admitir. */
export function pickEffort(want, supported = null, cap = true) {
  const w = String(want || '').toLowerCase(); if (!w || cap === false) return null;
  let idx = EFFORT_ORDER.indexOf(w); if (idx < 0) return null;
  if (typeof cap === 'string' && EFFORT_ORDER.includes(cap)) idx = Math.min(idx, EFFORT_ORDER.indexOf(cap));
  const sup = Array.isArray(supported) ? supported.map((s) => String(s).toLowerCase()).filter((s) => EFFORT_ORDER.includes(s)) : [];
  if (sup.length) { let best = null; for (const s of sup) { const k = EFFORT_ORDER.indexOf(s); if (k <= idx && (best === null || k > best)) best = k; } if (best === null) best = Math.min(...sup.map((s) => EFFORT_ORDER.indexOf(s))); return EFFORT_ORDER[best]; }
  return EFFORT_ORDER[idx];
}
/** Cuerpo JSON de la petición (puro). */
export function buildBody({ messages, tools = [], model, effort = null, supportedEfforts = null, profile, wantSummary = false, reasoningFor = null, webSearch = false }) {
  const p = normalizeProfile(profile, model);
  const fn = functionTools(tools); const placed = placeTools(fn, p.dialect);
  const conv = convertConversation(messages, { reasoningFor: p.replay && p.include ? reasoningFor : null, toolNs: p.dialect === 'namespace' && fn.length ? TOOL_NAMESPACE : null });
  const body = { model: String(model) };
  if (conv.instructions) body.instructions = conv.instructions;
  body.input = placed.first ? [placed.first, ...conv.input] : conv.input;
  if (placed.top) { body.tools = placed.top; body.tool_choice = 'auto'; }
  /* v209 · búsqueda web hecha por el modelo con el plan (herramienta alojada de la Responses API: { type: 'web_search' }). La documentación
     del plan dice que «sigue sujeta al modelo y a la política de la cuenta»: si el servicio la rechaza, el perfil lo recuerda (web:false). */
  if (webSearch && p.web) { body.tools = [...(body.tools || []), { type: 'web_search' }]; body.tool_choice = 'auto'; }
  const eff = pickEffort(effort, supportedEfforts, p.effort);
  const reasoning = { ...(eff ? { effort: eff } : {}), ...(wantSummary && p.summary ? { summary: 'auto' } : {}) };
  if (Object.keys(reasoning).length) body.reasoning = reasoning;
  if (p.include) body.include = ['reasoning.encrypted_content'];
  body.store = false; body.stream = true;
  return body;
}

/* ───── errores ───── */
const SHARING = {
  subscription_sharing_usage_limit_exceeded: { kind: 'limit', msg: 'Has llegado al límite de uso de tu plan de ChatGPT, o al tope semanal que le pusiste a esta aplicación. Puedes verlo y ajustarlo en ChatGPT → Ajustes → Uso (' + USAGE_URL + ').' },
  subscription_sharing_workplace_individual_usage_limit_exceeded: { kind: 'limit', msg: 'Has llegado al límite individual que tu organización permite para usar el plan de ChatGPT en otras aplicaciones. Revísalo en ChatGPT → Ajustes → Uso (' + USAGE_URL + ').' },
  subscription_sharing_user_not_eligible: { kind: 'not_eligible', msg: 'Tu cuenta, tu espacio de trabajo o su política no permiten usar el plan de ChatGPT en aplicaciones externas. No es un fallo de Bytgon: usa otra cuenta o un proveedor por API.' },
  subscription_sharing_unsupported_capability: { kind: 'unsupported', msg: 'La petición incluía algo que el uso del plan de ChatGPT todavía no admite.' },
  subscription_sharing_route_not_supported: { kind: 'unsupported', msg: 'El servicio de OpenAI no admite esta ruta con el plan de ChatGPT.' },
  subscription_sharing_invalid_user: { kind: 'reauth', msg: 'OpenAI no ha podido validar tu sesión de ChatGPT. Vuelve a conectar la cuenta.' },
  subscription_sharing_usage_unavailable: { kind: 'unavailable', msg: 'OpenAI no puede comprobar ahora mismo el uso disponible de tu plan. Inténtalo en unos minutos.', retryable: true },
  subscription_sharing_user_unavailable: { kind: 'unavailable', msg: 'OpenAI no puede leer ahora mismo los datos de tu cuenta. Inténtalo en unos minutos.', retryable: true },
  chatpass_v2_scope_not_authorized: { kind: 'policy', msg: 'El permiso concedido no autoriza esta operación. Vuelve a conectar la cuenta y acepta «Usar tu plan de ChatGPT».' },
  chatpass_v2_invalid_authorization_context: { kind: 'policy', msg: 'El permiso concedido no autoriza esta operación. Vuelve a conectar la cuenta y acepta «Usar tu plan de ChatGPT».' },
};
const LABEL = 'ChatGPT (tu plan)';
/** Error a partir de una respuesta HTTP que no abrió flujo, o de un evento `response.failed` / `error`. */
export function errorFrom({ status = 0, json = null, text = '', requestId = null, midStream = false } = {}) {
  const e = json && typeof json === 'object' ? (json.error && typeof json.error === 'object' ? json.error : json) : {};
  const code = String(e.code || e.type || (typeof (json && json.error) === 'string' ? json.error : '') || '').toLowerCase();
  const param = e.param != null ? String(e.param) : null;
  const detail = String(e.message || (json && json.detail) || (json && typeof json.error === 'string' ? json.error : '') || text || '').replace(/\s+/g, ' ').slice(0, 400);
  const base = { status, code, param, requestId, detail };
  const known = SHARING[code];
  if (known) return new PlanError(known.kind, `${LABEL} [${status || (known.kind === 'limit' ? 429 : 400)}]: ${known.msg}${code === 'subscription_sharing_unsupported_capability' && (param || detail) ? ' (' + (param || detail) + ')' : ''}`, { ...base, retryable: !!known.retryable });
  if (status === 401) return new PlanError('reauth', `${LABEL} [401]: OpenAI no ha aceptado la sesión. Vuelve a conectar tu cuenta de ChatGPT.${detail ? ' (' + detail.slice(0, 140) + ')' : ''}`, base);
  if (status === 403) return new PlanError('policy', `${LABEL} [403]: OpenAI ha denegado la petición por una comprobación de permisos o de política (por ejemplo, la región desde la que sale el servidor).${detail ? ' Detalle: ' + detail.slice(0, 200) : ''}`, base);
  if (status === 429) return new PlanError('limit', `${LABEL} [429]: demasiadas peticiones o límite de uso alcanzado. Revisa tu uso en ${USAGE_URL}.${detail ? ' (' + detail.slice(0, 160) + ')' : ''}`, { ...base, retryable: true });
  if (status === 404 || /model.*(not found|does not exist|not supported|unavailable)|unknown model|invalid model/i.test(detail) || code === 'model_not_found') return new PlanError('model', `${LABEL} [${status || 400}]: ese modelo no está disponible para tu cuenta (model not found). Elige otro de la lista de tu plan.${detail ? ' (' + detail.slice(0, 160) + ')' : ''}`, base);
  if (status >= 500) return new PlanError('unavailable', `${LABEL} [${status}]: el servicio de OpenAI no está disponible ahora mismo (service unavailable). Inténtalo en unos minutos.`, { ...base, retryable: true });
  if (/context[_ ]?length|context window|too many tokens|maximum context|input.*too (long|large)|request too large/i.test(detail) || code === 'context_length_exceeded') return new PlanError('invalid', `${LABEL} [${status || 400}]: la conversación supera la ventana de contexto del modelo (context length exceeded).`, base);
  if (midStream) return new PlanError('invalid', `${LABEL}: la respuesta falló${code ? ' (' + code + ')' : ''}. ${detail.slice(0, 240)}`, base);
  return new PlanError('invalid', `${LABEL} [${status || 400}]: OpenAI rechazó la petición${code ? ' (' + code + ')' : ''}. ${detail.slice(0, 260)}`, base);
}
/**
 * Ante un 400, ¿se puede reintentar cambiando la forma? Devuelve el perfil nuevo o null. Solo mira el código, el parámetro y el
 * texto del error; cada ajuste se aplica una vez (no hay bucles): razonamiento conservado → resumen → `include` → esfuerzo →
 * dialecto de herramientas → compresión.
 */
export function adjustProfile(profile, err, { hadTools = false, sentEffort = null, compressed = false, hadWeb = false } = {}) {
  if (!err || !(err.status === 400 || err.status === 415 || err.status === 422)) return null;
  const p = { ...profile, tried: [...(profile.tried || [])] };
  const hay = (String(err.param || '') + ' ' + String(err.detail || '') + ' ' + String(err.code || '')).toLowerCase();
  if (compressed && (err.status === 415 || /content-encoding|zstd|decompress|encoding/.test(hay))) { if (p.zstd) { p.zstd = false; return p; } return null; }
  if (/encrypted_content|reasoning item|input\[\d+\]\.(id|summary|encrypted)|item .*reasoning/.test(hay) && p.replay) { p.replay = false; return p; }
  if (/\binclude\b/.test(hay) && p.include) { p.include = false; p.replay = false; return p; }
  if (/summary/.test(hay) && p.summary) { p.summary = false; return p; }
  if (/effort/.test(hay) && sentEffort) { const i = EFFORT_ORDER.indexOf(sentEffort); if (i > 2) { p.effort = EFFORT_ORDER[i - 1]; return p; } if (p.effort !== false) { p.effort = false; return p; } return null; }
  if (/\breasoning\b/.test(hay)) { if (p.replay) { p.replay = false; return p; } if (p.summary) { p.summary = false; return p; } if (p.include) { p.include = false; return p; } if (sentEffort && p.effort !== false) { p.effort = false; return p; } return null; }
  /* v209 · la búsqueda web es lo primero que se retira si el servicio protesta por las herramientas: es opcional y el dialecto no lo es */
  if (hadWeb && p.web && (/web_search|web search|hosted/.test(hay) || /\btools?\b/.test(hay) || err.code === 'subscription_sharing_unsupported_capability')) { p.web = false; return p; }
  if (hadTools && (/tool|namespace|additional_tools|function|input\[0\]/.test(hay) || err.code === 'subscription_sharing_unsupported_capability')) {
    if (!p.tried.includes(p.dialect)) p.tried.push(p.dialect);
    const next = DIALECTS.find((d) => !p.tried.includes(d)); if (!next) return null;
    p.dialect = next; return p;
  }
  return null;
}

/* ───── flujo SSE ───── */
/** Lector de eventos SSE: llama a onEvent(objeto) por cada bloque `data:` con JSON. */
export function sseReader(onEvent) {
  let buf = ''; let data = [];
  const flush = () => { if (!data.length) return; const raw = data.join('\n'); data = []; if (!raw || raw === '[DONE]') return; let obj = null; try { obj = JSON.parse(raw); } catch { return; } if (obj && typeof obj === 'object') onEvent(obj); };
  return {
    push(chunk) {
      buf += chunk; let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).replace(/\r$/, ''); buf = buf.slice(nl + 1);
        if (line === '') { flush(); continue; }
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
    },
    end() { if (buf.trim().startsWith('data:')) data.push(buf.trim().slice(5).replace(/^ /, '')); buf = ''; flush(); },
  };
}
const safeArgs = (s) => { if (typeof s !== 'string') return s || {}; if (!s.trim()) return {}; try { return JSON.parse(s); } catch (e) { return { __args_parse_error: String(e.message || e), __raw_args_preview: s.slice(0, 800) }; } };
/** Acumulador de una respuesta en curso: se le pasan los eventos y al final da { text, toolCalls, usage, reasoning, … }. */
export function responseCollector({ onDelta = null, onThinking = null, knownTools = null } = {}) {
  const st = { text: '', sawTextDelta: false, calls: [], callIds: new Set(), reasoning: [], usage: null, completed: false, failed: null, incomplete: null, model: null, responseId: null, thinkParts: 0 };
  const stripNs = (name, ns) => { let n = String(name || ''); for (const pre of [TOOL_NAMESPACE + '.', TOOL_NAMESPACE + '__', TOOL_NAMESPACE + '/', (ns ? ns + '.' : null)].filter(Boolean)) if (n.startsWith(pre) && (!knownTools || knownTools.has(n.slice(pre.length)))) { n = n.slice(pre.length); break; } return n; };
  const addCall = (it) => { const id = String(it.call_id || it.id || ''); if (!id || st.callIds.has(id) || !it.name) return; st.callIds.add(id); st.calls.push({ id, name: stripNs(it.name, it.namespace), args: safeArgs(it.arguments) }); };
  const addItem = (it) => {
    if (!it || typeof it !== 'object') return;
    if (it.type === 'function_call') addCall(it);
    else if (it.type === 'web_search_call') { const id = String(it.id || ''); if (!st.webIds) st.webIds = new Set(); if (!id || !st.webIds.has(id)) { if (id) st.webIds.add(id); st.webSearches = (st.webSearches || 0) + 1; } }   /* v209 */
    else if (it.type === 'reasoning' && it.encrypted_content && it.id) st.reasoning.push({ type: 'reasoning', id: String(it.id), summary: Array.isArray(it.summary) ? it.summary : [], encrypted_content: String(it.encrypted_content) });
    else if (it.type === 'message' && !st.sawTextDelta && Array.isArray(it.content)) { const t = it.content.map((c) => (c && (c.type === 'output_text' || c.type === 'text') && c.text) || '').join(''); if (t) { st.text += t; try { onDelta && onDelta(t); } catch {} } }
  };
  return {
    state: st,
    event(ev) {
      const t = ev.type;
      if (t === 'response.output_text.delta' && typeof ev.delta === 'string' && ev.delta) { st.sawTextDelta = true; st.text += ev.delta; try { onDelta && onDelta(ev.delta); } catch {} return; }
      if (t === 'response.reasoning_summary_part.added') { if (st.thinkParts++ > 0) { try { onThinking && onThinking('\n\n'); } catch {} } return; }
      if ((t === 'response.reasoning_summary_text.delta' || t === 'response.reasoning_text.delta') && typeof ev.delta === 'string' && ev.delta) { try { onThinking && onThinking(ev.delta); } catch {} return; }
      if (t === 'response.output_item.done') { addItem(ev.item); return; }
      if (t === 'response.created' && ev.response) { st.responseId = ev.response.id || null; st.model = ev.response.model || null; return; }
      if (t === 'response.completed') {
        const r = ev.response || {}; st.completed = true; st.model = r.model || st.model; st.responseId = r.id || st.responseId;
        if (Array.isArray(r.output)) for (const it of r.output) { if (it && it.type === 'reasoning' && st.reasoning.some((x) => x.id === it.id)) continue; if (it && it.type === 'message' && st.text) continue; addItem(it); }
        const u = r.usage || null;
        if (u) st.usage = { in: Number(u.input_tokens) || 0, out: Number(u.output_tokens) || 0, ...(Number(u.input_tokens_details && u.input_tokens_details.cached_tokens) > 0 ? { cache_read: Number(u.input_tokens_details.cached_tokens) } : {}), ...(Number(u.output_tokens_details && u.output_tokens_details.reasoning_tokens) > 0 ? { think: Number(u.output_tokens_details.reasoning_tokens) } : {}) };
        return;
      }
      if (t === 'response.failed') { st.failed = { json: { error: (ev.response && ev.response.error) || ev.error || {} } }; return; }
      if (t === 'error') { st.failed = { json: { error: ev.error && typeof ev.error === 'object' ? ev.error : { code: ev.code, message: ev.message, param: ev.param } } }; return; }
      if (t === 'response.incomplete') { st.incomplete = (ev.response && ev.response.incomplete_details && ev.response.incomplete_details.reason) || 'incomplete'; const r = ev.response || {}; if (r.usage) st.usage = { in: Number(r.usage.input_tokens) || 0, out: Number(r.usage.output_tokens) || 0 }; return; }
    },
    result() { return { text: st.text, toolCalls: st.calls, usage: { ...(st.usage || { in: 0, out: 0 }), cost: 0, exact: true, plan: 'chatgpt' }, reasoning: st.reasoning, model: st.model, response_id: st.responseId, ...(st.webSearches ? { web_searches: st.webSearches } : {}) }; },
  };
}

/**
 * Envía UNA petición a /v1/responses y lee el flujo hasta el final. Lanza PlanError.
 *   url · token · body (objeto) · headers extra · signal (pausa del usuario) · onDelta / onThinking · zstd (comprimir cuerpos grandes)
 * Devuelve { text, toolCalls, usage, reasoning, model, response_id, request_id, compressed }.
 */
export async function sendResponses({ url, token, body, headers = {}, signal = null, onDelta = null, onThinking = null, zstd = true, knownTools = null, idleMs = 300000, firstByteMs = 180000 }) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  let payload = raw; let compressed = false;
  /* OpenAI rechaza cuerpos sin comprimir de más de ~1 MiB en esta ruta y admite zstd (lo documenta el cliente de referencia) */
  if (zstd && raw.length > 256 * 1024 && typeof zlib.zstdCompressSync === 'function') { try { payload = zlib.zstdCompressSync(raw); compressed = true; } catch { payload = raw; compressed = false; } }
  const ctrl = new AbortController(); let timer = null; let reason = null;
  const arm = (ms, why) => { clearTimeout(timer); timer = setTimeout(() => { reason = why; ctrl.abort(); }, ms); timer.unref && timer.unref(); };
  const onAbort = () => { reason = 'user'; ctrl.abort(); };
  if (signal) { if (signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' }); signal.addEventListener('abort', onAbort, { once: true }); }
  const abortErr = () => { if (reason === 'user') return Object.assign(new Error('aborted'), { name: 'AbortError' }); return new PlanError('interrupted', `${LABEL}: OpenAI dejó de enviar datos y se cortó la espera (network timeout). Vuelve a intentarlo.`, { retryable: true, started: true }); };
  try {
    arm(firstByteMs, 'first');
    let r;
    try { r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(compressed ? { 'Content-Encoding': 'zstd' } : {}), ...headers }, body: payload, signal: ctrl.signal, redirect: 'error' }); }
    catch (e) { if (ctrl.signal.aborted) throw abortErr(); throw new PlanError('network', `${LABEL}: no se pudo contactar con OpenAI (network error: ${String(e && (e.cause && e.cause.code || e.message) || e).slice(0, 80)}).`, { retryable: true }); }
    const requestId = r.headers.get('x-request-id') || null;
    if (!r.ok) {
      const text = await r.text().catch(() => ''); let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
      throw Object.assign(errorFrom({ status: r.status, json, text, requestId }), { compressed, retryAfter: Number(r.headers.get('retry-after')) || null });
    }
    const ctype = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!r.body || (ctype && ctype !== 'text/event-stream')) { try { await r.body?.cancel(); } catch {} throw new PlanError('invalid', `${LABEL}: OpenAI no devolvió el flujo de respuesta esperado.`, { status: r.status, requestId, retryable: true }); }
    const col = responseCollector({ onDelta, onThinking, knownTools });
    const reader = sseReader((ev) => col.event(ev));
    const dec = new TextDecoder('utf-8'); const rd = r.body.getReader();
    try {
      for (;;) { arm(idleMs, 'idle'); const { done, value } = await rd.read(); if (done) break; reader.push(dec.decode(value, { stream: true })); if (col.state.completed || col.state.failed) break; }
      reader.end();
    } catch (e) { if (ctrl.signal.aborted) throw abortErr(); throw new PlanError('interrupted', `${LABEL}: la conexión con OpenAI se cortó a mitad de la respuesta (network).`, { requestId, retryable: true, started: true, partial: col.state.text }); }
    finally { try { await rd.cancel(); } catch {} }
    const st = col.state;
    if (st.failed) throw Object.assign(errorFrom({ status: 0, json: st.failed.json, requestId, midStream: true }), { started: true, partial: st.text });
    if (st.incomplete && !st.completed) {
      if (st.text.trim() && !st.calls.length) return { ...col.result(), request_id: requestId, compressed, incomplete: st.incomplete };
      throw new PlanError('incomplete', `${LABEL}: el modelo se detuvo antes de terminar la respuesta (${st.incomplete}).`, { requestId, started: true, partial: st.text });
    }
    if (!st.completed) throw new PlanError('interrupted', `${LABEL}: la respuesta terminó sin la señal de final (network). Vuelve a intentarlo.`, { requestId, retryable: true, started: true, partial: st.text });
    return { ...col.result(), request_id: requestId, compressed };
  } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
}

export default { PV_RESPONSES_BUILD, USAGE_URL, DIALECTS, TOOL_NAMESPACE, PlanError, defaultProfile, normalizeProfile, profileToStore, convertConversation, functionTools, placeTools, pickEffort, buildBody, errorFrom, adjustProfile, sseReader, responseCollector, sendResponses };

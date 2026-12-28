// lib/ag-anthropic.js — 🐲 Bytgon · v204 «Motor 2» · ADAPTADOR NATIVO DE CLAUDE (Messages API) pensado para la caché
// =====================================================================================================================
// Qué garantiza:
//   1. PREFIJO ESTABLE: `tools` → `system` → `messages` salen SIEMPRE con los mismos bytes para lo ya enviado. El sistema
//      va en bloques congelados; las herramientas, en orden fijo; el hilo, tal cual se guardó (lib/ag-session.js).
//   2. CACHÉ EN TODA LA CONVERSACIÓN, no solo en el sistema: tres marcas (`cache_control`) por petición → final del
//      sistema (1 h: lo comparten todas las conversaciones), final de la petición anterior (punto de lectura seguro) y
//      final de esta (lo nuevo se escribe una vez y la siguiente llamada lo lee a 0,025×–0,1× del precio).
//   3. RAZONAMIENTO FIRMADO INTACTO: los bloques `thinking` vuelven byte a byte; Fable 5.2 comprueba en TODAS las cuentas
//      que la conversación anterior a cada bloque no ha cambiado (si cambió → 400 «bound to a different conversation»).
//   4. LO QUE CAMBIA VIAJA AL FINAL: las notas del sistema (memoria evocada, misiones, avisos) son mensajes
//      `role:"system"` dentro de `messages` (o un bloque de texto tras los resultados en modelos que no los admiten).
//   5. HERRAMIENTAS BAJO DEMANDA: las de uso raro llevan `defer_loading:true` (no entran en el prefijo) y se cargan con
//      bloques `tool_reference` que devuelve la herramienta `tool_search` del propio Bytgon.
//   6. COMPACTACIÓN DEL SERVIDOR a demanda (`compaction:{type:"summarize"}`, beta compact-2026-09-04): el resumen lo
//      firma la API, así que los turnos recientes que se conservan mantienen su razonamiento válido.
//   7. MANTENER LA CACHÉ VIVA: `keepAlive()` reenvía la última petición con `max_tokens:0` (solo paga una lectura).
//   8. ERRORES CON NOMBRE: saldo, clave, límite de ritmo, sobrecarga, contexto, parámetro no admitido, firma rota…
//      cada uno con lo que hay que hacer (reintentar, esperar, parar, degradar una opción de forma PERMANENTE para la
//      conversación y no en cada llamada).
// HTTP directo con fetch (como el resto de proveedores de Bytgon: sin dependencias), streaming SSE. Las formas de las
// peticiones están tomadas de la documentación de Anthropic del 12-nov-2026 (enlaces en README_MOTOR.md).
// =====================================================================================================================
import fs from 'node:fs';

export const AG_ANTHROPIC_BUILD = 204;
export const BETA = {
  fallback: 'server-side-fallback-2026-07-01',
  fast: 'fast-mode-2026-02-01',
  compact: 'compact-2026-09-04',
  binding: 'thinking-binding-controls-2026-08-01',
};

/* ───────────── qué admite cada modelo ───────────── */
const RE = {
  big: /claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5-5)/i,
  adaptive: /claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5-5)/i,
  preserved: /claude-((fable|mythos)-5-[1-9]|opus-5-[5-9]|sonnet-5-[5-9]|haiku-5-[5-9])/i,
  midSystem: /claude-(fable-5|mythos-5|opus-5|opus-4-8|sonnet-5-[5-9]|haiku-5-[5-9])/i,
  compact: /claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5-5)/i,
  toolSearch: /claude-(fable|mythos|opus-5|opus-4-[5678]|sonnet-5|sonnet-4-[56]|haiku-5-5|haiku-4-5)/i,
  fallbacks: /claude-(fable|mythos|opus-5|sonnet-5-[5-9])/i,
  fastGA: /claude-((fable|mythos)-5-[2-9]|opus-5-[5-9])/i,
  fastBeta: /claude-(opus-5(?![-.]\d)|opus-4-8)/i,
  mediumDefault: /claude-(opus-5-[5-9]|haiku-5-[5-9])/i,
  min512: /claude-(fable|mythos-5|opus-5|sonnet-5-[5-9]|haiku-5-[5-9])/i,
  min2048: /claude-(opus-4-7|mythos-preview|3-5-haiku)/i,
  min4096: /claude-(opus-4-[56]|haiku-4-5)/i,
  mid64: /claude-(haiku-4-5|sonnet-4-5|opus-4-5|opus-4-1)/i,
};
export function caps(model) {
  const m = String(model || '');
  const big = RE.big.test(m);
  return {
    adaptive: RE.adaptive.test(m), effort: RE.adaptive.test(m), preserved: RE.preserved.test(m), mid_system: RE.midSystem.test(m),
    compaction: RE.compact.test(m), tool_search: RE.toolSearch.test(m), fallbacks: RE.fallbacks.test(m),
    fast: RE.fastGA.test(m) ? 'ga' : RE.fastBeta.test(m) ? 'beta' : '',
    default_effort: RE.mediumDefault.test(m) ? 'medium' : 'high',
    window: big ? 1000000 : 200000,
    max_output: big ? 128000 : RE.mid64.test(m) ? 64000 : 32000,
    min_cache: RE.min4096.test(m) ? 4096 : RE.min2048.test(m) ? 2048 : RE.min512.test(m) ? 512 : 1024,
  };
}

/* ───────────── bloques ───────────── */
const isThinking = (b) => b && (b.type === 'thinking' || b.type === 'redacted_thinking');
const MARKABLE = new Set(['text', 'tool_result', 'tool_use', 'image', 'document']);
const markable = (b) => !!b && MARKABLE.has(b.type) && !(b.type === 'text' && !String(b.text || '').trim());
const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * Bloques de un turno del asistente tal como hay que DEVOLVERLOS a la API.
 * Regla de los turnos con relevo de modelo (bloque `fallback`): el bloque se queda en su sitio; antes del ÚLTIMO relevo se
 * quitan razonamiento, `connector_text`, llamadas a herramientas del cliente y las del servidor sin resultado; después, todo.
 */
export function echoBlocks(raw, { stripThinking = false } = {}) {
  const src = Array.isArray(raw) ? raw : [];
  let lastFb = -1; for (let i = src.length - 1; i >= 0; i--) if (src[i] && src[i].type === 'fallback') { lastFb = i; break; }
  const serverResults = new Set(src.filter((b) => b && typeof b.tool_use_id === 'string' && /_tool_result$/.test(String(b.type || ''))).map((b) => b.tool_use_id));
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const b = src[i]; if (!b || typeof b !== 'object' || b._drop) continue;
    if (i < lastFb) {
      if (isThinking(b) || b.type === 'connector_text' || b.type === 'tool_use') continue;
      if (b.type === 'server_tool_use' && !serverResults.has(b.id)) continue;
    }
    if (stripThinking && isThinking(b)) continue;
    if (b.type === 'text' && !String(b.text || '').trim()) continue;      // la API rechaza bloques de texto vacíos
    const c = {}; for (const k of Object.keys(b)) if (k[0] !== '_') c[k] = b[k];
    out.push(c);
  }
  return out;
}

/* pc2 · imágenes que una herramienta devolvió para el modelo: van DENTRO de su tool_result (texto + imagen) */
function toolImages(media, readMedia) {
  const out = [];
  for (const p of (Array.isArray(media) ? media : [])) {
    if (!p || typeof p !== 'object') continue;
    let data = null;
    if (p.type === 'image_ref') { try { data = readMedia ? readMedia(p) : fs.readFileSync(p.path).toString('base64'); } catch { data = null; } }
    else if (p.type === 'image_inline') data = typeof p.data === 'string' ? p.data : null;
    if (data) out.push({ type: 'image', source: { type: 'base64', media_type: p.mime || 'image/png', data } });
  }
  return out;
}
/* pc2 · CUÁNTAS capturas viajan como imagen. Devuelve las entradas «tool» de esta vista cuya imagen SÍ se adjunta: las últimas, a saltos
   de `step` (con 3: entre 4 y 6). A saltos, y no «las N últimas», para que lo ya enviado no cambie en CADA mirada sino una de cada
   tres: entre medias el principio de la petición es idéntico y la caché del proveedor sigue valiendo. */
export const TOOL_MEDIA_STEP = 3;
export function keptToolMedia(view, step = TOOL_MEDIA_STEP) {
  const withMedia = []; for (const e of (Array.isArray(view) ? view : [])) if (e && e.role === 'tool' && Array.isArray(e.media) && e.media.length) withMedia.push(e);
  const s = Math.max(1, Math.floor(Number(step)) || TOOL_MEDIA_STEP);
  return new Set(withMedia.slice(Math.max(0, Math.floor((withMedia.length - 1) / s) * s - s)));
}
export const TOOL_MEDIA_DROPPED = '\n[Bytgon: the screenshot of this earlier step is no longer attached (only the most recent ones are kept). Look again if you need to see the screen as it is now.]';
function userBlocks(content, readMedia) {
  if (typeof content === 'string') return content.trim() ? [{ type: 'text', text: content }] : [{ type: 'text', text: '(mensaje vacío)' }];
  const out = [];
  for (const p of (Array.isArray(content) ? content : [])) {
    if (!p || typeof p !== 'object') continue;
    if (p.type === 'text') { if (String(p.text || '').trim()) out.push({ type: 'text', text: String(p.text) }); continue; }
    if (p.type === 'image_ref') {
      let data = null; try { data = readMedia ? readMedia(p) : fs.readFileSync(p.path).toString('base64'); } catch { data = null; }
      if (data) out.push({ type: 'image', source: { type: 'base64', media_type: p.mime || 'image/png', data } });
      else out.push({ type: 'text', text: `[imagen «${p.name || 'adjunta'}» ya no está disponible en el servidor]` });
      continue;
    }
    if (p.type === 'image_url') {
      const url = String((p.image_url && (typeof p.image_url === 'string' ? p.image_url : p.image_url.url)) || '');
      const m = /^data:([^;,]+);base64,(.+)$/s.exec(url);
      if (m) out.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
      else if (/^https?:\/\//i.test(url)) out.push({ type: 'image', source: { type: 'url', url } });
      continue;
    }
    if (p.type === 'image' || p.type === 'document') { out.push(clone(p)); continue; }
    out.push({ type: 'text', text: typeof p.text === 'string' ? p.text : JSON.stringify(p).slice(0, 4000) });
  }
  return out.length ? out : [{ type: 'text', text: '(mensaje vacío)' }];
}

function inStrips(seq, strips) { for (const r of (strips || [])) if (seq >= r[0] && seq <= r[1]) return true; return false; }

/**
 * Hilo → `messages` de la API. Devuelve { messages, map } donde map[i] = { seqs:[…], role } de cada mensaje enviado.
 * `midSystem`: las notas van como mensajes role:"system" (modelos que los admiten) o como texto tras los resultados.
 */
export function toMessages(view, { midSystem = true, strips = [], readMedia = null } = {}) {
  const messages = []; const map = [];
  const keepMedia = keptToolMedia(view);   /* pc2 · solo las últimas capturas viajan como imagen */
  const push = (msg, seq) => { messages.push(msg); map.push({ role: msg.role, seqs: seq != null ? [seq] : [] }); };
  const last = () => messages[messages.length - 1];
  const addNote = (text, seq) => {
    const l = last();
    if (midSystem) {
      if (l && l.role === 'system') { l.content += '\n\n' + text; map[map.length - 1].seqs.push(seq); return; }
      if (l && l.role === 'user') { push({ role: 'system', content: text }, seq); return; }
      push({ role: 'user', content: [{ type: 'text', text }] }, seq); return;            // tras un turno del asistente: como turno del usuario
    }
    const block = { type: 'text', text: '<system-reminder>\n' + text + '\n</system-reminder>' };
    if (l && l.role === 'user') { if (typeof l.content === 'string') l.content = [{ type: 'text', text: l.content }]; l.content.push(block); map[map.length - 1].seqs.push(seq); return; }
    push({ role: 'user', content: [block] }, seq);
  };
  for (const e of (view || [])) {
    if (!e) continue;
    if (e.role === 'compaction') {
      if (e.block) push({ role: 'assistant', content: [clone(e.block)] }, e.seq);
      else if (e.summary) push({ role: 'user', content: [{ type: 'text', text: e.summary }] }, e.seq);
      continue;
    }
    if (e.role === 'user') {
      /* Un turno que NO llegó a tener respuesta (proveedor sin saldo, corte de red en la primera llamada, pausa antes de que conteste)
         deja en el hilo «mensaje del usuario + nota del turno» sin turno del asistente detrás. La API exige que una nota role:"system"
         cierre `messages` o vaya seguida de un turno del asistente: un mensaje del usuario justo después es un 400 y la conversación
         quedaría rota para siempre. Aquí esa nota huérfana pasa a ser texto del mensaje al que acompañaba y, si era un mensaje normal
         del usuario, el nuevo se une a él (un solo turno con varios bloques). Es determinista: el mismo hilo da siempre los mismos bytes. */
      let l = last();
      if (l && l.role === 'system' && messages.length >= 2 && messages[messages.length - 2].role === 'user') {
        const note = messages.pop(); const nm = map.pop(); l = last();
        if (typeof l.content === 'string') l.content = [{ type: 'text', text: l.content }];
        l.content.push({ type: 'text', text: '<system-reminder>\n' + note.content + '\n</system-reminder>' });
        map[map.length - 1].seqs.push(...nm.seqs);
        if (!l.content.some((b) => b.type === 'tool_result')) { l.content.push(...userBlocks(e.content, readMedia)); map[map.length - 1].seqs.push(e.seq); continue; }
      }
      push({ role: 'user', content: userBlocks(e.content, readMedia) }, e.seq); continue;
    }
    if (e.role === 'assistant') {
      let blocks;
      if (Array.isArray(e.raw) && e.raw.length) blocks = echoBlocks(e.raw, { stripThinking: inStrips(e.seq, strips) });
      else {
        blocks = [];
        if (e.text && String(e.text).trim()) blocks.push({ type: 'text', text: String(e.text) });
        for (const tc of (e.tool_calls || [])) blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.args && typeof tc.args === 'object' ? tc.args : {} });
      }
      if (!blocks.length) blocks = [{ type: 'text', text: '(sin texto)' }];
      push({ role: 'assistant', content: blocks }, e.seq); continue;
    }
    if (e.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: e.tool_call_id, content: Array.isArray(e.refs) && e.refs.length ? e.refs.map((n) => ({ type: 'tool_reference', tool_name: n })) : String(e.content ?? '') };
      if (e.err && !(Array.isArray(e.refs) && e.refs.length)) block.is_error = true;
      if (Array.isArray(e.media) && e.media.length && typeof block.content === 'string') {   /* pc2 */
        if (keepMedia.has(e)) { const imgs = toolImages(e.media, readMedia); if (imgs.length) block.content = [{ type: 'text', text: block.content || '(sin texto)' }, ...imgs]; }
        else block.content = (block.content || '') + TOOL_MEDIA_DROPPED;
      }
      /* todos los resultados de un mismo turno van en UN mensaje del usuario, en el orden de las llamadas; si entre dos
         resultados del mismo turno se coló una nota, el resultado se coloca con sus hermanos (delante de la nota) */
      const isResults = (m) => m && m.role === 'user' && Array.isArray(m.content) && m.content.length && m.content[0].type === 'tool_result' && m.content.every((b) => b.type === 'tool_result' || (b.type === 'text' && String(b.text).startsWith('<system-reminder>')));
      let at = messages.length - 1;
      if (at >= 1 && messages[at].role === 'system' && isResults(messages[at - 1])) at -= 1;
      const l = messages[at];
      if (isResults(l)) {
        const firstNote = l.content.findIndex((b) => b.type !== 'tool_result');
        if (firstNote < 0) l.content.push(block); else l.content.splice(firstNote, 0, block);
        map[at].seqs.push(e.seq);
      } else push({ role: 'user', content: [block] }, e.seq);
      continue;
    }
    if (e.role === 'note') { if (String(e.text || '').trim()) addNote(String(e.text), e.seq); continue; }
  }
  /* el primer mensaje debe ser del usuario (salvo el bloque de compactación del servidor, que abre como asistente) */
  if (messages.length && messages[0].role !== 'user' && !(messages[0].role === 'assistant' && Array.isArray(messages[0].content) && messages[0].content[0] && messages[0].content[0].type === 'compaction')) {
    messages.unshift({ role: 'user', content: [{ type: 'text', text: '(continuación de una conversación anterior)' }] }); map.unshift({ role: 'user', seqs: [] });
  }
  return { messages, map };
}

function setMarker(msg, ttl) {
  if (!msg || msg.role === 'system') return false;
  if (typeof msg.content === 'string') { if (!msg.content.trim()) return false; msg.content = [{ type: 'text', text: msg.content }]; }
  for (let i = msg.content.length - 1; i >= 0; i--) {
    const b = msg.content[i];
    if (markable(b)) { b.cache_control = ttl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' }; return true; }
    if (b && b.type === 'compaction') { b.cache_control = ttl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' }; return true; }
  }
  return false;
}

/**
 * Petición completa a /v1/messages.
 *   prefix: { system:[{text}], tools:[…definiciones ya en formato de la API…] }
 *   state:  { mid_system, marker_seq, strips, drop_block, off:{effort,fallbacks,speed,display,ttl} }
 *   opts:   { effort, speed, fallbacks, max_tokens, tail_ttl }
 * Devuelve { body, betas, tail_seq, n_messages }.
 */
export function buildRequest({ model, prefix, view, state = {}, opts = {}, readMedia = null }) {
  const c = caps(model); const off = state.off || {};
  const { messages, map } = toMessages(view, { midSystem: state.mid_system !== false && c.mid_system, strips: state.strips, readMedia });
  /* marcas de caché: fin del sistema (1 h) · fin de la petición anterior · fin de esta */
  const sysTtl = off.ttl ? '' : '1h';
  const system = (prefix.system || []).filter((s) => s && String(s.text || '').trim()).map((s) => ({ type: 'text', text: s.text }));
  if (system.length) system[0].cache_control = sysTtl ? { type: 'ephemeral', ttl: sysTtl } : { type: 'ephemeral' };
  let tailIdx = -1; for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role !== 'system') { tailIdx = i; break; }
  let tailSeq = 0;
  const tailTtl = off.ttl ? '' : (opts.tail_ttl === '1h' ? '1h' : '');
  if (tailIdx >= 0 && setMarker(messages[tailIdx], tailTtl)) { const s = map[tailIdx].seqs; tailSeq = s.length ? s[s.length - 1] : 0; }
  if (state.marker_seq && state.marker_seq !== tailSeq) {
    const prevIdx = map.findIndex((m) => m.seqs.includes(state.marker_seq));
    if (prevIdx >= 0 && prevIdx !== tailIdx) setMarker(messages[prevIdx], tailTtl);
  }
  const maxTok = Math.min(c.max_output, Math.max(1024, Number(opts.max_tokens) || (c.max_output >= 128000 ? 64000 : 16000)));
  const body = { model, max_tokens: maxTok, stream: true, messages };
  if (system.length) body.system = system;
  const tools = (prefix.tools || []).map((t) => ({ ...t }));
  if (tools.length) { body.tools = tools; body.tool_choice = { type: 'auto' }; }
  const betas = [];
  if (c.adaptive) {
    body.thinking = off.display ? { type: 'adaptive' } : { type: 'adaptive', display: 'summarized' };
    if (state.drop_block) { body.thinking.block_binding = { prefix_mismatch_behavior: 'drop_block' }; betas.push(BETA.binding); }
    const eff = opts.effort && opts.effort !== 'auto' ? opts.effort : c.default_effort;
    if (!off.effort && eff) body.output_config = { effort: eff };
  }
  if (c.fallbacks && opts.fallbacks !== false && !off.fallbacks) { body.fallbacks = 'default'; betas.push(BETA.fallback); }
  if (opts.speed === 'fast' && c.fast && !off.speed) { body.speed = 'fast'; if (c.fast === 'beta') betas.push(BETA.fast); }
  if (messages.some((m) => m.role === 'assistant' && Array.isArray(m.content) && m.content.some((b) => b && b.type === 'compaction'))) betas.push(BETA.compact);
  return { body, betas, tail_seq: tailSeq, n_messages: messages.length, map };
}

/** Petición de compactación a demanda: los MISMOS sistema, herramientas y ajustes; solo los mensajes que se resumen. */
export function buildCompaction({ model, prefix, older, state = {}, opts = {}, instructions = '', readMedia = null }) {
  const r = buildRequest({ model, prefix, view: older, state: { ...state, marker_seq: 0 }, opts, readMedia });
  const body = r.body;
  body.stream = false; body.max_tokens = Math.min(caps(model).max_output, Math.max(4096, Number(opts.compact_max_tokens) || 12000));
  delete body.fallbacks; delete body.speed;
  body.compaction = instructions && instructions.trim() ? { type: 'summarize', instructions: instructions.slice(0, 16384) } : { type: 'summarize' };
  const betas = [...new Set([...r.betas.filter((b) => b !== BETA.fallback && b !== BETA.fast), BETA.compact])];
  return { body, betas };
}

/* ───────────── errores ───────────── */
export class ProviderError extends Error {
  constructor(message, info = {}) { super(message); this.name = 'ProviderError'; Object.assign(this, info); }
}
/** Clasifica un error de la API: kind, retryable, param (qué opción degradar) y path (bloque que falló la comprobación). */
export function classify(status, data, headers = null) {
  const type = (data && data.error && data.error.type) || '';
  const raw = (data && data.error && data.error.message) || (data && data.raw) || (typeof data === 'string' ? data : '');
  const msg = String(raw || '').slice(0, 1200); const low = msg.toLowerCase();
  const out = { status, type, message: msg, kind: 'other', retryable: false };
  const retryAfter = headers && typeof headers.get === 'function' ? Number(headers.get('retry-after')) : NaN;
  if (Number.isFinite(retryAfter) && retryAfter > 0) out.retry_after_ms = Math.min(120000, retryAfter * 1000);
  if (status === 400 || status === 422) {
    if (/bound to a different conversation|invalid `?signature`? in `?thinking`?|thinking.*cannot be modified/.test(low)) {
      out.kind = 'prefix'; const m = /messages\.(\d+)\.content\.(\d+)/.exec(msg); if (m) out.path = { message: Number(m[1]), block: Number(m[2]) };
      return out;
    }
    if (/credit balance is too low|billing/.test(low)) { out.kind = 'credit'; return out; }
    if (/prompt is too long|context window|too many tokens|exceeds? the (maximum )?(context|token)|input is too long|model_context_window/.test(low)) { out.kind = 'context'; return out; }
    out.kind = 'param';
    if (/role 'system' is not supported|role "system"/.test(low)) out.param = 'mid_system';
    else if (/block_binding|prefix_mismatch/.test(low)) out.param = 'block_binding';
    else if (/defer_loading|tool_reference/.test(low)) out.param = 'deferral';
    else if (/compaction/.test(low)) out.param = 'compaction';
    else if (/\bttl\b/.test(low)) out.param = 'ttl';
    else if (/fallback/.test(low)) out.param = 'fallbacks';
    else if (/\bspeed\b|fast mode|fast-mode/.test(low)) out.param = 'speed';
    else if (/effort|output_config/.test(low)) out.param = 'effort';
    else if (/display/.test(low)) out.param = 'display';
    else if (/thinking/.test(low)) out.param = 'thinking';
    else if (/anthropic-beta|beta header|unexpected.*beta|invalid beta/.test(low)) out.param = 'betas';
    else if (/cache_control/.test(low)) out.param = 'cache_control';
    else out.kind = 'request';
    return out;
  }
  if (status === 401 || type === 'authentication_error') { out.kind = 'auth'; return out; }
  if (status === 402 || type === 'billing_error') { out.kind = 'credit'; return out; }
  if (status === 403 || type === 'permission_error') { out.kind = /credit balance/.test(low) ? 'credit' : 'auth'; return out; }
  if (status === 404 || type === 'not_found_error') { out.kind = 'model'; return out; }
  if (status === 413 || type === 'request_too_large') { out.kind = 'context'; return out; }
  if (status === 429 || type === 'rate_limit_error') { out.kind = 'rate'; out.retryable = true; return out; }
  if (status >= 500 || type === 'overloaded_error' || type === 'api_error' || type === 'timeout_error') { out.kind = 'overloaded'; out.retryable = true; return out; }
  return out;
}
const KIND_TEXT = {
  /* («sin saldo» y el texto original entre comillas: así lo reconoce también el planificador, lib/tl-exec.js → bloqueo por saldo, no reintento) */
  credit: 'La cuenta de Anthropic está sin saldo («credit balance is too low»). Cuando vuelva a tener, pide «continúa»: lo hecho hasta aquí está guardado. Se recarga en console.anthropic.com → Plans & Billing.',
  auth: 'La API key de Anthropic no es válida, está revocada o no tiene permiso para este modelo.',
  model: 'El modelo indicado no existe o tu cuenta no tiene acceso a él.',
  rate: 'Anthropic ha limitado el ritmo de peticiones de esta cuenta.',
  overloaded: 'Los servidores de Anthropic están saturados o han fallado.',
  context: 'La conversación no cabe en la ventana del modelo.',
  prefix: 'La API detectó que el historial enviado no coincide con el que produjo un bloque de razonamiento.',
  network: 'No se pudo conectar con Anthropic (fallo de red).',
};
export function describe(err) {
  const k = err && err.kind; const base = KIND_TEXT[k] || 'Anthropic rechazó la petición.';
  return `Claude [${(err && err.status) || k || 'error'}]: ${base}${err && err.message && k !== 'credit' ? ' — ' + String(err.message).slice(0, 300) : ''}`;
}

/* ───────────── lector del stream SSE ───────────── */
/** Reconstruye la respuesta EXACTA (bloques tal cual) a partir de los eventos. Puro: se prueba con un servidor simulado. */
export async function readStream(res, { onText = null, onThinking = null, onEvent = null } = {}) {
  const blocks = []; const msg = { id: null, model: null, stop_reason: null, stop_details: null, usage: {}, input_transformations: undefined };
  let sawStop = false;
  const mergeUsage = (u) => { if (u && typeof u === 'object') for (const k of Object.keys(u)) if (u[k] !== null && u[k] !== undefined) msg.usage[k] = u[k]; };
  const handle = (evt) => {
    if (onEvent) { try { onEvent(evt); } catch {} }
    switch (evt.type) {
      case 'message_start': {
        const m = evt.message || {}; msg.id = m.id || null; msg.model = m.model || null; mergeUsage(m.usage);
        if (Array.isArray(m.input_transformations)) msg.input_transformations = m.input_transformations;
        break;
      }
      case 'content_block_start': {
        const b = clone(evt.content_block || { type: 'text', text: '' });
        if (b.type === 'tool_use' || b.type === 'server_tool_use' || b.type === 'mcp_tool_use') b._json = '';
        if (b.type === 'text' && typeof b.text !== 'string') b.text = '';
        if (b.type === 'thinking' && typeof b.thinking !== 'string') b.thinking = '';
        blocks[evt.index] = b; break;
      }
      case 'content_block_delta': {
        const b = blocks[evt.index] || (blocks[evt.index] = { type: 'text', text: '' }); const d = evt.delta || {};
        if (d.type === 'text_delta') { b.text = (b.text || '') + (d.text || ''); if (onText && d.text) onText(d.text); }
        else if (d.type === 'thinking_delta') { b.thinking = (b.thinking || '') + (d.thinking || ''); if (onThinking && d.thinking) onThinking(d.thinking); }
        else if (d.type === 'signature_delta') b.signature = (b.signature || '') + (d.signature || '');
        else if (d.type === 'input_json_delta') b._json = (b._json || '') + (d.partial_json || '');
        else if (d.type === 'citations_delta') { (b.citations || (b.citations = [])).push(d.citation); }
        else if (d.type === 'compaction_delta') b.content = (b.content || '') + (d.content || '');
        else { b._unknown_delta = true; }
        break;
      }
      case 'content_block_stop': {
        const b = blocks[evt.index]; if (!b) break;
        if (typeof b._json === 'string') {
          const j = b._json; delete b._json;
          if (j.trim()) { try { b.input = JSON.parse(j); } catch { b._bad_json = j.slice(0, 2000); if (b.input === undefined) b.input = {}; } }
          else if (b.input === undefined || b.input === null) b.input = {};
        }
        b._closed = true; break;
      }
      case 'message_delta': {
        const d = evt.delta || {};
        if (d.stop_reason) msg.stop_reason = d.stop_reason;
        if (d.stop_details) msg.stop_details = d.stop_details;
        mergeUsage(evt.usage);
        if (Array.isArray(evt.input_transformations)) msg.input_transformations = evt.input_transformations;
        break;
      }
      case 'message_stop': sawStop = true; break;
      case 'error': {
        const info = classify(evt.error && evt.error.type === 'overloaded_error' ? 529 : 500, { error: evt.error || {} });
        throw new ProviderError('Claude (durante la respuesta): ' + ((evt.error && evt.error.message) || 'error'), { ...info, midstream: true });
      }
      default: break;
    }
  };
  const reader = res.body.getReader(); const dec = new TextDecoder('utf-8'); let buf = '';
  const feed = (chunk) => {
    let data = ''; for (const line of chunk.split('\n')) { const l = line.replace(/\r$/, ''); if (l.startsWith('data:')) data += l.slice(5).trimStart(); }
    if (!data) return; let evt; try { evt = JSON.parse(data); } catch { return; } handle(evt);
  };
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let m; while ((m = /\r?\n\r?\n/.exec(buf))) { feed(buf.slice(0, m.index)); buf = buf.slice(m.index + m[0].length); }
  }
  if (buf.trim()) feed(buf);
  if (!sawStop && !msg.stop_reason) throw new ProviderError('Claude: la respuesta se cortó antes de terminar (conexión cerrada).', { kind: 'network', retryable: true, midstream: true });
  /* una llamada a herramienta que quedó a medias (corte por max_tokens) no es reenviable: se aparta y se avisa al motor */
  const content = []; const truncated = [];
  for (const b of blocks) {
    if (!b) continue;
    if ((b.type === 'tool_use' || b.type === 'server_tool_use') && (b._bad_json || !b._closed)) { truncated.push({ name: b.name, id: b.id }); continue; }
    const c = {}; for (const k of Object.keys(b)) if (k[0] !== '_') c[k] = b[k];
    content.push(c);
  }
  return { id: msg.id, model: msg.model, content, stop_reason: msg.stop_reason, stop_details: msg.stop_details, usage: msg.usage, input_transformations: msg.input_transformations, truncated_tool_calls: truncated };
}

/* ───────────── HTTP ───────────── */
function headersFor({ apiKey, betas, workspaceId, stream }) {
  const h = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json', accept: stream ? 'text/event-stream' : 'application/json' };
  if (workspaceId) h['anthropic-workspace-id'] = workspaceId;
  if (betas && betas.length) h['anthropic-beta'] = [...new Set(betas)].join(',');
  return h;
}
export function baseUrl(env = process.env) { return String((env && env.ANTHROPIC_BASE_URL) || 'https://api.anthropic.com').replace(/\/+$/, '').replace(/\/v1$/, ''); }

async function post({ apiKey, base, body, betas, signal, workspaceId, fetchImpl }) {
  const f = fetchImpl || fetch; let r;
  try { r = await f(`${base || baseUrl()}/v1/messages`, { method: 'POST', headers: headersFor({ apiKey, betas, workspaceId, stream: !!body.stream }), body: JSON.stringify(body), signal: signal || undefined }); }
  catch (e) { if (e && e.name === 'AbortError') throw e; throw new ProviderError('Claude: ' + ((e && e.message) || 'fallo de red'), { kind: 'network', retryable: true }); }
  if (r.ok) return r;
  const txt = await r.text().catch(() => ''); let data; try { data = JSON.parse(txt); } catch { data = { raw: txt.slice(0, 600) }; }
  const info = classify(r.status, data, r.headers);
  throw new ProviderError(`Claude [${r.status}]${info.type ? ' ' + info.type : ''}: ${info.message}`, info);
}

/** Una llamada al modelo en streaming. Devuelve la respuesta reconstruida (bloques exactos, uso, motivo de parada). */
export async function call({ apiKey, base, body, betas = [], signal = null, workspaceId = '', onText = null, onThinking = null, fetchImpl = null }) {
  const r = await post({ apiKey, base, body, betas, signal, workspaceId, fetchImpl });
  const ct = String(r.headers.get('content-type') || '');
  if (body.stream && r.body && /text\/event-stream/i.test(ct)) return readStream(r, { onText, onThinking });
  const j = await r.json();                                   // un proxy que no deja pasar SSE: mismo tratamiento
  return { id: j.id || null, model: j.model || null, content: Array.isArray(j.content) ? j.content : [], stop_reason: j.stop_reason || null, stop_details: j.stop_details || null, usage: j.usage || {}, input_transformations: j.input_transformations, truncated_tool_calls: [] };
}

/** Mantiene viva la caché: la MISMA petición con max_tokens 0 y sin stream. Solo se paga la lectura de caché. */
export async function keepAlive({ apiKey, base, body, betas = [], signal = null, workspaceId = '', fetchImpl = null }) {
  const b = { ...body, max_tokens: 0 }; delete b.stream;
  const r = await post({ apiKey, base, body: b, betas, signal, workspaceId, fetchImpl });
  const j = await r.json().catch(() => ({}));
  return { usage: j.usage || {}, model: j.model || null };
}

/** Compactación a demanda: devuelve { block, usage, stop_reason } (block = null si no hubo resumen). */
export async function compact({ apiKey, base, body, betas = [], signal = null, workspaceId = '', fetchImpl = null }) {
  const r = await post({ apiKey, base, body, betas, signal, workspaceId, fetchImpl });
  const j = await r.json();
  const block = (Array.isArray(j.content) ? j.content : []).find((b) => b && b.type === 'compaction' && b.content) || null;
  return { block: j.stop_reason === 'compaction' ? block : null, usage: j.usage || {}, stop_reason: j.stop_reason || null, model: j.model || null };
}

/* ───────────── utilidades del turno ───────────── */
/** Texto visible, llamadas a herramientas del cliente y resumen de razonamiento de una respuesta. */
export function digest(content) {
  let text = ''; const toolCalls = []; let thinking = 0; const notices = [];
  for (const b of (content || [])) {
    if (!b) continue;
    if (b.type === 'text') text += b.text || '';
    else if (b.type === 'tool_use') toolCalls.push({ id: b.id, name: b.name, args: b.input && typeof b.input === 'object' ? b.input : {} });
    else if (isThinking(b)) thinking++;
    else if (b.type === 'fallback') notices.push(`Claude: ${(b.from && b.from.model) || 'el modelo'} declinó la petición y ${(b.to && b.to.model) || 'otro modelo'} continuó (relevo del servidor).`);
  }
  return { text, toolCalls, thinking, notices };
}
/** Tamaño real del prompt de una respuesta (lo no cacheado + lo escrito + lo leído). */
export function promptTokens(usage) { const u = usage || {}; return (Number(u.input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0); }

/** Definición de herramienta interna ({name,description,parameters}) → formato de la API, con carga diferida opcional. */
export function toolDef(t, { schema = null, defer = false } = {}) {
  const d = { name: t.name, description: String(t.description || ''), input_schema: schema ? schema(t) : (t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} }) };
  if (defer) d.defer_loading = true;
  return d;
}

export default { AG_ANTHROPIC_BUILD, BETA, caps, echoBlocks, keptToolMedia, TOOL_MEDIA_STEP, TOOL_MEDIA_DROPPED, toMessages, buildRequest, buildCompaction, ProviderError, classify, describe, readStream, call, keepAlive, compact, digest, promptTokens, toolDef, baseUrl };

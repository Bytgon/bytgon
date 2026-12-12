// lib/context-guard.js — v186 · 🛡 CONTEXTO NIVEL DIOS: el guardián que está entre el hilo y el modelo
// ============================================================================================================
// Garantías (en este orden, siempre, antes de CADA llamada al modelo):
//   1. NINGÚN binario entra como texto en el contexto: data URLs y base64 (de resultados de herramientas antiguos, de argumentos
//      que el modelo copió, de adjuntos pegados) se sustituyen por una nota corta con tipo y tamaño. Causa raíz de las
//      peticiones de 2,7 M tokens del 09-10-2026: un resultado de generate_image con varias copias base64 de la imagen volvía
//      del panel en el historial y se mandaba tal cual al modelo (≈ 10 MB de texto = 2,7 M tokens = 3 $ por llamada).
//   2. Las imágenes viajan como imágenes SOLO en el turno actual (y nunca a un modelo sin visión: antes las describe el
//      subagente). Las de turnos anteriores quedan como una nota con su nombre, utilizable como referencia por nombre.
//   3. Cada mensaje tiene un tope razonable (resultados antiguos más cortos que los recientes; respuestas largas recortadas
//      por la cola; argumentos de herramientas sin binario).
//   4. El conjunto cabe en la ventana REAL del modelo (catálogo del router o tabla por familia) descontando la salida máxima,
//      el esquema de herramientas y un margen: si no cabe se degrada por niveles (A recortes · resumen · B omitir tramos
//      antiguos tras el ancla · C recortar el último mensaje) y, si aun así no cabe, NO se llama al modelo y se explica.
// Determinista, sin dependencias, sin tocar el hilo del usuario (trabaja sobre copias). Español.
// ============================================================================================================

const DATAURL_RE = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?(;[^,]*)?;base64,/i;
const B64_ALPHABET_RE = /^[A-Za-z0-9+/]+={0,2}$/;
export const BINARY_MIN_CHARS = 1024;          // a partir de aquí una cadena «de solo base64» se considera binario
const BINARY_KEYS = new Set(['base64', 'data_url', '_image_data_url', 'partials', 'thumb', 'thumb_data_url', 'b64_json', 'image_base64', 'audio_base64', 'stdout_base64', 'content_base64', 'bytes_base64']);
const KEEP_SMALL_CHARS = 1536;                 // un data URL muy pequeño (icono/thumb) puede quedarse si NO está en una clave binaria
const RE_DATAURL_INLINE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[^,\s"']*)?;base64,[A-Za-z0-9+/=]{512,}/gi;
const RE_B64_RUN = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{2048,}={0,2}(?![A-Za-z0-9+/=])/g;

export function fmtBytes(n) { n = Number(n) || 0; return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }
function b64Bytes(len) { return Math.floor(len * 3 / 4); }
/** ¿Esta cadena es un binario (data URL base64 o base64 puro largo)? */
export function looksBinary(s) {
  if (typeof s !== 'string' || s.length < 256) return false;
  if (DATAURL_RE.test(s)) return true;
  if (s.length < BINARY_MIN_CHARS) return false;
  const head = s.slice(0, 4096).replace(/\s+/g, '');
  return head.length >= 1000 && B64_ALPHABET_RE.test(head);
}
function binaryNote(s, key) {
  const m = DATAURL_RE.exec(s); const mime = (m && m[1]) || '';
  const payloadLen = m ? s.length - m[0].length : s.length;
  return `[binario omitido del contexto: ${mime || (key ? key : 'base64')} · ${fmtBytes(b64Bytes(payloadLen))} — los bytes no caben en el contexto; usa la ruta/URL/id del resultado o reejecuta la herramienta]`;
}
/** Quita cadenas binarias de un texto suelto (data URLs incrustados, tiradas de base64). */
export function scrubText(s, stats = null) {
  if (typeof s !== 'string' || s.length < 512) return s;
  let out = s.replace(RE_DATAURL_INLINE, (m) => { if (stats) { stats.removed_bytes += m.length; stats.stripped++; } return binaryNote(m); });
  out = out.replace(RE_B64_RUN, (m) => { if (stats) { stats.removed_bytes += m.length; stats.stripped++; } return `[base64 omitido del contexto: ${fmtBytes(b64Bytes(m.length))}]`; });
  return out;
}
/** Copia profunda sin binario: claves binarias fuera (salvo valores minúsculos), cadenas binarias → nota, texto con binario incrustado → limpio. */
export function stripBinary(value, { stats = null, depth = 0, maxDepth = 8, keepSmallKeys = false } = {}) {
  const st = stats || { removed_bytes: 0, stripped: 0 };
  const walk = (v, d, key) => {
    if (v == null) return v;
    if (typeof v === 'string') {
      if (looksBinary(v)) { if (keepSmallKeys && v.length <= KEEP_SMALL_CHARS && !BINARY_KEYS.has(key)) return v; st.removed_bytes += v.length; st.stripped++; return binaryNote(v, key); }
      return scrubText(v, st);
    }
    if (typeof v !== 'object') return v;
    if (d > maxDepth) return '[objeto demasiado profundo omitido]';
    if (Array.isArray(v)) return v.slice(0, 500).map((x) => walk(x, d + 1, key));
    const out = {}; let n = 0;
    for (const [k, x] of Object.entries(v)) {
      if (n++ > 400) { out._more = 'claves omitidas'; break; }
      if (BINARY_KEYS.has(k) && typeof x === 'string' && x.length > KEEP_SMALL_CHARS) { st.removed_bytes += x.length; st.stripped++; out[k] = binaryNote(x, k); continue; }
      if (BINARY_KEYS.has(k) && Array.isArray(x)) { st.removed_bytes += JSON.stringify(x).length; st.stripped++; out[k] = `[${k}: ${x.length} elementos binarios omitidos]`; continue; }
      out[k] = walk(x, d + 1, k);
    }
    return out;
  };
  return walk(value, depth, '');
}
/** Recorte con cabeza y cola (nunca corta sin avisar). */
export function capText(s, head, tail = 0, note = 'recortado') {
  s = String(s ?? ''); if (s.length <= head + tail + 240) return s;
  const omitted = s.length - head - tail;
  return s.slice(0, head) + `\n… [${note}: ${omitted} caracteres omitidos] …` + (tail ? '\n' + s.slice(-tail) : '');
}

/* ------------------------------------------------------------------ */
/* tokens y ventanas                                                   */
/* ------------------------------------------------------------------ */
export function estimateTokens(s) { if (s == null) return 0; const str = typeof s === 'string' ? s : (() => { try { return JSON.stringify(s); } catch { return String(s); } })(); return Math.ceil(str.length / 3.6); }
export const IMAGE_TOKENS = 1100;              // aproximación por imagen (detalle alto en 1024px ≈ 765–1500 tokens según proveedor)
export function msgTokens(m) {
  if (!m) return 0; let n = 4;
  if (typeof m.content === 'string') n += estimateTokens(m.content);
  else if (Array.isArray(m.content)) for (const p of m.content) n += p?.type === 'text' ? estimateTokens(p.text) : (p?.type === 'image_url' ? IMAGE_TOKENS : 200);
  if (m.tool_calls) n += estimateTokens(m.tool_calls);
  return n;
}
export function convoTokens(convo) { let n = 0; for (const m of convo || []) n += msgTokens(m); return n; }
let _toolsCache = { len: -1, tokens: 0 };
export function toolsTokens(tools) { try { const s = JSON.stringify(tools || []); if (s.length === _toolsCache.len) return _toolsCache.tokens; _toolsCache = { len: s.length, tokens: Math.ceil(s.length / 3.8) }; return _toolsCache.tokens; } catch { return 0; } }
const WINDOWS = [
  [/gpt-6|gpt-5\.[0-9]|gpt-5\b|gpt-4\.1|^o3|^o4|codex/i, 400000], [/gpt-4o|gpt-4-turbo/i, 128000], [/claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6)/i, 1000000], [/claude/i, 200000], [/gemini/i, 1000000], [/glm/i, 200000],   /* v190 · familia Claude 5 = 1M */
  [/deepseek/i, 128000], [/qwen/i, 131072], [/llama/i, 131072], [/mistral|mixtral|magistral|codestral/i, 128000], [/grok/i, 131072], [/kimi|moonshot/i, 131072], [/minimax/i, 1000000], [/sonar|perplexity/i, 127000],
];
/** Ventana de contexto del modelo: env BYTGON_CONTEXT_WINDOW > catálogo (bytgon.context) > tabla por familia > 128k. */
export function contextWindowFor({ provider = '', model = '', catalogModel = null, env = process.env } = {}) {
  const forced = parseInt((env && env.BYTGON_CONTEXT_WINDOW) || '', 10); if (forced > 2000) return forced;
  const c = catalogModel && Number(catalogModel.context); if (c > 2000) return c;
  const id = String(model || '').toLowerCase().split('/').pop();
  for (const [re, w] of WINDOWS) if (re.test(id)) return w;
  return 128000;
}
/** ¿El modelo ve imágenes? true / false / null (desconocido → se intenta y se corrige si el proveedor se queja). */
export function modelHasVision({ provider = '', model = '', catalogModel = null } = {}) {
  if (catalogModel) {
    const caps = (catalogModel.caps || []).map((x) => String(x).toLowerCase()); const mods = (catalogModel.modalities || []).map((x) => String(x).toLowerCase());
    if (caps.includes('vision') || mods.includes('image-in') || mods.includes('image_input')) return true;
    if (caps.length || mods.length) return false;
  }
  const id = String(model || '').toLowerCase();
  if (/gpt-4o|gpt-4\.1|gpt-5|gpt-6|^o3|^o4|claude-3|claude-4|claude-[a-z]+-[45]|gemini|llava|pixtral|qwen.*vl|vision|gemma-3|gemma-4|grok-[2-9].*vision|kimi-vl|glm-4\.?[1-9]v|glm-.*v\b/i.test(id)) return true;
  if (/^(deepseek-(chat|reasoner|v3|r1)|glm-[0-9.]+|qwen3-(?!vl)|mistral-(small|medium|large)|codestral|o1-mini|text-|gpt-3)/i.test(id.split('/').pop())) return false;
  return null;
}

/* ------------------------------------------------------------------ */
/* saneado del historial que manda el panel                            */
/* ------------------------------------------------------------------ */
const ALLOWED_ROLES = new Set(['user', 'assistant', 'tool']);
function partName(p) { return String((p && (p.name || p.filename || (p.image_url && p.image_url.name))) || '').slice(0, 120); }
function imageStub(name, when, vision) {
  return `[imagen adjunta${name ? ' «' + name + '»' : ''} ${when}${vision === false ? ' (el modelo activo no ve imágenes)' : ''} — como referencia: generate_image(references:["${name || 'nombre-del-adjunto'}"]) · para VERLA (cuesta una llamada de visión): view_image(image:"${name || 'nombre-del-adjunto'}")]`;
}
/* v187 — ¿el usuario quiere que el agente VEA lo que hay en las imágenes? Si solo las adjunta como referencia (generar/editar «con estas
   fotos», «tal cual»), no hace falta gastar una llamada de visión: el modelo las pasa por nombre y puede llamar a view_image si lo necesita. */
const SEE_RE = /\b(qu[eé]\s+(hay|ves|pone|dice|es|son|aparece|muestra|sale)|describe|descr[ií]be|describir|analiza|anal[ií]za|analizar|interpreta|explica(me)?\s+(la|esta|estas|las)\s+(imagen|foto|captura)|lee(r)?\b|l[eé]e(lo|la|las)?\b|transcrib|extrae|extraer|identifica|reconoce|cu[aá]ntos|cu[aá]ntas|cu[aá]l(es)?\s+(es|son)|mira(r)?\b|m[ií]ra(la|las)|observa|revisa|rev[ií]sa|compara|detecta|verifica|comprueba|corrige|arregla|soluciona|captura|pantallazo|screenshot|error|fallo|bug|traduce|traducir|ocr|texto de|qu[eé] dice|what('s| is| do you see| does it say)|describe|analy[sz]e|read\b|transcribe|extract|identify|look at|check|fix|compare|caption|alt text)\b/i;
const NO_SEE_RE = /\b(tal cual|sin (verlas|verla|mirarlas|analizarlas)|solo (como|de) referencia|como referencia|de referencia|no (hace falta|necesitas) (verlas|verla|mirarlas)|as[- ]is|without (looking|viewing))\b/i;
export function wantsVision(text) {
  const t = String(text || '').slice(0, 4000);
  if (!t.trim()) return false;
  if (NO_SEE_RE.test(t)) return false;
  return SEE_RE.test(t);
}
/**
 * Sanea los mensajes que llegan del panel. Devuelve copias limpias con la forma estricta de cada proveedor y estadísticas.
 * opts: modelVision (true|false|null), keepImageTurns (1 = solo el turno actual), maxImages (16), maxImageBytes (40 MB),
 *       recentToolCap (60k), oldToolCap (12k), assistantCap (32k), userCap (90k), argsCap (8k), recentWindow (8 mensajes).
 */
export function sanitizeHistory(messages, opts = {}) {
  const o = { modelVision: null, keepImageTurns: 1, maxImages: 16, maxImageBytes: 40 * 1024 * 1024, recentToolCap: 60_000, oldToolCap: 12_000, assistantCap: 32_000, userCap: 90_000, argsCap: 8_000, recentWindow: 8, ...opts };
  const stats = { removed_bytes: 0, stripped: 0, images_kept: 0, images_stubbed: 0, files_stubbed: 0, capped: 0, dropped_roles: 0, notes: [] };
  const src = Array.isArray(messages) ? messages : [];
  const userIdx = []; src.forEach((m, i) => { if (m && m.role === 'user') userIdx.push(i); });
  const keepFrom = userIdx.length ? userIdx[Math.max(0, userIdx.length - Math.max(1, o.keepImageTurns))] : 0;
  const recentFrom = Math.max(0, src.length - o.recentWindow);
  const out = [];
  let imgCount = 0, imgBytes = 0;
  for (let i = 0; i < src.length; i++) {
    const m = src[i]; if (!m || typeof m !== 'object' || !ALLOWED_ROLES.has(m.role)) { stats.dropped_roles++; continue; }
    const isLastUser = userIdx.length && i === userIdx[userIdx.length - 1];
    if (m.role === 'user') {
      if (typeof m.content === 'string' || m.content == null) {
        let t = String(m.content ?? '');
        if (looksBinary(t)) { stats.removed_bytes += t.length; stats.stripped++; t = binaryNote(t); } else t = scrubText(t, stats);
        const cap = isLastUser ? o.userCap * 2 : o.userCap; if (t.length > cap) { t = capText(t, Math.floor(cap * 0.85), Math.floor(cap * 0.1), 'mensaje largo recortado'); stats.capped++; }
        out.push({ role: 'user', content: t }); continue;
      }
      if (Array.isArray(m.content)) {
        const parts = []; const when = i >= keepFrom ? 'en este turno' : 'en un turno anterior';
        for (const p of m.content) {
          if (!p || typeof p !== 'object') continue;
          if (p.type === 'text') { let t = String(p.text ?? ''); if (looksBinary(t)) { stats.removed_bytes += t.length; stats.stripped++; t = binaryNote(t); } else t = scrubText(t, stats); const cap = isLastUser ? o.userCap * 2 : o.userCap; if (t.length > cap) { t = capText(t, Math.floor(cap * 0.85), Math.floor(cap * 0.1), 'mensaje largo recortado'); stats.capped++; } if (t) parts.push({ type: 'text', text: t }); continue; }
          if (p.type === 'image_url' || p.type === 'input_image' || p.type === 'image') {
            const url = String((p.image_url && (typeof p.image_url === 'string' ? p.image_url : p.image_url.url)) || p.url || p.data_url || '');
            const name = partName(p);
            const okKind = /^data:image\//i.test(url) || /^https?:\/\//i.test(url);
            const bytes = /^data:/i.test(url) ? b64Bytes(url.length) : 0;
            if (i >= keepFrom && o.modelVision !== false && okKind && imgCount < o.maxImages && imgBytes + bytes <= o.maxImageBytes) {
              imgCount++; imgBytes += bytes; stats.images_kept++;
              const part = { type: 'image_url', image_url: { url } }; const det = p.image_url && typeof p.image_url === 'object' && p.image_url.detail; if (det) part.image_url.detail = det;
              parts.push(part);
            } else {
              stats.images_stubbed++; if (i >= keepFrom && o.modelVision !== false && (imgCount >= o.maxImages || imgBytes + bytes > o.maxImageBytes)) stats.notes.push(`imagen ${name || '#' + (imgCount + 1)} no enviada: tope de ${o.maxImages} imágenes / ${fmtBytes(o.maxImageBytes)} por turno`);
              if (/^data:/i.test(url)) stats.removed_bytes += url.length;
              parts.push({ type: 'text', text: imageStub(name, when, o.modelVision) });
            }
            continue;
          }
          if (p.type === 'file' || p.type === 'input_file') {
            const name = partName(p);
            if (i >= keepFrom) { parts.push({ ...p }); continue; }    // el turno actual lo consume stageAttachmentsInConvo (bytes → /tmp)
            stats.files_stubbed++; if (typeof p.data_url === 'string') stats.removed_bytes += p.data_url.length;
            parts.push({ type: 'text', text: `[archivo adjunto${name ? ' «' + name + '»' : ''} en un turno anterior (${p.mime || 'tipo desconocido'}${p.size ? ', ' + fmtBytes(p.size) : ''}) — si lo necesitas pide al usuario que lo vuelva a adjuntar o búscalo en el repo]` });
            continue;
          }
          // tipos desconocidos: nunca al proveedor
        }
        out.push({ role: 'user', content: parts.length ? parts : '' }); continue;
      }
      out.push({ role: 'user', content: '' }); continue;
    }
    if (m.role === 'assistant') {
      let t = typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.filter((p) => p && p.type === 'text').map((p) => p.text).join('\n') : String(m.content ?? ''));
      t = scrubText(t, stats); if (t.length > o.assistantCap) { t = capText(t, Math.floor(o.assistantCap * 0.8), Math.floor(o.assistantCap * 0.12), 'respuesta larga recortada'); stats.capped++; }
      const msg = { role: 'assistant', content: t };
      if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
        msg.tool_calls = m.tool_calls.slice(0, 64).map((tc) => {
          const f = tc && tc.function; const name = (tc && (tc.name || (f && f.name))) || '';
          let args = tc && (tc.args !== undefined ? tc.args : (f && f.arguments));
          if (typeof args === 'string') { args = scrubText(args, stats); if (args.length > o.argsCap) { args = capText(args, o.argsCap, 0, 'argumentos recortados'); stats.capped++; } }
          else if (args && typeof args === 'object') { args = stripBinary(args, { stats }); const s = JSON.stringify(args); if (s.length > o.argsCap) { args = { _truncated: true, preview: s.slice(0, o.argsCap) }; stats.capped++; } }
          const outTc = { id: tc && tc.id, name, args: args === undefined ? {} : args };
          if (tc && tc.extra_content) outTc.extra_content = tc.extra_content;
          return outTc;
        });
      }
      out.push(msg); continue;
    }
    if (m.role === 'tool') {
      let c = m.content; let s;
      if (typeof c !== 'string') { try { s = JSON.stringify(stripBinary(c, { stats })); } catch { s = String(c); } }
      else {
        let parsed = null; if (c.length > 64 && (c[0] === '{' || c[0] === '[')) { try { parsed = JSON.parse(c); } catch { parsed = null; } }
        s = parsed !== null ? JSON.stringify(stripBinary(parsed, { stats })) : (looksBinary(c) ? (stats.removed_bytes += c.length, stats.stripped++, binaryNote(c)) : scrubText(c, stats));
      }
      const cap = i >= recentFrom ? o.recentToolCap : o.oldToolCap;
      if (s.length > cap) { s = capText(s, Math.floor(cap * 0.82), Math.floor(cap * 0.12), i >= recentFrom ? 'resultado largo recortado' : 'resultado antiguo recortado (reejecuta la herramienta si lo necesitas entero)'); stats.capped++; }
      out.push({ role: 'tool', tool_call_id: m.tool_call_id, ...(m.name ? { name: m.name } : {}), content: s }); continue;
    }
  }
  return { messages: out, stats };
}
export function hasCurrentTurnImages(messages) {
  for (let i = (messages || []).length - 1; i >= 0; i--) { const m = messages[i]; if (!m || m.role !== 'user') continue; return Array.isArray(m.content) && m.content.some((p) => p && (p.type === 'image_url' || p.type === 'input_image')); }
  return false;
}

/* ------------------------------------------------------------------ */
/* presupuesto: que TODO quepa en la ventana del modelo                 */
/* ------------------------------------------------------------------ */
function headAnchorEnd(convo) { let h = 0; while (h < convo.length && convo[h] && convo[h].role === 'system') h++; if (h < convo.length && convo[h] && convo[h].role === 'user') h++; return h; }
/**
 * Ajusta `convo` (en sitio) para que quepa. maxLevel: 'A' (recortes de lo antiguo) · 'B' (+ omitir tramos antiguos tras el ancla)
 * · 'C' (+ recortar el último mensaje del usuario y el ancla). Devuelve { fits, estimate, budget, window, actions, dropped }.
 */
export function fitBudget(convo, { window = 128000, maxOutput = 8192, toolsTokens: tt = 0, margin = 0.06, keepRecent = 6, maxLevel = 'C' } = {}) {
  const budget = Math.max(4000, Math.floor(window * (1 - margin)) - maxOutput - tt);
  const actions = []; let est = convoTokens(convo); let dropped = 0;
  const done = (fits) => ({ fits, estimate: est, budget, window, actions, dropped, tools_tokens: tt, max_output: maxOutput });
  if (est <= budget) return done(true);
  const n = convo.length; const headEnd = headAnchorEnd(convo);
  // A · recortar lo antiguo (fuera de los últimos keepRecent): resultados a 1,2k · respuestas a 3k · imágenes antiguas fuera
  const protectedFrom = Math.max(headEnd, n - keepRecent); let touched = 0;
  for (let i = headEnd; i < protectedFrom; i++) {
    const m = convo[i]; if (!m) continue;
    if (m.role === 'tool' && typeof m.content === 'string' && m.content.length > 1600) { m.content = capText(m.content, 1200, 0, 'resultado antiguo compactado — reejecuta la herramienta si necesitas el dato completo'); touched++; }
    else if (m.role === 'assistant' && typeof m.content === 'string' && m.content.length > 4000) { m.content = capText(m.content, 3000, 0, 'respuesta antigua compactada'); touched++; }
    else if (m.role === 'user' && Array.isArray(m.content) && m.content.some((p) => p && p.type === 'image_url')) { m.content = m.content.map((p) => p && p.type === 'image_url' ? { type: 'text', text: '[imagen de un turno anterior omitida por presupuesto de contexto]' } : p); touched++; }
    else if (m.role === 'user' && typeof m.content === 'string' && m.content.length > 8000) { m.content = capText(m.content, 6000, 0, 'mensaje antiguo compactado'); touched++; }
  }
  if (touched) actions.push('A:' + touched);
  est = convoTokens(convo); if (est <= budget || maxLevel === 'A') return done(est <= budget);
  // B · omitir tramos antiguos tras el ancla (pares assistant↔tool enteros) hasta caber
  while (est > budget && convo.length - headEnd > keepRecent + 1) {
    const m = convo[headEnd]; let cut = 1;
    if (m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) { while (headEnd + cut < convo.length && convo[headEnd + cut] && convo[headEnd + cut].role === 'tool') cut++; }
    else if (m && m.role === 'tool') { while (headEnd + cut < convo.length && convo[headEnd + cut] && convo[headEnd + cut].role === 'tool') cut++; }
    convo.splice(headEnd, cut); dropped += cut; est = convoTokens(convo);
  }
  if (dropped) {
    convo.splice(headEnd, 0, { role: 'user', content: `[CONTEXTO OMITIDO POR PRESUPUESTO (v186): ${dropped} mensajes antiguos de ESTA MISMA conversación no caben en la ventana del modelo (${Math.round(window / 1000)}k tokens). El 📒 libro de la tarea del system prompt conserva correcciones, valores exactos y pasos ya ejecutados: NO repitas pasos; si necesitas un dato antiguo, pídelo o reejecuta la herramienta. Continúa desde el final.]` });
    actions.push('B:' + dropped); est = convoTokens(convo);
  }
  if (est <= budget || maxLevel === 'B') return done(est <= budget);
  // C · el último mensaje del usuario (y el ancla) no caben: recortar texto y dejar como mucho 2 imágenes
  for (const idx of [convo.length - 1, headEnd - 1]) {
    if (est <= budget) break;
    const m = convo[idx]; if (!m || m.role !== 'user') continue;
    const over = est - budget; const overChars = Math.ceil(over * 3.6 * 1.15) + 2000;   // con margen: un solo recorte deja holgura
    if (typeof m.content === 'string') { if (m.content.length > 2000) { m.content = capText(m.content, Math.max(1500, m.content.length - overChars - 400), 400, 'mensaje recortado por presupuesto de contexto'); actions.push('C:texto'); } }
    else if (Array.isArray(m.content)) {
      let imgs = 0; m.content = m.content.map((p) => { if (p && p.type === 'image_url') { imgs++; return imgs <= 2 ? p : { type: 'text', text: '[imagen no enviada: tope de imágenes por presupuesto de contexto]' }; } return p; });
      const tIdx = m.content.findIndex((p) => p && p.type === 'text' && p.text && p.text.length > 2000);
      if (tIdx >= 0) { const t = m.content[tIdx].text; m.content[tIdx] = { type: 'text', text: capText(t, Math.max(1500, t.length - overChars - 400), 400, 'mensaje recortado por presupuesto de contexto') }; }
      actions.push('C:partes');
    }
    est = convoTokens(convo);
  }
  return done(est <= budget);
}
/** Resumen humano de un ajuste (para el registro de actividad). */
export function describeFit(fit) {
  if (!fit) return '';
  const k = (n) => Math.round(Number(n) / 1000) + 'k';
  const parts = [`≈${k(fit.estimate)} de ${k(fit.budget)} tokens útiles (ventana ${k(fit.window)} − salida ${k(fit.max_output)} − herramientas ${k(fit.tools_tokens)})`];
  for (const a of fit.actions || []) { if (a.startsWith('A:')) parts.push(`${a.slice(2)} mensajes antiguos recortados`); else if (a.startsWith('B:')) parts.push(`${a.slice(2)} mensajes antiguos omitidos`); else if (a.startsWith('C')) parts.push('último mensaje recortado'); }
  return parts.join(' · ');
}
export default { looksBinary, scrubText, stripBinary, capText, estimateTokens, msgTokens, convoTokens, toolsTokens, contextWindowFor, modelHasVision, sanitizeHistory, hasCurrentTurnImages, fitBudget, describeFit, fmtBytes, wantsVision, IMAGE_TOKENS, BINARY_MIN_CHARS };

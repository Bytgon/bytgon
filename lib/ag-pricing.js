// lib/ag-pricing.js — 🐲 Bytgon · v204 «Motor 2» · PRECIO EXACTO de una llamada a Claude (con caché, por duración y por intento)
// =====================================================================================================================
// Por qué existe: el contador del panel valoraba `claude-fable-5-2` con la fila de «claude-fable-5» (10/50 $ y lectura de
// caché a 0,1×) cuando su tarifa es 8/40 $ y la lectura cuesta 0,025×; y sumaba como gasto las llamadas rechazadas con un
// 400, que Anthropic no cobra.
//
// Qué hace:
//   · tabla por modelo (USD por millón de tokens), tomada de la página de precios de Anthropic el 12-nov-2026
//     (https://platform.claude.com/docs/en/about-claude/pricing): entrada, salida y multiplicador de lectura de caché;
//     escritura de caché = 1,25× (5 min) o 2× (1 h) de la entrada; modo rápido = 2×; Haiku 5.5 cambia de tarifa cuando
//     el prompt de ESA petición pasa de 100.000 tokens (cuentan lecturas y escrituras de caché);
//   · `costOf(model, usage)`: recibe el objeto `usage` TAL CUAL lo devuelve la API (input_tokens = solo lo no cacheado,
//     cache_creation_input_tokens, cache_read_input_tokens, cache_creation.{ephemeral_5m,ephemeral_1h}_input_tokens,
//     output_tokens, iterations[]) y devuelve el coste con su desglose; los pasos extra que la API ejecuta dentro de la
//     misma petición (compactación, intento rechazado antes de un fallback) vienen en `usage.iterations` y se suman a la
//     tarifa del modelo que los ejecutó;
//   · `prices(model)` para quien solo quiera la tarifa; `isClaude(model)`; nada de red, nada de estado.
// La coincidencia más larga gana («claude-fable-5-2» antes que «claude-fable-5»). Sin dependencias. Español.
// =====================================================================================================================

export const PRICING_AS_OF = '2026-11-12';
export const PRICING_SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing';

/* [prefijo, entrada, salida, multiplicador de lectura de caché, extras] */
const TABLE = [
  ['claude-fable-5-2', 8, 40, 0.025, { fast: 2 }],
  ['claude-mythos-5-2', 8, 40, 0.025, { fast: 2 }],
  ['claude-fable-5-1', 10, 50, 0.025],
  ['claude-mythos-5-1', 10, 50, 0.025],
  ['claude-fable-5', 10, 50, 0.1],
  ['claude-mythos-5', 10, 50, 0.1],
  ['claude-mythos-preview', 10, 50, 0.1],
  ['claude-opus-5-5', 4, 20, 0.05, { fast: 2 }],
  ['claude-opus-5', 5, 25, 0.1, { fast: 2 }],
  ['claude-opus-4-8', 5, 25, 0.1, { fast: 2 }],
  ['claude-opus-4-7', 5, 25, 0.1],
  ['claude-opus-4-6', 5, 25, 0.1],
  ['claude-opus-4-5', 5, 25, 0.1],
  ['claude-opus-4-1', 15, 75, 0.1],
  ['claude-opus-4', 15, 75, 0.1],
  ['claude-sonnet-5-5', 2, 10, 0.05],
  ['claude-sonnet-5', 2, 10, 0.1],
  ['claude-sonnet-4-6', 3, 15, 0.1],
  ['claude-sonnet-4-5', 3, 15, 0.1],
  ['claude-sonnet-4', 3, 15, 0.1],
  ['claude-haiku-5-5', 0.10, 0.50, 0.1, { over: { tokens: 100000, in: 0.50, out: 2.50 } }],
  ['claude-haiku-4-5', 1, 5, 0.1],
  ['claude-3-5-haiku', 0.8, 4, 0.1],
].sort((a, b) => b[0].length - a[0].length);

const WRITE_5M = 1.25, WRITE_1H = 2;
const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
const round6 = (x) => Math.round(x * 1e6) / 1e6;

/** id «limpio»: sin proveedor delante («anthropic/claude-…», «anthropic.claude-…») y en minúsculas. */
export function modelId(model) {
  return String(model || '').toLowerCase().split('/').pop().replace(/^anthropic\./, '').trim();
}
export function isClaude(model) { return /^claude-/.test(modelId(model)); }

/** Tarifa del modelo o null si no es un Claude conocido. `promptTokens` decide el tramo de Haiku 5.5; `speed:'fast'` dobla. */
export function prices(model, { promptTokens = 0, speed = '' } = {}) {
  const id = modelId(model);
  const row = TABLE.find((r) => id.startsWith(r[0]));
  if (!row) return null;
  const [name, pin, pout, readMul, extra = {}] = row;
  let inP = pin, outP = pout; let tier = 'estándar';
  if (extra.over && promptTokens > extra.over.tokens) { inP = extra.over.in; outP = extra.over.out; tier = 'más de ' + extra.over.tokens + ' tokens'; }
  if (speed === 'fast' && extra.fast) { inP *= extra.fast; outP *= extra.fast; tier = 'rápido'; }
  return { model: name, in: inP, out: outP, cache_read: round6(inP * readMul), cache_write_5m: round6(inP * WRITE_5M), cache_write_1h: round6(inP * WRITE_1H), read_mul: readMul, tier };
}

/** Normaliza un `usage` de la API (o uno ya normalizado por el panel) a contadores sin ambigüedad. */
export function tokensOf(usage) {
  const u = usage && typeof usage === 'object' ? usage : {};
  const cc = u.cache_creation && typeof u.cache_creation === 'object' ? u.cache_creation : null;
  const cwTotal = n(u.cache_creation_input_tokens ?? u.cache_write);
  let cw1h = cc ? n(cc.ephemeral_1h_input_tokens) : n(u.cache_write_1h);
  let cw5m = cc ? n(cc.ephemeral_5m_input_tokens) : Math.max(0, cwTotal - cw1h);
  if (cc && cw5m + cw1h === 0 && cwTotal > 0) cw5m = cwTotal;                 // desglose vacío: se toma el total como 5 min
  if (cw5m + cw1h < cwTotal) cw5m += cwTotal - (cw5m + cw1h);                  // nunca se pierde un token escrito
  const cr = n(u.cache_read_input_tokens ?? u.cache_read);
  const fresh = n(u.input_tokens ?? u.fresh);
  const out = n(u.output_tokens ?? u.out);
  const think = n(u.output_tokens_details && u.output_tokens_details.thinking_tokens);
  return { fresh, cw5m, cw1h, cr, out, think, prompt: fresh + cw5m + cw1h + cr };
}

function costOfTokens(model, t, speed) {
  const p = prices(model, { promptTokens: t.prompt, speed });
  if (!p) return null;
  const parts = {
    fresh: t.fresh * p.in / 1e6,
    cache_write_5m: t.cw5m * p.cache_write_5m / 1e6,
    cache_write_1h: t.cw1h * p.cache_write_1h / 1e6,
    cache_read: t.cr * p.cache_read / 1e6,
    out: t.out * p.out / 1e6,
  };
  return { parts, total: parts.fresh + parts.cache_write_5m + parts.cache_write_1h + parts.cache_read + parts.out, price: p };
}

/**
 * Coste de UNA respuesta de la API.
 *   costOf('claude-fable-5-2', response.usage, { speed, servedBy })
 * Devuelve { known, cost, parts, tokens, price, extras[] }. `known:false` si el modelo no está en la tabla (el llamador
 * decide: precio del catálogo vivo o «desconocido», nunca un 0 $ disfrazado).
 * `usage.iterations`: la última entrada «message»/«fallback_message» ES la respuesta devuelta (ya descrita por los
 * contadores de primer nivel, que traen el desglose de caché); el resto son pasos adicionales facturados aparte.
 */
export function costOf(model, usage, { speed = '', servedBy = '' } = {}) {
  const u = usage && typeof usage === 'object' ? usage : {};
  const mainModel = servedBy || model;
  const sp = speed || (u.speed === 'fast' ? 'fast' : '');
  const t = tokensOf(u);
  const main = costOfTokens(mainModel, t, sp);
  const extras = [];
  let extraCost = 0; let known = !!main;
  const its = Array.isArray(u.iterations) ? u.iterations : [];
  let lastMsg = -1;
  for (let i = its.length - 1; i >= 0; i--) { const ty = its[i] && its[i].type; if (ty === 'message' || ty === 'fallback_message') { lastMsg = i; break; } }
  /* una respuesta de compactación a demanda trae 0/0 arriba y TODO en iterations: no hay «mensaje» que descontar */
  for (let i = 0; i < its.length; i++) {
    const it = its[i]; if (!it || typeof it !== 'object' || i === lastMsg) continue;
    const m = it.model || (it.type === 'message' ? model : mainModel);
    const c = costOfTokens(m, tokensOf(it), sp);
    if (!c) { known = false; extras.push({ type: it.type || 'paso', model: m, cost: null }); continue; }
    extraCost += c.total; extras.push({ type: it.type || 'paso', model: m, cost: round6(c.total), tokens: tokensOf(it) });
  }
  const parts = main ? main.parts : { fresh: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, out: 0 };
  const cost = round6((main ? main.total : 0) + extraCost);
  return {
    known, cost,
    parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, round6(v)])),
    extra_cost: round6(extraCost), extras,
    tokens: t, price: main ? main.price : null,
  };
}

/** Lo que habría costado la MISMA petición sin caché (todo el prompt a precio de entrada): sirve para enseñar el ahorro. */
export function costWithoutCache(model, usage, opts = {}) {
  const t = tokensOf(usage);
  const p = prices(model, { promptTokens: t.prompt, speed: opts.speed || '' });
  if (!p) return null;
  return round6((t.prompt * p.in + t.out * p.out) / 1e6);
}

/** Porcentaje del prompt servido desde la caché (0–1). Un bucle sano ronda 0,84 de mediana y pasa de 0,94 en los mejores. */
export function cacheShare(usage) {
  const t = tokensOf(usage);
  return t.prompt > 0 ? t.cr / t.prompt : 0;
}

/** Adaptador para el estimador antiguo (api/admin-providers.js): mismos nombres de campo que usa el panel. */
export function estimateLegacy(model, inTok, outTok, extra = null) {
  if (!isClaude(model)) return null;
  const cr = n(extra && extra.cache_read), cw = n(extra && extra.cache_write), cw1h = n(extra && extra.cache_write_1h);
  const fresh = Math.max(0, n(inTok) - cr - cw);
  const c = costOf(model, { input_tokens: fresh, cache_read_input_tokens: cr, cache_creation_input_tokens: cw, cache_creation: { ephemeral_5m_input_tokens: Math.max(0, cw - cw1h), ephemeral_1h_input_tokens: cw1h }, output_tokens: n(outTok) }, { speed: extra && extra.speed });
  return c.known ? { cost: c.cost, est: true, parts: c.parts } : null;
}

export default { PRICING_AS_OF, PRICING_SOURCE, modelId, isClaude, prices, tokensOf, costOf, costWithoutCache, cacheShare, estimateLegacy };

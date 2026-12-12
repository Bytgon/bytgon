// lib/ag-decide.js — 🐲 Bytgon · v204 «Motor 2» · DECISOR («Sistema Uno»): decisiones rápidas y baratas ANTES de gastar
// =====================================================================================================================
// Un agente no debería usar su modelo más caro para decidir cosas pequeñas: ¿esta petición es una pregunta rápida o un
// trabajo largo?, ¿qué familias de herramientas va a necesitar?, ¿hace falta consultar la memoria? Esas decisiones fijan
// cuánto contexto se carga y con qué esfuerzo se piensa, y tomarlas bien ahorra más que cualquier ajuste posterior.
//
// Tres motores, de más barato a más fino (ajuste `decider`: auto | reglas | jev):
//   · REGLAS (por defecto, 0 ms, 0 $): longitud, verbos de encargo, palabras de alcance, familias por vocabulario.
//   · JEV (opcional): el modelo de «decisiones tipadas» de TypeSafe AI (lanzado el 15-sep-2026). No genera texto: recibe
//     un estado y preguntas tipadas (sí/no, elección, escala) y devuelve probabilidades calibradas en 70–500 ms por
//     ≈ 0,04 $ por MILLÓN de tokens de entrada (salida gratis). Una sola petición responde a todas las preguntas a la vez.
//     Se usa si hay `TYPESAFE_API_KEY` (API directa) o key de OpenRouter (su endpoint /systemone). Si tarda, falla o duda
//     (confianza baja), mandan las reglas: nunca bloquea ni encarece un turno.
// Las decisiones se toman al nacer la conversación o cuando cambiarlas es barato; después se respetan (cambiar el
// esfuerzo o las herramientas a mitad de un hilo largo tiraría la caché).
// Forma de la API de Jev: https://docs.typesafe.ai/introduction/quickstart (comprobada el 12-nov-2026). Sin dependencias.
// =====================================================================================================================

export const DECIDE_BUILD = 204;
const JEV_DIRECT = 'https://api.typesafe.ai/v1/systemone';
const JEV_OPENROUTER = 'https://openrouter.ai/api/v1/systemone';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/* vocabulario → familias de herramientas (las mismas claves que lib/ag-toolbox.js) */
const FAMILY_WORDS = {
  blog: /\b(blog|noticia|articulo|post|entrada|publica(r|cion)?\s+(en|una)|seo)\b/,
  analytics: /\b(analitica|visitas|trafico|conversiones|metricas|estadisticas de (la )?web)\b/,
  image_studio: /\b(logo|cartel|banner|miniatura|flyer|diseno|image studio|vectoriz|plantilla)\b/,
  video_studio: /\b(video studio|edita(r)? (el |un )?video|montaje|subtitulos|timeline|clip|reel)\b/,
  music_studio: /\b(music studio|cancion|beat|melodia|acordes|mezcla|daw|instrumental)\b/,
  media: /\b(genera(r)? (un )?video|video con ia|voz|locucion|tts|modelo 3d|genera(r)? musica)\b/,
  gestoria: /\b(factura|impuesto|iva|irpf|hacienda|gestoria|contabilidad|autonomo|gasto deducible|modelo 303|trimestre)\b/,
  task_lab: /\b(programa(r|me)?|cada (dia|hora|semana|lunes|\d+ ?min)|recordatorio|tarea programada|cron|a las \d{1,2})\b/,
  studio3d: /\b(3d|escena|personaje 3d|rig|animacion 3d|glb|unity)\b/,
  files_lab: /\b(github|commit|rama|merge|repositorio|sincroniza|espejo|files lab)\b/,
  deploy: /\b(despliega|deploy|dominio|https|subdominio|lanza(r)? (la|mi) web)\b/,
  drive: /\b(drive|google drive)\b/,
  routing: /\b(council|consejo|enrutado|que modelo|proveedor|coste de (los )?modelos|uso de tokens)\b/,
  telegram: /\b(telegram|avisame|notificame)\b/,
  research: /\b(investiga|estudio a fondo|informe|comparativa|analisis a fondo|deep research)\b/,
  pc: /\b(mi pc|mi ordenador|mi pantalla|mi carpeta|abre (la aplicacion|el programa)|haz clic)\b/,
  mcp: /\b(mcp|conector|composio|metricool)\b/,
  dragon: /\b(dragon|mascota|avatar)\b/,
};
const LONG_VERBS = /\b(crea|construye|implementa|desarrolla|programa(r)? (un|una|el|la)|migra|rehaz|rediseña|redisena|audita|despliega|investiga|estudia|redacta|escribe (un|una|el|la)|publica|optimiza|refactoriza|arregla todo|revisa (todo|a fondo)|monta|genera (un|una) (informe|estudio|web|app))\b/;
const SCOPE = /\b(a fondo|completo|completa|todo|todos|todas|entero|nivel dios|de principio a fin|paso a paso|exhaustiv|produccion|perfecto)\b/;
const QUICK = /^(hola|buenas|gracias|ok|vale|si|no|perfecto|genial|hey|hello|thanks)\b|^(que|cual|cuanto|cuando|donde|como|por que|quien|puedes decirme|sabes)\b.{0,160}\??$|^.{0,90}\?$/;
const CONTINUE = /^(contin[uú]a|sigue|adelante|dale|continue|go on)\b/i;

/** Decisión por reglas (instantánea). */
export function triageRules(text, { activeMission = false } = {}) {
  const raw = String(text || '').trim(); const t = fold(raw); const len = raw.length;
  const families = Object.entries(FAMILY_WORDS).filter(([, re]) => re.test(t)).map(([k]) => k);
  if (CONTINUE.test(raw) && len < 240) return { size: 'continue', families, needs_memory: false, confidence: 0.9, by: 'reglas' };
  let size = 'normal';
  const longish = LONG_VERBS.test(t), scope = SCOPE.test(t);
  if (len < 220 && QUICK.test(t) && !longish) size = 'quick';
  else if (len > 900 || (longish && scope) || (longish && len > 320) || activeMission) size = 'long';
  const needs_memory = size !== 'quick' || /\b(recuerdas|como hicimos|la otra vez|como siempre|igual que|mi preferencia|ya te dije)\b/.test(t);
  return { size, families, needs_memory, confidence: size === 'normal' ? 0.55 : 0.7, by: 'reglas' };
}

/* ───────────── Jev ───────────── */
export function jevBackend(keys = {}, env = process.env) {
  const direct = keys.typesafe || keys.TYPESAFE_API_KEY || (env && env.TYPESAFE_API_KEY) || '';
  if (direct) return { url: (env && env.TYPESAFE_BASE_URL ? String(env.TYPESAFE_BASE_URL).replace(/\/+$/, '') + '/v1/systemone' : JEV_DIRECT), key: String(direct).split(/[\n,;]+/)[0].trim(), model: (env && env.JEV_MODEL) || 'jev-latest', via: 'typesafe' };
  const or = keys.openrouter || (env && env.OPENROUTER_API_KEY) || '';
  if (or && env && env.BYTGON_JEV_VIA_OPENROUTER === '1') return { url: JEV_OPENROUTER, key: String(or).split(/[\n,;]+/)[0].trim(), model: (env && env.JEV_MODEL) || 'typesafe/jev-1.13', via: 'openrouter' };
  return null;
}
/**
 * Una petición a un modelo Sistema Uno: { state, questions:{ id:{type:'noul'|'choice'|'score', instructions, criteria} } }
 * → { answers, usage, ms, via }. Lanza si falla o si tarda más de timeoutMs.
 */
export async function ask({ state, questions }, { backend, timeoutMs = 1800, fetchImpl = null } = {}) {
  if (!backend) throw new Error('sin motor de decisiones configurado');
  const t0 = Date.now(); const f = fetchImpl || fetch;
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await f(backend.url, { method: 'POST', signal: ctl.signal, headers: { Authorization: 'Bearer ' + backend.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: backend.model, state: String(state || '').slice(0, 24000), questions }) });
    const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = null; }
    if (!r.ok || !j || !j.answers) throw new Error('Jev [' + r.status + ']: ' + String((j && j.error && (j.error.message || j.error)) || txt).slice(0, 200));
    return { answers: j.answers, usage: j.usage || {}, ms: Date.now() - t0, via: backend.via, model: j.model || backend.model };
  } finally { clearTimeout(timer); }
}
const FAMILY_ASK = {
  blog: 'writing, editing or publishing posts on a blog', analytics: 'reading website traffic or analytics', image_studio: 'designing a graphic, logo, poster or layered image', video_studio: 'editing a video on a timeline, captions or rendering',
  music_studio: 'composing or producing music', media: 'generating video, voice, music or 3D with AI models', gestoria: 'invoices, expenses, taxes, bookkeeping or legal questions', task_lab: 'scheduling something for later or on a recurring basis',
  files_lab: 'GitHub, branches, merging or syncing repositories', deploy: 'deploying a website or app, domains or HTTPS', research: 'a researched report with sources', pc: "acting on the user's own computer, its apps or its screen",
};
/** Preguntas de triaje para Jev (todas en UNA petición). */
export function triageQuestions() {
  const q = {
    size: { type: 'choice', instructions: 'How much work does this request ask of an AI agent that can use tools', criteria: { quick: 'A greeting, a question, or one small action needing at most a couple of tool calls', normal: 'A concrete task that takes several steps', long: 'A large or open-ended job: research plus building, many files, a full article, a deployment, a thorough study' } },
    needs_memory: { type: 'noul', instructions: "Doing this well requires knowing the user's past preferences, earlier work or previous decisions" },
  };
  for (const [k, v] of Object.entries(FAMILY_ASK)) q['fam_' + k] = { type: 'noul', instructions: 'The request involves ' + v };
  return q;
}
/**
 * Triaje de un mensaje del usuario. Siempre devuelve una decisión (las reglas son la red).
 * opts: { decider:'auto'|'reglas'|'jev', keys, env, activeMission, fetchImpl, timeoutMs }
 */
export async function triage(text, opts = {}) {
  const rules = triageRules(text, { activeMission: !!opts.activeMission });
  if (rules.size === 'continue' || opts.decider === 'reglas') return rules;
  const backend = jevBackend(opts.keys || {}, opts.env || process.env);
  if (!backend) return rules;
  try {
    const r = await ask({ state: String(text || ''), questions: triageQuestions() }, { backend, timeoutMs: opts.timeoutMs || 1800, fetchImpl: opts.fetchImpl });
    const a = r.answers || {}; const out = { ...rules, by: 'jev', ms: r.ms, via: r.via, usage: r.usage };
    const sz = a.size; const p = sz && sz.probabilities && sz.choice ? Number(sz.probabilities[sz.choice]) : 0;
    if (sz && ['quick', 'normal', 'long'].includes(sz.choice) && p >= 0.6) { out.size = sz.choice; out.confidence = p; }
    /* una tarea que las reglas ven larga no se rebaja a «rápida» por una sola opinión: lo barato es equivocarse hacia arriba */
    if (rules.size === 'long' && out.size === 'quick') out.size = 'normal';
    if (a.needs_memory && typeof a.needs_memory.noul === 'number') out.needs_memory = a.needs_memory.noul >= 0.5 || rules.needs_memory;
    const fams = new Set(rules.families);
    for (const k of Object.keys(FAMILY_ASK)) { const v = a['fam_' + k]; if (v && typeof v.noul === 'number' && v.noul >= 0.7) fams.add(k); }
    out.families = [...fams];
    return out;
  } catch (e) { return { ...rules, jev_error: String((e && e.message) || e).slice(0, 160) }; }
}

export default { DECIDE_BUILD, triageRules, jevBackend, ask, triageQuestions, triage };

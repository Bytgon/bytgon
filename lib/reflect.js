// lib/reflect.js — v61 FRONTERA · Reflejo (bucle de aprendizaje)
// =====================================================================
// Al terminar un
// turno con trabajo real, un LLM barato del routing DESTILA la lección
// (receta que funcionó / trampa que evitar) y la guarda SOLO en la
// memoria cognitiva existente (memory/layers/skill.json y episodic) —
// sin sistemas paralelos, sin duplicar. Bytgon mejora con cada uso
// aunque el modelo olvide anotar.
//
// También da soporte a la tool learn_from (aprender una habilidad):
// destila una SKILL.md portable desde la conversación, una URL o texto.
//
// api/admin-ai.js inyecta sus helpers (llmOnce, readJsonFile,
// writeJsonFile, ghReadFile…) → cero acoplamiento y cero ciclos.
// =====================================================================

const SKILL_PATH = 'memory/layers/skill.json';
const EPISODIC_PATH = 'memory/layers/episodic.jsonl';
const MAX_SKILLS = 250;
const MIN_TOOL_RESULTS = 5;      // umbral de "trabajo real"
const COOLDOWN_MS = 8 * 60 * 1000;

let _lastReflexAt = 0;           // por instancia: evita ráfagas

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
function kws(text) {
  const out = new Set();
  for (const w of String(text).toLowerCase().split(/[^a-záéíóúüñ0-9_-]+/i)) {
    if (w.length >= 4 && w.length <= 32 && !/^\d+$/.test(w)) out.add(w);
  }
  return [...out];
}

/* ---------------- Compresión del turno (entrada del destilador) ---------------- */

export function compressTurn(convo, steps, { cap = 6500 } = {}) {
  const userMsgs = (convo || []).filter(m => m?.role === 'user');
  const textOf = (m) => typeof m?.content === 'string'
    ? m.content
    : Array.isArray(m?.content) ? m.content.filter(p => p?.type === 'text').map(p => p.text).join(' ') : '';
  const ask = textOf(userMsgs[userMsgs.length - 1]).slice(0, 900);
  const firstAsk = userMsgs.length > 1 ? textOf(userMsgs[0]).slice(0, 400) : '';

  const toolLines = [];
  for (const s of (steps || [])) {
    if (s?.type !== 'tool_result') continue;
    const err = s.result && s.result.error ? ` ❌ ${String(s.result.error).slice(0, 120)}` : ' ✅';
    let args = '';
    try { args = JSON.stringify(s.args || {}).slice(0, 160); } catch {}
    toolLines.push(`${s.name}(${args})${err}`);
  }
  const finals = (steps || []).filter(s => s?.type === 'assistant' && s.text).map(s => s.text);
  const finalText = String(finals[finals.length - 1] || '').slice(0, 700);

  const out = [
    firstAsk ? `PETICIÓN INICIAL: ${firstAsk}` : '',
    `PETICIÓN: ${ask}`,
    `HERRAMIENTAS (${toolLines.length}):`,
    ...toolLines.slice(0, 40),
    `RESPUESTA FINAL: ${finalText}`,
  ].filter(Boolean).join('\n');
  return out.slice(0, cap);
}

/* ---------------- Reflejo automático post-turno ---------------- */

export function shouldReflex({ steps, ok, email }) {
  if (process.env.BYTGON_REFLEX === '0') return false;
  if (!ok) return false;
  if (String(email || '') === 'cron@system' && process.env.BYTGON_REFLEX_CRON !== '1') return false;
  const toolResults = (steps || []).filter(s => s?.type === 'tool_result').length;
  if (toolResults < MIN_TOOL_RESULTS) return false;
  if (Date.now() - _lastReflexAt < COOLDOWN_MS) return false;
  return true;
}

/* Destila y guarda. Fire-and-forget desde admin-ai (nunca bloquea el turno). */
export async function runReflex({ gh, llmOnce, convo, steps, emit = null }) {
  _lastReflexAt = Date.now();
  const digest = compressTurn(convo, steps);

  const sk = await gh.readJsonFile(gh.repo, gh.branch, SKILL_PATH, gh.token, { skills: [] });
  const existing = (sk.skills || []).slice(-18).map(s => s.name).filter(Boolean);

  const system = 'Eres el módulo de auto-aprendizaje de un agente. Destilas UNA lección reutilizable de la sesión, o decides que no la hay. Respondes SOLO JSON válido, sin markdown.';
  const user = [
    'Sesión (comprimida):',
    '"""', digest, '"""',
    '',
    'Lecciones ya guardadas (NO repitas ninguna parecida): ' + (existing.join(' | ') || '(ninguna)'),
    '',
    'Devuelve JSON: {"worth":bool, "kind":"recipe"|"pitfall", "name":"nombre corto y específico", "steps":["paso exacto 1","paso 2",...], "tags":["tag1","tag2"], "why":"1 frase"}',
    'Reglas: worth=false si la sesión fue trivial, repetitiva o similar a una lección existente. recipe = procedimiento que FUNCIONÓ (comandos/params exactos). pitfall = error real y cómo evitarlo. Máx 6 steps, específicos y accionables (incluye comandos/tools exactos usados). Idioma: español.',
  ].join('\n');

  let parsed = null;
  try {
    const raw = await llmOnce({ system, user, max_chars: 1800, kinds: ['cheap', 'fast', 'research'] });
    const m = String(raw).match(/\{[\s\S]*\}/);
    if (m) parsed = JSON.parse(m[0]);
  } catch (e) {
    return { ok: false, error: 'destilado falló: ' + String(e?.message || e).slice(0, 160) };
  }
  if (!parsed || parsed.worth !== true || !parsed.name || !Array.isArray(parsed.steps) || !parsed.steps.length) {
    return { ok: true, learned: false };
  }
  const name = String(parsed.name).slice(0, 90);
  if ((sk.skills || []).some(s => String(s.name).toLowerCase() === name.toLowerCase())) {
    return { ok: true, learned: false, note: 'duplicado exacto' };
  }

  if (parsed.kind === 'pitfall') {
    // Trampa → memoria episódica con importancia 3 (el auto-recall la evoca)
    const text = `⚠ LECCIÓN (auto): ${name}. ${parsed.steps.map(String).join(' → ').slice(0, 500)}`;
    const item = { id: uid(), text, meta: { tags: [...(parsed.tags || []).slice(0, 6), 'reflex'], by: 'reflex' }, ts: new Date().toISOString(), imp: 3, kws: kws(text).slice(0, 40) };
    let body = '';
    try { const f = await gh.ghReadFile(gh.repo, gh.branch, EPISODIC_PATH, gh.token); body = f.content || ''; } catch {}
    const lines = body.split('\n').filter(Boolean);
    lines.push(JSON.stringify(item));
    await gh.ghWriteFile(gh.repo, gh.branch, EPISODIC_PATH, lines.slice(-5000).join('\n') + '\n', `reflex: lección «${name}»`, gh.token);
  } else {
    const skill = { id: uid(), name, steps: parsed.steps.map(String).slice(0, 6), tags: [...(parsed.tags || []).map(String).slice(0, 8), 'reflex'], ts: new Date().toISOString(), by: 'reflex' };
    sk.skills = [...(sk.skills || []), skill].slice(-MAX_SKILLS);
    await gh.writeJsonFile(gh.repo, gh.branch, SKILL_PATH, sk, `reflex: receta «${name}»`, gh.token);
  }
  try { if (emit) emit(`🪞 Reflejo: lección aprendida — «${name}» (${parsed.kind})`); } catch {}
  return { ok: true, learned: true, name, kind: parsed.kind };
}

/* ---------------- Nota de turno: recetas aprendidas relevantes ---------------- */

export async function lessonsNote({ gh, userText, budgetMs = 1400 }) {
  try {
    const q = new Set(kws(String(userText || '')));
    if (!q.size) return null;
    const sk = await Promise.race([
      gh.readJsonFile(gh.repo, gh.branch, SKILL_PATH, gh.token, { skills: [] }),
      new Promise(r => setTimeout(() => r(null), budgetMs)),
    ]);
    if (!sk) return null;
    const scored = [];
    for (const s of (sk.skills || [])) {
      const txt = `${s.name} ${(s.tags || []).join(' ')} ${(s.steps || []).join(' ')}`;
      const hit = kws(txt).filter(w => q.has(w)).length;
      if (hit >= 2 && (!s.status || s.status === 'active')) scored.push({ s, hit });   /* v204 · las recetas sustituidas no se evocan */
    }
    if (!scored.length) return null;
    scored.sort((a, b) => b.hit - a.hit);
    /* v204 · cada receta viaja con su fecha: es lo que funcionó ENTONCES. Antes se inyectaba sin fecha y con un «reúsalas», y una
       receta de hace meses (otra versión, otro modelo) se aplicaba como si siguiera vigente. */
    const when = (ts) => { const d = new Date(ts || 0); if (isNaN(d) || !ts) return 'sin fecha'; const days = Math.floor((Date.now() - d.getTime()) / 86400000); return d.toISOString().slice(0, 10) + (days > 1 ? ', hace ' + days + ' días' : ''); };
    const lines = scored.slice(0, 2).map(({ s }) =>
      `• 🛠 [${when(s.ts)}] «${s.name}»: ${(s.steps || []).slice(0, 4).join(' → ')}`.slice(0, 360));
    return `🪞 RECETAS APRENDIDAS que pueden venir al caso (funcionaron en su fecha; comprueba que comandos, versiones y rutas siguen valiendo antes de reutilizarlas):\n${lines.join('\n')}`;
  } catch { return null; }
}

/* ---------------- learn_from: aprender una habilidad ---------------- */

export function slugify(name) {
  return String(name).toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'skill';
}

export async function distillSkillMd({ llmOnce, sourceText, nameHint = '' }) {
  const system = 'Eres el autor de skills de un agente (formato SKILL.md portable). Escribes manuales concisos, accionables y en español. Respondes SOLO JSON válido.';
  const user = [
    'Material fuente:',
    '"""', String(sourceText).slice(0, 9000), '"""',
    '',
    nameHint ? `Nombre sugerido: ${nameHint}` : '',
    'Devuelve JSON: {"name":"nombre-corto-kebab", "title":"Título humano", "description":"1-2 frases de cuándo usarla", "tags":["..."], "body":"contenido markdown del SKILL.md: ## Cuándo usar / ## Pasos exactos (numerados, con comandos/tools literales) / ## Errores conocidos y cómo evitarlos / ## Ejemplo"}',
    'El body debe permitir a OTRO agente repetir el procedimiento sin ver el material fuente. Máx ~90 líneas.',
  ].filter(Boolean).join('\n');
  const raw = await llmOnce({ system, user, max_chars: 9000, kinds: ['research', 'fast', 'cheap'] });
  const m = String(raw).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('el destilador no devolvió JSON');
  const j = JSON.parse(m[0]);
  if (!j.name || !j.body) throw new Error('JSON sin name/body');
  const slug = slugify(j.name);
  const md = `# ${j.title || j.name}\n\n> Skill aprendida (learn_from · v61 Reflejo). ${String(j.description || '').trim()}\n\n${String(j.body).trim()}\n`;
  const meta = {
    name: slug,
    description: String(j.description || j.title || slug).slice(0, 500),
    version: '1.0.0',
    tags: [...new Set([...(j.tags || []).map(String), 'aprendida', 'reflex'])].slice(0, 10),
  };
  return { slug, title: j.title || j.name, md, meta };
}

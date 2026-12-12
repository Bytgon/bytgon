// lib/av-prompt.js — v220 · AVATAR LAB 2: el constructor de prompts del avatar (puro: sin disco, sin red)
// =====================================================================================================================
// Todo sale de LA FICHA (lib/av-profile.js), en este orden y sin nada impuesto:
//   1 · quién es: clase + nombre + la descripción del usuario, LITERAL («síguela al pie de la letra»)
//   2 · rasgos y paleta (si los puso)
//   3 · la pose: el texto de la ficha, o uno neutro sin atrezo
//   4 · continuidad con las imágenes de referencia (sus poses actuales, numeradas)
//   5 · años que han pasado y CAMBIOS pedidos para esta evolución (literales y obligatorios)
//   6 · estilo: el de la ficha; si no hay y hay referencias, el de las referencias
//   7 · técnica: fondo, encuadre, sin texto
// Lo que había antes y ya NO existe: «small adorable dragon hatchling» / «majestic evolved dragon», el azul por expresión regular,
// la libreta y la pluma, «Cinematic 3D render… magical fantasy», «battle marks», y el respaldo «Friendly digital dragon hatchling».
// Sin descripción y sin imágenes de referencia NO hay prompt: se pregunta al usuario (error `needs_description`).
// =====================================================================================================================
export const PROMPT_BUILD = '220.0';
export const POSES = ['base', 'thinking', 'sleeping'];
export const POSE_NAME = { base: 'base', thinking: 'thinking', sleeping: 'sleeping' };
/* poses neutras: dicen la actitud, no añaden objetos ni efectos */
export const POSE_DEFAULT = {
  base: 'Neutral, relaxed pose, looking at the viewer.',
  thinking: 'Thinking: concentrated and attentive, as if working something out.',
  sleeping: 'Asleep: eyes closed, resting peacefully.',
};
const one = (s) => String(s || '').replace(/\s*\n\s*/g, ' ').trim();
const dot = (s) => { s = String(s || '').trim(); return s && !/[.!?…]$/.test(s) ? s + '.' : s; };

/**
 * profile  la ficha · pose 'base'|'thinking'|'sleeping'
 * refs     qué imágenes de referencia se mandan, EN ORDEN (p. ej. ['base','thinking','sleeping']); [] = ninguna
 * years    años que se suman en esta evolución (0 = ninguno) · changes  cambios pedidos (texto del usuario)
 * transparent  fondo transparente · aspect '1:1' | '2:3' | …
 * Devuelve { prompt, parts:[{ k, label, text }] }  (parts = lo mismo, troceado, para enseñarlo en pantalla)
 */
export function buildPrompt({ profile, pose = 'base', refs = [], years = 0, changes = '', transparent = true, aspect = '1:1' } = {}) {
  const p = profile || {}; const desc = String(p.description || '').trim(); const hasRefs = Array.isArray(refs) && refs.length > 0;
  if (!desc && !hasRefs) throw Object.assign(new Error('Antes de pintar hace falta saber cómo es tu avatar: escribe su descripción en la ficha.'), { status: 409, code: 'needs_description' });
  const parts = []; const add = (k, label, text) => { text = String(text || '').trim(); if (text) parts.push({ k, label, text }); };
  const who = [p.name ? '«' + one(p.name) + '»' : '', one(p.kind)].filter(Boolean).join(', ');
  if (desc) add('who', 'Quién es', `Character${who ? ' (' + who + ')' : ''}. Description written by its owner — follow it literally; it overrides any default idea of what this kind of character looks like:\n${desc}`);
  else add('who', 'Quién es', `Character${who ? ' (' + who + ')' : ''}: exactly the one shown in the reference image${refs.length > 1 ? 's' : ''}.`);
  if (Array.isArray(p.traits) && p.traits.length) add('traits', 'Rasgos', 'Distinctive traits: ' + p.traits.map(one).join('; ') + '.');
  if (Array.isArray(p.palette) && p.palette.length) add('palette', 'Paleta', 'Color palette: ' + p.palette.map(one).join(', ') + '.');
  const poseText = one(p.poses && p.poses[pose]);
  add('pose', 'Pose', `Pose («${POSE_NAME[pose] || pose}»): ${dot(poseText || POSE_DEFAULT[pose] || POSE_DEFAULT.base)}`);
  if (hasRefs) {
    const names = refs.map((r, i) => `(${i + 1}) its current «${POSE_NAME[r] || r}» pose`).join('; ');
    add('refs', 'Continuidad', `Reference image${refs.length > 1 ? 's, in order' : ''}: ${names}. ${refs.length > 1 ? 'They all show' : 'It shows'} the SAME character. Draw that same character — same species, face, body shape, markings and colors — not a different one.`);
  }
  const y = Math.max(0, Math.round(Number(years) || 0)); const ch = String(changes || '').trim();
  if (y > 0 && hasRefs) { const total = Number(p.age_years) > 0 && !p.age_estimated ? ` (about ${Number(p.age_years) + y} years old in total)` : '';   /* la edad total solo si la ha dicho el usuario: una estimada (10 años por evolución) no se le cuenta al pintor como un dato */ add('years', 'Años', `Time has passed: it is now ${y} year${y === 1 ? '' : 's'} older than in the reference image${refs.length > 1 ? 's' : ''}${total}. Let the extra age show in a way that is natural for this character.`); }
  else if (!hasRefs && Number(p.age_years) > 0 && !p.age_estimated) add('years', 'Edad', `Age: about ${Number(p.age_years)} years old.`);
  if (ch) add('changes', 'Cambios pedidos', `Changes the owner asked to see in this evolution — required, they must be clearly visible:\n${ch}`);
  const style = one(p.style);
  add('style', 'Estilo', style ? 'Art style: ' + dot(style) : (hasRefs ? `Art style: exactly the art style of the reference image${refs.length > 1 ? 's' : ''}.` : 'Art style: high-quality character illustration with clean, readable shapes.'));
  const frame = { '1:1': 'square', '2:3': 'vertical 2:3', '3:4': 'vertical 3:4', '4:5': 'vertical 4:5', '5:7': 'vertical 5:7', '9:16': 'vertical 9:16', '3:2': 'horizontal 3:2', '16:9': 'horizontal 16:9' }[aspect] || 'square';
  add('tech', 'Técnica', `${transparent ? 'Background: fully transparent (alpha channel) — only the character, with clean edges; no scenery, no floor, no shadow plate.' : 'Background: simple and unobtrusive.'} Framing: the whole character centered and completely inside the ${frame} frame. No text, no letters, no watermark, no border.`);
  return { prompt: parts.map((x) => x.text).join('\n\n'), parts };
}
/** Los tres prompts de una evolución (o del primer nacimiento). refsFor(pose) → orden de referencias para esa pose. */
export function buildAll({ profile, available = [], useRefs = true, years = 0, changes = '', transparent = true, aspect = '1:1', poses = POSES } = {}) {
  const out = {}; const refsOf = {};
  for (const pose of poses) {
    const refs = useRefs ? [pose, ...POSES.filter((x) => x !== pose)].filter((x) => available.includes(x)) : [];
    refsOf[pose] = refs; out[pose] = buildPrompt({ profile, pose, refs, years, changes, transparent, aspect });
  }
  return { prompts: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.prompt])), parts: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.parts])), refs: refsOf };
}
export default { PROMPT_BUILD, POSES, POSE_DEFAULT, buildPrompt, buildAll };

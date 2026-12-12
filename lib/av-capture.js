// lib/av-capture.js — v220 · AVATAR LAB 2: lo que el usuario dice de SU avatar en una conversación
// =====================================================================================================================
// «…que el sistema pueda recabarlo de las conversaciones con precisión.» Dos tiempos, como la captura de la memoria:
//   · AL EMPEZAR EL TURNO (turnStart): si el mensaje del usuario describe a su avatar («mi dragón es…», «se llama…», «tiene…») o
//     pide algo para su próxima evolución, se le deja una NOTA al agente para que lo anote en la ficha con sus palabras
//     (avatar_profile · set · user_said). El agente es quien mejor lo entiende: esto solo se asegura de que no se le pase.
//   · AL TERMINAR (afterTurn): si la ficha no lo refleja, queda como PROPUESTA en la bandeja del usuario, con la frase literal.
// Precisión antes que cobertura: solo frases en primera persona con «mi dragón / mi avatar / mi mascota» (o «my dragon / avatar»),
// nunca preguntas ni frases vagas, y NUNCA se escribe la ficha desde aquí: lo detectado por patrones va siempre a la bandeja.
//   detect(text)                         → [{ field, value, sentence }]
//   nudge(found)                         → nota para el agente (texto)
//   turnStart(text, { conv, unattended, preview }) → nota o ''        ·        afterTurn({ conv }) → Promise<{ proposed:[campo…] }>
// =====================================================================================================================
import P from './av-profile.js';

export const CAPTURE_BUILD = '220.0';
const SUBJ = '(?:drag[oó]n(?:cito)?|dragon|avatar|mascota|pet)';
const MINE = '(?:mi|nuestro|my|our)\\s+' + SUBJ;
const VAGUE = /^(?:muy|mu|tan|s[uú]per|genial|incre[ií]ble|precios[oa]|bonit[oa]|fe[oa]|lo m[aá]s|el mejor|la mejor|lo mejor|una pasada|una maravilla|perfect[oa]|guay|chul[oa]|awesome|great|cool|so |very |the best|amazing|nice|cute)\b/i;
const strip = (s) => String(s || '').replace(/^[\s"«“'’:,;–—-]+|[\s"»”'’.,;:!–—-]+$/g, '').trim();
const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const sentences = (text) => String(text || '').replace(/```[\s\S]*?```/g, ' ').split(/(?<=[.!?…])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 8 && s.length <= 600);
const isQuestion = (s) => /[?¿]/.test(s) || /^(?:cómo|qué|cuál|cuándo|dónde|por qué|puedes|podr[ií]as|sabes|how|what|which|where|why|can you|could you|do you)\b/i.test(s);
/* una descripción de verdad empieza por «un/una…», «de…», «hecho de…» o lleva un «con…»; «el que sale en el panel» o «not loading» no lo son */
const DESCRIBES = (v) => /^(?:un[aos]{0,2}|de|hech[oa]s?\s+de|mitad|medio|como\s+un[a]?|an?|half|made\s+of|like\s+an?)\s/i.test(v) || (/\s(?:con|with)\s/i.test(v) && v.split(/\s+/).length >= 4 && !/^(?:el|la|lo|los|las|the|not|no|n't|igual|as[ií]|aqu[ií]|ah[ií]|est[eao]|es[eao]|here|there|loading|broken|rot[oa])\b/i.test(v));
const YEARS = /\s*(?:,|\by\b|\band\b)?\s*(?:s[uú]male|a[ñn][aá]dele|a[ñn]ade(?:le)?|add)\s+(\d{1,3})\s+(?:a[ñn]os|years)(?:\s+m[aá]s|\s+older)?/i;
const listOf = (s) => strip(s).split(/\s*(?:,|;|\s+y\s+|\s+and\s+)\s*/i).map(strip).filter((x) => x.length >= 3 && x.length <= 90).slice(0, 6);

/** Lo que el mensaje dice del avatar. Conservador: mejor no detectar que inventar. */
export function detect(text) {
  const out = []; const add = (field, value, sentence) => { const v = Array.isArray(value) ? value : strip(value); if (!v || (Array.isArray(v) ? !v.length : (v.length < 2 && field !== 'next.years'))) return; if (!out.some((x) => x.field === field)) out.push({ field, value: v, sentence: strip(sentence).slice(0, 300) }); };
  for (const s of sentences(text)) {
    if (isQuestion(s)) continue; let m;
    /* nombre: «mi dragón se llama Nix» · «llama a mi dragón Nix» · «ponle Nix de nombre a mi avatar» · «my dragon is called Nix» */
    if ((m = new RegExp(MINE + "\\s+(?:se\\s+llama(?:r[aá])?|se\\s+va\\s+a\\s+llamar|is\\s+called|is\\s+named|'s\\s+name\\s+is)\\s+[\"«“']?([A-ZÁÉÍÓÚÑ][\\p{L}\\p{N}'’ -]{1,40}?)(?=[\"»”']?(?:[.,;!]|\\s+y\\s|\\s+and\\s|$))", 'iu').exec(s))) add('name', m[1], s);
    else if ((m = new RegExp("(?:ll[aá]ma(?:lo|la)?\\s+a\\s+" + MINE + "|call\\s+" + MINE + ")\\s+[\"«“']?([A-ZÁÉÍÓÚÑ][\\p{L}\\p{N}'’ -]{1,40}?)(?=[\"»”']?(?:[.,;!]|$))", 'iu').exec(s))) add('name', m[1], s);
    /* qué es: «mi avatar no es un dragón, es un fénix» · «…sino un búho mecánico» */
    if ((m = new RegExp(MINE + "\\s+no\\s+es\\s+un[a]?\\s+[\\p{L}]+\\s*[,;:]?\\s*(?:es|sino)\\s+un[a]?\\s+([\\p{L}]+(?:\\s+[\\p{L}]+){0,2}?)(?=[.,;!]|\\s+(?:de|con|que|y)\\s|$)", 'iu').exec(s))) { add('kind', m[1], s); const mm = /(?:[,;:]\s*es|\ssino)\s+(un[a]?\s.+)$/i.exec(s); const rest = mm ? strip(mm[1]) : ''; if (rest.length >= 20 && DESCRIBES(rest)) add('description', rest, s); }
    /* próxima evolución: «en la próxima evolución quiero que tenga…» · «cuando evolucione, que…» · «for the next evolution I want…» */
    if ((m = /(?:(?:en|para)\s+(?:la|su)\s+(?:pr[oó]xima|siguiente)\s+evoluci[oó]n|cuando\s+(?:mi\s+\S+\s+)?evolucione|(?:for|in)\s+(?:the|its)\s+next\s+evolution)\s*[,:]?\s*(?:quiero|querr[ií]a|me\s+gustar[ií]a|i\s+want|i'd\s+like)?\s*(?:que\s+|it\s+to\s+|that\s+it\s+)?(.{8,400})$/i.exec(s))) { const v = strip(m[1].replace(YEARS, '')); if (v.length >= 6 && !VAGUE.test(v)) add('next.changes', /^(?:tenga|lleve|sea|est[eé])\b/i.test(v) ? 'que ' + v : v, s); }
    const yrs = YEARS.exec(s); if (yrs && /evoluci|evolution|a[ñn]os\s+m[aá]s|years\s+older/i.test(text)) add('next.years', String(Math.min(1000, Number(yrs[1]))), s);
    /* cómo es: «mi dragón es…» · «quiero que mi avatar sea…» · «my dragon is…» (frases vagas, no) */
    if ((m = new RegExp("(?:quiero\\s+que\\s+)?" + MINE + "\\s+(?:es|ser[aá]|debe\\s+ser|tiene\\s+que\\s+ser|sea|is|should\\s+be)\\s+(.{12,500})$", 'iu').exec(s)) && !/no\s+es\s+un/i.test(s.slice(0, m.index + 40))) { const v = strip(m[1]); if (v.length >= 20 && !VAGUE.test(v) && DESCRIBES(v) && !/^(?:called|named|llamad[oa])\b/i.test(v)) add('description', v, s); }
    /* rasgos: «mi dragón tiene / lleva…» */
    if ((m = new RegExp(MINE + "\\s+(?:tiene|lleva|has|wears)\\s+(.{6,300})$", 'iu').exec(s))) { const l = listOf(m[1]).filter((x) => !VAGUE.test(x) && !/\b(?:a[ñn]os|years|nivel|level|hambre|sue[ñn]o|raz[oó]n)\b/i.test(x)); if (l.length) add('traits', l, s); }
  }
  return out.slice(0, 5);
}
const NAME = { name: 'name', kind: 'kind (what it is)', description: 'description', traits: 'traits', 'next.changes': 'next.changes (what the next evolution should show)', 'next.years': 'next.years' };
/** Nota para el agente en ese turno. */
export function nudge(found) {
  if (!found || !found.length) return '';
  return 'AVATAR NOTE — in this message the user tells you about THEIR avatar (' + found.map((f) => NAME[f.field] || f.field).join(', ') + '). Record it in the avatar sheet with their own words: avatar_profile {action:"set", patch:{…}, user_said:"<their exact sentence>"}. Sentence' + (found.length > 1 ? 's' : '') + ': ' + found.map((f) => '«' + f.sentence.slice(0, 220) + '»').filter((x, i, a) => a.indexOf(x) === i).join(' · ') + '. Do not paraphrase it into a generic description, and do not start an evolution unless they ask for one.';
}
/* lo detectado en cada conversación, a la espera de ver si el agente lo anotó */
const pending = new Map();
/** Al empezar el turno. Devuelve la nota para el agente ('' si no hay nada). `preview` = solo mirar. */
export function turnStart(text, { conv = '', unattended = false, preview = false } = {}) {
  if (unattended) return ''; let found = []; try { found = detect(text); } catch { found = []; }
  if (!found.length) return '';
  if (!preview) { const k = String(conv || '_'); pending.delete(k); pending.set(k, { at: Date.now(), found }); while (pending.size > 200) pending.delete(pending.keys().next().value); }
  return nudge(found);
}
const has = (cur, value) => { const c = norm(Array.isArray(cur) ? cur.join(' ') : cur); const vals = Array.isArray(value) ? value : [value]; return vals.every((v) => { const n = norm(v); return !n || c.includes(n); }); };
/** Al terminar: lo que la ficha no refleje queda propuesto (con la frase). Nunca lanza. */
export async function afterTurn({ conv = '' } = {}) {
  const out = { proposed: [] }; const k = String(conv || '_'); const p = pending.get(k); if (!p) return out; pending.delete(k);
  if (Date.now() - p.at > 30 * 60000) return out;
  try {
    for (const f of p.found) {
      const { profile } = await P.read(); const cur = f.field.split('.').reduce((o, x) => (o == null ? undefined : o[x]), profile);
      if (f.field === 'next.years' ? Number(cur) === Number(f.value) : has(cur, f.value)) continue;                              /* el agente ya lo anotó */
      if ((profile.proposals || []).some((x) => x.field === f.field && has(x.value, f.value))) continue;                          /* o ya está propuesto */
      const value = f.field === 'traits' ? [...new Set([...(profile.traits || []), ...f.value])] : f.value;                       /* un rasgo se añade a los que hay */
      const r = await P.propose({ field: f.field, value, why: '«' + f.sentence + '»', by: 'capture', conv }); if (r.proposal) out.proposed.push(f.field);
    }
  } catch { /* la captura nunca rompe un turno */ }
  return out;
}
export const _pending = pending;
export default { CAPTURE_BUILD, detect, nudge, turnStart, afterTurn, _pending };

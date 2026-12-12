// lib/mm-capture.js — 🐲 Bytgon · v205 «Memoria 2» · CAPTURA: lo que el usuario pide recordar se guarda SIEMPRE
// =====================================================================================================================
// Qué fallaba: que algo quedara en la memoria dependía por entero de que el modelo decidiera llamar a una herramienta
// (y eligiera la buena de las cuatro que había). «Recuerda que…», «a partir de ahora…», «me llamo…» se perdían a
// menudo, y la identidad que el usuario dictaba no llegaba a ningún sitio que el agente leyera.
//
// Qué hace este módulo (reglas puras; sin red):
//   1. LEE cada mensaje del usuario y detecta lo que pide recordar de forma explícita o lo que es, por su forma, una
//      instrucción permanente, un dato suyo o la identidad que quiere darle al agente. Cada hallazgo lleva destino
//      (bloque esencial o recuerdo), el texto literal y un nivel de certeza.
//   2. AVISA al agente en ese mismo turno («el usuario te pide recordar esto: guárdalo y dile qué has guardado»).
//   3. COMPRUEBA al terminar el turno: si el agente no guardó nada que lo cubra, lo guarda el sistema con las palabras
//      literales del usuario (certeza alta) o lo deja en la bandeja para que el usuario decida (certeza media).
//   4. PROCEDENCIA: mide cuánto de lo que el agente quiere guardar viene de lo que el usuario escribió de verdad. Una
//      «instrucción permanente» o un cambio de identidad que NO sale de sus palabras (pudo venir de una web o de un
//      archivo leído) no se activa: queda como propuesta pendiente. Escribir no es creer.
// =====================================================================================================================
import T from './mm-text.js';

export const CAPTURE_BUILD = 205;

/* ───────────── frases ───────────── */
export function sentences(text) {
  const t = String(text || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/\r/g, ''); const out = [];
  for (const line of t.split(/\n+/)) { const l = line.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, '').trim(); if (!l) continue; for (const s of l.split(/(?<=[.!?…])\s+(?=[A-ZÁÉÍÓÚÑ¿¡"«(])/)) { const x = s.trim(); if (x.length >= 6) out.push(x); } }
  return out;
}
const tidy = (s) => String(s || '').replace(/\s+/g, ' ').replace(/^[\s,;:.\-–—]+|[\s,;:\-–—]+$/g, '').trim();
const strip = (s) => tidy(s).replace(/^(que|de que|lo siguiente|esto|that|the following)\s*[:,]?\s+/i, '').replace(/^["«“]|["»”]$/g, '').replace(/\s+(por favor|porfa|please|gracias)\.?$/i, '').trim();

/* ───────────── reglas ───────────── */
const RE_REMEMBER = /(?:^|[\s,;:¡(])(?:recuerda(?:lo|me)?|recu[eé]rda(?:lo|te)|acu[eé]rdate(?: de)?|no (?:te )?olvides(?: de)?|no olvides(?: nunca)?|ten(?:lo)? (?:siempre )?(?:en cuenta|presente)|apunta(?:te|lo)?|an[oó]ta(?:te|lo)?|guarda(?:lo)? en (?:tu|la) memoria|memoriza|quiero que (?:recuerdes|sepas|tengas (?:en cuenta|presente))|que (?:no se te olvide|sepas|te quede claro)|para (?:que lo sepas|tu memoria|que conste)|remember(?: that)?|don'?t forget(?: that)?|keep in mind(?: that)?|note that|make a note)\b[\s:,]*(.{6,})/i;
const RE_STANDING = /^(?:y\s+|pero\s+|adem[aá]s[, ]\s*|oye[, ]\s*|por favor[, ]\s*)?(?:(a partir de (?:ahora|hoy|este momento)|de (?:ahora|aqu[ií]) en adelante|desde (?:ahora|hoy)|en adelante|from now on|going forward)[, ]+(.{8,})|((?:siempre|nunca|jam[aá]s|always|never)\s+(?:que\s+)?(?:me\s+|te\s+|se\s+|lo\s+|la\s+|le\s+|you\s+)?[a-záéíóúñ]{3,}.{6,})|((?:cada vez que|siempre que|cuando (?:te pida|te diga|termines|empieces|acabes)|antes de (?:empezar|terminar|responder|tocar|borrar|publicar|reiniciar)|whenever|every time)\s+.{8,})|(no (?:quiero que|me) (?:vuelvas a\s+)?.{8,})|((?:quiero|necesito|prefiero) que (?:siempre|nunca|a partir de ahora|de ahora en adelante)\s+.{6,}))/i;
const RE_IDENTITY = /(?:^|[\s,;:¡(])(?:(?:a partir de ahora |desde ahora |de ahora en adelante )?(?:te llamas|te llamar[aá]s|tu nombre (?:es|ser[aá])|ll[aá]mate|vas a llamarte|te voy a llamar|your name is|you are called)\s+(.{2,60})|(?:eres|ser[aá]s|quiero que seas|act[uú]a como|comp[oó]rtate como|you are|act as)\s+(un[ao]?\s+.{6,160}|mi\s+.{6,160})|(tu (?:personalidad|tono|estilo|forma de hablar|car[aá]cter|prop[oó]sito|misi[oó]n) (?:es|ser[aá]|debe ser|tiene que ser)\s+.{4,200}))/i;
const RE_USER = /(?:^|[\s,;:¡(])(?:(me llamo|mi nombre es|ll[aá]mame|puedes llamarme|my name is|call me)\s+([\p{L}][\p{L} .'-]{1,40})|(soy (?:de|del|un|una|el|la)\s+.{3,120}|vivo en\s+.{2,80}|trabajo (?:en|como|de)\s+.{3,120}|mi (?:zona horaria|idioma|empresa|negocio|marca|correo|email|tel[eé]fono|web|p[aá]gina|dominio|ciudad|pa[ií]s|profesi[oó]n|cumplea[ñn]os|pareja|socio|equipo)\s+(?:es|son|se llama)\s+.{2,160}|(?:i live in|i work (?:at|as|in)|i am (?:a|an|from))\s+.{3,120})|((?:prefiero|me gusta(?:n)?|no me gusta(?:n)?|odio|me molesta(?:n)?|i prefer|i like|i don'?t like|i hate)\s+.{4,200}))/iu;
const RE_QUESTION = /^\s*[¿?]|\?\s*$/;
/* verbos que piden MEMORIA de verdad (los demás —«ten en cuenta», «que sepas»— suelen ser detalles de la tarea en curso) */
const RE_STRONG = /\b(recu[eé]rda(?:lo|me|te)?|acu[eé]rdate|no (?:te )?olvides|memoriza|guarda(?:lo)? en (?:tu|la) memoria|ap[uú]nta(?:te|lo)?|an[oó]ta(?:te|lo)?|remember|don'?t forget|make a note)\b/i;
const RE_PRAISE = /^(un|una|el|la|mi)\s+(genio|crack|m[aá]quina|mejor|fen[oó]meno|artista|sol|amor|grande|bestia|puto amo|dios|leyenda)\b/i;
const RE_HYPO = /^(si |if |cuando puedas|imagina|sup[oó]n|qu[eé] pasa si|por ejemplo|ejemplo:)/i;

function classify(text) {
  const t = text; if (RE_IDENTITY.test(' ' + t) && /\b(te llamas|tu nombre|ll[aá]mate|llamarte|te voy a llamar|eres|ser[aá]s|seas|act[uú]a|comp[oó]rtate|tu (?:personalidad|tono|estilo|forma|car[aá]cter|prop[oó]sito|misi[oó]n)|your name|you are|act as)\b/i.test(t)) return { block: 'identity' };
  if (/^(?:(?:a partir de|de (?:ahora|aqu[ií])|desde (?:ahora|hoy)|en adelante|from now on|going forward)|siempre|nunca|jam[aá]s|always|never|cada vez que|siempre que|cuando |antes de |no (?:quiero|me)|whenever|every time)/i.test(t) || /\b(siempre|nunca|jam[aá]s|cada vez que|a partir de ahora|de ahora en adelante|always|never|from now on)\b/i.test(t)) return { block: 'instructions' };
  if (/\b(me llamo|mi nombre|ll[aá]mame|llamarme|soy |vivo en|trabajo |mi (?:zona|idioma|empresa|negocio|marca|correo|email|tel[eé]fono|web|dominio|ciudad|pa[ií]s|profesi[oó]n|cumplea[ñn]os)|prefiero|me gusta|no me gusta|odio|me molesta|my name|call me|i live|i work|i am|i prefer|i like|i don'?t like)\b/i.test(t)) return { block: 'user' };
  return { type: 'episodic' };
}
/**
 * Lo que un mensaje del usuario pide recordar. Devuelve [{ text (literal, limpio), block?|type?, level:'high'|'medium',
 * why:'pide recordar'|'instrucción permanente'|'identidad'|'dato tuyo'|'preferencia', sentence }], sin duplicados.
 */
export function detect(userText, { max = 6 } = {}) {
  const raw = String(userText || ''); if (raw.trim().length < 8 || raw.length > 60000) return [];
  const out = []; const seen = new Set();
  const push = (text, dest, level, why, sentence) => { const t = strip(text).slice(0, 420); if (t.length < 6 || t.split(/\s+/).length < 2) return; const k = T.norm(t).slice(0, 80); if (seen.has(k)) return; seen.add(k); out.push({ text: t, ...dest, level, why, sentence: tidy(sentence).slice(0, 500) }); };
  const long = raw.length > 1500;   /* en textos largos o pegados solo valen las peticiones de memoria explícitas */
  for (const s of sentences(raw.length > 12000 ? raw.slice(0, 12000) : raw)) {
    if (out.length >= max) break; if (RE_HYPO.test(s)) continue; const isQ = RE_QUESTION.test(s); const shout = s.length > 12 && s === s.toUpperCase();
    let m = RE_REMEMBER.exec(' ' + s);
    if (m && !isQ) { const body = strip(m[1]); const words = body.split(/\s+/).length; if (body.length >= 8 && words >= 3 && !/^(c[oó]mo|qu[eé]|cu[aá]ndo|d[oó]nde|si |revisar|mirar|hacer|comprobar)\b/i.test(body)) { const strong = RE_STRONG.test(s.slice(0, Math.max(0, s.length - body.length) + 2)); const dest = classify(body); if (strong || !long) push(body, dest, strong ? 'high' : 'medium', 'pide recordar', s); continue; } }
    if (isQ || shout || s.includes('?')) continue;
    m = RE_IDENTITY.exec(' ' + s);
    if (m) { if (m[1]) { const name = tidy(m[1]).replace(/[.,;!].*$/, '').slice(0, 40); if (name && name.split(' ').length <= 4 && !long) { push('Te llamas ' + name, { block: 'identity' }, 'high', 'identidad', s); continue; } } else if (m[2]) { if (!long && m.index <= 2 && /^(un|una|mi)\s/i.test(m[2]) && s.length < 260 && !RE_PRAISE.test(m[2]) && !/\b(experto|dios|legendario|nivel|capaz)\b/i.test(m[2])) { push(tidy(s), { block: 'identity' }, 'medium', 'identidad', s); continue; } } else if (m[3] && !long) { push(tidy(m[3]), { block: 'identity' }, 'high', 'identidad', s); continue; } }
    if (long) continue;
    m = RE_STANDING.exec(s);
    if (m && s.length <= 420) { const strong = !!(m[1] || m[6]); push(tidy(s), { block: 'instructions' }, strong ? 'high' : 'medium', 'instrucción permanente', s); continue; }
    m = RE_USER.exec(' ' + s);
    if (m && s.length <= 320) { if (m[1]) { const name = tidy(m[2]).replace(/\s+(y|pero|aunque|,).*$/i, '').slice(0, 40); if (name) push((/ll[aá]ma|call/i.test(m[1]) ? 'Quiere que le llames ' : 'Se llama ') + name, { block: 'user' }, 'high', 'dato tuyo', s); } else if (m[3]) push(tidy(m[3]), { block: 'user' }, 'medium', 'dato tuyo', s); else if (m[4]) push(tidy(m[4]), { block: 'user' }, 'medium', 'preferencia', s); }
  }
  return out;
}
/** Texto del aviso para el agente (nota del turno) o '' si no hay nada. */
export function nudge(found) {
  if (!found || !found.length) return '';
  const L = found.slice(0, 5).map((f) => `  • «${f.text}» → ${f.block ? 'memory_core block:"' + f.block + '"' : 'remember'}`);
  return 'El usuario te pide en este mensaje que recuerdes algo (o te da una instrucción o un dato suyo que debe durar). Guárdalo ahora con sus palabras y dile en una frase qué has guardado:\n' + L.join('\n') + '\nSi ya estaba guardado, no lo dupliques; si sustituye a algo anterior, usa replace/supersedes.';
}

/* ───────────── procedencia ───────────── */
/**
 * ¿Cuánto de `text` procede de lo que el usuario escribió? 0–1 (proporción de sus palabras con contenido que aparecen
 * en los mensajes del usuario). `said` (cita literal que aporta el agente) vale como prueba si de verdad está ahí.
 */
export function support(text, userTexts = [], { said = '' } = {}) {
  const joined = userTexts.filter(Boolean).join('\n'); if (!joined.trim()) return 0;
  if (said && said.trim().length >= 8) { const hay = T.normKeepLen(joined).replace(/\s+/g, ' '); const nd = T.normKeepLen(said).replace(/\s+/g, ' ').trim(); if (hay.includes(nd)) return 1; }
  return T.containment(text, joined);
}
/** ¿Algo de lo ya guardado (o escrito en este turno) cubre `candidate`? */
export function covered(candidate, texts = []) { const c = String(candidate || ''); for (const t of texts) { if (!t) continue; if (T.containment(c, t) >= 0.6 || T.similarity(c, t) >= 0.5) return true; } return false; }

export default { CAPTURE_BUILD, sentences, detect, nudge, support, covered };

/* assets/llamada/core.js — v235 «LLAMADA» · el núcleo, sin DOM (lo usan la barra de llamada del chat y su banco en Node)
 * ============================================================================================================
 *   rms · to16k · wav16        nivel de una trama, bajar a 16 kHz, WAV PCM 16 bits mono
 *   Segmenter                  parte el micrófono en frases (suelo de ruido adaptativo, pre-grabación, semidúplex con interrupción)
 *   cleanSpeech · SpeechChunker lo que el agente va escribiendo → trozos que se pueden decir (nunca repite)
 *   isHallucination            lo que un transcriptor «oye» en el silencio (créditos de subtítulos, despedidas de vídeo)
 *   looksLikeEcho              ¿lo transcrito es el propio agente oído por el micrófono?
 *   command                    órdenes que NO pasan por el modelo: parar, repetir, colgar
 *   hasWritten                 ¿la respuesta lleva algo que no se dice (código, tablas)? → «te lo he dejado escrito»
 * El detector de frases y el troceador vienen de la llamada del chat de soporte (misma lógica, mismos números).
 * ============================================================================================================ */
export const LL_BUILD = '235.0';

export const rms = (f) => { let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i]; return Math.sqrt(s / (f.length || 1)); };
/** baja a 16 kHz promediando cada tramo (filtro paso bajo suficiente para voz) */
export function to16k(f, sr) { if (sr === 16000) return f; const ratio = sr / 16000; const n = Math.floor(f.length / ratio); const out = new Float32Array(n); for (let i = 0; i < n; i++) { const a = Math.floor(i * ratio), b = Math.min(f.length, Math.floor((i + 1) * ratio)); let s = 0; for (let j = a; j < b; j++) s += f[j]; out[i] = b > a ? s / (b - a) : 0; } return out; }
/** Float32 a 16 kHz → WAV PCM 16 bits mono (ArrayBuffer); sube el volumen de una voz floja sin saturar */
export function wav16(f) {
  const n = f.length; const buf = new ArrayBuffer(44 + n * 2); const dv = new DataView(buf); const W = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  W(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); W(8, 'WAVE'); W(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); W(36, 'data'); dv.setUint32(40, n * 2, true);
  let peak = 0; for (let i = 0; i < n; i++) { const v = Math.abs(f[i]); if (v > peak) peak = v; } const g = peak > 0.002 && peak < 0.5 ? Math.min(4, 0.7 / peak) : 1;
  for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, f[i] * g)); dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return buf;
}

/**
 * Parte el micrófono en frases. feed(trama, hablandoElAgente, aprendiendoEco). Guarda siempre los últimos `preMs`: al detectar voz, la
 * frase empieza ANTES del arranque (la primera palabra entra entera). Mientras suena el agente solo abre una frase con voz clara y
 * sostenida por encima del eco medido (semidúplex con interrupción).
 *   onStart({ overlap }) · onEnd(Float32Array, { overlap, voiced, ms, pre, forced }) · onDrop({ voiced })
 */
export class Segmenter {
  constructor(o) { this.o = { preMs: 700, startMs: 110, endMs: 700, maxMs: 30000, minVoiceMs: 220, bargeMs: 300, bargeIn: true, keepTailMs: 250, ...o }; this.sr = this.o.sr; this.ring = []; this.ringMs = 0; this.noise = 0.004; this.echo = 0; this.speaking = false; this.voiceMs = 0; this.silMs = 0; this.voicedMs = 0; this.frames = []; this.ms = 0; this.overlap = false; this.level = 0; }
  thr(talking) { return talking ? Math.max(0.045, this.noise * 5, this.echo * 1.8) : Math.max(0.012, this.noise * 3.2); }
  feed(f, talking = false, learn = false) {
    const dt = f.length / this.sr * 1000; const r = rms(f); this.level = r;
    if (!this.speaking) {
      const thr = this.thr(talking);
      if (talking) { if (learn || r <= thr) this.echo = Math.max(this.echo * 0.99, r); } else { this.noise = this.noise * 0.95 + Math.min(r, 0.05) * 0.05; this.echo *= 0.9; }
      this.ring.push(f); this.ringMs += dt; while (this.ringMs > this.o.preMs && this.ring.length > 1) { this.ringMs -= this.ring[0].length / this.sr * 1000; this.ring.shift(); }
      if (!learn && r > thr && (!talking || this.o.bargeIn)) { this.voiceMs += dt; if (this.voiceMs >= (talking ? this.o.bargeMs : this.o.startMs)) this._begin(talking); } else this.voiceMs = Math.max(0, this.voiceMs - dt * 1.5);
      return;
    }
    this.frames.push(f); this.ms += dt;
    if (r > Math.max(0.009, this.noise * 2.2)) { this.silMs = 0; this.voicedMs += dt; } else this.silMs += dt;
    if (this.silMs >= this.o.endMs || this.ms >= this.o.maxMs) this._end();
  }
  _begin(talking) {
    this.speaking = true; this.overlap = !!talking; this.silMs = 0; this.voicedMs = this.voiceMs; this.voiceMs = 0;
    let pre = this.ring; if (talking) { let ms = 0; const keep = []; for (let i = pre.length - 1; i >= 0 && ms < 350; i--) { keep.unshift(pre[i]); ms += pre[i].length / this.sr * 1000; } pre = keep; }   /* lo anterior es el eco del agente */
    this.frames = pre.slice(); this.ms = this.frames.reduce((n, x) => n + x.length, 0) / this.sr * 1000; this.preUsedMs = this.ms; this.ring = []; this.ringMs = 0;
    if (this.o.onStart) this.o.onStart({ overlap: this.overlap });
  }
  _end(force = false) {
    if (!this.speaking) return; this.speaking = false; let frames = this.frames; this.frames = []; const voiced = this.voicedMs, overlap = this.overlap; this.ms = 0; this.voicedMs = 0; const sil = this.silMs; this.silMs = 0; this.voiceMs = 0;
    if (voiced < this.o.minVoiceMs) { if (this.o.onDrop) this.o.onDrop({ voiced }); return; }
    let cut = Math.max(0, sil - this.o.keepTailMs); while (cut > 0 && frames.length > 1) { const ms = frames[frames.length - 1].length / this.sr * 1000; if (ms > cut) break; cut -= ms; frames = frames.slice(0, -1); }   /* quita el silencio final dejando un respiro */
    let n = 0; for (const x of frames) n += x.length; const out = new Float32Array(n); let o = 0; for (const x of frames) { out.set(x, o); o += x.length; }
    if (this.o.onEnd) this.o.onEnd(out, { overlap, voiced, ms: n / this.sr * 1000, pre: this.preUsedMs || 0, forced: force });
  }
  stop() { if (this.speaking) this._end(true); this.voiceMs = 0; }
}

/* ───────────────────────── texto → trozos para decir ───────────────────────── */
const SAYABLE = /[\p{L}\p{N}]/u;
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const normSay = (s) => norm(s).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** quita de una frase lo que no se dice: citas [n], bloques de código, markdown, viñetas, emojis; un enlace se dice sin «https://» */
export function cleanSpeech(s) {
  return String(s || '').replace(/\s*\[\d{1,2}\]/g, '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/^\s*\|.*\|\s*$/gm, ' ').replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1').replace(/https?:\/\/(www\.)?/gi, '').replace(/[*_#`>|~]+/g, '').replace(/^\s*(?:[-•–]|\d{1,2}[.)])\s+/gm, '').replace(/[\u{2190}-\u{21FF}]/gu, ', ').replace(/[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{25A0}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/gu, '').replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s,;:]+/, '').replace(/\s+/g, ' ').trim();
}
/** ¿lleva la respuesta algo que no se dice en voz alta (un bloque de código, una tabla)? */
export function hasWritten(text) { const t = String(text || ''); return /```/.test(t) || /^\s*\|.+\|\s*$/m.test(t); }
/**
 * Troceador con memoria para ir diciendo lo que el modelo escribe. push(acumulado) devuelve SOLO los trozos nuevos; finish(textoFinal)
 * devuelve lo que quede. Nunca repite: lleva la posición del texto ya entregado.
 *  · una frase se da por terminada cuando detrás de su punto hay un espacio o un salto de línea («3.5» no corta);
 *  · el primer trozo sale cuanto antes: vale una frase muy corta («¡Claro!») o, si la primera frase es larga, su primera cláusula;
 *  · las frases de menos de `minLen` caracteres se unen a la siguiente; un trozo sin puntuación se parte en `maxLen`;
 *  · si el acumulado se acorta (el modelo empieza otra ronda tras una herramienta), lo pendiente se entrega y se reinicia;
 *  · un bloque de código SIN CERRAR no se dice ni se trocea: se espera a que cierre (y entonces se salta entero).
 */
export class SpeechChunker {
  constructor({ minLen = 12, firstMin = 4, clauseAt = 64, clauseMin = 26, maxLen = 240 } = {}) { this.o = { minLen, firstMin, clauseAt, clauseMin, maxLen }; this.acc = ''; this.pos = 0; this.count = 0; this.said = []; this.pass = 0; this.replay = ''; }
  /* `replay`: tras un reinicio del texto, lo que se dijo en la pasada anterior; mientras lo nuevo lo vaya repitiendo, se salta sin decirlo */
  _emit(out, raw) {
    const c = cleanSpeech(raw); if (!c || !SAYABLE.test(c)) return false;
    if (this.replay) { const n = normSay(c); if (n && (this.replay === n || this.replay.startsWith(n + ' '))) { this.replay = this.replay.slice(n.length).replace(/^ +/, ''); return true; } this.replay = ''; }
    out.push(c); this.said.push(c); this.count++; return true;
  }
  push(acc) {
    acc = String(acc || ''); const out = [];
    if (acc.length < this.acc.length || (this.acc && !acc.startsWith(this.acc.slice(0, Math.min(24, this.acc.length))))) { this._emit(out, this.acc.slice(this.pos)); this.acc = ''; this.pos = 0; this.replay = normSay(this.said.slice(this.pass).join(' ')); this.pass = this.said.length; }
    this.acc = acc;
    /* hasta dónde se puede leer: no más allá de un bloque de código que aún no ha cerrado */
    let lim = acc.length; { const fences = acc.slice(this.pos).split('```').length - 1; if (fences % 2 === 1) lim = this.pos + acc.slice(this.pos).lastIndexOf('```'); }
    const re = /[.!?…]+["»”)\]]*\s+|\n+/g; re.lastIndex = this.pos; let m; let start = this.pos;
    while ((m = re.exec(acc))) { const end = m.index + m[0].length; if (end > lim) break; const piece = acc.slice(start, end); if ((piece.split('```').length - 1) % 2 === 1) continue; const need = this.count === 0 ? this.o.firstMin : this.o.minLen; if (cleanSpeech(piece).length < need) continue; this._emit(out, piece); start = end; this.pos = end; }
    const pending = acc.slice(this.pos, lim);
    if (this.count === 0 && pending.length >= this.o.clauseAt) { let cut = -1; const cr = /[,;:]\s/g; let c; while ((c = cr.exec(pending))) { if (c.index >= this.o.clauseMin && c.index <= 150) cut = c.index + 1; } if (cut > 0 && this._emit(out, pending.slice(0, cut))) this.pos += cut; }
    else if (pending.length > this.o.maxLen + 40) { let cut = pending.lastIndexOf(', ', this.o.maxLen); if (cut < 60) cut = pending.lastIndexOf(' ', this.o.maxLen); if (cut > 40 && this._emit(out, pending.slice(0, cut + 1))) this.pos += cut + 1; }
    return out;
  }
  /** fin de UNA RONDA del modelo (un mensaje completo; detrás pueden venir herramientas y otra ronda): se completa con su texto definitivo
      —sin repetir lo ya dicho— y se empieza de cero para la siguiente */
  round(fullText) { const out = this.finish(fullText); this.acc = ''; this.pos = 0; this.pass = this.said.length; this.replay = ''; return out; }
  /** fin del turno. Con el texto FINAL delante: si lo que se fue leyendo es su principio (o acaba en su principio: varias rondas), lo
      pendiente se completa con él —la última lectura en vivo puede haberse quedado a media palabra— sin repetir nada; si no hubo
      flujo, se dice entero. */
  finish(finalText = null) {
    const out = []; const full = finalText ? String(finalText) : '';
    if (full && this.acc) {
      const a = this.acc.replace(/\s+$/, ''); let k = -1;
      if (a && full.startsWith(a)) k = 0;
      else { for (let n = Math.min(a.length, full.length); n >= 8; n--) { if (full.startsWith(a.slice(a.length - n))) { k = a.length - n; break; } } }
      if (k >= 0) { const joined = a.slice(0, k) + full; if (joined.length >= a.length) { const pos = Math.min(this.pos, joined.length); this.acc = joined; this.pos = pos; out.push(...this.push(joined + '\n')); this._emit(out, this.acc.slice(this.pos)); this.pos = this.acc.length; return out; } }
    }
    this._emit(out, this.acc.slice(this.pos)); this.pos = this.acc.length;
    if (finalText) { const fin = normSay(cleanSpeech(finalText)); const said = normSay(this.said.join(' ')); if (fin && !said.includes(fin.slice(0, 48))) { this.acc = ''; this.pos = 0; out.push(...this.push(String(finalText) + '\n')); this._emit(out, this.acc.slice(this.pos)); this.pos = this.acc.length; } }
    return out;
  }
}

/* ───────────────────────── guardas: alucinaciones del transcriptor y eco ───────────────────────── */
export const HALLUCINATION_RE = /(subt[ií]tulos?\s+(realizados|creados|hechos)?\s*(por|de)\s+(la\s+comunidad|amara)|amara\.org|gracias por ver(\s+el\s+v[ií]deo)?\b|no olvides suscribirte|suscr[ií]bete (al|a mi) canal|thanks? (you )?for watching|subscribe to (my|the) channel|sous-titres (r[ée]alis[ée]s|fait)|untertitel (der|von|im auftrag)|sottotitoli (creati|a cura)|legendas pela comunidade)/i;
export function isHallucination(text) { const t = String(text || '').trim(); if (!t) return true; if (!SAYABLE.test(t)) return true; return HALLUCINATION_RE.test(t) && t.length < 120; }
/**
 * ¿lo transcrito es el propio agente oído por el micrófono? Compara con lo último que dijo: una racha seguida de palabras iguales que
 * cubre casi todo lo oído. `loose` (la frase empezó mientras sonaba el agente) baja el listón. Las respuestas cortas («sí, eso») nunca
 * se descartan por parecido.
 */
export function looksLikeEcho(userText, agentTexts, { loose = false } = {}) {
  const u = normSay(userText).split(' ').filter(Boolean); const minRun = loose ? 3 : 5; if (u.length < minRun) return false;
  for (const t of agentTexts || []) { const g = normSay(t).split(' ').filter(Boolean); if (g.length < minRun) continue; let best = 0;
    for (let i = 0; i < u.length; i++) for (let j = 0; j < g.length; j++) { let k = 0; while (i + k < u.length && j + k < g.length && u[i + k] === g[j + k]) k++; if (k > best) best = k; }
    if (best >= minRun && best / u.length >= (loose ? 0.6 : 0.72)) return true; }
  return false;
}

/* ───────────────────────── órdenes que no pasan por el modelo ───────────────────────── */
const CMD = [
  ['hangup', /^(cuelga|colgar|cuelga la llamada|termina la llamada|fin de la llamada|adios|hasta luego|hasta manana|chao|bye|goodbye|hang up|end (the )?call)$/],
  ['stop', /^(para|para ya|parate|para eso|detente|alto|stop|stop it|cancela|cancelar|cancela eso|cancelalo|basta|basta ya|cancel)$/],
  ['hush', /^(callate|calla|silencio|espera|espera un momento|un momento|wait|hold on|shut up|quiet)$/],
  ['repeat', /^(repite|repitelo|repite eso|otra vez|dilo otra vez|como|como dices|que has dicho|repeat|say (it|that) again|what)$/],
];
/** una frase ENTERA que es una orden (como mucho cinco palabras) → 'stop' (corta la tarea) | 'hush' (solo deja de hablar) | 'repeat' |
    'hangup'; cualquier otra cosa → null */
export function command(text) { const t = normSay(text); if (!t || t.split(' ').length > 5) return null; for (const [k, re] of CMD) if (re.test(t)) return k; return null; }

export default { LL_BUILD, rms, to16k, wav16, Segmenter, cleanSpeech, hasWritten, SpeechChunker, isHallucination, looksLikeEcho, command };

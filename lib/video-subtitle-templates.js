// lib/video-subtitle-templates.js
// Bytgon Video Studio — plantillas de subtítulos
// =====================================================================
// Única fuente de verdad de las plantillas. Las consumen:
//   · api/video-subtitles.js  (action=templates y action=apply)
//   · el editor web           (las pide por HTTP y las pinta tal cual)
//   · la skill del agente     (lista de ids)
//
// Cada plantilla define: estilo tipográfico, animación de entrada/salida,
// animación POR PALABRA (karaoke y compañía), reglas de segmentación de
// frases y colocación por defecto en el lienzo.
//
// Animaciones por palabra soportadas (animation.word):
//   none · karaoke (palabra activa cambia de color y late)
//   karaoke-box (caja de color detrás de la palabra activa)
//   grow (la activa crece) · underline (subrayado deslizante)
//   pop-in (las palabras aparecen al ser dichas y se quedan)
//   bounce-in (igual pero con rebote)
// =====================================================================

export const WORD_ANIMS = ['none', 'karaoke', 'karaoke-box', 'grow', 'underline', 'pop-in', 'bounce-in'];

const EXTRA_TEMPLATES = [
  {
    id: 'gigante',
    name: 'GIGANTE',
    emoji: '🗯',
    description: 'UNA palabra por pantalla, enorme y con golpe. El estilo "one word" que domina los reels.',
    seg: { maxWordsPerCue: 1, maxCharsPerLine: 14, maxLines: 1, maxDuration: 1.6 },
    place: { yFactor: 0 },
    style: {
      fontFamily: '"Archivo Black", Impact, sans-serif', fontSize: 130, color: '#FFFFFF',
      bold: true, align: 'center', letterSpacing: 1, lineHeight: 1,
      textTransform: 'uppercase',
      stroke: { width: 8, color: '#000000' },
      shadow: { x: 0, y: 10, blur: 30, color: 'rgba(0,0,0,0.9)' },
      background: null,
      activeColor: '', activeScale: 1, inactiveOpacity: 1,
    },
    animation: { in: 'pop', out: 'none', inDuration: 0.12, outDuration: 0.05, word: 'none' },
  },
  {
    id: 'inverso',
    name: 'Inverso',
    emoji: '⬛',
    description: 'El clásico TikTok: trazo negro grueso y la palabra activa en caja blanca con texto negro.',
    seg: { maxWordsPerCue: 4, maxCharsPerLine: 18, maxLines: 1, maxDuration: 3.5 },
    place: { yFactor: 0.2 },
    style: {
      fontFamily: '"Poppins", sans-serif', fontSize: 74, color: '#FFFFFF',
      bold: true, align: 'center', letterSpacing: 0, lineHeight: 1.15,
      textTransform: 'none',
      stroke: { width: 6, color: '#000000' },
      shadow: { x: 0, y: 4, blur: 10, color: 'rgba(0,0,0,0.7)' },
      background: null,
      activeColor: '#111111', activeBg: '#FFFFFF', activeScale: 1.05, inactiveOpacity: 1,
    },
    animation: { in: 'pop', out: 'none', inDuration: 0.14, outDuration: 0.08, word: 'karaoke-box' },
  },
  {
    id: 'fuego',
    name: 'Fuego',
    emoji: '🔥',
    description: 'Blanco incandescente que ARDE en naranja al pronunciar cada palabra, con brillo cálido.',
    seg: { maxWordsPerCue: 3, maxCharsPerLine: 16, maxLines: 1, maxDuration: 3 },
    place: { yFactor: 0.18 },
    style: {
      fontFamily: '"Anton", Impact, sans-serif', fontSize: 96, color: '#FFF6EC',
      bold: true, align: 'center', letterSpacing: 2, lineHeight: 1.05,
      textTransform: 'uppercase',
      stroke: { width: 5, color: '#3A0E00' },
      shadow: { x: 0, y: 0, blur: 30, color: 'rgba(255,96,0,0.65)' },
      background: null,
      activeColor: '#FF4D00', activeScale: 1.2, inactiveOpacity: 1,
    },
    animation: { in: 'pop', out: 'none', inDuration: 0.14, outDuration: 0.08, word: 'karaoke' },
  },
  {
    id: 'dorado',
    name: 'Dorado Lujo',
    emoji: '🏆',
    description: 'Serif dorada elegante con destello champán en la palabra activa. Marcas premium.',
    seg: { maxWordsPerCue: 6, maxCharsPerLine: 26, maxLines: 2, maxDuration: 5 },
    place: { yFactor: 0.3 },
    style: {
      fontFamily: '"PT Serif", Georgia, serif', fontSize: 58, color: '#E8C46B',
      bold: true, align: 'center', letterSpacing: 2, lineHeight: 1.3,
      textTransform: 'none',
      stroke: null,
      shadow: { x: 0, y: 3, blur: 18, color: 'rgba(0,0,0,0.85)' },
      background: null,
      activeColor: '#FFF3C4', activeScale: 1.08, inactiveOpacity: 0.85,
    },
    animation: { in: 'fade', out: 'fade', inDuration: 0.3, outDuration: 0.3, word: 'karaoke' },
  },
  {
    id: 'contorno',
    name: 'Contorno',
    emoji: '🫥',
    description: 'Solo el trazo, letras huecas… y cada palabra se RELLENA de blanco al ser dicha. Hipnótico.',
    seg: { maxWordsPerCue: 4, maxCharsPerLine: 18, maxLines: 1, maxDuration: 3.5 },
    place: { yFactor: 0.2 },
    style: {
      fontFamily: '"Archivo Black", Impact, sans-serif', fontSize: 84, color: 'rgba(255,255,255,0)',
      bold: true, align: 'center', letterSpacing: 2, lineHeight: 1.1,
      textTransform: 'uppercase',
      stroke: { width: 3, color: '#FFFFFF' },
      shadow: { x: 0, y: 4, blur: 16, color: 'rgba(0,0,0,0.6)' },
      background: null,
      activeColor: '#FFFFFF', activeScale: 1.08, inactiveOpacity: 1,
    },
    animation: { in: 'fade', out: 'none', inDuration: 0.12, outDuration: 0.08, word: 'karaoke' },
  },
  {
    id: 'comic',
    name: 'Cómic',
    emoji: '💥',
    description: 'Letras de tebeo con borde gordo que ENTRAN A GOLPES palabra a palabra, en amarillo héroe.',
    seg: { maxWordsPerCue: 4, maxCharsPerLine: 16, maxLines: 1, maxDuration: 3 },
    place: { yFactor: 0.16 },
    style: {
      fontFamily: '"Titan One", "Arial Black", sans-serif', fontSize: 82, color: '#FFD400',
      bold: true, align: 'center', letterSpacing: 1, lineHeight: 1.1,
      textTransform: 'uppercase',
      stroke: { width: 6, color: '#151515' },
      shadow: { x: 4, y: 6, blur: 0, color: 'rgba(0,0,0,0.9)' },
      background: null,
      activeColor: '', activeScale: 1, inactiveOpacity: 1,
    },
    animation: { in: 'none', out: 'fade', inDuration: 0.1, outDuration: 0.1, word: 'bounce-in' },
  },
  {
    id: 'suave',
    name: 'Suave Pastel',
    emoji: '🌸',
    description: 'Estética aesthetic: rosa pastel con halo, las palabras florecen con delicadeza al hablar.',
    seg: { maxWordsPerCue: 6, maxCharsPerLine: 24, maxLines: 2, maxDuration: 4.5 },
    place: { yFactor: 0.28 },
    style: {
      fontFamily: '"Poppins", sans-serif', fontSize: 56, color: '#FFEFF7',
      bold: false, align: 'center', letterSpacing: 1, lineHeight: 1.3,
      textTransform: 'none',
      stroke: null,
      shadow: { x: 0, y: 0, blur: 22, color: 'rgba(255,158,207,0.55)' },
      background: null,
      activeColor: '#FF9ECF', activeScale: 1.06, inactiveOpacity: 0.45,
    },
    animation: { in: 'fade', out: 'fade', inDuration: 0.25, outDuration: 0.2, word: 'pop-in' },
  },
  {
    id: 'noticiero',
    name: 'Noticiero',
    emoji: '📰',
    description: 'Banda roja de última hora entrando de lado, texto blanco rotundo. Breaking news total.',
    seg: { maxWordsPerCue: 10, maxCharsPerLine: 32, maxLines: 1, maxDuration: 5.5 },
    place: { yFactor: 0.36 },
    style: {
      fontFamily: '"Archivo Black", Impact, sans-serif', fontSize: 46, color: '#FFFFFF',
      bold: true, align: 'center', letterSpacing: 1, lineHeight: 1.2,
      textTransform: 'uppercase',
      stroke: null,
      shadow: { x: 0, y: 2, blur: 6, color: 'rgba(0,0,0,0.6)' },
      background: { color: '#C40D1E', opacity: 0.94, paddingX: 30, paddingY: 12, radius: 4 },
      activeColor: '', activeScale: 1, inactiveOpacity: 1,
    },
    animation: { in: 'slideleft', out: 'fade', inDuration: 0.3, outDuration: 0.2, word: 'none' },
  },
];

export const SUBTITLE_TEMPLATES = [
  {
    id: 'impacto',
    name: 'IMPACTO',
    emoji: '💥',
    description: 'El viral por excelencia: 2-3 palabras enormes, borde negro y la palabra activa en amarillo latiendo.',
    seg: { maxWordsPerCue: 3, maxCharsPerLine: 16, maxLines: 1, maxDuration: 3.5 },
    place: { yFactor: 0.18 },
    style: {
      fontFamily: '"Anton", Impact, sans-serif', fontSize: 92, color: '#FFFFFF',
      bold: true, align: 'center', letterSpacing: 2, lineHeight: 1.05,
      textTransform: 'uppercase',
      stroke: { width: 7, color: '#000000' },
      shadow: { x: 0, y: 8, blur: 26, color: 'rgba(0,0,0,0.9)' },
      background: null,
      activeColor: '#FFE01A', activeScale: 1.14, inactiveOpacity: 1,
    },
    animation: { in: 'pop', out: 'none', inDuration: 0.16, outDuration: 0.08, word: 'karaoke' },
  },
  {
    id: 'beast-box',
    name: 'Caja Saltarina',
    emoji: '📦',
    description: 'Caja amarilla saltando de palabra en palabra sobre texto blanco rotundo.',
    seg: { maxWordsPerCue: 4, maxCharsPerLine: 18, maxLines: 1, maxDuration: 3.5 },
    place: { yFactor: 0.2 },
    style: {
      fontFamily: '"Titan One", "Arial Black", sans-serif', fontSize: 78, color: '#FFFFFF',
      bold: true, align: 'center', letterSpacing: 1, lineHeight: 1.12,
      textTransform: 'uppercase',
      stroke: { width: 5, color: '#111111' },
      shadow: { x: 0, y: 6, blur: 18, color: 'rgba(0,0,0,0.85)' },
      background: null,
      activeColor: '#111111', activeBg: '#FFD400', activeScale: 1.06, inactiveOpacity: 1,
    },
    animation: { in: 'pop', out: 'none', inDuration: 0.15, outDuration: 0.08, word: 'karaoke-box' },
  },
  {
    id: 'neon',
    name: 'Neón Karaoke',
    emoji: '🌈',
    description: 'Las palabras esperan en penumbra y se encienden en cian brillante al ser dichas.',
    seg: { maxWordsPerCue: 6, maxCharsPerLine: 22, maxLines: 2, maxDuration: 4.5 },
    place: { yFactor: 0.26 },
    style: {
      fontFamily: '"Poppins", sans-serif', fontSize: 62, color: '#FFFFFF',
      bold: true, align: 'center', letterSpacing: 0.5, lineHeight: 1.2,
      textTransform: 'none',
      stroke: null,
      shadow: { x: 0, y: 0, blur: 26, color: 'rgba(34,245,216,0.55)' },
      background: null,
      activeColor: '#22F5D8', activeScale: 1.08, inactiveOpacity: 0.4,
    },
    animation: { in: 'fade', out: 'fade', inDuration: 0.18, outDuration: 0.15, word: 'karaoke' },
  },
  {
    id: 'saltarin',
    name: 'Saltarín',
    emoji: '🦘',
    description: 'Cada palabra entra con un rebote juguetón al ritmo de la voz y se queda en pantalla.',
    seg: { maxWordsPerCue: 5, maxCharsPerLine: 20, maxLines: 2, maxDuration: 4 },
    place: { yFactor: 0.24 },
    style: {
      fontFamily: '"Poppins", sans-serif', fontSize: 66, color: '#FFFFFF',
      bold: true, align: 'center', letterSpacing: 0, lineHeight: 1.18,
      textTransform: 'none',
      stroke: { width: 4, color: '#0B0B0B' },
      shadow: { x: 0, y: 5, blur: 14, color: 'rgba(0,0,0,0.8)' },
      background: null,
      activeColor: '', activeScale: 1, inactiveOpacity: 1,
    },
    animation: { in: 'none', out: 'fade', inDuration: 0.1, outDuration: 0.12, word: 'bounce-in' },
  },
  {
    id: 'limpio',
    name: 'Limpio Pro',
    emoji: '🎬',
    description: 'El subtítulo profesional de toda la vida: caja oscura suave, legibilidad perfecta.',
    seg: { maxWordsPerCue: 12, maxCharsPerLine: 34, maxLines: 2, maxDuration: 6 },
    place: { yFactor: 0.34 },
    style: {
      fontFamily: '"Poppins", sans-serif', fontSize: 46, color: '#FFFFFF',
      bold: false, align: 'center', letterSpacing: 0.2, lineHeight: 1.3,
      textTransform: 'none',
      stroke: null,
      shadow: { x: 0, y: 2, blur: 8, color: 'rgba(0,0,0,0.6)' },
      background: { color: '#000000', opacity: 0.62, paddingX: 22, paddingY: 10, radius: 10 },
      activeColor: '', activeScale: 1, inactiveOpacity: 1,
    },
    animation: { in: 'fade', out: 'fade', inDuration: 0.12, outDuration: 0.12, word: 'none' },
  },
  {
    id: 'condensado',
    name: 'Condensado',
    emoji: '🗼',
    description: 'Bebas Neue altísima con la palabra activa en rojo creciendo. Editorial y potente.',
    seg: { maxWordsPerCue: 4, maxCharsPerLine: 18, maxLines: 1, maxDuration: 3.5 },
    place: { yFactor: 0.2 },
    style: {
      fontFamily: '"Bebas Neue", "Arial Narrow", sans-serif', fontSize: 100, color: '#F4F4F4',
      bold: false, align: 'center', letterSpacing: 4, lineHeight: 1,
      textTransform: 'uppercase',
      stroke: null,
      shadow: { x: 0, y: 6, blur: 20, color: 'rgba(0,0,0,0.85)' },
      background: null,
      activeColor: '#FF3B3B', activeScale: 1.12, inactiveOpacity: 0.9,
    },
    animation: { in: 'fadeup', out: 'none', inDuration: 0.14, outDuration: 0.08, word: 'grow' },
  },
  {
    id: 'marcador',
    name: 'Marcador',
    emoji: '🖍',
    description: 'Rotulador desenfadado con subrayado rosa persiguiendo la palabra hablada.',
    seg: { maxWordsPerCue: 5, maxCharsPerLine: 22, maxLines: 2, maxDuration: 4.5 },
    place: { yFactor: 0.26 },
    style: {
      fontFamily: '"Permanent Marker", "Comic Sans MS", cursive', fontSize: 60, color: '#FFFFFF',
      bold: false, align: 'center', letterSpacing: 1, lineHeight: 1.25,
      textTransform: 'none',
      stroke: { width: 3, color: '#141414' },
      shadow: { x: 2, y: 4, blur: 10, color: 'rgba(0,0,0,0.75)' },
      background: null,
      activeColor: '#FF5CA8', activeScale: 1.05, inactiveOpacity: 1,
    },
    animation: { in: 'fade', out: 'fade', inDuration: 0.12, outDuration: 0.12, word: 'underline' },
  },
  {
    id: 'maquina',
    name: 'Máquina',
    emoji: '⌨️',
    description: 'Monoespaciada tecleándose en pantalla, con cursor de terminal. Documental tech.',
    seg: { maxWordsPerCue: 10, maxCharsPerLine: 30, maxLines: 2, maxDuration: 5.5 },
    place: { yFactor: 0.3 },
    style: {
      fontFamily: '"Space Mono", "Courier New", monospace', fontSize: 46, color: '#D8FFE9',
      bold: true, align: 'center', letterSpacing: 0, lineHeight: 1.35,
      textTransform: 'none',
      stroke: null,
      shadow: { x: 0, y: 0, blur: 14, color: 'rgba(58,255,160,0.35)' },
      background: { color: '#04120A', opacity: 0.72, paddingX: 22, paddingY: 12, radius: 8 },
      activeColor: '', activeScale: 1, inactiveOpacity: 1,
    },
    animation: { in: 'typewriter', out: 'fade', inDuration: 0.6, outDuration: 0.1, word: 'none' },
  },
  {
    id: 'cine',
    name: 'Cine Serif',
    emoji: '🎞',
    description: 'Serif elegante con fundidos lentos, para piezas cinematográficas y voz en off.',
    seg: { maxWordsPerCue: 12, maxCharsPerLine: 36, maxLines: 2, maxDuration: 6.5 },
    place: { yFactor: 0.34 },
    style: {
      fontFamily: '"PT Serif", Georgia, serif', fontSize: 48, color: '#F3EEDF',
      bold: true, align: 'center', letterSpacing: 1.5, lineHeight: 1.35,
      textTransform: 'none',
      stroke: null,
      shadow: { x: 0, y: 3, blur: 16, color: 'rgba(0,0,0,0.85)' },
      background: null,
      activeColor: '', activeScale: 1, inactiveOpacity: 1,
    },
    animation: { in: 'fade', out: 'fade', inDuration: 0.35, outDuration: 0.35, word: 'none' },
  },
  {
    id: 'gradiente',
    name: 'Gradiente Pop',
    emoji: '🍭',
    description: 'Caja degradada violeta→rosa con tipografía redonda apareciendo palabra a palabra.',
    seg: { maxWordsPerCue: 6, maxCharsPerLine: 22, maxLines: 2, maxDuration: 4.5 },
    place: { yFactor: 0.28 },
    style: {
      fontFamily: '"Poppins", sans-serif', fontSize: 58, color: '#FFFFFF',
      bold: true, align: 'center', letterSpacing: 0.5, lineHeight: 1.22,
      textTransform: 'none',
      stroke: null,
      shadow: { x: 0, y: 4, blur: 12, color: 'rgba(0,0,0,0.5)' },
      background: { color: 'linear-gradient(100deg,#7C3AED,#EC4899)', opacity: 0.92, paddingX: 26, paddingY: 12, radius: 16 },
      activeColor: '', activeScale: 1, inactiveOpacity: 1,
    },
    animation: { in: 'fadeup', out: 'fade', inDuration: 0.18, outDuration: 0.14, word: 'pop-in' },
  },
];

SUBTITLE_TEMPLATES.push(...EXTRA_TEMPLATES);

export function getTemplate(id) {
  return SUBTITLE_TEMPLATES.find((t) => t.id === id) || SUBTITLE_TEMPLATES[0];
}

/* ------------------- segmentación palabras → frases ------------------- */
// words: [{w, s, e}] con tiempos ABSOLUTOS del audio.
// Devuelve cues: [{start, end, text, words:[{w,s,e}] relativos al cue}]

const PUNCT_HARD = /[.!?…]$/;
const PUNCT_SOFT = /[,;:]$/;

export function segmentWords(words, opts = {}) {
  const o = {
    maxCharsPerLine: 22, maxLines: 2, maxWordsPerCue: 8,
    maxDuration: 5, minDuration: 0.35, gapBreak: 0.55,
    ...opts,
  };
  const maxChars = o.maxCharsPerLine * o.maxLines;
  const cues = [];
  let cur = [];

  const flush = () => {
    if (!cur.length) return;
    const start = cur[0].s;
    let end = Math.max(cur[cur.length - 1].e, start + o.minDuration);
    const text = layoutLines(cur.map((w) => w.w), o.maxCharsPerLine, o.maxLines);
    cues.push({
      start: r3(start), end: r3(end),
      text,
      words: cur.map((w) => ({ w: w.w, s: r3(w.s - start), e: r3(w.e - start) })),
    });
    cur = [];
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w || !String(w.w || '').trim()) continue;
    const prev = cur[cur.length - 1];
    if (prev) {
      const gap = w.s - prev.e;
      const chars = cur.reduce((n, x) => n + x.w.length + 1, 0);
      const dur = prev.e - cur[0].s;
      const hard = PUNCT_HARD.test(prev.w);
      const soft = PUNCT_SOFT.test(prev.w) && cur.length >= Math.ceil(o.maxWordsPerCue * 0.6);
      if (
        hard || soft ||
        gap >= o.gapBreak ||
        cur.length >= o.maxWordsPerCue ||
        chars + w.w.length > maxChars ||
        dur + (w.e - w.s) > o.maxDuration
      ) flush();
    }
    cur.push({ w: String(w.w).trim(), s: Number(w.s) || 0, e: Math.max(Number(w.e) || 0, (Number(w.s) || 0) + 0.05) });
  }
  flush();

  // evita solapes y micro-huecos entre cues consecutivos
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].start < cues[i - 1].end) {
      const mid = r3((cues[i].start + cues[i - 1].end) / 2);
      cues[i - 1].end = mid; cues[i].start = mid;
    } else if (cues[i].start - cues[i - 1].end < 0.12) {
      cues[i - 1].end = cues[i].start; // pegado limpio
    }
  }
  return cues;
}

/** Reparte palabras en ≤maxLines líneas equilibradas de ≤maxChars. */
function layoutLines(tokens, maxChars, maxLines) {
  const lines = [''];
  for (const t of tokens) {
    const L = lines[lines.length - 1];
    if (L && (L + ' ' + t).length > maxChars && lines.length < maxLines) lines.push(t);
    else lines[lines.length - 1] = L ? L + ' ' + t : t;
  }
  // equilibrado simple para 2 líneas muy descompensadas
  if (lines.length === 2 && lines[0].length > lines[1].length * 2) {
    const all = tokens.slice();
    let best = lines, bestDiff = Math.abs(lines[0].length - lines[1].length);
    for (let cut = 1; cut < all.length; cut++) {
      const a = all.slice(0, cut).join(' '), b = all.slice(cut).join(' ');
      if (a.length <= maxChars && b.length <= maxChars) {
        const d = Math.abs(a.length - b.length);
        if (d < bestDiff) { bestDiff = d; best = [a, b]; }
      }
    }
    return best.join('\n');
  }
  return lines.join('\n');
}

function r3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }

/* ----------- reparto de tiempos al editar el texto de un cue ----------- */
// Si cambia el nº de palabras, reparte el intervalo original proporcionalmente
// a la longitud de cada palabra nueva (mínimo 80 ms por palabra).
export function remapWords(oldWords, newText) {
  const tokens = String(newText || '').replace(/\n/g, ' ').split(/\s+/).filter(Boolean);
  if (!oldWords?.length || !tokens.length) return [];
  if (tokens.length === oldWords.length) {
    return oldWords.map((w, i) => ({ ...w, w: tokens[i] }));
  }
  const s0 = oldWords[0].s, e1 = oldWords[oldWords.length - 1].e;
  const span = Math.max(0.2, e1 - s0);
  const totalLen = tokens.reduce((n, t) => n + t.length, 0) || 1;
  let t = s0;
  return tokens.map((tok, i) => {
    const d = Math.max(0.08, span * (tok.length / totalLen));
    const s = r3(t), e = r3(Math.min(e1, t + d));
    t = e;
    return { w: tok, s, e: i === tokens.length - 1 ? r3(e1) : e };
  });
}

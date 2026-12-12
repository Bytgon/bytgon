// lib/video-ass.js
// Bytgon Video Studio — compilador de textos → ASS (libass)
// =====================================================================
// Convierte TODOS los clips de texto del proyecto (títulos y subtítulos
// karaoke) a un único .ass que el motor FFmpeg quema con el filtro
// `subtitles` (libass). Esto iguala la fidelidad con el visor:
//   ✔ tipografías del pack fonts/ (fontsdir)
//   ✔ color, negrita, cursiva, tracking (\fsp), borde, sombra, caja
//   ✔ MAYÚSCULAS, líneas pre-partidas, posición exacta (\pos, mismo
//     modelo de coordenadas: px desde el centro del lienzo)
//   ✔ animaciones de frase: fade, fadeup/down, slideleft/right (\move),
//     pop (\t escala), blur (\t\blur), typewriter y wordfade (por
//     carácter/palabra con \alpha temporizado)
//   ✔ animaciones POR PALABRA con tiempos exactos: karaoke, karaoke-box
//     (aprox. color caja), grow, underline, pop-in, bounce-in,
//     opacidad de palabras futuras (inactiveOpacity)
// =====================================================================

const r0 = (n) => Math.round(Number(n) || 0);
const ms = (sec) => Math.max(0, Math.round((Number(sec) || 0) * 1000));

/* ---------------------------- colores ASS ---------------------------- */
// CSS #RRGGBB / rgba() → ASS &HAABBGGRR& (AA: 00 opaco … FF transparente)

function parseCss(c, defHex = 'FFFFFF', defA = 1) {
  const s = String(c || '').trim();
  let r = 255, g = 255, b = 255, a = defA;
  let m = /^#?([0-9a-f]{6})/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255;
  } else if ((m = /^#?([0-9a-f]{3})$/i.exec(s))) {
    r = parseInt(m[1][0] + m[1][0], 16); g = parseInt(m[1][1] + m[1][1], 16); b = parseInt(m[1][2] + m[1][2], 16);
  } else if ((m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/i.exec(s))) {
    r = +m[1]; g = +m[2]; b = +m[3]; if (m[4] != null) a = Math.max(0, Math.min(1, +m[4]));
  } else if ((m = /#?([0-9a-f]{6})/i.exec(s))) { // degradados → primer hex
    const n = parseInt(m[1], 16);
    r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255;
  } else {
    const n = parseInt(defHex, 16);
    r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255;
  }
  return { r, g, b, a };
}
const hx = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
function assColor(css, defHex, alphaOverride = null) {
  const { r, g, b, a } = parseCss(css, defHex);
  const alpha = alphaOverride != null ? alphaOverride : a;
  return `&H${hx((1 - alpha) * 255)}${hx(b)}${hx(g)}${hx(r)}`;
}
function assAlphaHex(opacity01) { return hx((1 - Math.max(0, Math.min(1, opacity01))) * 255); }
const inline1c = (css, defHex) => { const { r, g, b } = parseCss(css, defHex); return `&H${hx(b)}${hx(g)}${hx(r)}&`; };

/* ------------------------- tipografías del pack ------------------------- */
const FAMILY_MAP = [
  ['anton', 'Anton'], ['archivo', 'Archivo Black'], ['bebas', 'Bebas Neue'],
  ['titan', 'Titan One'], ['permanent', 'Permanent Marker'],
  ['pt serif', 'PT Serif'], ['space mono', 'Space Mono'], ['poppins', 'Poppins'],
];
function assFamily(fontFamily) {
  const fam = String(fontFamily || '').toLowerCase();
  for (const [k, name] of FAMILY_MAP) if (fam.includes(k)) return name;
  const first = String(fontFamily || 'Arial').split(',')[0].replace(/["']/g, '').trim();
  return first || 'Arial';
}

function escText(t) {
  return String(t).replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

/* ------------------------------ builder ------------------------------ */
/**
 * @param {object} project  EDL bvs-2
 * @param {object} opts     { W, H, S }   (S = escala EDL→salida)
 * @param {Array}  entries  [{clip, track}] SOLO clips de texto visibles
 * @returns {string} contenido .ass
 */
export function buildAss(project, opts, entries) {
  const { W, H, S } = opts;
  const styles = [];
  const events = [];

  entries.forEach(({ clip: c }, idx) => {
    const st = c.style || {};
    const name = `S${idx}`;
    const hasBg = !!(st.background && st.background.color);
    const stroke = st.stroke && st.stroke.width ? st.stroke : null;

    const primary = assColor(st.color, 'FFFFFF', 1);
    let outlineCol, backCol, borderStyle, outlineW, shadowD;
    if (hasBg) {
      borderStyle = 3;
      const bgA = st.background.opacity != null ? st.background.opacity : (parseCss(st.background.color).a ?? 1);
      outlineCol = assColor(st.background.color, '000000', bgA); // caja
      backCol = assColor('rgba(0,0,0,0)', '000000', 0);
      outlineW = Math.max(2, r0((st.background.paddingX ?? 18) * S * 0.55));
      shadowD = 0;
    } else {
      borderStyle = 1;
      outlineCol = stroke ? assColor(stroke.color, '000000', 1) : assColor(st.shadow?.color, '000000', 0.85);
      outlineW = stroke ? Math.max(0.5, Math.round(stroke.width * S * 0.5 * 10) / 10) : 0;
      backCol = assColor(st.shadow?.color, '000000', 0.75);
      shadowD = st.shadow ? Math.max(1, r0(Math.max(Math.abs(st.shadow.y ?? 4), Math.abs(st.shadow.x ?? 0)) * S * 0.7)) : 0;
    }

    styles.push(
      `Style: ${name},${assFamily(st.fontFamily)},${Math.max(8, r0((st.fontSize || 72) * S))},` +
      `${primary},${primary},${outlineCol},${backCol},` +
      `${st.bold === false ? 0 : -1},${st.italic ? -1 : 0},0,0,` +
      `100,100,${r0((st.letterSpacing || 0) * S)},0,` +
      `${borderStyle},${outlineW},${shadowD},5,0,0,0,1`,
    );

    events.push(buildEvent(c, name, { W, H, S }));
  });

  return [
    '[Script Info]',
    '; Generado por Bytgon Video Studio',
    'ScriptType: v4.00+',
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

function tc(sec) {
  const t = Math.max(0, sec);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60), cs = Math.round((t - Math.floor(t)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(Math.min(99, cs)).padStart(2, '0')}`;
}

function buildEvent(c, styleName, { W, H, S }) {
  const st = c.style || {};
  const an = c.animation || {};
  const tr = c.transform || {};
  const upper = st.textTransform === 'uppercase';
  const cx = r0(W / 2 + (tr.x || 0) * S);
  const cy = r0(H / 2 + (tr.y || 0) * S);
  const rot = tr.rotation ? `\\frz${(-tr.rotation).toFixed(1)}` : '';
  const baseScale = tr.scale && tr.scale !== 1 ? `\\fscx${r0(tr.scale * 100)}\\fscy${r0(tr.scale * 100)}` : '';
  const durMs = ms(c.duration);
  const inMs = Math.min(ms(an.inDuration ?? 0.5), Math.floor(durMs / 2));
  const outMs = Math.min(ms(an.outDuration ?? 0.4), Math.floor(durMs / 2));
  const fi = ms(c.fadeIn || 0), fo = ms(c.fadeOut || 0);

  let head = `{\\an5\\pos(${cx},${cy})${rot}${baseScale}`;
  const blurEdge = !st.stroke && !st.background && st.shadow?.blur > 12 ? `\\blur${Math.min(4, (st.shadow.blur * S * 0.12)).toFixed(1)}` : '';
  head += blurEdge;

  const hasWords = Array.isArray(c.words) && c.words.length && an.word && an.word !== 'none';
  // con karaoke por palabra, las animaciones de frase con escala/movimiento
  // chocarían con los tags por palabra → se degradan a fundido
  const inKind = hasWords && !['none', 'fade'].includes(an.in) ? 'fade' : an.in;

  // ── animación de frase ──
  const fadeIn = Math.max(inMs * (['none', 'typewriter', 'wordfade'].includes(inKind) ? 0 : 1), fi);
  const fadeOut = Math.max(an.out === 'none' ? 0 : outMs, fo);
  if (fadeIn || fadeOut) head += `\\fad(${fadeIn || 1},${fadeOut || 1})`;

  const slide = 90 * S;
  switch (inKind) {
    case 'fadeup': head += `\\move(${cx},${r0(cy + 36 * S)},${cx},${cy},0,${inMs})`; head = head.replace(`\\pos(${cx},${cy})`, ''); break;
    case 'fadedown': head += `\\move(${cx},${r0(cy - 36 * S)},${cx},${cy},0,${inMs})`; head = head.replace(`\\pos(${cx},${cy})`, ''); break;
    case 'slideleft': head += `\\move(${r0(cx + slide)},${cy},${cx},${cy},0,${inMs})`; head = head.replace(`\\pos(${cx},${cy})`, ''); break;
    case 'slideright': head += `\\move(${r0(cx - slide)},${cy},${cx},${cy},0,${inMs})`; head = head.replace(`\\pos(${cx},${cy})`, ''); break;
    case 'pop': {
      const s0 = r0((tr.scale ?? 1) * 62), s1 = r0((tr.scale ?? 1) * 100);
      head += `\\fscx${s0}\\fscy${s0}\\t(0,${inMs},\\fscx${s1}\\fscy${s1})`;
      break;
    }
    case 'blur': head += `\\blur14\\t(0,${inMs},\\blur${blurEdge ? blurEdge.slice(5) : 0})`; break;
    default: break;
  }

  // ── contenido ──
  let body;
  if (hasWords) {
    body = wordBody(c, upper);
  } else if (inKind === 'typewriter') {
    body = typewriterBody(c, upper, inMs);
  } else if (inKind === 'wordfade') {
    body = wordfadeBody(c, upper, inMs);
  } else {
    body = plainBody(c, upper);
  }

  const start = tc(c.start);
  const end = tc(c.start + c.duration);
  return `Dialogue: 0,${start},${end},${styleName},,0,0,0,,${head}}${body}`;
}

function linesTokens(c, upper) {
  const lines = String(c.text || '').split('\n');
  return lines.map((l) => l.split(/\s+/).filter(Boolean).map((t) => (upper ? t.toUpperCase() : t)));
}

function plainBody(c, upper) {
  const t = upper ? String(c.text || '').toUpperCase() : String(c.text || '');
  return escText(t).replace(/\n/g, '\\N');
}

function typewriterBody(c, upper, inMs) {
  const text = upper ? String(c.text || '').toUpperCase() : String(c.text || '');
  if (text.length > 220) return escText(text).replace(/\n/g, '\\N'); // demasiado largo → normal
  const per = Math.max(8, Math.floor(inMs / Math.max(1, text.length)));
  let out = '', i = 0;
  for (const ch of text) {
    if (ch === '\n') { out += '\\N'; continue; }
    const at = i * per; i++;
    out += `{\\alpha&HFF&\\t(${at},${at + 1},\\alpha&H00&)}${escText(ch)}`;
  }
  return out;
}

function wordfadeBody(c, upper, inMs) {
  const lines = linesTokens(c, upper);
  const total = lines.reduce((n, l) => n + l.length, 0) || 1;
  const per = Math.max(40, Math.floor(inMs / total));
  let i = 0, out = [];
  for (const line of lines) {
    out.push(line.map((tok) => {
      const at = i * per; i++;
      return `{\\alpha&HFF&\\t(${at},${at + Math.min(200, per)},\\alpha&H00&)}${escText(tok)}`;
    }).join(' '));
  }
  return out.join('\\N');
}

/* ── karaoke y compañía (tiempos exactos por palabra) ── */
function wordBody(c, upper) {
  const st = c.style || {};
  const anim = c.animation?.word;
  const words = c.words;
  const lines = linesTokens(c, upper);
  const flatCount = lines.reduce((n, l) => n + l.length, 0);
  const matched = flatCount === words.length;

  const base = inline1c(st.color, 'FFFFFF');
  const baseFillA = parseCss(st.color, 'FFFFFF').a;           // relleno hueco (contorno)
  const fillPre = baseFillA < 1 ? `\\1a&H${assAlphaHex(baseFillA)}&` : '';
  const act = inline1c(st.activeColor || st.color, 'FFE01A');
  const actBox = inline1c(st.activeBg || '#FFD400', 'FFD400');
  const dimA = assAlphaHex(st.inactiveOpacity ?? 1);
  const dim = dimA !== '00';
  const scaleTo = r0(Math.max(100, (st.activeScale ?? 1.12) * 100));

  let wi = 0;
  const out = [];
  for (const line of lines) {
    const parts = line.map((tok) => {
      const w = matched ? words[wi] : (words.find((x) => (upper ? x.w.toUpperCase() : x.w) === tok) || { s: 0, e: 0.05 });
      wi++;
      const s = ms(w.s), e = ms(w.e);
      const T = escText(tok);
      switch (anim) {
        case 'karaoke': {
          let tags = `\\1c${base}${fillPre}`;
          if (dim) tags += `\\alpha&H${dimA}&\\t(${s},${s},\\alpha&H00&)`;
          tags += `\\t(${s},${s},\\1c${act}\\1a&H00&)\\t(${e},${e},\\1c${base}${fillPre || '\\1a&H00&'})`;
          if (scaleTo > 100) tags += `\\t(${s},${s + 130},\\fscx${scaleTo}\\fscy${scaleTo})\\t(${e},${e + 60},\\fscx100\\fscy100)`;
          return `{${tags}}${T}`;
        }
        case 'karaoke-box': {
          // aprox.: la palabra activa toma el color de la caja + borde grueso
          let tags = `\\1c${base}\\bord2`;
          if (dim) tags += `\\alpha&H${dimA}&\\t(${s},${s},\\alpha&H00&)`;
          tags += `\\t(${s},${s},\\1c${actBox}\\bord${Math.max(3, r0(3))})\\t(${e},${e},\\1c${base}\\bord2)`;
          return `{${tags}}${T}`;
        }
        case 'grow': {
          let tags = `\\fscx100\\fscy100\\t(${s},${s + 140},\\fscx${scaleTo}\\fscy${scaleTo})\\t(${e},${e + 80},\\fscx100\\fscy100)`;
          if (st.activeColor) tags += `\\1c${base}\\t(${s},${s},\\1c${act})\\t(${e},${e},\\1c${base})`;
          return `{${tags}}${T}`;
        }
        case 'underline':
          return `{\\u0\\t(${s},${s},\\u1)\\t(${e},${e},\\u0)}${T}`;
        case 'pop-in':
          return `{\\alpha&HFF&\\fscx40\\fscy40\\t(${s},${s + 160},\\alpha&H00&\\fscx100\\fscy100)}${T}`;
        case 'bounce-in':
          return `{\\alpha&HFF&\\fscx30\\fscy30\\t(${s},${s + 150},\\alpha&H00&\\fscx114\\fscy114)\\t(${s + 150},${s + 250},\\fscx100\\fscy100)}${T}`;
        default:
          return T;
      }
    });
    out.push(parts.join(' '));
  }
  return out.join('\\N');
}

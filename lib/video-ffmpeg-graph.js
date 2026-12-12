// lib/video-ffmpeg-graph.js
// Bytgon Video Studio — compilador EDL → grafo FFmpeg (motor rápido)
// =====================================================================
// Convierte el JSON del proyecto en UNA sola orden ffmpeg con
// filter_complex. Es el motor de exportación rápida/fallback; la máxima
// fidelidad (todas las animaciones/keyframes y transiciones de barrido)
// la da el motor del navegador. Cobertura de este motor:
//   ✔ recortes, velocidad, fit/crop/rotación/escala/posición
//   ✔ filtros eq (brillo/contraste/saturación), hue, blur, croma
//   ✔ opacidad estática + fundidos de entrada/salida (alpha real)
//   ✔ transiciones: fade/dissolve/zoom/wipe* → crossfade real;
//                   slide* → deslizamiento real (x/y animado)
//   ✔ keyframes LINEALES de x/y (overlay expr) y de volume (volume expr)
//   ✔ texto multilínea (textfile, sin líos de escapado) con fundidos,
//     sombra, borde y caja; formas rect/circle
//   ✔ mezcla de audio con envolventes, adelay y cama de silencio
//   ✖ keyframes de scale/rotation/opacity, animaciones de texto
//     avanzadas y sepia → usar el motor del navegador
// =====================================================================

import fs from 'node:fs';
import path from 'node:path';
import { computeDuration, round3 } from './video-store.js';
import { buildAss } from './video-ass.js';

/* ----------------------------- utilidades ----------------------------- */

const FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans.ttf',
  '/System/Library/Fonts/Helvetica.ttc',
];

export function findFontFile() {
  for (const f of FONT_CANDIDATES) { try { if (fs.existsSync(f)) return f; } catch {} }
  return null;
}

/* Tipografías incluidas en el Studio (carpeta fonts/ del repo). */
const BUNDLED_FONTS = [
  ['anton', 'Anton-Regular.ttf'],
  ['archivo', 'ArchivoBlack-Regular.ttf'],
  ['bebas', 'BebasNeue-Regular.ttf'],
  ['titan', 'TitanOne-Regular.ttf'],
  ['permanent', 'PermanentMarker-Regular.ttf'],
  ['pt serif', 'PTSerif-Bold.ttf'],
  ['space mono', 'SpaceMono-Bold.ttf'],
  ['poppins', 'Poppins-ExtraBold.ttf'],
];
function resolveFontFile(fontFamily, fontsDir, bold) {
  const fam = String(fontFamily || '').toLowerCase();
  if (fontsDir) {
    for (const [key, file] of BUNDLED_FONTS) {
      if (fam.includes(key)) {
        const f = key === 'poppins' && bold === false
          ? path.join(fontsDir, 'Poppins-Medium.ttf')
          : path.join(fontsDir, file);
        if (fs.existsSync(f)) return f;
      }
    }
  }
  return findFontFile();
}

function hexColor(c, fallback = '#000000') {
  const s = String(c || fallback).trim();
  // degradados CSS y similares → primer color hex que aparezca
  const g = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/.exec(s);
  if (g && !/^#?[0-9a-fA-F]{3,6}$/.test(s)) return hexColor('#' + g[1], fallback);
  if (/^#?[0-9a-fA-F]{6}$/.test(s)) return '0x' + s.replace('#', '');
  if (/^#?[0-9a-fA-F]{3}$/.test(s)) {
    const h = s.replace('#', '');
    return '0x' + h.split('').map((x) => x + x).join('');
  }
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s);
  if (m) return '0x' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  return '0x' + fallback.replace('#', '');
}

function colorAlpha(c) {
  const m = /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/.exec(String(c || ''));
  return m ? Math.max(0, Math.min(1, Number(m[1]))) : 1;
}

const f3 = (n) => (Math.round(Number(n) * 1000) / 1000).toString();

/** Expresión lineal por tramos para keyframes: f(t local del clip). */
function piecewiseExpr(frames, base, tVar = 't') {
  if (!frames?.length) return null;
  const ks = [...frames].sort((a, b) => a.t - b.t);
  let expr = f3(ks[ks.length - 1].v);
  for (let i = ks.length - 2; i >= 0; i--) {
    const a = ks[i], b = ks[i + 1];
    const span = Math.max(0.001, b.t - a.t);
    const seg = `(${f3(a.v)}+(${f3(b.v)}-${f3(a.v)})*((${tVar}-${f3(a.t)})/${f3(span)}))`;
    expr = `if(lt(${tVar},${f3(b.t)}),${seg},${expr})`;
  }
  expr = `if(lt(${tVar},${f3(ks[0].t)}),${f3(ks[0].v)},${expr})`;
  return expr;
}

/* --------------------------- preparación EDL --------------------------- */

function collectClips(project) {
  // tracks[0] es la capa superior → para componer vamos de abajo arriba.
  const visual = [];
  const audio = [];
  const tracks = project.tracks || [];
  for (let ti = tracks.length - 1; ti >= 0; ti--) {
    const tr = tracks[ti];
    const clips = [...(tr.clips || [])].sort((a, b) => a.start - b.start);
    clips.forEach((c, idx) => {
      const prev = idx > 0 ? clips[idx - 1] : null;
      if (!tr.hidden && ['video', 'image', 'text', 'shape'].includes(c.type)) {
        visual.push({ track: tr, clip: c, prev });
      }
      const canAudio = (c.type === 'video' || c.type === 'audio');
      if (canAudio && !tr.muted && !c.muted && (c.volume ?? 1) > 0) {
        audio.push({ track: tr, clip: c });
      }
    });
  }
  return { visual, audio };
}

/** Extiende el clip anterior bajo una transición para lograr crossfade real. */
function transitionExtension(entry, assets) {
  const { clip, prev } = entry;
  const tr = clip.transition;
  if (!tr || !prev || !['fade', 'dissolve', 'zoom', 'wipeleft', 'wiperight',
    'slideleft', 'slideright', 'slideup', 'slidedown'].includes(tr.type)) return 0;
  const gap = clip.start - (prev.start + prev.duration);
  if (Math.abs(gap) > 0.05) return 0;               // solo en cortes a tope
  const d = Math.min(tr.duration || 0.5, clip.duration * 0.9);
  const meta = assets[prev.assetId];
  if (prev.type === 'image' || !meta) return d;      // imagen: se sostiene sola
  const srcLeft = (meta.duration - (prev.in || 0)) / (prev.speed || 1) - prev.duration;
  return Math.max(0, Math.min(d, srcLeft > 0.02 ? d : 0)); // si no hay cola, tpad clonará
}

/* ------------------------------ compilador ------------------------------ */

/**
 * @param {object} project  EDL bvs-2 (snapshot)
 * @param {object} opts     { width,height,fps,crf,preset,format,range }
 * @param {object} env      { assetPath(id)->ruta original, tmpDir, fontFile? }
 * @returns {{args:string[], total:number, output:string}}
 */
export function buildFFmpegCommand(project, opts, env) {
  const W = opts.width, H = opts.height, FPS = opts.fps;
  const projW = project.settings.width, projH = project.settings.height;
  const S = W / projW;                                 // escala EDL→salida
  const assets = Object.fromEntries((project.assets || []).map((a) => [a.id, a]));
  const totalFull = computeDuration(project);
  const range = opts.range && opts.range.end > opts.range.start
    ? { start: Math.max(0, opts.range.start), end: Math.min(totalFull, opts.range.end) }
    : null;
  const TOTAL = round3(range ? range.end - range.start : totalFull);
  const fontFile = env.fontFile || findFontFile();

  const inputs = [];        // argumentos -i acumulados
  const chains = [];        // líneas del filter_complex
  const texts = [];         // pasos drawtext (van sobre el compuesto)
  let inIdx = 0;

  const { visual, audio } = collectClips(project);
  markTailExtensions(visual, assets);   // colas para crossfades reales

  /* ---------- lienzo base ---------- */
  chains.push(`color=c=${hexColor(project.settings.background || '#000000')}:s=${W}x${H}:r=${f3(FPS)}:d=${f3(TOTAL + 0.5)},format=rgba[base]`);
  let comp = 'base';
  let compCount = 0;

  /* ---------- clips visuales ---------- */
  for (const entry of visual) {
    const { track, clip: c, prev } = entry;

    if (c.type === 'text') { texts.push(entry); continue; }

    const start = c.start, dur = c.duration, speed = c.speed || 1;
    let label;

    if (c.type === 'shape') {
      const w = Math.max(2, Math.round((c.size?.w || 100) * S));
      const h = Math.max(2, Math.round((c.size?.h || 100) * S));
      inputs.push('-f', 'lavfi', '-t', f3(dur), '-i',
        `color=c=${hexColor(c.style?.fill || '#27D3F5')}:s=${w}x${h}:r=${f3(FPS)}`);
      label = `v${inIdx}`;
      let ch = `[${inIdx}:v]format=rgba`;
      if (c.shape === 'circle') {
        ch += `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-${w / 2},Y-${h / 2}),${Math.min(w, h) / 2}),alpha(X,Y),0)'`;
      }
      ch += buildAlphaOps(c, dur, entry);
      ch += `,setpts=PTS-STARTPTS+${f3(start)}/TB[${label}]`;
      chains.push(ch);
      inIdx++;
    } else {
      // vídeo o imagen
      const meta = assets[c.assetId];
      const file = env.assetPath(c.assetId);
      if (!meta || !file || !fs.existsSync(file)) continue;   // asset perdido → se omite

      // extensión de cola si el SIGUIENTE clip trae transición sobre este
      const tailExt = entry._tailExt || 0;
      const visDur = dur + tailExt;

      if (c.type === 'image') {
        inputs.push('-loop', '1', '-framerate', f3(FPS), '-t', f3(visDur), '-i', file);
        label = `v${inIdx}`;
        let ch = `[${inIdx}:v]setpts=PTS-STARTPTS`;
        ch += cropExpr(c);
        ch += fitScale(c, meta, W, H, S);
        ch += rotateExpr(c, S);
        ch += eqExpr(c);
        ch += `,format=rgba`;
        ch += buildAlphaOps(c, visDur, entry);
        ch += `,setpts=PTS-STARTPTS+${f3(start)}/TB[${label}]`;
        chains.push(ch);
        inIdx++;
      } else {
        const inPoint = Math.max(0, c.in || 0);
        const srcSpan = visDur * speed;
        const preSeek = Math.max(0, inPoint - 1.0);
        inputs.push('-ss', f3(preSeek), '-i', file);
        label = `v${inIdx}`;
        const t0 = inPoint - preSeek;
        let ch = `[${inIdx}:v]trim=start=${f3(t0)}:end=${f3(t0 + srcSpan + 0.05)},setpts=(PTS-STARTPTS)/${f3(speed)}`;
        if (tailExt > 0) ch += `,tpad=stop_mode=clone:stop_duration=${f3(tailExt)}`;
        ch += cropExpr(c);
        ch += fitScale(c, meta, W, H, S);
        ch += rotateExpr(c, S);
        ch += eqExpr(c);
        if (c.chroma?.color) {
          ch += `,chromakey=${hexColor(c.chroma.color)}:${f3(c.chroma.similarity ?? 0.35)}:${f3(c.chroma.smoothness ?? 0.1)}`;
        }
        ch += `,format=rgba`;
        ch += buildAlphaOps(c, visDur, entry);
        ch += `,setpts=PTS-STARTPTS+${f3(start)}/TB[${label}]`;
        chains.push(ch);
        inIdx++;
      }
    }

    // overlay sobre el compuesto
    const end = start + dur + (entry._tailExt || 0);
    const { xExpr, yExpr } = overlayPosition(c, W, H, S, start, entry);
    const next = `cmp${++compCount}`;
    chains.push(`[${comp}][${label}]overlay=x='${xExpr}':y='${yExpr}':enable='between(t,${f3(start)},${f3(end)})':eof_action=pass:format=auto[${next}]`);
    comp = next;
  }

  /* ---------- textos ----------
     Por defecto se queman con libass (.ass): misma fidelidad que el visor
     (karaoke por palabra, tipografías del pack, cajas, movimientos…).
     BVS_TEXT_ENGINE=drawtext (o env.textEngine) fuerza el camino antiguo. */
  const useDrawtext = (env.textEngine || process.env.BVS_TEXT_ENGINE) === 'drawtext';
  if (texts.length && !useDrawtext) {
    const assPath = path.join(env.tmpDir, 'subs.ass');
    fs.writeFileSync(assPath, buildAss(project, { W, H, S }, texts));
    const next = `cmp${++compCount}`;
    let f = `[${comp}]subtitles=filename='${subEsc(assPath)}'`;
    if (env.fontsDir && fs.existsSync(env.fontsDir)) f += `:fontsdir='${subEsc(env.fontsDir)}'`;
    chains.push(`${f}[${next}]`);
    comp = next;
  }
  let ti = 0;
  for (const entry of (useDrawtext ? texts : [])) {
    const c = entry.clip;
    const st = c.style || {};
    const start = c.start, end = c.start + c.duration;
    const size = Math.max(8, Math.round((st.fontSize || 72) * S));
    const file = path.join(env.tmpDir, `text-${ti++}.txt`);
    let rawText = String(c.text || '');
    if (st.textTransform === 'uppercase') rawText = rawText.toUpperCase();
    fs.writeFileSync(file, wrapText(rawText, st, S));
    const clipFont = resolveFontFile(st.fontFamily, env.fontsDir, st.bold) || fontFile;
    const inD = Math.min(c.animation?.inDuration ?? 0.5, c.duration / 2);
    const outD = Math.min(c.animation?.outDuration ?? 0.4, c.duration / 2);
    const baseA = c.transform?.opacity ?? 1;
    const alpha = `${f3(baseA)}*clip((t-${f3(start)})/${f3(Math.max(0.01, inD))},0,1)*clip((${f3(end)}-t)/${f3(Math.max(0.01, outD))},0,1)`;
    const offX = Math.round((c.transform?.x || 0) * S);
    const offY = Math.round((c.transform?.y || 0) * S);
    const xE = `(w-text_w)/2+${offX}`;
    const yE = `(h-text_h)/2+${offY}`;
    let dt = `drawtext=`;
    dt += clipFont ? `fontfile='${dtEscapePath(clipFont)}':` : `font='Sans':`;
    dt += `textfile='${dtEscapePath(file)}':expansion=none`;
    dt += `:fontsize=${size}:fontcolor=${hexColor(st.color || '#FFFFFF')}@${f3(colorAlpha(st.color))}`;
    dt += `:line_spacing=${Math.round(size * ((st.lineHeight || 1.15) - 1))}`;
    dt += `:x='${xE}':y='${yE}'`;
    dt += `:alpha='${alpha}':enable='between(t,${f3(start)},${f3(end)})'`;
    if (st.stroke?.width) dt += `:borderw=${Math.max(1, Math.round(st.stroke.width * S))}:bordercolor=${hexColor(st.stroke.color || '#000')}@${f3(colorAlpha(st.stroke.color))}`;
    if (st.shadow) dt += `:shadowx=${Math.round((st.shadow.x ?? 0) * S) || 2}:shadowy=${Math.round((st.shadow.y ?? 4) * S) || 2}:shadowcolor=${hexColor(st.shadow.color || '#000')}@0.7`;
    if (st.background?.color) {
      dt += `:box=1:boxcolor=${hexColor(st.background.color)}@${f3(st.background.opacity ?? colorAlpha(st.background.color) ?? 0.6)}:boxborderw=${Math.round((st.background.paddingX ?? 18) * S)}`;
    }
    const next = `cmp${++compCount}`;
    chains.push(`[${comp}]${dt}[${next}]`);
    comp = next;
  }

  /* ---------- recorte de rango + salida de vídeo ---------- */
  let vout = comp;
  if (range) {
    const next = `cmp${++compCount}`;
    chains.push(`[${vout}]trim=start=${f3(range.start)}:end=${f3(range.end)},setpts=PTS-STARTPTS[${next}]`);
    vout = next;
  }
  chains.push(`[${vout}]format=yuv420p[vfinal]`);

  /* ---------- audio ---------- */
  const SR = project.settings.audioSampleRate || 48000;
  const aLabels = [];
  chains.push(`anullsrc=r=${SR}:cl=stereo,atrim=0:${f3(TOTAL)}[abed]`);
  aLabels.push('abed');

  for (const { track, clip: c } of audio) {
    const meta = assets[c.assetId];
    const file = env.assetPath(c.assetId);
    if (!meta?.hasAudio || !file || !fs.existsSync(file)) continue;
    const clipEnd = c.start + c.duration;
    if (range && (clipEnd <= range.start + 0.001 || c.start >= range.end - 0.001)) continue;
    const speed = c.speed || 1;
    const inPoint = Math.max(0, c.in || 0);
    const preSeek = Math.max(0, inPoint - 1.0);
    inputs.push('-ss', f3(preSeek), '-i', file);
    const idx = inIdx++;
    const t0 = inPoint - preSeek;
    let ch = `[${idx}:a]atrim=start=${f3(t0)}:end=${f3(t0 + c.duration * speed + 0.05)},asetpts=PTS-STARTPTS`;
    ch += atempoChain(speed);
    ch += `,volume='${volumeExpr(c, track)}':eval=frame`;
    const startShift = range ? c.start - range.start : c.start;
    if (startShift > 0.0005) {
      ch += `,adelay=${Math.round(startShift * 1000)}:all=1`;
    } else if (startShift < -0.0005) {
      // el clip empieza antes del rango: descartar la cabeza ya procesada
      ch += `,atrim=start=${f3(-startShift)},asetpts=PTS-STARTPTS`;
    }
    if (range) ch += `,atrim=0:${f3(TOTAL)}`;
    ch += `,aresample=${SR},aformat=channel_layouts=stereo[a${idx}]`;
    chains.push(ch);
    aLabels.push(`a${idx}`);
  }

  if (aLabels.length > 1) {
    chains.push(`[${aLabels.join('][')}]amix=inputs=${aLabels.length}:duration=first:normalize=0[afinal]`);
  } else {
    chains.push(`[abed]acopy[afinal]`);
  }

  /* ---------- orden final ---------- */
  const output = path.join(env.tmpDir, `out.${opts.format || 'mp4'}`);
  const args = ['-y', ...inputs, '-filter_complex', chains.join(';')];

  if (opts.format === 'gif') {
    // GIF: paleta en una pasada, sin audio
    const gifChain = `[vfinal]fps=${Math.min(20, FPS)},split[g0][g1];[g0]palettegen=stats_mode=diff[pal];[g1][pal]paletteuse=dither=bayer[gif]`;
    args[args.indexOf('-filter_complex') + 1] += ';' + gifChain;
    args.push('-map', '[gif]', '-t', f3(TOTAL), output);
  } else {
    args.push(
      '-map', '[vfinal]', '-map', '[afinal]',
      '-t', f3(TOTAL), '-r', f3(FPS),
      '-c:v', opts.format === 'webm' ? 'libvpx-vp9' : 'libx264',
      ...(opts.format === 'webm' ? ['-b:v', '0', '-crf', String(opts.crf ?? 30)] : ['-crf', String(opts.crf ?? 18), '-preset', opts.preset || 'medium']),
      '-pix_fmt', 'yuv420p',
      ...(opts.format === 'mp4' ? ['-movflags', '+faststart'] : []),
      '-c:a', opts.format === 'webm' ? 'libopus' : 'aac',
      '-b:a', '192k', '-ar', String(SR),
      output,
    );
  }

  return { args, total: TOTAL, output };
}

/* ------------------------ piezas del compilador ------------------------ */

/** Señala en cada clip cuánta cola debe extender para el crossfade del siguiente. */
function markTailExtensions(visual, assets) {
  // agrupa por pista
  const byTrack = new Map();
  for (const e of visual) {
    if (!byTrack.has(e.track.id)) byTrack.set(e.track.id, []);
    byTrack.get(e.track.id).push(e);
  }
  for (const list of byTrack.values()) {
    list.sort((a, b) => a.clip.start - b.clip.start);
    for (let i = 1; i < list.length; i++) {
      const cur = list[i], prev = list[i - 1];
      const d = transitionExtension({ clip: cur.clip, prev: prev.clip }, assets);
      if (d > 0.02) prev._tailExt = Math.max(prev._tailExt || 0, d);
    }
  }
}

function cropExpr(c) {
  const cr = c.crop || {};
  const l = cr.left || 0, t = cr.top || 0, r = cr.right || 0, b = cr.bottom || 0;
  if (!(l || t || r || b)) return '';
  return `,crop=iw*${f3(1 - l - r)}:ih*${f3(1 - t - b)}:iw*${f3(l)}:ih*${f3(t)}`;
}

function fitScale(c, meta, W, H, S) {
  const cr = c.crop || {};
  const aw = Math.max(1, (meta.width || W) * (1 - (cr.left || 0) - (cr.right || 0)));
  const ah = Math.max(1, (meta.height || H) * (1 - (cr.top || 0) - (cr.bottom || 0)));
  const s = (c.transform?.scale ?? 1);
  const fit = c.fit || 'cover';
  let w, h;
  if (fit === 'stretch') { w = W * s; h = H * s; }
  else {
    const f = fit === 'contain' ? Math.min(W / aw, H / ah) : Math.max(W / aw, H / ah);
    w = aw * f * s; h = ah * f * s;
  }
  return `,scale=${Math.max(2, Math.round(w))}:${Math.max(2, Math.round(h))}`;
}

function rotateExpr(c, S) {
  const deg = c.transform?.rotation || 0;
  if (!deg) return '';
  const rad = f3(deg * Math.PI / 180);
  return `,format=rgba,rotate=${rad}:c=black@0:ow='rotw(${rad})':oh='roth(${rad})'`;
}

function eqExpr(c) {
  const f = c.filters || {};
  const parts = [];
  const sat = Math.max(0, (1 + (f.saturation || 0)) * (1 - (f.grayscale || 0)));
  if (f.brightness || f.contrast || (sat !== 1)) {
    parts.push(`eq=brightness=${f3(f.brightness || 0)}:contrast=${f3(1 + (f.contrast || 0))}:saturation=${f3(sat)}`);
  }
  if (f.hue) parts.push(`hue=h=${f3(f.hue)}`);
  if (f.blur) parts.push(`gblur=sigma=${f3(Math.max(0.1, f.blur * 0.5))}`);
  return parts.length ? ',' + parts.join(',') : '';
}

/** Cadena de alpha: opacidad estática + fades + fade de transición entrante. */
function buildAlphaOps(c, visDur, entry) {
  let s = '';
  const op = c.transform?.opacity ?? 1;
  if (op < 0.999) s += `,colorchannelmixer=aa=${f3(op)}`;
  const trans = c.transition;
  const isSlide = trans && /^slide/.test(trans.type);
  const fadeInFromTransition = trans && !isSlide ? Math.min(trans.duration || 0.5, c.duration * 0.9) : 0;
  const fi = Math.max(c.fadeIn || 0, fadeInFromTransition);
  const fo = c.fadeOut || 0;
  if (fi > 0.01) s += `,fade=t=in:st=0:d=${f3(fi)}:alpha=1`;
  if (fo > 0.01) s += `,fade=t=out:st=${f3(Math.max(0, visDur - fo))}:d=${f3(fo)}:alpha=1`;
  return s;
}

function overlayPosition(c, W, H, S, start, entry) {
  const offX = (c.transform?.x || 0) * S;
  const offY = (c.transform?.y || 0) * S;
  let xBase = `(main_w-overlay_w)/2+${f3(offX)}`;
  let yBase = `(main_h-overlay_h)/2+${f3(offY)}`;

  // keyframes lineales de x/y (t es tiempo de línea de tiempo → convertir a local)
  const kf = c.keyframes || {};
  const local = `(t-${f3(start)})`;
  if (kf.x?.length) {
    const e = piecewiseExpr(kf.x, 0, local);
    xBase = `(main_w-overlay_w)/2+(${e})*${f3(S)}`;
  }
  if (kf.y?.length) {
    const e = piecewiseExpr(kf.y, 0, local);
    yBase = `(main_h-overlay_h)/2+(${e})*${f3(S)}`;
  }

  // transición slide: entra desde el borde durante d
  const tr = c.transition;
  if (tr && /^slide/.test(tr.type)) {
    const d = f3(Math.max(0.05, Math.min(tr.duration || 0.5, c.duration)));
    const p = `clip(${local}/${d},0,1)`;   // 0→1
    if (tr.type === 'slideleft') xBase = `(${xBase})+(1-${p})*main_w`;
    if (tr.type === 'slideright') xBase = `(${xBase})-(1-${p})*main_w`;
    if (tr.type === 'slideup') yBase = `(${yBase})+(1-${p})*main_h`;
    if (tr.type === 'slidedown') yBase = `(${yBase})-(1-${p})*main_h`;
  }
  return { xExpr: xBase, yExpr: yBase };
}

function atempoChain(speed) {
  if (!speed || speed === 1) return '';
  let s = speed, parts = [];
  while (s > 2.0) { parts.push('atempo=2.0'); s /= 2; }
  while (s < 0.5) { parts.push('atempo=0.5'); s /= 0.5; }
  parts.push(`atempo=${f3(s)}`);
  return ',' + parts.join(',');
}

function volumeExpr(c, track) {
  const base = (c.volume ?? 1) * (track.volume ?? 1);
  const fi = c.fadeIn || 0, fo = c.fadeOut || 0, D = c.duration;
  let env = f3(base);
  const kf = c.keyframes?.volume;
  if (kf?.length) env = `(${piecewiseExpr(kf, base, 't')})*${f3(track.volume ?? 1)}`;
  let expr = env;
  if (fi > 0.01) expr = `(${expr})*clip(t/${f3(fi)},0,1)`;
  if (fo > 0.01) expr = `(${expr})*clip((${f3(D)}-t)/${f3(fo)},0,1)`;
  return expr;
}

/** Ajuste de líneas manual para drawtext (que no envuelve solo). */
function wrapText(text, style, S) {
  const maxW = (style.maxWidth || 0) * S;
  if (!maxW) return text;
  const size = (style.fontSize || 72) * S;
  const avg = size * 0.55;
  const maxChars = Math.max(4, Math.floor(maxW / avg));
  const out = [];
  for (const raw of text.split('\n')) {
    let line = '';
    for (const w of raw.split(/\s+/)) {
      if ((line + ' ' + w).trim().length > maxChars && line) { out.push(line); line = w; }
      else line = (line ? line + ' ' : '') + w;
    }
    out.push(line);
  }
  return out.join('\n');
}

function dtEscapePath(p) {
  // dentro de comillas simples del filtergraph: escapar ' y \ y :
  return String(p).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:');
}

/** Ruta para filtros subtitles/ass: barras unix + escapar \ ' : (Windows-safe). */
function subEsc(p) {
  return String(p).replace(/\\/g, '/').replace(/'/g, "\\'").replace(/:/g, '\\:');
}

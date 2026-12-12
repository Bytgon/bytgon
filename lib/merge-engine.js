// lib/merge-engine.js — Bytgon Files Lab v54 «nivel dios»
// ============================================================================
// Motor de comparación y fusión de archivos SIN dependencias y SIN fs:
//   · diffLines(a, b)          → edit script línea a línea (patience diff)
//   · buildHunks(ops, ctx)     → hunks estilo unified para pintar en la UI
//   · threeWayMerge(base,o,t)  → merge 3 vías real (diff3) con conflictos
//   · unionMerge(cur, inc)     → merge 2 vías "no perder nada" (sin base)
//   · analyzeUpload({...})     → veredicto completo: nuevo | idéntico |
//                                seguro | seguro_superset | dudoso | dudoso_perdida
//   · pickBase(candidatos,…)   → localiza la versión BASE común en el historial
//
// Filosofía Bytgon: NADA se pierde. El merge automático solo se declara
// "seguro" cuando es matemáticamente limpio (3 vías sin solapes, o el
// entrante es un superset estricto del actual). Todo lo demás → "dudoso",
// con los conflictos localizados para que el humano o el agente decidan.
// ============================================================================

/* ------------------------------ básicos ------------------------------ */

export function splitLines(text) {
  // Normaliza CRLF→LF para comparar; el EOL original se restaura al unir.
  return String(text ?? '').replace(/\r\n/g, '\n').split('\n');
}
export function dominantEol(text) {
  const s = String(text ?? '');
  const crlf = (s.match(/\r\n/g) || []).length;
  const lf = (s.match(/(?<!\r)\n/g) || []).length;
  return crlf > lf ? '\r\n' : '\n';
}
export function joinLines(lines, eol = '\n') { return lines.join(eol); }

export function isProbablyTextBuffer(buf) {
  if (!buf || !buf.length) return true;
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
  return true;
}

function arrEq(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/* --------------------------- patience diff ---------------------------
   Devuelve ops: [{t:'eq'|'-'|'+', line, ai?, bi?}]
   'eq' → línea común (ai en A, bi en B) · '-' → solo en A · '+' → solo en B.
   Patience: ancla por líneas ÚNICAS comunes (LIS) y recurre entre anclas.
--------------------------------------------------------------------- */

const MAX_DIFF_LINES = 120000; // por lado; por encima, el llamador debe degradar

export function diffLines(aLines, bLines) {
  const ops = [];
  diffRange(aLines, 0, aLines.length, bLines, 0, bLines.length, ops);
  return ops;
}

function diffRange(a, aS, aE, b, bS, bE, ops) {
  // 1) recorta prefijo común
  while (aS < aE && bS < bE && a[aS] === b[bS]) { ops.push({ t: 'eq', line: a[aS], ai: aS, bi: bS }); aS++; bS++; }
  // 2) recorta sufijo común (se emite al final)
  let tail = 0;
  while (aS < aE - tail && bS < bE - tail && a[aE - 1 - tail] === b[bE - 1 - tail]) tail++;
  const aE2 = aE - tail, bE2 = bE - tail;

  if (aS === aE2 && bS === bE2) { /* nada en medio */ }
  else if (aS === aE2) { for (let j = bS; j < bE2; j++) ops.push({ t: '+', line: b[j], bi: j }); }
  else if (bS === bE2) { for (let i = aS; i < aE2; i++) ops.push({ t: '-', line: a[i], ai: i }); }
  else {
    // 3) anclas: líneas únicas en ambos lados
    const anchors = patienceAnchors(a, aS, aE2, b, bS, bE2);
    if (!anchors.length) {
      // sin anclas únicas → bloque reemplazado entero (con recorte ya hecho)
      for (let i = aS; i < aE2; i++) ops.push({ t: '-', line: a[i], ai: i });
      for (let j = bS; j < bE2; j++) ops.push({ t: '+', line: b[j], bi: j });
    } else {
      let pa = aS, pb = bS;
      for (const [ai, bi] of anchors) {
        diffRange(a, pa, ai, b, pb, bi, ops);
        ops.push({ t: 'eq', line: a[ai], ai, bi });
        pa = ai + 1; pb = bi + 1;
      }
      diffRange(a, pa, aE2, b, pb, bE2, ops);
    }
  }
  for (let k = 0; k < tail; k++) ops.push({ t: 'eq', line: a[aE2 + k], ai: aE2 + k, bi: bE2 + k });
}

function patienceAnchors(a, aS, aE, b, bS, bE) {
  const countA = new Map(), countB = new Map();
  for (let i = aS; i < aE; i++) { const l = a[i]; countA.set(l, (countA.get(l) || 0) + 1); }
  for (let j = bS; j < bE; j++) { const l = b[j]; countB.set(l, (countB.get(l) || 0) + 1); }
  const posA = new Map(), posB = new Map();
  for (let i = aS; i < aE; i++) if (countA.get(a[i]) === 1 && countB.get(a[i]) === 1) posA.set(a[i], i);
  for (let j = bS; j < bE; j++) if (posA.has(b[j])) posB.set(b[j], j);
  // pares (ai,bi) en orden de A; LIS sobre bi para quedarnos con la subsecuencia coherente
  const pairs = [];
  for (const [line, ai] of posA) { const bi = posB.get(line); if (bi != null) pairs.push([ai, bi]); }
  pairs.sort((x, y) => x[0] - y[0]);
  if (!pairs.length) return [];
  // LIS (n log n) sobre bi
  const tailsIdx = []; const prev = new Array(pairs.length).fill(-1);
  for (let k = 0; k < pairs.length; k++) {
    const v = pairs[k][1];
    let lo = 0, hi = tailsIdx.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; (pairs[tailsIdx[mid]][1] < v) ? lo = mid + 1 : hi = mid; }
    if (lo > 0) prev[k] = tailsIdx[lo - 1];
    tailsIdx[lo] = k;
  }
  const out = []; let k = tailsIdx.length ? tailsIdx[tailsIdx.length - 1] : -1;
  while (k >= 0) { out.push(pairs[k]); k = prev[k]; }
  out.reverse();
  return out;
}

/* ------------------------------- stats ------------------------------- */

export function diffStats(ops) {
  let added = 0, removed = 0, eq = 0;
  for (const o of ops) { if (o.t === '+') added++; else if (o.t === '-') removed++; else eq++; }
  return { added, removed, unchanged: eq };
}

/* ------------------------------- hunks -------------------------------
   Agrupa el edit script en hunks estilo unified con `ctx` líneas de
   contexto, capado a maxLines totales para no reventar la UI/el contexto. */
export function buildHunks(ops, { ctx = 3, maxLines = 4000 } = {}) {
  const hunks = []; let cur = null; let emitted = 0; let truncated = false;
  const flush = () => { if (cur && cur.lines.length) hunks.push(cur); cur = null; };
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (o.t === 'eq') {
      if (!cur) continue;
      // ¿hay cambios en las próximas ctx*2 líneas? si no, cerramos el hunk
      let nextChange = -1;
      for (let k = i; k < Math.min(ops.length, i + ctx * 2 + 1); k++) if (ops[k].t !== 'eq') { nextChange = k; break; }
      if (nextChange === -1) {
        for (let k = i; k < Math.min(ops.length, i + ctx); k++) { if (ops[k].t !== 'eq') break; cur.lines.push({ t: ' ', text: ops[k].line }); emitted++; }
        flush();
      } else { cur.lines.push({ t: ' ', text: o.line }); emitted++; }
    } else {
      if (!cur) {
        cur = { aStart: (o.ai ?? findPrevAi(ops, i)) + 1, bStart: (o.bi ?? findPrevBi(ops, i)) + 1, lines: [] };
        for (let k = Math.max(0, i - ctx); k < i; k++) if (ops[k].t === 'eq') { cur.lines.push({ t: ' ', text: ops[k].line }); emitted++; }
        if (cur.aStart < 1) cur.aStart = 1; if (cur.bStart < 1) cur.bStart = 1;
      }
      cur.lines.push({ t: o.t === '+' ? '+' : '-', text: o.line }); emitted++;
    }
    if (emitted > maxLines) { truncated = true; break; }
  }
  flush();
  return { hunks, truncated };
}
function findPrevAi(ops, i) { for (let k = i - 1; k >= 0; k--) if (ops[k].ai != null) return ops[k].ai; return -1; }
function findPrevBi(ops, i) { for (let k = i - 1; k >= 0; k--) if (ops[k].bi != null) return ops[k].bi; return -1; }

/* ----------------------------- diff3 real ----------------------------- */

function toHunkRanges(ops) {
  // ops = diff(BASE → SIDE). Devuelve [{aS,aE,bS,bE}] (semiabiertos, coords base/side)
  const hunks = []; let cur = null; let ai = 0, bi = 0;
  for (const o of ops) {
    if (o.t === 'eq') { if (cur) { hunks.push(cur); cur = null; } ai = o.ai + 1; bi = o.bi + 1; }
    else {
      if (!cur) cur = { aS: ai, aE: ai, bS: bi, bE: bi };
      if (o.t === '-') { cur.aE = o.ai + 1; ai = o.ai + 1; }
      else { cur.bE = o.bi + 1; bi = o.bi + 1; }
    }
  }
  if (cur) hunks.push(cur);
  return hunks;
}

function baseToSide(pos, hunks) {
  // pos (coords base, FUERA de cualquier hunk) → coord side equivalente.
  // Una inserción pura exactamente EN pos (aS===aE===pos) pertenece al
  // clúster que empieza en pos, así que NO cuenta como "anterior".
  let delta = 0;
  for (const h of hunks) {
    if (h.aE < pos || (h.aE === pos && h.aS < pos)) delta += (h.bE - h.bS) - (h.aE - h.aS);
    else if (h.aS >= pos) break;
  }
  return pos + delta;
}

/** Merge 3 vías. Devuelve { chunks, conflicts, clean, mergedLines } */
export function diff3(baseLines, oursLines, theirsLines) {
  const hO = toHunkRanges(diffLines(baseLines, oursLines));
  const hT = toHunkRanges(diffLines(baseLines, theirsLines));
  const chunks = []; const conflicts = [];
  let i = 0, j = 0, baseCur = 0;
  while (i < hO.length || j < hT.length) {
    const nO = i < hO.length ? hO[i].aS : Infinity;
    const nT = j < hT.length ? hT[j].aS : Infinity;
    let lo = Math.min(nO, nT);
    if (lo > baseCur) chunks.push({ type: 'ok', lines: baseLines.slice(baseCur, lo) });
    // clúster: hunks de ambos lados que tocan/solapan [lo, hi)
    let hi = lo, usedO = false, usedT = false, moved = true;
    while (moved) {
      moved = false;
      while (i < hO.length && hO[i].aS <= hi) { hi = Math.max(hi, hO[i].aE); usedO = true; i++; moved = true; }
      while (j < hT.length && hT[j].aS <= hi) { hi = Math.max(hi, hT[j].aE); usedT = true; j++; moved = true; }
    }
    const baseSlice = baseLines.slice(lo, hi);
    const oS = baseToSide(lo, hO), oE = oS + (hi - lo) + sideGrowth(hO, lo, hi);
    const tS = baseToSide(lo, hT), tE = tS + (hi - lo) + sideGrowth(hT, lo, hi);
    const oursSlice = oursLines.slice(oS, oE);
    const theirsSlice = theirsLines.slice(tS, tE);
    if (!usedT || arrEq(theirsSlice, baseSlice)) chunks.push({ type: 'ok', lines: oursSlice, from: 'ours' });
    else if (!usedO || arrEq(oursSlice, baseSlice)) chunks.push({ type: 'ok', lines: theirsSlice, from: 'theirs' });
    else if (arrEq(oursSlice, theirsSlice)) chunks.push({ type: 'ok', lines: oursSlice, from: 'both' });
    else {
      const c = { type: 'conflict', atBase: lo + 1, base: baseSlice, ours: oursSlice, theirs: theirsSlice };
      chunks.push(c); conflicts.push(c);
    }
    baseCur = hi;
  }
  if (baseCur < baseLines.length) chunks.push({ type: 'ok', lines: baseLines.slice(baseCur) });
  const mergedLines = [];
  for (const c of chunks) {
    if (c.type === 'ok') mergedLines.push(...c.lines);
    else {
      mergedLines.push('<<<<<<< ACTUAL (versión del destino)');
      mergedLines.push(...c.ours);
      mergedLines.push('||||||| BASE común');
      mergedLines.push(...c.base);
      mergedLines.push('=======');
      mergedLines.push(...c.theirs);
      mergedLines.push('>>>>>>> ENTRANTE (archivo subido)');
    }
  }
  return { chunks, conflicts, clean: conflicts.length === 0, mergedLines };
}
function sideGrowth(hunks, lo, hi) {
  let g = 0;
  for (const h of hunks) { if (h.aS >= lo && h.aE <= hi) g += (h.bE - h.bS) - (h.aE - h.aS); }
  return g;
}

/* --------------------------- merge 2 vías ----------------------------
   Sin base conocida: unión "no perder nada". Mantiene las líneas que solo
   están en el ACTUAL (avances del destino) y añade las del ENTRANTE.
   Zonas con '-' y '+' pegados = probable línea MODIFICADA → cuenta como
   zona dudosa (la unión duplicaría la línea vieja y la nueva). */
export function unionMerge(currentLines, incomingLines) {
  const ops = diffLines(currentLines, incomingLines);
  const merged = []; let zones = 0; let run = { del: 0, add: 0 };
  const closeRun = () => { if (run.del > 0 && run.add > 0) zones++; run = { del: 0, add: 0 }; };
  for (const o of ops) {
    if (o.t === 'eq') { closeRun(); merged.push(o.line); }
    else if (o.t === '-') { run.del++; merged.push(o.line); }   // conservar lo del destino
    else { run.add++; merged.push(o.line); }                     // sumar lo entrante
  }
  closeRun();
  return { mergedLines: merged, zones, ops };
}

/* --------------------------- similitud/base --------------------------- */

export function similarity(aText, bText) {
  const a = splitLines(aText), b = splitLines(bText);
  if (!a.length && !b.length) return 1;
  const ca = new Map();
  for (const l of a) ca.set(l, (ca.get(l) || 0) + 1);
  let common = 0;
  const cb = new Map();
  for (const l of b) cb.set(l, (cb.get(l) || 0) + 1);
  for (const [l, n] of ca) { const m = cb.get(l) || 0; common += Math.min(n, m); }
  return (2 * common) / (a.length + b.length);
}

/** candidatos: [{ id, text }] · devuelve { id, score } o null.
 *  La BASE buena es la versión de la que partió el archivo entrante:
 *  debe parecerse MUCHO tanto al entrante como al actual. */
export function pickBase(candidates, currentText, incomingText, minScore = 0.55) {
  let best = null;
  for (const c of candidates || []) {
    if (typeof c?.text !== 'string') continue;
    if (c.text === incomingText) return { id: c.id, score: 1, exact: 'incoming' }; // el entrante ES una versión histórica
    const s = Math.min(similarity(c.text, currentText), similarity(c.text, incomingText));
    if (!best || s > best.score) best = { id: c.id, score: s };
  }
  return best && best.score >= minScore ? best : null;
}

/* --------------------------- veredicto final --------------------------- */

/**
 * analyzeUpload({ currentText, incomingText, baseText?, wantHunks?, ctx? })
 * → {
 *     status: 'new'|'identical'|'modified'|'too_big',
 *     added, removed,
 *     hunks?, hunksTruncated?,
 *     merge: {
 *       mode: '3way'|'2way'|'none',
 *       classification: 'safe'|'safe_superset'|'dudoso'|'dudoso_perdida',
 *       mergedText?,            // solo si hay propuesta aplicable
 *       conflicts,              // nº de conflictos 3-vías
 *       conflictDetail?,        // primeros conflictos (para UI/agente)
 *       zones,                  // zonas modificadas detectadas en 2 vías
 *       reason                  // explicación humana
 *     }
 *   }
 */
export function analyzeUpload({ currentText, incomingText, baseText, wantHunks = true, ctx = 3, maxHunkLines = 4000 } = {}) {
  if (currentText == null) return { status: 'new', added: splitLines(incomingText).length, removed: 0, merge: { mode: 'none', classification: 'safe', conflicts: 0, zones: 0, reason: 'Archivo nuevo: no existe en el destino.' } };
  if (currentText === incomingText) return { status: 'identical', added: 0, removed: 0, merge: { mode: 'none', classification: 'safe', conflicts: 0, zones: 0, reason: 'Idéntico byte a byte al del destino.' } };

  const eol = dominantEol(currentText);
  const cur = splitLines(currentText);
  const inc = splitLines(incomingText);
  if (cur.length > MAX_DIFF_LINES || inc.length > MAX_DIFF_LINES) {
    return { status: 'too_big', added: null, removed: null, merge: { mode: 'none', classification: 'dudoso', conflicts: 0, zones: 0, reason: `Archivo enorme (${cur.length}/${inc.length} líneas): compara/fusiona con el agente o manualmente.` } };
  }

  const ops = diffLines(cur, inc);
  const { added, removed } = diffStats(ops);
  const out = { status: 'modified', added, removed };
  if (wantHunks) { const h = buildHunks(ops, { ctx, maxLines: maxHunkLines }); out.hunks = h.hunks; out.hunksTruncated = h.truncated; }

  // ---- 3 vías, si hay base ----
  if (typeof baseText === 'string' && baseText !== '') {
    const base = splitLines(baseText);
    if (base.length <= MAX_DIFF_LINES) {
      const m = diff3(base, cur, inc); // ours = ACTUAL del destino, theirs = ENTRANTE
      if (m.clean) {
        out.merge = {
          mode: '3way', classification: 'safe', conflicts: 0, zones: 0,
          mergedText: joinLines(m.mergedLines, eol),
          reason: 'Merge 3 vías LIMPIO: los cambios del destino y los del archivo entrante no se solapan; se conservan los dos.'
        };
        return out;
      }
      out.merge = {
        mode: '3way', classification: 'dudoso', conflicts: m.conflicts.length, zones: 0,
        mergedText: joinLines(m.mergedLines, eol), // con marcadores de conflicto
        conflictDetail: m.conflicts.slice(0, 6).map(c => ({ atBase: c.atBase, base: c.base.slice(0, 12), ours: c.ours.slice(0, 12), theirs: c.theirs.slice(0, 12) })),
        reason: `${m.conflicts.length} conflicto(s) 3 vías: las mismas líneas cambiaron en el destino y en el entrante. Revisa, o pide el merge al agente.`
      };
      return out;
    }
  }

  // ---- 2 vías (sin base fiable) ----
  const onlyAdds = removed === 0 && added > 0;
  const onlyDels = added === 0 && removed > 0;
  if (onlyAdds) {
    out.merge = {
      mode: '2way', classification: 'safe_superset', conflicts: 0, zones: 0,
      mergedText: incomingText,
      reason: 'El entrante CONTIENE todo lo del destino y solo añade líneas: subirlo no pierde nada.'
    };
    return out;
  }
  if (onlyDels) {
    out.merge = {
      mode: '2way', classification: 'dudoso_perdida', conflicts: 0, zones: 0,
      mergedText: currentText, // la unión segura es quedarse como está
      reason: `⚠ El entrante viene de una versión ANTIGUA: le faltan ${removed} línea(s) que el destino ya tiene (p. ej. avances de otro desarrollador). Sobrescribir PERDERÍA esas líneas.`
    };
    return out;
  }
  const u = unionMerge(cur, inc);
  out.merge = {
    mode: '2way', classification: 'dudoso', conflicts: 0, zones: u.zones,
    mergedText: joinLines(u.mergedLines, eol),
    reason: u.zones
      ? `Merge por unión (sin base): conserva TODO, pero hay ${u.zones} zona(s) donde una línea parece MODIFICADA (quedarían la versión vieja y la nueva juntas). Revísalas o pide el merge al agente.`
      : 'Merge por unión (sin base): cambios en zonas distintas; se conserva todo de ambos lados. Revisa antes de confirmar.'
  };
  return out;
}

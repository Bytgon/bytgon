// lib/ag-compact.js — 🐲 Bytgon · v204 «Motor 2» · COMPACTACIÓN que no rompe el hilo ni pierde los últimos detalles
// =====================================================================================================================
// Qué fallaba (v186–v202): al pasar de 480.000 caracteres el servidor recortaba resultados antiguos EN SITIO y colapsaba el
// tramo medio en un resumen propio. En los modelos con razonamiento firmado eso invalida todo el razonamiento posterior → 400
// «Invalid signature in thinking block»: llamadas fallidas y tandas que morían tras una sola llamada. Además el
// umbral (≈135.000 tokens) era ocho veces menor que la ventana real del modelo (1.000.000).
//
// Cómo se compacta ahora:
//   1. TARDE Y POCAS VECES: con la conversación en caché, releer 250.000 tokens cuesta céntimos por llamada;
//      se compacta por calidad (contextos gigantes degradan la atención) y por ventana, no por miedo al coste.
//   2. EN UN PUNTO SEGURO: nunca con una llamada a herramienta sin resultado; el corte cae justo al final de una
//      petición ya enviada, así los turnos que se conservan empiezan por la respuesta a esa petición.
//   3. LOS ÚLTIMOS TURNOS SE QUEDAN PALABRA POR PALABRA (con su razonamiento) y solo se resume lo anterior.
//   4. EL RESUMEN LO ESCRIBE Y LO FIRMA LA API (Claude: compactación a demanda) con NUESTRAS instrucciones: objetivo
//      vigente, instrucciones y correcciones del usuario (lo corregido sustituye a lo viejo, que queda marcado para no
//      reaplicarlo), decisiones con su motivo, hechos verificados con valores exactos, estado, pendientes, trampas.
//      En otros proveedores lo escribe un modelo barato con las mismas instrucciones (sin firmas que romper).
//   5. LO QUE DIJO EL USUARIO NO SE RESUME: tras compactar, una nota recoge SUS mensajes con sus palabras (el primero
//      íntegro, los últimos íntegros, los intermedios acotados) y el 📒 libro de la tarea.
//   6. NADA SE BORRA: el hilo completo sigue en disco; `conv_recall` devuelve cualquier detalle literal.
//   7. Compactar es AÑADIR una entrada al hilo («hasta seq N, vale este resumen»): lo ya enviado no se toca.
// Sin dependencias. Español.
// =====================================================================================================================
import { textOf } from './ag-session.js';

export const COMPACT_BUILD = 204;

export const INSTRUCTIONS = `You are writing the working summary that will REPLACE the older part of a conversation between a user and their AI agent (Bytgon). The agent will continue the same work with only your summary plus the most recent turns, so the summary must let it continue without redoing, re-asking or contradicting anything. Write it in the language the user writes in. Respond with the summary text only; do not call tools.

Use these sections, in this order, and leave a section out only if it is truly empty:

1. GOAL — What the user wants, as it stands NOW (after any corrections), in one to three sentences.
2. USER INSTRUCTIONS AND CORRECTIONS — Every instruction, preference, constraint and correction the user gave, in the order given, each with enough of the user's own words to be unambiguous. When a later message changed an earlier one, write the instruction that is in force and add "(replaces: <the old one>)" so the old one is never applied again. Do not soften or generalize: an instruction that applied to one case must not become a general rule.
3. DECISIONS — What was decided and why, including options that were considered and rejected, with the reason.
4. DONE — What has been completed and verified, as facts: files created or changed (exact paths), commands that worked (exact text), ids, URLs, versions, figures. Copy identifiers and values exactly as they appear; never reconstruct them from memory. Say how each important result was verified, or that it was not.
5. STATE NOW — Where the work stands at the end of the summarized part: what was in progress, the last thing attempted and its result.
6. PENDING — The remaining steps in order, and any question that is waiting for the user's answer.
7. PITFALLS — Errors met and how they were solved or avoided; things that looked true and turned out not to be.
8. LOADED CONTEXT — Names of tools loaded with tool_search and of manuals received; ids of shortened tool results (R<number>) that may be needed again.

Rules: facts over narrative; no invented details; if something is uncertain, say that it is uncertain; when two statements in the conversation conflict, the later one from the user wins and you say so; never include secrets (API keys, passwords, tokens) — write "[secret]" instead; no greeting, no closing remarks, do not address the user; keep it under about 2,500 words.`;

const AUTO_CONTINUE = /^(contin[uú]a\b|sigue\b|adelante\b|continue\b)/i;
const fmtDate = (ts) => { const d = new Date(ts || 0); if (isNaN(d) || !ts) return ''; return d.toISOString().slice(5, 16).replace('T', ' '); };

/** ¿Toca compactar? tokens = tamaño estimado de la PRÓXIMA petición. */
export function need({ tokens, window, at }) {
  if (!tokens) return '';
  if (tokens >= Math.floor(window * 0.86)) return 'urgente';
  if (tokens >= at) return 'normal';
  return '';
}

const sizeOf = (e) => (e.role === 'tool' ? String(e.content || '').length : e.role === 'assistant' ? String(e.text || '').length + JSON.stringify(e.tool_calls || []).length + 400 : e.role === 'user' ? textOf(e.content).length : e.role === 'note' ? String(e.text || '').length : e.role === 'compaction' ? String((e.block && e.block.content) || e.summary || '').length : 0);
/**
 * Elige el corte. Devuelve { cut_seq, kept_calls, older[], kept[] } o null si no hay un corte seguro o no merece la pena.
 *   · el corte es el `last_seq` de una petición YA enviada (los turnos conservados empiezan por su respuesta);
 *   · se conservan íntegras las últimas idas y vueltas que quepan en `tailTokens` (como mucho `keepCalls`, como poco una);
 *   · lo que se resume tiene que ser una parte apreciable del hilo (si casi todo es reciente, compactar no ahorra nada).
 */
export function plan(session, { keepCalls = 6, tailTokens = 50000, urgent = false } = {}) {
  const st = session.state; const sent = (st.sent || []).filter((s) => s.last_seq > (st.compact_cover_seq || 0));
  if (sent.length < 2) return null;
  const pend = session.pendingCalls(); if (pend.length) return null;
  const view = session.view();
  const firstSeq = (view.find((e) => e.role !== 'compaction') || {}).seq || 0;
  const total = view.reduce((n, e) => n + sizeOf(e), 0);
  let best = null;
  for (let keep = Math.min(urgent ? 2 : keepCalls, sent.length - 1); keep >= 1; keep--) {
    const cut = sent[sent.length - keep].last_seq;
    if (cut <= firstSeq) continue;
    /* tras el corte, lo primero que queda debe ser un turno del asistente (la respuesta a esa petición) */
    const after = view.find((e) => e.seq > cut && e.role !== 'compaction');
    if (!after || after.role !== 'assistant') continue;
    const older = view.filter((e) => e.seq <= cut); const kept = view.filter((e) => e.seq > cut);
    if (older.filter((e) => e.role !== 'compaction').length < 3) continue;
    const keptTokens = kept.reduce((n, e) => n + sizeOf(e), 0) / 3.3;
    best = { cut_seq: cut, kept_calls: keep, older, kept, older_share: total ? older.reduce((n, e) => n + sizeOf(e), 0) / total : 0 };
    if (keptTokens <= tailTokens || keep === 1) break;
  }
  if (!best) return null;
  if (!urgent && best.older_share < 0.3) return null;
  return best;
}

/** Texto plano del tramo que se resume (para el resumidor propio de proveedores sin compactación del servidor). */
export function renderForSummary(entries, { maxChars = 180000 } = {}) {
  const parts = [];
  for (const e of entries) {
    if (e.role === 'compaction') { parts.push('[RESUMEN ANTERIOR]\n' + String((e.block && e.block.content) || e.summary || '')); continue; }
    if (e.role === 'user') { parts.push(`[USUARIO ${fmtDate(e.ts)} · seq ${e.seq}]\n` + textOf(e.content)); continue; }
    if (e.role === 'assistant') { const calls = (e.tool_calls || []).map((t) => `${t.name}(${JSON.stringify(t.args || {}).slice(0, 400)})`).join('; '); parts.push(`[AGENTE · seq ${e.seq}]\n${String(e.text || '').slice(0, 6000)}${calls ? '\n→ herramientas: ' + calls : ''}`); continue; }
    if (e.role === 'tool') { parts.push(`[RESULTADO ${e.name} · seq ${e.seq}]\n` + String(e.content || '').slice(0, 2500)); continue; }
    if (e.role === 'note') { parts.push(`[NOTA DE BYTGON · seq ${e.seq}]\n` + String(e.text || '').slice(0, 1500)); continue; }
  }
  let txt = parts.join('\n\n');
  if (txt.length > maxChars) txt = txt.slice(0, Math.floor(maxChars * 0.25)) + '\n\n… [tramo central omitido por tamaño] …\n\n' + txt.slice(-Math.floor(maxChars * 0.7));
  return txt;
}

/** Resumen sin modelo (último recurso): registro literal de lo ocurrido, sin interpretar. */
export function deterministicSummary(entries) {
  const L = ['[Resumen automático SIN modelo: registro literal de lo ocurrido en la parte anterior de esta conversación]'];
  for (const e of entries) {
    if (e.role === 'compaction') { const t = String((e.block && e.block.content) || e.summary || ''); if (t) L.push('· resumen anterior: ' + t.slice(0, 3000)); }
    else if (e.role === 'user') { const t = textOf(e.content).replace(/\s+/g, ' ').trim(); if (t && !AUTO_CONTINUE.test(t)) L.push(`· usuario (${fmtDate(e.ts)}): «${t.slice(0, 700)}»`); }
    else if (e.role === 'assistant') { if (e.text) L.push('· agente: ' + String(e.text).replace(/\s+/g, ' ').slice(0, 260)); for (const tc of (e.tool_calls || [])) L.push(`  → ${tc.name} ${JSON.stringify(tc.args || {}).slice(0, 160)}`); }
    else if (e.role === 'tool') { let b = String(e.content || '').replace(/\s+/g, ' '); L.push(`    ⇒ ${e.name}: ${e.err ? 'ERROR ' : ''}${b.slice(0, 180)}`); }
  }
  let txt = L.join('\n'); if (txt.length > 24000) txt = txt.slice(0, 6000) + '\n… [registro intermedio omitido] …\n' + txt.slice(-16000);
  return txt;
}

/**
 * Nota que sigue a una compactación: lo que el usuario pidió con SUS palabras + estado que el resumen no conserva.
 * Se construye con TODO el hilo en disco (no solo con lo último resumido), para que sobreviva a varias compactaciones.
 */
export function afterNote(session, { cut_seq, ledger = '', budgetChars = 14000 } = {}) {
  const users = session.entries.filter((e) => e.role === 'user' && e.seq <= cut_seq).map((e) => ({ seq: e.seq, ts: e.ts, text: textOf(e.content).trim() })).filter((u) => u.text && !AUTO_CONTINUE.test(u.text.slice(0, 40)));
  const L = ['[Bytgon · contexto compactado] Los mensajes anteriores se han sustituido por el resumen de arriba para liberar contexto; los turnos más recientes siguen íntegros. No se ha perdido nada: conv_recall devuelve cualquier detalle literal (lo que escribió el usuario, un valor, un comando, un resultado).'];
  if (users.length) {
    L.push('Lo que el usuario ha pedido en la parte resumida, con sus palabras (lo más reciente al final; si un mensaje posterior corrige a uno anterior, vale el posterior):');
    const n = users.length; let room = budgetChars;
    const full = new Set([0, n - 1, n - 2, n - 3].filter((i) => i >= 0));
    const lines = users.map((u, i) => {
      const cap = full.has(i) ? 4000 : 500; const t = u.text.replace(/\s+/g, ' ');
      return `  ${i + 1}. [${fmtDate(u.ts)} · seq ${u.seq}] «${t.length > cap ? t.slice(0, cap) + '… (sigue: conv_recall seq ' + u.seq + ')' : t}»`;
    });
    /* si no cabe todo, se sacrifican los intermedios más antiguos, nunca el primero ni los tres últimos */
    let total = lines.reduce((a, l) => a + l.length, 0); let drop = 1; const out = lines.slice();
    while (total > room && drop < n - 3) { total -= out[drop].length; out[drop] = null; drop++; }
    const kept = out.filter(Boolean); if (kept.length < lines.length) kept.splice(1, 0, `  … [${lines.length - kept.length} mensajes intermedios omitidos aquí: conv_recall role:"user"]`);
    L.push(kept.join('\n'));
  }
  if (ledger && String(ledger).trim()) L.push(String(ledger).trim());
  const loaded = (session.state.loaded_tools || []); const manuals = (session.state.manuals || []);
  if (loaded.length) L.push('Herramientas que habías cargado con tool_search (vuelve a buscarlas cuando las necesites): ' + loaded.join(', ') + '.');
  if (manuals.length) L.push('Manuales que habías recibido (volverán a llegar al usar su familia): ' + manuals.join(', ') + '.');
  return L.join('\n');
}

/** Busca en el hilo completo (lo usa la herramienta conv_recall). */
export function recall(session, { q = '', seq = 0, role = 'any', limit = 8 } = {}) {
  const all = session.entries.filter((e) => e.role !== 'compaction' || e.kind !== 'epoch');
  const show = (e, max = 2400) => {
    if (e.role === 'user') return { seq: e.seq, role: 'user', when: fmtDate(e.ts), text: textOf(e.content).slice(0, max) };
    if (e.role === 'assistant') return { seq: e.seq, role: 'assistant', when: fmtDate(e.ts), text: String(e.text || '').slice(0, max), ...(e.tool_calls && e.tool_calls.length ? { tool_calls: e.tool_calls.map((t) => ({ name: t.name, args: JSON.stringify(t.args || {}).slice(0, 600) })) } : {}) };
    if (e.role === 'tool') return { seq: e.seq, role: 'tool', name: e.name, when: fmtDate(e.ts), text: String(e.content || '').slice(0, max) };
    if (e.role === 'note') return { seq: e.seq, role: 'note', text: String(e.text || '').slice(0, 800) };
    return { seq: e.seq, role: e.role, text: String((e.block && e.block.content) || e.summary || '').slice(0, max) };
  };
  if (seq) {
    const i = all.findIndex((e) => e.seq >= Number(seq)); if (i < 0) return { ok: true, entries: [], note: 'No hay entradas a partir de ese número.' };
    return { ok: true, entries: all.slice(Math.max(0, i - 2), i + 5).map((e) => show(e, e.seq === Number(seq) ? 12000 : 1800)), total_entries: all.length };
  }
  const words = String(q || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9_./:-]+/).filter((w) => w.length >= 3);
  if (!words.length) {
    const pool = all.filter((e) => role === 'any' || e.role === role);
    return { ok: true, entries: pool.slice(-Math.max(1, Math.min(30, limit))).map((e) => show(e, 1200)), total_entries: all.length, note: 'Sin texto de búsqueda: te enseño lo más reciente de ese tipo.' };
  }
  const hits = [];
  for (const e of all) {
    if (role !== 'any' && e.role !== role) continue;
    const body = (e.role === 'user' ? textOf(e.content) : e.role === 'assistant' ? String(e.text || '') + ' ' + JSON.stringify(e.tool_calls || []) : e.role === 'tool' ? String(e.name || '') + ' ' + String(e.content || '') : String(e.text || (e.block && e.block.content) || e.summary || ''));
    const low = body.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    let score = 0; let first = -1;
    for (const w of words) { const at = low.indexOf(w); if (at >= 0) { score += 1 + (e.role === 'user' ? 0.5 : 0); if (first < 0 || at < first) first = at; } }
    if (score < Math.min(words.length, 2)) continue;
    const from = Math.max(0, first - 300);
    hits.push({ score, seq: e.seq, role: e.role, name: e.name, when: fmtDate(e.ts), snippet: body.slice(from, from + 1400) });
  }
  hits.sort((a, b) => b.score - a.score || b.seq - a.seq);
  return { ok: true, q, hits: hits.slice(0, Math.max(1, Math.min(20, limit))).map(({ score, ...h }) => h), total_hits: hits.length, hint: 'Para leer una entrada entera y lo que la rodea: conv_recall {"seq": N}.' };
}

export default { COMPACT_BUILD, INSTRUCTIONS, need, plan, renderForSummary, deterministicSummary, afterNote, recall };

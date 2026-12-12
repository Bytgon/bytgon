// assets/memoria/util.js — Bytgon Memoria 2 (v205) · estado compartido y utilidades de la suite (fechas, resaltado, iconos, Markdown).
import { esc, icon, store } from '/assets/studio-kit/kit.js?v=2550';

export const BUILD = '206.0';
/** estado de la aplicación (lo rellenan app.js y las vistas) */
export const app = { build: BUILD, api: null, fetch: null, user: null, tz: 0, data: null, view: 'inicio', online: true, loadError: null, stale: false, oldServer: false,
  items: { type: '', state: 'active', kind: '', tag: '', pinned: false, q: '', sort: 'recent', tab: 'recuerdos' },
  search: { q: '', sources: [], res: null, busy: false },
  /* la vista del Cerebro: fuentes y filtros + cómo se ve (separación, tamaño de los nombres, movimiento) + modo (explorar | vivo) */
  red: Object.assign({ sources: null, roles: ['user', 'assistant'], exts: [], period: 0, nodes: 0, common: 'show', generic: false, mode: 'red', view: 'explorar', spread: 1, text: 1, labels: 'auto', motion: 'vivo', hulls: true, fondo: true }, store.get('mm2_red', {}) || {}),
  liveRun: false, pendingBrain: null,
  notes: { q: '', tag: '', path: '', preview: store.get('mm2_prev', false) },
  time: { day: '' }, health: null, diag: null };

export const KIND = {
  note: { l: 'Apunte', ic: 'sticky-note' }, preference: { l: 'Preferencia', ic: 'heart' }, instruction: { l: 'Instrucción', ic: 'signpost' }, decision: { l: 'Decisión', ic: 'milestone' },
  lesson: { l: 'Lección', ic: 'lightbulb' }, reference: { l: 'Referencia', ic: 'map-pin' }, person: { l: 'Persona', ic: 'user' }, fact: { l: 'Hecho', ic: 'diamond' }, recipe: { l: 'Receta', ic: 'list-checks' }, event: { l: 'Suceso', ic: 'flag' }, project: { l: 'Proyecto', ic: 'folder' },
};
export const TYPE = { episodic: { l: 'Recuerdo', ic: 'bookmark', cls: '' }, fact: { l: 'Hecho', ic: 'diamond', cls: 'fact' }, skill: { l: 'Receta', ic: 'list-checks', cls: 'skill' }, diary: { l: 'Diario', ic: 'book-text', cls: 'note' } };
export const SOURCE = {
  chat: { l: 'Mensajes', ic: 'message-square', d: 'Lo que tú escribes y lo que responde el agente' }, note: { l: 'Notas', ic: 'notebook-pen', d: 'Tu cuaderno de notas enlazadas' }, mem: { l: 'Recuerdos', ic: 'brain', d: 'Lo que el agente ha guardado' },
  doc: { l: 'Documentos', ic: 'file-text', d: 'Archivos .md y .txt del proyecto' }, code: { l: 'Código', ic: 'file-code', d: 'Programación interna: funciones, variables, estilos' }, tool: { l: 'Herramientas', ic: 'wrench', d: 'Lo que el agente ejecutó por dentro' },
};
export const SRC_KEY = { chat: 'chat', note: 'notes', mem: 'memory', doc: 'docs', code: 'code', tool: 'tools' };
export const BLOCK = { identity: { ic: 'fingerprint', hint: 'Cómo se llama, para qué está y cómo habla tu agente.', ph: 'Te llamas…  ·  Tu tono es…' }, user: { ic: 'user', hint: 'Lo que debe saber siempre de ti: nombre, idioma, negocio, gustos.', ph: 'Se llama…  ·  Prefiere…' }, instructions: { ic: 'signpost', hint: 'Lo que debe hacer (o no hacer) siempre, en cualquier conversación.', ph: 'Siempre…  ·  Nunca…' }, context: { ic: 'clock', hint: 'Lo que está vigente ahora mismo. Cada línea lleva su fecha.', ph: 'Hasta el día 19…' } };

/* ───── fechas ───── */
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const pad = (n) => String(n).padStart(2, '0');
export const toMs = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);
export function fdate(v, { time = false, year = 'auto' } = {}) { const t = toMs(v); if (!t) return ''; const d = new Date(t); const y = year === true || (year === 'auto' && d.getFullYear() !== new Date().getFullYear()) ? ' ' + d.getFullYear() : ''; return d.getDate() + ' ' + MES[d.getMonth()] + y + (time ? ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : ''); }
export function ago(v, now = Date.now()) { const t = toMs(v); if (!t) return ''; const s = (now - t) / 1000; if (s < 60) return 'ahora'; if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min'; if (s < 86400 * 1.5) return 'hace ' + Math.round(s / 3600) + ' h'; const d = Math.round(s / 86400); if (d < 60) return 'hace ' + d + ' días'; const m = Math.round(d / 30.4); return m < 24 ? 'hace ' + m + ' meses' : 'hace ' + Math.round(d / 365) + ' años'; }
export const dayKey = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
export const nfmt = (n) => (n == null ? '—' : Number(n).toLocaleString('es-ES'));
export const bytes = (n) => { n = Number(n) || 0; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',') + ' KB'; if (n < 1073741824) return (n / 1048576).toFixed(1).replace('.', ',') + ' MB'; return (n / 1073741824).toFixed(1).replace('.', ',') + ' GB'; };

/* ───── texto ───── */
/** fragmento con las coincidencias marcadas: marks = [[ini, fin]…] sobre el texto */
export function hl(text, marks) { const t = String(text || ''); if (!marks || !marks.length) return esc(t); let out = '', at = 0; for (const [a, b] of marks) { if (a < at || b > t.length) continue; out += esc(t.slice(at, a)) + '<mark>' + esc(t.slice(a, b)) + '</mark>'; at = b; } return out + esc(t.slice(at)); }
/** resalta palabras sueltas (sin acentos ni mayúsculas) dentro de un texto ya largo */
export function hlWords(text, words) { const t = String(text || ''); const ws = (words || []).map((w) => String(w).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')).filter((w) => w.length >= 3); if (!ws.length) return esc(t); const low = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); if (low.length !== t.length) return esc(t); const marks = []; for (const w of ws) { let i = 0; while ((i = low.indexOf(w, i)) >= 0 && marks.length < 200) { marks.push([i, i + w.length]); i += w.length; } } marks.sort((a, b) => a[0] - b[0]); const m2 = []; for (const m of marks) { const last = m2[m2.length - 1]; if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]); else m2.push(m); } return hl(t, m2); }
export const short = (s, n = 140) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
export const tag = (text, cls = '', ic = '') => `<span class="mm-tag ${cls}">${ic ? icon(ic) : ''}${esc(text)}</span>`;
export const who = (by) => (!by || by === 'agent' ? 'el agente' : by === 'auto' ? 'captado solo' : by === 'import' ? 'importado' : 'tú');
export const provLabel = (p) => (p === 'user' ? 'lo dijiste tú' : p === 'external' ? 'leído fuera' : p === 'agent' ? 'deducido por el agente' : '');

/* ───── Markdown mínimo y seguro (vista previa de notas y recuerdos) ───── */
export function md(src, { resolve = null } = {}) {
  const lines = String(src || '').replace(/\r/g, '').split('\n'); const out = []; let i = 0; let list = null; const close = () => { if (list) { out.push('</' + list + '>'); list = null; } };
  const inline = (s) => { let h = esc(s);
    h = h.replace(/`([^`]+)`/g, (m, c) => '<code>' + c + '</code>');
    h = h.replace(/\[\[([^\[\]|#]+)(?:#[^\[\]|]+)?(?:\|([^\[\]]+))?\]\]/g, (m, t, a) => { const ok = resolve ? resolve(t.trim()) : true; return `<a class="wl${ok ? '' : ' miss'}" data-wl="${t.trim()}">${a || t}</a>`; });
    h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/~~([^~]+)~~/g, '<s>$1</s>');
    h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    h = h.replace(/(^|[\s(>])#([\p{L}][\p{L}\p{N}_/-]{1,48})/gu, '$1<span class="tg" data-tag="$2">#$2</span>');
    return h; };
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { close(); const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>'); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l); if (h) { close(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    const t = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(l); if (t) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li class="task"><input type="checkbox" disabled ${t[1] !== ' ' ? 'checked' : ''}>${inline(t[2])}</li>`); i++; continue; }
    const u = /^\s*[-*•]\s+(.*)$/.exec(l); if (u) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push('<li>' + inline(u[1]) + '</li>'); i++; continue; }
    const o = /^\s*\d+[.)]\s+(.*)$/.exec(l); if (o) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push('<li>' + inline(o[1]) + '</li>'); i++; continue; }
    const q = /^>\s?(.*)$/.exec(l); if (q) { close(); out.push('<blockquote>' + inline(q[1]) + '</blockquote>'); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { close(); out.push('<hr>'); i++; continue; }
    if (!l.trim()) { close(); i++; continue; }
    close(); const buf = [l]; i++; while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>\s?|\s*[-*•]\s|\s*\d+[.)]\s)/.test(lines[i])) buf.push(lines[i++]); out.push('<p>' + buf.map(inline).join('<br>') + '</p>');
  }
  close(); return out.join('\n');
}
export const saveRed = () => store.set('mm2_red', app.red);
/* v206 · la página es nueva pero el servidor en marcha aún es el de antes (actualizado sin reiniciar) */
export const RESTART = 'Bytgon se ha actualizado y falta reiniciarlo: esto se activa al reiniciar el servicio una vez.';
export const older = (b) => { const x = parseFloat(b), y = parseFloat(BUILD); return !!b && isFinite(x) && x < y; };

/* assets/bytgon-activity.js — v184 «REGISTRO DE ACTIVIDAD NIVEL DIOS» · todo lo que ve y hace el agente, una sola vez
 * ============================================================================================================
 * Sustituye al bloque `window.LA` que vivía dentro de admin.html (v31.4 → v183). Misma API pública (el chat, el canal en
 * vivo y la burbuja de progreso la usan tal cual) + un modelo de datos real detrás del DOM:
 *
 *   TURNO (una pregunta tuya)                      → cabecera: nº · pregunta · estado · duración · hora
 *     · Qué ve el agente                            → proveedor, modelo, mensajes enviados, contexto (modo/tokens),
 *                                                     herramientas disponibles, adjuntos, memoria evocada, misiones,
 *                                                     recetas, libro de la tarea (textos literales, plegados)
 *     · Llamada N al modelo                         → modelo · duración · tokens entrada → salida · coste
 *         · Bytgon escribe (texto literal)          → lo que respondió el modelo en esa llamada
 *         · herramienta (args literales → resultado literal, duración, estado)
 *         · avisos (memoria, contexto compactado, reintentos…) con detalle literal si lo hay
 *     · Respuesta final (literal) + resumen: llamadas · herramientas · tokens · coste · duración · por qué terminó
 *
 *   NUNCA DUPLICA: cada turno tiene un id de trabajo del servidor (uid); cada herramienta su toolCallId; cada llamada
 *   su número; cada evento de uso su id. Si el mismo evento llega dos veces (stream directo + canal en vivo, repetición
 *   del búfer al reconectar, reconstrucción desde el historial) se funde en la entrada existente.
 *
 *   PERSISTE un modelo JSON (v2) compacto, no el HTML: `snapshot()` → { v:2, model, count, turnsCount, ts, live }.
 *   Los snapshots antiguos ({ html }) se siguen cargando. `rebuildFromMessages(aiHistory)` reconstruye desde el hilo.
 *
 * API: beginTurn(q, {uid,device,deviceName,remote,ts,id}) · setTurnUid(uid) · context(info) · phase(p) · usage(ev)
 *      · assistant(text|{text,toolCalls,ms}) · toolStart(c) · toolEnd(e) · notice(text|{text,detail}) · error(text)
 *      · endTurn(ok, done) · open/close/toggle · clearAll · download(fmt) · snapshot/loadFromJSON/rebuildFromMessages
 *      · restoreConversation(data, messages) · getCurrentLabel/getStepProgress/getCurrentTurnId/getCurrentToolCount
 *      · getCurrentTurnNode/getCurrentTurnUid/hasTurn(uid) · lastTurnEvents · onUpdate · wire · scrollToTurn(id)
 * Lo carga admin.html ANTES de su script principal (?v=184). Estilos: zona `v184-activity` de admin.html. */
(function () {
  'use strict';
  var LS_KEY = 'bytgon_la_log_v1';
  var SHOW_TEXT = 1400, SHOW_JSON = 2600, STORE_TEXT = 24000, STORE_JSON = 12000, LIVE_JSON = 200000;
  var $ = function (id) { return document.getElementById(id); };
  var E = function () { return window.BytgonEmoji || null; };
  function ic(name, cls) { var e = E(); return (e && e.svg) ? e.svg(name, cls || '') : ''; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function html(h) { var e = E(); return (e && e.html) ? e.html(h) : h; }
  function el(h) { var t = document.createElement('template'); t.innerHTML = html(String(h).trim()); return t.content.firstChild; }
  function setText(node, s) { if (!node) return; var e = E(); if (e && e.setText) e.setText(node, s); else node.textContent = s; }
  function clock(ts) { try { return new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch (e) { return ''; } }
  function clockMs(ts) { try { var d = new Date(ts || Date.now()); return clock(ts) + '.' + String(d.getMilliseconds()).padStart(3, '0'); } catch (e) { return ''; } }
  function dateTime(ts) { try { return new Date(ts || Date.now()).toLocaleString([], { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch (e) { return ''; } }
  function num(n) { return String(n).replace('.', ','); }
  function fmtMs(ms) { ms = Math.max(0, Number(ms) || 0); if (ms < 1000) return Math.round(ms) + ' ms'; if (ms < 60000) return num((ms / 1000).toFixed(ms < 10000 ? 1 : 0)) + ' s'; var m = Math.floor(ms / 60000), s = Math.round((ms % 60000) / 1000); return m + ' min' + (s ? ' ' + s + ' s' : ''); }
  function fmtTok(t) { t = Number(t) || 0; return t >= 1000 ? num((t / 1000).toFixed(t >= 10000 ? 0 : 1)) + 'k' : String(t); }
  function fmtCost(c) { c = Number(c) || 0; if (!c) return ''; return num(c < 0.01 ? c.toFixed(4) : c.toFixed(3)) + ' $'; }
  function rel(turn, ts) { if (!turn || !turn.ts || !ts) return ''; var d = (ts - turn.ts) / 1000; return '+' + num(d < 10 ? d.toFixed(1) : Math.round(d)) + ' s'; }
  var LEAD = /^\s*(?:\p{Extended_Pictographic}|[\u{1F000}-\u{1FAFF}]|[\u2190-\u21FF\u2300-\u23FF\u25A0-\u27BF\u2B00-\u2BFF])\uFE0F?\s*/u;
  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) : s; }
  function pretty(v) { if (v == null) return ''; if (typeof v === 'string') return v; try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); } }
  function sizeOf(v) { try { return typeof v === 'string' ? v.length : JSON.stringify(v).length; } catch (e) { return 0; } }
  /* resultados con base64 / data_url: nunca al DOM entero (miles de caracteres sin sentido); se resumen */
  function scrub(v, depth) {
    depth = depth || 0; if (depth > 6) return v;
    if (typeof v === 'string') { if (v.length > 400 && /^data:[a-z]+\/[a-z0-9.+-]+;base64,/i.test(v)) return '[data URL · ' + Math.round(v.length / 1024) + ' KB]'; if (v.length > 4000 && /^[A-Za-z0-9+/=\s]+$/.test(v)) return '[base64 · ' + Math.round(v.length / 1024) + ' KB]'; return v; }
    if (Array.isArray(v)) return v.map(function (x) { return scrub(x, depth + 1); });
    if (v && typeof v === 'object') { var o = {}; for (var k in v) { if (!Object.prototype.hasOwnProperty.call(v, k)) continue; var x = v[k]; if ((k === 'base64' || k === 'data_url' || k === 'dataUrl') && typeof x === 'string' && x.length > 200) o[k] = '[' + k + ' · ' + Math.round(x.length / 1024) + ' KB]'; else o[k] = scrub(x, depth + 1); } return o; }
    return v;
  }
  /* ---------- vocabulario de herramientas (icono + verbo) ---------- */
  function toolAction(name) {
    var n = (name || '').toLowerCase();
    if (n.indexOf('edit_image') >= 0) return { i: 'image', v: 'editando imagen' };
    if (n.indexOf('generate_image') >= 0 || n.indexOf('img_') === 0 || n.indexOf('photo') >= 0) return { i: 'image', v: 'generando imagen' };
    if (n.indexOf('video') >= 0 || n.indexOf('ffmpeg') >= 0 || n.indexOf('ffprobe') >= 0) return { i: 'clapperboard', v: 'creando vídeo' };
    if (n.indexOf('music') >= 0) return { i: 'music', v: 'creando música' };
    if (n.indexOf('studio3d') >= 0) return { i: 'box', v: 'trabajando en 3D' };
    if (n.indexOf('shell') >= 0 || n.indexOf('exec') >= 0 || n.indexOf('bash') >= 0 || n.indexOf('sys_run') >= 0) return { i: 'square-terminal', v: 'ejecutando comando' };
    if (n.indexOf('browser') >= 0) return { i: 'globe', v: 'navegando' };
    if (n.indexOf('http') >= 0 || n.indexOf('fetch') >= 0 || n.indexOf('url_to') >= 0 || n.indexOf('download') >= 0) return { i: 'globe', v: 'consultando web' };
    if (n.indexOf('search') >= 0 || n.indexOf('google') >= 0 || n.indexOf('research') >= 0) return { i: 'search', v: 'buscando' };
    if (n.indexOf('list_dir') >= 0 || n.indexOf('repo_map') >= 0 || n.indexOf('tree') >= 0 || n.indexOf('list_') === 0 || n.indexOf('files_browse') >= 0) return { i: 'folder-search', v: 'explorando archivos' };
    if (n.indexOf('read') >= 0 || n.indexOf('view') >= 0 || n.indexOf('vision') >= 0) return { i: 'file-text', v: 'leyendo' };
    if (n.indexOf('write') >= 0 || n.indexOf('save') >= 0 || n.indexOf('replace') >= 0 || n.indexOf('patch') >= 0 || n.indexOf('commit') >= 0 || n.indexOf('edit_file') >= 0 || n.indexOf('append') >= 0 || n.indexOf('merge') >= 0) return { i: 'file-pen', v: 'escribiendo' };
    if (n.indexOf('delete') >= 0 || n === 'rm' || n.indexOf('forget') >= 0) return { i: 'trash-2', v: 'borrando' };
    if (n.indexOf('memory') >= 0 || n.indexOf('remember') >= 0 || n.indexOf('recall') >= 0 || n.indexOf('brain') >= 0) return { i: 'book-open', v: 'recordando' };
    if (n.indexOf('skill') >= 0 || n.indexOf('learn') >= 0) return { i: 'puzzle', v: 'usando una receta' };
    if (n.indexOf('drive') >= 0 || n.indexOf('upload') >= 0) return { i: 'cloud-upload', v: 'subiendo' };
    if (n.indexOf('manus') >= 0 || n.indexOf('agent') >= 0 || n.indexOf('delegate') >= 0 || n.indexOf('council') >= 0) return { i: 'bot', v: 'delegando' };
    if (n.indexOf('env') >= 0 || n.indexOf('secret') >= 0 || n.indexOf('key') >= 0) return { i: 'key-round', v: 'gestionando claves' };
    if (n.indexOf('schedule') >= 0 || n.indexOf('cron') >= 0) return { i: 'calendar-clock', v: 'programando' };
    if (n.indexOf('mission') >= 0 || n.indexOf('planner') >= 0) return { i: 'route', v: 'planificando' };
    if (n.indexOf('mcp') >= 0 || n.indexOf('connection') >= 0) return { i: 'plug', v: 'usando un conector' };
    if (n.indexOf('pc_') === 0 || n.indexOf('sys_') === 0) return { i: 'monitor', v: 'actuando en tu PC' };
    if (n.indexOf('telegram') >= 0 || n.indexOf('notify') >= 0) return { i: 'send', v: 'avisando' };
    if (n.indexOf('deploy') >= 0 || n.indexOf('workflow') >= 0) return { i: 'rocket', v: 'desplegando' };
    if (n.indexOf('game') >= 0) return { i: 'gamepad-2', v: 'jugando' };
    if (n.indexOf('avatar') >= 0) return { i: 'sparkles', v: 'con el dragón' };
    if (n === 'notice') return { i: 'info', v: 'aviso' };
    if (n === 'provider_error') return { i: 'circle-alert', v: 'error del proveedor' };
    return { i: 'wrench', v: 'trabajando' };
  }
  function argsSummary(args) {
    if (!args || typeof args !== 'object') return '';
    var keys = Object.keys(args); if (!keys.length) return '';
    var k = keys[0], v = args[k];
    if (typeof v === 'object') { try { v = JSON.stringify(v); } catch (e) { v = '[objeto]'; } }
    v = String(v == null ? '' : v).replace(/\s+/g, ' '); if (v.length > 90) v = v.slice(0, 87) + '…';
    return k + ': ' + v + (keys.length > 1 ? ' +' + (keys.length - 1) : '');
  }
  function resultSummary(name, r) {
    if (r == null) return 'sin resultado';
    if (typeof r !== 'object') return String(r).replace(/\s+/g, ' ').slice(0, 120);
    if (r.error) return 'Error: ' + String(r.error).slice(0, 140);
    if (r.interrupted) return 'interrumpida' + (r.reason ? ' (' + r.reason + ')' : '');
    if (r.truncated && (r.preview || r.preview_head)) return 'resultado largo, recortado para el modelo (' + fmtTok(r.total_chars || 0) + ' car.)';
    if (name === 'web_search' && Array.isArray(r.results)) return r.results.length + ' resultados';
    if (name === 'shell_exec' || name === 'sys_run') { var code = r.exit_code != null ? r.exit_code : (r.code != null ? r.code : '?'); var out = String(r.stdout || '').split('\n')[0].slice(0, 90); return 'salida ' + code + (out ? ' · ' + out : ''); }
    if (name === 'read_file' || name === 'write_file') return r.path ? (r.path + (r.size ? ' (' + r.size + ')' : '')) : (r.ok ? 'ok' : '…');
    if (name === 'list_dir' && Array.isArray(r.entries)) return r.entries.length + ' entradas';
    if (name === 'http_request') return (r.status || '?') + ' ' + (r.statusText || '');
    if (name === 'generate_image' || name === 'edit_image') return r.ok ? 'imagen generada' : 'fallo';
    if (r.ok === true) return 'ok'; if (r.ok === false) return 'fallo';
    try { var s = JSON.stringify(r); return s.length > 120 ? s.slice(0, 117) + '…' : s; } catch (e) { return '[objeto]'; }
  }
  function stopLabel(d) {
    if (!d) return '';
    if (d.stopped) return 'pausado por ti';
    var r = d.stopped_reason || '';
    if (r === 'iteration_limit' || d.truncated) return 'límite de pasos del turno';
    if (r === 'time_limit') return 'límite de tiempo del servidor';
    if (r === 'pc_tools') return 'pasa el control a tu PC';
    if (r === 'provider_error') return 'error del proveedor';
    if (d.ok === false) return 'con error';
    return 'respuesta completa';
  }

  /* ====================== modelo ====================== */
  var turns = [], byUid = {}, byId = {}, cur = null, count = 0, turnsCount = 0, listeners = [], curLabel = 'pensando…';
  var seenUsage = {};
  function newTurn(q, o) {
    o = o || {};
    turnsCount++;
    var t = { id: (o.id != null && o.id !== '') ? String(o.id) : String(turnsCount), n: turnsCount, uid: o.uid || null, q: String(q || ''), ts: o.ts || Date.now(), device: o.device || null, deviceName: o.deviceName || '', remote: !!o.remote, status: 'live', endedAt: 0, finalText: '', stop: '', ctx: null, calls: [], items: [], tools: {}, usage: { in: 0, out: 0, cost: 0, est: false, calls: 0 }, stepMax: 2 };
    turns.push(t); byId[t.id] = t; if (t.uid) byUid[t.uid] = t;
    return t;
  }
  function currentCall(t) { if (!t || !t.calls.length) return null; if (t.activeN) for (var i = 0; i < t.calls.length; i++) if (t.calls[i].n === t.activeN) return t.calls[i]; return t.calls[t.calls.length - 1]; }
  function openCall(t, n, info) {
    var c = null; for (var i = 0; i < t.calls.length; i++) if (t.calls[i].n === n) c = t.calls[i];
    if (!c) { c = { n: n, ts: (info && info.ts) || Date.now(), provider: (info && info.provider) || '', model: (info && info.model) || '', text: '', toolCalls: [], usage: null, extra: [], ms: 0 }; t.calls.push(c); t.items.push({ t: 'call', k: 'call:' + n, call: c, ts: c.ts }); renderItem(t, t.items[t.items.length - 1]); }
    else if (info && info.model && !c.model) c.model = info.model;
    t.activeN = n; return c;
  }
  function pushItem(t, it) { t.items.push(it); renderItem(t, it); count++; bumpCounters(); }

  /* ====================== DOM ====================== */
  function body() { return $('laBody'); }
  function ensureBody() { var b = body(); if (!b) return null; var e = b.querySelector('.la-empty'); if (e) e.remove(); return b; }
  function nearBottom(b) { return (b.scrollHeight - b.scrollTop - b.clientHeight) < 140; }
  function scrollBottom(force) { var b = body(); if (!b) return; if (force || b.__stick !== false) b.scrollTop = b.scrollHeight; }
  function turnNode(t) { var b = body(); return b ? b.querySelector('.la-turn[data-turn="' + CSS.escape(t.id) + '"]') : null; }
  function tl(t) { var n = turnNode(t); return n ? n.querySelector(':scope > .la-tl') : null; }
  function callNode(t, c) { var n = turnNode(t); return n ? n.querySelector('.la-call[data-call="' + c.n + '"] > .la-call-body') : null; }
  function host(t, it) { /* dónde cuelga un ítem: dentro de su llamada o en la línea del turno (las llamadas mismas, en la línea) */
    if (it.t !== 'call' && it.call) { var cn = callNode(t, it.call); if (cn) return cn; }
    return tl(t);
  }
  function statusChip(t) {
    var dur = t.dur ? fmtMs(t.dur) : (t.endedAt ? fmtMs(t.endedAt - t.ts) : '');
    if (t.status === 'live') return '<span class="la-chip is-live"><i class="la-dotp"></i>en vivo</span>';
    if (t.status === 'error') return '<span class="la-chip is-err">' + ic('circle-alert') + 'error' + (dur ? ' · ' + dur : '') + '</span>';
    if (t.status === 'stopped') return '<span class="la-chip is-stop">' + ic('circle-pause') + 'pausado' + (dur ? ' · ' + dur : '') + '</span>';
    return '<span class="la-chip is-ok">' + ic('check') + 'listo' + (dur ? ' · ' + dur : '') + '</span>';
  }
  function renderTurn(t) {
    var b = ensureBody(); if (!b) return null;
    var who = t.remote ? '<span class="la-th-dev" title="Turno lanzado desde otro dispositivo">' + ic('smartphone') + esc(t.deviceName || 'otro dispositivo') + '</span>' : '';
    var node = el('<section class="la-turn is-' + t.status + '" data-turn="' + esc(t.id) + '"' + (t.uid ? ' data-uid="' + esc(t.uid) + '"' : '') + '>' +
      '<header class="la-turn-hdr" role="button" tabindex="0" aria-expanded="true"><span class="la-th-n">' + t.n + '</span><span class="la-th-q" title="' + esc(cut(t.q, 600)) + '">' + esc(cut(t.q, 180) || ('Turno ' + t.n)) + '</span>' +
      '<span class="la-th-meta"><span class="la-th-chips">' + statusChip(t) + '</span>' + who + '<span class="la-th-time" title="' + esc(dateTime(t.ts)) + '">' + esc(clock(t.ts)) + '</span></span><span class="la-th-chev">' + ic('chevron-down') + '</span></header>' +
      '<div class="la-tl"></div></section>');
    var stick = nearBottom(b); b.appendChild(node); if (stick) scrollBottom(true);
    node.querySelector('header').addEventListener('click', function (e) { if (e.target.closest('button,a')) return; node.classList.toggle('collapsed'); node.querySelector('header').setAttribute('aria-expanded', node.classList.contains('collapsed') ? 'false' : 'true'); });
    node.querySelector('header').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); node.querySelector('header').click(); } });
    return node;
  }
  function refreshTurnHeader(t) { var n = turnNode(t); if (!n) return; n.className = 'la-turn is-' + t.status + (n.classList.contains('collapsed') ? ' collapsed' : ''); var ch = n.querySelector('.la-th-chips'); if (ch) ch.innerHTML = html(statusChip(t)); }
  function thinkingRow(t, on) {
    var line = tl(t); if (!line) return;
    var th = line.querySelector(':scope > [data-role="thinking"]');
    if (!on) { if (th) th.remove(); return; }
    if (!th) { th = el('<div class="la-thinking" data-role="thinking"><span class="la-spin"></span><span data-role="thinking-label">' + esc(window.BytgonI18n ? window.BytgonI18n.t('pensando…') : 'pensando…') + '</span></div>'); line.appendChild(th); }   /* v255 */
    else line.appendChild(th); /* siempre al final */
  }
  function setThinking(t, label) { var n = turnNode(t); var l = n && n.querySelector('[data-role="thinking-label"]'); if (l) { l._delta = ''; setText(l, window.BytgonI18n ? window.BytgonI18n.t(label) : label); } curLabel = label; }   /* v255 */
  function kv(label, value, extra) { return '<div class="la-kv"><b>' + esc(label) + '</b>' + (extra ? '<span class="la-kv-x">' + extra + '</span>' : '') + value + '</div>'; }
  function litBlock(text, kind, max, key) {
    var s = String(text == null ? '' : text), long = s.length > max;
    var shown = long ? s.slice(0, max) : s;
    var inner = kind === 'json' ? '<pre class="la-lit la-json">' + esc(shown) + (long ? '\n…' : '') + '</pre>' : '<div class="la-lit la-txt">' + esc(shown) + (long ? ' …' : '') + '</div>';
    var tools = '<div class="la-lit-tools">' + (long ? '<button type="button" class="la-mini" data-act="more" data-key="' + esc(key) + '">' + ic('chevrons-down') + 'ver completo · ' + fmtTok(s.length) + ' car.</button>' : '') + '<button type="button" class="la-mini" data-act="copy" data-key="' + esc(key) + '" title="Copiar">' + ic('copy') + 'copiar</button></div>';
    return '<div class="la-litwrap" data-lit="' + esc(key) + '">' + inner + tools + '</div>';
  }
  var LIT = {}; /* key → texto completo (vive en memoria para «ver completo» y «copiar») */
  function renderItem(t, it) {
    var h = host(t, it); if (!h) return;
    var th = h.querySelector(':scope > [data-role="thinking"]');
    var node = itemNode(t, it); if (!node) return;
    var b = body(), stick = b ? nearBottom(b) : false;
    var old = h.querySelector(':scope > [data-k="' + CSS.escape(it.k) + '"]');
    if (old && it.t === 'call') { var ob = old.querySelector(':scope > .la-call-body'), nb = node.querySelector(':scope > .la-call-body'); if (ob && nb) nb.replaceWith(ob); if (old.classList.contains('collapsed')) node.classList.add('collapsed'); }
    if (old) old.replaceWith(node); else if (th && h === tl(t)) h.insertBefore(node, th); else h.appendChild(node);
    if (it.t === 'call') { /* los ítems de esta llamada que llegaron antes de pintarla (no debería pasar) */ }
    if (stick) scrollBottom(true);
  }
  function itemNode(t, it) {
    var time = '<span class="la-time" title="' + esc(clockMs(it.ts)) + '">' + esc(rel(t, it.ts)) + '</span>';
    if (it.t === 'ctx') {
      var c = it.ctx || {}; var sub = [];
      if (c.provider) sub.push(esc(c.provider) + (c.model ? ' · ' + esc(c.model) : ''));
      if (c.messages != null) sub.push(c.messages + ' mensajes');
      if (c.plan && c.plan.included_tokens != null) sub.push('contexto ' + fmtTok(c.plan.included_tokens) + ' tok' + (c.plan.mode ? ' (' + esc(c.plan.mode) + ')' : ''));
      else if (c.context_mode) sub.push('contexto ' + esc(c.context_mode));
      if (c.tools != null) sub.push(c.tools + ' herramientas');
      if (c.attachments) sub.push(c.attachments + ' adjunto' + (c.attachments === 1 ? '' : 's'));
      var det = '';
      /* v186 — guardián de contexto: ventana real del modelo, visión, binario retirado, imágenes enviadas/como nota, recortes */
      if (c.guard && typeof c.guard === 'object') { var g = c.guard; var mb = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; };
        sub.push((g.window ? 'ventana ' + fmtTok(g.window) + ' tok' : 'guardián') + (g.vision === false ? ' · sin visión' : g.vision === true ? ' · con visión' : ''));
        det += kv('Guardián de contexto', '<span class="la-kv-v">' + [g.window ? 'ventana del modelo ' + fmtTok(g.window) + ' tokens' + (g.catalog ? ' (catálogo)' : ' (tabla)') : null, g.vision === false ? 'el modelo no ve imágenes: el subagente de visión las describe' : g.vision === true ? 'el modelo ve imágenes' : 'visión desconocida (se intenta y se corrige)', g.removed_bytes ? mb(g.removed_bytes) + ' de binario (base64/data URL) retirados del contexto' : 'sin binario en el contexto', g.images_kept ? g.images_kept + ' imagen(es) de este turno enviadas como imagen' : null, g.images_stubbed ? g.images_stubbed + ' imagen(es) como nota por nombre' : null, g.capped ? g.capped + ' mensaje(s) recortado(s)' : null, g.dropped_roles ? g.dropped_roles + ' mensaje(s) con rol no permitido descartado(s)' : null].filter(Boolean).join(' · ') + '</span>'); }
      if (c.system_chars != null) det += kv('Instrucciones del sistema', '<span class="la-kv-v">' + fmtTok(c.system_chars) + ' caracteres · ≈' + fmtTok(Math.round(c.system_chars / 3.8)) + ' tokens' + (c.plan && c.plan.total_tokens ? ' · plan: ' + fmtTok(c.plan.included_tokens) + ' de ' + fmtTok(c.plan.total_tokens) + ' tokens' + (c.plan.dropped_groups ? ' · ' + c.plan.dropped_groups + ' tramos omitidos' : '') : '') + '</span>');
      if (c.plan && Array.isArray(c.plan.blocks) && c.plan.blocks.length) det += kv('Bloques del contexto', '<div class="la-kv-v">' + c.plan.blocks.map(function (bk) { return '<span class="la-blk' + (bk.included === false ? ' off' : '') + '">' + esc(cut(bk.title || bk.id, 60)) + ' <i>' + fmtTok(bk.tokens || 0) + '</i></span>'; }).join('') + '</div>');
      if (c.memory && c.memory.text) det += kv('Memoria evocada', litBlock(c.memory.text, 'txt', SHOW_TEXT, it.k + ':mem'), (c.memory.count != null ? c.memory.count + ' recuerdos' : ''));
      if (c.missions && c.missions.text) det += kv('Misiones en curso', litBlock(c.missions.text, 'txt', SHOW_TEXT, it.k + ':mis'));
      if (c.lessons && c.lessons.text) det += kv('Recetas aprendidas', litBlock(c.lessons.text, 'txt', SHOW_TEXT, it.k + ':les'));
      if (c.ledger && c.ledger.text) det += kv('Libro de la tarea', litBlock(c.ledger.text, 'txt', SHOW_TEXT, it.k + ':led'));
      if (c.routing) det += kv('Enrutado', '<pre class="la-lit la-json">' + esc(cut(pretty(c.routing), 1200)) + '</pre>');
      if (c.note) det += '<div class="la-kv-note">' + esc(c.note) + '</div>';
      LIT[it.k + ':mem'] = c.memory && c.memory.text || ''; LIT[it.k + ':mis'] = c.missions && c.missions.text || ''; LIT[it.k + ':les'] = c.lessons && c.lessons.text || ''; LIT[it.k + ':led'] = c.ledger && c.ledger.text || '';
      return el('<div class="la-x la-ctx' + (det ? ' has-det' : '') + '" data-k="' + esc(it.k) + '"><div class="la-x-row"><span class="la-ico">' + ic('eye') + '</span><b>Qué ve el agente</b><span class="la-x-sub">' + sub.join(' · ') + '</span>' + time + (det ? '<span class="la-x-chev">' + ic('chevron-down') + '</span>' : '') + '</div>' + (det ? '<div class="la-x-det">' + det + '</div>' : '') + '</div>');
    }
    if (it.t === 'call') {
      var cl = it.call; var u = cl.usage; var parts = [];
      if (cl.model || cl.provider) parts.push(esc(cl.model || cl.provider));
      if (cl.ms) parts.push(fmtMs(cl.ms));
      if (u) parts.push(fmtTok(u['in']) + ' → ' + fmtTok(u.out) + ' tok' + (u.est ? ' (est.)' : ''));
      if (u && u.cost) parts.push(fmtCost(u.cost));
      return el('<div class="la-call" data-k="' + esc(it.k) + '" data-call="' + cl.n + '"><div class="la-call-hd" role="button"><span class="la-ico">' + ic('cpu') + '</span><b>Llamada ' + cl.n + ' al modelo</b><span class="la-x-sub">' + parts.join(' · ') + '</span>' + time + '<span class="la-x-chev">' + ic('chevron-down') + '</span></div><div class="la-call-body"></div></div>');
    }
    if (it.t === 'text') {
      var tc = it.toolCalls || []; var sub2 = fmtTok(it.text.length) + ' car.' + (tc.length ? ' · pide ' + tc.length + ' herramienta' + (tc.length === 1 ? '' : 's') + ': ' + esc(tc.map(function (x) { return x.name; }).join(', ')) : '');
      LIT[it.k] = it.text;
      return el('<div class="la-x la-text" data-k="' + esc(it.k) + '"><div class="la-x-row"><span class="la-ico">' + ic('message-square-text') + '</span><b>Bytgon escribe</b><span class="la-x-sub">' + sub2 + '</span>' + time + '</div>' + (it.text ? litBlock(it.text, 'txt', SHOW_TEXT, it.k) : '<div class="la-kv-note">sin texto: solo llamadas a herramientas</div>') + '</div>');
    }
    if (it.t === 'tool') {
      var a = toolAction(it.name), st = it.status, sub3 = it.ended ? resultSummary(it.name, it.result) : (argsSummary(it.args) || 'en curso…');
      var dur = it.ms ? '<span class="la-dur" title="duración">' + fmtMs(it.ms) + '</span>' : '';
      var argsStr = pretty(scrub(it.args || {})), resStr = it.ended ? pretty(scrub(it.result)) : '';
      LIT[it.k + ':a'] = argsStr; LIT[it.k + ':r'] = resStr;
      var det2 = kv('Llamada', litBlock(argsStr, 'json', SHOW_JSON, it.k + ':a'), esc(it.name) + ' · ' + fmtTok(argsStr.length) + ' car.');
      if (it.ended) det2 += kv('Resultado', litBlock(resStr, 'json', SHOW_JSON, it.k + ':r'), (it.cutStore ? 'recortado al guardar (el completo está en el hilo) · ' : '') + fmtTok(resStr.length) + ' car.' + (it.convo_chars ? ' · el modelo recibe ' + fmtTok(it.convo_chars) + ' car.' : '') + (it.ms ? ' · ' + fmtMs(it.ms) : ''));
      else det2 += '<div class="la-kv-note">esperando el resultado…</div>';
      var stIc = st === 'ok' ? '<span class="la-tick">' + ic('check') + '</span>' : st === 'err' ? '<span class="la-cross">' + ic('x') + '</span>' : st === 'stop' ? '<span class="la-stopc">' + ic('circle-pause') + '</span>' : '<span class="la-spin"></span>';
      return el('<div class="la-x la-tool is-' + st + ' has-det" data-k="' + esc(it.k) + '" data-tc="' + esc(it.id) + '" data-tool-name="' + esc(it.name) + '"><div class="la-x-row"><span class="la-ico">' + ic(a.i) + '</span><b class="la-name"><span class="la-verb">' + esc(a.v) + '</span> <code>' + esc(it.name) + '</code></b><span class="la-x-sub la-sub">' + esc(sub3) + '</span>' + dur + stIc + time + '<span class="la-x-chev">' + ic('chevron-down') + '</span></div>' + (it.partial ? '<img class="ml-lathumb" alt="" src="' + esc(it.partial) + '"/>' : '') + (it.progressText ? '<div class="ml-laprog">' + esc(it.progressText) + '</div>' : '') + '<div class="la-x-det">' + det2 + '</div></div>');
    }
    if (it.t === 'notice') {
      var hasDet = !!it.detail; LIT[it.k] = it.detail || '';
      return el('<div class="la-x la-notice' + (hasDet ? ' has-det' : '') + '" data-k="' + esc(it.k) + '"><div class="la-x-row"><span class="la-ico">' + ic('info') + '</span><span class="la-n-text">' + esc(it.text) + '</span>' + time + (hasDet ? '<span class="la-x-chev">' + ic('chevron-down') + '</span>' : '') + '</div>' + (hasDet ? '<div class="la-x-det">' + litBlock(it.detail, 'txt', SHOW_TEXT, it.k) + '</div>' : '') + '</div>');
    }
    if (it.t === 'error') return el('<div class="la-x la-error" data-k="' + esc(it.k) + '"><div class="la-x-row"><span class="la-ico">' + ic('circle-alert') + '</span><span class="la-n-text">' + esc(it.text) + '</span>' + time + '</div></div>');
    if (it.t === 'usage') { var uu = it.usage; return el('<div class="la-x la-usage" data-k="' + esc(it.k) + '"><div class="la-x-row"><span class="la-ico">' + ic('coins') + '</span><span class="la-n-text">' + esc(it.label) + ': ' + esc(uu.model || uu.provider || '') + ' · ' + fmtTok(uu['in']) + ' → ' + fmtTok(uu.out) + ' tok' + (uu.cost ? ' · ' + fmtCost(uu.cost) : '') + (uu.ms ? ' · ' + fmtMs(uu.ms) : '') + (uu.ok === false ? ' · falló' : '') + '</span>' + time + '</div></div>'); }
    if (it.t === 'final') {
      var sm = it.sum; var bits = [];
      bits.push(sm.calls + ' llamada' + (sm.calls === 1 ? '' : 's') + ' al modelo'); bits.push(sm.tools + ' herramienta' + (sm.tools === 1 ? '' : 's'));
      if (sm['in'] || sm.out) bits.push(fmtTok(sm['in']) + ' → ' + fmtTok(sm.out) + ' tokens' + (sm.est ? ' (est.)' : ''));
      if (sm.cost) bits.push(fmtCost(sm.cost)); if (sm.ms) bits.push(fmtMs(sm.ms)); if (sm.stop) bits.push('fin: ' + sm.stop);
      LIT[it.k] = it.text || '';
      var okI = t.status === 'error' ? 'circle-alert' : t.status === 'stopped' ? 'circle-pause' : 'circle-check';
      return el('<div class="la-x la-final is-' + t.status + '" data-k="' + esc(it.k) + '"><div class="la-x-row"><span class="la-ico">' + ic(okI) + '</span><b>' + (t.status === 'stopped' ? 'Turno pausado' : t.status === 'error' ? 'Turno con error' : 'Respuesta final') + '</b><span class="la-x-sub">' + esc(bits.join(' · ')) + '</span>' + time + '</div>' + (it.text ? litBlock(it.text, 'txt', SHOW_TEXT, it.k) : '') + (sm.tools > 0 ? '<button type="button" class="tools-summary" data-turn-ref="' + esc(t.id) + '" title="Ver este turno en el chat"><span class="ts-ic">' + ic('wrench') + '</span><b>' + sm.tools + '</b> herramienta' + (sm.tools === 1 ? '' : 's') + ' usada' + (sm.tools === 1 ? '' : 's') + '</button>' : '') + '</div>');
    }
    return null;
  }
  /* clics del panel: plegar ítems/llamadas, ver completo, copiar */
  function onBodyClick(e) {
    var btn = e.target.closest('button.la-mini'); if (btn) {
      var key = btn.dataset.key, act = btn.dataset.act, full = LIT[key] || '';
      if (act === 'copy') { try { navigator.clipboard.writeText(full); setText(btn, 'copiado'); setTimeout(function () { btn.innerHTML = html(ic('copy') + 'copiar'); }, 1200); } catch (err) {} return; }
      if (act === 'more') { var wrap = btn.closest('.la-litwrap'); var lit = wrap && wrap.querySelector('.la-lit'); if (lit) { if (lit.classList.contains('la-json')) lit.textContent = full; else setText(lit, full); lit.classList.add('full'); } btn.remove(); return; }
    }
    var ts = e.target.closest('button.tools-summary'); if (ts) { var tn = ts.closest('.la-turn'); if (tn) tn.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    var row = e.target.closest('.la-x-row'); if (row && !e.target.closest('button,a')) { var x = row.parentElement; if (x.classList.contains('has-det')) x.classList.toggle('open'); return; }
    var ch = e.target.closest('.la-call-hd'); if (ch) { ch.parentElement.classList.toggle('collapsed'); return; }
  }
  function bumpCounters() { var c = $('laCounter'); if (c) setText(c, count + ' eventos'); var tc = $('laTurnsCount'); if (tc) setText(tc, turnsCount + ' turnos'); }
  function setStatus(label, live) { var s = $('laStatus'), t = $('laStatusText'), r = $('laReopen'); if (s) s.classList.toggle('is-live', !!live); if (r) r.classList.toggle('is-live', !!live); if (t) setText(t, label); }
  function notify() { for (var i = 0; i < listeners.length; i++) { try { listeners[i](); } catch (e) {} } }

  /* ====================== API de eventos ====================== */
  function beginTurn(q, o) {
    o = o || {};
    if (o.uid && byUid[o.uid]) { cur = byUid[o.uid]; cur.frozen = cur.status !== 'live'; return cur; } /* ya existe (stream directo + canal en vivo, repetición al reconectar): nunca dos; si ya terminó, sus eventos repetidos se ignoran */
    if (o.uid && !o.remote) { /* gemelo sin uid (reconstruido desde el hilo): misma pregunta y menos de 2 h de diferencia → es el mismo turno */
      var qq = String(q || '').trim().slice(0, 200);
      for (var i = turns.length - 1; i >= 0; i--) { var tt = turns[i]; if (!tt.uid && tt.status !== 'live' && qq && tt.q.trim().slice(0, 200) === qq && Math.abs((o.ts || Date.now()) - tt.ts) < 7200000) { tt.uid = o.uid; byUid[o.uid] = tt; var tn = turnNode(tt); if (tn) tn.setAttribute('data-uid', o.uid); cur = tt; cur.frozen = true; return cur; } }
    }
    if (cur && cur.status === 'live' && !o.uid && !cur.uid && !o.remote && (Date.now() - cur.ts) < 1500 && cur.q === String(q || '')) return cur; /* doble beginTurn del mismo envío */
    var t = newTurn(q, o); cur = t; cur.frozen = false; curLabel = 'pensando…';
    renderTurn(t); thinkingRow(t, true); setStatus('En vivo', true); notify(); persist(); return t;
  }
  function setTurnUid(uid) {
    if (!uid || !cur) return;
    var other = byUid[uid];
    if (other && other !== cur) { /* el canal en vivo pintó este mismo trabajo antes que el stream directo: se queda el local, fuera el gemelo */
      var n = turnNode(other); if (n) n.remove(); turns.splice(turns.indexOf(other), 1); delete byId[other.id]; turnsCount = Math.max(0, turnsCount - 1); bumpCounters();
    }
    cur.uid = uid; byUid[uid] = cur; var tn = turnNode(cur); if (tn) tn.setAttribute('data-uid', uid);
  }
  function context(info) {
    var t = cur || beginTurn(''); if (!t || t.frozen) return;
    var it = null; for (var i = 0; i < t.items.length; i++) if (t.items[i].t === 'ctx') it = t.items[i];
    if (!it) { it = { t: 'ctx', k: 'ctx', ts: Date.now(), ctx: {} }; t.items.push(it); count++; bumpCounters(); }
    var c = it.ctx; info = info || {};
    for (var k in info) { if (!Object.prototype.hasOwnProperty.call(info, k)) continue; var v = info[k]; if (v == null) continue; if (typeof v === 'object' && !Array.isArray(v) && c[k] && typeof c[k] === 'object') { for (var kk in v) c[k][kk] = v[kk]; } else c[k] = v; }
    t.ctx = c; renderItem(t, it); persist();
  }
  function phase(p) {
    if (!cur || cur.frozen) return; p = p || {};
    if (p.turn_uid) setTurnUid(String(p.turn_uid));
    var n = Number(p.iter) || (cur.calls.length + 1);
    var c = openCall(cur, n, { provider: p.provider, model: p.model, ts: Date.now() });
    if (p.maxIters) cur.maxIters = p.maxIters;
    cur.stepIter = n; cur.stepMax = Math.max(cur.stepMax || 2, Math.min(20, n + 1));
    var any = false; for (var k in cur.tools) if (cur.tools[k].status === 'run') any = true;
    if (!any) setThinking(cur, n > 1 ? 'pensando… (llamada ' + n + ')' : 'pensando…');
    thinkingRow(cur, true); notify();
  }
  function usage(ev) {
    if (!cur || cur.frozen || !ev || (ev.id && seenUsage[ev.id])) return; if (ev.id) seenUsage[ev.id] = 1;
    var u = { 'in': Number(ev['in']) || 0, out: Number(ev.out) || 0, cost: Number(ev.cost) || 0, est: !!ev.est, ms: Number(ev.ms) || 0, provider: ev.provider || '', model: ev.model || '', ok: ev.ok !== false, purpose: ev.purpose || 'chat' };
    cur.usage['in'] += u['in']; cur.usage.out += u.out; cur.usage.cost += u.cost; if (u.est) cur.usage.est = true; cur.usage.calls++;
    var c = currentCall(cur);
    if (c && !c.usage && (u.purpose === 'chat' || u.purpose === 'agent' || !u.purpose)) { c.usage = u; if (!c.ms) c.ms = u.ms; if (!c.model) c.model = u.model; renderItem(cur, { t: 'call', k: 'call:' + c.n, call: c, ts: c.ts }); }
    else { var label = u.purpose === 'vision' ? 'visión' : u.purpose === 'council' ? 'consejo de modelos' : u.purpose === 'subagent' || u.purpose === 'delegate' ? 'subagente' : u.purpose || 'llamada'; pushItem(cur, { t: 'usage', k: 'usage:' + (ev.id || Date.now()), ts: Date.now(), usage: u, label: 'Uso · ' + label, call: c }); }
    notify();
  }
  function assistant(a) {
    if (typeof a === 'string') a = { text: a }; a = a || {};
    var text = String(a.text || ''), tcs = Array.isArray(a.toolCalls) ? a.toolCalls : [];
    if (!text.trim() && !tcs.length) return;
    if (!cur) beginTurn(''); if (cur.frozen) return;
    var c = currentCall(cur) || openCall(cur, 1, {});
    if (c.textDone) { /* segunda «respuesta» en la misma llamada: solo si es distinta se abre una llamada nueva (nunca el mismo texto dos veces) */
      if (c.text === text) return;
      for (var q = 0; q < cur.calls.length; q++) if (cur.calls[q].text === text) return; /* repetición desfasada del canal */
      c = openCall(cur, cur.calls.length + 1, { provider: c.provider, model: c.model });
    }
    c.text = text; c.toolCalls = tcs.map(function (x) { return { id: x.id, name: x.name, args: x.args }; }); c.textDone = true; if (a.ms && !c.ms) c.ms = a.ms;
    pushItem(cur, { t: 'text', k: 'text:' + c.n, ts: Date.now(), text: text, toolCalls: c.toolCalls, call: c });
    renderItem(cur, { t: 'call', k: 'call:' + c.n, call: c, ts: c.ts });
    persist();
  }
  function toolStart(cd) {
    cd = cd || {}; if (!cur) beginTurn(''); if (cur.frozen) return;
    var id = cd.toolCallId || cd.id || ('tc_' + Math.random().toString(36).slice(2, 9));
    var it = cur.tools[id];
    if (it) { if (!it.args || !Object.keys(it.args).length) { it.args = cd.args || {}; renderItem(cur, it); } return; }
    var c = currentCall(cur) || openCall(cur, 1, {});
    it = { t: 'tool', k: 'tool:' + id, id: id, name: cd.name || 'tool', args: cd.args || {}, ts: Date.now(), status: 'run', ended: false, result: null, ms: 0, call: c, long: !!cd.estimated_long };
    cur.tools[id] = it; pushItem(cur, it);
    cur.stepIter = Math.max(cur.stepIter || 0, cur.calls.length); cur.stepMax = Math.max(cur.stepMax || 2, Math.min(20, cur.calls.length + 1));
    var a = toolAction(it.name); curLabel = a.v; setThinking(cur, a.v + '…'); thinkingRow(cur, true); notify(); persist();
  }
  /* v186 — copia ligera de un resultado: cadenas binarias (data URL / base64 largas) → nota con tamaño; claves binarias fuera */
  var BIN_KEYS = { base64: 1, data_url: 1, _image_data_url: 1, partials: 1, thumb: 1, b64_json: 1, image_base64: 1, audio_base64: 1, stdout_base64: 1 };
  function isBin(s) { if (typeof s !== 'string' || s.length < 512) return false; if (/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+(;[^,]*)?;base64,/i.test(s)) return true; var h = s.slice(0, 2048).replace(/\s+/g, ''); return h.length >= 1000 && /^[A-Za-z0-9+/]+={0,2}$/.test(h); }
  function lightResult(v, d, key) {
    d = d || 0; if (v == null) return v;
    if (typeof v === 'string') return isBin(v) ? '[binario omitido en el registro: ' + Math.round(v.length * 0.75 / 1024) + ' KB' + (key ? ' · ' + key : '') + ']' : (v.length > 60000 ? v.slice(0, 60000) + '… [' + (v.length - 60000) + ' caracteres omitidos]' : v);
    if (typeof v !== 'object') return v; if (d > 6) return '[…]';
    if (Array.isArray(v)) return v.slice(0, 200).map(function (x) { return lightResult(x, d + 1, key); });
    var out = {}; for (var k in v) { if (!Object.prototype.hasOwnProperty.call(v, k)) continue; var x = v[k]; if (BIN_KEYS[k] && typeof x === 'string' && x.length > 1536) { out[k] = '[' + k + ' omitido: ' + Math.round(x.length * 0.75 / 1024) + ' KB]'; continue; } if (BIN_KEYS[k] && Array.isArray(x)) { out[k] = '[' + k + ': ' + x.length + ' elementos omitidos]'; continue; } out[k] = lightResult(x, d + 1, k); }
    return out;
  }
  function toolEnd(e) {
    e = e || {}; if (!cur) beginTurn(''); if (cur.frozen) return;
    var id = e.toolCallId || e.tool_call_id || e.id; var it = id ? cur.tools[id] : null;
    if (!it) { toolStart({ name: e.name, toolCallId: id, args: e.args }); it = id ? cur.tools[id] : null; if (!it) return; }
    if (it.ended) return; /* el resultado solo entra una vez */
    it.ended = true; it.endedAt = Date.now(); it.ms = Number(e.ms) || (it.endedAt - it.ts);
    var r = e.result; if (r == null && e.result_preview != null) r = { preview: e.result_preview, ok: e.ok };
    it.result = lightResult(r); it.convo_chars = Number(e.convo_chars) || 0;   /* v186 — sin binario: el registro no guarda base64 (localStorage no reventaba, pero se quedaba sin guardar) */
    var bad = e.ok === false || (r && typeof r === 'object' && (r.error || r.ok === false));
    it.status = (r && typeof r === 'object' && r.interrupted) ? 'stop' : (bad ? 'err' : 'ok');
    if (e.args && (!it.args || !Object.keys(it.args).length)) it.args = e.args;
    renderItem(cur, it);
    var any = false; for (var k in cur.tools) if (cur.tools[k].status === 'run') any = true;
    if (!any) { /* el verbo se queda hasta la siguiente fase (así la burbuja no vuelve a «pensando» entre herramientas) */ }
    notify(); persist();
  }
  /* v185 — progreso en vivo de una herramienta (previas parciales de imagen, avance de vídeo) */
  function progress(p) {
    p = p || {}; if (!cur || cur.frozen) return;
    var it = p.toolCallId ? cur.tools[p.toolCallId] : null; if (!it) { for (var k in cur.tools) if (cur.tools[k].status === 'run') it = cur.tools[k]; } if (!it) return;
    if (p.kind === 'image' && p.partial) it.partial = p.partial;
    var txt = p.kind === 'video' ? ('vídeo ' + (p.status || 'en cola') + (p.progress != null ? ' · ' + Math.round(Number(p.progress)) + ' %' : '') + (p.elapsed_s != null ? ' · ' + Math.round(Number(p.elapsed_s)) + ' s' : '') + (p.model ? ' · ' + p.model : '')) : (p.note || '');
    if (txt) it.progressText = txt;
    renderItem(cur, it);   // el ítem guarda la previa y el texto: se repintan en cada render (también tras tool_end)
    curLabel = p.kind === 'video' ? 'generando vídeo…' : 'generando imagen…'; setThinking(cur, curLabel); notify();
  }
  function notice(n) {
    if (typeof n === 'string') n = { text: n }; n = n || {}; var text = String(n.text || '').replace(LEAD, '').trim(); if (!text) return;
    if (!cur) beginTurn(''); if (cur.frozen) return;
    var last = null; for (var i = cur.items.length - 1; i >= 0; i--) { if (cur.items[i].t === 'notice') { last = cur.items[i]; break; } }
    if (last && last.text === text && (Date.now() - last.ts) < 4000) return; /* mismo aviso dos veces seguidas = uno */
    pushItem(cur, { t: 'notice', k: 'n:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ts: Date.now(), text: text, detail: n.detail ? String(n.detail) : '', call: currentCall(cur) });
    persist();
  }
  function error(text) {
    text = String(text == null ? '' : text).replace(LEAD, '').trim(); if (!text) return; if (!cur) beginTurn(''); if (cur.frozen) return;
    pushItem(cur, { t: 'error', k: 'e:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ts: Date.now(), text: text, call: currentCall(cur) });
    persist();
  }
  function endTurn(ok, d) {
    var t = cur; if (!t || t.frozen) return; d = d || {};
    var stopped = !!d.stopped || /pausad/i.test(String(d.finalText || '')) && ok === false;
    t.status = stopped ? 'stopped' : (ok === false ? 'error' : 'ok');
    if (!t.endedAt) t.endedAt = Date.now(); if (Number(d.duration_ms)) t.dur = Number(d.duration_ms);
    t.finalText = String(d.finalText || ''); t.stop = stopLabel(d) || (ok === false ? 'con error' : 'respuesta completa');
    for (var k in t.tools) { var it = t.tools[k]; if (it.status === 'run') { it.status = stopped || ok === false ? 'stop' : 'ok'; it.ended = it.ended || false; renderItem(t, it); } }
    thinkingRow(t, false);
    var nTools = Object.keys(t.tools).length;
    var ut = d.usage_totals || null;
    var sum = { calls: t.calls.length || (d.calls || 0), tools: nTools, 'in': ut ? ut['in'] : t.usage['in'], out: ut ? ut.out : t.usage.out, cost: ut ? ut.cost : t.usage.cost, est: ut ? !!ut.est : t.usage.est, ms: t.dur || (t.endedAt - t.ts), stop: t.stop };
    var lastCall = currentCall(t), text = t.finalText;
    if (lastCall && lastCall.text && lastCall.text === text) text = ''; /* ya está literal en la última llamada: no se repite */
    var fin = null; for (var i = 0; i < t.items.length; i++) if (t.items[i].t === 'final') fin = t.items[i];
    if (!fin) { fin = { t: 'final', k: 'final', ts: t.endedAt, sum: sum, text: text }; t.items.push(fin); } else { fin.sum = sum; fin.text = text; }
    renderItem(t, fin); refreshTurnHeader(t);
    setStatus(t.status === 'error' ? 'Error' : t.status === 'stopped' ? 'Pausado' : 'Listo', false);
    curLabel = t.status === 'error' ? 'Error' : t.status === 'stopped' ? 'Pausado' : 'Listo';
    t.stepIter = Math.max(t.calls.length, 1); t.stepMax = Math.max(t.calls.length, 1);
    notify(); persist();
  }

  /* ====================== reconstrucción / persistencia ====================== */
  function serialize() {
    return { turns: turns.map(function (t) {
      return { id: t.id, n: t.n, uid: t.uid, q: cut(t.q, 2000), ts: t.ts, device: t.device, deviceName: t.deviceName, remote: t.remote, status: t.status === 'live' ? 'stopped' : t.status, endedAt: t.endedAt, dur: t.dur || 0, finalText: cut(t.finalText, STORE_TEXT), stop: t.stop, ctx: t.ctx ? JSON.parse(JSON.stringify(t.ctx, function (k, v) { return typeof v === 'string' && v.length > STORE_TEXT ? v.slice(0, STORE_TEXT) : v; })) : null, usage: t.usage, maxIters: t.maxIters,
        calls: t.calls.map(function (c) { return { n: c.n, ts: c.ts, provider: c.provider, model: c.model, usage: c.usage, ms: c.ms, textDone: !!c.textDone }; }),
        items: t.items.map(function (it) {
          var o = { t: it.t, k: it.k, ts: it.ts, call: it.call ? it.call.n : undefined };
          if (it.t === 'text') { o.text = cut(it.text, STORE_TEXT); o.toolCalls = it.toolCalls; }
          else if (it.t === 'tool') { var rs = pretty(scrub(it.result)); o.id = it.id; o.name = it.name; o.args = JSON.parse(JSON.stringify(scrub(it.args || {}))); o.status = it.status === 'run' ? 'stop' : it.status; o.ended = it.ended; o.ms = it.ms; o.convo_chars = it.convo_chars; o.endedAt = it.endedAt; if (rs.length > STORE_JSON) { o.resultText = rs.slice(0, STORE_JSON); o.cutStore = true; } else o.result = it.ended ? scrub(it.result) : null; }
          else if (it.t === 'notice') { o.text = it.text; o.detail = cut(it.detail, STORE_TEXT); }
          else if (it.t === 'error') { o.text = it.text; }
          else if (it.t === 'usage') { o.usage = it.usage; o.label = it.label; }
          else if (it.t === 'final') { o.sum = it.sum; o.text = cut(it.text, STORE_TEXT); }
          else if (it.t === 'ctx') { o.ctx = it.ctx; }
          return o;
        }) };
    }) };
  }
  function snapshot() { try { var live = !!(cur && cur.status === 'live'); return { v: 2, model: serialize(), count: count, turnsCount: turnsCount, ts: Date.now(), live: live }; } catch (e) { return null; } }
  var persistT = 0;
  function persist() { clearTimeout(persistT); persistT = setTimeout(function () { try { var snap = snapshot(); if (!snap) return; try { localStorage.setItem(LS_KEY, JSON.stringify(snap)); } catch (e) {} try { window.__onActivityLogPersist && window.__onActivityLogPersist(snap); } catch (e) {} } catch (e) {} }, 500); }
  function reset(msg) {
    var b = body(); if (b) b.innerHTML = '<div class="la-empty">' + (msg || 'El agente todavía no ha hecho nada.<br>Envía un mensaje y verás aquí <b>todo</b>: qué ve, cada llamada al modelo, cada herramienta con su resultado literal, los avisos y el cierre.') + '</div>';
    turns = []; byUid = {}; byId = {}; cur = null; count = 0; turnsCount = 0; LIT = {}; seenUsage = {}; curLabel = 'pensando…'; bumpCounters(); setStatus('Inactivo', false);
  }
  function clearAll() { reset('Registro vaciado. Envía un mensaje para empezar de nuevo.'); try { localStorage.removeItem(LS_KEY); } catch (e) {} notify(); }
  function loadModel(model, liveFlag) {
    reset(); var m = model && Array.isArray(model.turns) ? model.turns : [];
    for (var i = 0; i < m.length; i++) {
      var s = m[i]; turnsCount++;
      var t = { id: String(s.id != null ? s.id : turnsCount), n: s.n || turnsCount, uid: s.uid || null, q: s.q || '', ts: s.ts || Date.now(), device: s.device || null, deviceName: s.deviceName || '', remote: !!s.remote, status: s.status || 'ok', endedAt: s.endedAt || 0, dur: s.dur || 0, finalText: s.finalText || '', stop: s.stop || '', ctx: s.ctx || null, calls: [], items: [], tools: {}, usage: s.usage || { 'in': 0, out: 0, cost: 0, est: false, calls: 0 }, stepMax: 1, maxIters: s.maxIters };
      turns.push(t); byId[t.id] = t; if (t.uid) byUid[t.uid] = t;
      renderTurn(t);
      (s.calls || []).forEach(function (c) { t.calls.push({ n: c.n, ts: c.ts, provider: c.provider, model: c.model, usage: c.usage, ms: c.ms, text: '', toolCalls: [], textDone: !!c.textDone, extra: [] }); });
      (s.items || []).forEach(function (o) {
        var call = null; if (o.call != null) for (var j = 0; j < t.calls.length; j++) if (t.calls[j].n === o.call) call = t.calls[j];
        var it = { t: o.t, k: o.k, ts: o.ts, call: call };
        if (o.t === 'call') { it.call = call || { n: 0 }; }
        else if (o.t === 'text') { it.text = o.text || ''; it.toolCalls = o.toolCalls || []; if (call) { call.text = it.text; call.toolCalls = it.toolCalls; } }
        else if (o.t === 'tool') { it.id = o.id; it.name = o.name; it.args = o.args || {}; it.status = o.status || 'ok'; it.ended = o.ended !== false; it.ms = o.ms || 0; it.convo_chars = o.convo_chars || 0; it.endedAt = o.endedAt; it.result = o.resultText != null ? o.resultText : o.result; it.cutStore = !!o.cutStore; t.tools[it.id] = it; }
        else if (o.t === 'notice') { it.text = o.text; it.detail = o.detail || ''; }
        else if (o.t === 'error') { it.text = o.text; }
        else if (o.t === 'usage') { it.usage = o.usage; it.label = o.label; }
        else if (o.t === 'final') { it.sum = o.sum || { calls: 0, tools: 0 }; it.text = o.text || ''; }
        else if (o.t === 'ctx') { it.ctx = o.ctx || {}; }
        t.items.push(it); count++;
        if (it.t === 'call' && it.call) renderItem(t, it); else renderItem(t, it);
      });
      if (!s.items || !s.items.length) { /* turno vacío: nada */ }
      if (t.status === 'live') t.status = 'stopped';
    }
    cur = null; bumpCounters(); setStatus(turns.length ? 'Listo' : 'Inactivo', false); scrollBottom(true);
  }
  function loadFromJSON(data) {
    try {
      if (!data || typeof data !== 'object') { clearAll(); return; }
      if (data.v === 2 && data.model) { loadModel(data.model, !!data.live); persist(); notify(); return; }
      /* snapshots antiguos (HTML del panel v31–v183): se pintan tal cual, congelados */
      var b = body(); if (!b) return; reset();
      if (data.html && typeof data.html === 'string') {
        b.innerHTML = html(data.html);
        b.querySelectorAll('[data-role="thinking"]').forEach(function (n) { n.remove(); });
        b.querySelectorAll('.la-item.is-running').forEach(function (n) { n.classList.remove('is-running'); n.classList.add('is-ok'); });
        b.querySelectorAll('.la-item .la-row').forEach(function (r) { r.onclick = function () { r.parentElement.classList.toggle('open'); }; });
        b.classList.add('la-legacy');
      } else b.innerHTML = '<div class="la-empty">Sin actividad registrada en esta conversación.</div>';
      count = Number(data.count) || 0; turnsCount = Number(data.turnsCount) || 0; bumpCounters(); persist(); scrollBottom(true);
    } catch (e) { console.warn('LA.loadFromJSON failed', e); }
  }
  /* desde el hilo (aiHistory): cada mensaje tuyo abre un turno; cada respuesta del asistente es una llamada al modelo; las herramientas cuelgan de su llamada */
  function rebuildFromMessages(messages, opts) {
    try {
      opts = opts || {}; var sinceTs = opts.append ? (turns.length ? turns[turns.length - 1].ts + 1000 : 0) : 0;
      if (!opts.append) reset(); var arr = Array.isArray(messages) ? messages : [];
      if (opts.append) arr = arr.filter(function (m) { return m && (m.ts || 0) > sinceTs; });
      var t = null, call = null, pendingQ = '', pendingTs = 0, idx = Date.now() % 100000;
      function ensure(id, q, ts) {
        var key = id != null && id !== '' ? String(id) : null;
        if (key && byId[key]) { t = byId[key]; return t; }
        turnsCount++; t = { id: key || String(turnsCount), n: turnsCount, uid: null, q: q || pendingQ || '', ts: ts || pendingTs || Date.now(), device: null, deviceName: '', remote: false, status: 'ok', endedAt: 0, finalText: '', stop: '', ctx: null, calls: [], items: [], tools: {}, usage: { 'in': 0, out: 0, cost: 0, est: false, calls: 0 }, stepMax: 1 };
        turns.push(t); byId[t.id] = t; renderTurn(t); call = null; return t;
      }
      for (var i = 0; i < arr.length; i++) {
        var m = arr[i]; if (!m || typeof m !== 'object') continue;
        if (m.role === 'user') { pendingQ = String(m.content || '').trim(); pendingTs = m.ts || Date.now(); t = null; call = null; continue; }
        if (m.role === 'assistant') {
          var ref = m.tool_turn_id != null ? m.tool_turn_id : (m.turn_id != null ? m.turn_id : null);
          if (!t || (ref != null && String(ref) !== t.id && !byId[String(ref)] && t.items.length && t.q !== pendingQ)) ensure(ref, pendingQ, pendingTs); else if (!t) ensure(ref, pendingQ, pendingTs); else if (ref != null && byId[String(ref)] && byId[String(ref)] !== t) t = byId[String(ref)];
          if (!t.q && pendingQ) { t.q = pendingQ; var tn0 = turnNode(t); var qq = tn0 && tn0.querySelector('.la-th-q'); if (qq) setText(qq, cut(pendingQ, 140)); }
          var txt = String(m.content || '').trim(), tcs = Array.isArray(m.tool_calls) ? m.tool_calls : [];
          var n = t.calls.length + 1; call = { n: n, ts: m.ts || Date.now(), provider: '', model: (m.local_stats && m.local_stats.model) || '', text: txt, toolCalls: tcs.map(function (x) { return { id: x.id, name: x.name, args: x.args }; }), usage: null, ms: (m.local_stats && m.local_stats.ms) || 0, textDone: true, extra: [] };
          t.calls.push(call); var cit = { t: 'call', k: 'call:' + n, call: call, ts: call.ts }; t.items.push(cit); renderItem(t, cit);
          if (m.error) { var eit = { t: 'error', k: 'e:' + idx++, ts: m.ts || Date.now(), text: String(m.error), call: call }; t.items.push(eit); renderItem(t, eit); count++; t.status = m.stopped ? 'stopped' : 'error'; }
          if (txt || tcs.length) { var tit = { t: 'text', k: 'text:' + n, ts: m.ts || Date.now(), text: txt, toolCalls: call.toolCalls, call: call }; t.items.push(tit); renderItem(t, tit); count++; }
          if (m.stopped) t.status = 'stopped';
          t.finalText = txt; t.endedAt = m.ts || t.endedAt; continue;
        }
        if (m.role === 'tool') {
          if (!t) ensure(m.turn_id, pendingQ, pendingTs);
          if (m.name === 'notice' || m.name === 'provider_error') { var r0 = m.result || {}; var isErr = m.name === 'provider_error'; var nit = { t: isErr ? 'error' : 'notice', k: (isErr ? 'e:' : 'n:') + idx++, ts: m.ts || Date.now(), text: String(r0.text || r0.error || '').replace(LEAD, '').trim(), detail: r0.detail ? String(r0.detail) : '', call: call }; if (nit.text) { t.items.push(nit); renderItem(t, nit); count++; } if (isErr) t.status = 'error'; continue; }
          var id = m.tool_call_id || ('h' + idx++); if (t.tools[id]) continue;
          var r = m.result; var bad = r && typeof r === 'object' && (r.error || r.ok === false);
          var tit2 = { t: 'tool', k: 'tool:' + id, id: id, name: m.name || 'tool', args: m.args || {}, ts: m.ts || Date.now(), status: (r && typeof r === 'object' && r.interrupted) ? 'stop' : (bad ? 'err' : 'ok'), ended: true, endedAt: m.ts, result: r, ms: 0, call: call || openCall(t, 1, {}) };
          t.tools[id] = tit2; t.items.push(tit2); renderItem(t, tit2); count++; continue;
        }
      }
      turns.forEach(function (tt) {
        if (tt.items.some(function (x) { return x.t === 'final'; })) return;
        var nT = Object.keys(tt.tools).length;
        var fin = { t: 'final', k: 'final', ts: tt.endedAt || tt.ts, sum: { calls: tt.calls.length, tools: nT, 'in': 0, out: 0, cost: 0, ms: 0, stop: tt.status === 'stopped' ? 'pausado' : tt.status === 'error' ? 'con error' : '' }, text: '' };
        if (tt.calls.length) { tt.items.push(fin); renderItem(tt, fin); }
        refreshTurnHeader(tt);
      });
      cur = null; bumpCounters(); setStatus(turns.length ? 'Listo' : 'Inactivo', false);
      if (!turns.length) reset('Sin actividad registrada en esta conversación.');
      scrollBottom(true); persist(); notify();
    } catch (e) { console.warn('LA.rebuildFromMessages failed', e); }
  }
  function restoreConversation(data, messages) {
    if (data && data.v === 2 && data.model) { loadFromJSON(data); var arr = Array.isArray(messages) ? messages : []; var lastTs = turns.length ? turns[turns.length - 1].ts : 0; if (arr.some(function (m) { return m && m.role === 'user' && (m.ts || 0) > lastTs + 1000; })) rebuildFromMessages(arr, { append: true }); return; }
    if (data && data.html) loadFromJSON(data); else rebuildFromMessages(messages || []);
  }

  /* ====================== descarga ====================== */
  function toMarkdown() {
    var md = '# Bytgon · registro de actividad\n\nGenerado: ' + dateTime() + '\n';
    turns.forEach(function (t) {
      md += '\n\n## Turno ' + t.n + ' · ' + dateTime(t.ts) + ' · ' + (t.status === 'ok' ? 'listo' : t.status) + (t.endedAt ? ' · ' + fmtMs(t.endedAt - t.ts) : '') + '\n\n**Pregunta:** ' + t.q + '\n';
      if (t.ctx) { var c = t.ctx; md += '\n**Qué ve el agente:** ' + [c.provider, c.model, c.messages != null ? c.messages + ' mensajes' : '', c.plan && c.plan.included_tokens != null ? 'contexto ' + fmtTok(c.plan.included_tokens) + ' tok (' + (c.plan.mode || 'auto') + ')' : '', c.tools != null ? c.tools + ' herramientas' : ''].filter(Boolean).join(' · ') + '\n';
        if (c.memory && c.memory.text) md += '\n<details><summary>Memoria evocada</summary>\n\n```\n' + c.memory.text + '\n```\n</details>\n';
        if (c.missions && c.missions.text) md += '\n<details><summary>Misiones</summary>\n\n```\n' + c.missions.text + '\n```\n</details>\n';
        if (c.lessons && c.lessons.text) md += '\n<details><summary>Recetas aprendidas</summary>\n\n```\n' + c.lessons.text + '\n```\n</details>\n';
        if (c.ledger && c.ledger.text) md += '\n<details><summary>Libro de la tarea</summary>\n\n```\n' + c.ledger.text + '\n```\n</details>\n'; }
      t.items.forEach(function (it) {
        if (it.t === 'call') { var u = it.call.usage; md += '\n### Llamada ' + it.call.n + ' al modelo' + (it.call.model ? ' · ' + it.call.model : '') + (it.call.ms ? ' · ' + fmtMs(it.call.ms) : '') + (u ? ' · ' + fmtTok(u['in']) + ' → ' + fmtTok(u.out) + ' tok' + (u.cost ? ' · ' + fmtCost(u.cost) : '') : '') + '\n'; }
        else if (it.t === 'text') md += '\n**Bytgon escribe** (' + rel(t, it.ts) + '):\n\n' + it.text.split('\n').map(function (l) { return '> ' + l; }).join('\n') + (it.toolCalls && it.toolCalls.length ? '\n\nPide: ' + it.toolCalls.map(function (x) { return '`' + x.name + '`'; }).join(', ') : '') + '\n';
        else if (it.t === 'tool') md += '\n- ' + (it.status === 'ok' ? '[ok]' : it.status === 'err' ? '[error]' : '[pausa]') + ' `' + it.name + '` — ' + (it.ended ? resultSummary(it.name, it.result) : 'sin resultado') + (it.ms ? ' _(' + fmtMs(it.ms) + ')_' : '') + '\n  - args:\n```json\n' + pretty(scrub(it.args || {})) + '\n```\n' + (it.ended ? '  - resultado:\n```json\n' + pretty(scrub(it.result)) + '\n```\n' : '');
        else if (it.t === 'notice') md += '\n> (i) ' + it.text + (it.detail ? '\n\n```\n' + it.detail + '\n```' : '') + '\n';
        else if (it.t === 'error') md += '\n> (x) ' + it.text + '\n';
        else if (it.t === 'usage') md += '\n> ' + it.label + ': ' + fmtTok(it.usage['in']) + ' → ' + fmtTok(it.usage.out) + ' tok' + (it.usage.cost ? ' · ' + fmtCost(it.usage.cost) : '') + '\n';
        else if (it.t === 'final') { var s = it.sum; md += '\n**Cierre:** ' + s.calls + ' llamadas · ' + s.tools + ' herramientas' + (s['in'] || s.out ? ' · ' + fmtTok(s['in']) + ' → ' + fmtTok(s.out) + ' tokens' : '') + (s.cost ? ' · ' + fmtCost(s.cost) : '') + (s.ms ? ' · ' + fmtMs(s.ms) : '') + (s.stop ? ' · ' + s.stop : '') + '\n' + (it.text ? '\n**Respuesta final:**\n\n' + it.text + '\n' : ''); }
      });
    });
    return md;
  }
  function download(fmt) {
    var isJson = fmt === 'json'; var data = isJson ? JSON.stringify(snapshot(), null, 2) : toMarkdown();
    var blob = new Blob([data], { type: (isJson ? 'application/json' : 'text/markdown') + ';charset=utf-8' }); var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href = url; a.download = 'bytgon-actividad-' + new Date().toISOString().replace(/[:.]/g, '-') + (isJson ? '.json' : '.md'); document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 100);
  }

  /* ====================== panel: abrir/cerrar, filtros, búsqueda ====================== */
  function shell() { return $('chatShell'); }
  function open() { var s = shell(); if (s) s.classList.remove('la-closed'); try { localStorage.setItem('bytgon_chat_la_closed', '0'); } catch (e) {} }
  function close() { var s = shell(); if (s) s.classList.add('la-closed'); try { localStorage.setItem('bytgon_chat_la_closed', '1'); } catch (e) {} }
  function toggle() { var s = shell(); if (!s) return; if (s.classList.contains('la-closed')) open(); else close(); }
  function scrollToTurn(id) { open(); setTimeout(function () { var b = body(); var n = b && b.querySelector('.la-turn[data-turn="' + CSS.escape(String(id)) + '"]'); if (n) { n.classList.remove('collapsed'); n.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 60); }
  function applyFilter() {
    var b = body(); if (!b) return; var f = b.dataset.filter || 'all', q = (b.dataset.q || '').toLowerCase();
    b.querySelectorAll('.la-x').forEach(function (x) {
      var okF = f === 'all' || (f === 'tools' && x.classList.contains('la-tool')) || (f === 'text' && (x.classList.contains('la-text') || x.classList.contains('la-final'))) || (f === 'notices' && (x.classList.contains('la-notice') || x.classList.contains('la-error') || x.classList.contains('la-usage') || x.classList.contains('la-ctx')));
      var okQ = !q || x.textContent.toLowerCase().indexOf(q) >= 0;
      x.classList.toggle('la-hide', !(okF && okQ));
    });
    b.querySelectorAll('.la-call').forEach(function (c) { c.classList.toggle('la-hide', (f !== 'all' || q) && !c.querySelector('.la-x:not(.la-hide)')); });
    b.querySelectorAll('.la-turn').forEach(function (t) { t.classList.toggle('la-hide', !!q && !t.querySelector('.la-x:not(.la-hide)') && t.textContent.toLowerCase().indexOf(q) < 0); });
  }
  function expandAll(on) { var b = body(); if (!b) return; b.querySelectorAll('.la-x.has-det').forEach(function (x) { x.classList.toggle('open', on); }); b.querySelectorAll('.la-call').forEach(function (c) { c.classList.toggle('collapsed', !on); }); b.querySelectorAll('.la-turn').forEach(function (t) { t.classList.toggle('collapsed', !on); }); }
  function wire() {
    var b = body();
    if (b && !b.__laWired) { b.__laWired = true; b.addEventListener('click', onBodyClick); b.addEventListener('scroll', function () { b.__stick = nearBottom(b); }, { passive: true }); }
    function w(id, fn) { var n = $(id); if (n && !n._wired) { n._wired = true; n.onclick = fn; } }
    w('laClear', function () { if (confirm('¿Vaciar el registro de actividad de esta conversación?')) clearAll(); });
    w('laDownload', function () { download('md'); }); w('laJson', function () { download('json'); });
    w('laClose', close); w('laReopen', open); w('laToggleTop', toggle);
    w('laExpand', function () { expandAll(true); }); w('laCollapse', function () { expandAll(false); });
    var f = $('laFilter'); if (f && !f._wired) { f._wired = true; f.addEventListener('click', function (e) { var btn = e.target.closest('button[data-f]'); if (!btn) return; f.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === btn); }); var bb = body(); if (bb) { bb.dataset.filter = btn.dataset.f; applyFilter(); } }); }
    var q = $('laFind'); if (q && !q._wired) { q._wired = true; var tmr = 0; q.addEventListener('input', function () { clearTimeout(tmr); tmr = setTimeout(function () { var bb = body(); if (bb) { bb.dataset.q = q.value.trim(); applyFilter(); } }, 120); }); q.addEventListener('keydown', function (e) { if (e.key === 'Escape') { q.value = ''; q.dispatchEvent(new Event('input')); } }); }
    var wl = $('laWarnLong'); if (wl && !wl._wired) { wl._wired = true; try { wl.checked = localStorage.getItem('bytgon_warn_long_tools') === '1'; } catch (e) {} wl.onchange = function () { try { localStorage.setItem('bytgon_warn_long_tools', wl.checked ? '1' : '0'); } catch (e) {} }; }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  setInterval(wire, 1500);

  /* ====================== lectura para el chat ====================== */
  function getCurrentLabel() { return curLabel; }
  function getStepProgress() { var t = cur; if (!t) return { iter: 0, max: 2, tools: 0 }; return { iter: t.stepIter || 0, max: t.stepMax || 2, tools: Object.keys(t.tools).length }; }
  function getCurrentTurnId() { return cur ? (isNaN(Number(cur.id)) ? cur.id : Number(cur.id)) : 0; }
  function getCurrentTurnUid() { return cur ? cur.uid : null; }
  function getCurrentToolCount() { return cur ? Object.keys(cur.tools).length : 0; }
  function getCurrentTurnNode() { return cur ? turnNode(cur) : null; }
  function hasTurn(uid) { return !!(uid && byUid[uid]); }
  function lastTurnEvents() { if (!cur) return []; return Object.keys(cur.tools).map(function (k) { var it = cur.tools[k]; return { name: it.name, sub: it.ended ? resultSummary(it.name, it.result) : argsSummary(it.args), status: it.status === 'err' ? 'error' : it.status === 'run' ? 'running' : 'ok' }; }); }
  function onUpdate(fn) { listeners.push(fn); return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }

  window.LA = { beginTurn: beginTurn, setTurnUid: setTurnUid, context: context, phase: phase, usage: usage, assistant: assistant, toolStart: toolStart, toolEnd: toolEnd, notice: notice, error: error, endTurn: endTurn, progress: progress,
    open: open, close: close, toggle: toggle, clearAll: clearAll, download: download, snapshot: snapshot, loadFromJSON: loadFromJSON, rebuildFromMessages: rebuildFromMessages, restoreConversation: restoreConversation,
    getCurrentLabel: getCurrentLabel, getStepProgress: getStepProgress, getCurrentTurnId: getCurrentTurnId, getCurrentTurnUid: getCurrentTurnUid, getCurrentToolCount: getCurrentToolCount, getCurrentTurnNode: getCurrentTurnNode, hasTurn: hasTurn,
    lastTurnEvents: lastTurnEvents, onUpdate: onUpdate, wire: wire, scrollToTurn: scrollToTurn, applyFilter: applyFilter, expandAll: expandAll, _turns: function () { return turns; } };
})();

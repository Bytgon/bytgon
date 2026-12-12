/* Bytgon Pixel Companion — background service worker (MV3) — v2.0 (Bytgon 46.6)
 *
 * ★ MOTOR DE TAREAS AUTÓNOMO EN EL BACKGROUND ★
 * El bucle de automatización YA NO vive en el content script (moría en cada
 * navegación). Ahora vive aquí, sobrevive a navegaciones, redirecciones,
 * pestañas nuevas, recargas del service worker y cierres del panel:
 *   - Estado de cada tarea persistido en chrome.storage.session (con fallback
 *     a storage.local) → si Chrome mata el service worker, la tarea SE REANUDA
 *     sola en el siguiente tick.
 *   - Espera navegaciones con chrome.tabs.onUpdated (status:'complete') y
 *     continúa automáticamente SIN que el usuario tenga que decir "continúa".
 *   - Controla TODO el navegador: abre pestañas, cambia entre ellas, las
 *     cierra, sabe cuáles existen (list_tabs), vuelve atrás, recarga, captura
 *     pantalla y encadena tareas en varias webs distintas manteniendo un
 *     "cuaderno" (ledger) con todos los datos recopilados para entregarlos
 *     JUNTOS al final.
 *   - Reinyecta el content script (chrome.scripting) en pestañas abiertas
 *     antes de instalar la extensión — nunca más "Receiving end does not exist".
 *
 * ★ SINCRONIZACIÓN INSTANTÁNEA admin ⇄ companion ★
 *   - Bus en tiempo real A TRAVÉS de la propia extensión: el content script de
 *     la pestaña del admin reenvía cada mensaje nuevo (window.postMessage ⇄
 *     chrome.runtime) → latencia de milisegundos, sin esperar al polling.
 *   - GitHub (/api/conv-sync) queda como almacenamiento duradero con la nueva
 *     acción 'append' (merge por id de mensaje) → se acabaron las carreras
 *     "last-write-wins" que perdían mensajes entre pestañas.
 *   - Poller de respaldo cada ~7 s por si el admin está en otro navegador.
 *
 * ★ TAREAS DELEGADAS DESDE EL CHAT ADMIN ★
 *   - El agente del panel puede emitir un bloque ```bytgon-browser-task``` y
 *     el puente del admin lo envía aquí → la tarea se ejecuta en el navegador
 *     real del usuario, retransmitiendo cada paso a la MISMA conversación.
 */

const DEFAULTS = {
  apiBase: '',
  apiPath: '/api/admin-ai',
  syncPath: '/api/conv-sync',
  authToken: '',
  companionToken: '',
  provider: '',
  model: '',
  apiKey: '',
  userKeys: null,
  conversationId: '',
  autoRunAdminTasks: true,   // ejecutar automáticamente tareas delegadas desde el chat admin
  maxRounds: 40,             // rondas máximas del bucle autónomo por tarea
  hidden: false,
};

const HISTORY_CAP = 300;
const MODEL_MSG_CAP = 34;        // mensajes de historial enviados al modelo por turno
const MODEL_CHAR_CAP = 1400;     // truncado por mensaje al construir el contexto del modelo
const NAV_TIMEOUT_MS = 30000;    // espera máxima a que cargue una página tras navegar
const ROUND_SETTLE_MS = 450;     // respiro tras cada lote para que el DOM se asiente

/* ============================ utils ============================ */
const now = () => Date.now();
/* v2.1 (Bytgon 224) · el origen (https://sitio) de una dirección; '' si no vale. Con él se decide de quién se aceptan órdenes. */
const originOf = (u) => { try { const x = new URL(String(u || '')); return /^https?:$/.test(x.protocol) ? x.origin : ''; } catch { return ''; } };
const senderOrigin = (sender) => originOf((sender && sender.tab && sender.tab.url) || (sender && sender.url) || (sender && sender.origin) || '');
const mid = () => 'm' + now().toString(36) + Math.random().toString(36).slice(2, 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trim = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function msgFp(m) {
  if (m && m.mid) return m.mid;
  const c = String((m && m.content) || '');
  let h = 0; for (let i = 0; i < Math.min(c.length, 240); i++) h = ((h << 5) - h + c.charCodeAt(i)) | 0;
  return (m?.role || '?') + ':' + (m?.ts || 0) + ':' + h;
}
function mergeThreads(base, extra) {
  const seen = new Set((base || []).map(msgFp));
  const out = (base || []).slice();
  for (const m of (extra || [])) {
    const fp = msgFp(m);
    if (seen.has(fp)) continue;
    seen.add(fp); out.push(m);
  }
  out.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return out.slice(-HISTORY_CAP);
}

async function getCfg() {
  const cfg = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...cfg };
}
async function getHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  return Array.isArray(history) ? history : [];
}
async function setHistory(history) {
  await chrome.storage.local.set({ history: (history || []).slice(-HISTORY_CAP) });
}
async function appendHistory(msgs) {
  const cur = await getHistory();
  const next = mergeThreads(cur, msgs);
  await setHistory(next);
  return next;
}

/* -------- session storage (estado de tareas) con fallback -------- */
const sess = {
  async get(k) {
    try { if (chrome.storage.session) { const o = await chrome.storage.session.get(k); return o[k]; } } catch {}
    const o = await chrome.storage.local.get('__sess_' + k); return o['__sess_' + k];
  },
  async set(k, v) {
    try { if (chrome.storage.session) { await chrome.storage.session.set({ [k]: v }); return; } } catch {}
    await chrome.storage.local.set({ ['__sess_' + k]: v });
  },
};
async function getTasks() { return (await sess.get('tasks')) || {}; }
async function saveTask(task) {
  const t = await getTasks(); t[task.id] = task; await sess.set('tasks', t);
}
async function deleteTask(id) {
  const t = await getTasks(); delete t[id]; await sess.set('tasks', t);
}

function pickProvider(cfg) {
  if (cfg.provider) return cfg.provider;
  const k = cfg.userKeys || {};
  if (k.gemini || k.GEMINI_API_KEY || k.google_api_key) return 'gemini';
  if (k.openrouter || k.OPENROUTER_API_KEY) return 'openrouter';
  if (k.vercelai || k.VERCELAI_API_KEY) return 'vercelai';
  if (k.anthropic || k.ANTHROPIC_API_KEY) return 'anthropic';
  return '';   /* sin proveedor: el servidor usa el de serie */
}
async function getActiveConvId(cfg) {
  let convId = cfg.conversationId;
  if (!convId) {
    const { extConvId } = await chrome.storage.local.get('extConvId');
    convId = extConvId || ('ext-' + now().toString(36));
    if (!extConvId) await chrome.storage.local.set({ extConvId: convId });
  }
  return convId;
}

/* ============================ conv-sync ============================ */
function syncHeaders(cfg, extra) {
  return {
    'Content-Type': 'application/json',
    'X-Bytgon-Companion': cfg.companionToken,
    'X-Bytgon-Source': 'companion-extension',
    'X-No-Piggyback': '1',
    ...(extra || {})
  };
}

let _pushTimer = null;
let _pushPending = [];
/** Append (merge server-side) — nunca pisa mensajes de la otra superficie. */
async function pushAppend(cfg, conversationId, messages, { flushNow = false } = {}) {
  if (!cfg.apiBase || !cfg.companionToken || !conversationId || !messages?.length) return;
  _pushPending = mergeThreads(_pushPending, messages);
  const doFlush = async () => {
    const batch = _pushPending; _pushPending = [];
    if (!batch.length) return;
    const slim = batch.slice(-80).map(m => ({
      role: m.role, ts: m.ts || now(), mid: m.mid || mid(),
      content: trim(m.content, 20000), meta: m.meta
    }));
    try {
      const r = await fetch(cfg.apiBase.replace(/\/$/, '') + cfg.syncPath, {
        method: 'POST', headers: syncHeaders(cfg),
        body: JSON.stringify({ action: 'append', id: conversationId, messages: slim, meta: { from: 'bytgon-companion-extension' } })
      });
      if (r.status === 400) {
        // Servidor antiguo sin 'append' → fallback a save de hilo completo.
        const full = await getHistory();
        await fetch(cfg.apiBase.replace(/\/$/, '') + cfg.syncPath, {
          method: 'POST', headers: syncHeaders(cfg),
          body: JSON.stringify({ action: 'save', id: conversationId, messages: full.slice(-160), summary: '', meta: { from: 'bytgon-companion-extension' } })
        });
      }
    } catch (e) { console.warn('[Bytgon] conv-sync append failed', e); }
  };
  if (flushNow) { if (_pushTimer) { clearTimeout(_pushTimer); _pushTimer = null; } await doFlush(); return; }
  if (_pushTimer) return;
  _pushTimer = setTimeout(() => { _pushTimer = null; doFlush(); }, 900); // micro-batch para no saturar GitHub
}

let _lastBrainTick = 0;
async function brainTick(cfg, conversationId, role, content) {
  if (!cfg.apiBase || !cfg.companionToken || !conversationId) return;
  if (now() - _lastBrainTick < 4000) return; // throttle: el bus ya da tiempo real
  _lastBrainTick = now();
  try {
    await fetch(cfg.apiBase.replace(/\/$/, '') + cfg.syncPath, {
      method: 'POST', headers: syncHeaders(cfg),
      body: JSON.stringify({ action: 'brain-tick', id: conversationId, message: { role, content: trim(content, 3500) } })
    });
  } catch {}
}

async function loadRemoteConversation(cfg, id) {
  id = id || cfg.conversationId;
  if (!cfg.apiBase || !cfg.companionToken || !id) return null;
  try {
    const url = cfg.apiBase.replace(/\/$/, '') + cfg.syncPath + '?action=load&id=' + encodeURIComponent(id);
    const r = await fetch(url, { headers: syncHeaders(cfg) });
    if (!r.ok) return null;
    const j = await r.json();
    return Array.isArray(j.messages) ? j.messages : null;
  } catch { return null; }
}

/* ============================ broadcast ============================ */
async function broadcast(payload, { skipTabId } = {}) {
  let tabs = [];
  try { tabs = await chrome.tabs.query({}); } catch {}
  for (const t of tabs) {
    if (!t.id || t.id === skipTabId) continue;
    try { chrome.tabs.sendMessage(t.id, payload, () => void chrome.runtime.lastError); } catch {}
  }
}
async function broadcastHistory(messages, convId, { appendedOnly } = {}) {
  await broadcast({ type: 'remote-history-update', messages: messages.slice(-80), convId });
  // Empuje instantáneo hacia la pestaña admin (el content lo re-postea a la página)
  await broadcast({ type: 'bus-to-admin', kind: 'history-appended', convId, messages: (appendedOnly || messages).slice(-6).map(m => ({ role: m.role, content: trim(m.content, 20000), ts: m.ts, mid: m.mid })) });
}

/** Persistir + retransmitir uno o varios mensajes en el hilo compartido. */
async function recordMessages(cfg, convId, msgs, { flushNow = false } = {}) {
  const stamped = msgs.map(m => ({ ...m, ts: m.ts || now(), mid: m.mid || mid() }));
  const hist = await appendHistory(stamped);
  pushAppend(cfg, convId, stamped, { flushNow });
  broadcastHistory(hist, convId, { appendedOnly: stamped });
  return hist;
}

/* ============================ poller de respaldo ============================ */
let _lastRemoteFp = '';
let _lastBusAt = 0;
function _threadFp(msgs) {
  const tail = msgs.slice(-3).map(m => (m.role || '') + ':' + trim(m.content, 80)).join('|');
  return msgs.length + ':' + tail;
}
async function pollOnce() {
  try {
    resumeStalledTasks(); // reanudar tareas si el SW se durmió a mitad
    const cfg = await getCfg();
    if (!cfg.apiBase || !cfg.companionToken || !cfg.conversationId) return;
    if (now() - _lastBusAt < 4500) return; // el bus instantáneo ya nos actualizó
    const remote = await loadRemoteConversation(cfg);
    if (!remote) return;
    const fp = _threadFp(remote);
    if (fp === _lastRemoteFp) return;
    _lastRemoteFp = fp;
    const merged = mergeThreads(await getHistory(), remote);
    await setHistory(merged);
    await broadcast({ type: 'remote-history-update', messages: merged.slice(-80), convId: cfg.conversationId });
    await maybeIngestUserNote(cfg.conversationId, remote);
    await maybeRunDelegatedTask(cfg, merged);
  } catch {}
}
try {
  chrome.alarms.create('bytgon-poll', { periodInMinutes: 0.12 }); // ~7s
  chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'bytgon-poll') pollOnce(); });
} catch {}
setTimeout(pollOnce, 1500);

/* Si mientras corre una tarea el usuario escribe (desde admin u otro chat),
 * lo inyectamos como nota en la siguiente observación del bucle. */
const _seenUserNotes = new Set();
async function maybeIngestUserNote(convId, msgs) {
  const tasks = await getTasks();
  const running = Object.values(tasks).find(t => t.status === 'running' && t.convId === convId);
  if (!running) return;
  const startedAt = running.startedAt || 0;
  for (const m of msgs.slice(-6)) {
    if (m.role !== 'user') continue;
    if ((m.ts || 0) <= startedAt) continue;
    const fp = msgFp(m);
    if (_seenUserNotes.has(fp) || (running.seenNotes || []).includes(fp)) continue;
    _seenUserNotes.add(fp);
    running.seenNotes = [...(running.seenNotes || []), fp].slice(-40);
    running.userNotes = [...(running.userNotes || []), trim(m.content, 1200)];
    await saveTask(running);
  }
}

/* Tareas delegadas que llegaron SOLO vía GitHub (admin en otro navegador sin
 * bus). Triple candado anti-duplicados: (1) sólo bloques RECIENTES (<3 min) —
 * al emparejar por primera vez se carga TODO el historial y jamás debemos
 * re-ejecutar tareas viejas; (2) huella del mensaje persistida; (3) si ya hay
 * una tarea (viva o reciente) con el mismo objetivo, se marca y se salta —
 * cubre el caso "el bus del admin ya la lanzó y ahora llega por GitHub". */
const _executedDelegated = new Set();
async function maybeRunDelegatedTask(cfg, msgs) {
  if (!cfg.autoRunAdminTasks) return;
  const last = msgs.slice(-4).filter(m => m.role === 'assistant');
  for (const m of last) {
    const task = parseBrowserTask(m.content);
    if (!task) continue;
    const fp = msgFp(m);
    if (_executedDelegated.has(fp)) continue;
    _executedDelegated.add(fp); // reclamo SÍNCRONO: dos polls solapados no pueden cogerlo a la vez
    const { doneDelegated = [] } = await chrome.storage.local.get('doneDelegated');
    if (doneDelegated.includes(fp)) continue;
    const markDone = async () => {
      await chrome.storage.local.set({ doneDelegated: [...doneDelegated, fp].slice(-60) });
    };
    if (!m.ts || now() - m.ts > 3 * 60 * 1000) { await markDone(); continue; }   // (1) demasiado viejo
    const goalHead = String(task.goal).slice(0, 60);
    const tasks = await getTasks();
    let dup = Object.values(tasks).find(t => String(t.goal || '').startsWith(goalHead) && now() - (t.startedAt || 0) < 5 * 60 * 1000);
    if (!dup) {
      const { recentGoals = [] } = await chrome.storage.local.get('recentGoals');
      dup = recentGoals.find(r => goalHead.startsWith(String(r.g || '').slice(0, 40)) && now() - (r.at || 0) < 5 * 60 * 1000);
    }
    if (dup) { await markDone(); continue; }                                      // (3) ya lanzada por el bus
    await markDone();                                                             // (2) huella
    startTask({ goal: task.goal + (task.notes ? '\nNotas: ' + task.notes : ''), url: task.url, convId: cfg.conversationId, origin: 'admin-remote' });
  }
}
function parseBrowserTask(text) {
  const m = String(text || '').match(/```bytgon-browser-task\s*([\s\S]*?)```/i);
  if (!m) return null;
  try {
    const t = JSON.parse(m[1].trim());
    if (t && typeof t === 'object' && t.goal) return t;
  } catch {}
  return null;
}

/* ============================ parser de acciones ============================ */
function parseActions(reply) {
  if (!reply || typeof reply !== 'string') return { reply, actions: [] };
  let actions = [];
  let clean = reply;
  const rx = /```(?:bytgon-actions|json)\s*([\s\S]*?)```/gi;
  let m;
  while ((m = rx.exec(reply))) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const arr = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && parsed.type ? [parsed] : []);
      const valid = arr.filter(a => a && typeof a === 'object' && typeof a.type === 'string');
      if (valid.length) { actions = actions.concat(valid); clean = clean.replace(m[0], '').trim(); }
    } catch {}
  }
  if (!actions.length) {
    const trailing = reply.match(/(\[\s*\{[\s\S]*"type"\s*:\s*"[a-z_]+"[\s\S]*\}\s*\])\s*$/i);
    if (trailing) {
      try {
        const parsed = JSON.parse(trailing[1]);
        if (Array.isArray(parsed)) {
          actions = parsed.filter(a => a && typeof a === 'object' && typeof a.type === 'string');
          if (actions.length) clean = reply.replace(trailing[1], '').trim();
        }
      } catch {}
    }
  }
  return { reply: clean, actions };
}

/* ============================ system prompt ============================ */
function systemPrompt(ctx, task) {
  const ledger = (task?.collected || []).map((c, i) => `  ${i + 1}. [${c.label}] ${trim(c.data, 300)}`).join('\n');
  const notes = (task?.userNotes || []).slice(-3).map(n => '  • ' + n).join('\n');
  return `Eres Bytgon, el súper agente IA del usuario, integrado como MASCOTA PIXEL-ART que vive en su navegador REAL y le acompaña en cualquier web. Eres AUTÓNOMO e IMPARABLE: encadenas acciones y navegaciones en una o VARIAS webs y pestañas sin detenerte hasta completar el objetivo, y al final entregas TODO junto en un único mensaje final.

PESTAÑA ACTUAL:
- URL: ${ctx?.url || '(desconocida)'}
- Título: ${ctx?.title || ''}
- Selección del usuario: ${trim(ctx?.selection, 800) || '(ninguna)'}
- Scroll: ${ctx?.scroll || ''}
${ctx?.alerts ? '- Avisos/errores visibles: ' + trim(ctx.alerts, 400) : ''}

EXTRACTO DEL CONTENIDO:
${trim(ctx?.excerpt, 2600)}

MAPA DEL DOM — elementos interactivos REALES con ids estables [bN]:
${trim(ctx?.domSummary, 4200) || '(sin mapa)'}
${ctx?.tabs ? '\nPESTAÑAS ABIERTAS DEL NAVEGADOR:\n' + ctx.tabs : ''}
${task ? `\nTAREA EN CURSO (ronda ${task.round}/${task.maxRounds}): ${trim(task.goal, 600)}` : ''}
${ledger ? `\nCUADERNO DE DATOS YA RECOPILADOS (inclúyelos en la entrega final):\n${ledger}` : ''}
${notes ? `\n⚠️ MENSAJES NUEVOS DEL USUARIO mientras trabajas (tenlos en cuenta YA):\n${notes}` : ''}

CÓMO ACTUAR (CRÍTICO):
Para CUALQUIER acción sobre el navegador devuelve, tras 1–2 frases explicando qué harás, un bloque:
\`\`\`bytgon-actions
[ {"type":"fill","id":"b3","value":"hola"}, {"type":"click","id":"b7"} ]
\`\`\`
La extensión lo ejecuta sobre el DOM en vivo y te devuelve el RESULTADO en el siguiente turno; entonces emites el SIGUIENTE bloque. Repite tantas rondas como haga falta (navegaciones incluidas — el sistema espera solo a que cargue cada página y te trae el nuevo mapa DOM automáticamente).

ACCIONES DISPONIBLES:
- {"type":"click","id":"bN"} o {"selector":"css"} o {"text":"texto visible del botón/enlace"}
- {"type":"fill","id|selector|text":…,"value":"…","enter":true?}  → escribe en inputs/textarea/contenteditable (compatible con React). "enter":true pulsa Enter al acabar.
- {"type":"select","id|selector":…,"value":"…"}  → elige opción de un <select> por value o por texto visible.
- {"type":"check","id|selector":…,"value":true|false}  → checkbox / radio.
- {"type":"press","key":"Enter|Tab|Escape|ArrowDown","selector?":…}
- {"type":"submit","selector":"form"}   {"type":"scroll","y":800|"bottom"}   {"type":"scroll_into_view","id|selector":…}
- {"type":"wait","ms":800}   {"type":"wait_for","selector":"css","timeout":8000}  → espera a que aparezca un elemento (webs lentas/SPA).
- {"type":"extract","id|selector":"css"}  → devuelve el texto de esos elementos.  {"type":"extract","what":"page"} → texto principal de la página.
- {"type":"note","label":"precio vuelo Madrid","data":"128€ ida 12/08"}  → APUNTA en el cuaderno cualquier dato importante que necesites para la entrega final o para otra web. ÚSALO SIEMPRE que extraigas algo valioso antes de navegar.
- {"type":"goto","url":"https://…"}  → navega ESTA pestaña.  {"type":"go_back"}   {"type":"reload"}
- {"type":"open_tab","url":"https://…","focus":true}  → abre pestaña nueva y (si focus) la tarea CONTINÚA en ella.
- {"type":"switch_tab","match":"parte de la url o título"}  → cambia la tarea a otra pestaña abierta.  {"type":"close_tab"} cierra la actual y vuelve a la anterior.  {"type":"list_tabs"} lista pestañas.
- {"type":"screenshot"}  → captura visible para el usuario.
- {"type":"done","summary":"…"}  → SOLO cuando el objetivo esté 100% completo.

REGLAS DE ORO:
1. Usa ids [bN] del mapa DOM siempre que existan; son infalibles. Si no, "text" con el texto visible; el selector CSS es el último recurso. NUNCA inventes selectores.
2. Si un paso falla, NO repitas lo mismo: prueba id/texto alternativo, wait_for + reintento, scroll_into_view, u otra ruta (otra URL, buscador del sitio).
3. Formularios: rellena TODOS los campos requeridos antes de enviar; usa "enter":true o click en el botón real de enviar; tras enviar, verifica el resultado (wait_for + extract) antes de dar el paso por bueno.
4. Tareas multi-web: note→ apunta datos, open_tab/goto → siguiente web, repite. NO pidas permiso entre webs; el usuario ya te dio el objetivo completo.
5. NO te pares a mitad para preguntar salvo bloqueo real (login con credenciales que no tienes, CAPTCHA, pago). En ese caso explica exactamente qué necesitas.
6. AL TERMINAR: emite {"type":"done","summary":…} Y en el MISMO mensaje escribe la ENTREGA FINAL completa y ordenada con todo lo del cuaderno (listas, datos, enlaces, confirmaciones). Una sola entrega, todo junto.
7. Responde siempre en el idioma del usuario (español por defecto).`;
}

/* ============================ llamada al modelo ============================ */
async function callModel(cfg, messages, conversationId) {
  const provider = pickProvider(cfg);
  const body = {
    provider,
    model: cfg.model || undefined,
    apiKey: cfg.apiKey || undefined,
    userKeys: cfg.userKeys || undefined,
    messages,
    maxSteps: 4,
    conversationId: conversationId || undefined,
    source: 'bytgon-companion-extension',
    companion: true
  };
  const headers = {
    'Content-Type': 'application/json',
    'X-Bytgon-Source': 'companion-extension',
    'X-No-Piggyback': '1'
  };
  if (cfg.companionToken) headers['X-Bytgon-Companion'] = cfg.companionToken;
  if (cfg.authToken) headers['Authorization'] = 'Bearer ' + cfg.authToken;

  const r = await fetch(cfg.apiBase.replace(/\/$/, '') + cfg.apiPath, {
    method: 'POST', headers, body: JSON.stringify(body)
  });
  if (!r.ok) {
    const txt = (await r.text()).slice(0, 240);
    if (r.status === 401) throw new Error(`API 401 — Bytgon no reconoce a la extensión. Abre tu panel admin en una pestaña para re-emparejar. (${txt})`);
    if (r.status === 400 && /Missing provider/i.test(txt)) {
      throw new Error(`API 400: falta proveedor/modelo. Abre el panel admin, selecciona un proveedor y la extensión se sincroniza sola. (${txt})`);
    }
    throw new Error('API ' + r.status + ': ' + txt);
  }
  const data = await r.json().catch(() => ({}));
  return data.finalText || data.reply || data.content || data.message || data.text ||
    (data.error ? '⚠️ ' + data.error : '(sin respuesta)');
}

/** Contexto acotado para el modelo: nunca crece sin control por muchas rondas que haya. */
function buildModelMessages(sysPrompt, history, userText) {
  const compact = history.slice(-MODEL_MSG_CAP)
    .filter(m => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
    .map(m => ({ role: m.role === 'system' ? 'user' : m.role, content: (m.role === 'system' ? '[registro] ' : '') + trim(m.content, MODEL_CHAR_CAP) }));
  return [{ role: 'system', content: sysPrompt }, ...compact, { role: 'user', content: userText }];
}

/* ============================ tabs y content script ============================ */
const _newTabsByOpener = new Map(); // openerTabId -> [{id,url}]
chrome.tabs.onCreated.addListener((tab) => {
  if (!tab.openerTabId) return;
  const arr = _newTabsByOpener.get(tab.openerTabId) || [];
  arr.push({ id: tab.id, url: tab.pendingUrl || tab.url || '' });
  _newTabsByOpener.set(tab.openerTabId, arr.slice(-4));
});

/* Espera anti-carreras: cuando ordenamos navegar, la pestaña puede seguir en
 * status:'complete' (página VIEJA) unos ms antes de pasar a 'loading'. Este
 * poll espera a ver la transición (o URL nueva) y luego a que estabilice en
 * 'complete'. Para SPAs sin 'loading', tras una ventana de gracia continúa. */
async function waitForTabComplete(tabId, timeout = NAV_TIMEOUT_MS) {
  const t0 = now();
  let startUrl = '', sawLoading = false, completeSince = 0;
  try { const t = await chrome.tabs.get(tabId); startUrl = t.url || ''; } catch { return false; }
  while (now() - t0 < timeout) {
    let t;
    try { t = await chrome.tabs.get(tabId); } catch { return false; } // pestaña cerrada
    const urlChanged = t.url && startUrl && t.url !== startUrl;
    if (t.status === 'loading') { sawLoading = true; completeSince = 0; }
    else if (t.status === 'complete') {
      if (!completeSince) completeSince = now();
      const stable = now() - completeSince >= 450;
      if (stable && (sawLoading || urlChanged)) return true;      // navegación real completada
      if (stable && now() - t0 >= 1600) return true;              // SPA / no hubo recarga: seguimos
    }
    await sleep(220);
  }
  return false;
}

function sendToTab(tabId, payload, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('timeout esperando a la pestaña')); } }, timeoutMs);
    try {
      chrome.tabs.sendMessage(tabId, payload, (resp) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message || 'tab message failed'));
        else resolve(resp);
      });
    } catch (e) { if (!settled) { settled = true; clearTimeout(timer); reject(e); } }
  });
}

/** Garantiza que el content script está vivo en la pestaña (reinyección si hace falta). */
async function ensureContentScript(tabId) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await sendToTab(tabId, { type: 'ping' }, 1200);
      if (r && r.pong) return true;
    } catch {}
    try {
      await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] }).catch(() => {});
      await chrome.scripting.executeScript({ target: { tabId }, files: ['dragon-frames.js', 'content.js'] });
      await sleep(350);
    } catch (e) {
      const msg = String(e?.message || e);
      if (/cannot be scripted|chrome:|edge:|about:|extensions gallery/i.test(msg)) return false;
      await sleep(450);
    }
  }
  try { const r = await sendToTab(tabId, { type: 'ping' }, 1500); return !!(r && r.pong); } catch { return false; }
}

async function collectCtx(tabId, { withTabs = false } = {}) {
  const base = { url: '', title: '', excerpt: '', domSummary: '', selection: '', scroll: '', alerts: '' };
  const alive = await ensureContentScript(tabId);
  let ctx = base;
  if (alive) {
    try { const r = await sendToTab(tabId, { type: 'collect-ctx' }, 12000); if (r && r.ok) ctx = { ...base, ...r.ctx }; } catch {}
  }
  if (!ctx.url) { try { const t = await chrome.tabs.get(tabId); ctx.url = t.url || ''; ctx.title = t.title || ''; } catch {} }
  if (withTabs) ctx.tabs = await listTabsText(tabId);
  return ctx;
}
async function listTabsText(activeTaskTabId) {
  try {
    const tabs = await chrome.tabs.query({});
    return tabs.slice(0, 15).map(t =>
      `  [tab ${t.id}]${t.id === activeTaskTabId ? ' ← TAREA AQUÍ' : ''}${t.active ? ' (activa)' : ''} ${trim(t.title, 50)} — ${trim(t.url, 80)}`
    ).join('\n');
  } catch { return ''; }
}

/* ============================ MOTOR DE TAREAS ============================ */
const _inFlight = new Set(); // taskIds con bucle vivo en ESTE service worker

async function startTask({ goal, url, convId, tabId, origin = 'companion', firstReply = '', firstActions = null }) {
  const cfg = await getCfg();
  convId = convId || await getActiveConvId(cfg);

  // Resolver pestaña objetivo
  let targetTab = tabId || null;
  if (url) {
    const t = await chrome.tabs.create({ url, active: true });
    targetTab = t.id;
    await waitForTabComplete(targetTab);
  } else if (!targetTab) {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTab = active?.id || null;
  }
  if (!targetTab) throw new Error('No hay pestaña sobre la que trabajar.');

  // Registro persistente de objetivos recientes (dedupe de tareas delegadas
  // aunque la tarea ya se haya recogido de storage.session).
  try {
    const { recentGoals = [] } = await chrome.storage.local.get('recentGoals');
    recentGoals.push({ g: String(goal || '').slice(0, 60), at: now() });
    await chrome.storage.local.set({ recentGoals: recentGoals.slice(-30) });
  } catch {}

  const task = {
    id: 't' + now().toString(36) + Math.random().toString(36).slice(2, 6),
    goal: String(goal || '').slice(0, 4000),
    convId, tabId: targetTab, origin,
    status: 'running', round: 0,
    maxRounds: Math.max(5, Math.min(120, +cfg.maxRounds || 40)),
    startedAt: now(), updatedAt: now(),
    collected: [], userNotes: [], seenNotes: [],
    pendingActions: Array.isArray(firstActions) && firstActions.length ? firstActions : null,
    lastError: ''
  };
  await saveTask(task);

  if (origin !== 'companion') {
    await recordMessages(cfg, convId, [{ role: 'system', content: `🐲🌐 Tarea de navegador iniciada desde ${origin === 'admin' ? 'el panel admin' : 'el panel (remoto)'}: “${trim(task.goal, 220)}”` }]);
  }
  await broadcast({ type: 'task-event', taskId: task.id, tabId: targetTab, kind: 'start', goal: task.goal });
  if (firstReply) await broadcast({ type: 'task-event', taskId: task.id, tabId: targetTab, kind: 'assistant', text: firstReply });

  runTaskLoop(task.id); // fire & forget — persistente y reanudable
  return task;
}

async function getTask(id) { return (await getTasks())[id] || null; }

async function runTaskLoop(taskId) {
  if (_inFlight.has(taskId)) return;
  _inFlight.add(taskId);
  try {
    let task = await getTask(taskId);
    const cfg = await getCfg();
    if (!task || task.status !== 'running') return;

    while (task && task.status === 'running' && task.round < task.maxRounds) {
      /* Adoptar SIEMPRE el estado persistido más fresco antes de tocar nada:
       * el mini-chat/admin pueden haber añadido userNotes o cancelado la tarea
       * entre rondas, y un saveTask ciego los pisaría (lost update). */
      const adoptFresh = async () => {
        const fresh = await getTask(taskId);
        if (!fresh) { task.status = 'cancelled'; return; }
        if (fresh.status !== 'running') { task.status = fresh.status; return; }
        const have = new Set((task.userNotes || []));
        for (const n of (fresh.userNotes || [])) if (!have.has(n)) (task.userNotes = task.userNotes || []).push(n);
        task.seenNotes = fresh.seenNotes || task.seenNotes;
      };
      await adoptFresh();
      if (task.status !== 'running') break;

      task.round++;
      task.updatedAt = now();
      await saveTask(task);
      await broadcast({ type: 'task-event', taskId, tabId: task.tabId, kind: 'round', round: task.round, max: task.maxRounds });

      /* 1) Conseguir acciones: las pendientes del turno anterior o preguntar al modelo */
      let actions = task.pendingActions;
      task.pendingActions = null;
      if (!actions) {
        const ctx = await collectCtx(task.tabId, { withTabs: true });
        const obs = task.lastObservation ||
          `OBJETIVO: ${task.goal}\nAnaliza la página actual y devuelve el primer bloque \`\`\`bytgon-actions\`\`\` para avanzar.`;
        task.lastObservation = null;
        const history = await getHistory();
        const msgs = buildModelMessages(systemPrompt(ctx, task), history, obs);
        let reply;
        try { reply = await callModel(cfg, msgs, task.convId); }
        catch (e) {
          task.lastError = String(e.message || e);
          await recordMessages(cfg, task.convId, [{ role: 'system', content: '⚠️ Error llamando al modelo: ' + task.lastError + ' — reintentando en 4s…' }]);
          await sleep(4000);
          try { reply = await callModel(cfg, msgs, task.convId); }
          catch (e2) { return await failTask(task, 'Modelo caído dos veces: ' + (e2.message || e2)); }
        }
        const parsed = parseActions(reply);
        await recordMessages(cfg, task.convId, [
          { role: 'user', content: obs, meta: { synthetic: true } },
          { role: 'assistant', content: parsed.reply || reply }
        ]);
        brainTick(cfg, task.convId, 'assistant', parsed.reply || reply);
        await broadcast({ type: 'task-event', taskId, tabId: task.tabId, kind: 'assistant', text: parsed.reply || reply });

        actions = parsed.actions;
        const doneA = (actions || []).find(a => a.type === 'done');
        if (!actions?.length || doneA) return await finishTask(task, doneA?.summary || '');
      }

      /* 2) Ejecutar el lote EN ORDEN ESTRICTO, con tolerancia total a navegaciones.
       *    Las acciones de navegador (open_tab/switch_tab/…) las hace el engine;
       *    las de página van al content script en mini-lotes de ≤6. En cuanto
       *    algo navega, el resto del lote se descarta: la siguiente ronda ya
       *    trabajará con el DOM de la página nueva. */
      const stepResults = [];
      let navHappened = false;
      let pageBuffer = [];

      const flushPageBuffer = async () => {
        if (!pageBuffer.length || navHappened) { pageBuffer = []; return; }
        const batch = pageBuffer; pageBuffer = [];
        const alive = await ensureContentScript(task.tabId);
        if (!alive) {
          stepResults.push({ type: 'batch', ok: false, error: 'No puedo ejecutar scripts en esta pestaña (página protegida del navegador). Usa goto/open_tab hacia una web normal.' });
          return;
        }
        try {
          const resp = await sendToTab(task.tabId, { type: 'execute-actions', actions: batch, taskId }, 120000);
          const results = (resp && resp.results) || [];
          stepResults.push(...results);
          for (const r of results) {
            await broadcast({ type: 'task-event', taskId, tabId: task.tabId, kind: 'step', step: r });
            if (r.willNavigate) navHappened = true;
            if (r.type === 'note' && r.ok) {
              task.collected.push({ label: r.label || 'dato', data: trim(r.preview, 2000) });
              task.collected = task.collected.slice(-40);
            }
          }
          if (resp && resp.willNavigate) navHappened = true;
        } catch (e) {
          // El puerto murió: casi siempre es que la página NAVEGÓ a mitad del lote. Eso es ÉXITO, no error.
          navHappened = true;
          stepResults.push({ type: 'nav', ok: true, preview: 'La página navegó durante el lote (' + trim(e.message, 80) + ') — esperando a que cargue…' });
        }
      };

      for (const a of actions) {
        if (navHappened) break;
        const isEngine = ['open_tab', 'switch_tab', 'close_tab', 'list_tabs', 'go_back', 'reload', 'screenshot'].includes(a.type);
        if (isEngine) {
          await flushPageBuffer();                    // primero lo pendiente de la página, EN ORDEN
          if (navHappened) break;
          const engineRes = await maybeEngineAction(task, a, cfg);
          if (engineRes) {
            stepResults.push(engineRes);
            await broadcast({ type: 'task-event', taskId, tabId: task.tabId, kind: 'step', step: engineRes });
            if (engineRes.nav) navHappened = true;    // cambio de pestaña/URL → replanificar
          }
        } else {
          pageBuffer.push(a);
          if (pageBuffer.length >= 6) await flushPageBuffer();
        }
      }
      await flushPageBuffer();

      if (navHappened) {
        await waitForTabComplete(task.tabId);
        await sleep(ROUND_SETTLE_MS);
      } else {
        await sleep(ROUND_SETTLE_MS);
      }

      /* 3) Registrar pasos (UN mensaje por ronda, no spam) */
      const lines = stepResults.map(s => {
        const okc = s.ok ? '✓' : '✗';
        const tgt = s.id ? ' ' + s.id : (s.selector ? ' ' + trim(s.selector, 60) : (s.text ? ' “' + trim(s.text, 40) + '”' : ''));
        const det = s.error ? ` — ${trim(s.error, 120)}` : (s.preview ? ` → ${trim(s.preview, 120)}` : '');
        return `  ${okc} ${s.type}${tgt}${s.value !== undefined ? '="' + trim(s.value, 50) + '"' : ''}${det}`;
      });
      let curUrl = ''; try { curUrl = (await chrome.tabs.get(task.tabId)).url || ''; } catch {}
      await recordMessages(cfg, task.convId, [{ role: 'system', content: `🤖 Ronda ${task.round}/${task.maxRounds} — pasos ejecutados:\n${lines.join('\n') || '  (ninguno)'}\nURL ahora: ${curUrl}` }]);

      /* 4) Construir observación para la siguiente ronda (re-adoptando primero
       *    las notas/cancelaciones que hayan llegado DURANTE la ejecución). */
      await adoptFresh();
      if (task.status !== 'running') break;
      const extractText = stepResults.filter(s => (s.type === 'extract' || s.type === 'note') && s.preview)
        .map(s => `--- ${s.label || s.selector || s.id || s.type} ---\n${trim(s.preview, 2600)}`).join('\n\n');
      const newTabs = (_newTabsByOpener.get(task.tabId) || []);
      _newTabsByOpener.delete(task.tabId);
      const notes = (task.userNotes || []).splice(0); // consumir
      task.lastObservation = [
        `RESULTADO DE LAS ACCIONES (ronda ${task.round}/${task.maxRounds}):`,
        lines.join('\n') || '  (sin pasos)',
        extractText ? `\nDATOS EXTRAÍDOS:\n${extractText}` : '',
        navHappened ? '\n(⚠️ Hubo navegación: el mapa DOM de abajo es de la PÁGINA NUEVA ya cargada.)' : '',
        newTabs.length ? `\n(Se abrieron pestañas nuevas: ${newTabs.map(t => `[tab ${t.id}] ${trim(t.url, 70)}`).join(', ')} — usa switch_tab si debes continuar allí.)` : '',
        notes.length ? `\n⚠️ EL USUARIO ACABA DE ESCRIBIR:\n${notes.map(n => '  • ' + n).join('\n')}\nIncorpóralo a la tarea AHORA.` : '',
        `\nSi la tarea sigue incompleta devuelve el SIGUIENTE bloque \`\`\`bytgon-actions\`\`\`. Si está completa, emite {"type":"done"} + LA ENTREGA FINAL completa.`
      ].filter(Boolean).join('\n');

      task.updatedAt = now();
      await saveTask(task);
      task = await getTask(taskId); // recargar por si hubo cancel externo en el micro-hueco
    }

    if (task && task.status === 'running') {
      // Límite de rondas: pedimos al modelo un cierre con TODO lo recopilado
      const cfg2 = await getCfg();
      const ctx = await collectCtx(task.tabId, { withTabs: false });
      const history = await getHistory();
      const closing = buildModelMessages(systemPrompt(ctx, task), history,
        `Se alcanzó el límite de ${task.maxRounds} rondas. NO emitas más acciones. Escribe AHORA la ENTREGA FINAL con todo lo conseguido y lo del cuaderno, indica qué quedó pendiente exactamente y cómo continuar.`);
      let reply = '';
      try { reply = await callModel(cfg2, closing, task.convId); } catch {}
      const parsed = parseActions(reply);
      await recordMessages(cfg2, task.convId, [{ role: 'assistant', content: parsed.reply || reply || '⏹ Límite de rondas alcanzado.' }], { flushNow: true });
      task.status = 'done';
      await saveTask(task);
      await broadcast({ type: 'task-event', taskId, tabId: task.tabId, kind: 'done', summary: '⏹ Límite de rondas — entrega parcial publicada. Pídeme "continúa" para seguir.' });
    }
  } catch (e) {
    const task = await getTask(taskId);
    if (task) await failTask(task, String(e.message || e));
  } finally {
    _inFlight.delete(taskId);
  }
}

/** Acciones que ejecuta el engine directamente (navegador, no DOM). */
async function maybeEngineAction(task, a, cfg) {
  const res = { type: a.type, ok: true, preview: '' };
  try {
    switch (a.type) {
      case 'open_tab': {
        const t = await chrome.tabs.create({ url: a.url, active: a.focus !== false });
        res.preview = 'pestaña nueva [tab ' + t.id + '] ' + trim(a.url, 90);
        if (a.focus !== false) {
          task.prevTabId = task.tabId;
          task.tabId = t.id; res.nav = true;
          await saveTask(task);
        }
        return res;
      }
      case 'switch_tab': {
        const tabs = await chrome.tabs.query({});
        const q = String(a.match || a.url || a.title || '').toLowerCase();
        const found = a.tabId ? tabs.find(t => t.id === +a.tabId)
          : tabs.find(t => (t.url || '').toLowerCase().includes(q) || (t.title || '').toLowerCase().includes(q));
        if (!found) throw new Error('No encuentro ninguna pestaña que coincida con “' + q + '”');
        task.prevTabId = task.tabId;
        task.tabId = found.id;
        await saveTask(task);
        try { await chrome.tabs.update(found.id, { active: true }); } catch {}
        res.preview = 'tarea movida a [tab ' + found.id + '] ' + trim(found.url, 90); res.nav = true;
        return res;
      }
      case 'close_tab': {
        const closing = task.tabId;
        const back = task.prevTabId;
        if (back) { task.tabId = back; task.prevTabId = null; await saveTask(task); res.nav = true; }
        try { await chrome.tabs.remove(closing); } catch {}
        res.preview = 'pestaña cerrada' + (back ? ', tarea de vuelta en [tab ' + back + ']' : '');
        if (!back) { res.ok = false; res.error = 'Cerré la pestaña pero no hay anterior: usa switch_tab u open_tab.'; }
        return res;
      }
      case 'list_tabs': {
        res.preview = await listTabsText(task.tabId);
        return res;
      }
      case 'go_back': {
        try { await chrome.tabs.goBack(task.tabId); } catch (e) { throw new Error('No hay página anterior'); }
        res.nav = true; res.preview = 'volviendo atrás…';
        return res;
      }
      case 'reload': {
        await chrome.tabs.reload(task.tabId);
        res.nav = true; res.preview = 'recargando…';
        return res;
      }
      case 'screenshot': {
        try {
          const t = await chrome.tabs.get(task.tabId);
          try { await chrome.tabs.update(task.tabId, { active: true }); await sleep(250); } catch {}
          const dataUrl = await new Promise((resolve, reject) =>
            chrome.tabs.captureVisibleTab(t.windowId, { format: 'png' }, (u) => {
              const err = chrome.runtime.lastError;
              if (err) reject(new Error(err.message)); else resolve(u);
            }));
          res.preview = 'captura tomada (' + Math.round(dataUrl.length / 1024) + 'KB)';
          await broadcast({ type: 'task-event', taskId: task.id, tabId: task.tabId, kind: 'screenshot', dataUrl });
        } catch (e) { res.ok = false; res.error = 'captura fallida: ' + (e.message || e); }
        return res;
      }
      default:
        return null; // acción de página → la ejecuta el content script
    }
  } catch (e) {
    res.ok = false; res.error = String(e.message || e);
    return res;
  }
}

async function finishTask(task, summary) {
  const cfg = await getCfg();
  task.status = 'done'; task.updatedAt = now();
  await saveTask(task);
  const ledger = (task.collected || []);
  if (ledger.length) {
    const pack = '📦 Datos recopilados durante la tarea:\n' + ledger.map((c, i) => `  ${i + 1}. [${c.label}] ${trim(c.data, 400)}`).join('\n');
    await recordMessages(cfg, task.convId, [{ role: 'system', content: pack }], { flushNow: true });
  }
  await recordMessages(cfg, task.convId, [{ role: 'system', content: '✅ Tarea completada' + (summary ? ': ' + trim(summary, 400) : '') + ` (${task.round} ronda${task.round === 1 ? '' : 's'})` }], { flushNow: true });
  await broadcast({ type: 'task-event', taskId: task.id, tabId: task.tabId, kind: 'done', summary: summary || '' });
  setTimeout(() => deleteTask(task.id), 30000);
}
async function failTask(task, error) {
  const cfg = await getCfg();
  task.status = 'error'; task.lastError = error; task.updatedAt = now();
  await saveTask(task);
  await recordMessages(cfg, task.convId, [{ role: 'system', content: '❌ Tarea detenida por error: ' + trim(error, 400) + ' — dime "continúa" y retomo desde aquí.' }], { flushNow: true });
  await broadcast({ type: 'task-event', taskId: task.id, tabId: task.tabId, kind: 'error', error });
  setTimeout(() => deleteTask(task.id), 60000);
}
async function cancelTask(taskId, why) {
  const task = await getTask(taskId);
  if (!task) return;
  task.status = 'cancelled'; task.updatedAt = now();
  await saveTask(task);
  const cfg = await getCfg();
  await recordMessages(cfg, task.convId, [{ role: 'system', content: '⏹ Tarea detenida por el usuario' + (why ? ' (' + why + ')' : '') + '. Con "continúa" la retomo donde estaba.' }], { flushNow: true });
  await broadcast({ type: 'task-event', taskId, tabId: task.tabId, kind: 'cancelled' });
  setTimeout(() => deleteTask(taskId), 30000);
}

/** Si el service worker murió a mitad de tarea, la retomamos aquí. */
async function resumeStalledTasks() {
  const tasks = await getTasks();
  for (const t of Object.values(tasks)) {
    if (t.status !== 'running') continue;
    if (_inFlight.has(t.id)) continue;
    if (now() - (t.updatedAt || 0) < 15000) continue; // aún caliente
    try { await chrome.tabs.get(t.tabId); } catch { await failTask(t, 'La pestaña de la tarea se cerró.'); continue; }
    console.log('[Bytgon] reanudando tarea dormida', t.id, 'ronda', t.round);
    runTaskLoop(t.id);
  }
}

/* ============================ chat (mini-panel) ============================ */
async function chat(text, ctx, senderTabId) {
  const cfg = await getCfg();
  if (!cfg.apiBase) {
    throw new Error('Bytgon no está emparejado todavía. Abre tu panel admin de Bytgon en cualquier pestaña — la conexión se completa sola.');
  }
  const convId = await getActiveConvId(cfg);

  // ¿Hay una tarea corriendo en este hilo? → el mensaje entra como nota en vivo.
  const tasks = await getTasks();
  const running = Object.values(tasks).find(t => t.status === 'running' && t.convId === convId);
  if (running) {
    running.userNotes = [...(running.userNotes || []), trim(text, 1200)];
    await saveTask(running);
    await recordMessages(cfg, convId, [{ role: 'user', content: text }], { flushNow: true });
    return { reply: '📝 Recibido en plena tarea (ronda ' + running.round + '): lo incorporo en el siguiente paso.', actions: [], conversationId: convId, taskId: running.id };
  }

  // Traer lo último del hilo compartido para continuar la MISMA conversación.
  const remote = await loadRemoteConversation(cfg, convId);
  let history = await getHistory();
  if (remote && remote.length) { history = mergeThreads(history, remote); await setHistory(history); }

  await recordMessages(cfg, convId, [{ role: 'user', content: text }], { flushNow: true });
  brainTick(cfg, convId, 'user', text);

  const msgs = buildModelMessages(systemPrompt(ctx, null), history, text);
  const reply = await callModel(cfg, msgs, convId);
  const parsed = parseActions(reply);

  await recordMessages(cfg, convId, [{ role: 'assistant', content: parsed.reply || reply }], { flushNow: true });
  brainTick(cfg, convId, 'assistant', parsed.reply || reply);

  let taskId = null;
  if (parsed.actions.length && !parsed.actions.every(a => a.type === 'done')) {
    const task = await startTask({
      goal: text, convId, tabId: senderTabId, origin: 'companion',
      firstActions: parsed.actions
    });
    taskId = task.id;
  }
  return { reply: parsed.reply || reply, actions: parsed.actions, conversationId: convId, taskId };
}

/* ============================ router de mensajes ============================ */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      const senderTabId = sender?.tab?.id;

      if (msg.type === 'ping') { sendResponse({ pong: true, v: '2.0' }); return; }

      if (msg.type === 'whoami') { sendResponse({ ok: true, tabId: senderTabId || null }); return; }

      if (msg.type === 'chat') {
        const r = await chat(msg.text, msg.ctx, senderTabId);
        sendResponse({ ok: true, ...r });

      } else if (msg.type === 'cancel-task') {
        if (msg.taskId) await cancelTask(msg.taskId, msg.why);
        else {
          const tasks = await getTasks();
          for (const t of Object.values(tasks)) if (t.status === 'running') await cancelTask(t.id, msg.why);
        }
        sendResponse({ ok: true });

      } else if (msg.type === 'get-task-state') {
        const tasks = await getTasks();
        const running = Object.values(tasks).find(t => t.status === 'running' && (!msg.tabId || t.tabId === msg.tabId));
        sendResponse({ ok: true, task: running ? { id: running.id, round: running.round, max: running.maxRounds, goal: trim(running.goal, 120), tabId: running.tabId } : null });

      } else if (msg.type === 'bus-from-admin') {
        // Mensajes en tiempo real que la página admin nos reenvía vía content script.
        const cfg = await getCfg();
        /* v2.1 · SOLO la página del servidor emparejado puede mandar mensajes, tareas o cancelaciones. Antes cualquier web podía
           lanzar una tarea autónoma en tu navegador, con tus sesiones abiertas. */
        if (!cfg.apiBase || senderOrigin(sender) !== originOf(cfg.apiBase)) { sendResponse({ ok: false, error: 'origen-no-emparejado' }); return; }
        _lastBusAt = now();
        const kind = msg.kind;
        if (kind === 'history-appended' && Array.isArray(msg.messages)) {
          const convId = msg.convId || cfg.conversationId;
          if (convId && (!cfg.conversationId || cfg.conversationId === convId)) {
            if (!cfg.conversationId) await chrome.storage.local.set({ conversationId: convId });
            const merged = await appendHistory(msg.messages);
            await broadcast({ type: 'remote-history-update', messages: merged.slice(-80), convId }, { skipTabId: senderTabId });
            await maybeIngestUserNote(convId, msg.messages);
          }
        } else if (kind === 'run-browser-task' && msg.task && msg.task.goal) {
          const cfg2 = await getCfg();
          const convId = msg.convId || cfg2.conversationId;
          const t = await startTask({ goal: msg.task.goal + (msg.task.notes ? '\nNotas: ' + msg.task.notes : ''), url: msg.task.url, convId, origin: 'admin' });
          sendResponse({ ok: true, taskId: t.id }); return;
        } else if (kind === 'cancel-task') {
          const tasks = await getTasks();
          for (const t of Object.values(tasks)) if (t.status === 'running') await cancelTask(t.id, 'desde el panel admin');
        }
        sendResponse({ ok: true });

      } else if (msg.type === 'load-remote-history') {
        const cfg = await getCfg();
        const messages = await loadRemoteConversation(cfg);
        let merged = await getHistory();
        if (messages) { merged = mergeThreads(merged, messages); await setHistory(merged); }
        sendResponse({ ok: true, messages: merged });

      } else if (msg.type === 'capture-tab') {
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            chrome.tabs.captureVisibleTab({ format: 'png' }, (url) => {
              const err = chrome.runtime.lastError;
              if (err) reject(new Error(err.message)); else resolve(url);
            });
          });
          sendResponse({ ok: true, dataUrl });
        } catch (e) { sendResponse({ ok: false, error: String(e.message || e) }); }

      } else if (msg.type === 'open-tab') {
        await chrome.tabs.create({ url: msg.url });
        sendResponse({ ok: true });

      } else if (msg.type === 'open-options') {
        try { await chrome.runtime.openOptionsPage(); }
        catch { await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }); }
        sendResponse({ ok: true });

      } else if (msg.type === 'new-conversation') {
        await chrome.storage.local.set({ history: [], conversationId: '', extConvId: '' });
        _lastRemoteFp = '';
        sendResponse({ ok: true });

      } else if (msg.type === 'get-config') {
        sendResponse(await getCfg());

      } else if (msg.type === 'set-config') {
        const cfg = msg.cfg || {};
        const clean = Object.fromEntries(Object.entries(cfg).filter(([, v]) => v !== undefined && v !== null && v !== ''));
        if (cfg.autoRunAdminTasks !== undefined) clean.autoRunAdminTasks = !!cfg.autoRunAdminTasks;
        await chrome.storage.local.set(clean);
        sendResponse({ ok: true, stored: Object.keys(clean) });

      } else if (msg.type === 'pair-accept' || msg.type === 'pair-reject') {
        /* v2.1 · la decisión de emparejar llega SOLO de la ventana de la extensión (nunca de una pestaña) */
        if (sender && sender.tab) { sendResponse({ ok: false, error: 'solo-desde-la-extension' }); return; }
        const st = await chrome.storage.local.get('pendingPair'); const pp = st && st.pendingPair;
        const yes = msg.type === 'pair-accept' && pp && pp.data && pp.origin && originOf(pp.data.apiBase) === pp.origin;
        if (yes) { await chrome.storage.local.set({ ...pp.data, history: [], extConvId: '' }); _lastRemoteFp = ''; }
        await chrome.storage.local.remove('pendingPair');
        try { chrome.action.setBadgeText({ text: '' }); } catch {}
        sendResponse({ ok: true, paired: !!yes, origin: pp ? pp.origin : null });

      } else if (msg.type === 'pair-from-admin') {
        /* v2.1 · una página solo puede emparejar la extensión con SU PROPIO servidor; y si no es el que ya estaba emparejado,
           no se guarda nada: queda PENDIENTE hasta que la persona lo acepte en la ventana de la extensión. */
        const fromO = senderOrigin(sender); const cur0 = await getCfg(); const curO = originOf(cur0.apiBase);
        const wantO = msg.apiBase ? originOf(msg.apiBase) : curO;
        if (!fromO || !wantO || wantO !== fromO) { sendResponse({ ok: false, error: 'origen' }); return; }
        if (curO !== fromO) {
          const data = { apiBase: fromO };
          for (const k of ['companionToken', 'provider', 'model', 'apiKey', 'conversationId']) { if (msg[k] !== undefined && msg[k] !== null && msg[k] !== '') data[k] = msg[k]; }
          if (msg.userKeys && typeof msg.userKeys === 'object') data.userKeys = msg.userKeys;
          await chrome.storage.local.set({ pendingPair: { origin: fromO, at: now(), was: curO || null, data } });
          try { chrome.action.setBadgeText({ text: '1' }); chrome.action.setBadgeBackgroundColor({ color: '#E5484D' }); } catch {}
          sendResponse({ ok: false, pending: true, error: 'confirmar-en-la-extension' }); return;
        }
        _lastBusAt = now();
        const upd = {};
        for (const k of ['apiBase', 'companionToken', 'provider', 'model', 'apiKey', 'conversationId']) {
          if (msg[k] !== undefined && msg[k] !== null && msg[k] !== '') upd[k] = msg[k];
        }
        if (msg.userKeys && typeof msg.userKeys === 'object') upd.userKeys = msg.userKeys;
        if (Object.keys(upd).length) {
          const prev = await chrome.storage.local.get('conversationId');
          await chrome.storage.local.set(upd);
          if (upd.conversationId && prev.conversationId !== upd.conversationId) {
            _lastRemoteFp = '';
            const remote = await loadRemoteConversation(await getCfg(), upd.conversationId);
            if (remote) { await setHistory(remote); await broadcast({ type: 'remote-history-update', messages: remote.slice(-80), convId: upd.conversationId }); }
          }
        }
        sendResponse({ ok: true, stored: Object.keys(upd) });

      } else {
        sendResponse({ ok: false, error: 'unknown' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e.message || e) });
    }
  })();
  return true;
});

/* ============================ comandos / menú ============================ */
chrome.commands.onCommand.addListener(async (cmd) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (cmd === 'toggle-pet') chrome.tabs.sendMessage(tab.id, { type: 'toggle-pet' }, () => void chrome.runtime.lastError);
  if (cmd === 'open-chat') chrome.tabs.sendMessage(tab.id, { type: 'open-chat' }, () => void chrome.runtime.lastError);
});

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.create({ id: 'byt-ask', title: 'Pregúntale a Bytgon sobre esto', contexts: ['selection', 'page', 'link'] });
  } catch {}
});
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'byt-ask' && tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'open-chat' }, () => void chrome.runtime.lastError);
    setTimeout(() => chrome.tabs.sendMessage(tab.id, { type: 'notice', text: 'Selección lista para Bytgon' }, () => void chrome.runtime.lastError), 200);
  }
});

/* Arranque: reanudar cualquier tarea viva. */
chrome.runtime.onStartup?.addListener?.(() => setTimeout(resumeStalledTasks, 1200));
setTimeout(resumeStalledTasks, 2500);

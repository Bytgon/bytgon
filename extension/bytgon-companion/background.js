/* Bytgon Companion — fondo de la extensión («service worker», MV3) — v2.2
 * ============================================================================================================
 * QUÉ CAMBIA RESPECTO A LA 2.1 (y por qué):
 *
 *  · SIN LLAVES. La extensión ya no guarda ningún testigo ni clave de proveedor. Quien habla con el modelo es la
 *    pestaña de TU panel, con tu sesión («el porteador»): este fondo le pasa la pregunta por el bus de la página
 *    y recibe la respuesta. Si no hay panel abierto, lo dice. Al actualizar se BORRA lo que la 2.1 dejó guardado.
 *  · EL BUCLE YA NO ES UNA FUNCIÓN LARGA. Chrome cierra este «service worker» cuando quiere; una función larga
 *    perdía por dónde iba y al reanudar repetía clics y volvía a preguntar al modelo. Ahora la tarea es un dato
 *    guardado y guardia.js decide cada paso: avanzar(tarea, suceso) → efectos. Este archivo solo traduce.
 *  · PARAR PARA. Corta la pregunta al modelo y la acción de la página, desde cualquier pestaña, desde la ventana
 *    de la extensión, desde el panel y con un atajo de teclado.
 *  · NADA DE SONDEOS. No queda ningún temporizador en reposo: la alarma existe solo mientras hay una tarea.
 *  · UNA TAREA A LA VEZ en todo el navegador, y solo las que la persona ha empezado o aceptado.
 *
 * Los trozos marcados «de la 2.1, sin cambios» los copia el constructor byte a byte desde la versión instalada.
 * ========================================================================================================== */
import G from './guardia.js';

const VERSION = '2.2.0';
const HISTORY_CAP = 300;
const MODEL_MSG_CAP = 30;        // mensajes del hilo que se le pasan al modelo
const MODEL_CHAR_CAP = 1400;     // recorte por mensaje
const NAV_TIMEOUT_MS = 30000;    // espera máxima a que cargue una página tras navegar
const ALARMA = 'bytgon-tarea';   // existe SOLO mientras hay una tarea en marcha
/* lo que la 2.1 guardaba y ya no debe existir en este navegador (testigo fijo, claves del usuario, ajustes retirados) */
const RETIRADO = ['companionToken', 'authToken', 'apiKey', 'userKeys', 'provider', 'model', 'apiPath', 'syncPath', 'doneDelegated', 'recentGoals', 'autoRunAdminTasks', 'extConvId'];

/* ============================ utilidades ============================ */
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trim = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const mid = () => 'm' + now().toString(36) + Math.random().toString(36).slice(2, 8);
/* el origen (https://sitio) de una dirección; '' si no vale. Con él se decide de quién se aceptan órdenes (v2.1). */
/* la dirección y el nombre propios de la extensión: con ellos se sabe si un mensaje viene de una página SUYA (G.deLaExtension) */
const RAIZ_EXT = (() => { try { return String(chrome.runtime.getURL('') || ''); } catch { return ''; } })();
const YO = (() => { try { return String(chrome.runtime.id || ''); } catch { return ''; } })();
const originOf = (u) => { try { const x = new URL(String(u || '')); return /^https?:$/.test(x.protocol) ? x.origin : ''; } catch { return ''; } };
const senderOrigin = (sender) => originOf((sender && sender.tab && sender.tab.url) || (sender && sender.url) || (sender && sender.origin) || '');

function msgFp(m) {
  if (m && m.mid) return m.mid;
  const c = String((m && m.content) || '');
  let h = 0; for (let i = 0; i < Math.min(c.length, 240); i++) h = ((h << 5) - h + c.charCodeAt(i)) | 0;
  return (m?.role || '?') + ':' + (m?.ts || 0) + ':' + h;
}
function mergeThreads(base, extra) {
  const seen = new Set((base || []).map(msgFp)), out = (base || []).slice();
  for (const m of (extra || [])) { const fp = msgFp(m); if (seen.has(fp)) continue; seen.add(fp); out.push(m); }
  out.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return out.slice(-HISTORY_CAP);
}

/* ============================ lo guardado ============================ */
const AJUSTES = { apiBase: '', maxRounds: G.L.RONDAS, ritmo: 'normal', hidden: false };
async function getCfg() { const c = await chrome.storage.local.get(Object.keys(AJUSTES)); return { ...AJUSTES, ...c }; }
async function getHistory() { const { history = [] } = await chrome.storage.local.get('history'); return Array.isArray(history) ? history : []; }
async function setHistory(h) { await chrome.storage.local.set({ history: (h || []).slice(-HISTORY_CAP) }); }
async function appendHistory(msgs) { const next = mergeThreads(await getHistory(), msgs); await setHistory(next); return next; }

/* lo de la sesión (tareas, porteador): se pierde al cerrar el navegador, que es lo que se quiere */
const sess = {
  async get(k) { try { if (chrome.storage.session) { const o = await chrome.storage.session.get(k); return o[k]; } } catch {} const o = await chrome.storage.local.get('__sess_' + k); return o['__sess_' + k]; },
  async set(k, v) { try { if (chrome.storage.session) { await chrome.storage.session.set({ [k]: v }); return; } } catch {} await chrome.storage.local.set({ ['__sess_' + k]: v }); }
};
async function getTasks() { return (await sess.get('tasks')) || {}; }
async function getTask(id) { return (await getTasks())[id] || null; }
async function saveTask(t) { const all = await getTasks(); all[t.id] = t; await sess.set('tasks', all); }
async function deleteTask(id) { const all = await getTasks(); delete all[id]; await sess.set('tasks', all); }
async function tareaViva() { return Object.values(await getTasks()).find((t) => !G.terminada(t)) || null; }

/* ============================ hablar con las pestañas ============================ */
async function broadcast(payload, { skipTabId } = {}) {
  let tabs = []; try { tabs = await chrome.tabs.query({}); } catch {}
  for (const t of tabs) { if (!t.id || t.id === skipTabId) continue; try { chrome.tabs.sendMessage(t.id, payload, () => void chrome.runtime.lastError); } catch {} }
}
/** Guardar en el hilo del mini-chat y, si no es «solo de aquí», enseñarlo también en el chat del panel. */
async function recordMessages(convId, msgs, { local = false } = {}) {
  const stamped = msgs.map((m) => ({ ...m, ts: m.ts || now(), mid: m.mid || mid() }));
  const hist = await appendHistory(stamped);
  await broadcast({ type: 'remote-history-update', messages: hist.slice(-80), convId });
  if (!local) await alPanel('history-appended', { convId, messages: stamped.slice(-6).map((m) => ({ role: m.role, content: trim(m.content, 20000), ts: m.ts, mid: m.mid })) });
  return hist;
}

/* ============================ EL PORTEADOR: la pestaña de tu panel ============================
 * La extensión no tiene con qué llamar al modelo (a propósito). La pestaña del panel sí: tu sesión. */
async function portador() {
  const cfg = await getCfg(); const o = originOf(cfg.apiBase); if (!o) return null;
  const p = await sess.get('portador');
  if (p && p.tabId) { try { const t = await chrome.tabs.get(p.tabId); if (originOf(t.url) === o) return p; } catch {} }
  /* no hay ninguno apuntado (o se cerró): se pregunta a las pestañas de tu panel quién puede; contestan con «carrier-ready» */
  let tabs = []; try { tabs = await chrome.tabs.query({}); } catch {}
  for (const t of tabs) if (t.id && originOf(t.url) === o) { try { chrome.tabs.sendMessage(t.id, { type: 'bus-to-admin', kind: 'who-carries', data: {} }, () => void chrome.runtime.lastError); } catch {} }
  await sleep(700);
  const p2 = await sess.get('portador');
  if (p2 && p2.tabId) { try { const t = await chrome.tabs.get(p2.tabId); if (originOf(t.url) === o) return p2; } catch {} }
  return null;
}
/** Un mensaje hacia la página del panel (por su guion de contenido). false si no hay panel a mano. */
async function alPanel(kind, data) {
  const p = await sess.get('portador'); if (!p || !p.tabId) return false;
  try { await sendToTab(p.tabId, { type: 'bus-to-admin', kind, data: data || {} }, 4000); return true; } catch { return false; }
}
/* Los mensajes de una pregunta los monta la guardia (G.mensajes): las instrucciones y la foto de la página van DENTRO del último mensaje
   del usuario, no como mensaje «de sistema» —el motor del agente lo descartaba y el modelo contestaba a ciegas—. */
function mensajesModelo(sys, history, userText) { return G.mensajes(sys, history, userText, { mensajes: MODEL_MSG_CAP, caracteres: MODEL_CHAR_CAP }); }
const _acusadas = new Set();          // preguntas que la página del panel ha dicho «la tengo»
const _sueltas = new Map();           // preguntas del mini-chat (fuera de una tarea): id → { ok, no }
/** Manda una pregunta al modelo por el panel. Devuelve '' si salió, o el código de la causa si no pudo salir. */
async function pedirAlModelo(id, mensajes, convId) {
  const p = await portador();
  if (!p) return 'sin-panel';
  try { await sendToTab(p.tabId, { type: 'bus-to-admin', kind: 'ask-model', data: { id, messages: mensajes, maxSteps: 2, convId: convId || p.conv || '' } }, 5000); }
  catch { await sess.set('portador', null); return 'sin-panel'; }
  return '';
}

/* ── de la 2.1, sin cambios (salvo inyectar también riesgo.js) ── */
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
      await chrome.scripting.executeScript({ target: { tabId }, files: ['dragon-frames.js', 'mascota.js', 'pintor.js', 'riesgo.js', 'content.js'] });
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


async function tabExiste(id) { try { await chrome.tabs.get(id); return true; } catch { return false; } }

/* ============================ acciones del NAVEGADOR (pestañas) ============================ */
/* ============================ LA CAPTURA DE LA PESTAÑA, A SU RITMO (una sola puerta) ============================
 * Chrome no deja llamar a captureVisibleTab más de 2 veces por segundo, y la cuenta es de TODA la extensión (la tarea del Companion,
 * «Captura» del menú de la mascota y las manos de Control 2 gastan del mismo cupo): a la que llega de más le contesta «This request
 * exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota». Hasta la 2.2 había aquí dos llamadas sueltas, sin separar ni reintentar.
 * Ahora TODAS las capturas de este archivo pasan por capturaLaPestana():
 *   · de una en una (una cola) y con 600 ms entre el comienzo de una y el de la siguiente (así nunca caen tres en un segundo);
 *   · si aun así Chrome contesta con la cuota (otra parte de la extensión acaba de capturar), se deja pasar un segundo entero y se
 *     reintenta, dos veces como mucho; cualquier OTRO fallo se devuelve a la primera;
 *   · agotados los reintentos, el error lleva `cuota: true` y una frase que se puede enseñar tal cual.
 * Son los mismos números que usan las manos (manos.js). Queda también en globalThis.BytgonCaptura: quien conviva en este proceso de
 * fondo puede capturar por ESTA puerta, y así el ritmo es uno solo para toda la extensión. */
const CAPTURA = { SEPARA_MS: 600, ESPERA_CUOTA_MS: 1050, REINTENTOS: 2 };
let _capturaLibre = 0, _capturaCola = Promise.resolve();   /* desde cuándo se puede volver a capturar · la cola (una captura cada vez) */
const esDeCuota = (e) => /MAX_CAPTURE_VISIBLE_TAB_CALLS|quota/i.test(String((e && e.message) || e || ''));
async function unaCaptura(ventanaId, opciones) {
  let ultimo = null;
  for (let i = 0; i <= CAPTURA.REINTENTOS; i++) {
    const falta = _capturaLibre - now(); if (falta > 0) await sleep(falta);
    _capturaLibre = now() + CAPTURA.SEPARA_MS;
    try {
      const args = ventanaId == null ? [opciones] : [ventanaId, opciones];
      return await new Promise((ok, no) => chrome.tabs.captureVisibleTab(...args, (u) => { const e = chrome.runtime.lastError; if (e) no(new Error(e.message)); else ok(u); }));
    } catch (e) { ultimo = e; if (!esDeCuota(e)) throw e; _capturaLibre = now() + CAPTURA.ESPERA_CUOTA_MS; }
  }
  throw Object.assign(new Error('el navegador no deja hacer más de dos capturas por segundo y sigue ocupado. Prueba otra vez en un momento.'), { cuota: true, causa: String((ultimo && ultimo.message) || ultimo || '') });
}
/** La ÚNICA forma de capturar: capturaLaPestana(ventanaId?, opciones?) → la imagen (data:…); si no se puede, lanza el porqué. */
function capturaLaPestana(ventanaId, opciones) {
  const turno = _capturaCola.then(() => unaCaptura(ventanaId, opciones || { format: 'png' }));
  _capturaCola = turno.then(() => {}, () => {});   /* la cola sigue aunque una captura falle */
  return turno;
}
try { globalThis.BytgonCaptura = { tomar: capturaLaPestana, SEPARA_MS: CAPTURA.SEPARA_MS, ESPERA_CUOTA_MS: CAPTURA.ESPERA_CUOTA_MS, REINTENTOS: CAPTURA.REINTENTOS }; } catch {}

async function accionDeNavegador(t, a) {
  const res = { type: a.type, ok: true, preview: '' }; const out = { res };
  try {
    switch (a.type) {
      case 'open_tab': {
        const nt = await chrome.tabs.create({ url: a.url, active: a.focus !== false });
        res.preview = 'pestaña nueva [tab ' + nt.id + '] ' + trim(a.url, 90);
        if (a.focus !== false) { out.pestana = nt.id; out.anterior = t.pestana; res.nav = true; }
        break;
      }
      case 'switch_tab': {
        const tabs = await chrome.tabs.query({});
        const q = String(a.match || a.url || a.title || '').toLowerCase();
        const found = a.tabId ? tabs.find((x) => x.id === +a.tabId) : (q ? tabs.find((x) => (x.url || '').toLowerCase().includes(q) || (x.title || '').toLowerCase().includes(q)) : null);
        if (!found) throw new Error('No encuentro ninguna pestaña que coincida con «' + trim(q, 60) + '».');
        try { await chrome.tabs.update(found.id, { active: true }); } catch {}
        out.pestana = found.id; out.anterior = t.pestana; res.nav = true;
        res.preview = 'ahora trabajo en [tab ' + found.id + '] ' + trim(found.url, 90);
        break;
      }
      case 'close_tab': {
        const cerrar = t.pestana, atras = t.pestanaAnterior;
        if (!atras || !(await tabExiste(atras))) throw new Error('No cierro esta pestaña: no hay otra a la que volver. Usa switch_tab u open_tab antes.');
        try { await chrome.tabs.remove(cerrar); } catch {}
        out.pestana = atras; out.anterior = null; res.nav = true; res.preview = 'pestaña cerrada; vuelvo a [tab ' + atras + ']';
        break;
      }
      case 'list_tabs': res.preview = await listTabsText(t.pestana); break;
      case 'go_back': { try { await chrome.tabs.goBack(t.pestana); } catch { throw new Error('No hay página anterior.'); } res.nav = true; res.preview = 'volviendo atrás'; break; }
      case 'reload': await chrome.tabs.reload(t.pestana); res.nav = true; res.preview = 'recargando'; break;
      case 'screenshot': {
        const tab = await chrome.tabs.get(t.pestana);
        try { await chrome.tabs.update(t.pestana, { active: true }); await sleep(250); } catch {}
        const dataUrl = await capturaLaPestana(tab.windowId);   /* por la puerta única: a su ritmo, y reintentando si la cuota la gastó otro */
        { const sigue = await getTask(t.id); if (!sigue || G.terminada(sigue)) break; }   /* la pararon mientras esperaba su turno: no se enseña nada */
        res.preview = 'captura tomada (' + Math.round(dataUrl.length / 1024) + ' KB)';
        await broadcast({ type: 'task-event', taskId: t.id, tabId: t.pestana, kind: 'captura', dataUrl });
        break;
      }
      default: throw new Error('Acción desconocida: ' + a.type);
    }
  } catch (e) { res.ok = false; res.error = String(e.message || e); }
  return out;
}

/* ============================ EL MOTOR: sucesos → guardia → efectos ============================ */
const _turno = new Map();             // una cola por tarea: dos sucesos nunca se pisan
const _mias = new Set();              // tareas que ESTE «service worker» ya ha visto (las demás vienen de una vida anterior)
function despachar(id, suceso) {
  const paso = (_turno.get(id) || Promise.resolve()).then(async () => {
    const t = await getTask(id); if (!t) return;
    const r = G.avanzar(t, suceso, now());
    await saveTask(r.tarea);                                  /* PRIMERO se guarda; después se actúa. Si Chrome nos cierra entre medias, no se repite nada. */
    for (const e of r.efectos) {
      /* lo que tarda (preguntar, actuar, esperar a la persona) no retiene la cola: su resultado vuelve como otro suceso */
      if (e.hacer === 'preguntar' || e.hacer === 'actuar' || e.hacer === 'dudar' || e.hacer === 'averiguar') ejecutar(e).catch((x) => console.warn('[Bytgon] efecto', e.hacer, x));
      else { try { await ejecutar(e); } catch (x) { console.warn('[Bytgon] efecto', e.hacer, x); } }
    }
  }).catch((x) => console.warn('[Bytgon] suceso', suceso && suceso.tipo, x));
  _turno.set(id, paso);
  return paso;
}
/** ¿Sigue esa acción siendo la que toca? (se mira lo GUARDADO justo antes de actuar: una parada llegada mientras se esperaba la corta) */
async function tocaAccion(tareaId, accionId) { const t = await getTask(tareaId); return !!(t && !G.terminada(t) && t.cola.some((x) => x.id === accionId && x.st === 'haciendo')); }
async function tocaPregunta(tareaId, id) { const t = await getTask(tareaId); return !!(t && !G.terminada(t) && t.pregunta && t.pregunta.id === id); }
function topeAccion(a) { return a.type === 'wait_for' ? Math.min(20000, Math.max(500, +a.timeout || 8000)) + 8000 : (a.type === 'wait' ? Math.min(12000, +a.ms || 600) + 6000 : 40000); }

async function ejecutar(e) {
  switch (e.hacer) {
    case 'preguntar': {
      if (e.esperaMs) await sleep(e.esperaMs);
      if (e.trasNavegar) await waitForTabComplete(e.pestana, NAV_TIMEOUT_MS);
      if (!(await tocaPregunta(e.tarea, e.id))) return;
      const t = await getTask(e.tarea);
      const ctx = await collectCtx(e.pestana, { withTabs: true });
      /* si un clic abrió pestañas nuevas, el modelo tiene que saberlo (puede que haya que seguir allí) */
      const nuevas = _newTabsByOpener.get(e.pestana) || []; _newTabsByOpener.delete(e.pestana);
      const obs = e.observacion + (nuevas.length ? '\n(Se han abierto pestañas nuevas: ' + nuevas.map((x) => '[tab ' + x.id + '] ' + trim(x.url, 70)).join(', ') + ' — usa switch_tab si hay que seguir allí.)' : '');
      const mensajes = mensajesModelo(G.instrucciones(ctx, t), await getHistory(), obs);
      /* la observación se apunta en el hilo de la extensión (para que el modelo recuerde sus pasos); no se manda al chat del panel */
      await recordMessages(t.conv, [{ role: 'user', content: obs, mid: 'o:' + e.id, meta: { synthetic: true } }], { local: true });
      const mal = await pedirAlModelo(e.id, mensajes, t.conv);
      if (mal) return despachar(e.tarea, { tipo: 'modelo', id: e.id, ok: false, error: { code: mal } });
      await despachar(e.tarea, { tipo: 'preguntada', id: e.id, firma: G.huella(ctx) });
      /* la pestaña recibió el mensaje, pero ¿hay alguien en la página que lo atienda? (un panel antiguo no contesta) */
      setTimeout(() => { if (!_acusadas.has(e.id)) despachar(e.tarea, { tipo: 'modelo', id: e.id, ok: false, error: { code: 'sin-panel' } }); }, 8000);
      return;
    }
    case 'actuar': {
      if (e.esperaMs) await sleep(e.esperaMs);                 /* el ritmo: una pausa mínima entre acciones */
      if (!(await tocaAccion(e.tarea, e.id))) return;
      const a = e.accion;
      if (G.esDeNavegador(a.type)) {
        const t = await getTask(e.tarea), r = await accionDeNavegador(t, a);
        return despachar(e.tarea, { tipo: 'resultado', id: e.id, res: r.res, pestana: r.pestana, pestanaAnterior: r.anterior });
      }
      if (!(await ensureContentScript(e.pestana))) return despachar(e.tarea, { tipo: 'perdida', id: e.id, porque: (await tabExiste(e.pestana)) ? 'pagina-protegida' : 'pestana-cerrada' });
      try {
        const resp = await sendToTab(e.pestana, { type: 'execute-action', id: e.id, action: a, taskId: e.tarea }, topeAccion(a));
        if (resp && resp.result) return despachar(e.tarea, { tipo: 'resultado', id: e.id, res: resp.result });
        return despachar(e.tarea, { tipo: 'perdida', id: e.id, porque: 'sin-respuesta' });
      } catch (x) {
        /* el canal con la pestaña se cerró: o navegó a mitad, o tardó demasiado, o ya no existe. Son tres cosas distintas. */
        const porque = !(await tabExiste(e.pestana)) ? 'pestana-cerrada' : (/timeout/i.test(String(x && x.message)) ? 'sin-respuesta' : 'navego');
        return despachar(e.tarea, { tipo: 'perdida', id: e.id, porque });
      }
    }
    case 'averiguar': {                                        /* una acción en vuelo de la que no se sabe: se le pregunta a la página, NO se repite */
      if (!(await tocaAccion(e.tarea, e.id))) return;
      if (e.deNavegador) return despachar(e.tarea, { tipo: 'perdida', id: e.id, porque: 'reinicio' });
      let r = null;
      try { r = await sendToTab(e.pestana, { type: 'probe', id: e.id }, 3000); }
      catch { return despachar(e.tarea, { tipo: 'perdida', id: e.id, porque: (await tabExiste(e.pestana)) ? 'navego' : 'pestana-cerrada' }); }
      if (r && r.known) return despachar(e.tarea, { tipo: 'resultado', id: e.id, res: r.result });
      if (r && r.busy) return;                                 /* sigue en ello: se volverá a mirar */
      if (r && r.loadedAt && r.loadedAt <= e.salio) return despachar(e.tarea, { tipo: 'no-llego', id: e.id });   /* la página ya estaba ahí y nunca la recibió */
      return despachar(e.tarea, { tipo: 'perdida', id: e.id, porque: 'navego' });
    }
    case 'dudar': {                                            /* una pregunta a la PERSONA: en la pestaña de la tarea y en el panel; contesta la primera */
      /* `texto` = la frase entera (la usa la propia extensión); `motivo` · `que` · `cierre` = la misma por partes (las usa el panel: traduce lo
         fijo y deja sin tocar lo que viene de la página) */
      const p = { id: e.id, titulo: e.titulo, texto: e.texto, motivo: e.motivo, que: e.que, cierre: e.cierre, si: e.si, no: e.no, esperaMs: e.esperaMs };
      alPanel('ask-user', p);
      /* la pestaña solo ENSEÑA la pregunta; la respuesta vuelve como un mensaje aparte («user-answer»), para que no se pierda si este fondo
         se reinicia mientras la persona decide. Si nadie contesta, el reloj de la guardia la da por «no» a los dos minutos. */
      try { if (await ensureContentScript(e.pestana)) await sendToTab(e.pestana, { type: 'ask-user', ...p }, 4000); } catch { /* la pestaña no puede enseñarla: queda la del panel y la de la ventana de la extensión */ }
      return;
    }
    case 'alto': {
      if (e.pestana) { try { chrome.tabs.sendMessage(e.pestana, { type: 'halt', taskId: e.tarea }, () => void chrome.runtime.lastError); } catch {} }
      if (e.pregunta) alPanel('abort-model', { id: e.pregunta });
      await broadcast({ type: 'ask-close', id: e.duda || '*' });
      alPanel('ask-close', { id: e.duda || '*' });
      return;
    }
    case 'decir': { const t = await getTask(e.tarea); return recordMessages(t ? t.conv : '', [{ role: e.quien, content: e.texto }]); }
    case 'aviso': {
      await broadcast({ type: 'task-event', taskId: e.tarea, tabId: e.pestana, kind: e.clase, round: e.ronda, max: e.rondas, text: e.texto || '' });
      /* al panel va además el CÓDIGO de la causa: él pinta su propia frase (y la traduce); `text` solo lo usa como contenido (el resumen del modelo) */
      alPanel('task-state', { taskId: e.tarea, kind: e.clase, round: e.ronda, max: e.rondas, text: e.texto || '', code: e.codigo || '' });
      return;
    }
    case 'reloj': { asegurarAlarma(); setTimeout(() => despachar(e.tarea, { tipo: 'reloj' }), Math.max(200, e.ms || 0) + 50); return; }
    case 'fin': return quitarAlarmaSiSobra();
  }
}

/* ── mantenerse despierto SOLO mientras hay algo en marcha ──
 * Chrome duerme este fondo a los 30 s sin actividad. Con una tarea viva o una pregunta del mini-chat esperando al modelo, una
 * llamada mínima cada 20 s lo mantiene despierto. Si aun así lo cierra: la tarea se retoma sola (está guardada); la pregunta
 * suelta del mini-chat no, y por eso es la que más lo necesita. En reposo esto NO corre. */
let _vela = null;
function velar() {
  if (_vela) return;
  const tic = async () => { _vela = null; if (!_sueltas.size && !(await tareaViva())) return; try { chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError); } catch {} _vela = setTimeout(tic, 20000); };
  _vela = setTimeout(tic, 20000);
}

/* ── la alarma: SOLO mientras hay tarea. Hace de reloj y de «despertador» si Chrome reinició este fondo. ── */
function asegurarAlarma() { try { chrome.alarms.create(ALARMA, { periodInMinutes: 0.5 }); } catch {} }
async function quitarAlarmaSiSobra() { if (!(await tareaViva())) { try { await chrome.alarms.clear(ALARMA); } catch {} } }
async function latido() {
  const all = await getTasks(); let viva = false;
  for (const t of Object.values(all)) {
    if (G.terminada(t)) { if (now() - (t.tocada || 0) > 120000) await deleteTask(t.id); continue; }
    viva = true; velar();
    const primera = !_mias.has(t.id); _mias.add(t.id);
    despachar(t.id, { tipo: primera ? 'despertar' : 'reloj' });   /* «despertar» = esta tarea viene de antes de un reinicio del fondo */
  }
  if (!viva) { try { await chrome.alarms.clear(ALARMA); } catch {} }
}
try { chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARMA) latido(); }); } catch {}

/* un fallo con su causa: el panel la usa para decirle a la persona QUÉ pasa (ocupada · direccion · sin-pestana) */
const fallo = (codigo, texto) => Object.assign(new Error(texto), { codigo });
async function empezarTarea({ objetivo, url, conv, pestana, origen = 'companion', primeras = null }) {
  const otra = await tareaViva();
  if (otra) throw fallo('ocupada', 'Ya hay una tarea en marcha en este navegador («' + trim(otra.objetivo, 60) + '»). Párala o espera a que termine: solo va una a la vez.');
  const cfg = await getCfg();
  let tab = pestana || null;
  if (url) {
    if (!G.direccionVale(url)) throw fallo('direccion', 'Esa dirección no es una página web (solo http o https).');
    const nt = await chrome.tabs.create({ url, active: true }); tab = nt.id; await waitForTabComplete(tab);
  } else if (!tab) { const [act] = await chrome.tabs.query({ active: true, currentWindow: true }); tab = act?.id || null; }
  if (!tab) throw fallo('sin-pestana', 'No hay ninguna pestaña sobre la que trabajar.');
  const p = await sess.get('portador');
  const t = G.nueva({ id: 't' + now().toString(36) + Math.random().toString(36).slice(2, 6), objetivo, conv: conv || (p && p.conv) || '', pestana: tab, origen, rondas: cfg.maxRounds, ritmo: cfg.ritmo, primeras }, now());
  await saveTask(t); _mias.add(t.id); asegurarAlarma(); velar();
  if (origen !== 'companion') await recordMessages(t.conv, [{ role: 'system', content: 'Tarea en tu navegador, empezada desde el panel: «' + trim(t.objetivo, 220) + '»' }]);
  despachar(t.id, { tipo: 'empezar' });
  return t;
}
/** PARAR todo lo que haya en marcha. Devuelve cuántas tareas paró. */
async function pararTodo(porque, id) {
  let n = 0;
  for (const t of Object.values(await getTasks())) { if (G.terminada(t) || (id && t.id !== id)) continue; n++; await despachar(t.id, { tipo: 'parar', porque }); }
  /* una pregunta suelta del mini-chat que estuviera esperando al modelo también se corta */
  for (const [qid, w] of _sueltas) { _sueltas.delete(qid); alPanel('abort-model', { id: qid }); w.no(new Error('Parado.')); }
  return n;
}

/* ============================ el mini-chat (fuera de una tarea) ============================ */
function preguntaSuelta(mensajes, conv) {
  const id = 'c' + now().toString(36) + Math.random().toString(36).slice(2, 6);
  return new Promise((ok, no) => {
    const fuera = setTimeout(() => { _sueltas.delete(id); no(new Error(G.causa({ code: 'tarda' }).mensaje)); }, G.L.ESPERA_MODELO_MS);
    _sueltas.set(id, { ok: (v) => { clearTimeout(fuera); ok(v); }, no: (x) => { clearTimeout(fuera); no(x); } });
    velar();
    pedirAlModelo(id, mensajes, conv).then((mal) => {
      if (mal) { const w = _sueltas.get(id); _sueltas.delete(id); if (w) w.no(new Error(G.causa({ code: mal }).mensaje)); return; }
      setTimeout(() => { if (!_acusadas.has(id) && _sueltas.has(id)) { const w = _sueltas.get(id); _sueltas.delete(id); w.no(new Error(G.causa({ code: 'sin-panel' }).mensaje)); } }, 8000);
    });
  });
}
async function chat(text, ctx, senderTabId) {
  const cfg = await getCfg();
  if (!cfg.apiBase) throw new Error('Esta extensión aún no está emparejada con tu Bytgon. Abre tu panel en una pestaña y acéptalo en la ventana de la extensión.');
  const viva = await tareaViva();
  if (viva) {                                                  /* en plena tarea, lo que escribes entra como nota para el siguiente paso */
    await despachar(viva.id, { tipo: 'nota', texto: text });
    const acuse = 'Anotado: lo tengo en cuenta en el siguiente paso (ronda ' + viva.ronda + ').';
    await recordMessages(viva.conv, [{ role: 'user', content: text }]);
    /* el acuse queda en el hilo del mini-chat, EN SU SITIO (antes solo viajaba en la respuesta y se perdía en cuanto el hilo se repintaba);
       es «solo de aquí»: al chat del panel va lo que escribió la persona, no esta frase hecha */
    await recordMessages(viva.conv, [{ role: 'assistant', content: acuse }], { local: true });
    return { reply: acuse, actions: [], taskId: viva.id };
  }
  const p = await portador(); const conv = (p && p.conv) || '';
  const history = await getHistory();
  await recordMessages(conv, [{ role: 'user', content: text }]);
  const reply = await preguntaSuelta(mensajesModelo(G.instrucciones(ctx, null), history, text), conv);
  const leido = G.leerAcciones(reply), prep = G.prepararAcciones(leido.acciones);
  await recordMessages(conv, [{ role: 'assistant', content: leido.texto || reply }]);
  let taskId = null;
  if (prep.acciones.length) { const t = await empezarTarea({ objetivo: text, conv, pestana: senderTabId, origen: 'companion', primeras: leido.acciones }); taskId = t.id; }
  return { reply: leido.texto || reply, actions: prep.acciones, taskId };
}

/* ============================ mensajes ============================ */
const _notasVistas = new Set();
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      const senderTabId = sender?.tab?.id;
      const deLaExtension = G.deLaExtension(sender, RAIZ_EXT, YO);   /* su ventana, o esa misma página abierta en una pestaña («Ajustes»): nunca una web */
      switch (msg.type) {
        case 'ping': return sendResponse({ pong: true, v: VERSION });
        case 'whoami': return sendResponse({ ok: true, tabId: senderTabId || null });
        case 'chat': { const r = await chat(String(msg.text || ''), msg.ctx, senderTabId); return sendResponse({ ok: true, ...r }); }
        case 'cancel-task': { const n = await pararTodo(msg.why || 'desde la página', msg.taskId || ''); return sendResponse({ ok: true, stopped: n }); }
        case 'get-task-state': {
          const t = await tareaViva();
          return sendResponse({ ok: true, task: t ? { id: t.id, round: t.ronda, max: t.rondas, goal: trim(t.objetivo, 120), tabId: t.pestana, phase: t.fase, question: t.duda ? { id: t.duda.id, titulo: t.duda.titulo, texto: t.duda.texto, motivo: t.duda.motivo, que: t.duda.que, cierre: t.duda.cierre, si: t.duda.si, no: t.duda.no } : null } : null });
        }
        case 'user-answer': {                                  /* la ventana de la extensión también puede contestar una pregunta */
          const t = await tareaViva(); if (t && t.duda && t.duda.id === msg.id) { await despachar(t.id, { tipo: 'respuesta', id: msg.id, si: !!msg.yes }); broadcast({ type: 'ask-close', id: msg.id }); alPanel('ask-close', { id: msg.id }); }
          return sendResponse({ ok: true });
        }
        case 'bus-from-admin': {
          const cfg = await getCfg();
          /* SOLO la página del servidor emparejado puede mandar mensajes, tareas, respuestas o paradas (v2.1) */
          if (!cfg.apiBase || senderOrigin(sender) !== originOf(cfg.apiBase)) return sendResponse({ ok: false, error: 'origen-no-emparejado' });
          const d = msg.data || {}, kind = msg.kind;
          if (kind === 'carrier-ready') { await sess.set('portador', { tabId: senderTabId, at: now(), conv: String(d.convId || msg.convId || '') }); return sendResponse({ ok: true, v: VERSION }); }
          if (kind === 'ask-ack') { _acusadas.add(String(d.id || '')); if (_acusadas.size > 200) _acusadas.delete(_acusadas.values().next().value); return sendResponse({ ok: true }); }
          if (kind === 'model-reply') {
            const id = String(d.id || ''); _acusadas.add(id);
            const w = _sueltas.get(id);
            if (w) { _sueltas.delete(id); if (d.ok) w.ok(String(d.text || '')); else w.no(new Error(G.causa(d.error).mensaje)); return sendResponse({ ok: true }); }
            const tid = id.split(':q')[0];
            await despachar(tid, { tipo: 'modelo', id, ok: !!d.ok, texto: d.text, error: d.error });
            return sendResponse({ ok: true });
          }
          if (kind === 'user-answer') { const t = await tareaViva(); if (t && t.duda && t.duda.id === d.id) { await despachar(t.id, { tipo: 'respuesta', id: d.id, si: !!d.yes }); broadcast({ type: 'ask-close', id: d.id }); } return sendResponse({ ok: true }); }
          if (kind === 'cancel-task') { const n = await pararTodo('desde tu panel'); return sendResponse({ ok: true, stopped: n }); }
          if (kind === 'run-browser-task') {
            const task = msg.task || d.task;
            if (!task || !task.goal) return sendResponse({ ok: false, error: 'sin-objetivo' });
            try { const t = await empezarTarea({ objetivo: String(task.goal) + (task.notes ? '\nNotas: ' + task.notes : ''), url: task.url, conv: msg.convId || d.convId, origen: 'panel' }); return sendResponse({ ok: true, taskId: t.id }); }
            catch (x) { return sendResponse({ ok: false, error: (x && x.codigo) || 'no-pudo', message: String((x && x.message) || x) }); }
          }
          if (kind === 'history-appended' && Array.isArray(msg.messages || d.messages)) {
            const lista = msg.messages || d.messages, conv = msg.convId || d.convId || '';
            const p = await sess.get('portador'); if (p && conv && p.conv !== conv) await sess.set('portador', { ...p, conv });
            const merged = await appendHistory(lista);
            await broadcast({ type: 'remote-history-update', messages: merged.slice(-80), convId: conv }, { skipTabId: senderTabId });
            /* lo que la persona escribe en el panel durante una tarea entra como nota */
            const t = await tareaViva();
            if (t) for (const m of lista) { if (m.role !== 'user' || (m.meta && m.meta.synthetic) || (m.ts || 0) <= t.creada) continue; const fp = msgFp(m); if (_notasVistas.has(fp)) continue; _notasVistas.add(fp); await despachar(t.id, { tipo: 'nota', texto: String(m.content || '') }); }
            return sendResponse({ ok: true });
          }
          return sendResponse({ ok: true });
        }
        case 'load-remote-history': return sendResponse({ ok: true, messages: await getHistory() });
        case 'capture-tab': {
          try { const dataUrl = await capturaLaPestana(); return sendResponse({ ok: true, dataUrl }); }
          catch (e) { return sendResponse({ ok: false, error: String(e.message || e) }); }
        }
        case 'open-panel': { const cfg = await getCfg(); if (!cfg.apiBase) return sendResponse({ ok: false, error: 'sin-emparejar' }); await chrome.tabs.create({ url: originOf(cfg.apiBase) + '/admin.html?chat=1' }); return sendResponse({ ok: true }); }
        case 'open-options': { try { await chrome.runtime.openOptionsPage(); } catch { await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }); } return sendResponse({ ok: true }); }
        case 'new-conversation': { await chrome.storage.local.set({ history: [] }); return sendResponse({ ok: true }); }
        case 'get-config': {                                   /* nada reservado: aquí ya no hay ninguna llave que devolver */
          const cfg = await getCfg(), t = await tareaViva(), p = await sess.get('portador');
          const st = await chrome.storage.local.get('pendingPair');
          return sendResponse({ ok: true, v: VERSION, apiBase: cfg.apiBase, paired: !!cfg.apiBase, maxRounds: cfg.maxRounds, ritmo: cfg.ritmo, hidden: !!cfg.hidden, panelAbierto: !!(p && p.tabId && await tabExiste(p.tabId)),
            pendiente: st && st.pendingPair ? { origin: st.pendingPair.origin, was: st.pendingPair.was || null } : null,
            tarea: t ? { id: t.id, objetivo: trim(t.objetivo, 120), ronda: t.ronda, rondas: t.rondas, fase: t.fase } : null });
        }
        case 'set-config': {                                   /* solo estos tres ajustes; «hidden» puede venir de una pestaña, lo demás solo de la ventana de la extensión */
          const c = msg.cfg || {}, up = {};
          if (c.hidden !== undefined) up.hidden = !!c.hidden;
          if (deLaExtension && c.maxRounds !== undefined) up.maxRounds = Math.max(G.L.RONDAS_MIN, Math.min(G.L.RONDAS_MAX, Math.round(+c.maxRounds) || G.L.RONDAS));
          if (deLaExtension && c.ritmo !== undefined) up.ritmo = c.ritmo === 'lento' ? 'lento' : 'normal';
          await chrome.storage.local.set(up);
          return sendResponse({ ok: true, stored: Object.keys(up) });
        }
        case 'pair-accept': case 'pair-reject': case 'unpair': {
          /* emparejar y desemparejar lo decide la persona en la ventana de la extensión, nunca una pestaña (v2.1) */
          if (!deLaExtension) return sendResponse({ ok: false, error: 'solo-desde-la-extension' });
          if (msg.type === 'unpair') { await pararTodo('desemparejada'); await chrome.storage.local.remove(['apiBase', 'pendingPair', 'history']); await sess.set('portador', null); try { chrome.action.setBadgeText({ text: '' }); } catch {} return sendResponse({ ok: true, paired: false }); }
          const st = await chrome.storage.local.get('pendingPair'); const pp = st && st.pendingPair;
          const yes = msg.type === 'pair-accept' && pp && pp.origin && originOf(pp.origin) === pp.origin;
          if (yes) { await pararTodo('cambio de Bytgon'); await chrome.storage.local.set({ apiBase: pp.origin, history: [] }); await sess.set('portador', null); }
          await chrome.storage.local.remove('pendingPair');
          try { chrome.action.setBadgeText({ text: '' }); } catch {}
          if (yes) broadcast({ type: 'bus-to-admin', kind: 'who-carries', data: {} });
          return sendResponse({ ok: true, paired: !!yes, origin: pp ? pp.origin : null });
        }
        case 'pair-from-admin': {
          /* una página solo puede pedir emparejarse con SU PROPIO origen; y lo acepta la persona en la ventana de la extensión.
             Ya no llega (ni se guardaría) ningún testigo, clave ni proveedor: lo único que se empareja es «a qué Bytgon obedezco». */
          const fromO = senderOrigin(sender), cur = await getCfg(), curO = originOf(cur.apiBase);
          const wantO = msg.apiBase ? originOf(msg.apiBase) : fromO;
          if (!fromO || wantO !== fromO) return sendResponse({ ok: false, error: 'origen' });
          if (curO === fromO) return sendResponse({ ok: true, paired: true, v: VERSION });
          await chrome.storage.local.set({ pendingPair: { origin: fromO, at: now(), was: curO || null } });
          try { chrome.action.setBadgeText({ text: '1' }); chrome.action.setBadgeBackgroundColor({ color: '#E5484D' }); } catch {}
          return sendResponse({ ok: false, pending: true, error: 'confirmar-en-la-extension' });
        }
        default: return sendResponse({ ok: false, error: 'unknown' });
      }
    } catch (e) { sendResponse({ ok: false, error: String(e.message || e) }); }
  })();
  return true;
});

/* si se cierra la pestaña del panel que hacía de porteador, se olvida (la siguiente pregunta buscará otra) */
try { chrome.tabs.onRemoved.addListener(async (tabId) => { const p = await sess.get('portador'); if (p && p.tabId === tabId) await sess.set('portador', null); }); } catch {}

/* ============================ atajos y menú ============================ */
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd === 'stop-task') { await pararTodo('atajo de teclado'); return; }      /* PARAR con el teclado, desde cualquier pestaña */
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (cmd === 'toggle-pet') chrome.tabs.sendMessage(tab.id, { type: 'toggle-pet' }, () => void chrome.runtime.lastError);
  if (cmd === 'open-chat') chrome.tabs.sendMessage(tab.id, { type: 'open-chat' }, () => void chrome.runtime.lastError);
});
chrome.runtime.onInstalled.addListener(() => {
  try { chrome.contextMenus.create({ id: 'byt-ask', title: 'Preguntar a Bytgon sobre esto', contexts: ['selection', 'page', 'link'] }); } catch {}
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'byt-ask' && tab?.id) chrome.tabs.sendMessage(tab.id, { type: 'open-chat' }, () => void chrome.runtime.lastError);
});

/* ============================ arranque ============================ */
/* limpieza: lo que la 2.1 dejó guardado (el testigo fijo y las claves de proveedores del usuario) se borra de este navegador */
try { chrome.storage.local.remove(RETIRADO); } catch {}
try { chrome.alarms.clear('bytgon-poll'); } catch {}           /* el sondeo de cada 7 s de la 2.1: fuera */
chrome.runtime.onStartup?.addListener?.(() => setTimeout(latido, 800));
setTimeout(latido, 1200);                                      /* si este fondo se reinició con una tarea a medias, se retoma SIN repetir nada */

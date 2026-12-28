/* Bytgon Companion — fondo de la extensión («service worker», MV3) — v2.3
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
 * LA 2.3 · EL ENLACE (encargo del 23-dic-2026: «no sé bien cómo enlazarlo con la conversación de mi panel»):
 *  · el Companion habla con UNA conversación de tu Bytgon, con nombre: la que tienes abierta en tu panel (de fábrica) u otra. Lo que
 *    escribes se GUARDA en ella por el servidor de tu Bytgon (lo pide la pestaña de tu panel, con tu sesión) y el hilo que ves ES esa
 *    conversación. Ya no depende de lo que esa pestaña tenga abierto, ni se pierde nada sin avisar (enlace.js decide; aquí se traduce).
 *  · la pestaña buena se elige sola, se despierta si Chrome la descargó y se le reinyecta el guion si la extensión se recargó.
 *  · el chat vive en un marco PROPIO de la extensión (hilo.html): la web visitada no puede leerlo ni pulsar en él. A los guiones de
 *    pestaña ya no se les reparte el hilo.
 *  · con un Bytgon anterior a la 2.3 (su puente no sabe leer ni guardar conversaciones) trabaja como la 2.2.
 *
 * Los trozos marcados «de la 2.1, sin cambios» los copia el constructor byte a byte desde la versión instalada.
 * ========================================================================================================== */
import G from './guardia.js';
import E from './enlace.js';
import * as NUCLEO_VOZ from './voz-nucleo.js';
import { creaVoz } from './voz-fondo.js';

const VERSION = '2.5.0';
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
/** Apuntar algo en el hilo. Con el enlace hecho (2.3) va al hilo de ESA conversación y, si no es «solo de aquí», a tu Bytgon (lo guarda su
 *  servidor). Con un Bytgon anterior: como en la 2.2 (el hilo propio de la extensión y el reflejo en el chat del panel).
 *  Ya no se reparte a los guiones de pestaña: el hilo lo pinta el marco propio del chat. */
async function recordMessages(convId, msgs, { local = false } = {}) {
  const stamped = msgs.map((m) => ({ ...m, ts: m.ts || now(), mid: m.mid || mid() }));
  if (esNuevo(await sess.get('portador'))) {
    const fichas = stamped.map((m) => E.deAqui(m, m.meta && m.meta.synthetic ? 'nota' : (local ? 'aqui' : 'guardar'))).filter(Boolean);
    const conv = convId || (await getHilo()).conv;
    if (!(await anade(conv, fichas))) await aparta(conv, fichas);
    _actividad = now();
    if (!local && conv) guardar(conv, fichas.filter((f) => f.g), {});
    return fichas;
  }
  const hist = await appendHistory(stamped);
  publicar();
  if (!local) await alPanel('history-appended', { convId, messages: stamped.slice(-6).map((m) => ({ role: m.role, content: trim(m.content, 20000), ts: m.ts, mid: m.mid })) });
  return hist;
}

/* ============================ EL PORTEADOR: la pestaña de tu panel ============================
 * La extensión no tiene con qué llamar al modelo ni con qué leer tus conversaciones (a propósito). La pestaña del chat de tu Bytgon
 * sí: tu sesión. Desde la 2.3:
 *   · si hay varias se elige LA BUENA (enlace.js → candidatas: la última que usaste), y cada una que se anuncia queda apuntada;
 *   · si la apuntada no contesta se busca otra; si Chrome la descargó, se despierta; si su guion de pestaña murió (la extensión se
 *     recargó o se actualizó), se le vuelve a inyectar. Solo si de verdad no hay ninguna se dice, con el botón que la abre;
 *   · mientras porta, se le pide al navegador que no la descargue. */
const _esperaAnuncio = new Map();     // quién espera a que una pestaña se anuncie: tabId → [fn]
async function origenCasa() { return originOf((await getCfg()).apiBase); }
async function getAnuncios() { return (await sess.get('anuncios')) || {}; }
function esperaAnuncio(tabId, ms) {
  return new Promise((ok) => {
    const lista = _esperaAnuncio.get(tabId) || []; _esperaAnuncio.set(tabId, lista);
    const fin = (a) => { clearTimeout(fuera); const i = lista.indexOf(fin); if (i >= 0) lista.splice(i, 1); if (!lista.length) _esperaAnuncio.delete(tabId); ok(a || null); };
    const fuera = setTimeout(() => fin(null), ms);
    lista.push(fin);
  });
}
/* que Chrome no descargue la pestaña que porta (y que la anterior vuelva a poder descargarse) */
function cuidar(tabId, anterior) {
  try { if (anterior && anterior !== tabId) chrome.tabs.update(anterior, { autoDiscardable: true }, () => void chrome.runtime.lastError); } catch {}
  try { chrome.tabs.update(tabId, { autoDiscardable: false }, () => void chrome.runtime.lastError); } catch {}
}
/* los anuncios y el porteador se apuntan DE UNO EN UNO: dos pestañas que se anuncian a la vez (al arrancar el navegador, o al contestar
   las dos a «¿quién porta?») leían y escribían lo mismo a la vez, y una de las dos se perdía */
let _anuncioCola = Promise.resolve();
function enOrden(fn) { const p = _anuncioCola.then(fn, fn); _anuncioCola = p.catch(() => {}); return p; }
/** Una pestaña de tu Bytgon dice «yo porto»: al emparejar, al ponerse a la vista, al cambiar de conversación, o porque se le preguntó. */
function anotaAnuncio(tabId, d) { return enOrden(() => _anotaAnuncio(tabId, d)); }
async function _anotaAnuncio(tabId, d) {
  const an = await getAnuncios(), antes = an[tabId] || {}, t = now();
  const visible = d.visible !== false, porSiSola = d.porque !== 'pregunta';      /* un puente anterior no dice por qué: cuenta como «por sí sola» */
  const a = { tabId, at: t, usada: visible && porSiSola ? t : (antes.usada || 0), conv: String(d.convId || ''), titulo: trim(d.titulo || '', 120), v: Number(d.enlace) || 0 };
  an[tabId] = a;
  for (const k of Object.keys(an)) if (t - (an[k].at || 0) > 6 * 3600 * 1000) delete an[k];
  await sess.set('anuncios', an);
  /* porta esta si no había ninguna, si es la que ya portaba (se pone al día) o si la persona acaba de usarla */
  const p = await sess.get('portador');
  if (!p || !p.tabId || p.tabId === tabId || (visible && porSiSola)) { await sess.set('portador', a); cuidar(tabId, p && p.tabId); }
  if (d.idioma === 'es' || d.idioma === 'en') { try { await chrome.storage.local.set({ idioma: d.idioma }); } catch {} }
  for (const fn of (_esperaAnuncio.get(tabId) || []).slice()) fn(a);
  return a;
}
function olvidar(tabId) {
  return enOrden(async () => {
    const p = await sess.get('portador'); if (p && p.tabId === tabId) await sess.set('portador', null);
    const an = await getAnuncios(); if (an[tabId]) { delete an[tabId]; await sess.set('anuncios', an); }
  });
}
/** El porteador apuntado, si su pestaña sigue ahí, cargada y en tu Bytgon. (No se le pregunta: si no contesta, quien lo use busca otro.) */
async function portadorApuntado() {
  const o = await origenCasa(); if (!o) return null;
  const p = await sess.get('portador'); if (!p || !p.tabId) return null;
  try { const t = await chrome.tabs.get(p.tabId); if (originOf(t.url) === o && !t.discarded) return p; } catch {}
  return null;
}
/** Pregunta «¿quién porta?» a UNA pestaña y espera su anuncio. → el anuncio, o null. */
function preguntaQuien(tabId, ms) {
  const espera = esperaAnuncio(tabId, ms);
  try { chrome.tabs.sendMessage(tabId, { type: 'bus-to-admin', kind: 'who-carries', data: {} }, () => void chrome.runtime.lastError); } catch {}
  return espera;
}
/**
 * Busca la pestaña buena. → { p: el porteador | null, casa, chat } (cuántas pestañas de tu Bytgon hay, y cuántas en el chat).
 * despertar = se puede recargar una pestaña descargada (al abrir el chat, al escribir o al pulsar el botón; nunca en un repaso de fondo).
 */
let _buscando = null;
function buscarPortador(o) { if (!_buscando) _buscando = _buscar(o || {}).finally(() => { _buscando = null; }); return _buscando; }
async function _buscar({ despertar = true } = {}) {
  const origen = await origenCasa(); if (!origen) return { p: null, casa: 0, chat: 0 };
  let tabs = []; try { tabs = await chrome.tabs.query({}); } catch {}
  const c = E.candidatas({ tabs, anuncios: await getAnuncios(), origen });
  for (const x of c.lista) {
    let a = null;
    if (x.via === 'despertar') {
      if (!despertar) continue;
      await sess.set('intento', { que: 'despertando', tabId: x.id, desde: now() }); avisaEnlace();
      try { await chrome.tabs.reload(x.id); a = await esperaAnuncio(x.id, E.ESPERAS.DESPERTAR_MS); } catch {}
      await sess.set('intento', null);
    } else {
      if (x.via === 'preguntar') { try { await ensureContentScript(x.id); } catch {} }      /* su guion de pestaña puede haber muerto (extensión recargada) */
      a = await preguntaQuien(x.id, x.via === 'viva' ? E.ESPERAS.QUIEN_MS : E.ESPERAS.REINYECTAR_MS);
      if (!a && x.via === 'viva') { try { if (await ensureContentScript(x.id)) a = await preguntaQuien(x.id, E.ESPERAS.REINYECTAR_MS); } catch {} }
    }
    if (a) { await enOrden(async () => { const antes = await sess.get('portador'); await sess.set('portador', a); cuidar(a.tabId, antes && antes.tabId); }); return { p: a, casa: c.casa, chat: c.chat }; }
    await olvidar(x.id);
  }
  return { p: null, casa: c.casa, chat: c.chat };
}
/** El porteador (el apuntado si sigue ahí; si no, se busca). null si no hay panel a mano. */
async function portador() { return (await portadorApuntado()) || (await buscarPortador({ despertar: true })).p; }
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
  let p = await portador();
  if (!p) return 'sin-panel';
  const manda = (q) => sendToTab(q.tabId, { type: 'bus-to-admin', kind: 'ask-model', data: { id, messages: mensajes, maxSteps: 2, convId: convId || q.conv || '' } }, 5000);
  try { await manda(p); }
  catch {
    /* la apuntada no recibe (dormida, o su guion murió): se olvida y se busca OTRA una vez antes de rendirse */
    await olvidar(p.tabId); p = (await buscarPortador({ despertar: true })).p;
    if (!p) return 'sin-panel';
    try { await manda(p); } catch { await olvidar(p.tabId); return 'sin-panel'; }
  }
  return '';
}

/* ── las operaciones de conversación que se le piden a la pestaña porteadora (el puente «enlace/2» de tu panel) ──
 *   hilo    { modo, conv, tengo, desde, n } → { ok, conv, de, titulo, mensajes, seq, total, igual? }   los últimos mensajes de la conversación
 *   anexar  { conv, mensajes, crear }       → { ok, seq, total }                                       guardar en ESA conversación (no repite)
 * Las hace la página con tu sesión, contra el servidor de tu Bytgon: no dependen de qué conversación tenga abierta esa pestaña. */
const _ops = new Map();
function op(tabId, nombre, datos, ms) {
  const id = 'o' + now().toString(36) + Math.random().toString(36).slice(2, 7);
  return new Promise((ok, no) => {
    const fuera = setTimeout(() => { _ops.delete(id); no(fallo('sin-respuesta', 'La pestaña de tu Bytgon no ha contestado.')); }, ms || E.ESPERAS.OP_MS);
    _ops.set(id, { tabId, ok: (v) => { clearTimeout(fuera); _ops.delete(id); ok(v); } });
    sendToTab(tabId, { type: 'bus-to-admin', kind: 'conv-op', data: { id, op: nombre, ...(datos || {}) } }, 5000)
      .catch(() => { if (!_ops.has(id)) return; clearTimeout(fuera); _ops.delete(id); no(fallo('sin-guion', 'No hay nadie en la pestaña de tu Bytgon.')); });
  });
}

/* ============================ EL ENLACE (2.3): con qué conversación de tu Bytgon habla el Companion ============================
 * El enlace es un dato con nombre (chrome.storage.local.enlace): «sigo la conversación que tienes abierta en tu panel» (de fábrica)
 * o «sigo ESTA». El hilo que se enseña ES esa conversación, traída del servidor de tu Bytgon; lo que se escribe se guarda en ella.
 * Nada de esto se le da a los guiones de pestaña: solo al marco propio del chat (hilo.html), por su puerto. */
const _marcos = new Map();            // los marcos del chat abiertos: tabId → Set<puerto>
const _aire = new Map();              // lo que cada pestaña tiene «en el aire» (pensando, o por qué no pudo): tabId → { estado, texto }
const _extras = new Map();            // lo que se enseña en el chat de UNA pestaña y no es conversación (una captura, lo leído): tabId → [...]
let _actividad = 0;                   // cuándo hubo movimiento en el hilo
const HILO_VACIO = () => ({ conv: '', titulo: '', de: '', fichas: [], seq: 0, total: 0, vacia: true, at: 0 });
async function getEnlace() { const o = await origenCasa(); let e = null; try { e = (await chrome.storage.local.get('enlace')).enlace; } catch {} return E.enlaceValido(e, o); }
async function setEnlace(e) { try { await chrome.storage.local.set({ enlace: e }); } catch {} }
async function getHilo() { return (await sess.get('hilo')) || HILO_VACIO(); }
async function setHilo(h) { await sess.set('hilo', h); }
let _hiloCola = Promise.resolve();    /* los cambios del hilo, de uno en uno (leer-cambiar-guardar no se pisa) */
function conHilo(fn) { const p = _hiloCola.then(fn, fn); _hiloCola = p.catch(() => {}); return p; }
async function idioma() {
  let dicho = ''; try { dicho = (await chrome.storage.local.get('idioma')).idioma; } catch {}
  let nav = ''; try { nav = chrome.i18n.getUILanguage(); } catch { try { nav = navigator.language; } catch {} }
  return E.idiomaDe(dicho, nav);
}
const hayMarcos = () => { for (const s of _marcos.values()) if (s.size) return true; return false; };
const esNuevo = (p) => !!(p && (Number(p.v) || 0) >= E.PROTOCOLO);

/** Lo que hay AHORA: emparejado, pestañas de tu Bytgon, porteador. `buscar: false` = sin preguntar a nadie (para pintar ya). */
async function hechos({ buscar = true, despertar = true } = {}) {
  const origen = await origenCasa(); let pend = null; try { pend = (await chrome.storage.local.get('pendingPair')).pendingPair || null; } catch {}
  const h = { emparejada: !!origen, pendiente: !!pend, origenPendiente: pend ? String(pend.origin || '') : '', casa: 0, chat: 0, portador: null, intento: '', error: '' };
  if (!origen) return h;
  let p = await portadorApuntado();
  if (!p && buscar) { const r = await buscarPortador({ despertar }); p = r.p; h.casa = r.casa; h.chat = r.chat; }
  else if (!p) { let tabs = []; try { tabs = await chrome.tabs.query({}); } catch {} const c = E.candidatas({ tabs, anuncios: await getAnuncios(), origen }); h.casa = c.casa; h.chat = c.chat; }
  h.portador = p;
  const it = await sess.get('intento'); if (it && now() - (it.desde || 0) < E.ESPERAS.ABRIR_MS) h.intento = it.que;
  return h;
}
/** Apunta el estado del enlace para pintarlo; y, sin nada privado («ok», «espera» o «falta»), para la mascota de cada pestaña. */
async function apuntaEstado(est, h, hilo) {
  const visto = { codigo: est.codigo, accion: est.accion, ok: est.ok, de: hilo.de, titulo: hilo.titulo, conv: hilo.conv, vacia: !!hilo.vacia, cargando: !!hilo.porCargar, origen: h.origenPendiente || '', panel: (h.portador && h.portador.conv) || '', at: now() };
  await sess.set('enlaceVisto', visto);
  const marca = est.ok ? 'ok' : (est.codigo === 'abriendo' || est.codigo === 'despertando' ? 'espera' : 'falta');
  try { const { enlaceEstado } = await chrome.storage.local.get('enlaceEstado'); if (enlaceEstado !== marca) await chrome.storage.local.set({ enlaceEstado: marca }); } catch {}
  return visto;
}
/* un repaso barato (sin preguntar a ninguna pestaña ni traer nada): para que la línea de estado y la mascota digan lo que hay */
function avisaEnlace() { hechos({ buscar: false }).then(async (h) => { await apuntaEstado(E.estado(h), h, await getHilo()); publicar(); }).catch(() => {}); }

function aplicaHilo(hilo, r) {
  const conv = String(r.conv || ''), llega = E.cola(r.mensajes, E.TOPES.COLA);
  const base = { conv, titulo: trim(r.titulo || (conv === hilo.conv ? hilo.titulo : ''), 120), de: String(r.de || ''), seq: Number(r.seq) || 0, total: Number(r.total) || 0, at: now() };
  const fichas = conv !== hilo.conv ? llega : (r.igual ? hilo.fichas : E.une(hilo.fichas, llega));      /* otra conversación: hilo nuevo */
  return { ...base, fichas, vacia: !(base.total > 0) && !E.visibles(fichas).length };
}
/** Pone al día el enlace y el hilo (una sola vez aunque lo pidan varios a la vez). → { est, p, hilo, h } */
let _alDia = null;
function ponAlDia(o) { if (!_alDia) _alDia = _ponAlDia(o || {}).finally(() => { _alDia = null; }); return _alDia; }
async function _ponAlDia({ despertar = true, otra = 0 } = {}) {
  let h = await hechos({ despertar }), p = h.portador, hilo = await getHilo();
  const pedido = hilo.conv + '|' + (hilo.porCargar ? 1 : 0);
  if (esNuevo(p)) {
    const en = await getEnlace(), viva = await tareaViva();
    /* mientras Bytgon trabaja, el hilo no cambia de conversación: es la memoria de la tarea */
    const pide = viva && viva.conv && viva.conv === hilo.conv ? { modo: 'fija', conv: viva.conv, de: hilo.de } : { modo: en.modo, conv: en.conv };
    const trae = (q) => op(q.tabId, 'hilo', { ...pide, tengo: hilo.porCargar ? '' : hilo.conv, desde: hilo.seq, n: E.TOPES.COLA });
    let r = null;
    try { r = await trae(p); }
    catch {
      await olvidar(p.tabId); const b = await buscarPortador({ despertar }); p = b.p; h = { ...h, portador: p, casa: b.casa, chat: b.chat };
      if (esNuevo(p)) { try { r = await trae(p); } catch { await olvidar(p.tabId); p = null; h.portador = null; } }
    }
    /* lo traído puede ser YA de la conversación de antes: porque mientras tanto se ha elegido otra (cambió el enlace), porque tu panel ha cambiado
       de conversación y lo ha anunciado (cambió el hilo que se esperaba), o porque ha cambiado mientras su pestaña contestaba (la respuesta habla
       de una y dice que ya tiene abierta otra). Entonces NO se aplica —volvería el hilo de antes y se quedaría hasta la siguiente puesta al día—
       y se pide otra vez con lo de ahora. */
    if (r && r.ok && otra < 2) {
      const en2 = await getEnlace(), h2 = await getHilo();
      const viejo = en2.modo !== en.modo || en2.conv !== en.conv || (h2.conv + '|' + (h2.porCargar ? 1 : 0)) !== pedido || (pide.modo === 'panel' && r.de === 'panel' && !!r.chat && !!r.conv && !E.mismaConv(r.chat, r.conv));
      if (viejo) return _ponAlDia({ despertar: false, otra: otra + 1 });
    }
    if (r && r.ok && typeof r.chat === 'string' && h.portador) h.portador = { ...h.portador, conv: r.chat };      /* lo dice la propia pestaña en cada respuesta */
    if (r && r.ok === false && r.error === 'sin-sesion') h.error = 'sin-sesion';
    else if (r && r.ok) hilo = await conHilo(async () => { const n = aplicaHilo(await getHilo(), pide.de ? { ...r, de: pide.de } : r); await setHilo(n); return n; });
  }
  const est = E.estado(h);
  hilo = await getHilo();                                      /* el de AHORA: si entretanto se ha elegido otra, es lo que se enseña */
  await apuntaEstado(est, h, hilo); publicar();
  return { est, p, hilo, h };
}
/** Ponerse al día DESPUÉS de cambiar el enlace: si había una puesta al día en marcha, se pidió con el enlace de antes; se la deja acabar y se
 *  hace otra. Así al elegir conversación no vuelve el hilo de antes «un momento». */
async function alDiaFresco(o) { if (_alDia) { try { await _alDia; } catch {} } return ponAlDia(o); }
/** Lo que se acaba de elegir —o la conversación a la que acaba de pasar tu panel— se enseña YA (su nombre y «trayendo…»), sin esperar a que
 *  llegue de tu Bytgon. `soloSiOtra`: no hace nada si ya se enseñaba esa conversación. → true si lo ha puesto. */
async function adelanta(hilo, soloSiOtra) {
  let puesto = false;
  await conHilo(async () => { if (soloSiOtra && (await getHilo()).conv === hilo.conv) return; await setHilo(hilo); puesto = true; });
  if (!puesto) return false;
  const v = await sess.get('enlaceVisto');
  if (v) await sess.set('enlaceVisto', { ...v, de: hilo.de, titulo: hilo.titulo, conv: hilo.conv, vacia: !!hilo.vacia, cargando: !!hilo.porCargar, at: now() });
  publicar();
  return true;
}
/** Añade fichas al hilo que se enseña, si es de esa conversación. → true si era la que se enseña. */
async function anade(conv, fichas) {
  const mias = (fichas || []).filter(Boolean); if (!mias.length) return true;
  const fue = await conHilo(async () => { const h = await getHilo(); if (conv && h.conv !== conv) return false; h.fichas = E.une(h.fichas, mias); h.vacia = false; await setHilo(h); return true; });
  if (fue) publicar();
  return fue;
}
/* la memoria de una tarea cuya conversación NO es la que se enseña (empezada desde el panel en otra): aparte, para que el modelo recuerde sus pasos */
async function aparta(conv, fichas) { const a = (await sess.get('aparte')) || {}; a[conv] = E.une(a[conv] || [], fichas).slice(-E.TOPES.HILO); for (const k of Object.keys(a)) if (k !== conv && Object.keys(a).length > 3) delete a[k]; await sess.set('aparte', a); }
/** El hilo que lee el modelo en una pregunta de la conversación `conv`. */
async function hiloParaModelo(conv) {
  if (!esNuevo(await sess.get('portador'))) return getHistory();               /* un Bytgon anterior a la 2.3: el hilo propio de la extensión */
  const h = await getHilo(); if (!conv || h.conv === conv) return E.paraModelo(h.fichas);
  return E.paraModelo(((await sess.get('aparte')) || {})[conv] || []);
}
/** Guarda en tu conversación (por la pestaña porteadora) lo que haya por guardar. Si no se puede, queda marcado y se reintenta con lo siguiente. */
async function guardar(conv, fichas, { crear = false } = {}) {
  const h0 = await getHilo(), pend = h0.conv === conv ? E.porGuardar(h0.fichas) : [];
  const porMid = new Map(); for (const f of [...pend, ...(fichas || [])]) if (f && f.mid && !f.l && !f.x) porMid.set(f.mid, f);
  const lote = [...porMid.values()].sort((a, b) => (a.ts || 0) - (b.ts || 0)); if (!lote.length || !conv) return true;
  const manda = async () => { const p = await portador(); if (!esNuevo(p)) throw fallo('sin-panel', ''); try { return await op(p.tabId, 'anexar', { conv, mensajes: lote.map(E.aMensaje), crear: !!crear }); } catch (x) { await olvidar(p.tabId); throw x; } };
  let r = null;
  try { r = await manda(); } catch { try { r = await manda(); } catch { r = null; } }
  const bien = !!(r && r.ok);
  const sinNombre = await conHilo(async () => { const h = await getHilo(); if (h.conv !== conv) return false; h.fichas = E.marca(h.fichas, lote.map((f) => f.mid), bien ? '' : 'no'); if (bien) h.total = Math.max(h.total || 0, Number(r.total) || 0); await setHilo(h); return !h.titulo; });
  publicar();
  if (bien && sinNombre && hayMarcos()) ponAlDia({ despertar: false }).catch(() => {});      /* recién nacida: ya tiene nombre en tu Bytgon; que se vea */
  return bien;
}

/* ── la «vista»: lo que pinta cada marco abierto. Sale cada vez que cambia algo; con todos cerrados no se hace nada ── */
async function vistaPara(tabId) {
  const visto = (await sess.get('enlaceVisto')) || { codigo: (await origenCasa()) ? 'mirando' : 'sin-emparejar', accion: (await origenCasa()) ? '' : 'ajustes', ok: false };      /* aún no se ha mirado: «Buscando tu Bytgon…» (no un fallo) */
  const antiguo = visto.codigo === 'antiguo', hilo = await getHilo(), t = await tareaViva();
  const fichas = antiguo ? E.cola(await getHistory(), E.TOPES.HILO) : E.visibles(hilo.fichas);
  return { t: 'vista', v: VERSION, idioma: await idioma(), enlace: visto, hilo: { conv: antiguo ? '' : hilo.conv, fichas, mas: !antiguo && (hilo.total || 0) > fichas.length },
    voz: VOZ.vista(tabId), aire: _aire.get(tabId) || null, extras: _extras.get(tabId) || [], tarea: t ? { id: t.id, ronda: t.ronda, rondas: t.rondas, fase: t.fase, aqui: t.pestana === tabId } : null };
}
let _pub = null;
function publicar() {
  if (_pub || !hayMarcos()) return;
  _pub = setTimeout(async () => {
    _pub = null;
    for (const [tabId, ps] of _marcos) { if (!ps.size) continue; let v = null; try { v = await vistaPara(tabId); } catch { continue; } for (const pt of ps) { try { pt.postMessage(v); } catch {} } }
  }, 25);
}
/** Algo que se enseña en el chat de UNA pestaña y no es conversación (lo leído, una captura, un aviso). Vive mientras viva este fondo. */
function extra(tabId, x) {
  if (tabId == null) return;
  let l = (_extras.get(tabId) || []).concat([{ ...x, ts: now() }]);
  const fotos = l.filter((y) => y.tipo === 'captura'); if (fotos.length > 2) l = l.filter((y) => y.tipo !== 'captura' || fotos.indexOf(y) >= fotos.length - 2);
  _extras.set(tabId, l.slice(-12)); publicar();
}

async function abrirAjustes() { try { await chrome.runtime.openOptionsPage(); } catch { await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }); } }
/** Llevar a la persona a una pestaña (ponerla delante y traer su ventana). */
async function irA(tabId) { try { const t = await chrome.tabs.update(tabId, { active: true }); if (t && t.windowId != null && chrome.windows) chrome.windows.update(t.windowId, { focused: true }, () => void chrome.runtime.lastError); return true; } catch { return false; } }
/** EL botón: hace lo que falte para enlazar (lo que diga el estado). Solo corre por un gesto de la persona. */
async function arreglar() {
  const est = (await ponAlDia({ despertar: true })).est, origen = await origenCasa();      /* lo que falta AHORA (ya ha intentado despertar lo dormido) */
  if (est.ok) return;
  if (est.accion === 'ajustes') return abrirAjustes();
  if (est.accion === 'abrir' || est.accion === 'chat') {
    await sess.set('intento', { que: 'abriendo', desde: now() }); avisaEnlace();
    let nt = null; try { nt = await chrome.tabs.create({ url: origen + '/admin.html?chat=1', active: false }); } catch {}
    if (nt && nt.id) await esperaAnuncio(nt.id, E.ESPERAS.ABRIR_MS);
    await sess.set('intento', null);
  } else if (est.accion === 'despertar') {
    await sess.set('intento', { que: 'despertando', desde: now() }); avisaEnlace();
    let tabs = []; try { tabs = await chrome.tabs.query({}); } catch {}
    for (const t of tabs.filter((x) => E.esChat(x.url, origen))) { try { await chrome.tabs.reload(t.id); if (await esperaAnuncio(t.id, E.ESPERAS.DESPERTAR_MS)) break; } catch {} }
    await sess.set('intento', null);
  } else if (est.accion === 'ir') {
    let id = ((await sess.get('portador')) || {}).tabId;
    if (!id) { let tabs = []; try { tabs = await chrome.tabs.query({}); } catch {} const t = tabs.find((x) => originOf(x.url) === origen); id = t && t.id; }
    if (id) await irA(id);
    return;
  }
  await ponAlDia({ despertar: true });
}
/** La línea de estado, para la ventana de la extensión (que es de la extensión: puede llevar el título de la conversación). Esa ventana habla español: se le da en español. */
async function lineaAhora(idi) { const visto = (await sess.get('enlaceVisto')) || null; return visto ? { ...E.linea(visto, idi || await idioma()), codigo: visto.codigo } : null; }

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
        extra(t.pestana, { tipo: 'captura', dataUrl });         /* la imagen, solo al marco del chat de ESA pestaña: una captura no se reparte a todas */
        await broadcast({ type: 'task-event', taskId: t.id, tabId: t.pestana, kind: 'captura' });      /* a las pestañas, solo el aviso de que se tomó (sin la imagen) */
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
      const mensajes = mensajesModelo(G.instrucciones(ctx, t), await hiloParaModelo(t.conv), obs);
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
      publicar();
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
  for (const [qid, w] of _sueltas) { _sueltas.delete(qid); alPanel('abort-model', { id: qid }); w.no(fallo('cortado', 'Parado.')); }
  return n;
}

/* ============================ el mini-chat (fuera de una tarea) ============================ */
function preguntaSuelta(mensajes, conv) {
  const id = 'c' + now().toString(36) + Math.random().toString(36).slice(2, 6);
  const causa = (code) => fallo(G.causa({ code }).codigo, G.causa({ code }).mensaje);
  return new Promise((ok, no) => {
    const fuera = setTimeout(() => { _sueltas.delete(id); no(causa('tarda')); }, G.L.ESPERA_MODELO_MS);
    _sueltas.set(id, { ok: (v) => { clearTimeout(fuera); ok(v); }, no: (x) => { clearTimeout(fuera); no(x); } });
    velar();
    pedirAlModelo(id, mensajes, conv).then((mal) => {
      if (mal) { const w = _sueltas.get(id); _sueltas.delete(id); if (w) w.no(causa(mal)); return; }
      setTimeout(() => { if (!_acusadas.has(id) && _sueltas.has(id)) { const w = _sueltas.get(id); _sueltas.delete(id); w.no(causa('sin-panel')); } }, 8000);
    });
  });
}
/**
 * Un mensaje del chat. `listo` = lo que dijo ponAlDia() (si quien llama ya lo ha puesto al día).
 * Con el enlace hecho (un Bytgon con el puente 2.3) va a TU conversación; con uno anterior, como en la 2.2.
 */
async function chat(text, ctx, senderTabId, listo) {
  const cfg = await getCfg();
  if (!cfg.apiBase) throw fallo('sin-emparejar', 'Esta extensión aún no está emparejada con tu Bytgon. Abre tu panel en una pestaña y acéptalo en la ventana de la extensión.');
  const l = listo || await ponAlDia({ despertar: true });
  if (l.est.codigo === 'enlazado' && esNuevo(l.p)) return chatEnlazado(text, ctx, senderTabId, l.hilo);
  return chatDeAntes(text, ctx, senderTabId);
}
/** Con el enlace hecho: lo que escribes se GUARDA en tu conversación (por el servidor de tu Bytgon) y el modelo lee ESA conversación. */
async function chatEnlazado(text, ctx, senderTabId, hilo) {
  const viva = await tareaViva();
  let conv = hilo.conv, crear = false;
  if (!conv) {                                                 /* tu panel no tiene ninguna conversación todavía: nace aquí, y se queda con ella */
    conv = E.idNuevo(now(), Math.random().toString(36).slice(2)); crear = true;
    await setEnlace({ de: await origenCasa(), modo: 'fija', conv, titulo: '' });
    await conHilo(() => setHilo({ ...HILO_VACIO(), conv, de: 'fija' }));
    hilo = await getHilo();
  } else if (hilo.de === 'fija' && !(hilo.total > 0)) crear = true;
  const antes = E.paraModelo(hilo.fichas);
  const yo = E.deAqui({ role: 'user', content: text, ts: now(), mid: mid() }, 'guardar');
  await anade(conv, [yo]); _actividad = now();
  if (viva) {                                                  /* en plena tarea, lo que escribes entra como nota para el siguiente paso */
    await despachar(viva.id, { tipo: 'nota', texto: text });
    const acuse = E.T(await idioma()).anotado.replace('{n}', viva.ronda);
    await anade(conv, [E.deAqui({ role: 'assistant', content: acuse, ts: now(), mid: mid() }, 'aqui')]);      /* la frase hecha es solo de aquí */
    guardar(conv, [yo], { crear });
    return { reply: acuse, actions: [], taskId: viva.id, enlazado: true };
  }
  const guardada = guardar(conv, [yo], { crear });             /* a la vez que el modelo piensa: tu mensaje queda en tu conversación aunque él tarde o falle */
  const reply = await preguntaSuelta(mensajesModelo(G.instrucciones(ctx, null), antes, text), conv);
  const leido = G.leerAcciones(reply), prep = G.prepararAcciones(leido.acciones);
  const el = E.deAqui({ role: 'assistant', content: leido.texto || reply, ts: now(), mid: mid() }, 'guardar');
  await anade(conv, [el]); _actividad = now();
  guardada.then(() => guardar(conv, [el], {}), () => guardar(conv, [el], {}));
  let taskId = null;
  if (prep.acciones.length) { const t = await empezarTarea({ objetivo: text, conv, pestana: senderTabId, origen: 'companion', primeras: leido.acciones }); taskId = t.id; }
  return { reply: leido.texto || reply, actions: prep.acciones, taskId, enlazado: true };
}
/** Con un Bytgon anterior a la 2.3 (su puente no sabe leer ni guardar conversaciones): el hilo propio de la extensión y el reflejo en el chat del panel. */
async function chatDeAntes(text, ctx, senderTabId) {
  const viva = await tareaViva();
  if (viva) {                                                  /* en plena tarea, lo que escribes entra como nota para el siguiente paso */
    await despachar(viva.id, { tipo: 'nota', texto: text });
    const acuse = 'Anotado: lo tengo en cuenta en el siguiente paso (ronda ' + viva.ronda + ').';
    await recordMessages(viva.conv, [{ role: 'user', content: text }]);
    /* el acuse queda en el hilo del chat, EN SU SITIO; es «solo de aquí»: al chat del panel va lo que escribió la persona, no esta frase hecha */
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

/* ============================ EL MARCO DEL CHAT (hilo.html): un puerto por marco abierto ============================
 * El chat del Companion vive en un marco PROPIO de la extensión: la web visitada no puede leerlo, ni teclear en él, ni pulsar por la
 * persona. Aquí no entra nada de la página: solo lo que la persona hace DENTRO del marco. Ese marco no puede emparejar ni cambiar
 * ajustes (eso es de la ventana de la extensión): una web podría colocarlo donde quisiera. */
function tabDelPuerto(port, sirve) {
  const s = port.sender || {}, propia = !!RAIZ_EXT && String(s.url || '').indexOf(RAIZ_EXT) === 0 && (!s.id || !YO || s.id === YO);
  if (!propia) return null;
  if (s.tab && s.frameId) return s.tab.id;                       /* el marco, dentro de una pestaña: sirve a ESA pestaña (lo dice el navegador) */
  const n = Number(sirve); return Number.isInteger(n) && n > 0 ? n : (s.tab ? s.tab.id : null);   /* en su propia ventana: a la pestaña que diga */
}
async function preguntaDesde(tabId, texto, acusa) {
  texto = String(texto || '').trim().slice(0, 20000); if (!texto) { acusa(false); return; }
  if ((_aire.get(tabId) || {}).estado === 'pensando') { acusa(false); return; }      /* ya hay una pregunta en marcha en esta pestaña */
  const idi = await idioma();
  _aire.set(tabId, { estado: 'pensando', texto: '' }); publicar();
  let listo = null;
  try { listo = await ponAlDia({ despertar: true }); } catch {}
  if (!listo || !listo.est.ok) {                                /* sin enlace no se acepta: lo escrito se queda en la caja y arriba se dice qué falta */
    _aire.set(tabId, { estado: 'error', codigo: 'sin-panel', texto: E.causa('sin-panel', idi) }); publicar(); acusa(false); return;
  }
  acusa(true);
  try {
    const ctx = await collectCtx(tabId);                        /* la página desde la que se escribe la lee la extensión: no se le pide a la página */
    const dado = await chat(texto, ctx, tabId, listo);
    _aire.delete(tabId); publicar();
    return dado;
  } catch (x) {
    const cod = (x && x.codigo) || 'otro', det = x && x.detalle ? ' (' + trim(String(x.detalle).replace(/\s+/g, ' '), 160) + ')' : '';
    _aire.set(tabId, { estado: 'error', codigo: cod, texto: E.causa(cod, idi) + (cod === 'otro' || cod === 'servidor' ? det : '') });
  }
  publicar();
}
/* ── LA VOZ (2.5): dictado y llamada. Lo que hace está en voz-fondo.js; el micrófono se abre en un documento fuera de pantalla de la extensión ── */
const VOZ = creaVoz({ chrome, deps: { E, C: NUCLEO_VOZ, op, portador: () => portador(), esNuevo, preguntar: (tabId, texto) => preguntaDesde(tabId, texto, () => {}),
  parar: (porque) => pararTodo(porque), aire: (tabId) => _aire.get(tabId) || null, idioma: () => idioma(), publicar: () => publicar(), ahora: () => now(),
  alMarco: (tabId, m) => { for (const pt of (_marcos.get(tabId) || [])) { try { pt.postMessage(m); } catch { /* ese marco ya no está */ } } } } });
VOZ.arranque().catch(() => {});      /* si quedó un micrófono de una vida anterior del fondo, se suelta */
async function alMarco(port, m, dame, pon) {
  if (!m || typeof m !== 'object') return;
  if (m.op === 'hola') {
    const id = tabDelPuerto(port, m.sirve); if (id == null) { try { port.disconnect(); } catch {} return; }
    pon(id);
    try { chrome.tabs.sendMessage(id, { type: 'hilo-listo' }, () => void chrome.runtime.lastError); } catch {}
    try { port.postMessage(await vistaPara(id)); } catch {}       /* lo que ya se sabe, al instante… */
    await ponAlDia({ despertar: true });                           /* …y ahora, al día de verdad */
    return;
  }
  const tabId = dame(); if (tabId == null) return;
  const acusa = (ok) => { try { port.postMessage({ t: 'acuse', id: m.id, ok: !!ok }); } catch {} };
  switch (m.op) {
    case 'enviar': return preguntaDesde(tabId, m.texto, acusa);
    case 'refrescar': await ponAlDia({ despertar: false }); return;
    case 'enlazar': await arreglar(); return;
    case 'seguir': { const o = await origenCasa(); if (!o) return; await setEnlace({ de: o, modo: 'panel', conv: '', titulo: '' }); await alDiaFresco({ despertar: true }); return; }
    case 'nueva': {
      const visto = (await sess.get('enlaceVisto')) || {}; _aire.delete(tabId); _extras.delete(tabId);
      if (visto.codigo === 'antiguo') { await chrome.storage.local.set({ history: [] }); publicar(); return; }      /* con un Bytgon anterior: como en la 2.2 */
      const o = await origenCasa(); if (!o) return;
      const conv = E.idNuevo(now(), Math.random().toString(36).slice(2));
      await setEnlace({ de: o, modo: 'fija', conv, titulo: '' });
      await conHilo(() => setHilo({ ...HILO_VACIO(), conv, de: 'fija' }));
      await alDiaFresco({ despertar: false }); return;
    }
    /* ── 2.4 · ELEGIR CONVERSACIÓN ── */
    case 'lista': {                                             /* la lista de tus conversaciones: de la pestaña de tu panel a ESTE marco; aquí no se guarda */
      const dice = (r) => { try { port.postMessage({ t: 'lista', id: m.id, ...r }); } catch {} };
      let l = null; try { l = await ponAlDia({ despertar: true }); } catch {}
      if (!l || !l.est.ok) return dice({ ok: false, error: 'sin-enlace' });
      if (!esNuevo(l.p)) return dice({ ok: false, error: 'antigua' });
      let r = null;
      try { r = await op(l.p.tabId, 'lista', { max: E.TOPES.LISTA }, E.ESPERAS.LISTA_MS); } catch { return dice({ ok: false, error: 'fallo' }); }
      if (!r || !r.ok) return dice({ ok: false, error: r && r.error === 'no-se' ? 'antigua' : (r && r.error === 'sin-sesion' ? 'sin-sesion' : 'fallo') });
      const h = await getHilo();
      return dice({ ok: true, fuente: r.fuente === 'indice' ? 'indice' : 'catalogo', preparando: !!r.preparando, panel: String(r.panel || '').slice(0, 200), enlazada: h.conv || '',
        filas: (Array.isArray(r.filas) ? r.filas : []).slice(0, E.TOPES.LISTA).map(E.filaValida).filter(Boolean) });
    }
    case 'elegir': {                                            /* «sigo ESTA» (una de tu central); si es la que tiene abierta tu panel, «sigo la de mi panel» */
      const dice = (ok, error) => { try { port.postMessage({ t: 'elegida', id: m.id, ok: !!ok, error: error || '' }); } catch {} };
      const o = await origenCasa(), conv = String(m.conv || '').slice(0, 120);
      if (!o || !conv || conv !== E.limpiaId(conv)) return dice(false, 'fallo');      /* una del archivo no se sigue desde aquí: se abre en el panel (enPanel) */
      if (await tareaViva()) return dice(false, 'tarea');       /* con una tarea en marcha el hilo es su memoria: no se cambia a mitad */
      /* ¿es la que tiene abierta tu panel? Lo más reciente que se sabe: lo que dijo su pestaña en la última puesta al día, o su último anuncio */
      const p = await portadorApuntado(), visto = (await sess.get('enlaceVisto')) || {}, titulo = trim(m.titulo || '', E.TOPES.TITULO);
      const delPanel = E.mismaConv(visto.panel || (p && p.conv) || '', conv);
      _aire.delete(tabId); _extras.delete(tabId);
      if (delPanel) await setEnlace({ de: o, modo: 'panel', conv: '', titulo: '' });
      else await setEnlace({ de: o, modo: 'fija', conv, titulo });
      await adelanta({ ...HILO_VACIO(), conv, de: delPanel ? 'panel' : 'fija', titulo, vacia: false, porCargar: true });
      dice(true); await alDiaFresco({ despertar: true }); return;
    }
    case 'enPanel': {                                           /* «Abrirla en mi panel»: tu panel abre esa conversación y el Companion pasa a seguir la de tu panel */
      const dice = (ok, error) => { try { port.postMessage({ t: 'elegida', id: m.id, ok: !!ok, error: error || '' }); } catch {} };
      const o = await origenCasa(); if (!o) return dice(false, 'fallo');
      if (await tareaViva()) return dice(false, 'tarea');
      let l = null; try { l = await ponAlDia({ despertar: true }); } catch {}
      if (!l || !l.est.ok) return dice(false, 'sin-enlace');
      if (!esNuevo(l.p)) return dice(false, 'antigua');
      const h = await getHilo(), conv = String(m.conv || h.conv || '').slice(0, 200); if (!conv) return dice(false, 'fallo');
      let r = null; try { r = await op(l.p.tabId, 'abrir', { conv, ref: String(m.ref || '').slice(0, 400) }, E.ESPERAS.ABRIR_CONV_MS); } catch { r = null; }
      if (!r || !r.ok) return dice(false, r && r.error === 'ocupado' ? 'ocupado' : (r && r.error === 'no-se' ? 'antigua' : 'no-abre'));
      _aire.delete(tabId); _extras.delete(tabId);
      await setEnlace({ de: o, modo: 'panel', conv: '', titulo: '' });
      /* si es OTRA que la que se enseñaba (una del archivo), se enseña YA con su nombre —el de la fila: tu panel puede no tenerla aún en su
         lista para decirlo él—; si es la misma (la elegida, que ahora abre tu panel), su hilo ya está aquí y no se vuelve a traer */
      const nueva = String(r.conv || conv);
      if (!E.mismaConv(h.conv, nueva)) await adelanta({ ...HILO_VACIO(), conv: nueva, de: 'panel', titulo: trim(m.titulo || '', 120), vacia: false, porCargar: true });
      dice(true); await alDiaFresco({ despertar: false }); return;
    }
    case 'voz': await VOZ.orden(tabId, m); return;              /* dictar · llamar · parar · silenciar · callar */
    case 'parar': VOZ.orden(tabId, { que: 'callar' }).catch(() => {}); await pararTodo('botón Parar del chat'); if ((_aire.get(tabId) || {}).estado === 'pensando') _aire.delete(tabId); publicar(); return;
    case 'cerrar': try { chrome.tabs.sendMessage(tabId, { type: 'hilo-cerrar' }, () => void chrome.runtime.lastError); } catch {} return;
    case 'ver': {
      const o = await origenCasa(), h = await getHilo(), p = await portadorApuntado(); if (!o) return;
      if (p && h.conv && p.conv === h.conv) { await irA(p.tabId); return; }
      try { await chrome.tabs.create({ url: o + '/admin.html?' + (h.conv ? 'c=' + encodeURIComponent(h.conv) : 'chat=1') }); } catch {}
      return;
    }
  }
}
try {
  chrome.runtime.onConnect.addListener((port) => {
    if (!port || port.name !== 'bytgon-hilo') return;
    let tabId = null;
    const suelta = () => { if (tabId == null) return; const s = _marcos.get(tabId); if (s) { s.delete(port); if (!s.size) { _marcos.delete(tabId); VOZ.sinMarco(tabId).catch(() => {}); } } };
    const pon = (id) => { suelta(); tabId = id; let s = _marcos.get(id); if (!s) _marcos.set(id, s = new Set()); s.add(port); };
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; suelta(); });
    port.onMessage.addListener((m) => { alMarco(port, m, () => tabId, pon).catch((x) => console.warn('[Bytgon] marco', m && m.op, x)); });
  });
} catch {}
/* al instalar, actualizar o recargar la extensión, los guiones de las pestañas ya abiertas quedan huérfanos (toda llamada suya falla):
   se vuelven a inyectar, para que la mascota y el enlace sigan vivos sin recargar cada página */
async function reinyectar() {
  let tabs = []; try { tabs = await chrome.tabs.query({}); } catch {}
  for (const t of tabs) { if (!t.id || t.discarded || !/^https?:/i.test(String(t.url || ''))) continue; ensureContentScript(t.id).catch(() => {}); }
}

/* ============================ mensajes ============================ */
const _notasVistas = new Set();
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      const senderTabId = sender?.tab?.id;
      if (msg && (msg.type === 'voz-ev' || msg.type === 'voz-permiso')) { VOZ.llega(msg, sender).catch((x) => console.warn('[Bytgon] voz', x)); return sendResponse({ ok: true }); }      /* (solo valen de páginas propias de la extensión: lo mira voz-fondo.js) */
      const deLaExtension = G.deLaExtension(sender, RAIZ_EXT, YO);   /* su ventana, o esa misma página abierta en una pestaña («Ajustes»): nunca una web */
      switch (msg.type) {
        case 'ping': return sendResponse({ pong: true, v: VERSION });
        case 'whoami': return sendResponse({ ok: true, tabId: senderTabId || null });
        /* el chat de la 2.3 entra por el PUERTO de su marco; este mensaje queda para un guion de pestaña de antes. Con el enlace hecho no se le
           devuelve el texto (es tu conversación: la pinta el marco); con un Bytgon anterior, como en la 2.2 */
        case 'chat': { const r = await chat(String(msg.text || ''), msg.ctx, senderTabId); return sendResponse(r && r.enlazado ? { ok: true, enlazado: true, taskId: r.taskId || null } : { ok: true, ...r }); }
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
          if (kind === 'carrier-ready') {
            const a = await anotaAnuncio(senderTabId, { ...d, convId: d.convId || msg.convId || '' });
            /* si sigues la de tu panel y esa pestaña ha cambiado de conversación, el hilo de antes ya no es el tuyo: se dice el nuevo y se trae */
            if (esNuevo(a)) {
              const p = await sess.get('portador'), en = await getEnlace();
              if (p && p.tabId === senderTabId && en.modo === 'panel' && a.conv && !(await tareaViva())) await adelanta({ ...HILO_VACIO(), conv: a.conv, titulo: a.titulo, de: 'panel', vacia: false, porCargar: true }, true);
            }
            if (hayMarcos()) ponAlDia({ despertar: false }).catch(() => {}); else avisaEnlace();
            return sendResponse({ ok: true, v: VERSION });
          }
          if (kind === 'conv-reply') { const w = _ops.get(String(d.id || '')); if (w && w.tabId === senderTabId) w.ok(d); return sendResponse({ ok: true }); }
          if (kind === 'ask-ack') { _acusadas.add(String(d.id || '')); if (_acusadas.size > 200) _acusadas.delete(_acusadas.values().next().value); return sendResponse({ ok: true }); }
          if (kind === 'model-reply') {
            const id = String(d.id || ''); _acusadas.add(id);
            const w = _sueltas.get(id);
            if (w) { _sueltas.delete(id); if (d.ok) w.ok(String(d.text || '')); else w.no(Object.assign(fallo(G.causa(d.error).codigo, G.causa(d.error).mensaje), { detalle: d.error && d.error.message })); return sendResponse({ ok: true }); }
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
            /* SOLO la pestaña que porta puede decir qué conversación tiene (antes lo cambiaba cualquier pestaña del panel: con dos, se cruzaban) */
            const p = await sess.get('portador'); if (p && p.tabId === senderTabId && conv && p.conv !== conv) await sess.set('portador', { ...p, conv });
            if (esNuevo(p)) {
              /* 2.3: el hilo se trae del servidor; esto adelanta lo que el panel acaba de pintar y dice «hay movimiento» */
              const h = await getHilo();
              if (conv && conv === h.conv) { await anade(conv, E.cola(lista, E.TOPES.COLA)); _actividad = now(); }
            } else {
              await appendHistory(lista); publicar();
            }
            /* lo que la persona escribe en el panel durante una tarea entra como nota */
            const t = await tareaViva();
            if (t) for (const m of lista) { if (m.role !== 'user' || (m.meta && m.meta.synthetic) || (m.ts || 0) <= t.creada) continue; const fp = msgFp(m); if (_notasVistas.has(fp)) continue; _notasVistas.add(fp); await despachar(t.id, { tipo: 'nota', texto: String(m.content || '') }); }
            return sendResponse({ ok: true });
          }
          return sendResponse({ ok: true });
        }
        case 'load-remote-history': return sendResponse({ ok: true, messages: [] });      /* 2.3: el hilo es de tu Bytgon; solo lo recibe el marco propio del chat, por su puerto */
        case 'capture-tab': {
          try { const dataUrl = await capturaLaPestana(); return sendResponse({ ok: true, dataUrl }); }
          catch (e) { return sendResponse({ ok: false, error: String(e.message || e) }); }
        }
        case 'open-panel': {
          const o = await origenCasa(); if (!o) return sendResponse({ ok: false, error: 'sin-emparejar' });
          /* antes abría OTRA pestaña cada vez (y con varias, el enlace se cruzaba): si tu Bytgon ya está abierto, se te lleva a él */
          let tabs = []; try { tabs = await chrome.tabs.query({}); } catch {}
          const p = await portadorApuntado(), mia = (p && tabs.find((x) => x.id === p.tabId)) || tabs.find((x) => E.esChat(x.url, o)) || tabs.find((x) => originOf(x.url) === o);
          if (mia && await irA(mia.id)) return sendResponse({ ok: true, reused: true });
          await chrome.tabs.create({ url: o + '/admin.html?chat=1' }); return sendResponse({ ok: true });
        }
        /* ── lo que pide el guion de pestaña para el chat de SU pestaña (por un gesto de la persona en el menú de la mascota) ── */
        case 'hilo-pedir': { if (senderTabId == null) return sendResponse({ ok: false }); preguntaDesde(senderTabId, msg.text, () => {}); return sendResponse({ ok: true }); }
        case 'hilo-nota': { if (senderTabId != null) extra(senderTabId, { tipo: 'nota', clase: msg.clase === 's' ? 's' : 't', texto: trim(msg.texto, 4000) }); return sendResponse({ ok: true }); }
        case 'hilo-captura': {                                 /* «Captura» del menú de la mascota: la imagen va al marco del chat de ESA pestaña; no vuelve a la página */
          if (senderTabId == null) return sendResponse({ ok: false });
          try { const foto = await capturaLaPestana(); extra(senderTabId, { tipo: 'captura', dataUrl: foto }); return sendResponse({ ok: true }); }
          catch (e) { extra(senderTabId, { tipo: 'nota', clase: 't', texto: E.T(await idioma()).capturaNo + String(e.message || e) }); return sendResponse({ ok: false, error: String(e.message || e) }); }
        }
        case 'hilo-ventana': {                                 /* la página no deja meter el marco: el chat, en una ventana aparte de la extensión */
          if (senderTabId == null || !chrome.windows) return sendResponse({ ok: false });
          try { await chrome.windows.create({ url: chrome.runtime.getURL('hilo.html') + '?tab=' + senderTabId, type: 'popup', width: 440, height: 680 }); return sendResponse({ ok: true }); }
          catch (e) { return sendResponse({ ok: false, error: String(e.message || e) }); }
        }
        /* ── el enlace, para la ventana de la extensión ── */
        case 'enlace-ahora': { if (!deLaExtension) return sendResponse({ ok: false, error: 'solo-desde-la-extension' }); await ponAlDia({ despertar: false }); return sendResponse({ ok: true, enlace: await lineaAhora('es') }); }
        case 'enlazar': { if (!deLaExtension) return sendResponse({ ok: false, error: 'solo-desde-la-extension' }); await arreglar(); return sendResponse({ ok: true, enlace: await lineaAhora('es') }); }
        case 'open-options': { try { await chrome.runtime.openOptionsPage(); } catch { await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }); } return sendResponse({ ok: true }); }
        case 'new-conversation': { await chrome.storage.local.set({ history: [] }); return sendResponse({ ok: true }); }
        case 'get-config': {                                   /* nada reservado: aquí ya no hay ninguna llave que devolver */
          const cfg = await getCfg(), t = await tareaViva(), p = await sess.get('portador');
          const st = await chrome.storage.local.get('pendingPair');
          return sendResponse({ ok: true, v: VERSION, apiBase: cfg.apiBase, paired: !!cfg.apiBase, maxRounds: cfg.maxRounds, ritmo: cfg.ritmo, hidden: !!cfg.hidden, panelAbierto: !!(p && p.tabId && await tabExiste(p.tabId)), enlace: deLaExtension ? await lineaAhora('es') : null,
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
          if (msg.type === 'unpair') { await pararTodo('desemparejada'); await chrome.storage.local.remove(['apiBase', 'pendingPair', 'history', 'enlace', 'enlaceEstado', 'idioma']); await sess.set('portador', null); await sess.set('anuncios', {}); await sess.set('hilo', null); await sess.set('enlaceVisto', null); publicar(); try { chrome.action.setBadgeText({ text: '' }); } catch {} return sendResponse({ ok: true, paired: false }); }
          const st = await chrome.storage.local.get('pendingPair'); const pp = st && st.pendingPair;
          const yes = msg.type === 'pair-accept' && pp && pp.origin && originOf(pp.origin) === pp.origin;
          if (yes) { await pararTodo('cambio de Bytgon'); await chrome.storage.local.set({ apiBase: pp.origin, history: [] }); await chrome.storage.local.remove(['enlace', 'enlaceEstado']); await sess.set('portador', null); await sess.set('anuncios', {}); await sess.set('hilo', null); await sess.set('enlaceVisto', null); }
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
try {
  chrome.tabs.onRemoved.addListener(async (tabId) => {
    const p = await sess.get('portador'), era = !!(p && p.tabId === tabId);
    await olvidar(tabId); _marcos.delete(tabId); _aire.delete(tabId); _extras.delete(tabId);
    if (era) { if (hayMarcos()) ponAlDia({ despertar: false }).catch(() => {}); else avisaEnlace(); }      /* se cerró la que portaba: se busca otra o se dice */
  });
  /* una pestaña de tu Bytgon que se había anunciado NAVEGA fuera del chat (al Inicio, a un lab, a otra web): deja de contar en el acto,
     sin esperar a que no conteste; la mascota y el chat lo dicen enseguida. Si sigue en el chat (otra conversación en la dirección), nada. */
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (!info || !info.url) return;
    (async () => {
      const an = await getAnuncios(), p = await sess.get('portador');
      if (!an[tabId] && !(p && p.tabId === tabId)) return;
      if (E.esChat(info.url, await origenCasa())) return;
      await olvidar(tabId);
      if (hayMarcos()) ponAlDia({ despertar: false }).catch(() => {}); else avisaEnlace();
    })().catch(() => {});
  });
} catch {}

/* ============================ atajos y menú ============================ */
chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd === 'stop-task') { await pararTodo('atajo de teclado'); return; }      /* PARAR con el teclado, desde cualquier pestaña */
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (cmd === 'toggle-pet') chrome.tabs.sendMessage(tab.id, { type: 'toggle-pet' }, () => void chrome.runtime.lastError);
  if (cmd === 'open-chat') chrome.tabs.sendMessage(tab.id, { type: 'open-chat' }, () => void chrome.runtime.lastError);
});
chrome.runtime.onInstalled.addListener((d) => {
  if (d && (d.reason === 'install' || d.reason === 'update')) reinyectar().catch(() => {});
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
/* 2.3 · UNA vez por carga de la extensión (recargada, activada otra vez, actualizada): las pestañas que ya estaban abiertas se quedaron con un
   guion huérfano y se les vuelve a inyectar. La marca vive en el almacén de sesión, que se vacía justo en esos casos; a una pestaña cuyo guion
   contesta no se le inyecta nada (y un guion ya cargado en su mundo no se carga dos veces). */
(async () => { try { if (await sess.get('reinyectado')) return; await sess.set('reinyectado', now()); await reinyectar(); } catch {} })();
setTimeout(latido, 1200);                                      /* si este fondo se reinició con una tarea a medias, se retoma SIN repetir nada */

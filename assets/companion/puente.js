/* assets/companion/puente.js — EL PUENTE DEL PANEL CON LA EXTENSIÓN BYTGON COMPANION (extensión 2.2)
 * ============================================================================================================
 * Sustituye a las partes (2), (3) y (4) del bloque «bridge v46.6» de admin.html. Qué cambia y por qué:
 *
 *  · NINGUNA LLAVE POR LA PÁGINA. Antes el panel pedía al servidor un testigo fijo en cada carga y lo publicaba
 *    —con las claves de proveedores del usuario— con window.postMessage dirigido a cualquier origen: lo podía leer cualquier guion
 *    de la página y cualquier otra extensión. Ahora por la página solo viaja «este es mi origen».
 *  · EL PANEL ES EL PORTEADOR. La extensión no puede llamar al modelo (no tiene con qué): se lo pide a esta
 *    pestaña, que lo llama con la sesión del dueño. Cada pregunta lleva identificador: si llega dos veces, se
 *    contesta lo mismo SIN volver a llamar (ni a cobrar).
 *  · NADA EN REPOSO. Sin extensión no arranca ningún temporizador. Con ella, UN vigía: 0,8 s con actividad,
 *    5 s en calma y PARADO con la pestaña oculta. (Antes: cuatro temporizadores para siempre: 0,6 · 0,9 · 2,5 · 4 s.)
 *  · PARAR. Una barra «Parar» mientras la extensión trabaja, y las preguntas de la tarea (repetición, permiso)
 *    salen también aquí.
 *  · LA CAUSA. Si la extensión no coge una tarea, se dice por qué.
 *
 * IDIOMAS (la capa assets/bytgon-i18n.js traduce lo ya pintado, con assets/i18n/en/panel.json):
 *  · TODA frase que este archivo pinta está en FRASES y en CAUSAS (abajo): de ahí salen la interfaz y la comprobación del
 *    diccionario (banco «cp-test», bloque I). Una frase nueva = una entrada ahí + su traducción en el diccionario.
 *  · Lo que NO es de la casa —el objetivo de una tarea, lo que una acción va a hacer en una web, el resumen del modelo— va en un
 *    elemento con translate="no": no se traduce nunca.
 *  · Lo que se repinta (la barra, con cada paso) se escribe SOLO si cambia, comparando con el ORIGINAL en español
 *    (BytgonI18n.orig / origAttr) y no con lo que hay en pantalla: en inglés la capa ya lo tradujo, y compararlo con el texto
 *    del DOM lo reescribiría una y otra vez.
 *
 * EL ENLACE (extensión 2.3 · «enlace/2»): además de llamar al modelo, esta pestaña le dice a la extensión QUÉ conversación tienes abierta
 *  (con su título, y cuándo cambia) y le lee y le guarda mensajes de CUALQUIER conversación tuya por el servidor (/api/conv-sync), con tu
 *  sesión. Así lo que escribes en el Companion va a la conversación que dice, tenga esta pestaña abierta la que tenga. El reflejo de antes
 *  (meterlo en la memoria de este chat) se queda solo para la extensión 2.2.
 *
 * ELEGIR CONVERSACIÓN (extensión 2.4): la extensión puede pedir la LISTA de tus conversaciones (el catálogo de tu servidor,
 *  /api/conversaciones; sin él, el índice de siempre) y que este panel ABRA una (solo desde un botón del Companion, y nunca con el chat
 *  trabajando). La lista se le da al marco propio del chat de la extensión: no se guarda ni pasa por la página que estés visitando.
 *
 * LA VOZ (extensión 2.5): la extensión graba en un documento suyo (nunca en la página que visitas) y esta pestaña manda cada frase a TU
 *  servidor, con tu sesión, para pasarla a texto (/api/transcribe). Aquí no se graba nada ni se guarda el audio.
 *
 * La parte de arriba (NUCLEO) no toca el navegador: se prueba tal cual en Node.
 * ========================================================================================================== */
(function (raiz, fabrica) {
  var api = fabrica(raiz);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (raiz && raiz.document) raiz.BytgonCompanionPuente = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (raiz) {
  'use strict';

  /* ══════════════════════════════ NÚCLEO (puro) ══════════════════════════════ */
  var MIN_EXT = [2, 2];                     /* la extensión que entiende este puente */
  var ACTIVO_MS = 800, CALMA_MS = 5000, RECIENTE_MS = 60000;

  /* ── TODAS las frases que este archivo pinta en el panel (única fuente) ── */
  var FRASES = {
    parar: 'Parar',
    pararAria: 'Parar a Bytgon: corta lo que esté haciendo en tu navegador',
    parando: 'Parando…',
    cerrar: 'Cerrar', cerrarAria: 'Cerrar el aviso',
    trabajando: 'Bytgon está trabajando en tu navegador',
    pensando: 'Bytgon está pensando el siguiente paso en tu navegador',
    esperando: 'Bytgon está esperando tu respuesta',
    esperandoPermiso: 'Bytgon está esperando tu permiso',
    hecha: 'Tarea del navegador terminada',
    vacia: 'La tarea del navegador terminó sin hacer nada',
    parada: 'Parado: no hace nada más en tu navegador',
    fallo: 'La tarea del navegador no ha podido seguir',
    pregunta: 'Bytgon pregunta', si: 'Sí', no: 'No',
    tarjeta: 'Tarea para tu navegador',
    tarjetaNota: 'Lo hará la extensión Bytgon Companion, paso a paso. Lo que envíe o pague algo te lo preguntará antes.',
    tarjetaSi: 'Hacerlo en mi navegador',
    empiezaEn: 'Empieza en:',
    enviada: 'Tarea enviada a tu navegador. La ves aquí, paso a paso, y la puedes parar cuando quieras.',
    autoSi: 'Las tareas de navegador empezarán sin preguntar.',
    autoNo: 'Las tareas de navegador pedirán tu permiso antes de empezar.',
    /* por qué la extensión no ha cogido una tarea */
    rCallada: 'La extensión no contesta. Puede que se esté reiniciando: vuelve a intentarlo en unos segundos.',
    rOrigen: 'La extensión está emparejada con OTRO Bytgon (o con ninguno). Ábrela con su icono y empareja este.',
    rConfirmar: 'Falta aceptar el emparejado: pulsa el icono de la extensión (verás un «1») y elige «Emparejar».',
    rOcupada: 'La extensión ya está con otra tarea: párala o espera a que termine.',
    rObjetivo: 'La tarea no decía qué hay que hacer.',
    rPestana: 'No hay ninguna pestaña abierta donde trabajar: abre una y vuelve a intentarlo.',
    rDireccion: 'La dirección de la tarea no es una página web (solo se abren direcciones http o https).',
    rFondo: 'La extensión se está reiniciando. Vuelve a intentarlo en unos segundos.',
    rOtro: 'La extensión no ha podido empezar la tarea.'
  };
  /* la causa de un final, en corto (va detrás de la frase principal de la barra). La explicación larga la escribe la extensión en SU mini-chat
     y en el historial de la conversación como mensaje de sistema, que el chat del panel no pinta: por eso un final con causa NO se va solo. */
  var CAUSAS = {
    'sin-panel': 'no encuentra tu panel abierto',
    'sin-sesion': 'tu sesión del panel ha caducado',
    'sin-saldo': 'el proveedor del modelo no tiene saldo',
    'sin-proveedor': 'no hay ningún proveedor de IA elegido',
    'no-permitido': 'tu Bytgon ha rechazado la petición',
    'demasiadas': 'el proveedor pide ir más despacio',
    'servidor': 'tu Bytgon no responde',
    'red': 'no hay conexión con tu Bytgon',
    'tarda': 'el modelo ha tardado demasiado',
    'cortado': 'la pregunta al modelo se cortó',
    'vacio': 'el modelo ha contestado sin texto',
    'otro': 'el modelo ha devuelto un error',
    'tiempo': 'ha pasado el tiempo máximo de una tarea',
    'sin-avance': 'llevaba varias rondas sin conseguir nada',
    'pestana-cerrada': 'se ha cerrado la pestaña donde trabajaba',
    'tope': 'ha llegado al tope de rondas',
    'sin-acciones': 'el modelo no ha pedido ninguna acción'
  };
  /* las frases con un dato dentro (en el diccionario van como patrón) */
  function fraseAntigua(v) { return 'Tu extensión Bytgon Companion es antigua (' + (v || '2.1 o anterior') + '). Actualízala a la 2.2: la anterior guardaba una llave que este Bytgon ya no acepta.'; }
  function fraseRonda(n, m) { return 'ronda ' + n + ' de ' + m; }
  function fraseRelevoRaro(codigo) { return 'La extensión no ha podido empezar la tarea (' + String(codigo).slice(0, 40) + ').'; }

  function version(v) { var p = String(v || '').split('.'); return [parseInt(p[0], 10) || 0, parseInt(p[1], 10) || 0]; }
  function extVale(v) { var a = version(v); return a[0] > MIN_EXT[0] || (a[0] === MIN_EXT[0] && a[1] >= MIN_EXT[1]); }
  function clave(m) { return (m && m.mid) || (((m && m.role) || '?') + ':' + ((m && m.ts) || 0) + ':' + String((m && m.content) || '').slice(0, 80)); }

  /** El bloque ```bytgon-browser-task``` de una respuesta del agente, o null. */
  function leerTarea(texto) {
    var m = String(texto || '').match(/```bytgon-browser-task\s*([\s\S]*?)```/i);
    if (!m) return null;
    try { var t = JSON.parse(m[1].trim()); if (t && typeof t === 'object' && typeof t.goal === 'string' && t.goal.trim()) return { goal: t.goal.slice(0, 4000), url: typeof t.url === 'string' ? t.url : '', notes: typeof t.notes === 'string' ? t.notes.slice(0, 2000) : '' }; } catch (e) {}
    return null;
  }
  /** Cuánto esperar hasta la siguiente mirada. 0 = NO mirar (no hay extensión, o la pestaña está oculta). */
  function siguienteEspera(o) {
    if (!o || !o.ext || !o.emparejada || o.oculta) return 0;
    return (o.ocupado || (o.ahora - (o.ultimaActividad || 0)) < RECIENTE_MS) ? ACTIVO_MS : CALMA_MS;
  }
  /** Un fallo de /api/admin-ai dicho con su causa: { code, message, retry_s }. Los códigos son los de guardia.js. */
  function causaHttp(estado, cuerpo, cabeceraEspera) {
    var txt = String(cuerpo || '').replace(/\s+/g, ' ').slice(0, 200);
    var e = { code: 'otro', message: txt, retry_s: 0 };
    if (estado === 401) e.code = 'sin-sesion';
    else if (estado === 402 || /insufficient|sin saldo|saldo insuficiente|no credit|quota/i.test(txt)) e.code = 'sin-saldo';
    else if (estado === 403) e.code = 'no-permitido';
    else if (estado === 429) { e.code = 'demasiadas'; e.retry_s = Math.max(0, Math.min(120, parseInt(cabeceraEspera, 10) || 0)); }
    else if (estado === 400 && /missing provider/i.test(txt)) e.code = 'sin-proveedor';
    else if (estado >= 500) e.code = 'servidor';
    return e;
  }
  /* un aviso del servidor, dicho en limpio: sin saltos, sin dibujos (los avisos del agente llevan emojis; aquí no se pinta ninguno) y corto */
  function limpio(t) { return String(t == null ? '' : t).replace(/[\u2190-\u21ff\u2300-\u27bf\u2b00-\u2bff\ufe0f\u200d]|[\ud83c-\ud83e][\udc00-\udfff]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200); }
  /** Un turno que el servidor da por NO contestado (ok:false) → su causa con los códigos de guardia.js. `error_limit` (v240: credit ·
   *  rate · daily · unavailable) manda si viene; si no, `error_kind`, donde «quota» vale tanto para «sin saldo» como para «vas muy
   *  deprisa» (lo distingue el texto). Lo que no se reconoce queda en «otro», que enseña el aviso del servidor tal cual. */
  function causaTurno(d, texto) {
    var k = String(d.error_kind || ''), lim = String(d.error_limit || ''), aviso = limpio(texto || d.error);
    var e = { code: 'otro', message: aviso, retry_s: 0 };
    var ritmo = lim === 'rate' || k === 'rate' || (!lim && k === 'quota' && /\b429\b|rate limit|too many requests/i.test(aviso));
    if (ritmo) { e.code = 'demasiadas'; e.retry_s = Math.max(0, Math.min(120, parseInt(d.retry_after_s, 10) || 0)); }
    else if (lim === 'credit' || (!lim && k === 'quota')) e.code = 'sin-saldo';
    return e;
  }
  /**
   * Lo que contestó el servidor → { ok, text } o { ok:false, error }.
   *
   * /api/admin-ai contesta 200 TAMBIÉN cuando el turno no acabó en una respuesta del modelo: un fallo del proveedor (sin saldo, la
   * clave, el ritmo), del motor, una pausa. Lo dice con `ok:false` (o `stopped`, o `stopped_reason`), y su `finalText` es entonces un
   * AVISO PARA UNA PERSONA, no algo que haya dicho el modelo. Si pasara por respuesta, la tarea «terminaría sin hacer nada» con el
   * aviso como entrega y la barra diría «terminada» en vez de la causa.
   */
  function leerRespuesta(data) {
    data = data || {};
    var t = data.finalText || data.reply || data.content || data.message || data.text;
    var razon = String(data.stopped_reason || '');
    if (data.stopped === true) return { ok: false, error: { code: 'cortado', message: '', retry_s: 0 } };
    if (razon === 'empty') return { ok: false, error: { code: 'vacio', message: '', retry_s: 0 } };        /* «no ha devuelto nada tras tres intentos»: lo dice el servidor, no el modelo */
    if (data.ok === false || razon === 'provider_error' || razon === 'engine_error') return { ok: false, error: causaTurno(data, t) };
    if (typeof t === 'string' && t.trim()) return { ok: true, text: t };
    if (data.error) return { ok: false, error: causaHttp(/saldo|credit|quota|insufficient/i.test(String(data.error)) ? 402 : 0, String(data.error)) };
    return { ok: false, error: { code: 'vacio', message: '', retry_s: 0 } };
  }
  /** Las últimas respuestas por identificador: una pregunta repetida no se cobra dos veces. */
  function Recuerdo(tope) { this.tope = tope || 30; this.m = new Map(); }
  Recuerdo.prototype.tiene = function (id) { return this.m.has(id); };
  Recuerdo.prototype.dame = function (id) { return this.m.get(id); };
  Recuerdo.prototype.pon = function (id, v) { this.m.delete(id); this.m.set(id, v); while (this.m.size > this.tope) this.m.delete(this.m.keys().next().value); };
  /** Por qué la extensión no ha cogido la tarea, dicho para una persona. Siempre una frase de FRASES: la que escribe el fondo
   *  de la extensión puede llevar dentro el objetivo de OTRA tarea, y eso aquí no se pinta. */
  function motivoRelevo(ack) {
    if (!ack || ack.timeout) return FRASES.rCallada;
    switch (ack.error) {
      case 'origen-no-emparejado': return FRASES.rOrigen;
      case 'confirmar-en-la-extension': return FRASES.rConfirmar;
      case 'ocupada': return FRASES.rOcupada;
      case 'sin-objetivo': return FRASES.rObjetivo;
      case 'sin-pestana': return FRASES.rPestana;
      case 'direccion': return FRASES.rDireccion;
      case 'sin-fondo': return FRASES.rFondo;
      default: return ack.error ? fraseRelevoRaro(ack.error) : FRASES.rOtro;
    }
  }
  /** Lo que enseña la barra para un estado de la tarea: { frase, ronda, haciendo, causa, contenido, clase, fin, queda }.
   *  frase · ronda · haciendo · causa son de la casa (se traducen); contenido es lo que dijo el modelo (no se traduce).
   *  queda = el final NO se quita solo (un fallo, un final sin hacer nada o con causa): hay que poder leer por qué al volver a la pestaña. */
  function vistaTarea(d) {
    d = d || {};
    var v = { frase: '', ronda: '', haciendo: '', causa: '', contenido: '', clase: '', fin: false, queda: false };
    if (d.kind === 'hecha' || d.kind === 'vacia' || d.kind === 'parada' || d.kind === 'fallo') {
      v.fin = true; v.clase = 'fin'; v.frase = FRASES[d.kind];
      if (d.kind !== 'parada') { if (d.code && CAUSAS[d.code]) v.causa = CAUSAS[d.code]; else if (d.kind === 'hecha' && d.text) v.contenido = String(d.text).slice(0, 80); }
      v.queda = d.kind === 'fallo' || d.kind === 'vacia' || !!v.causa;
      return v;
    }
    if (d.round) v.ronda = fraseRonda(d.round, d.max);
    if (d.kind === 'esperandote') { v.clase = 'espera'; v.frase = d.code === 'permiso' ? FRASES.esperandoPermiso : FRASES.esperando; }
    else if (d.kind === 'pensando') v.frase = FRASES.pensando;
    else { v.frase = FRASES.trabajando; if (d.kind === 'paso' && d.text) v.haciendo = String(d.text).slice(0, 40); }
    return v;
  }

  /* ── EL ENLACE (extensión 2.3): lo que este puente sabe hacer por la extensión con tus conversaciones ── */
  var ENLACE = 2;
  /** El contenido de un mensaje dicho como texto. Una imagen o un archivo se nombran: su contenido no viaja a la extensión. */
  function aTexto(c) {
    if (typeof c === 'string') return c;
    if (!Array.isArray(c)) return c && typeof c === 'object' && typeof c.text === 'string' ? c.text : '';
    return c.map(function (p) { if (typeof p === 'string') return p; if (!p || typeof p !== 'object') return ''; if (p.type === 'text' || typeof p.text === 'string') return String(p.text || ''); if (/image/.test(String(p.type))) return '[imagen]'; if (/file|audio|video|document/.test(String(p.type))) return '[archivo]'; return ''; }).filter(Boolean).join('\n');
  }
  /** Un mensaje de una conversación, ligero, para el hilo del Companion: solo lo que se lee (ni pasos internos ni resultados de herramientas). */
  function ligero(m) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'system') || (m.meta && m.meta.synthetic)) return null;
    var c = aTexto(m.content); if (!String(c || '').trim() && m.role === 'assistant' && m.error) c = 'Error: ' + String(m.error);
    c = String(c || '').trim(); if (!c) return null;
    return { role: m.role, content: c.slice(0, 8000), ts: Number(m.ts) || 0, mid: m.mid ? String(m.mid).slice(0, 80) : '' };
  }
  function ligeros(ms, n) { var out = []; (Array.isArray(ms) ? ms : []).forEach(function (m) { var l = ligero(m); if (l) out.push(l); }); return out.slice(-(n || 40)); }
  /** Lo que la extensión puede guardar en una conversación: texto de la persona, del asistente o de registro, con su identificador. Nada más pasa. */
  function paraGuardar(ms) {
    var out = [];
    (Array.isArray(ms) ? ms : []).slice(0, 60).forEach(function (m) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'system') || typeof m.content !== 'string' || !m.content.trim()) return;
      var mid = String(m.mid || ''); if (!/^[\w.:-]{1,80}$/.test(mid)) return;
      out.push({ role: m.role, content: m.content.slice(0, 20000), ts: Number(m.ts) || Date.now(), mid: mid });
    });
    return out;
  }

  var nucleo = { MIN_EXT: MIN_EXT, ACTIVO_MS: ACTIVO_MS, CALMA_MS: CALMA_MS, FRASES: FRASES, CAUSAS: CAUSAS, fraseAntigua: fraseAntigua, fraseRonda: fraseRonda, fraseRelevoRaro: fraseRelevoRaro,
    extVale: extVale, clave: clave, leerTarea: leerTarea, siguienteEspera: siguienteEspera, causaHttp: causaHttp, causaTurno: causaTurno, limpio: limpio, leerRespuesta: leerRespuesta, Recuerdo: Recuerdo, motivoRelevo: motivoRelevo, vistaTarea: vistaTarea, ENLACE: ENLACE, aTexto: aTexto, ligero: ligero, ligeros: ligeros, paraGuardar: paraGuardar };
  if (!raiz || !raiz.document) return nucleo;

  /* ══════════════════════════════ EN EL PANEL ══════════════════════════════ */
  var doc = raiz.document, AQUI = raiz.location.origin;
  var LSAUTO = 'bytgon_auto_browser_tasks', LSVISTAS = 'bytgon_browser_tasks_done_v1';
  var E = { ext: null, emparejada: false, pendiente: false, iniciado: false, reloj: null, ultimaActividad: 0, tarea: null, convDicha: null, nacio: Date.now() };
  var enviados = new Set(), vistas = null, esperas = new Map(), vuelos = new Map(), recuerdo = new Recuerdo(30);

  /* escribir SOLO si cambia, comparando con el ORIGINAL en español (en inglés, lo que hay en pantalla ya es la traducción) */
  function pon(el, texto) { if (!el) return; var I = raiz.BytgonI18n, hay = (I && I.orig) ? I.orig(el) : el.textContent; if (hay !== texto) el.textContent = texto; }
  function ponAttr(el, n, v) { if (!el) return; var I = raiz.BytgonI18n, hay = (I && I.origAttr) ? I.origAttr(el, n) : el.getAttribute(n); if (hay !== v) el.setAttribute(n, v); }

  function decir(m, k) { try { if (typeof raiz.toast === 'function') raiz.toast(m, k); } catch (e) {} }
  function historial() { try { return raiz.aiHistory || []; } catch (e) { return []; } }
  function conv() { try { return (typeof _activeConvId !== 'undefined' && _activeConvId) || ''; } catch (e) { return ''; } }   // eslint-disable-line no-undef
  function ocupado() { try { return !!(raiz.ConvLive && raiz.ConvLive.job) || !!E.tarea; } catch (e) { return !!E.tarea; } }
  function auto() { try { return raiz.localStorage.getItem(LSAUTO) === '1'; } catch (e) { return false; } }
  /* a la extensión: SIEMPRE a nuestro propio origen (nunca a cualquiera) */
  function alBus(tipo, extra) { var m = { source: 'bytgon-admin-bus', type: tipo }; for (var k in (extra || {})) m[k] = extra[k]; try { raiz.postMessage(m, AQUI); } catch (e) {} }
  function sesion() {
    try { var L = raiz.BYTGON_LOCAL_SESSION; if (L && L.token) return Promise.resolve(L.token); } catch (e) {}
    try { if (raiz.firebase && raiz.firebase.auth && raiz.firebase.auth().currentUser) return raiz.firebase.auth().currentUser.getIdToken(false); } catch (e) {}
    return Promise.resolve(null);
  }
  /* el proveedor y el modelo que el dueño tiene elegidos en ESTE panel. Sus claves se usan aquí, en su propia petición: no salen hacia la extensión. */
  function eleccion() {
    var o = { provider: '', model: '', apiKey: '', userKeys: null };
    try {
      o.provider = (raiz.localStorage.getItem('bytgon_ai_provider') || '').trim();
      if (o.provider && typeof raiz.aiGetProviderModel === 'function') o.model = raiz.aiGetProviderModel(o.provider) || '';
      if (o.provider && typeof raiz.aiGetProviderKey === 'function') o.apiKey = raiz.aiGetProviderKey(o.provider) || '';
      if (typeof raiz.aiAllUserKeys === 'function') o.userKeys = raiz.aiAllUserKeys();
    } catch (e) {}
    return o;
  }

  /* ── EL PORTEADOR: la extensión pregunta, esta pestaña llama al modelo con la sesión del dueño ── */
  function responder(id, r) { recuerdo.pon(id, r); alBus('model-reply', { data: { id: id, ok: !!r.ok, text: r.text || '', error: r.error || null } }); }
  function preguntar(q) {
    var id = String((q && q.id) || ''); if (!id || !Array.isArray(q.messages)) return;
    alBus('ask-ack', { data: { id: id } });
    if (recuerdo.tiene(id)) { var r0 = recuerdo.dame(id); alBus('model-reply', { data: { id: id, ok: !!r0.ok, text: r0.text || '', error: r0.error || null } }); return; }   /* repetida: lo mismo, sin llamar otra vez */
    if (vuelos.has(id)) return;                                 /* ya está en ello */
    var corte = new AbortController(); vuelos.set(id, corte);
    sesion().then(function (tok) {
      if (!tok) { vuelos.delete(id); return responder(id, { ok: false, error: { code: 'sin-sesion', message: '', retry_s: 0 } }); }
      var el = eleccion();
      var cuerpo = { provider: el.provider || undefined, model: el.model || undefined, apiKey: el.apiKey || undefined, userKeys: el.userKeys || undefined,
        messages: q.messages, maxSteps: Math.max(1, Math.min(2, +q.maxSteps || 2)), conversationId: q.convId || conv() || undefined, source: 'bytgon-companion-extension', companion: true };
      return raiz.fetch('/api/admin-ai', { method: 'POST', signal: corte.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok, 'X-Bytgon-Source': 'companion-extension', 'X-No-Piggyback': '1' }, body: JSON.stringify(cuerpo) })
        .then(function (r) {
          if (!r.ok) return r.text().then(function (t) { vuelos.delete(id); responder(id, { ok: false, error: causaHttp(r.status, t, r.headers.get('retry-after')) }); });
          return r.json().catch(function () { return {}; }).then(function (data) { vuelos.delete(id); responder(id, leerRespuesta(data)); });
        });
    }).catch(function (e) {
      vuelos.delete(id);
      var cortada = e && (e.name === 'AbortError');
      /* una pregunta cortada por «Parar» NO se recuerda: si la tarea siguiera, tendría que poder volver a hacerse */
      alBus('model-reply', { data: { id: id, ok: false, error: { code: cortada ? 'cortado' : 'red', message: cortada ? '' : String((e && e.message) || ''), retry_s: 0 } } });
    });
  }

  /* ── EL ENLACE (extensión 2.3): leer y guardar en CUALQUIER conversación tuya, por el servidor y con tu sesión ──
   * Hasta la 2.2, lo que se escribía en el Companion se metía en la memoria del chat de ESTA pestaña («el reflejo»), con el identificador de
   * conversación que la extensión creía que tenías abierta; si no era esa, se tiraba sin avisar. Ahora la extensión dice EN QUÉ conversación y
   * esta página se lo pide al servidor: da igual lo que haya abierto aquí, y los aparatos que la tengan abierta lo ven en vivo.
   *   hilo    { modo: 'panel' | 'fija', conv, tengo, desde, n } → { ok, conv, de, titulo, mensajes, seq, total, igual? }
   *   anexar  { conv, mensajes, crear }                        → { ok, seq, total }
   * Por aquí no pasa ninguna llave: la sesión es la de la página y se usa en SUS peticiones. */
  function idioma() { try { var I = raiz.BytgonI18n; return I && I.lang === 'en' ? 'en' : 'es'; } catch (e) { return 'es'; } }
  /* el título con el que la persona ve esa conversación en su lista (assets/panel/conversaciones.js); '' si aún no está en ella */
  function tituloDe(id) {
    if (!id) return '';
    try {
      var C = raiz.BytgonConvs; if (!C || typeof C.filas !== 'function') return '';
      var ref = 'c:' + String(id).replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80), fs = C.filas({ modo: 'grupos', conOcultas: true }) || [];
      if (String(id).indexOf('repo:') === 0) for (var j = 0; j < fs.length; j++) { if (fs[j] && fs[j].ruta && id === 'repo:' + fs[j].ruta) return String(fs[j].ti || '').slice(0, 120); }
      for (var i = 0; i < fs.length; i++) { var f = fs[i]; if (f && (f.id === id || f.ref === ref || (f.m && f.m.indexOf(ref) >= 0))) return String(f.ti || '').slice(0, 120); }
    } catch (e) {}
    return '';
  }
  /* recién cargada la página la sesión tarda (entrando con Google, más): se espera un poco antes de decir «sin sesión» */
  function sesionPaciente() {
    return sesion().then(function (tok) {
      if (tok || Date.now() - E.nacio > 20000) return tok;
      return new Promise(function (ok) { var n = 0; (function otra() { sesion().then(function (t) { if (t || ++n >= 8) return ok(t); setTimeout(otra, 700); }, function () { ok(null); }); })(); });
    });
  }
  function pide(metodo, url, tok, cuerpo) {
    return raiz.fetch(url, { method: metodo, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok, 'X-Bytgon-Source': 'companion-extension' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
      .then(function (r) { if (!r.ok) { var e = new Error('http ' + r.status); e.estado = r.status; throw e; } return r.json(); });
  }
  function contesta(id, r) { r.id = id; if (r && typeof r.chat === 'string') r.chat = conv(); alBus('conv-reply', { data: r }); }      /* (si cambió de conversación mientras contestaba, la extensión lo nota y vuelve a pedir) */
  function opHilo(id, q, tok) {
    var mio = conv(), n = Math.max(1, Math.min(80, +q.n || 40));
    function sigue(cid, de) {
      if (!cid) return contesta(id, { ok: true, conv: '', de: '', titulo: '', mensajes: [], seq: 0, total: 0, chat: mio });
      return pide('GET', '/api/conv-sync?action=state&id=' + encodeURIComponent(cid), tok).then(function (st) {
        var total = (st && st.count) || 0, seq = (st && st.last_seq) || 0, tengo = q.tengo === cid, desde = Number(q.desde) || 0;
        var base = { ok: true, conv: cid, de: de, titulo: tituloDe(cid), seq: seq, total: total, chat: mio };
        if (tengo && desde === seq) { base.igual = true; return contesta(id, base); }            /* nada nuevo: no se trae nada */
        /* ¿es la que ESTE chat tiene abierta? Entonces este chat puede saber más que la central: una reanudada del archivo aún no está allí,
           o solo está lo que se ha escrito después. En ese caso (y solo al traer el hilo entero) vale lo que este chat enseña. */
        var deAqui = misma(cid, mio) ? ligeros(historial(), 100000) : null;
        if (!total) { base.mensajes = deAqui ? deAqui.slice(-n) : []; if (base.mensajes.length) base.local = 1; return contesta(id, base); }      /* aún no existe en el servidor */
        if (deAqui && deAqui.length > total && !(tengo && desde > 0 && desde < seq)) { base.mensajes = deAqui.slice(-n); base.local = 1; return contesta(id, base); }
        /* lo nuevo desde la última vez; o la COLA: se traen bastantes más de los que se enseñan, porque entre ellos hay pasos internos y resultados
           de herramientas que no se leen (un turno del agente puede dejar decenas) */
        var crudos = Math.max(160, n * 4);
        var url = '/api/conv-sync?action=load&id=' + encodeURIComponent(cid) + (tengo && desde > 0 && desde < seq ? '&since_seq=' + desde : (total > crudos ? '&since=' + (total - crudos) : ''));
        return pide('GET', url, tok).then(function (j) { base.mensajes = ligeros(j && j.messages, n); if (!base.titulo && j && j.summary) base.titulo = String(j.summary).slice(0, 120); contesta(id, base); });
      });
    }
    if (q.modo === 'fija' && q.conv) return sigue(String(q.conv), q.de === 'panel' || q.de === 'activa' ? q.de : 'fija');
    if (mio) return sigue(mio, 'panel');                                                          /* la que tienes abierta en ESTE chat */
    return pide('GET', '/api/conv-sync?action=conv-index', tok).then(function (ix) { return sigue((ix && ix.active && ix.active.id) || '', 'activa'); });   /* o donde lo dejaste */
  }
  function opAnexar(id, q, tok) {
    var cid = String(q.conv || ''), ms = paraGuardar(q.mensajes);
    if (!cid || !ms.length) return contesta(id, { ok: false, error: 'vacio' });
    return pide('POST', '/api/conv-sync', tok, { action: 'append', id: cid, messages: ms, meta: { device: 'bytgon-companion', source: 'companion-extension' } }).then(function (j) {
      ms.forEach(function (m) { enviados.add(clave(m)); });                                       /* para que el vigía no se lo devuelva a la extensión como eco */
      try { if (raiz.ConvSync && typeof raiz.ConvSync.mergeInto === 'function') raiz.ConvSync.mergeInto(ms, cid, { fromServer: true }); } catch (e) {}   /* si ES la que tienes abierta aquí, se ve al instante */
      if (q.crear) pide('POST', '/api/conv-sync', tok, { action: 'set-active', id: cid }).catch(function () {});   /* nacida en el Companion: que tu panel sepa que es «donde lo dejaste» */
      E.ultimaActividad = Date.now(); programar();
      contesta(id, { ok: !!(j && j.ok), seq: (j && j.last_seq) || 0, total: (j && j.message_count) || 0 });
    });
  }
  /* ── ELEGIR CONVERSACIÓN (extensión 2.4): la lista de tus conversaciones y «ábrela en este panel» ── */
  function limpiaId(s) { return String(s == null ? '' : s).replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80); }
  /** ¿La misma conversación? (el identificador que usa este chat y el que guarda la central no se escriben igual en una reanudada del archivo) */
  function misma(a, b) { var x = limpiaId(a), y = limpiaId(b); return !!x && x === y; }
  function ocultasDelPanel() { try { var j = JSON.parse(raiz.localStorage.getItem('bytgon_conv_ocultas_v2') || '{}'); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
  /** Una fila del catálogo de tu Bytgon, ligera: lo justo para elegirla. k: 'v' = viva en la central (se puede seguir desde fuera del panel) · 'c' = solo en el archivo. */
  function filaLigera(f) {
    if (!f || typeof f !== 'object') return null;
    var viva = f.k === 'viva', cid = viva ? f.id : (f.ruta ? 'repo:' + f.ruta : f.id);
    if (!cid) return null;
    return { ref: String(f.ref || (viva ? 'c:' + cid : '')).slice(0, 400), conv: String(cid).slice(0, 200), k: viva ? 'v' : 'c', ti: String(f.ti || '').slice(0, 120), t2: f.t2 ? String(f.t2).slice(0, 80) : '', n: Number(f.n) || 0, up: Number(f.up) || 0, br: f.br ? 1 : 0 };
  }
  /** La lista de tus conversaciones, como la ves en este panel (una fila por conversación, sin las que ocultaste). Se pide al servidor con tu sesión. */
  function opLista(id, q, tok) {
    var max = Math.max(20, Math.min(600, +q.max || 400)), mio = conv();
    function delIndice() {      /* un Bytgon sin el catálogo (anterior a él, o con el historial fuera del disco): las últimas, del índice de siempre */
      return pide('GET', '/api/conv-sync?action=conv-index', tok).then(function (ix) {
        var cs = ((ix && ix.conversations) || []).filter(function (c) { return c && c.id; });
        cs.sort(function (a, b) { return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0); });
        contesta(id, { ok: true, fuente: 'indice', panel: mio, total: cs.length, filas: cs.slice(0, max).map(function (c) { return { ref: 'c:' + c.id, conv: String(c.id).slice(0, 200), k: 'v', ti: String(c.summary || '').slice(0, 120), t2: '', n: Number(c.count) || 0, up: Number(c.updatedAt) || 0, br: 0 }; }) });
      });
    }
    return pide('GET', '/api/conversaciones?action=lista', tok).then(function (j) {
      if (!j || !j.ok || !Array.isArray(j.filas)) return delIndice();
      var hid = ocultasDelPanel(), fs = [];
      j.filas.forEach(function (f) { if (f && !hid[f.ref]) { var l = filaLigera(f); if (l) fs.push(l); } });
      contesta(id, { ok: true, fuente: 'catalogo', preparando: !!j.preparando, panel: mio, total: fs.length, filas: fs.slice(0, max) });
    }, function (e) {
      if (e && e.estado === 401) throw e;                        /* la sesión: lo dice operar() */
      return delIndice();                                        /* 404 (un Bytgon anterior al catálogo) u otro fallo: el índice de siempre */
    });
  }
  /** «Ábrela en este panel»: lo mismo que pulsarla en la lista de conversaciones del chat. Lo pide un botón del Companion, nunca solo; y no
   *  con el chat trabajando (no se le cambia la conversación a un turno a medias). */
  function opAbrir(id, q) {
    var ref = String(q.ref || ''), cid = String(q.conv || ''), antes = conv(), liado = false;
    if (!cid) return contesta(id, { ok: false, error: 'vacio' });
    try { liado = !!raiz.aiBusy; } catch (e) {}
    if (liado || ocupado()) return contesta(id, { ok: false, error: 'ocupado' });
    if (misma(cid, antes)) return contesta(id, { ok: true, conv: antes, ya: 1 });
    if (typeof raiz.loadConversationFromSession !== 'function') return contesta(id, { ok: false, error: 'no-se' });
    var p; try { p = raiz.loadConversationFromSession(cid, { id: cid }, { ref: ref || ('c:' + limpiaId(cid)) }); } catch (e) { return contesta(id, { ok: false, error: 'no-abre' }); }
    return Promise.resolve(p).then(function () {
      var ahora = conv(), ok = !!ahora && (misma(ahora, cid) || ahora !== antes);
      if (ok) portador('cambio');                                /* la extensión lo sabe ya (no al volver a la pestaña) */
      contesta(id, ok ? { ok: true, conv: ahora } : { ok: false, error: 'no-abre' });
    }, function () { contesta(id, { ok: false, error: 'no-abre' }); });
  }
  /* ── LA VOZ (extensión 2.5): el audio que graba la extensión se pasa a texto en TU servidor, con tu sesión ── */
  /** Una frase grabada (WAV de 16 kHz, en base64) → su texto. La extensión no tiene llaves: lo manda esta pestaña. Lo que falle se dice con su causa. */
  function opTranscribir(id, q, tok) {
    var b64 = String(q.audio || '');
    if (!b64 || b64.length > 6000000) return contesta(id, { ok: false, error: b64 ? 'grande' : 'vacio' });
    return raiz.fetch('/api/transcribe', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok, 'X-Bytgon-Source': 'companion-extension' }, body: JSON.stringify({ audio_base64: b64, mime: 'audio/wav', lang: String(q.lang || '').slice(0, 5) }) })
      .then(function (r) { return r.json().then(function (j) { return j; }, function () { return {}; }).then(function (j) {
        if (r.ok && j && j.ok) return contesta(id, { ok: true, texto: String(j.text || '').slice(0, 4000), motor: String(j.engine || '').slice(0, 30) });
        var cod = j && j.code;
        contesta(id, { ok: false, error: r.status === 401 ? 'sin-sesion' : (cod === 'no-engine' ? 'sin-motor' : (cod === 'no-credit' ? 'sin-saldo' : 'fallo')) });
      }); });
  }
  /** Qué motores de voz a texto tiene listos tu Bytgon (y si alguno es de pago), para decirlo antes de abrir el micrófono. No gasta nada. */
  function opMotores(id, q, tok) {
    return pide('GET', '/api/transcribe?action=engines', tok).then(function (j) {
      var ms = ((j && j.engines) || []).filter(function (e) { return e && e.ready; }).map(function (e) { return { id: String(e.id || '').slice(0, 20), label: String(e.label || e.id || '').slice(0, 40), pays: String(e.pays || '').slice(0, 40) }; });
      contesta(id, { ok: true, motores: ms });
    });
  }
  function operar(q) {
    var id = String((q && q.id) || ''); if (!id) return;
    sesionPaciente().then(function (tok) {
      if (!tok) return contesta(id, { ok: false, error: 'sin-sesion' });
      if (q.op === 'hilo') return opHilo(id, q, tok);
      if (q.op === 'anexar') return opAnexar(id, q, tok);
      if (q.op === 'lista') return opLista(id, q, tok);
      if (q.op === 'abrir') return opAbrir(id, q);
      if (q.op === 'transcribir') return opTranscribir(id, q, tok);
      if (q.op === 'voz-motores') return opMotores(id, q, tok);
      return contesta(id, { ok: false, error: 'no-se' });
    }).catch(function (e) { var st = e && e.estado; contesta(id, { ok: false, error: st === 401 ? 'sin-sesion' : (st >= 500 ? 'servidor' : (st ? 'no-permitido' : 'red')), message: String((e && e.message) || '').slice(0, 120) }); });
  }

  /* ── la barra «Parar» del panel (misma cara que la del Control del PC) y las preguntas de la tarea ── */
  function estilos() {
    if (doc.getElementById('cpCss')) return;
    var st = doc.createElement('style'); st.id = 'cpCss';
    st.textContent =
      '#cpBar{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147483000;display:flex;align-items:center;gap:10px;max-width:min(680px,calc(100vw - 16px));padding:8px 8px 8px 14px;border-radius:999px;background:#0C1B33;color:#fff;font:600 13px/1.25 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 8px 28px rgba(8,24,56,.35);border:1px solid rgba(255,255,255,.18)}' +
      'body:has(#pctBar) #cpBar{top:68px}' +
      '#cpBar .cp-dot{width:9px;height:9px;border-radius:50%;background:#3DDC84;flex:none;animation:cpPulso 1.4s ease-in-out infinite}#cpBar.es-espera .cp-dot{background:#FFDA40}#cpBar.es-fin .cp-dot{background:#9FB0CC;animation:none}' +
      '#cpBar .cp-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '#cpBar .cp-t small{font-weight:500;opacity:.78;margin-left:6px}#cpBar .cp-t small:empty{display:none}#cpBar .cp-r:not(:empty)~small:not(:empty)::before{content:"· "}' +
      '#cpBar button[hidden]{display:none}#cpBar button.cp-x{background:transparent;border:1px solid rgba(255,255,255,.45);min-width:0}' +
      '#cpBar button{flex:none;min-height:44px;min-width:92px;padding:0 16px;border:0;border-radius:999px;background:#E5484D;color:#fff;font:700 14px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;-webkit-user-select:none;user-select:none;touch-action:manipulation}' +
      '#cpBar button:focus-visible,#cpAsk button:focus-visible,#cpCard button:focus-visible{outline:3px solid #FFDA40;outline-offset:2px}' +
      '@keyframes cpPulso{0%,100%{opacity:1}50%{opacity:.35}}@media (prefers-reduced-motion:reduce){#cpBar .cp-dot{animation:none}}' +
      '@media (max-width:520px){#cpBar{left:8px;right:8px;transform:none;max-width:none;border-radius:22px}#cpBar .cp-t{flex:1;white-space:normal}#cpBar .cp-t small{display:block;margin:2px 0 0}}' +
      '#cpAsk{position:fixed;inset:0;z-index:2147483001;background:rgba(6,16,36,.55);display:flex;align-items:center;justify-content:center;padding:16px}' +
      '#cpAsk .cp-card,#cpCard{background:#fff;color:#0C1B33;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,.35);font:500 14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}' +
      'html[data-bytheme=night] #cpAsk .cp-card,html[data-bytheme=night] #cpCard{background:#12233F;color:#EAF1FB}' +
      '#cpAsk .cp-card{width:min(440px,100%);padding:18px 18px 14px}#cpAsk h4,#cpCard h4{margin:0 0 6px;font-size:16px}#cpAsk p,#cpCard p{margin:0 0 10px;overflow-wrap:anywhere;white-space:pre-wrap}#cpAsk p:empty,#cpCard p:empty{display:none}' +
      '#cpAsk .cp-q,#cpCard .cp-goal{padding:8px 10px;border-radius:10px;background:rgba(12,54,173,.08);font-weight:600}html[data-bytheme=night] #cpAsk .cp-q,html[data-bytheme=night] #cpCard .cp-goal{background:rgba(255,255,255,.08)}' +
      '#cpAsk .cp-row,#cpCard .cp-row{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:14px}' +
      '#cpAsk button,#cpCard button{min-height:44px;padding:0 18px;border-radius:12px;border:1px solid rgba(96,130,180,.45);background:transparent;color:inherit;font:700 14px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;-webkit-user-select:none;user-select:none;touch-action:manipulation}' +
      '#cpAsk .cp-no{background:#E5484D;border-color:#E5484D;color:#fff}#cpCard .cp-si{background:#0C36AD;border-color:#0C36AD;color:#fff}html[data-bytheme=night] #cpCard .cp-si{background:#7FA6FF;border-color:#7FA6FF;color:#0C1B33}' +
      '#cpCard{position:fixed;left:16px;bottom:16px;z-index:99999;width:min(400px,calc(100vw - 32px));padding:16px;border:1px solid rgba(12,54,173,.16)}#cpCard .cp-goal{max-height:120px;overflow:auto}#cpCard small{display:block;margin:0 0 4px;opacity:.75}';
    (doc.head || doc.documentElement).appendChild(st);
  }
  var _barFuera = null, _barDebe = 0;       /* _barDebe: los milisegundos «a la vista» que le faltan a un final para irse solo */
  function quitarBarra() { clearTimeout(_barFuera); _barFuera = null; _barDebe = 0; var x = doc.getElementById('cpBar'); if (x) x.remove(); }
  /* La cuenta atrás de un final corre SOLO con esta pestaña a la vista: lo normal es que la persona esté mirando la pestaña donde trabaja la
     extensión, y al volver aquí tiene que encontrarse cómo acabó (un temporizador corriente habría quitado la barra sin que nadie la viera). */
  function irseAlVerla(ms) { clearTimeout(_barFuera); _barFuera = null; _barDebe = ms; if (!doc.hidden) _barFuera = setTimeout(quitarBarra, ms); }
  function alCambiarVista() {
    if (doc.hidden) { clearTimeout(_barFuera); _barFuera = null; }
    else if (_barDebe && !_barFuera) _barFuera = setTimeout(quitarBarra, _barDebe);
  }
  /** Pinta la barra a partir de una «vista» (ver vistaTarea): cada trozo en su elemento, y solo si cambia. */
  function barra(v) {
    estilos(); clearTimeout(_barFuera); _barFuera = null; _barDebe = 0;
    var b = doc.getElementById('cpBar');
    if (!b) {
      b = doc.createElement('div'); b.id = 'cpBar'; b.setAttribute('role', 'status'); b.setAttribute('aria-live', 'polite');
      /* cp-l frase · cp-r ronda · cp-g qué está haciendo · cp-c causa: de la casa (se traducen). cp-d: lo que dijo el modelo (translate="no") */
      b.innerHTML = '<span class="cp-dot" aria-hidden="true"></span><span class="cp-t"><span class="cp-l"></span><small class="cp-r"></small><small class="cp-g"></small><small class="cp-c"></small><small class="cp-d" translate="no"></small></span><button type="button" class="cp-parar"></button><button type="button" class="cp-x" hidden></button>';
      var bt = b.querySelector('.cp-parar'); bt.textContent = FRASES.parar; bt.setAttribute('aria-label', FRASES.pararAria);
      bt.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); parar(); });
      var bx = b.querySelector('.cp-x'); bx.textContent = FRASES.cerrar; bx.setAttribute('aria-label', FRASES.cerrarAria);
      bx.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); quitarBarra(); });
      doc.body.appendChild(b);
    }
    pon(b.querySelector('.cp-l'), v.frase || ''); pon(b.querySelector('.cp-r'), v.ronda || ''); pon(b.querySelector('.cp-g'), v.haciendo || ''); pon(b.querySelector('.cp-c'), v.causa || '');
    var d = b.querySelector('.cp-d'); if (d.textContent !== (v.contenido || '')) d.textContent = v.contenido || '';     /* contenido: la capa no lo toca, se compara tal cual */
    var fin = v.clase === 'fin';
    b.classList.toggle('es-espera', v.clase === 'espera'); b.classList.toggle('es-fin', fin);
    /* trabajando: «Parar»; al acabar: «Cerrar». Solo si CAMBIA: poner el mismo valor también avisa a quien vigila la página (la capa de
       idiomas, el repaso de la interfaz), y la extensión repite el estado de la tarea varias veces por ronda */
    var bp = b.querySelector('.cp-parar'), bc = b.querySelector('.cp-x');
    if (bp.hidden !== fin) bp.hidden = fin;
    if (bc.hidden !== !fin) bc.hidden = !fin;
    /* un final se va solo a los 6 s DE ESTAR A LA VISTA; uno con causa (un fallo, un final sin hacer nada, el tope de rondas) se queda hasta
       que la persona lo cierra o empieza otra tarea: esta barra es el sitio del panel donde se lee por qué */
    if (fin && !v.queda) irseAlVerla(6000);
  }
  /** PARAR lo que la extensión esté haciendo. Se puede llamar desde fuera (el dragón, un atajo). */
  function parar() { vuelos.forEach(function (c) { try { c.abort(); } catch (e) {} }); alBus('cancel-task', {}); barra({ frase: FRASES.parando, clase: 'fin' }); cerrarPregunta('*'); }
  function estadoTarea(d) {
    var v = vistaTarea(d);
    if (v.fin) { E.tarea = null; cerrarPregunta('*'); } else { E.tarea = { id: d.taskId, fase: d.kind }; E.ultimaActividad = Date.now(); }
    barra(v);
    try { raiz.dispatchEvent(new CustomEvent('bytgon-companion:state', { detail: { kind: d.kind, code: d.code || '', active: !!E.tarea } })); } catch (e) {}
    programar();
  }
  var _preg = '';
  function cerrarPregunta(id) { var a = doc.getElementById('cpAsk'); if (a && (id === '*' || id === _preg)) { a.remove(); _preg = ''; } }
  function pregunta(q) {
    if (!q || !q.id || _preg === q.id) return;
    cerrarPregunta('*'); estilos(); _preg = q.id;
    var back = doc.createElement('div'); back.id = 'cpAsk';
    /* cp-m (por qué pregunta) y cp-f (la pregunta) son frases de la casa; cp-q es LO QUE VA A HACER, con texto de la página: translate="no" */
    back.innerHTML = '<div class="cp-card" role="alertdialog" aria-modal="true" aria-labelledby="cpAskT" aria-describedby="cpAskD"><h4 id="cpAskT"></h4><div id="cpAskD"><p class="cp-m"></p><p class="cp-q" translate="no"></p><p class="cp-f"></p></div><div class="cp-row"><button type="button" class="cp-no"></button><button type="button" class="cp-si"></button></div></div>';
    back.querySelector('#cpAskT').textContent = q.titulo || FRASES.pregunta;
    if (q.motivo || q.que) { back.querySelector('.cp-m').textContent = q.motivo || ''; back.querySelector('.cp-q').textContent = q.que || ''; back.querySelector('.cp-f').textContent = q.cierre || ''; }
    else back.querySelector('.cp-q').textContent = q.texto || '';       /* una extensión que no la manda por partes: la frase entera, sin traducir */
    var bn = back.querySelector('.cp-no'), bs = back.querySelector('.cp-si'); bn.textContent = q.no || FRASES.no; bs.textContent = q.si || FRASES.si;
    function fin(si) { cerrarPregunta(q.id); alBus('user-answer', { data: { id: q.id, yes: !!si } }); }
    bn.addEventListener('click', function () { fin(false); }); bs.addEventListener('click', function () { fin(true); });
    back.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fin(false); } }, true);
    doc.body.appendChild(back);
    try { bn.focus(); } catch (e) {}                           /* el foco nace en «No» */
  }

  /* ── tareas que propone el agente (```bytgon-browser-task```) ── */
  function yaVistas() { if (!vistas) { try { vistas = new Set(JSON.parse(raiz.localStorage.getItem(LSVISTAS) || '[]')); } catch (e) { vistas = new Set(); } } return vistas; }
  function marcar(k) { var v = yaVistas(); v.add(k); try { raiz.localStorage.setItem(LSVISTAS, JSON.stringify(Array.from(v).slice(-60))); } catch (e) {} }
  function relevar(tarea) {
    var replyTo = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    return new Promise(function (ok) {
      var t = setTimeout(function () { esperas.delete(replyTo); ok({ ok: false, timeout: true }); }, 8000);
      esperas.set(replyTo, function (d) { clearTimeout(t); ok(d); });
      try { raiz.postMessage({ source: 'bytgon-admin-relay', type: 'run-browser-task', task: tarea, convId: conv(), replyTo: replyTo }, AQUI); } catch (e) {}
    });
  }
  function lanzar(tarea) {
    return relevar(tarea).then(function (r) {
      if (r && r.ok) { E.ultimaActividad = Date.now(); programar(); decir(FRASES.enviada, 'ok'); }
      else decir(motivoRelevo(r), 'err');
      return r;
    });
  }
  function tarjeta(tarea) {
    estilos();
    var vieja = doc.getElementById('cpCard'); if (vieja) vieja.remove();
    var c = doc.createElement('div'); c.id = 'cpCard'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-labelledby', 'cpCardT');
    /* lo que pide el agente (cp-goal) y la dirección (cp-u) NO son de la casa: translate="no" */
    c.innerHTML = '<h4 id="cpCardT"></h4><p class="cp-goal" translate="no"></p><p class="cp-url"><span class="cp-e"></span> <span class="cp-u" translate="no"></span></p><small></small><div class="cp-row"><button type="button" class="cp-no"></button><button type="button" class="cp-si"></button></div>';
    c.querySelector('h4').textContent = FRASES.tarjeta;
    c.querySelector('.cp-goal').textContent = tarea.goal;
    if (tarea.url) { c.querySelector('.cp-e').textContent = FRASES.empiezaEn; c.querySelector('.cp-u').textContent = tarea.url; } else c.querySelector('.cp-url').remove();
    c.querySelector('small').textContent = FRASES.tarjetaNota;
    c.querySelector('.cp-no').textContent = FRASES.no; c.querySelector('.cp-si').textContent = FRASES.tarjetaSi;
    c.querySelector('.cp-si').addEventListener('click', function () { c.remove(); lanzar(tarea); });
    c.querySelector('.cp-no').addEventListener('click', function () { c.remove(); });
    doc.body.appendChild(c);
  }

  /* ── EL VIGÍA: uno solo, y solo cuando hace falta ── */
  function mirar() {
    var h = historial(), nuevos = [];
    if (conv() !== E.convDicha) portador('cambio');            /* has cambiado de conversación en este chat: la extensión lo sabe ya (no al volver a la pestaña) */
    for (var i = Math.max(0, h.length - 12); i < h.length; i++) {
      var m = h[i]; if (!m || !m.content || (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'system')) continue;
      if (!m.mid) { try { m.mid = 'm' + (m.ts || Date.now()).toString(36) + Math.random().toString(36).slice(2, 8); } catch (e) {} }
      var k = clave(m); if (enviados.has(k)) continue; enviados.add(k);
      nuevos.push({ role: m.role, content: String(m.content).slice(0, 20000), ts: m.ts || Date.now(), mid: m.mid });
    }
    /* ¿propone el agente una tarea para el navegador? Se mira en las últimas respuestas en CADA vuelta: mientras la está escribiendo
       el bloque no está entero, y una respuesta ya «enviada» al bus puede completarlo después. Cada propuesta se atiende UNA vez. */
    for (var j = Math.max(0, h.length - 6); j < h.length; j++) {
      var a = h[j]; if (!a || a.role !== 'assistant' || !a.content || !a.mid) continue;
      var ka = clave(a); if (yaVistas().has(ka)) continue;
      var t = leerTarea(a.content); if (!t) continue;
      marcar(ka); if (auto()) lanzar(t); else tarjeta(t);
    }
    if (nuevos.length) { E.ultimaActividad = Date.now(); raiz.postMessage({ source: 'bytgon-admin-bus', type: 'history-appended', convId: conv(), messages: nuevos }, AQUI); }
  }
  function programar() {
    clearTimeout(E.reloj); E.reloj = null;
    var ms = siguienteEspera({ ext: !!E.ext, emparejada: E.emparejada, oculta: doc.hidden, ocupado: ocupado(), ahora: Date.now(), ultimaActividad: E.ultimaActividad });
    if (!ms) return;                                            /* sin extensión, sin emparejar u oculta: NADA corre */
    E.reloj = setTimeout(function () { try { mirar(); } catch (e) {} programar(); }, ms);
  }
  /* «yo porto», y con qué: la conversación abierta en este chat (y su título), el idioma de tu Bytgon, si esta pestaña está a la vista y POR QUÉ
     se anuncia (inicio · visible · cambio · pregunta): con varias pestañas del panel, la extensión se queda con la última que usaste. */
  function portador(porque) { var c = conv(); E.convDicha = c; alBus('carrier-ready', { data: { convId: c, enlace: ENLACE, titulo: tituloDe(c), idioma: idioma(), visible: !doc.hidden, porque: porque || '' } }); }
  /* emparejar = decirle a la extensión cuál es NUESTRO origen. Nada más viaja por aquí. La persona lo acepta en la ventana de la extensión. */
  function pedirEmparejar() { try { raiz.postMessage({ source: 'bytgon-admin-pair', apiBase: AQUI }, AQUI); } catch (e) {} }

  /* ── lo que llega de la extensión (por su guion de contenido, en esta misma ventana) ── */
  function alLlegar(ev) {
    if (ev.origin !== AQUI || ev.source !== raiz) return;
    var d = ev.data; if (!d || typeof d !== 'object') return;
    if (d.source === 'bytgon-companion' && d.type === 'hello') {
      E.ext = { v: String(d.v || '') };
      if (!extVale(d.v)) { decir(fraseAntigua(String(d.v || '').slice(0, 20)), 'warn'); E.ext = null; return; }
      pedirEmparejar();
      return;
    }
    if (d.source !== 'bytgon-ext-bus') return;
    switch (d.type) {
      case 'pair-state':
        E.emparejada = !!d.paired; E.pendiente = !!d.pending;
        if (E.emparejada) { historial().forEach(function (m) { enviados.add(clave(m)); if (m && m.role === 'assistant' && leerTarea(m.content)) yaVistas().add(clave(m)); }); portador('inicio'); }   /* lo que ya había NO se reenvía ni se vuelve a proponer */
        programar(); break;
      case 'who-carries': if (E.emparejada) portador('pregunta'); else if (E.ext) pedirEmparejar(); break;
      case 'history-appended':
        if (Array.isArray(d.messages)) {
          var mio = conv(); if (d.convId && mio && d.convId !== mio) break;         /* es de otra conversación */
          d.messages.forEach(function (m) { enviados.add(clave(m)); });             /* para no devolverlo como eco */
          try { var b = raiz.AdminChatBridge; if (b && b.appendMessages) b.appendMessages(d.messages); } catch (e) {}
          E.ultimaActividad = Date.now(); programar();
        }
        break;
      case 'relay-ack': {
        /* si la extensión se recargó, en esta página puede seguir el guion de pestaña de ANTES, huérfano: contesta «sin-fondo» al instante,
           por delante del de verdad. A ese «no» se le dan 600 ms por si llega la respuesta buena. */
        var fn = esperas.get(d.replyTo); if (!fn) break;
        if (!d.ok && d.error === 'sin-fondo' && !fn.dudando) { fn.dudando = setTimeout(function () { if (esperas.get(d.replyTo) === fn) { esperas.delete(d.replyTo); try { fn(d); } catch (e) {} } }, 600); break; }
        clearTimeout(fn.dudando); esperas.delete(d.replyTo); try { fn(d); } catch (e) {}
        break;
      }
      case 'conv-op': operar(d); break;
      case 'ask-model': preguntar(d); break;
      case 'abort-model': { var c = vuelos.get(String(d.id || '')); if (c) { try { c.abort(); } catch (e) {} } break; }
      case 'task-state': estadoTarea(d); break;
      case 'ask-user': pregunta(d); break;
      case 'ask-close': cerrarPregunta(d.id || '*'); break;
    }
  }

  /** Lo llama el bloque de admin.html. Devuelve true = «yo me encargo» (las partes antiguas no arrancan). */
  function iniciar() {
    if (E.iniciado) return true; E.iniciado = true;
    raiz.addEventListener('message', alLlegar);
    doc.addEventListener('visibilitychange', function () {
      alCambiarVista();
      /* al irte de esta pestaña: si cambiaste de conversación y el vigía aún no lo había contado, se cuenta AHORA (después ya no corre nada aquí) */
      if (doc.hidden) { clearTimeout(E.reloj); E.reloj = null; if (E.emparejada && conv() !== E.convDicha) portador('cambio'); }
      else if (E.emparejada) { portador('visible'); programar(); }
    });
    raiz.BytgonBrowserTasks = {
      setAuto: function (v) { try { raiz.localStorage.setItem(LSAUTO, v ? '1' : '0'); } catch (e) {} decir(v ? FRASES.autoSi : FRASES.autoNo); },
      isAuto: auto
    };
    return true;
  }

  var api = { iniciar: iniciar, parar: parar, estado: function () { return { extension: E.ext ? E.ext.v : '', emparejada: E.emparejada, pendiente: E.pendiente, tarea: E.tarea, vigia: !!E.reloj, enlace: ENLACE, lista: 1, voz: 1, conv: E.convDicha }; }, nucleo: nucleo, _pon: pon, _ponAttr: ponAttr };
  for (var k in nucleo) if (!(k in api)) api[k] = nucleo[k];
  return api;
});

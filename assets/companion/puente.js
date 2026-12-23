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

  var nucleo = { MIN_EXT: MIN_EXT, ACTIVO_MS: ACTIVO_MS, CALMA_MS: CALMA_MS, FRASES: FRASES, CAUSAS: CAUSAS, fraseAntigua: fraseAntigua, fraseRonda: fraseRonda, fraseRelevoRaro: fraseRelevoRaro,
    extVale: extVale, clave: clave, leerTarea: leerTarea, siguienteEspera: siguienteEspera, causaHttp: causaHttp, causaTurno: causaTurno, limpio: limpio, leerRespuesta: leerRespuesta, Recuerdo: Recuerdo, motivoRelevo: motivoRelevo, vistaTarea: vistaTarea };
  if (!raiz || !raiz.document) return nucleo;

  /* ══════════════════════════════ EN EL PANEL ══════════════════════════════ */
  var doc = raiz.document, AQUI = raiz.location.origin;
  var LSAUTO = 'bytgon_auto_browser_tasks', LSVISTAS = 'bytgon_browser_tasks_done_v1';
  var E = { ext: null, emparejada: false, pendiente: false, iniciado: false, reloj: null, ultimaActividad: 0, tarea: null };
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
  function portador() { alBus('carrier-ready', { data: { convId: conv() } }); }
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
        if (E.emparejada) { historial().forEach(function (m) { enviados.add(clave(m)); if (m && m.role === 'assistant' && leerTarea(m.content)) yaVistas().add(clave(m)); }); portador(); }   /* lo que ya había NO se reenvía ni se vuelve a proponer */
        programar(); break;
      case 'who-carries': if (E.emparejada) portador(); else if (E.ext) pedirEmparejar(); break;
      case 'history-appended':
        if (Array.isArray(d.messages)) {
          var mio = conv(); if (d.convId && mio && d.convId !== mio) break;         /* es de otra conversación */
          d.messages.forEach(function (m) { enviados.add(clave(m)); });             /* para no devolverlo como eco */
          try { var b = raiz.AdminChatBridge; if (b && b.appendMessages) b.appendMessages(d.messages); } catch (e) {}
          E.ultimaActividad = Date.now(); programar();
        }
        break;
      case 'relay-ack': { var fn = esperas.get(d.replyTo); if (fn) { esperas.delete(d.replyTo); try { fn(d); } catch (e) {} } break; }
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
    doc.addEventListener('visibilitychange', function () { alCambiarVista(); if (doc.hidden) { clearTimeout(E.reloj); E.reloj = null; } else if (E.emparejada) { portador(); programar(); } });
    raiz.BytgonBrowserTasks = {
      setAuto: function (v) { try { raiz.localStorage.setItem(LSAUTO, v ? '1' : '0'); } catch (e) {} decir(v ? FRASES.autoSi : FRASES.autoNo); },
      isAuto: auto
    };
    return true;
  }

  var api = { iniciar: iniciar, parar: parar, estado: function () { return { extension: E.ext ? E.ext.v : '', emparejada: E.emparejada, pendiente: E.pendiente, tarea: E.tarea, vigia: !!E.reloj }; }, nucleo: nucleo, _pon: pon, _ponAttr: ponAttr };
  for (var k in nucleo) if (!(k in api)) api[k] = nucleo[k];
  return api;
});

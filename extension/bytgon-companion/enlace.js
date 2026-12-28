/* extension/bytgon-companion/enlace.js — EL ENLACE del Companion con una conversación de tu Bytgon (extensión 2.5 · núcleo PURO)
 * ============================================================================================================
 * Encargo del 23-dic-2026: «a veces no sé bien cómo enlazarlo con la conversación de mi panel».
 *
 * Hasta la 2.2 no había enlace: lo que se escribía en el Companion se le metía en la memoria del chat a la pestaña del panel que
 * hubiera («el reflejo»), con el identificador de conversación que la extensión CREÍA que esa pestaña tenía abierta. Si no coincidía,
 * la pestaña lo tiraba sin decir nada; si estaba dormida o en el Inicio, «abre tu panel»; y el hilo del Companion era una mezcla
 * de todas las conversaciones por las que había pasado el panel.
 *
 * Desde la 2.3 el enlace es un DATO con nombre —«sigo la conversación que tienes abierta en tu panel» o «sigo ESTA»— y todo va a
 * esa conversación POR EL SERVIDOR de tu Bytgon (lo pide la pestaña de tu panel con tu sesión; la extensión sigue sin llaves).
 *
 * Este archivo solo DECIDE: no toca Chrome, ni la red, ni el reloj, y por eso se prueba entero en Node. Lo usan el fondo
 * (background.js) y el marco del chat (hilo.js). Qué decide:
 *   · estado()        qué le falta al enlace, con qué frase se dice y qué botón lo arregla (UNO);
 *   · candidatas()    a qué pestaña de tu Bytgon se le pide (la buena, si hay varias) y cómo llegar a ella (viva · reinyectar · despertar);
 *   · conversacion()  con qué conversación se habla ahora;
 *   · cola() · une() · paraModelo()   el hilo: lo que llega de tu Bytgon, limpio y recortado; lo que es solo de aquí; lo que lee el modelo;
 *   · ritmo()         cada cuánto se pone al día el hilo (solo con el chat abierto y a la vista);
 *   · linea()         la frase de estado, en español o en inglés.
 *
 * LA 2.4 (v285) · ELEGIR CONVERSACIÓN («que puedas seleccionar todas tus conversaciones»): el chat enseña la lista de las conversaciones
 * de tu Bytgon (el catálogo de su servidor, pedido por la pestaña de tu panel con tu sesión) y se queda con la que elijas.
 *   · filaValida() · listaVista() · cuando()   la lista: saneada, buscada por título, las muy cortas aparte, y cuándo fue cada una;
 *   · mismaConv()     ¿son la misma conversación? (el identificador de un navegador y el de la central no se escriben igual).
 * La lista NO se guarda en ningún sitio: pasa del panel al marco del chat y vive solo mientras la lista está abierta.
 *
 * LA 2.5 (v286) · LA VOZ: aquí solo van sus FRASES (TEXTOS.*.voz), en español y en inglés; lo que hace la voz está en voz-fondo.js.
 * ========================================================================================================== */

/** Lo que esta extensión sabe pedirle al puente del panel (assets/companion/puente.js lo anuncia en «carrier-ready»: { enlace: 2 }). */
export const PROTOCOLO = 2;
export const TOPES = { HILO: 80, COLA: 40, TEXTO: 6000, TITULO: 90, MODELO_MENSAJES: 30, MODELO_CARACTERES: 1400, PENDIENTES: 40, LISTA: 600 };
export const ESPERAS = { OP_MS: 9000, QUIEN_MS: 900, REINYECTAR_MS: 1800, DESPERTAR_MS: 15000, ABRIR_MS: 25000, CALIENTE_MS: 4000, TIBIO_MS: 20000, RECIENTE_MS: 90000, ANUNCIO_FRESCO_MS: 60000, LISTA_MS: 15000, ABRIR_CONV_MS: 25000, LISTA_REINTENTO_MS: 3000 };
export const MODOS = ['panel', 'fija'];

const texto = (s) => String(s == null ? '' : s);
const corta = (s, n) => { s = texto(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/* ══════════════════════════ las pestañas de tu Bytgon ══════════════════════════ */
export function origenDe(u) { try { const x = new URL(texto(u)); return /^https?:$/.test(x.protocol) ? x.origin : ''; } catch { return ''; } }
/** ¿Es la página del CHAT de tu Bytgon? (la única que carga el puente; el Inicio y los labs, todavía no) */
export function esChat(url, origen) {
  try { const x = new URL(texto(url)); return !!origen && x.origin === origen && /^\/admin(?:\.html)?\/?$/.test(x.pathname); } catch { return false; }
}
/**
 * A qué pestaña se le pide, por orden. → { lista: [{ id, via }], casa: n, chat: n }
 *   via 'viva'       se anunció como porteadora y sigue cargada: se le pide ya
 *   via 'preguntar'  es el chat y está cargada, pero no se ha anunciado en esta sesión (la extensión se recargó, Chrome reinició el
 *                    fondo…): se le vuelve a inyectar el guion si hace falta y se le pregunta
 *   via 'despertar'  es el chat pero Chrome la descargó: hay que recargarla
 * La buena, si hay varias: LA ÚLTIMA QUE USASTE — la que se anunció por última vez estando a la vista (`usada`: una pestaña se
 * anuncia sola cada vez que se pone delante o cambia de conversación); que conteste a «¿quién porta?» no la adelanta. A igualdad,
 * la que el navegador dice que se usó la última. Entre las que no se han anunciado, lo mismo.
 *   tabs: [{ id, url, discarded?, status?, lastAccessed? }] · anuncios: { [id]: { at, usada } } · origen: el de tu Bytgon emparejado
 */
export function candidatas({ tabs, anuncios, origen }) {
  const an = anuncios || {}, de = (Array.isArray(tabs) ? tabs : []).filter((t) => t && t.id != null && origenDe(t.url) === origen && !!origen);
  const chat = de.filter((t) => esChat(t.url, origen));
  const dormida = (t) => !!t.discarded || t.status === 'unloaded';
  const reciente = (a, b) => (Number(b.lastAccessed) || 0) - (Number(a.lastAccessed) || 0) || (b.id - a.id);
  /* viva = se ha anunciado (sea la página que sea de tu Bytgon: quien se anuncia es que sabe portar) y sigue cargada */
  const vivas = de.filter((t) => !dormida(t) && an[t.id] && an[t.id].at).sort((a, b) => ((an[b.id].usada || 0) - (an[a.id].usada || 0)) || reciente(a, b) || (an[b.id].at - an[a.id].at));
  const calladas = chat.filter((t) => !dormida(t) && !(an[t.id] && an[t.id].at)).sort(reciente);
  const dormidas = chat.filter(dormida).sort(reciente);
  return { lista: [...vivas.map((t) => ({ id: t.id, via: 'viva' })), ...calladas.map((t) => ({ id: t.id, via: 'preguntar' })), ...dormidas.map((t) => ({ id: t.id, via: 'despertar' }))],
    casa: de.length, chat: chat.length, otra: de.find((t) => !esChat(t.url, origen)) ? de.find((t) => !esChat(t.url, origen)).id : null };
}

/* ══════════════════════════ el estado del enlace: qué falta y qué botón lo arregla ══════════════════════════ */
/**
 * h = { emparejada, pendiente, casa, chat, portador: { v, sesion } | null, intento: 'abriendo' | 'despertando' | '', error: '' | código }
 *   → { codigo, accion, ok }
 * codigo:  sin-emparejar · pendiente · sin-pagina · sin-chat · abriendo · despertando · sin-respuesta · sin-sesion · antiguo · enlazado
 * accion (lo que hace EL botón; '' = no hay nada que pulsar):
 *   ajustes (abrir la ventana de la extensión: emparejar se decide ahí) · abrir · chat (tu Bytgon, en el chat, en una pestaña al fondo)
 *   · despertar (recargar la pestaña de tu Bytgon que no contesta) · ir (llevarte a esa pestaña: hay que entrar)
 */
export function estado(h) {
  h = h || {};
  if (!h.emparejada) return h.pendiente ? { codigo: 'pendiente', accion: 'ajustes', ok: false } : { codigo: 'sin-emparejar', accion: 'ajustes', ok: false };
  if (h.error === 'sin-sesion') return { codigo: 'sin-sesion', accion: 'ir', ok: false };
  if (h.portador) return (Number(h.portador.v) || 0) >= PROTOCOLO ? { codigo: 'enlazado', accion: '', ok: true } : { codigo: 'antiguo', accion: '', ok: true };
  if (h.intento === 'abriendo' || h.intento === 'despertando') return { codigo: h.intento, accion: '', ok: false };
  if (!h.casa) return { codigo: 'sin-pagina', accion: 'abrir', ok: false };
  if (!h.chat) return { codigo: 'sin-chat', accion: 'chat', ok: false };
  return { codigo: 'sin-respuesta', accion: 'despertar', ok: false };
}

/** Con qué conversación se habla. enlace = { modo, conv } · chat = la abierta en el chat de la pestaña porteadora · activa = «donde lo dejaste» (servidor) */
export function conversacion({ enlace, chat, activa }) {
  const e = enlace || {};
  if (e.modo === 'fija' && e.conv) return { conv: texto(e.conv), de: 'fija' };
  if (chat) return { conv: texto(chat), de: 'panel' };
  if (activa) return { conv: texto(activa), de: 'activa' };
  return { conv: '', de: '' };
}
/** Un identificador para una conversación nueva, con la forma de los del panel. */
export function idNuevo(ahora, azar) { return 'conv-' + Number(ahora).toString(36) + (azar ? texto(azar).replace(/[^a-z0-9]/gi, '').slice(0, 4) : ''); }
export function enlaceValido(e, origen) {
  if (!e || typeof e !== 'object' || !origen || e.de !== origen) return { de: origen || '', modo: 'panel', conv: '', titulo: '' };
  const modo = e.modo === 'fija' && e.conv ? 'fija' : 'panel';
  return { de: origen, modo, conv: modo === 'fija' ? texto(e.conv).slice(0, 120) : '', titulo: modo === 'fija' ? corta(e.titulo, TOPES.TITULO) : '' };
}

/* ══════════════════════════ elegir conversación (2.4) ══════════════════════════ */
/** El identificador de una conversación como lo guarda la central (sin barras ni rarezas, 80 como mucho). */
export function limpiaId(s) { return texto(s).replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80); }
/** ¿Son la misma conversación? El panel y la central no escriben igual el identificador de una conversación reanudada del archivo. */
export function mismaConv(a, b) { const x = limpiaId(a), y = limpiaId(b); return !!x && x === y; }
/**
 * Una fila de la lista, saneada (llega de la pestaña de tu Bytgon, pero se valida igual: tipos, tamaños, nada de más).
 *   k: 'v' = viva en la central (se puede seguir desde aquí) · 'c' = solo en el archivo (para seguirla hay que abrirla en el panel)
 *   → { ref, conv, k, ti, t2, n, up, br } o null
 */
export function filaValida(f) {
  if (!f || typeof f !== 'object') return null;
  const conv = texto(f.conv).slice(0, 200); if (!conv) return null;
  const limpio = (s, n) => corta(texto(s).replace(/\s+/g, ' ').trim(), n);
  return { ref: texto(f.ref).slice(0, 400), conv, k: f.k === 'c' ? 'c' : 'v', ti: limpio(f.ti, 120), t2: limpio(f.t2, 80), n: Math.max(0, Math.floor(Number(f.n) || 0)), up: Math.max(0, Number(f.up) || 0), br: f.br ? 1 : 0 };
}
const sinTildes = (s) => { s = texto(s).toLowerCase(); try { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch { return s; } };
/**
 * Lo que enseña la lista. → { filas: [fila + { enlazada, panel, archivo }], breves: [...], total }
 *   · las más recientes primero; buscando, las que llevan TODAS las palabras en el título (sin distinguir mayúsculas ni tildes);
 *   · las «muy cortas» (se quedaron en el saludo) van aparte, plegadas, si son tres o más y no se está buscando; nunca la enlazada
 *     ni la de tu panel, que siempre están a la vista;
 *   · una conversación reanudada del archivo puede llegar DOS veces mientras la central no las junta (la copia del archivo, y la viva con
 *     solo lo nuevo): es UNA fila —la del archivo, que conserva el principio y el título—, con los mensajes de las dos y la fecha de la última.
 */
export function listaVista({ filas, q, enlazada, panel }) {
  const palabras = sinTildes(q).split(/\s+/).filter(Boolean);
  const una = new Map();
  for (const f of (Array.isArray(filas) ? filas : [])) {
    if (!f) continue;
    const k = limpiaId(f.conv), o = una.get(k);
    if (!o) { una.set(k, f); continue; }
    const queda = o.k === 'c' || f.k !== 'c' ? o : f, otra = queda === o ? f : o;
    una.set(k, { ...queda, n: (queda.n || 0) + (otra.n || 0), up: Math.max(queda.up || 0, otra.up || 0), br: queda.br && otra.br ? 1 : 0 });
  }
  let todo = [...una.values()].map((f) => ({ ...f, enlazada: mismaConv(f.conv, enlazada), panel: mismaConv(f.conv, panel), archivo: f.k !== 'v' }));
  if (palabras.length) todo = todo.filter((f) => { const donde = sinTildes(f.ti + ' ' + f.t2); return palabras.every((p) => donde.includes(p)); });
  todo.sort((a, b) => (b.up || 0) - (a.up || 0));
  let breves = [];
  if (!palabras.length) {
    const aparte = (f) => !!f.br && !f.enlazada && !f.panel, b = todo.filter(aparte);
    if (b.length >= 3) { breves = b; todo = todo.filter((f) => !aparte(f)); }
  }
  return { filas: todo, breves, total: todo.length + breves.length };
}
/** Cuándo fue, dicho corto y en la hora de quien mira: «hoy 14:05» · «ayer» · «12 dic» · «12 dic 2025». */
export function cuando(ts, ahora, idioma) {
  const t = T(idioma), d = new Date(Number(ts) || 0), h = new Date(Number(ahora) || 0);
  if (!(Number(ts) > 0) || isNaN(d.getTime()) || isNaN(h.getTime())) return '';
  const dia = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), dif = Math.round((dia(h) - dia(d)) / 86400000);
  const dos = (n) => (n < 10 ? '0' : '') + n;
  if (dif === 0) return t.lista.hoy + ' ' + dos(d.getHours()) + ':' + dos(d.getMinutes());
  if (dif === 1) return t.lista.ayer;
  const base = d.getDate() + ' ' + t.lista.meses[d.getMonth()];
  return d.getFullYear() === h.getFullYear() ? base : base + ' ' + d.getFullYear();
}

/* ══════════════════════════ el hilo ══════════════════════════ */
/** El contenido de un mensaje (texto, o trozos) dicho como texto. Una imagen o un archivo se nombran; nunca viaja su contenido. */
export function aTexto(c) {
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return c && typeof c === 'object' && typeof c.text === 'string' ? c.text : '';
  return c.map((p) => { if (typeof p === 'string') return p; if (!p || typeof p !== 'object') return ''; if (p.type === 'text' || typeof p.text === 'string') return texto(p.text); if (/image/.test(texto(p.type))) return '[imagen]'; if (/file|audio|video|document/.test(texto(p.type))) return '[archivo]'; return ''; }).filter(Boolean).join('\n');
}
const ROL = { user: 'u', assistant: 'a', system: 's' };
/** Un mensaje de una conversación de tu Bytgon → la ficha del hilo { r, c, ts, mid }, o null si no es algo que se lea (un paso interno,
 *  el resultado de una herramienta, una respuesta vacía). */
export function ficha(m) {
  if (!m || typeof m !== 'object') return null;
  const r = ROL[m.role]; if (!r) return null;
  if (m.meta && m.meta.synthetic) return null;
  let c = aTexto(m.content).replace(/\u0000/g, '').trim();
  if (r === 'u' && c.indexOf('Continúa: las herramientas de mi PC ya se ejecutaron') === 0) return null;      /* un relevo interno del control del PC */
  if (r === 'a' && !c && m.error) c = 'Error: ' + texto(m.error);
  if (!c) return null;
  const mid = m.mid ? texto(m.mid).slice(0, 80) : '';
  return { r, c: corta(c, TOPES.TEXTO), ts: Number(m.ts) || 0, mid: mid || (r + ':' + (Number(m.ts) || 0) + ':' + c.length) };
}
/**
 * Una ficha que nace AQUÍ. clase:
 *   'guardar'  lo que escribe la persona o contesta el modelo: va a tu conversación (g: 'pend' hasta que tu Bytgon dice «guardado»)
 *   'aqui'     solo de este chat: un acuse, un aviso (l) — ni se guarda ni lo lee el modelo
 *   'nota'     memoria de una tarea: lo que la extensión le cuenta al modelo de cada paso (x) — no se enseña ni se guarda, pero el modelo lo lee
 */
export function deAqui(m, clase) {
  const r = ROL[m && m.role] || 'u', c = corta(aTexto(m && m.content).replace(/\u0000/g, '').trim(), TOPES.TEXTO); if (!c) return null;
  const f = { r, c, ts: Number(m.ts) || 0, mid: texto(m.mid).slice(0, 80) || (r + ':' + (Number(m.ts) || 0) + ':' + c.length) };
  if (clase === 'aqui') f.l = 1; else if (clase === 'nota') f.x = 1; else f.g = 'pend';
  return f;
}
/** Lo que manda tu Bytgon (los últimos mensajes de la conversación) → las últimas `n` fichas, por orden. */
export function cola(mensajes, n) {
  const out = []; for (const m of (Array.isArray(mensajes) ? mensajes : [])) { const f = ficha(m); if (f) out.push(f); }
  return out.slice(-(n || TOPES.COLA));
}
/**
 * Une lo que dice el servidor con lo que el hilo ya tenía. Manda el servidor: una ficha con el mismo `mid` se sustituye por la suya (así
 * lo que estaba «por guardar» deja de estarlo cuando el servidor lo trae). Lo que es SOLO DE AQUÍ —lo que aún no se ha guardado (g) y lo
 * que no se guarda nunca (l: avisos; x: las notas de una tarea)— se queda: el servidor no lo conoce.
 * Devuelve la lista ordenada por hora y con tope (lo de aquí no cuenta para el tope: no se pierde por recortar).
 */
export function une(tenia, llega) {
  const porMid = new Map();
  for (const f of (Array.isArray(tenia) ? tenia : [])) if (f && f.mid) porMid.set(f.mid, f);
  for (const f of (Array.isArray(llega) ? llega : [])) {
    if (!f || !f.mid) continue;
    /* un mensaje que se conocía SIN identificador (venía de una copia del archivo) y ahora llega con el suyo es el mismo: no sale dos veces */
    const sin = f.r + ':' + (f.ts || 0) + ':' + texto(f.c).length; if (sin !== f.mid) porMid.delete(sin);
    porMid.set(f.mid, { ...f });
  }
  const todo = [...porMid.values()].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const deAqui = todo.filter((f) => f.l || f.x || f.g), resto = todo.filter((f) => !(f.l || f.x || f.g)).slice(-TOPES.HILO);
  return [...resto, ...deAqui].sort((a, b) => (a.ts || 0) - (b.ts || 0));
}
/** Marca como guardadas (o no) las fichas con esos `mid`. */
export function marca(hilo, mids, g) { const s = new Set(mids || []); return (hilo || []).map((f) => { if (!s.has(f.mid)) return f; const o = { ...f }; if (g) o.g = g; else delete o.g; return o; }); }
/** Lo que el marco enseña: sin las notas internas de una tarea. */
export function visibles(hilo) { return (hilo || []).filter((f) => f && !f.x); }
/** Lo que lee el modelo: el hilo como [{ role, content }] (también las notas de una tarea; no lo que quedó sin guardar por un fallo). */
export function paraModelo(hilo) {
  const R = { u: 'user', a: 'assistant', s: 'system' };
  return (hilo || []).filter((f) => f && R[f.r] && !f.l).map((f) => ({ role: R[f.r], content: f.c }));
}
/** Las fichas que están por guardar (para reintentarlo junto al siguiente guardado). */
export function porGuardar(hilo) { return (hilo || []).filter((f) => f && f.g && !f.l && !f.x).slice(-TOPES.PENDIENTES); }
export function aMensaje(f) { const R = { u: 'user', a: 'assistant', s: 'system' }; return { role: R[f.r] || 'user', content: f.c, ts: f.ts, mid: f.mid }; }

/** Cada cuánto se pone al día el hilo. 0 = no se mira (cerrado, oculto o sin enlace). Los tiempos del chat de la casa (4 s · 20 s). */
export function ritmo({ abierto, visible, enlazado, ultima, ahora }) {
  if (!abierto || !visible || !enlazado) return 0;
  return (Number(ahora) || 0) - (Number(ultima) || 0) < ESPERAS.RECIENTE_MS ? ESPERAS.CALIENTE_MS : ESPERAS.TIBIO_MS;
}

/* ══════════════════════════ las frases (la interfaz propia de la extensión, en español y en inglés) ══════════════════════════ */
export const TEXTOS = {
  es: {
    marca: 'Bytgon', chat: 'Chat con Bytgon', cerrar: 'Cerrar el chat', parar: 'Parar', pararAria: 'Parar a Bytgon: corta lo que esté haciendo en tu navegador',
    enviar: 'Enviar', escribe: 'Escribe a Bytgon', pide: 'Pídele algo a Bytgon…',
    verEnPanel: 'Abrir esta conversación en mi Bytgon',
    saludo: 'Hola, soy Bytgon. Puedo resumir esta página, sacar datos y hacer tareas en tu navegador paso a paso; lo que envíe o pague algo te lo pregunto antes, y me puedes parar cuando quieras. ¿Qué hacemos?',
    vacia: 'Esta conversación está vacía. Lo que escribas aquí se guarda en ella.',
    cargando: 'Trayendo tu conversación…', pensando: 'Pensando…', trabajando: 'Trabajando en la página…', listo: 'Listo', parando: 'Parando…',
    guardando: 'Guardando en tu conversación…', guardado: 'Guardado en tu conversación', sinGuardar: 'Sin guardar en tu conversación todavía',
    atajos: [['Qué puedes hacer aquí', '¿Qué puedes hacer en esta página?'], ['Resumir', 'Resume el contenido principal de esta página.'], ['Sacar enlaces', 'Saca los enlaces importantes de esta página.']],
    anotado: 'Anotado: lo tengo en cuenta en el siguiente paso (ronda {n}).',
    reinicio: 'La extensión se ha reiniciado mientras pensaba. Vuelve a pedírmelo.',
    captura: 'Captura de la pestaña', capturaNo: 'No se pudo hacer la captura: ',
    enlace: {
      enlazado: ['Enlazado con tu Bytgon', ''],
      antiguo: ['Enlazado con tu Bytgon', 'Tu Bytgon es anterior a esta extensión: lo que escribas va a la conversación que tenga abierta su chat. Actualízalo para ver aquí su nombre.'],
      'sin-emparejar': ['Falta emparejar con tu Bytgon', 'Abre tu Bytgon en una pestaña y acéptalo en la ventana de la extensión.'],
      pendiente: ['{o} quiere emparejarse', 'Acéptalo en la ventana de la extensión, solo si ese Bytgon es tuyo.'],
      'sin-pagina': ['Tu Bytgon no está abierto en este navegador', 'Es quien piensa y quien guarda: la extensión no tiene llaves.'],
      'sin-chat': ['Tu Bytgon está abierto, pero no en el chat', 'El Companion habla por la pestaña del chat.'],
      mirando: ['Buscando tu Bytgon…', ''],
      abriendo: ['Abriendo tu Bytgon…', 'En cuanto cargue queda enlazado solo.'],
      despertando: ['Despertando tu Bytgon…', 'Su pestaña estaba dormida.'],
      'sin-respuesta': ['Tu Bytgon no contesta', 'Su pestaña puede estar dormida o a medio cargar.'],
      'sin-sesion': ['Tu sesión de Bytgon ha caducado', 'Entra otra vez y vuelve aquí: se enlaza solo.']
    },
    conv: { panel: '«{t}» · la que tienes abierta en tu panel', activa: '«{t}» · tu última conversación', fija: '«{t}» · la que has elegido', nueva: 'Conversación nueva', sinTitulo: 'Conversación' },
    boton: { ajustes: 'Abrir la ventana de la extensión', abrir: 'Abrir mi Bytgon', chat: 'Abrir el chat', despertar: 'Despertar mi Bytgon', ir: 'Ir a mi Bytgon', seguir: 'Volver a la de mi panel', cambiar: 'Cambiar', enPanel: 'Abrirla en mi panel' },
    lista: {
      titulo: 'Tus conversaciones', abrir: 'Cambiar de conversación: elegir con cuál hablas', cerrar: 'Cerrar la lista', buscar: 'Buscar por título',
      nueva: 'Conversación nueva', cargando: 'Trayendo tus conversaciones…', preparando: 'Tu Bytgon está preparando la lista…',
      vacia: 'Aún no hay conversaciones guardadas.', nada: 'Ninguna conversación coincide.',
      enlazada: 'Hablas con esta', panel: 'La de tu panel', archivo: 'En el archivo',
      breves: '{n} muy cortas', mensajes: '{n} mensajes', unMensaje: '1 mensaje', cuenta: '{n} conversaciones', una: '1 conversación',
      reducida: 'Tu Bytgon no tiene el catálogo nuevo de conversaciones: se enseñan las últimas.',
      antigua: 'Para elegir conversación aquí, actualiza tu Bytgon.', sinEnlace: 'Primero hay que enlazar con tu Bytgon: mira arriba.',
      fallo: 'No he podido traer la lista de tu Bytgon.', reintentar: 'Reintentar',
      archivoNota: 'Está guardada en el archivo de tu Bytgon. Para seguirla hay que abrirla en tu panel.', abrirArchivo: 'Abrirla en mi panel y seguirla aquí', cancelar: 'Cancelar',
      ocupado: 'Tu panel está trabajando ahora mismo. Cuando termine, vuelve a pulsarlo.', noAbre: 'Tu panel no ha podido abrir esa conversación.',
      tarea: 'Hay una tarea en marcha en este navegador. Párala o espera a que termine para cambiar de conversación.', noContesta: 'La extensión no ha contestado. Vuelve a intentarlo.',
      cambiando: 'Cambiando de conversación…', abriendo: 'Abriéndola en tu panel…',
      hoy: 'hoy', ayer: 'ayer', meses: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
    },
    voz: {
      dictar: 'Dictar: hablas y se escribe', dictando: 'Terminar de dictar', llamar: 'Llamar a Bytgon: le hablas y te contesta hablando', colgar: 'Colgar',
      silenciar: 'Silenciar el micrófono', reanudar: 'Volver a escuchar', callar: 'Toca para que deje de hablar', region: 'Micrófono del Companion',
      abierto: 'Micrófono abierto', dictado: 'Dictando', llamada: 'En llamada',
      abriendo: 'Abriendo el micrófono…', escucha: 'Te escucho…', oyendo: 'Te oigo…', entendiendo: 'Entendiendo…', pensando: 'Pensando…', hablando: 'Hablando…', silencio: 'Micrófono en silencio',
      tu: 'Tú: ', cola: 'En cola, para cuando termine: ', pista: 'Habla con normalidad. Puedes decir «para», «repite» o «cuelga».', pistaDictado: 'Lo que digas se escribe en la caja. Revísalo y envíalo tú.',
      paro: 'Vale, paro.', callo: 'Vale, me callo.', escrito: 'Te lo he dejado escrito en el chat.',
      colgadoSilencio: 'He colgado: llevábamos un rato en silencio.', perdido: 'El micrófono se ha desconectado y lo he soltado.',
      sinVoz: 'Este navegador no tiene ninguna voz instalada: te contesto por escrito.', medio: 'Mientras hablo no te oigo (el micrófono me oía a mí). Para cortarme, toca aquí.',
      ruido: 'Hay ruido de fondo y no te distingo: he silenciado el micrófono. Tócalo para seguir.',
      permiso: 'Falta darle permiso al micrófono: se ha abierto una pestaña para ello. Al aceptar, sigue solo.',
      sinMicro: 'No encuentro ningún micrófono en este aparato.', noPuede: 'El navegador no ha dejado a la extensión abrir el micrófono.',
      sinMotor: 'No hay ningún motor de voz a texto disponible en tu Bytgon: conecta el Bytgon Router (o una clave propia) en Proveedores.',
      sinSaldo: 'La voz a texto se ha quedado sin saldo: recarga el Bytgon Router o usa otro motor.',
      sttFallo: 'No he podido entender el audio (ha fallado la voz a texto). Sigo escuchando.', sinPanel: 'No he podido llegar a tu Bytgon. Mira arriba: te dice qué falta.',
      antigua: 'Para usar la voz aquí, actualiza tu Bytgon.', ocupada: 'El micrófono ya se está usando en el chat de otra pestaña.', enOtra: 'El micrófono está abierto en el chat de otra pestaña.',
      motor: 'Voz a texto: ', motores: { router: 'Bytgon Router (gasta tu saldo del Router)', groq: 'Groq (lo paga tu cuenta de Groq)', openai: 'OpenAI (lo paga tu cuenta de OpenAI)', local: 'el motor local de tu Bytgon (gratis, en tu equipo)' },
      sinAudio: 'El micrófono se ha abierto, pero no llega sonido. Mira que no esté silenciado en tu aparato y prueba otra vez.',
      tarea: 'Lo hago en la página: lo irás viendo en el chat. Di «para» si quieres que pare.', vozEnLinea: 'la voz que oyes es una voz en línea del navegador',
      pTitulo: 'Bytgon quiere usar tu micrófono', pTexto1: 'Es para dictar y para llamar a Bytgon desde cualquier web.',
      pTexto2: 'Lo que digas va a tu Bytgon, no a la página que estés visitando, y solo mientras lo tengas encendido.', pBoton: 'Permitir el micrófono',
      pListo: 'Listo. Ya puedes volver a donde estabas.', pNo: 'No se ha dado el permiso. Permítelo desde el icono de la barra de direcciones y vuelve a pulsar.', pSin: 'No encuentro ningún micrófono en este aparato.'
    },
    nueva: 'Conversación nueva', nuevaAria: 'Empezar una conversación nueva en tu Bytgon',
    causa: {
      'sin-panel': 'No he podido llegar a tu Bytgon. Mira arriba: te dice qué falta.',
      'sin-sesion': 'Tu sesión de Bytgon ha caducado. Entra otra vez y vuelve a pedírmelo.',
      'sin-saldo': 'El proveedor del modelo dice que no hay saldo. No he gastado nada en este paso.',
      'sin-proveedor': 'No hay ningún proveedor de IA elegido en tu panel. Elige uno y vuelve a pedírmelo.',
      'no-permitido': 'Tu Bytgon ha rechazado la petición.',
      demasiadas: 'El proveedor pide ir más despacio. Prueba otra vez en un momento.',
      servidor: 'Tu Bytgon no responde ahora mismo (puede estar reiniciándose).',
      red: 'No hay conexión con tu Bytgon.', tarda: 'El modelo ha tardado demasiado en contestar.', cortado: 'Parado.',
      vacio: 'El modelo ha contestado sin texto.', otro: 'El modelo ha devuelto un error.',
      ocupada: 'Ya hay una tarea en marcha en este navegador. Párala o espera a que termine.'
    },
    sinMarco: 'En esta página el chat de Bytgon no puede abrirse dentro. Ábrelo en una ventana aparte.', enVentana: 'Abrir el chat en una ventana'
  },
  en: {
    marca: 'Bytgon', chat: 'Chat with Bytgon', cerrar: 'Close the chat', parar: 'Stop', pararAria: 'Stop Bytgon: cuts whatever it is doing in your browser',
    enviar: 'Send', escribe: 'Write to Bytgon', pide: 'Ask Bytgon for something…',
    verEnPanel: 'Open this conversation in my Bytgon',
    saludo: 'Hi, I am Bytgon. I can summarise this page, pull out data and do tasks in your browser step by step; anything that sends or pays I ask you first, and you can stop me whenever you want. What shall we do?',
    vacia: 'This conversation is empty. What you write here is saved in it.',
    cargando: 'Fetching your conversation…', pensando: 'Thinking…', trabajando: 'Working on the page…', listo: 'Ready', parando: 'Stopping…',
    guardando: 'Saving to your conversation…', guardado: 'Saved to your conversation', sinGuardar: 'Not saved to your conversation yet',
    atajos: [['What you can do here', 'What can you do on this page?'], ['Summarise', 'Summarise the main content of this page.'], ['Pull out links', 'Pull out the important links on this page.']],
    anotado: 'Noted: I will take it into account in the next step (round {n}).',
    reinicio: 'The extension restarted while it was thinking. Ask me again.',
    captura: 'Screenshot of the tab', capturaNo: 'The screenshot could not be taken: ',
    enlace: {
      enlazado: ['Linked to your Bytgon', ''],
      antiguo: ['Linked to your Bytgon', 'Your Bytgon is older than this extension: what you write goes to the conversation its chat has open. Update it to see its name here.'],
      'sin-emparejar': ['Not paired with your Bytgon yet', 'Open your Bytgon in a tab and accept it in the extension window.'],
      pendiente: ['{o} wants to pair', 'Accept it in the extension window, only if that Bytgon is yours.'],
      'sin-pagina': ['Your Bytgon is not open in this browser', 'It is the one that thinks and saves: the extension holds no keys.'],
      'sin-chat': ['Your Bytgon is open, but not on the chat', 'The Companion talks through the chat tab.'],
      mirando: ['Looking for your Bytgon…', ''],
      abriendo: ['Opening your Bytgon…', 'As soon as it loads it links by itself.'],
      despertando: ['Waking up your Bytgon…', 'Its tab was asleep.'],
      'sin-respuesta': ['Your Bytgon is not answering', 'Its tab may be asleep or half loaded.'],
      'sin-sesion': ['Your Bytgon session has expired', 'Sign in again and come back: it links by itself.']
    },
    conv: { panel: '“{t}” · the one open in your panel', activa: '“{t}” · your latest conversation', fija: '“{t}” · the one you chose', nueva: 'New conversation', sinTitulo: 'Conversation' },
    boton: { ajustes: 'Open the extension window', abrir: 'Open my Bytgon', chat: 'Open the chat', despertar: 'Wake up my Bytgon', ir: 'Go to my Bytgon', seguir: 'Back to the one in my panel', cambiar: 'Change', enPanel: 'Open it in my panel' },
    lista: {
      titulo: 'Your conversations', abrir: 'Change conversation: choose which one you talk to', cerrar: 'Close the list', buscar: 'Search by title',
      nueva: 'New conversation', cargando: 'Fetching your conversations…', preparando: 'Your Bytgon is preparing the list…',
      vacia: 'No saved conversations yet.', nada: 'No conversation matches.',
      enlazada: 'You are talking to this one', panel: 'The one in your panel', archivo: 'In the archive',
      breves: '{n} very short', mensajes: '{n} messages', unMensaje: '1 message', cuenta: '{n} conversations', una: '1 conversation',
      reducida: 'Your Bytgon does not have the new conversation catalogue: the latest ones are shown.',
      antigua: 'To choose a conversation here, update your Bytgon.', sinEnlace: 'First link with your Bytgon: look above.',
      fallo: 'I could not fetch the list from your Bytgon.', reintentar: 'Retry',
      archivoNota: 'It is saved in the archive of your Bytgon. To continue it, it has to be opened in your panel.', abrirArchivo: 'Open it in my panel and continue it here', cancelar: 'Cancel',
      ocupado: 'Your panel is working right now. When it finishes, press it again.', noAbre: 'Your panel could not open that conversation.',
      tarea: 'There is a task running in this browser. Stop it or wait for it to finish to change conversation.', noContesta: 'The extension did not answer. Try again.',
      cambiando: 'Changing conversation…', abriendo: 'Opening it in your panel…',
      hoy: 'today', ayer: 'yesterday', meses: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    },
    voz: {
      dictar: 'Dictate: you speak and it is written', dictando: 'Stop dictating', llamar: 'Call Bytgon: you talk and it answers out loud', colgar: 'Hang up',
      silenciar: 'Mute the microphone', reanudar: 'Listen again', callar: 'Tap to make it stop talking', region: 'Companion microphone',
      abierto: 'Microphone open', dictado: 'Dictating', llamada: 'On a call',
      abriendo: 'Opening the microphone…', escucha: 'Listening…', oyendo: 'I hear you…', entendiendo: 'Understanding…', pensando: 'Thinking…', hablando: 'Speaking…', silencio: 'Microphone muted',
      tu: 'You: ', cola: 'Queued for when it finishes: ', pista: 'Speak normally. You can say “stop”, “repeat” or “hang up”.', pistaDictado: 'What you say is written in the box. Check it and send it yourself.',
      paro: 'OK, stopping.', callo: 'OK, I will be quiet.', escrito: 'I have left it written in the chat.',
      colgadoSilencio: 'I hung up: we had been silent for a while.', perdido: 'The microphone was disconnected and I released it.',
      sinVoz: 'This browser has no voice installed: I will answer in writing.', medio: 'While I speak I cannot hear you (the microphone was hearing me). To cut me off, tap here.',
      ruido: 'There is background noise and I cannot make you out: I have muted the microphone. Tap it to continue.',
      permiso: 'The microphone needs permission: a tab has been opened for it. Once you accept, it continues by itself.',
      sinMicro: 'I cannot find any microphone on this device.', noPuede: 'The browser did not let the extension open the microphone.',
      sinMotor: 'There is no speech-to-text engine available in your Bytgon: connect the Bytgon Router (or your own key) in Providers.',
      sinSaldo: 'Speech-to-text has run out of credit: top up the Bytgon Router or use another engine.',
      sttFallo: 'I could not understand the audio (speech-to-text failed). Still listening.', sinPanel: 'I could not reach your Bytgon. Look above: it tells you what is missing.',
      antigua: 'To use voice here, update your Bytgon.', ocupada: 'The microphone is already in use in the chat of another tab.', enOtra: 'The microphone is open in the chat of another tab.',
      motor: 'Speech-to-text: ', motores: { router: 'Bytgon Router (spends your Router balance)', groq: 'Groq (billed to your Groq account)', openai: 'OpenAI (billed to your OpenAI account)', local: 'the local engine of your Bytgon (free, on your machine)' },
      sinAudio: 'The microphone opened, but no sound is coming in. Check it is not muted on your device and try again.',
      tarea: 'I will do it on the page: you will see it in the chat. Say “stop” if you want me to stop.', vozEnLinea: 'the voice you hear is one of the online voices of the browser',
      pTitulo: 'Bytgon wants to use your microphone', pTexto1: 'It is for dictating and for calling Bytgon from any website.',
      pTexto2: 'What you say goes to your Bytgon, not to the page you are visiting, and only while you have it switched on.', pBoton: 'Allow the microphone',
      pListo: 'Done. You can go back to where you were.', pNo: 'Permission was not given. Allow it from the icon in the address bar and press again.', pSin: 'I cannot find any microphone on this device.'
    },
    nueva: 'New conversation', nuevaAria: 'Start a new conversation in your Bytgon',
    causa: {
      'sin-panel': 'I could not reach your Bytgon. Look above: it says what is missing.',
      'sin-sesion': 'Your Bytgon session has expired. Sign in again and ask me again.',
      'sin-saldo': 'The model provider says there is no balance. Nothing was spent on this step.',
      'sin-proveedor': 'No AI provider is chosen in your panel. Choose one and ask me again.',
      'no-permitido': 'Your Bytgon rejected the request.',
      demasiadas: 'The provider asks to slow down. Try again in a moment.',
      servidor: 'Your Bytgon is not responding right now (it may be restarting).',
      red: 'There is no connection to your Bytgon.', tarda: 'The model took too long to answer.', cortado: 'Stopped.',
      vacio: 'The model answered with no text.', otro: 'The model returned an error.',
      ocupada: 'There is already a task running in this browser. Stop it or wait for it to finish.'
    },
    sinMarco: 'On this page the Bytgon chat cannot open inside it. Open it in a separate window.', enVentana: 'Open the chat in a window'
  }
};
export function idiomaValido(x) { return x === 'en' ? 'en' : 'es'; }
/** El idioma de la interfaz de la extensión: el que diga tu Bytgon; si aún no lo ha dicho, el del navegador (es… → español; otro → inglés). */
export function idiomaDe(dicho, navegador) { if (dicho === 'es' || dicho === 'en') return dicho; return /^es\b/i.test(texto(navegador)) ? 'es' : 'en'; }
export function T(idioma) { return TEXTOS[idiomaValido(idioma)]; }
const pon = (frase, datos) => texto(frase).replace(/\{(\w+)\}/g, (_, k) => (datos && datos[k] != null ? texto(datos[k]) : ''));

/**
 * La línea de estado del enlace, lista para pintar. e = { codigo, accion, de ('panel' | 'activa' | 'fija' | ''), titulo, conv, vacia, origen }
 *   → { clase: 'ok' | 'espera' | 'falta', titulo, sub, boton, accion, otro, otroAccion, cambiar, otro2, otro2Accion }
 *     otro = el botón pequeño «Volver a la de mi panel» (cuando has elegido otra) · cambiar = el botón que abre la lista de conversaciones
 *     (enlazado con un Bytgon que la sabe dar) · otro2 = «Abrirla en mi panel» (has elegido una que tu panel no tiene abierta)
 * `titulo` de la conversación y `origen` son DATOS (los de tu Bytgon): quien pinte, como texto.
 */
export function linea(e, idioma) {
  const t = T(idioma); e = e || {};
  const par = t.enlace[e.codigo] || t.enlace['sin-respuesta'];
  const clase = e.codigo === 'enlazado' || e.codigo === 'antiguo' ? 'ok' : (e.codigo === 'abriendo' || e.codigo === 'despertando' || e.codigo === 'mirando' ? 'espera' : 'falta');
  let sub = par[1];
  if (e.codigo === 'enlazado') {
    const ti = corta(texto(e.titulo).replace(/\s+/g, ' ').trim(), TOPES.TITULO);
    if (!e.conv) sub = t.conv.nueva;
    else if (!ti) sub = e.vacia ? t.conv.nueva : pon(t.conv[e.de] || t.conv.panel, { t: t.conv.sinTitulo });
    else sub = pon(t.conv[e.de] || t.conv.panel, { t: ti });
  }
  const fija = e.codigo === 'enlazado' && e.de === 'fija';
  const enPanel = fija && !!e.conv && !!e.panel && !mismaConv(e.conv, e.panel);
  return { clase, titulo: pon(par[0], { o: texto(e.origen).replace(/^https?:\/\//, '') }), sub, boton: e.accion ? (t.boton[e.accion] || '') : '', accion: e.accion || '', otro: fija ? t.boton.seguir : '', otroAccion: fija ? 'seguir' : '',
    cambiar: e.codigo === 'enlazado' ? t.boton.cambiar : '', otro2: enPanel ? t.boton.enPanel : '', otro2Accion: enPanel ? 'enPanel' : '' };
}
/** Por qué no ha podido contestar, dicho para una persona. */
export function causa(codigo, idioma) { const t = T(idioma); return t.causa[codigo] || t.causa.otro; }

export default { PROTOCOLO, TOPES, ESPERAS, MODOS, TEXTOS, limpiaId, mismaConv, filaValida, listaVista, cuando, origenDe, esChat, candidatas, estado, conversacion, idNuevo, enlaceValido, aTexto, ficha, deAqui, cola, une, marca, visibles, paraModelo, porGuardar, aMensaje, ritmo, idiomaValido, idiomaDe, T, linea, causa };

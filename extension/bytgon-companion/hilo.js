/* extension/bytgon-companion/hilo.js — EL CHAT DEL COMPANION, en su marco propio (extensión 2.5)
 * ============================================================================================================
 * Esta página es de la EXTENSIÓN (otro origen): cuando va metida en una web, esa web no puede leer lo que enseña, ni lo que se teclea,
 * ni pulsar por la persona. Por eso aquí —y solo aquí— se pinta lo que es tuyo: con qué conversación estás enlazado y su hilo.
 *
 * No decide nada: PINTA la «vista» que le manda el fondo por su puerto y le cuenta lo que la persona hace.
 *   fondo → marco   { t: 'vista', idioma, enlace, hilo: { conv, fichas, mas }, aire, extras, tarea }   ·   { t: 'acuse', id, ok }
 *                   { t: 'lista', id, ok, error, fuente, preparando, panel, enlazada, filas }   ·   { t: 'elegida', id, ok, error }
 *   marco → fondo   { op: 'hola' | 'enviar' | 'refrescar' | 'enlazar' | 'seguir' | 'nueva' | 'parar' | 'cerrar' | 'ver' }
 *                   { op: 'lista', id }   ·   { op: 'elegir', id, conv, titulo }   ·   { op: 'enPanel', id, conv?, ref?, titulo? }
 * LA VOZ (2.5): el botón del micrófono (dictar: lo dicho se escribe en la caja, para que lo revises y lo envíes tú) y el del teléfono (llamar:
 * hablas y te contesta hablando). Aquí NO se abre el micrófono (este marco va metido en una web): se le pide al fondo, que lo abre en un
 * documento propio de la extensión. Con el micrófono abierto hay SIEMPRE una barra que lo dice, con su botón de colgar.
 *   marco → fondo   { op: 'voz', que: 'dictar' | 'llamar' | 'parar' | 'silenciar' | 'callar' }      fondo → marco   vista.voz · { t: 'dictado', texto | fin }
 * ELEGIR CONVERSACIÓN (2.4): el botón «Cambiar» de la línea del enlace abre la lista de tus conversaciones (ocupa el sitio del hilo). Se
 * pide al abrirla, se pinta solo aquí, y al cerrarla se tira: ni se guarda ni sale de este marco. Elegir una = el Companion habla con
 * ESA (lo dice arriba); una que solo está en el archivo pide permiso para abrirla en tu panel, que es donde se reanuda.
 * Reglas:
 *   · todo lo que llega se pinta COMO TEXTO (nada se interpreta); una imagen solo si es una captura hecha por la propia extensión;
 *   · se escribe en la página solo si cambia (lo mismo dos veces no toca nada);
 *   · se pone al día sola únicamente con el chat a la vista y enlazado (enlace.js → ritmo): cerrada u oculta, no hace nada;
 *   · lo que escribes no se borra de la caja hasta que el fondo dice «recibido» (si falta el enlace, se queda y arriba dice qué hacer).
 * `arranca({ W, chrome })` recibe la ventana y la API de la extensión: así el banco lo ejecuta entero sin navegador.
 * ========================================================================================================== */
import E from './enlace.js';

export function arranca({ W, chrome }) {
  const D = W.document, $ = (id) => D.getElementById(id);
  const sirve = (() => { try { const n = Number(new URLSearchParams(String(W.location.search || '')).get('tab')); return Number.isInteger(n) && n > 0 ? n : 0; } catch { return 0; } })();
  const S = { v: null, idioma: '', puerto: null, reloj: null, ultima: 0, n: 0, espera: null, firma: '', cabecera: '', linea: '', aviso: '', lista: null, alPanel: null, vozF: '' };
  const el = { hilo: $('hilo'), texto: $('texto'), enviar: $('enviar'), parar: $('parar'), nueva: $('nueva'), cerrar: $('cerrar'), sub: $('sub'), enlace: $('enlace'), tit: $('enlaceTit'), subE: $('enlaceSub'), btn: $('enlaceBtn'), otro: $('enlaceOtro'), atajos: $('atajos'), caja: $('caja'),
    cambiar: $('enlaceCambiar'), cambiarTxt: $('enlaceCambiarTxt'), otro2: $('enlaceOtro2'), lista: $('lista'), lTit: $('listaTit'), lCerrar: $('listaCerrar'), buscar: $('listaBuscar'),
    lAviso: $('listaAviso'), lAvisoTxt: $('listaAvisoTxt'), lReintentar: $('listaReintentar'), lNueva: $('listaNueva'), lNuevaTxt: $('listaNuevaTxt'), filas: $('listaFilas'), lCuenta: $('listaCuenta'), lNota: $('listaNota'),
    dictar: $('dictar'), llamar: $('llamar'), voz: $('voz'), vTit: $('vozTit'), vSub: $('vozSub'), vMotor: $('vozMotor'), vCallar: $('vozCallar'), vSil: $('vozSilenciar'), vColgar: $('vozColgar') };
  const t = () => E.T(S.idioma || 'es');
  const ahora = () => Date.now();
  const pon = (nodo, texto) => { if (nodo && nodo.textContent !== texto) nodo.textContent = texto; };
  const attr = (nodo, n, v) => { if (nodo && nodo.getAttribute(n) !== v) nodo.setAttribute(n, v); };
  const sinAttr = (nodo, n) => { if (nodo && nodo.getAttribute(n) != null) nodo.removeAttribute(n); };
  const oculta = (nodo, si) => { if (nodo && !!nodo.hidden !== !!si) nodo.hidden = !!si; };

  /* ── el puerto con el fondo: se abre al cargar y se vuelve a abrir solo si hace falta (Chrome duerme el fondo cuando quiere) ── */
  function conecta() {
    if (S.puerto) return S.puerto;
    const p = chrome.runtime.connect({ name: 'bytgon-hilo' });
    p.onMessage.addListener(llega);
    p.onDisconnect.addListener(() => { try { void chrome.runtime.lastError; } catch {} if (S.puerto === p) S.puerto = null; });
    S.puerto = p;
    p.postMessage({ op: 'hola', sirve });
    return p;
  }
  function di(m) { try { conecta().postMessage(m); return true; } catch { S.puerto = null; try { conecta().postMessage(m); return true; } catch { S.puerto = null; return false; } } }
  /* Chrome duerme el fondo cuando quiere, y entonces este puerto se corta: si el estado del enlace cambia mientras tanto (lo apunta el fondo
     para la mascota —«ok», «espera» o «falta», sin nada tuyo—), este chat se pone al día él solo. Así se entera de que tu Bytgon ha vuelto
     aunque nadie toque nada. No es un sondeo: solo corre cuando ese valor cambia. */
  try { chrome.storage.onChanged.addListener((c, zona) => { if (zona === 'local' && c && c.enlaceEstado && !D.hidden) di({ op: 'refrescar' }); }); } catch { /* sin almacén: se entera al siguiente gesto */ }

  /* ── las frases fijas (cambian solo si cambia el idioma) ── */
  function rotulos() {
    const x = t();
    try { attr(D.documentElement, 'lang', S.idioma || 'es'); } catch {}
    pon($('marca'), x.marca);
    pon(el.parar, x.parar); attr(el.parar, 'aria-label', x.pararAria);
    attr(el.nueva, 'aria-label', x.nuevaAria); attr(el.nueva, 'title', x.nueva);
    attr(el.cerrar, 'aria-label', x.cerrar); attr(el.cerrar, 'title', x.cerrar);
    attr(el.texto, 'aria-label', x.escribe); attr(el.texto, 'placeholder', x.pide);
    pon(el.enviar, x.enviar);
    attr(el.hilo, 'aria-label', x.chat);
    el.atajos.textContent = '';
    x.atajos.forEach((a) => { const b = D.createElement('button'); b.setAttribute('type', 'button'); b.textContent = a[0]; b.addEventListener('click', () => enviar(a[1])); el.atajos.appendChild(b); });
    /* la voz */
    attr(el.dictar, 'aria-label', x.voz.dictar); attr(el.dictar, 'title', x.voz.dictar); attr(el.llamar, 'aria-label', x.voz.llamar); attr(el.llamar, 'title', x.voz.llamar);
    attr(el.voz, 'aria-label', x.voz.region); S.vozF = '';
    /* la lista de conversaciones */
    attr(el.cambiar, 'aria-label', x.lista.abrir); attr(el.cambiar, 'title', x.lista.abrir);
    pon(el.lTit, x.lista.titulo);
    attr(el.lCerrar, 'aria-label', x.lista.cerrar); attr(el.lCerrar, 'title', x.lista.cerrar);
    attr(el.buscar, 'aria-label', x.lista.buscar); attr(el.buscar, 'placeholder', x.lista.buscar);
    pon(el.lNuevaTxt, x.lista.nueva); pon(el.lReintentar, x.lista.reintentar);
    attr(el.filas, 'aria-label', x.lista.titulo);
    if (S.lista) { S.lista.firma = ''; pintaLista(); }
  }

  /* ── pintar ── */
  function burbuja(clase, texto) { const d = D.createElement('div'); d.className = 'm ' + clase; d.setAttribute('translate', 'no'); d.textContent = texto; return d; }
  function pinta() {
    const v = S.v; if (!v) return;
    const idi = E.idiomaValido(v.idioma);
    if (idi !== S.idioma) { S.idioma = idi; rotulos(); S.firma = ''; S.linea = ''; S.cabecera = ''; }
    const x = t(), en = v.enlace || {}, aire = v.aire || null, tarea = v.tarea || null, pensando = !!(aire && aire.estado === 'pensando');

    /* la línea del enlace: SIEMPRE a la vista */
    const L = E.linea(en, S.idioma), fl = JSON.stringify(L);
    if (fl !== S.linea) {
      S.linea = fl;
      if (el.enlace.className !== L.clase) el.enlace.className = L.clase;
      pon(el.tit, L.titulo); pon(el.subE, L.sub);
      pon(el.btn, L.boton); oculta(el.btn, !L.boton);
      pon(el.otro, L.otro); oculta(el.otro, !L.otro);
      pon(el.cambiarTxt, L.cambiar); oculta(el.cambiar, !L.cambiar);              /* «Cambiar»: abre la lista de tus conversaciones */
      pon(el.otro2, L.otro2); oculta(el.otro2, !L.otro2);                         /* «Abrirla en mi panel»: has elegido una que tu panel no tiene abierta */
    }
    if (S.lista && en.codigo !== 'enlazado') cierraLista(false);                  /* sin enlace no hay lista: arriba dice qué falta */
    /* con la lista abierta, sus sellos siguen a lo que pasa: con cuál hablas y cuál tiene abierta tu panel AHORA */
    if (S.lista && S.lista.estado === 'lista') { const con = (v.hilo && v.hilo.conv) || '', pan = en.panel || ''; if (con !== S.lista.enlazada || pan !== S.lista.panel) { S.lista.enlazada = con; S.lista.panel = pan; pintaLista(); } }
    pintaVoz(v.voz || null, en.codigo === 'enlazado');
    /* la cabecera: qué está haciendo, y «Parar» si hay algo que parar */
    const sub = tarea ? x.trabajando + (tarea.ronda ? ' · ' + tarea.ronda + '/' + tarea.rondas : '') : (pensando ? x.pensando : '');
    const fc = sub + '|' + (tarea || pensando ? 1 : 0);
    if (fc !== S.cabecera) { S.cabecera = fc; pon(el.sub, sub); oculta(el.parar, !(tarea || pensando)); }
    if (!!el.enviar.disabled !== pensando) el.enviar.disabled = pensando;

    /* el hilo: lo de tu conversación + lo que es solo de esta pestaña (una captura, un aviso), por orden; al final, lo que está en el aire */
    const fichas = (v.hilo && v.hilo.fichas) || [], extras = v.extras || [];
    const filas = fichas.map((f) => ({ k: 'f', ts: f.ts || 0, f })).concat(extras.map((e) => ({ k: 'e', ts: e.ts || 0, e }))).sort((a, b) => a.ts - b.ts);
    const firma = S.idioma + '|' + (v.hilo ? v.hilo.conv : '') + '|' + (en.cargando ? 'c' : '') + '|' + (v.hilo && v.hilo.mas ? 'm' : '') + '|' + (en.ok ? 1 : 0) + '|' +
      filas.map((r) => r.k === 'f' ? r.f.mid + ':' + (r.f.g || '') + ':' + r.f.c.length : 'e' + r.ts + ':' + String(r.e.texto || r.e.tipo).length).join(',') + '|' + (aire ? aire.estado + ':' + (aire.texto || '') : '') + '|' + (S.aviso || '');
    if (firma === S.firma) return;
    const abajo = !S.firma || ((el.hilo.scrollHeight || 0) - (el.hilo.scrollTop || 0) - (el.hilo.clientHeight || 0) < 80);
    const eraOtra = S.firma.split('|')[1] !== (v.hilo ? v.hilo.conv : '');
    S.firma = firma;
    el.hilo.textContent = '';
    if (v.hilo && v.hilo.mas && en.ok) { const b = D.createElement('button'); b.setAttribute('type', 'button'); b.className = 'ver'; b.textContent = x.verEnPanel; b.addEventListener('click', () => di({ op: 'ver' })); el.hilo.appendChild(b); }
    if (!filas.length) el.hilo.appendChild(burbuja(en.cargando ? 's' : 'a', en.cargando ? x.cargando : (en.ok && en.conv && !en.vacia ? x.vacia : x.saludo)));
    for (const r of filas) {
      if (r.k === 'f') {
        el.hilo.appendChild(burbuja(r.f.r === 'u' ? 'u' : (r.f.r === 'a' ? 'a' : 's'), r.f.c));
        if (r.f.g) { const g = D.createElement('div'); g.className = 'g ' + (r.f.g === 'no' ? 'no' : 'pend'); g.textContent = r.f.g === 'no' ? x.sinGuardar : x.guardando; el.hilo.appendChild(g); }
      } else if (r.e.tipo === 'captura' && /^data:image\/(png|jpeg|webp);base64,/.test(String(r.e.dataUrl || ''))) {
        const b = burbuja('t', x.captura); const img = D.createElement('img'); img.setAttribute('alt', x.captura); img.src = r.e.dataUrl; b.appendChild(img); el.hilo.appendChild(b);
      } else if (r.e.tipo === 'nota') el.hilo.appendChild(burbuja(r.e.clase === 's' ? 's' : 't', String(r.e.texto || '')));
    }
    if (pensando) el.hilo.appendChild(burbuja('p', '…'));
    else if (aire && aire.estado === 'error') el.hilo.appendChild(burbuja('e', String(aire.texto || x.causa.otro)));
    if (S.aviso) el.hilo.appendChild(burbuja('e', S.aviso));
    if (abajo || eraOtra) { try { el.hilo.scrollTop = el.hilo.scrollHeight || 0; } catch {} }
  }

  /* ══════════════ la voz: dictado y llamada ══════════════ */
  /** La barra del micrófono. Con el micrófono abierto está SIEMPRE a la vista: dice qué hace y lleva el botón de colgar. */
  function pintaVoz(vz, enlazado) {
    const x = t().voz, modo = (vz && vz.modo) || '', nota = (vz && vz.nota) || '';
    const f = JSON.stringify([S.idioma, enlazado, vz]);
    if (f === S.vozF) return;
    S.vozF = f;
    oculta(el.dictar, !enlazado); oculta(el.llamar, !enlazado);
    attr(el.dictar, 'aria-pressed', modo === 'dictado' ? 'true' : 'false'); attr(el.llamar, 'aria-pressed', modo === 'llamada' ? 'true' : 'false');
    attr(el.dictar, 'aria-label', modo === 'dictado' ? x.dictando : x.dictar); attr(el.llamar, 'aria-label', modo === 'llamada' ? x.colgar : x.llamar);
    oculta(el.voz, !modo && !nota);
    const clase = (modo ? '' : 'nota') + (vz && vz.mal ? ' mal' : ''); if (el.voz.className !== clase.trim()) el.voz.className = clase.trim();
    if (!modo) { pon(el.vTit, nota); pon(el.vSub, vz && vz.enOtra ? x.enOtra : ''); pon(el.vMotor, ''); oculta(el.vSil, true); oculta(el.vColgar, true); sinAttr(el.vCallar, 'title'); return; }
    pon(el.vTit, x.abierto + ' · ' + (modo === 'dictado' ? x.dictado : x.llamada));
    const estado = x[vz.estado] || '', pista = vz.estado === 'escucha' ? (modo === 'dictado' ? x.pistaDictado : (vz.medio ? x.medio : x.pista)) : '';
    pon(el.vSub, nota || (vz.tu ? x.tu + vz.tu : '') || [estado, pista].filter(Boolean).join(' '));
    pon(el.vMotor, [vz.motor ? x.motor + vz.motor : '', vz.sinVoz && modo === 'llamada' ? x.sinVoz : '', vz.vozEnLinea && modo === 'llamada' && !vz.sinVoz ? x.vozEnLinea : ''].filter(Boolean).join(' · '));
    if (vz.estado === 'hablando') attr(el.vCallar, 'title', x.callar); else sinAttr(el.vCallar, 'title');      /* (su nombre para quien no ve es lo que dice la barra: no se tapa con una etiqueta) */
    oculta(el.vSil, modo !== 'llamada'); attr(el.vSil, 'aria-pressed', vz.silenciado ? 'true' : 'false'); attr(el.vSil, 'aria-label', vz.silenciado ? x.reanudar : x.silenciar); attr(el.vSil, 'title', vz.silenciado ? x.reanudar : x.silenciar);
    oculta(el.vColgar, false); pon(el.vColgar, modo === 'dictado' ? x.dictando : x.colgar);
  }
  /** Lo dictado cae en la caja (detrás de lo que hubiera), para revisarlo: no se envía solo. */
  function llegaDictado(m) {
    if (typeof m.texto !== 'string' || !m.texto) return;
    const antes = String(el.texto.value || '');
    el.texto.value = (antes && !/\s$/.test(antes) ? antes + ' ' : antes) + m.texto.slice(0, 4000);
    borrador(el.texto.value);
  }

  /* ══════════════ elegir conversación ══════════════ */
  const porque = (cod) => { const l = t().lista; return ({ tarea: l.tarea, ocupado: l.ocupado, 'no-abre': l.noAbre, antigua: l.antigua, 'sin-enlace': l.sinEnlace, 'sin-sesion': t().causa['sin-sesion'] })[cod] || l.noContesta; };
  function abreLista() {
    if (S.lista) return;
    S.lista = { estado: 'cargando', error: '', fuente: '', preparando: false, filas: [], panel: '', enlazada: '', q: '', breves: false, confirma: '', aviso: '', pide: 0, reloj: null, otra: null, veces: 0, espera: null, firma: '' };
    el.buscar.value = '';
    oculta(el.lista, false); oculta(el.hilo, true); oculta(el.atajos, true); oculta(el.caja, true);
    attr(el.cambiar, 'aria-expanded', 'true');
    pideLista(); pintaLista();
    try { el.buscar.focus(); } catch {}
  }
  /** Cierra la lista y la TIRA (los títulos no se quedan ni en la memoria de este marco ni en su página). */
  function cierraLista(foco) {
    const L = S.lista; if (!L) return;
    W.clearTimeout(L.reloj); W.clearTimeout(L.otra); if (L.espera) W.clearTimeout(L.espera.reloj);
    S.lista = null;
    el.filas.textContent = ''; el.buscar.value = '';
    oculta(el.lista, true); oculta(el.hilo, false); oculta(el.atajos, false); oculta(el.caja, false);
    attr(el.cambiar, 'aria-expanded', 'false');
    try { el.hilo.scrollTop = el.hilo.scrollHeight || 0; } catch {}             /* el hilo se pintó escondido: al volver, abajo del todo */
    try { if (foco && !el.cambiar.hidden) el.cambiar.focus(); else el.texto.focus(); } catch {}
  }
  function pideLista() {
    const L = S.lista; if (!L) return;
    W.clearTimeout(L.reloj); W.clearTimeout(L.otra); L.otra = null;
    const id = ++S.n; L.pide = id;
    if (!L.filas.length) { L.estado = 'cargando'; L.error = ''; }
    L.reloj = W.setTimeout(() => { if (S.lista === L && L.pide === id) { L.pide = 0; if (!L.filas.length) { L.estado = 'error'; L.error = 'fallo'; } pintaLista(); } }, E.ESPERAS.LISTA_MS + 6000);
    if (!di({ op: 'lista', id })) { W.clearTimeout(L.reloj); L.pide = 0; if (!L.filas.length) { L.estado = 'error'; L.error = 'fallo'; } pintaLista(); }
  }
  function llegaLista(m) {
    const L = S.lista; if (!L || m.id !== L.pide) return;
    W.clearTimeout(L.reloj); L.pide = 0;
    if (!m.ok) { if (!L.filas.length || m.error !== 'fallo') { L.estado = 'error'; L.error = String(m.error || 'fallo'); L.filas = []; } pintaLista(); return; }
    L.estado = 'lista'; L.error = '';
    L.filas = (Array.isArray(m.filas) ? m.filas : []).slice(0, E.TOPES.LISTA).map(E.filaValida).filter(Boolean);
    L.fuente = m.fuente === 'indice' ? 'indice' : 'catalogo'; L.preparando = !!m.preparando; L.panel = String(m.panel || ''); L.enlazada = String(m.enlazada || '');
    /* tu Bytgon aún está montando su catálogo: se vuelve a pedir sola unas pocas veces (con la lista abierta y a la vista) */
    if (L.preparando && L.veces < 6) { L.veces++; L.otra = W.setTimeout(() => { if (S.lista === L && !D.hidden && !L.espera) pideLista(); }, E.ESPERAS.LISTA_REINTENTO_MS); }
    pintaLista();
  }
  function unaFila(f, x, ahoraMs) {
    const b = D.createElement('button'); b.setAttribute('type', 'button'); b.className = 'fila' + (f.enlazada ? ' es' : ''); b.setAttribute('data-nav', '1'); b.setAttribute('data-k', 'f:' + f.conv);
    if (f.enlazada) b.setAttribute('aria-current', 'true');
    const ti = D.createElement('span'); ti.className = 'ft'; ti.textContent = f.ti || x.conv.sinTitulo; b.appendChild(ti);
    if (f.t2) { const s2 = D.createElement('span'); s2.className = 'f2'; s2.textContent = f.t2; b.appendChild(s2); }
    const fm = D.createElement('span'); fm.className = 'fm';
    const sello = (txt, on) => { const s = D.createElement('span'); s.className = 'sello' + (on ? ' on' : ''); s.textContent = txt; fm.appendChild(s); };
    if (f.enlazada) sello(x.lista.enlazada, true);
    if (f.panel) sello(x.lista.panel, false);
    if (f.archivo && !f.enlazada) sello(x.lista.archivo, false);                 /* (de la que ya hablas no hace falta decirlo) */
    const cu = E.cuando(f.up, ahoraMs, S.idioma), nm = f.n === 1 ? x.lista.unMensaje : (f.n > 1 ? x.lista.mensajes.replace('{n}', String(f.n)) : '');
    const fd = D.createElement('span'); fd.className = 'fd'; fd.textContent = [cu, nm].filter(Boolean).join(' · '); if (fd.textContent) fm.appendChild(fd);
    b.appendChild(fm);
    b.addEventListener('click', () => elige(f));
    return b;
  }
  function pintaLista() {
    const L = S.lista; if (!L) return;
    const x = t(), V = E.listaVista({ filas: L.filas, q: L.q, enlazada: L.enlazada, panel: L.panel });
    /* el aviso: qué pasa (trayendo · preparando · no se pudo · no hay · ninguna coincide), o lo que ha fallado al elegir */
    let aviso = '', mal = false, reintentar = false;
    if (L.aviso) { aviso = L.aviso; mal = true; }
    else if (L.espera) aviso = L.espera.op === 'enPanel' ? x.lista.abriendo : x.lista.cambiando;
    else if (L.estado === 'cargando') aviso = x.lista.cargando;
    else if (L.estado === 'error') { aviso = L.error === 'fallo' ? x.lista.fallo : porque(L.error); mal = true; reintentar = L.error === 'fallo' || L.error === 'sin-sesion'; }
    else if (L.preparando && !L.filas.length) aviso = x.lista.preparando;
    else if (!L.filas.length) aviso = x.lista.vacia;
    else if (!V.total) aviso = x.lista.nada;
    const firma = JSON.stringify([S.idioma, aviso, mal, reintentar, L.breves, L.confirma, V.filas.map((f) => [f.conv, f.up, f.n, f.ti, f.t2, f.enlazada, f.panel, f.archivo]), V.breves.map((f) => [f.conv, f.up, f.n, f.ti]), L.fuente, L.preparando]);
    if (firma === L.firma) return;
    L.firma = firma;
    pon(el.lAvisoTxt, aviso); oculta(el.lAviso, !aviso); oculta(el.lReintentar, !reintentar);
    const clase = mal ? 'mal' : ''; if (el.lAviso.className !== clase) el.lAviso.className = clase;
    const foco = (() => { try { const a = D.activeElement; return a && a.getAttribute ? a.getAttribute('data-k') : null; } catch { return null; } })();
    el.filas.textContent = '';
    const ahoraMs = ahora();
    const pon1 = (f) => {
      el.filas.appendChild(unaFila(f, x, ahoraMs));
      if (L.confirma !== f.conv) return;
      /* solo está en el archivo: se dice, y se abre en tu panel SOLO si lo pulsas */
      const c = D.createElement('div'); c.className = 'confirma';
      const p = D.createElement('p'); p.textContent = x.lista.archivoNota; c.appendChild(p);
      const si = D.createElement('button'); si.setAttribute('type', 'button'); si.className = 'principal'; si.setAttribute('data-nav', '1'); si.setAttribute('data-k', 'si:' + f.conv); si.textContent = x.lista.abrirArchivo;
      si.addEventListener('click', () => manda('enPanel', { conv: f.conv, ref: f.ref, titulo: f.ti }));
      const no = D.createElement('button'); no.setAttribute('type', 'button'); no.className = 'suave menor'; no.setAttribute('data-nav', '1'); no.setAttribute('data-k', 'no:' + f.conv); no.textContent = x.lista.cancelar;
      no.addEventListener('click', () => quitaConfirma(true));
      c.appendChild(si); c.appendChild(no); el.filas.appendChild(c);
    };
    V.filas.forEach(pon1);
    if (V.breves.length) {
      const pl = D.createElement('button'); pl.setAttribute('type', 'button'); pl.className = 'pliegue'; pl.setAttribute('data-nav', '1'); pl.setAttribute('data-k', 'breves'); pl.setAttribute('aria-expanded', L.breves ? 'true' : 'false');
      pl.textContent = x.lista.breves.replace('{n}', String(V.breves.length));
      pl.addEventListener('click', () => { L.breves = !L.breves; pintaLista(); });
      el.filas.appendChild(pl);
      if (L.breves) V.breves.forEach(pon1);
    }
    pon(el.lCuenta, L.estado === 'lista' && V.total ? (V.total === 1 ? x.lista.una : x.lista.cuenta.replace('{n}', String(V.total))) : '');
    pon(el.lNota, L.estado === 'lista' && L.fuente === 'indice' ? x.lista.reducida : (L.estado === 'lista' && L.preparando && L.filas.length ? x.lista.preparando : ''));
    if (foco) { const q = navegables().find((n) => n.getAttribute('data-k') === foco); if (q) { try { q.focus(); } catch {} } }
  }
  const navegables = () => [el.lNueva, ...el.filas.querySelectorAll('[data-nav]')];      /* (en un navegador eso es una NodeList: se abre, no se concatena) */
  function quitaConfirma(foco) { const L = S.lista; if (!L || !L.confirma) return; const c = L.confirma; L.confirma = ''; pintaLista(); if (foco) { const q = navegables().find((n) => n.getAttribute('data-k') === 'f:' + c); if (q) { try { q.focus(); } catch {} } } }
  function elige(f) {
    const L = S.lista; if (!L || L.espera) return;
    L.aviso = '';
    if (f.enlazada) return cierraLista(true);                                     /* ya hablas con esa */
    if (f.archivo) {                                                              /* solo en el archivo: se pregunta antes de tocar tu panel */
      L.confirma = L.confirma === f.conv ? '' : f.conv; pintaLista();
      if (L.confirma) { const q = navegables().find((n) => n.getAttribute('data-k') === 'si:' + f.conv); if (q) { try { q.focus(); } catch {} } }
      return;
    }
    L.confirma = '';
    manda('elegir', { conv: f.conv, titulo: f.ti });
  }
  /** Le pide al fondo el cambio y espera su «hecho» (o su «no se puede, por esto»). */
  function manda(op, datos) {
    const L = S.lista; if (!L || L.espera) return;
    const id = ++S.n; L.aviso = '';
    L.espera = { id, op, reloj: W.setTimeout(() => { if (S.lista === L && L.espera && L.espera.id === id) { L.espera = null; L.aviso = t().lista.noContesta; pintaLista(); } }, E.ESPERAS.ABRIR_CONV_MS + 6000) };
    if (!di({ op, id, ...datos })) { W.clearTimeout(L.espera.reloj); L.espera = null; L.aviso = t().lista.noContesta; }
    pintaLista();
  }
  function llegaElegida(m) {
    const L = S.lista;
    if (L && L.espera && L.espera.id === m.id) {
      W.clearTimeout(L.espera.reloj); L.espera = null;
      if (m.ok) { S.aviso = ''; S.ultima = ahora(); cierraLista(false); programa(); return; }
      L.aviso = porque(m.error); L.confirma = ''; pintaLista(); return;
    }
    if (S.alPanel && S.alPanel.id === m.id) {                                     /* el botón «Abrirla en mi panel» de la línea del enlace */
      W.clearTimeout(S.alPanel.reloj); S.alPanel = null;
      S.aviso = m.ok ? '' : porque(m.error); S.firma = ''; pinta();
    }
  }
  function abreEnPanel() {
    if (S.alPanel) return;
    const id = ++S.n; S.aviso = '';
    S.alPanel = { id, reloj: W.setTimeout(() => { if (S.alPanel && S.alPanel.id === id) { S.alPanel = null; S.aviso = t().lista.noContesta; S.firma = ''; pinta(); } }, E.ESPERAS.ABRIR_CONV_MS + 6000) };
    if (!di({ op: 'enPanel', id })) { W.clearTimeout(S.alPanel.reloj); S.alPanel = null; S.aviso = t().lista.noContesta; S.firma = ''; pinta(); }
  }
  /** Las flechas recorren la lista (del buscador a las filas y vuelta); Intro en el buscador elige la primera que coincide. */
  function teclaLista(e) {
    const L = S.lista; if (!L) return;
    const tg = e.target, enBusca = tg === el.buscar, ns = navegables(), i = ns.indexOf(tg);
    const va = (n) => { if (n) { e.preventDefault(); try { n.focus(); if (n.scrollIntoView) n.scrollIntoView({ block: 'nearest' }); } catch {} } };
    if (e.key === 'ArrowDown') return va(enBusca ? ns[0] : (i >= 0 ? ns[Math.min(ns.length - 1, i + 1)] : ns[0]));
    if (e.key === 'ArrowUp') return va(i > 0 ? ns[i - 1] : (i === 0 ? el.buscar : null));
    if (!enBusca && e.key === 'Home') return va(ns[0]);
    if (!enBusca && e.key === 'End') return va(ns[ns.length - 1]);
    if (enBusca && e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (!L.q.trim()) return;
      const V = E.listaVista({ filas: L.filas, q: L.q, enlazada: L.enlazada, panel: L.panel });
      if (V.filas[0]) elige(V.filas[0]);
    }
  }

  /* ── ponerse al día: solo abierto, a la vista y enlazado ── */
  function programa() {
    W.clearTimeout(S.reloj); S.reloj = null;
    const ms = E.ritmo({ abierto: true, visible: !D.hidden, enlazado: !!(S.v && S.v.enlace && S.v.enlace.ok), ultima: S.ultima, ahora: ahora() });
    if (!ms) return;
    S.reloj = W.setTimeout(() => { S.reloj = null; di({ op: 'refrescar' }); programa(); }, ms);
  }
  function llega(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'acuse') {
      const e = S.espera; if (!e || e.id !== m.id) return;
      W.clearTimeout(e.reloj); S.espera = null;
      if (m.ok && el.texto.value === e.texto) { el.texto.value = ''; borrador(''); }       /* recibido: ahora sí se vacía la caja */
      return;
    }
    if (m.t === 'dictado') return llegaDictado(m);
    if (m.t === 'lista') return llegaLista(m);
    if (m.t === 'elegida') return llegaElegida(m);
    if (m.t !== 'vista') return;
    const antes = S.v && S.v.hilo ? S.v.hilo.fichas.length + ':' + S.v.hilo.conv : '';
    S.v = m;
    if (antes !== ((m.hilo ? m.hilo.fichas.length + ':' + m.hilo.conv : ''))) S.ultima = ahora();     /* ha habido movimiento: se mira más a menudo un rato */
    pinta(); programa();
  }

  /* ── lo que hace la persona ── */
  function borrador(v) { try { if (v == null) return W.sessionStorage.getItem('bytgon-borrador') || ''; if (v) W.sessionStorage.setItem('bytgon-borrador', v); else W.sessionStorage.removeItem('bytgon-borrador'); } catch {} return ''; }
  function enviar(texto) {
    const valor = String(texto == null ? el.texto.value : texto).trim();
    if (!valor || (S.v && S.v.aire && S.v.aire.estado === 'pensando')) return;
    const id = ++S.n; S.aviso = ''; S.ultima = ahora();
    if (S.espera) W.clearTimeout(S.espera.reloj);
    /* si el fondo no dice «recibido» (Chrome lo reinició justo ahora), se dice: lo escrito sigue en la caja */
    S.espera = { id, texto: texto == null ? el.texto.value : '', reloj: W.setTimeout(() => { if (S.espera && S.espera.id === id) { S.espera = null; S.aviso = t().reinicio; S.firma = ''; pinta(); } }, 20000) };
    if (!di({ op: 'enviar', texto: valor, id })) { W.clearTimeout(S.espera.reloj); S.espera = null; S.aviso = t().reinicio; S.firma = ''; pinta(); }
    programa();
  }
  function cerrar() { if (sirve) { try { W.close(); } catch {} return; } di({ op: 'cerrar' }); }

  el.enviar.addEventListener('click', () => enviar());
  el.texto.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); enviar(); } });
  el.texto.addEventListener('input', () => borrador(el.texto.value));
  el.parar.addEventListener('click', () => { pon(el.sub, t().parando); di({ op: 'parar' }); });
  el.nueva.addEventListener('click', () => { S.aviso = ''; cierraLista(false); di({ op: 'nueva' }); });
  el.cerrar.addEventListener('click', cerrar);
  el.btn.addEventListener('click', () => di({ op: 'enlazar' }));
  el.otro.addEventListener('click', () => { S.aviso = ''; cierraLista(false); di({ op: 'seguir' }); });
  el.otro2.addEventListener('click', () => { cierraLista(false); abreEnPanel(); });      /* (con la lista cerrada: lo que pase se dice en el hilo) */
  el.cambiar.addEventListener('click', () => { if (S.lista) cierraLista(true); else abreLista(); });
  /* la voz: todo se le pide al fondo (aquí no se toca el micrófono) */
  el.dictar.addEventListener('click', () => { cierraLista(false); di({ op: 'voz', que: 'dictar' }); });
  el.llamar.addEventListener('click', () => { cierraLista(false); di({ op: 'voz', que: 'llamar' }); });
  el.vColgar.addEventListener('click', () => di({ op: 'voz', que: 'parar' }));
  el.vSil.addEventListener('click', () => di({ op: 'voz', que: 'silenciar' }));
  el.vCallar.addEventListener('click', () => { const vz = S.v && S.v.voz; if (vz && vz.modo === 'llamada' && vz.estado === 'hablando') di({ op: 'voz', que: 'callar' }); else if (vz && !vz.modo && vz.nota) di({ op: 'voz', que: 'parar' }); });
  el.lCerrar.addEventListener('click', () => cierraLista(true));
  el.lNueva.addEventListener('click', () => { S.aviso = ''; cierraLista(false); di({ op: 'nueva' }); });
  el.lReintentar.addEventListener('click', () => { const L = S.lista; if (!L) return; L.filas = []; L.veces = 0; pideLista(); pintaLista(); });
  el.buscar.addEventListener('input', () => { const L = S.lista; if (!L) return; L.q = String(el.buscar.value || ''); L.confirma = ''; pintaLista(); });
  el.lista.addEventListener('keydown', teclaLista);
  /* Escape: con la lista abierta cierra la lista (o la pregunta que tenga abierta); sin ella, el chat */
  D.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; e.preventDefault(); if (S.lista) { if (S.lista.confirma) quitaConfirma(true); else cierraLista(true); } else cerrar(); });
  D.addEventListener('visibilitychange', () => { if (!D.hidden) di({ op: 'refrescar' }); programa(); });

  S.idioma = E.idiomaDe('', (W.navigator && W.navigator.language) || '');
  rotulos();
  try { const b = borrador(); if (b) el.texto.value = b; } catch {}
  conecta();
  try { el.texto.focus(); } catch {}
  return { estado: () => S, pinta, enviar, di, abreLista, cierraLista };
}

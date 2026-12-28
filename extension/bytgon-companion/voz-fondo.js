/* extension/bytgon-companion/voz-fondo.js — LA VOZ DEL COMPANION, vista desde el fondo (extensión 2.5 · v286)
 * ============================================================================================================
 * Encargo del 23-dic-2026: «…y también puedas enviar audio a texto y llamada como tenemos en Bytgon».
 *
 *   DICTADO  hablas y lo dicho se escribe en la caja del chat, para que lo revises y lo envíes tú.
 *   LLAMADA  hablas, se entiende por frases, se envía a la conversación enlazada y lo que Bytgon contesta se dice en voz alta por frases.
 *            «para» = para de verdad lo que esté haciendo (lo mismo que el botón «Parar») y lo dice · «cállate / espera» = solo calla ·
 *            «repite» · «cuelga». Lo dicho mientras piensa va a la cola. Cuelga sola tras cinco minutos de silencio.
 *
 * DÓNDE SE GRABA: en un documento fuera de pantalla de la propia extensión (voz-captura.html), nunca en el marco metido en la web ni en
 * la página visitada. El permiso del micrófono se da UNA vez, a la extensión, en una pestaña suya (permiso.html). El audio va del
 * documento fuera de pantalla a este fondo y de aquí a la pestaña del chat de tu Bytgon, que lo manda a su servidor con tu sesión
 * (/api/transcribe): la extensión sigue sin llaves y la página que visitas no lo oye ni sabe que el micrófono está abierto.
 * QUIÉN HABLA: el navegador (chrome.tts), gratis. Aquí no hay voz de pago.
 *
 * Este módulo no toca nada por su cuenta: recibe `chrome` y lo que necesita del fondo (deps), y por eso su banco lo ejecuta entero en Node.
 *   deps = { E (enlace.js), C (voz-nucleo.js: el núcleo de la llamada de la casa), op(tabId, nombre, datos, ms), portador(), esNuevo(p),
 *            preguntar(tabId, texto) → { reply } | null, parar(porque), aire(tabId), idioma(), publicar(), alMarco(tabId, mensaje), ahora() }
 * ========================================================================================================== */
export const GRACIA_MS = 450;            /* tras el silencio que cierra una frase, cuánto se espera por si sigues hablando */
export const SILENCIO_MS = 5 * 60000;    /* una llamada en la que nadie dice nada este tiempo cuelga sola */
export const DICTADO_SILENCIO_MS = 25000; /* un dictado sin voz este tiempo se termina solo (no se deja el micrófono abierto) */
export const DICTADO_MAX_MS = 5 * 60000;
export const PERMISO_MS = 3 * 60000;     /* cuánto vale «estaba esperando el permiso» */
export const ABRIR_MS = 20000;           /* cuánto se espera a que el documento abra el micrófono antes de darlo por imposible */
export const SIN_PULSO_MS = 6000;        /* si el documento del micrófono deja de dar señales este tiempo, se da por perdido y se dice */
const CAPTURA = 'voz-captura.html', PERMISO = 'permiso.html';

export function creaVoz({ chrome, deps }) {
  const { E, C } = deps, ahora = () => deps.ahora();
  const VACIO = () => ({ modo: '', tabId: null, estado: '', oyendo: false, silenciado: false, motor: '', desde: 0, voz: 0, cerrando: false, cola: [], ocupada: false,
    /* la llamada */ utt: null, espera: [], dicho: [], porDecir: [], apartado: null, hablando: false, actual: '', pensando: false, acto: 0, ruidos: 0, falsas: 0, medio: false, ultima: '', sinVoz: false, vozNombre: '', vozEnLinea: false, tu: '', serie: 0, latido: 0 });
  let S = VACIO(), nota = null, pendiente = null, vigia = null;       /* nota = { tabId, texto, mal, at } · pendiente = { modo, tabId, at } (esperando el permiso) */
  const T = async () => E.T(await deps.idioma()).voz;
  const url = (p) => { try { return chrome.runtime.getURL(p); } catch { return p; } };
  const avisa = (tabId, texto, mal) => { nota = texto ? { tabId, texto, mal: !!mal, at: ahora() } : null; deps.publicar(); };

  /* ── el documento fuera de pantalla: UNO, y solo mientras hay micrófono ── */
  async function hayDoc() { try { if (typeof chrome.offscreen.hasDocument === 'function') return !!(await chrome.offscreen.hasDocument()); const cs = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }); return cs.length > 0; } catch { return false; } }
  async function abreDoc() { if (await hayDoc()) return; await chrome.offscreen.createDocument({ url: CAPTURA, reasons: ['USER_MEDIA'], justification: 'El micrófono para dictar y para la llamada con Bytgon: se graba aquí, fuera de la página que visitas.' }); }
  async function cierraDoc() { try { if (await hayDoc()) await chrome.offscreen.closeDocument(); } catch { /* ya no está */ } }
  /* (`ms`: cuánto se le espera; pasado ese tiempo se da por «tarda», que no es lo mismo que «aún no está» = null) */
  const alDoc = (m, ms) => new Promise((ok) => { let dado = false; const fin = (r) => { if (!dado) { dado = true; ok(r); } }; if (ms) setTimeout(() => fin({ ok: false, error: 'tarda' }), ms); try { chrome.runtime.sendMessage({ para: 'voz-captura', ...m }, (r) => { void chrome.runtime.lastError; fin(r || null); }); } catch { fin(null); } });
  async function pideAlDoc(m, ms) { for (let i = 0; i < 10; i++) { const r = await alDoc(m, ms); if (r) return r; await new Promise((ok) => setTimeout(ok, 150)); } return null; }

  /* ── empezar y terminar ── */
  async function empieza(modo, tabId, trasPermiso) {
    const t = await T();
    if (S.modo) return;
    S = { ...VACIO(), modo, tabId, estado: 'abriendo', desde: ahora(), acto: ahora(), voz: ahora() }; nota = null; deps.publicar();
    const falla = async (texto, mal = true) => { await suelta(); avisa(tabId, texto, mal); };
    let p = null; try { p = await deps.portador(); } catch { p = null; }
    if (!p || !deps.esNuevo(p)) return falla(t.sinPanel);
    let m = null; try { m = await deps.op(p.tabId, 'voz-motores', {}, 9000); } catch { m = null; }
    if (!m) return falla(t.sinPanel);                                        /* si tu Bytgon no contesta, tampoco iba a entender el audio: no se abre el micrófono */
    if (m.ok === false && m.error === 'no-se') return falla(t.antigua);
    if (m.ok === false && m.error === 'sin-sesion') return falla(E.T(await deps.idioma()).causa['sin-sesion']);
    if (m.ok && Array.isArray(m.motores)) {
      if (!m.motores.length) return falla(t.sinMotor);                       /* sin motor de voz a texto no se abre el micrófono */
      const e = m.motores[0] || {};                                           /* el primero disponible es el que usa tu Bytgon; quién lo paga, dicho en tu idioma */
      S.motor = (t.motores && t.motores[String(e.id || '')]) || (String(e.label || e.id || '').slice(0, 40) + (e.pays ? ' (' + String(e.pays).slice(0, 40) + ')' : ''));
    }
    if (S.modo !== modo || S.tabId !== tabId) return;                        /* se ha parado mientras se preguntaba */
    try { await abreDoc(); } catch { return falla(t.noPuede); }
    const r = await pideAlDoc({ cmd: 'abrir', modo, directo: !!trasPermiso }, ABRIR_MS);
    if (S.modo !== modo || S.tabId !== tabId) { await cierraDoc(); return; }
    if (!r || !r.ok) {
      await suelta();
      if (r && r.error === 'sin-permiso' && trasPermiso) return avisa(tabId, t.noPuede, true);      /* se acaba de dar y sigue sin poder: no se abre otra pestaña (sería un bucle) */
      if (r && r.error === 'sin-permiso') {                                   /* el permiso se da en una pestaña de la extensión, una vez */
        pendiente = { modo, tabId, at: ahora() };
        try { await chrome.tabs.create({ url: url(PERMISO), active: true }); } catch { /* sin pestañas: queda dicho */ }
        return avisa(tabId, t.permiso, false);
      }
      return avisa(tabId, r && r.error === 'sin-micro' ? t.sinMicro : (r && r.error === 'sin-audio' ? t.sinAudio : t.noPuede), true);
    }
    S.estado = 'escucha'; S.latido = ahora(); vigila();
    if (modo === 'llamada') eligeVoz();
    deps.publicar();
  }
  /** Con qué voz se habla: una del propio aparato para tu idioma si la hay; si no, la que el navegador elija (y, si es una voz en línea, se dice). */
  function eligeVoz() {
    const yo = S;
    try {
      chrome.tts.getVoices((vs) => {
        void chrome.runtime.lastError; if (S !== yo) return;
        const todas = Array.isArray(vs) ? vs : [];
        if (!todas.length) { S.sinVoz = true; return deps.publicar(); }
        deps.idioma().then((idi) => {
          if (S !== yo) return;
          const mias = todas.filter((v) => String((v && v.lang) || '').toLowerCase().indexOf(idi === 'en' ? 'en' : 'es') === 0), propia = mias.find((v) => !v.remote);
          S.vozNombre = propia ? String(propia.voiceName || '') : ''; S.vozEnLinea = !propia && mias.length > 0;
          if (S.vozEnLinea) deps.publicar();
        });
      });
    } catch { S.sinVoz = true; }
  }
  /** Mientras el micrófono está abierto, se vigila que su documento siga dando señales (un reloj local, sin red): si calla, se suelta y se dice. */
  function vigila() {
    clearTimeout(vigia);
    vigia = setTimeout(() => {
      if (!S.modo || S.estado === 'abriendo') return;
      if (ahora() - S.latido > SIN_PULSO_MS && !S.cerrando) { T().then((t) => termina(t.perdido, true)).catch(() => {}); return; }
      vigila();
    }, 2000);
  }
  /** suelta el micrófono YA (y la voz): sin esperar a nada */
  async function suelta() { const era = S; S = VACIO(); clearTimeout(vigia); vigia = null; try { if (era.modo === 'llamada') chrome.tts.stop(); } catch { /* sin voz */ } await alDoc({ cmd: 'cerrar' }); await cierraDoc(); deps.publicar(); }
  /** termina: el dictado espera a que se entienda lo último que dijiste; la llamada cuelga en el acto */
  async function termina(texto, mal) {
    if (!S.modo) return;
    const tabId = S.tabId;
    if (S.modo === 'dictado' && !S.cerrando) {
      S.cerrando = true; S.estado = 'entendiendo'; deps.publicar();
      await alDoc({ cmd: 'cerrar' });                                         /* el documento entrega antes la frase que estuviera a medias */
      await new Promise((ok) => setTimeout(ok, 120));
      while (S.modo === 'dictado' && (S.cola.length || S.ocupada)) await new Promise((ok) => setTimeout(ok, 80));
      deps.alMarco(tabId, { t: 'dictado', fin: true });
    }
    await suelta();
    if (texto) avisa(tabId, texto, mal);
  }

  /* ── entender: una frase cada vez, por la pestaña del chat de tu Bytgon ── */
  async function entiende(wav, info) {
    S.cola.push({ wav, info }); if (S.ocupada) return; S.ocupada = true;
    const t = await T(), yo = S;
    while (S === yo && S.cola.length) {
      const job = S.cola.shift();
      if (S.modo === 'llamada' && !S.hablando && !S.pensando) { S.estado = 'entendiendo'; deps.publicar(); }
      let r = null;
      try { const p = await deps.portador(); r = p && deps.esNuevo(p) ? await deps.op(p.tabId, 'transcribir', { audio: job.wav, lang: await deps.idioma() }, 60000) : { ok: false, error: 'sin-panel' }; } catch { r = { ok: false, error: 'sin-panel' }; }
      if (S !== yo) return;
      if (r && r.ok) { if (S.modo === 'dictado') dictado(String(r.texto || '')); else oido(String(r.texto || ''), job.info); continue; }
      const cod = (r && r.error) || 'fallo';
      if (cod === 'sin-motor' || cod === 'sin-saldo' || cod === 'sin-sesion' || cod === 'sin-panel' || cod === 'no-se') {        /* así no se puede seguir: se suelta el micrófono y se dice por qué */
        const texto = cod === 'sin-motor' ? t.sinMotor : (cod === 'sin-saldo' ? t.sinSaldo : (cod === 'no-se' ? t.antigua : (cod === 'sin-sesion' ? E.T(await deps.idioma()).causa['sin-sesion'] : t.sinPanel)));
        const tabId = S.tabId; if (S.modo === 'dictado') deps.alMarco(tabId, { t: 'dictado', fin: true });
        await suelta(); return avisa(tabId, texto, true);
      }
      if (S.modo === 'llamada') falsa(!!(job.info && job.info.overlap));
      nota = { tabId: S.tabId, texto: t.sttFallo, mal: true, at: ahora() }; deps.publicar();                                      /* un fallo suelto: se dice y se sigue escuchando */
    }
    if (S === yo) { S.ocupada = false; asienta(); }
  }
  function dictado(texto) {
    const x = texto.replace(/\s+/g, ' ').trim(); if (!x || C.isHallucination(x)) return;
    S.voz = ahora(); nota = null;
    deps.alMarco(S.tabId, { t: 'dictado', texto: x });
  }

  /* ── la llamada ── */
  const sonando = () => S.hablando;
  function asienta() { if (!S.modo) return; const e = S.silenciado ? 'silencio' : (S.hablando ? 'hablando' : (S.pensando ? 'pensando' : (S.ocupada ? 'entendiendo' : (S.oyendo ? 'oyendo' : 'escucha')))); if (e !== S.estado) { S.estado = e; deps.publicar(); } }
  function calla() { S.serie++; S.porDecir = []; S.apartado = null; S.hablando = false; S.actual = ''; try { chrome.tts.stop(); } catch { /* sin voz */ } alDoc({ cmd: 'hablando', si: false }); }
  /** calla YA, pero aparta lo que faltaba por si lo oído era una falsa alarma (su propia voz, un ruido) */
  function aparta() { const resto = (S.actual ? [S.actual] : []).concat(S.porDecir); S.serie++; S.porDecir = []; S.hablando = false; S.actual = ''; try { chrome.tts.stop(); } catch { /* sin voz */ } S.apartado = (S.apartado || []).concat(resto); }
  function retoma() { const a = S.apartado; S.apartado = null; if (a && a.length) S.porDecir = a.concat(S.porDecir); bombea(); }
  function falsa(encima) { if (!encima) return; S.falsas++; if (S.falsas >= 3 && !S.medio) { S.medio = true; alDoc({ cmd: 'interrumpir', si: false }); } retoma(); }
  function bombea() {
    if (!S.modo || S.hablando) return;
    if (!S.porDecir.length) { alDoc({ cmd: 'hablando', si: false }); return asienta(); }
    const frase = S.porDecir.shift(), serie = ++S.serie, yo = S;
    if (S.sinVoz) { S.porDecir = []; return asienta(); }
    S.hablando = true; S.actual = frase; alDoc({ cmd: 'hablando', si: true }); asienta();
    const fin = (tipo) => { if (S !== yo || S.serie !== serie) return; S.hablando = false; S.actual = ''; S.acto = ahora(); if (tipo === 'error') { S.sinVoz = true; S.porDecir = []; } bombea(); };
    deps.idioma().then((idi) => {
      if (S !== yo || S.serie !== serie) return;
      const o = { lang: idi === 'en' ? 'en-US' : 'es-ES', rate: 1.0, onEvent: (e) => { if (e && (e.type === 'end' || e.type === 'interrupted' || e.type === 'cancelled' || e.type === 'error')) fin(e.type); } };
      if (S.vozNombre) o.voiceName = S.vozNombre;
      try { chrome.tts.speak(frase, o, () => { if (chrome.runtime.lastError) fin('error'); }); }
      catch { fin('error'); }
    });
  }
  function di(texto) { const trozos = new C.SpeechChunker().finish(String(texto || '')); if (!trozos.length) return asienta(); S.dicho.push(...trozos); if (S.dicho.length > 40) S.dicho = S.dicho.slice(-40); S.porDecir.push(...trozos); bombea(); }
  const esEco = (x, encima) => { const u = S.dicho.slice(-4); return C.looksLikeEcho(x, u.concat(u.length > 1 ? [u.join(' ')] : []), { loose: encima }); };
  /** una frase ya entendida: el ruido y el eco se tiran; una orden se atiende aquí; lo demás se suma a lo que estás diciendo */
  async function oido(texto, info) {
    const x = String(texto || '').replace(/\s+/g, ' ').trim(), encima = !!(info && info.overlap), t = await T();
    if (C.isHallucination(x)) { falsa(encima); S.ruidos++; if (S.ruidos >= 6) { S.silenciado = true; S.ruidos = 0; alDoc({ cmd: 'silenciar', si: true }); nota = { tabId: S.tabId, texto: t.ruido, mal: false, at: ahora() }; } return asienta(); }
    if (esEco(x, encima)) { falsa(encima); return asienta(); }
    S.acto = ahora(); S.ruidos = 0; nota = null; if (encima) S.falsas = 0;
    const orden = C.command(x);
    if (orden) { S.utt = null; S.tu = ''; return manda(orden, t); }
    if (!S.utt) S.utt = { partes: [], lista: 0 };
    S.utt.partes.push(x); S.utt.lista = ahora() + GRACIA_MS; S.tu = S.utt.partes.join(' ');
    S.apartado = null;                                                        /* te ha oído de verdad: lo que faltaba por decir ya no viene a cuento */
    deps.publicar();
  }
  async function manda(orden, t) {
    if (orden === 'hangup') return termina('', false);
    if (orden === 'hush') { calla(); nota = { tabId: S.tabId, texto: t.callo, mal: false, at: ahora() }; return asienta(); }
    if (orden === 'repeat') { calla(); if (S.ultima) di(S.ultima); return; }
    calla(); S.espera = [];                                                   /* «para»: lo mismo que el botón Parar, y lo dice */
    try { await deps.parar('de viva voz, en la llamada'); } catch { /* ya */ }
    S.pensando = false; nota = { tabId: S.tabId, texto: t.paro, mal: false, at: ahora() }; di(t.paro);
  }
  const chatOcupado = () => { const a = deps.aire(S.tabId); return !!a && a.estado === 'pensando'; };      /* (una pregunta escrita a mano en ese chat, aún sin contestar) */
  async function pregunta(texto) {
    const yo = S; S.pensando = true; S.tu = ''; asienta();
    let r = null; try { r = await deps.preguntar(S.tabId, texto); } catch { r = null; }
    if (S !== yo) return;
    S.pensando = false; S.acto = ahora();
    const aire = deps.aire(S.tabId), resp = r && r.reply ? String(r.reply) : (aire && aire.estado === 'error' ? String(aire.texto || '') : '');
    if (resp) {
      S.ultima = resp; di(resp);
      const t = await T(); if (S !== yo) return;
      if (C.hasWritten(resp)) di(t.escrito);
      if (r && r.taskId && Array.isArray(r.actions) && r.actions.length) di(t.tarea);      /* ha empezado una tarea en la página (con sus permisos de siempre): lo dice, y cómo pararla */
    } else asienta();
  }
  /** el pulso: cada aviso de nivel del documento (varios por segundo) mira si hay algo que enviar, o si toca colgar */
  async function pulso() {
    if (!S.modo) return;
    const n = ahora();                                                       /* (corre cuatro veces por segundo: las frases se piden solo cuando hacen falta) */
    if (S.modo === 'dictado') { if (!S.cerrando && (n - S.voz > DICTADO_SILENCIO_MS || n - S.desde > DICTADO_MAX_MS)) await termina('', false); return; }
    if (S.utt && !S.oyendo && !S.ocupada && n >= S.utt.lista) {
      const texto = S.utt.partes.join(' '); S.utt = null;
      if (S.pensando || chatOcupado()) { S.espera.push(texto); S.tu = ''; const t = await T(); if (!S.modo) return; nota = { tabId: S.tabId, texto: t.cola + texto, mal: false, at: n }; deps.publicar(); }
      else pregunta(texto);
    }
    if (S.espera.length && !S.pensando && !chatOcupado()) { const junto = S.espera.join(' '); S.espera = []; if (nota && nota.tabId === S.tabId && !nota.mal) nota = null; pregunta(junto); }      /* lo que quedó en cola, cuando le toca */
    if (!S.hablando && !S.pensando && !S.oyendo && !S.ocupada && !S.espera.length && n - S.acto > SILENCIO_MS) await termina((await T()).colgadoSilencio, false);
  }

  return {
    /** lo que pide el marco del chat: { que: 'dictar' | 'llamar' | 'parar' | 'silenciar' | 'callar' } */
    async orden(tabId, m) {
      const que = String((m && m.que) || ''), t = await T();
      if (que === 'parar') { if (S.modo && S.tabId === tabId) await termina('', false); else if (nota && nota.tabId === tabId) avisa(tabId, ''); return; }
      if (que === 'dictar' || que === 'llamar') {
        const modo = que === 'dictar' ? 'dictado' : 'llamada';
        if (S.modo) {
          if (S.tabId !== tabId) return avisa(tabId, t.ocupada, true);
          if (S.modo === modo && S.estado === 'abriendo') return;             /* un doble clic: se está abriendo; para cancelar está el botón de la barra */
          if (S.modo === modo) return termina('', false);
          await termina('', false);
        }
        return empieza(modo, tabId);
      }
      if (!S.modo || S.tabId !== tabId || S.modo !== 'llamada') return;
      if (que === 'silenciar') { S.silenciado = !S.silenciado; S.ruidos = 0; nota = null; if (!S.silenciado) S.acto = ahora(); await alDoc({ cmd: 'silenciar', si: S.silenciado }); asienta(); return deps.publicar(); }
      if (que === 'callar') { calla(); return asienta(); }
    },
    /** lo que llega del documento fuera de pantalla (voz-ev) y de la pestaña del permiso (voz-permiso). Solo de páginas PROPIAS de la extensión. */
    async llega(msg, sender) {
      const de = String((sender && sender.url) || '');
      if (msg.type === 'voz-permiso') {
        if (de.indexOf(url(PERMISO)) !== 0) return;
        const p = pendiente; pendiente = null;
        if (msg.ok && sender.tab && sender.tab.id != null) setTimeout(() => { try { Promise.resolve(chrome.tabs.remove(sender.tab.id)).catch(() => {}); } catch { /* ya se cerró ella */ } }, 1500);      /* la pestaña se cierra sola; por si acaso */
        if (!msg.ok || !p || ahora() - p.at > PERMISO_MS || S.modo) return;
        try { await chrome.tabs.update(p.tabId, { active: true }); } catch { /* la pestaña ya no está */ }
        return empieza(p.modo, p.tabId, true);
      }
      if (msg.type !== 'voz-ev' || de.indexOf(url(CAPTURA)) !== 0 || !S.modo) return;
      S.latido = ahora();
      if (msg.ev === 'nivel') { const o = !!msg.oyendo; if (o !== S.oyendo) { S.oyendo = o; if (o) { S.voz = ahora(); S.acto = ahora(); } asienta(); } return pulso(); }
      if (msg.ev === 'empieza') { S.oyendo = true; S.voz = ahora(); if (S.modo === 'llamada' && S.hablando) aparta(); return asienta(); }
      if (msg.ev === 'frase') { S.oyendo = false; if (typeof msg.wav === 'string' && msg.wav.length > 100 && msg.wav.length < 6000000) return entiende(msg.wav, { overlap: !!msg.overlap }); return asienta(); }
      if (msg.ev === 'ruido') { S.oyendo = false; if (S.modo === 'llamada' && msg.overlap) falsa(true); return asienta(); }
      if (msg.ev === 'perdido') return termina((await T()).perdido, true);
    },
    /** el chat de esa pestaña se ha cerrado: su micrófono no se queda abierto */
    async sinMarco(tabId) { if (S.modo && S.tabId === tabId) await suelta(); if (pendiente && pendiente.tabId === tabId) pendiente = null; if (nota && nota.tabId === tabId) nota = null; },
    /** al nacer el fondo: si quedó un documento de una vida anterior (Chrome reinició el fondo), se cierra: nunca un micrófono huérfano */
    async arranque() { if (!S.modo) await cierraDoc(); },
    /** lo que el marco de esa pestaña pinta de la voz (null = nada) */
    vista(tabId) {
      const n = nota && nota.tabId === tabId && ahora() - nota.at < 60000 ? { nota: nota.texto, mal: nota.mal } : {};
      if (!S.modo) return n.nota ? { modo: '', ...n } : null;
      if (S.tabId !== tabId) return { modo: '', enOtra: true, ...n };
      return { modo: S.modo, estado: S.estado, motor: S.motor, silenciado: S.silenciado, sinVoz: S.sinVoz, vozEnLinea: S.vozEnLinea, medio: S.medio, tu: S.tu.slice(0, 200), cola: S.espera.length, ...n };
    },
    estado: () => S
  };
}

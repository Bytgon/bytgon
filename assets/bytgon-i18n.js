/* assets/bytgon-i18n.js — v255 · IDIOMAS: la capa de traducción de la interfaz (español → inglés), en el navegador.
 * =====================================================================================================================================
 * El código de Bytgon está escrito en español y así sigue. Esta capa se carga pronto (en <head>) en todas las páginas y decide el idioma:
 *   · en ESPAÑOL no hace nada: no pide diccionarios, no observa la página y no toca el DOM (solo pinta el selector de idioma en los
 *     huecos [data-by-lang] que la página trae, y, si viene de una sesión en inglés, borra su cookie by_ui);
 *   · en INGLÉS pide los diccionarios de la página (assets/i18n/en/_paginas.json → áreas → <área>.json), espera con la página oculta
 *     (como mucho 2,5 s) para que no se vea el español, traduce lo que ya hay y, con un MutationObserver, solo lo nuevo; escribe SOLO
 *     cuando el texto cambia y nunca se despierta con lo que escribe ella misma (takeRecords + marca de salida en cada nodo).
 * Qué traduce: nodos de texto; los atributos placeholder, title, aria-label, aria-description, aria-placeholder, aria-roledescription,
 *   alt, data-tip y label; el value de los botones <input type=button|submit|reset>; el <title>; las <option>; los mensajes de
 *   alert / confirm / prompt.
 * Qué NO: <textarea>, <input> (su valor), [contenteditable], <code>, <pre>, <kbd>, <samp>, <script>, <style>, lienzos, vídeo, marcos;
 *   lo marcado con data-i18n="no", translate="no" o la clase notranslate; y lo que cada área declare en su "_".no (selectores CSS de
 *   lo que es del usuario en esa página: mensajes del chat, nombres de archivo, títulos de conversaciones, la terminal, editores…).
 * Idioma, por orden: ?lang=es|en en la dirección (se recuerda y se quita de la barra) · cookie by_lang · localStorage by_lang · lo que
 *   diga el servidor (/api/i18n: la preferencia del dueño o el idioma de la instalación, BYTGON_LANG; se guarda en el navegador y se
 *   revisa cada 30 min) · el idioma del navegador (es… → español; cualquier otro → inglés). Un navegador AUTOMATIZADO (bancos de
 *   pruebas: navigator.webdriver) sin elección explícita se queda en español y no pregunta al servidor (localStorage by_lang_probe=1
 *   para probar ese camino).
 * Diccionarios (contrato con los traductores; RECETA.md en la carpeta de la v255):
 *   assets/i18n/en/<área>.json  → { "_": { "area": "…", "v": 255, "no": ["selector", …] (opcional: lo del usuario, nunca se traduce),
 *                                          "si": ["selector", …] (opcional: piezas de interfaz DENTRO de una zona «no», sí se traducen) },
 *                                   "t": { "<frase exacta en español, espacios normalizados>": "<inglés>", … },
 *                                   "p": [ ["<expresión regular sobre la frase entera>", "<plantilla>"], … ] }
 *     plantilla: $1 = la captura tal cual · $t1 = traducida si está en el diccionario (si no, tal cual) · $T1 = traducida o el patrón
 *     no vale (los patrones con $T se prueban los últimos). Una captura que es una cantidad con unidad («0,12 $», «12,5 %», «1,5 s») sale
 *     a la inglesa; fuera de una frase traducida, ningún número cambia.
 *   assets/i18n/en/_paginas.json → { "<ruta de la página>": ["comun", "<área>", …], … }
 *   Si una frase no está, se prueba sin su «marco» (emoji o símbolos delante; «:», «…», «.», «!», «?» detrás; ¿…? y ¡…!; todo en
 *   MAYÚSCULAS) y, si tampoco, se queda en español y se apunta en faltan().
 * API: window.BytgonI18n = { lang, src, build, ready, t(frase), num(cantidad), set(idioma), on(fn), faltan(), faltanDetalle(), orig(nodo),
 *   origAttr(el, atributo), selector(caja), mount(raíz), stats(), cobertura(raíz) }
 * ===================================================================================================================================== */
(function () {
  'use strict';
  var W = window, D = document;
  if (W.BytgonI18n) return;                                   // una sola capa por página
  var BUILD = '255.0';
  var VER = '255';
  try { var cs = D.currentScript, mv = cs && /[?&]v=([\w.-]{1,24})/.exec(cs.src || ''); if (mv) VER = mv[1]; } catch (e) { /* sin currentScript */ }
  var BASE = '/assets/i18n/';
  var NAMES = { es: 'Español', en: 'English' };
  var SRV_KEY = 'by_lang_srv', REFRESH_MS = 30 * 60 * 1000, MAX_WAIT = 2500;
  var TEXT_ATTRS = ['placeholder', 'title', 'aria-label', 'aria-description', 'aria-placeholder', 'aria-roledescription', 'alt', 'data-tip', 'data-placeholder', 'label'];
  /* etiquetas cuyo CONTENIDO no se toca (lo escribe o lo pinta el usuario, o es código). 2 = ni siquiera sus atributos; 1 = sus
     atributos de interfaz sí (el placeholder y el aria-label de un <textarea>, el title de un <iframe> o de un <canvas>…) */
  var SKIP_TAGS = { SCRIPT: 2, STYLE: 2, NOSCRIPT: 2, TEMPLATE: 2, TEXTAREA: 1, CODE: 1, PRE: 1, KBD: 1, SAMP: 1, VAR: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, CANVAS: 1, VIDEO: 1, AUDIO: 1, MATH: 1 };
  var LETTER = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/;
  var now = function () { try { return performance.now(); } catch (e) { return Date.now(); } };
  var valid = function (l) { return l === 'es' || l === 'en'; };

  /* ───────────── almacén pequeño: cookie y localStorage (con guarda: modo privado, cookies apagadas…) ───────────── */
  function cookie(n) { try { var m = D.cookie.match(new RegExp('(?:^|;\\s*)' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; } }
  function setCookie(n, v, maxAge) { try { D.cookie = n + '=' + encodeURIComponent(v) + ';path=/;max-age=' + maxAge + ';SameSite=Lax'; } catch (e) { /* sin cookies */ } }
  function lsGet(k) { try { return W.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) W.localStorage.removeItem(k); else W.localStorage.setItem(k, v); } catch (e) { /* sin almacén */ } }
  var probe = lsGet('by_lang_probe') === '1';
  var automated = false; try { automated = navigator.webdriver === true && !probe; } catch (e) { /* navegador antiguo */ }
  function srvCache() { try { var j = JSON.parse(lsGet(SRV_KEY) || 'null'); return j && typeof j === 'object' && typeof j.at === 'number' ? j : null; } catch (e) { return null; } }
  function navLang() { var n = ''; try { n = (navigator.languages && navigator.languages[0]) || navigator.language || ''; } catch (e) { /* nada */ } return /^es(\b|[-_])/i.test(n) ? 'es' : 'en'; }

  /* ───────────── 1 · qué idioma (sin red: lo que ya sabe este navegador) ───────────── */
  function decide() {
    var q = ''; try { q = (new URLSearchParams(location.search).get('lang') || '').toLowerCase(); } catch (e) { /* sin URLSearchParams */ }
    if (valid(q)) return { l: q, src: 'url', explicit: true };
    var c = cookie('by_lang'); if (valid(c)) return { l: c, src: 'cookie', explicit: true };
    var s = lsGet('by_lang'); if (valid(s)) return { l: s, src: 'guardado', explicit: true };
    if (automated) return { l: 'es', src: 'pruebas', explicit: false, ask: false };
    var sv = srvCache();
    var stale = !sv || (Date.now() - sv.at) > REFRESH_MS || (Date.now() - sv.at) < 0;
    if (sv && valid(sv.l)) return { l: sv.l, src: 'servidor', explicit: false, ask: stale, wait: false };
    return { l: navLang(), src: 'navegador', explicit: false, ask: stale, wait: !sv };
  }

  var d = decide();
  var S = { lang: 'es', src: d.src, explicit: d.explicit, origLang: '', writes: 0, nodes: 0, busyMs: 0, loadMs: 0, areas: [], error: '',
            misses: Object.create(null), missN: 0, dictP: null, saved: null, t0: now(), shownAt: 0 };
  try { S.origLang = D.documentElement.getAttribute('lang') || ''; } catch (e) { /* nada */ }
  var DICT = null, CACHE = Object.create(null), cacheN = 0, SKIP_SEL = '', ALLOW_SEL = '', mo = null, NAT = null, LISTEN = [], SELECTS = [];
  var readyRes; var READY = new Promise(function (r) { readyRes = r; });

  if (d.src === 'url') { setCookie('by_lang', d.l, 31536000); lsSet('by_lang', d.l); stripParam(); }

  function stripParam() {
    try { var u = new URL(location.href); if (!u.searchParams.has('lang')) return; u.searchParams.delete('lang');
      var qs = u.searchParams.toString(); history.replaceState(history.state, '', u.pathname + (qs ? '?' + qs : '') + u.hash); } catch (e) { /* sin history */ }
  }

  /* ───────────── 2 · el servidor (preferencia del dueño / idioma de la instalación) ───────────── */
  function askServer() {
    if (S.asking) return S.asking;
    var p = (typeof fetch === 'function' ? fetch('/api/i18n', { credentials: 'same-origin', cache: 'no-store' }) : Promise.reject(new Error('sin fetch')))
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (j) { if (!j || j.ok !== true) return null; var l = valid(j.lang) ? j.lang : ''; lsSet(SRV_KEY, JSON.stringify({ l: l, at: Date.now() })); return l; })
      .catch(function () { return null; });
    S.asking = p; p.then(function () { S.asking = null; });
    return p;
  }
  function onServerAnswer(l) {                                // respuesta tardía: solo manda si nadie eligió en este navegador
    if (l === null || S.explicit || readCookieOrLocal()) return;
    var want = valid(l) ? l : navLang();
    if (want !== S.lang) set(want, { save: false, why: 'servidor' });
  }
  function readCookieOrLocal() { return valid(cookie('by_lang')) || valid(lsGet('by_lang')); }
  function tokenP() {
    try { var ls = W.BYTGON_LOCAL_SESSION; if (ls && ls.token) return Promise.resolve(ls.token); } catch (e) { /* nada */ }
    try { if (typeof W.BytgonI18nToken === 'function') return Promise.resolve(W.BytgonI18nToken()).catch(function () { return ''; }); } catch (e) { /* nada */ }
    try { var fb = W.firebase; if (fb && fb.apps && fb.apps.length && fb.auth) { var u = fb.auth().currentUser; if (u) return u.getIdToken().catch(function () { return ''; }); } } catch (e) { /* nada */ }
    return Promise.resolve('');
  }
  function saveServer(l) {
    return tokenP().then(function (tok) {
      if (!tok || typeof fetch !== 'function') { S.saved = false; return false; }
      return fetch('/api/i18n', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ lang: l }) })
        .then(function (r) { S.saved = !!(r && r.ok); if (S.saved) lsSet(SRV_KEY, JSON.stringify({ l: l, at: Date.now() })); return S.saved; });
    }).catch(function () { S.saved = false; return false; });
  }

  /* ───────────── 3 · diccionarios ───────────── */
  function getJSON(url) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    return fetch(url, { credentials: 'same-origin' }).then(function (r) { return r && r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  function areasFor(map, p) {
    if (!map || typeof map !== 'object') return ['comun'];
    var path = p || '/'; try { path = decodeURIComponent(path); } catch (e) { /* tal cual */ }
    var a = map[path] || map[path.replace(/\/+$/, '') + '.html'] || (path === '/' ? map['/index.html'] : null);
    if (!Array.isArray(a)) return ['comun'];
    var out = ['comun']; for (var i = 0; i < a.length; i++) { var x = String(a[i] || ''); if (/^[a-z0-9][a-z0-9_-]{0,48}$/i.test(x) && out.indexOf(x) < 0) out.push(x); }
    return out;
  }
  function norm(s) { return String(s == null ? '' : s).replace(/[\s ​]+/g, ' ').trim(); }
  function compile(list, into) {
    if (!Array.isArray(list)) return;
    for (var i = 0; i < list.length; i++) {
      var e = list[i]; if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'string') continue;
      var src = e[0]; if (src.charAt(0) !== '^') src = '^(?:' + src + ')'; if (src.charAt(src.length - 1) !== '$' || src.charAt(src.length - 2) === '\\') src = src + '$';
      try { into.push([new RegExp(src), e[1]]); } catch (err) { /* el comprobador de diccionarios lo avisa */ }
    }
  }
  /* los patrones «de reserva» (plantilla con $T: cada trozo TIENE que traducirse, p. ej. «(.+?) · (.+)» → «$T1 · $T2») van al final:
     antes se prueban todos los concretos, de todas las áreas */
  function lastStrict(p) { var a = [], b = []; for (var i = 0; i < p.length; i++) (/\$T\d/.test(p[i][1]) ? b : a).push(p[i]); return a.concat(b); }
  function merge(dicts) {
    var t = Object.create(null), p = [], no = [], si = [], q = Object.create(null), qp = [];
    var isQ = function (x) { return !!(x && x._ && x._.area === 'pedidos'); };   // «pedidos»: lo que la interfaz manda al chat en nombre del usuario
    for (var i = 0; i < dicts.length; i++) {
      var dct = dicts[i]; if (!dct || typeof dct !== 'object') continue;
      var tt = dct.t || {}, into = isQ(dct) ? q : t;
      for (var k in tt) { if (Object.prototype.hasOwnProperty.call(tt, k) && typeof tt[k] === 'string' && tt[k]) into[norm(k)] = tt[k]; }   // frases: la última área gana
      var meta = dct._ || {}; if (Array.isArray(meta.no)) for (var j = 0; j < meta.no.length; j++) { var sel = String(meta.no[j] || '').trim(); if (sel && okSel(sel) && no.indexOf(sel) < 0) no.push(sel); }
      if (Array.isArray(meta.si)) for (var k2 = 0; k2 < meta.si.length; k2++) { var s2 = String(meta.si[k2] || '').trim(); if (s2 && okSel(s2) && si.indexOf(s2) < 0) si.push(s2); }
    }
    for (var j = dicts.length - 1; j >= 0; j--) { var dj = dicts[j]; if (dj && typeof dj === 'object') compile(dj.p, isQ(dj) ? qp : p); }   // patrones: lo más concreto primero (el área de la página, luego servidor, luego comun)
    var o = Object.create(null); for (var k3 in t) o[norm(t[k3])] = 1;   // lo que ya es una traducción (el código releyó la pantalla en inglés)
    return { t: t, p: lastStrict(p), no: no, si: si, o: o, q: q, qp: qp };
  }
  function okSel(sel) { try { D.createDocumentFragment().querySelector(sel); return true; } catch (e) { return false; } }
  function loadDicts() {
    if (S.dictP) return S.dictP;
    var t0 = now();
    S.dictP = Promise.all([getJSON(BASE + 'en/_paginas.json?v=' + VER), getJSON(BASE + 'en/comun.json?v=' + VER)]).then(function (r) {
      var areas = areasFor(r[0], location.pathname), extra = areas.slice(1);
      return Promise.all(extra.map(function (a) { return getJSON(BASE + 'en/' + a + '.json?v=' + VER); })).then(function (list) {
        var all = [r[1]].concat(list), got = 0; for (var i = 0; i < all.length; i++) if (all[i]) got++;
        if (!got) { S.error = 'sin diccionarios'; return null; }
        DICT = merge(all); SKIP_SEL = DICT.no.join(','); ALLOW_SEL = DICT.si.join(','); S.areas = areas; S.loadMs = Math.round(now() - t0); CACHE = Object.create(null); cacheN = 0;
        return DICT;
      });
    }).catch(function (e) { S.error = String(e && e.message || e); return null; });
    return S.dictP;
  }

  /* ───────────── 4 · buscar una frase (con caché: los textos de una interfaz se repiten) ───────────── */
  /* números a la inglesa, SOLO dentro de una frase que el diccionario ha traducido (lo que captura un patrón: $1, $t1, $T1) y SOLO si el
     trozo es una cantidad con su unidad: «0,12 $» → «$0.12», «12 €» → «€12», «1.234,50 €» → «€1,234.50», «12,5 %» → «12.5%», «1,5 s» →
     «1.5 s». Nunca un texto suelto que el diccionario no traduce (datos del usuario, cifras de una tabla, lo que escribe el agente),
     nunca un número sin unidad («3,14», «40,4168») ni lo que parece un identificador («2.4.1», «192.168.1.5», «v239», «12/11»), y lo
     ambiguo tampoco: «1,234» y «1.234» sin decimales. BytgonI18n.num() hace lo mismo a petición del código. */
  /* unidades: tiempo (ms, s, min, h, d) · tamaño (B, KB, MB, GB, TB, kB, px, pt, em, %) · vídeo y audio (fps, kbps, Mbps, Hz, kHz, dB,
     dBTP, LUFS, BPM, beats, ¢, °, ×/x) · IA (tokens, tok/s, k, M) · dinero ($, €, £ delante en inglés; USD y EUR detrás) */
  var NUM_RE = /^([+\-−]?)(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?(\s?)(US\$|\$|€|£|USD|EUR|%|ms|s|min|h|d|B|KB|MB|GB|TB|kB|k|M|px|pt|em|fps|kbps|Mbps|Hz|kHz|dBTP|dB|LUFS|BPM|bpm|beats|tokens|tok\/s|¢|°|×|x)?$/;
  function numEn(s) {
    var m = NUM_RE.exec(s); if (!m) return null;
    var ip = m[2], dec = m[3], unit = m[5] || '', grouped = ip.indexOf('.') >= 0, money = unit === '$' || unit === '€' || unit === '£' || unit === 'US$';
    if (!unit) return null;                                        // sin unidad, ni moneda, ni %: no se toca
    if (dec != null && dec.length === 3 && !grouped) return null;
    if (dec == null && (grouped || !money)) return null;
    var n = ip.replace(/\./g, ',') + (dec != null ? '.' + dec : '');
    var out = money ? m[1] + (unit === 'US$' ? '$' : unit) + n : unit === '%' ? m[1] + n + '%' : m[1] + n + m[4] + unit;
    return out === s ? null : out;
  }
  /* $1 = lo capturado tal cual (los números, a la inglesa) · $t1 = traducido si está en el diccionario (si no, tal cual) · $T1 = traducido
     o NADA: si ese trozo parece texto y no se puede traducir, el patrón no vale y se sigue buscando */
  var THOU_RE = /^[1-9]\d{0,2}(?:\.\d{3})+$/;                       // un entero con puntos de miles bien formados (no «0.123», ni «2.4.1», ni una IP)
  function thouEn(s) { return THOU_RE.test(s) ? s.replace(/\./g, ',') : null; }
  function fill(tpl, m) {
    var bad = false;
    var out = tpl.replace(/\$([tT]?)(\d)/g, function (_, tr, i) {
      var g = m[+i]; if (g == null || g === '') return '';
      var k = norm(g), x = null;
      if (tr) { x = direct(k); if (x == null) x = framed(k); }       // «🔁 El proveedor…» → el núcleo, sin el emoji
      if (x == null) x = numEn(k);
      if (x == null) x = thouEn(k);                                // solo en lo que captura un patrón; nunca en texto suelto
      if (x == null) { if (tr === 'T' && looksText(k)) bad = true; return g; }
      return /^\s*/.exec(g)[0] + x + /\s*$/.exec(g)[0];
    });
    return bad ? null : out;
  }
  var DEPTH = 0;                                                  // los patrones se encadenan ($t): con tope, por si alguno se llama a sí mismo
  function direct(key) {
    var v = DICT.t[key]; if (typeof v === 'string') return v;
    if (typeof FECHAS !== 'undefined' && FECHAS && FECHAS[key]) return key;   // una fecha que la interfaz ya formateó en inglés (sección 6b)
    if (DEPTH > 8) return null;
    DEPTH++;
    try { for (var i = 0; i < DICT.p.length; i++) { var m = DICT.p[i][0].exec(key); if (m) { var r = fill(DICT.p[i][1], m); if (r != null) return r; } } }
    finally { DEPTH--; }
    return null;
  }
  var LEAD = /^([^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ¿¡«"'(\[]+)/, TRAIL = /([\s:;.,…!?·•→›»"')\]]*(?:\s+[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ\s]+)?)$/;
  function framed(key) {
    var pre = '', post = '', core = key, m = LEAD.exec(core);
    if (m) { pre = m[1]; core = core.slice(pre.length); if (core) { var o0 = direct(core); if (o0 != null) return pre + o0; } }   // «⚙ Motor 3: … tope 2,00 $.»
    var mt = TRAIL.exec(core); if (mt && mt[1]) { post = mt[1]; core = core.slice(0, core.length - post.length); }
    // ¿…? y ¡…! : en inglés sin el signo de apertura
    var q = '';
    if (/^[¿¡]/.test(core)) { q = core.charAt(0); core = core.slice(1); if (q === '¿' && post.charAt(0) !== '?' && /\?$/.test(core)) { /* ya lleva el cierre */ } }
    core = core.trim();
    if (!core || core === key) return upper(key);
    var out = direct(core);
    if (out == null && q) out = direct(q + core);                       // por si el diccionario lo trae con el signo
    if (out == null) out = upper(core);
    if (out == null) return null;
    return (pre + out + post).replace(/^¿/, '').replace(/^¡/, '');
  }
  function upper(key) {                                         // «TU ESCRITORIO» → «Tu escritorio» → «Your desktop» → «YOUR DESKTOP»
    if (!LETTER.test(key) || key !== key.toUpperCase() || key === key.toLowerCase()) return null;
    var low = key.toLowerCase(), cap = low.charAt(0).toUpperCase() + low.slice(1);
    var out = direct(cap); if (out == null) out = direct(low);
    return out == null ? null : out.toUpperCase();
  }
  function lookup(key) {
    var c = CACHE[key]; if (c !== undefined) return c;
    var out = direct(key); if (out == null) out = framed(key);
    if (out == null && DICT.o && DICT.o[key]) out = key;            // «Ventana: Conversations»: ya está en inglés, no es una falta
    if (++cacheN > 6000) { CACHE = Object.create(null); cacheN = 0; }
    CACHE[key] = out == null ? null : out;
    return out;
  }
  /* ¿parece texto que alguien tendría que traducir? (para faltan() y la cobertura: números, rutas, direcciones, identificadores y
     siglas sueltas no cuentan) */
  var ES_ACRO = /^(IA|IVA|IRPF|NIF|CIF|NIE|DNI|PYMES?|UE|ONU|OTAN|EE\.? ?UU\.?)$/;   // siglas del español que en inglés son otras (IA → AI)
  function looksText(key) {
    if (!key || key.length < 2 || !/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2}/.test(key)) return false;
    if (ES_ACRO.test(key)) return true;
    if (/^(https?:\/\/|www\.|\/|\.{0,2}\/)\S*$/i.test(key) || /^\S+@\S+\.\S+$/.test(key)) return false;
    if (/^[\w.-]+\.(js|mjs|css|html|json|md|txt|png|jpe?g|webp|svg|mp4|mp3|wav|zip|py|sh)$/i.test(key)) return false;
    if (!/\s/.test(key)) {
      if (/\d/.test(key)) return false;                                   // v239, gpt-5.5, 12px, 4K…
      if (/^[A-Z0-9_.-]{1,12}$/.test(key)) return false;                   // API, OK, PDF, URL, WYSIWYG…
      if (/^[\w-]+(\.[\w-]+)+$/.test(key) || /^\w+(\+\w+)+$/.test(key)) return false;   // dominios y archivos (ai.bytgon.com), atajos (Ctrl+K)
      if (/^[\w-]{1,12}(…|\.\.\.)$/.test(key) && (/[-_\d]|[A-Z]{2}/.test(key) || /^[a-z]+\.\.\.$/.test(key))) return false;   // prefijos de claves de ejemplo (sk-…, tvly-..., AIza…, serper...), no «Escuchando…»
      if (/^[a-z]+[A-Z_]\w*$/.test(key) || /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(key)) return false;   // camelCase, snake_case, kebab-case
    }
    return true;
  }
  function miss(key, where) {
    if (!looksText(key)) return;
    var m = S.misses[key];
    if (m) { m.n++; return; }
    if (S.missN >= 6000) return;
    S.misses[key] = { n: 1, w: where || '', p: location.pathname }; S.missN++;
  }

  /* ───────────── 5 · el DOM (solo en inglés) ───────────── */
  function tagSkip(el) { var tn = el.tagName; if (!tn) return 0; return SKIP_TAGS[tn] || (tn.charCodeAt(0) > 96 && SKIP_TAGS[tn.toUpperCase()]) || 0; }
  /* ¿se saltan sus hijos pero se traducen sus propios atributos de interfaz? (un <textarea>, un [contenteditable], un <iframe>…; no las
     zonas marcadas a propósito: data-i18n="no", translate="no", .notranslate o "_".no, donde tampoco se tocan sus atributos) */
  function ownAttrsOk(el) {
    if (el.nodeType !== 1) return false;
    if (el.hasAttributes() && (el.getAttribute('data-i18n') === 'no' || el.getAttribute('translate') === 'no' || (el.classList && el.classList.contains('notranslate')))) return false;
    if (SKIP_SEL && safeMatches(el)) return false;
    var k = tagSkip(el); if (k === 2) return false;
    if (k === 1) return true;
    var ce = el.getAttribute('contenteditable'); return ce !== null && ce !== 'false';
  }
  function isSkipEl(el) {
    var tn = el.tagName; if (!tn) return false;
    if (tagSkip(el)) return true;
    if (!el.hasAttributes()) return SKIP_SEL ? safeMatches(el) : false;
    if (el.getAttribute('data-i18n') === 'no' || el.getAttribute('translate') === 'no') return true;
    var ce = el.getAttribute('contenteditable'); if (ce !== null && ce !== 'false') return true;
    var cl = el.classList; if (cl && cl.contains('notranslate')) return true;
    return SKIP_SEL ? safeMatches(el) : false;
  }
  function safeMatches(el) { try { return el.matches(SKIP_SEL); } catch (e) { return false; } }
  function isAllowEl(el) { if (!ALLOW_SEL || !el.matches) return false; try { return el.matches(ALLOW_SEL); } catch (e) { return false; } }
  /* ¿está dentro de algo que no se traduce? (desde n hacia arriba). Una pieza de interfaz «"_".si» dentro de una zona del usuario
     (la barra de herramientas dentro de una respuesta del agente) se traduce aunque esté dentro: manda lo más cercano. */
  function inSkipped(n) {
    for (var e = n; e && e.nodeType === 1; e = e.parentNode) { if (ALLOW_SEL && isAllowEl(e)) return false; if (isSkipEl(e)) return true; }
    return false;
  }
  function walkAllowed(zone) {                                   // dentro de una zona del usuario, solo sus piezas de interfaz
    if (!ALLOW_SEL || !zone.querySelectorAll) return;
    var list; try { list = zone.querySelectorAll(ALLOW_SEL); } catch (e) { return; }
    for (var i = 0; i < list.length; i++) { var a = list[i]; var nested = false; for (var e = a.parentNode; e && e !== zone; e = e.parentNode) { if (e.nodeType === 1 && isAllowEl(e)) { nested = true; break; } } if (!nested) walkFrom(a); }
  }
  var leadWs = function (v) { var m = /^[\s ]*/.exec(v); return m ? m[0] : ''; };
  var trailWs = function (v) { var m = /[\s ]*$/.exec(v); return m ? m[0] : ''; };
  var WLOG = [];                                                  // las últimas frases escritas (para buscar qué se reescribe en reposo)
  function wlog(k) { WLOG.push(k.length > 80 ? k.slice(0, 80) + '…' : k); if (WLOG.length > 60) WLOG.shift(); }
  function trText(n) {
    var v = n.data; if (!v || v.length > 3000) return;
    if (n.__byOut === v) return;                                  // lo escribió la capa
    if (!LETTER.test(v)) return;
    var key = norm(v); if (!key) return;
    var out = lookup(key); S.nodes++;
    if (out == null) { miss(key, '#text'); return; }
    var nv = leadWs(v) + out + trailWs(v);
    if (nv === v) return;
    var p = n.parentNode;
    if (p && p.tagName === 'OPTION' && !p.hasAttribute('value')) { try { p.setAttribute('value', p.value); } catch (e) { /* nada */ } }   // el valor de la opción sigue siendo el de siempre
    n.__byEs = v; n.__byOut = nv; n.data = nv; S.writes++; wlog(key);
  }
  function trAttr(el, name, v) {
    var A = el.__byA; if (A && A[name] && A[name].out === v) return;
    if (!LETTER.test(v)) return;
    var key = norm(v); var out = lookup(key); S.nodes++;
    if (out == null) { miss(key, '@' + name); return; }
    if (out === v) return;
    if (!A) A = el.__byA = {};
    A[name] = { es: v, out: out }; el.setAttribute(name, out); S.writes++; wlog('@' + name + ' ' + key);
  }
  function isButtonInput(el) { if (el.tagName !== 'INPUT') return false; var t = (el.getAttribute('type') || '').toLowerCase(); return t === 'button' || t === 'submit' || t === 'reset'; }
  function doAttrs(el) {
    if (!el.hasAttributes()) return;
    for (var i = 0; i < TEXT_ATTRS.length; i++) { var v = el.getAttribute(TEXT_ATTRS[i]); if (v) trAttr(el, TEXT_ATTRS[i], v); }
    if (isButtonInput(el)) { var vv = el.getAttribute('value'); if (vv) trAttr(el, 'value', vv); }
  }
  var ZONES = null;                                              // zonas del usuario vistas en este recorrido (para sus piezas «si»)
  var COUNTING = false;                                          // en cobertura() solo se mide: no se escribe nada
  var FILTER = { acceptNode: function (n) { if (n.nodeType === 1 && isSkipEl(n) && !(ALLOW_SEL && isAllowEl(n))) { if (ZONES && ALLOW_SEL) ZONES.push(n); if (!COUNTING && ownAttrsOk(n)) doAttrs(n); else if (COUNTING && ownAttrsOk(n) && OWN) OWN.push(n); return 2; /* FILTER_REJECT */ } return 1; } };
  var OWN = null;
  function walkFrom(root) {
    doAttrs(root);
    var tw = D.createTreeWalker(root, 5 /* SHOW_ELEMENT | SHOW_TEXT */, FILTER), n;
    while ((n = tw.nextNode())) { if (n.nodeType === 3) trText(n); else doAttrs(n); }
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { trText(root); return; }
    if (root.nodeType !== 1) return;
    var top = !ZONES; if (top) ZONES = [];
    try {
      if (isSkipEl(root) && !(ALLOW_SEL && isAllowEl(root))) { if (ownAttrsOk(root)) doAttrs(root); if (ALLOW_SEL) ZONES.push(root); }
      else walkFrom(root);
      while (ZONES.length && top) walkAllowed(ZONES.shift());
    } finally { if (top) ZONES = null; }
  }
  function onMut(recs) {
    if (S.lang !== 'en' || !DICT) return;
    var t0 = now();
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i], t = r.target;
      if (r.type === 'childList') {
        if (!r.addedNodes.length || !t.isConnected) continue;
        var sk = inSkipped(t);
        for (var j = 0; j < r.addedNodes.length; j++) {
          var a = r.addedNodes[j]; if (!a.isConnected || a.parentNode !== t) continue;
          if (!sk) walk(a);
          else if (ALLOW_SEL && a.nodeType === 1) { if (isAllowEl(a)) walk(a); else walkAllowed(a); }   // dentro de una zona del usuario: solo sus piezas de interfaz
        }
      } else if (r.type === 'characterData') {
        if (t.isConnected && !inSkipped(t.parentNode)) trText(t);
      } else if (r.type === 'attributes') {
        if (!t.isConnected || inSkipped(t.parentNode) || (isSkipEl(t) && !(ALLOW_SEL && isAllowEl(t)) && !ownAttrsOk(t))) continue;
        var nm = r.attributeName, v = t.getAttribute(nm);
        if (!v) continue;
        if (nm === 'value') { if (isButtonInput(t)) trAttr(t, nm, v); } else trAttr(t, nm, v);
      }
    }
    if (mo) mo.takeRecords();                                   // lo que acaba de escribir la capa no la vuelve a despertar
    S.busyMs += now() - t0;
  }
  function observe() {
    if (!mo) mo = new MutationObserver(onMut);
    mo.observe(D.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: TEXT_ATTRS.concat('value') });
  }
  function restoreAll() {
    var tw = D.createTreeWalker(D.documentElement, 5), n;
    while ((n = tw.nextNode())) {
      if (n.nodeType === 3) { if (n.__byOut != null) { if (n.data === n.__byOut) n.data = n.__byEs; n.__byOut = null; n.__byEs = null; } }
      else if (n.__byA) { for (var k in n.__byA) { var r = n.__byA[k]; if (r && n.getAttribute(k) === r.out) n.setAttribute(k, r.es); } n.__byA = null; }
    }
  }

  /* alert / confirm / prompt: el mensaje, en inglés (entero o línea a línea) */
  function trMsg(m) {
    if (typeof m !== 'string' || !DICT || S.lang !== 'en' || !LETTER.test(m)) return m;
    var k = norm(m), o = lookup(k); if (o != null) return o;
    if (m.indexOf('\n') < 0) { miss(k, 'dialogo'); return m; }
    return m.split('\n').map(function (line) { var kk = norm(line); if (!kk || !LETTER.test(kk)) return line; var oo = lookup(kk); if (oo == null) { miss(kk, 'dialogo'); return line; } return leadWs(line) + oo; }).join('\n');
  }
  function wrapDialogs() {
    if (NAT) return; NAT = { alert: W.alert, confirm: W.confirm, prompt: W.prompt };
    W.alert = function (m) { return NAT.alert.call(W, trMsg(m)); };
    W.confirm = function (m) { return NAT.confirm.call(W, trMsg(m)); };
    W.prompt = function (m, def) { return arguments.length > 1 ? NAT.prompt.call(W, trMsg(m), def) : NAT.prompt.call(W, trMsg(m)); };
  }
  function unwrapDialogs() { if (!NAT) return; try { W.alert = NAT.alert; W.confirm = NAT.confirm; W.prompt = NAT.prompt; } catch (e) { /* nada */ } NAT = null; }

  /* ───────────── 6 · ocultar mientras llegan los diccionarios (solo en inglés al cargar) ───────────── */
  var hideT = 0;
  function hide() {
    try { var st = D.createElement('style'); st.id = 'by-i18n-wait'; st.textContent = 'html.by-i18n-wait{opacity:0!important}'; (D.head || D.documentElement).appendChild(st); D.documentElement.classList.add('by-i18n-wait'); } catch (e) { /* nada */ }
    hideT = setTimeout(unhide, MAX_WAIT);
  }
  function unhide() {
    clearTimeout(hideT); hideT = 0;
    try { var de = D.documentElement; if (de.classList.contains('by-i18n-wait')) de.classList.remove('by-i18n-wait'); var st = D.getElementById('by-i18n-wait'); if (st) st.parentNode.removeChild(st); } catch (e) { /* nada */ }
    if (!S.shownAt) S.shownAt = Math.round(now() - S.t0);
  }

  /* ───────────── 6b · fechas: con la interfaz en inglés, lo que la interfaz FORMATEA en español (o sin idioma) sale en inglés ─────────────
     Regla única para todo el producto, sin tocar cada archivo: Date.prototype.toLocaleString / toLocaleDateString / toLocaleTimeString,
     Intl.DateTimeFormat e Intl.RelativeTimeFormat, cuando piden español («es», «es-ES»…) o no piden idioma, usan el inglés del navegador
     (en-GB, en-US… si el navegador está en inglés; si no, en-US), con las mismas opciones. Lo que pide OTRO idioma se respeta; para que
     una fecha se quede en español pase lo que pase (un documento oficial, un nombre de archivo) se pide «es-ES-u-nu-latn» (mismo
     resultado que «es-ES»; la capa no lo cambia). Los NÚMEROS no se tocan (Number.prototype.toLocaleString, Intl.NumberFormat). En
     español no se instala nada; si se pasa al inglés en vivo, lo ya pintado sigue por los patrones de los diccionarios. Lo que sale así
     queda anotado (FECHAS) para que la búsqueda lo cuente como ya traducido. */
  var FECHAS = Object.create(null), fechasN = 0, fechasOn = false;
  var EN_LOC = (function () { try { var l = (W.navigator && ((W.navigator.languages && W.navigator.languages[0]) || W.navigator.language)) || ''; return /^en(-|$)/i.test(l) ? l : 'en-US'; } catch (e) { return 'en-US'; } })();
  var ES_LOC = /^es(-[A-Za-z]{2,3})?$/i;
  function locFor(loc) {
    if (S.lang !== 'en') return loc;
    if (loc == null || loc === '') return EN_LOC;
    if (Array.isArray(loc)) return (!loc.length || ES_LOC.test(String(loc[0]))) ? EN_LOC : loc;
    return ES_LOC.test(String(loc)) ? EN_LOC : loc;
  }
  function anota(x) { if (typeof x === 'string' && x && !FECHAS[x]) { if (fechasN >= 4000) { FECHAS = Object.create(null); fechasN = 0; } FECHAS[x] = 1; fechasN++; } return x; }
  function fechas() {
    if (fechasOn) return; fechasOn = true;
    try {
      var DP = W.Date && W.Date.prototype;
      ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'].forEach(function (m) {
        var orig = DP && DP[m]; if (typeof orig !== 'function') return;
        DP[m] = function (loc, opts) { if (S.lang !== 'en') return orig.apply(this, arguments); return anota(orig.call(this, locFor(loc), opts)); };
      });
      var I = W.Intl;
      ['DateTimeFormat', 'RelativeTimeFormat'].forEach(function (k) {
        var O = I && I[k]; if (typeof O !== 'function' || typeof Proxy !== 'function') return;
        var make = function (a) {
          var en = S.lang === 'en', f = new O(en ? locFor(a[0]) : a[0], a[1]);
          if (en) { var fm = f.format; try { Object.defineProperty(f, 'format', { configurable: true, value: function () { return anota(fm.apply(f, arguments)); } }); } catch (e) { /* nada */ } }
          return f;
        };
        I[k] = new Proxy(O, { construct: function (t, a) { return make(a); }, apply: function (t, th, a) { return make(a); } });
      });
    } catch (e) { /* sin esto, las fechas salen como siempre */ }
  }

  /* ───────────── 7 · encender y apagar el inglés ───────────── */
  function setUiCookie(l) { if (l === 'en') { if (cookie('by_ui') !== 'en') setCookie('by_ui', 'en', 31536000); } else if (cookie('by_ui')) setCookie('by_ui', '', 0); }
  function setHtmlLang(l) { try { var de = D.documentElement; var want = l === 'en' ? 'en' : S.origLang; if (want) { if (de.getAttribute('lang') !== want) de.setAttribute('lang', want); } else if (de.hasAttribute('lang')) de.removeAttribute('lang'); } catch (e) { /* nada */ } }
  function englishOn(opts) {
    S.lang = 'en'; setUiCookie('en'); fechas();
    if (opts.hide) hide();
    var srv = opts.waitServer ? askServer() : Promise.resolve(undefined);
    return Promise.all([loadDicts(), srv]).then(function (r) {
      if (S.lang !== 'en') { unhide(); return; }               // alguien cambió de idioma mientras tanto
      if (opts.waitServer && (r[1] === 'es' || (r[1] === '' && navLang() === 'es'))) { S.lang = 'es'; S.src = 'servidor'; setUiCookie('es'); unhide(); syncSelects(); return; }
      if (!r[0]) { unhide(); return; }                          // sin diccionarios: se queda en español (S.error lo dice)
      wrapDialogs(); setHtmlLang('en');
      var t0 = now(); walk(D.documentElement); S.busyMs += now() - t0;
      observe();
      unhide();
    });
  }
  function englishOff() {
    if (mo) { mo.disconnect(); mo.takeRecords(); }
    unwrapDialogs(); unhide();
    if (DICT) restoreAll();
    S.lang = 'es'; setUiCookie('es'); setHtmlLang('es');
  }
  function set(l, opts) {
    opts = opts || {};
    if (!valid(l)) return Promise.resolve(S.lang);
    if (opts.save !== false) {
      setCookie('by_lang', l, 31536000); lsSet('by_lang', l); S.explicit = true; S.src = opts.why || 'eleccion';
      saveServer(l);
    } else if (opts.why) S.src = opts.why;
    var p;
    if (l === S.lang) p = Promise.resolve();
    else if (l === 'en') p = englishOn({ hide: false });
    else { englishOff(); p = Promise.resolve(); }
    return p.then(function () { syncSelects(); for (var i = 0; i < LISTEN.length; i++) { try { LISTEN[i](S.lang); } catch (e) { /* nada */ } } return S.lang; });
  }

  /* ───────────── 8 · selector «Idioma / Language» (en los huecos [data-by-lang] de la página) ───────────── */
  var cssDone = false;
  function ensureCss() {
    if (cssDone) return; cssDone = true;
    try { var st = D.createElement('style'); st.id = 'by-lang-css';
      st.textContent = '.by-lang{display:inline-flex;align-items:center;gap:8px;font:inherit;color:inherit;white-space:nowrap}' +
        '.by-lang-l{display:inline-flex;align-items:center;gap:8px;cursor:pointer;font:inherit;color:inherit}' +
        '.by-lang-g{width:18px;height:18px;flex:none;opacity:.8}' +
        '.by-lang select{font:inherit;font-size:14px;color:inherit;background:transparent;border:1px solid rgba(127,127,127,.45);border-radius:10px;padding:6px 26px 6px 10px;min-height:36px;cursor:pointer;-webkit-appearance:none;appearance:none;' +
        'background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 13px) 55%,calc(100% - 8px) 55%;background-size:5px 5px,5px 5px;background-repeat:no-repeat}' +
        '.by-lang select option{color:#111;background:#fff}' +
        '.by-lang[data-by-lang="compact"] .by-lang-t{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}' +
        '@media (pointer:coarse){.by-lang select{min-height:44px}}';
      (D.head || D.documentElement).appendChild(st); } catch (e) { /* nada */ }
  }
  var GLOBE = '<svg class="by-lang-g" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.2"/><path d="M2.8 12h18.4M12 2.8c2.6 2.6 3.9 5.6 3.9 9.2s-1.3 6.6-3.9 9.2M12 2.8C9.4 5.4 8.1 8.4 8.1 12s1.3 6.6 3.9 9.2"/></svg>';
  function selector(box) {
    if (!box || box.nodeType !== 1 || box.__byLang) return null;
    box.__byLang = true; ensureCss();
    if (box.getAttribute('data-i18n') !== 'no') box.setAttribute('data-i18n', 'no');
    if (!box.classList.contains('by-lang')) box.classList.add('by-lang');
    var uid = 'byLang' + Math.random().toString(36).slice(2, 7);
    box.innerHTML = '<label class="by-lang-l" for="' + uid + '">' + GLOBE + '<span class="by-lang-t">Idioma / Language</span></label>' +
      '<select id="' + uid + '" aria-label="Idioma / Language"><option value="es">Español</option><option value="en">English</option></select>';
    var sel = box.querySelector('select'); sel.value = S.lang;
    sel.addEventListener('change', function () { set(sel.value); });
    SELECTS.push(sel);
    return sel;
  }
  function mount(root) { try { var list = (root || D).querySelectorAll('[data-by-lang]'); for (var i = 0; i < list.length; i++) selector(list[i]); } catch (e) { /* nada */ } }
  function syncSelects() { for (var i = 0; i < SELECTS.length; i++) { var s = SELECTS[i]; if (s.isConnected && s.value !== S.lang) s.value = S.lang; } }

  /* ───────────── 9 · lo que sabe la capa (para las herramientas: cosechar y medir) ───────────── */
  function orig(x) {
    if (!x) return '';
    if (x.nodeType === 3) return (x.__byOut != null && x.data === x.__byOut) ? x.__byEs : x.data;
    if (S.lang !== 'en' || !DICT) return x.textContent;
    var out = '', tw = D.createTreeWalker(x, 4 /* SHOW_TEXT */), n; while ((n = tw.nextNode())) out += orig(n); return out;
  }
  function origAttr(el, name) { if (!el) return null; var v = el.getAttribute(name), r = el.__byA && el.__byA[name]; return r && v === r.out ? r.es : v; }
  /* pedido(texto): lo que la INTERFAZ manda al chat en nombre del usuario (botones «pídeselo al agente», ?ask= de los labs…), en el
     idioma de la interfaz. Solo traduce si el texto ENTERO es un pedido conocido (área «pedidos»: frases exactas o patrones); lo que
     escribió o dictó la persona no coincide con ninguno y sale tal cual. En español devuelve el texto. */
  function pedido(texto) {
    if (typeof texto !== 'string' || S.lang !== 'en' || !DICT || !DICT.q) return texto;
    var k = norm(texto); if (!k) return texto;
    var v = DICT.q[k]; if (typeof v === 'string') return v;
    for (var i = 0; i < DICT.qp.length; i++) { var m = DICT.qp[i][0].exec(k); if (m) { var r = fill(DICT.qp[i][1], m); if (r != null) return r; } }
    return texto;
  }
  function t(frase) {
    if (typeof frase !== 'string' || S.lang !== 'en' || !DICT || !LETTER.test(frase)) return frase;
    var k = norm(frase), o = lookup(k); if (o == null) { miss(k, 't()'); return frase; }
    return leadWs(frase) + o + trailWs(frase);
  }
  function faltanDetalle() { var out = []; for (var k in S.misses) { if (DICT && lookup(k) != null) continue; var m = S.misses[k]; out.push({ f: k, n: m.n, w: m.w, p: m.p }); } out.sort(function (a, b) { return b.n - a.n || (a.f < b.f ? -1 : 1); }); return out; }
  function visible(el) {
    if (!el || el.nodeType !== 1) return false;
    try { if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true }) && el.getClientRects().length > 0; } catch (e) { /* nada */ }
    var r = el.getClientRects(); if (!r.length) return false; var cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  /* cobertura(raíz): del texto VISIBLE ahora mismo (fuera de lo que no se traduce), cuánto está en inglés.
     ok = traducido por la capa o igual en los dos idiomas según el diccionario; neutro = números, siglas, identificadores (no cuentan). */
  function cobertura(root) {
    var R = { lang: S.lang, total: 0, ok: 0, chars: 0, okChars: 0, faltan: [], attrs: { total: 0, ok: 0, faltan: [] } };
    var seen = Object.create(null), seenA = Object.create(null), n;
    function judge(raw, isAttr, el) {
      var key = norm(raw); if (!key) return;
      if (!looksText(key) && !(S.lang === 'en' && DICT && lookup(key) != null)) return;   // diccionario primero: lo que está en él cuenta aunque parezca una sigla
      var ok = false;
      if (S.lang === 'en' && DICT) {
        if (!isAttr) ok = n.__byOut === raw;
        else ok = !!(el.__byA && el.__byA[isAttr] && el.__byA[isAttr].out === raw);
        if (!ok) { var o = lookup(key); ok = o != null && norm(o) === key; }    // igual en los dos idiomas
        if (!ok && !LETTER_ES.test(key) && isOutput(key)) ok = true;           // ya es una salida del diccionario (texto en inglés)
      }
      if (isAttr) { R.attrs.total++; if (ok) R.attrs.ok++; else if (!seenA[key]) { seenA[key] = 1; R.attrs.faltan.push(key); } return; }
      R.total++; R.chars += key.length; if (ok) { R.ok++; R.okChars += key.length; } else if (!seen[key]) { seen[key] = 1; R.faltan.push(key); }
    }
    function attrsOf(el) {
      var ph = el.getAttribute('placeholder'); if (ph) judge(ph, 'placeholder', el);
      if (isButtonInput(el)) { var vv = el.getAttribute('value'); if (vv) judge(vv, 'value', el); }
      var ti = el.getAttribute('title'); if (ti) judge(ti, 'title', el);
      var al = el.getAttribute('aria-label'); if (al) judge(al, 'aria-label', el);
    }
    function scan(from) {
      var tw = D.createTreeWalker(from, 5, FILTER); OWN = [];
      for (n = from; n; n = tw.nextNode()) {
        if (n.nodeType === 3) { if (LETTER.test(n.data) && visible(n.parentNode)) judge(n.data, false); continue; }
        if (!visible(n)) continue;
        attrsOf(n);
      }
      var own = OWN; OWN = null; for (var o = 0; o < own.length; o++) if (visible(own[o])) attrsOf(own[o]);   // <textarea>, [contenteditable]…: sus atributos
    }
    var top = root || D.body || D.documentElement, prevZ = ZONES; ZONES = []; COUNTING = true;
    try {
      if (!(isSkipEl(top) && !(ALLOW_SEL && isAllowEl(top)))) scan(top); else if (ALLOW_SEL) ZONES.push(top);
      while (ZONES.length) { var z = ZONES.shift(); if (!ALLOW_SEL) continue; var al2; try { al2 = z.querySelectorAll(ALLOW_SEL); } catch (e) { al2 = []; } for (var q = 0; q < al2.length; q++) scan(al2[q]); }
    } finally { ZONES = prevZ; COUNTING = false; OWN = null; }
    R.pct = R.total ? Math.round(1000 * R.ok / R.total) / 10 : 100;
    R.pctChars = R.chars ? Math.round(1000 * R.okChars / R.chars) / 10 : 100;
    R.attrs.pct = R.attrs.total ? Math.round(1000 * R.attrs.ok / R.attrs.total) / 10 : 100;
    return R;
  }
  var LETTER_ES = /[ÁÉÍÓÚÜÑáéíóúüñ¿¡]/, OUTS = null;
  function isOutput(key) {                                       // ¿es una traducción del diccionario? (texto que ya está en inglés)
    if (!DICT) return false;
    if (!OUTS) { OUTS = Object.create(null); for (var k in DICT.t) OUTS[norm(DICT.t[k])] = 1; }
    return !!OUTS[key];
  }

  /* ───────────── 10 · arranque ───────────── */
  var API = {
    build: BUILD, version: VER, names: NAMES,
    get lang() { return S.lang; }, get src() { return S.src; }, get explicit() { return S.explicit; }, get ready() { return READY; },
    t: t, pedido: pedido, set: set, orig: orig, origAttr: origAttr, selector: selector, mount: mount, cobertura: cobertura,
    num: function (x) { if (typeof x !== 'string' || S.lang !== 'en') return x; var o = numEn(norm(x)); return o == null ? x : leadWs(x) + o + trailWs(x); },   /* «0,12 $» → «$0.12» solo en inglés */
    on: function (fn) { if (typeof fn === 'function') LISTEN.push(fn); },
    faltan: function () { return faltanDetalle().map(function (x) { return x.f; }); },
    faltanDetalle: faltanDetalle,
    stats: function () { return { build: BUILD, version: VER, lang: S.lang, src: S.src, explicit: S.explicit, observing: !!(mo && S.lang === 'en'), writes: S.writes, nodes: S.nodes, misses: S.missN, loadMs: S.loadMs, busyMs: Math.round(S.busyMs * 10) / 10, shownAt: S.shownAt, areas: S.areas.slice(), error: S.error, saved: S.saved, lastWrites: WLOG.slice(), dict: DICT ? { t: Object.keys(DICT.t).length, p: DICT.p.length, q: Object.keys(DICT.q || {}).length + (DICT.qp || []).length, no: DICT.no.slice() } : null }; }
  };
  try { Object.defineProperty(W, 'BytgonI18n', { value: API, writable: false, configurable: false, enumerable: true }); } catch (e) { W.BytgonI18n = API; }

  if (d.l === 'en') englishOn({ hide: true, waitServer: !!d.wait }).then(function () { readyRes(S.lang); });
  else { if (cookie('by_ui')) setCookie('by_ui', '', 0); readyRes('es'); }
  if (d.ask && !(d.l === 'en' && d.wait)) askServer().then(onServerAnswer);   // en segundo plano: lo que diga el servidor (si nadie eligió aquí)
  try { W.addEventListener('storage', function (e) { if (e && e.key === 'by_lang' && valid(e.newValue) && e.newValue !== S.lang) set(e.newValue, { save: false, why: 'otra-pestana' }); }); } catch (e) { /* nada */ }
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', function () { mount(D); }); else mount(D);
})();

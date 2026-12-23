/* Bytgon Companion — guion de cada pestaña — v2.2
 * ============================================================================================================
 * Es las MANOS y los OJOS: hace en la página lo que el fondo le pide y le cuenta qué pasó. No decide nada.
 *
 * QUÉ CAMBIA RESPECTO A LA 2.1 (y por qué):
 *  · UNA acción por mensaje, con identificador, y una sola a la vez (antes: lotes de seis que podían solaparse).
 *    Si llega dos veces el mismo identificador NO se repite: se devuelve el resultado guardado.
 *  · PARAR corta de verdad: la espera en curso se interrumpe, la acción no pasa a la siguiente y una navegación
 *    que estuviera a punto de lanzarse no se lanza.
 *  · Lo que envía, paga, borra, publica o toca tu sesión NO se hace sin un sí tuyo (riesgo.js).
 *  · Un solo envío: Enter y «enviar el formulario» ya no se suman (antes, doble envío).
 *  · Por la página ya no pasa ningún testigo ni clave. Y se va el temporizador de 8 s que había en cada pestaña.
 *  · La cara: logotipo e iconos de línea propios (ni un emoji), día y noche, botones de 44 px, «Parar» con texto.
 *
 * Los trozos marcados «de la 2.1, sin cambios» los copia el constructor byte a byte desde la versión instalada.
 * ========================================================================================================== */
(function () {
  if (window.__BYTGON_COMPANION_LOADED__) return;
  window.__BYTGON_COMPANION_LOADED__ = true;

  const VERSION = '2.2.0';
  const CARGADA = Date.now();                 /* cuándo nació este guion en esta página (para saber si una acción pudo llegar) */
  const PARADO = '__bytgon_parado__';
  const trim = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const R = globalThis.__BYTGON_RIESGO__ || { de: () => '' };
  const alFondo = (m, cb) => { try { chrome.runtime.sendMessage(m, (r) => { void chrome.runtime.lastError; if (cb) cb(r); }); } catch { if (cb) cb(null); } };

  /* ── esperas que se pueden CORTAR ──────────────────────────────────────────────────────────────────────
   * Mientras hay una acción en curso, toda espera (buscar un elemento, «wait», asentarse) se interrumpe en el
   * instante en que llega «Parar»: la acción termina ahí con «parado», no cuando se le acabe la paciencia. */
  let _acc = null;                            /* la acción en curso: { id, cortada } — solo hay una */
  const _durmiendo = new Set();
  const sleep = (ms) => new Promise((ok, no) => {
    if (_acc && _acc.cortada) return no(new Error(PARADO));
    const fin = () => { _durmiendo.delete(cortar); ok(); };
    const cortar = () => { clearTimeout(t); _durmiendo.delete(cortar); no(new Error(PARADO)); };
    const t = setTimeout(fin, ms);
    if (_acc) _durmiendo.add(cortar);
  });
  function alto() {
    if (_acc) _acc.cortada = true;
    for (const c of [..._durmiendo]) c();
    /* lo que esperaba turno ya no se hace; se contesta «parado» para que nadie se quede esperándolo */
    for (const p of _pendientes.splice(0)) p.responder({ ok: true, result: { type: p.action.type, ok: false, stopped: true, error: 'Parado.' } });
  }

  let MY_TAB_ID = null;
  alFondo({ type: 'whoami' }, (r) => { if (r && r.tabId) MY_TAB_ID = r.tabId; });

  /* ==================== 1. EL BUS CON LA PÁGINA DE TU PANEL ====================
   * Solo se atienden mensajes de ESTA ventana (v2.1). Quién puede emparejar o mandar tareas lo decide el fondo
   * mirando de qué página viene de verdad el mensaje: aquí no se confía en nada. */
  let _pairNoticed = false;
  function pairNotice() {
    if (_pairNoticed || document.getElementById('bytgonPairNotice')) return; _pairNoticed = true;
    try {
      const box = document.createElement('div'); box.id = 'bytgonPairNotice'; box.setAttribute('role', 'status');
      const t = document.createElement('div'); t.className = 'tit'; t.textContent = 'Bytgon Companion';
      const m = document.createElement('div'); m.textContent = 'Para emparejar la extensión con este Bytgon, pulsa su icono (verás un «1») y elige «Emparejar». Hazlo solo si este Bytgon es tuyo.';
      const x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Cerrar el aviso'); x.innerHTML = ic('x');
      x.addEventListener('click', () => box.remove());
      box.appendChild(t); box.appendChild(m); box.appendChild(x); (document.body || document.documentElement).appendChild(box);
      setTimeout(() => { try { box.remove(); } catch {} }, 45000);
    } catch {}
  }
  /* c2 · LA MISMA MASCOTA (v281): la página de TU panel le dice a la extensión cuál es —el dragón con tus colores, o tu dibujo del Pixel Lab—.
   * Solo vale si esta pestaña ES la de tu Bytgon emparejado (su origen lo pone el navegador, no la página); lo que llega se mira ENTERO
   * (colores solo #hex, tamaños y peso con tope) y se guarda REHECHO, con el origen del que vino. Cada pestaña lo lee del almacén y se
   * entera sola cuando cambia: no pasa por el fondo ni lo despierta. Si llega solo la huella: «¿la tengo ya?» (un dibujo grande no viaja dos veces). */
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data; if (!d || typeof d !== 'object' || d.source !== 'bytgon-admin-mascota') return;
    const fin = (r) => { try { window.postMessage({ source: 'bytgon-ext-bus', type: 'mascota-ack', replyTo: String(d.replyTo || '').slice(0, 60), ok: !!r.ok, igual: !!r.igual, error: r.error || '' }, location.origin); } catch {} };
    try {
      const MM = window.BytgonMascota; if (!MM) return fin({ ok: false, error: 'mascota-sin-nucleo' });
      chrome.storage.local.get(['apiBase', 'mascota'], (o) => {
        void chrome.runtime.lastError; o = o || {};
        let base = ''; try { base = new URL(String(o.apiBase || '')).origin; } catch {}
        if (!base || base !== location.origin) return fin({ ok: false, error: 'origen-no-emparejado' });
        const tengo = o.mascota && o.mascota.de === base ? o.mascota : null, h = String(d.h || '').replace(/[^\w.:-]/g, '').slice(0, 60);
        if (!d.mascota) return fin(tengo && h && tengo.h === h ? { ok: true, igual: true } : { ok: false, error: 'mascota-falta' });
        const v = MM.valida(d.mascota); if (!v.ok) return fin({ ok: false, error: 'mascota-' + v.error });
        const hv = MM.huella(v.desc);
        if (tengo && tengo.hv === hv && tengo.h === h) return fin({ ok: true, igual: true });
        chrome.storage.local.set({ mascota: { desc: v.desc, h, hv, de: base, at: Date.now() } }, () => fin(chrome.runtime.lastError ? { ok: false, error: 'mascota-almacen' } : { ok: true }));
      });
    } catch (e) { fin({ ok: false, error: 'mascota-fallo' }); }
  });
  const DEL_PANEL = { 'bytgon-admin-bus': 1, 'bytgon-admin-relay': 1 };
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.source === 'bytgon-admin-pair') {
      /* lo ÚNICO que se empareja es «a qué Bytgon obedezco»: su origen. Si la página manda algo más (un testigo, claves), se ignora. */
      alFondo({ type: 'pair-from-admin', apiBase: d.apiBase }, (resp) => {
        if (resp && resp.pending) pairNotice();
        /* ya emparejada con esta página: el aviso «para emparejar…» sobra (antes se quedaba 45 s diciendo lo que ya estaba hecho) */
        else if (resp && resp.ok && resp.paired) { const av = document.getElementById('bytgonPairNotice'); if (av) av.remove(); _pairNoticed = false; }
        try { window.postMessage({ source: 'bytgon-ext-bus', type: 'pair-state', paired: !!(resp && resp.ok), pending: !!(resp && resp.pending), v: VERSION }, location.origin); } catch {}
      });
      return;
    }
    if (DEL_PANEL[d.source]) {
      alFondo({ type: 'bus-from-admin', kind: d.type || d.kind, convId: d.convId, messages: d.messages, task: d.task, data: d.data }, (resp) => {
        /* la página sabe POR QUÉ no se pudo (sin emparejar, pendiente de aceptar, ocupada…): antes solo llegaba «no» */
        if (d.replyTo) { try { window.postMessage({ source: 'bytgon-ext-bus', type: 'relay-ack', replyTo: d.replyTo, ok: !!(resp && resp.ok), taskId: resp && resp.taskId, error: resp ? (resp.error || '') : 'sin-fondo', message: resp ? (resp.message || '') : '' }, location.origin); } catch {} }
      });
    }
  });
  try { window.postMessage({ source: 'bytgon-companion', type: 'hello', v: VERSION }, location.origin); } catch {}

  /* ==================== 2. MANOS Y OJOS ==================== */
  /* ── de la 2.1, sin cambios ── */
  // ---- registro de elementos interactivos con ids estables [bN] ----
  let _regCounter = 0;
  function isVisible(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  }
  function labelOf(el) {
    const aria = el.getAttribute && (el.getAttribute('aria-label') || '');
    const t = (el.innerText || el.value || aria || el.placeholder || el.title || el.alt || el.name || '').trim();
    if (t) return t;
    if (el.labels && el.labels[0]) return (el.labels[0].innerText || '').trim();
    return '';
  }
  function shortHint(el) {
    const bits = [];
    if (el.id) bits.push('#' + el.id);
    if (el.name) bits.push('name=' + el.name);
    if (el.type && el.tagName !== 'BUTTON') bits.push('type=' + el.type);
    if (el.placeholder) bits.push('ph="' + trim(el.placeholder, 24) + '"');
    return bits.join(' ');
  }
  function allInteractive(root) {
    const sel = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=option], [contenteditable=""], [contenteditable="true"], [onclick], summary';
    let els = [...root.querySelectorAll(sel)];
    // iframes del mismo origen (1 nivel)
    for (const fr of root.querySelectorAll('iframe')) {
      try { const d = fr.contentDocument; if (d && d.body) els = els.concat([...d.querySelectorAll(sel)]); } catch {}
    }
    return els;
  }
  function buildRegistry() {
    _regCounter = 0;
    const seen = [];
    const els = allInteractive(document).filter(isVisible).slice(0, 160);
    for (const el of els) {
      const id = 'b' + (++_regCounter);
      try { el.setAttribute('data-bytgon-id', id); } catch {}
      seen.push({ id, el });
    }
    return seen;
  }
  function summarizeDom() {
    const reg = buildRegistry();
    const fields = [], buttons = [], links = [], others = [];
    for (const { id, el } of reg) {
      const tag = el.tagName.toLowerCase();
      const lb = trim(labelOf(el), 48);
      const hint = shortHint(el);
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable) {
        let val = '';
        try {
          if (tag === 'select') val = trim(el.selectedOptions?.[0]?.text || '', 24);
          else if (el.type === 'password') val = el.value ? '••••' : '';
          else val = trim(el.value || (el.isContentEditable ? el.innerText : ''), 26);
        } catch {}
        const opts = tag === 'select' ? ' opciones:[' + [...el.options].slice(0, 8).map(o => trim(o.text, 16)).join(' | ') + (el.options.length > 8 ? ' …' : '') + ']' : '';
        fields.push(`  [${id}] <${tag}${el.type ? ' ' + el.type : ''}> ${hint}${lb ? ' “' + lb + '”' : ''}${val ? ' valor="' + val + '"' : ''}${opts}`);
      } else if (tag === 'button' || el.getAttribute('role') === 'button' || (tag === 'input' && /submit|button/.test(el.type))) {
        if (lb) buttons.push(`  [${id}] <button> “${lb}”${hint ? ' ' + hint : ''}`);
      } else if (tag === 'a') {
        if (lb) links.push(`  [${id}] <a> “${lb}” → ${trim(el.getAttribute('href') || '', 60)}`);
      } else if (lb) {
        others.push(`  [${id}] <${tag}> “${lb}”`);
      }
    }
    const forms = [...document.querySelectorAll('form')].slice(0, 6).map((f, i) => {
      const ids = [...f.querySelectorAll('[data-bytgon-id]')].slice(0, 12).map(x => x.getAttribute('data-bytgon-id')).join(',');
      return `  form#${f.id || (i + 1)} → campos: ${ids || '(ninguno visible)'}`;
    });
    const parts = [];
    if (forms.length) parts.push('FORMULARIOS:\n' + forms.join('\n'));
    if (fields.length) parts.push('CAMPOS:\n' + fields.slice(0, 40).join('\n'));
    if (buttons.length) parts.push('BOTONES:\n' + buttons.slice(0, 35).join('\n'));
    if (links.length) parts.push('ENLACES:\n' + links.slice(0, 28).join('\n'));
    if (others.length) parts.push('OTROS INTERACTIVOS:\n' + others.slice(0, 15).join('\n'));
    return parts.join('\n\n').slice(0, 4600);
  }
  function collectAlerts() {
    const els = [...document.querySelectorAll('[role=alert], .error, .alert, .invalid-feedback, [aria-invalid="true"]')]
      .filter(isVisible).slice(0, 6);
    return els.map(e => trim(e.innerText || labelOf(e), 90)).filter(Boolean).join(' | ').slice(0, 400);
  }
  function collectCtx() {
    return {
      url: location.href,
      title: document.title,
      selection: trim(String(getSelection() || ''), 1500),
      excerpt: trim((document.querySelector('main, article')?.innerText || document.body?.innerText || ''), 3800),
      domSummary: summarizeDom(),
      scroll: Math.round(scrollY) + '/' + Math.max(0, Math.round((document.documentElement.scrollHeight || 0) - innerHeight)) + 'px',
      alerts: collectAlerts(),
    };
  }

  // ---- resolución robusta de elementos ----
  function queryAll(selector) {
    let out = [];
    try { out = [...document.querySelectorAll(selector)]; } catch {}
    if (!out.length) {
      for (const fr of document.querySelectorAll('iframe')) {
        try { const d = fr.contentDocument; if (d) { out = [...d.querySelectorAll(selector)]; if (out.length) break; } } catch {}
      }
    }
    return out;
  }
  function findByText(text, { fieldsToo = false } = {}) {
    const q = norm(text);
    if (!q) return null;
    const cands = allInteractive(document).filter(isVisible);
    let best = null, bestScore = 0;
    for (const el of cands) {
      const tag = el.tagName.toLowerCase();
      const isField = tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
      if (isField && !fieldsToo) continue;
      const lb = norm(labelOf(el));
      if (!lb) continue;
      let score = 0;
      if (lb === q) score = 4;
      else if (lb.startsWith(q)) score = 3;
      else if (lb.includes(q)) score = 2;
      else if (q.includes(lb) && lb.length > 3) score = 1;
      if (score > bestScore) { bestScore = score; best = el; if (score === 4) break; }
    }
    return best;
  }
  function resolveOnce(a, { fieldsToo = false } = {}) {
    if (a.id) {
      const el = queryAll(`[data-bytgon-id="${CSS.escape(String(a.id))}"]`)[0];
      if (el) return { el, how: 'id ' + a.id };
    }
    if (a.selector) {
      const el = queryAll(a.selector).find(isVisible) || queryAll(a.selector)[0];
      if (el) return { el, how: 'selector' };
    }
    if (a.text) {
      const el = findByText(a.text, { fieldsToo });
      if (el) return { el, how: 'texto “' + trim(a.text, 30) + '”' };
    }
    // último recurso: el "selector" en realidad era texto visible
    if (a.selector && !a.text && /[ áéíóúñ]|^[^.#\[]/i.test(a.selector) && !/[>~+:]/.test(a.selector)) {
      const el = findByText(a.selector, { fieldsToo });
      if (el) return { el, how: 'texto (desde selector)' };
    }
    return null;
  }
  async function resolveEl(a, { fieldsToo = false, wait = 6500 } = {}) {
    let r = resolveOnce(a, { fieldsToo });
    const t0 = Date.now();
    while (!r && Date.now() - t0 < wait) { await sleep(240); r = resolveOnce(a, { fieldsToo }); }
    return r;
  }

  // ---- primitivas de interacción ----
  /** Dispara una tecla. Devuelve true si la PÁGINA la atendió (canceló el suceso): sirve para no enviar dos veces. */
  function fireKey(el, key) {
    const map = {
      Enter: { key: 'Enter', code: 'Enter', keyCode: 13 }, Tab: { key: 'Tab', code: 'Tab', keyCode: 9 }, Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
      ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 }, ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 }, ' ': { key: ' ', code: 'Space', keyCode: 32 }
    };
    const k = map[key] || { key, code: key, keyCode: (key.charCodeAt && key.charCodeAt(0)) || 0 };
    let atendida = false;
    for (const type of ['keydown', 'keypress', 'keyup']) {
      try { if (!el.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, ...k }))) atendida = true; } catch {}
    }
    return atendida;
  }
  /* ── de la 2.1, sin cambios ── */
  function setNativeValue(el, value) {
    const tag = el.tagName;
    if (el.isContentEditable) {
      el.focus();
      try { document.execCommand('selectAll', false, null); document.execCommand('insertText', false, value); }
      catch { el.textContent = value; }
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      return;
    }
    const proto = tag === 'TEXTAREA' ? HTMLTextAreaElement.prototype
      : tag === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    el.focus();
    try { el.select && el.select(); } catch {}
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    try { fireKey(el, String(value).slice(-1) || 'a'); } catch {}
  }
  function flash(el) {
    try { el.classList.add('bytgon-highlight'); setTimeout(() => el.classList.remove('bytgon-highlight'), 1200); } catch {}
  }
  function clickWillNavigate(el) {
    try {
      const a = el.closest && el.closest('a[href]');
      if (a) {
        const href = a.getAttribute('href') || '';
        if (a.target === '_blank') return false;
        if (href && !href.startsWith('#') && !/^javascript:/i.test(href)) return true;
      }
      const form = el.closest && el.closest('form');
      if (form && (el.type === 'submit' || (el.tagName === 'BUTTON' && (el.type || 'submit') === 'submit'))) return true;
    } catch {}
    return false;
  }

  /* ── riesgo: ¿esto pide un sí de la persona? ── */
  function formaSensible(form) {
    try { return !!form && (String(form.method || '').toLowerCase() === 'post' || !!form.querySelector('input[type=password], input[autocomplete^="cc-"]')); } catch { return false; }
  }
  function esEnvio(el) { try { const f = el.closest && el.closest('form'); return !!(f && (el.type === 'submit' || (el.tagName === 'BUTTON' && (el.type || 'submit') === 'submit')) && formaSensible(f)); } catch { return false; } }
  function etiquetaDeEnvio(form) { try { const b = form.querySelector('button[type=submit], input[type=submit], button:not([type])'); return b ? labelOf(b) : ''; } catch { return ''; } }
  /** Si la acción pide permiso y no lo trae, NO se hace: se contesta «pide permiso» y la guardia pregunta a la persona. */
  function pidePermiso(a, el, res, extra) {
    if (a.confirmed) return false;
    const etiqueta = extra && extra.etiqueta != null ? extra.etiqueta : labelOf(el);
    const r = R.de((extra && extra.tipo) || a.type, etiqueta, extra || {});
    if (!r) return false;
    res.needs = 'confirmar'; res.risk = r; res.label = trim(etiqueta, 80); res.sitio = location.host; res.preview = 'pide tu permiso (' + r + ')';
    return true;
  }
  /* ── de la 2.1, con el permiso por riesgo, un solo envío y la parada ── */
  // ---- ejecutor de UNA acción de página ----
  async function runAction(a) {
    const res = { type: a.type, id: a.id, selector: a.selector, text: a.text, value: a.value, label: a.label, ok: false, error: '', preview: '', willNavigate: false, deferred: null };
    try {
      switch (a.type) {
        case 'click': {
          const r = await resolveEl(a);
          if (!r) throw new Error('No encontré el elemento (id/selector/texto). Usa el mapa DOM actualizado.');
          r.el.scrollIntoView({ behavior: 'auto', block: 'center' });
          flash(r.el);
          /* ¿envía, paga, borra, publica o toca tu sesión? → no se hace sin un sí tuyo */
          if (pidePermiso(a, r.el, res, { enviara: esEnvio(r.el) })) break;
          res.preview = 'clic por ' + r.how;
          if (clickWillNavigate(r.el)) {
            res.willNavigate = true;
            res.preview += ' (navegará)';
            res.deferred = () => { try { r.el.click(); } catch {} };
          } else {
            r.el.click();
          }
          res.ok = true; break;
        }
        case 'fill': case 'type': {
          const r = await resolveEl(a, { fieldsToo: true });
          if (!r) throw new Error('No encontré el campo (id/selector/texto/placeholder).');
          const el = r.el;
          el.scrollIntoView({ behavior: 'auto', block: 'center' });
          flash(el);
          if ((el.type === 'password' || a.enter) && pidePermiso(a, el, res, { clave: el.type === 'password', enviara: !!(a.enter && el.closest && formaSensible(el.closest('form'))), etiqueta: '' })) break;
          if (el.tagName === 'SELECT') { await doSelect(el, a.value); res.preview = 'select vía ' + r.how; }
          else if (el.type === 'checkbox' || el.type === 'radio') { await doCheck(el, a.value !== false && a.value !== 'false'); res.preview = 'check vía ' + r.how; }
          else { setNativeValue(el, String(a.value ?? '')); res.preview = 'escrito vía ' + r.how; }
          if (a.enter) {
            await sleep(120);
            const form = el.closest && el.closest('form');
            let enviado = false; const visto = () => { enviado = true; };
            if (form) form.addEventListener('submit', visto, { capture: true, once: true });
            const atendida = fireKey(el, 'Enter');
            await sleep(150);
            if (form) form.removeEventListener('submit', visto, { capture: true });
            /* UN solo envío: si la página ya atendió el Enter (lo canceló para enviarlo ella, o envió el formulario), no se envía otra vez */
            if (form && !atendida && !enviado && form.isConnected) { res.willNavigate = true; res.deferred = () => { try { if (form.requestSubmit) form.requestSubmit(); else form.submit(); } catch {} }; res.preview += ' + Enter (envía el formulario)'; }
            else res.preview += (atendida || enviado) ? ' + Enter (la página lo ha atendido)' : ' + Enter';
          }
          res.ok = true; break;
        }
        case 'select': {
          const r = await resolveEl(a, { fieldsToo: true });
          if (!r) throw new Error('No encontré el <select>.');
          flash(r.el);
          await doSelect(r.el, a.value);
          res.ok = true; res.preview = 'opción elegida: ' + trim(r.el.selectedOptions?.[0]?.text || a.value, 50);
          break;
        }
        case 'check': {
          const r = await resolveEl(a, { fieldsToo: true });
          if (!r) throw new Error('No encontré el checkbox/radio.');
          flash(r.el);
          await doCheck(r.el, a.value !== false && a.value !== 'false');
          res.ok = true; res.preview = 'estado=' + r.el.checked;
          break;
        }
        case 'press': {
          let target = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
          if (a.selector || a.id || a.text) { const r = await resolveEl(a, { fieldsToo: true, wait: 2500 }); if (r) target = r.el; }
          target = target || document.body;
          fireKey(target, a.key || 'Enter');
          res.ok = true; res.preview = 'tecla ' + (a.key || 'Enter');
          break;
        }
        case 'submit': {
          const r = a.selector || a.id ? await resolveEl(a, { fieldsToo: true, wait: 3000 }) : { el: document.querySelector('form'), how: 'primer form' };
          const form = r?.el ? (r.el.tagName === 'FORM' ? r.el : r.el.closest('form')) : null;
          if (!form) throw new Error('No encontré el formulario.');
          flash(form);
          if (pidePermiso(a, form, res, { tipo: formaSensible(form) ? 'submit' : 'click', etiqueta: etiquetaDeEnvio(form) })) break;
          res.ok = true; res.willNavigate = true; res.preview = 'enviando el formulario';
          res.deferred = () => { try { if (form.requestSubmit) form.requestSubmit(); else form.submit(); } catch {} };
          break;
        }
        case 'scroll': {
          const y = a.y === 'bottom' || a.y === undefined ? document.body.scrollHeight : (a.y === 'top' ? 0 : +a.y || 0);
          window.scrollTo({ top: y, behavior: 'smooth' });
          await sleep(450);
          res.ok = true; res.preview = 'scroll → ' + Math.round(y);
          break;
        }
        case 'scroll_into_view': {
          const r = await resolveEl(a, { fieldsToo: true });
          if (!r) throw new Error('No encontré el elemento.');
          r.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          flash(r.el);
          await sleep(420);
          res.ok = true; res.preview = 'a la vista vía ' + r.how;
          break;
        }
        case 'wait': {
          await sleep(Math.min(12000, Math.max(50, +a.ms || 600)));
          res.ok = true; res.preview = (+a.ms || 600) + 'ms';
          break;
        }
        case 'wait_for': {
          const timeout = Math.min(20000, Math.max(500, +a.timeout || 8000));
          const r = await resolveEl({ selector: a.selector, text: a.text, id: a.id }, { fieldsToo: true, wait: timeout });
          if (!r) throw new Error('Timeout ' + timeout + 'ms esperando “' + trim(a.selector || a.text || a.id, 50) + '”');
          flash(r.el);
          res.ok = true; res.preview = 'apareció vía ' + r.how;
          break;
        }
        case 'extract': {
          if (a.what === 'page' || (!a.selector && !a.id && !a.text)) {
            res.preview = trim((document.querySelector('main, article')?.innerText || document.body?.innerText || ''), 6000);
          } else {
            let els = [];
            if (a.id) els = queryAll(`[data-bytgon-id="${CSS.escape(String(a.id))}"]`);
            if (!els.length && a.selector) els = queryAll(a.selector);
            if (!els.length && (a.text || a.selector)) { const one = findByText(a.text || a.selector, { fieldsToo: true }); if (one) els = [one]; }
            if (!els.length) throw new Error('extract: nada coincide.');
            res.preview = els.slice(0, 60).map(e => (e.innerText || e.value || '').trim()).filter(Boolean).join('\n---\n').slice(0, 6000);
          }
          res.ok = true;
          panelToolMsg('Leído:\n' + trim(res.preview, 700));
          break;
        }
        case 'note': {
          let data = a.data;
          if ((data === undefined || data === '') && (a.selector || a.id || a.text)) {
            const sub = await runAction({ type: 'extract', selector: a.selector, id: a.id, text: a.text });
            data = sub.preview;
          }
          res.ok = true; res.label = a.label || 'dato'; res.preview = trim(String(data ?? ''), 2200);
          panelToolMsg('Apuntado [' + res.label + ']: ' + trim(res.preview, 200));
          break;
        }
        case 'goto': {
          if (!a.url) throw new Error('goto sin url');
          res.ok = true; res.willNavigate = true; res.preview = 'navegando a ' + trim(a.url, 90);
          res.deferred = () => { try { location.href = a.url; } catch {} };
          break;
        }
        case 'done': { res.ok = true; res.preview = a.summary || ''; break; }
        default: throw new Error('Acción desconocida: ' + a.type);
      }
      await sleep(200);
    } catch (e) {
      res.ok = false;
      if (String(e && e.message) === PARADO) { res.stopped = true; res.error = 'Parado.'; res.willNavigate = false; res.deferred = null; }
      else { res.error = String(e.message || e); panelToolMsg(res.type + ': ' + res.error); }
    }
    delete res.value; // no re-enviar valores largos
    if (a.value !== undefined) res.value = trim(a.value, 60);
    return res;
  }
  /* ── de la 2.1, sin cambios ── */
  async function doSelect(el, value) {
    const v = String(value ?? '');
    let opt = [...el.options].find(o => o.value === v);
    if (!opt) opt = [...el.options].find(o => norm(o.text) === norm(v));
    if (!opt) opt = [...el.options].find(o => norm(o.text).includes(norm(v)));
    if (!opt) throw new Error('No hay opción “' + trim(v, 40) + '” en el select.');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (setter) setter.call(el, opt.value); else el.value = opt.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  async function doCheck(el, want) {
    if (!!el.checked !== !!want) { el.click(); await sleep(80); }
    if (!!el.checked !== !!want) {
      el.checked = !!want;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  /* ==================== 3. LO QUE PIDE EL FONDO ==================== */
  const _hechas = new Map();                  /* identificador → resultado (las últimas 80): lo ya hecho NO se repite */
  const _pendientes = [];                     /* acciones esperando turno (lo normal es que no haya ninguna: el fondo manda de una en una) */
  let _ocupada = false;
  function recordar(id, r) { _hechas.set(id, r); if (_hechas.size > 80) _hechas.delete(_hechas.keys().next().value); }
  async function turno() {
    if (_ocupada) return; _ocupada = true;
    while (_pendientes.length) {
      const { id, action, responder } = _pendientes.shift();
      if (_hechas.has(id)) { responder({ ok: true, result: { ..._hechas.get(id), repeated: true } }); continue; }
      _acc = { id, cortada: false };
      const r = await runAction(action);
      const cortada = _acc.cortada; _acc = null;
      const lanzar = r.deferred; delete r.deferred;
      if (cortada) { r.ok = false; r.stopped = true; r.willNavigate = false; if (!r.error) r.error = 'Parado.'; }
      recordar(id, r); hudStep(r);
      responder({ ok: true, result: r });
      if (lanzar && !cortada) setTimeout(() => { try { lanzar(); } catch {} }, 60);   /* la navegación sale DESPUÉS de contestar; si se paró, no sale */
    }
    _ocupada = false;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    switch (msg.type) {
      case 'ping': sendResponse({ pong: true, v: VERSION }); return;
      case 'collect-ctx': try { sendResponse({ ok: true, ctx: collectCtx() }); } catch (e) { sendResponse({ ok: false, error: String(e.message || e) }); } return;
      case 'execute-action': {
        const id = String(msg.id || '');
        if (!id || !msg.action) { sendResponse({ ok: false, error: 'sin-identificador' }); return; }
        if (_hechas.has(id)) { sendResponse({ ok: true, result: { ..._hechas.get(id), repeated: true } }); return; }
        if (_acc && _acc.id === id) { sendResponse({ ok: false, busy: true }); return; }   /* esa misma está en ello: no se arranca otra vez */
        _pendientes.push({ id, action: msg.action, responder: (r) => { try { sendResponse(r); } catch {} } });
        turno();
        return true;
      }
      case 'probe': {                             /* «¿qué fue de esta acción?» — para no repetir a ciegas tras un corte */
        const id = String(msg.id || '');
        sendResponse({ known: _hechas.has(id), result: _hechas.get(id) || null, busy: !!(_acc && _acc.id === id), loadedAt: CARGADA });
        return;
      }
      case 'halt': alto(); cerrarDuda('*'); sendResponse({ ok: true }); return;
      case 'ask-user': mostrarDuda(msg); sendResponse({ shown: true }); return;
      case 'ask-close': cerrarDuda(msg.id); sendResponse && sendResponse({ ok: true }); return;
      case 'bus-to-admin':
        /* hacia la página de tu panel (solo ella lo escucha de verdad). A una web cualquiera no le sirve de nada: no lleva secretos. */
        try { window.postMessage({ source: 'bytgon-ext-bus', type: msg.kind, ...(msg.data || {}) }, location.origin); } catch {}
        sendResponse && sendResponse({ ok: true }); return;
      case 'task-event': onTaskEvent(msg); sendResponse && sendResponse({ ok: true }); return;
      case 'remote-history-update': onRemoteHistory(msg); sendResponse && sendResponse({ ok: true }); return;
      case 'toggle-pet': if (root) root.style.display = root.style.display === 'none' ? '' : 'none'; return;
      case 'open-chat': if (!hasNativePet) ensurePanel(true); return;
    }
  });

  /* ==================== 4. LA CARA: mascota, menú, mini-chat, aviso y preguntas ==================== */
  /* iconos de línea propios (24×24, trazo de 2): nada de emojis */
  const ICONOS = {
    chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
    cursor: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    camara: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    copiar: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    lineas: '<path d="M5 6h14M5 12h14M5 18h9"/>',
    casa: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
    ajustes: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    ocultar: '<path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.8M6.4 7.6A17 17 0 0 0 2 12s4 6 10 6c1.3 0 2.5-.3 3.6-.7"/>',
    parar: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>'
  };
  function ic(n) { return '<svg class="byt-ic" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICONOS[n] || '') + '</svg>'; }

  /* v256 · la mascota del panel se llama «bytgon-pet»; un panel anterior a la v256 la tiene con su nombre de antes */
  /* La interfaz de la extensión habla español en todas las webs. Las páginas de un Bytgon traen su propia capa de idiomas, que traduce lo
   * que ve pintado: con esta marca (la suya: data-i18n="no") deja en paz lo que es de la extensión, en vez de traducirlo a medias. Lo único
   * que la extensión pinta para el PANEL —el aviso de emparejar— no la lleva: ese sí está en el diccionario del panel. */
  const NO_TRADUCIR = 'data-i18n';
  const hasNativePet = !!(document.getElementById('bytgon-pet') || document.getElementById(['nar', 'tion'].join('') + '-dragon'));
  let root = null, menu = null, panel = null, hud = null, duda = null;
  let msgs, input, sendBtn, sub, stopBtn;
  let _lastPaintFp = '';

  function panelToolMsg(text) {
    if (!panel || !msgs) return;
    const out = document.createElement('div'); out.className = 'm tool'; out.setAttribute('translate', 'no'); out.textContent = text;
    msgs.appendChild(out); msgs.scrollTop = msgs.scrollHeight;
  }

  /* ── el aviso de tarea: en TODAS las pestañas, con «Parar» escrito y de 44 px ── */
  let _hudTaskId = null, _hudFuera = null;
  function ensureHud() {
    if (hud || hasNativePet) return hud;            /* en tu panel el aviso lo pinta el propio panel */
    hud = document.createElement('div'); hud.id = 'bytgon-hud'; hud.setAttribute('role', 'status'); hud.setAttribute('aria-live', 'polite'); hud.setAttribute(NO_TRADUCIR, 'no');
    hud.innerHTML = '<span class="pto" aria-hidden="true"></span><span class="txt"></span><button class="parar" type="button" aria-label="Parar a Bytgon: corta lo que esté haciendo en tu navegador">Parar</button>';
    hud.querySelector('.parar').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); alto(); alFondo({ type: 'cancel-task', why: 'botón Parar' }); hudShow('Parando…', null, 'fin'); });
    document.documentElement.appendChild(hud);
    return hud;
  }
  function hudShow(text, taskId, clase) {
    if (taskId) _hudTaskId = taskId;
    const h = ensureHud(); if (!h) return;
    clearTimeout(_hudFuera);
    h.querySelector('.txt').textContent = text;
    h.classList.toggle('fin', clase === 'fin'); h.classList.toggle('espera', clase === 'espera');
    h.querySelector('.parar').hidden = clase === 'fin';
    h.classList.add('show');
  }
  function hudHide() { if (hud) hud.classList.remove('show'); }
  function hudStep(r) { if (r && r.type) hudShow((r.ok ? 'Hecho: ' : (r.needs ? 'Pide permiso: ' : 'No pudo: ')) + r.type + (r.id ? ' ' + r.id : ''), _hudTaskId); }

  const FINAL = { hecha: 'Tarea terminada', vacia: 'Terminó sin hacer nada en la página', parada: 'Parado: no hace nada más', fallo: 'No ha podido seguir' };
  function onTaskEvent(ev) {
    const mine = MY_TAB_ID == null || ev.tabId === MY_TAB_ID || ev.tabId == null;
    const abierto = mine && panel && panel.classList.contains('open');
    const ronda = ev.round ? ' · ronda ' + ev.round + ' de ' + ev.max : '';
    if (ev.kind === 'empieza') { hudShow('Bytgon está trabajando en tu navegador', ev.taskId); if (root) root.classList.add('working'); if (stopBtn) stopBtn.hidden = false; }
    else if (ev.kind === 'pensando') { hudShow('Bytgon está pensando el siguiente paso' + ronda, ev.taskId); if (root) root.classList.add('working'); if (abierto && sub) sub.textContent = 'Pensando' + ronda; }
    else if (ev.kind === 'paso') { hudShow('Bytgon está ' + (ev.text || 'trabajando') + ronda, ev.taskId); if (abierto && sub) sub.textContent = (ev.text || 'trabajando') + ronda; }
    else if (ev.kind === 'esperandote') { hudShow('Bytgon está ' + (ev.text || 'esperándote'), ev.taskId, 'espera'); if (abierto && sub) sub.textContent = ev.text || 'esperándote'; }
    else if (ev.kind === 'captura' && abierto && ev.dataUrl) { const w = addMsg('tool', 'Captura:'); const img = document.createElement('img'); img.src = ev.dataUrl; img.alt = 'Captura de la pestaña'; w.appendChild(img); }
    else if (FINAL[ev.kind]) {
      if (root) root.classList.remove('working');
      if (stopBtn) stopBtn.hidden = true;
      cerrarDuda('*');
      hudShow(FINAL[ev.kind] + (ev.text && ev.kind !== 'parada' ? ': ' + trim(ev.text, 80) : ''), null, 'fin');
      _hudFuera = setTimeout(hudHide, 6000);
      if (abierto && sub) sub.textContent = FINAL[ev.kind];
    }
  }

  /* ── una pregunta a la persona (repetición o permiso): dos botones grandes; la respuesta va al fondo ── */
  let _dudaId = '';
  function cerrarDuda(id) { if (duda && (id === '*' || id === _dudaId)) { try { duda.remove(); } catch {} duda = null; _dudaId = ''; } }
  function mostrarDuda(q) {
    if (hasNativePet) return;                       /* en tu panel la pregunta la enseña el propio panel */
    if (duda && _dudaId === q.id) return;           /* la misma pregunta otra vez: ya está en pantalla */
    cerrarDuda('*'); _dudaId = String(q.id || '');
    duda = document.createElement('div'); duda.id = 'bytgon-duda'; duda.setAttribute(NO_TRADUCIR, 'no');
    duda.innerHTML = '<div class="tarjeta" role="alertdialog" aria-modal="true" aria-labelledby="bytDudaT" aria-describedby="bytDudaD"><h4 id="bytDudaT"></h4><p id="bytDudaD"></p><div class="fila"><button type="button" class="no"></button><button type="button" class="si"></button></div></div>';
    duda.querySelector('#bytDudaT').textContent = q.titulo || 'Bytgon pregunta';
    duda.querySelector('#bytDudaD').textContent = q.texto || '';
    const bn = duda.querySelector('.no'), bs = duda.querySelector('.si'); bn.textContent = q.no || 'No'; bs.textContent = q.si || 'Sí';
    const id = _dudaId, contestar = (yes) => { cerrarDuda(id); alFondo({ type: 'user-answer', id, yes }); };
    bn.addEventListener('click', () => contestar(false)); bs.addEventListener('click', () => contestar(true));
    duda.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); contestar(false); } }, true);
    document.documentElement.appendChild(duda);
    try { bn.focus(); } catch {}                    /* el foco nace en «No»: un Enter sin mirar nunca da permiso */
  }

  function onRemoteHistory(msg) {
    if (!Array.isArray(msg.messages)) return;
    if (!panel || !panel.classList.contains('open') || !msgs) return;
    const fp = msg.messages.length + ':' + trim(msg.messages.slice(-1)[0]?.content, 60);
    if (fp === _lastPaintFp) return;
    _lastPaintFp = fp;
    repaint(msg.messages);
  }
  function repaint(lista) {
    msgs.textContent = ''; _aireEl = null;
    lista.slice(-70).forEach((m) => {
      if (m.meta && m.meta.synthetic) return;       /* las observaciones internas no son conversación */
      addMsg(m.role === 'user' ? 'user' : (m.role === 'assistant' ? 'assistant' : 'system'), String(m.content || ''));
    });
    if (_aire && _aire.fin && yaEnElHilo(_aire.texto)) _aire = null;     /* la respuesta ya ha llegado por el hilo: no se pinta dos veces */
    ponAire();
  }
  /* ── lo que el mini-chat tiene «en el aire» ──────────────────────────────────────────────────────────────
   * El hilo se repinta ENTERO cada vez que la extensión reparte el historial, y eso pasa también al apuntar lo que acabas de escribir.
   * Lo que no es historial —los puntos suspensivos mientras piensa, o el aviso de por qué no ha podido contestar— se quedaba fuera:
   * la respuesta (o el error) se escribía en una burbuja que ya no estaba en pantalla, y con el panel cerrado no se llegaba a leer
   * «Abre tu panel…». Ahora vive aparte y se vuelve a poner al final después de cada repintado.
   * Una RESPUESTA (fin: true) se quita en cuanto el hilo la trae —el fondo la apunta en el historial—: da igual qué llegue antes, si la
   * respuesta o el reparto del historial; nunca sale dos veces y nunca se pierde. */
  let _aire = null, _aireEl = null;               /* { clase, texto, fin? } · su burbuja */
  function ponAire() {
    if (_aireEl && _aireEl.isConnected) _aireEl.remove();
    _aireEl = (_aire && msgs) ? addMsg(_aire.clase, _aire.texto) : null;
  }
  /* ¿ha llegado ya por el hilo lo que el agente acaba de contestar? Se mira lo que hay DESPUÉS de lo último que escribió la persona
     (así, dos respuestas iguales seguidas —«Voy.» y otra vez «Voy.»— no se confunden) */
  function yaEnElHilo(texto) {
    const l = msgs ? Array.prototype.filter.call(msgs.children, (x) => x !== _aireEl) : [];
    for (let i = l.length - 1; i >= 0; i--) { const c = ' ' + l[i].className + ' '; if (c.indexOf(' user ') >= 0) return false; if (c.indexOf(' assistant ') >= 0 && l[i].textContent === texto) return true; }
    return false;
  }

  if (hasNativePet) return;                         /* en tu panel manda su propia mascota; el bus y las manos de arriba ya están puestos */

  /* ---------- mascota ---------- */
  root = document.createElement('div');
  root.id = 'bytgon-root'; root.setAttribute(NO_TRADUCIR, 'no');
  root.setAttribute('role', 'button'); root.setAttribute('tabindex', '0'); root.setAttribute('aria-label', 'Bytgon Companion: abrir el menú'); root.setAttribute('aria-haspopup', 'menu');
  root.innerHTML = '<div class="byt-stage"><div class="dragon-sprite"></div></div>';
  document.documentElement.appendChild(root);

  menu = document.createElement('div');
  menu.id = 'bytgon-menu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Bytgon Companion'); menu.setAttribute(NO_TRADUCIR, 'no');
  const OPC = [['chat', 'chat', 'Abrir el chat'], ['summarize', 'lineas', 'Resumir esta página'], ['cursor', 'cursor', 'Señalar un elemento'], ['capture', 'camara', 'Captura'],
    ['copy', 'copiar', 'Copiar el texto de la página'], ['home', 'casa', 'Abrir mi Bytgon'], ['settings', 'ajustes', 'Ajustes'], ['hide', 'ocultar', 'Ocultar a Bytgon']];
  menu.innerHTML = OPC.map((o) => '<button type="button" role="menuitem" data-act="' + o[0] + '">' + ic(o[1]) + '<span>' + o[2] + '</span></button>').join('');
  document.documentElement.appendChild(menu);

  function ensurePanel(open) {
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'bytgon-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Chat con Bytgon'); panel.setAttribute(NO_TRADUCIR, 'no');
      panel.innerHTML =
        '<header><div><div class="title">Bytgon</div><div class="sub" id="byt-sub" aria-live="polite">Listo</div></div>' +
        '<button type="button" id="byt-stop" class="parar" hidden aria-label="Parar a Bytgon: corta lo que esté haciendo en tu navegador">Parar</button>' +
        '<button type="button" id="byt-newconv" class="redondo" aria-label="Conversación nueva" title="Conversación nueva">' + ic('mas') + '</button>' +
        '<button type="button" id="byt-close" class="redondo" aria-label="Cerrar el chat" title="Cerrar">' + ic('x') + '</button></header>' +
        '<div id="bytgon-msgs" aria-live="polite"></div>' +
        '<div id="bytgon-actions">' +
        '<button type="button" data-quick="¿Qué puedes hacer en esta página?">Qué puedes hacer aquí</button>' +
        '<button type="button" data-quick="Resume el contenido principal de esta página.">Resumir</button>' +
        '<button type="button" data-quick="Saca los enlaces importantes de esta página.">Sacar enlaces</button></div>' +
        '<div id="bytgon-input"><textarea id="byt-text" rows="1" aria-label="Escribe a Bytgon" placeholder="Pídele algo a Bytgon…"></textarea><button type="button" id="byt-send">Enviar</button></div>';
      document.documentElement.appendChild(panel);
      wirePanel();
    }
    if (open) openPanel();
    return panel;
  }

  /* ---------- el dibujo: LA MISMA mascota que el chat de tu Bytgon (c2 · v281) ----------
   * Antes: el dragón de la casa con una paleta FIJA, a otro ritmo (1,4 s) y a otro tamaño que en el panel, y nunca tu dibujo del Pixel Lab.
   * Ahora: lo que tu panel le dijo a la extensión (el dragón con TUS colores, o tu dibujo), pintado con el pintor único (pintor.js): una
   * tira en un <canvas> que mueve el navegador — ni temporizadores ni cambios en la página mientras se mueve, ni una hoja de estilos que la
   * web pueda bloquear. Sin nada guardado todavía (recién instalada, sin emparejar) o guardado por OTRO Bytgon que el emparejado ahora,
   * el dragón de la casa con sus colores de fábrica. Si a esta pestaña no le llegó el pintor (inyección suelta), se pinta como antes. */
  let _mascota = null, _sitioLienzo = '';
  function renderSprite(guardada) {
    try {
      if (guardada !== undefined) _mascota = guardada;
      const MM = window.BytgonMascota, PP = window.BytgonPintor, lienzo = root.querySelector('.dragon-sprite');
      if (!lienzo) return;
      let desc = null, dib = null;
      if (MM && PP) {
        if (_mascota && _mascota.desc) { const v = MM.valida(_mascota.desc); if (v.ok) desc = v.desc; }      /* lo guardado se vuelve a mirar antes de pintarlo */
        if (!desc) desc = MM.descriptor({});
        dib = MM.dibujo(desc, window.__DRAGON_FRAMES__);
        if (!dib) { desc = MM.descriptor({}); dib = MM.dibujo(desc, window.__DRAGON_FRAMES__); }
      }
      if (dib) {
        const lado = MM.LADO || 99, hueco = Math.max(0, ((root.offsetWidth || 110) - lado) / 2);
        const css = 'position:absolute;left:' + hueco + 'px;top:' + hueco + 'px;width:' + lado + 'px;height:' + lado + 'px;pointer-events:none;background:transparent';
        if (css !== _sitioLienzo) { lienzo.style.cssText = css; _sitioLienzo = css; }
        const r = PP.pinta(lienzo, dib, { M: MM, escala: MM.ESCALA, huella: MM.huella(desc) });
        if (r && r.ok) { const viejo = document.getElementById('bytgon-sprite-css'); if (viejo) viejo.remove(); return; }
        PP.quita(lienzo);
      }
      if (_sitioLienzo) { lienzo.style.cssText = ''; _sitioLienzo = ''; }
      spriteDeAntes();
    } catch (e) { console.warn('[Bytgon] no se pudo pintar la mascota', e); }
  }
  /* la mascota guardada vale solo si la dejó el Bytgon con el que la extensión está emparejada AHORA */
  function leeMascota() {
    try {
      chrome.storage.local.get(['mascota', 'apiBase'], (o) => {
        void chrome.runtime.lastError; o = o || {};
        let base = ''; try { base = new URL(String(o.apiBase || '')).origin; } catch {}
        renderSprite(o.mascota && base && o.mascota.de === base ? o.mascota : null);
      });
    } catch (e) { renderSprite(null); }
  }
  renderSprite(null);
  leeMascota();
  try {
    /* cuando tu panel cambia los colores o el dibujo (o cambias de Bytgon), cada pestaña se entera sola: nadie la sondea */
    chrome.storage.onChanged.addListener((c, zona) => { if (zona === 'local' && c && (c.mascota || c.apiBase)) leeMascota(); });
    window.addEventListener('resize', () => renderSprite(), { passive: true });      /* si cambia la densidad de la pantalla; pintar lo mismo no toca nada */
    const mq = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)'); if (mq && mq.addEventListener) mq.addEventListener('change', () => renderSprite());
  } catch (e) { /* sin almacén: se queda el dragón de la casa */ }

  /* ---------- como se pintaba hasta la 2.2 (dos fotogramas con sombras y una animación de CSS): solo de reserva ---------- */
  function spriteDeAntes() {
    try {
      if (document.getElementById('bytgon-sprite-css')) return;
      const FRAMES = window.__DRAGON_FRAMES__; if (!FRAMES) return;
      const PAL = { primary: '#03a9f4', mid: '#2196f3', dark: '#3f51b5', cyan: '#00bcd4', accent: '#ffc107', accent2: '#ff9800', white: '#ffffff', outline: '#000010' };
      const apply = (t) => t.replaceAll('{{C_PRIMARY}}', PAL.primary).replaceAll('{{C_MID}}', PAL.mid).replaceAll('{{C_DARK}}', PAL.dark).replaceAll('{{C_CYAN}}', PAL.cyan)
        .replaceAll('{{C_ACCENT}}', PAL.accent).replaceAll('{{C_ACCENT2}}', PAL.accent2).replaceAll('{{C_WHITE}}', PAL.white).replaceAll('{{C_OUTLINE}}', PAL.outline);
      const st = document.createElement('style'); st.id = 'bytgon-sprite-css';
      st.textContent = '@keyframes bytgonAleteo{0%,50%{box-shadow:' + apply(FRAMES.f1) + '}50.01%,100%{box-shadow:' + apply(FRAMES.f2 || FRAMES.f1) + '}}' +
        '#bytgon-root .dragon-sprite{position:absolute;left:0;top:0;width:10px;height:10px;background:transparent;transform:translate3d(2px,2px,0) scale(.6);transform-origin:0 0;pointer-events:none;animation:bytgonAleteo 1.4s steps(1,end) infinite}' +
        '@media (prefers-reduced-motion:reduce){#bytgon-root .dragon-sprite{animation:none;box-shadow:' + apply(FRAMES.f1) + '}}';
      (document.head || document.documentElement).appendChild(st);
    } catch (e) { console.warn('[Bytgon] no se pudo pintar la mascota', e); }
  }

  /* ── de la 2.1 (arrastrar, menú, modo de señalar), con los textos sin emojis ── */
  /* ---------- drag + click ---------- */
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, ox: root.offsetLeft, oy: root.offsetTop, moved: false, t: Date.now() };
    root.setPointerCapture(e.pointerId);
    const r = root.getBoundingClientRect();
    root.style.right = 'auto'; root.style.bottom = 'auto';
    root.style.left = r.left + 'px'; root.style.top = r.top + 'px';
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; root.classList.add('dragging'); }
    root.style.left = Math.max(0, Math.min(window.innerWidth - 110, drag.ox + dx)) + 'px';
    root.style.top = Math.max(0, Math.min(window.innerHeight - 110, drag.oy + dy)) + 'px';
  });
  root.addEventListener('pointerup', () => {
    root.classList.remove('dragging');
    const wasClick = drag && !drag.moved && (Date.now() - drag.t) < 350;
    drag = null;
    if (wasClick) toggleMenu();
  });
  root.addEventListener('dblclick', (e) => { e.preventDefault(); enableCursorMode(); });

  function toggleMenu(force) {
    const open = force !== undefined ? force : !menu.classList.contains('open');
    if (open) {
      menu.classList.add('open');                               /* primero a la vista: así se coloca con su tamaño DE VERDAD (antes se suponía fijo) */
      const r = root.getBoundingClientRect(), mw = menu.offsetWidth || 260, mh = menu.offsetHeight || 400, W = innerWidth, H = innerHeight;
      /* a la izquierda de la mascota; si no cabe, a su derecha; y si tampoco (un teléfono: antes se salía entero por la derecha), encima
         de ella —o debajo—, pegado al borde. Nunca fuera de la pantalla. */
      let x = r.left - mw - 10, y = r.top - 20;
      if (x < 8) x = r.right + 10;
      if (x + mw > W - 8) { x = Math.min(r.right - mw, W - mw - 8); y = r.top - mh - 10; if (y < 8) y = r.bottom + 10; }
      if (y + mh > H - 8) y = H - mh - 8;
      menu.style.left = Math.max(8, x) + 'px'; menu.style.top = Math.max(8, y) + 'px';
    } else menu.classList.remove('open');
  }
  document.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target) && !root.contains(e.target)) menu.classList.remove('open');
  }, true);

  /* ---------- modo cursor ---------- */
  let cursorMode = false;
  function enableCursorMode() {
    if (cursorMode) return;
    cursorMode = true;
    document.body.style.cursor = 'crosshair';
    ensurePanel(true);
    addMsg('system', 'Modo de señalar: haz clic en cualquier elemento para enseñárselo a Bytgon (Esc para salir).');
    const onClick = (ev) => {
      if (root.contains(ev.target) || (panel && panel.contains(ev.target)) || menu.contains(ev.target)) return;
      ev.preventDefault(); ev.stopPropagation();
      const el = ev.target;
      buildRegistry();
      const bid = el.getAttribute('data-bytgon-id') || (el.closest('[data-bytgon-id]')?.getAttribute('data-bytgon-id')) || '';
      flash(el);
      send('He seleccionado este elemento de la página: ' + (bid ? '[' + bid + '] ' : '') + '`' + computeSelector(el) + '`\nTexto/valor: ' + trim(el.innerText || el.value || '', 200) + '\n¿Qué quieres hacer con él?');
      exitCursor();
    };
    const onKey = (ev) => { if (ev.key === 'Escape') exitCursor(); };
    function exitCursor() {
      cursorMode = false;
      document.body.style.cursor = '';
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      addMsg('system', 'Modo de señalar desactivado.');
    }
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  }
  function computeSelector(el) {
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1 && parts.length < 4 && n !== document.body) {
      let p = n.tagName.toLowerCase();
      if (n.className && typeof n.className === 'string') {
        const cl = n.className.trim().split(/\s+/).slice(0, 2).map(c => CSS.escape(c)).join('.');
        if (cl) p += '.' + cl;
      }
      parts.unshift(p);
      n = n.parentElement;
    }
    return parts.join(' > ');
  }

  root.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleMenu(); const b = menu.querySelector('button'); if (b) b.focus(); } });
  menu.addEventListener('keydown', (e) => {
    const bs = [...menu.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); toggleMenu(false); root.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
  });

  /* ---------- menú ---------- */
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act;
    menu.classList.remove('open');
    if (act === 'chat') ensurePanel(true);
    else if (act === 'cursor') enableCursorMode();
    else if (act === 'capture') {
      ensurePanel(true);
      alFondo({ type: 'capture-tab' }, (resp) => {
        if (resp?.ok && resp.dataUrl) { const w = addMsg('tool', 'Captura de la pestaña:'); const img = document.createElement('img'); img.src = resp.dataUrl; img.alt = 'Captura de la pestaña'; w.appendChild(img); }
        else addMsg('tool', 'No se pudo hacer la captura: ' + (resp?.error || 'el navegador no ha dado permiso para esta página.'));
      });
    }
    else if (act === 'copy') {
      const text = (document.body?.innerText || '').slice(0, 100000);
      navigator.clipboard.writeText(text).then(
        () => { ensurePanel(true); addMsg('system', 'Texto de la página copiado (' + text.length + ' caracteres).'); },
        (e2) => { ensurePanel(true); addMsg('tool', 'No se pudo copiar: ' + (e2 && e2.message ? e2.message : 'el navegador no lo ha permitido') + '.'); }
      );
    }
    else if (act === 'summarize') { ensurePanel(true); send('Resume el contenido principal de la página actual: ' + document.title); }
    else if (act === 'home') alFondo({ type: 'open-panel' }, (r) => { if (!r || !r.ok) { ensurePanel(true); addMsg('system', 'Esta extensión aún no está emparejada con tu Bytgon. Abre tu panel en una pestaña y acéptalo en la ventana de la extensión.'); } });
    else if (act === 'settings') alFondo({ type: 'open-options' });
    else if (act === 'hide') { root.style.display = 'none'; alFondo({ type: 'set-config', cfg: { hidden: true } }); }
  });

  /* ---------- mini-chat ---------- */
  function wirePanel() {
    msgs = panel.querySelector('#bytgon-msgs');
    input = panel.querySelector('#byt-text');
    sendBtn = panel.querySelector('#byt-send');
    sub = panel.querySelector('#byt-sub');
    stopBtn = panel.querySelector('#byt-stop');
    panel.querySelector('#byt-close').addEventListener('click', () => panel.classList.remove('open'));
    stopBtn.addEventListener('click', () => { alto(); alFondo({ type: 'cancel-task', why: 'botón Parar del chat' }); stopBtn.hidden = true; sub.textContent = 'Parando…'; });
    panel.querySelector('#byt-newconv').addEventListener('click', () => { alFondo({ type: 'new-conversation' }, () => { _aire = null; _aireEl = null; msgs.textContent = ''; _lastPaintFp = ''; addMsg('system', 'Conversación nueva.'); }); });
    panel.querySelectorAll('#bytgon-actions button').forEach((b) => { b.addEventListener('click', () => { input.value = b.dataset.quick; send(); }); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    sendBtn.addEventListener('click', () => send());
    alFondo({ type: 'get-task-state' }, (r) => { if (r?.task) { stopBtn.hidden = false; sub.textContent = 'Tarea en marcha (ronda ' + r.task.round + ' de ' + r.task.max + ')'; } });
  }
  function openPanel() { panel.classList.add('open'); loadHistory(); setTimeout(() => input && input.focus(), 100); }
  function addMsg(role, content) {
    const d = document.createElement('div'); d.className = 'm ' + role; d.setAttribute('translate', 'no'); d.textContent = content;      /* SIEMPRE como texto: nada de lo que llega se interpreta; y es conversación: no se traduce */
    msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight;
    return d;
  }
  function loadHistory() {
    if (msgs.children.length) return;
    alFondo({ type: 'load-remote-history' }, (remote) => {
      if (remote?.ok && Array.isArray(remote.messages) && remote.messages.length) { _lastPaintFp = remote.messages.length + ':' + trim(remote.messages.slice(-1)[0]?.content, 60); repaint(remote.messages); return; }
      addMsg('assistant', 'Hola, soy Bytgon. Puedo resumir esta página, sacar datos y hacer tareas en tu navegador paso a paso; lo que envíe o pague algo te lo pregunto antes, y me puedes parar cuando quieras. ¿Qué hacemos?');
    });
  }
  function send(text) {
    const value = (text ?? input.value).trim();
    if (!value) return;
    input.value = '';
    _aire = null; ponAire();                        /* un aviso anterior ya no viene a cuento */
    addMsg('user', value);
    sub.textContent = 'Pensando…'; sendBtn.disabled = true;
    _aire = { clase: 'assistant', texto: '…' }; ponAire();
    alFondo({ type: 'chat', text: value, ctx: collectCtx() }, (resp) => {
      if (resp && resp.ok) {
        const dicho = resp.reply || '(sin respuesta)';
        /* si el reparto del hilo ya ha traído la respuesta, no se pinta dos veces; si aún no, se queda a la vista hasta que llegue */
        _aire = yaEnElHilo(dicho) ? null : { clase: 'assistant', texto: dicho, fin: true };
        if (resp.taskId) { stopBtn.hidden = false; sub.textContent = 'Trabajando en la página…'; } else sub.textContent = 'Listo';
      } else {
        /* el PORQUÉ se queda a la vista (también si el hilo se repinta) hasta que escribas otra cosa */
        _aire = { clase: 'tool', texto: (resp && resp.error) || 'La extensión se ha reiniciado mientras pensaba. Vuelve a pedírmelo.' };
        sub.textContent = 'No se pudo';
      }
      ponAire();
      sendBtn.disabled = false; if (input) input.focus();
    });
  }

  chrome.storage.local.get('hidden', ({ hidden }) => { if (hidden) root.style.display = 'none'; });
  /* Al tocar o arrastrar la mascota, su sitio pasa a ser fijo en píxeles. Si después la ventana se estrecha (girar el teléfono, cambiar el
     tamaño), se quedaba FUERA de la pantalla hasta recargar: aquí se la devuelve dentro. Solo escribe si hace falta. */
  window.addEventListener('resize', () => {
    if (!root.style.left && !root.style.top) return;                 /* sigue en su esquina de fábrica (se coloca sola) */
    const r = root.getBoundingClientRect();
    const x = Math.max(0, Math.min(window.innerWidth - r.width, r.left)), y = Math.max(0, Math.min(window.innerHeight - r.height, r.top));
    if (Math.abs(x - r.left) > 0.5) root.style.left = x + 'px';
    if (Math.abs(y - r.top) > 0.5) root.style.top = y + 'px';
    if (menu.classList.contains('open')) menu.classList.remove('open');   /* el menú se colocó para el tamaño de antes */
  }, { passive: true });

  /* si esta pestaña carga en mitad de una tarea (tras navegar), refleja el estado y, si había una pregunta abierta, la vuelve a enseñar */
  alFondo({ type: 'get-task-state' }, (r) => {
    if (!r?.task) return;
    root.classList.add('working');
    hudShow('Bytgon está trabajando en tu navegador · ronda ' + r.task.round + ' de ' + r.task.max, r.task.id);
    if (r.task.question && (MY_TAB_ID == null || r.task.tabId === MY_TAB_ID)) mostrarDuda(r.task.question);
  });
})();

/* Bytgon Pixel Companion — content script v2.0 (Bytgon 46.6)
 *
 * Cambio de arquitectura: el bucle autónomo YA NO vive aquí (moría en cada
 * navegación). Este script es ahora un EJECUTOR + SENSOR fino y ultra-robusto
 * al servicio del motor de tareas del background:
 *
 *  - EJECUTOR DOM ROBUSTO: resuelve elementos por id estable [bN] del mapa,
 *    por selector CSS o por TEXTO VISIBLE (botones/enlaces/campos), con
 *    auto-espera (la web lenta ya no rompe pasos), escritura compatible con
 *    React/Vue (native setter + eventos), <select>, checkbox/radio, teclas
 *    (Enter/Tab/Escape/flechas), submit seguro y extracción de datos.
 *  - NAVEGACIÓN SEGURA: goto/submit/clicks-que-navegan responden PRIMERO al
 *    background (con willNavigate) y navegan DESPUÉS → el motor espera a que
 *    cargue la página nueva y continúa solo, sin que el usuario diga nada.
 *  - MAPA DOM CON IDS ESTABLES: cada elemento interactivo recibe
 *    data-bytgon-id="bN" y el modelo actúa con {"id":"bN"} — se acabaron los
 *    selectores inventados que fallaban.
 *  - BUS INSTANTÁNEO: en la pestaña del panel admin reenvía mensajes
 *    window ⇄ extensión en ambos sentidos → admin y mini-chat son LA MISMA
 *    conversación en tiempo real (milisegundos, sin esperar polling).
 *  - HUD DE TAREA: píldora en vivo (ronda, paso actual, botón ⏹ Detener) y
 *    el dragón brilla mientras trabaja, en TODAS las pestañas.
 */
(function () {
  if (window.__BYTGON_COMPANION_LOADED__) return;
  window.__BYTGON_COMPANION_LOADED__ = true;

  const log = (...a) => console.log('%c[Bytgon]', 'color:#7c4dff;font-weight:bold', ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const trim = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

  let MY_TAB_ID = null;
  try { chrome.runtime.sendMessage({ type: 'whoami' }, (r) => { void chrome.runtime.lastError; if (r && r.tabId) MY_TAB_ID = r.tabId; }); } catch {}

  /* ==================== 1. PUENTE DE EMPAREJADO + BUS (corre SIEMPRE, admin incluido) ==================== */
  function tryPairFromDom() {
    const cfg = window.__BYTGON_ADMIN_PAIR__;
    if (cfg && (cfg.apiBase || cfg.companionToken)) {
      try { chrome.runtime.sendMessage({ type: 'pair-from-admin', ...cfg }, () => void chrome.runtime.lastError); } catch {}
    }
  }
  /* v2.1 (Bytgon 224) · emparejar por primera vez (o con otro servidor) lo acepta la persona en la ventana de la extensión:
     se lo decimos aquí, una vez por página, con un aviso que se puede cerrar. */
  let _pairNoticed = false;
  function pairNotice() {
    if (_pairNoticed || document.getElementById('bytgonPairNotice')) return; _pairNoticed = true;
    try {
      const box = document.createElement('div'); box.id = 'bytgonPairNotice'; box.setAttribute('role', 'status');
      box.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483600;max-width:min(340px,calc(100vw - 24px));background:#0C1B33;color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:14px;padding:12px 40px 12px 14px;font:500 13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 10px 30px rgba(8,24,56,.35)';
      const t = document.createElement('div'); t.style.fontWeight = '700'; t.textContent = 'Bytgon Companion';
      const m = document.createElement('div'); m.textContent = 'Para emparejar la extensión con este Bytgon, pulsa su icono (verás un «1») y elige «Emparejar». Hazlo solo si este Bytgon es tuyo.';
      const x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Cerrar el aviso'); x.textContent = '×';
      x.style.cssText = 'position:absolute;top:6px;right:6px;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:#fff;font:700 18px/1 system-ui,sans-serif;cursor:pointer';
      x.addEventListener('click', () => box.remove());
      box.appendChild(t); box.appendChild(m); box.appendChild(x); (document.body || document.documentElement).appendChild(box);
      setTimeout(() => { try { box.remove(); } catch {} }, 45000);
    } catch {}
  }
  window.addEventListener('message', (ev) => {
    /* v2.1 (Bytgon 224) · solo mensajes de ESTA ventana (no de marcos ni de otras pestañas). Quién puede emparejar o mandar
       tareas lo decide el fondo de la extensión mirando de qué página viene de verdad el mensaje: aquí no se confía en nada. */
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.source === 'bytgon-admin-pair') {
      try {
        chrome.runtime.sendMessage({
          type: 'pair-from-admin',
          apiBase: d.apiBase, companionToken: d.companionToken,
          provider: d.provider, model: d.model,
          conversationId: d.conversationId, userKeys: d.userKeys
        }, (resp) => { void chrome.runtime.lastError; if (resp && resp.pending) pairNotice(); });
      } catch {}
    }
    // ★ BUS admin → extensión (mensajes nuevos, tareas delegadas, cancelaciones)
    if (d.source === 'bytgon-admin-bus' || d.source === 'bytgon-admin-relay') {
      try {
        chrome.runtime.sendMessage({
          type: 'bus-from-admin',
          kind: d.type || d.kind,
          convId: d.convId,
          messages: d.messages,
          task: d.task
        }, (resp) => {
          void chrome.runtime.lastError;
          if (d.replyTo) { try { window.postMessage({ source: 'bytgon-ext-bus', type: 'relay-ack', replyTo: d.replyTo, ok: !!(resp && resp.ok), taskId: resp && resp.taskId }, '*'); } catch {} }
        });
      } catch {}
    }
  });
  try { window.postMessage({ source: 'bytgon-companion', type: 'hello', v: '2.0' }, '*'); } catch {}
  tryPairFromDom();
  setTimeout(tryPairFromDom, 1500);
  setInterval(tryPairFromDom, 8000);

  /* ==================== 2. EJECUTOR + SENSOR (corre SIEMPRE, con o sin overlay) ==================== */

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
  function fireKey(el, key) {
    const map = {
      Enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
      Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
      Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
      ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
      ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
      ' ': { key: ' ', code: 'Space', keyCode: 32 },
    };
    const k = map[key] || { key, code: key, keyCode: (key.charCodeAt && key.charCodeAt(0)) || 0 };
    for (const type of ['keydown', 'keypress', 'keyup']) {
      try { el.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, ...k })); } catch {}
    }
  }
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
          res.preview = 'click vía ' + r.how;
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
          if (el.tagName === 'SELECT') { await doSelect(el, a.value); res.preview = 'select vía ' + r.how; }
          else if (el.type === 'checkbox' || el.type === 'radio') { await doCheck(el, a.value !== false && a.value !== 'false'); res.preview = 'check vía ' + r.how; }
          else { setNativeValue(el, String(a.value ?? '')); res.preview = 'escrito vía ' + r.how; }
          if (a.enter) {
            await sleep(120);
            fireKey(el, 'Enter');
            const form = el.closest && el.closest('form');
            if (form) { res.willNavigate = true; res.deferred = () => { try { if (form.requestSubmit) form.requestSubmit(); else form.submit(); } catch {} }; res.preview += ' + Enter (enviará)'; }
            else res.preview += ' + Enter';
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
          res.ok = true; res.willNavigate = true; res.preview = 'enviando formulario…';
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
          panelToolMsg('📋 EXTRAÍDO:\n' + trim(res.preview, 700));
          break;
        }
        case 'note': {
          let data = a.data;
          if ((data === undefined || data === '') && (a.selector || a.id || a.text)) {
            const sub = await runAction({ type: 'extract', selector: a.selector, id: a.id, text: a.text });
            data = sub.preview;
          }
          res.ok = true; res.label = a.label || 'dato'; res.preview = trim(String(data ?? ''), 2200);
          panelToolMsg('📝 Apuntado [' + res.label + ']: ' + trim(res.preview, 200));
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
      res.ok = false; res.error = String(e.message || e);
      panelToolMsg('⚠️ ' + res.type + ': ' + res.error);
    }
    delete res.value; // no re-enviar valores largos
    if (a.value !== undefined) res.value = trim(a.value, 60);
    return res;
  }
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

  /* ==================== 3. ROUTER DE MENSAJES DEL BACKGROUND ==================== */
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'ping') { sendResponse({ pong: true, v: '2.0' }); return; }

    if (msg.type === 'collect-ctx') {
      try { sendResponse({ ok: true, ctx: collectCtx() }); }
      catch (e) { sendResponse({ ok: false, error: String(e.message || e) }); }
      return;
    }

    if (msg.type === 'execute-actions') {
      (async () => {
        const results = [];
        const deferred = [];
        let willNavigate = false;
        for (const a of (msg.actions || [])) {
          const r = await runAction(a);
          if (r.deferred) { deferred.push(r.deferred); delete r.deferred; }
          results.push(r);
          hudStep(r);
          if (r.willNavigate) { willNavigate = true; break; } // el resto se replanifica tras cargar
        }
        try { sendResponse({ ok: true, results, willNavigate }); } catch {}
        if (deferred.length) setTimeout(() => deferred.forEach(fn => { try { fn(); } catch {} }), 60);
      })();
      return true;
    }

    if (msg.type === 'bus-to-admin') {
      // Reenvío instantáneo hacia la página (solo el admin lo escucha de verdad).
      try { window.postMessage({ source: 'bytgon-ext-bus', type: msg.kind, convId: msg.convId, messages: msg.messages }, '*'); } catch {}
      sendResponse && sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'task-event') { onTaskEvent(msg); sendResponse && sendResponse({ ok: true }); return; }

    if (msg.type === 'remote-history-update') { onRemoteHistory(msg); sendResponse && sendResponse({ ok: true }); return; }

    if (msg.type === 'toggle-pet') { if (root) root.style.display = root.style.display === 'none' ? '' : 'none'; return; }
    if (msg.type === 'open-chat') { ensurePanel(true); return; }
    if (msg.type === 'notice') {
      const badge = root && root.querySelector('.byt-badge');
      if (badge) { badge.classList.add('show'); setTimeout(() => badge.classList.remove('show'), 4000); }
      return;
    }
  });

  /* ==================== 4. OVERLAY (mascota + menú + panel + HUD) ==================== */
  /* v256 · la mascota del panel se llama «bytgon-pet»; un panel anterior a la v256 la tiene con su nombre de antes */
  const hasNativePet = !!(document.getElementById('bytgon-pet') || document.getElementById(['nar', 'tion'].join('') + '-dragon'));
  let root = null, menu = null, panel = null, hud = null;
  let msgs, input, sendBtn, sub, stopBtn;
  let _lastPaintFp = '';

  function panelToolMsg(text) {
    if (!panel || !msgs) return;
    const out = document.createElement('div');
    out.className = 'm tool';
    out.textContent = text;
    msgs.appendChild(out); msgs.scrollTop = msgs.scrollHeight;
  }

  function onTaskEvent(ev) {
    const mine = MY_TAB_ID == null || ev.tabId === MY_TAB_ID || ev.tabId == null;
    if (ev.kind === 'start') { hudShow('🐲 Trabajando: ' + trim(ev.goal, 60), ev.taskId); if (root) root.classList.add('working'); }
    if (ev.kind === 'round') { hudShow(`🤖 Ronda ${ev.round}/${ev.max}…`, ev.taskId); if (root) root.classList.add('working'); if (mine && panel && panel.classList.contains('open')) addMsg('system', `🤖 Ronda ${ev.round}/${ev.max}`); }
    if (ev.kind === 'step' && ev.step) {
      hudShow(`${ev.step.ok ? '✓' : '✗'} ${ev.step.type}${ev.step.id ? ' ' + ev.step.id : ''}`, ev.taskId);
      if (mine && panel && panel.classList.contains('open')) panelToolMsg(`${ev.step.ok ? '✓' : '✗'} ${ev.step.type}${ev.step.id ? ' ' + ev.step.id : (ev.step.selector ? ' ' + trim(ev.step.selector, 40) : '')}${ev.step.error ? ' — ' + trim(ev.step.error, 90) : (ev.step.preview ? ' → ' + trim(ev.step.preview, 90) : '')}`);
    }
    if (ev.kind === 'assistant' && mine && panel && panel.classList.contains('open')) addMsg('assistant', ev.text || '');
    if (ev.kind === 'screenshot' && mine && panel && panel.classList.contains('open')) {
      const wrap = addMsg('tool', '📸 Captura:');
      const img = document.createElement('img');
      img.src = ev.dataUrl; img.style.cssText = 'max-width:100%;border-radius:8px;margin-top:4px';
      wrap.appendChild(img);
    }
    if (ev.kind === 'done' || ev.kind === 'error' || ev.kind === 'cancelled') {
      if (root) root.classList.remove('working');
      hudShow(ev.kind === 'done' ? '✅ ' + (ev.summary ? trim(ev.summary, 70) : 'Tarea completada') : (ev.kind === 'error' ? '❌ ' + trim(ev.error, 70) : '⏹ Detenida'), null);
      setTimeout(hudHide, 5000);
      if (mine && panel && panel.classList.contains('open') && sub) sub.textContent = 'Listo';
    }
  }

  let _hudTaskId = null;
  function ensureHud() {
    if (hud || hasNativePet) return hud;
    hud = document.createElement('div');
    hud.id = 'bytgon-hud';
    hud.innerHTML = `<span class="txt"></span><button class="stop" title="Detener tarea">⏹</button>`;
    hud.querySelector('.stop').onclick = () => {
      try { chrome.runtime.sendMessage({ type: 'cancel-task', taskId: _hudTaskId, why: 'HUD' }, () => void chrome.runtime.lastError); } catch {}
    };
    document.documentElement.appendChild(hud);
    return hud;
  }
  function hudShow(text, taskId) {
    if (taskId) _hudTaskId = taskId;
    const h = ensureHud(); if (!h) return;
    h.querySelector('.txt').textContent = text;
    h.classList.add('show');
  }
  function hudHide() { if (hud) hud.classList.remove('show'); }

  function onRemoteHistory(msg) {
    if (!Array.isArray(msg.messages)) return;
    if (!panel || !panel.classList.contains('open') || !msgs) return;
    const fp = msg.messages.length + ':' + trim(msg.messages.slice(-1)[0]?.content, 60);
    if (fp === _lastPaintFp) return;
    _lastPaintFp = fp;
    repaint(msg.messages);
  }
  function repaint(remoteMsgs) {
    msgs.innerHTML = '';
    remoteMsgs.slice(-70).forEach(m => {
      const role = m.role === 'user' ? 'user' : (m.role === 'assistant' ? 'assistant' : 'system');
      addMsg(role, String(m.content || ''));
    });
  }

  if (hasNativePet) {
    log('panel admin detectado — overlay desactivado aquí, bus instantáneo ACTIVO');
    return; // el router/bus/executor de arriba ya quedó instalado
  }

  /* ---------- mascota ---------- */
  root = document.createElement('div');
  root.id = 'bytgon-root';
  root.innerHTML = `<div class="byt-stage"><div class="dragon-sprite"></div></div><span class="byt-badge">!</span>`;
  document.documentElement.appendChild(root);

  menu = document.createElement('div');
  menu.id = 'bytgon-menu';
  menu.innerHTML = `
    <button data-act="chat"><span class="ic">💬</span> Abrir chat</button>
    <button data-act="cursor"><span class="ic">🎯</span> Modo cursor</button>
    <button data-act="capture"><span class="ic">📸</span> Captura</button>
    <button data-act="copy"><span class="ic">📋</span> Copiar página</button>
    <button data-act="auto"><span class="ic">🤖</span> Automatizar esta web</button>
    <button data-act="summarize"><span class="ic">📝</span> Resumir página</button>
    <button data-act="newtab"><span class="ic">🌐</span> Abrir nueva pestaña…</button>
    <button data-act="settings"><span class="ic">⚙️</span> Ajustes</button>
    <button data-act="hide"><span class="ic">👋</span> Ocultar Bytgon</button>`;
  document.documentElement.appendChild(menu);

  function ensurePanel(open) {
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'bytgon-panel';
      panel.innerHTML = `
        <header>
          <div>
            <div class="title">Bytgon 🐲</div>
            <div class="sub" id="byt-sub">Listo</div>
          </div>
          <button id="byt-stop" title="Detener tarea en curso" style="display:none">⏹</button>
          <button id="byt-newconv" title="Nueva conversación">＋</button>
          <button id="byt-close" title="Cerrar">✕</button>
        </header>
        <div id="bytgon-msgs"></div>
        <div id="bytgon-actions">
          <button data-quick="¿Qué puedes hacer en esta página?">Qué puedes hacer aquí</button>
          <button data-quick="Resume el contenido principal de esta página.">Resumir</button>
          <button data-quick="Extrae todos los enlaces importantes.">Extraer enlaces</button>
          <button data-quick="Automatiza: rellena el primer formulario que veas con datos de prueba y envíalo.">Auto-rellenar</button>
        </div>
        <div id="bytgon-input">
          <textarea id="byt-text" placeholder="Pídele algo a Bytgon… (Enter para enviar)"></textarea>
          <button id="byt-send">Enviar</button>
        </div>`;
      document.documentElement.appendChild(panel);
      wirePanel();
    }
    if (open) openPanel();
    return panel;
  }

  /* ---------- sprite pixel (idéntico al BytgonPet del admin) ---------- */
  function renderSprite() {
    try {
      const FRAMES = window.__DRAGON_FRAMES__;
      if (!FRAMES) return;
      const PAL = {
        primary: '#03a9f4', mid: '#2196f3', dark: '#3f51b5', cyan: '#00bcd4',
        accent: '#ffc107', accent2: '#ff9800', white: '#ffffff', outline: '#000010'
      };
      const apply = (t) => t.replaceAll('{{C_PRIMARY}}', PAL.primary).replaceAll('{{C_MID}}', PAL.mid)
        .replaceAll('{{C_DARK}}', PAL.dark).replaceAll('{{C_CYAN}}', PAL.cyan)
        .replaceAll('{{C_ACCENT}}', PAL.accent).replaceAll('{{C_ACCENT2}}', PAL.accent2)
        .replaceAll('{{C_WHITE}}', PAL.white).replaceAll('{{C_OUTLINE}}', PAL.outline);
      const sprite = root.querySelector('.dragon-sprite');
      const frames = [apply(FRAMES.f1), apply(FRAMES.f2 || FRAMES.f1)];
      const SCALE = 0.6;
      sprite.style.cssText = [
        'position:absolute', 'left:0', 'top:0', 'width:10px', 'height:10px',
        'background:transparent',
        `transform: translate3d(2px, 2px, 0) scale(${SCALE})`,
        'transform-origin:0 0', 'pointer-events:none', 'will-change:box-shadow,transform'
      ].join(';');
      sprite.style.boxShadow = frames[0];
      let i = 0;
      setInterval(() => { i = (i + 1) % frames.length; sprite.style.boxShadow = frames[i]; }, 700);
    } catch (e) { console.warn('[Bytgon] sprite render fallback', e); }
  }
  renderSprite();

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
      const r = root.getBoundingClientRect();
      const mw = 220, mh = 340;
      let x = r.left - mw - 10; if (x < 8) x = r.right + 10;
      let y = r.top - 20; if (y + mh > innerHeight - 8) y = innerHeight - mh - 8;
      menu.style.left = x + 'px'; menu.style.top = Math.max(8, y) + 'px';
      menu.classList.add('open');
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
    addMsg('system', '🎯 Modo cursor activado. Haz clic en cualquier elemento para enviárselo a Bytgon (Esc para salir).');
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
      addMsg('system', '🎯 Modo cursor desactivado.');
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

  /* ---------- menú ---------- */
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act;
    menu.classList.remove('open');
    if (act === 'chat') ensurePanel(true);
    else if (act === 'cursor') enableCursorMode();
    else if (act === 'capture') {
      ensurePanel(true);
      chrome.runtime.sendMessage({ type: 'capture-tab' }, (resp) => {
        void chrome.runtime.lastError;
        if (resp?.ok && resp.dataUrl) {
          const wrap = addMsg('tool', '📸 Captura de pantalla:');
          const img = document.createElement('img');
          img.src = resp.dataUrl;
          img.style.cssText = 'max-width:100%;border-radius:8px;margin-top:4px';
          wrap.appendChild(img);
        } else addMsg('tool', '⚠️ No se pudo capturar: ' + (resp?.error || 'permiso denegado'));
      });
    }
    else if (act === 'copy') {
      const text = (document.body?.innerText || '').slice(0, 100000);
      navigator.clipboard.writeText(text).then(
        () => { ensurePanel(true); addMsg('system', '📋 Texto copiado (' + text.length + ' chars).'); },
        (e2) => { ensurePanel(true); addMsg('tool', '⚠️ Copia fallida: ' + e2.message); }
      );
    }
    else if (act === 'auto') { ensurePanel(true); send('Automatiza esta web (' + location.href + '): mira el mapa DOM, decide el plan y ejecuta directamente con bloques ```bytgon-actions``` hasta terminar. No pares hasta el final.'); }
    else if (act === 'summarize') { ensurePanel(true); send('Resume el contenido principal de la página actual: ' + document.title); }
    else if (act === 'newtab') { const u = prompt('URL a abrir:'); if (u) chrome.runtime.sendMessage({ type: 'open-tab', url: u }, () => void chrome.runtime.lastError); }
    else if (act === 'settings') chrome.runtime.sendMessage({ type: 'open-options' }, () => void chrome.runtime.lastError);
    else if (act === 'hide') { root.style.display = 'none'; chrome.storage.local.set({ hidden: true }); }
  });

  /* ---------- panel de chat ---------- */
  function wirePanel() {
    msgs = panel.querySelector('#bytgon-msgs');
    input = panel.querySelector('#byt-text');
    sendBtn = panel.querySelector('#byt-send');
    sub = panel.querySelector('#byt-sub');
    stopBtn = panel.querySelector('#byt-stop');
    panel.querySelector('#byt-close').onclick = () => panel.classList.remove('open');
    stopBtn.onclick = () => {
      chrome.runtime.sendMessage({ type: 'cancel-task', why: 'panel' }, () => void chrome.runtime.lastError);
      stopBtn.style.display = 'none';
    };
    panel.querySelector('#byt-newconv').onclick = async () => {
      await chrome.runtime.sendMessage({ type: 'new-conversation' }).catch(() => {});
      msgs.innerHTML = '';
      _lastPaintFp = '';
      addMsg('system', '✨ Nueva conversación iniciada');
    };
    panel.querySelectorAll('#bytgon-actions button').forEach(b => {
      b.onclick = () => { input.value = b.dataset.quick; send(); };
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    });
    sendBtn.onclick = () => send();
    // ¿hay tarea corriendo? → mostrar botón detener
    chrome.runtime.sendMessage({ type: 'get-task-state' }, (r) => {
      void chrome.runtime.lastError;
      if (r?.task) { stopBtn.style.display = ''; sub.textContent = '🤖 Tarea en curso (ronda ' + r.task.round + ')'; }
    });
  }
  function openPanel() {
    panel.classList.add('open');
    loadHistory();
    setTimeout(() => input && input.focus(), 100);
  }
  function addMsg(role, content) {
    const d = document.createElement('div');
    d.className = 'm ' + role;
    d.textContent = content;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
    return d;
  }
  async function loadHistory() {
    if (msgs.children.length) return;
    let remote = null;
    try { remote = await chrome.runtime.sendMessage({ type: 'load-remote-history' }); } catch {}
    if (remote?.ok && Array.isArray(remote.messages) && remote.messages.length) {
      _lastPaintFp = remote.messages.length + ':' + trim(remote.messages.slice(-1)[0]?.content, 60);
      repaint(remote.messages);
      return;
    }
    addMsg('assistant', '¡Hola! Soy Bytgon 🐲. Chateo contigo, resumo webs, extraigo datos y automatizo tareas encadenadas en cualquier pestaña (incluso navegando entre varias webs sin parar). ¿Qué hacemos?');
  }

  async function send(text) {
    const value = (text ?? input.value).trim();
    if (!value) return;
    input.value = '';
    addMsg('user', value);
    sub.textContent = 'Pensando…'; sendBtn.disabled = true;
    const thinking = addMsg('assistant', '…');
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'chat', text: value, ctx: collectCtx() });
      if (!resp?.ok) throw new Error(resp?.error || 'Error desconocido');
      thinking.textContent = resp.reply || '(sin respuesta)';
      if (resp.taskId) {
        stopBtn.style.display = '';
        sub.textContent = '🤖 Ejecutando tarea…';
      } else {
        sub.textContent = 'Listo';
      }
    } catch (e) {
      thinking.textContent = '⚠️ ' + (e.message || e);
      sub.textContent = 'Error';
    } finally {
      sendBtn.disabled = false; input && input.focus();
    }
  }

  function hudStep(r) {
    hudShow(`${r.ok ? '✓' : '✗'} ${r.type}${r.id ? ' ' + r.id : ''}`, _hudTaskId);
  }

  chrome.storage.local.get('hidden', ({ hidden }) => { if (hidden) root.style.display = 'none'; });

  // Si esta pestaña carga en mitad de una tarea (tras navegar), refleja el estado.
  chrome.runtime.sendMessage({ type: 'get-task-state' }, (r) => {
    void chrome.runtime.lastError;
    if (r?.task) { root.classList.add('working'); hudShow('🤖 Ronda ' + r.task.round + '/' + r.task.max + ' — ' + trim(r.task.goal, 50), r.task.id); }
  });

  log('Companion v2.0 cargado en', location.host);
})();

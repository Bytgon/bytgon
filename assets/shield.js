/* assets/shield.js — Escudo Bytgon v1 (companion del panel admin)
   ============================================================================
   Este archivo SOLO se carga si tú instalaste la línea <script> desde
   /shield.html (botón "Instalar en admin", reversible). Y aun cargado:
     · Nivel 0 LIBRE o pausa  → no hace NADA (cero cambios de comportamiento).
     · Nivel 1 AVISO          → avisa si vas a enviar una API key por el chat.
     · Nivel 2+ PROTEGIDO     → protege claves al pegar y al enviar (Cofre +
                                enmascarado {{shield:nombre}}), e inyecta tus
                                claves del Cofre justo-a-tiempo, solo en RAM.
   Cualquier error interno → se comporta como si no existiera (fail-open).
   Patrón IIFE idempotente, igual que assets/api-base.js.
   ============================================================================ */
(function () {
  'use strict';
  if (window.BytgonShield) return;

  var state = {
    ready: false, level: 0, paused: true, autoMask: true, allowSendRaw: true,
    unlocked: null,        // { nombre: valor }  — SOLO en memoria (RAM)
    lockedBlobs: [],       // entradas con frase personal (cp1…), se abren bajo demanda
    deviceToken: null,
    passKeyCache: null,    // CryptoKey derivada de la frase (RAM)
  };

  /* ------------------------------- helpers ------------------------------- */

  function toast(msg, ms) {
    try {
      var t = document.getElementById('bshield-toast');
      if (!t) {
        t = document.createElement('div');
        t.id = 'bshield-toast';
        t.style.cssText = 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:99999;' +
          'background:#0d1b12;color:#c9f7d2;border:1px solid #2e7d4f;border-radius:12px;padding:10px 16px;' +
          'font:13px/1.45 system-ui,sans-serif;max-width:min(520px,92vw);box-shadow:0 6px 24px rgba(0,0,0,.45);display:none;white-space:pre-wrap';
        document.body.appendChild(t);
      }
      BytgonEmoji.setText(t, msg);
      t.style.display = 'block';
      clearTimeout(t._h);
      t._h = setTimeout(function () { t.style.display = 'none'; }, ms || 5000);
    } catch (_) {}
  }

  function idToken() {
    try {
      var u = window.firebase && firebase.auth && firebase.auth().currentUser;
      return u ? u.getIdToken(false) : Promise.reject(new Error('sin sesión'));
    } catch (e) { return Promise.reject(e); }
  }

  function api(action, body) {
    return idToken().then(function (tok) {
      return _fetch('/api/shield?action=' + encodeURIComponent(action), {
        method: body ? 'POST' : 'GET',
        headers: { 'Authorization': 'Bearer ' + tok, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      }).then(function (r) { return r.json(); });
    });
  }

  /* -------------------------- detección de claves ------------------------- */

  var PATTERNS = [
    { re: /sk-ant-[A-Za-z0-9_-]{20,}/g, who: 'anthropic' },
    { re: /sk-proj-[A-Za-z0-9_-]{20,}/g, who: 'openai' },
    { re: /sk-[A-Za-z0-9_-]{20,}/g, who: 'openai' },
    { re: /AIza[0-9A-Za-z_-]{30,}/g, who: 'google' },
    { re: /github_pat_[A-Za-z0-9_]{20,}/g, who: 'github' },
    { re: /gh[pousr]_[A-Za-z0-9]{30,}/g, who: 'github' },
    { re: /gsk_[A-Za-z0-9]{20,}/g, who: 'groq' },
    { re: /r8_[A-Za-z0-9]{20,}/g, who: 'replicate' },
    { re: /hf_[A-Za-z0-9]{20,}/g, who: 'huggingface' },
    { re: /xai-[A-Za-z0-9]{20,}/g, who: 'xai' },
    { re: /pplx-[A-Za-z0-9]{20,}/g, who: 'perplexity' },
    { re: /xox[baprs]-[A-Za-z0-9-]{10,}/g, who: 'slack' },
    { re: /AKIA[0-9A-Z]{16}/g, who: 'aws' },
    { re: /(?:^|[^A-Za-z0-9])(ey[A-Za-z0-9_-]{18,}\.[A-Za-z0-9_-]{18,}\.[A-Za-z0-9_-]{10,})/g, who: 'jwt', group: 1 },
  ];

  function entropy(s) {
    var f = {}, i, p, h = 0;
    for (i = 0; i < s.length; i++) f[s[i]] = (f[s[i]] || 0) + 1;
    for (var k in f) { p = f[k] / s.length; h -= p * Math.log2(p); }
    return h;
  }

  function detectSecrets(text) {
    var found = [], seen = {};
    if (!text || text.length < 16 || text.indexOf('{{shield:') === 0) return found;
    PATTERNS.forEach(function (P) {
      var m; P.re.lastIndex = 0;
      while ((m = P.re.exec(text)) !== null) {
        var val = P.group ? m[P.group] : m[0];
        if (!seen[val]) { seen[val] = 1; found.push({ value: val, who: P.who }); }
      }
    });
    // genérico: token largo de alta entropía cerca de palabras clave
    if (/\b(api[\s_-]?key|token|secret|clave|contraseñ|password|bearer)\b/i.test(text)) {
      var re = /[A-Za-z0-9_-]{28,}/g, m2;
      while ((m2 = re.exec(text)) !== null) {
        var v = m2[0];
        if (!seen[v] && !/^[0-9]+$/.test(v) && entropy(v) >= 3.6) { seen[v] = 1; found.push({ value: v, who: 'clave' }); }
      }
    }
    return found;
  }

  function nameFor(who) {
    // sufijo aleatorio además del tiempo: evita colisiones si hay 2 claves del
    // mismo proveedor en el mismo milisegundo (una pisaría a la otra).
    return (who || 'clave') + '-' + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 5);
  }

  function sameOrigin(url) {
    try { return new URL(url, location.href).origin === location.origin; } catch (_) { return false; }
  }

  /* -------------------- cifrado con frase personal (cp1) ------------------ */
  // Capa extra del nivel 3: el valor se cifra EN TU NAVEGADOR antes de viajar.
  // Formato: cp1.<salt b64u>.<iv b64u>.<ct b64u>   (PBKDF2-SHA256 ×310k + AES-GCM)

  function b64u(buf) {
    var s = btoa(String.fromCharCode.apply(null, new Uint8Array(buf)));
    return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
    var bin = atob(s), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  function deriveKey(pass, salt) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey'])
      .then(function (base) {
        return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: 310000, hash: 'SHA-256' },
          base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      });
  }
  function passEncrypt(plain, pass) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(pass, salt).then(function (key) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(plain));
    }).then(function (ct) { return 'cp1.' + b64u(salt) + '.' + b64u(iv) + '.' + b64u(ct); });
  }
  function passDecrypt(blob, pass) {
    var p = String(blob).split('.');
    if (p.length !== 4 || p[0] !== 'cp1') return Promise.reject(new Error('formato cp1 inválido'));
    return deriveKey(pass, unb64u(p[1])).then(function (key) {
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(p[2]) }, key, unb64u(p[3]));
    }).then(function (pt) { return new TextDecoder().decode(pt); });
  }

  /* --------------------- protección al PEGAR en el chat ------------------- */

  function onPaste(ev) {
    try {
      if (!state.ready || state.paused || state.level < 2 || !state.autoMask) return;
      var el = ev.target;
      var editable = el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type === 'text') || el.isContentEditable);
      if (!editable) return;
      // no interceptar campos de configuración de claves (esos son legítimos)
      var idc = ((el.id || '') + ' ' + (el.className || '') + ' ' + (el.placeholder || '')).toLowerCase();
      if (/api.?key|clave|token|secret/.test(idc)) return;
      var text = (ev.clipboardData || window.clipboardData).getData('text');
      var hits = detectSecrets(text);
      if (!hits.length) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var replaced = text;
      var jobs = hits.map(function (h) {
        var nm = nameFor(h.who);
        replaced = replaced.split(h.value).join('{{shield:' + nm + '}}');
        return api('vault-set', { name: nm, value: h.value, kind: 'provider' })
          .then(function (r) { return r.ok ? nm : Promise.reject(new Error(r.error || 'cofre')); });
      });
      Promise.all(jobs).then(function (names) {
        insertText(el, replaced);
        state.unlocked = state.unlocked || {};
        hits.forEach(function (h, i) { state.unlocked[names[i]] = h.value; });
        toast('🛡️ ' + hits.length + ' clave(s) guardada(s) cifrada(s) en el Cofre y enmascarada(s) en tu mensaje.\nEl agente podrá usarlas sin verlas.');
      }).catch(function (e) {
        insertText(el, text); // si el Cofre falla, NO te bloqueo: se pega tal cual
        toast('🛡️ No pude proteger la clave (' + (e && e.message || '?') + '). Se pegó sin proteger.');
      });
    } catch (_) { /* jamás romper el pegado */ }
  }

  function insertText(el, text) {
    try {
      if (el.isContentEditable) { document.execCommand('insertText', false, text); return; }
      var s = el.selectionStart || 0, e = el.selectionEnd || 0, v = el.value || '';
      el.value = v.slice(0, s) + text + v.slice(e);
      var pos = s + text.length;
      el.selectionStart = el.selectionEnd = pos;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (_) { try { el.value += text; } catch (__) {} }
  }

  /* ------------------- envoltura de fetch (backstop + JIT) ----------------- */

  var _fetch = window.fetch.bind(window);

  // Reemplaza TODAS las apariciones de {{shield:nombre}} dentro de un string
  // (soporta claves rotadas unidas por comas: "{{shield:a}},{{shield:b}}").
  // Si alguna no está desbloqueada, deja su placeholder (falla el proveedor,
  // nunca tu seguridad).
  function resolvePlaceholders(str) {
    var s = String(str == null ? '' : str);
    if (s.indexOf('{{shield:') === -1) return str;
    return s.replace(/\{\{shield:([\w.-]+)\}\}/g, function (whole, nm) {
      return (state.unlocked && Object.prototype.hasOwnProperty.call(state.unlocked, nm)) ? state.unlocked[nm] : whole;
    });
  }

  function transformBody(bodyStr) {
    var data = JSON.parse(bodyStr);
    var changed = false;

    // 1) enmascarar claves en el último mensaje del usuario (backstop del pegado)
    if (state.level >= 1 && Array.isArray(data.messages)) {
      for (var i = data.messages.length - 1; i >= 0; i--) {
        var msg = data.messages[i];
        if (!msg || msg.role !== 'user') continue;
        if (typeof msg.content === 'string') {
          var hits = detectSecrets(msg.content);
          if (hits.length) {
            if (state.level >= 2 && state.autoMask) {
              hits.forEach(function (h) {
                var nm = nameFor(h.who);
                msg.content = msg.content.split(h.value).join('{{shield:' + nm + '}}');
                state.unlocked = state.unlocked || {};
                state.unlocked[nm] = h.value;
                api('vault-set', { name: nm, value: h.value, kind: 'provider' }).then(function (r) {
                  if (!r || !r.ok) toast('🛡️ Aviso: no pude guardar «' + nm + '» en el Cofre; se usa solo en esta sesión.');
                }).catch(function () { toast('🛡️ Aviso: no pude guardar «' + nm + '» en el Cofre; se usa solo en esta sesión.'); });
              });
              changed = true;
              toast('🛡️ Clave(s) enmascarada(s) antes de enviar. Guardada(s) en el Cofre.');
            } else if (state.level === 1) {
              if (!window.confirm('🛡️ Escudo (nivel AVISO): parece que envías una API key en el chat.\n\n¿Enviar igualmente?')) {
                throw Object.assign(new Error('Escudo: envío cancelado por ti'), { name: 'AbortError' });
              }
            }
          }
        }
        break; // solo el último mensaje de usuario
      }
    }

    // 2) inyección justo-a-tiempo de claves del Cofre en los campos de credencial
    if (state.level >= 2 && !state.paused) {
      if (typeof data.apiKey === 'string' && data.apiKey.indexOf('{{shield:') !== -1) {
        var nv = resolvePlaceholders(data.apiKey);
        if (nv !== data.apiKey) { data.apiKey = nv; changed = true; }
      }
      ['userKeys', 'extraKeys'].forEach(function (field) {
        var obj = data[field];
        if (obj && typeof obj === 'object') {
          Object.keys(obj).forEach(function (k) {
            var cur = obj[k];
            if (typeof cur === 'string' && cur.indexOf('{{shield:') !== -1) {
              var nv2 = resolvePlaceholders(cur);
              if (nv2 !== cur) { obj[k] = nv2; changed = true; }
            } else if (cur && typeof cur === 'object' && typeof cur.apiKey === 'string' && cur.apiKey.indexOf('{{shield:') !== -1) {
              var nv3 = resolvePlaceholders(cur.apiKey);
              if (nv3 !== cur.apiKey) { cur.apiKey = nv3; changed = true; }
            }
          });
        }
      });
    }

    return changed ? JSON.stringify(data) : bodyStr;
  }

  window.fetch = function (input, init) {
    try {
      // Solo tratamos peticiones con URL string (las que hace el panel). Si
      // input es un objeto Request no lo tocamos: reescribir sus headers
      // borraría el Authorization. Y solo actuamos en NUESTRO propio origen,
      // nunca en dominios de terceros (evita fugas del token y CORS roto).
      if (typeof input === 'string' && sameOrigin(input)) {
        var isAgent = input.indexOf('/api/admin-ai') !== -1;
        var isApi = input.indexOf('/api/') !== -1;

        if (isApi && state.deviceToken) {
          init = init || {};
          var h = init.headers || {};
          if (typeof Headers !== 'undefined' && h instanceof Headers) { h.set('X-Shield-Device', state.deviceToken); }
          else { h = Object.assign({}, h, { 'X-Shield-Device': state.deviceToken }); }
          init.headers = h;
        }

        if (isAgent && state.ready && !state.paused && state.level >= 1 && init && typeof init.body === 'string' && init.method && init.method.toUpperCase() === 'POST') {
          init.body = transformBody(init.body);
        }
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return Promise.reject(e); // cancelación pedida por el usuario (nivel 1)
      /* cualquier otro problema → petición original intacta */
    }
    return _fetch(input, init);
  };

  /* ------------------------------ botón 🛡️ ------------------------------- */

  function drawBadge() {
    try {
      if (state.level < 1) return; // nivel 0: invisible, cero cambios
      var b = document.getElementById('bshield-badge');
      if (!b) {
        b = document.createElement('a');
        b.id = 'bshield-badge';
        b.href = '/shield.html';
        b.title = 'Escudo Bytgon — abrir panel';
        b.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:99998;width:40px;height:40px;border-radius:50%;' +
          'display:flex;align-items:center;justify-content:center;font-size:20px;text-decoration:none;' +
          'background:#0d1b12;border:1px solid #2e7d4f;box-shadow:0 4px 16px rgba(0,0,0,.4);opacity:.85';
        b.onmouseenter = function () { b.style.opacity = '1'; };
        b.onmouseleave = function () { b.style.opacity = '.85'; };
        document.body.appendChild(b);
      }
      BytgonEmoji.setText(b, state.paused ? '🛡' : '🛡️');
      b.style.filter = state.paused ? 'grayscale(1)' : 'none';
      b.title = BytgonEmoji.text('Escudo Bytgon — nivel ' + state.level + (state.paused ? ' (en pausa)' : '') + ' — abrir panel');
    } catch (_) {}
  }

  /* -------------------------------- init --------------------------------- */

  function init() {
    state.deviceToken = null;
    try { state.deviceToken = localStorage.getItem('bshield_dev') || null; } catch (_) {}
    api('status').then(function (st) {
      if (!st || !st.ok) return;
      state.level = st.level | 0;
      state.paused = !!st.paused;
      state.autoMask = !st.chat || st.chat.autoMask !== false;
      state.allowSendRaw = !st.chat || st.chat.allowSendRaw !== false;
      state.ready = true;
      drawBadge();
      if (state.level >= 2 && !state.paused) {
        api('vault-unlock').then(function (r) {
          if (r && r.ok) {
            state.unlocked = r.open || {};
            state.lockedBlobs = r.locked || [];
            if (r.broken && r.broken.length) toast('🛡️ Aviso: ' + r.broken.length + ' entrada(s) del Cofre no se pueden descifrar (¿cambiaste SHIELD_MASTER_KEY?). Revísalas en /shield.html');
          } else if (r && r.need === 'fresh-auth') {
            toast('🛡️ Cofre bloqueado en este dispositivo: confirma tu identidad desde /shield.html para desbloquear la sesión.');
          }
        }).catch(function () {});
      }
    }).catch(function () { /* sin red o sin login: el Escudo simplemente no actúa */ });
  }

  document.addEventListener('paste', onPaste, true);

  function waitAuth() {
    try {
      if (window.firebase && firebase.auth) {
        firebase.auth().onAuthStateChanged(function (u) { if (u) init(); });
        return;
      }
    } catch (_) {}
    setTimeout(waitAuth, 800);
  }
  waitAuth();

  /* ------------------------------ API pública ----------------------------- */

  window.BytgonShield = {
    version: '48.1',
    state: state,
    detectSecrets: detectSecrets,
    passEncrypt: passEncrypt,
    passDecrypt: passDecrypt,
    refresh: init,
    unlockWithPassphrase: function (name, pass) {
      var hit = (state.lockedBlobs || []).filter(function (x) { return x.name === name; })[0];
      if (!hit) return Promise.reject(new Error('no existe esa entrada blindada'));
      return passDecrypt(hit.blob, pass).then(function (plain) {
        state.unlocked = state.unlocked || {};
        state.unlocked[name] = plain;
        return true;
      });
    },
  };
})();

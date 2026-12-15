/* assets/bytgon-update.js — 🚀 «Nueva versión disponible» en el panel (v170)
 * ====================================================================
 * Franja fija arriba del panel (admin.html) de cada Bytgon nacido de una
 * semilla. Al cargar pide /api/update?action=status con el token del panel
 * (firebase.auth().currentUser.getIdToken(): Google, 🎫 Pase de Casa o
 * Desktop, gracias a local-session.js) y, si hay versión nueva, pinta:
 *
 *   🐲 Bytgon vX disponible — <notas cortas> · [Actualizar ahora] [Ver cambios] [Más tarde]
 *
 * «Actualizar ahora» pide la contraseña si el release la lleva, y muestra el
 * progreso por fases (reclamando → descargando → verificando → copia de
 * seguridad → aplicando → reiniciando → comprobando) sondeando status y, en
 * cuanto el servicio reinicia, /api/update?action=ping (sin sesión, con
 * reintentos y backoff) hasta que la casa vuelve. Al final: «✅ Actualizado a
 * vX» (recarga) o «⚠️ Revertido: <motivo>». En la CENTRAL publicadora no hace
 * nada. Sin dependencias. Crea su propio DOM (#byUpd), nunca toca el del panel.
 * ==================================================================== */
(function () {
  'use strict';
  if (window.__bytgonUpdateBanner) return;
  window.__bytgonUpdateBanner = true;

  var API = '/api/update';
  var PHASES = [['claim', 'reclamando'], ['downloading', 'descargando'], ['verifying', 'verificando'], ['backup', 'copia de seguridad'],
    ['applying', 'aplicando'], ['npm', 'dependencias'], ['restarting', 'reiniciando'], ['checking', 'comprobando']];
  /* v176 — azul corporativo de Bytgon (el de api.bytgon.com): nada de negro ni ámbar */
  var CSS = '#byUpd{position:sticky;top:0;z-index:100000;font:13.5px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;' +
    'background:linear-gradient(90deg,#071f5c,#0c36ad 55%,#1247d9);border-bottom:2px solid #38bdf8;box-shadow:0 8px 24px rgba(7,31,92,.35);animation:byUpdIn .35s ease-out}' +
    '@keyframes byUpdIn{from{transform:translateY(-100%)}to{transform:none}}' +
    '#byUpd .in{max-width:1400px;margin:0 auto;padding:10px 16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}' +
    '#byUpd .ic{flex:none;line-height:1;display:inline-flex;width:34px;height:34px;border-radius:10px;background:rgba(255,255,255,.14);align-items:center;justify-content:center}' +
    '#byUpd .ic svg{width:20px;height:20px;stroke:#fff;fill:none;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}' +
    '#byUpd .tx{flex:1 1 260px;min-width:0}' +
    '#byUpd .tx b{color:#fff}' +
    '#byUpd .tx .n{color:#eef3ff;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;max-width:100%}' +
    '#byUpd .bt{display:flex;gap:8px;flex-wrap:wrap;align-items:center}' +
    '#byUpd button{font:inherit;font-size:13px;border-radius:10px;padding:7px 13px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.12);color:#fff;cursor:pointer;font-weight:600;transition:transform .12s,background .12s}' +
    '#byUpd button:hover{background:rgba(255,255,255,.2);transform:translateY(-1px)}' +
    '#byUpd button.go{background:#fff;color:#0c36ad;border-color:transparent;box-shadow:0 4px 14px rgba(0,0,0,.18)}' +
    '#byUpd button:disabled{opacity:.55;cursor:default;transform:none}' +
    '#byUpd input{font:inherit;font-size:13px;border-radius:10px;padding:7px 10px;border:1px solid rgba(255,255,255,.35);background:rgba(7,31,92,.55);color:#fff;min-width:170px;outline:none}' +
    '#byUpd input::placeholder{color:#dbe6ff}' +
    '#byUpd input:focus{border-color:#38bdf8}' +
    '#byUpd .det{display:none;padding:0 16px 12px;max-width:1400px;margin:0 auto;color:#f3f6ff;font-size:12.5px;white-space:pre-wrap;max-height:40vh;overflow:auto;line-height:1.55}' +
    '#byUpd.open .det{display:block}' +
    '#byUpd .det a{color:#fff;text-decoration:underline}' +
    '#byUpd .prog{height:4px;background:rgba(255,255,255,.18)} #byUpd .prog i{display:block;height:100%;background:#38bdf8;transition:width .5s;width:0}' +
    '#byUpd .ph{display:flex;gap:6px;flex-wrap:wrap;font-size:11.5px;color:#eef3ff;margin-top:4px}' +
    '#byUpd .ph span{padding:2px 8px;border-radius:999px;border:1px solid rgba(255,255,255,.4)}' +
    '#byUpd .ph span.on{color:#0c36ad;background:#fff;border-color:#fff;font-weight:700}' +
    '#byUpd .ph span.ok{color:#86efac;border-color:rgba(134,239,172,.5)}' +
    '#byUpd .err{color:#fecaca}' +
    '@media (max-width:640px){#byUpd .in{padding:9px 12px;gap:8px} #byUpd .bt{width:100%} #byUpd .bt button{flex:1 1 auto} #byUpd input{flex:1 1 100%;min-width:0} #byUpd .tx .n{white-space:normal}}' +
    '@media (prefers-reduced-motion:reduce){#byUpd{animation:none} #byUpd .prog i{transition:none} #byUpd button{transition:none}}';

  var S = { status: null, target: null, timer: null, t0: 0, done: false, root: null, deep: '' };
  /* v176 — enlace de un clic: admin.html?update=176 (o #update=176) fuerza la comprobación y despliega el aviso aunque estuviera silenciado */
  try { var mq = /[?&#]update=([\d.]+)/.exec(location.search + location.hash); if (mq) { S.deep = mq[1]; var cleanUrl = location.pathname + location.search.replace(/[?&]update=[\d.]+/, '').replace(/^&/, '?') + location.hash.replace(/[#&]update=[\d.]+/, ''); history.replaceState(null, '', cleanUrl || location.pathname); } } catch (e) {}
  var LATER_KEY = 'byupd_later';

  /* ---------------- sesión + API ---------------- */
  function token() {
    try {
      var a = window.firebase && window.firebase.auth && window.firebase.auth();
      var u = a && a.currentUser;
      if (u && typeof u.getIdToken === 'function') return u.getIdToken();
    } catch (e) {}
    return Promise.resolve('');
  }
  function call(action, body) {
    return token().then(function (t) {
      if (!t) throw new Error('sin sesión');
      var init = { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + t }, cache: 'no-store' };
      if (body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
      return fetch(API + '?action=' + encodeURIComponent(action), init).then(function (r) {
        return r.text().then(function (txt) {
          var j = null; try { j = JSON.parse(txt); } catch (e) {}
          if (!j) { var e0 = new Error(r.ok ? 'respuesta no JSON' : 'HTTP ' + r.status); e0.status = r.status; e0.network = r.status >= 502; throw e0; }
          if (!r.ok && j.ok !== true) { var e1 = new Error(j.error || ('HTTP ' + r.status)); e1.code = j.code; e1.status = r.status; throw e1; }
          return j;
        });
      });
    });
  }
  function ping() {
    return fetch(API + '?action=ping', { cache: 'no-store' }).then(function (r) { return r.json(); });
  }
  function waitForUser(cb, tries) {
    tries = tries || 0;
    var has = false;
    try { var a = window.firebase && window.firebase.auth && window.firebase.auth(); has = !!(a && a.currentUser); } catch (e) {}
    if (has) return cb();
    if (tries > 170) return;                       // ~2 min sin sesión: no molestamos
    setTimeout(function () { waitForUser(cb, tries + 1); }, 700);
  }

  /* ---------------- DOM ---------------- */
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) BytgonEmoji.setText(n, text); return n; }
  function mount() {
    if (S.root) return S.root;
    if (!document.getElementById('byUpdCss')) { var st = el('style'); st.id = 'byUpdCss'; BytgonEmoji.setText(st, CSS); document.head.appendChild(st); }
    var root = el('div'); root.id = 'byUpd'; root.setAttribute('role', 'region'); root.setAttribute('aria-live', 'polite'); root.setAttribute('aria-label', 'Actualización de Bytgon');
    var inner = el('div', 'in'); root.appendChild(inner);
    var prog = el('div', 'prog'); prog.appendChild(el('i')); root.appendChild(prog);
    root.appendChild(el('div', 'det'));
    document.body.insertBefore(root, document.body.firstChild);
    S.root = root;
    return root;
  }
  function unmount() { if (S.root && S.root.parentNode) S.root.parentNode.removeChild(S.root); S.root = null; }
  function inner() { return S.root.querySelector('.in'); }
  function setProg(p) { try { S.root.querySelector('.prog i').style.width = Math.max(0, Math.min(100, p)) + '%'; } catch (e) {} }
  function firstLine(s) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > 140 ? s.slice(0, 137) + '…' : s; }
  function fmtMB(b) { b = Number(b) || 0; return b ? (b / 1048576).toFixed(1) + ' MB' : ''; }
  function fmtDate(t) { try { return t ? new Date(t).toLocaleString() : ''; } catch (e) { return ''; } }

  /* ---------------- la franja «disponible» ---------------- */
  function showAvailable(s) {
    var l = s.latest; if (!l) return;
    S.status = s; S.target = l.version;
    var root = mount(); var box = inner(); box.innerHTML = '';
    var ic = el('div', 'ic'); ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5-5 5 5"/><path d="M5 21h14"/></svg>'; box.appendChild(ic);
    var tx = el('div', 'tx');
    var h = el('div'); h.appendChild(el('b', null, 'Bytgon v' + l.version + ' disponible'));
    if (s.current) h.appendChild(document.createTextNode(' · tienes v' + s.current));
    if (l.requires_password) h.appendChild(document.createTextNode(' · con contraseña'));
    tx.appendChild(h);
    var n = el('span', 'n', firstLine(l.notes) || 'Actualización del sistema Bytgon publicada desde la central.');
    tx.appendChild(n);
    if (s.result && s.result.version === l.version && s.result.ok === false) {
      var w = el('span', 'n err', 'El último intento falló en «' + (s.result.stage || '?') + '»: ' + (s.result.error || '') + (s.result.reverted ? ' (revertido)' : ''));
      tx.appendChild(w);
    }
    box.appendChild(tx);
    var bt = el('div', 'bt');
    var go = el('button', 'go', 'Actualizar ahora'); go.type = 'button';
    var see = el('button', null, 'Ver cambios'); see.type = 'button';
    var later = el('button', null, 'Más tarde'); later.type = 'button';
    bt.appendChild(go); bt.appendChild(see); bt.appendChild(later);
    box.appendChild(bt);
    var det = root.querySelector('.det'); det.innerHTML = '';
    det.appendChild(el('div', null, 'v' + l.version + (l.published_at ? ' · publicada ' + fmtDate(l.published_at) : '') + (l.size ? ' · ' + fmtMB(l.size) : '') + (l.sha256 ? ' · sha256 ' + String(l.sha256).slice(0, 12) + '…' : '')));
    det.appendChild(el('div', null, String(l.notes || '').trim() || '(sin notas)'));
    var how = el('div', null, 'Qué pasará: descarga verificada (sha256) → node --check de todo el código → copia de seguridad de cada archivo que cambie (.bytgon-sync/backup/update-' + l.version + '/) → copia atómica → reinicio → comprobación de /api/ping → si no responde, vuelta atrás automática. Tus .env, conversaciones, memoria, datos y skills no se tocan.');
    how.style.marginTop = '8px'; how.style.color = '#eef3ff'; det.appendChild(how);
    var mute = el('a', null, 'No volver a avisar de esta versión'); mute.href = '#'; mute.style.display = 'inline-block'; mute.style.marginTop = '8px';
    mute.onclick = function (ev) { ev.preventDefault(); call('dismiss', { version: l.version }).then(unmount, function (e) { alert('No pude silenciarla: ' + e.message); }); };
    det.appendChild(mute);
    see.onclick = function () { root.classList.toggle('open'); };
    later.onclick = function () { try { sessionStorage.setItem(LATER_KEY, l.version); } catch (e) {} unmount(); };
    go.onclick = function () { if (l.requires_password) askPassword(box, bt, l); else startApply(''); };
    setProg(0);
  }
  /* v176 — llegó por el enlace de un clic y ya tiene la última versión: se lo decimos 8 s y nos vamos */
  function showUpToDate(v) {
    var root = mount(); var box = inner(); box.innerHTML = '';
    var ic = el('div', 'ic'); ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>'; box.appendChild(ic);
    var tx = el('div', 'tx'); var h = el('div'); h.appendChild(el('b', null, 'Tu Bytgon ya está en la última versión' + (v ? ' (v' + v + ')' : ''))); tx.appendChild(h);
    tx.appendChild(el('span', 'n', 'No hay nada que actualizar ahora mismo.')); box.appendChild(tx);
    var bt = el('div', 'bt'); var ok = el('button', 'go', 'Entendido'); ok.type = 'button'; ok.onclick = unmount; bt.appendChild(ok); box.appendChild(bt);
    setProg(100); setTimeout(unmount, 8000);
  }
  /* v271 · la consulta ha fallado: se dice POR QUÉ (antes se contestaba «ya está en la última versión», que era falso) */
  function showCheckFailed(c) {
    var root = mount(); var box = inner(); box.innerHTML = '';
    var apagadas = !!(c && c.code === 'disabled');
    var ic = el('div', 'ic'); ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8v5M12 16.5v.5"/><path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>'; box.appendChild(ic);
    var tx = el('div', 'tx'); var h = el('div');
    h.appendChild(el('b', null, apagadas ? 'Las actualizaciones están apagadas en este Bytgon' : 'No he podido preguntar por versiones nuevas')); tx.appendChild(h);
    tx.appendChild(el('span', 'n', apagadas
      ? 'Tiene desactivada la conexión con Bytgon Cloud (BYTGON_CLOUD=0), así que no puede preguntar por versiones nuevas. Quita esa línea de su .env —o del entorno de su contenedor— y reinícialo.'
      : 'No llego al servicio de actualizaciones. Inténtalo dentro de un rato.'));
    if (!apagadas && c && c.error) { var d = el('span', 'n'); d.textContent = firstLine(c.error); d.setAttribute('data-i18n', 'no'); tx.appendChild(d); }
    box.appendChild(tx);
    var bt = el('div', 'bt'); var ok = el('button', 'go', 'Entendido'); ok.type = 'button'; ok.onclick = unmount; bt.appendChild(ok); box.appendChild(bt);
    setProg(0);
  }
  function askPassword(box, bt, l) {
    bt.innerHTML = '';
    var inp = el('input'); inp.type = 'password'; inp.placeholder = 'contraseña de la actualización'; inp.autocomplete = 'off'; inp.setAttribute('aria-label', 'contraseña de la actualización');
    var okb = el('button', 'go', 'Continuar'); okb.type = 'button';
    var cancel = el('button', null, 'Cancelar'); cancel.type = 'button';
    bt.appendChild(inp); bt.appendChild(okb); bt.appendChild(cancel);
    var go = function () { if (!inp.value) { inp.focus(); return; } startApply(inp.value); };
    okb.onclick = go; inp.onkeydown = function (ev) { if (ev.key === 'Enter') go(); };
    cancel.onclick = function () { showAvailable(S.status); };
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 50);
  }

  /* ---------------- progreso ---------------- */
  function showProgress(version) {
    S.target = version; S.done = false; S.t0 = S.t0 || Date.now();
    var root = mount(); root.classList.remove('open'); var box = inner(); box.innerHTML = '';
    box.appendChild(el('div', 'ic', '🐲'));
    var tx = el('div', 'tx');
    var h = el('div'); h.appendChild(el('b', null, 'Actualizando a v' + version + '…')); h.appendChild(document.createTextNode(' no cierres esta pestaña; si el panel deja de responder unos segundos, es el reinicio.'));
    tx.appendChild(h);
    var ph = el('div', 'ph'); ph.id = 'byUpdPh';
    PHASES.forEach(function (p) { var s = el('span', null, p[1]); s.setAttribute('data-ph', p[0]); ph.appendChild(s); });
    tx.appendChild(ph);
    var msg = el('span', 'n'); msg.id = 'byUpdMsg'; tx.appendChild(msg);
    box.appendChild(tx);
    setPhase('claim');
  }
  function setPhase(stage, text) {
    if (!S.root) return;
    var idx = -1; PHASES.forEach(function (p, i) { if (p[0] === stage) idx = i; });
    var spans = S.root.querySelectorAll('#byUpdPh span');
    for (var i = 0; i < spans.length; i++) { spans[i].className = i < idx ? 'ok' : i === idx ? 'on' : ''; }
    setProg(idx < 0 ? 0 : ((idx + 1) / PHASES.length) * 100);
    var m = document.getElementById('byUpdMsg'); if (m) BytgonEmoji.setText(m, text || '');
  }
  function finish(ok, r, extra) {
    S.done = true; clearTimeout(S.timer);
    var root = mount(); var box = inner(); box.innerHTML = '';
    var tx = el('div', 'tx'); var h = el('div');
    if (ok === true) {
      box.appendChild(el('div', 'ic', '✅'));
      h.appendChild(el('b', null, 'Actualizado a v' + S.target));
      h.appendChild(document.createTextNode((r && r.warning ? ' · ' + r.warning : '') + ' · recargando el panel para estrenar la versión…'));
      tx.appendChild(h); box.appendChild(tx);
      var bt = el('div', 'bt'); var rl = el('button', 'go', 'Recargar ahora'); rl.type = 'button'; rl.onclick = function () { location.reload(); }; bt.appendChild(rl); box.appendChild(bt);
      setProg(100);
      setTimeout(function () { try { location.reload(); } catch (e) {} }, 6000);
    } else if (ok === false) {
      box.appendChild(el('div', 'ic', '⚠️'));
      var reverted = r && (r.reverted || r.stage === 'reverted');
      h.appendChild(el('b', null, reverted ? 'Revertido: ' : 'No se pudo actualizar: '));
      h.appendChild(document.createTextNode((r && r.error) || 'fallo desconocido'));
      tx.appendChild(h);
      tx.appendChild(el('span', 'n', (reverted ? 'Tu Bytgon sigue en v' + ((r && r.from) || S.status && S.status.current || '?') + ' con la copia de seguridad restaurada. ' : '') + 'Fase: ' + ((r && r.stage) || '?') + '. Puedes reintentar más tarde.'));
      box.appendChild(tx);
      var bt2 = el('div', 'bt'); var cl = el('button', null, 'Cerrar'); cl.type = 'button'; cl.onclick = unmount; bt2.appendChild(cl); box.appendChild(bt2);
      setProg(0);
    } else {
      box.appendChild(el('div', 'ic', '⏳'));
      h.appendChild(el('b', null, 'El servicio sigue sin responder'));
      h.appendChild(document.createTextNode(' · ' + (extra || 'si no vuelve en unos minutos, el script de actualización habrá revertido a la copia de seguridad; mira journalctl -u bytgon -n 80 en el servidor.')));
      tx.appendChild(h); box.appendChild(tx);
      var bt3 = el('div', 'bt'); var re = el('button', 'go', 'Volver a comprobar'); re.type = 'button'; re.onclick = function () { S.done = false; S.t0 = Date.now(); showProgress(S.target); setPhase('checking'); poll(); }; bt3.appendChild(re); box.appendChild(bt3);
    }
  }

  function startApply(password) {
    S.t0 = Date.now();
    showProgress(S.target);
    call('apply', { password: password || '', version: S.target }).then(function (r) {
      if (!r || r.ok !== true) throw new Error((r && r.error) || 'no se pudo iniciar');
      setPhase('claim', 'reclamada al cloud');
      schedule(1200);
    }, function (e) {
      if (e.code === 'bad-password' || e.status === 403) { showAvailable(S.status); var box = inner(); askPassword(box, box.querySelector('.bt'), S.status.latest); var m = el('span', 'n err', '✕ contraseña incorrecta, prueba otra vez'); box.querySelector('.tx').appendChild(m); return; }
      finish(false, { error: e.message, stage: 'claim' });
    });
  }
  function schedule(ms) { clearTimeout(S.timer); if (!S.done) S.timer = setTimeout(poll, ms); }
  var FINAL = { done: 1, reverted: 1, 'rolled-back': 1 };
  function poll() {
    if (S.done) return;
    if (Date.now() - S.t0 > 10 * 60e3) return finish(null);
    call('status').then(function (s) {
      var r = s.result || {}; var j = s.applying;
      if (j && j.version === S.target) { setPhase(j.stage, j.log && j.log.length ? String(j.log[j.log.length - 1]).replace(/^\[[^\]]*\]\s*/, '') : ''); return schedule(1500); }
      if (r.version === S.target) {
        if (r.ok === true && (r.stage === 'done' || FINAL[r.stage])) return finish(true, r);
        if (r.ok === false) return finish(false, r);
        setPhase(r.stage || 'restarting');
        if (r.stage === 'restarting' || r.stage === 'checking') { return schedule(2000); }
        return schedule(1500);
      }
      // sin resultado de esta versión pero ya corre la nueva: hecho
      if (s.current === S.target) return finish(true, r);
      setPhase('claim'); schedule(1500);
    }, function (e) {
      // el servicio está reiniciando (o la sesión aún no volvió): sondeo sin sesión con backoff
      setPhase('restarting', 'esperando a que el servicio vuelva…');
      waitPing();
    });
  }
  function waitPing() {
    var delay = 1000;
    (function tick() {
      if (S.done) return;
      if (Date.now() - S.t0 > 10 * 60e3) return finish(null);
      ping().then(function (p) {
        if (!(p && p.ok)) throw new Error('sin ping');
        setPhase('checking', 'el servicio responde' + (p.version ? ' (v' + p.version + ')' : ''));
        if (p.version && p.version === S.target) { S.timer = setTimeout(function () { poll(); }, 1200); return; }
        schedule(1500);
      }, function () {
        delay = Math.min(5000, Math.round(delay * 1.5));
        S.timer = setTimeout(tick, delay);
      });
    })();
  }

  /* ---------------- arranque ---------------- */
  function boot() {
    call('status').then(function (s) {
      if (!s || s.publisher) return;                                   // la central publicadora nunca se auto-actualiza
      var r = s.result || {};
      var inFlight = s.applying || (r.version && r.ok === null && ['restarting', 'checking', 'reverting', 'downloading', 'verifying', 'backup', 'applying', 'npm', 'claim'].indexOf(r.stage) >= 0 && Date.now() - Date.parse(r.at || 0) < 15 * 60e3);
      if (inFlight) { S.status = s; S.t0 = Date.now(); showProgress((s.applying && s.applying.version) || r.version); setPhase((s.applying && s.applying.stage) || r.stage); return schedule(1000); }
      var after = function (s2) {
        if (!s2 || s2.publisher) return;
        if (S.deep && !s2.latest) { S.deep = ''; showUpToDate(s2.current); return; }   // enlace de un clic pero ya está en la última versión
        if (!s2.latest) return;
        if (S.deep) { S.deep = ''; showAvailable(s2); return; }            // enlace de un clic: se muestra aunque estuviera silenciado o pospuesto
        if (!s2.available) return;
        try { if (sessionStorage.getItem(LATER_KEY) === s2.latest.version) return; } catch (e) {}
        showAvailable(s2);
      };
      // v176: el aviso llega EMPUJADO por la central al publicar (cloud-notify); aquí solo se consulta el feed si la foto local es vieja (6 h)
      // o si venimos del enlace de un clic (?update=N). Mientras el panel está abierto, se mira el estado LOCAL (sin red) cada minuto.
      var stale = !!S.deep || !s.checked_at || (Date.now() - Date.parse(s.checked_at) > 6 * 60 * 60e3);
      if (stale) call('check', S.deep ? { force: true } : {}).then(function (c) {
        if (c && c.ok === false && S.deep) { S.deep = ''; return showCheckFailed(c); }                    // v271
        after(c && c.ok !== false ? Object.assign({}, s, c) : s);
      }, function (e) { if (S.deep) { S.deep = ''; return showCheckFailed({ code: e && e.code, error: e && e.message }); } after(s); });
      else after(s);
      if (!S.root) watchLocal();
    }, function () { /* sin sesión o serverless: silencio */ });
  }
  /* v176 — vigilancia LOCAL (sin tocar el cloud): cada 60 s con la pestaña visible, status local; si la central empujó un aviso, sale al minuto */
  function watchLocal() {
    if (S.watching) return; S.watching = true;
    var tick = function () {
      if (S.root || S.done || document.visibilityState !== 'visible') return;
      call('status').then(function (s) { if (s && !s.publisher && s.available && s.latest) { try { if (sessionStorage.getItem(LATER_KEY) === s.latest.version) return; } catch (e) {} showAvailable(s); } }, function () {});
    };
    setInterval(tick, 60e3);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') tick(); });
  }
  waitForUser(boot);
})();

/*!
 * bytgon-companion.js — v1
 * Companion UNIFICADO para admin.html: da al dragón nativo (BytgonPet) las
 * MISMAS funciones que el de la extensión (menú, chat, modo cursor, copiar),
 * lo conecta con TODOS los labs de Bytgon y lo hace más VIVO con burbujas que
 * usan datos reales del dragón (/api/avatar-quest). Funciona SIN la extensión.
 * No rompe nada: se apoya en BytgonPet y en el mismo pixel-art (dragon-custom).
 *
 * Cárgalo tras dragon-fly.js + dragon-custom.js:
 *   <script src="assets/dragon-fly.js" defer></script>
 *   <script src="assets/dragon-custom.js" defer></script>
 *   <script src="assets/bytgon-companion.js" defer></script>
 */
(function () {
  'use strict';
  if (window.__BYTGON_ADMIN_COMPANION__) return; window.__BYTGON_ADMIN_COMPANION__ = true;

  var LABS = [
    { t: '📁 Files Lab', u: '/files-lab.html' },
    { t: '🗓️ Task Lab', u: '/task-lab.html' },
    { t: '🎨 Image Studio', u: '/image-studio.html' },
    { t: '🎬 Video Studio', u: '/video-studio.html' },
    { t: '🐉 Avatar Lab', u: '/avatar-lab.html' },
    { t: '🎮 Pixel Lab', u: '/pixel-lab.html' }
  ];
  var BUBBLES = [
    '¡Hola! Aquí sigo, contigo ✨', 'Cada token me hace brillar más ☀️',
    '¿Creamos algo hermoso hoy? 💛', 'Soy tu Bytgon, y estoy vivo 🐉',
    'Tócame y pídeme lo que quieras 🌟'
  ];
  var CACHE_KEY = 'bytgon_quest_cache', TTL = 180000;

  /* ---------- estilos ---------- */
  var css = document.createElement('style');
  BytgonEmoji.setText(css, [
    '#byt-cmp-menu{position:fixed;z-index:100000;background:#151022;border:1px solid #3C2F63;border-radius:12px;padding:6px;box-shadow:0 18px 50px #000a;display:none;min-width:190px;font:13px -apple-system,Segoe UI,Roboto,Arial}',
    '#byt-cmp-menu.on{display:block;animation:bytpop .12s ease}',
    '@keyframes bytpop{from{opacity:0;transform:translateY(6px) scale(.97)}to{opacity:1;transform:none}}',
    '#byt-cmp-menu .hd{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#75699A;padding:6px 8px 3px}',
    '#byt-cmp-menu button{display:flex;align-items:center;gap:8px;width:100%;text-align:left;background:transparent;border:0;color:#F3EFFF;padding:7px 9px;border-radius:8px;cursor:pointer;font:inherit}',
    '#byt-cmp-menu button:hover{background:#241a44}',
    '#byt-cmp-bubble{position:fixed;z-index:100000;background:#fffdf6;color:#3a2a63;font:600 12px -apple-system,Segoe UI,Roboto,Arial;padding:7px 12px;border-radius:12px;max-width:230px;box-shadow:0 8px 20px #0007;display:none;pointer-events:none}',
    '#byt-cmp-bubble.on{display:block;animation:bytpop .16s ease}',
    '#byt-cmp-bubble::after{content:"";position:absolute;bottom:-6px;left:24px;border:6px solid transparent;border-top-color:#fffdf6}'
  ].join('\n'));
  document.head.appendChild(css);

  var menu = document.createElement('div'); menu.id = 'byt-cmp-menu';
  menu.innerHTML =
    BytgonEmoji.html('<div class="hd">Bytgon</div>' +
    '<button data-a="chat"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-message-circle"/></svg> Chat con Bytgon</button>' +
    '<button data-a="cursor"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-target"/></svg> Modo cursor</button>' +
    '<button data-a="copy"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-clipboard-list"/></svg> Copiar esta página</button>' +
    '<button data-a="state"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-bytgon-dragon"/></svg> ¿Cómo está mi dragón?</button>' +
    '<div class="hd">Labs</div>' +
    LABS.map(function (l) { return '<button data-u="' + l.u + '">' + l.t + '</button>'; }).join('') +
    '<div class="hd"></div><button data-a="hide"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-hand"/></svg> Ocultar</button>');
  var bubble = document.createElement('div'); bubble.id = 'byt-cmp-bubble';
  function mount() { document.body.appendChild(menu); document.body.appendChild(bubble); }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);

  /* ---------- helpers ---------- */
  function spriteEl() { return document.querySelector('#bytgon-pet .nd-sprite'); }
  function spriteRect() { var s = spriteEl(); return s ? s.getBoundingClientRect() : { left: innerWidth - 90, top: innerHeight - 90, right: innerWidth - 20, width: 70, height: 70 }; }
  function toast(m) { try { if (window.toast) return window.toast(m); } catch (e) {} showBubble(m, 2600); }
  function showBubble(text, ms) {
    var r = spriteRect();
    BytgonEmoji.setText(bubble, text);
    bubble.style.left = Math.max(8, Math.min(r.left - 20, innerWidth - 250)) + 'px';
    bubble.style.top = Math.max(8, r.top - 46) + 'px';
    bubble.classList.add('on');
    clearTimeout(bubble._h); bubble._h = setTimeout(function () { bubble.classList.remove('on'); }, ms || 4200);
  }
  function openMenu() {
    var r = spriteRect();
    menu.classList.add('on');
    var mw = menu.offsetWidth || 200, mh = menu.offsetHeight || 320;
    var x = r.left - mw - 10; if (x < 8) x = Math.min(r.right + 10, innerWidth - mw - 8);
    var y = r.top - 10; if (y + mh > innerHeight - 8) y = innerHeight - mh - 8;
    menu.style.left = Math.max(8, x) + 'px'; menu.style.top = Math.max(8, y) + 'px';
  }
  function closeMenu() { menu.classList.remove('on'); }

  /* ---------- estado del dragón (cacheado para fluidez) ---------- */
  function readCache() { try { var c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c && Date.now() - c.ts < TTL) return c.d; } catch (e) {} return null; }
  function writeCache(d) { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), d: d })); } catch (e) {} }
  async function fetchState(force) {
    if (!force) { var c = readCache(); if (c) return c; }
    try {
      var u = window.firebase && window.firebase.auth && window.firebase.auth().currentUser;
      if (!u) return null;
      var t = await u.getIdToken();
      var r = await fetch('/api/avatar-quest?action=state', { headers: { Authorization: 'Bearer ' + t } });
      if (!r.ok) return null;
      var d = await r.json(); writeCache(d); return d;
    } catch (e) { return null; }
  }
  function fmt(n) { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n); }
  function stateBubble(s) {
    if (!s) return showBubble('Inicia sesión y te cuento cómo voy ✨');
    if (!s.hatched) return showBubble('Todavía no tengo forma ✨ Dámela en Avatar Lab cuando quieras');   /* v224 · sin la historia del huevo */
    var msg = 'Nivel ' + s.level + ' · ' + (s.level_name || '') + ' · ' + fmt(s.tokens) + ' tokens de luz ☀️';
    if (s.evolution && s.evolution.level_up_available) msg = '¡Puedo evolucionar! Ábreme en Avatar Lab ✨';
    else if (s.manual_pending) msg = 'Tengo una evolución pendiente: súbeme mis imágenes ✋';
    showBubble(msg, 6000);
  }

  /* ---------- acciones ---------- */
  menu.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; closeMenu();
    if (b.dataset.u) { window.open(b.dataset.u, '_blank'); return; }
    var a = b.dataset.a;
    if (a === 'cursor') { try { window.BytgonPet && window.BytgonPet.setCursorMode(true); showBubble('🎯 Modo cursor activado (doble-clic para salir)'); } catch (x) {} }
    else if (a === 'copy') { var txt = (document.body.innerText || '').slice(0, 100000); navigator.clipboard.writeText(txt).then(function () { toast('📋 Página copiada (' + txt.length + ' caract.)'); }, function () { toast('No pude copiar'); }); }
    else if (a === 'state') { fetchState(true).then(stateBubble); }
    else if (a === 'hide') { var d = document.getElementById('bytgon-pet'); if (d) d.style.display = 'none'; showBubble('Vuelvo con Alt+B o recargando 👋'); }
    else if (a === 'chat') {
      try { window.dispatchEvent(new CustomEvent('bytgon:companion-chat')); } catch (x) {}
      var ta = document.querySelector('textarea:not([style*="display: none"])');
      if (ta) { ta.scrollIntoView({ behavior: 'smooth', block: 'center' }); ta.focus(); showBubble('Escríbeme aquí 💬'); }
      else showBubble('Abre el chat del panel y pídeme lo que quieras 💬');
    }
  });
  // cerrar al hacer clic fuera
  document.addEventListener('pointerdown', function (e) { if (!menu.contains(e.target) && !(e.target.closest && e.target.closest('#bytgon-pet'))) closeMenu(); }, true);

  /* ---------- tap en el dragón → menú (sin romper drag/doble-clic) ---------- */
  function wireSprite() {
    var s = spriteEl(); if (!s) return setTimeout(wireSprite, 300);
    var dn = null;
    s.addEventListener('pointerdown', function (e) { dn = { x: e.clientX, y: e.clientY, t: Date.now() }; }, true);
    s.addEventListener('pointerup', function (e) {
      if (!dn) return;
      var moved = Math.hypot(e.clientX - dn.x, e.clientY - dn.y) > 5, quick = Date.now() - dn.t < 350;
      dn = null;
      if (!moved && quick) { if (menu.classList.contains('on')) closeMenu(); else setTimeout(openMenu, 0); }
    }, true);
    // si BytgonPet entra en modo cursor, cerramos el menú
    try { window.addEventListener('bytgon-pet:cursor-mode', function (ev) { if (ev.detail && ev.detail.active) closeMenu(); }); } catch (e) {}
  }
  wireSprite();

  /* ---------- vida: saludo + latido de burbujas con datos reales ---------- */
  var lastLevel = null;
  function heartbeat(first) {
    fetchState(false).then(function (s) {
      if (s && lastLevel != null && s.level > lastLevel) showBubble('¡Subí al nivel ' + s.level + '! 🐉✨');
      else if (s && s.newly_unlocked && s.newly_unlocked.length) showBubble('🏅 ¡Medalla de luz desbloqueada!');
      else if (first) { if (s) stateBubble(s); else showBubble(BUBBLES[0]); }
      else if (Math.random() < 0.6) showBubble(BUBBLES[Math.floor(Math.random() * BUBBLES.length)]);
      if (s) lastLevel = s.level;
    });
  }
  setTimeout(function () { heartbeat(true); }, 2500);
  setInterval(function () { if (!document.hidden) heartbeat(false); }, 90000);
})();

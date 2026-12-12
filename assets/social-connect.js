// /assets/social-connect.js — v213 · REDES 2 · conectar redes sociales desde el panel
// =====================================================================
// Qué arregla respecto a la v38-v200:
//   · «Guardar credenciales» daba siempre un error («network required»: en un servidor propio la ruta recibía el formulario vacío) y
//     «Autorizar» abría la ventana sin credenciales. Ahora hay UN botón, «Conectar»: guarda lo que esté escrito y abre la autorización.
//   · Las credenciales se guardan de verdad (data/social/accounts.local.json en el servidor), no en la memoria del proceso.
//   · 11 redes en vez de 4, ordenadas por facilidad: Telegram, Discord, Bluesky y Mastodon se conectan en un minuto, sin app de
//     desarrollador; YouTube, Facebook, Instagram, Threads, TikTok, LinkedIn y X, con la guía al día (nov-2026) y los avisos que importan.
//   · Varias VÍAS por red cuando las hay: Instagram y LinkedIn también se conectan pegando un token (sin ventana ni dirección de retorno).
//   · «Publicar ahora»: un texto, un archivo si quieres, las redes marcadas y listo; y, sin conectar nada, abrirlo ya escrito en la red.
//   · Dice como quién estás conectado, cuándo caduca y qué falta; los errores vienen en castellano y con qué hacer.
// v212 — «Conectar con Composio» en YouTube, Facebook e Instagram: un clic, sin crear ninguna app de desarrollador (Composio pone la app
//   aprobada). Solo pide pegar UNA vez la clave de API de Composio (o usa la que ya hubiera en Conectores). La vía con app propia sigue ahí.
//   TikTok no la tiene (Composio no tiene app propia de TikTok) y la pantalla lo dice. La guía manual de YouTube lleva el paso del
//   «dominio autorizado» de Google.
// v213 — YouTube «Con tu proyecto de Google»: sin dominio ni dirección de retorno (se pega la dirección de la página que no carga, o se
//   escribe un código en google.com/device) y con el cupo de subidas solo para ti; por Composio el cupo es compartido y la pantalla lo dice.
//   TikTok «Con Composio»: se le pregunta a TU Composio qué ofrece y manda lo que conteste. El borrador de TikTok deja copiar el texto.
// Rutas: GET /api/social-config (fichas del lateral, sin sesión) · GET /api/social y POST /api/social { action } (con la sesión del dueño)
//        · /api/upload-stream para subir el archivo elegido en «Publicar ahora».
// Expone window.SocialPublish(opts), window.SocialNetworks(), window.SocialReload() y window.SocialConnect.{open,compose}.
// =====================================================================
(function () {
  'use strict';
  if (window.__SOCIAL_CONNECT_V213__ || window.__SOCIAL_CONNECT_V212__ || window.__SOCIAL_CONNECT_V211__) return;
  window.__SOCIAL_CONNECT_V213__ = true; window.__SOCIAL_CONNECT_V212__ = true; window.__SOCIAL_CONNECT_V211__ = true;
  window.__SOCIAL_CONNECT_V38__ = true;   /* por si quedara cargado el módulo anterior: que no se monte dos veces */

  var SIDEBAR_LS_KEY = 'bytgon_sidebar_sections_v1', SIDEBAR_STATE_KEY = 'RedesSociales';
  function preExpandSidebarState() { try { var s = JSON.parse(localStorage.getItem(SIDEBAR_LS_KEY) || '{}'); if (s[SIDEBAR_STATE_KEY] !== false) { s[SIDEBAR_STATE_KEY] = false; localStorage.setItem(SIDEBAR_LS_KEY, JSON.stringify(s)); } } catch (e) {} }

  /* marca de cada red: color, clase de la ficha y logo (de la hoja de iconos; tres van dibujados aquí porque la hoja no los trae) */
  var META = {
    telegram: { color: '#26a5e4', cls: 'child-tg', brand: 'telegram', label: 'Telegram' }, discord: { color: '#5865f2', cls: 'child-dc', brand: 'discord', label: 'Discord' },
    bluesky: { color: '#0a7aff', cls: 'child-bs', brand: null, label: 'Bluesky' }, mastodon: { color: '#6364ff', cls: 'child-ms', brand: null, label: 'Mastodon' },
    youtube: { color: '#ff0000', cls: 'child-yt', brand: 'youtube', label: 'YouTube' }, facebook: { color: '#1877f2', cls: 'child-fb', brand: 'facebook', label: 'Facebook' },
    instagram: { color: '#e4405f', cls: 'child-ig', brand: 'instagram', label: 'Instagram' }, threads: { color: '#101010', cls: 'child-th', brand: 'threads', label: 'Threads' },
    tiktok: { color: '#00c8c0', cls: 'child-tt', brand: 'tiktok', label: 'TikTok' }, linkedin: { color: '#0a66c2', cls: 'child-li', brand: null, label: 'LinkedIn' }, x: { color: '#101010', cls: 'child-x', brand: 'x', label: 'X' },
    whatsapp: { color: '#25d366', cls: '', brand: 'whatsapp', label: 'WhatsApp' }   /* solo para «abrirlo ya escrito»: no se conecta */
  };
  var INLINE = {
    bluesky: '<svg class="bgi bgi-brand" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 10.8c-1.087-2.114-4.046-6.053-6.798-7.995C2.566.944 1.561 1.266.902 1.565.139 1.908 0 3.08 0 3.768c0 .69.378 5.65.624 6.479.815 2.736 3.713 3.66 6.383 3.364.136-.02.275-.039.415-.056-.138.022-.276.04-.415.056-3.912.58-7.387 2.005-2.83 7.078 5.013 5.19 6.87-1.113 7.823-4.308.953 3.195 2.05 9.271 7.733 4.308 4.267-4.308 1.172-6.498-2.74-7.078a8.741 8.741 0 0 1-.415-.056c.14.017.279.036.415.056 2.67.297 5.568-.628 6.383-3.364.246-.828.624-5.79.624-6.48 0-.688-.139-1.86-.902-2.203-.659-.299-1.664-.621-4.3 1.24C16.046 4.748 13.087 8.687 12 10.8Z"/></svg>',
    mastodon: '<svg class="bgi bgi-brand" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M21.3 8.2c0-4.1-2.7-5.3-2.7-5.3C17.2 2.3 14.9 2 12.5 2h-.1C10 2 7.7 2.3 6.3 2.9c0 0-2.7 1.2-2.7 5.3v3.3c.1 4 .7 8 4.4 9 1.7.4 3.2.5 4.4.5 2.1-.1 3.3-.8 3.3-.8l-.1-1.5s-1.5.5-3.2.4c-1.7-.1-3.5-.2-3.8-2.3v-.6s1.700.4 3.800.5c1.300.1 2.500-.1 3.800-.2 2.400-.3 4.500-1.800 4.800-3.100.4-2.100.3-5.200.3-5.200zm-3.200 5.400h-2V8.700c0-1-.4-1.600-1.300-1.600-1 0-1.500.6-1.500 1.900v2.700h-2V9c0-1.300-.5-1.900-1.500-1.900-.9 0-1.300.6-1.300 1.600v4.900h-2V8.600c0-1 .3-1.900.8-2.500.6-.6 1.300-1 2.200-1 1.100 0 1.900.4 2.400 1.200l.5.9.5-.9c.5-.8 1.300-1.200 2.400-1.200.9 0 1.700.3 2.200 1 .6.6.8 1.400.8 2.500v5z"/></svg>',
    linkedin: '<svg class="bgi bgi-brand" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="M4.5 2h15A2.5 2.5 0 0 1 22 4.500v15a2.500 2.500 0 0 1-2.500 2.500h-15A2.500 2.500 0 0 1 2 19.500v-15A2.500 2.500 0 0 1 4.500 2zm1.300 7.600V18h2.600V9.600H5.800zm1.300-4.100a1.550 1.550 0 1 0 0 3.100 1.550 1.550 0 0 0 0-3.100zm3.500 4.100V18h2.600v-4.300c0-1.100.300-1.900 1.400-1.900 1.100 0 1.200.900 1.200 1.900V18h2.600v-4.800c0-2.200-.600-3.800-2.900-3.800-1.100 0-1.900.600-2.300 1.200h-.100V9.600h-2.500z"/></svg>'
  };
  var CLASSIC = ['youtube', 'facebook', 'instagram', 'tiktok'];
  var ALL = ['telegram', 'discord', 'bluesky', 'mastodon', 'youtube', 'facebook', 'instagram', 'threads', 'tiktok', 'linkedin', 'x'];

  var CONFIG = null;   /* /api/social-config: { networks: { id: { connected } } } — para las fichas del lateral */
  var STATE = null;    /* /api/social: el detalle, con la sesión del dueño */
  var STALE = false;   /* interfaz nueva con un servidor aún sin reiniciar */

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ico(n, cls) { try { return (window.BytgonEmoji && BytgonEmoji.svg) ? BytgonEmoji.svg(n, cls || 'bgi-e') : ''; } catch (e) { return ''; } }
  function logo(net, color) { var m = META[net] || { label: '?' }; var inner = m.brand ? (window.BytgonEmoji && BytgonEmoji.svg ? BytgonEmoji.svg('brand-' + m.brand, 'bgi-brand') : '') : (INLINE[net] || ''); return '<i class="bi sc-logo" data-letter="' + esc((m.label || '?').charAt(0)) + '" style="color:' + (color || m.color) + ';display:inline-flex;align-items:center">' + inner + '</i>'; }
  /* respaldo: si la hoja de iconos en caché es antigua y no trae el símbolo, la inicial en el color de la marca (nunca un cuadro vacío) */
  var SHEET_P = null;
  function sheetText() { if (SHEET_P) return SHEET_P; var u = (window.BytgonEmoji && BytgonEmoji.sprite) || '/assets/bytgon-icons.svg?v=200'; SHEET_P = fetch(u, { cache: 'force-cache' }).then(function (r) { return r.ok ? r.text() : ''; }).catch(function () { return ''; }); return SHEET_P; }
  function ensureLogos(root) { sheetText().then(function (txt) { try { (root || document).querySelectorAll('.sc-logo').forEach(function (i) { var svg = i.querySelector('svg'); var use = svg && svg.querySelector('use'); if (!use) { if (!svg && !i.querySelector('.sc-letter')) { var s0 = document.createElement('span'); s0.className = 'sc-letter'; s0.textContent = i.dataset.letter || '?'; s0.style.cssText = 'font:800 20px/1 system-ui,sans-serif;color:' + (i.style.color || 'inherit'); i.appendChild(s0); } return; } var href = use.getAttribute('href') || ''; var id = href.slice(href.indexOf('#') + 1); var has = !!(txt && id && txt.indexOf('id="' + id + '"') >= 0); if (has) { svg.style.display = ''; var l = i.querySelector('.sc-letter'); if (l) l.remove(); return; } if (i.querySelector('.sc-letter')) return; var sp = document.createElement('span'); sp.className = 'sc-letter'; sp.textContent = i.dataset.letter || '?'; sp.style.cssText = 'font:800 20px/1 system-ui,sans-serif;color:' + (i.style.color || 'inherit'); svg.style.display = 'none'; i.appendChild(sp); }); } catch (e) {} }); }

  /* ──────────── datos ──────────── */
  function authed(url, opts) { if (typeof authedFetch === 'function') return authedFetch(url, opts); return fetch(url, opts); }
  function loadConfig() {
    return fetch('/api/social-config', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { CONFIG = (j && typeof j === 'object') ? j : { ok: false, networks: {} }; }).catch(function () { CONFIG = { ok: false, networks: {} }; }).then(function () { renderList(); return CONFIG; });
  }
  function loadState() {
    return authed('/api/social', { cache: 'no-store' }).then(function (r) { if (r.status === 404) { STALE = true; throw new Error('stale'); } return r.json().then(function (j) { if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || 'No se pudo leer el estado.'); STALE = false; STATE = j; var nets = {}; (j.networks || []).forEach(function (n) { nets[n.id] = { label: n.label, connected: !!n.connected, has_client: !!n.has_app }; }); CONFIG = { ok: true, networks: nets, redirect_uri: j.redirect_uri }; renderList(); return j; }); });
  }
  function post(action, body) {
    return authed('/api/social', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action: action }, body || {})) })
      .then(function (r) { return r.text().then(function (t) { var j = null; try { j = JSON.parse(t); } catch (e) {} if (r.status === 404) { STALE = true; throw new Error('Falta reiniciar Bytgon para terminar la actualización de Redes (el servidor aún es el anterior).'); } if (!r.ok || !j || j.ok === false) { var er = new Error((j && j.error) || ('El servidor contestó ' + r.status + '.')); er.code = j && j.code; throw er; } return j; }); }, function () { throw new Error('No hay conexión con tu Bytgon. Comprueba la red y vuelve a intentarlo.'); });
  }
  function net(id) { var n = null; if (STATE && STATE.networks) STATE.networks.forEach(function (x) { if (x.id === id) n = x; }); return n; }
  function isConnected(id) { return !!(CONFIG && CONFIG.networks && CONFIG.networks[id] && CONFIG.networks[id].connected); }

  /* ──────────── estilos ──────────── */
  function injectStyles() {
    if (document.getElementById('_social3dStyles')) return;
    var s = document.createElement('style'); s.id = '_social3dStyles';
    s.textContent = '.social3d-parent{display:flex;justify-content:center;align-items:flex-start;gap:10px;padding:4px 0 12px;flex-wrap:wrap}' +
      '.social3d-child{width:52px;height:52px;display:flex;justify-content:center;align-items:center;transition:box-shadow .18s ease-out,background .18s ease-out,border-color .18s ease-out;border-radius:12px;margin:0 3px;box-shadow:inset 1px 1px 3px rgba(255,255,255,.8),0 3px 10px rgba(0,0,0,.08);background:#f7f9fc;border:1px solid var(--border,transparent);cursor:pointer;position:relative}' +
      '.social3d-child:hover{background:#fff;box-shadow:0 6px 16px rgba(12,54,173,.18)}' +
      '.social3d-btn,.social3d-more{cursor:pointer;width:100%;height:100%;border:none;background:transparent;font-size:22px;display:flex;align-items:center;justify-content:center;line-height:1;color:var(--muted,#5a6170)}' +
      '.social3d-btn .bgi,.social3d-more .bgi{width:24px;height:24px}' +
      '.social3d-connected-badge{position:absolute;bottom:-9px;left:50%;transform:translateX(-50%);background:#10b981;color:#fff;font-size:8.5px;font-weight:700;padding:2px 6px;border-radius:999px;white-space:nowrap;pointer-events:none;z-index:2;box-shadow:0 2px 6px rgba(16,185,129,.45);display:inline-flex;align-items:center;gap:2px}.social3d-connected-badge .bgi{width:9px;height:9px}' +
      '.social3d-child.is-connected{box-shadow:inset 1px 1px 3px rgba(255,255,255,.8),0 0 0 2.5px #10b981,0 4px 16px rgba(16,185,129,.3)!important}' +
      '.social3d-label{font-size:9.5px;color:var(--muted,#5a6170);text-align:center;margin-top:3px;line-height:1.2;font-weight:600;letter-spacing:.2px}' +
      '.social3d-wrap{display:flex;flex-direction:column;align-items:center;gap:3px;position:relative}' +
      /* ventana */
      '.scx-back{position:fixed;inset:0;background:rgba(8,18,45,.55);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px}' +
      '.scx{max-width:580px;width:100%;max-height:92vh;overflow:auto;background:var(--panel,#fff);color:var(--ink,#0b1a3a);border:1px solid var(--border,#dfe7f5);border-radius:16px;font-family:inherit;box-shadow:0 24px 70px rgba(8,18,45,.3);-webkit-overflow-scrolling:touch}' +
      '.scx-hd{display:flex;align-items:center;gap:10px;padding:16px 18px 12px;position:sticky;top:0;background:var(--panel,#fff);z-index:2;border-bottom:1px solid var(--border,#e6ecf7)}.scx-hd h3{margin:0;flex:1;font-size:16px;line-height:1.25}.scx-hd .sc-logo .bgi{width:26px;height:26px}' +
      '.scx-x,.scx-bk{background:transparent;border:0;color:var(--ink,#0b1a3a);cursor:pointer;width:36px;height:36px;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;font-size:20px;flex:none}.scx-x:hover,.scx-bk:hover{background:var(--soft,rgba(12,54,173,.07))}.scx-x .bgi,.scx-bk .bgi{width:18px;height:18px}' +
      '.scx-bd{padding:14px 18px 18px}.scx-sec{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted,#6b7a99);margin:14px 2px 6px}.scx-sec:first-child{margin-top:0}' +
      '.scx-row{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:var(--soft,rgba(12,54,173,.045));border:1px solid transparent;border-radius:12px;padding:10px 12px;margin:0 0 6px;cursor:pointer;color:inherit;font:inherit;min-height:54px}.scx-row:hover{border-color:var(--blue,#0c36ad);background:var(--panel,#fff)}.scx-row .sc-logo .bgi{width:24px;height:24px}' +
      '.scx-row b{display:block;font-size:14px}.scx-row small{display:block;color:var(--muted,#6b7a99);font-size:11.5px;margin-top:1px;line-height:1.35}.scx-row .scx-go{margin-left:auto;color:var(--muted,#6b7a99);flex:none}.scx-row .scx-go .bgi{width:16px;height:16px}.scx-row .scx-meta{flex:1;min-width:0}' +
      '.scx-pill{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,.14);color:#047857;white-space:nowrap}.scx-pill.t{background:var(--soft,rgba(12,54,173,.08));color:var(--blue,#0c36ad)}.scx-pill .bgi{width:10px;height:10px}' +
      '.scx-box{background:var(--soft,rgba(12,54,173,.05));border-radius:12px;padding:11px 12px;margin:0 0 12px;font-size:12.5px;line-height:1.5}.scx-box.ok{background:rgba(16,185,129,.10)}.scx-box.warn{background:rgba(245,158,11,.13);color:#7c4a03}.scx-box.err{background:rgba(239,68,68,.10);color:#991b1b}.scx-box b{font-weight:700}' +
      '.scx-ru{display:flex;gap:6px;align-items:center;margin-top:6px}.scx-ru .scx-btn{flex:none!important}.scx-ru code{flex:1;font-size:11.5px;word-break:break-all;background:var(--panel,#fff);padding:7px 9px;border-radius:8px;border:1px solid var(--border,#dfe7f5);color:var(--ink,#0b1a3a)}' +
      '.scx ol{margin:6px 0 0 18px;padding:0;font-size:12.5px;line-height:1.6}.scx ol li{margin:0 0 5px}.scx code{background:var(--soft,rgba(12,54,173,.07));padding:1px 5px;border-radius:5px;font-size:11.5px}' +
      '.scx-links{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0}.scx-links a{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;color:var(--blue,#0c36ad);background:var(--panel,#fff);border:1px solid var(--border,#dfe7f5);border-radius:999px;padding:6px 11px;text-decoration:none}.scx-links a:hover{border-color:var(--blue,#0c36ad)}.scx-links a .bgi{width:12px;height:12px}' +
      '.scx-f{display:flex;flex-direction:column;gap:4px;margin:0 0 10px;font-size:12px;font-weight:600}.scx-f input,.scx-f select{padding:10px 11px;background:var(--panel,#fff);border:1px solid var(--border,#cfd9ec);border-radius:10px;color:var(--ink,#0b1a3a);font:inherit;font-weight:400;font-size:14px;width:100%;box-sizing:border-box}.scx-f input:focus,.scx-f select:focus{outline:2px solid var(--blue,#0c36ad);outline-offset:1px;border-color:transparent}.scx-f small{font-weight:400;color:var(--muted,#6b7a99);line-height:1.4}' +
      '.scx-acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;align-items:center;position:sticky;bottom:0;background:var(--panel,#fff);padding:10px 0 12px;margin-bottom:-12px;z-index:1;box-shadow:0 -10px 14px -12px rgba(8,18,45,.18)}.scx-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:11px 18px;border-radius:999px;border:0;font:inherit;font-weight:700;font-size:14px;cursor:pointer;color:#fff;background:var(--blue,#0c36ad);min-height:44px}.scx-btn:disabled{opacity:.6;cursor:default}.scx-btn .bgi{width:16px;height:16px}' +
      '.scx-btn.ghost{background:transparent;color:var(--ink,#0b1a3a);border:1px solid var(--border,#cfd9ec);font-weight:600}.scx-btn.ghost:hover{border-color:var(--blue,#0c36ad)}.scx-btn.danger{background:transparent;color:#b91c1c;border:1px solid rgba(185,28,28,.35);font-weight:600;margin-left:auto}' +
      '.scx-msg{margin-top:12px;font-size:13px;line-height:1.5;min-height:20px}.scx-msg.ok{color:#047857}.scx-msg.err{color:#b91c1c}.scx-msg.warn{color:#92400e}.scx-msg small{display:block;color:var(--muted,#6b7a99);margin-top:2px}' +
      '.scx-who{display:flex;align-items:center;gap:12px}.scx-who b{font-size:15px}.scx-who small{display:block;color:var(--muted,#6b7a99);font-size:12px}' +
      '.scx-tiny{font-size:11.5px;color:var(--muted,#6b7a99);line-height:1.5;margin-top:10px}.scx-tiny a,.scx-link{color:var(--blue,#0c36ad);background:none;border:0;padding:0;font:inherit;cursor:pointer;text-decoration:underline}' +
      '.scx [hidden]{display:none!important}' +
      '.scx-det{margin:0 0 12px;font-size:12.5px;line-height:1.5;border:1px solid var(--border,#dfe7f5);border-radius:12px;padding:9px 12px}.scx-det summary{cursor:pointer;font-weight:700}.scx-det p{margin:8px 0 0}.scx-code{font-size:20px!important;font-weight:800;letter-spacing:.12em;text-align:center}' +
      '.scx-key{border:1px dashed var(--border,#cfd9ec);border-radius:12px;padding:11px 12px 2px;margin:0 0 12px}.scx-key>b{display:block;font-size:12.5px;margin-bottom:2px}.scx-note{font-size:12px;line-height:1.5;color:var(--muted,#6b7a99);margin:0 0 10px;padding-left:10px;border-left:3px solid var(--border,#cfd9ec)}' +
      '.scx-ways{display:flex;gap:6px;margin:0 0 12px;flex-wrap:wrap}.scx-way{flex:1 1 0;min-width:128px;text-align:left;border:1px solid var(--border,#cfd9ec);background:var(--panel,#fff);color:inherit;border-radius:12px;padding:8px 11px;cursor:pointer;font:inherit;min-height:46px}.scx-way b{display:block;font-size:12.5px;line-height:1.25}.scx-way small{display:block;font-size:10.5px;color:var(--muted,#6b7a99);margin-top:2px}.scx-way.on{border-color:var(--blue,#0c36ad);box-shadow:inset 0 0 0 1.5px var(--blue,#0c36ad);background:var(--soft,rgba(12,54,173,.05))}' +
      '.scx-chk{display:flex;gap:9px;align-items:flex-start;font-size:12.5px;line-height:1.45;margin:0 0 10px;cursor:pointer;font-weight:600}.scx-chk input{margin:2px 0 0;width:18px;height:18px;flex:none}.scx-chk small{display:block;color:var(--muted,#6b7a99);font-weight:400}' +
      '.scx-f textarea{padding:10px 11px;background:var(--panel,#fff);border:1px solid var(--border,#cfd9ec);border-radius:10px;color:var(--ink,#0b1a3a);font:inherit;font-weight:400;font-size:14px;line-height:1.45;width:100%;box-sizing:border-box;resize:vertical;min-height:104px}.scx-f textarea:focus{outline:2px solid var(--blue,#0c36ad);outline-offset:1px;border-color:transparent}' +
      '.scx-media{display:flex;gap:6px;align-items:stretch}.scx-media input[type=text]{flex:1;min-width:0}.scx-media .scx-btn{flex:none!important;padding:8px 14px;min-height:42px;white-space:nowrap}' +
      '.scx-prog{height:6px;border-radius:99px;background:var(--soft,rgba(12,54,173,.08));overflow:hidden;margin-top:6px}.scx-prog i{display:block;height:100%;background:var(--blue,#0c36ad);width:0;transition:width .15s linear}' +
      '.scx-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 6px}.scx-chip{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--border,#cfd9ec);background:var(--panel,#fff);color:inherit;border-radius:999px;padding:7px 13px 7px 9px;cursor:pointer;font:inherit;font-size:13px;font-weight:600;min-height:42px}.scx-chip .sc-logo .bgi{width:18px;height:18px}.scx-chip .scx-tick{display:none;color:#047857}.scx-chip .scx-tick .bgi{width:13px;height:13px}.scx-chip.on{border-color:#10b981;background:rgba(16,185,129,.10)}.scx-chip.on .scx-tick{display:inline-flex}.scx-chip.no{opacity:.5}' +
      '.scx-res div{padding:9px 11px;border-radius:10px;margin:8px 0 0;font-size:12.5px;line-height:1.5;background:rgba(16,185,129,.10)}.scx-res div.bad{background:rgba(239,68,68,.10);color:#991b1b}.scx-res a{color:var(--blue,#0c36ad);font-weight:700}.scx-res small{display:block;opacity:.85}' +
      '.scx-log{font-size:12px;line-height:1.5;color:var(--muted,#6b7a99)}.scx-log div{display:flex;gap:8px;align-items:baseline;padding:3px 2px}.scx-log b{color:var(--ink,#0b1a3a);font-weight:600}.scx-log a{color:var(--blue,#0c36ad)}.scx-log .bad{color:#b91c1c}' +
      '.social3d-pub{display:block;margin:2px auto 0;padding:5px 12px;border-radius:999px;border:1px solid var(--border,#cfd9ec);background:transparent;color:var(--blue,#0c36ad);font:inherit;font-size:11px;font-weight:700;cursor:pointer}.social3d-pub:hover{border-color:var(--blue,#0c36ad)}' +
      '@media (max-width:560px){.scx-back{padding:0;align-items:flex-end}.scx{max-height:94vh;border-radius:18px 18px 0 0;border-bottom:0}.scx-btn{flex:1 1 auto}.scx-btn.danger{margin-left:0}.scx-way{flex:1 1 100%}}';
    document.head.appendChild(s);
  }

  /* ──────────── lateral ──────────── */
  function injectSection() {
    var conv = document.getElementById('csConversationsSection');
    if (!conv || document.getElementById('csSocialSection')) return;
    preExpandSidebarState(); injectStyles();
    var sec = document.createElement('div'); sec.className = 'cs-section'; sec.id = 'csSocialSection';
    sec.innerHTML = '<h4 style="display:flex;align-items:center;justify-content:space-between;gap:6px"><span><i class="bi bi-share" style="display:inline-flex;align-items:center;">' + ico('share-2', 'bgi') + '</i> Redes Sociales</span>' +
      '<button class="btn btn-ghost" id="socialRefreshBtn" type="button" style="padding:3px 7px;font-size:10px" title="Recargar estado">' + ico('refresh-cw') + '</button></h4>' +
      '<div class="social3d-parent" id="socialList"></div><button class="social3d-pub" id="socialComposeBtn" type="button" hidden>Publicar ahora</button><div class="cs-help" style="font-size:10px;opacity:.75;margin-top:4px;text-align:center">Conecta tus cuentas — el agente podrá publicar por ti.</div>';
    conv.parentNode.insertBefore(sec, conv.nextSibling);
    sec.querySelector('#socialRefreshBtn').addEventListener('click', function (e) { e.stopPropagation(); loadConfig(); });
    sec.querySelector('#socialComposeBtn').addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openModal(null, 'compose'); });
    renderList();
  }
  function tile(key) {
    var meta = META[key]; var connected = isConnected(key); var wrap = document.createElement('div'); wrap.className = 'social3d-wrap';
    wrap.innerHTML = '<div class="social3d-child ' + meta.cls + (connected ? ' is-connected' : '') + '" data-net="' + key + '" title="' + esc(meta.label) + ' — ' + (connected ? 'conectado' : 'pulsa para conectar') + '">' +
      '<button class="social3d-btn" type="button" aria-label="' + (connected ? 'Gestionar ' : 'Conectar ') + esc(meta.label) + '">' + logo(key, connected ? '#10b981' : meta.color) + '</button>' +
      (connected ? '<span class="social3d-connected-badge">' + ico('check') + ' Activado</span>' : '') + '</div><div class="social3d-label">' + esc(meta.label) + '</div>';
    wrap.querySelector('.social3d-child').addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openModal(key); });
    return wrap;
  }
  function renderList() {
    var parent = document.getElementById('socialList'); if (!parent) return;
    parent.innerHTML = '';
    /* lo conectado + las cuatro de siempre; el resto, detrás de «Más redes» */
    var show = ALL.filter(function (k) { return isConnected(k) || CLASSIC.indexOf(k) >= 0; });
    show.forEach(function (k) { parent.appendChild(tile(k)); });
    var more = document.createElement('div'); more.className = 'social3d-wrap';
    more.innerHTML = '<div class="social3d-child" data-more="1" title="Ver todas las redes"><button class="social3d-more" type="button" aria-label="Más redes">' + ico('plus', 'bgi') + '</button></div><div class="social3d-label">Más redes</div>';
    more.querySelector('.social3d-child').addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openModal(null); });
    parent.appendChild(more);
    var pubBtn = document.getElementById('socialComposeBtn'); if (pubBtn) pubBtn.hidden = !ALL.some(isConnected);
    ensureLogos(parent);
  }

  /* ──────────── ventana ──────────── */
  var MODAL = null;
  function closeModal() { if (MODAL) { try { MODAL.back.remove(); } catch (e) {} if (MODAL.onKey) document.removeEventListener('keydown', MODAL.onKey); MODAL = null; } }
  function openModal(network, view) {
    injectStyles(); closeModal();
    var back = document.createElement('div'); back.className = 'scx-back'; back.innerHTML = '<div class="scx" role="dialog" aria-modal="true"><div class="scx-hd"></div><div class="scx-bd"></div></div>';
    document.body.appendChild(back);
    MODAL = { back: back, hd: back.querySelector('.scx-hd'), bd: back.querySelector('.scx-bd'), network: network, way: {}, force: null, sel: null, file: null, onKey: function (e) { if (e.key === 'Escape') closeModal(); } };
    back.addEventListener('click', function (e) { if (e.target === back) closeModal(); }); document.addEventListener('keydown', MODAL.onKey);
    MODAL.bd.innerHTML = '<div class="scx-box">Cargando…</div>'; head(view === 'compose' ? 'Publicar ahora' : (network ? ('Conectar ' + (META[network] ? META[network].label : '')) : 'Redes sociales'), view === 'compose' ? null : network, !!network || view === 'compose');
    loadState().then(function () { if (!MODAL) return; if (view === 'compose') viewCompose(network ? [network] : null); else if (network) viewNetwork(network); else viewHub(); }, function (e) {
      if (!MODAL) return; var stale = STALE || (e && e.message === 'stale');
      MODAL.bd.innerHTML = '<div class="scx-box ' + (stale ? 'warn' : 'err') + '">' + (stale ? '<b>Falta reiniciar Bytgon.</b> La pantalla de Redes ya es la nueva, pero el servidor todavía es el anterior. Reinícialo (o actualiza desde el panel) y vuelve a abrir esta ventana.' : '<b>No he podido leer tus redes.</b> ' + esc(e && e.message || '') + '<br>Comprueba que has iniciado sesión en el panel y vuelve a intentarlo.') + '</div>';
    });
  }
  function head(title, network, withBack) {
    if (!MODAL) return;
    MODAL.hd.innerHTML = (withBack ? '<button class="scx-bk" type="button" title="Todas las redes" aria-label="Todas las redes">' + ico('arrow-left', 'bgi') + '</button>' : '') + (network ? logo(network) : '<i class="bi" style="display:inline-flex;color:var(--blue,#0c36ad)">' + ico('share-2', 'bgi') + '</i>') + '<h3>' + esc(title) + '</h3><button class="scx-x" type="button" aria-label="Cerrar">' + ico('x', 'bgi') + '</button>';
    MODAL.hd.querySelector('.scx-x').addEventListener('click', closeModal);
    var bk = MODAL.hd.querySelector('.scx-bk'); if (bk) bk.addEventListener('click', function () { MODAL.network = null; MODAL.force = null; viewHub(); });
    ensureLogos(MODAL.hd);
  }
  function mins(n) { var pref = null; (n.ways || []).forEach(function (w) { if (!pref && w.prefer) pref = w; }); return n.kind === 'token' ? 'en ' + n.minutes + ' min · sin app' : (n.has_broker ? (pref ? pref.label.replace(/^Con /, 'con ') + ' · o un clic con Composio' : 'un clic con Composio · o con tu propia app') : 'unos ' + n.minutes + ' min · con app de desarrollador'); }
  function whoText(n) { var a = n.account || {}; return (a.name || n.label) + (a.handle && a.handle !== a.name ? ' · ' + a.handle : ''); }
  function staleBox() {
    var s = (STATE && STATE.stale) || []; var older = !!STATE && (!STATE.composio || !(parseFloat(STATE.build) >= 213));
    if (!s.length) return older ? '<div class="scx-box warn" id="scxStale"><b>Falta reiniciar Bytgon para terminar esta actualización.</b> Hasta entonces no aparecen las vías nuevas (YouTube con tu proyecto de Google, «Conectar con Composio» donde falte); lo demás funciona como antes.</div>' : '';
    var win = s.indexOf('social-oauth-callback') >= 0 || s.indexOf('social-oauth-start') >= 0, plan = s.indexOf('social-publish') >= 0;
    return '<div class="scx-box warn" id="scxStale"><b>Falta reiniciar Bytgon para terminar esta actualización.</b> ' + (win ? 'Hasta entonces no se puede conectar con ventana de autorización (YouTube, Facebook, TikTok…). ' : '') + (plan ? 'Las publicaciones programadas siguen con el código anterior. ' : '') + 'Lo demás ya funciona: las redes «de un minuto», pegar un token y «Publicar ahora».</div>';
  }
  function when(ts) { try { var d = new Date(ts); return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }
  function recentLog() {
    var r = (STATE && STATE.recent) || []; if (!r.length) return '';
    return '<div class="scx-sec">Últimas publicaciones</div><div class="scx-log">' + r.map(function (x) { var lab = META[x.network] ? META[x.network].label : x.network; return '<div><span class="' + (x.ok ? '' : 'bad') + '">' + (x.ok ? '✓' : '✗') + '</span><b>' + esc(lab) + '</b><span>' + esc(when(x.at)) + '</span>' + (x.ok ? (x.url ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">ver</a>' : '') : '<span class="bad">' + esc(String(x.error || '').slice(0, 90)) + '</span>') + '</div>'; }).join('') + '</div>';
  }

  /* ── todas las redes ── */
  function viewHub() {
    if (!MODAL || !STATE) return; head('Redes sociales', null, false);
    var nets = STATE.networks || []; var conn = nets.filter(function (n) { return n.connected; }), fast = nets.filter(function (n) { return !n.connected && n.kind === 'token'; }), one = nets.filter(function (n) { return !n.connected && n.kind !== 'token' && n.has_broker; }), app = nets.filter(function (n) { return !n.connected && n.kind !== 'token' && !n.has_broker; });
    function row(n) { return '<button class="scx-row" type="button" data-open="' + n.id + '">' + logo(n.id) + '<span class="scx-meta"><b>' + esc(n.label) + '</b><small>' + (n.connected ? esc(whoText(n)) + (n.via === 'composio' ? ' · por Composio' : '') + (n.needs_reconnect ? ' · hay que volver a conectar' : (n.days_left != null && n.days_left <= 10 ? ' · caduca en ' + Math.max(0, n.days_left) + ' días' : '')) : esc(mins(n)) + (n.has_app ? ' · app guardada' : '')) + '</small></span>' + (n.connected ? '<span class="scx-pill">' + ico('check') + ' Conectado</span>' : '') + '<span class="scx-go">' + ico('chevron-right', 'bgi') + '</span></button>'; }
    var h = staleBox();
    h += '<div class="scx-acts" style="position:static;box-shadow:none;margin:0 0 6px;padding:0"><button class="scx-btn" type="button" id="scxCompose">' + ico('send') + ' Publicar ahora</button></div>';
    if (conn.length) h += '<div class="scx-sec">Conectadas</div>' + conn.map(row).join('');
    if (fast.length) h += '<div class="scx-sec">En un minuto · sin crear ninguna app</div>' + fast.map(row).join('');
    if (one.length) h += '<div class="scx-sec">Con un clic (Composio) · o con tu propia app</div>' + one.map(row).join('');
    if (app.length) h += '<div class="scx-sec">Con app de desarrollador · guía paso a paso</div>' + app.map(row).join('');
    h += recentLog();
    h += '<div class="scx-tiny">Con una red conectada puedes publicar desde aquí («Publicar ahora»), pedírselo al agente («publica este vídeo en Telegram y en YouTube») o programarlo en el planificador. YouTube, Facebook e Instagram se conectan con un clic por la vía «Con Composio». Las credenciales se guardan solo en este equipo.' + (STATE.checked ? ' Guías revisadas con la documentación de cada red el ' + esc(String(STATE.checked).split('-').reverse().join('/')) + '.' : '') + '</div>';
    MODAL.bd.innerHTML = h; ensureLogos(MODAL.bd);
    MODAL.bd.querySelectorAll('[data-open]').forEach(function (b) { b.addEventListener('click', function () { MODAL.network = b.dataset.open; MODAL.force = null; viewNetwork(b.dataset.open); }); });
    MODAL.bd.querySelector('#scxCompose').addEventListener('click', function () { viewCompose(null); });
  }

  /* ── una red ── */
  function pickWay(n) {
    var ws = n.ways || [], w = null, saved = MODAL.way[n.id];
    ws.forEach(function (x) { if (x.id === saved) w = x; }); if (w) return w;
    if (n.connected && n.way) ws.forEach(function (x) { if (x.id === n.way) w = x; }); if (w) return w;
    ws.forEach(function (x) { if (!w && x.prefer && (x.flow === 'installed' || STATE.https !== false)) w = x; }); if (w) return w;       /* la recomendada de esa red (YouTube: tu proyecto de Google) */
    var bw = null; ws.forEach(function (x) { if (!bw && x.kind === 'broker' && !x.conditional) bw = x; }); if (bw && bw.has_key) return bw;                  /* con la clave de Composio puesta: un clic */
    if (STATE.https !== false) ws.forEach(function (x) { if (!w && x.kind === 'oauth' && x.has_app) w = x; }); if (w) return w;          /* ya hay app guardada: un clic */
    if (bw) return bw;                                                                                                                   /* sin nada guardado: la vía que no pide crear una app */
    if (STATE.https === false) ws.forEach(function (x) { if (!w && x.kind === 'paste') w = x; });                                         /* sin https no hay ventana que valga */
    return w || ws[0];
  }
  function stepsBox(title, w) { return '<div class="scx-box"><b>' + title + '</b><ol>' + (w.steps || []).map(function (s) { return '<li>' + s + '</li>'; }).join('') + '</ol>' + (w.tip ? '<div style="margin-top:8px;opacity:.9">' + esc(w.tip) + '</div>' : '') + links(w) + '</div>'; }
  function viewNetwork(id) {
    if (!MODAL || !STATE) return; var n = net(id); if (!n) { viewHub(); return; }
    var showForm = !n.connected || MODAL.force === id;
    head(showForm ? 'Conectar ' + n.label : n.label, id, true);
    var h = staleBox();
    if (!showForm) {
      h += '<div class="scx-box ok"><div class="scx-who">' + logo(id, '#10b981') + '<span><b>' + esc(whoText(n)) + '</b><small>Conectado' + (n.via === 'composio' ? ' con Composio' : '') + (n.since ? ' desde el ' + new Date(n.since).toLocaleDateString('es-ES') : '') + (n.legacy ? ' · conexión de una versión anterior' : '') + '</small></span></div></div>';
      if (n.needs_reconnect) h += '<div class="scx-box err"><b>La conexión ha caducado.</b> Pulsa «Volver a conectar».</div>';
      else if (n.days_left != null && n.days_left <= 10) h += '<div class="scx-box warn"><b>Caduca en ' + Math.max(0, n.days_left) + ' días.</b> ' + esc(n.label) + ' no deja renovarla sola: cuando te venga bien, pulsa «Volver a conectar».</div>';
      if (n.choices && n.choices.length > 1) h += '<label class="scx-f">' + (id === 'facebook' ? 'Página en la que se publica' : 'Cuenta en la que se publica') + '<select id="scxChoice">' + n.choices.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === n.choice ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></label>';
      if (id === 'youtube' && n.via === 'composio') h += '<div class="scx-box warn"><b>Por Composio, el cupo de subidas de YouTube es compartido</b> con todos sus usuarios: si YouTube rechaza una subida «por cupo», no es un límite tuyo ni de tu canal. Para tener 100 subidas al día solo para ti, <button class="scx-link" type="button" id="scxToApp">conecta YouTube con tu proyecto de Google</button>.</div>';
      if (n.tiktok) h += '<div class="scx-box">' + (n.tiktok.direct ? '<b>Publicación directa activada.</b> Si TikTok la rechaza porque la app no está auditada, el vídeo se envía a tu bandeja como borrador.' : '<b>Los vídeos van a tu bandeja de TikTok como borrador:</b> te llega una notificación, lo abres en la app y pulsas Publicar.') + '</div>';
      if (n.warn && id !== 'tiktok' && !(n.via === 'composio' && (id === 'facebook' || id === 'instagram'))) h += '<div class="scx-box warn">' + esc(n.warn) + '</div>';   /* por Composio no aplican los avisos de la app propia (app «en desarrollo», dirección pública) */
      if (n.needs_public_url) h += publicBox();
      if (n.limits) h += '<div class="scx-tiny">' + esc(n.limits) + '</div>';
      h += '<div class="scx-acts"><button class="scx-btn" type="button" id="scxPub">' + ico('send') + ' Publicar ahora</button><button class="scx-btn ghost" type="button" id="scxCheck">' + ico('activity') + ' Comprobar</button><button class="scx-btn ghost" type="button" id="scxRe">' + ico('refresh-cw') + (n.via === 'composio' ? ' Conectar otra cuenta' : ' Volver a conectar') + '</button><button class="scx-btn danger" type="button" id="scxDisc">' + ico('unlink') + ' Desconectar</button></div>';
    } else {
      var w = pickWay(n); MODAL.way[id] = w.id;
      if ((n.ways || []).length > 1) h += '<div class="scx-ways" role="tablist">' + n.ways.map(function (x) { return '<button type="button" role="tab" aria-selected="' + (x.id === w.id) + '" class="scx-way' + (x.id === w.id ? ' on' : '') + '" data-way="' + esc(x.id) + '"><b>' + esc(x.label) + '</b><small>' + esc(x.tag || (x.kind === 'paste' ? 'sin ventana' : 'unos ' + x.minutes + ' min')) + (x.kind === 'oauth' && x.has_app ? ' · app guardada' : '') + (x.kind === 'broker' && x.has_key ? ' · clave guardada' : '') + '</small></button>'; }).join('') + '</div>';
      if (w.kind === 'broker') {
        h += stepsBox(w.conditional ? 'Por Composio, si tu Composio ofrece ' + esc(n.label) + '.' : 'Lo más rápido: un clic, sin crear ninguna app de desarrollador.', w);
        if (w.conditional) h += '<div class="scx-box" id="scxBrokerInfo">' + (w.has_key ? 'Preguntando a tu Composio qué ofrece para ' + esc(n.label) + '…' : 'Cuando pongas tu clave de Composio, aquí verás qué ofrece para ' + esc(n.label) + '.') + '</div>';
        var cl = (STATE.composio && STATE.composio.links) || {};
        if (w.has_key) h += '<div class="scx-box ok" id="scxKeySaved">' + ico('check') + ' Tu clave de Composio ya está guardada (' + esc(w.key_hint || '') + ')' + (w.key_source === 'conector' ? ', la misma de Conectores → Composio' : '') + '. <button class="scx-link" type="button" id="scxKeyChange">Cambiarla</button></div>';
        h += '<div class="scx-key" id="scxKeyBox"' + (w.has_key ? ' hidden' : '') + '><b>Solo la primera vez: tu clave de Composio (es gratis y vale para todas las redes)</b><ol><li>Entra en <b>Composio</b> y crea tu cuenta (con Google va en un momento).</li><li>Abre <b>Settings → Project Settings → API Keys</b> y copia tu clave: empieza por <code>ak_</code>.</li><li>Pégala aquí y pulsa el botón.</li></ol><div class="scx-links" style="margin:8px 0 10px"><a href="' + esc(cl.signup || 'https://dashboard.composio.dev') + '" target="_blank" rel="noopener">' + ico('external-link') + 'Abrir Composio</a><a href="' + esc(cl.keys || 'https://dashboard.composio.dev') + '" target="_blank" rel="noopener">' + ico('external-link') + 'Ir a «API Keys»</a></div><label class="scx-f">Clave de API de Composio<input id="scxKey" type="password" placeholder="ak_…" autocomplete="off" autocapitalize="off" spellcheck="false"/><small>Se guarda solo en este equipo. Con ella Bytgon pide a Composio que publique; los permisos de tu ' + esc(n.label) + ' los guarda Composio, no Bytgon.</small></label></div>';
        (w.notes || []).forEach(function (t) { h += '<div class="scx-note">' + esc(t) + '</div>'; });
        if (n.warn && id !== 'instagram' && id !== 'facebook') h += '<div class="scx-box warn">' + esc(n.warn) + '</div>';
        h += '<div class="scx-acts"><button class="scx-btn" type="button" id="scxBroker">' + ico('plug') + ' Conectar ' + esc(n.label) + ' con Composio</button>' + (MODAL.force === id ? '<button class="scx-btn ghost" type="button" id="scxCancel">Cancelar</button>' : '') + '</div>';
      } else if (w.kind === 'paste') {
        h += stepsBox(n.kind === 'token' ? 'Lo más rápido que hay: ' + n.minutes + ' minuto' + (n.minutes === 1 ? '' : 's') + ', sin crear ninguna app.' : 'Sin ventana ni dirección de retorno: unos ' + w.minutes + ' minutos.', w);
        (w.fields || []).forEach(function (f) { h += '<label class="scx-f">' + esc(f.label) + '<input data-f="' + esc(f.key) + '" type="' + (f.secret ? 'password' : 'text') + '" placeholder="' + esc(f.placeholder || '') + '" autocomplete="off" autocapitalize="off" spellcheck="false"/>' + (f.help ? '<small>' + esc(f.help) + '</small>' : '') + '</label>'; });
        if (n.warn) h += '<div class="scx-box warn">' + esc(n.warn) + '</div>';
        if (n.needs_public_url) h += publicBox();
        h += '<div class="scx-acts"><button class="scx-btn" type="button" id="scxConnect">' + ico('plug') + ' Conectar ' + esc(n.label) + '</button>' + (MODAL.force === id ? '<button class="scx-btn ghost" type="button" id="scxCancel">Cancelar</button>' : '') + '</div>';
      } else {
        var inst = w.flow === 'installed';
        if (!inst) {
          h += '<div class="scx-box"><b>1 · Copia esta dirección de retorno</b> (la pide la app de ' + esc(n.label) + '):<div class="scx-ru"><code id="scxRu">' + esc(STATE.redirect_uri || '') + '</code><button class="scx-btn ghost" type="button" id="scxCopy" style="padding:8px 14px;min-height:38px">' + ico('copy') + ' Copiar</button></div>' + (STATE.https === false ? '<div style="margin-top:6px;color:#b91c1c">Esta dirección no es https: ' + esc(n.label) + ' no la aceptará. Abre el panel por su dirección https' + ((n.ways || []).some(function (x) { return x.kind === 'paste'; }) ? ', o usa la vía «Pegar un token».' : '.') + '</div>' : '') + (w.family === 'google' && STATE.site_domain ? '<div style="margin-top:10px"><b>Dominio autorizado</b> (lo pide Google en «Branding → Dominios autorizados»; es el dominio principal, sin subdominio):<div class="scx-ru"><code id="scxDom">' + esc(STATE.site_domain) + '</code><button class="scx-btn ghost" type="button" id="scxDomCopy" style="padding:8px 14px;min-height:38px">' + ico('copy') + ' Copiar</button></div></div>' : '') + '</div>';
        }
        h += stepsBox(inst ? 'Tu propio proyecto de Google: el cupo de subidas es solo tuyo y no hay que configurar ningún dominio <span style="font-weight:400">(se prepara una vez)</span>' : '2 · Prepara la app en ' + esc(n.label) + ' <span style="font-weight:400">(solo la primera vez)</span>', w);
        if (w.errors && w.errors.length) h += '<details class="scx-det"><summary>Si Google enseña un error en vez de pedirte permiso…</summary>' + w.errors.map(function (e) { return '<p><b>' + esc(e[0]) + '</b> — ' + esc(e[1]) + '</p>'; }).join('') + '</details>';
        h += '<div class="scx-box" style="background:transparent;padding:0;margin-bottom:0"><b style="font-size:12.5px">' + (inst ? 'Pega los datos del cliente y conecta' : '3 · Pega los datos de la app y conecta') + '</b></div>';
        if (w.has_app) h += '<div class="scx-box ok" id="scxSaved" style="margin-top:8px">' + ico('check') + ' Ya hay una app guardada (' + esc(w.app_fields.id) + ' ' + esc(w.app_hint || '') + ')' + (w.shared_with && w.shared_with.length ? ', la misma que para ' + esc(w.shared_with.join(' y ')) : '') + '. <button class="scx-link" type="button" id="scxChange">Cambiarla</button></div>';
        h += '<div id="scxApp"' + (w.has_app ? ' hidden' : '') + ' style="margin-top:8px"><label class="scx-f">' + esc(w.app_fields.id) + '<input id="scxCid" type="text" placeholder="Pega aquí" autocomplete="off" autocapitalize="off" spellcheck="false"/></label><label class="scx-f">' + esc(w.app_fields.secret) + '<input id="scxSec" type="password" placeholder="Pega aquí" autocomplete="off"/></label></div>';
        (w.optional || []).forEach(function (o) { h += '<label class="scx-chk"><input type="checkbox" data-opt="' + esc(o.key) + '"/><span>' + esc(o.label) + (o.help ? '<small>' + esc(o.help) + '</small>' : '') + '</span></label>'; });
        if (n.warn) h += '<div class="scx-box warn" style="margin-top:4px">' + esc(n.warn) + '</div>';
        if (n.needs_public_url) h += publicBox();
        if (inst) h += '<div id="scxFlow"></div>';
        h += '<div class="scx-acts"><button class="scx-btn" type="button" id="scxGo" style="background:' + (META[id].color === '#101010' ? '#101010' : 'var(--blue,#0c36ad)') + '">' + ico('lock-keyhole') + ' Conectar ' + esc(n.label) + '</button><button class="scx-btn ghost" type="button" id="scxSave">' + ico('save') + ' Solo guardar</button>' + (MODAL.force === id ? '<button class="scx-btn ghost" type="button" id="scxCancel">Cancelar</button>' : '') + '</div>';
      }
      if (n.limits) h += '<div class="scx-tiny">' + esc(n.limits) + '</div>';
    }
    h += '<div class="scx-msg" id="scxMsg" role="status" aria-live="polite"></div>';
    MODAL.bd.innerHTML = h; ensureLogos(MODAL.bd); wireNetwork(id, n, showForm ? pickWay(n) : null);
  }
  function publicBox() { return STATE.public ? '<div class="scx-box ok">' + ico('globe') + ' Esta instalación es accesible desde internet (' + esc(STATE.base || '') + '): los archivos de tu proyecto se pueden publicar.</div>' : '<div class="scx-box warn"><b>Esta instalación no es accesible desde internet</b> (' + esc(STATE.base || 'sin dirección pública') + '). Podrás publicar medios que ya estén en una dirección https pública, pero no los archivos de este equipo.</div>'; }
  function links(w) { var l = (w.links || []).slice(); return l.length ? '<div class="scx-links">' + l.map(function (x) { return '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + ico('external-link') + esc(x.label) + '</a>'; }).join('') + '</div>' : ''; }
  function say(kind, text, hint) { if (!MODAL) return; var m = MODAL.bd.querySelector('#scxMsg'); if (!m) return; m.className = 'scx-msg' + (kind ? ' ' + kind : ''); m.innerHTML = esc(text) + (hint ? '<small>' + esc(hint) + '</small>' : ''); }
  function busy(btn, on) { if (!btn) return; btn.disabled = !!on; }
  function refreshAfter(id) { return loadState().then(function () { if (MODAL && MODAL.network === id) { MODAL.force = null; viewNetwork(id); } }, function () {}); }
  function connectedToast(n) { if (typeof toast === 'function') { try { toast(n.label + ' conectado', 'ok'); } catch (e) {} } }

  function wireNetwork(id, n, w) {
    var bd = MODAL.bd; var $ = function (s) { return bd.querySelector(s); };
    bd.querySelectorAll('[data-way]').forEach(function (b) { b.addEventListener('click', function () { MODAL.way[id] = b.dataset.way; viewNetwork(id); }); });
    var cancel = $('#scxCancel'); if (cancel) cancel.addEventListener('click', function () { MODAL.force = null; viewNetwork(id); });
    var domCopy = $('#scxDomCopy'); if (domCopy) domCopy.addEventListener('click', function () { var t = (STATE && STATE.site_domain) || ''; var done = function () { say('ok', 'Dominio copiado: pégalo en «Dominios autorizados» de Google.'); }; try { navigator.clipboard.writeText(t).then(done, function () { fallbackCopy(t); done(); }); } catch (e) { fallbackCopy(t); done(); } });
    var toApp = $('#scxToApp'); if (toApp) toApp.addEventListener('click', function () { MODAL.force = id; MODAL.way[id] = 'app'; viewNetwork(id); });
    var bi = $('#scxBrokerInfo'); if (bi && w && w.has_key) post('broker_info', { network: id }).then(function (j) { if (!bi.isConnected) return; if (j.managed) { bi.className = 'scx-box ok'; bi.innerHTML = '<b>Tu Composio ofrece ' + esc(n.label) + ' con su propia app:</b> se conecta con un clic.'; } else { bi.className = 'scx-box warn'; bi.innerHTML = '<b>Tu Composio contesta ahora mismo que para el conector de ' + esc(n.label) + ' no pone su propia app:</b> al conectar pide los datos de tu app de ' + esc(n.label) + ' (Client key y Client secret).' + (j.related && j.related.managed ? ' El conector que sí se conecta con un clic es «' + esc(j.related.name) + '», que es para anuncios y no publica en tu perfil.' : '') + ' Puedes probarlo igualmente con el botón: mandará lo que conteste tu Composio.' + (j.user_id ? ' Y si ya lo has conectado en la web de Composio (en el proyecto de esta clave y con el usuario «' + esc(j.user_id) + '»), el botón lo encuentra y lo usa sin abrir ninguna ventana.' : ''); } }, function (e) { if (bi.isConnected) bi.textContent = 'No he podido preguntar a tu Composio (' + (e && e.message || 'sin respuesta') + ').'; });
    var keyChange = $('#scxKeyChange'); if (keyChange) keyChange.addEventListener('click', function () { showKeyBox(bd, true); });
    var bro = $('#scxBroker'); if (bro) { var goBroker = function () {
      var ki = $('#scxKey'), kb = $('#scxKeyBox'); var key = ki && kb && !kb.hidden ? ki.value.trim() : '';
      if (!w.has_key && !key) { showKeyBox(bd, true); say('warn', 'Pega primero tu clave de API de Composio (solo hace falta la primera vez).'); return; }
      /* la ventana se abre YA (dentro del clic) para que el navegador no la bloquee; la dirección se le da cuando el servidor contesta */
      var popup = openPopup('Preparando ' + n.label + '…'); if (!popup) { say('err', 'El navegador ha bloqueado la ventana emergente.', 'Permite las ventanas emergentes para este sitio y pulsa Conectar otra vez.'); return; }
      busy(bro, true); say('', key ? 'Comprobando la clave y preparando ' + n.label + '…' : 'Preparando ' + n.label + '…');
      post('begin', { network: id, way: w.id, api_key: key || undefined, fresh: (n.connected && n.via === 'composio') ? true : undefined }).then(function (j) {
        if (j.connected) { try { popup.close(); } catch (e) {} busy(bro, false); connectedToast(n); var txt = '¡Conectado' + (j.account && j.account.name ? ' como ' + j.account.name : '') + '!' + (j.reused ? ' Es la cuenta que ya tenías enlazada en Composio; si querías otra, pulsa «Conectar otra cuenta».' : ''); return refreshAfter(id).then(function () { say('ok', txt); }); }
        try { popup.location.href = j.url; } catch (e) { try { popup.close(); } catch (e2) {} throw new Error('No se pudo abrir la ventana de autorización.'); }
        say('', 'Autoriza en la ventana de ' + n.label + '. Esta pantalla se actualiza sola.'); waitPopup(popup, id, n, bro, true);
      }).catch(function (e) { try { popup.close(); } catch (e2) {} busy(bro, false); say('err', e.message); if (e.code === 'bad_key' || e.code === 'no_key') showKeyBox(bd, false); });
    }; bro.addEventListener('click', goBroker); var ki0 = $('#scxKey'); if (ki0) ki0.addEventListener('keydown', function (e) { if (e.key === 'Enter') goBroker(); }); }
    var copy = $('#scxCopy'); if (copy) copy.addEventListener('click', function () { var t = (STATE && STATE.redirect_uri) || ''; var done = function () { say('ok', 'Dirección copiada. Pégala en la app de ' + n.label + '.'); }; try { navigator.clipboard.writeText(t).then(done, function () { fallbackCopy(t); done(); }); } catch (e) { fallbackCopy(t); done(); } });
    var change = $('#scxChange'); if (change) change.addEventListener('click', function () { var a = $('#scxApp'); if (a) a.hidden = false; var s = $('#scxSaved'); if (s) s.remove(); var c = $('#scxCid'); if (c) c.focus(); });
    var typed = function () { var c = $('#scxCid'), s = $('#scxSec'); return { client_id: c ? c.value.trim() : '', client_secret: s ? s.value.trim() : '' }; };
    var opts = function () { var o = []; bd.querySelectorAll('[data-opt]').forEach(function (i) { if (i.checked) o.push(i.dataset.opt); }); return o; };
    var save = $('#scxSave'); if (save) save.addEventListener('click', function () {
      var t = typed(); if (!t.client_id || !t.client_secret) { var a = $('#scxApp'); if (a) a.hidden = false; say('warn', 'Rellena los dos campos de la app.'); return; }
      busy(save, true); say('', 'Guardando…');
      post('save_app', { network: id, way: w.id, client_id: t.client_id, client_secret: t.client_secret }).then(function () { say('ok', 'App guardada. Pulsa «Conectar ' + n.label + '» para autorizar tu cuenta.'); return loadState(); }).catch(function (e) { say('err', e.message); }).then(function () { busy(save, false); });
    });
    var go = $('#scxGo'); var connect = function (forcePaste) {
      var t = typed(); var partial = (t.client_id && !t.client_secret) || (!t.client_id && t.client_secret);
      if (partial) { say('warn', 'Falta uno de los dos datos de la app.'); return; }
      if (!w.has_app && !t.client_id) { say('warn', 'Pega primero los datos de la app de ' + n.label + ' (paso 3).'); var c0 = $('#scxCid'); if (c0) c0.focus(); return; }
      /* la ventana se abre YA (dentro del clic) para que el navegador no la bloquee; la dirección se le da cuando el servidor contesta */
      var ww = 600, hh = 760, left = Math.max(0, ((window.screen && screen.width) || 1200) - ww) / 2, top = Math.max(0, ((window.screen && screen.height) || 900) - hh) / 2;
      var popup = null; try { popup = window.open('', 'socialOAuth', 'width=' + ww + ',height=' + hh + ',left=' + left + ',top=' + top); } catch (e) { popup = null; }
      if (!popup) { say('err', 'El navegador ha bloqueado la ventana emergente.', 'Permite las ventanas emergentes para este sitio y pulsa Conectar otra vez.'); return; }
      try { popup.document.write('<!doctype html><meta charset="utf-8"><title>Conectando…</title><body style="font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#0b1a3a;background:#f4f7fd"><p>Abriendo ' + esc(n.label) + '…</p></body>'); } catch (e) {}
      busy(go, true); say('', t.client_id ? 'Guardando la app y abriendo ' + n.label + '…' : 'Abriendo ' + n.label + '…');
      post('begin', { network: id, way: w.id, client_id: t.client_id || undefined, client_secret: t.client_secret || undefined, opts: opts(), paste: forcePaste === true || undefined }).then(function (j) {
        if (j.mode === 'device') { try { popup.location.href = j.verification_url; } catch (e) {} busy(go, false); showDevice(bd, id, n, j, popup); return; }
        try { popup.location.href = j.url; } catch (e) { try { popup.close(); } catch (e2) {} throw new Error('No se pudo abrir la ventana de autorización.'); }
        if (j.mode === 'loopback' && j.paste) { busy(go, false); showPaste(bd, id, n, popup); return; }
        if (j.mode === 'loopback') { var fb = bd.querySelector('#scxFlow'); if (fb) { fb.innerHTML = '<div class="scx-box">¿La ventana de Google termina en un error de dirección o no vuelve sola? <button class="scx-link" type="button" id="scxForcePaste">Conectar pegando la dirección</button>.</div>'; fb.querySelector('#scxForcePaste').addEventListener('click', function () { if (waiting) waiting.cancel(); try { popup.close(); } catch (e) {} busy(go, false); connect(true); }); } }
        say('', 'Autoriza en la ventana de ' + n.label + '. Esta pantalla se actualiza sola.'); var waiting = waitPopup(popup, id, n, go);
      }).catch(function (e) { try { popup.close(); } catch (e2) {} busy(go, false); say('err', e.message); });
    };
    if (go) go.addEventListener('click', function () { connect(false); });
    var conn = $('#scxConnect'); if (conn) { var submit = function () {
      var fields = {}, miss = null; bd.querySelectorAll('[data-f]').forEach(function (i) { fields[i.dataset.f] = i.value.trim(); if (!fields[i.dataset.f] && !miss) miss = i; });
      if (miss) { say('warn', 'Falta un dato.'); miss.focus(); return; }
      busy(conn, true); say('', 'Comprobando con ' + n.label + '…');
      post('connect', { network: id, way: w.id, fields: fields }).then(function (j) { connectedToast(n); var txt = '¡Conectado' + (j.account && j.account.name ? ' como ' + j.account.name : '') + '!'; return refreshAfter(id).then(function () { say('ok', txt); }); }).catch(function (e) { say('err', e.message); busy(conn, false); });
    }; conn.addEventListener('click', submit); bd.querySelectorAll('[data-f]').forEach(function (i) { i.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); }); }); }
    var chk = $('#scxCheck'); if (chk) chk.addEventListener('click', function () { busy(chk, true); say('', 'Comprobando…'); post('check', { network: id }).then(function (j) { say('ok', 'La conexión funciona.' + (j.note ? ' ' + j.note : '')); }).catch(function (e) { say('err', e.message); }).then(function () { busy(chk, false); }); });
    var re = $('#scxRe'); if (re) re.addEventListener('click', function () { MODAL.force = id; viewNetwork(id); });
    var pubNow = $('#scxPub'); if (pubNow) pubNow.addEventListener('click', function () { viewCompose([id]); });
    var disc = $('#scxDisc'); if (disc) disc.addEventListener('click', function () { if (!window.confirm('¿Desconectar ' + n.label + '? El agente dejará de poder publicar ahí hasta que vuelvas a conectarlo.')) return; busy(disc, true); post('disconnect', { network: id }).then(function (j) { return refreshAfter(id).then(function () { if (j && j.note) say('ok', j.note); }); }).catch(function (e) { say('err', e.message); busy(disc, false); }); });
    var ch = $('#scxChoice'); if (ch) ch.addEventListener('change', function () { say('', 'Cambiando…'); post('select', { network: id, id: ch.value }).then(function () { say('ok', 'Hecho: se publicará en «' + ch.options[ch.selectedIndex].text + '».'); return loadState(); }).catch(function (e) { say('err', e.message); }); });
  }
  function showKeyBox(bd, focus) { var kb = bd.querySelector('#scxKeyBox'); if (kb) kb.hidden = false; var ks = bd.querySelector('#scxKeySaved'); if (ks) ks.remove(); var ki = bd.querySelector('#scxKey'); if (ki && focus) { try { ki.focus(); } catch (e) {} } }
  function openPopup(text) {
    var ww = 600, hh = 760, left = Math.max(0, ((window.screen && screen.width) || 1200) - ww) / 2, top = Math.max(0, ((window.screen && screen.height) || 900) - hh) / 2; var popup = null;
    try { popup = window.open('', 'socialOAuth', 'width=' + ww + ',height=' + hh + ',left=' + left + ',top=' + top); } catch (e) { popup = null; }
    if (popup) { try { popup.document.write('<!doctype html><meta charset="utf-8"><title>Conectando…</title><body style="font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#0b1a3a;background:#f4f7fd"><p>' + esc(text) + '</p></body>'); } catch (e) {} }
    return popup;
  }
  /* YouTube con tu proyecto de Google · cliente «TVs y dispositivos de entrada limitada»: Google da un código y aquí se espera a que lo escribas */
  function showDevice(bd, id, n, j, popup) {
    var box = bd.querySelector('#scxFlow'); if (!box) return;
    box.innerHTML = '<div class="scx-box ok"><b>Escribe este código en la ventana de Google</b> (google.com/device):<div class="scx-ru"><code id="scxCode" class="scx-code">' + esc(j.user_code) + '</code><button class="scx-btn ghost" type="button" id="scxCodeCopy" style="padding:8px 14px;min-height:38px">' + ico('copy') + ' Copiar</button></div><div style="margin-top:6px">Después elige tu canal y acepta. Esta pantalla se actualiza sola. <a class="scx-link" href="' + esc(j.verification_url) + '" target="_blank" rel="noopener">Abrir google.com/device</a></div></div>';
    box.querySelector('#scxCodeCopy').addEventListener('click', function () { var done = function () { say('ok', 'Código copiado.'); }; try { navigator.clipboard.writeText(j.user_code).then(done, function () { fallbackCopy(j.user_code); done(); }); } catch (e) { fallbackCopy(j.user_code); done(); } });
    say('', 'Esperando a que escribas el código en Google…');
    var stop = false, wait = Math.max(3, Number(j.interval) || 5) * 1000, until = Date.now() + (Number(j.expires_in) || 1800) * 1000;
    (function tick() {
      setTimeout(function () {
        if (stop || !MODAL || !box.isConnected) return;
        if (Date.now() > until) { say('err', 'El código ha caducado. Pulsa Conectar otra vez.'); return; }
        post('device_poll', { network: id }).then(function (r) {
          if (r.connected) { stop = true; try { popup.close(); } catch (e) {} connectedToast(n); refreshAfter(id).then(function () { say('ok', '¡Conectado' + (r.account && r.account.name ? ' como ' + r.account.name : '') + '!'); }); return; }
          if (r.slow) wait += 2000; tick();
        }, function (e) { if (e && e.code === 'connect_failed') { stop = true; try { popup.close(); } catch (e2) {} say('err', e.message); return; } tick(); });
      }, wait);
    })();
  }
  /* …cliente «App de escritorio»: Google vuelve a http://127.0.0.1 (una página que no carga) y se pega aquí su dirección */
  function showPaste(bd, id, n, popup) {
    var box = bd.querySelector('#scxFlow'); if (!box) return;
    box.innerHTML = '<div class="scx-box ok"><b>Último paso.</b> Cuando aceptes en la ventana de Google, el navegador intentará abrir una página que <b>no carga</b>; su dirección empieza por <code>http://127.0.0.1</code>. Es lo esperado. Copia esa dirección entera de la barra del navegador y pégala aquí:<label class="scx-f" style="margin:8px 0 0"><input id="scxPasteUrl" type="text" placeholder="http://127.0.0.1:53682/?state=…&amp;code=…" autocomplete="off" autocapitalize="off" spellcheck="false"/></label><div class="scx-acts" style="position:static;box-shadow:none;padding:8px 0 0;margin:0"><button class="scx-btn" type="button" id="scxPasteGo">' + ico('check') + ' Terminar la conexión</button></div></div>';
    var inp = box.querySelector('#scxPasteUrl'), btn = box.querySelector('#scxPasteGo');
    var send = function () {
      var v = inp.value.trim(); if (!v) { say('warn', 'Pega la dirección de la página que no carga.'); inp.focus(); return; }
      busy(btn, true); say('', 'Terminando la conexión con ' + n.label + '…');
      post('paste_return', { network: id, url: v }).then(function (r) { try { popup.close(); } catch (e) {} connectedToast(n); var txt = '¡Conectado' + (r.account && r.account.name ? ' como ' + r.account.name : '') + '!'; return refreshAfter(id).then(function () { say('ok', txt); }); }).catch(function (e) { busy(btn, false); say('err', e.message); });
    };
    btn.addEventListener('click', send); inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') send(); });
    say('', 'Acepta en la ventana de Google y pega aquí la dirección de la página que no carga.'); try { inp.scrollIntoView({ block: 'center' }); } catch (e) {}
  }
  function fallbackCopy(t) { try { var ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); } catch (e) {} }
  function waitPopup(popup, id, n, btn, broker) {
    var doneOnce = false, timer = null, pollT = null, polling = false, again = false, lastWord = null;
    function finish(ok, text) { if (doneOnce) return; doneOnce = true; window.removeEventListener('message', onMsg); if (timer) clearInterval(timer); if (pollT) clearInterval(pollT); try { popup.close(); } catch (e) {} busy(btn, false);
      if (ok) { connectedToast(n); refreshAfter(id).then(function () { say('ok', text || '¡Conectado!'); }); } else say('err', text || 'No se ha completado la autorización.'); }
    /* por Composio: además del aviso de la ventana, se pregunta al servidor cómo va (por si el retorno no llega a esta instalación) */
    function ask(last) {
      if (doneOnce) return; if (last) lastWord = last; if (polling) { again = true; return; } polling = true;
      var end = function (connected, j, err) { polling = false; if (doneOnce) return; if (connected) return finish(true, '¡Conectado' + (j.account && j.account.name ? ' como ' + j.account.name : '') + '!'); if (again) { again = false; return ask(null); } if (lastWord) finish(false, lastWord === true ? (err || 'Has cerrado la ventana antes de terminar la autorización.') : lastWord); };
      post('broker_poll', { network: id }).then(function (j) { end(!!(j && j.connected), j || {}, ''); }, function (e) { if (e && e.code === 'connect_failed') { polling = false; finish(false, e.message); return; } end(false, {}, e && e.message); });
    }
    function onMsg(ev) { if (ev.origin !== window.location.origin) return; var d = ev.data; if (!d || d.type !== 'social-oauth') return; if (!d.ok && broker) { ask(d.error || 'No se ha completado la autorización.'); return; } finish(!!d.ok, d.ok ? ('¡Conectado' + (d.account && d.account.name ? ' como ' + d.account.name : '') + '!') : (d.error || 'La red ha rechazado la conexión.')); }
    window.addEventListener('message', onMsg);
    if (broker) pollT = setInterval(function () { ask(null); }, 3000);
    timer = setInterval(function () { var closed = false; try { closed = popup.closed; } catch (e) { closed = true; } if (!closed || doneOnce) return; clearInterval(timer); timer = null;
      if (broker) { ask(true); return; }
      loadState().then(function () { var cur = net(id); if (cur && cur.connected) finish(true); else finish(false, 'Has cerrado la ventana antes de terminar la autorización.'); }, function () { finish(false, 'Has cerrado la ventana antes de terminar la autorización.'); }); }, 700);
    return { cancel: function () { doneOnce = true; window.removeEventListener('message', onMsg); if (timer) clearInterval(timer); if (pollT) clearInterval(pollT); } };   /* se deja de esperar a ESTA ventana (v213: se va a conectar de otra forma) */
  }

  /* ── publicar ahora ── */
  var RE_VIDEO = /\.(mp4|mov|m4v|webm)(\?|#|$)/i, RE_IMAGE = /\.(jpe?g|png|webp|gif)(\?|#|$)/i;
  function kindOf(v) { v = String(v || '').trim(); if (!v) return 'text'; if (RE_IMAGE.test(v)) return 'image'; return 'video'; }
  function firstUrl(t) { var m = /https?:\/\/\S+/.exec(String(t || '')); return m ? m[0] : ''; }
  /* «abrirlo ya escrito»: la red se abre con el texto puesto y el usuario pulsa Publicar. No necesita conexión ni app (y en X no cuesta). */
  var INTENTS = [
    ['x', function (t) { return 'https://x.com/intent/tweet?text=' + encodeURIComponent(t); }],
    ['threads', function (t) { return 'https://www.threads.com/intent/post?text=' + encodeURIComponent(t); }],
    ['linkedin', function (t) { return 'https://www.linkedin.com/feed/?shareActive=true&text=' + encodeURIComponent(t); }],
    ['bluesky', function (t) { return 'https://bsky.app/intent/compose?text=' + encodeURIComponent(t); }],
    ['telegram', function (t) { var u = firstUrl(t); return 'https://t.me/share/url?url=' + encodeURIComponent(u || t) + (u ? '&text=' + encodeURIComponent(t.replace(u, '').trim()) : ''); }],
    ['whatsapp', function (t) { return 'https://wa.me/?text=' + encodeURIComponent(t); }]
  ];
  function uploadFile(file, onProg) {
    var safe = String(file.name || 'archivo').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(-60) || 'archivo';
    var rel = 'assets/generated/social/' + Date.now().toString(36) + '-' + safe;
    var J = function (r) { return r.text().then(function (t) { var j = null; try { j = JSON.parse(t); } catch (e) {} if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ('El servidor contestó ' + r.status + ' al subir el archivo.')); return j; }); };
    return authed('/api/upload-stream?op=begin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: rel, size: file.size }) }).then(J).then(function (b) {
      var chunk = Math.max(262144, Math.min(Number(b.chunk_hint) || 4194304, 8388608)), off = 0;
      var next = function () {
        if (off >= file.size) return authed('/api/upload-stream?op=finish&id=' + encodeURIComponent(b.id), { method: 'POST' }).then(J);
        return authed('/api/upload-stream?op=chunk&id=' + encodeURIComponent(b.id) + '&offset=' + off, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file.slice(off, off + chunk) }).then(J).then(function (j) { off = Number(j.received) || (off + chunk); if (onProg) onProg(Math.min(1, off / file.size)); return next(); });
      };
      return next();
    }).then(function (f) { return (f && f.path) || rel; });
  }
  function viewCompose(pre) {
    if (!MODAL || !STATE) return; MODAL.network = null; head('Publicar ahora', null, true);
    var nets = (STATE.networks || []).filter(function (n) { return n.connected && !n.needs_reconnect; });
    if (pre || !MODAL.sel) { MODAL.sel = {}; (pre || (nets.length === 1 ? [nets[0].id] : [])).forEach(function (id) { MODAL.sel[id] = true; }); }
    var keep = MODAL.draft || { text: '', title: '', media: '' };
    var h = staleBox();
    h += '<label class="scx-f">Texto<textarea id="scxText" placeholder="Escribe lo que quieres publicar…">' + esc(keep.text) + '</textarea></label>';
    h += '<div class="scx-f">Imagen o vídeo <span style="font-weight:400;color:var(--muted,#6b7a99)">(opcional)</span><div class="scx-media"><input id="scxMedia" type="text" value="' + esc(keep.media) + '" placeholder="Elige un archivo, o pega una dirección https" autocomplete="off" autocapitalize="off" spellcheck="false"/><button class="scx-btn ghost" type="button" id="scxPick">' + ico('paperclip') + ' Elegir archivo</button><input type="file" id="scxFile" accept="image/*,video/*" hidden/></div><div class="scx-prog" id="scxProg" hidden><i></i></div><small>Un archivo de este dispositivo, uno del proyecto (por ejemplo <code>assets/generated/…</code>, el vídeo que acaba de hacer el agente) o una dirección https.</small></div>';
    h += '<label class="scx-f" id="scxTitleWrap" hidden>Título <span style="font-weight:400;color:var(--muted,#6b7a99)">(YouTube; si lo dejas vacío se usa la primera línea del texto)</span><input id="scxTitle" type="text" maxlength="100" value="' + esc(keep.title) + '"/></label>';
    if (nets.length) {
      h += '<div class="scx-sec">Dónde</div><div class="scx-chips" id="scxChips">' + nets.map(function (n) { return '<button type="button" class="scx-chip' + (MODAL.sel[n.id] ? ' on' : '') + '" data-net="' + n.id + '" aria-pressed="' + !!MODAL.sel[n.id] + '">' + logo(n.id) + esc(n.label) + '<span class="scx-tick">' + ico('check') + '</span></button>'; }).join('') + '</div><div class="scx-tiny" id="scxHints" style="margin-top:2px"></div>';
      h += '<div class="scx-acts"><button class="scx-btn" type="button" id="scxSend">' + ico('send') + ' Publicar</button></div>';
    } else h += '<div class="scx-box">Aún no hay ninguna red conectada. <button class="scx-link" type="button" id="scxToHub">Conecta una (Telegram, Discord, Bluesky o Mastodon tardan un minuto)</button>, o usa los botones de abajo.</div>';
    h += '<div class="scx-msg" id="scxMsg" role="status" aria-live="polite"></div><div class="scx-res" id="scxRes"></div>';
    h += '<div class="scx-sec">O ábrelo ya escrito, sin conectar nada</div><div class="scx-links" id="scxIntents">' + INTENTS.map(function (x) { return '<a href="#" target="_blank" rel="noopener" data-intent="' + x[0] + '">' + logo(x[0]) + esc(META[x[0]].label) + '</a>'; }).join('') + (navigator.share ? '<a href="#" id="scxShare">' + ico('share-2') + 'Compartir desde este dispositivo…</a>' : '') + '</div><div class="scx-tiny">Se abre la red con el texto puesto y tú pulsas Publicar. En el móvil, «Compartir» pasa también el archivo elegido a la app que quieras (TikTok, Instagram, WhatsApp…).</div>';
    MODAL.bd.innerHTML = h; ensureLogos(MODAL.bd);
    var bd = MODAL.bd, $ = function (s) { return bd.querySelector(s); };
    var text = $('#scxText'), media = $('#scxMedia'), title = $('#scxTitle'), hints = $('#scxHints'), send = $('#scxSend');
    var byId = {}; nets.forEach(function (n) { byId[n.id] = n; });
    var draft = function () { MODAL.draft = { text: text.value, title: title ? title.value : '', media: media.value }; };
    var chosen = function () { return nets.filter(function (n) { return MODAL.sel[n.id]; }); };
    var refresh = function () {
      draft(); var kind = kindOf(media.value), sel = chosen(), notes = [];
      var tw = $('#scxTitleWrap'); if (tw) tw.hidden = !MODAL.sel.youtube;
      bd.querySelectorAll('.scx-chip').forEach(function (c) { var n = byId[c.dataset.net]; var ok = !!(n.can && n.can[kind]); c.classList.toggle('no', !ok); c.title = ok ? '' : n.label + (kind === 'text' ? ' necesita una imagen o un vídeo' : ' no publica ' + (kind === 'image' ? 'imágenes' : 'vídeos') + ' por esta vía'); });
      sel.forEach(function (n) {
        if (!(n.can && n.can[kind])) notes.push('<b>' + esc(n.label) + '</b> ' + (kind === 'text' ? 'necesita ' + (n.can.image ? 'una imagen o un vídeo' : 'un vídeo') : 'no publica ' + (kind === 'image' ? 'imágenes sueltas' : 'vídeos') + ' por su API') + ': se saltará.');
        else if (n.id === 'x') notes.push('<b>X</b> cobra esta publicación a tu cuenta de desarrollador: ' + (firstUrl(text.value) ? '0,20 $ (lleva un enlace)' : '0,015 $') + '.');
        else if (n.id === 'tiktok') notes.push('<b>TikTok</b>: ' + (n.tiktok && n.tiktok.direct ? 'publicación directa (si TikTok la rechaza por no estar auditada la app, irá a tu bandeja).' : 'el vídeo llegará a tu bandeja de TikTok como borrador; lo publicas desde la app.'));
        else if (n.needs_public_url && kind !== 'text' && !STATE.public && !/^https:\/\//i.test(media.value.trim())) notes.push('<b>' + esc(n.label) + '</b> necesita que el archivo esté en una dirección pública (https): esta instalación no lo es.');
      });
      if (hints) hints.innerHTML = notes.join('<br>');
      bd.querySelectorAll('[data-intent]').forEach(function (a) { var f = null; INTENTS.forEach(function (x) { if (x[0] === a.dataset.intent) f = x[1]; }); var t = text.value.trim(); a.href = t ? f(t) : '#'; a.style.opacity = t ? '' : '.5'; });
    };
    text.addEventListener('input', refresh); media.addEventListener('input', function () { MODAL.file = null; refresh(); }); if (title) title.addEventListener('input', draft);
    bd.querySelectorAll('.scx-chip').forEach(function (c) { c.addEventListener('click', function () { var id = c.dataset.net; MODAL.sel[id] = !MODAL.sel[id]; c.classList.toggle('on', !!MODAL.sel[id]); c.setAttribute('aria-pressed', String(!!MODAL.sel[id])); refresh(); }); });
    bd.querySelectorAll('[data-intent]').forEach(function (a) { a.addEventListener('click', function (e) { if (!text.value.trim()) { e.preventDefault(); say('warn', 'Escribe primero el texto.'); text.focus(); } }); });
    var toHub = $('#scxToHub'); if (toHub) toHub.addEventListener('click', viewHub);
    var pick = $('#scxPick'), file = $('#scxFile'), prog = $('#scxProg');
    pick.addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () {
      var f = file.files && file.files[0]; if (!f) return;
      busy(pick, true); busy(send, true); prog.hidden = false; prog.firstChild.style.width = '0'; say('', 'Subiendo «' + f.name + '» a tu Bytgon…');
      uploadFile(f, function (p) { prog.firstChild.style.width = Math.round(p * 100) + '%'; }).then(function (rel) { media.value = rel; MODAL.file = f; say('ok', 'Archivo listo.'); }, function (e) { say('err', 'No se pudo subir el archivo: ' + e.message); }).then(function () { busy(pick, false); busy(send, false); prog.hidden = true; file.value = ''; refresh(); });
    });
    var share = $('#scxShare'); if (share) share.addEventListener('click', function (e) {
      e.preventDefault(); var t = text.value.trim(); var data = {}; if (t) data.text = t;
      if (MODAL.file && navigator.canShare && navigator.canShare({ files: [MODAL.file] })) data.files = [MODAL.file]; else if (/^https:\/\//i.test(media.value.trim())) data.url = media.value.trim(); else if (media.value.trim() && STATE.public) data.url = String(STATE.base || '').replace(/\/+$/, '') + '/api/asset?path=' + encodeURIComponent(media.value.trim().replace(/^\/+/, ''));
      if (!data.text && !data.files && !data.url) { say('warn', 'Escribe un texto o elige un archivo.'); return; }
      try { navigator.share(data).catch(function () {}); } catch (er) { say('err', 'Este navegador no puede compartir eso.'); }
    });
    if (send) send.addEventListener('click', function () {
      var kind = kindOf(media.value), sel = chosen().filter(function (n) { return n.can && n.can[kind]; }), res = $('#scxRes');
      if (!chosen().length) { say('warn', 'Marca al menos una red.'); return; }
      if (!sel.length) { say('warn', kind === 'text' ? 'Las redes marcadas necesitan una imagen o un vídeo.' : 'Las redes marcadas no publican ese tipo de archivo.'); return; }
      if (kind === 'text' && !text.value.trim()) { say('warn', 'Escribe el texto (o elige un archivo).'); text.focus(); return; }
      busy(send, true); res.innerHTML = ''; say('', 'Publicando en ' + sel.map(function (n) { return n.label; }).join(', ') + '…', kind === 'video' ? 'Un vídeo puede tardar unos minutos: no cierres esta ventana.' : '');
      post('post', { networks: sel.map(function (n) { return n.id; }), caption: text.value.trim(), title: title && title.value.trim() ? title.value.trim() : undefined, media_url: media.value.trim() || undefined, media_type: kind }).then(function (j) {
        var rs = j.results || [];
        res.innerHTML = rs.map(function (r) { var lab = r.label || (META[r.network] ? META[r.network].label : r.network); return r.ok ? '<div><b>✓ ' + esc(lab) + '</b>' + (r.url ? ' · <a href="' + esc(r.url) + '" target="_blank" rel="noopener">ver la publicación</a>' : '') + (r.note ? '<small>' + esc(r.note) + '</small>' : '') + (r.network === 'tiktok' && r.mode === 'inbox' && text.value.trim() ? '<small><button class="scx-link" type="button" data-copytext="1">Copiar el texto para pegarlo en TikTok</button></small>' : '') + '</div>' : '<div class="bad"><b>✗ ' + esc(lab) + '</b><small>' + esc(r.error || 'No se pudo publicar.') + '</small>' + (r.code === 'shared_quota' ? '<small><button class="scx-link" type="button" data-fixyt="1">Conectar YouTube con tu proyecto de Google</button></small>' : '') + '</div>'; }).join('');
        res.querySelectorAll('[data-copytext]').forEach(function (b) { b.addEventListener('click', function () { var t = text.value.trim(); var done = function () { b.textContent = 'Texto copiado: pégalo en TikTok al publicar'; }; try { navigator.clipboard.writeText(t).then(done, function () { fallbackCopy(t); done(); }); } catch (e) { fallbackCopy(t); done(); } }); });
        res.querySelectorAll('[data-fixyt]').forEach(function (b) { b.addEventListener('click', function () { MODAL.network = 'youtube'; MODAL.force = 'youtube'; MODAL.way.youtube = 'app'; viewNetwork('youtube'); }); });
        var good = rs.filter(function (r) { return r.ok; }).length; say(good === rs.length ? 'ok' : (good ? 'warn' : 'err'), good === rs.length ? (rs.length === 1 ? '¡Publicado!' : '¡Publicado en las ' + rs.length + ' redes!') : (good ? 'Publicado en ' + good + ' de ' + rs.length + '.' : 'No se ha podido publicar.'));
        loadState().catch(function () {});
      }).catch(function (e) { say('err', e.message, 'Si era un vídeo largo puede que siga publicándose: mira «Últimas publicaciones» en Redes sociales dentro de un momento.'); }).then(function () { busy(send, false); });
    });
    refresh();
  }

  /* para el agente y otros módulos */
  window.SocialPublish = function (opts) { return authed('/api/social-publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts || {}) }).then(function (r) { return r.json(); }); };
  window.SocialNetworks = function () { return STATE || CONFIG; };
  window.SocialReload = loadConfig;
  window.SocialConnect = { open: openModal, compose: function (opts) { openModal(null, 'compose'); if (opts && MODAL) MODAL.draft = { text: String(opts.text || ''), title: String(opts.title || ''), media: String(opts.media || '') }; }, version: 213 };

  /* enlace directo: /admin.html?tab=ai&redes=instagram (o redes=todas | redes=publicar) abre la ventana ya en su sitio */
  function deepLink() { try { var q = new URLSearchParams(window.location.search).get('redes'); if (!q) return; q = String(q).toLowerCase(); setTimeout(function () { if (q === 'publicar') openModal(null, 'compose'); else openModal(ALL.indexOf(q) >= 0 ? q : null); }, 600); } catch (e) {} }
  function init() {
    preExpandSidebarState(); injectSection(); loadConfig(); deepLink();
    var obs = new MutationObserver(function () { if (!document.getElementById('csSocialSection') && document.getElementById('csConversationsSection')) injectSection(); });
    obs.observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

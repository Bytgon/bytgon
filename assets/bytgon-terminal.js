/* assets/bytgon-terminal.js — v70 «⌨ TERMINAL NIVEL DIOS» (widget compartido)
   v105 «CONSOLA OFICIAL DE LA CASA»: paleta FIJA (la misma en Día y Noche) —
   MARCO azul clarito alrededor + INTERIOR azul medio — así SIEMPRE contrasta,
   idéntica en admin, files-lab y deploy-lab. Colores con !important para que
   ninguna piel de página la vista distinto: una sola consola en todo Bytgon.
   ============================================================================
   UNA terminal para todo Bytgon: files-lab (pestaña), deploy-lab (card) y
   admin.html (cajón flotante del panel). Sin dependencias.

   API:
     BytgonTerminal.mount(el, { getToken })      → monta la terminal completa
     BytgonTerminal.attach({ getToken })         → botón flotante 🖥 + cajón
                                                   deslizante (para admin.html)
   Backend: POST /api/terminal { command, cwd, detach } (v68).

   La PALETA: comandos y sub-comandos organizados por grupos, cada uno con su
   explicación — un clic = ejecutar (los peligrosos piden confirmación;
   Shift+clic = solo pegar en el input para editarlo). ➕ guarda los tuyos.
   ============================================================================ */
(function () {
  'use strict';
  if (window.BytgonTerminal) return;

  /* ------------------------- paleta de comandos ------------------------- */
  const PALETTE = [
    { g: '🐲 Bytgon', items: [
      { l: '🔄 restart', c: 'sudo systemctl restart bytgon', d: 'Reinicia el servidor Bytgon (se lanza ⚡ suelto y la terminal se reconecta sola).' },
      { l: '💓 status', c: 'systemctl status bytgon --no-pager -l | head -25', d: 'Estado del servicio: activo, uptime, últimos mensajes.' },
      { l: '📜 journal', c: 'journalctl -u bytgon -n 60 --no-pager', d: 'Últimas 60 líneas del log de Bytgon — lo primero que mirar si algo falla.' },
      { l: '🚨 errores', c: 'journalctl -u bytgon -p err -n 40 --no-pager', d: 'Solo los ERRORES del log de Bytgon.' },
      { l: '✅ node --check api', c: 'for f in api/*.js; do node --check "$f" || echo "FALLO: $f"; done; echo CHECK_LISTO', d: 'Verifica la sintaxis de TODOS los endpoints antes/después de subir código.' },
      { l: '✅ node --check lib', c: 'for f in lib/*.js; do node --check "$f" || echo "FALLO: $f"; done; echo CHECK_LISTO', d: 'Verifica la sintaxis de todas las libs.' },
      { l: '📏 huellas', c: 'wc -l admin.html files-lab.html deploy-lab.html api/admin-ai.js api/admin-repo.js lib/bytgon-sync.js lib/connections.js server.js vercel.json', d: 'Huellas wc -l de los archivos clave (compáralas con el changelog).' },
    ]},
    { g: '💽 Disco y limpieza', items: [
      { l: '📊 espacio', c: 'df -h / && echo && du -sh . 2>/dev/null', d: 'Cuánto disco queda y cuánto ocupa el proyecto.' },
      { l: '🐘 top 20 pesados', c: 'find . -path ./node_modules -prune -o -type f -size +10M -printf "%s\\t%p\\n" 2>/dev/null | sort -rn | head -20 | awk \'{printf "%.1fMB\\t%s\\n", $1/1048576, $2}\'', d: 'Los 20 archivos más gordos del proyecto (sin node_modules).' },
      { l: '🗑 ver papelera', c: 'du -sh .bytgon-sync/trash 2>/dev/null || echo "papelera vacía"', d: 'Cuánto ocupa la papelera del Files Lab.' },
      { l: '🔥 vaciar papelera', c: 'rm -rf .bytgon-sync/trash/* && echo "papelera vaciada"', d: 'Borra DEFINITIVAMENTE lo que tiraste a la papelera.', confirm: '¿Vaciar la papelera definitivamente? Lo de dentro ya no se podrá recuperar.' },
      { l: '🧾 journal del sistema', c: 'journalctl --disk-usage', d: 'Cuánto disco se comen los logs del sistema.' },
      { l: '🧹 reducir journal a 100M', c: 'sudo journalctl --vacuum-size=100M', d: 'Recorta los logs del sistema a 100MB (seguro: solo borra logs viejos).', confirm: '¿Recortar los logs del sistema a 100MB? (solo se pierden logs antiguos)' },
      { l: '🧹 caché de apt', c: 'sudo apt-get clean && echo "caché de apt limpia"', d: 'Vacía la caché de paquetes .deb descargados (seguro, se re-descargan si hacen falta).', confirm: '¿Limpiar la caché de apt? (seguro)' },
      { l: '🧹 caché de npm', c: 'npm cache clean --force 2>/dev/null; du -sh ~/.npm 2>/dev/null || true', d: 'Vacía la caché global de npm (seguro, se regenera sola).', confirm: '¿Limpiar la caché de npm? (segura de borrar)' },
      { l: '🧹 tmp del proyecto', c: 'du -sh tmp 2>/dev/null; find tmp -type f -mtime +2 -delete 2>/dev/null; echo "tmp/ limpiado (archivos de +2 días)"', d: 'Borra archivos temporales del proyecto con más de 2 días.', confirm: '¿Borrar temporales de tmp/ con más de 2 días?' },
    ]},
    { g: '🌿 Git', items: [
      { l: 'status', c: 'git status', d: 'Qué hay cambiado sin commitear en la central.' },
      { l: 'log 15', c: 'git log --oneline -15', d: 'Últimos 15 commits del git local.' },
      { l: 'diff resumen', c: 'git diff --stat | tail -25', d: 'Resumen de líneas cambiadas por archivo.' },
      { l: '⬇ pull ff-only', c: 'git pull --ff-only', d: 'Trae de GitHub SOLO si es avance limpio (jamás pisa nada).', confirm: '¿git pull --ff-only? (seguro: aborta si hay divergencia)' },
    ]},
    { g: '🌐 Red y Nginx', items: [
      { l: '🔌 puertos', c: 'ss -tlnp | head -20', d: 'Qué puertos están escuchando y qué proceso los usa.' },
      { l: '🧪 nginx -t', c: 'sudo nginx -t', d: 'Verifica la configuración de Nginx sin tocar nada.' },
      { l: '♻ reload nginx', c: 'sudo systemctl reload nginx && echo "nginx recargado"', d: 'Recarga Nginx (sin cortar conexiones).', confirm: '¿Recargar nginx?' },
      { l: '🔐 renovar SSL', c: 'sudo certbot renew --dry-run', d: 'Simulacro de renovación de certificados (sin cambios reales).' },
      { l: '🌍 mi IP', c: 'curl -s ifconfig.me && echo', d: 'La IP pública de tu VPS.' },
    ]},
    { g: '🧠 Sistema', items: [
      { l: 'RAM', c: 'free -h', d: 'Memoria libre y usada.' },
      { l: 'CPU top', c: 'ps aux --sort=-%cpu | head -12', d: 'Los procesos que más CPU comen ahora mismo.' },
      { l: 'RAM top', c: 'ps aux --sort=-%mem | head -12', d: 'Los procesos que más memoria comen.' },
      { l: 'uptime', c: 'uptime && who -b', d: 'Cuánto lleva encendido el servidor.' },
      { l: '🌡 carga', c: 'cat /proc/loadavg && nproc', d: 'Carga media vs nº de núcleos.' },
    ]},
    { g: '🚀 Launch Lab', items: [
      { l: 'apps corriendo', c: 'ls /var/www/automaticas/_launchlab 2>/dev/null && cat /var/lib/bytgon/deploy-lab/apps.json 2>/dev/null | head -40 || echo "sin apps aún"', d: 'Qué apps tiene el Launch Lab y su registro.' },
      { l: 'peso de las apps', c: 'du -sh /var/www/automaticas/_launchlab/* 2>/dev/null || echo "sin apps"', d: 'Cuánto ocupa cada app desplegada (releases incluidas).' },
    ]},
  ];

  /* ------------------------------ estilos ------------------------------ */
  const CSS = `
  /* ═══ v105 CONSOLA OFICIAL — marco azul clarito + interior azul medio,
     FIJA en Día y Noche (sin selector de tema a propósito) ═══ */
  .bt-wrap{display:flex;flex-direction:column;gap:8px;font-family:-apple-system,'Segoe UI',Roboto,sans-serif;font-size:13px;color:#16324F}
  .bt-groups{display:flex;flex-direction:column;gap:4px}
  .bt-g{border:1px solid #A9C7E7 !important;border-radius:9px;background:#DCEAF9 !important;overflow:hidden}
  .bt-g>summary{cursor:pointer;padding:6px 10px;font-size:12px;font-weight:700;color:#2A5580 !important;list-style:none;user-select:none}
  .bt-g>summary:hover{color:#0E63B8 !important}
  .bt-g[open]>summary{border-bottom:1px solid #BBD4EC;color:#0E63B8 !important}
  .bt-chips{display:flex;flex-wrap:wrap;gap:5px;padding:7px 9px}
  .bt-chip{font-size:11px;padding:3px 9px;border-radius:999px;background:#F2F8FE !important;border:1px solid #BFD7EE !important;cursor:pointer;white-space:nowrap;color:#1C3D66 !important}
  .bt-chip:hover{border-color:#0E63B8 !important;color:#0E63B8 !important}
  .bt-chip.custom{border-style:dashed}
  .bt-out{font-family:ui-monospace,Consolas,monospace;font-size:12px;background:#1E4676 !important;border:1px solid #6E96C6 !important;border-radius:10px;padding:10px;height:min(44vh,420px);overflow:auto;white-space:pre-wrap;line-height:1.5;color:#EAF4FF !important}
  .bt-out .cmd{color:#7FDFFF !important;font-weight:700}
  .bt-out .err{color:#FFB3C4 !important}
  .bt-out .okc{color:#8FEFC4 !important}
  .bt-out .meta{color:#A9C6E8 !important;font-size:10.5px}
  /* v72→v73 — mando en TRES líneas claras: (1) prompt/cwd pequeñito,
     (2) la BARRA DE ESCRIBIR sola, a todo el ancho, sin nada que le robe
     espacio, (3) controles y ▶ Ejecutar. Perfecto en sidebars estrechos. */
  .bt-promptline{display:flex;align-items:center;gap:6px;min-width:0}
  .bt-prompt{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:#177A54 !important;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
  .bt-inline{display:flex}
  .bt-in{flex:1 1 auto;width:100%;font-family:ui-monospace,Consolas,monospace;background:#1B3F6B !important;border:1px solid #4A79B5 !important;border-radius:8px;padding:10px 12px;color:#EAF4FF !important;outline:none;font-size:13.5px;caret-color:#7FDFFF}
  .bt-in:focus{border-color:#63C7FF !important;box-shadow:0 0 0 2px #63c7ff33}
  .bt-in::placeholder{color:#9FBEE2}
  .bt-ctl{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .bt-ctl .sp{flex:1}
  .bt-btn{background:linear-gradient(180deg,#1fbede,#149cc0);border:1px solid #1fbede;color:#04202a;font-weight:800;border-radius:8px;padding:9px 18px;cursor:pointer;font-size:13px;min-width:112px}
  .bt-btn:hover{filter:brightness(1.1)}
  .bt-mini{background:#F2F8FE !important;border:1px solid #BFD7EE !important;color:#1C3D66 !important;border-radius:6px;padding:5px 9px;cursor:pointer;font-size:11px}
  .bt-mini:hover{border-color:#0E63B8 !important}
  .bt-chk{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:#2A5580 !important;cursor:pointer;white-space:nowrap}
  .bt-hint{font-size:10.5px;color:#54749A !important}
  /* cajón flotante (admin) */
  #btFab{position:fixed;right:16px;bottom:16px;z-index:9990;width:46px;height:46px;border-radius:50%;border:1px solid #1fbede;background:radial-gradient(circle at 30% 25%,#123249,#0D1320);color:#27D3F5;font-size:20px;cursor:pointer;box-shadow:0 8px 24px #000a;display:grid;place-items:center}
  #btFab:hover{transform:scale(1.06)}
  #btDrawer{position:fixed;right:0;bottom:0;left:auto;width:min(680px,100vw);max-height:74vh;z-index:9991;background:#E7F1FB;border:1px solid #A9C7E7;border-radius:14px 14px 0 0;box-shadow:0 -20px 60px #0007;padding:12px;display:none;flex-direction:column;gap:8px;color:#16324F}
  #btDrawer.on{display:flex}
  #btDrawer .bt-out{height:min(34vh,320px)}
  @media (max-width:700px){ #btDrawer{width:100vw;max-height:82vh} }
  `;

  function injectCss() {
    if (document.getElementById('bt-css')) return;
    const s = document.createElement('style');
    s.id = 'bt-css'; BytgonEmoji.setText(s, CSS);
    document.head.appendChild(s);
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function customCmds() { try { return JSON.parse(localStorage.getItem('bt_custom') || '[]'); } catch { return []; } }
  function saveCustom(list) { try { localStorage.setItem('bt_custom', JSON.stringify(list.slice(0, 40))); } catch {} }

  /* ------------------------------- mount ------------------------------- */
  function mount(el, opts = {}) {
    injectCss();
    const getToken = opts.getToken;
    const st = { cwd: '', hist: [], hi: 0 };
    try { st.hist = JSON.parse(localStorage.getItem('bt_hist') || '[]'); st.hi = st.hist.length; } catch {}

    el.innerHTML = `
      <div class="bt-wrap">
        <div class="bt-groups"></div>
        <div class="bt-out"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-bytgon-dragon"/></svg> Terminal lista. Un clic en un comando = ejecutar · <b>Shift+clic = solo pegarlo</b> para editarlo. <span class="meta"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-arrow-up"/></svg><svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-arrow-down"/></svg> historial · «cd carpeta» te mueve.</span>
<svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-bot"/></svg> <b>Escucha del agente ON</b>: dile a Bytgon «<i>añade a .bytgon-sync/terminal-queue.txt la línea: &lt;comando&gt;</i>» y verás su comando aparecer y ejecutarse AQUÍ, en tu sesión, en vivo.</div>
        <div class="bt-promptline"><span class="bt-prompt" title="raíz del proyecto">bytgon:~$</span></div>
        <div class="bt-inline">
          <input class="bt-in" placeholder="escribe un comando…  (Enter = ejecutar)" autocomplete="off" spellcheck="false">
        </div>
        <div class="bt-ctl">
          <label class="bt-chk" title="Lanza el comando SUELTO (setsid) y responde al instante — para restart/reboot/largos"><input type="checkbox" class="bt-detach"> <svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-zap"/></svg> suelto</label>
          <label class="bt-chk" title="Escucha del agente: Bytgon puede mandar comandos a ESTA sesión (cola .bytgon-sync/terminal-queue.txt) y los ves ejecutarse en vivo"><input type="checkbox" class="bt-agent" checked> <svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-bot"/></svg></label>
          <span class="sp"></span>
          <button class="bt-btn bt-run"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-play"/></svg> Ejecutar</button>
          <button class="bt-mini bt-clear" title="Limpiar la salida"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-brush-cleaning"/></svg></button>
        </div>
      </div>`;
    const $ = (q) => el.querySelector(q);
    const out = $('.bt-out'), inp = $('.bt-in'), prompt = $('.bt-prompt');
    if (opts.compact) out.style.height = '30vh'; /* v71: sidebar del admin */

    const append = (h) => { out.insertAdjacentHTML('beforeend', BytgonEmoji.html(h)); out.scrollTop = out.scrollHeight; };
    const setPrompt = () => { const c = st.cwd || ''; BytgonEmoji.setText(prompt, 'bytgon:' + (c ? c.split('/').slice(-2).join('/') : '~') + '$'); prompt.title = BytgonEmoji.text(c || 'raíz del proyecto'); };

    async function reconnect() {
      append('<span class="meta">… esperando a bytgon …</span>\n');
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        try { const r = await fetch('/api/ping', { cache: 'no-store' }); if (r.ok) { append('<span class="okc"> bytgon de vuelta — todo en marcha.</span>\n'); try { opts.onReconnect && opts.onReconnect(); } catch {} return; } } catch {}
      }
      append('<span class="err">⚠ Sin respuesta tras 60s: mira « journal».</span>\n');
    }

    async function run(cmdRaw, o = {}) {
      const cmd = String(cmdRaw ?? inp.value).trim(); if (!cmd) return;
      inp.value = '';
      st.hist.push(cmd); if (st.hist.length > 250) st.hist.shift(); st.hi = st.hist.length;
      try { localStorage.setItem('bt_hist', JSON.stringify(st.hist)); } catch {}
      const isRestart = /systemctl\s+\w*\s*(restart|stop|start)\s+bytgon|(^|\s)reboot(\s|$)/.test(cmd);
      const detach = $('.bt-detach').checked || isRestart || !!o.detach;
      append(`\n<span class="cmd">${esc(prompt.textContent)} ${esc(cmd)}</span>${detach ? ' <span class="meta">( suelto)</span>' : ''}\n`);
      const mcd = /^cd(?:\s+(.+))?$/.exec(cmd);
      const sendCmd = (mcd && !detach) ? `cd ${mcd[1] || ''} && pwd` : cmd;
      let d;
      try {
        const tok = await getToken();
        const r = await fetch('/api/terminal', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ command: sendCmd, cwd: st.cwd, detach }) });
        d = await r.json().catch(() => ({}));
        if (!r.ok && d.error) return append(`<span class="err">⚠ ${esc(d.error)}</span>\n`);
      } catch (e) {
        if (isRestart) { append('<span class="okc"> reiniciando…</span>\n'); return reconnect(); }
        return append(`<span class="err">⚠ ${esc(e.message)}</span>\n`);
      }
      if (d.detached) { append(`<span class="okc">${esc(d.note || '🚀 lanzado en 2º plano (pid ' + (d.pid || '?') + ')')}</span>\n`); if (isRestart) reconnect(); return; }
      if (mcd) {
        const pwd = String(d.stdout || '').trim().split('\n').pop() || '';
        if (d.ok && pwd.startsWith('/')) { st.cwd = pwd; setPrompt(); append(`<span class="meta">cwd → ${esc(pwd)}</span>\n`); }
        else append(`<span class="err">${esc(d.stderr || 'cd falló')}</span>\n`);
        return;
      }
      if (d.stdout) append(esc(d.stdout) + (String(d.stdout).endsWith('\n') ? '' : '\n'));
      if (d.stderr) append(`<span class="err">${esc(d.stderr)}</span>` + (String(d.stderr).endsWith('\n') ? '' : '\n'));
      append(`<span class="meta">↳ ${d.ok ? '✔' : '✗'} code ${d.code} · ${d.ms}ms${d.timed_out ? ' · ⏱ cortado' : ''}</span>\n`);
      if (d.note) append(`<span class="meta">${esc(d.note)}</span>\n`);
      if (/^(rm|mv|cp|mkdir|touch|unzip|tar|git\s+(pull|checkout|reset)|apt|npm|journalctl)/.test(cmd)) { try { opts.onFsChange && opts.onFsChange(cmd); } catch {} }
    }

    /* paleta */
    function renderGroups() {
      const groups = $('.bt-groups');
      const cust = customCmds();
      const all = [...PALETTE, { g: '⭐ Mis comandos', custom: true, items: cust.map((c, i) => ({ l: c.l, c: c.c, d: c.d || 'Comando guardado por ti. (clic derecho = borrar)', _ci: i })) }];
      groups.innerHTML = BytgonEmoji.html(all.map((grp, gi) => `
        <details class="bt-g" ${gi === 0 ? 'open' : ''}>
          <summary>${esc(grp.g)} <span class="bt-hint">· ${grp.items.length}</span></summary>
          <div class="bt-chips">
            ${grp.items.map((it) => `<span class="bt-chip${grp.custom ? ' custom' : ''}" title="${esc(it.d || '')}${it.confirm ? ' (pide confirmación)' : ''}" data-c="${esc(it.c)}" ${it.confirm ? `data-confirm="${esc(it.confirm)}"` : ''} ${grp.custom ? `data-ci="${it._ci}"` : ''}>${esc(it.l)}</span>`).join('')}
            ${grp.custom ? '<span class="bt-chip" data-add="1" title="Guardar un comando tuyo"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plus"/></svg> añadir</span>' : ''}
          </div>
        </details>`).join(''));
      groups.querySelectorAll('.bt-chip').forEach((ch) => {
        if (ch.dataset.add) { ch.onclick = () => {
          const l = window.prompt('Nombre corto del comando (p. ej. "🔁 mi deploy"):'); if (!l) return;
          const c = window.prompt('El comando exacto:'); if (!c) return;
          const d = window.prompt('Descripción (opcional):') || '';
          saveCustom([...customCmds(), { l, c, d }]); renderGroups();
        }; return; }
        ch.onclick = (e) => {
          if (e.shiftKey) { inp.value = ch.dataset.c; inp.focus(); return; } // Shift = solo pegar
          if (ch.dataset.confirm && !window.confirm(ch.dataset.confirm)) return;
          run(ch.dataset.c);
        };
        if (ch.dataset.ci != null) ch.oncontextmenu = (e) => { e.preventDefault();
          if (window.confirm('¿Borrar este comando guardado?')) { const l = customCmds(); l.splice(+ch.dataset.ci, 1); saveCustom(l); renderGroups(); } };
      });
    }
    renderGroups();

    $('.bt-run').onclick = () => run();
    $('.bt-clear').onclick = () => { out.innerHTML = '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-bytgon-dragon"/></svg> Terminal lista.'; };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation(); /* v71 — que NINGÚN atajo global del panel robe las teclas */
      if (e.key === 'Enter') run();
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (st.hi > 0) { st.hi--; inp.value = st.hist[st.hi] || ''; } }
      else if (e.key === 'ArrowDown') { e.preventDefault(); if (st.hi < st.hist.length) { st.hi++; inp.value = st.hist[st.hi] || ''; } }
    });
    inp.addEventListener('keypress', (e) => e.stopPropagation()); /* v71 */
    inp.addEventListener('keyup', (e) => e.stopPropagation());    /* v71 */

    /* v71 — 🤖 ESCUCHA DEL AGENTE: cola compartida en 2.5s. Bytgon escribe
       comandos en .bytgon-sync/terminal-queue.txt (una línea = un comando) y
       esta sesión los muestra y ejecuta EN VIVO delante del usuario. */
    const agentChk = $('.bt-agent');
    agentChk.checked = localStorage.getItem('bt_agent') !== '0';
    agentChk.onchange = () => localStorage.setItem('bt_agent', agentChk.checked ? '1' : '0');
    let _qBusy = false;
    /* v101 — BACK-OFF INTELIGENTE: si el servidor responde 400/404/405,
       es un api/terminal.js VIEJO (pre-v71, sin cola del agente) → nada
       de martillear la consola cada 2,5s con errores: se reintenta solo
       cada 60s en silencio, y en cuanto subas el terminal.js nuevo (y
       restart) la cola despierta sola. */
    let _qSlow = false;
    async function pollQueue() {
      if (!el.isConnected) return; // desmontado: parar
      if (agentChk.checked && document.visibilityState === 'visible' && !_qBusy) {
        _qBusy = true;
        try {
          const tok = await getToken();
          const r = await fetch('/api/terminal?op=queue', { method: 'POST', headers: { Authorization: 'Bearer ' + tok } });
          if (r.status === 400 || r.status === 404 || r.status === 405) {
            _qSlow = true; // servidor viejo: modo paciente
          } else {
            _qSlow = false;
            const d = await r.json().catch(() => ({}));
            for (const c of (d.lines || [])) {
              append('\n<span class="okc"> Bytgon envía un comando:</span>\n');
              await run(c);
            }
          }
        } catch { _qSlow = true; }
        _qBusy = false;
      }
      setTimeout(pollQueue, _qSlow ? 60000 : 2500);
    }
    pollQueue();

    setPrompt();
    const api = { run, setInput: (c) => { inp.value = c; inp.focus(); }, focus: () => inp.focus() };
    window.BytgonTerminal._last = api; /* v71: BytgonTerminal.push() desde consola/otras piezas */
    return api;
  }

  /* --------------- cajón flotante para admin.html --------------- */
  function attach(opts = {}) {
    injectCss();
    if (document.getElementById('btFab')) return;
    const fab = document.createElement('button');
    fab.id = 'btFab'; fab.title = '⌨ Terminal de tu VPS (v70)'; BytgonEmoji.setText(fab, '⌨');
    const drawer = document.createElement('div');
    drawer.id = 'btDrawer';
    drawer.innerHTML = `<div style="display:flex;align-items:center;gap:8px">
        <b style="font-size:13px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-square-terminal"/></svg> Terminal de tu VPS</b>
        <span class="bt-hint">un clic = ejecutar · Shift+clic = pegar</span>
        <button class="bt-mini" style="margin-left:auto" data-x="1"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-x"/></svg> cerrar</button>
      </div><div id="btDrawerBody"></div>`;
    document.body.appendChild(fab); document.body.appendChild(drawer);
    let mounted = null;
    fab.onclick = () => {
      drawer.classList.toggle('on');
      if (drawer.classList.contains('on') && !mounted) mounted = mount(drawer.querySelector('#btDrawerBody'), opts);
      if (drawer.classList.contains('on') && mounted) mounted.focus();
    };
    drawer.querySelector('[data-x]').onclick = () => drawer.classList.remove('on');
  }

  window.BytgonTerminal = { mount, attach, PALETTE, push: (cmd) => { try { window.BytgonTerminal._last && window.BytgonTerminal._last.run(cmd); } catch {} } };
})();

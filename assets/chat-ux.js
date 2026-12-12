/* assets/chat-ux.js — v48.1 · Mejoras de experiencia del chat
 * =====================================================================
 * 1. Botón flotante «⬇ Ir al final» cuando el usuario está leyendo
 *    arriba (aparece/desaparece solo).
 * 2. Red de seguridad de aterrizaje: si una conversación se pinta y el
 *    scroll queda arriba sin que el usuario haya tocado nada, baja al
 *    último mensaje (complementa el fix de redrawAiChat).
 * No toca nada más; si #chatStream no existe (otras páginas), no hace nada.
 * ===================================================================== */
(function () {
  'use strict';
  let wired = false;
  let userScrolled = false;

  function nearBottom(el) {
    return (el.scrollHeight - el.scrollTop - el.clientHeight) < 160;
  }

  function makeBtn() {
    const b = document.createElement('button');
    b.id = 'bytgonJumpBottom';
    b.type = 'button';
    b.title = 'Ir al último mensaje';
    BytgonEmoji.setText(b, '⬇');
    b.style.cssText =
      'position:absolute;right:18px;bottom:16px;z-index:26;width:40px;height:40px;' +
      'border-radius:50%;border:1px solid var(--border,#374151);background:var(--panel,#1f2937);' +
      'color:var(--ink,#e5e7eb);font-size:17px;cursor:pointer;display:none;align-items:center;' +
      'justify-content:center;box-shadow:0 6px 18px rgba(0,0,0,.25);opacity:.92';
    return b;
  }

  function wire() {
    if (wired) return true;
    const stream = document.getElementById('chatStream');
    if (!stream) return false;
    const main = stream.closest('.chat-main') || stream.parentElement;
    if (!main) return false;
    if (getComputedStyle(main).position === 'static') main.style.position = 'relative';

    const btn = makeBtn();
    // encima del composer: colócalo al final de chat-main pero anclado sobre el stream
    main.appendChild(btn);
    const place = () => {
      try {
        const comp = main.querySelector('.chat-composer');
        const h = comp ? comp.offsetHeight : 0;
        btn.style.bottom = (h + 14) + 'px';
      } catch (e) {}
    };
    place();
    window.addEventListener('resize', place);

    const update = () => {
      const show = !nearBottom(stream) && stream.scrollHeight > stream.clientHeight + 300;
      btn.style.display = show ? 'inline-flex' : 'none';
      if (show) place();
    };
    stream.addEventListener('scroll', () => { userScrolled = true; update(); }, { passive: true });
    setInterval(update, 1200);

    btn.onclick = () => {
      stream.scrollTo({ top: stream.scrollHeight, behavior: 'smooth' });
      setTimeout(() => { stream.scrollTop = stream.scrollHeight; }, 380);
    };

    // Red de seguridad de aterrizaje (por si alguna ruta antigua pinta sin bajar):
    // durante los 2s siguientes a una pintura con scroll arriba y sin gesto del
    // usuario, aterriza abajo.
    let lastLen = -1;
    setInterval(() => {
      try {
        const len = stream.querySelectorAll('.msg-row').length;
        if (len !== lastLen) {
          const grew = len > lastLen;
          lastLen = len;
          if (grew && !userScrolled && stream.scrollTop < 40 && stream.scrollHeight > stream.clientHeight + 200) {
            stream.scrollTop = stream.scrollHeight;
          }
        }
      } catch (e) {}
    }, 500);
    // el gesto del usuario caduca al cambiar de conversación (repinta desde cero)
    window.addEventListener('bytgon:remote-history', () => { userScrolled = false; });

    wired = true;
    return true;
  }

  if (!wire()) {
    const t = setInterval(() => { if (wire()) clearInterval(t); }, 800);
    setTimeout(() => clearInterval(t), 120000);
  }
})();

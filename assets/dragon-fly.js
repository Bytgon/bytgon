/*!
 * dragon-fly.js — v34.2 Pixel-art dragón mascota interactivo
 *
 *  Cambios v34.2 (sobre v34.1):
 *   - FIX: el toggle de "modo cursor" se disparaba 2 veces (pointerup+dblclick)
 *     y hacían falta 4 clics. Ahora solo el detector interno de doble-clic
 *     (pointerup) decide y se ignora el dblclick nativo del navegador.
 *   - El cursor en modo activo usa el GIF "assets/dragon-cursor.gif"
 *     (con fallback al sprite pixel generado por la paleta).
 *   - Resto idéntico: drag, setPalette7, getPalette7, eventos.
 */
(function () {
  if (window.BytgonPet) return;
  if (!window.__DRAGON_FRAMES__) { console.warn('[dragon-fly] dragon-frames.js no cargado'); return; }

  const FRAMES = window.__DRAGON_FRAMES__;
  const DEFAULTS = {
    primary:'#03a9f4', mid:'#2196f3', dark:'#3f51b5',
    cyan:'#00bcd4', accent:'#ffc107', accent2:'#ff9800',
    white:'#ffffff', outline:'#000010'
  };
  const SLOTS = ['primary','mid','dark','cyan','accent','accent2','white'];
  const SPRITE_BASE = 180;
  const DEFAULT_SCALE = 0.55;
  // Resolve cursor gif relative to this script
  let CURSOR_GIF_URL = 'assets/dragon-cursor.gif';
  try {
    const me = document.currentScript || [...document.scripts].find(s => (s.src||'').includes('dragon-fly'));
    if (me && me.src) CURSOR_GIF_URL = new URL('dragon-cursor.gif', me.src).href;
  } catch(_){}

  function shade(hex, pct){
    const c=(hex||'').replace('#',''); if (c.length!==6) return hex;
    const n=parseInt(c,16); let r=(n>>16)&255,g=(n>>8)&255,b=n&255;
    const f=pct<0?0:255, t=Math.abs(pct);
    r=Math.round((f-r)*t)+r; g=Math.round((f-g)*t)+g; b=Math.round((f-b)*t)+b;
    return '#'+((1<<24)|(r<<16)|(g<<8)|b).toString(16).slice(1);
  }
  function deriveFromBase(base, accent){
    return { primary:base, mid:shade(base,-0.18), dark:shade(base,-0.40),
      cyan:shade(base,0.25), accent:accent||'#ffc107',
      accent2:shade(accent||'#ff9800',-0.10), white:'#ffffff', outline:'#000010' };
  }
  function paletteFromArray(arr){
    const p=Object.assign({},DEFAULTS);
    SLOTS.forEach((k,i)=>{ if(arr[i]) p[k]=arr[i]; });
    return p;
  }
  function readCssVar(n){ try { return getComputedStyle(document.documentElement).getPropertyValue(n).trim()||null; } catch(_){ return null; } }
  async function resolvePalette(){
    if (window.DragonPalette) return Object.assign({},DEFAULTS,window.DragonPalette);
    try { const u=localStorage.getItem('bytgon_pet_user_palette'); if (u){ const a=JSON.parse(u); if (Array.isArray(a)&&a.length>=7) return paletteFromArray(a); } } catch(_){}
    try { const r=localStorage.getItem('bytgon_pet_palette'); if (r) return Object.assign({},DEFAULTS,JSON.parse(r)); } catch(_){}
    const av=readCssVar('--accent');
    if (av) return Object.assign({},DEFAULTS,deriveFromBase('#03a9f4',av));
    return Object.assign({},DEFAULTS);
  }
  function applyPaletteToFrame(t,p){
    return t.replaceAll('{{C_PRIMARY}}',p.primary).replaceAll('{{C_MID}}',p.mid)
      .replaceAll('{{C_DARK}}',p.dark).replaceAll('{{C_CYAN}}',p.cyan)
      .replaceAll('{{C_ACCENT}}',p.accent).replaceAll('{{C_ACCENT2}}',p.accent2)
      .replaceAll('{{C_WHITE}}',p.white).replaceAll('{{C_OUTLINE}}',p.outline);
  }

  // ---------- DOM ----------
  const styleEl=document.createElement('style'); styleEl.id='bytgon-pet-style'; document.head.appendChild(styleEl);
  const wrap=document.createElement('div'); wrap.id='bytgon-pet'; wrap.setAttribute('aria-hidden','true');
  wrap.innerHTML='<div class="nd-sprite" title="Arrástrame para moverme — doble clic activa modo cursor"><div class="nd-pixel"></div></div>';
  document.body.appendChild(wrap);
  const sprite=wrap.querySelector('.nd-sprite');

  function renderStyles(p){
    BytgonEmoji.setText(styleEl, `
      #bytgon-pet{ position:fixed; inset:0; pointer-events:none; z-index:9999; overflow:hidden; }
      #bytgon-pet .nd-sprite{
        position:absolute; left:0; top:0; width:${SPRITE_BASE}px; height:${SPRITE_BASE}px;
        transform: translate3d(-300px,-300px,0) scale(${DEFAULT_SCALE});
        transform-origin: 50% 50%; will-change: transform;
        filter: drop-shadow(0 8px 14px rgba(0,0,0,.18));
        /* v34.3 — FIX CRÍTICO: el sprite YA NO captura punteros. Antes tenía
           pointer-events:auto y, posado sobre el composer/botones (su sitio
           por defecto era la esquina inferior), se comía los clics y taps:
           "solo funciona la parte de arriba del texto", "el micro solo
           responde en la esquina", etc. Ahora TODOS los clics atraviesan al
           elemento de debajo; el arrastre se gestiona a nivel de documento
           (ver bloque Drag) y sigue funcionando igual. */
        pointer-events:none; cursor: default;
      }
      body.nd-noselect, body.nd-noselect *{ user-select:none !important; }
      /* v256 · una extensión Companion anterior buscaba esta mascota por su nombre de antes: sin encontrarla sacaría la suya encima.
         En el panel manda la de la casa (es lo que hacía esa extensión cuando la encontraba). */
      #bytgon-root, #bytgon-menu, #bytgon-panel, #bytgon-hud{ display:none !important; }
      #bytgon-pet .nd-sprite.nd-dragging{ cursor: grabbing; filter: drop-shadow(0 12px 22px rgba(0,0,0,.28)); }
      #bytgon-pet .nd-sprite.nd-resting { animation: ndBreathe 3.6s ease-in-out infinite; }
      #bytgon-pet .nd-sprite.nd-active   { filter: drop-shadow(0 0 12px ${p.primary}) drop-shadow(0 8px 14px rgba(0,0,0,.25)); }
      #bytgon-pet .nd-pixel{ position:absolute; left:0; top:0; width:10px; height:10px; background: transparent; animation: ndFlap 2.4s steps(1,end) infinite; }
      @keyframes ndFlap{
        0%, 50%   { box-shadow: ${applyPaletteToFrame(FRAMES.f1, p)}; height:10px; width:10px; }
        50.01%,100%{ box-shadow: ${applyPaletteToFrame(FRAMES.f2, p)}; height:10px; width:10px; }
      }
      @keyframes ndBreathe{ 0%,100%{ margin-top:0 } 50%{ margin-top:-2px } }
      @media (prefers-reduced-motion: reduce){ #bytgon-pet .nd-sprite{ animation: none !important; } }
    `);
  }

  // ---------- Estado ----------
  // v34.3 — posición inicial ELEVADA: antes descansaba justo encima del
  // composer del chat y de la píldora "Actividad" del móvil, tapándolos.
  /* v216 · la posición (st.x, st.y) es la esquina de lo que SE VE. Antes era la de la caja sin escalar (180 px) y, como el sprite se
     encoge desde su centro, se dibujaba 40 px más abajo y a la derecha de donde decían las cuentas: descansaba con 17 px fuera de la
     pantalla (recortado) y había que agarrarlo 40 px por encima de donde estaba. El sitio de reposo se ve igual de alto que antes. */
  const initialX=Math.max(8, window.innerWidth-SPRITE_BASE*DEFAULT_SCALE-8);
  const initialY=Math.max(16, window.innerHeight-SPRITE_BASE*DEFAULT_SCALE-150);
  const st={ x:initialX, y:initialY, flip:-1, scale:DEFAULT_SCALE, mode:'rest', cursorMode:false };

  function setMode(m){ st.mode=m;
    sprite.classList.toggle('nd-dragging', m==='dragging');
    sprite.classList.toggle('nd-resting',  m!=='dragging');
  }
  setMode('rest');
  function spriteSize(){ return SPRITE_BASE*st.scale; }
  function clampPos(){ const s=spriteSize();
    st.x=Math.max(0,Math.min(st.x, window.innerWidth-s));
    st.y=Math.max(0,Math.min(st.y, window.innerHeight-s));
  }
  function render(){ const off=SPRITE_BASE*(1-st.scale)/2;   /* lo que el escalado desde el centro desplaza la caja */
    sprite.style.transform=`translate3d(${st.x-off}px, ${st.y-off}px, 0) scale(${st.scale}) scaleX(${st.flip})`; }

  // ---------- Drag + doble-clic robusto (v34.3: a nivel de documento) ----------
  // El sprite es pointer-events:none (los clics ATRAVIESAN al UI de debajo).
  // El arrastre se detecta aquí: pulsar sobre el dragón NO bloquea nada; solo
  // si el puntero se mueve >6px se convierte en arrastre de la mascota. Un
  // clic simple llega intacto al botón/textarea que hubiera debajo.
  let drag=null, lastClickT=0;
  const DBL_MS=400;
  const INTERACTIVE_SEL='input,textarea,select,button,a,label,[contenteditable],[role="button"],.cc-btn,.ct-btn,.la-hbtn,.chat-sugg,video,audio,summary,iframe';
  function isInteractive(el){ try { return !!(el && el.closest && el.closest(INTERACTIVE_SEL)); } catch(_){ return false; } }
  function overSprite(x,y){
    // La caja VISUAL. Desde la v216 (st.x, st.y) YA es la esquina de lo que se ve (render() descuenta lo que desplaza el escalado).
    // v281 · aquí se seguía sumando ese desplazamiento: la zona de agarre quedaba 40 px a la derecha y abajo del dibujo (por su mitad
    // izquierda no se le podía arrastrar, y se le «agarraba» en el aire).
    const s=spriteSize();
    const ox=st.x, oy=st.y;
    return x>=ox && x<=ox+s && y>=oy && y<=oy+s;
  }

  document.addEventListener('pointerdown', (e)=>{
    if (e.button!=null && e.button!==0 && e.pointerType==='mouse') return;
    if (!overSprite(e.clientX, e.clientY)) return;
    drag={ pointerId:e.pointerId, moved:false, startX:e.clientX, startY:e.clientY,
           startT:Date.now(), baseX:st.x, baseY:st.y };
  }, { capture:true, passive:true });

  document.addEventListener('pointermove', (e)=>{
    if (!drag || e.pointerId!==drag.pointerId) return;
    if (!drag.moved){
      if (Math.hypot(e.clientX-drag.startX, e.clientY-drag.startY) <= 6) return;
      drag.moved=true; setMode('dragging');
      document.body.classList.add('nd-noselect');
      try { const sel=window.getSelection && window.getSelection(); sel && sel.removeAllRanges(); } catch(_){}
    }
    st.x=drag.baseX+(e.clientX-drag.startX);
    st.y=drag.baseY+(e.clientY-drag.startY);
    clampPos(); render();
  }, { capture:true });

  function endDrag(e){
    if (!drag || (e && e.pointerId!==drag.pointerId)) return;
    const wasClick=!drag.moved && (Date.now()-drag.startT)<350;
    const cx=drag.startX, cy=drag.startY;
    drag=null; setMode('rest');
    document.body.classList.remove('nd-noselect');
    if (wasClick){
      // El clic ya lo recibió el elemento de debajo (pasa a través). Solo si
      // debajo NO hay nada interactivo contamos el doble-clic del modo cursor.
      let under=null; try { under=document.elementFromPoint(cx,cy); } catch(_){}
      if (!isInteractive(under)){
        const now=Date.now();
        if (now-lastClickT < DBL_MS){ api.setCursorMode(!st.cursorMode); lastClickT=0; }
        else lastClickT=now;
      }
    }
  }
  document.addEventListener('pointerup', endDrag, { capture:true });
  document.addEventListener('pointercancel', endDrag, { capture:true });
  // En táctil, mientras se arrastra al dragón, no dejar que la página haga scroll.
  /* v215 · antes: un oyente `touchmove` NO pasivo en todo el documento (para que la página no se desplazara al arrastrar al dragón).
     Obligaba al navegador a esperar a la página antes de cada desplazamiento con el dedo, en todo el panel. Ahora el propio dragón
     declara que sus gestos son suyos (touch-action:none) y no hace falta ningún oyente global. */
  try { wrap.style.touchAction = 'none'; } catch(_){}

  window.addEventListener('resize', ()=>{ clampPos(); render(); });

  // ---------- Cursor mode ----------
  function buildCursorDataUrl(p){
    const c=document.createElement('canvas'); c.width=32; c.height=32;
    const ctx=c.getContext('2d'); ctx.imageSmoothingEnabled=false;
    const ROWS=[
      '................................','................................',
      '..........AAAA..................','.........ABBBBA.................',
      '........ABBCCBBA................','........ABCDDCBA....AAA.........',
      '.......ABCDDDDCBA..ABBBA........','......ABCDDDDDDCBABCDDBA........',
      '......ABCDDEEDDDCBCDDBBA........','.....ABCDDEFFEDDDCDDBBA.........',
      '.....ABCDDDFFDDDDDDBBA..........','.....ABCDDDDDDDDDDBBA...........',
      '......ABCDDDDDDDDBBA............','.......ABBCCCCBBBA..............',
      '........AABBBBBA................','..........AAAAA.................',
      '................................','................................'
    ];
    const MAP={ A:p.outline, B:p.dark, C:p.mid, D:p.primary, E:p.cyan, F:p.accent };
    const px=32/ROWS[0].length;
    for (let y=0;y<ROWS.length;y++) for (let x=0;x<ROWS[y].length;x++){
      const ch=ROWS[y][x]; if (ch==='.') continue;
      ctx.fillStyle=MAP[ch]||p.primary;
      ctx.fillRect(Math.round(x*px), Math.round(y*px+6), Math.ceil(px), Math.ceil(px));
    }
    return c.toDataURL('image/png');
  }
  function applyCursorCss(active){
    let s=document.getElementById('bytgon-pet-cursor-css');
    if (!s){ s=document.createElement('style'); s.id='bytgon-pet-cursor-css'; document.head.appendChild(s); }
    if (active){
      const gif = CURSOR_GIF_URL;
      const fallback = api.palette ? buildCursorDataUrl(api.palette) : '';
      // Hotspot ~ center of sprite (16,16). Si el navegador no carga el GIF, usa el PNG generado.
      const list = fallback ? `url("${gif}") 16 16, url("${fallback}") 8 8, auto` : `url("${gif}") 16 16, auto`;
      // v34.3 — los elementos INTERACTIVOS conservan su cursor nativo: con el
      // cursor-dragón (hotspot centrado) la gente apuntaba con la cabeza del
      // dibujo y el clic caía desplazado ("el botón está movido"). Botones,
      // enlaces y campos vuelven a ser precisos; el dragón decora el resto.
      BytgonEmoji.setText(s, `
        html, body, body *:not(input):not(textarea):not(select):not(button):not(a):not(label):not([role="button"]):not([contenteditable=""]):not([contenteditable="true"]) {
          cursor: ${list} !important;
        }
        body.nd-cursor-mode { caret-color: ${api.palette ? api.palette.primary : '#03a9f4'}; }
      `);
    } else {
      s.textContent='';
    }
    document.body.classList.toggle('nd-cursor-mode', !!active);
    sprite.classList.toggle('nd-active', !!active);
  }

  // ---------- API pública ----------
  const api = {
    palette:null,
    async setPalette(p){
      if (typeof p==='string') p=deriveFromBase(p);
      this.palette = Object.assign({},DEFAULTS, this.palette||{}, p||{});
      renderStyles(this.palette);
      try { localStorage.setItem('bytgon_pet_palette', JSON.stringify(this.palette)); } catch(_){}
      if (st.cursorMode) applyCursorCss(true);
    },
    async setPalette7(arr, opts){
      if (!Array.isArray(arr) || arr.length<1) return;
      const p=paletteFromArray(arr.concat(DEFAULTS.white));
      p.outline=(this.palette&&this.palette.outline)||DEFAULTS.outline;
      await this.setPalette(p);
      if (opts && opts.persistUser){
        try { localStorage.setItem('bytgon_pet_user_palette', JSON.stringify(arr.slice(0,7))); } catch(_){}
      }
    },
    getPalette7(){ const p=this.palette||DEFAULTS; return SLOTS.map(k=>p[k]); },
    setScale(s){ st.scale=Math.max(0.25,Math.min(1.5,+s||DEFAULT_SCALE)); render(); },
    isCursorMode(){ return !!st.cursorMode; },
    setCursorMode(active){
      st.cursorMode=!!active;
      applyCursorCss(st.cursorMode);
      try { window.dispatchEvent(new CustomEvent('bytgon-pet:cursor-mode',{ detail:{ active:st.cursorMode } })); } catch(_){}
    },
    getState(){ return Object.assign({},st); }
  };
  window.BytgonPet = api;
  resolvePalette().then(p=>{ api.palette=p; renderStyles(p); render(); });
})();

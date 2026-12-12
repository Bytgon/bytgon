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
  wrap.innerHTML='<div class="nd-sprite" title="Arrástrame para moverme — doble clic activa modo cursor 🐲"><div class="nd-pixel"></div></div>';
  document.body.appendChild(wrap);
  const sprite=wrap.querySelector('.nd-sprite');

  function renderStyles(p){
    styleEl.textContent = `
      #bytgon-pet{ position:fixed; inset:0; pointer-events:none; z-index:9999; overflow:hidden; }
      #bytgon-pet .nd-sprite{
        position:absolute; left:0; top:0; width:${SPRITE_BASE}px; height:${SPRITE_BASE}px;
        transform: translate3d(-300px,-300px,0) scale(${DEFAULT_SCALE});
        transform-origin: 50% 50%; will-change: transform;
        filter: drop-shadow(0 8px 14px rgba(0,0,0,.18));
        pointer-events:auto; cursor: grab; touch-action: none;
      }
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
    `;
  }

  // ---------- Estado ----------
  const initialX=Math.max(16, window.innerWidth-SPRITE_BASE*DEFAULT_SCALE-24);
  const initialY=Math.max(16, window.innerHeight-SPRITE_BASE*DEFAULT_SCALE-24);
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
  function render(){ sprite.style.transform=`translate3d(${st.x}px, ${st.y}px, 0) scale(${st.scale}) scaleX(${st.flip})`; }

  // ---------- Drag + doble-clic robusto ----------
  let drag=null, lastClickT=0;
  const DBL_MS=400;
  sprite.addEventListener('pointerdown', (e)=>{
    if (e.button!=null && e.button!==0 && e.pointerType==='mouse') return;
    const s=spriteSize();
    drag={ offX:e.clientX-(st.x+s/2), offY:e.clientY-(st.y+s/2),
      pointerId:e.pointerId, moved:false, startX:e.clientX, startY:e.clientY, startT:Date.now() };
    try { sprite.setPointerCapture(e.pointerId); } catch(_){}
    setMode('dragging'); e.preventDefault();
  });
  sprite.addEventListener('pointermove', (e)=>{
    if (!drag || e.pointerId!==drag.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX-drag.startX, e.clientY-drag.startY)>4) drag.moved=true;
    if (drag.moved){ const s=spriteSize();
      st.x=e.clientX-drag.offX-s/2; st.y=e.clientY-drag.offY-s/2;
      clampPos(); render();
    }
  });
  function endDrag(e){
    if (!drag || (e && e.pointerId!==drag.pointerId)) return;
    try { sprite.releasePointerCapture(drag.pointerId); } catch(_){}
    const wasClick = !drag.moved && (Date.now()-drag.startT)<350;
    drag=null; setMode('rest');
    if (wasClick){
      const now=Date.now();
      if (now-lastClickT < DBL_MS){
        api.setCursorMode(!st.cursorMode);
        lastClickT=0;
      } else {
        lastClickT=now;
      }
    }
  }
  sprite.addEventListener('pointerup', endDrag);
  sprite.addEventListener('pointercancel', endDrag);
  // Silenciar el dblclick nativo: el detector de pointerup ya gestiona el toggle
  // (si se atendía aquí también, el toggle se cancelaba a sí mismo y hacían falta 4 clics).
  sprite.addEventListener('dblclick', (e)=>{ e.preventDefault(); e.stopPropagation(); });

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
      s.textContent = `
        html, body, body *:not(input):not(textarea):not(select):not([contenteditable=""]):not([contenteditable="true"]) {
          cursor: ${list} !important;
        }
        body.nd-cursor-mode { caret-color: ${api.palette ? api.palette.primary : '#03a9f4'}; }
      `;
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

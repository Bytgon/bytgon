/* =============================================================
 * Bytgon — Visual Editor (v39.1)
 * WYSIWYG iframe editor compatible with ANY HTML-like page.
 *
 * v39.1 fixes:
 *  - ANY text element becomes editable on click (no more skipped
 *    headings/paragraphs that contain inline children like <strong>).
 *  - Image/video replacement uses a blob: preview URL so it never
 *    appears broken before saving. The host renames the uploaded
 *    file automatically and remaps blob URLs to the final asset path
 *    on serializeDoc().
 *  - The destination element's current src is forwarded to the host
 *    so the saved filename "fits" the destination slug.
 * =========================================================== */
(function(){
  'use strict';
  const log = (...a) => { try { console.log('[VisualEditor]', ...a); } catch(_){} };
  const safe = (fn, label) => {
    try { return fn(); }
    catch (e) { console.warn('[VisualEditor] ' + (label||'op') + ' failed:', e); return null; }
  };

  const OVERLAY_MARK_ATTR = 'data-crea-editor-overlay';
  const EDITOR_STYLE = `
    [contenteditable="true"]{outline:1px dashed rgba(59,130,246,.55);outline-offset:2px;cursor:text;min-height:1em}
    [contenteditable="true"]:focus{outline:2px solid #3b82f6;background:rgba(59,130,246,.06)}
    [data-crea-hover]{outline:1px dashed rgba(244,114,182,.6);outline-offset:2px}
    [data-crea-selected]{outline:2px solid #f472b6 !important;outline-offset:2px}
    img[data-crea-editable],video[data-crea-editable]{cursor:pointer;transition:filter .15s}
    img[data-crea-editable]:hover,video[data-crea-editable]:hover{filter:brightness(.85)}
    [${OVERLAY_MARK_ATTR}]{all:initial;position:fixed;z-index:2147483647;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
    .__crea_toolbar{display:flex;gap:6px;align-items:center;background:#0f172a;color:#fff;
       padding:6px 8px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.35);font-size:12px}
    .__crea_toolbar button{background:#1e293b;color:#fff;border:1px solid #334155;border-radius:6px;
       padding:4px 8px;cursor:pointer;font-size:12px;font-weight:500}
    .__crea_toolbar button:hover{background:#334155}
    .__crea_toolbar input[type=color]{width:28px;height:24px;border:0;background:transparent;cursor:pointer;padding:0}
    .__crea_toolbar .__crea_sep{width:1px;height:18px;background:#334155}
  `;

  function buildIframeBootScript() {
    return `(function(){
      'use strict';
      const MARK = '${OVERLAY_MARK_ATTR}';
      const NON_TEXT_TAGS = new Set(['HTML','HEAD','SCRIPT','STYLE','META','LINK','TITLE','NOSCRIPT','IFRAME','OBJECT','EMBED','SOURCE','TRACK','BR','HR','INPUT','TEXTAREA','SELECT','OPTION','CANVAS','SVG','PATH','G','CIRCLE','RECT','LINE','POLYGON','POLYLINE','ELLIPSE','USE','DEFS','SYMBOL','PICTURE','VIDEO','AUDIO','IMG','HEADER','FOOTER','MAIN','SECTION','ARTICLE','ASIDE','NAV','DIV','UL','OL','BODY','FORM','TABLE','TBODY','THEAD','TFOOT','TR']);
      // ^ block-level containers excluded; we make the *innermost* text-bearing
      //   element editable instead. DIV/HEADER/etc. can still be editable when
      //   they have only text children — handled dynamically below.
      const safe = (fn, label) => { try { return fn(); } catch(e){ try{console.warn('[CreaEditor] '+(label||'op')+' failed:', e);}catch(_){}} };
      let selected = null;
      let toolbar = null;

      function send(type, payload){
        try { parent.postMessage(Object.assign({ __crea:true, type }, payload||{}), '*'); } catch(_){}
      }
      function notifyChange(){
        try {
          const clone = document.documentElement.cloneNode(true);
          clone.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
          clone.querySelectorAll('[data-crea-editable]').forEach(el => el.removeAttribute('data-crea-editable'));
          clone.querySelectorAll('[data-crea-selected]').forEach(el => el.removeAttribute('data-crea-selected'));
          clone.querySelectorAll('[data-crea-hover]').forEach(el => el.removeAttribute('data-crea-hover'));
          clone.querySelectorAll('['+MARK+']').forEach(el => el.remove());
          clone.querySelectorAll('style[data-crea-editor-style]').forEach(el => el.remove());
          clone.querySelectorAll('script[data-crea-editor-script]').forEach(el => el.remove());
          const doctype = (document.doctype && document.doctype.name) ? '<!doctype '+document.doctype.name+'>\\n' : '<!doctype html>\\n';
          send('change', { html: doctype + clone.outerHTML });
        } catch(e){ safe(()=>console.warn('serialize failed', e)); }
      }

      function isOverlayEl(el){
        while(el){ if (el.nodeType===1 && el.hasAttribute && el.hasAttribute(MARK)) return true; el = el.parentNode; }
        return false;
      }

      function hasOwnText(el){
        if (!el || el.nodeType !== 1) return false;
        for (const n of el.childNodes) {
          if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) return true;
        }
        return false;
      }
      function isInlineOnly(el){
        if (!el || el.nodeType !== 1) return false;
        for (const c of el.children) {
          const t = c.tagName;
          if (['SPAN','A','STRONG','EM','B','I','U','SMALL','SUB','SUP','MARK','CODE','KBD','BR','LABEL','TIME','ABBR'].indexOf(t) < 0) return false;
        }
        return true;
      }
      function bestTextHost(el){
        // Walk up until we find an element that owns text directly or is a
        // common text block (P, H1..H6, LI, BUTTON...) whose children are
        // only inline. Stops at BODY.
        let cur = el;
        while (cur && cur.nodeType === 1 && cur.tagName !== 'BODY') {
          if (hasOwnText(cur)) return cur;
          const t = cur.tagName;
          if (['P','H1','H2','H3','H4','H5','H6','LI','BUTTON','LABEL','BLOCKQUOTE','SUMMARY','FIGCAPTION','TD','TH','DT','DD','CAPTION','LEGEND','OPTION','A'].indexOf(t) >= 0 && isInlineOnly(cur)) {
            return cur;
          }
          cur = cur.parentNode;
        }
        return null;
      }

      function enableMediaEditing(){
        safe(()=>{
          document.querySelectorAll('img,video').forEach(el => {
            if (isOverlayEl(el)) return;
            try { el.setAttribute('data-crea-editable','1'); } catch(_){}
          });
        }, 'enableMediaEditing');
      }

      function clearSelection(){
        if (selected) selected.removeAttribute('data-crea-selected');
        selected = null;
        if (toolbar) toolbar.style.display='none';
      }
      function selectElement(el){
        if (!el || isOverlayEl(el)) return;
        clearSelection();
        selected = el;
        try { el.setAttribute('data-crea-selected','1'); } catch(_){}
        positionToolbar();
      }
      function positionToolbar(){
        if (!selected || !toolbar) return;
        const r = selected.getBoundingClientRect();
        toolbar.style.display = 'block';
        toolbar.style.top = Math.max(8, r.top - 44) + 'px';
        toolbar.style.left = Math.max(8, r.left) + 'px';
      }

      function pickFile(accept){
        return new Promise((resolve)=>{
          const inp = document.createElement('input');
          inp.type='file'; inp.accept=accept; inp.style.display='none';
          inp.onchange = () => resolve(inp.files && inp.files[0]);
          document.body.appendChild(inp); inp.click();
          setTimeout(()=>{ try{ inp.remove(); }catch(_){}; }, 30000);
        });
      }
      async function uploadAndApply(targetEl){
        const accept = targetEl.tagName==='VIDEO' ? 'video/*' : 'image/*';
        const f = await pickFile(accept);
        if (!f) return;
        const targetSrc = (targetEl.getAttribute('src') || ((targetEl.querySelector && targetEl.querySelector('source')||{}).src) || '');
        send('upload-request', { name: f.name, kind: targetEl.tagName.toLowerCase() });
        const reader = new FileReader();
        reader.onload = () => {
          send('upload-binary', {
            name: f.name,
            mime: f.type,
            base64: String(reader.result||'').split(',')[1] || '',
            attachTo: getSelector(targetEl),
            targetSrc: targetSrc
          });
        };
        reader.readAsDataURL(f);
      }
      function getSelector(el){
        if (!el || el.nodeType!==1) return '';
        const parts = [];
        let n = el;
        while (n && n.nodeType===1 && n.tagName !== 'HTML') {
          const p = n.parentNode;
          if (!p) break;
          const i = Array.prototype.indexOf.call(p.children, n) + 1;
          parts.unshift(n.tagName.toLowerCase() + ':nth-child(' + i + ')');
          n = p;
        }
        return parts.join(' > ');
      }
      window.__creaApplyMedia = function(selector, url){
        safe(()=>{
          const el = document.querySelector(selector);
          if (!el) return;
          if (el.tagName==='IMG') {
            el.setAttribute('src', url);
            el.removeAttribute('srcset');
          } else if (el.tagName==='VIDEO') {
            el.querySelectorAll('source').forEach(s=>s.remove());
            const s = document.createElement('source');
            s.src = url; el.appendChild(s);
            try{ el.load(); }catch(_){}
          }
          notifyChange();
        }, 'applyMedia');
      };

      function buildToolbar(){
        const tb = document.createElement('div');
        tb.setAttribute(MARK,'toolbar');
        tb.className = '__crea_toolbar_wrap';
        tb.innerHTML = '<div class="__crea_toolbar" style="display:flex;gap:6px;align-items:center;background:#0f172a;color:#fff;padding:6px 8px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.35);font-size:12px">'
          + '<button data-act="bold" title="Negrita"><b>B</b></button>'
          + '<button data-act="italic" title="Cursiva"><i>I</i></button>'
          + '<button data-act="underline" title="Subrayado"><u>U</u></button>'
          + '<span class="__crea_sep" style="width:1px;height:18px;background:#334155"></span>'
          + '<label title="Color de texto" style="display:inline-flex;align-items:center;gap:3px;cursor:pointer;color:#fff">A<input type="color" data-act="fgcolor" style="width:24px;height:22px;border:0;background:transparent;cursor:pointer;padding:0"></label>'
          + '<label title="Color de fondo" style="display:inline-flex;align-items:center;gap:3px;cursor:pointer;color:#fff">▮<input type="color" data-act="bgcolor" style="width:24px;height:22px;border:0;background:transparent;cursor:pointer;padding:0"></label>'
          + '<span class="__crea_sep" style="width:1px;height:18px;background:#334155"></span>'
          + '<button data-act="replace-media" title="Reemplazar imagen/video"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-image"/></svg> Cambiar</button>'
          + '<button data-act="delete" title="Eliminar"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-trash-2"/></svg></button>'
          + '</div>';
        tb.style.display='none';
        document.documentElement.appendChild(tb);
        tb.addEventListener('mousedown', e => e.preventDefault(), true);
        tb.addEventListener('click', (e) => safe(()=>{
          const b = e.target.closest('[data-act]'); if (!b) return;
          const a = b.dataset.act;
          if (!selected) return;
          if (a==='bold' || a==='italic' || a==='underline') {
            try { document.execCommand(a); } catch(_){}
          } else if (a==='delete') {
            selected.remove(); clearSelection();
          } else if (a==='replace-media') {
            if (selected.tagName==='IMG' || selected.tagName==='VIDEO') uploadAndApply(selected);
          }
          notifyChange();
        }, 'toolbar-click'));
        tb.addEventListener('input', (e) => safe(()=>{
          if (!selected) return;
          const t = e.target;
          if (t.dataset.act==='fgcolor') selected.style.color = t.value;
          if (t.dataset.act==='bgcolor') selected.style.backgroundColor = t.value;
          notifyChange();
        }, 'toolbar-input'));
        return tb;
      }

      document.addEventListener('click', (e) => safe(()=>{
        const t = e.target;
        if (isOverlayEl(t)) return;
        // Prevent in-page nav while editing
        const a = t.closest && t.closest('a');
        if (a) { e.preventDefault(); }
        if (t.tagName === 'IMG' || t.tagName === 'VIDEO') {
          e.preventDefault();
          selectElement(t);
          if (e.detail >= 2) uploadAndApply(t);
          return;
        }
        // Make any text element editable on-demand
        const host = bestTextHost(t);
        if (host) {
          try { host.setAttribute('contenteditable','true'); } catch(_){}
          selectElement(host);
          // place caret where the user clicked
          try {
            const r = document.caretRangeFromPoint
              ? document.caretRangeFromPoint(e.clientX, e.clientY)
              : null;
            if (r) {
              const sel = window.getSelection();
              sel.removeAllRanges(); sel.addRange(r);
            } else { host.focus(); }
          } catch(_) { try { host.focus(); } catch(__){} }
        } else {
          selectElement(t);
        }
      }, 'doc-click'), true);

      document.addEventListener('input', () => safe(notifyChange, 'doc-input'), true);
      window.addEventListener('scroll', () => safe(positionToolbar,'scroll'), true);
      window.addEventListener('resize', () => safe(positionToolbar,'resize'), true);

      setTimeout(() => safe(() => {
        const styleEl = document.createElement('style');
        styleEl.setAttribute('data-crea-editor-style','1');
        styleEl.textContent = ${JSON.stringify(EDITOR_STYLE)};
        document.head && document.head.appendChild(styleEl);
        toolbar = buildToolbar();
        enableMediaEditing();
        send('ready', {});
      }, 'boot'), 30);

      window.addEventListener('error', (ev) => {
        safe(() => console.warn('[CreaEditor] iframe error captured:', ev.message));
        ev.preventDefault();
      });
      window.addEventListener('unhandledrejection', (ev) => {
        safe(() => console.warn('[CreaEditor] iframe rejection:', ev.reason));
        ev.preventDefault();
      });
    })();`;
  }

  function injectEditorIntoHtml(html) {
    const boot = buildIframeBootScript();
    const tag = '<script data-crea-editor-script>' + boot + '<\/script>';
    if (/<\/body\s*>/i.test(html)) return html.replace(/<\/body\s*>/i, tag + '</body>');
    if (/<\/html\s*>/i.test(html)) return html.replace(/<\/html\s*>/i, tag + '</html>');
    return html + tag;
  }

  const VisualEditor = {
    _ctx: null,
    _iframe: null,
    _msgHandler: null,

    mount(root, ctx) {
      this._ctx = ctx;
      root.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;height:calc(100vh - 180px);min-height:520px';

      const bar = document.createElement('div');
      bar.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px;background:var(--panel,#111);border:1px solid var(--border,#222);border-radius:10px';
      bar.innerHTML =
        '<strong style="font-size:13px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-brush"/></svg> Editor visual</strong>'
        + '<span style="opacity:.6;font-size:12px">Haz click en cualquier texto, imagen o vídeo para editarlo. Doble click sobre una imagen/vídeo para reemplazarlo.</span>'
        + '<span style="flex:1"></span>'
        + '<button class="btn btn-ghost" data-act="reload"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-refresh-cw"/></svg> Recargar diseño</button>';
      wrap.appendChild(bar);

      const frame = document.createElement('iframe');
      frame.style.cssText = 'flex:1;width:100%;border:1px solid var(--border,#222);border-radius:10px;background:#fff;min-height:480px';
      frame.setAttribute('sandbox', 'allow-same-origin allow-scripts allow-forms allow-popups allow-modals');
      wrap.appendChild(frame);
      root.appendChild(wrap);
      this._iframe = frame;

      const reloadFrame = () => safe(() => {
        const html = ctx.getHtml() || '<!doctype html><html><body><p>(documento vacío)</p></body></html>';
        frame.srcdoc = injectEditorIntoHtml(html);
      }, 'reloadFrame');

      bar.querySelector('[data-act=reload]').onclick = reloadFrame;
      reloadFrame();

      if (this._msgHandler) window.removeEventListener('message', this._msgHandler);
      this._msgHandler = async (ev) => {
        if (!ev || ev.source !== frame.contentWindow) return;   /* v237 · solo los mensajes del marco del propio editor */
        const d = ev && ev.data;
        if (!d || !d.__crea) return;
        try {
          if (d.type === 'change' && typeof d.html === 'string') {
            try { ctx.setHtml(d.html); } catch(e){ console.warn('setHtml failed', e); }
          } else if (d.type === 'upload-binary' && d.base64) {
            try {
              const url = await ctx.uploadAsset({
                name: d.name || ('upload-' + Date.now()),
                mime: d.mime || 'application/octet-stream',
                base64: d.base64,
                targetSrc: d.targetSrc || ''
              });
              if (url && frame.contentWindow && frame.contentWindow.__creaApplyMedia) {
                frame.contentWindow.__creaApplyMedia(d.attachTo, url);
              }
            } catch(e) {
              console.warn('uploadAsset failed', e);
              alert('No se pudo subir el archivo: ' + (e.message || e));
            }
          }
        } catch(e) { console.warn('msg handler failed', e); }
      };
      window.addEventListener('message', this._msgHandler);
    },

    unmount() {
      if (this._msgHandler) window.removeEventListener('message', this._msgHandler);
      this._msgHandler = null;
      this._iframe = null;
      this._ctx = null;
    }
  };

  window.VisualEditor = VisualEditor;
})();

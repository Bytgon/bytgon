// assets/video-studio/project-ui.js — Bytgon Video Studio 3 (v208) · proyecto y formato del lienzo, siempre a mano.
// Pedido del 16-nov-2026: «me cuesta seleccionar el tamaño del lienzo, a veces no lo encuentro o no aparece… lo puedo
// cambiar en cualquier momento y todos los vídeos se van a adaptar a eso… debo poder guardar y duplicar el proyecto».
//   · Botón de FORMATO fijo en la barra superior y en el visor (9:16, 16:9, 1:1, 4:5…): un clic cambia todo el proyecto; el
//     contenido se adapta (op set_canvas) y se deshace con Ctrl+Z. Resolución (720p–4K), tamaño a medida, «como el vídeo»,
//     cómo encajan los vídeos (rellenar / ajustar) y el fondo. Antes solo estaba en el inspector y solo sin nada seleccionado.
//   · Menú de PROYECTO en el nombre: renombrar, guardar ahora, guardar una copia (duplicar), guardar versión, versiones,
//     nuevo, abrir, papelera, exportar. Antes «duplicar» solo existía con el botón derecho en la lista de proyectos.
import Kit, { $, el, icon, esc, toast, undoToast, menu, dialog, form, prompt as promptDlg, popover, closePopovers, describeCombo, narrow } from '../studio-kit/kit.js?v=2550';
import * as M from './model.js';
const shapeIcon = (w, h) => (Math.abs(w - h) / Math.max(w, h) < 0.06 ? 'square' : w > h ? 'rectangle-horizontal' : 'rectangle-vertical');
const mediaIds = (p) => M.allClips(p, { comps: true }).filter(({ clip }) => (clip.type === 'video' || clip.type === 'image') && clip.assetId).map(({ clip }) => clip.id);
export const projectUi = {
  name: 'projectUi',
  install(app) {
    if (projectUi._app === app) return; projectUi._app = app;
    const S = () => app.p.settings;
    app.formatLabel = () => (app.p ? M.aspectLabel(S().width, S().height) : '');
    /** primer vídeo o imagen del montaje (para «como el vídeo») */
    const firstMedia = () => { if (!app.p) return null; const main = app.p.tracks.find((t) => t.main); const lists = [main, ...app.p.tracks.filter((t) => t !== main && t.kind !== 'audio')].filter(Boolean); for (const tr of lists) for (const c of tr.clips) { if ((c.type === 'video' || c.type === 'image') && c.assetId) { const meta = app.media.assets[c.assetId]; const sz = M.assetSize(meta); if (sz.w && sz.h) return { clip: c, meta, w: sz.w, h: sz.h }; } } return null; };
    app.firstMedia = firstMedia;
    /** cambia el formato de TODO el proyecto. target: '9:16' | {width,height}. El contenido se adapta; Ctrl+Z lo deshace. */
    app.setFormat = (target, { tier = null, quiet = false, extra = {} } = {}) => {
      if (!app.p) return false; const s = S(); const size = typeof target === 'string' ? M.canvasSize(target, tier || Math.min(s.width, s.height)) : (target && target.width && target.height ? { width: Math.round(target.width / 2) * 2, height: Math.round(target.height / 2) * 2 } : null);
      if (!size) { toast('Formato no válido', { kind: 'warn' }); return false; } if (size.width === s.width && size.height === s.height && !extra.fit && !extra.background) return false;
      const label = `${M.aspectLabel(size.width, size.height)} · ${size.width}×${size.height}`; const res = app.ops('Formato ' + label, [{ op: 'set_canvas', width: size.width, height: size.height, ...extra }]); if (!res[0] || !res[0].ok) return false;
      if (!quiet) undoToast('Formato ' + label, () => app.undo(), 6000); return true;
    };
    /** encaje de todos los vídeos e imágenes del proyecto */
    app.setFitAll = (fit, bg = null) => { const ids = mediaIds(app.p); const ops = []; if (ids.length) ops.push({ op: 'set_fit', clipIds: ids, fit }); if (bg) ops.push({ op: 'set_background', ...bg }); if (ops.length) app.ops(fit === 'cover' ? 'Rellenar el lienzo' : 'Ajustar al lienzo', ops); };
    /* ───────── panel de formato ───────── */
    projectUi.openFormat = (anchor = null) => {
      if (!app.p) return; closePopovers();
      const root = el('<div class="vs-format-pop" role="dialog" aria-label="Formato del vídeo"></div>'); let off = null; let pauseRepaint = false; /* mientras se arrastra el selector de color no se repinta el panel (se cerraría el selector nativo) */
      const compact = narrow(); let more = false;
      const paint = () => { const s = S(); const cur = M.aspectLabel(s.width, s.height); const tier = Math.min(s.width, s.height); const fm = firstMedia(); const ids = mediaIds(app.p); const fits = new Set(ids.map((id) => (app.clip(id) || {}).fit || 'cover')); const fitNow = fits.size === 1 ? [...fits][0] : null; const bgMode = s.backgroundMode || 'color';
        root.innerHTML = `<div class="hd"><b>Formato del vídeo</b><span class="muted">${s.width}×${s.height} · ${esc(cur)}</span></div>
          <div class="vs-aspects" role="group" aria-label="Proporción">${M.ASPECTS.map((a) => `<button type="button" data-a="${a.id}" class="${cur === a.id ? 'on' : ''}" title="${esc(a.name)} · ${esc(a.sub)}"><i style="aspect-ratio:${a.w}/${a.h}"></i><b>${a.id}</b><small>${esc(a.name)}</small></button>`).join('')}</div>
          ${fm && M.aspectLabel(fm.w, fm.h) !== cur ? `<button type="button" class="sk-btn ghost sm vs-format-orig" data-k="orig">${icon('film')} Como el vídeo: ${fm.w}×${fm.h} (${esc(M.aspectLabel(fm.w, fm.h))})</button>` : ''}
          <div class="lbl">Resolución</div><div class="sk-seg block" data-k="tier">${M.CANVAS_TIERS.map((t) => `<button type="button" data-v="${t.id}" class="${tier === t.id ? 'on' : ''}" title="${esc(t.name)}">${t.id === 1440 ? '2K' : t.id === 2160 ? '4K' : t.id + 'p'}</button>`).join('')}</div>
          ${ids.length ? `<div class="lbl">Los vídeos y las imágenes</div><div class="sk-seg block" data-k="fit"><button type="button" data-v="cover" class="${fitNow === 'cover' ? 'on' : ''}" title="Llenan el lienzo; se recorta lo que sobra">Rellenar</button><button type="button" data-v="contain" class="${fitNow === 'contain' ? 'on' : ''}" title="Se ven enteros; el hueco se rellena con el fondo">Ajustar</button></div>` : ''}
          ${compact && !more ? `<button type="button" class="sk-link vs-format-more" data-k="more">Más opciones (tamaño a medida, fondo, fotogramas por segundo)…</button>` : ''}<div class="vs-format-adv ${compact && !more ? 'hidden' : ''}">
          <div class="lbl">A medida</div><div class="vs-format-custom"><input class="sk-in" inputmode="numeric" data-k="w" value="${s.width}" aria-label="Ancho en píxeles"><span>×</span><input class="sk-in" inputmode="numeric" data-k="h" value="${s.height}" aria-label="Alto en píxeles"><button type="button" class="sk-btn sm" data-k="apply">Aplicar</button></div>
          ${ids.length ? `<div class="lbl">Fondo ${fitNow === 'contain' ? '' : '<span class="muted">(se ve cuando el vídeo no llena el lienzo)</span>'}</div><div class="vs-format-bg"><div class="sk-seg" data-k="bg"><button type="button" data-v="blur" class="${bgMode === 'blur' ? 'on' : ''}">Desenfocado</button><button type="button" data-v="color" class="${bgMode === 'color' ? 'on' : ''}">Color</button></div><input type="color" class="vs-colorin" data-k="bgcolor" title="Color de fondo" aria-label="Color de fondo" value="${esc(/^#[0-9a-f]{6}$/i.test(s.background || '') ? s.background : '#000000')}"></div>` : ''}
          <div class="lbl">Fotogramas por segundo</div><div class="sk-seg block" data-k="fps">${[24, 25, 30, 50, 60].map((f) => `<button type="button" data-v="${f}" class="${Math.round(s.fps) === f ? 'on' : ''}">${f}</button>`).join('')}</div></div>
          <div class="vs-hint">El formato se puede cambiar cuando quieras: los vídeos se vuelven a encajar y los textos conservan su sitio. <kbd>${esc(describeCombo('mod+z'))}</kbd> lo deshace.</div>`;
        for (const b of root.querySelectorAll('.vs-aspects button')) b.onclick = () => app.setFormat(b.dataset.a, { quiet: true });
        const moreB = $('[data-k=more]', root); if (moreB) moreB.onclick = () => { more = true; paint(); };
        const orig = $('[data-k=orig]', root); if (orig) orig.onclick = () => { const cap = Math.min(1, 3840 / Math.max(fm.w, fm.h)); app.setFormat({ width: fm.w * cap, height: fm.h * cap }, { quiet: true }); };
        for (const b of root.querySelectorAll('[data-k=tier] button')) b.onclick = () => app.setFormat(cur, { tier: +b.dataset.v, quiet: true });
        const wi = $('[data-k=w]', root), hi = $('[data-k=h]', root); const applyCustom = () => { const w = parseInt(wi.value, 10), h = parseInt(hi.value, 10); if (!(w >= 16 && h >= 16 && w <= 7680 && h <= 7680)) return toast('El tamaño debe estar entre 16 y 7680 píxeles', { kind: 'warn' }); app.setFormat({ width: w, height: h }, { quiet: true }); }; $('[data-k=apply]', root).onclick = applyCustom; for (const i of [wi, hi]) i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCustom(); } e.stopPropagation(); };
        for (const b of root.querySelectorAll('[data-k=fit] button')) b.onclick = () => app.setFitAll(b.dataset.v, b.dataset.v === 'contain' && bgMode !== 'image' ? { mode: bgMode === 'blur' ? 'blur' : bgMode } : null);
        for (const b of root.querySelectorAll('[data-k=bg] button')) b.onclick = () => app.ops('Fondo', [{ op: 'set_background', mode: b.dataset.v }]);
        const sw = $('[data-k=bgcolor]', root); if (sw) { sw.oninput = () => { pauseRepaint = true; app.ops('Fondo', [{ op: 'set_background', mode: 'color', color: sw.value }], { key: 'bg-color', silent: true }); pauseRepaint = false; }; sw.onchange = () => { app.history.breakCoalesce(); paint(); }; }
        for (const b of root.querySelectorAll('[data-k=fps] button')) b.onclick = () => app.ops('Fotogramas por segundo', [{ op: 'set_settings', patch: { fps: +b.dataset.v } }]);
      };
      paint(); off = app.on('change', () => { if (pauseRepaint) return; if (root.isConnected) paint(); else off && off(); }); const offDoc = app.on('doc', () => { if (root.isConnected) paint(); else offDoc(); });
      if (narrow() || !anchor) dialog({ title: '', body: root, sheet: narrow(), width: 380, buttons: [{ label: 'Hecho', value: null, primary: true }] }).then(() => { off && off(); });
      else { const pop = popover(anchor, root, { cls: 'vs-format-host', onClose: () => { off && off(); } }); /* el panel se aparta del lienzo para que se vea el cambio mientras eliges */ try { const vw = document.querySelector('#vsViewer').getBoundingClientRect(); const pr = pop.el.getBoundingClientRect(); const overlaps = pr.right > vw.left + 12 && pr.left < vw.right - 12 && pr.bottom > vw.top + 12; if (overlaps) { const leftRoom = vw.left - 12, rightRoom = window.innerWidth - vw.right - 12; if (leftRoom >= pr.width * 0.6 || rightRoom >= pr.width * 0.6) { const x = leftRoom >= rightRoom ? Math.max(8, vw.left - pr.width - 8) : Math.min(window.innerWidth - pr.width - 8, vw.right + 8); pop.el.style.left = x + 'px'; } } } catch {} }
    };
    /* ───────── proyecto ───────── */
    projectUi.rename = async () => { if (!app.p) return; const v = await promptDlg({ title: 'Nombre del proyecto', value: app.p.name, validate: (x) => (x.trim() ? null : 'Escribe un nombre') }); if (v != null && v.trim() && v.trim() !== app.p.name) app.ops('Renombrar', [{ op: 'rename', name: v.trim() }]); };
    /** Guardar una copia = duplicar el proyecto actual (con todo lo que hay ahora en pantalla) */
    projectUi.duplicateCurrent = async () => {
      if (!app.p) return null; const v = await form({ title: 'Guardar una copia', sub: 'Crea otro proyecto igual a este. El original no cambia.', fields: [{ key: 'name', label: 'Nombre de la copia', value: `${app.p.name} (copia)` }, { key: 'open', type: 'check', label: 'Abrir la copia ahora', value: true }], ok: 'Crear copia', validate: (o) => (String(o.name || '').trim() ? null : 'Escribe un nombre') }); if (!v) return null;
      const saved = await app.saveNow({ quiet: true }); if (!saved && (app.dirty || app.pendingOps.length)) { toast('No se pudo guardar antes de duplicar: revisa la conexión', { kind: 'bad', ms: 6000 }); return null; }
      const r = await app.api('project_duplicate', { id: app.p.id, name: v.name.trim() }); if (!r.ok) { toast(r.error || 'No se pudo duplicar', { kind: 'bad' }); return null; }
      if (v.open) { await app.loadProject(r.project.id); toast(`Estás en la copia «${r.project.name}»`, { kind: 'ok', ms: 3200, icon: 'copy-plus' }); } else toast(`Copia creada: «${r.project.name}»`, { kind: 'ok', ms: 6000, icon: 'copy-plus', action: { label: 'Abrir', run: () => app.loadProject(r.project.id) } });
      return r.project;
    };
    projectUi.saveVersion = async () => { if (!app.p) return; const name = await promptDlg({ title: 'Guardar versión', label: 'Nombre (para volver a este punto cuando quieras)', value: '', placeholder: 'p. ej. antes de cambiar la música' }); if (name == null) return; await app.saveNow({ quiet: true }); const r = await app.api('project_version_save', { id: app.p.id, name: name.trim() || (window.BytgonI18n && window.BytgonI18n.lang === 'en' ? 'Version ' : 'Versión ') + new Date().toLocaleString('es-ES') }); if (r.ok) toast('Versión guardada', { kind: 'ok', ms: 5000, action: { label: 'Ver versiones', run: () => app.modules.panels.versionsDialog() } }); else toast(r.error || 'No se pudo guardar la versión', { kind: 'bad' }); };
    projectUi.projectMenu = (anchor, e = null) => { if (!app.p) return app.openBrowser(); const s = S(); const items = [
      { label: 'Renombrar…', icon: 'pencil', run: () => projectUi.rename() },
      { label: 'Guardar ahora', icon: 'save', key: 'mod+s', run: () => app.saveNow() },
      { label: 'Guardar una copia…', icon: 'copy-plus', key: 'mod+shift+d', run: () => projectUi.duplicateCurrent() },
      { label: 'Guardar versión…', icon: 'bookmark', run: () => projectUi.saveVersion() },
      { label: 'Versiones e historial…', icon: 'history', run: () => app.modules.panels.versionsDialog() }, { sep: true },
      { label: `Formato: ${M.aspectLabel(s.width, s.height)} · ${s.width}×${s.height}…`, icon: shapeIcon(s.width, s.height), run: () => projectUi.openFormat(anchor) },
      { label: 'Exportar…', icon: 'download', key: 'mod+e', run: () => app.modules.exporter.open() }, { sep: true },
      { label: 'Nuevo proyecto…', icon: 'plus', key: 'mod+alt+n', run: () => app.modules.panels.newProjectDialog() },
      { label: 'Abrir otro proyecto…', icon: 'folder-open', key: 'mod+o', run: () => app.openBrowser() },
    ]; return e ? menu(items, { x: e.clientX, y: e.clientY }) : menu(items, { anchor }); };
    /** botón de formato (barra superior y visor): proporción actual; clic abre el panel */
    projectUi.formatButton = (cls = '') => { const b = el(`<button class="vs-format ${cls}" type="button" title="Formato del vídeo: proporción y resolución de todo el proyecto" aria-label="Formato del vídeo"></button>`); const refresh = () => { if (!app.p) { b.innerHTML = `${icon('rectangle-horizontal')}<span>Formato</span>`; return; } const s = S(); b.innerHTML = `${icon(shapeIcon(s.width, s.height))}<span>${esc(M.aspectLabel(s.width, s.height))}</span>`; b.title = `Formato del vídeo: ${s.width}×${s.height} · ${s.fps} fps. Clic para cambiarlo`; }; b.onclick = () => projectUi.openFormat(b); for (const ev of ['doc', 'change']) app.on(ev, refresh); refresh(); return b; };
    app.commands.add([
      { id: 'file.format', title: 'Formato del vídeo (proporción y resolución)…', icon: 'scaling', key: 'mod+shift+f', run: () => projectUi.openFormat(document.querySelector('.vs-top .vs-format')) },
      ...M.ASPECTS.slice(0, 4).map((a) => ({ id: 'file.format.' + a.id, title: `Formato ${a.id} · ${a.name} (${a.sub})`, icon: shapeIcon(a.w, a.h), run: () => app.setFormat(a.id) })),
      { id: 'file.duplicate', title: 'Guardar una copia del proyecto (duplicar)…', icon: 'copy-plus', key: 'mod+shift+d', run: () => projectUi.duplicateCurrent() },
      { id: 'file.saveVersion', title: 'Guardar versión…', icon: 'bookmark', run: () => projectUi.saveVersion() },
      { id: 'file.rename', title: 'Renombrar proyecto…', icon: 'pencil', run: () => projectUi.rename() },
      { id: 'view.fitFill', title: 'Todos los vídeos: rellenar el lienzo', run: () => app.setFitAll('cover') }, { id: 'view.fitContain', title: 'Todos los vídeos: ajustar al lienzo (enteros)', run: () => app.setFitAll('contain') },
    ]);
    void Kit;
  },
};

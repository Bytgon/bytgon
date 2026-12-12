// assets/image-studio/io.js — Bytgon Image Studio 2 · importar (imágenes, SVG editable con transformaciones, proyectos JSON,
// fuentes, arrastrar y soltar, URL) y exportar (PNG/JPG/WebP a escala, por selección/mesa/todas las mesas, SVG vectorial real,
// PDF vectorial con jsPDF + svg2pdf, texto como trazados, copiar al portapapeles, guardar en la galería).
import * as fabric from '../vendor/fabric-7.4.0.min.mjs';
import Kit, { $, $$, el, icon, esc, toast, dialog, pickFiles, fileDrop, download, readFileAs, dataURLtoBlob, fmtBytes, busy } from '../studio-kit/kit.js?v=2550';
import * as M from './model.js?v=255';

const IMG_RE = /\.(png|jpe?g|webp|gif|avif|bmp)$/i, SVG_RE = /\.svg$/i, JSON_RE = /\.(json|ims)$/i, FONT_RE = /\.(ttf|otf|woff2?)$/i;
export const ioModule = {
  name: 'io',
  install(app) {
    const stage = $('#imsStage'); fileDrop(stage, (files, e) => { const pt = e ? app.engine.toScene({ x: e.offsetX, y: e.offsetY }) : null; ioModule.importFiles(app, files, { at: pt }); }, { label: 'Suelta imágenes, SVG, fuentes o proyectos' });
    app.commands.add([
      { id: 'export.png', title: 'Exportar PNG rápido (mesa actual @2x)', icon: 'image-down', group: 'Exportar', run: async () => { const ab = app.artboard(); if (!ab) return; const r = await app.engine.exportRaster(M.bounds(ab), { format: 'png', scale: 2, background: ab.fills.length ? null : null }); download(r.blob, safeName(app.doc.name) + '@2x.png'); } },
      { id: 'export.svg', title: 'Exportar SVG de la mesa', icon: 'code-xml', group: 'Exportar', run: () => { const ab = app.artboard(); download(new Blob([M.toSVG(app.doc, { frameId: ab ? ab.id : null, pretty: true })], { type: 'image/svg+xml' }), safeName(app.doc.name) + '.svg'); } },
      { id: 'export.json', title: 'Descargar proyecto (JSON)', icon: 'file-down', group: 'Exportar', run: () => download(new Blob([JSON.stringify(app.doc, null, 1)], { type: 'application/json' }), safeName(app.doc.name) + '.ims.json') },
      { id: 'image.toRaster', title: 'Rasterizar selección (a píxeles)', icon: 'image', group: 'Imagen', when: () => app.sel.size > 0, run: () => app.tools.raster.rasterize([...app.sel]) },
      { id: 'text.toPath', title: 'Convertir texto en trazados', icon: 'type-outline', key: 'mod+shift+o', group: 'Texto', when: () => app.layers().some((L) => L.type === 'text'), run: () => ioModule.textToPaths(app) },
    ]);
    return ioModule;
  },
  async importFiles(app, files, { at = null } = {}) {
    if (!files) files = await pickFiles({ accept: 'image/*,.svg,.json,.ims,.ttf,.otf,.woff,.woff2', multiple: true }); if (!files || !files.length) return;
    const ids = []; let i = 0; const B = files.length > 2 ? busy(`Importando ${files.length} archivos…`) : null;
    try {
      for (const f of files) { i++; B && B.set((i / files.length) * 100, `Importando ${f.name}`); try {
        if (SVG_RE.test(f.name) || f.type === 'image/svg+xml') { const txt = await readFileAs(f, 'text'); const r = await ioModule.importSVGText(app, txt, { at, name: f.name.replace(SVG_RE, '') }); if (r) ids.push(...r); }
        else if (IMG_RE.test(f.name) || /^image\//.test(f.type)) { const id = await ioModule.importImageFile(app, f, { at, offset: ids.length * 24 }); if (id) ids.push(id); }
        else if (JSON_RE.test(f.name) || f.type === 'application/json') { const txt = await readFileAs(f, 'text'); const j = JSON.parse(txt); if (j && (j.v === 2 || M.isLegacy(j)) && j.layers || j.objects) { const choice = await dialog({ title: 'Proyecto de Image Studio', body: `<div class="bigtext">«${esc(j.name || f.name)}» es un proyecto completo. ¿Abrirlo como proyecto nuevo o insertar sus capas aquí?</div>`, buttons: [{ label: 'Cancelar', value: null }, { label: 'Insertar capas', value: 'insert' }, { label: 'Abrir como nuevo', value: 'open', primary: true }] }); if (choice === 'open') { const d = M.migrate(j); d.id = undefined; const r = await app.api('project_create', { name: (d.name || 'Importado') + ' (importado)', width: M.artboards(d)[0].w, height: M.artboards(d)[0].h }); if (r.ok) { const nd = { ...d, id: r.project.id, rev: r.project.rev }; await app.setDoc(nd, { rev: r.project.rev }); app.markDirty(); } } else if (choice === 'insert') { const d = M.migrate(j); const layers = M.artboards(d).flatMap((ab) => ab.children); if (layers.length) app.modules.clipboard && app.clipboard && (() => { app.txn('Insertar capas importadas', (doc) => { const parent = app.artboard(); for (const L of layers) { (function reid(X) { X.id = M.newId(); if (X.children) X.children.forEach(reid); })(L); if (parent) M.translateLayer(L, parent.x - M.artboards(d)[0].x, parent.y - M.artboards(d)[0].y); M.insertLayer(doc, L, { parentId: parent ? parent.id : null }); ids.push(L.id); } }); })(); } } else toast(f.name + ': JSON no reconocido', { kind: 'warn' }); }
        else if (FONT_RE.test(f.name)) { const r = await app.fonts.upload(f); toast(`Fuente «${r.family}» añadida`, { kind: 'ok' }); app.emit('fonts'); }
        else toast(f.name + ': tipo no admitido', { kind: 'warn' });
      } catch (e) { toast(`${f.name}: ${e.message}`, { kind: 'bad' }); } }
    } finally { B && B.done(); }
    if (ids.length) app.select(ids); return ids;
  },
  async importImageFile(app, file, { at = null, offset = 0 } = {}) {
    const r = await app.upload(file, { kind: 'image', name: file.name }); if (!r.ok) throw new Error(r.error || 'no se pudo subir'); return ioModule.placeImage(app, { src: r.path, nw: r.w, nh: r.h, name: file.name.replace(/\.[a-z0-9]+$/i, '') }, { at, offset });
  },
  placeImage(app, { src, nw, nh, name }, { at = null, offset = 0, parent = null } = {}) {
    const ab = parent ? app.layer(parent) : (at ? (M.artboards(app.doc).find((a) => at.x >= a.x && at.x <= a.x + a.w && at.y >= a.y && at.y <= a.y + a.h) || app.artboard()) : app.artboard());
    const maxW = ab ? ab.w * 0.8 : 1024, maxH = ab ? ab.h * 0.8 : 1024; const s = Math.min(1, maxW / (nw || 1024), maxH / (nh || 1024)); const w = (nw || 1024) * s, h = (nh || 1024) * s;
    const x = at ? at.x - w / 2 + offset : (ab ? ab.x + (ab.w - w) / 2 + offset : offset), y = at ? at.y - h / 2 + offset : (ab ? ab.y + (ab.h - h) / 2 + offset : offset);
    const res = app.ops('Importar imagen', [{ op: 'add_image', src, nw, nh, x, y, w, h, relative: false, parent: ab ? ab.id : null, name: name || 'Imagen' }]); return res && res[0] && res[0].id;
  },
  async importURL(app, url, opts = {}) { try { const r = await app.api('import_url', { url }); if (!r.ok) throw new Error(r.error || 'no se pudo importar'); return ioModule.placeImage(app, { src: r.path, nw: r.w, nh: r.h, name: url.split('/').pop().split('?')[0] }, opts); } catch (e) { toast('No se pudo importar la URL: ' + e.message, { kind: 'bad' }); return null; } },
  sanitizeSVG(text) { let s = String(text).replace(/<!DOCTYPE[^>]*>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '').replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '').replace(/(xlink:)?href\s*=\s*("|')(?!data:|#)[^"']*("|')/gi, 'href="#"').replace(/<\?xml-stylesheet[^>]*>/gi, ''); return s; },
  async importSVGText(app, text, { at = null, name = 'SVG' } = {}) {
    const clean = ioModule.sanitizeSVG(text); let parsed; try { parsed = await fabric.loadSVGFromString(clean); } catch (e) { throw new Error('SVG no válido: ' + e.message); }
    const objs = (parsed.objects || []).filter(Boolean); if (!objs.length) { toast('El SVG no tiene formas', { kind: 'warn' }); return []; }
    const layers = []; const vbw = parsed.options && parsed.options.width || 0, vbh = parsed.options && parsed.options.height || 0;
    for (const o of objs) { const L = fabricToLayer(o); if (L) layers.push(L); }
    if (!layers.length) return [];
    const b = M.unionBounds(layers.map(M.bounds)); const ab = app.artboard(); const sc = ab ? Math.min(1, (ab.w * 0.8) / (b.w || 1), (ab.h * 0.8) / (b.h || 1)) : 1; const origin = at ? { x: at.x - (b.w * sc) / 2, y: at.y - (b.h * sc) / 2 } : (ab ? { x: ab.x + (ab.w - b.w * sc) / 2, y: ab.y + (ab.h - b.h * sc) / 2 } : { x: 0, y: 0 });
    for (const L of layers) { M.scaleLayer(L, sc, sc, { x: b.x, y: b.y }); M.translateLayer(L, origin.x - b.x, origin.y - b.y); }
    const ids = []; app.txn('Importar SVG', (doc) => { const G = M.baseLayer('group', { name, children: layers }); const gb = M.unionBounds(layers.map(M.bounds)); Object.assign(G, { x: gb.x, y: gb.y, w: gb.w, h: gb.h }); M.insertLayer(doc, layers.length === 1 ? layers[0] : G, { parentId: ab ? ab.id : null }); ids.push(layers.length === 1 ? layers[0].id : G.id); }); void vbw; void vbh;
    return ids;
  },
  async textToPaths(app) { const Ls = app.layers().filter((L) => L.type === 'text'); if (!Ls.length) return; const B = busy('Convirtiendo texto en trazados…'); try { const out = []; for (const L of Ls) { const d = await app.fonts.textToPathD(L); if (!d) { toast(`Sin TTF para «${L.props.font.family}»: no se puede convertir`, { kind: 'warn' }); continue; } out.push({ L, d }); } if (!out.length) return; const ids = []; app.txn('Texto a trazados', (doc) => { for (const { L, d } of out) { const e = M.findEntry(doc, L.id); if (!e) continue; const P = M.baseLayer('path', { id: L.id, name: L.name, fills: M.clone(L.fills), strokes: M.clone(L.strokes), effects: M.clone(L.effects), opacity: L.opacity, blend: L.blend, props: { d, closed: true, fromText: L.props.text } }); const b = M.pathBounds(d); Object.assign(P, { x: b.x, y: b.y, w: b.w, h: b.h }); e.siblings.splice(e.index, 1, P); ids.push(P.id); } }); app.select(ids); toast(`${ids.length} texto${ids.length === 1 ? '' : 's'} convertido${ids.length === 1 ? '' : 's'}`, { kind: 'ok' }); } finally { B.done(); } },
  /* ── exportación ── */
  async exportDialog(app) {
    const abs = M.artboards(app.doc); const hasSel = app.sel.size > 0; const prefs = Kit.store.get('ims_export', { format: 'png', scale: 2, quality: 0.92, scope: hasSel ? 'selection' : 'artboard', transparent: false, textAsPath: true });
    const body = el(`<div class="col" style="gap:12px">
      <div class="f"><label>Qué exportar</label><div class="sk-seg block" id="exScope"><button data-v="artboard">Mesa actual</button><button data-v="selection" ${hasSel ? '' : 'disabled'}>Selección</button><button data-v="all" ${abs.length > 1 ? '' : 'disabled'}>Todas las mesas (${abs.length})</button></div></div>
      <div class="f"><label>Formato</label><div class="sk-seg block" id="exFmt"><button data-v="png">PNG</button><button data-v="jpg">JPG</button><button data-v="webp">WebP</button><button data-v="svg">SVG</button><button data-v="pdf">PDF</button></div></div>
      <div class="sk-grid2" id="exRaster"><div class="f"><label>Escala</label><div class="sk-seg block" id="exScale"><button data-v="0.5">0.5x</button><button data-v="1">1x</button><button data-v="2">2x</button><button data-v="3">3x</button><button data-v="4">4x</button></div></div><div class="f"><label>Ancho en px (opcional)</label><input class="sk-in" id="exW" type="number" min="16" max="16000" placeholder="auto"></div></div>
      <div class="sk-grid2" id="exQ"><div class="f"><label>Calidad</label><div class="row"><input class="sk-range" id="exQuality" type="range" min="0.3" max="1" step="0.01" value="${prefs.quality}"><span class="num small" id="exQv">${Math.round(prefs.quality * 100)}</span></div></div><div class="f"><label>&nbsp;</label><label class="sk-check"><input type="checkbox" id="exTrans" ${prefs.transparent ? 'checked' : ''}> Fondo transparente</label></div></div>
      <div class="f" id="exVec" style="display:none"><label class="sk-check"><input type="checkbox" id="exTextPath" ${prefs.textAsPath ? 'checked' : ''}> Texto como trazados (se ve igual en cualquier sitio)</label><div class="sk-hint">SVG: vectorial real con degradados, máscaras y sombras. PDF: vectorial, una página por mesa.</div></div>
      <div class="sk-hint" id="exInfo"></div></div>`);
    const st = { ...prefs }; const seg = (id, key, parse = (v) => v) => { const box = $('#' + id, body); $$('button', box).forEach((b) => { b.classList.toggle('on', String(parse(b.dataset.v)) === String(st[key])); b.onclick = () => { if (b.disabled) return; st[key] = parse(b.dataset.v); $$('button', box).forEach((x) => x.classList.toggle('on', x === b)); refresh(); }; }); };
    const refresh = () => { const vec = st.format === 'svg' || st.format === 'pdf'; $('#exRaster', body).style.display = vec ? 'none' : ''; $('#exQ', body).style.display = vec || st.format === 'png' ? (st.format === 'png' ? '' : 'none') : ''; $('#exQuality', body).parentElement.parentElement.style.visibility = st.format === 'png' ? 'hidden' : 'visible'; $('#exVec', body).style.display = vec ? '' : 'none'; const b = st.scope === 'selection' ? app.selectionBounds() : (app.artboard() ? M.bounds(app.artboard()) : null); const w = $('#exW', body).value ? Number($('#exW', body).value) : null; const sc = w && b ? w / b.w : st.scale; $('#exInfo', body).textContent = b && !vec ? `Salida: ${Math.round(b.w * sc)} × ${Math.round(b.h * sc)} px${st.scope === 'all' ? ' por mesa' : ''}` : (b ? `Caja: ${Math.round(b.w)} × ${Math.round(b.h)} px` : ''); };
    if (!hasSel && st.scope === 'selection') st.scope = 'artboard'; seg('exScope', 'scope'); seg('exFmt', 'format'); seg('exScale', 'scale', Number); $('#exQuality', body).oninput = (e) => { st.quality = Number(e.target.value); $('#exQv', body).textContent = Math.round(st.quality * 100); }; $('#exW', body).oninput = refresh; refresh();
    const v = await dialog({ title: 'Exportar', sub: 'Descarga, copia o guarda en la galería', body, width: 560, buttons: [{ label: 'Cancelar', value: null }, { label: 'Guardar en galería', value: 'gallery', icon: 'images' }, { label: 'Copiar', value: 'copy', icon: 'copy' }, { label: 'Descargar', value: 'download', primary: true, icon: 'download' }] });
    if (!v) return; st.transparent = $('#exTrans', body).checked; st.textAsPath = $('#exTextPath', body).checked; const widthPx = $('#exW', body).value ? Number($('#exW', body).value) : null; Kit.store.set('ims_export', st);
    await ioModule.runExport(app, { ...st, widthPx, action: v });
  },
  async runExport(app, { scope, format, scale, quality, transparent, textAsPath, widthPx, action }) {
    const abs = M.artboards(app.doc); const targets = scope === 'all' ? abs.map((ab) => ({ name: ab.name, bounds: M.bounds(ab), frameId: ab.id, bg: ab.fills[0] })) : scope === 'selection' ? [{ name: 'seleccion', bounds: app.selectionBounds(), ids: [...app.sel], bg: null }] : [{ name: app.artboard() ? app.artboard().name : 'mesa', bounds: app.artboard() ? M.bounds(app.artboard()) : null, frameId: app.artboard() ? app.artboard().id : null, bg: app.artboard() ? app.artboard().fills[0] : null }];
    if (!targets.length || !targets[0].bounds) { toast('Nada que exportar', { kind: 'warn' }); return; }
    const B = busy('Exportando…'); const outputs = [];
    try {
      for (const t of targets) {
        const base = safeName(app.doc.name) + (targets.length > 1 || scope === 'selection' ? '-' + safeName(t.name) : '');
        if (format === 'svg' || format === 'pdf') {
          let doc = app.doc; if (textAsPath) { doc = M.clone(app.doc); for (const L of M.allLayers(doc)) if (L.type === 'text' && !L.hidden) { const d = await app.fonts.textToPathD(L).catch(() => null); if (d) { const P = M.baseLayer('path', { id: L.id, name: L.name, fills: L.fills, strokes: L.strokes, effects: L.effects, opacity: L.opacity, blend: L.blend, props: { d, closed: true } }); const b = M.pathBounds(d); Object.assign(P, { x: b.x, y: b.y, w: b.w, h: b.h }); const e = M.findEntry(doc, L.id); e.siblings.splice(e.index, 1, P); } } }
          const svg = M.toSVG(doc, { frameId: t.frameId || null, layerIds: t.ids || null, pretty: true, assetHref: (src) => absUrl(app.engine.assetUrl(src)) });
          if (format === 'svg') outputs.push({ name: base + '.svg', blob: new Blob([svg], { type: 'image/svg+xml' }), mime: 'image/svg+xml' });
          else { const pdf = await ioModule.svgToPdf([{ svg, w: t.bounds.w, h: t.bounds.h }]); outputs.push({ name: base + '.pdf', blob: pdf, mime: 'application/pdf' }); }
        } else {
          const sc = widthPx ? widthPx / t.bounds.w : scale; const bg = transparent ? null : (t.bg && t.bg.type === 'solid' ? null : (format === 'jpg' ? '#ffffff' : null));
          const r = await app.engine.exportRaster(t.bounds, { format, quality, scale: sc, background: bg, onlyIds: t.ids || null, hide: transparent && t.frameId ? [t.frameId] : [] });
          outputs.push({ name: `${base}${sc !== 1 ? '@' + (Math.round(sc * 100) / 100) + 'x' : ''}.${format}`, blob: r.blob, mime: r.blob.type });
        }
      }
      if (scope === 'all' && format === 'pdf' && outputs.length > 1) { /* un solo PDF con una página por mesa */ const pages = []; for (const t of targets) { const svg = M.toSVG(app.doc, { frameId: t.frameId, pretty: false, assetHref: (src) => absUrl(app.engine.assetUrl(src)) }); pages.push({ svg, w: t.bounds.w, h: t.bounds.h }); } const pdf = await ioModule.svgToPdf(pages); outputs.splice(0, outputs.length, { name: safeName(app.doc.name) + '.pdf', blob: pdf, mime: 'application/pdf' }); }
      if (action === 'download') { for (const o of outputs) { download(o.blob, o.name); await Kit.sleep(250); } toast(`${outputs.length} archivo${outputs.length === 1 ? '' : 's'} descargado${outputs.length === 1 ? '' : 's'}`, { kind: 'ok' }); }
      else if (action === 'copy') { const o = outputs[0]; try { if (o.mime === 'image/png') await navigator.clipboard.write([new ClipboardItem({ 'image/png': o.blob })]); else await Kit.copyText(await o.blob.text()); toast('Copiado al portapapeles', { kind: 'ok' }); } catch { download(o.blob, o.name); } }
      else if (action === 'gallery') { for (const o of outputs) { if (!/^image\//.test(o.mime)) { download(o.blob, o.name); continue; } const dataUrl = await blobToDataURL(o.blob); const r = await app.api('gallery_save', { data_url: dataUrl, name: o.name.replace(/\.[a-z0-9]+$/i, '') }); if (!r.ok) throw new Error(r.error || 'no se pudo guardar'); } toast('Guardado en la galería', { kind: 'ok' }); app.emit('gallery'); }
    } catch (e) { toast('Exportar: ' + e.message, { kind: 'bad' }); } finally { B.done(); }
  },
  async svgToPdf(pages) {
    const { jsPDF } = await import('../vendor/jspdf-4.2.1.es.min.js'); const svg2pdf = await import('../vendor/svg2pdf-2.9.0.es.min.js'); void svg2pdf;
    const first = pages[0]; const pdf = new jsPDF({ orientation: first.w >= first.h ? 'landscape' : 'portrait', unit: 'px', format: [first.w, first.h], hotfixes: ['px_scaling'] });
    for (let i = 0; i < pages.length; i++) { const p = pages[i]; if (i > 0) pdf.addPage([p.w, p.h], p.w >= p.h ? 'landscape' : 'portrait'); const div = document.createElement('div'); div.innerHTML = p.svg; const svgEl = div.firstElementChild; await pdf.svg(svgEl, { x: 0, y: 0, width: p.w, height: p.h }); }
    return pdf.output('blob');
  },
};
/* ─── Fabric (SVG importado) → capa del modelo, aplicando la transformación al trazado ─── */
export function fabricToLayer(o) {
  const t = o.type; const fillOf = (v) => (!v || v === 'transparent' || v === 'none') ? [] : (typeof v === 'string' ? [M.solid(v, o.opacity ?? 1)] : v.colorStops ? [gradToFill(v, o)] : []);
  const strokesOf = () => (o.stroke && o.strokeWidth) ? [M.stroke(typeof o.stroke === 'string' ? o.stroke : '#000', o.strokeWidth * Math.max(Math.abs(o.scaleX || 1), Math.abs(o.scaleY || 1)), { cap: o.strokeLineCap || 'butt', join: o.strokeLineJoin || 'miter', dash: o.strokeDashArray || [] })] : [];
  const m = o.calcTransformMatrix();
  if (t === 'path' || t === 'Path' || t === 'polygon' || t === 'polyline' || t === 'rect' || t === 'circle' || t === 'ellipse' || t === 'line' || t === 'triangle' || t === 'Rect' || t === 'Circle' || t === 'Ellipse' || t === 'Line' || t === 'Polygon' || t === 'Polyline' || t === 'Triangle') {
    let cmds; if (o.path) cmds = o.path; else { const pd = shapeLocalPath(o); if (!pd) return null; cmds = fabric.util.parsePath(pd); }
    const off = o.pathOffset || new fabric.Point(0, 0); const transformed = fabric.util.transformPath(cmds, m, off); const d = fabric.util.joinPath(transformed, 3); if (!d) return null; const b = M.pathBounds(d);
    const L = M.baseLayer('path', { name: o.id || (t === 'rect' ? 'Rectángulo' : t === 'circle' || t === 'ellipse' ? 'Elipse' : 'Trazado'), x: b.x, y: b.y, w: b.w, h: b.h, fills: fillOf(o.fill), strokes: strokesOf(), opacity: o.opacity ?? 1, props: { d, closed: /z\s*$/i.test(d) } }); if (o.fillRule === 'evenodd') L.props.fillRule = 'evenodd'; return L;
  }
  if (t === 'text' || t === 'i-text' || t === 'textbox' || t === 'Text' || t === 'IText' || t === 'Textbox') { const c = o.getCenterPoint(); const w = o.width * Math.abs(o.scaleX), h = o.height * Math.abs(o.scaleY); return M.baseLayer('text', { name: String(o.text || 'Texto').slice(0, 32), x: c.x - w / 2, y: c.y - h / 2, w, h, rotation: M.normDeg(o.angle || 0), fills: fillOf(o.fill).length ? fillOf(o.fill) : [M.solid('#000')], strokes: strokesOf(), opacity: o.opacity ?? 1, props: { text: String(o.text || ''), runs: [], font: { ...M.defaultTextStyle(), family: o.fontFamily || 'Inter', size: (o.fontSize || 16) * Math.abs(o.scaleX || 1), weight: o.fontWeight === 'bold' || Number(o.fontWeight) >= 600 ? 700 : 400, italic: o.fontStyle === 'italic', lineHeight: o.lineHeight || 1.16, letterSpacing: (o.charSpacing || 0) / 1000 * (o.fontSize || 16) }, align: o.textAlign || 'left', vAlign: 'top', autoSize: 'auto-width' } }); }
  if (t === 'image' || t === 'Image') { const src = o.getSrc ? o.getSrc() : (o._element && o._element.src); if (!src || !/^data:/.test(src)) return null; const c = o.getCenterPoint(); const w = o.width * Math.abs(o.scaleX), h = o.height * Math.abs(o.scaleY); return M.baseLayer('image', { name: 'Imagen', x: c.x - w / 2, y: c.y - h / 2, w, h, rotation: M.normDeg(o.angle || 0), opacity: o.opacity ?? 1, props: { src, nw: o.width, nh: o.height, adjust: {} } }); }
  if ((t === 'group' || t === 'Group') && o._objects) { const kids = o._objects.map((k) => fabricToLayer(k)).filter(Boolean); if (!kids.length) return null; if (kids.length === 1) return kids[0]; const G = M.baseLayer('group', { name: o.id || 'Grupo', children: kids }); const b = M.unionBounds(kids.map(M.bounds)); Object.assign(G, { x: b.x, y: b.y, w: b.w, h: b.h }); return G; }
  return null;
}
function shapeLocalPath(o) { const w = o.width, h = o.height; const T = String(o.type).toLowerCase(); if (T === 'rect') { const rx = Math.min(o.rx || 0, w / 2), ry = Math.min(o.ry || 0, h / 2); const x = -w / 2, y = -h / 2; if (!rx && !ry) return `M${x} ${y}h${w}v${h}h${-w}Z`; return `M${x + rx} ${y}h${w - 2 * rx}a${rx} ${ry} 0 0 1 ${rx} ${ry}v${h - 2 * ry}a${rx} ${ry} 0 0 1 ${-rx} ${ry}h${-(w - 2 * rx)}a${rx} ${ry} 0 0 1 ${-rx} ${-ry}v${-(h - 2 * ry)}a${rx} ${ry} 0 0 1 ${rx} ${-ry}Z`; } if (T === 'circle' || T === 'ellipse') { const rx = T === 'circle' ? o.radius : o.rx, ry = T === 'circle' ? o.radius : o.ry; return `M${rx} 0A${rx} ${ry} 0 1 0 ${-rx} 0A${rx} ${ry} 0 1 0 ${rx} 0Z`; } if (T === 'line') { return `M${o.x1 - (o.x1 + o.x2) / 2} ${o.y1 - (o.y1 + o.y2) / 2}L${o.x2 - (o.x1 + o.x2) / 2} ${o.y2 - (o.y1 + o.y2) / 2}`; } if (T === 'triangle') return `M${-w / 2} ${h / 2}L0 ${-h / 2}L${w / 2} ${h / 2}Z`; if ((T === 'polygon' || T === 'polyline') && o.points) { const off = o.pathOffset || { x: 0, y: 0 }; const pts = o.points.map((p) => `${p.x - off.x} ${p.y - off.y}`); return 'M' + pts.join('L') + (T === 'polygon' ? 'Z' : ''); } return null; }
function gradToFill(g, o) { const stops = (g.colorStops || []).map((s) => ({ offset: s.offset, color: s.color })); const c = g.coords || {}; const w = o.width || 1, h = o.height || 1; const unit = g.gradientUnits === 'percentage'; const nx = (v, dim) => unit ? v : (v + dim / 2) / dim; if (g.type === 'radial') return { type: 'radial', stops, from: { x: nx(c.x1 || 0, w), y: nx(c.y1 || 0, h) }, to: { x: nx((c.x1 || 0) + (c.r2 || w / 2), w), y: nx(c.y1 || 0, h) }, opacity: 1, on: true }; return { type: 'linear', stops, from: { x: nx(c.x1 || 0, w), y: nx(c.y1 || 0, h) }, to: { x: nx(c.x2 ?? w, w), y: nx(c.y2 ?? 0, h) }, opacity: 1, on: true }; }
export const safeName = (s) => String(s || 'diseno').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'diseno';
const absUrl = (u) => (u && u.startsWith('/') ? location.origin + u : u);
export const blobToDataURL = (blob) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
export function svgToDataUrl(svg) { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); }

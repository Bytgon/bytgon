// lib/ge-print.js — Bytgon Gestoría · v201 · HTML → PDF con Chromium sin cabeza por CDP (reutiliza lib/video-headless.js, sin
// dependencias): facturas, informes y documentos con tipografía y maquetación completas (Unicode, CSS @page). Si no hay Chromium,
// isAvailable() devuelve false y los llamantes usan lib/ge-pdf.js. También captura PNG de una página (vistas previas).
import { Headless, findChrome, sharedHeadless } from './video-headless.js';
export function isAvailable() { try { return !!findChrome(); } catch { return false; } }
const PAPER = { A4: [8.27, 11.69], Letter: [8.5, 11], A5: [5.83, 8.27] };
let queue = Promise.resolve();
/** serializa las impresiones (una pestaña a la vez) para no saturar el VPS de 2 CPU */
function serial(fn) { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; }
export async function htmlToPdf(html, { format = 'A4', landscape = false, margin = { top: '12mm', right: '12mm', bottom: '14mm', left: '12mm' }, printBackground = true, scale = 1, headerTemplate = '', footerTemplate = '', displayHeaderFooter = false, timeoutMs = 45000, preferCSSPageSize = true } = {}) {
  return serial(async () => {
    const h = await sharedHeadless(); const page = await h.newPage({ width: 1200, height: 1600 });
    try {
      await h.send('Page.navigate', { url: 'about:blank' }, page.sessionId); const { frameTree } = await h.send('Page.getFrameTree', {}, page.sessionId);
      await h.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: String(html) }, page.sessionId);
      await page.evaluate(`(async () => { try { await document.fonts.ready; } catch {} await new Promise((r) => setTimeout(r, 60)); const imgs = [...document.images]; await Promise.all(imgs.map((i) => i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))); return true; })()`);
      const mm = (v) => (typeof v === 'number' ? v / 25.4 : /mm$/.test(v) ? parseFloat(v) / 25.4 : /cm$/.test(v) ? parseFloat(v) / 2.54 : /in$/.test(v) ? parseFloat(v) : parseFloat(v) / 96);
      const [pw, ph] = PAPER[format] || PAPER.A4;
      const r = await h.send('Page.printToPDF', { printBackground, landscape, paperWidth: landscape ? ph : pw, paperHeight: landscape ? pw : ph, marginTop: mm(margin.top), marginRight: mm(margin.right), marginBottom: mm(margin.bottom), marginLeft: mm(margin.left), scale, displayHeaderFooter, headerTemplate: headerTemplate || '<span></span>', footerTemplate: footerTemplate || '<span></span>', preferCSSPageSize, transferMode: 'ReturnAsBase64' }, page.sessionId, timeoutMs);
      return Buffer.from(r.data, 'base64');
    } finally { try { await page.close(); } catch {} }
  });
}
export async function htmlToPng(html, { width = 800, height = 1130, deviceScaleFactor = 1.5, fullPage = false, timeoutMs = 30000 } = {}) {
  return serial(async () => { const h = await sharedHeadless(); const page = await h.newPage({ width, height, deviceScaleFactor }); try { await h.send('Page.navigate', { url: 'about:blank' }, page.sessionId); const { frameTree } = await h.send('Page.getFrameTree', {}, page.sessionId); await h.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: String(html) }, page.sessionId); await page.evaluate(`(async () => { try { await document.fonts.ready; } catch {} await new Promise((r) => setTimeout(r, 60)); return true; })()`); if (fullPage) { const hh = await page.evaluate('document.documentElement.scrollHeight'); await page.setViewport(width, Math.min(hh, 8000), deviceScaleFactor); } return await page.screenshot({ format: 'png' }); } finally { try { await page.close(); } catch {} } });
}
export default { isAvailable, htmlToPdf, htmlToPng };

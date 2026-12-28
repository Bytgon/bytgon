/* extension/bytgon-companion/permiso.js — DAR PERMISO AL MICRÓFONO, una vez (extensión 2.5 · v286)
 * Una pestaña de la propia extensión: aquí el navegador pregunta en nombre de la EXTENSIÓN (no de la página que estés visitando).
 * Al conceder, suelta el micrófono al momento, se lo dice al fondo y se cierra sola. No graba nada. */
import E from './enlace.js';

export async function arranca({ W, chrome }) {
  const D = W.document, $ = (id) => D.getElementById(id);
  let idioma = ''; try { idioma = (await chrome.storage.local.get('idioma')).idioma || ''; } catch { /* el del navegador */ }
  idioma = E.idiomaDe(idioma, (W.navigator && W.navigator.language) || '');
  const t = E.T(idioma).voz;
  try { D.documentElement.setAttribute('lang', idioma); } catch { /* */ }
  D.title = t.pTitulo; $('titulo').textContent = t.pTitulo; $('linea1').textContent = t.pTexto1; $('linea2').textContent = t.pTexto2; $('permitir').textContent = t.pBoton;
  const di = (ok) => { try { chrome.runtime.sendMessage({ type: 'voz-permiso', ok: !!ok }, () => { void chrome.runtime.lastError; }); } catch { /* el fondo se entera al volver a intentarlo */ } };
  const estado = (texto, mal) => { $('estado').textContent = texto; $('estado').className = mal ? 'mal' : ''; };
  function hecho() { estado(t.pListo, false); $('permitir').hidden = true; di(true); W.setTimeout(() => { try { W.close(); } catch { /* se queda dicho */ } }, 900); }
  async function pedir() {
    const md = W.navigator && W.navigator.mediaDevices;
    if (!md || !md.getUserMedia) { estado(t.pSin, true); return di(false); }
    try { const s = await md.getUserMedia({ audio: true }); for (const tr of s.getTracks()) tr.stop(); hecho(); }
    catch (e) { estado(/NotFound|DevicesNotFound|Overconstrained/.test(String((e && e.name) || '')) ? t.pSin : t.pNo, true); di(false); }
  }
  $('permitir').addEventListener('click', pedir);
  /* si ya estaba concedido (se abrió de más), no hay nada que pulsar */
  try { const p = await W.navigator.permissions.query({ name: 'microphone' }); if (p && p.state === 'granted') return hecho(); } catch { /* este navegador no lo dice: se pregunta al pulsar */ }
  try { $('permitir').focus(); } catch { /* */ }
}
if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) arranca({ W: window, chrome });

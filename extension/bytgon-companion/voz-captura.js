/* extension/bytgon-companion/voz-captura.js — EL MICRÓFONO DEL COMPANION (extensión 2.5 · v286)
 * ============================================================================================================
 * Corre en un documento fuera de pantalla de la extensión (voz-captura.html): es el único sitio donde se abre el micrófono. Parte lo
 * que oye en frases con el detector de la llamada de la casa (voz-nucleo.js) y entrega cada frase al fondo como WAV de 16 kHz.
 * No decide nada, no guarda nada y no habla con ninguna red: solo con el fondo de la extensión.
 *   fondo → aquí   { para: 'voz-captura', cmd: 'abrir' | 'cerrar' | 'hablando' | 'silenciar' | 'interrumpir', si }
 *   aquí → fondo   { type: 'voz-ev', ev: 'nivel' | 'empieza' | 'frase' | 'ruido' | 'perdido', … }
 * `arranca({ W, chrome, C })` recibe la ventana, la API de la extensión y el núcleo: así el banco lo ejecuta sin navegador.
 * ========================================================================================================== */
import * as NUCLEO from './voz-nucleo.js';

export const ESPERA_AUDIO_MS = 2500;
export function arranca({ W, chrome, C }) {
  const S = { stream: null, ctx: null, nodo: null, fuente: null, seg: null, hablando: false, silenciado: false, abierto: false, tramas: 0, primera: null };
  const LATIDO = 12;                       /* cada 12 tramas de 20 ms (≈ 4 veces por segundo) se le dice al fondo el nivel: es también su pulso */
  const di = (ev, mas) => { try { chrome.runtime.sendMessage({ type: 'voz-ev', ev, ...(mas || {}) }, () => { void chrome.runtime.lastError; }); } catch { /* el fondo se está reiniciando */ } };
  /** un ArrayBuffer → base64, a trozos (una frase larga no cabe de una vez en fromCharCode) */
  function base64(buf) { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return W.btoa(s); }
  /* El pulso sale de las propias tramas de audio y no de un temporizador: a una página que no se ve el navegador le frena los
     temporizadores, y el audio no se frena. Si dejan de llegar tramas, deja de haber pulso y el fondo lo nota y lo dice. */
  function trama(f) {
    if (!S.seg) return;
    S.tramas++; if (S.primera) { const ya = S.primera; S.primera = null; ya(true); }
    if (S.silenciado) S.seg.level = 0; else S.seg.feed(f, S.hablando, false);
    if (S.abierto && S.tramas % LATIDO === 0) di('nivel', { nivel: Math.round(Math.min(1, (S.seg.level || 0) * 12) * 100) / 100, oyendo: !!S.seg.speaking });
  }
  /* abrir es de uno en uno: si llega otra orden mientras se abre, espera a la misma */
  let abriendo = null;
  function abrir(o) { if (S.abierto) return Promise.resolve({ ok: true }); if (!abriendo) { abriendo = abre(o || {}); abriendo.then(() => { abriendo = null; }, () => { abriendo = null; }); } return abriendo; }
  async function abre(o) {
    const md = W.navigator && W.navigator.mediaDevices;
    if (!md || !md.getUserMedia) return { ok: false, error: 'sin-micro' };
    /* Un documento fuera de pantalla no puede enseñar la pregunta del permiso. Si el navegador dice que aún no está dado, no se intenta:
       se contesta «sin permiso» y el fondo abre la pestaña donde SÍ se puede dar. (`directo`: se acaba de dar; se intenta sin mirar.) */
    if (!o.directo) { try { const p = await W.navigator.permissions.query({ name: 'microphone' }); if (p && p.state && p.state !== 'granted') return { ok: false, error: 'sin-permiso', detalle: String(p.state).slice(0, 12) }; } catch { /* este navegador no lo dice: se intenta */ } }
    try { S.stream = await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
    catch (e) { const n = String((e && e.name) || ''); return { ok: false, error: /NotFound|Overconstrained|DevicesNotFound/.test(n) ? 'sin-micro' : (/NotAllowed|Security|PermissionDenied/.test(n) ? 'sin-permiso' : 'fallo'), detalle: n.slice(0, 40) }; }
    try {
      const AC = W.AudioContext || W.webkitAudioContext; S.ctx = new AC();
      try { if (S.ctx.state === 'suspended') await Promise.race([S.ctx.resume(), new Promise((ok) => W.setTimeout(ok, 1500))]); } catch { /* sigue: si no arranca, no llegará audio y se dirá */ }
      S.seg = new C.Segmenter({ sr: S.ctx.sampleRate,
        onStart: (i) => di('empieza', { overlap: !!(i && i.overlap) }),
        onEnd: (muestras, i) => di('frase', { wav: base64(C.wav16(C.to16k(muestras, S.ctx.sampleRate))), ms: Math.round((i && i.ms) || 0), overlap: !!(i && i.overlap) }),
        onDrop: () => di('ruido', { overlap: !!(S.seg && S.seg.overlap) }) });
      S.fuente = S.ctx.createMediaStreamSource(S.stream);
      await S.ctx.audioWorklet.addModule(chrome.runtime.getURL('voz-worklet.js'));
      S.nodo = new W.AudioWorkletNode(S.ctx, 'by-capture'); S.nodo.port.onmessage = (e) => trama(e.data);
      S.fuente.connect(S.nodo); S.nodo.connect(S.ctx.destination);           /* (la salida del nodo es silencio) */
      for (const tr of S.stream.getAudioTracks()) tr.addEventListener('ended', () => { if (S.abierto) { di('perdido'); cerrar(); } });
      /* «abierto» es que el audio LLEGA: si en dos segundos y medio no ha llegado ni una trama (el navegador no deja sonar a esta página,
         o el aparato no entrega audio), se suelta y se dice, en vez de enseñar un micrófono abierto que no oye */
      const llega = await new Promise((ok) => { S.primera = ok; W.setTimeout(() => { if (S.primera === ok) { S.primera = null; ok(false); } }, ESPERA_AUDIO_MS); });
      if (!llega) { const estado = String((S.ctx && S.ctx.state) || ''); cerrar(); return { ok: false, error: 'sin-audio', detalle: estado.slice(0, 20) }; }
    } catch (e) { cerrar(); return { ok: false, error: 'fallo', detalle: String((e && e.message) || e).slice(0, 80) }; }
    S.abierto = true; S.hablando = false; S.silenciado = false;
    return { ok: true, sr: S.ctx.sampleRate };
  }
  function cerrar() {
    try { if (S.seg && S.abierto) S.seg.stop(); } catch { /* sin frase a medias */ }      /* la frase que estuviera a medias se entrega antes de soltar */
    S.abierto = false; S.primera = null;
    try { if (S.nodo) { S.nodo.port.onmessage = null; S.nodo.disconnect(); } } catch { /* ya */ }
    try { if (S.fuente) S.fuente.disconnect(); } catch { /* ya */ }
    try { if (S.stream) for (const tr of S.stream.getTracks()) tr.stop(); } catch { /* ya */ }
    try { if (S.ctx) S.ctx.close(); } catch { /* ya */ }
    S.stream = null; S.ctx = null; S.nodo = null; S.fuente = null; S.seg = null;
    return { ok: true };
  }
  chrome.runtime.onMessage.addListener((m, sender, responde) => {
    if (!m || m.para !== 'voz-captura' || (sender && sender.id && chrome.runtime.id && sender.id !== chrome.runtime.id)) return undefined;
    if (m.cmd === 'abrir') { abrir({ directo: !!m.directo }).then(responde, () => responde({ ok: false, error: 'fallo' })); return true; }
    if (m.cmd === 'cerrar') { responde(cerrar()); return undefined; }
    if (m.cmd === 'hablando') { S.hablando = !!m.si; responde({ ok: true }); return undefined; }
    if (m.cmd === 'silenciar') { S.silenciado = !!m.si; if (S.seg && S.silenciado) { try { S.seg.stop(); } catch { /* */ } } responde({ ok: true }); return undefined; }
    if (m.cmd === 'interrumpir') { if (S.seg) S.seg.o.bargeIn = !!m.si; responde({ ok: true }); return undefined; }
    return undefined;
  });
  return { estado: () => S, abrir, cerrar, trama };
}
if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) arranca({ W: window, chrome, C: NUCLEO });

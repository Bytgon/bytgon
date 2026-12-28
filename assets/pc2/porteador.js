// assets/pc2/porteador.js — CONTROL 2 · esta pestaña lleva al servidor el Puente v224 de ESTE equipo
// =====================================================================================================================
// El Puente v224 (bytgon-bridge.cjs) solo escucha en 127.0.0.1: no sabe salir a internet. Con Control 2 el bucle de una
// tarea lo lleva el servidor, así que hace falta alguien que le lleve las acciones al Puente y traiga los resultados:
// esta pestaña. NO decide nada (el bucle está en assets/pc2/nucleo.js y lo que se puede hacer lo decide el servidor): pide
// una acción, se la pasa tal cual al Puente ({ id, action, args }: son sus propios nombres), reduce la captura a 1568 px
// y devuelve el resultado. PARAR = /stop del Puente (mata lo que corre, suelta teclas y botones, vacía su cola).
//   · La credencial de dispositivo de esta pestaña dura 12 h y vive en MEMORIA (no en localStorage).
//   · El código del Puente es el que el panel ya guardó al conectarlo en «Control del PC» (misma clave de siempre).
//   · Nada de sondeos rápidos: esperas largas de 25 s y, ante un fallo, 2 s → 60 s. Con la pestaña cerrada no hay porteador:
//     para eso está el Puente nuevo, que se conecta él solo.
//   · UNA SOLA pestaña de este navegador lleva el Puente (Web Locks): la credencial del porteador es una por Puente, así que dos
//     pestañas a la vez (el panel y /pc2.html, lo más normal) se la quitarían la una a la otra sin parar. La segunda espera su turno
//     —lo dice: «lo lleva otra pestaña»— y lo toma sola cuando la primera se cierra o lo apaga.
// El bucle está probado en Node contra el canal de verdad (y contra una copia del Puente local).
// =====================================================================================================================
import { createCarrier, fit, thumbFromRGBA, b64, MAX_EDGE } from './nucleo.js?v=287';

const BRIDGE = 'http://127.0.0.1:8765';
const LOCK = 'bytgon-pc2-porteador';              /* el turno de «quién lleva el Puente» entre las pestañas de este navegador */
const LS_BRIDGE = 'bytgon_bridge_token';          /* la clave del panel de «Control del PC» (assets/pc-control.js) */
export const LS_CARRY = 'bytgon_pc2_carry';       /* '1' = el dueño quiere que este navegador lleve su Puente */
const bridgeToken = () => { try { return localStorage.getItem(LS_BRIDGE) || ''; } catch { return ''; } };
export const hasBridge = () => !!bridgeToken();
export const wantsCarry = () => { try { return localStorage.getItem(LS_CARRY) === '1'; } catch { return false; } };
export const setCarry = (on) => { try { if (on) localStorage.setItem(LS_CARRY, '1'); else localStorage.removeItem(LS_CARRY); } catch { /* modo privado */ } };

/** Una petición con tope de tiempo y con la señal de quien la quiera cortar. → { status, json } (0 = sin red o cortada) */
async function post(url, headers, body, { signal = null, timeoutMs = 30000 } = {}) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  const onAbort = () => ac.abort(); if (signal) { if (signal.aborted) ac.abort(); else signal.addEventListener('abort', onAbort, { once: true }); }
  try { const r = await fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}), signal: ac.signal }); let j = null; try { j = await r.json(); } catch { j = null; } return { status: r.status, json: j }; }
  catch { return { status: 0, json: null }; }
  finally { clearTimeout(t); if (signal) signal.removeEventListener('abort', onAbort); }
}
/** La captura del Puente (PNG a tamaño real) → JPEG de 1568 px como mucho + miniatura de 24×14 para el detector. */
async function shrink(base64Png, w, h, crop) {
  const img = new Image(); img.decoding = 'async';
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('imagen')); img.src = 'data:image/png;base64,' + base64Png; });
  const iw = img.naturalWidth || w, ih = img.naturalHeight || h;
  /* con una zona pedida («acercarse») se dibuja solo ese trozo, sin agrandarlo: sale a todo detalle */
  const c = crop && crop.sw > 0 && crop.sh > 0 ? crop : { sx: 0, sy: 0, sw: iw, sh: ih }; const f = fit(c.sw, c.sh, MAX_EDGE);
  const cv = document.createElement('canvas'); cv.width = f.w; cv.height = f.h; const cx = cv.getContext('2d'); cx.imageSmoothingQuality = 'high'; cx.drawImage(img, c.sx, c.sy, c.sw, c.sh, 0, 0, f.w, f.h);
  const data = cv.toDataURL('image/jpeg', 0.82); const comma = data.indexOf(',');
  let thumb = ''; try { const tv = document.createElement('canvas'); tv.width = 24; tv.height = 14; const tx = tv.getContext('2d', { willReadFrequently: true }); tx.drawImage(cv, 0, 0, 24, 14); thumb = b64(thumbFromRGBA(tx.getImageData(0, 0, 24, 14).data)); } catch { thumb = ''; }
  return { mime: 'image/jpeg', base64: data.slice(comma + 1), w: f.w, h: f.h, ...(thumb ? { thumb } : {}) };
}

/**
 * api(action, body) → la API del dueño (POST /api/pc2 con su sesión); onState(estado) → para pintar.
 * locks → el reparto de turnos entre pestañas (por defecto navigator.locks; null = sin reparto, como un navegador que no lo tenga).
 * → { start(), stop(), state(), device() }.  start() → true si ESTA pestaña lo lleva ya; false si no puede o si lo lleva otra (fase «elsewhere»).
 */
export function createPorteador({ api, onState = null, locks = undefined }) {
  const LK = locks !== undefined ? locks : (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function' ? navigator.locks : null);
  let token = ''; let device = null; let carrier = null; let last = { phase: 'idle', reason: '' };
  let wanted = false; let release = null; let waiting = null;      /* ¿lo quiere el dueño? · soltar el turno · la espera por el turno (para cortarla) */
  const tell = (s) => { last = s; try { if (onState) onState({ ...s, device }); } catch { /* la pantalla no rompe el porteador */ } };
  /** Pide (o renueva) la credencial de dispositivo de esta pestaña para el Puente de este equipo. */
  async function credential() {
    const tok = bridgeToken(); if (!tok) { tell({ phase: 'needs_bridge', reason: 'Este navegador no tiene ningún Puente conectado. Conéctalo primero en «Control del PC».' }); return false; }
    const h = await post(BRIDGE + '/hello', { 'x-bytgon-bridge': tok }, {}, { timeoutMs: 8000 });
    if (h.status !== 200 || !h.json || !h.json.ok) { tell({ phase: 'needs_bridge', reason: h.status === 401 ? 'El Puente no reconoce el código de este navegador: conéctalo otra vez en «Control del PC».' : 'No veo el Puente en este equipo. ¿Está abierto?' }); return false; }
    const r = await api('carrier', { bridge: { host: h.json.host, home: h.json.home, os: h.json.os, version: h.json.version } });
    if (!r || !r.ok || !r.token) { tell({ phase: 'needs_pair', reason: (r && r.error) || 'El servidor no ha dado la credencial.' }); return false; }
    token = r.token; device = r.device; return true;
  }
  const io = {
    server: (op, body, signal) => post('/api/pc2-device', { 'x-pc2-token': token }, { op, v: 1, ...(body || {}) }, { signal, timeoutMs: 40000 }),
    bridge: (path, body, o = {}) => post(BRIDGE + path, { 'x-bytgon-bridge': bridgeToken() }, body, o),
    shrink, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    abortable: () => { const ac = new AbortController(); return { signal: ac.signal, abort: () => ac.abort() }; },
    renew: credential,
    /* si el bucle se para él solo (el Puente se cerró, la credencial ya no vale), el turno se suelta: otra pestaña puede intentarlo */
    onState: (s) => { tell(s); if (release && s && s.running === false && (s.phase === 'needs_bridge' || s.phase === 'needs_pair' || s.phase === 'stopped')) drop(); },
  };
  const bye = () => { if (carrier) carrier.stop(); };
  const drop = () => { const r = release; release = null; if (r) r(); };
  /** Pide la credencial y arranca el bucle. */
  async function run() { if (!(await credential())) return false; if (!wanted) return false;   /* lo apagaron mientras se pedía la credencial */
    carrier = createCarrier(io); carrier.start(); window.addEventListener('pagehide', bye, { once: true }); return true; }
  /** Con el turno en la mano: llevar el Puente hasta que se apague (stop) o el bucle se pare solo. Cerrar la pestaña suelta el turno. */
  async function hold(lock, answer) {
    if (!lock) return false;                                   /* (sin esperar) el turno lo tiene otra pestaña */
    if (!wanted || !wantsCarry()) { answer(false); return true; }   /* lo apagaron mientras esperaba (aquí, o en otra pestaña: el interruptor es de todo el navegador) */
    waiting = null;
    const kept = new Promise((r) => { release = r; });
    const ok = await run(); answer(ok);
    if (!ok) { drop(); return true; }
    await kept; return true;
  }
  function takeTurn() {
    return new Promise((resolve) => {
      let done = false; const answer = (v) => { if (!done) { done = true; resolve(v); } };
      Promise.resolve(LK.request(LOCK, { ifAvailable: true }, (lock) => hold(lock, answer))).then((got) => {
        if (got !== false || !wanted) { answer(false); return; }
        /* lo lleva otra pestaña: se dice, y esta se queda a la espera (sin pedir nada a nadie) de que aquella lo suelte */
        tell({ phase: 'elsewhere', reason: '' }); answer(false);
        const ac = new AbortController(); waiting = ac;
        Promise.resolve(LK.request(LOCK, { signal: ac.signal }, (lock) => hold(lock, () => {}))).catch(() => { /* espera cortada: se apagó */ });
      }, () => { answer(false); });
    });
  }
  return {
    async start() {
      if (carrier && carrier.state().running) return true;
      if (wanted && waiting) return false;                     /* ya está esperando su turno */
      wanted = true;
      return LK ? takeTurn() : run();
    },
    async stop() { wanted = false; if (waiting) { try { waiting.abort(); } catch { /* ya */ } waiting = null; } if (carrier) await carrier.stop(); carrier = null; window.removeEventListener('pagehide', bye); drop(); tell({ phase: 'stopped', reason: '' }); },
    state: () => (carrier ? { ...carrier.state(), device } : { ...last, device }),
    device: () => device,
  };
}

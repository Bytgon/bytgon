/* assets/llamada/voz.js — v239 · LA VOZ NATURAL DE LA LLAMADA (de pago, por el Bytgon Router)
 * La llamada habla, de fábrica, con la voz del navegador (gratis). Quien quiera una voz natural la activa con el botón de la barra: cada
 * frase que dice el agente se pide a /api/speak y se reproduce. Si la voz natural falla (sin saldo, sin Router, tope por hora, red), esa
 * frase la dice la voz del navegador y la llamada sigue: nunca se queda muda.
 *   VOZ.mode() / VOZ.setMode('browser'|'natural')   lo elegido (se recuerda en este navegador)
 *   VOZ.info(forzar)                                ¿hay voz natural y cuánto cuesta?  → { ready, why, model, per_minute, … }
 *   VOZ.natural(vozDeReserva, { onFail, onCost })   el «speaker» que usa la llamada: { name, unlock(), prepare(t), say(t, { onStart }), cancel() }
 *   VOZ.spent()                                     lo gastado en voz natural desde que se abrió la página (USD)                                    */
const BUILD = '239.0';
const LS = 'bytgon_call_voice_mode';
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
const ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/></svg>';
const st = { info: null, at: 0, spent: 0, phrases: 0, fails: 0 };
const authed = (url, opt) => (typeof window.authedFetch === 'function' ? window.authedFetch(url, opt) : fetch(url, opt));

function mode() { try { return localStorage.getItem(LS) === 'natural' ? 'natural' : 'browser'; } catch { return 'browser'; } }
function setMode(m) { try { localStorage.setItem(LS, m === 'natural' ? 'natural' : 'browser'); } catch {} }
async function info(force) {
  if (!force && st.info && Date.now() - st.at < 120000) return st.info;
  try { const r = await authed('/api/speak'); const j = await r.json(); st.info = j && typeof j === 'object' ? j : { ok: false, ready: false }; }
  catch { st.info = { ok: false, ready: false, why: 'No se ha podido preguntar al servidor por la voz natural.' }; }
  if (!st.info.ready && !st.info.why) st.info.why = 'La voz natural no está disponible en este Bytgon todavía.';
  st.at = Date.now(); return st.info;
}

function natural(fallback, hooks = {}) {
  let el = null, ending = null, ctl = null; const ready = new Map();   /* texto → { p: Promise<{url, cost}>, c: AbortController } */
  const audio = () => { if (!el) { el = new Audio(); el.preload = 'auto'; } return el; };
  const fetchOne = (text) => {
    const c = new AbortController();
    const p = authed('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: c.signal }).then(async (r) => {
      if (!r.ok) { let j = {}; try { j = await r.json(); } catch {} const e = new Error(String(j.error || ('HTTP ' + r.status))); e.code = String(j.code || r.status); throw e; }
      const b = await r.blob(); return { url: URL.createObjectURL(b), cost: Number(r.headers.get('x-speak-cost')) || 0 };
    });
    p.catch(() => {}); return { p, c };
  };
  const drop = () => { for (const j of ready.values()) { try { j.c.abort(); } catch {} j.p.then((g) => { try { URL.revokeObjectURL(g.url); } catch {} }).catch(() => {}); } ready.clear(); };
  return {
    name: 'natural',
    unlock() { try { const a = audio(); a.src = SILENCE; a.volume = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch {} try { if (fallback.unlock) fallback.unlock(); } catch {} },
    /** pedir ya la frase siguiente, para que suene sin hueco cuando le toque */
    prepare(text) { const t = String(text || ''); if (t && !ready.has(t) && ready.size < 2) ready.set(t, fetchOne(t)); },
    async say(text, o = {}) {
      const t = String(text || ''); let job = ready.get(t); if (job) ready.delete(t); else job = fetchOne(t); ctl = job.c;
      let got = null;
      try { got = await job.p; } catch (e) { if (e && e.name === 'AbortError') return; st.fails++; try { if (hooks.onFail) hooks.onFail(e, st.fails); } catch {} return fallback.say(t, o); }
      st.fails = 0; st.spent += got.cost; st.phrases++; try { if (hooks.onCost) hooks.onCost(st.spent); } catch {}
      await new Promise((res) => {
        const a = audio(); let done = false;
        const end = () => { if (done) return; done = true; if (ending === end) ending = null; a.onended = a.onerror = a.onplaying = null; try { URL.revokeObjectURL(got.url); } catch {} res(); };
        ending = end; a.onended = end; a.onerror = end; a.onplaying = () => { try { if (o.onStart) o.onStart(); } catch {} };
        try { a.volume = 1; a.src = got.url; const p = a.play(); if (p && p.catch) p.catch(end); } catch { end(); }
      });
    },
    cancel() { try { if (ctl) ctl.abort(); } catch {} drop(); try { if (el) el.pause(); } catch {} const e = ending; ending = null; if (e) e(); try { fallback.cancel(); } catch {} },
    playing: () => !!ending,
  };
}

const VOZ = { build: BUILD, ICON, mode, setMode, info, natural, spent: () => st.spent, phrases: () => st.phrases, _state: st };
export default VOZ;

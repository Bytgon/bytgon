// assets/term/link.js — v219 · Terminal de Bytgon: el transporte (sin interfaz).
//   createApi(getToken)   →  { get(action, params), post(body), headers() }   llamadas a /api/term con la sesión del dueño
//   new Link({ api, name, size, on… })   el enganche de UNA pestaña a su sesión:
//       · abre el directo (un flujo de eventos que se lee con fetch) y entrega las piezas EN ORDEN;
//       · si se corta (red, servidor reiniciado, pestaña dormida) vuelve a conectar solo, diciendo por dónde iba (`since`),
//         para recibir únicamente lo que falta;
//       · manda lo que se teclea de uno en uno y en orden (una petición cada vez; lo escrito mientras tanto viaja junto).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createApi(getToken) {
  const headers = async (json) => { const t = await getToken(); const h = { Authorization: 'Bearer ' + t }; if (json) h['Content-Type'] = 'application/json'; return h; };
  const parse = async (r) => { let j = null; try { j = await r.json(); } catch { /* sin cuerpo */ } j = j && typeof j === 'object' ? j : {}; if (!r.ok && j.ok === undefined) j.ok = false; j.status = r.status; return j; };
  const get = async (action, params = {}) => { try { const q = new URLSearchParams({ action, ...params }); return await parse(await fetch('/api/term?' + q, { headers: await headers(), cache: 'no-store' })); } catch (e) { return { ok: false, status: 0, code: 'network', error: 'Sin conexión con tu Bytgon.' }; } };
  const post = async (body) => { try { return await parse(await fetch('/api/term', { method: 'POST', headers: await headers(true), body: JSON.stringify(body), cache: 'no-store' })); } catch (e) { return { ok: false, status: 0, code: 'network', error: 'Sin conexión con tu Bytgon.' }; } };
  return { get, post, headers };
}

const b64bytes = (s) => { if (Uint8Array.fromBase64) { try { return Uint8Array.fromBase64(s); } catch { /* al método de siempre */ } } const bin = atob(s); const n = bin.length; const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u; };

export class Link {
  /** on = { hello(h), piece(kind, value) → [promesa], live(), state(state, info), exit(code) } · size() → { cols, rows } | null */
  constructor({ api, name, size = () => null, on = {} }) {
    this.api = api; this.name = name; this.size = size; this.on = on;
    this.state = 'off';            // off · connecting · replay · live · retry · gone · ended · denied
    this.seq = null; this.cid = ''; this.tries = 0; this.gen = 0; this.ac = null; this.timer = null; this.lastRx = 0;
    this.q = []; this.qLen = 0; this.sending = false; this.wantSize = null;
  }
  set(state, info) { if (this.state === state && !info) return; this.state = state; try { this.on.state && this.on.state(state, info || {}); } catch { /* la interfaz decide */ } }
  get wanted() { return this.state !== 'off' && this.state !== 'gone' && this.state !== 'ended' && this.state !== 'denied'; }

  /** Abre (o reabre) el directo. */
  open() { if (this.state === 'connecting' || this.state === 'replay' || this.state === 'live') return; clearTimeout(this.timer); this.run(); }
  /** Suelta el directo sin cerrar la sesión; recuerda por dónde iba. */
  close() { this.gen++; clearTimeout(this.timer); this.cid = ''; try { this.ac && this.ac.abort(); } catch { /* ya */ } this.ac = null; this.set('off'); }
  /** Olvida por dónde iba: la próxima vez se pide todo. */
  forget() { this.seq = null; }
  retry(now) { if (!this.wanted && this.state !== 'retry') return; clearTimeout(this.timer); const wait = now ? 0 : Math.min(8000, 400 * Math.pow(1.8, this.tries)); this.tries++; this.set('retry', { wait }); const g = this.gen; this.timer = setTimeout(() => { if (g === this.gen) this.run(); }, wait); }
  /** Reconectar ya (p. ej. al volver a la pestaña o cuando el servidor dice que la conexión ya no existe). */
  kick() { if (this.state === 'retry') { clearTimeout(this.timer); this.run(); } }
  /** Vigía: el servidor da señales de vida cada 20 s; si llevan 50 s sin llegar, la conexión está muerta aunque no lo parezca. */
  check() { if ((this.state === 'live' || this.state === 'replay') && this.lastRx && Date.now() - this.lastRx > 50000) { this.cid = ''; this.gen++; try { this.ac && this.ac.abort(); } catch { /* ya */ } this.tries = 0; this.set('retry', { wait: 0 }); this.run(); } }

  async run() {
    const g = ++this.gen; this.cid = ''; try { this.ac && this.ac.abort(); } catch { /* ya */ }
    const ac = this.ac = new AbortController(); this.set('connecting');
    const p = { action: 'stream', name: this.name }; const sz = this.size(); if (sz && sz.cols && sz.rows) { p.cols = sz.cols; p.rows = sz.rows; } if (this.seq != null) p.since = this.seq;
    let r;
    try { r = await fetch('/api/term?' + new URLSearchParams(p), { headers: await this.api.headers(), cache: 'no-store', signal: ac.signal }); }
    catch (e) { if (g !== this.gen) return; this.retry(); return; }
    if (g !== this.gen) { try { ac.abort(); } catch { /* ya */ } return; }
    if (r.status !== 200) {
      let j = {}; try { j = await r.json(); } catch { /* sin cuerpo */ }
      if (r.status === 404) { this.set('gone', j); return; }
      if (r.status === 401 || r.status === 403) { if (r.status === 401 && this.tries < 3) { this.retry(); return; } this.set('denied', { status: r.status, ...j }); return; }
      this.retry(); return;
    }
    let ended = false, buf = ''; this.lastRx = Date.now();
    try {
      const reader = r.body.getReader(); const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read(); if (g !== this.gen) { try { reader.cancel(); } catch { /* ya */ } return; }
        if (done) break;
        this.lastRx = Date.now(); buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const evt = buf.slice(0, i); buf = buf.slice(i + 2);
          if (evt.charCodeAt(0) !== 100 /* d */ || !evt.startsWith('data: ')) continue;
          const k = evt[6], v = evt.slice(7); let wait = null;
          if (k === 'd') { wait = this.on.piece && this.on.piece('d', b64bytes(v)); this.seq++; }
          else if (k === 'z') { let z = null; try { z = JSON.parse(v); } catch { /* tamaño raro */ } if (z) wait = this.on.piece && this.on.piece('z', z); this.seq++; }
          else if (k === 'p') { wait = this.on.piece && this.on.piece('p', b64bytes(v)); }
          else if (k === 'h') { let h = {}; try { h = JSON.parse(v); } catch { /* saludo raro */ } this.cid = h.cid || ''; this.tries = 0; this.seq = (h.first || 1) - 1; this.set('replay', h); try { this.on.hello && this.on.hello(h); } catch { /* la interfaz decide */ } this.pump(); }
          else if (k === 'e') { this.set('live'); try { this.on.live && this.on.live(); } catch { /* la interfaz decide */ } }
          else if (k === 'x') { ended = true; this.cid = ''; this.set('ended', { code: Number(v) || 0 }); try { this.on.exit && this.on.exit(Number(v) || 0); } catch { /* la interfaz decide */ } }
          if (wait && typeof wait.then === 'function') { await wait; if (g !== this.gen) { try { reader.cancel(); } catch { /* ya */ } return; } }
        }
      }
    } catch (e) { if (g !== this.gen) return; }
    if (g !== this.gen || ended) return;
    this.cid = ''; this.retry();
  }

  /* ── lo que se teclea ── */
  send(data) { if (!data) return; const last = this.q[this.q.length - 1]; if (last && last.t === 'd' && last.v.length < 65536) last.v += data; else this.q.push({ t: 'd', v: data }); this.qLen += data.length; this.trim(); this.pump(); }
  sendBin(b64) { if (!b64) return; this.q.push({ t: 'b', v: b64 }); this.qLen += b64.length; this.trim(); this.pump(); }
  /** Respuesta automática del emulador a una pregunta del programa: va aparte (el servidor solo acepta la del aparato que manda). */
  sendResp(data) { if (!data) return; this.q.push({ t: 'r', v: data }); this.qLen += data.length; this.trim(); this.pump(); }
  trim() { while (this.qLen > 4 * 1024 * 1024 && this.q.length > 1) { const x = this.q.shift(); this.qLen -= x.v.length; this.dropped = true; } }
  /** El tamaño que quiere esta ventana (viaja con la siguiente tecla, o solo si no hay nada que mandar). */
  resize(cols, rows) { this.wantSize = { cols, rows }; this.pump(); }
  async signal(sig) { if (!this.cid) return { ok: false }; return this.api.post({ action: 'signal', cid: this.cid, sig }); }
  async pump() {
    if (this.sending) return; this.sending = true;
    try {
      while ((this.q.length || this.wantSize) && this.cid && (this.state === 'live' || this.state === 'replay')) {
        const cid = this.cid; const item = this.q[0]; const body = { action: item ? 'input' : 'resize', cid };
        if (item) { if (item.t === 'd') body.data = item.v; else if (item.t === 'r') body.resp = item.v; else body.bin = item.v; }
        const sz = this.wantSize; if (sz) { body.cols = sz.cols; body.rows = sz.rows; }
        const sentLen = item ? item.v.length : 0; const sentV = item ? item.v : null;
        const r = await this.api.post(body);
        if (r.ok) { if (sz && this.wantSize === sz) this.wantSize = null; if (item) { if (this.q[0] === item) { if (item.v.length > sentLen) { item.v = item.v.slice(sentLen); } else this.q.shift(); this.qLen -= sentLen; } } continue; }
        void sentV;
        if (r.status === 410) { if (this.cid === cid) { this.cid = ''; try { this.ac && this.ac.abort(); } catch { /* ya */ } this.gen++; this.tries = 0; this.set('retry', { wait: 0 }); const g = this.gen; this.timer = setTimeout(() => { if (g === this.gen) this.run(); }, 0); } break; }
        if (r.status === 0 || r.status >= 500) { await sleep(500); continue; }
        if (item && this.q[0] === item) { this.q.shift(); this.qLen -= item.v.length; } else if (!item) this.wantSize = null;
        if (r.status === 401 || r.status === 403) break;
      }
    } finally { this.sending = false; }
  }
}

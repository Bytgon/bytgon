// assets/memoria/cerebro.js — Bytgon Memoria 2 (v206 «Cerebro vivo») · EL CEREBRO: motor de dibujo y movimiento de la red de ideas.
// Un solo lienzo, sin dependencias. Qué hace distinto:
//   · VIVO: la red respira siempre; al arrastrar una idea, las que van con ella la siguen como muelles y se queda donde la sueltas.
//   · NOMBRES QUE NO SE PISAN: cada idea ocupa su círculo MÁS su nombre; la física separa esas cajas, así que con la red encajada
//     se leen todos. Al alejar, los nombres encogen con el dibujo (se siguen leyendo); solo por debajo de lo legible se ocultan los
//     menores y aparecen los nombres de los temas.
//   · CONSTELACIÓN: al elegir una idea, todo lo que va con ella se ordena a su alrededor en anillos (lo más unido, más cerca), con
//     su nombre por fuera y pulsos que recorren cada unión; lo demás se aparta y se atenúa.
//   · CAMINO: una cadena de ideas se pone en fila y un pulso la recorre.
//   · EN VIVO: fire() enciende una idea (onda + brillo que decae), spark() lanza un pulso entre dos, los pesos cambian de tamaño con
//     suavidad y las ideas nuevas nacen junto a las que las acompañan.
// No sabe nada de la API: red.js y vivo.js le dan los datos y escuchan sus avisos (onPick, onOpen, onMenu, onBackground).
import { theme } from '/assets/studio-kit/kit.js?v=2550';

const PAL_DAY = ['#0c36ad', '#c2417c', '#0b8a5a', '#b7791f', '#7a4fd6', '#0b7a8f', '#d0522a', '#2a78d6', '#8a9a1b', '#a8327d', '#417a54', '#8a5a2b'];
const PAL_NIGHT = ['#8ab4ff', '#ff9ac5', '#6ee3b0', '#f2cf7a', '#b9a3ff', '#7fe3f7', '#ffad8a', '#9ccaff', '#d4e36b', '#f0a0d8', '#9fd9b0', '#e0b88a'];
const css = (v, d = '') => (getComputedStyle(document.documentElement).getPropertyValue(v) || '').trim() || d;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
const LMIN = 0.56;   /* por debajo de esta escala los nombres ya no encogen: se ocultan los menores */

/* aire alrededor de cada idea (círculo + nombre) según «Separación»: al 100 % lo justo para que se lea; por encima, espacio de verdad */
const padX = (S) => Math.max(1.5, 4 + 26 * (S - 1)), padY = (S) => Math.max(1, 2 + 15 * (S - 1));
export class Brain {
  constructor(canvas, hooks = {}) {
    this.cv = canvas; this.ctx = canvas.getContext('2d'); this.hooks = hooks; this.dpr = 1; this.w = 100; this.h = 100;
    this.n = 0; this.cap = 0; this.nodes = []; this.edges = []; this.adj = []; this.byId = new Map(); this.clusters = []; this.order = [];
    this.cam = { k: 1, x: 0, y: 0, fly: null, tk: 0 }; this.opt = { spread: 1, text: 1, labels: 'auto', motion: 'vivo', hulls: true };
    this.sel = -1; this.hover = -1; this.hi = null; this.chain = null; this.cluster = -1; this.focus = null; this.home = new Map();
    this.alpha = 1; this.still = 0; this.asleep = false; this.raf = 0; this.t0 = performance.now(); this.fx = []; this.sparks = []; this.sprites = new Map(); this.rects = []; this.fitted = false; this.dead = false;
    this.pad = { t: 40, b: 70, l: 20, r: 20 }; this._grow(256); this._wire();
    /* fuerzas: poca repulsión (de separar se encargan las cajas círculo+nombre), muelles cortos y gravedad con la forma de la pantalla */
    this.F = { rep: 300, cut: 170, link: 8, kspr: 0.03, grav: 0.035, coh: 0.015 };
    this.offTheme = theme.on(() => { this.sprites.clear(); this._colors(); this.wake(); }); this._colors();
    this.ro = new ResizeObserver(() => { this.resize(); }); this.ro.observe(canvas.parentElement || canvas); this.resize();
    this._vis = () => { if (!document.hidden) this.wake(); }; document.addEventListener('visibilitychange', this._vis);
  }
  destroy() { this.dead = true; cancelAnimationFrame(this.raf); try { this.ro.disconnect(); } catch {} try { this.offTheme && this.offTheme(); } catch {} document.removeEventListener('visibilitychange', this._vis); for (const [t, f, o] of this._ev) t.removeEventListener(f.type, f.fn, o); }
  _colors() { this.night = theme.isNight(); this.pal = this.night ? PAL_NIGHT : PAL_DAY; this.ink = css('--ink', '#111'); this.muted = css('--muted', '#667'); this.dim = css('--dim', '#99a'); this.bg = css('--bg', '#f3f6fc'); this.panel = css('--panel', '#fff'); this.accent = css('--accent', '#FFDA40'); this.accentDeep = this.night ? '#ffd24a' : '#e2a100'; this.halo = this.night ? 'rgba(9,16,32,.92)' : 'rgba(243,246,252,.94)'; }
  _grow(cap) { if (cap <= this.cap) return; const F = (old) => { const a = new Float32Array(cap); if (old) a.set(old); return a; };
    for (const k of ['x', 'y', 'vx', 'vy', 'r', 'tr', 'tx', 'ty', 'heat', 'la', 'lw', 'lh', 'fs', 'hw', 'hh', 'oy', 'ph', 'sx', 'sy', 'sr', 'al']) this[k] = F(this[k]);
    const U = (old) => { const a = new Uint8Array(cap); if (old) a.set(old); return a; }; this.fix = U(this.fix); this.kin = U(this.kin); this.side = U(this.side); this.dm = U(this.dm); this.cap = cap; }
  color(i) { const nd = this.nodes[i]; if (nd.color) return nd.color === 'accent' ? this.accentDeep : nd.color; const c = nd.c; return c >= 0 ? this.pal[c % this.pal.length] : this.dim; }

  /* ───────── datos ───────── */
  /** nodes:[{id,label,v,c,t,pin,ghost,near}] · edges:[[a,b,w]] (índices). Conserva la posición de las ideas que siguen. */
  setData({ nodes = [], edges = [], clusters = [] } = {}, { reheat = 0.9, settle = true } = {}) {
    const prev = new Map(); for (const [id, i] of this.byId) prev.set(id, [this.x[i], this.y[i], this.vx[i], this.vy[i], this.r[i], this.fix[i], this.heat[i], this.la[i]]);
    const selId = this.sel >= 0 ? this.nodes[this.sel].id : null; const chainIds = this.chain ? this.chain.map((i) => this.nodes[i].id) : null; const hiIds = this.hi ? [...this.hi].map((i) => this.nodes[i].id) : null; const homeIds = new Map([...this.home].map(([i, p]) => [this.nodes[i].id, p]));
    const fresh = prev.size === 0; const N = nodes.length; this._grow(Math.max(64, Math.ceil(N * 1.3))); this.nodes = nodes; this.n = N; this.clusters = clusters || []; this.byId = new Map(nodes.map((nd, i) => [nd.id, i]));
    let vmax = 0; for (const nd of nodes) if ((nd.v || 0) > vmax) vmax = nd.v; this.vmax = vmax || 1;
    this.edges = []; this.adj = Array.from({ length: N }, () => []); for (const e of edges) { const a = e[0], b = e[1]; if (a === b || a >= N || b >= N || a < 0 || b < 0) continue; this.edges.push({ a, b, w: e[2] || 0.2, soft: !!e[4] }); this.adj[a].push(b); this.adj[b].push(a); }
    /* semillas de tema: en elipse; el tema mayor, al centro */
    const nc = Math.max(1, this.clusters.length); const seedOf = (c) => { if (c < 0) return [0, 0]; if (c === 0) return [0, 0]; const a = (c / nc) * Math.PI * 2 - Math.PI / 2; const R = 70 * Math.sqrt(N) * this.opt.spread; const asp = clamp(this.w / Math.max(1, this.h), 0.6, 1.9); return [Math.cos(a) * R * Math.sqrt(asp), Math.sin(a) * R / Math.sqrt(asp)]; };
    const count = new Map();
    for (let i = 0; i < N; i++) { const nd = nodes[i]; const p = prev.get(nd.id); this.tr[i] = this._radius(nd.v || 0); this.ph[i] = (i * 2.399963) % 6.283; this.kin[i] = 0; this.side[i] = 0;
      if (p) { this.x[i] = p[0]; this.y[i] = p[1]; this.vx[i] = p[2]; this.vy[i] = p[3]; this.r[i] = p[4]; this.fix[i] = p[5]; this.heat[i] = p[6]; this.la[i] = p[7]; }
      else { this.vx[i] = this.vy[i] = 0; this.fix[i] = 0; this.heat[i] = 0; this.la[i] = 0; this.r[i] = fresh ? this.tr[i] : 0.5; this.x[i] = NaN; }
    }
    for (let i = 0; i < N; i++) { if (this.x[i] === this.x[i]) continue; const nd = nodes[i]; let px, py; const near = nd.near != null ? this.byId.get(nd.near) : undefined;
      const placed = this.adj[i].filter((j) => this.x[j] === this.x[j]);
      if (near !== undefined && this.x[near] === this.x[near]) { const a = this.ph[i] * 3; px = this.x[near] + Math.cos(a) * 46; py = this.y[near] + Math.sin(a) * 46; }
      else if (!fresh && placed.length) { let cx = 0, cy = 0; for (const j of placed) { cx += this.x[j]; cy += this.y[j]; } const a = this.ph[i] * 3; px = cx / placed.length + Math.cos(a) * 40; py = cy / placed.length + Math.sin(a) * 40; }
      else { const c = nd.c == null ? -1 : nd.c; const k = count.get(c) || 0; count.set(c, k + 1); const [sx, sy] = seedOf(c); const a = k * 2.399963; const d = 20 * Math.sqrt(k + 0.5) * this.opt.spread + (c < 0 ? 60 * Math.sqrt(N) : 0); px = sx + Math.cos(a) * d; py = sy + Math.sin(a) * d; }
      this.x[i] = px; this.y[i] = py; }
    this._measure(); this._rank();
    this.sel = selId != null && this.byId.has(selId) ? this.byId.get(selId) : -1; this.hover = -1;
    this.chain = chainIds ? chainIds.map((id) => this.byId.get(id)).filter((i) => i !== undefined) : null; if (this.chain && this.chain.length < 2) this.chain = null;
    this.hi = hiIds ? new Set(hiIds.map((id) => this.byId.get(id)).filter((i) => i !== undefined)) : null; if (this.hi && !this.hi.size) this.hi = null;
    this.home = new Map(); for (const [id, p] of homeIds) { const i = this.byId.get(id); if (i !== undefined) this.home.set(i, p); }
    this.focus = null; if (this.sel >= 0) this._focus(this.sel, false); else if (this.chain) this._line(false);
    this.alpha = Math.max(this.alpha, reheat); this.asleep = false; this.still = 0;
    if (fresh && settle && N) { const t = performance.now(); let s = 0; while (s < 160 && performance.now() - t < 45) { this._step(); s++; } this.fitted = false; }
    if (!this.fitted && N) { this.fit(false); this.fitted = true; this.follow = 240; }
    this.wake();
  }
  _radius(v) { const b = this.opt.big ? 6.5 : 4.5; return b + (this.opt.big ? 17 : 14.5) * Math.sqrt(clamp(v / (this.vmax || 1), 0, 1)); }
  _measure() { const c = this.ctx; const T = this.opt.text, S = this.opt.spread; for (let i = 0; i < this.n; i++) { const nd = this.nodes[i]; const fs = (10.5 + 4.5 * Math.sqrt(clamp((nd.v || 0) / this.vmax, 0, 1))) * T; const bold = nd.t === 'p' || this.tr[i] > 13; if (nd._fs !== fs || nd._lt !== nd.label) { c.font = `${bold ? 700 : 600} ${fs}px ${FONT}`; nd._text = nd.label.length > 28 ? nd.label.slice(0, 27) + '…' : nd.label; nd._w = c.measureText(nd._text).width; nd._fs = fs; nd._lt = nd.label; nd._bold = bold; }
      this.fs[i] = fs; this.lw[i] = nd._w; this.lh[i] = fs * 1.16; const r = this.tr[i]; if (nd.dim) { /* de fondo: sin nombre, solo su punto */ this.hw[i] = r + 3; this.hh[i] = r + 3; this.oy[i] = 0; } else { this.hw[i] = Math.max(r, nd._w / 2) + padX(S); this.hh[i] = (2 * r + 3 + this.lh[i]) / 2 + padY(S); this.oy[i] = (3 + this.lh[i]) / 2; } }
    this._hasDim = this.nodes.some((nd) => nd.dim); for (let i = 0; i < this.n; i++) this.dm[i] = this.nodes[i].dim ? 1 : 0; }
  _rank() { this.order = Array.from({ length: this.n }, (_, i) => i).sort((a, b) => (this.nodes[b].pin ? 1 : 0) - (this.nodes[a].pin ? 1 : 0) || this.tr[b] - this.tr[a]); }
  /** (en vivo) nuevo peso de una idea: cambia de tamaño con suavidad */
  setWeight(id, v) { const i = this.byId.get(id); if (i === undefined) return; this.nodes[i].v = v; if (v > this.vmax) { this.vmax = v; for (let j = 0; j < this.n; j++) this.tr[j] = this._radius(this.nodes[j].v || 0); } else this.tr[i] = this._radius(v); this._dirty = true; this.wake(); }
  /** todos los pesos de golpe (historia, en vivo): { id: v }; vmax fija la escala */
  setWeights(map, vmax = 0) { let mx = vmax || 0; if (!mx) for (const k in map) if (map[k] > mx) mx = map[k]; this.vmax = mx || 1; for (let i = 0; i < this.n; i++) { const v = map[this.nodes[i].id]; if (v !== undefined) this.nodes[i].v = v; this.tr[i] = this._radius(this.nodes[i].v || 0); } this._dirty = true; this.wake(); }
  /** encuadra la constelación o el camino que se está viendo */
  /** el encuadre de un grupo de ideas con sus nombres ENTEROS: al alejar, los nombres no encogen por debajo de un tamaño legible, así
   *  que ocupan más sitio del que mide su texto; se recalcula hasta que caben (en un teléfono se cortaban por los lados) */
  viewOf(ids, opts = {}, forced = true) { let v = this.view(this.bounds(ids), opts); for (let it = 0; it < 4 && v; it++) { const ls = v.k <= 1 ? Math.max(v.k, LMIN) : Math.min(Math.pow(v.k, 0.35), 1.5); const sc = forced && v.k < 1 ? Math.max(ls, 0.9) : ls; const f = sc / v.k; if (f <= 1.02) break; const v2 = this.view(this.bounds(ids, f), opts); if (!v2) break; const same = Math.abs(v2.k - v.k) < 0.004; v = v2; if (same) break; } return v; }
  focusFit() { if (!this.focus) return; const ids = (this.focus.i >= 0 ? [this.focus.i, ...this.focus.ring] : this.focus.ring).filter((i) => i < this.n); const v = this.viewOf(ids, { maxK: 1.25, pad: 14 }); if (v) this.flyTo(v); }
  /** (en vivo) una idea acaba de decirse: onda y brillo */
  fire(id, { strength = 0.7, color = null } = {}) { const i = this.byId.get(id); if (i === undefined) return false; this.heat[i] = clamp(this.heat[i] + strength, 0, 1.4); this.fx.push({ i, t: performance.now(), color }); if (this.fx.length > 80) this.fx.shift(); this.wake(); return true; }
  /** (en vivo) dos ideas dichas juntas: un pulso recorre su unión */
  spark(a, b) { const i = this.byId.get(a), j = this.byId.get(b); if (i === undefined || j === undefined || i === j) return; this.sparks.push({ a: i, b: j, t: performance.now() }); if (this.sparks.length > 60) this.sparks.shift(); this.wake(); }
  setOptions(o) { const was = { ...this.opt }; Object.assign(this.opt, o || {}); const n = this.n;
    if (was.text !== this.opt.text || was.spread !== this.opt.spread) { this.sprites.clear(); for (const nd of this.nodes) nd._fs = 0; this._measure();
      if (was.spread !== this.opt.spread && n > 1 && was.spread > 0) { /* más (o menos) aire: todo se abre desde el centro en el acto; después la física lo deja fino */
        const f = Math.pow(this.opt.spread / was.spread, 0.8); let cx = 0, cy = 0, m = 0; for (let i = 0; i < n; i++) { if (isNaN(this.x[i])) continue; cx += this.x[i]; cy += this.y[i]; m++; } if (m) { cx /= m; cy /= m; for (let i = 0; i < n; i++) { if (isNaN(this.x[i])) continue; this.x[i] = cx + (this.x[i] - cx) * f; this.y[i] = cy + (this.y[i] - cy) * f; this.vx[i] = this.vy[i] = 0; if (this.kin[i]) { this.tx[i] = cx + (this.tx[i] - cx) * f; this.ty[i] = cy + (this.ty[i] - cy) * f; } } } }
      this.alpha = Math.max(this.alpha, 0.85); if (this.sel >= 0) this._focus(this.sel, false); else if (!this.chain) this.follow = Math.max(this.follow, 140); }
    if (this.opt.motion === 'quieto' && was.motion !== 'quieto' && n) { /* quieto es quieto: se termina de asentar ahora mismo y se detiene */ for (let q = 0; q < 260; q++) { if (this._step() < 0.08 && q > 20) break; } this.alpha = 0.03; if (!this.focus && !this.chain && !this.hi) { this.follow = 0; const v = this.view(this.bounds()); if (v) this.flyTo(v, 260); } }
    this.asleep = false; this.wake(); }
  has(id) { return this.byId.has(id); }
  indexOf(id) { const i = this.byId.get(id); return i === undefined ? -1 : i; }
  /** rehacer la distribución desde cero: suelta lo que se movió a mano y vuelve a colocar cada tema donde le toca en ESTA pantalla */
  relayout() { if (!this.n) return; const raw = this.edges.map((e) => [e.a, e.b, e.w, 0, e.soft ? 1 : 0]); const d = { nodes: this.nodes, edges: raw, clusters: this.clusters };
    this.sel = -1; this.focus = null; this.chain = null; this.hi = null; this.home = new Map(); this.byId = new Map(); this.fitted = false; this.alpha = 0; this.cam.fly = null; this.setData(d, { reheat: 1 }); }
  unpinAll() { for (let i = 0; i < this.n; i++) this.fix[i] = 0; this.alpha = Math.max(this.alpha, 0.7); this.asleep = false; this.wake(); }
  pinned() { let c = 0; for (let i = 0; i < this.n; i++) if (this.fix[i]) c++; return c; }

  /* ───────── física ───────── */
  _step() {
    const n = this.n; if (!n) return 0; const a = this.alpha, S = this.opt.spread; const x = this.x, y = this.y, vx = this.vx, vy = this.vy, hw = this.hw, hh = this.hh, oy = this.oy, fix = this.fix, kin = this.kin;
    const F = this.F; const REP = F.rep * S * S, CUT2 = F.cut * F.cut * S * S; const foc = this.focus; const hasDim = this._hasDim; const dm = this.dm;
    for (let i = 0; i < n; i++) { const xi = x[i], yi = y[i], li = fix[i] || kin[i];
      for (let j = i + 1; j < n; j++) { let dx = x[j] - xi, dy = y[j] - yi; const lj = fix[j] || kin[j]; if (li && lj) continue; if (hasDim && dm[i] !== dm[j]) continue;
        let d2 = dx * dx + dy * dy; if (d2 >= CUT2) continue; if (d2 < 0.01) { dx = ((i * 7 + j) % 5) - 2 + 0.3; dy = ((i + j * 3) % 5) - 2 + 0.2; d2 = dx * dx + dy * dy; }
        const d = Math.sqrt(d2); let f = REP / d2 * a; if (f > 5) f = 5; const fx = dx / d * f, fy = dy / d * f; if (!li) { vx[i] -= fx; vy[i] -= fy; } if (!lj) { vx[j] += fx; vy[j] += fy; }
      } }
    const deg = this.adj;
    for (const e of this.edges) { const p = e.a, q = e.b; let dx = x[q] - x[p], dy = y[q] - y[p]; const d = Math.sqrt(dx * dx + dy * dy) || 0.01; const want = (F.link * S + this.tr[p] + this.tr[q] + (this.lw[p] + this.lw[q]) / 8); const f = (d - want) / d * F.kspr * (0.5 + Math.min(1, e.w * 2.2)) * a * (e.soft ? 0.4 : 1); dx *= f; dy *= f; const kp = 1 / (1 + deg[p].length * 0.22), kq = 1 / (1 + deg[q].length * 0.22); if (!(fix[p] || kin[p])) { vx[p] += dx * (0.5 + kp); vy[p] += dy * (0.5 + kp); } if (!(fix[q] || kin[q])) { vx[q] -= dx * (0.5 + kq); vy[q] -= dy * (0.5 + kq); } }
    /* cohesión de cada tema + gravedad con la forma de la pantalla */
    const nc = this.clusters.length; if (nc) { const cx = new Float32Array(nc), cy = new Float32Array(nc), cn = new Float32Array(nc); for (let i = 0; i < n; i++) { const c = this.nodes[i].c; if (c >= 0 && c < nc) { cx[c] += x[i]; cy[c] += y[i]; cn[c]++; } } for (let i = 0; i < n; i++) { const c = this.nodes[i].c; if (c >= 0 && c < nc && cn[c] > 1 && !(fix[i] || kin[i])) { vx[i] += (cx[c] / cn[c] - x[i]) * F.coh * a; vy[i] += (cy[c] / cn[c] - y[i]) * F.coh * a; } } }
    const asp = clamp((this.w - this.pad.l - this.pad.r) / Math.max(60, this.h - this.pad.t - this.pad.b), 0.55, 2.1); const ga = Math.pow(asp, asp < 1 ? 3 : 1.5); const gx = F.grav / ga, gy = F.grav * ga;   /* en vertical (teléfono) hace falta más empeño: los nombres son anchos */
    let mov = 0;
    for (let i = 0; i < n; i++) {
      if (kin[i]) { const ex = this.tx[i] - x[i], ey = this.ty[i] - y[i]; x[i] += ex * 0.17; y[i] += ey * 0.17; vx[i] = vy[i] = 0; const m = Math.abs(ex) + Math.abs(ey); if (m > mov) mov = m; if (kin[i] === 2 && m < 0.6) kin[i] = 0; continue; }
      if (fix[i]) { vx[i] = vy[i] = 0; continue; }
      if (foc && foc.band) { /* camino: lo demás deja libre la franja */ const b = foc.band; if (x[i] > b.x0 - hw[i] && x[i] < b.x1 + hw[i]) { const dy = (y[i] + oy[i]) - b.y; const lim = b.h + hh[i]; if (Math.abs(dy) < lim) y[i] += (dy >= 0 ? 1 : -1) * (lim - Math.abs(dy)) * 0.2; } }
      else if (foc) { /* lo que no va con la idea elegida deja libre su constelación */ const dx = x[i] - foc.cx, dy = y[i] - foc.cy; const d = Math.sqrt(dx * dx + dy * dy) || 1; const lim = foc.rout + this.hw[i] + 26; if (d < lim) { const p = (lim - d) * 0.2; x[i] += dx / d * p; y[i] += dy / d * p; } }
      const gm = this._hasDim ? (dm[i] ? 0.7 : 1.5) : 1; vx[i] -= x[i] * gx * a * gm; vy[i] -= y[i] * gy * a * gm; vx[i] *= 0.78; vy[i] *= 0.78; const sp = Math.abs(vx[i]) + Math.abs(vy[i]); const mx = 26 * a + 3; if (sp > mx) { vx[i] *= mx / sp; vy[i] *= mx / sp; }
      x[i] += vx[i]; y[i] += vy[i]; if (sp > mov) mov = sp;
    }
    this._collide(n > 320 ? 3 : 5);
    const calm = this.opt.motion === 'quieto'; this.alpha = Math.max(calm ? 0.03 : 0.1, this.alpha * (calm ? 0.955 : 0.988)); return mov;
  }
  /** las cajas (círculo + nombre) no se pisan: si dos se montan, se separan por el lado corto. Manda sobre las demás fuerzas:
   *  por eso, con la red encajada, se leen todos los nombres. */
  _collide(passes) { const n = this.n, x = this.x, y = this.y, hw = this.hw, hh = this.hh, oy = this.oy, fix = this.fix, kin = this.kin, hasDim = this._hasDim, dm = this.dm;
    for (let pass = 0; pass < passes; pass++) { let any = false;
      for (let i = 0; i < n; i++) { const li = fix[i] || kin[i]; const hwi = hw[i], hhi = hh[i];
        for (let j = i + 1; j < n; j++) { if (hasDim && dm[i] !== dm[j]) continue; const dx = x[j] - x[i]; const ox = hwi + hw[j] - (dx < 0 ? -dx : dx); if (ox <= 0) continue; const cy = (y[j] + oy[j]) - (y[i] + oy[i]); const ov = hhi + hh[j] - (cy < 0 ? -cy : cy); if (ov <= 0) continue; const lj = fix[j] || kin[j]; if (li && lj) continue; any = true;
          const wi = li ? 0 : lj ? 1 : 0.5, wj = lj ? 0 : li ? 1 : 0.5;
          if (ox < ov * 1.2) { const p = ox * 0.9 + 0.2; const sgn = dx >= 0 ? 1 : -1; x[i] -= sgn * p * wi; x[j] += sgn * p * wj; } else { const p = ov * 0.9 + 0.2; const sgn = cy >= 0 ? 1 : -1; y[i] -= sgn * p * wi; y[j] += sgn * p * wj; } } }
      if (!any) break; } }
  wake() { this.asleep = false; this.still = 0; if (!this.raf && !this.dead) this.raf = requestAnimationFrame((t) => this._frame(t)); }
  _frame(now) {
    this.raf = 0; if (this.dead) return; if (document.hidden) return;
    let busy = false;
    if (!this.asleep) { const mov = this._step(); const calm = this.opt.motion === 'quieto';
      /* «vivo» y «calmado» nunca se paran del todo (la red respira); «quieto» se detiene en cuanto se enfría, aunque quede un temblor entre nombres vecinos */
      const rest = calm ? this.alpha <= 0.031 : mov < 0.05; if (rest && !this.drag) { if (++this.still > (calm ? 12 : 50)) this.asleep = true; } else this.still = 0; busy = true; }
    for (let i = 0; i < this.n; i++) { const d = this.tr[i] - this.r[i]; if (Math.abs(d) > 0.05) { this.r[i] += d * 0.14; busy = true; if (this._dirty && !this.nodes[i].dim) { this.hw[i] = Math.max(this.tr[i], this.lw[i] / 2) + padX(this.opt.spread); this.hh[i] = (2 * this.tr[i] + 3 + this.lh[i]) / 2 + padY(this.opt.spread); } } if (this.heat[i] > 0.004) { this.heat[i] *= 0.985; busy = true; } else this.heat[i] = 0; }
    if (this._dirty && !busy) { this._dirty = false; this._measure(); this._rank(); this.asleep = false; }
    if (this.follow > 0 && !this.focus && !this.hi && !this.cam.fly && !this.drag) { /* acompaña el asentamiento: la red nunca se sale del encuadre */ this.follow--; if (this.follow % 6 === 0) { const v = this.view(this.bounds()); if (v) { const c = this.cam; c.k += (v.k - c.k) * 0.22; c.x += (v.x - c.x) * 0.22; c.y += (v.y - c.y) * 0.22; } } busy = true; }
    if (this._camStep(now)) busy = true;
    this._draw(now); if (this.fx.length || this.sparks.length || this.focus || this.chain) busy = true;
    const alive = this.opt.motion !== 'quieto' && this.n > 0;
    if (busy || alive) this.raf = requestAnimationFrame((t) => this._frame(t));
  }

  /* ───────── cámara ───────── */
  resize() { const el = this.cv.parentElement || this.cv; const r = el.getBoundingClientRect(); this.dpr = Math.min(2, window.devicePixelRatio || 1); const w = Math.max(60, r.width), h = Math.max(60, r.height); const first = this.w === 100 && this.h === 100; const dx = (w - this.w) / 2, dy = (h - this.h) / 2; this.w = w; this.h = h; this.cv.width = Math.round(w * this.dpr); this.cv.height = Math.round(h * this.dpr); if (!first) { this.cam.x += dx; this.cam.y += dy; } this.sprites.clear(); this.wake(); }
  bounds(ids = null, f = 1) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; const each = (i) => { const x = this.kin[i] ? this.tx[i] : this.x[i], y = this.kin[i] ? this.ty[i] : this.y[i]; const lw = this.lw[i] * f, lh = this.lh[i] * f, mid = f === 1 ? this.hw[i] : Math.max(this.tr[i], lw / 2) + 4; const L = this.side[i] === 1 ? this.tr[i] : this.side[i] === 2 ? this.tr[i] + 8 * f + lw : mid, Rr = this.side[i] === 2 ? this.tr[i] : this.side[i] === 1 ? this.tr[i] + 8 * f + lw : mid; if (x - L < x0) x0 = x - L; if (x + Rr > x1) x1 = x + Rr; const up = this.side[i] === 4 ? this.tr[i] + 6 + lh : this.tr[i] + 4, dn = this.side[i] === 0 || this.side[i] === 3 ? this.tr[i] + 5 + lh : this.tr[i] + 4; if (y - up < y0) y0 = y - up; if (y + dn > y1) y1 = y + dn; };
    if (ids) for (const i of ids) each(i); else for (let i = 0; i < this.n; i++) each(i); return isFinite(x0) ? { x0, y0, x1, y1 } : null; }
  view(b, { maxK = 1.5, pad = 0 } = {}) { if (!b) return null; const W = this.w - this.pad.l - this.pad.r - pad * 2, H = this.h - this.pad.t - this.pad.b - pad * 2; const k = clamp(Math.min(W / Math.max(1, b.x1 - b.x0), H / Math.max(1, b.y1 - b.y0)), 0.08, maxK); return { k, x: this.pad.l + pad + W / 2 - (b.x0 + b.x1) / 2 * k, y: this.pad.t + pad + H / 2 - (b.y0 + b.y1) / 2 * k }; }
  fit(animate = true, ids = null, opts = {}) { const v = this.view(this.bounds(ids), opts); if (!v) return; if (!ids) { this.userCam = false; } if (!ids) this.follow = Math.max(this.follow || 0, this.asleep ? 0 : 90); if (animate) this.flyTo(v); else { this.cam.k = v.k; this.cam.x = v.x; this.cam.y = v.y; this.cam.fly = null; } this.wake(); }
  flyTo(v, ms = 520) { this.cam.fly = { k0: this.cam.k, x0: this.cam.x, y0: this.cam.y, k1: v.k, x1: v.x, y1: v.y, t0: performance.now(), ms }; this.wake(); }
  _camStep(now) { const c = this.cam; const f = c.fly; if (!f) return false; const p = clamp((now - f.t0) / f.ms, 0, 1); const e = ease(p); /* se interpola el centro del mundo, no la traslación: el vuelo no «patina» al cambiar de escala */
    const k = f.k0 * Math.pow(f.k1 / f.k0, e); const cx0 = (this.w / 2 - f.x0) / f.k0, cy0 = (this.h / 2 - f.y0) / f.k0, cx1 = (this.w / 2 - f.x1) / f.k1, cy1 = (this.h / 2 - f.y1) / f.k1; const cx = cx0 + (cx1 - cx0) * e, cy = cy0 + (cy1 - cy0) * e; c.k = k; c.x = this.w / 2 - cx * k; c.y = this.h / 2 - cy * k; if (p >= 1) c.fly = null; return true; }
  zoomAt(px, py, f) { const c = this.cam; c.fly = null; this.follow = 0; this.userCam = true; const k = clamp(c.k * f, 0.06, 6); c.x = px - (px - c.x) * (k / c.k); c.y = py - (py - c.y) * (k / c.k); c.k = k; this.wake(); }
  toWorld(px, py) { return [(px - this.cam.x) / this.cam.k, (py - this.cam.y) / this.cam.k]; }
  screenOf(id) { const i = typeof id === 'number' ? id : this.byId.get(id); if (i === undefined || i < 0) return null; return { x: this.x[i] * this.cam.k + this.cam.x, y: this.y[i] * this.cam.k + this.cam.y }; }

  /* ───────── constelación (una idea y todo lo que va con ella) ───────── */
  select(id, { fly = true } = {}) { const i = id == null || id === -1 ? -1 : typeof id === 'number' ? id : (this.byId.has(id) ? this.byId.get(id) : -1); this.chain = null; this.hi = null;
    if (i < 0) { this.sel = -1; this._release(); if (fly && this.n) setTimeout(() => { if (this.sel < 0 && !this.chain && !this.dead) this.fit(true); }, 380); this.wake(); return; }
    this.sel = i; this._focus(i, fly); this.wake(); }
  _hold(i) { if (!this.home.has(i)) this.home.set(i, [this.x[i], this.y[i]]); }
  _retarget(mine) { for (const [j, p] of this.home) if (!mine.has(j)) { if (j < this.n) { this.tx[j] = p[0]; this.ty[j] = p[1]; this.kin[j] = 2; this.side[j] = 0; } this.home.delete(j); } }
  _release() { for (const [i, p] of this.home) { if (i >= this.n) continue; this.tx[i] = p[0]; this.ty[i] = p[1]; this.kin[i] = 2; this.side[i] = 0; } for (let i = 0; i < this.n; i++) this.side[i] = 0; this.home = new Map(); this.focus = null; this.alpha = Math.max(this.alpha, 0.35); this.asleep = false; }
  _focus(i, fly) {
    /* quien estaba colocado por una constelación anterior y ya no pertenece a esta vuelve a su sitio */
    const S = this.opt.spread; const w = new Map(); for (const e of this.edges) { if (e.a === i) w.set(e.b, Math.max(w.get(e.b) || 0, e.w)); else if (e.b === i) w.set(e.a, Math.max(w.get(e.a) || 0, e.w)); }
    const nb = [...w.keys()].sort((p, q) => w.get(q) - w.get(p)); const mine = new Set([i, ...nb]);
    this._retarget(mine);
    this._hold(i); const cx = this.kin[i] ? this.tx[i] : this.x[i], cy = this.kin[i] ? this.ty[i] : this.y[i]; this.tx[i] = cx; this.ty[i] = cy; this.kin[i] = 1; this.side[i] = 0;
    /* anillos: cada idea necesita un arco según su nombre (a los lados, el alto de una línea; arriba y abajo, su ancho) */
    const need = (j, th) => Math.abs(Math.cos(th)) * (this.lh[j] + 9 * S) + Math.abs(Math.sin(th)) * (Math.max(this.lw[j], 2 * this.tr[j]) + 16 * S) + 2 * this.tr[j] * 0.35;
    const rings = []; let start = 0; let R = Math.max(118, this.tr[i] + 96) * S;
    while (start < nb.length) { let m = nb.length - start; for (;;) { let sum = 0; for (let q = 0; q < m; q++) sum += need(nb[start + q], -Math.PI / 2 + (q / m) * Math.PI * 2); if (sum <= 2 * Math.PI * R * 0.94 || m <= 1) break; m--; if (m < Math.min(7, nb.length - start)) { R += 26; m = nb.length - start; } }
      rings.push({ R, ids: nb.slice(start, start + m) }); start += m; R += 104 * S; }
    let rout = this.tr[i] + 40;
    for (const ring of rings) { /* en el orden en que ya estaban alrededor: nadie cruza el dibujo */ const ids = ring.ids.slice().sort((p, q) => Math.atan2(this.y[p] - cy, this.x[p] - cx) - Math.atan2(this.y[q] - cy, this.x[q] - cx)); const m = ids.length; const th0 = m ? Math.atan2(this.y[ids[0]] - cy, this.x[ids[0]] - cx) : 0;
      /* reparto proporcional a lo que necesita cada una */ let total = 0; const nd = ids.map((j, q) => { const v = need(j, th0 + (q / m) * Math.PI * 2); total += v; return v; }); let acc = 0;
      ids.forEach((j, q) => { const th = th0 + ((acc + nd[q] / 2) / total) * Math.PI * 2; acc += nd[q]; this._hold(j); this.tx[j] = cx + Math.cos(th) * ring.R; this.ty[j] = cy + Math.sin(th) * ring.R; this.kin[j] = 1; const c = Math.cos(th), s = Math.sin(th); this.side[j] = Math.abs(c) > 0.42 ? (c > 0 ? 1 : 2) : (s > 0 ? 3 : 4); });
      rout = Math.max(rout, ring.R + 16); }
    this.focus = { i, cx, cy, rout, ring: nb, w }; this.alpha = Math.max(this.alpha, 0.5); this.asleep = false;
    if (fly) { const ids = [i, ...nb]; this.flyTo(this.view(this.bounds(ids), { maxK: 1.25, pad: 14 }) || this.cam); }
  }
  /** una cadena de ideas en fila (camino) */
  showPath(ids, { fly = true } = {}) { const idx = (ids || []).map((id) => (typeof id === 'number' ? id : this.byId.get(id))).filter((i) => i !== undefined && i >= 0); this.sel = -1; this.hi = null; if (idx.length < 2) { this.chain = null; this._release(); this.wake(); return; } this._retarget(new Set(idx)); this.chain = idx; this._line(fly); this.wake(); }
  _line(fly) { const idx = this.chain; const S = this.opt.spread; let cx = 0, cy = 0; for (const i of idx) { cx += this.x[i]; cy += this.y[i]; } cx /= idx.length; cy /= idx.length; const gaps = []; let total = 0; for (let q = 0; q < idx.length - 1; q++) { const g = Math.max(150 * S, this.lw[idx[q]] / 2 + this.lw[idx[q + 1]] / 2 + 54 * S); gaps.push(g); total += g; }
    let px = cx - total / 2; idx.forEach((i, q) => { this._hold(i); this.tx[i] = px; this.ty[i] = cy + (q % 2 ? 16 : -16) * (idx.length > 4 ? 1 : 0); this.kin[i] = 1; this.side[i] = 3; px += gaps[q] || 0; });
    this.focus = { i: -1, cx, cy, rout: 0, band: { x0: cx - total / 2 - 60, x1: cx + total / 2 + 60, y: cy, h: 74 }, ring: idx, w: new Map() }; this.alpha = Math.max(this.alpha, 0.5); this.asleep = false; if (fly) this.flyTo(this.viewOf(idx, { maxK: 1.3, pad: 30 }) || this.cam); }
  /** resaltar varias ideas (búsqueda, vista del agente) */
  highlight(ids, { fly = true } = {}) { const set = new Set((ids || []).map((id) => (typeof id === 'number' ? id : this.byId.get(id))).filter((i) => i !== undefined && i >= 0)); this.hi = set.size ? set : null; if (this.hi && fly) { const b = this.bounds(this.hi); if (b) { const v = this.view(b, { maxK: set.size === 1 ? 1.25 : 1.4, pad: set.size === 1 ? 120 : 60 }); this.flyTo(v, 420); } } this.wake(); }
  setCluster(c) { this.cluster = c == null ? -1 : c; this.wake(); }

  /* ───────── dibujo ───────── */
  _lit(i) { if (this.focus) return this.focus.i === i || this.kin[i] === 1; if (this.hi) return this.hi.has(i); if (this.cluster >= 0) return this.nodes[i].c === this.cluster; if (this.hover >= 0) return i === this.hover || this.adj[this.hover].indexOf(i) >= 0; return true; }
  _sprite(i, scale) { const nd = this.nodes[i]; const b = scale >= 1.25 ? 2 : scale >= 0.8 ? 1 : 0; const key = nd._text + '|' + Math.round(nd._fs * 4) + '|' + (nd._bold ? 1 : 0) + '|' + b; let s = this.sprites.get(key); if (s) return s;
    const os = (b === 2 ? 1.6 : b === 1 ? 1.15 : 0.85) * this.dpr; const fs = nd._fs * os; const cv = document.createElement('canvas'); const padx = Math.ceil(4 * os), pady = Math.ceil(3 * os); cv.width = Math.ceil(nd._w * os) + padx * 2; cv.height = Math.ceil(nd._fs * 1.3 * os) + pady * 2; const c = cv.getContext('2d');
    c.font = `${nd._bold ? 700 : 600} ${fs}px ${FONT}`; c.textBaseline = 'top'; c.lineJoin = 'round'; c.lineWidth = Math.max(2, 3.2 * os); c.strokeStyle = this.halo; c.strokeText(nd._text, padx, pady); c.fillStyle = this.ink; c.fillText(nd._text, padx, pady);
    s = { cv, w: cv.width / os, h: cv.height / os, px: padx / os, py: pady / os }; if (this.sprites.size > 1400) this.sprites.clear(); this.sprites.set(key, s); return s; }
  _draw(now) {
    const c = this.ctx, n = this.n, k = this.cam.k, tx = this.cam.x, ty = this.cam.y, W = this.w, H = this.h; c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.clearRect(0, 0, W, H); this.rects.length = 0; if (!n) return;
    const t = now - this.t0; const amb = this.opt.motion === 'vivo' ? 1.5 : this.opt.motion === 'calmado' ? 0.6 : 0; const rs = k <= 1 ? k : Math.pow(k, 0.6); const ls = k <= 1 ? Math.max(k, LMIN) : Math.min(Math.pow(k, 0.35), 1.5); const sx = this.sx, sy = this.sy, sr = this.sr, al = this.al;
    const dimming = !!(this.focus || this.hi || this.cluster >= 0 || this.hover >= 0);
    for (let i = 0; i < n; i++) { const still = this.kin[i] === 1 || this.fix[i] || i === this.drag?.node; const ax = still ? 0 : Math.sin(t * 0.0011 + this.ph[i]) * amb, ay = still ? 0 : Math.cos(t * 0.00093 + this.ph[i] * 1.7) * amb; sx[i] = this.x[i] * k + tx + ax; sy[i] = this.y[i] * k + ty + ay; const hb = this.heat[i] > 0.02 ? 1 + 0.07 * this.heat[i] * (1 + Math.sin(t * 0.012 + this.ph[i])) : 1; sr[i] = Math.max(1.6, this.r[i] * rs * hb); const want = (dimming ? (this._lit(i) ? 1 : 0.13) : 1) * (this.nodes[i].dim && !(this.focus && this.kin[i] === 1) && i !== this.hover ? 0.24 : 1); al[i] += (want - al[i]) * 0.2; }
    /* temas: una mancha suave por cada uno */
    if (this.opt.hulls && !this.focus && this.clusters.length && n >= 8) { const groups = new Map(); for (let i = 0; i < n; i++) { const cl = this.nodes[i].c; if (cl < 0) continue; let g = groups.get(cl); if (!g) groups.set(cl, (g = [])); g.push(i); }
      c.lineJoin = 'round'; for (const [cl, ids] of groups) { if (ids.length < 3) continue; const pts = ids.map((i) => [sx[i], sy[i] + (this.lh[i] * ls) / 2]); const hull = convex(pts); if (hull.length < 3) continue; const on = this.cluster < 0 || this.cluster === cl; c.globalAlpha = (this.night ? 0.085 : 0.06) * (on ? 1 : 0.25) * (this.hi ? 0.4 : 1); c.fillStyle = this.pal[cl % this.pal.length]; { let gx = 0, gy = 0; for (const p of hull) { gx += p[0]; gy += p[1]; } gx /= hull.length; gy /= hull.length; const padH = clamp(38 * rs, 14, 60); const ex = hull.map((p) => { const dx = p[0] - gx, dy = p[1] - gy; const d = Math.sqrt(dx * dx + dy * dy) || 1; return [p[0] + dx / d * padH, p[1] + dy / d * padH]; }); const m = ex.length; c.beginPath(); c.moveTo((ex[0][0] + ex[1][0]) / 2, (ex[0][1] + ex[1][1]) / 2); for (let q = 1; q <= m; q++) { const a1 = ex[q % m], a2 = ex[(q + 1) % m]; c.quadraticCurveTo(a1[0], a1[1], (a1[0] + a2[0]) / 2, (a1[1] + a2[1]) / 2); } c.closePath(); c.fill(); }
        if (ls <= LMIN + 0.02 && this.clusters[cl] && on) { /* lejos: el nombre del tema */ let mx = 0, my = Infinity; for (const p of hull) { mx += p[0]; if (p[1] < my) my = p[1]; } mx /= hull.length; c.globalAlpha = this.night ? 0.42 : 0.36; c.font = `800 ${clamp(15 / Math.max(0.3, k) * 0.3 + 8, 10, 15)}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'bottom'; const name = String(this.clusters[cl].label || '').toUpperCase(); c.fillStyle = this.pal[cl % this.pal.length]; c.fillText(name, mx, my - 4); c.textAlign = 'left'; } } }
    /* uniones */
    c.lineCap = 'round'; const foc = this.focus; const fi = foc ? foc.i : -1;
    const batches = new Map(); for (const e of this.edges) { const a = e.a, b = e.b; if ((sx[a] < -40 && sx[b] < -40) || (sx[a] > W + 40 && sx[b] > W + 40) || (sy[a] < -40 && sy[b] < -40) || (sy[a] > H + 40 && sy[b] > H + 40)) continue; const m = Math.min(al[a], al[b]); if (foc && (a === fi || b === fi)) continue; const ca = this.nodes[a].c, cb = this.nodes[b].c; const col = ca === cb && ca >= 0 ? this.pal[ca % this.pal.length] : this.muted; const key = col + '|' + (m > 0.6 ? (e.w > 0.34 ? 'b' : 'a') : 'z'); let p = batches.get(key); if (!p) batches.set(key, (p = { col, lvl: m > 0.6 ? (e.w > 0.34 ? 2 : 1) : 0, path: new Path2D() })); p.path.moveTo(sx[a], sy[a]); p.path.lineTo(sx[b], sy[b]); }
    for (const p of batches.values()) { c.strokeStyle = p.col; c.globalAlpha = p.lvl === 2 ? 0.42 : p.lvl === 1 ? 0.2 : 0.045; c.lineWidth = clamp((p.lvl === 2 ? 2 : 1.1) * Math.sqrt(rs), 0.6, 2.6); c.stroke(p.path); }
    if (foc && fi >= 0) { for (const j of foc.ring) { if (j >= n) continue; const w = foc.w.get(j) || 0.2; const col = this.color(j); const mx = (sx[fi] + sx[j]) / 2, my = (sy[fi] + sy[j]) / 2; const dx = sx[j] - sx[fi], dy = sy[j] - sy[fi]; const bx = mx - dy * 0.08, by = my + dx * 0.08; c.globalAlpha = 0.34 + Math.min(0.5, w * 0.9); c.strokeStyle = col; c.lineWidth = clamp((1 + w * 4.5) * Math.sqrt(rs), 1, 6); c.beginPath(); c.moveTo(sx[fi], sy[fi]); c.quadraticCurveTo(bx, by, sx[j], sy[j]); c.stroke();
        if (amb > 0) { /* el pulso que recorre la unión: más rápido cuanto más fuerte */ const p = ((t * (0.00028 + w * 0.00042)) + this.ph[j]) % 1; const u = 1 - p; const qx = u * u * sx[fi] + 2 * u * p * bx + p * p * sx[j], qy = u * u * sy[fi] + 2 * u * p * by + p * p * sy[j]; c.globalAlpha = 0.95 * Math.sin(p * Math.PI); c.fillStyle = col; c.beginPath(); c.arc(qx, qy, clamp(2 + w * 2.6, 2, 4.4), 0, 6.2832); c.fill(); } } }
    if (this.chain) { const ch = this.chain; c.globalAlpha = 0.9; c.strokeStyle = this.accent; c.lineWidth = 5; c.beginPath(); ch.forEach((i, q) => { if (!q) c.moveTo(sx[i], sy[i]); else c.lineTo(sx[i], sy[i]); }); c.stroke(); c.setLineDash([2, 14]); c.lineDashOffset = -(t * 0.05) % 16; c.strokeStyle = this.ink; c.lineWidth = 2.2; c.globalAlpha = 0.85; c.stroke(); c.setLineDash([]); }
    /* pulsos en vivo entre ideas dichas juntas */
    for (let q = this.sparks.length - 1; q >= 0; q--) { const s = this.sparks[q]; const p = (now - s.t) / 900; if (p >= 1 || s.a >= n || s.b >= n) { this.sparks.splice(q, 1); continue; } c.globalAlpha = 0.5 * (1 - p); c.strokeStyle = this.accent; c.lineWidth = 2; c.beginPath(); c.moveTo(sx[s.a], sy[s.a]); c.lineTo(sx[s.b], sy[s.b]); c.stroke(); const e2 = ease(p); c.globalAlpha = 1 - p * 0.5; c.fillStyle = this.accent; c.beginPath(); c.arc(sx[s.a] + (sx[s.b] - sx[s.a]) * e2, sy[s.a] + (sy[s.b] - sy[s.a]) * e2, 3.4, 0, 6.2832); c.fill(); }
    /* ondas de las ideas que acaban de decirse */
    for (let q = this.fx.length - 1; q >= 0; q--) { const f = this.fx[q]; const p = (now - f.t) / 1300; if (p >= 1 || f.i >= n) { this.fx.splice(q, 1); continue; } const i = f.i; c.globalAlpha = 0.7 * (1 - p); c.strokeStyle = f.color || this.color(i); c.lineWidth = 2.4 * (1 - p) + 0.6; c.beginPath(); c.arc(sx[i], sy[i], sr[i] + 4 + 34 * ease(p), 0, 6.2832); c.stroke(); }
    /* ideas */
    for (let i = 0; i < n; i++) { const x = sx[i], y = sy[i], r = sr[i]; if (x < -r - 30 || x > W + r + 30 || y < -r - 30 || y > H + r + 30) continue; const nd = this.nodes[i]; const col = this.color(i); const a = al[i];
      if (this.heat[i] > 0.03) { const g = c.createRadialGradient(x, y, r * 0.6, x, y, r + 16 + 14 * this.heat[i]); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); c.globalAlpha = Math.min(0.55, this.heat[i] * 0.5) * a; c.fillStyle = g; c.beginPath(); c.arc(x, y, r + 16 + 14 * this.heat[i], 0, 6.2832); c.fill(); }
      c.globalAlpha = a * (nd.ghost ? 0.8 : 1); c.fillStyle = col; c.beginPath(); if (nd.t === 'tag' || nd.t === 'wl') { c.moveTo(x, y - r * 1.15); c.lineTo(x + r * 1.15, y); c.lineTo(x, y + r * 1.15); c.lineTo(x - r * 1.15, y); c.closePath(); } else c.arc(x, y, r, 0, 6.2832); c.fill();
      if (nd.ghost) { c.globalAlpha = a; c.strokeStyle = this.bg; c.lineWidth = Math.max(1, r * 0.34); c.beginPath(); c.arc(x, y, r * 0.5, 0, 6.2832); c.stroke(); }
      else if (nd.t === 'p' && r > 5) { c.globalAlpha = a * 0.9; c.strokeStyle = this.panel; c.lineWidth = 1.4; c.beginPath(); c.arc(x, y, Math.max(1, r - 2.6), 0, 6.2832); c.stroke(); }
      if (nd.tool) { c.globalAlpha = a; c.strokeStyle = this.ink; c.lineWidth = 1.4; c.setLineDash([3, 3]); c.beginPath(); c.arc(x, y, r + 2.5, 0, 6.2832); c.stroke(); c.setLineDash([]); }
      if (i === this.sel || (this.chain && this.chain.indexOf(i) >= 0)) { c.globalAlpha = 1; c.strokeStyle = this.ink; c.lineWidth = 2.2; c.beginPath(); c.arc(x, y, r + 3.4, 0, 6.2832); c.stroke(); }
      else if (nd.pin) { c.globalAlpha = a; c.strokeStyle = this.accent; c.lineWidth = 2.6; c.beginPath(); c.arc(x, y, r + 3, 0, 6.2832); c.stroke(); }
      if (this.fix[i] && i !== this.sel) { c.globalAlpha = a; c.fillStyle = this.ink; c.beginPath(); c.arc(x + r * 0.72, y - r * 0.72, 2.3, 0, 6.2832); c.fill(); }
    }
    /* nombres: los de más peso primero; ninguno pisa a otro (y si la red se ha separado bien, caben todos) */
    const mode = this.opt.labels; const placed = this._placed || (this._placed = []); placed.length = 0;
    /* ¿cuánto pisa este rectángulo a los nombres ya colocados? (fracción de su área) */
    const test = (x0, y0, x1, y1) => { let worst = 0; const area = Math.max(1, (x1 - x0) * (y1 - y0)); for (let q = 0; q < placed.length; q += 4) { const ix = Math.min(x1, placed[q + 2]) - Math.max(x0, placed[q]); if (ix <= 0) continue; const iy = Math.min(y1, placed[q + 3]) - Math.max(y0, placed[q + 1]); if (iy <= 0) continue; const f = ix * iy / area; if (f > worst) { worst = f; if (worst > 0.5) break; } } return worst; };
    const mark = (x0, y0, x1, y1) => { placed.push(x0, y0, x1, y1); };
    const mainN = Math.max(10, Math.round(n * 0.22)); const tight = ls <= LMIN + 0.001 && k < LMIN; let rank = 0;
    const put = (i, forced) => { const nd = this.nodes[i]; const x = sx[i], y = sy[i], r = sr[i]; if (x < -160 || x > W + 160 || y < -40 || y > H + 40) { this.la[i] = 0; return; }
      const scale = ls * (forced && k < 1 ? Math.max(1, 0.9 / ls) : 1); const w = nd._w * scale, h = this.lh[i] * scale; let lx, ly; const sd = this.side[i];
      if (sd === 1) { lx = x + r + 6; ly = y - h / 2; } else if (sd === 2) { lx = x - r - 6 - w; ly = y - h / 2; } else if (sd === 4) { lx = x - w / 2; ly = y - r - 4 - h; } else { lx = x - w / 2; ly = y + r + 3; }
      let show = forced || (mode === 'all' && !nd.dim); if (!show && !(nd.dim && !forced)) { if (mode === 'main' && rank >= mainN) show = false; else { const ov = test(lx + 1, ly + 1, lx + w - 1, ly + h - 1); show = ov < (tight ? 0.04 : 0.16); } }
      const target = show ? 1 : 0; this.la[i] += (target - this.la[i]) * 0.22; if (this.la[i] < 0.03) return; if (show) mark(lx - 1, ly, lx + w + 1, ly + h);
      const s = this._sprite(i, scale); c.globalAlpha = this.la[i] * (forced ? 1 : Math.max(0.2, al[i])); c.drawImage(s.cv, lx - s.px * scale, ly - s.py * scale, s.w * scale, s.h * scale); this.rects.push(i, lx, ly, lx + w, ly + h); };
    const forcedSet = new Set(); if (this.focus) { if (fi >= 0) forcedSet.add(fi); for (const j of this.focus.ring) forcedSet.add(j); } if (this.hi) for (const j of this.hi) forcedSet.add(j); if (this.hover >= 0) forcedSet.add(this.hover); if (this.sel >= 0) forcedSet.add(this.sel);
    for (const i of forcedSet) if (i < n) put(i, true);
    for (const i of this.order) { if (i >= n || forcedSet.has(i)) continue; put(i, false); rank++; }
    c.globalAlpha = 1;
  }

  /* ───────── manos ───────── */
  hit(px, py) { let best = -1, bd = 1e9; for (let i = 0; i < this.n; i++) { const dx = px - this.sx[i], dy = py - this.sy[i]; const r = Math.max(11, this.sr[i] + 5); const d = dx * dx + dy * dy; if (d <= r * r && d < bd) { bd = d; best = i; } } if (best >= 0) return best; const R = this.rects; for (let q = 0; q < R.length; q += 5) if (px >= R[q + 1] - 2 && px <= R[q + 3] + 2 && py >= R[q + 2] - 2 && py <= R[q + 4] + 2) return R[q]; return -1; }
  _wire() { const cv = this.cv; this._ev = []; const on = (t, type, fn, o) => { t.addEventListener(type, fn, o); this._ev.push([t, { type, fn }, o]); }; const pts = new Map(); let pinch = null, press = 0;
    const local = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    on(cv, 'wheel', (e) => { e.preventDefault(); const [x, y] = local(e); this.zoomAt(x, y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0016))); }, { passive: false });
    on(cv, 'pointerdown', (e) => { if (e.pointerType === 'mouse' && e.button !== 0) return;   /* el botón derecho solo abre el menú: no elige ni arrastra */
      try { cv.setPointerCapture(e.pointerId); } catch {} const [x, y] = local(e); pts.set(e.pointerId, [x, y]); this.cam.fly = null; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: this.cam.k }; this.drag = null; clearTimeout(press); return; }
      const i = this.hit(x, y); this.follow = 0; this.drag = { x, y, cx: this.cam.x, cy: this.cam.y, node: i, moved: false, t: performance.now() }; cv.classList.add('drag'); clearTimeout(press); if (i >= 0 && e.pointerType !== 'mouse') press = setTimeout(() => { if (this.drag && !this.drag.moved) { const d = this.drag; this.drag = null; cv.classList.remove('drag'); this.hooks.onMenu && this.hooks.onMenu(this.nodes[d.node].id, e.clientX, e.clientY); } }, 560); });
    on(cv, 'pointermove', (e) => { const [x, y] = local(e); if (pts.has(e.pointerId)) pts.set(e.pointerId, [x, y]);
      if (pinch && pts.size >= 2) { const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); this.zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (pinch.k * d / Math.max(1, pinch.d)) / this.cam.k); return; }
      const d = this.drag; if (d) { const dx = x - d.x, dy = y - d.y; if (!d.moved && Math.hypot(dx, dy) > 5) { d.moved = true; clearTimeout(press); } if (!d.moved) return;
        if (d.node >= 0) { const [wx, wy] = this.toWorld(x, y); const i = d.node; if (this.kin[i] === 1) { this.tx[i] = wx; this.ty[i] = wy; if (this.focus && this.focus.i === i) { this.focus.cx = wx; this.focus.cy = wy; } } else { this.kin[i] = 0; this.fix[i] = 1; } this.x[i] = wx; this.y[i] = wy; this.vx[i] = this.vy[i] = 0; this.alpha = Math.max(this.alpha, 0.55); this.asleep = false; }
        else { this.cam.x = d.cx + dx; this.cam.y = d.cy + dy; this.userCam = true; } this.wake(); return; }
      if (e.pointerType === 'mouse') { const i = this.hit(x, y); if (i !== this.hover) { this.hover = i; cv.classList.toggle('over', i >= 0); this.hooks.onHover && this.hooks.onHover(i >= 0 ? this.nodes[i] : null, e.clientX, e.clientY); this.wake(); } } });
    const up = (e) => { clearTimeout(press); pts.delete(e.pointerId); if (pts.size < 2) pinch = null; const d = this.drag; if (!d) return; this.drag = null; cv.classList.remove('drag'); if (d.moved) { if (d.node >= 0) this.hooks.onMoved && this.hooks.onMoved(this.nodes[d.node].id); return; } if (d.node >= 0) this.hooks.onPick && this.hooks.onPick(this.nodes[d.node].id, e); else this.hooks.onBackground && this.hooks.onBackground(e); };
    on(cv, 'pointerup', up); on(cv, 'pointercancel', (e) => { clearTimeout(press); pts.delete(e.pointerId); pinch = null; this.drag = null; cv.classList.remove('drag'); });
    on(cv, 'pointerleave', () => { if (this.hover >= 0) { this.hover = -1; cv.classList.remove('over'); this.hooks.onHover && this.hooks.onHover(null); this.wake(); } });
    on(cv, 'dblclick', (e) => { const [x, y] = local(e); const i = this.hit(x, y); if (i >= 0) { if (this.fix[i]) { this.fix[i] = 0; this.alpha = Math.max(this.alpha, 0.5); this.asleep = false; this.wake(); } this.hooks.onOpen && this.hooks.onOpen(this.nodes[i].id); } else this.zoomAt(x, y, 1.6); });
    on(cv, 'contextmenu', (e) => { const [x, y] = local(e); const i = this.hit(x, y); if (i >= 0) { e.preventDefault(); this.hooks.onMenu && this.hooks.onMenu(this.nodes[i].id, e.clientX, e.clientY); } });
  }
}
/* envolvente convexa (cadena monótona) */
function convex(pts) { if (pts.length < 3) return pts; const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); const lo = []; for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); } const up = []; for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); } lo.pop(); up.pop(); return lo.concat(up); }
export default Brain;

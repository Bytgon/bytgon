// assets/memoria/graph-worker.js — Bytgon Memoria 2 (v205) · disposición de la red de ideas, fuera del hilo de la página.
// Recibe nodos (radio, tema) y aristas (i, j, peso) y devuelve posiciones por tandas, de modo que la red se ve asentarse sin que
// la interfaz pierda un solo fotograma. Determinista: los mismos datos dan siempre el mismo dibujo (no hay azar).
// Fuerzas: repulsión entre todos (con rejilla cuando hay muchos nodos), muelles en las aristas, cohesión de cada tema alrededor de
// su centro, gravedad suave hacia el origen y separación para que ni los círculos ni sus etiquetas se pisen.
let job = 0;
self.onmessage = (e) => { const m = e.data || {}; if (m.type === 'layout') layout(m); else if (m.type === 'cancel') job++; };

function layout({ id, nodes, edges, seed = null, iterations = 320, spread = 1, aspect = 1.6 }) {
  const my = ++job; const n = nodes.length; const x = new Float32Array(n), y = new Float32Array(n), vx = new Float32Array(n), vy = new Float32Array(n);
  const rad = new Float32Array(n), ext = new Float32Array(n); const cl = new Int32Array(n);
  let nc = 0; for (let i = 0; i < n; i++) { rad[i] = nodes[i].r || 6; ext[i] = rad[i] + 6 + Math.min(70, (nodes[i].len || 6) * 3.1); cl[i] = nodes[i].c == null ? -1 : nodes[i].c; if (cl[i] + 1 > nc) nc = cl[i] + 1; }
  /* posiciones de partida: los temas en círculo (el mayor en el centro), cada idea en espiral alrededor del suyo */
  const size = new Float32Array(nc + 1); for (let i = 0; i < n; i++) size[cl[i] < 0 ? nc : cl[i]]++;
  /* la red se calcula redonda y se estira hacia donde hay sitio (apaisada en un portátil, vertical en un teléfono). El estirado es
     un factor fijo: no hay bamboleo entre tandas y las etiquetas, que son anchas, ganan aire justo donde lo necesitan. */
  const asp = Math.max(0.6, Math.min(1.9, aspect || 1.5)); const ax = Math.sqrt(asp), ay = 1 / ax;
  const cx = new Float32Array(nc + 1), cy = new Float32Array(nc + 1); const R = 90 * Math.sqrt(n) * spread * 0.55;
  for (let c = 0; c <= nc; c++) { if (c === 0 && nc > 0) { cx[c] = 0; cy[c] = 0; continue; } const a = (c / Math.max(1, nc)) * Math.PI * 2 - Math.PI / 2; const rr = c === nc ? R * 1.25 : R * (0.75 + 0.25 * (c % 2)); cx[c] = Math.cos(a) * rr; cy[c] = Math.sin(a) * rr; }
  const count = new Int32Array(nc + 1);
  for (let i = 0; i < n; i++) { if (seed && seed[i * 2] === seed[i * 2] && seed[i * 2] !== undefined && seed.length >= n * 2) { x[i] = seed[i * 2] / ax; y[i] = seed[i * 2 + 1] / ay; continue; } const c = cl[i] < 0 ? nc : cl[i]; const k = count[c]++; const a = k * 2.399963; const d = 16 * Math.sqrt(k + 0.5) * spread + rad[i]; x[i] = cx[c] + Math.cos(a) * d; y[i] = cy[c] + Math.sin(a) * d; }
  const deg = new Float32Array(n); for (const [a, b, w] of edges) { deg[a] += w; deg[b] += w; }
  const REP = 2600 * spread * spread, LINK = 70 * spread, total = iterations; let it = 0;
  const useGrid = n > 260; const CELL = 190 * spread;
  const step = () => {
    if (my !== job) return;
    const batch = n > 300 ? 6 : 12;
    for (let b = 0; b < batch && it < total; b++, it++) {
      const alpha = Math.pow(1 - it / total, 1.6) * 0.9 + 0.02;
      /* repulsión */
      if (!useGrid) { for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) repel(i, j, alpha); }
      else { const grid = new Map(); for (let i = 0; i < n; i++) { const k = ((x[i] / CELL) | 0) * 73856093 ^ ((y[i] / CELL) | 0) * 19349663; let g = grid.get(k); if (!g) { g = []; grid.set(k, g); } g.push(i); }
        for (let i = 0; i < n; i++) { const gx = (x[i] / CELL) | 0, gy = (y[i] / CELL) | 0; for (let ax = gx - 1; ax <= gx + 1; ax++) for (let ay = gy - 1; ay <= gy + 1; ay++) { const g = grid.get(ax * 73856093 ^ ay * 19349663); if (!g) continue; for (let q = 0; q < g.length; q++) { const j = g[q]; if (j > i) repel(i, j, alpha); } } } }
      /* muelles */
      for (let e = 0; e < edges.length; e++) { const a = edges[e][0], bb = edges[e][1], w = edges[e][2]; let dx = x[bb] - x[a], dy = y[bb] - y[a]; const d = Math.sqrt(dx * dx + dy * dy) || 0.01; const want = LINK + rad[a] + rad[bb]; const f = (d - want) / d * 0.06 * Math.min(1.6, 0.5 + w * 2.2) * alpha; dx *= f; dy *= f; const ka = 1 / (1 + deg[a] * 0.6), kb = 1 / (1 + deg[bb] * 0.6); vx[a] += dx * (0.4 + ka); vy[a] += dy * (0.4 + ka); vx[bb] -= dx * (0.4 + kb); vy[bb] -= dy * (0.4 + kb); }
      /* cohesión de cada tema + gravedad */
      const sx = new Float32Array(nc + 1), sy = new Float32Array(nc + 1); for (let i = 0; i < n; i++) { const c = cl[i] < 0 ? nc : cl[i]; sx[c] += x[i]; sy[c] += y[i]; }
      for (let i = 0; i < n; i++) { const c = cl[i] < 0 ? nc : cl[i]; if (cl[i] >= 0 && size[c] > 1) { vx[i] += (sx[c] / size[c] - x[i]) * 0.012 * alpha; vy[i] += (sy[c] / size[c] - y[i]) * 0.012 * alpha; } vx[i] -= x[i] * 0.004 * alpha; vy[i] -= y[i] * 0.004 * alpha; }
      for (let i = 0; i < n; i++) { vx[i] *= 0.78; vy[i] *= 0.78; const sp = Math.sqrt(vx[i] * vx[i] + vy[i] * vy[i]); const mx = 60 * alpha + 4; if (sp > mx) { vx[i] *= mx / sp; vy[i] *= mx / sp; } x[i] += vx[i]; y[i] += vy[i]; }
    }
    const pos = new Float32Array(n * 2); for (let i = 0; i < n; i++) { pos[i * 2] = x[i] * ax; pos[i * 2 + 1] = y[i] * ay; }
    self.postMessage({ type: it >= total ? 'done' : 'tick', id, pos, progress: it / total }, [pos.buffer]);
    if (it < total) setTimeout(step, 0);
  };
  function repel(i, j, alpha) {
    let dx = x[j] - x[i], dy = y[j] - y[i]; let d2 = dx * dx + dy * dy; if (d2 < 0.01) { dx = (i % 7) - 3 + 0.1; dy = (j % 5) - 2 + 0.1; d2 = dx * dx + dy * dy; }
    const d = Math.sqrt(d2); const min = (ext[i] + ext[j]) * 0.5 + 6; let f = REP / d2 * alpha; if (d < min) f += (min - d) * 0.22;
    const fx = dx / d * f, fy = dy / d * f; vx[i] -= fx; vy[i] -= fy; vx[j] += fx; vy[j] += fy;
  }
  step();
}

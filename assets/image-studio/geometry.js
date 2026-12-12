// assets/image-studio/geometry.js — Bytgon Image Studio 2 · geometría vectorial con Paper.js 0.17 (MIT), isomorfo.
// Se construye con un PaperScope ya inicializado (navegador: import del vendor; Node: lib/vendor/paper). Expone el
// contexto `geometry` que usan las OPS del modelo: booleanas, contorno de trazo, offset, simplificar, suavizar,
// forma→trazado (incluidas booleanas anidadas), punto más cercano y longitud (texto en trazado, imán a trazados).
import { shapeToPathD, BOOL_OPS } from './model.js?v=255';

export function makeGeometry(paper) {
  const scope = paper; // PaperScope con setup hecho
  const item = (d) => { const p = new scope.CompoundPath({ pathData: d, insert: false }); p.fillRule = 'nonzero'; return p; };
  const out = (it) => { if (!it) return ''; const d = it.pathData || ''; try { it.remove(); } catch {} return d; };
  const combine = (a, b, op) => { const m = { union: 'unite', subtract: 'subtract', intersect: 'intersect', exclude: 'exclude' }[op] || 'unite'; const r = a[m](b, { insert: false }); try { a.remove(); b.remove(); } catch {} return r; };
  const G = {
    kind: 'paper',
    /** Trazado SVG de una capa en coordenadas del mundo (formas, trazados, booleanas y grupos recursivos). Texto → null */
    layerToPathD(L) {
      if (!L || L.hidden && L.type !== 'bool') { /* las capas ocultas dentro de una booleana no cuentan */ }
      if (L.type === 'bool' && L.children) { const ds = L.children.filter((c) => !c.hidden).map((c) => G.layerToPathD(c)).filter(Boolean); if (!ds.length) return ''; return G.boolean(ds, BOOL_OPS.includes(L.props.op) ? L.props.op : 'union'); }
      if ((L.type === 'group' || L.type === 'frame' || L.type === 'mask') && L.children) { const ds = L.children.filter((c) => !c.hidden).map((c) => G.layerToPathD(c)).filter(Boolean); if (!ds.length) return L.type === 'frame' ? shapeToPathD({ ...L, type: 'rect', props: { r: L.props.r || [0, 0, 0, 0] } }) : ''; return G.boolean(ds, 'union'); }
      if (L.type === 'text') return L.props && L.props.outline ? L.props.outline : null;
      if (L.type === 'image' || L.type === 'raster') return shapeToPathD({ ...L, type: 'rect', props: { r: (L.props && L.props.r) || [0, 0, 0, 0] } });
      return shapeToPathD(L);
    },
    /** Booleana de N trazados en orden de abajo a arriba. subtract: el primero menos el resto; intersect/exclude: encadenadas */
    boolean(ds, op = 'union') {
      if (!ds.length) return ''; if (ds.length === 1) return ds[0];
      let acc = item(ds[0]);
      if (op === 'subtract') { let rest = item(ds[1]); for (let i = 2; i < ds.length; i++) rest = combine(rest, item(ds[i]), 'union'); acc = combine(acc, rest, 'subtract'); }
      else for (let i = 1; i < ds.length; i++) acc = combine(acc, item(ds[i]), op);
      return out(acc);
    },
    /** Trazo → relleno (Outline Stroke): devuelve el trazado del contorno */
    outline(d, width, s = {}) { if (!d || !width) return ''; const p = item(d); const res = p.outline({ width, join: s.join || 'round', cap: s.cap || 'round', miterLimit: s.miter || 10, insert: false }); try { p.remove(); } catch {} return out(res); },
    /** Crecer (amount>0) / encoger (amount<0) */
    offset(d, amount, join = 'round') { if (!d || !amount) return d; const p = item(d); const res = p.offset(amount, { join, insert: false }); try { p.remove(); } catch {} return out(res); },
    /** Simplifica (menos nodos) manteniendo la forma dentro de la tolerancia */
    simplify(d, tolerance = 2.5) { if (!d) return d; const p = item(d); for (const c of p.children || [p]) { try { c.simplify(tolerance); } catch {} } return out(p); },
    /** Suaviza las esquinas (curvas continuas) */
    smooth(d, type = 'continuous') { if (!d) return d; const p = item(d); try { p.smooth({ type }); } catch {} return out(p); },
    /** Convierte curvas en segmentos rectos con la tolerancia dada */
    flatten(d, flatness = 0.5) { if (!d) return d; const p = item(d); try { p.flatten(flatness); } catch {} return out(p); },
    /** Guiones de un trazo como trazados separados */
    dash(d, pattern = [10, 6], offset = 0) { if (!d || !pattern.length) return d; const p = item(d); const res = p.dash ? p.dash({ dashArray: pattern, dashOffset: offset, insert: false }) : null; const dd = res ? (res.children || [res]).map((c) => c.pathData || '').join('') : ''; try { p.remove(); res && res.remove(); } catch {} return dd; },
    length(d) { const p = item(d); const n = p.length; try { p.remove(); } catch {} return n; },
    pointAt(d, offset) { const p = item(d); const paths = p.children && p.children.length ? p.children : [p]; let off = offset; for (const c of paths) { if (off <= c.length) { const pt = c.getPointAt(off), tg = c.getTangentAt(off), nm = c.getNormalAt(off); const r = { x: pt.x, y: pt.y, tx: tg ? tg.x : 1, ty: tg ? tg.y : 0, nx: nm ? nm.x : 0, ny: nm ? nm.y : -1 }; try { p.remove(); } catch {} return r; } off -= c.length; } const last = paths[paths.length - 1]; const pt = last.getPointAt(last.length); try { p.remove(); } catch {} return pt ? { x: pt.x, y: pt.y, tx: 1, ty: 0, nx: 0, ny: -1 } : null; },
    nearest(d, x, y) { const p = item(d); const paths = p.children && p.children.length ? p.children : [p]; let best = null; for (const c of paths) { const loc = c.getNearestLocation(new scope.Point(x, y)); if (loc && (!best || loc.distance < best.distance)) best = { x: loc.point.x, y: loc.point.y, distance: loc.distance, offset: loc.offset }; } try { p.remove(); } catch {} return best; },
    area(d) { const p = item(d); const a = Math.abs(p.area); try { p.remove(); } catch {} return a; },
    bounds(d) { const p = item(d); const b = p.bounds; const r = { x: b.x, y: b.y, w: b.width, h: b.height }; try { p.remove(); } catch {} return r; },
    contains(d, x, y) { const p = item(d); const r = p.contains(new scope.Point(x, y)); try { p.remove(); } catch {} return r; },
    /** Divide un trazado por un punto (offset en longitud) → [d1, d2] */
    split(d, offset) { const p = item(d); const c = (p.children && p.children[0]) || p; const second = c.splitAt(offset); const a = c.pathData, b = second ? second.pathData : ''; try { p.remove(); second && second.remove(); } catch {} return [a, b]; },
    /** Puntos de ancla con manejadores (para el editor de nodos) */
    segments(d) { const p = item(d); const paths = p.children && p.children.length ? p.children : [p]; const r = paths.map((c) => ({ closed: c.closed, segs: c.segments.map((s) => ({ x: s.point.x, y: s.point.y, ix: s.handleIn.x, iy: s.handleIn.y, ox: s.handleOut.x, oy: s.handleOut.y })) })); try { p.remove(); } catch {} return r; },
    /** Reconstruye el trazado desde segmentos (inverso de segments) */
    fromSegments(list) { const cp = new scope.CompoundPath({ insert: false }); for (const sub of list) { const path = new scope.Path({ insert: false, closed: !!sub.closed }); for (const s of sub.segs) path.add(new scope.Segment(new scope.Point(s.x, s.y), new scope.Point(s.ix || 0, s.iy || 0), new scope.Point(s.ox || 0, s.oy || 0))); cp.addChild(path); } return out(cp); },
    /** Puntos de un trazo a mano alzada → curva suave simplificada (lápiz) */
    fitPoints(points, tolerance = 2.5, closed = false) { const path = new scope.Path({ insert: false, closed }); for (const p of points) path.add(new scope.Point(p.x, p.y)); try { path.simplify(tolerance); } catch {} return out(path); },
    /** Trazado → polígono de puntos (para lazo, imán, previsualización) */
    toPoints(d, flatness = 1) { const p = item(d); try { p.flatten(flatness); } catch {} const paths = p.children && p.children.length ? p.children : [p]; const r = paths.map((c) => c.segments.map((s) => ({ x: s.point.x, y: s.point.y }))); try { p.remove(); } catch {} return r; },
  };
  return G;
}
/** Carga Paper.js en Node (lib/vendor/paper) y devuelve la geometría lista */
export async function nodeGeometry(paperPath) {
  const { createRequire } = await import('node:module'); const req = createRequire(import.meta.url);
  const paper = req(paperPath); const scope = new paper.PaperScope(); scope.setup(new scope.Size(1000, 1000)); scope.settings.insertItems = false;
  return makeGeometry(scope);
}

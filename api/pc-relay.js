// /api/pc-relay.js — Bytgon v159 · 📡 RELAY DE CONTROL REMOTO DEL PC
// ============================================================================
// Deja que el usuario, DESDE EL MÓVIL (fuera de casa, 4G/5G), le hable a su
// admin.html y que la orden llegue al PC DE CASA — el navegador que tiene el
// Control del PC (Puente Local) conectado — que la ejecuta con sus sys_* y
// devuelve la respuesta. Este endpoint es solo un BUZÓN: nunca ejecuta nada,
// solo pasa texto entre dos navegadores del MISMO dueño.
//
//   Móvil (emisor):   POST {action:'send', text}          → encola una orden
//                     GET  ?action=replies&since=N&wait=1  → recoge respuestas
//                     GET  ?action=status                  → ¿hay estación viva?
//   PC de casa (estación / receptor):
//                     GET  ?action=poll&since=N&os=..&wait=1 → recoge órdenes
//                     POST {action:'reply', orderId, text, kind} → responde
//                     POST {action:'heartbeat', os}        → «sigo viva»
//
// SEGURIDAD: cada petición exige el idToken de Firebase del DUEÑO
// (verifyFirebaseHeaderOrThrow). La cola se indexa por el uid verificado del
// token, así que móvil y PC (misma cuenta) comparten buzón automáticamente —
// jamás se confía en un id del body. En memoria, con TTL (órdenes efímeras).
// ============================================================================

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

const TTL_MS = 10 * 60 * 1000;          // una orden/respuesta vive 10 min máx
const STATION_FRESH_MS = 20 * 1000;     // la estación se considera «viva» 20 s
const WAIT_MAX_MS = 25 * 1000;          // tope de long-poll (bajo el timeout del proxy)
const WAIT_TICK_MS = 500;
const MAX_TEXT = 8000;
/* v224 · «época» del buzón: cambia en cada arranque del servicio. La estación guarda su cursor en el navegador; si la época no es
   la suya, sabe que la numeración empezó de nuevo y no descarta órdenes. */
const EPOCH = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/* v224 · una estación con la sesión caducada (y el guion de antes abierto en una pestaña) pedía sin pausa: cientos de veces por minuto
   durante horas. A quien sondea sin sesión se le hace esperar la respuesta (acotado: como mucho 40 a la vez) y se le dice cuándo volver. */
let slow401 = 0;
async function deny(req, res) {
  try { res.setHeader('Retry-After', '30'); } catch {}
  if (slow401 < 40) { slow401++; try { await sleep(2500); } finally { slow401--; } }
  res.statusCode = 401; return res.json({ ok: false, error: 'unauthorized', retry_in_s: 30 });
}

/* buzón por dueño (uid): órdenes del móvil, respuestas del PC, latido de la estación */
const BOX = new Map();
function box(uid) {
  let b = BOX.get(uid);
  if (!b) { b = { orders: [], replies: [], oseq: 0, rseq: 0, station: null, stopSeq: 0 }; BOX.set(uid, b); }
  return b;
}
function gc(b) {
  const now = Date.now();
  b.orders = b.orders.filter(o => now - o.ts < TTL_MS);
  b.replies = b.replies.filter(r => now - r.ts < TTL_MS);
  if (b.station && now - b.station.at > TTL_MS) b.station = null;
}
function stationFresh(b) { return !!(b.station && Date.now() - b.station.at < STATION_FRESH_MS); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}
function clip(s) { return String(s == null ? '' : s).slice(0, MAX_TEXT); }

export default async function handler(req, res) {
  /* auth — solo el DUEÑO puede tocar el relay. verifyFirebaseHeaderOrThrow ya
     garantiza que quien pasa es el dueño/admin (por Google en ADMIN_EMAILS o
     por el Pase de Casa local).
     v159.2 · BUZÓN ÚNICO DEL DUEÑO. Antes indexábamos por el uid del token, PERO
     el mismo dueño tiene identidades distintas según cómo entre: el PC con el
     Pase de Casa (sub 'local-desktop' / email 'local@bytgon') y el móvil con
     Google (uid real) → uids distintos → buzones separados → el móvil NUNCA
     veía la estación del PC. Como Bytgon-admin es de dueño único y la auth ya
     es la barrera real, todas las sesiones autenticadas comparten un único
     buzón: así el móvil (entre como entre) siempre encuentra a su PC de casa. */
  try { await verifyFirebaseHeaderOrThrow(req); }   // lanza si no es el dueño/admin
  catch (e) { return deny(req, res); }
  const uid = 'bytgon-owner';   // buzón único del dueño (ver nota arriba)
  const b = box(uid); gc(b);

  const method = (req.method || 'GET').toUpperCase();
  const body = method === 'POST' ? await readBody(req) : {};
  const action = String((req.query && req.query.action) || body.action || '').toLowerCase();

  try {
    /* ─────────── MÓVIL: encolar una orden ─────────── */
    if (action === 'send') {
      const text = clip(body.text || body.order || '');
      if (!text.trim()) return res.json({ ok: false, error: 'texto vacío' });
      const o = { id: ++b.oseq, text, ts: Date.now(), status: 'pending' };
      b.orders.push(o);
      return res.json({ ok: true, id: o.id, station_online: stationFresh(b), station_os: b.station && b.station.os || null, epoch: EPOCH });
    }

    /* ─────────── PC estación: latido ─────────── */
    if (action === 'heartbeat') {
      b.station = { at: Date.now(), os: clip(body.os || '').slice(0, 40) };
      const pending = b.orders.filter(o => o.status === 'pending').length;
      return res.json({ ok: true, pending, epoch: EPOCH });
    }

    /* ─────────── PC estación: recoger órdenes nuevas (long-poll) ─────────── */
    if (action === 'poll') {
      b.station = { at: Date.now(), os: clip((req.query && req.query.os) || (b.station && b.station.os) || '').slice(0, 40) };
      const since0 = parseInt((req.query && req.query.since) || '0', 10) || 0;
      const since = since0 > b.oseq ? 0 : since0;   /* v224 · un cursor mayor que todo lo emitido es de antes de un reinicio: vale 0 */
      const wait = String((req.query && req.query.wait) || '') === '1';
      /* v224 · la estación dice por dónde va su contador de paradas: si ya no coincide, la espera se corta para que se entere */
      const stopQ = (req.query && req.query.stop != null && req.query.stop !== '') ? (parseInt(req.query.stop, 10) || 0) : null;
      const t0 = Date.now();
      do {
        gc(b);
        b.station.at = Date.now();
        /* v159.1 — reclamo ATÓMICO: solo órdenes AÚN pendientes. Sin await entre
           el filtro y el marcado (hilo único de Node) → si hay dos estaciones
           del mismo dueño, solo UNA se lleva cada orden (la otra la ve delivered). */
        const fresh = b.orders.filter(o => o.id > since && o.status === 'pending');
        if (fresh.length) {
          fresh.forEach(o => { o.status = 'delivered'; });
          return res.json({ ok: true, orders: fresh.map(o => ({ id: o.id, text: o.text, ts: o.ts })), cursor: b.oseq, epoch: EPOCH, stop_seq: b.stopSeq || 0 });
        }
        if (stopQ != null && (b.stopSeq || 0) !== stopQ) break;   /* v224 */
        if (!wait) break;
        await sleep(WAIT_TICK_MS);
      } while (Date.now() - t0 < WAIT_MAX_MS);
      return res.json({ ok: true, orders: [], cursor: b.oseq, epoch: EPOCH, stop_seq: b.stopSeq || 0 });
    }

    /* ─────────── PC estación: publicar la respuesta del agente ─────────── */
    if (action === 'reply') {
      const text = clip(body.text || '');
      const orderId = parseInt(body.orderId || body.order_id || '0', 10) || 0;
      const kind = clip(body.kind || 'reply').slice(0, 24);
      const r = { id: ++b.rseq, orderId, text, kind, ts: Date.now() };
      b.replies.push(r);
      const o = b.orders.find(x => x.id === orderId); if (o) o.status = 'done';
      return res.json({ ok: true, id: r.id });
    }

    /* ─────────── MÓVIL: recoger respuestas nuevas (long-poll) ─────────── */
    if (action === 'replies') {
      const since0 = parseInt((req.query && req.query.since) || '0', 10) || 0;
      const since = since0 > b.rseq ? 0 : since0;   /* v224 */
      const wait = String((req.query && req.query.wait) || '') === '1';
      const t0 = Date.now();
      do {
        gc(b);
        const fresh = b.replies.filter(r => r.id > since);
        if (fresh.length) return res.json({ ok: true, replies: fresh, cursor: b.rseq, station_online: stationFresh(b), epoch: EPOCH });
        if (!wait) break;
        await sleep(WAIT_TICK_MS);
      } while (Date.now() - t0 < WAIT_MAX_MS);
      return res.json({ ok: true, replies: [], cursor: b.rseq, station_online: stationFresh(b), epoch: EPOCH });
    }

    /* ─────────── v224 · MÓVIL: PARAR lo que el PC esté haciendo ───────────
       Sube el contador de paradas (la estación lo vigila con «watch» mientras ejecuta una orden) y anula las órdenes que aún no se
       habían recogido, cada una con su respuesta, para que el móvil no se quede esperándolas. */
    if (action === 'stop') {
      b.stopSeq = (b.stopSeq || 0) + 1;
      let cancelled = 0;
      for (const o of b.orders) {
        if (o.status !== 'pending') continue;
        o.status = 'done'; cancelled++;
        b.replies.push({ id: ++b.rseq, orderId: o.id, text: '⏹ Cancelada: no llegó a empezar.', kind: 'reply', ts: Date.now() });
      }
      return res.json({ ok: true, stop_seq: b.stopSeq, cancelled, station_online: stationFresh(b), epoch: EPOCH });
    }

    /* ─────────── v224 · PC estación: ¿me han mandado parar? (espera abierta mientras ejecuta una orden) ─────────── */
    if (action === 'watch') {
      const since = parseInt((req.query && req.query.since) || '0', 10) || 0;
      const wait = String((req.query && req.query.wait) || '') === '1';
      const t0 = Date.now();
      do {
        if (b.station) b.station.at = Date.now();
        if ((b.stopSeq || 0) !== since) break;   /* distinto: una parada nueva (o el servicio se reinició y volvió a cero) */
        if (!wait) break;
        await sleep(WAIT_TICK_MS);
      } while (Date.now() - t0 < WAIT_MAX_MS);
      return res.json({ ok: true, stop_seq: b.stopSeq || 0, epoch: EPOCH });
    }

    /* ─────────── MÓVIL: ¿hay una estación viva? ─────────── */
    if (action === 'status') {
      return res.json({ ok: true, station_online: stationFresh(b), station_os: b.station && b.station.os || null,
        pending: b.orders.filter(o => o.status !== 'done').length, ocursor: b.oseq, rcursor: b.rseq, epoch: EPOCH, stop_seq: b.stopSeq || 0 });
    }

    res.statusCode = 400;
    return res.json({ ok: false, error: 'acción desconocida (send|poll|reply|replies|status|heartbeat|stop|watch)' });
  } catch (e) {
    res.statusCode = 500;
    return res.json({ ok: false, error: String(e && e.message || e).slice(0, 300) });
  }
}

// api/agent-engine.js — 🐲 Bytgon · v204 «Motor 2» · API del motor del agente (estado, ajustes, sesiones)
// =====================================================================================================================
//   GET  /api/agent-engine?action=status              → versión, ajustes, perfiles, almacenamiento, interruptor automático,
//                                                       y si el agente en memoria es anterior al motor («falta reiniciar»)
//   GET  /api/agent-engine?action=session&id=<conv>   → una conversación: llamadas, tokens (frescos / escritos / leídos de
//                                                       caché), coste, ahorro frente a no cachear, compactaciones
//   GET  /api/agent-engine?action=sessions            → inventario (las 60 más recientes) con su tamaño en disco
//   POST { action:'settings', patch:{…} }             → guarda ajustes (perfil, tope de gasto, esfuerzo, herramientas…)
//   POST { action:'gc', dry:true|false, confirm }     → limpieza de sesiones antiguas; SOLO borra con confirm:'LIMPIAR'
//   POST { action:'steer', id, text }                 → mensaje «en vuelo» para una ejecución en curso
// Solo el dueño (misma autenticación que el resto del panel). No toca claves ni llama a ningún modelo.
// Importa las librerías del motor por su exportación por defecto: si el proceso lleva en memoria una versión anterior de
// otra librería, este manejador no depende de nombres nuevos de ella.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };
export const AGENT_ENGINE_API_BUILD = '204.0';
const BOOT = Date.now();
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();

const json = (res, status, body) => { if (res.headersSent) return; res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 256 * 1024) throw Object.assign(new Error('Petición demasiado grande'), { http: 413 }); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8'); if (!s) return {};
  try { return JSON.parse(s); } catch { throw Object.assign(new Error('JSON no válido'), { http: 400 }); }
}
/** ¿El agente que está en memoria es el del Motor 2? (los manejadores se cargan en su primera petición y no se recargan). */
function restartState() {
  const loaded = Number(globalThis.__bytgonAdminAiBuild) || 0;
  let fileNewer = false;
  try { const st = fs.statSync(path.join(ROOT(), 'api', 'admin-ai.js')); const started = Date.now() - Math.round(process.uptime() * 1000); fileNewer = st.mtimeMs > started + 1500; } catch {}
  /* 0 = el agente aún no ha atendido ninguna petición en este proceso (se cargará ya con el motor) */
  const needs = loaded ? loaded < 204 : false;
  return { agent_build_in_memory: loaded || null, needs_restart: needs, file_changed_after_start: fileNewer, uptime_s: Math.round(process.uptime()) };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  /* v235 · qué Motor hay EN MEMORIA, visible sin sesión: 235 = ya espera a la tarea pausada antes de empezar lo nuevo (los módulos se cargan
     una vez por proceso: tras instalar sin reiniciar, aquí sigue saliendo el de antes) */
  try { const m = await import('../lib/ag-engine.js'); res.setHeader('x-agent-engine', String(m.WAITS_STOPPING || m.ENGINE_BUILD || '')); if (m.ALL_PROVIDERS) res.setHeader('x-agent-motor3', String(m.ALL_PROVIDERS));   /* v240 · el Motor 3 (todos los proveedores + paralelo) está en memoria */ } catch {}
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, e && e.status ? e.status : 401, { ok: false, error: String((e && e.message) || 'no autorizado').slice(0, 200) }); }
  let E, S, G;
  try { E = (await import('../lib/ag-engine.js')).default; S = (await import('../lib/ag-session.js')).default; G = (await import('../lib/ag-governor.js')).default; }
  catch (e) { return json(res, 500, { ok: false, error: 'El motor del agente no está instalado correctamente: ' + String((e && e.message) || e).slice(0, 200) }); }
  try {
    const u = new URL(req.url || '', 'http://x');
    if (req.method === 'GET') {
      const action = u.searchParams.get('action') || 'status';
      if (action === 'status') return json(res, 200, { ok: true, api_build: AGENT_ENGINE_API_BUILD, ...E.status(), restart: restartState() });
      if (action === 'session') { const info = E.sessionInfo(String(u.searchParams.get('id') || '').slice(0, 96)); return json(res, 200, { ok: true, session: info }); }
      if (action === 'sessions') {
        const inv = S.inventory(); const max = Math.max(1, Math.min(60, Number(u.searchParams.get('limit')) || 30));
        /* las más recientes, con su resumen de gasto (lo lee de su state.json; una que no se pueda leer se lista igual, sin resumen) */
        const list = inv.list.slice(0, max).map((x) => { let info = null; try { info = E.sessionInfo(x.id); } catch {} return info ? { id: x.id, bytes: x.bytes, updated: x.updated, model: info.model, calls: info.totals.calls, failed: info.totals.failed, cost: info.totals.cost, cost_nocache: info.totals.cost_nocache, cache_share: info.totals.cache_share, saved: info.totals.saved, runs: info.totals.runs, compactions: info.compactions, busy: info.busy, last_prompt: info.last ? info.last.prompt : 0 } : x; });
        return json(res, 200, { ok: true, sessions: inv.sessions, bytes: inv.bytes, prefix_bytes: inv.prefix_bytes, list });
      }
      return json(res, 400, { ok: false, error: 'acción desconocida' });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'método no permitido' });
    const body = await readBody(req); const action = String(body.action || '');
    if (action === 'settings') { const s = G.saveSettings(body.patch && typeof body.patch === 'object' ? body.patch : {}); return json(res, 200, { ok: true, settings: s }); }
    if (action === 'steer') return json(res, 200, E.steer(String(body.id || '').slice(0, 96), String(body.text || ''), String(body.mid || '').slice(0, 64)));
    if (action === 'gc') {
      const dry = !(body.dry === false && body.confirm === 'LIMPIAR');
      const r = S.gc({ resultsDays: Math.max(1, Number(body.results_days) || 14), sessionDays: Math.max(7, Number(body.session_days) || 60), dry });
      return json(res, 200, { ok: true, ...r, note: dry ? 'Simulación: no se ha borrado nada. Para borrar, envía dry:false y confirm:"LIMPIAR".' : 'Limpieza hecha.' });
    }
    return json(res, 400, { ok: false, error: 'acción desconocida' });
  } catch (e) { return json(res, (e && e.http) || 500, { ok: false, error: String((e && e.message) || e).slice(0, 300) }); }
}
void BOOT;

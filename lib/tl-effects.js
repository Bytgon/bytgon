// lib/tl-effects.js — 🐲 Bytgon · Task Lab 2 (v202) · EFECTOS EXTERNOS DE UNA SOLA VEZ
// =====================================================================
// El problema: una tarea programada publica un artículo y, justo después, la conexión se corta. El planificador ve un
// fallo y reintenta… y el reintento publica OTRO artículo. O envía dos veces el mismo aviso.
//
// La defensa (dos capas):
//   1. Este registro. Cada acción con efecto fuera de Bytgon (publicar, enviar, subir, lanzar) queda anotada con una
//      clave estable  ocurrencia + acción + destino  en el momento en que TERMINA, dentro del propio proceso (no depende
//      de que la respuesta llegue a nadie). Si el mismo intento u otro posterior de la MISMA ocurrencia repite la acción,
//      no se ejecuta: se devuelve el resultado anotado con `deduplicated:true`.
//   2. El resumen «ya hecho» que el ejecutor pone delante del agente en cada reintento (lib/tl-exec.js), para que
//      reconcilie antes de actuar.
// Objetivo realista: ejecuciones recuperables con efectos idempotentes. No promete «exactamente una vez» en destinos
// que no controlamos; garantiza que Bytgon no repite a ciegas lo que ya confirmó.
// Lo usa api/admin-ai.js (solo en turnos lanzados por el planificador) y el ejecutor de publicaciones sociales.
// =====================================================================
import crypto from 'node:crypto';
import ST from './tl-store.js';

export const TL_EFFECTS_BUILD = '202.0';
const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const hash = (v) => crypto.createHash('sha256').update(typeof v === 'string' ? v : stable(v)).digest('hex').slice(0, 16);
function stable(v) { if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'; if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}'; return JSON.stringify(v === undefined ? null : v); }

/* Qué llamadas tienen efecto externo y cuál es su «destino» (lo que la hace la misma acción aunque cambie el texto). */
const MCP_WRITE = /(^|[_\-.\s])(create|post|publish|send|schedule|upload|update|delete|remove|add|write|reply|comment|tweet|share|pay|charge|invite)([_\-.\s]|$)/i;
export function effectOf(name, args = {}) {
  const a = args && typeof args === 'object' ? args : {};
  switch (name) {
    case 'blog_publish': {
      const act = String(a.action || '');
      if (!['publish', 'schedule', 'newsletter', 'translate', 'delete', 'unpublish'].includes(act)) return null;
      return { action: 'blog_' + act, target: [a.blog || '', a.post || '', act === 'schedule' ? a.publish_at || '' : '', act === 'translate' ? a.to || '' : '', act === 'newsletter' ? a.to || '' : ''].join('|'), label: `blog · ${act}${a.post ? ' ' + a.post : ''}` };
    }
    case 'blog_write': {
      if (a.post) return null;                                             /* actualizar una entrada existente es repetible */
      const title = norm(a.title || a.topic || a.slug || ''); if (!title) return null;
      return { action: 'blog_create', target: (a.blog || '') + '|' + title, label: `blog · crear «${String(a.title || a.topic || a.slug).slice(0, 80)}»` };
    }
    case 'telegram_notify': return { action: 'telegram', target: String(a.chat_id || '*') + '|' + hash(norm(a.text || '')), label: 'Telegram · aviso' };
    case 'gestoria_notify': return a.op === 'test' ? { action: 'gestoria_notify_test', target: String(a.channel || ''), label: 'Gestoría · prueba de aviso' } : null;
    case 'drive_upload': case 'drive_upload_from_repo': case 'drive_upload_from_url':
      return { action: name, target: hash({ p: a.path || a.repo_path || a.url || a.name || '', f: a.folder_id || a.folder || '' , n: a.name || a.filename || '' }), label: 'Drive · subir ' + String(a.name || a.filename || a.path || a.repo_path || a.url || '').slice(0, 80) };
    case 'dispatch_workflow': return { action: 'workflow', target: hash({ w: a.workflow || '', i: a.inputs || {} }), label: 'GitHub Actions · ' + String(a.workflow || 'agent-task.yml') };
    case 'manus_task': return (a.op && a.op !== 'create') ? null : { action: 'manus', target: hash(norm(a.prompt || a.task || '')), label: 'Manus · tarea' };
    case 'mcp_call_tool': {
      const tool = String(a.tool || a.tool_name || a.name || ''); if (!MCP_WRITE.test(tool)) return null;
      return { action: 'mcp:' + String(a.connector || a.server || a.connector_id || ''), target: tool + '|' + hash(a.tool_args || a.args || {}), label: `MCP · ${tool}` };
    }
    default: return null;
  }
}

function slim(result, max = 6000) {
  let s; try { s = JSON.stringify(result); } catch { return { note: 'resultado no serializable' }; }
  if (s.length <= max) return result;
  const keep = {}; if (result && typeof result === 'object') for (const k of ['ok', 'id', 'url', 'public_url', 'preview_url', 'slug', 'status', 'title', 'post', 'message_id', 'sent', 'file_id', 'link', 'name']) if (result[k] !== undefined) { try { if (JSON.stringify(result[k]).length < 1500) keep[k] = result[k]; } catch {} }
  return { ...keep, _recortado: true, total_chars: s.length };
}
/**
 * Envuelve la ejecución de una herramienta en un turno del planificador.
 *   run = { occurrenceId, runId, taskId }
 * Si la acción ya se completó en esta ocurrencia devuelve el resultado anotado; si no, ejecuta y anota el éxito.
 */
export async function guard(run, name, args, exec) {
  const eff = run && run.occurrenceId ? effectOf(name, args) : null;
  if (!eff) return exec();
  const key = ST.effectKey(run.occurrenceId, eff.action, eff.target);
  let prev = null; try { prev = ST.getEffect(key); } catch {}
  if (prev && prev.ok) {
    const base = prev.result && typeof prev.result === 'object' && !Array.isArray(prev.result) ? prev.result : { result: prev.result };
    return { ...base, deduplicated: true, note: `Esta acción (${eff.label}) ya se completó a las ${prev.at} en un intento anterior de esta misma ejecución. No se ha repetido: este es su resultado.` };
  }
  const result = await exec();
  const failed = !result || (typeof result === 'object' && (result.error || result.ok === false));
  if (!failed) { try { ST.putEffect(key, { occurrence_id: run.occurrenceId, run_id: run.runId || null, task_id: run.taskId || null, tool: name, action: eff.action, label: eff.label, ok: true, result: slim(result) }); } catch (e) { console.warn('[tasklab] efecto no anotado:', e && e.message); } }
  return result;
}
/** Anota a mano un efecto ya realizado (publicaciones sociales directas). */
export function record(run, action, target, label, result) {
  const key = ST.effectKey(run.occurrenceId, action, target);
  try { ST.putEffect(key, { occurrence_id: run.occurrenceId, run_id: run.runId || null, task_id: run.taskId || null, tool: action, action, label, ok: true, result: slim(result) }); } catch {}
  return key;
}
export function done(run, action, target) { try { const e = ST.getEffect(ST.effectKey(run.occurrenceId, action, target)); return e && e.ok ? e : null; } catch { return null; } }
/** Lista legible de lo ya hecho en una ocurrencia (para el agente y para la interfaz). */
export function summary(occurrenceId) {
  try { return ST.effectsOf(occurrenceId).filter((e) => e.ok).sort((a, b) => String(a.at).localeCompare(String(b.at))).map((e) => ({ at: e.at, label: e.label || e.action, tool: e.tool, result: e.result })); } catch { return []; }
}
export default { TL_EFFECTS_BUILD, effectOf, guard, record, done, summary };

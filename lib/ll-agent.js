// lib/ll-agent.js — v232 · LAUNCH LAB · lo que hace la herramienta `deploy_lab` del agente
// =====================================================================================================================
// El agente despliega en las MISMAS apps que el dueño ve en /deploy-lab.html (lib/deploy-engine.js). Sobre lo que ya hacía:
//   set { name, … }                 → cambia ajustes de una app que ya existe sin volver a dar su fuente
//   env_patch (en create y en set)  → las variables de ESA app (desde la v228 una app ya no hereda las de la casa);
//                                     { "CLAVE": "valor" } fusiona, "" borra; nunca vuelven en claro
//   deploy { name, wait:false }     → arranca y vuelve al momento; se sigue con logs / app y se para con cancel
//   cancel { name }                 → cancela el despliegue en curso (la versión que estaba puesta sigue sirviendo)
//   logs { name, kind, from? }      → con from, solo lo nuevo (el registro del despliegue EN CURSO)
//   app / apps                      → dicen si hay un despliegue en curso (deploying)
//   delete { name, confirm:true }   → borrar una app pide confirmación; desde una tarea sin el usuario, no se borra
// Si el motor que está en memoria es el de antes de reiniciar (anterior a la v228), lo dice en vez de fallar.
// =====================================================================================================================
export const LL_AGENT_BUILD = '232.0';
const LAB = '/deploy-lab.html';
const OPS = ['status', 'apps', 'app', 'create', 'set', 'deploy', 'cancel', 'rollback', 'logs', 'start', 'stop', 'delete'];
const fail = (error, extra = {}) => ({ ok: false, error, ...extra });
const link = (name) => LAB + '#/app/' + encodeURIComponent(name);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Las variables que llegan → { CLAVE: 'valor' } o un texto con lo que está mal. */
function readEnv(patch) {
  if (!isObj(patch)) return 'env_patch must be an object like { "API_URL": "https://…", "OLD_NAME": "" } ("" removes that variable)';
  const out = {}; const bad = [];
  for (const [k, v] of Object.entries(patch)) { if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k)) bad.push(JSON.stringify(k)); else if (v !== null && typeof v === 'object') bad.push(k + ' (its value must be text)'); else out[k] = v === null || v === undefined ? '' : String(v); }
  return bad.length ? 'env_patch: not valid variable names → ' + bad.slice(0, 8).join(', ') : out;
}
function specFrom(args, { withSource }) {
  const spec = { name: args.name };
  if (withSource) spec.source = { kind: args.source_kind, repo: args.repo, branch: args.branch, path: args.path };
  for (const k of ['domains', 'type', 'build_cmd', 'output_dir', 'keep_alive']) if (args[k] !== undefined) spec[k] = args[k];
  if (args.auto_deploy_enabled !== undefined || args.auto_deploy_every_min !== undefined) spec.auto_deploy = { enabled: args.auto_deploy_enabled, every_min: args.auto_deploy_every_min };
  return spec;
}

export async function toolDeploy(args = {}, ctx = {}) {
  const op = String(args.op || '').trim();
  if (!OPS.includes(op)) return fail('deploy_lab: unknown op "' + op + '". Ops: ' + OPS.join(' · '));
  let eng;
  try { eng = await import('./deploy-engine.js'); } catch (e) { return fail('deploy_lab: ' + String((e && e.message) || e).slice(0, 300)); }
  const busy = (name) => { try { return typeof eng.isDeploying === 'function' ? !!eng.isDeploying(name) : false; } catch { return false; } };
  const withState = (a) => ({ ...a, deploying: busy(a.name), open: link(a.name) });
  try {
    if (op === 'status') return eng.launchLabStatus();
    if (op === 'apps') return { ok: true, apps: eng.listApps().map(withState), lab: LAB };
    const name = String(args.name || '').trim();
    if (!name) return fail('deploy_lab: name is required (the app)');
    if (op === 'app') { const a = eng.getApp(name); return a ? { ok: true, app: withState(a) } : fail('App no encontrada: ' + name); }
    if (op === 'create' || op === 'set') {
      const prev = eng.getApp(name);
      if (op === 'set' && !prev) return fail('App no encontrada: ' + name + ' (to register a new one use op "create" with source_kind)');
      const spec = specFrom(args, { withSource: op === 'create' || args.source_kind !== undefined });
      if (args.env_patch !== undefined) { const e = readEnv(args.env_patch); if (typeof e === 'string') return fail('deploy_lab: ' + e); spec.env_patch = e; }
      const app = eng.upsertApp(spec);
      const note = op === 'create' && !prev ? 'App registered. Run op "deploy" when you want it live.' : 'Saved. Settings and variables apply on the next deploy' + (app.running ? ' (or after stop + start for variables of a running app)' : '') + '.';
      return { ok: true, app: withState(app), next: note, ...(spec.env_patch ? { variables: 'names only: values are never shown back' } : {}) };
    }
    if (op === 'deploy') {
      if (busy(name)) return fail('Ya hay un despliegue en curso de ' + name + '. Follow it with op "logs" (kind "build") or stop it with op "cancel".', { deploying: true });
      if (args.wait === false) {
        if (!eng.getApp(name)) return fail('App no encontrada: ' + name);
        eng.deployApp(name, {}).catch(() => {});
        return { ok: true, started: true, name, follow: 'op "logs" { name, kind:"build", from:0 } shows the build as it runs (pass back the "next" it returns to read only what is new); op "app" says deploying:false when it ends; op "cancel" stops it. The version that was live keeps serving meanwhile.', open: link(name) };
      }
      return await eng.deployApp(name, {});
    }
    if (op === 'cancel') {
      if (typeof eng.cancelDeploy !== 'function') return fail('Cancelar un despliegue llega al reiniciar Bytgon (el motor que está en marcha es anterior). The user can restart Bytgon; nothing else to do here.', { code: 'needs-restart' });
      return eng.cancelDeploy(name);
    }
    if (op === 'rollback') return await eng.rollbackApp(name, args.release);
    if (op === 'logs') { const o = { kind: args.kind || 'build' }; if (args.release !== undefined) o.release = args.release; if (args.from !== undefined && args.from !== null) o.from = args.from; return eng.appLogs(name, o); }
    if (op === 'start') return await eng.startApp(name);
    if (op === 'stop') return await eng.stopApp(name);
    if (op === 'delete') {
      if (ctx && ctx.unattended) return fail('Deleting an app needs the user present: this task runs unattended.', { need: 'user' });
      const a = eng.getApp(name); if (!a) return { ok: true, already: true };
      if (args.confirm !== true) return fail('Deleting an app removes its releases and its files from the server, and its site stops answering. Tell the user and call again with confirm:true only if they agree.', { need: 'confirm', would_delete: { name: a.name, domains: a.domains || [], releases: (a.releases || []).length, running: !!a.running } });
      return await eng.deleteApp(name, {});
    }
    return fail('deploy_lab: op desconocida ' + op);
  } catch (e) { return { ok: false, error: 'deploy_lab: ' + String((e && e.message) || e).slice(0, 400), ...(e && e.code === 'NOT_VPS' ? { not_vps: true } : {}) }; }
}

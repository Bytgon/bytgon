// api/domain-register.js — 🌐 dominios por INTENCIÓN (v172)
// =====================================================================
// Antes (v46.4.1–v171): sin autenticación, aprovisionaba el vhost del host
// pedido si «parecía nuestro» (DNS aquí / Cloudflare / cert en disco) e
// incluso DESACTIVABA vhosts ajenos (disableConflicts). Cualquiera en internet
// —o assets/api-base.js desde una web ajena— podía capturar un dominio.
//
// Ahora:
//   · SIN sesión: solo informa (estado del host, si es asignable, conflictos).
//     No toca nginx, ni certbot, ni el registro. Jamás.
//   · CON sesión de dueño/instalador (api/_setup-auth.js) o desde localhost:
//       action=assign   {host, takeover?, upstream?, rewrite?} → Bytgon administra el host (vhost + HTTPS).
//                       Un vhost que ya existe se CONSERVA (= confirmar); rewrite:true lo regenera con copia.
//                       Si otro vhost de la máquina ya lo sirve: ok:false, error:'foreign-vhost',
//                       conflicts:[…] — solo con takeover:true (explícito) se toma el control,
//                       con copia de seguridad del vhost ajeno y registro reversible.
//       action=release  {host}             → liberar (rol external; restaura lo tomado).
//       action=forget   {host}             → olvidar un heredado/basura.
//       action=audit                       → informe completo.
//       action=list                        → vista para Setup → 🌐.
//       action=restore  {backup}           → restaurar un vhost ajeno desde /etc/nginx/bytgon-disabled.
//     Compat: {host, allow:true} = action assign (lo usa setup.html v167).
// En Vercel/serverless responde ok:false (allí no hay Nginx que tocar).
//
// v237 · LO QUE CAMBIA ALGO, SOLO POR POST. Asignar, liberar, olvidar y restaurar se aceptaban también por GET y con los datos
//   en la dirección: bastaba que el dueño abriera un enlace preparado (el navegador manda su pase al abrirlo) para ejecutar la
//   acción. Y «restaurar» comprobaba su copia solo por cómo empezaba la ruta: con «..» movía CUALQUIER archivo del servidor
//   (por ejemplo, el registro de dueños: la casa quedaba libre para el primero que llegara). Ahora esas cuatro acciones piden
//   POST, leen sus datos del cuerpo, y la copia tiene que ser un archivo que cuelgue directamente de la carpeta de desactivados.
// =====================================================================
import { provisionDomain, releaseDomain, forgetDomain, isValidHost, autoRepairFromNginx, getSslStatus, dnsPointsHere, foreignClaims, auditDomains, domainsOverview, restoreVhost, domainRole, POLICY } from '../lib/domain-auto.js';
import { isVps } from '../lib/vps-detect.js';
import { authorizeSetup } from './_setup-auth.js';
import path from 'node:path';

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 8192) { resolve({}); try { req.destroy(); } catch {} } });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
const clean = (h) => String(h || '').split(',')[0].trim().replace(/^https?:\/\//, '').split('/')[0].split(':')[0].toLowerCase();

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,x-setup-token,x-admin-token,x-bytgon-device,authorization');
    return res.status(204).end();
  }
  const q = req.query || {};
  const body = (req.method === 'POST') ? await readBody(req) : {};
  const host = clean(q.host || body.host || '');
  let action = String(q.action || body.action || '').trim().toLowerCase();
  if (!action) action = (body.allow || q.allow === '1') ? 'assign' : (host ? 'status' : 'list');
  /* v237 · lo que cambia algo no se acepta por GET (un enlace, una imagen o una redirección son siempre un GET) */
  if ((action === 'assign' || action === 'release' || action === 'forget' || action === 'restore') && req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method-not-allowed', action, note: 'Esta acción cambia la configuración del servidor: solo se acepta por POST, con sus datos en el cuerpo.' });
  }

  if (!isVps()) {
    return res.status(200).json({ ok: false, error: 'not-vps', host, policy: POLICY, note: 'Este origen no es el VPS (aquí no hay Nginx que administrar). Llama a este endpoint en el servidor VPS.' });
  }
  const port = parseInt(process.env.PORT || '4000', 10);
  const projectDir = process.env.BYTGON_PROJECT_ROOT || process.cwd();
  const auth = authorizeSetup(req);

  /* ---------- solo lectura (sin sesión vale) ---------- */
  if (action === 'status') {
    if (!isValidHost(host)) return res.status(400).json({ ok: false, error: 'host inválido', host });
    if (q.dns === '1' || body.dns) { try { await dnsPointsHere(host, { force: true }); } catch {} }
    const st = getSslStatus(host);
    const role = domainRole(host);
    const assignable = role !== 'external' && !st.conflicts.length;
    return res.status(200).json({
      ok: role === 'bytgon' || role === 'static', host, provisioned: st.enabled, policy: POLICY, status: st,
      error: role === 'bytgon' || role === 'static' ? undefined : (role === 'external' ? 'external' : 'not-assigned'),
      assignable, conflicts: st.conflicts,
      note: role === 'bytgon' || role === 'static'
        ? 'Este dominio lo administra Bytgon.'
        : role === 'external'
          ? 'Este dominio pertenece a otra web de esta máquina: Bytgon no lo toca (se liberó a propósito).'
          : (st.conflicts.length
            ? 'Otro vhost de esta máquina ya sirve este dominio. Bytgon no lo captura: si quieres dárselo, el dueño debe «Tomar el control» en Setup → 🌐.'
            : 'Este dominio no está asignado a Bytgon. Asígnalo desde Setup → 🌐 (dueño) o con scripts/bytgon-domain.sh assign.'),
    });
  }
  if (!auth.ok) {
    return res.status(401).json({ ok: false, error: 'unauthorized', via: auth.via, policy: POLICY, note: 'Para asignar, liberar u olvidar dominios hace falta la sesión del dueño (Setup) o el token del instalador. Sin sesión solo se consulta el estado (action=status&host=…).' });
  }

  /* ---------- acciones del dueño ---------- */
  if (action === 'list') return res.status(200).json({ ok: true, ...domainsOverview() });
  if (action === 'audit') return res.status(200).json({ ok: true, audit: await auditDomains({ port, projectDir, dns: body.dns !== false && q.dns !== '0' }) });
  if (action === 'restore') {
    /* v237 · la copia: ruta ya resuelta (sin «..»), directamente dentro de la carpeta de desactivados y con nombre de copia */
    const bk = path.resolve(String(body.backup || ''));
    if (!body.backup || path.basename(path.dirname(bk)) !== 'bytgon-disabled' || !/^[A-Za-z0-9_][\w.@-]*\.\d{10,}$/.test(path.basename(bk))) return res.status(400).json({ ok: false, error: 'copia no válida' });
    const r = restoreVhost(bk);
    setImmediate(() => { try { autoRepairFromNginx(port, projectDir); } catch {} });
    return res.status(200).json({ ok: !!r.ok, ...r });
  }
  if (!isValidHost(host)) return res.status(400).json({ ok: false, error: 'host inválido', host });
  const by = auth.via === 'local' ? String(body.by || 'script').slice(0, 20) : 'owner';

  if (action === 'assign') {
    const takeover = body.takeover === true;   /* v237: del cuerpo, no de la dirección */
    const upstream = parseInt(body.upstream || '', 10); const rewrite = body.rewrite === true;
    const r = provisionDomain(host, port, { force: true, projectDir, assign: { by, note: body.note ? String(body.note).slice(0, 200) : '' }, takeover, upstream: upstream > 0 ? upstream : undefined, rewrite });
    setImmediate(() => { try { autoRepairFromNginx(port, projectDir); } catch {} });
    try { await dnsPointsHere(host, { force: true }); } catch {}
    if (!r.ok && r.reason === 'foreign-vhost') {
      return res.status(200).json({ ok: false, host, provisioned: false, error: 'foreign-vhost', conflicts: r.conflicts, status: getSslStatus(host),
        note: `Otro vhost de esta máquina ya sirve ${host} (${r.conflicts.join(', ')}). Bytgon NO lo captura. Si de verdad quieres que Bytgon lo sirva (esa otra web dejará de responder en este nombre), confirma «Tomar el control»: se guarda copia del vhost ajeno y es reversible con «Liberar».` });
    }
    return res.status(200).json({
      ok: !!r.ok, host, provisioned: !!r.ok, allowed: true, reason: r.reason, takeover: r.takeover || [], conflicts: r.conflicts || [], status: getSslStatus(host),
      note: r.ok ? 'Vhost creado/reparado. HTTP ya funciona; el certificado HTTPS tarda ~1 min (y si el DNS aún no apunta aquí, se reintenta solo cada 6 h).' : (r.error || r.reason || 'No se pudo aprovisionar (mira journalctl -u bytgon). ¿Node corre como root?'),
    });
  }
  if (action === 'release' || action === 'forget') {
    const r = action === 'release' ? releaseDomain(host, { port, projectDir, by, note: String(body.note || 'liberado desde Setup → 🌐').slice(0, 200) }) : forgetDomain(host, { port, projectDir });
    setImmediate(() => { try { autoRepairFromNginx(port, projectDir); } catch {} });
    return res.status(200).json({ ok: !!r.ok, host, ...r, status: getSslStatus(host), note: r.ok ? (action === 'release' ? `${host} liberado: Bytgon no volverá a tocarlo (rol external). Copias en /etc/nginx/bytgon-disabled/.` : `${host} olvidado.`) : (r.error || r.reason) });
  }
  return res.status(400).json({ ok: false, error: 'action desconocida: ' + action });
}

export const config = { runtime: 'nodejs', maxDuration: 30 };

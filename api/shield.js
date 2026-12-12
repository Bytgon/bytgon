// /api/shield.js — Escudo Bytgon v1 (endpoint único multiplexado con ?action=)
// ============================================================================
// TODO el sistema de seguridad por capas vive aquí (1 sola función serverless,
// siguiendo el patrón de patch/social.js para respetar límites de Vercel).
//
// REGLA PRIMORDIAL: con el Escudo sin configurar o en nivel 0, este endpoint
// solo informa; no cambia, limita ni condiciona NADA del Bytgon existente.
//
// Acciones públicas:      ping · policy(token) · recovery-rollback(código)
// Acciones autenticadas:  status · level-set · pause · resume · config-set
//                         vault-list/set/import/delete/unlock/reveal
//                         device-register/revoke · recovery-kit-new/confirm
//                         email-code-send · audit-list
//                         install-ui/uninstall-ui · edge-install/edge-uninstall
// Acción del agente:      agent-apply (aplica una llave del cofre a su envKey
//                         predefinida SIN verla; solo si tú lo habilitas)
// ============================================================================

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import {
  loadConfig, saveConfig, defaultConfig, LEVELS, configHash,
  loadVault, vaultPublicList, vaultSet, vaultSetMany, vaultDelete, vaultGetPlain, normalizeVaultName,
  recoveryKitNew, recoveryConsume, recoveryCheck, recoveryCodesLeft,
  emailAvailable, emailCodeSend, emailCodeVerify, notifyEmail,
  deviceTokenFor, newDeviceId, requestIp,
  auditLog, auditList, policyToken, masterKeyInfo, repoEnv,
  loadBox, PATHS, decryptText, NEVER_GATED,
} from '../lib/shield-core.js';
import { readFile as repoReadFile, commitFiles } from '../lib/repo-core.js';
import { isServerless } from '../lib/vps-detect.js';

/* ------------------------------ util HTTP ------------------------------ */

function setCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Shield-Device, X-Shield-Policy, X-Cron-Secret');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(204).end(); return true; }
  return false;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch { return {}; }
}

const ok = (res, obj) => res.status(200).json({ ok: true, ...obj });
const bad = (res, code, error, extra) => res.status(code).json({ ok: false, error, ...(extra || {}) });
/* v231 · ¿está PUESTA la puerta en este proceso? En un servidor u ordenador solo si se arrancó con `node server.shield.js`
   (deja una marca); en Vercel la puerta es la del Edge (pestaña Instalación) y esto no aplica. */
export const SHIELD_BUILD = '231.0';
const gateInfo = () => ({ active: globalThis.__bytgonShieldGate === true || /(^|[\\/])server\.shield\.js$/.test(String(process.argv[1] || '')), edge: isServerless() });
const NO_GATE = 'En este servidor las puertas del Escudo no están puestas: armarlas no bloquearía nada. Arranca Bytgon con la puerta (node server.shield.js en vez de node server.js, o cambia el arranque del servicio) y vuelve a armarlas.';

/* --------------------------- escalado (nivel 3) --------------------------- */
// A partir del nivel 3 BLINDADO, las acciones sensibles exigen identidad
// "fresca" (login hace <10 min) y, si lo activaste, un código por email.
// Así nadie que robe una pestaña abierta puede cambiar tus reglas.

const FRESH_MS = 10 * 60_000;

function isFresh(payload) {
  const t = Number(payload.auth_time || payload.iat || 0) * 1000;
  return t > 0 && Date.now() - t < FRESH_MS;
}

async function requireEscalation(cfg, authUser, body, purpose) {
  if ((cfg.level | 0) < 3) return null; // niveles 0-2: basta con ser admin
  if (!isFresh(authUser.payload)) {
    return { code: 428, error: 'Confirmación necesaria: vuelve a iniciar sesión (identidad fresca) para cambiar la seguridad.', need: 'fresh-auth' };
  }
  if (cfg.rules?.emailConfirmChanges) {
    if (!emailAvailable()) return null; // capa email configurada pero sin transporte: no bloquear al dueño
    const codeOk = body.emailCode ? await emailCodeVerify(authUser.email, body.emailCode, purpose || 'config') : false;
    if (!codeOk) {
      return { code: 428, error: 'Confirmación necesaria: introduce el código enviado a tu correo.', need: 'email-code', purpose: purpose || 'config' };
    }
  }
  return null;
}

/* ------------------------- rate-limit en memoria ------------------------- */

const _rate = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  if (_rate.size > 500) { for (const [k, v] of _rate) if (now - v.at > windowMs) _rate.delete(k); } // poda
  const rec = _rate.get(key);
  if (!rec || now - rec.at > windowMs) { _rate.set(key, { at: now, n: 1 }); return true; }
  rec.n += 1;
  return rec.n <= max;
}

/* ================================ handler ================================ */

export default async function handler(req, res) {
  if (setCors(req, res)) return;
  const action = String((req.query && req.query.action) || 'ping');
  const body = req.method === 'POST' ? await readBody(req) : {};

  try {
    /* ----------------------------- públicas ----------------------------- */

    if (action === 'ping') {
      return ok(res, { shield: 'v1', name: 'Escudo Bytgon' });
    }

    // policy: datos mínimos para las puertas (middleware/edge). Nunca secretos.
    if (action === 'policy') {
      const tok = req.headers['x-shield-policy'] || '';
      const cron = req.headers['x-cron-secret'] || '';
      const goodTok = policyToken();
      const authorized = (goodTok && tok === goodTok) || (process.env.CRON_SECRET && cron === process.env.CRON_SECRET);
      if (!authorized) return bad(res, 401, 'policy: no autorizado');
      const cfg = await loadConfig();
      return ok(res, {
        enforce: !!(cfg.level >= 3 && !cfg.paused && cfg.rules.enforce),
        strict: !!cfg.rules.strict,
        requireAll: cfg.rules.requireAll !== false,
        graceUntil: cfg.rules.graceUntil || 0,
        protectedPaths: cfg.rules.protectedPaths || [],
        neverGated: NEVER_GATED,
        devices: { enabled: !!cfg.rules.devices?.enabled, ids: (cfg.rules.devices?.list || []).map((d) => d.id) },
        ips: { enabled: !!cfg.rules.ips?.enabled, list: cfg.rules.ips?.list || [] },
      });
    }

    // recovery-rollback: EL SALVAVIDAS. Exento de todas las puertas.
    // Solo tu código del Kit (un solo uso) puede ejecutarlo. Vuelve a las
    // "leyes anteriores" en modo seguro (reglas desarmadas) y te avisa por email.
    if (action === 'recovery-rollback') {
      const ip = requestIp(req);
      if (!rateLimit('rec:' + ip, 5, 60 * 60_000)) return bad(res, 429, 'Demasiados intentos. Espera una hora.');
      const code = String(body.code || '').trim();
      if (!code) return bad(res, 400, 'Falta el código de recuperación');
      // 1) valida SIN consumir (si algo falla después, el código sigue vivo)
      if (!(await recoveryCheck(code))) return bad(res, 403, 'Código de recuperación inválido o ya usado');

      // 2) localiza y restaura la última instantánea válida ANTES de quemar el código
      const cfg = await loadConfig({ fresh: true });
      let restored = null;
      for (let s = (cfg.seq | 0) - 1; s >= 0 && s > (cfg.seq | 0) - 6; s--) {
        restored = await loadBox(PATHS.history(s), { fresh: true }).catch(() => null);
        if (restored) break;
      }
      const next = restored ? { ...defaultConfig(), ...restored } : { ...defaultConfig(), level: 0 };
      // Modo seguro garantizado: recuperas el control YA; re-armar es decisión tuya.
      next.paused = false;
      next.rules = { ...next.rules, enforce: false, graceUntil: 0 };
      const saved = await saveConfig(next, 'recovery-kit', 'shield: ROLLBACK con Kit de Recuperación (reglas desarmadas)');

      // 3) ahora sí, consume el código (ya está restaurado el control). No hace
      // falta otro commit de config: status() lee los códigos restantes en vivo.
      const used = await recoveryConsume(code);
      const left = used.ok ? used.left : await recoveryCodesLeft().catch(() => 0);
      await auditLog('recovery-rollback', 'recovery-kit', { ip, restoredSeq: restored ? restored.seq : null, codesLeft: left });
      const admins = (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (admins[0]) {
        await notifyEmail(admins[0], '🛡️ Escudo Bytgon: se usó un código de recuperación',
          `<p>Se ha restaurado la configuración anterior del Escudo (reglas desarmadas) desde la IP <b>${ip}</b>.</p>
           <p>Si fuiste tú: todo bien, vuelve a armar cuando quieras. Si NO fuiste tú: entra ya a /shield.html, genera un Kit nuevo y revisa la auditoría.</p>`);
      }
      return ok(res, { restored: !!restored, level: saved.level, codesLeft: left, note: 'Reglas desarmadas. Ya tienes el control. Re-arma cuando quieras.' });
    }

    // agent-apply: el agente APLICA una llave a su destino predefinido sin verla.
    // Seguro por diseño: solo funciona si TÚ activaste vault.agentApply y solo
    // aplica el mapeo (nombre→envKey) que TÚ definiste al guardar la entrada.
    if (action === 'agent-apply') {
      // Autenticación de llamante: el agente/servidor debe presentar el secreto
      // interno (CRON_SECRET) o el policy token. NO es un endpoint abierto.
      const cron = req.headers['x-cron-secret'] || '';
      const pol = req.headers['x-shield-policy'] || '';
      const goodPol = policyToken();
      const authorized = (process.env.CRON_SECRET && cron === process.env.CRON_SECRET) || (goodPol && pol === goodPol);
      if (!authorized) return bad(res, 401, 'agent-apply: no autorizado (falta secreto interno)');
      const cfg = await loadConfig();
      if (!(cfg.level >= 2) || cfg.paused) return bad(res, 403, 'Escudo: cofre no activo (nivel <2 o en pausa)');
      if (!cfg.vault.agentApply) return bad(res, 403, 'Escudo: el permiso "el agente puede aplicar llaves" está apagado (actívalo en /shield.html)');
      if (!rateLimit('apply:' + requestIp(req), 20, 10 * 60_000)) return bad(res, 429, 'Demasiadas aplicaciones seguidas');
      const entry = await vaultGetPlain(body.name || (req.query && req.query.name));
      if (!entry) return bad(res, 404, 'Esa entrada no existe en el cofre');
      if (entry.passLayer) return bad(res, 403, 'Entrada blindada con frase personal: solo el dueño puede usarla desde su navegador');
      if (!entry.envKey) return bad(res, 400, `La entrada "${entry.name}" no tiene destino (envKey) definido. El dueño debe asignarlo en el cofre.`);
      const { persistKeys } = await import('./_social-store.js');
      await persistKeys({ [entry.envKey]: entry.value });
      await auditLog('agent-apply', 'agente', { name: entry.name, envKey: entry.envKey });
      return ok(res, { applied: entry.name, envKey: entry.envKey, note: 'Llave aplicada al entorno sin exponer su valor en la conversación.' });
    }

    /* --------------------------- autenticadas --------------------------- */

    let user;
    try { user = await verifyFirebaseHeaderOrThrow(req); }
    catch (e) { return bad(res, 401, String(e.message || e)); }

    const cfg = await loadConfig({ fresh: ['level-set', 'config-set', 'pause', 'resume'].includes(action) });

    if (action === 'status') {
      const vault = await loadVault().catch(() => ({ entries: {} }));
      const warnings = [];
      if (!(process.env.ADMIN_EMAILS || '').trim()) warnings.push('ADMIN_EMAILS está vacío: cualquier cuenta Google de tu proyecto Firebase puede administrar. Defínelo para restringir a tu correo.');
      if (!masterKeyInfo().available) warnings.push('No hay clave maestra: define CRON_SECRET o SHIELD_MASTER_KEY para poder usar el Cofre (nivel 2+).');
      if (cfg.level >= 3 && cfg.rules.enforce && !cfg.recovery.kitConfirmed) warnings.push('Puertas armadas sin Kit confirmado: genera y confirma tu Kit de Recuperación ya.');
      const gate = gateInfo();   /* v231 · la verdad: armadas sin puerta puesta = no bloquean nada */
      if (cfg.level >= 3 && cfg.rules.enforce && !gate.active && !gate.edge) warnings.push('Tus puertas de acceso están ARMADAS, pero en este servidor la puerta no está puesta: ahora mismo NO bloquean nada. Arranca Bytgon con la puerta (node server.shield.js) o desármalas.');
      return ok(res, {
        warnings, gate, build: SHIELD_BUILD,
        level: cfg.level, levelName: LEVELS[cfg.level] || '?', paused: !!cfg.paused,
        seq: cfg.seq, updatedAt: cfg.updatedAt, updatedBy: cfg.updatedBy,
        configured: !cfg._missing,
        chat: cfg.chat, vaultPrefs: cfg.vault, rules: cfg.rules,
        recovery: { kitConfirmed: !!cfg.recovery.kitConfirmed, codesLeft: await recoveryCodesLeft().catch(() => 0), kitCreatedAt: cfg.recovery.kitCreatedAt },
        vaultCount: Object.keys(vault.entries || {}).length,
        email: { available: emailAvailable() },
        master: masterKeyInfo(),
        storage: repoEnv().ok ? 'repo' : 'no-disponible',
        me: { email: user.email, fresh: isFresh(user.payload), ip: requestIp(req) },
        configHash: cfg._missing ? null : configHash(cfg),
      });
    }

    if (action === 'email-code-send') {
      if (!emailAvailable()) return bad(res, 400, 'No hay transporte de email (configura RESEND_API_KEY)');
      if (!rateLimit('mail:' + user.email, 5, 60 * 60_000)) return bad(res, 429, 'Demasiados códigos pedidos; espera un rato');
      const purpose = String(body.purpose || 'config').slice(0, 24);
      const r = await emailCodeSend(user.email, purpose);
      if (!r.ok) return bad(res, 500, 'No se pudo enviar el código (' + (r.reason || '?') + ')');
      return ok(res, { sent: true, to: user.email.replace(/(.).*(@.*)/, '$1***$2'), purpose });
    }

    if (action === 'level-set') {
      const target = Math.max(0, Math.min(3, body.level | 0));
      const goingDown = target < (cfg.level | 0);
      if (goingDown || cfg.level >= 3) {
        const esc = await requireEscalation(cfg, user, body, 'config');
        if (esc) return bad(res, esc.code, esc.error, esc);
      }
      const next = { ...cfg, level: target };
      if (target < 3) next.rules = { ...next.rules, enforce: false }; // las puertas solo existen en BLINDADO
      const saved = await saveConfig(next, user.email, `shield: nivel ${cfg.level}→${target}`);
      await auditLog('level-set', user.email, { from: cfg.level, to: target });
      return ok(res, { level: saved.level, levelName: LEVELS[saved.level] });
    }

    if (action === 'pause' || action === 'resume') {
      const toPause = action === 'pause';
      if (cfg.level >= 3) {
        const esc = await requireEscalation(cfg, user, body, 'config');
        if (esc) return bad(res, esc.code, esc.error, esc);
      }
      const saved = await saveConfig({ ...cfg, paused: toPause }, user.email, `shield: ${toPause ? 'pausa' : 'reanudar'}`);
      await auditLog(action, user.email, {});
      return ok(res, { paused: saved.paused });
    }

    if (action === 'config-set') {
      const esc = await requireEscalation(cfg, user, body, 'config');
      if (esc) return bad(res, esc.code, esc.error, esc);
      const patch = body.patch || {};
      const next = { ...cfg };

      if (patch.chat) next.chat = { ...next.chat, autoMask: patch.chat.autoMask !== undefined ? !!patch.chat.autoMask : next.chat.autoMask, allowSendRaw: patch.chat.allowSendRaw !== undefined ? !!patch.chat.allowSendRaw : next.chat.allowSendRaw };
      if (patch.vault) next.vault = {
        ...next.vault,
        requireFreshAuthReveal: patch.vault.requireFreshAuthReveal !== undefined ? !!patch.vault.requireFreshAuthReveal : next.vault.requireFreshAuthReveal,
        requireEmailCodeReveal: patch.vault.requireEmailCodeReveal !== undefined ? !!patch.vault.requireEmailCodeReveal : next.vault.requireEmailCodeReveal,
        agentApply: patch.vault.agentApply !== undefined ? !!patch.vault.agentApply : next.vault.agentApply,
      };
      if (patch.rules) {
        const r = patch.rules;
        const rules = { ...next.rules };
        if (r.ips) {
          rules.ips = {
            enabled: r.ips.enabled !== undefined ? !!r.ips.enabled : rules.ips.enabled,
            list: Array.isArray(r.ips.list) ? r.ips.list.map((s) => String(s).trim()).filter(Boolean).slice(0, 100) : rules.ips.list,
          };
        }
        if (r.devices && r.devices.enabled !== undefined) rules.devices = { ...rules.devices, enabled: !!r.devices.enabled };
        if (r.emailConfirmChanges !== undefined) {
          if (r.emailConfirmChanges && !emailAvailable()) return bad(res, 400, 'Para exigir código por email configura antes RESEND_API_KEY');
          rules.emailConfirmChanges = !!r.emailConfirmChanges;
        }
        if (r.strict !== undefined) rules.strict = !!r.strict;
        if (r.requireAll !== undefined) rules.requireAll = !!r.requireAll;
        if (Array.isArray(r.protectedPaths)) {
          // minúsculas: el path entrante se compara ya normalizado a minúsculas.
          rules.protectedPaths = r.protectedPaths.map((p) => String(p).trim().toLowerCase()).filter((p) => /^\/api\/[\w.-]+$/.test(p)).slice(0, 40);
        }
        if (r.enforce !== undefined) {
          const arming = !!r.enforce && !rules.enforce;
          if (arming) {
            { const g = gateInfo(); if (!g.active && !g.edge) return bad(res, 409, NO_GATE, { need: 'gate' }); }   /* v231 · no se arma lo que no bloquearía nada */
            if (cfg.level < 3) return bad(res, 400, 'Las reglas de acceso son del nivel 3 BLINDADO. Sube el nivel primero.');
            if (!cfg.recovery.kitConfirmed) return bad(res, 400, 'Anti-bloqueo: genera y CONFIRMA tu Kit de Recuperación antes de armar las reglas.', { need: 'recovery-kit' });
            const wantDevices = rules.devices.enabled, wantIps = rules.ips.enabled;
            if (!wantDevices && !wantIps) return bad(res, 400, 'Activa al menos una capa (dispositivos o IPs) antes de armar.');
            // Auto-protección: tu acceso ACTUAL se incluye + 15 min de gracia.
            const myIp = requestIp(req);
            if (wantIps && !(rules.ips.list || []).some((x) => x === myIp)) rules.ips.list = [...(rules.ips.list || []), myIp];
            const devTok = req.headers['x-shield-device'] || '';
            const devId = devTok.split('.')[0];
            if (wantDevices && devId && !(rules.devices.list || []).some((d) => d.id === devId)) {
              return bad(res, 400, 'Este dispositivo no está registrado. Regístralo en la pestaña Reglas antes de armar.', { need: 'device-register' });
            }
            if (wantDevices && !devId) return bad(res, 400, 'Anti-bloqueo: registra ESTE dispositivo antes de armar la capa de dispositivos.', { need: 'device-register' });
            rules.graceUntil = Date.now() + 15 * 60_000;
          }
          rules.enforce = !!r.enforce;
          if (!r.enforce) rules.graceUntil = 0;
        }
        next.rules = rules;
      }
      const saved = await saveConfig(next, user.email, 'shield: config actualizada');
      await auditLog('config-set', user.email, { keys: Object.keys(patch) });
      return ok(res, { seq: saved.seq, rules: saved.rules, chat: saved.chat, vaultPrefs: saved.vault });
    }

    /* ------------------------------- cofre ------------------------------ */

    if (action === 'vault-list') {
      const vault = await loadVault();
      return ok(res, { entries: vaultPublicList(vault) });
    }

    if (action === 'vault-set') {
      if (cfg.level < 2 && !body.force) return bad(res, 400, 'El Cofre es del nivel 2 PROTEGIDO. Sube el nivel (o envía force:true para guardar igualmente).');
      const r = await vaultSet({ name: body.name, value: body.value, kind: body.kind, envKey: body.envKey, passLayer: body.passLayer, note: body.note });
      await auditLog('vault-set', user.email, { name: r.name, updated: r.updated });
      return ok(res, r);
    }

    if (action === 'vault-import') {
      // Formulario "pega todas tus llaves": líneas NOMBRE=valor o NOMBRE: valor.
      // Se guardan TODAS en un solo commit (atómico, sin timeouts).
      const lines = String(body.text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      const items = [], malformed = [];
      for (const line of lines.slice(0, 100)) {
        const m = line.match(/^([\w.\- ]{1,60})\s*[=:]\s*(.+)$/);
        if (!m) { malformed.push({ line: line.slice(0, 20) + '…', ok: false, error: 'formato' }); continue; }
        items.push({ name: m[1], value: m[2].trim(), kind: body.kind || 'generic' });
      }
      const results = items.length ? await vaultSetMany(items) : [];
      await auditLog('vault-import', user.email, { count: results.filter((r) => r.ok).length });
      return ok(res, { results: results.concat(malformed) });
    }

    if (action === 'vault-delete') {
      const esc = await requireEscalation(cfg, user, body, 'vault');
      if (esc) return bad(res, esc.code, esc.error, esc);
      const r = await vaultDelete(body.name);
      await auditLog('vault-delete', user.email, { name: normalizeVaultName(body.name), deleted: r.deleted });
      return ok(res, r);
    }

    // vault-unlock: devuelve SOLO las entradas kind='provider' para inyección en
    // memoria (el front las usa SOLO en RAM para el envío al agente; nunca
    // localStorage). Las llaves 'infra'/'social'/'generic' NO se vuelcan aquí:
    // se acceden una a una con vault-reveal (con su gate de email si aplica).
    if (action === 'vault-unlock') {
      if (cfg.level < 2 || cfg.paused) return bad(res, 400, 'Cofre inactivo (nivel <2 o pausa)');
      if (cfg.level >= 3 && cfg.vault.requireFreshAuthReveal && !isFresh(user.payload)) {
        return bad(res, 428, 'Confirma tu identidad (login reciente) para desbloquear el cofre en este dispositivo.', { need: 'fresh-auth' });
      }
      const vault = await loadVault();
      const open = {}, locked = [], broken = [];
      for (const [name, e] of Object.entries(vault.entries || {})) {
        if ((e.kind || 'generic') !== 'provider') continue; // solo llaves del chat
        try {
          const plain = decryptText(e.v);
          if (e.passLayer) locked.push({ name, blob: plain }); // blob cp1… → lo abre el navegador con tu frase
          else open[name] = plain;
        } catch { broken.push(name); } // p. ej. si cambiaste SHIELD_MASTER_KEY después de guardar
      }
      await auditLog('vault-unlock', user.email, { ip: requestIp(req) });
      return ok(res, { open, locked, broken });
    }

    if (action === 'vault-reveal') {
      const escNeeded = cfg.level >= 3;
      if (escNeeded && cfg.vault.requireFreshAuthReveal && !isFresh(user.payload)) return bad(res, 428, 'Confirma tu identidad para revelar.', { need: 'fresh-auth' });
      if (escNeeded && cfg.vault.requireEmailCodeReveal) {
        const okCode = body.emailCode ? await emailCodeVerify(user.email, body.emailCode, 'reveal') : false;
        if (!okCode) return bad(res, 428, 'Introduce el código enviado a tu correo para revelar.', { need: 'email-code', purpose: 'reveal' });
      }
      const entry = await vaultGetPlain(body.name);
      if (!entry) return bad(res, 404, 'No existe');
      await auditLog('vault-reveal', user.email, { name: entry.name });
      return ok(res, { name: entry.name, value: entry.value, passLayer: entry.passLayer });
    }

    /* ---------------------------- dispositivos --------------------------- */

    if (action === 'device-register') {
      const esc = await requireEscalation(cfg, user, body, 'device');
      if (esc) return bad(res, esc.code, esc.error, esc);
      const id = newDeviceId();
      const token = deviceTokenFor(id);
      if (!token) return bad(res, 500, 'Sin clave maestra (configura CRON_SECRET o SHIELD_MASTER_KEY)');
      const label = String(body.label || 'dispositivo').slice(0, 60);
      const next = { ...cfg };
      next.rules = { ...next.rules, devices: { ...next.rules.devices, list: [...(next.rules.devices.list || []), { id, label, created: new Date().toISOString(), by: user.email }].slice(0, 30) } };
      await saveConfig(next, user.email, `shield: dispositivo registrado "${label}"`);
      await auditLog('device-register', user.email, { id, label });
      return ok(res, { id, label, token, note: 'Guarda este token en este dispositivo (el panel lo hace solo).' });
    }

    if (action === 'device-revoke') {
      const esc = await requireEscalation(cfg, user, body, 'device');
      if (esc) return bad(res, esc.code, esc.error, esc);
      const id = String(body.id || '');
      const list = (cfg.rules.devices.list || []).filter((d) => d.id !== id);
      const next = { ...cfg, rules: { ...cfg.rules, devices: { ...cfg.rules.devices, list } } };
      await saveConfig(next, user.email, 'shield: dispositivo revocado');
      await auditLog('device-revoke', user.email, { id });
      return ok(res, { revoked: id, left: list.length });
    }

    /* ---------------------------- recuperación --------------------------- */

    if (action === 'recovery-kit-new') {
      if (cfg.level >= 3) {
        const esc = await requireEscalation(cfg, user, body, 'recovery');
        if (esc) return bad(res, esc.code, esc.error, esc);
      }
      const codes = await recoveryKitNew();
      const next = { ...cfg, recovery: { ...cfg.recovery, kitCreatedAt: new Date().toISOString(), kitConfirmed: false, codesLeft: codes.length } };
      await saveConfig(next, user.email, 'shield: nuevo Kit de Recuperación');
      await auditLog('recovery-kit-new', user.email, {});
      return ok(res, { codes, note: 'Guárdalos AHORA (papel, gestor de contraseñas). No se volverán a mostrar. Después confirma uno para armar reglas.' });
    }

    if (action === 'recovery-kit-confirm') {
      const good = await recoveryCheck(body.code);
      if (!good) return bad(res, 400, 'Ese código no coincide con tu Kit actual');
      const next = { ...cfg, recovery: { ...cfg.recovery, kitConfirmed: true } };
      await saveConfig(next, user.email, 'shield: Kit confirmado');
      await auditLog('recovery-kit-confirm', user.email, {});
      return ok(res, { confirmed: true, note: 'Kit confirmado: ya puedes armar las reglas del nivel 3.' });
    }

    // install-status: fuente de verdad = el REPO (lo que Vercel desplegará).
    if (action === 'install-status') {
      const { token, repo, branch, ok: repoOk } = repoEnv();
      let uiInstalled = false, edgeInstalled = false;
      if (repoOk) {
        try { const a = await repoReadFile(repo, branch, token, 'admin.html'); uiInstalled = (a.text || '').includes('assets/shield.js'); } catch {}
        try { await repoReadFile(repo, branch, token, 'middleware.js'); edgeInstalled = true; } catch {}
      }
      return ok(res, { uiInstalled, edgeInstalled, edgeEnvOn: process.env.SHIELD_EDGE === '1' });
    }

    if (action === 'audit-list') {
      const r = await auditList(Math.min(200, (req.query && req.query.limit) | 0 || 100));
      return ok(res, r);
    }

    /* ---------------------- instalación en el front ---------------------- */
    // Inserta/retira UNA línea <script> en admin.html — SOLO cuando tú pulsas
    // el botón. 100% reversible. (Tu decisión, tu commit, con tu usuario.)

    const UI_TAG = '<script src="/assets/shield.js?v=48.1" defer></script>';

    if (action === 'install-ui' || action === 'uninstall-ui') {
      const esc = await requireEscalation(cfg, user, body, 'install');
      if (esc) return bad(res, esc.code, esc.error, esc);
      const { token, repo, branch, ok: repoOk } = repoEnv();
      if (!repoOk) return bad(res, 400, 'Falta GITHUB_TOKEN/GITHUB_REPO');
      const f = await repoReadFile(repo, branch, token, 'admin.html');
      let html = f.text || '';
      const has = html.includes('assets/shield.js');
      if (action === 'install-ui') {
        if (has) return ok(res, { already: true });
        const i = html.lastIndexOf('</body>');
        if (i === -1) return bad(res, 500, 'admin.html sin </body>; instala manualmente la línea del script');
        html = html.slice(0, i) + UI_TAG + '\n' + html.slice(i);
      } else {
        if (!has) return ok(res, { already: true });
        html = html.replace(new RegExp('[\\t ]*<script src="/assets/shield\\.js[^"]*" defer></script>\\n?', 'g'), '');
      }
      await commitFiles(repo, branch, token, [{ path: 'admin.html', content: html }],
        { message: action === 'install-ui' ? 'shield: instalar protección de chat en admin.html (1 línea, reversible)' : 'shield: retirar protección de chat de admin.html' });
      await auditLog(action, user.email, {});
      return ok(res, { installed: action === 'install-ui' });
    }

    /* ------------------------ puerta Edge (Vercel) ------------------------ */
    // Copia shield-middleware.js → middleware.js (o lo borra). Solo tú decides.

    if (action === 'edge-install' || action === 'edge-uninstall') {
      const esc = await requireEscalation(cfg, user, body, 'edge');
      if (esc) return bad(res, esc.code, esc.error, esc);
      const { token, repo, branch, ok: repoOk } = repoEnv();
      if (!repoOk) return bad(res, 400, 'Falta GITHUB_TOKEN/GITHUB_REPO');
      if (action === 'edge-install') {
        const src = await repoReadFile(repo, branch, token, 'shield-middleware.js');
        await commitFiles(repo, branch, token, [{ path: 'middleware.js', content: src.text }],
          { message: 'shield: activar puerta Edge (middleware.js) — desactivable con edge-uninstall' });
      } else {
        await commitFiles(repo, branch, token, [{ path: 'middleware.js', delete: true }],
          { message: 'shield: desactivar puerta Edge (middleware.js eliminado)' });
      }
      await auditLog(action, user.email, {});
      return ok(res, { edge: action === 'edge-install', note: action === 'edge-install' ? 'Recuerda poner la env SHIELD_EDGE=1 en Vercel para encenderla (doble seguro).' : 'Puerta Edge retirada.' });
    }

    return bad(res, 400, 'Acción desconocida: ' + action);
  } catch (e) {
    console.error('[shield] error:', e);
    return bad(res, e.status || 500, String(e.message || e));
  }
}

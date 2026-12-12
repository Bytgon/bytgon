// /api/setup-status.js
// GET -> estado de configuración agrupado por capacidad (SIN exponer valores).
// Auth: local (VPS) o setup token. Ver api/_setup-auth.js.
import { authorizeSetup, setCors } from './_setup-auth.js';

export const config = { runtime: 'nodejs', maxDuration: 20 };

function present(k) {
  const v = process.env[k];
  if (typeof v !== 'string' || !v.trim()) return { present: false };
  // Detecta sobres cifrados de Vercel (base64) guardados por pulls antiguos.
  const s = v.trim();
  let broken = false;
  if (s.startsWith('eyJ') && s.length > 80) {
    try {
      const j = JSON.parse(Buffer.from(s, 'base64').toString('utf8'));
      if (j && (j.v === 'v1' || j.v === 'v2') && typeof j.c === 'string') broken = true;
    } catch {}
  }
  return { present: !broken, length: s.length, broken };
}

/* v171 — cada proveedor lleva su id `provider` (el que entiende
   api/setup-validate.js): antes el instalador derivaba «google gemini» del
   label y la validación devolvía valid:null → la key NUNCA se guardaba.
   ⭐ api.bytgon.com (bytgon_router) va el primero: una key, todos los modelos. */
const AI_KEYS = [
  { key: 'BYTGON_ROUTER_API_KEY', provider: 'bytgon_router', label: '⭐ Bytgon API Router (api.bytgon.com)', url: 'https://api.bytgon.com/panel#keys', free: false, recommended: true, hint: 'Una sola key para GPT, Claude, Gemini, DeepSeek… La creas en api.bytgon.com → API Keys (también llega al panel en un clic).' },
  { key: 'GROQ_API_KEY', provider: 'groq', label: 'Groq', url: 'https://console.groq.com/keys', free: true },
  { key: 'GEMINI_API_KEY', provider: 'gemini', label: 'Google Gemini', url: 'https://aistudio.google.com/apikey', free: true },
  { key: 'OPENROUTER_API_KEY', provider: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/keys', free: true },
  { key: 'OPENAI_API_KEY', provider: 'openai', label: 'OpenAI', url: 'https://platform.openai.com/api-keys', free: false },
  { key: 'ANTHROPIC_API_KEY', provider: 'anthropic', label: 'Anthropic', url: 'https://console.anthropic.com/settings/keys', free: false },
  { key: 'MISTRAL_API_KEY', provider: 'mistral', label: 'Mistral', url: 'https://console.mistral.ai/api-keys', free: true },
];

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const auth = authorizeSetup(req);
  if (!auth.ok) {
    /* v166 — pistas honestas: un Bytgon con dueño abre su instalador con el
       🎫 Pase de Casa (mismo navegador) o con el SETUP_TOKEN del .env que
       dejó el instalador (la URL del cartel final la lleva). */
    return res.status(401).json({
      ok: false,
      authorized: false,
      reason: auth.via,
      claimed: !!auth.claimed,
      hint: auth.claimed
        ? (auth.via === 'install-pass-spent' ? 'El pase de instalación ya se usó: solo sirve para crear el primer acceso. ' : '') + 'Este Bytgon ya tiene dueño: entra con tu pase de casa (/pase.html) en este navegador y vuelve.'
        : (auth.via === 'no-token-configured'
          ? 'No hay setup token en el servidor. Accede desde el VPS en localhost o define SETUP_TOKEN en el .env.'
          : (auth.via === 'needs-install-pass'
            ? 'Este Bytgon está recién instalado y aún no tiene dueño. Ábrelo con el enlace que te dio el instalador (lleva tu pase de instalación). ¿No lo tienes? En el servidor: sudo bash scripts/instalar-bytgon.sh --enlace'
            : 'Pega tu SETUP_TOKEN (o VERCEL_TOKEN / ADMIN_TOKEN / CRON_SECRET) para desbloquear el instalador.')),
      needs_install_pass: auth.via === 'needs-install-pass',   /* v222 */
    });
  }

  /* v166 — resumen que dejó scripts/instalar-bytgon.sh (URL, IP, nginx…) */
  let install = null;
  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
    const j = JSON.parse(fs.readFileSync(path.join(root, '.bytgon-sync', 'instalacion.json'), 'utf8'));
    if (j && typeof j === 'object') {
      install = { instalador: j.instalador, fecha: j.fecha, node: j.node, puerto: j.puerto, arranque: j.arranque, nginx: !!j.nginx, ip: j.ip, url: j.url, url_https: j.url_https, url_dominio: j.url_dominio, accesible_desde_fuera: j.accesible_desde_fuera };
    }
  } catch { /* sin instalador: nada que contar */ }

  // --- Núcleo (admin / login / repo) ---
  const core = {
    FIREBASE_PROJECT_ID: present('FIREBASE_PROJECT_ID'),
    ADMIN_EMAILS: present('ADMIN_EMAILS'),
    GITHUB_TOKEN: present('GITHUB_TOKEN'),
    GITHUB_REPO: present('GITHUB_REPO'),
    GITHUB_BRANCH: present('GITHUB_BRANCH'),
    VERCEL_TOKEN: present('VERCEL_TOKEN'),
    VERCEL_PROJECT_ID: present('VERCEL_PROJECT_ID'),
  };
  const coreRequired = ['FIREBASE_PROJECT_ID', 'ADMIN_EMAILS', 'GITHUB_TOKEN', 'GITHUB_REPO'];
  const coreMissing = coreRequired.filter((k) => !core[k].present);

  // --- IA ---
  const ai = AI_KEYS.map((p) => ({ ...p, ...present(p.key) }));
  const aiReady = ai.some((p) => p.present);

  // --- Email ---
  const email = {
    RESEND_API_KEY: present('RESEND_API_KEY'),
    FROM_EMAIL: present('FROM_EMAIL'),
  };
  /* v167 — la verdad del correo (remitente en uso, si es de respaldo, pista) */
  let mail = null;
  try { const mm = await import('../lib/mailer.js'); mail = mm.mailerStatus(); } catch {}

  /* v167 — 🔥 Firebase en un clic: qué config web hay en el entorno y si coincide con el servidor */
  let firebase = null;
  try {
    const fc = await import('./firebase-config.js');
    const r = fc.resolveFirebaseWebConfig();
    firebase = {
      project_id: r.project_id, active: r.active, source: r.source, reason: r.reason,
      web: r.active ? { apiKey_present: true, authDomain: r.config.authDomain, projectId: r.config.projectId, appId: r.config.appId || null } : null,
      candidates: r.candidates.map((c) => ({ source: c.source, projectId: c.config.projectId, authDomain: c.config.authDomain, appId: c.config.appId || null, matches_server: c.config.projectId === r.project_id })),
    };
  } catch {}

  /* v167 — 🌐 dominio y HTTPS del host por el que entras + dominios conocidos */
  let domain = null;
  try {
    const { isVps } = await import('../lib/vps-detect.js');
    if (isVps()) {
      const da = await import('../lib/domain-auto.js');
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().split(':')[0].toLowerCase();
      domain = { host, https_now: String(req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https' || !!(req.socket && req.socket.encrypted), current: host ? da.getSslStatus(host) : null, domains: da.listDomainsStatus(), certbot: da.getSslStatus(host || 'x').certbot.available, overview: (typeof da.domainsOverview === 'function' ? da.domainsOverview() : null) };   /* v172 */
    }
  } catch {}

  /* v222 — las redes sociales ya no se configuran desde el instalador (desde la v211 esta sección pintaba «undefined» y escribía
     UNDEFINED=… en el .env): viven en Redes, dentro del panel. Se deja el campo vacío por si una página anterior lo recorre. */
  const social = {};

  const minimalReady = coreMissing.length === 0 && aiReady;

  /* --- v163 · 🏠 MODO NATIVO (Bytgon Base + Pase de Casa) ---
     En un nodo con árbol local (VPS/Desktop) el núcleo externo (Firebase/
     GitHub/Vercel) es OPCIONAL: reclamando el 🎫 Pase de Casa, el runtime
     local rellena el resto (lib/desktop-local.js) y Bytgon Base da el
     backend a las apps. Aquí solo informamos; en Vercel: no disponible. */
  let native = { available: false, claimed: false };
  try {
    const { isServerless } = await import('../lib/vps-detect.js');
    if (!isServerless()) {
      const os = await import('../lib/owner-store.js');
      const owners = os.loadOwners();
      const ownerReq = os.isOwnerRequest(owners, req);
      native = {
        available: true,
        claimed: os.isClaimed(owners),
        local_mode: process.env.BYTGON_LOCAL_MODE === '1',
        /* v171 — «mailer» = pueden salir códigos (Resend propio O relay Bytgon Cloud) */
        mailer: !!(mail ? mail.codes_ready : (process.env.RESEND_API_KEY || '').trim()),
        resend: !!(process.env.RESEND_API_KEY || '').trim(),
        /* v167 — para el camino fácil del instalador */
        is_owner: !!ownerReq.ok || auth.via === 'local',
        emails: owners.emails.map((e) => ({ email: e.email, hasPassword: !!e.hash, label: e.label || '' })),
        devices: owners.devices.length,
      };
    }
  } catch { /* informativo: jamás tumba el instalador */ }
  /* v171 — NINGUNA puerta bloquea el panel: con el pase reclamado ya se entra.
     La key de IA es opcional (el panel la pide al chatear; api.bytgon.com en un clic). */
  const nativeReady = !!(native.available && native.claimed);

  /* v171 — ☁ Bytgon Cloud (api.bytgon.com): registro perezoso de la semilla,
     relay de códigos y Google. Con presupuesto de tiempo: jamás cuelga el
     instalador aunque el VPS no llegue al cloud (lo que falte se sondea en
     segundo plano y se cachea). */
  let cloud = { enabled: false, available: false, registered: false, google: null };
  try {
    const bc = await import('../lib/bytgon-cloud.js');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const slow = new Promise((r) => { const t = setTimeout(() => r(null), 4000); if (t.unref) t.unref(); });
    cloud = (await Promise.race([bc.cloudStatus({ domain: host, probe: true }), slow])) || (await bc.cloudStatus({ domain: host, probe: false }));
  } catch {}

  return res.status(200).json({
    ok: true,
    authorized: true,
    via: auth.via,
    minimal_ready: minimalReady,
    native, native_ready: nativeReady,
    core, core_required: coreRequired, core_missing: coreMissing,
    ai, ai_ready: aiReady,
    email, mail,              /* v167 */
    firebase, domain,         /* v167 */
    cloud,                    /* v171 · { enabled, available, registered, google } */
    social,
    can_persist_vercel: !!((process.env.VERCEL_TOKEN || process.env.VERCEL_API_TOKEN) && process.env.VERCEL_PROJECT_ID),
    /* v222 — en modo local GitHub lleva valores VIRTUALES (repo «local/bytgon», token «bytgon-local»): eso no es «GitHub conectado» */
    github_local: process.env.GITHUB_REPO === 'local/bytgon' || process.env.GITHUB_TOKEN === 'bytgon-local',
    can_persist_github: !!(process.env.GITHUB_TOKEN && process.env.GITHUB_REPO) && process.env.GITHUB_REPO !== 'local/bytgon' && process.env.GITHUB_TOKEN !== 'bytgon-local',
    node: process.version,
    /* v166 🌱 */
    first_boot: auth.via === 'first-boot',
    social_moved: '/admin.html?chat=1&abrir=redes',   /* v222 */
    build: '222',
    setup_token_configured: !!String(process.env.SETUP_TOKEN || '').trim(),
    install,
  });
}

// /api/_bytgon_auth.js — Firebase ID token + ADMIN_EMAILS (extraído para reuso v42).

let _keysCache = { at: 0, keys: null };
async function getGoogleKeys(force) {
  const now = Date.now();
  if (!force && _keysCache.keys && now - _keysCache.at < 60 * 60 * 1000) return _keysCache.keys;
  const r = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!r.ok) {
    // Si el refetch falla pero teníamos claves cacheadas, seguimos con ellas
    // en vez de tumbar toda la autenticación.
    if (_keysCache.keys) return _keysCache.keys;
    throw new Error('Cannot fetch Google public keys');
  }
  const keys = await r.json();
  _keysCache = { at: now, keys };
  return keys;
}
function b64urlToBuf(s){ s=s.replace(/-/g,'+').replace(/_/g,'/'); while(s.length%4)s+='='; return Buffer.from(s,'base64'); }

export async function verifyFirebaseIdToken(idToken, projectId) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Unauthorized: malformed token');
  const header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  const sig = b64urlToBuf(parts[2]);
  let keys = await getGoogleKeys();
  let certPem = keys[header.kid];
  let viaLocalKey = false;   // v154.2 — ¿verificado con la clave LOCAL del Pase de Casa?
  if (!certPem) {
    /* v154 — Google pudo rotar sus claves y nuestra caché de 1 h está vieja:
       fuerza UNA recarga antes de rendirte. */
    try { keys = await getGoogleKeys(true); certPem = keys[header.kid]; } catch {}
  }
  if (!certPem) {
    /* v154.1 — EL PASE DE CASA, A PRUEBA DE CARRERAS. El pase firma con la
       clave LOCAL (kid 'bytgon-local-key') que lib/desktop-local.js fusiona
       al vuelo en la respuesta de Google. Tras un restart, la caché podía
       quedar poblada SIN esa clave y, si el interceptor de fetch aún no
       estaba instalado, ni la recarga la traía → "unknown kid" durante un
       rato, tumbando Terminal, avatar del dragón y el GUARDADO de
       conversaciones. Aquí verificamos DIRECTAMENTE contra la clave local
       (leída de su archivo, sin caché ni fetch): si el kid del token es el
       de la identidad local, usamos su clave pública y punto. Es tan seguro
       como antes (nadie puede firmar sin la clave privada local) y elimina
       la carrera por completo. En Vercel/serverless este intento es inocuo
       (no hay identidad local y va envuelto en try/catch). */
    try {
      const dl = await import('../lib/desktop-local.js');
      const id = (dl && typeof dl.getLocalIdentity === 'function') ? dl.getLocalIdentity() : null;
      if (id && id.publicKeyPem && id.kid === header.kid) { certPem = id.publicKeyPem; viaLocalKey = true; }
    } catch {}
  }
  if (!certPem) throw new Error('Unauthorized: unknown kid');
  const { createPublicKey, createVerify } = await import('node:crypto');
  const pub = createPublicKey(certPem);
  const v = createVerify('RSA-SHA256');
  v.update(parts[0] + '.' + parts[1]); v.end();
  if (!v.verify(pub, sig)) throw new Error('Unauthorized: bad signature');
  const now = Math.floor(Date.now()/1000);
  if (payload.exp < now) throw new Error('Unauthorized: expired');
  if (payload.aud !== projectId) throw new Error('Unauthorized: aud');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Unauthorized: iss');
  /* v154.2 — marca (no-enumerable, no se serializa) si el token es del Pase de
     Casa: verificado con la clave local Y/O con la identidad local-desktop.
     Los verificadores de admin lo usan para NO exigir ADMIN_EMAILS al dueño
     (que es dueño por poseer la clave privada local). */
  const ownerLocal = viaLocalKey || payload.sub === 'local-desktop' || (payload.email || '').toLowerCase() === 'local@bytgon';
  try { Object.defineProperty(payload, '__ownerLocal', { value: ownerLocal, enumerable: false }); } catch { payload.__ownerLocal = ownerLocal; }
  /* v176 — «solo Google» saca a todos: las sesiones locales del Pase de Casa emitidas antes de security.sessions_since
     (memory/.desktop/owners.json) quedan revocadas aunque no hayan caducado. Google (ADMIN_EMAILS) no se toca. */
  if (ownerLocal && payload.sub === 'local-desktop') {
    let since = 0;
    try { const os = await import('../lib/owner-store.js'); since = Number(os.sessionsSince() || 0); } catch {}
    if (since && Number(payload.iat || 0) * 1000 < since) throw new Error('Unauthorized: session revoked');
  }
  return payload;
}

export async function verifyFirebaseHeaderOrThrow(req) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error('Server misconfig: FIREBASE_PROJECT_ID');
  const auth = req.headers['authorization'] || req.headers['Authorization'] || '';
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) throw new Error('Unauthorized: no bearer');
  const payload = await verifyFirebaseIdToken(m[1], projectId);
  const email = (payload.email || '').toLowerCase();
  /* v154.2 — el Pase de Casa (dueño local) es admin por poseer la clave
     privada local; no depende de que ADMIN_EMAILS ya se haya parcheado (tras
     un restart hay una ventana en la que aún no → daba "not admin" un rato,
     tumbando Terminal y avatar). */
  if (payload.__ownerLocal) return { email, payload };
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && !allowed.includes(email)) throw new Error('Unauthorized: not admin');
  return { email, payload };
}

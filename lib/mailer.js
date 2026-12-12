// lib/mailer.js — Bytgon · Correo transaccional compartido (v163 · v167)
// =====================================================================
// Un único punto para enviar correos con Resend (la casa ya lo usa en
// api/contact.js). Lo comparten:
//   · api/owner.js (v163): código de 6 dígitos del 🎫 Pase de Casa.
//   · lib/base-core.js / api/base.js (v163): verificación, login sin
//     contraseña y recuperación de cuenta de los usuarios finales de
//     🧡 Bytgon Base.
// Reglas de la casa: cero dependencias nuevas (fetch puro), fallback al
// remitente onboarding@resend.dev si el dominio propio no está verificado
// (mismo truco probado de contact.js), y honestidad total: si no hay
// RESEND_API_KEY se devuelve { ok:false, reason:'sin-resend' } para que
// el llamante ofrezca la alternativa (contraseña, enlace del pase…).
//
// v167 — HONESTIDAD HASTA EL FINAL: antes «no llega el código» era un
// misterio. Ahora cada fallo trae `detail` (lo que dijo Resend) y `hint`
// (qué hacer, en español). El caso nº1: la key funciona pero SIN un dominio
// verificado en Resend, onboarding@resend.dev solo puede escribir al correo
// del propietario de la cuenta de Resend. Además mailerStatus() cuenta la
// verdad al instalador y al pase (remitente en uso, si es de respaldo…).
// =====================================================================

const FALLBACK_FROM = 'Bytgon <onboarding@resend.dev>';

export function mailerReady() {
  return !!(process.env.RESEND_API_KEY && String(process.env.RESEND_API_KEY).trim());
}

/* v171 — RESPALDO POR RELAY «Bytgon Cloud» (api.bytgon.com): una semilla
   recién plantada NO tiene Resend y aun así los códigos de 6 dígitos del
   🎫 Pase de Casa deben llegar de serie. Sin red aquí: solo dice si el relay
   está permitido (BYTGON_CLOUD≠0 y no serverless); el envío real vive en
   lib/bytgon-cloud.js (sendCode) y lo usa api/owner.js cuando no hay Resend. */
export function codeRelayEnabled() {
  if (String(process.env.BYTGON_CLOUD || '').trim() === '0') return false;
  if (process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY || process.env.CF_PAGES) return false;
  return true;
}
/** ¿Pueden salir códigos de 6 dígitos por algún camino (Resend propio o relay)? */
export function codesReady() { return mailerReady() || codeRelayEnabled(); }
/** Envío de un código por el relay del cloud (plantilla fija del relay). Jamás lanza. */
export async function sendCodeViaRelay({ to, code, origin = '' }) {
  try { const c = await import('./bytgon-cloud.js'); return await c.sendCode({ to, code, app: 'bytgon-pase', origin }); }
  catch (e) { return { ok: false, code: 'error', detail: String(e?.message || e).slice(0, 200), hint: 'Reintenta en unos segundos o entra con contraseña.' }; }
}

function fromEmail() {
  return String(process.env.FROM_EMAIL || process.env.MAIL_FROM || process.env.CONTACT_FROM_EMAIL || '').trim();
}
function fromAddress() {
  const f = fromEmail();
  if (!f) return FALLBACK_FROM;
  if (/</.test(f)) return f;                       // ya viene con nombre: «Bytgon <x@y>»
  const name = String(process.env.MAIL_FROM_NAME || 'Bytgon').trim() || 'Bytgon';
  return `${name} <${f}>`;
}

/** Foto honesta del correo para el instalador / pase (sin secretos). */
export function mailerStatus() {
  const f = fromEmail();
  const relay = codeRelayEnabled();
  return {
    ready: mailerReady(),
    provider: 'resend',
    from: f || 'onboarding@resend.dev',
    from_is_fallback: !f,
    /* v171 — relay Bytgon Cloud: por defecto los códigos salen por api.bytgon.com si no hay Resend */
    relay, codes_ready: mailerReady() || relay,
    codes_via: mailerReady() ? 'resend' : (relay ? 'bytgon-cloud' : null),
    note: !mailerReady()
      ? (relay
        ? 'Sin Resend propio: los códigos de 6 dígitos salen por el relay de Bytgon Cloud (api.bytgon.com), sin configurar nada. Opcional: tu propio Resend aquí abajo.'
        : 'Sin RESEND_API_KEY: los códigos por correo no se pueden enviar. Consigue una key gratis en resend.com/api-keys.')
      : (!f
        ? 'Remitente de respaldo onboarding@resend.dev: Resend SOLO lo deja escribir al correo del propietario de tu cuenta de Resend. Para escribir a cualquier correo verifica un dominio en resend.com/domains y pon FROM_EMAIL=hola@tudominio.com.'
        : 'Remitente propio configurado (' + f + '). Si el dominio no está verificado en Resend, se reintenta con onboarding@resend.dev.'),
  };
}

async function resendSend(payload) {
  const ctl = new AbortController();
  const t = setTimeout(() => { try { ctl.abort(); } catch {} }, 15000);
  try {
    return await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
  } finally { clearTimeout(t); }
}

/* Traduce el error de Resend a una pista accionable en español. */
export function hintForResend(status, detail = '') {
  const d = String(detail || '');
  if (status === 401) return 'La RESEND_API_KEY no es válida o fue revocada: crea otra en resend.com/api-keys y guárdala en Setup → ✉ Correo.';
  if (status === 403 && /testing emails|your own email|only send/i.test(d)) return 'Resend está en modo prueba: con onboarding@resend.dev SOLO puede enviar al correo del dueño de la cuenta de Resend. Solución: verifica tu dominio en resend.com/domains y pon FROM_EMAIL con ese dominio (Setup → ✉ Correo), o entra con contraseña.';
  if (status === 403) return 'Resend rechazó el envío (permiso). Comprueba que la key tenga permiso de envío y que el dominio del remitente esté verificado.';
  if (status === 422 || status === 400) return 'Resend no aceptó el remitente o el destinatario. Revisa FROM_EMAIL (dominio verificado) y que el correo destino sea válido.';
  if (status === 429) return 'Resend limita el ritmo: espera un minuto y vuelve a pedir el código.';
  if (status === 0) return 'No hubo respuesta de Resend (red del servidor). Reintenta en unos segundos.';
  return 'Resend devolvió un error. Revisa la key y el remitente en Setup → ✉ Correo.';
}

function extractMessage(txt) {
  try { const j = JSON.parse(txt); return String(j.message || j.error || txt).slice(0, 300); } catch { return String(txt || '').slice(0, 300); }
}

/**
 * Envía un correo. { to, subject, html, text? }
 * Devuelve { ok, id?, from?, fallback?, reason?, status?, detail?, hint? } — jamás lanza.
 */
export async function sendMail({ to, subject, html, text = '' }) {
  try {
    if (!mailerReady()) return { ok: false, reason: 'sin-resend', status: 0, detail: 'RESEND_API_KEY no configurada', hint: mailerStatus().note };
    const dest = String(to || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dest)) return { ok: false, reason: 'destino', status: 0, detail: 'correo destino inválido: ' + dest, hint: 'Escribe un correo válido.' };
    const base = { to: [dest], subject: String(subject || ''), html: String(html || ''), text: text || undefined };
    const primary = fromAddress();
    let r = await resendSend({ ...base, from: primary });
    if (r.ok) { let id = null; try { id = (await r.json()).id || null; } catch {} return { ok: true, id, from: primary }; }
    const firstDetail = extractMessage(await r.text().catch(() => ''));
    // Dominio del from sin verificar (403/422/400) → reintento con el
    // remitente siempre permitido por Resend (patrón de contact.js).
    if (primary !== FALLBACK_FROM && (r.status === 403 || r.status === 422 || r.status === 400)) {
      const r2 = await resendSend({ ...base, from: FALLBACK_FROM });
      if (r2.ok) { let id = null; try { id = (await r2.json()).id || null; } catch {} return { ok: true, id, from: FALLBACK_FROM, fallback: true, warning: `El remitente propio falló (${r.status}: ${firstDetail}); se envió con onboarding@resend.dev.` }; }
      const d2 = extractMessage(await r2.text().catch(() => ''));
      return { ok: false, reason: 'resend-error', status: r2.status, detail: `remitente propio (${r.status}): ${firstDetail} · respaldo (${r2.status}): ${d2}`, hint: hintForResend(r2.status, d2) };
    }
    return { ok: false, reason: 'resend-error', status: r.status, detail: `${r.status}: ${firstDetail}`, hint: hintForResend(r.status, firstDetail) };
  } catch (e) {
    const msg = String(e?.message || e).slice(0, 200);
    return { ok: false, reason: 'red', status: 0, detail: msg, hint: hintForResend(0, msg) };
  }
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Plantilla de la casa para códigos de 6 dígitos (pase de casa y Bytgon
 * Base comparten estética: cabecera oscura + acento amarillo).
 * { code, title, intro, appName? }
 */
export function codeEmailHtml({ code, title = 'Tu código de acceso', intro = 'Usa este código para entrar. Caduca en 10 minutos.', appName = 'Bytgon' }) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#fff;">
    <div style="background:#0C0D0D;color:#fff;padding:28px 24px;">
      <div style="color:#FFDA40;font-size:12px;letter-spacing:2px;text-transform:uppercase;font-weight:600;">${esc(appName)}</div>
      <h1 style="margin:8px 0 0;font-size:22px;font-weight:700;color:#fff;">${esc(title)}</h1>
    </div>
    <div style="padding:28px 24px;color:#222;line-height:1.7;font-size:15px;">
      <p style="margin:0 0 18px;">${esc(intro)}</p>
      <div style="text-align:center;margin:0 0 18px;">
        <span style="display:inline-block;background:#0C0D0D;color:#FFDA40;font-size:32px;font-weight:800;letter-spacing:10px;padding:14px 22px;border-radius:12px;">${esc(code)}</span>
      </div>
      <p style="margin:0;color:#666;font-size:13px;">Si no has pedido este código, puedes ignorar este correo tranquilamente: sin el código nadie puede entrar.</p>
    </div>
  </div></body></html>`;
}

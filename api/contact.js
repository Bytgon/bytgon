export const config = { runtime: 'edge' };

// Rate limit: 5 per 10 min per IP
const RATE_WINDOW_MS = 10 * 60_000;
const RATE_MAX = 5;
const rateStore = new Map();

const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10MB
const ALLOWED_MIME = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf',
]);

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(),
      ...extra,
    },
  });
}

function getIP(req) {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

function checkRate(ip) {
  const now = Date.now();
  const rec = rateStore.get(ip);
  if (!rec || now - rec.windowStart > RATE_WINDOW_MS) {
    rateStore.set(ip, { count: 1, windowStart: now });
    return { ok: true };
  }
  rec.count += 1;
  if (rec.count > RATE_MAX) {
    return { ok: false, retryAfter: Math.ceil((RATE_WINDOW_MS - (now - rec.windowStart)) / 1000) };
  }
  return { ok: true };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function planLabel(key) {
  switch (key) {
    case 'web': return 'Landing Page Website Pro — 350€';
    case 'logo': return 'Diseño de Logotipo Pro — 90€';
    case 'ai': return 'Agente de IA / Web Chat — 130€';
    case 'pack': return 'WEB + LOGO + AI CHAT — 500€';
    case 'viral': return 'Viral Video Pro — consulta';
    case 'followers': return 'Social Media Organic Followers — consulta';
    case 'video': return 'Película / Vídeo para tu Marca — consulta';
    default: return '—';
  }
}

function formatGrowth(views, followers, videoDuration) {
  const parts = [];
  if (views) parts.push(`Visitas objetivo: ${Number(views).toLocaleString('es-ES')}`);
  if (followers) parts.push(`Seguidores objetivo: ${Number(followers).toLocaleString('es-ES')}`);
  if (videoDuration) {
    const s = Number(videoDuration);
    let txt;
    if (s < 60) txt = `${s}s`;
    else if (s < 3600) txt = `${Math.round(s/60)}min`;
    else txt = `${(s/3600).toFixed(1)}h`;
    parts.push(`Duración vídeo: ${txt}`);
  }
  return parts.join(' · ');
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function buildAdminHtml({ name, email, brand, phone, planKey, growth, budget, description, attachments }) {
  const row = (label, val) => `
    <tr>
      <td style="padding:12px 16px;background:#fafafa;border-bottom:1px solid #eee;font-weight:600;color:#0C0D0D;width:180px;">${esc(label)}</td>
      <td style="padding:12px 16px;border-bottom:1px solid #eee;color:#222;">${val}</td>
    </tr>`;
  const attList = attachments.length
    ? '<ul style="margin:0;padding-left:18px;color:#222;">' + attachments.map(a => `<li>${esc(a.filename)} (${(a.size/1024).toFixed(1)} KB)</li>`).join('') + '</ul>'
    : '<span style="color:#888;">Sin archivos</span>';
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:640px;margin:0 auto;background:#fff;">
    <div style="background:#0C0D0D;color:#fff;padding:32px 28px;">
      <div style="color:#FFDA40;font-size:12px;letter-spacing:2px;text-transform:uppercase;font-weight:600;">Bytgon · Nuevo contacto</div>
      <h1 style="margin:8px 0 0;font-size:26px;font-weight:700;color:#fff;">Nueva solicitud de presupuesto</h1>
    </div>
    <table role="presentation" style="width:100%;border-collapse:collapse;">
      ${row('Nombre', esc(name))}
      ${row('Email', `<a href="mailto:${esc(email)}" style="color:#0C0D0D;">${esc(email)}</a>`)}
      ${row('Marca', esc(brand || '—'))}
      ${row('Teléfono', phone ? `<a href="tel:${esc(phone)}" style="color:#0C0D0D;">${esc(phone)}</a>` : '—')}
      ${row('Plan de interés', esc(planLabel(planKey)))}
      ${row('Crecimiento en redes', growth ? esc(growth) : '—')}
      ${row('Presupuesto a invertir', budget ? esc(budget) : '—')}
      ${row('Descripción', `<div style="white-space:pre-wrap;">${esc(description)}</div>`)}
      ${row('Archivos adjuntos', attList)}
    </table>
    <div style="padding:20px 28px;background:#fafafa;border-top:1px solid #eee;color:#666;font-size:13px;text-align:center;">
      Responde directamente a este email para contactar al cliente.
    </div>
  </div></body></html>`;
}

function buildUserHtml({ name }) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#fff;">
    <div style="background:#0C0D0D;color:#fff;padding:36px 28px;text-align:center;">
      <div style="font-size:42px;">💌</div>
      <h1 style="margin:12px 0 0;font-size:26px;font-weight:700;color:#fff;">¡Hemos recibido tu mensaje!</h1>
    </div>
    <div style="padding:32px 28px;color:#222;line-height:1.7;font-size:15px;">
      <p style="margin:0 0 16px;">Hola <strong>${esc(name)}</strong>,</p>
      <p style="margin:0 0 16px;">Gracias por confiar en <strong>Bytgon</strong>. Un experto se pondrá en contacto contigo en menos de <strong>24 horas</strong>.</p>
      <p style="margin:0 0 12px;">Mientras tanto, te recomendamos preparar:</p>
      <ul style="margin:0 0 20px;padding-left:20px;">
        <li>Referencias de marcas o webs que te gusten.</li>
        <li>Logos, colores o materiales existentes.</li>
        <li>Textos o ideas que quieras incluir.</li>
      </ul>
      <p style="margin:24px 0 0;color:#666;">El equipo de Bytgon ♥</p>
    </div>
  </div></body></html>`;
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (req.method !== 'POST') {
    return json(405, { error: 'Method Not Allowed' });
  }

  const ip = getIP(req);
  const rl = checkRate(ip);
  if (!rl.ok) {
    return json(429, { error: 'Rate limit exceeded', retryAfter: rl.retryAfter }, { 'Retry-After': String(rl.retryAfter) });
  }

  const RESEND_API_KEY = process.env.RESEND_API_KEY;
  const TO_EMAIL = process.env.CONTACT_TO_EMAIL || 'tu-correo@ejemplo.com';
  const FROM_EMAIL = process.env.CONTACT_FROM_EMAIL || 'hola@tudominio.com';
  // Remitente de fallback (siempre permitido por Resend, sin necesidad de verificar dominio)
  const FALLBACK_FROM = 'Bytgon <onboarding@resend.dev>';
  if (!RESEND_API_KEY) {
    return json(500, { error: 'Server misconfigured: missing RESEND_API_KEY' });
  }

  let form;
  try {
    form = await req.formData();
  } catch {
    return json(400, { error: 'Expected multipart/form-data' });
  }

  // Honeypot — silently succeed so bots don't know
  const honeypot = (form.get('website') || '').toString().trim();
  if (honeypot) {
    return json(200, { ok: true });
  }

  const name = (form.get('name') || '').toString().trim();
  const email = (form.get('email') || '').toString().trim();
  const brand = (form.get('brand') || '').toString().trim();
  const phone = (form.get('phone') || '').toString().trim();
  const description = (form.get('description') || '').toString().trim();
  const planKey = (form.get('plan_selected') || '').toString().trim();
  const growth_views = (form.get('growth_views') || '').toString().trim();
  const growth_followers = (form.get('growth_followers') || '').toString().trim();
  const growth_video_duration = (form.get('growth_video_duration') || '').toString().trim();
  const growth_budget = (form.get('growth_budget') || '').toString().trim();

  if (!name) return json(400, { error: 'Nombre requerido' });
  if (!email || !EMAIL_RE.test(email)) return json(400, { error: 'Email inválido' });
  if (!description) return json(400, { error: 'Descripción requerida' });

  // Attachments
  const rawFiles = form.getAll('attachments').filter((f) => f && typeof f === 'object' && 'arrayBuffer' in f);
  if (rawFiles.length > MAX_FILES) {
    return json(400, { error: `Máximo ${MAX_FILES} archivos` });
  }
  const attachments = [];
  for (const f of rawFiles) {
    if (!f.size) continue;
    if (f.size > MAX_FILE_BYTES) {
      return json(400, { error: `Archivo demasiado grande: ${f.name}` });
    }
    if (!ALLOWED_MIME.has(f.type)) {
      return json(400, { error: `Tipo de archivo no permitido: ${f.type || 'desconocido'}` });
    }
    const buf = await f.arrayBuffer();
    attachments.push({
      filename: f.name || 'archivo',
      content: arrayBufferToBase64(buf),
      size: f.size,
      type: f.type,
    });
  }

  const growth = formatGrowth(growth_views, growth_followers, growth_video_duration);
  const budget = growth_budget ? `${Number(growth_budget).toLocaleString('es-ES')} €` : '';

  const adminHtml = buildAdminHtml({ name, email, brand, phone, planKey, growth, budget, description, attachments });
  const userHtml = buildUserHtml({ name });

  const subject = `Nueva solicitud · ${name}${brand ? ' · ' + brand : ''}`;

  // Email 1: to admin with attachments + reply-to user
  const buildAdminPayload = (fromAddr) => ({
    from: fromAddr,
    to: [TO_EMAIL],
    reply_to: email,
    subject,
    html: adminHtml,
    attachments: attachments.map(a => ({ filename: a.filename, content: a.content })),
  });

  // Email 2: confirmation to user
  const buildUserPayload = (fromAddr) => ({
    from: fromAddr,
    to: [email],
    subject: '¡Hemos recibido tu mensaje! · Bytgon',
    html: userHtml,
  });

  const sendResend = (payload) => fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const primaryFrom = `Bytgon <${FROM_EMAIL}>`;

  try {
    // Intento 1: con dominio configurado
    let r1 = await sendResend(buildAdminPayload(primaryFrom));
    let usedFallback = false;
    let firstErrorDetail = '';

    if (!r1.ok) {
      firstErrorDetail = (await r1.text()).slice(0, 400);
      // Si es problema de dominio/from (típicamente 403/422), reintenta con onboarding@resend.dev
      if (r1.status === 403 || r1.status === 422 || r1.status === 400) {
        const r1b = await sendResend(buildAdminPayload(FALLBACK_FROM));
        if (!r1b.ok) {
          const t2 = await r1b.text();
          return json(502, {
            error: 'No se pudo enviar el email al administrador',
            detail: `Primary (${r1.status}): ${firstErrorDetail} | Fallback (${r1b.status}): ${t2.slice(0, 300)}`,
          });
        }
        usedFallback = true;
      } else {
        return json(502, { error: 'No se pudo enviar el email al administrador', detail: `${r1.status}: ${firstErrorDetail}` });
      }
    }

    // Email al usuario (best-effort)
    try {
      const userFrom = usedFallback ? FALLBACK_FROM : primaryFrom;
      const r2 = await sendResend(buildUserPayload(userFrom));
      if (!r2.ok && !usedFallback) {
        // Reintenta con fallback silenciosamente
        await sendResend(buildUserPayload(FALLBACK_FROM));
      }
    } catch { /* ignore */ }

    return json(200, { ok: true, fallback: usedFallback || undefined });
  } catch (err) {
    return json(500, { error: 'Fallo de red', detail: String(err).slice(0, 300) });
  }
}

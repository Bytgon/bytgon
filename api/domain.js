export const config = { runtime: 'edge' };

const TLDS = ['com','es','net','org','eu','app','io','ai','cloud','co','dev','tech','online','store','shop'];

// Rate limit: 30 lookups / minute / IP
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 30;
const rateStore = new Map();

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}
function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders() },
  });
}
function getIP(req) {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}
function rateOk(ip) {
  const now = Date.now();
  const arr = (rateStore.get(ip) || []).filter(t => now - t < RATE_WINDOW_MS);
  if (arr.length >= RATE_MAX) return false;
  arr.push(now);
  rateStore.set(ip, arr);
  return true;
}

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.trim().toLowerCase();
  // strip protocol + www + path
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('?')[0];
  // if user typed something.tld, keep only the SLD (left part)
  if (s.includes('.')) s = s.split('.')[0];
  // valid label: letters, digits, hyphens (no leading/trailing hyphen), 1-63 chars
  s = s.replace(/[^a-z0-9-]/g, '');
  s = s.replace(/^-+|-+$/g, '');
  return s.slice(0, 63);
}

// Use Cloudflare DNS-over-HTTPS. If a domain has authoritative records (NS / SOA / A),
// it's registered. NXDOMAIN (status 3) means available.
async function checkAvailability(fqdn) {
  try {
    // Query NS (most reliable for "is this domain registered")
    const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(fqdn)}&type=NS`;
    const res = await fetch(url, { headers: { 'accept': 'application/dns-json' } });
    if (!res.ok) return { available: null, error: 'dns_error' };
    const data = await res.json();
    // Status 0 = NOERROR, 3 = NXDOMAIN
    if (data.Status === 3) return { available: true };
    if (data.Status === 0) {
      // Has Answer or Authority => registered
      const hasAnswer = Array.isArray(data.Answer) && data.Answer.length > 0;
      const hasAuthority = Array.isArray(data.Authority) && data.Authority.length > 0;
      // If Authority only has SOA for the parent TLD, the domain itself may be free.
      // Check: any SOA whose name === fqdn means registered. Otherwise free.
      if (hasAnswer) return { available: false };
      if (hasAuthority) {
        const ownsSOA = data.Authority.some(a => {
          const name = (a.name || '').replace(/\.$/, '').toLowerCase();
          return name === fqdn.toLowerCase();
        });
        return { available: !ownsSOA };
      }
      return { available: true };
    }
    return { available: null, error: 'dns_status_' + data.Status };
  } catch (e) {
    return { available: null, error: 'fetch_failed' };
  }
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const ip = getIP(req);
  if (!rateOk(ip)) return json(429, { error: 'rate_limited' });

  let body;
  try { body = await req.json(); } catch { return json(400, { error: 'invalid_json' }); }

  const name = sanitizeName(body && body.name);
  if (!name || name.length < 1) return json(400, { error: 'invalid_name' });

  const tlds = (Array.isArray(body && body.tlds) && body.tlds.length)
    ? body.tlds.filter(t => typeof t === 'string' && /^[a-z]{2,10}$/i.test(t)).map(t => t.toLowerCase())
    : TLDS;

  const results = await Promise.all(tlds.map(async (tld) => {
    const fqdn = `${name}.${tld}`;
    const r = await checkAvailability(fqdn);
    return { tld, domain: fqdn, available: r.available, error: r.error || null };
  }));

  return json(200, { name, results });
}

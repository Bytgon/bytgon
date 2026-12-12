// /api/admin-browser.js — v42 — Browser headless gratis
//
// Estrategia:
//   1. Browserless.io   (BROWSERLESS_TOKEN) — síncrono, rápido, 1000 unidades/mes free
//   2. ScrapingBee      (SCRAPINGBEE_API_KEY) — 1000 créditos/mes free
//   3. GitHub Actions   (Playwright) — gratis ilimitado dentro del límite de Actions
//        - Dispara workflow_dispatch a .github/workflows/playwright-browse.yml
//        - Polling al repo en tmp/browser/<jobId>.json (commiteado por la Action)
//   4. fetch crudo (sin JS) — última red de seguridad
//
// Endpoints:
//   POST /api/admin-browser    {url, action?: 'render'|'screenshot'|'pdf'|'extract', selector?, wait_ms?}
//   GET  /api/admin-browser?jobId=...   (sólo modo GH Actions, devuelve resultado cuando esté listo)
//
// Variables Vercel:
//   GITHUB_TOKEN, GITHUB_REPO (owner/repo), GITHUB_BRANCH (default: main)
//   BROWSERLESS_TOKEN (opcional), SCRAPINGBEE_API_KEY (opcional)
//   ADMIN_EMAILS, FIREBASE_PROJECT_ID
//
// Auth: Firebase ID token + ADMIN_EMAILS (mismo patrón que el resto).

export const config = { runtime: 'nodejs', maxDuration: 60 };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { safeFetch } from '../lib/net-guard.js';   /* v225 */

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  return await new Promise((resolve, reject) => {
    let s = ''; req.on('data', c => s += c); req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } }); req.on('error', reject);
  });
}

/* ---------- Browserless ---------- */
async function viaBrowserless({ url, action, selector, wait_ms }) {
  const tok = process.env.BROWSERLESS_TOKEN;
  if (!tok) return null;
  const base = process.env.BROWSERLESS_URL || 'https://production-sfo.browserless.io';
  if (action === 'screenshot') {
    const r = await fetch(`${base}/screenshot?token=${tok}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, options: { fullPage: true, type: 'png' }, waitForTimeout: wait_ms || 1500 })
    });
    if (!r.ok) throw new Error(`browserless ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    return { ok: true, provider: 'browserless', type: 'image/png', base64: buf.toString('base64') };
  }
  if (action === 'pdf') {
    const r = await fetch(`${base}/pdf?token=${tok}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, options: { format: 'A4' } })
    });
    if (!r.ok) throw new Error(`browserless ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    return { ok: true, provider: 'browserless', type: 'application/pdf', base64: buf.toString('base64') };
  }
  // default: render HTML
  const r = await fetch(`${base}/content?token=${tok}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, waitForTimeout: wait_ms || 1500, ...(selector ? { waitForSelector: { selector } } : {}) })
  });
  if (!r.ok) throw new Error(`browserless ${r.status}`);
  const html = await r.text();
  return { ok: true, provider: 'browserless', type: 'text/html', html, text: htmlToText(html) };
}

/* ---------- ScrapingBee ---------- */
async function viaScrapingBee({ url, action, wait_ms }) {
  const key = process.env.SCRAPINGBEE_API_KEY;
  if (!key) return null;
  const params = new URLSearchParams({
    api_key: key, url, render_js: 'true', wait: String(wait_ms || 1500),
    ...(action === 'screenshot' ? { screenshot: 'true', screenshot_full_page: 'true' } : {})
  });
  const r = await fetch(`https://app.scrapingbee.com/api/v1/?${params}`);
  if (!r.ok) throw new Error(`scrapingbee ${r.status}`);
  if (action === 'screenshot') {
    const buf = Buffer.from(await r.arrayBuffer());
    return { ok: true, provider: 'scrapingbee', type: 'image/png', base64: buf.toString('base64') };
  }
  const html = await r.text();
  return { ok: true, provider: 'scrapingbee', type: 'text/html', html, text: htmlToText(html) };
}

/* ---------- GitHub Actions (Playwright) ---------- */
async function viaGitHubAction({ url, action, selector, wait_ms }) {
  const tok = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  if (!tok || !repo) return null;
  const branch = process.env.GITHUB_BRANCH || 'main';
  const jobId = 'job_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const dispatch = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/playwright-browse.yml/dispatches`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${tok}`, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'bytgon-browser' },
    body: JSON.stringify({ ref: branch, inputs: { url, action: action || 'render', selector: selector || '', wait_ms: String(wait_ms || 1500), job_id: jobId } })
  });
  if (!dispatch.ok) throw new Error(`gh dispatch ${dispatch.status}: ${(await dispatch.text()).slice(0,180)}`);
  return { ok: true, provider: 'github-actions', async: true, job_id: jobId, hint: `Resultado en tmp/browser/${jobId}.json (poll GET ?jobId=${jobId})` };
}

async function pollGitHubJob(jobId) {
  const tok = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!tok || !repo) return { ok: false, error: 'no-github' };
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/tmp/browser/${jobId}.json?ref=${branch}`, {
    headers: { 'Authorization': `Bearer ${tok}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'bytgon-browser' }
  });
  if (r.status === 404) return { ok: false, pending: true };
  if (!r.ok) return { ok: false, error: `gh ${r.status}` };
  const d = await r.json();
  const content = Buffer.from(d.content || '', 'base64').toString('utf8');
  try { return { ok: true, result: JSON.parse(content) }; } catch { return { ok: false, error: 'bad-json' }; }
}

/* ---------- Plain fetch fallback ---------- */
async function viaFetch({ url }) {
  /* v225 · por la guarda de red: es una herramienta para la web pública; ni la dirección ni una redirección pueden llevar a un
     servicio interno de la máquina */
  let r;
  try { r = await safeFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 bytgon-browser' }, maxBytes: 12 * 1024 * 1024 }); }
  catch (e) { return { ok: false, provider: 'fetch', error: String((e && e.message) || e) }; }
  const html = r.buffer.toString('utf8');
  return { ok: true, provider: 'fetch', type: 'text/html', status: r.status, html, text: htmlToText(html) };
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 50000);
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST' && req.method !== 'GET') return json(res, 405, { ok: false, error: 'method' });
    await verifyFirebaseHeaderOrThrow(req);

    if (req.method === 'GET') {
      const u = new URL(req.url, 'http://x');
      const jobId = u.searchParams.get('jobId');
      if (!jobId) return json(res, 400, { ok: false, error: 'missing jobId' });
      return json(res, 200, await pollGitHubJob(jobId));
    }

    const body = await readBody(req);
    const url = String(body.url || '').trim();
    if (!/^https?:\/\//.test(url)) return json(res, 400, { ok: false, error: 'bad url' });
    const action = body.action || 'render';
    const selector = body.selector || '';
    const wait_ms = Number(body.wait_ms) || 1500;
    const provider = body.provider || 'auto';

    const order = provider === 'auto'
      ? [viaBrowserless, viaScrapingBee, viaGitHubAction, viaFetch]
      : [{ browserless: viaBrowserless, scrapingbee: viaScrapingBee, github: viaGitHubAction, fetch: viaFetch }[provider] || viaFetch];

    for (const fn of order) {
      try {
        const r = await fn({ url, action, selector, wait_ms });
        if (r) return json(res, 200, r);
      } catch (e) {
        console.warn('[admin-browser]', fn.name, e.message);
      }
    }
    return json(res, 502, { ok: false, error: 'all providers failed' });
  } catch (e) {
    const status = e.message?.includes('Unauthorized') ? 401 : 500;
    return json(res, status, { ok: false, error: e.message });
  }
}

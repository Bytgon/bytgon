// /api/browser-proxy.js — v144 «🐲 BYTGON BROWSER — motor de navegación»
// ============================================================================
// El corazón del Bytgon Browser (/browser-lab.html): un PROXY que REESCRIBE
// las páginas para que se vean dentro de la central como un navegador de
// verdad, saltándose el bloqueo de framing (X-Frame-Options / CSP) porque el
// contenido se sirve desde NUESTRO propio origen. Para las webs que no se
// dejan (JS pesado, muros) hay captura/lectura vía proveedores headless
// (mismos que api/admin-browser.js). Y — la joya — un PUENTE CON EL AGENTE:
// Bytgon encola una navegación y el navegador ABIERTO la ejecuta EN VIVO
// delante del usuario (mismo patrón que la 🖥 Terminal v71), en armonía.
//
// v225 · CIERRE: (1) cada descarga pasa por la GUARDA DE RED (lib/net-guard.js): se valida cada salto de una redirección, el
// nombre se resuelve una vez y se conecta a esa dirección, y si no resuelve no se pasa. Antes se miraba solo el primer nombre y
// se seguían las redirecciones: una página abierta aquí podía pedir, a través del proxy, un servicio interno de la máquina.
// (2) TODO lo que se sirve lleva «Content-Security-Policy: sandbox»: aunque una dirección del proxy se abra fuera del marco
// (una ventana nueva, un enlace pegado), el contenido ajeno NUNCA corre en el origen del panel. (3) Tope de uso por pase.
//
// SEGURIDAD (importante): el iframe del lab carga esto en modo `sandbox`
// SIN allow-same-origin → origen OPACO. Así la web ajena NO puede leer el
// token/localStorage del panel ni llamar a /api con la sesión del usuario.
// Todo lo rico (buscar, zoom, lector, modo oscuro, extraer) lo hace el
// PUENTE inyectado y se pilota por postMessage. Además: guard anti-SSRF
// (IPs privadas / metadata bloqueadas, con resolución DNS) y tickets HMAC
// con caducidad para los GET de sub-recursos (imágenes/CSS), que un iframe
// no puede firmar con bearer.
//
// Endpoints (todos bajo /api/browser-proxy):
//   GET  ?op=ticket                      (bearer)  → { ok, ticket, exp }
//   GET  ?op=queue                       (bearer)  → { ok, items:[…] }  (lee+vacía la cola del agente)
//   POST { op:'enqueue', url, note? }    (bearer)  → encola navegación para el lab abierto
//   POST { op:'read', url }              (bearer)  → { ok, url, title, text, links } (para el agente)
//   POST { op:'shot', url, full? }       (bearer)  → { ok, type, base64 } (captura, si hay proveedor)
//   POST { op:'form', u, k, method, data }(ticket) → { ok, url, html } (envío de formularios)
//   GET  ?u=<b64url(abs)>&k=<ticket>      (ticket)  → la página/recurso reescrito (lo carga el iframe)
//   GET  ?op=raw&u=<b64url>&k=<ticket>    (ticket)  → fuente cruda (ver código fuente)
// Auth: Firebase ID token + ADMIN_EMAILS (mint/queue/read/shot) · ticket HMAC (render).
// ============================================================================

export const config = { runtime: 'nodejs', maxDuration: 60 };

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeFetch, checkUrl, GuardError } from '../lib/net-guard.js';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

export const PROXY_BUILD = '225.0';
/* v225 · lo que sirve este proxy es contenido AJENO: se entrega siempre aislado (origen opaco, sin ventanas nuevas, sin navegar la
   página de arriba) y sin dejar que el navegador adivine el tipo. Vale igual dentro del marco del lab que abierto a pelo. */
const SANDBOX = 'sandbox allow-scripts allow-forms allow-modals allow-downloads';
const MAX_BYTES = 40 * 1024 * 1024;   /* una página o un recurso; lo que pase de aquí no se sirve por el proxy */

/* ------------------------------------------------------------------ helpers */
function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}
const b64u = {
  enc: (s) => Buffer.from(String(s), 'utf8').toString('base64url'),
  dec: (s) => Buffer.from(String(s), 'base64url').toString('utf8'),
};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36 Bytgon/1.0';

/* ------------------------------------------------------- ticket HMAC (render) */
function proxySecret() {
  if (process.env.BYTGON_PROXY_SECRET) return process.env.BYTGON_PROXY_SECRET;
  try {
    const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
    const dir = path.join(root, '.bytgon-sync');
    const f = path.join(dir, 'proxy.secret');
    if (fs.existsSync(f)) { const s = fs.readFileSync(f, 'utf8').trim(); if (s) return s; }
    fs.mkdirSync(dir, { recursive: true });
    const s = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(f, s);
    return s;
  } catch {}
  if (!globalThis.__byProxySecret) globalThis.__byProxySecret = process.env.ADMIN_TOKEN || crypto.randomBytes(24).toString('hex');
  return globalThis.__byProxySecret;
}
function mintTicket(hours = 4) {
  const exp = Date.now() + Math.round(hours * 3600e3);
  const h = crypto.createHmac('sha256', proxySecret()).update(String(exp)).digest('base64url');
  return exp.toString(36) + '.' + h;
}
function checkTicket(t) {
  try {
    const [e, h] = String(t).split('.');
    const exp = parseInt(e, 36);
    if (!exp || exp < Date.now()) return false;
    const h2 = crypto.createHmac('sha256', proxySecret()).update(String(exp)).digest('base64url');
    const a = Buffer.from(h), b = Buffer.from(h2);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
}

/* -------------------------------------------------------------- guarda de red (v225) */
/* ¿Se puede pedir esta dirección? Lo decide lib/net-guard.js (direcciones internas, la propia máquina, nombres que no
   resuelven…). Aquí solo se pregunta antes de empezar; la descarga vuelve a validarlo en CADA salto. */
async function ssrfOk(target) {
  try { await checkUrl(/^https?:\/\//i.test(String(target)) ? String(target) : 'http://' + String(target) + '/'); return true; }
  catch { return false; }
}
/* tope de uso por pase: quien vea un pase (cualquier página abierta lo ve) no puede usar el servidor como proxy a destajo */
const BUDGET = new Map(); const BUDGET_REQ = 9000, BUDGET_BYTES = 3 * 1024 * 1024 * 1024, BUDGET_WINDOW = 3600e3;
function spend(ticket, bytes) {
  const now = Date.now(); let b = BUDGET.get(ticket);
  if (!b || now - b.t0 > BUDGET_WINDOW) { b = { t0: now, n: 0, bytes: 0 }; BUDGET.set(ticket, b); if (BUDGET.size > 400) for (const [k, v] of BUDGET) if (now - v.t0 > BUDGET_WINDOW) BUDGET.delete(k); }
  b.n += bytes ? 0 : 1; b.bytes += bytes || 0;
  return b.n <= BUDGET_REQ && b.bytes <= BUDGET_BYTES;
}
function validTarget(u) {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x : null; } catch { return null; }
}

/* ------------------------------------------------------------- upstream fetch */
/* v225 · por la guarda de red: redirecciones a mano con cada salto validado, conexión a la dirección ya comprobada, tope de
   tiempo y de tamaño. Lanza GuardError (code 'blocked' si el destino —o un salto— es interno). */
async function fetchUpstream(url, { method = 'GET', headers = {}, body = null, timeoutMs = 25000 } = {}) {
  return safeFetch(url, { method, headers: { 'User-Agent': UA, ...headers }, body, timeoutMs: Math.min(Math.max(timeoutMs, 1000), 45000), maxBytes: MAX_BYTES });
}
const isBlocked = (e) => e instanceof GuardError && (e.code === 'blocked' || e.code === 'bad-url');

/* ------------------------------------------------------ URL rewriting helpers */
function makeProxUrl(absUrl, ticket, raw = false) {
  return `/api/browser-proxy?${raw ? 'op=raw&' : ''}u=${b64u.enc(absUrl)}&k=${encodeURIComponent(ticket)}`;
}
function absolutize(ref, base) {
  try { return new URL(ref, base).toString(); } catch { return null; }
}
// ¿es una URL "navegable" que debe pasar por el proxy? (evita javascript:, data:, mailto:, blob:, #ancla)
function routable(ref) {
  const s = String(ref || '').trim();
  if (!s) return false;
  if (/^(javascript:|data:|mailto:|tel:|blob:|about:|#|vbscript:)/i.test(s)) return false;
  return true;
}
function rewriteRef(ref, base, ticket) {
  if (!routable(ref)) return ref;
  const abs = absolutize(ref, base);
  if (!abs || !/^https?:/i.test(abs)) return ref;
  return makeProxUrl(abs, ticket);
}
function rewriteSrcset(val, base, ticket) {
  return String(val).split(',').map((part) => {
    const seg = part.trim(); if (!seg) return '';
    const sp = seg.split(/\s+/);
    sp[0] = rewriteRef(sp[0], base, ticket);
    return sp.join(' ');
  }).filter(Boolean).join(', ');
}
// Reescribe url(...) y @import dentro de CSS (texto de un .css o de un <style>)
function rewriteCss(css, base, ticket) {
  let out = String(css).replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => {
    const nu = rewriteRef(u.trim(), base, ticket);
    return `url(${q}${nu}${q})`;
  });
  out = out.replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, u) => `@import ${q}${rewriteRef(u, base, ticket)}${q}`);
  return out;
}

const ATTR_URL = ['href', 'src', 'action', 'poster', 'formaction', 'data-src', 'data-href', 'data-original', 'data-lazy-src'];
function rewriteHtml(html, base, ticket) {
  let out = String(html);

  // 0) fuera cabeceras CSP en <meta>, integrity (SRI) y nonces (rompen al modificar recursos)
  out = out.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '');
  out = out.replace(/\sintegrity=(["'])[^"']*\1/gi, '');
  out = out.replace(/\snonce=(["'])[^"']*\1/gi, '');
  // <base href> del original: lo capturamos para resolver relativos y lo quitamos
  const baseTag = out.match(/<base[^>]+href=["']([^"']+)["'][^>]*>/i);
  if (baseTag) { const nb = absolutize(baseTag[1], base); if (nb) base = nb; }
  out = out.replace(/<base[^>]*>/gi, '');

  // 1) atributos con URL (href/src/action/poster/formaction/data-*)
  const attrRx = new RegExp(`\\s(${ATTR_URL.join('|')})=(["'])(.*?)\\2`, 'gi');
  out = out.replace(attrRx, (m, attr, q, val) => ` ${attr}=${q}${rewriteRef(val, base, ticket)}${q}`);

  // 2) srcset (img/source)
  out = out.replace(/\ssrcset=(["'])(.*?)\1/gi, (m, q, val) => ` srcset=${q}${rewriteSrcset(val, base, ticket)}${q}`);
  out = out.replace(/\simagesrcset=(["'])(.*?)\1/gi, (m, q, val) => ` imagesrcset=${q}${rewriteSrcset(val, base, ticket)}${q}`);

  // 3) style="" inline con url(...)
  out = out.replace(/\sstyle=(["'])(.*?)\1/gi, (m, q, val) => ` style=${q}${rewriteCss(val, base, ticket)}${q}`);

  // 4) bloques <style>…</style>
  out = out.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (m, at, css) => `<style${at}>${rewriteCss(css, base, ticket)}</style>`);

  // 5) inyecta el PUENTE. NO ponemos <base>: los refs reescritos son de ruta
  //    absoluta (/api/browser-proxy?…) y el documento se sirve desde NUESTRO
  //    origen, así que resuelven bien solos; un <base> al sitio real rompería
  //    esos /api absolutos, y uno al proxy rompería los relativos sin cazar.
  const inject = bridgeScript(base, ticket);
  if (/<head[^>]*>/i.test(out)) out = out.replace(/<head([^>]*)>/i, (m, a) => `<head${a}>${inject}`);
  else if (/<html[^>]*>/i.test(out)) out = out.replace(/<html([^>]*)>/i, (m, a) => `<html${a}><head>${inject}</head>`);
  else out = inject + out;

  return out;
}

/* --------------------------------------- el PUENTE inyectado en cada página */
// Corre DENTRO del iframe sandbox (origen opaco). Reporta la URL al lab por
// postMessage, atrapa target=_blank / window.open, parchea history y fetch/XHR
// para que la navegación por JS también pase por el proxy, y expone un RPC
// (buscar, zoom, lector, modo oscuro, scroll, extraer texto) que el lab pilota.
function bridgeScript(base, ticket) {
  const cfg = JSON.stringify({ base, ticket });
  return `<script>(function(){try{
  var BY=${cfg}; var ORIGIN='';
  function post(m){try{parent.postMessage(Object.assign({__bytgon:1},m),'*');}catch(e){}}
  function enc(s){try{return btoa(unescape(encodeURIComponent(s)));}catch(e){return '';}}
  function prox(u){try{ if(!u)return u; if(/^(javascript:|data:|mailto:|tel:|blob:|about:|#)/i.test(u))return u;
    var abs=new URL(u,BY.base).href; if(!/^https?:/i.test(abs))return u;
    return '/api/browser-proxy?u='+enc(abs).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')+'&k='+encodeURIComponent(BY.ticket);
  }catch(e){return u;}}
  // v225: href/action llegan YA reescritos («/api/browser-proxy?u=…»): se recupera la dirección de verdad (antes se tomaban por
  // una ruta del sitio y «abrir en otra pestaña» y los formularios acababan en un 404 del propio sitio)
  function real(h){try{var s=String(h==null?'':h);var i=s.indexOf('/api/browser-proxy?');if(i===0||(i>0&&s.indexOf(location.protocol+'//'+location.host+'/api/browser-proxy?')===0)){var m=/[?&]u=([^&#]+)/.exec(s.slice(i));if(m){var b=m[1].replace(/-/g,'+').replace(/_/g,'/');while(b.length%4)b+='=';return decodeURIComponent(escape(atob(b)));}}return new URL(s,BY.base).href;}catch(e){return h;}}
  window.__bytgonUrl=BY.base;
  // reporta al cargar
  function report(){ post({type:'nav', url:BY.base, title:document.title||BY.base}); }
  if(document.readyState!=='loading') report(); else document.addEventListener('DOMContentLoaded',report);
  window.addEventListener('load',report);
  // target=_blank / window.open → nueva pestaña en el lab
  document.addEventListener('click',function(e){
    var a=e.target&&e.target.closest&&e.target.closest('a'); if(!a)return;
    var href=a.getAttribute('href')||'';
    if(a.target==='_blank'||e.metaKey||e.ctrlKey){ e.preventDefault(); post({type:'newtab',url:real(href)}); return; }
  },true);
  var _open=window.open; window.open=function(u){ try{post({type:'newtab',url:real(u)});}catch(e){} return null; };
  // history SPA
  ['pushState','replaceState'].forEach(function(k){ var o=history[k]; history[k]=function(){ var r=o.apply(this,arguments); setTimeout(function(){ post({type:'nav',url:location.href,title:document.title,spa:1}); },0); return r; }; });
  window.addEventListener('popstate',function(){ post({type:'nav',url:location.href,title:document.title,spa:1}); });
  // fetch / XHR por el proxy (best-effort)
  try{ var _f=window.fetch; window.fetch=function(i,init){ try{ var u=(typeof i==='string')?i:(i&&i.url); if(u&&/^https?:/i.test(new URL(u,BY.base).href)&&new URL(u,BY.base).origin!==location.origin){ var p=prox(u); if(typeof i==='string')i=p; } }catch(e){} return _f.call(this,i,init); }; }catch(e){}
  try{ var _xo=XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open=function(m,u){ try{ if(u&&/^https?:/i.test(new URL(u,BY.base).href)) u=prox(u); }catch(e){} return _xo.apply(this,[m,u].concat([].slice.call(arguments,2))); }; }catch(e){}
  // formularios: GET → navega proxificado; POST → lo envía el lab
  document.addEventListener('submit',function(e){
    var f=e.target; if(!f||f.tagName!=='FORM')return;
    var method=(f.method||'GET').toUpperCase();
    var action=f.getAttribute('action')||BY.base;
    try{ action=real(action); }catch(e2){}
    var fd=new FormData(f); var pairs=[];
    fd.forEach(function(v,k){ if(typeof v==='string') pairs.push([k,v]); });
    if(method==='GET'){ e.preventDefault(); var qs=pairs.map(function(p){return encodeURIComponent(p[0])+'='+encodeURIComponent(p[1]);}).join('&'); var sep=action.indexOf('?')>=0?'&':'?'; location.href=prox(action+sep+qs); }
    else { e.preventDefault(); post({type:'form',url:action,method:method,data:pairs}); }
  },true);
  // RPC del lab
  window.addEventListener('message',function(e){
    var d=e.data; if(!d||!d.__bytgonCmd)return; var c=d.cmd;
    try{
      if(c==='find'){ var ok=window.find? window.find(d.q, false, d.back||false, true, false, false, false):false; post({type:'findResult',ok:ok}); }
      else if(c==='zoom'){ document.documentElement.style.zoom=d.v; }
      else if(c==='dark'){ var id='__bytgonDark'; var ex=document.getElementById(id); if(d.on){ if(!ex){ ex=document.createElement('style'); ex.id=id; ex.textContent='html{filter:invert(.92) hue-rotate(180deg)!important;background:#0b1220!important}img,video,picture,canvas,svg,iframe,[style*="background-image"]{filter:invert(1) hue-rotate(180deg)!important}'; document.documentElement.appendChild(ex);} } else if(ex){ ex.remove(); } }
      else if(c==='reader'){ post({type:'reader',title:document.title,html:(document.querySelector('article,main,[role=main]')||document.body).innerText.slice(0,200000)}); }
      else if(c==='extract'){ post({type:'extract',title:document.title,url:BY.base,text:document.body.innerText.slice(0,200000),links:[].slice.call(document.querySelectorAll('a[href]')).slice(0,300).map(function(a){return{t:(a.innerText||'').trim().slice(0,120),h:a.href};}).filter(function(x){return x.t;})}); }
      else if(c==='scroll'){ window.scrollBy({top:d.dy||0,behavior:'smooth'}); }
      else if(c==='top'){ window.scrollTo({top:0,behavior:'smooth'}); }
      else if(c==='back'){ history.back(); }
      else if(c==='fwd'){ history.forward(); }
      else if(c==='print'){ window.print(); }
    }catch(err){ post({type:'error',err:String(err&&err.message||err)}); }
  });
}catch(e){}})();</script>`;
}

/* --------------------------------------- text extraction (para el agente) */
function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|br|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim().slice(0, 60000);
}
function extractTitle(html) { const m = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i); return m ? m[1].trim().slice(0, 300) : ''; }
function extractLinks(html, base) {
  const out = []; const rx = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi; let m; let n = 0;
  while ((m = rx.exec(html)) && n < 200) {
    const abs = absolutize(m[1], base); if (!abs || !/^https?:/i.test(abs)) continue;
    const t = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (t) { out.push({ t, h: abs }); n++; }
  }
  return out;
}

/* ----------------------------------- captura headless (proveedores, opcional) */
async function screenshot(url, full) {
  const tok = process.env.BROWSERLESS_TOKEN;
  if (tok) {
    const base = process.env.BROWSERLESS_URL || 'https://production-sfo.browserless.io';
    const r = await fetch(`${base}/screenshot?token=${tok}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, options: { fullPage: !!full, type: 'png' }, gotoOptions: { waitUntil: 'networkidle2', timeout: 30000 } }),
    });
    if (r.ok) return { ok: true, provider: 'browserless', type: 'image/png', base64: Buffer.from(await r.arrayBuffer()).toString('base64') };
  }
  const key = process.env.SCRAPINGBEE_API_KEY;
  if (key) {
    const params = new URLSearchParams({ api_key: key, url, render_js: 'true', screenshot: 'true', screenshot_full_page: full ? 'true' : 'false', wait: '2000' });
    const r = await fetch(`https://app.scrapingbee.com/api/v1/?${params}`);
    if (r.ok) return { ok: true, provider: 'scrapingbee', type: 'image/png', base64: Buffer.from(await r.arrayBuffer()).toString('base64') };
  }
  return { ok: false, error: 'no-provider', note: 'La captura headless necesita BROWSERLESS_TOKEN o SCRAPINGBEE_API_KEY. El renderizado normal (proxy) no la necesita.' };
}

/* ---------------------------------------------- cola del agente (live mirror) */
function queueFile() {
  const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
  return path.join(root, '.bytgon-sync', 'browser-queue.json');
}
export function enqueueNavigation(url, note) {   // usada por el agente (admin-ai) en el mismo proceso
  try {
    const f = queueFile(); fs.mkdirSync(path.dirname(f), { recursive: true });
    let arr = []; try { arr = JSON.parse(fs.readFileSync(f, 'utf8')); if (!Array.isArray(arr)) arr = []; } catch {}
    arr.push({ url: String(url), note: note ? String(note).slice(0, 300) : '', at: Date.now() });
    arr = arr.slice(-30);
    fs.writeFileSync(f, JSON.stringify(arr));
    return true;
  } catch { return false; }
}
function drainQueue() {
  try {
    const f = queueFile();
    if (!fs.existsSync(f)) return [];
    const arr = JSON.parse(fs.readFileSync(f, 'utf8') || '[]');
    fs.writeFileSync(f, '[]');
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

/* --------------------------------------------------------------- CORS */
function cors(res) {
  /* v225 · contenido ajeno: aislado siempre, sin adivinar tipos, sin delatar de dónde se viene, fuera de buscadores */
  res.setHeader('Content-Security-Policy', SANDBOX);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('x-proxy-build', PROXY_BUILD);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
}

/* ============================================================== handler */
export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  try {
    const u = new URL(req.url, 'http://x');
    const op = u.searchParams.get('op') || (req.method === 'POST' ? null : 'render');

    /* ---- render GET (ticket): la página/recurso que carga el iframe ---- */
    if (req.method === 'GET' && (u.searchParams.get('u') || op === 'raw')) {
      const ticket = u.searchParams.get('k') || '';
      if (!checkTicket(ticket)) return json(res, 401, { ok: false, error: 'ticket inválido o caducado' });
      const target = b64u.dec(u.searchParams.get('u') || '');
      const tgt = validTarget(target);
      if (!tgt) return json(res, 400, { ok: false, error: 'URL inválida' });
      if (!spend(ticket, 0)) return json(res, 429, { ok: false, error: 'Demasiadas peticiones con este pase. Recarga el Bytgon Browser.' });
      /* v225 · la validación del destino la hace la descarga, en CADA salto (y falla cerrada) */

      let up;
      try { up = await fetchUpstream(tgt.toString()); }
      catch (e) {
        if (isBlocked(e)) return json(res, 403, { ok: false, error: '🛡 destino bloqueado: la página lleva a una red privada o a un servicio interno' });
        res.statusCode = 502; res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(errorPage(tgt.toString(), e.message));
      }
      spend(ticket, up.buffer.length);

      const ct = up.contentType.toLowerCase();
      res.statusCode = 200;
      // reescritura por tipo
      if (op === 'raw') {
        res.setHeader('content-type', 'text/plain; charset=utf-8');
        res.setHeader('cache-control', 'no-store');
        return res.end(up.buffer.toString('utf8').slice(0, 3_000_000));
      }
      if (/text\/html/i.test(ct) || (!ct && /^\s*<!doctype|<html/i.test(up.buffer.slice(0, 200).toString('utf8')))) {
        const html = rewriteHtml(up.buffer.toString('utf8'), up.finalUrl, ticket);
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.setHeader('cache-control', 'no-store');
        res.removeHeader && res.removeHeader('x-frame-options');
        return res.end(html);
      }
      if (/text\/css/i.test(ct)) {
        res.setHeader('content-type', 'text/css; charset=utf-8');
        res.setHeader('cache-control', 'public, max-age=3600');
        return res.end(rewriteCss(up.buffer.toString('utf8'), up.finalUrl, ticket));
      }
      // resto (imágenes, fuentes, js, media): passthrough de bytes
      res.setHeader('content-type', up.contentType || 'application/octet-stream');
      res.setHeader('cache-control', 'public, max-age=3600');
      return res.end(up.buffer);
    }

    /* ---------- a partir de aquí: auth por bearer (Firebase) ---------- */
    let auth;
    try { auth = await verifyFirebaseHeaderOrThrow(req); }
    catch (e) { return json(res, 401, { ok: false, error: String(e?.message || e) }); }

    if (req.method === 'GET' && op === 'ticket') {
      const t = mintTicket(4);
      return json(res, 200, { ok: true, ticket: t, exp: Date.now() + 4 * 3600e3 });
    }
    if (req.method === 'GET' && op === 'queue') {
      return json(res, 200, { ok: true, items: drainQueue() });
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      const bop = body.op || 'render';

      if (bop === 'enqueue') {
        const t = validTarget(normalizeUrl(body.url));
        if (!t) return json(res, 400, { ok: false, error: 'URL inválida' });
        enqueueNavigation(t.toString(), body.note);
        return json(res, 200, { ok: true, enqueued: t.toString() });
      }

      if (bop === 'read') {
        const t = validTarget(normalizeUrl(body.url));
        if (!t) return json(res, 400, { ok: false, error: 'URL inválida' });
        try {
          const up = await fetchUpstream(t.toString());   /* v225 · valida cada salto */
          const html = up.buffer.toString('utf8');
          const isHtml = /text\/html/i.test(up.contentType) || /^\s*<!doctype|<html/i.test(html.slice(0, 200));
          return json(res, 200, {
            ok: true, url: up.finalUrl, status: up.status,
            title: isHtml ? extractTitle(html) : '',
            text: isHtml ? htmlToText(html) : html.slice(0, 60000),
            links: isHtml ? extractLinks(html, up.finalUrl) : [],
          });
        } catch (e) { return json(res, isBlocked(e) ? 403 : 502, { ok: false, error: e.message }); }
      }

      if (bop === 'shot') {
        const t = validTarget(normalizeUrl(body.url));
        if (!t) return json(res, 400, { ok: false, error: 'URL inválida' });
        if (!(await ssrfOk(t.toString()))) return json(res, 403, { ok: false, error: 'destino bloqueado' });
        try { return json(res, 200, await screenshot(t.toString(), !!body.full)); }
        catch (e) { return json(res, 502, { ok: false, error: e.message }); }
      }

      if (bop === 'form') {
        const ticket = body.k || '';
        if (!checkTicket(ticket)) return json(res, 401, { ok: false, error: 'ticket inválido' });
        const target = b64u.dec(body.u || '');
        const t = validTarget(target);
        if (!t) return json(res, 400, { ok: false, error: 'URL inválida' });
        if (!spend(ticket, 0)) return json(res, 429, { ok: false, error: 'Demasiadas peticiones con este pase. Recarga el Bytgon Browser.' });
        try {
          const params = new URLSearchParams();
          (body.data || []).forEach(([k, v]) => params.append(k, v));
          const up = await fetchUpstream(t.toString(), {
            method: (body.method || 'POST').toUpperCase(),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
          });
          const html = rewriteHtml(up.buffer.toString('utf8'), up.finalUrl, ticket);
          return json(res, 200, { ok: true, url: up.finalUrl, html });
        } catch (e) { return json(res, isBlocked(e) ? 403 : 502, { ok: false, error: e.message }); }
      }

      return json(res, 400, { ok: false, error: 'op desconocida: ' + bop });
    }

    return json(res, 400, { ok: false, error: 'petición no reconocida' });
  } catch (e) {
    return json(res, 500, { ok: false, error: String(e?.message || e) });
  }
}

/* hooks de test (inertes en producción; permiten probar la lógica real) */
export const __test = { rewriteHtml, rewriteCss, rewriteSrcset, mintTicket, checkTicket, ssrfOk, normalizeUrl, makeProxUrl, b64u, spend, SANDBOX };

/* normaliza lo que el usuario escribe: añade https://, o busca si no es URL */
function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(\/|$|\?|:)/.test(s) || /^localhost(:|\/|$)/i.test(s)) return 'https://' + s;
  return 'https://duckduckgo.com/html/?q=' + encodeURIComponent(s);
}

function errorPage(url, msg) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0;font:15px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1220;color:#dce9ff;display:grid;place-items:center;height:100vh}
  .card{max-width:520px;text-align:center;padding:32px}
  .em{font-size:52px}h1{font-size:20px;margin:12px 0 6px}.u{color:#86a8d4;word-break:break-all;font-size:13px}
  .m{margin-top:14px;color:#ffb3c0;font-size:13px}</style></head><body><div class="card">
  <div class="em">🐲💤</div><h1>No pude cargar esta página</h1>
  <div class="u">${String(url).replace(/</g, '&lt;')}</div>
  <div class="m">${String(msg || '').replace(/</g, '&lt;').slice(0, 300)}</div>
  <p style="color:#6d8ab8;font-size:12px;margin-top:18px">Prueba el modo 📸 Captura o 📄 Lectura desde la barra del Bytgon Browser.</p>
  </div></body></html>`;
}

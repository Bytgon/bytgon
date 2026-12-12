// lib/video-headless.js — Chromium sin cabeza por el protocolo DevTools (CDP) SIN dependencias: tubería --remote-debugging-pipe
// (fd 3/4, mensajes JSON separados por NUL). Lo usan el compilador ffmpeg (capas de texto/stickers/formas renderizadas con el
// MISMO código del navegador → PNG con alfa) y el motor de exportación «navegador» (fotograma a fotograma del compositor).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function findChrome() {
  const cands = [process.env.BYTGON_CHROME, process.env.PUPPETEER_EXECUTABLE_PATH]; const home = process.env.HOME || '/root';
  for (const base of [path.join(home, '.cache/puppeteer/chrome-headless-shell'), path.join(home, '.cache/puppeteer/chrome')]) { try { for (const v of fs.readdirSync(base).sort().reverse()) { const p1 = path.join(base, v, 'chrome-headless-shell-linux64/chrome-headless-shell'); const p2 = path.join(base, v, 'chrome-linux64/chrome'); cands.push(p1, p2); } } catch {} }
  cands.push('/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/snap/bin/chromium');
  for (const c of cands) { if (c && fs.existsSync(c)) return c; } return null;
}
export class Headless {
  constructor({ chrome = null, args = [], log = null } = {}) { this.chromePath = chrome || findChrome(); this.extraArgs = args; this.log = log || (() => {}); this.proc = null; this.id = 0; this.pending = new Map(); this.sessions = new Map(); this.buf = ''; this.closed = false; this.events = new Map(); }
  async launch() {
    if (!this.chromePath) throw new Error('No encuentro Chromium (BYTGON_CHROME=/ruta/chrome)');
    const args = ['--headless=new', '--no-sandbox', '--disable-gpu', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--autoplay-policy=no-user-gesture-required', '--remote-debugging-pipe', '--window-size=1920,1080', '--force-color-profile=srgb', '--font-render-hinting=none' /* v208: texto sin ajuste a la rejilla, como en Windows y macOS: los motores dibujan las mismas letras y un texto que escala no «tiembla» */, '--disable-features=TranslateUI,Translate', ...this.extraArgs];
    this.proc = spawn(this.chromePath, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    this.proc.stderr.on('data', (d) => { const s = String(d); if (/error|fatal/i.test(s) && !/DevTools|GPU|dbus|Fontconfig/i.test(s)) this.log('[chrome] ' + s.trim().slice(0, 300)); });
    this.proc.on('exit', (code) => { this.closed = true; for (const [, p] of this.pending) p.reject(new Error('Chromium terminó (' + code + ')')); this.pending.clear(); });
    const read = this.proc.stdio[4]; read.on('data', (d) => { this.buf += d.toString('utf8'); let i; while ((i = this.buf.indexOf('\0')) >= 0) { const msg = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); if (msg) this.onMessage(msg); } });
    await this.send('Target.getTargets'); return this;
  }
  onMessage(raw) { let m; try { m = JSON.parse(raw); } catch { return; } if (m.id != null && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); if (m.error) p.reject(new Error(m.error.message || JSON.stringify(m.error))); else p.resolve(m.result); return; } if (m.method) { const key = (m.sessionId || '') + ':' + m.method; const hs = this.events.get(key); if (hs) for (const h of hs) { try { h(m.params); } catch {} } const hs2 = this.events.get('*:' + m.method); if (hs2) for (const h of hs2) { try { h(m.params, m.sessionId); } catch {} } } }
  on(method, fn, sessionId = '*') { const key = sessionId + ':' + method; if (!this.events.has(key)) this.events.set(key, new Set()); this.events.get(key).add(fn); return () => this.events.get(key).delete(fn); }
  send(method, params = {}, sessionId = null, timeoutMs = 120000) { if (this.closed) return Promise.reject(new Error('Chromium cerrado')); const id = ++this.id; const msg = { id, method, params }; if (sessionId) msg.sessionId = sessionId; return new Promise((resolve, reject) => { const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, timeoutMs); this.pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } }); this.proc.stdio[3].write(JSON.stringify(msg) + '\0'); }); }
  /** abre una pestaña y devuelve un objeto Page con evaluate/goto/screenshot */
  async newPage({ width = 1280, height = 720, deviceScaleFactor = 1 } = {}) {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', width, height }); const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = { targetId, sessionId, errors: [], console: [], host: this };
    await this.send('Page.enable', {}, sessionId); await this.send('Runtime.enable', {}, sessionId); await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false }, sessionId);
    this.on('Runtime.exceptionThrown', (p) => page.errors.push(String((p.exceptionDetails && (p.exceptionDetails.exception && p.exceptionDetails.exception.description || p.exceptionDetails.text)) || 'error')), sessionId);
    this.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error' || p.type === 'warning') page.console.push(p.type + ': ' + (p.args || []).map((a) => a.value != null ? String(a.value) : (a.description || '')).join(' ').slice(0, 400)); }, sessionId);
    page.goto = async (url, { waitUntil = 'load', timeoutMs = 60000 } = {}) => { const done = new Promise((res) => { const off = this.on('Page.loadEventFired', () => { off(); res(); }, sessionId); }); await this.send('Page.navigate', { url }, sessionId); if (waitUntil === 'load') await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout cargando ' + url)), timeoutMs))]); return page; };
    page.evaluate = async (fnOrSrc, ...args) => { const src = typeof fnOrSrc === 'function' ? `(${fnOrSrc.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})` : String(fnOrSrc); const r = await this.send('Runtime.evaluate', { expression: src, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId, 300000); if (r.exceptionDetails) { const e = r.exceptionDetails; throw new Error('evaluate: ' + ((e.exception && e.exception.description) || e.text || 'error')); } return r.result ? r.result.value : undefined; };
    page.screenshot = async ({ clip = null, format = 'png' } = {}) => { const r = await this.send('Page.captureScreenshot', { format, ...(clip ? { clip: { ...clip, scale: 1 } } : {}), captureBeyondViewport: false }, sessionId, 120000); return Buffer.from(r.data, 'base64'); };
    page.setViewport = async (w, h, dpr = 1) => this.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false }, sessionId);
    page.close = async () => { try { await this.send('Target.closeTarget', { targetId }); } catch {} };
    page.waitFor = async (fn, ms = 30000, step = 100) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await page.evaluate(fn)) return true; } catch {} await new Promise((r) => setTimeout(r, step)); } return false; };
    return page;
  }
  async close() { if (this.closed) return; const proc = this.proc; try { await Promise.race([this.send('Browser.close'), new Promise((r) => setTimeout(r, 1500))]); } catch {} this.closed = true; for (const [, p] of this.pending) p.reject(new Error('Chromium cerrado')); this.pending.clear(); try { proc.kill('SIGKILL'); } catch {} for (const i of [2, 3, 4]) { try { proc.stdio[i] && proc.stdio[i].destroy(); } catch {} } try { proc.unref(); } catch {} }
}
/** instancia compartida y perezosa (se cierra sola tras un rato sin uso) */
let _shared = null, _timer = null;
export async function sharedHeadless(opts = {}) { if (_shared && !_shared.closed) { clearTimeout(_timer); _timer = setTimeout(() => { closeShared(); }, 120000); return _shared; } _shared = await new Headless(opts).launch(); _timer = setTimeout(() => { closeShared(); }, 120000); return _shared; }
export async function closeShared() { const h = _shared; _shared = null; clearTimeout(_timer); if (h) await h.close(); }

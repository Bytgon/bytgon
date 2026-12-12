// lib/tm-agent.js — v219 · TERMINAL DE BYTGON: la herramienta `terminal` del agente
// =====================================================================================================================
// El agente trabaja en las MISMAS sesiones de terminal que el usuario ve en /terminal.html: lo que teclea se ve en directo, lo
// que tarda minutos no bloquea su turno (lanza, y luego lee o espera) y lo que pregunta algo se puede contestar. Las sesiones
// no se cortan al reiniciar Bytgon. Para un comando corto de una vez, el agente sigue usando shell_exec.
//   toolTerminal({ action:'list' })
//   toolTerminal({ action:'run', command, session?, cwd?, wait_s?, force? })   teclea el comando + Enter y devuelve lo nuevo
//   toolTerminal({ action:'read', session, lines? })                           las últimas líneas de la pantalla, en texto
//   toolTerminal({ action:'wait', session, seconds?, until? })                 espera a que acabe / a un texto / a que calle
//   toolTerminal({ action:'send', session, text, enter? })                     escribe en el programa que corre («\u0003» = Ctrl+C)
//   toolTerminal({ action:'stop', session }) · toolTerminal({ action:'close', session })
// `deny(command)` → texto si el comando está vetado (el mismo filtro que shell_exec; lo pasa quien llama).
// =====================================================================================================================
import TM, { okName } from './tm-core.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STRIP = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()*+][0-9A-Za-z]|\x1b[@-Z\\-_=>78]/g;
/** Lo pintado por la terminal, como texto: sin códigos, con las barras de progreso y los retrocesos resueltos. */
export function plain(raw) {
  const out = [];
  for (let line of String(raw).replace(STRIP, '').replace(/\r\n/g, '\n').split('\n')) {
    if (line.includes('\r')) { const parts = line.split('\r').filter((x) => x !== ''); line = parts.length ? parts[parts.length - 1] : ''; }
    while (line.includes('\b')) { const i = line.indexOf('\b'); line = line.slice(0, Math.max(0, i - 1)) + line.slice(i + 1); }
    out.push(line.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/\s+$/, ''));
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}
const cap = (text, max = 12000) => (text.length > max ? '[… ' + (text.length - max) + ' caracteres anteriores: usa action:"read" con más líneas …]\n' + text.slice(-max) : text);
const sess = (s) => ({ session: s.name, running: s.idle ? '' : (s.cmd || 'un programa'), idle: !!s.idle, cwd: s.cwd || '', watching: s.clients || 0, title: s.title || '' });
const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

/** Se engancha a la sesión desde `since` y junta lo nuevo hasta que `done(texto)` diga basta o pase el tiempo. */
async function follow(name, since, { seconds = 8, done = null, quiet = 0 } = {}) {
  let raw = Buffer.alloc(0), ended = null, last = Date.now(); const chunks = [];
  const a = await TM.attach({ name, since, onFrame: (k, p) => { if (k === 'D') { chunks.push(Buffer.from(p)); last = Date.now(); } else if (k === 'X') { try { ended = JSON.parse(p.toString()).code; } catch { ended = 0; } } }, onClose: () => { if (ended == null) ended = -1; } });
  const t0 = Date.now(); let why = 'time';
  try {
    for (;;) {
      await sleep(250);
      if (ended != null) { why = 'closed'; break; }
      const text = chunks.length ? plain(Buffer.concat(chunks).toString('utf8')) : '';
      if (done) { const r = await done(text, Date.now() - last); if (r) { why = r; break; } }
      if (quiet && chunks.length && Date.now() - last >= quiet * 1000) { why = 'quiet'; break; }
      if (Date.now() - t0 >= seconds * 1000) break;
    }
  } finally { a.close(); }
  raw = Buffer.concat(chunks);
  return { text: plain(raw.toString('utf8')), why, ended };
}
const state = async (name) => { const l = await TM.list(); return l.find((s) => s.name === name) || null; };

export async function toolTerminal(args = {}, { deny = null } = {}) {
  const c = await TM.caps(); if (!c.ok) return fail('Esta máquina no puede abrir terminales (falta python3, o es Windows). Usa shell_exec.');
  const action = String(args.action || (args.command ? 'run' : 'list'));
  let name = String(args.session || '').trim().toLowerCase();
  if (name && !okName(name)) return fail('Nombre de sesión no válido: letras minúsculas, números y guiones (hasta 32).');
  try {
    if (action === 'list') { const l = await TM.list(); return { ok: true, sessions: l.map(sess), note: l.length ? 'El usuario ve estas mismas sesiones en su Terminal (/terminal.html).' : 'No hay ninguna sesión abierta: action:"run" crea una.' }; }
    if (action === 'run') {
      const command = String(args.command || '').trim(); if (!command) return fail('Falta command.');
      if (/[\r\n]/.test(command)) return fail('Un comando por llamada (sin saltos de línea): encadénalos con && o lánzalos de uno en uno.');
      if (deny) { const why = deny(command); if (why) return fail(String(why)); }
      if (!name) name = 'agente';
      let s = await state(name);
      if (!s) { await TM.create({ name, cwd: args.cwd ? String(args.cwd) : c.project }); TM.audit('crea ' + name + ' · el agente'); await sleep(700); s = await state(name); if (!s) return fail('No se pudo abrir la sesión.'); }
      else if (!s.idle && !args.force) return fail('En la sesión «' + name + '» está corriendo ' + (s.cmd || 'un programa') + '. Espera a que acabe (action:"wait"), párala (action:"stop"), usa otra sesión, o repite con force:true si quieres escribirle a ese programa.', { busy: true, ...sess(s) });
      const before = s.seq; const line = (args.cwd && s.idle && s.cwd !== String(args.cwd) ? 'cd ' + JSON.stringify(String(args.cwd)) + ' && ' : '') + command;
      await TM.input(name, line + '\r'); TM.audit('el agente teclea en ' + name + ': ' + line.slice(0, 160));
      const wait = Math.max(1, Math.min(120, Number(args.wait_s) || 8)); let started = false;
      const f = await follow(name, before, { seconds: wait, done: async (text, quietMs) => { const cur = await state(name); if (!cur) return 'closed'; if (!cur.idle) { started = true; return ''; } return (started || quietMs > 600) && quietMs > 350 ? 'finished' : ''; } });
      const cur = await state(name); const running = !!(cur && !cur.idle);
      return { ok: true, session: name, command: line, output: cap(f.text), running, ...(running ? { running_program: cur.cmd || '', note: 'Sigue en marcha y no bloquea tu turno: sigue con otra cosa y vuelve con action:"wait" o action:"read". El usuario lo ve en directo en su Terminal.' } : {}), ...(cur ? {} : { closed: true }) };
    }
    if (!name) return fail('Falta session (mira action:"list").');
    const s = await state(name); if (!s && action !== 'close') return fail('La sesión «' + name + '» no existe (mira action:"list").', { gone: true });
    if (action === 'read') { const r = await TM.tail(name, Math.max(1, Math.min(600, Number(args.lines) || 60))); return { ok: true, session: name, screen: cap(r.text, 24000), running: r.idle ? '' : (r.cmd || 'un programa'), idle: r.idle, cwd: r.cwd, fullscreen_program: r.alt || undefined }; }
    if (action === 'wait') {
      let re = null; if (args.until) { try { re = new RegExp(String(args.until).slice(0, 200), 'm'); } catch { return fail('`until` no es una expresión regular válida.'); } }
      const secs = Math.max(1, Math.min(240, Number(args.seconds) || 30));
      if (s.idle && !re) { const r = await TM.tail(name, 40); return { ok: true, session: name, finished: true, running: false, output: cap(r.text) }; }
      const f = await follow(name, s.seq, { seconds: secs, done: async (text, quietMs) => { if (re && re.test(text)) return 'matched'; const cur = await state(name); if (!cur) return 'closed'; return cur.idle && quietMs > 350 ? 'finished' : ''; } });
      const cur = await state(name);
      return { ok: true, session: name, output: cap(f.text), finished: f.why === 'finished' || f.why === 'closed', matched: f.why === 'matched' || undefined, running: !!(cur && !cur.idle), ...(f.why === 'time' ? { note: 'Sigue en marcha tras ' + secs + ' s: vuelve a esperar o lee la pantalla.' } : {}) };
    }
    if (action === 'send') { const text = String(args.text == null ? '' : args.text); if (!text && !args.enter) return fail('Falta text.'); const before = s.seq; await TM.input(name, text + (args.enter === false ? '' : (/[\r\n\x03\x04\x1b]$/.test(text) ? '' : '\r'))); TM.audit('el agente escribe en ' + name + ' (' + text.length + ' caracteres)'); const f = await follow(name, before, { seconds: Math.max(1, Math.min(30, Number(args.wait_s) || 3)), quiet: 1 }); return { ok: true, session: name, output: cap(f.text) }; }
    if (action === 'stop') { await TM.input(name, '\x03'); await sleep(500); const cur = await state(name); return { ok: true, session: name, running: cur && !cur.idle ? (cur.cmd || 'un programa') : '', note: cur && !cur.idle ? 'Sigue corriendo tras Ctrl+C: repite, o cierra la sesión con action:"close".' : 'Parado.' }; }
    if (action === 'close') { if (s) { await TM.kill(name); TM.audit('el agente cierra ' + name); } return { ok: true, session: name, closed: true }; }
    return fail('Acción desconocida: list · run · read · wait · send · stop · close.');
  } catch (e) { return fail(String((e && e.message) || e).slice(0, 300), e && e.code === 'gone' ? { gone: true } : {}); }
}
export default { toolTerminal, plain };

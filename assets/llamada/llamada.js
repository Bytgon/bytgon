/* assets/llamada/llamada.js — v235 «LLAMADA» · hablar con el agente, dentro del chat
 * ============================================================================================================
 * Un botón de teléfono junto al micrófono del compositor abre una BARRA de llamada sobre el cuadro de texto. Durante la llamada:
 *   tú hablas → (captura propia: AudioWorklet + Segmenter, con pre-grabación) → WAV 16 kHz → /api/transcribe → texto
 *   → entra en la conversación abierta como un mensaje normal (AdminChatBridge.sendUserMessage: mismo motor, misma memoria)
 *   → lo que el agente va escribiendo se trocea en frases y se dice en voz alta (la voz del navegador)
 *   → puedes interrumpirle hablando encima; «para», «cállate», «repite» y «cuelga» se atienden aquí, sin pasar por el modelo.
 * No toca el motor: lee lo que el panel ya pinta (¿hay un turno en curso?, y el texto en vivo de la actividad).
 *
 * Decisiones que conviene no deshacer:
 *  · INTERRUPCIÓN RECUPERABLE. La voz del navegador no pasa por el cancelador de eco: con altavoces, el micrófono puede oír al propio
 *    agente. Al detectar voz encima se calla al momento, pero lo que faltaba por decir se APARTA; si lo oído resulta ser ruido o eco,
 *    se retoma la frase cortada. A la tercera falsa alarma se deja de escuchar mientras habla (se le corta tocando la barra).
 *  · FRASES CON PAUSAS. Una pausa de pensar no parte el mensaje: lo transcrito espera un instante y, si sigues hablando, se une.
 *  · UN TURNO SE DA POR EMPEZADO Y ACABADO MIRANDO AL PANEL (ocupado / libre), no suponiéndolo: si el mensaje no arranca nada (falta
 *    un proveedor), no se «lee» la respuesta anterior.
 *  · Mientras dura la llamada se apartan el «TTS automático» y el dictado continuo del panel (hablarían a la vez) y se devuelven al
 *    colgar, sin cambiar lo que el usuario tenía guardado. Lo que hubiera a medio escribir en el cuadro de texto no se pisa.
 * La voz es enchufable: BytgonCall.speaker = { name, unlock?(), say(texto, { onStart }) → Promise, cancel() }.
 * API: window.BytgonCall = { start(), stop(), toggle(), state(), mute(), speaker, core }
 * ============================================================================================================ */
import C from './core.js?v=235';
import VOZ from './voz.js?v=239';   /* v239 · la voz natural (de pago, por el Router) */

const BUILD = '235.0';
const GRACE_MS = 450;        /* tras el silencio que cierra una frase, cuánto se espera por si sigues hablando antes de enviarla */
const START_WAIT_MS = 4000;  /* si un mensaje enviado no arranca un turno en este tiempo, se da por no enviado */
let IDLE_MS = 5 * 60000;     /* sin que nadie diga nada (ni el agente trabaje) este tiempo, la llamada cuelga sola */
const T = {
  open: 'Llamar a tu agente: le hablas y te contesta hablando', listening: 'Te escucho…', hearing: 'Te oigo…', transcribing: 'Entendiendo…', thinking: 'Pensando…', working: 'Trabajando…', speaking: 'Hablando…', muted: 'Micrófono en silencio', starting: 'Abriendo el micrófono…',
  you: 'Tú: ', queued: 'En cola, para cuando termine: ', mute: 'Silenciar el micrófono', unmute: 'Volver a escuchar', end: 'Colgar', region: 'Llamada con el agente',
  hint: 'Habla con normalidad. Puedes decir «para», «repite» o «cuelga».', half: 'Mientras hablo no te oigo (el micrófono me oía a mí). Para cortarme, toca aquí.', tapHush: 'Toca para que deje de hablar',
  written: 'Te lo he dejado escrito en el chat.', stopped: 'Vale, paro.', hushed: 'Vale, me callo.', notStarted: 'No ha empezado un turno nuevo: mira el aviso del chat.',
  inflight: 'Tu mensaje se ha entregado a la tarea que ya estaba en curso. Si no te contesta, repítelo.',
  hello: 'Te escucho.', idleEnd: 'He colgado: llevábamos un rato en silencio.', micLost: 'El micrófono se ha desconectado y he colgado.',
  noVoice: 'Este navegador no tiene ninguna voz instalada: te contesto por escrito.',
  noisy: 'Hay ruido de fondo y no te distingo: he silenciado el micrófono. Tócalo para seguir.', noAnswer: 'No ha llegado respuesta: mira el aviso del chat.',
  relay: 'Con el chat como mando de tu PC de casa la llamada todavía no funciona. Desactívalo para hablar con este Bytgon.',
  micDenied: 'El navegador no deja usar el micrófono. Dale permiso a esta página (el candado de la barra de direcciones) y vuelve a llamar.',
  noMic: 'No encuentro ningún micrófono en este aparato.', insecure: 'El micrófono solo funciona en una dirección segura (https) o en el propio equipo.',
  noEngine: 'No hay ningún motor de voz a texto disponible: conecta el Bytgon Router (o una key de Groq u OpenAI) en Proveedores.', fallback: 'Mientras tanto puedes usar «Dictado continuo», en Opciones.',
  noCredit: 'La voz a texto se ha quedado sin saldo: recarga el Bytgon Router o usa otro motor.', sttFail: 'No he podido entender el audio (ha fallado la voz a texto). Sigo escuchando.',
  noChat: 'El chat todavía no está listo.', engine: 'Voz a texto: ',
  oldLabel: ' Dictado continuo (envía tras 5 s de silencio)', oldTitle: 'Dictado continuo: el micrófono del navegador escucha siempre y envía el mensaje tras 5 s de silencio. Para hablar con tu agente y que te conteste hablando, usa el botón del teléfono, junto al micrófono.',
};
const ICON = {
  phone: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
  end: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07M5.16 13.03A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="22" y1="2" x2="2" y2="22"/></svg>',
  mic: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>',
  micOff: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="2" y1="2" x2="22" y2="22"/><path d="M18.89 13.23A7 7 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><line x1="12" y1="19" x2="12" y2="22"/></svg>',
};
const $ = (s, r = document) => r.querySelector(s);
const bridge = () => window.AdminChatBridge || null;
/* ¿trabaja el agente? En este panel (turno propio) o «en remoto»: una tarea que sigue en el servidor tras un corte de conexión, o que se
   lanzó desde otro aparato en esta misma conversación (el panel la sigue en vivo: window.ConvLive.job) */
const localBusy = () => { try { const b = window.AdminChatBridge; return !!(b && b.isBusy()); } catch { return false; } };
const remoteJob = () => { try { return (window.ConvLive && window.ConvLive.job) || null; } catch { return null; } };
const busyNow = () => localBusy() || !!remoteJob();
const now = () => performance.now();
const join = (a, b) => (a ? a + ' ' + b : b);

/* el idioma en que se habla: el mismo que usa el micrófono del panel (su selector; «automático» = el del navegador) */
function micLang() { let v = ''; try { const sel = document.getElementById('micLang'); v = (sel && sel.value) || localStorage.getItem('bytgon_voice_lang') || ''; } catch {} if (!v || v === 'auto') v = navigator.language || document.documentElement.lang || 'es-ES'; return String(v); }
const lang2 = () => micLang().slice(0, 2).toLowerCase();

/* ───────────────────────── la voz (enchufable) ───────────────────────── */
/* de las voces del aparato en el idioma, la más natural que haya; BytgonCall.voice = 'nombre' (o localStorage bytgon_call_voice) la fija */
function pickVoice() {
  try {
    const vs = window.speechSynthesis.getVoices() || []; if (!vs.length) return null; const want = micLang().toLowerCase(), l2 = want.slice(0, 2);
    let fixed = ''; try { fixed = localStorage.getItem('bytgon_call_voice') || ''; } catch {} if (fixed) { const f = vs.find((v) => v.name === fixed); if (f) return f; }
    let best = null, score = -1;
    for (const v of vs) { const vl = String(v.lang || '').toLowerCase().replace('_', '-'); if (!vl.startsWith(l2)) continue; let s = 1; if (vl === want) s += 2; if (/natural|neural|premium|enhanced|siri/i.test(v.name)) s += 4; else if (/google/i.test(v.name)) s += 2; if (v.default) s += 1; if (s > score) { best = v; score = s; } }
    return best;
  } catch { return null; }
}
const browserSpeaker = {
  name: 'navegador', _u: null,
  /* dentro del gesto del usuario: en iOS la primera frase tiene que salir de un toque, y las voces de Chrome se cargan al pedirlas */
  unlock() { try { const ss = window.speechSynthesis; if (!ss) return; ss.getVoices(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; ss.speak(u); } catch {} },
  /** dice un trozo; la promesa se cumple al acabar (o al cortarlo, o si el navegador no avisa: algunos no lo hacen) */
  say(text, { onStart } = {}) {
    return new Promise((done) => {
      let over = false; const end = () => { if (over) return; over = true; clearTimeout(guard); done(); };
      const guard = setTimeout(end, Math.min(40000, 4000 + String(text).length * 110));
      try {
        const ss = window.speechSynthesis; if (!ss) return end();
        const u = new SpeechSynthesisUtterance(String(text)); const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = micLang();
        u.rate = 1.05; u.pitch = 1; u.onstart = () => { try { if (onStart) onStart(); } catch {} }; u.onend = end; u.onerror = end;
        browserSpeaker._u = u;   /* Chrome suelta el objeto si nadie lo guarda, y entonces nunca llega «onend» */
        ss.speak(u);
      } catch { end(); }
    });
  },
  cancel() { try { window.speechSynthesis.cancel(); } catch {} },
};

/* ───────────────────────── estado ───────────────────────── */
const S = {
  on: false, starting: false, muted: false, ctx: null, stream: null, node: null, src: null, seg: null, wake: null, t0: 0, tick: 0, poll: 0,
  turn: null,        /* el turno del agente en curso: { chunker, node0, stale, prevFin, prevRows, mute } */
  pending: null,     /* mensaje enviado cuyo turno aún no ha arrancado: { text, at } */
  busyPrev: false, queue: '',
  sayQ: [], saying: false, cur: '', saySeq: 0, held: null, segOver: false, falseBarge: 0, half: false,
  utt: null,         /* lo que vas diciendo, por partes, hasta que se da por terminado: { parts, over, readyAt } */
  said: [], lastChunks: [], sttQ: [], sttBusy: false, learnUntil: 0, tailUntil: 0,
  err: '', sub: '', note: '', engine: '', engines: null, st: 'off', heard: 0, spoken: 0, keep: null, lastAct: 0, noVoice: false, noise: 0,
};
let speaker = browserSpeaker;
/* ───────────────────────── v239 · la voz natural ─────────────────────────
   De fábrica habla la voz del navegador (gratis). El botón de la barra activa una voz natural, que se paga por el Router: cada frase se
   pide al servidor y se reproduce; la siguiente se pide mientras suena la actual. Si falla (sin saldo, sin Router, tope por hora, red),
   esa frase la dice la voz del navegador y, si el fallo es de los que no se arreglan solos, la llamada sigue ya con ella. */
const TV = { on: 'Voz natural activada (de pago, por tu Router). Pulsa para volver a la voz del navegador, que es gratis', off: 'Voz del navegador (gratis). Pulsa para usar una voz natural, de pago por tu Router', browser: 'Voz del navegador (gratis).', none: 'La voz natural no está disponible ahora.' };
const money = (n) => (n < 0.1 ? n.toFixed(4) : n.toFixed(2)).replace('.', ',') + ' $';
const nat = VOZ.natural(browserSpeaker, {
  onCost: () => { try { paint(); } catch {} },
  onFail: (e, n) => { const hard = !!e && /^(no-credit|no-router|limit|auth|no-model|402|409)$/.test(String(e.code)); if (!hard && n < 2) return; if (speaker === nat) speaker = browserSpeaker; S.note = String((e && e.message) || TV.none).replace(/\s*La llamada sigue con la voz del navegador\.?$/, '') + ' Sigo con la voz del navegador.'; try { paint(); } catch {} },
});
const voiceTail = () => (speaker === nat && VOZ.spent() > 0 ? ' · voz natural: ' + money(VOZ.spent()) : '');
async function setVoice(want) {
  const toNat = want ? want === 'natural' : speaker !== nat;
  const swap = (sp) => { if (speaker === sp) return; const busy = S.on && !S.held && (S.saying || S.sayQ.length > 0); if (busy) hold(); speaker = sp; if (busy) unhold(); };
  if (!toNat) { VOZ.setMode('browser'); swap(browserSpeaker); S.note = TV.browser; paint(); return 'browser'; }
  const i = await VOZ.info(true);
  if (!i || !i.ready) { S.note = (i && i.why) || TV.none; paint(); return 'browser'; }
  VOZ.setMode('natural'); swap(nat);
  S.note = 'Voz natural activada' + (i.per_minute != null ? ': unos ' + money(i.per_minute) + ' por minuto hablando' : '') + (i.model ? ' (' + i.model + ')' : '') + '.'; paint(); return 'natural';
}
const sounding = () => S.saying || now() < S.tailUntil;                    /* suena (o acaba de sonar) la voz del agente */
const talking = () => !S.held && (S.saying || S.sayQ.length > 0);          /* tiene algo que decir y no está apartado */

/* ───────────────────────── la barra ───────────────────────── */
let bar = null;
function ensureBar() {
  if (bar && bar.isConnected) return bar;
  bar = document.createElement('div'); bar.id = 'byCallBar'; bar.className = 'lm-bar'; bar.tabIndex = -1; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', T.region); bar.hidden = true;
  bar.innerHTML = '<span class="lm-dot" id="lmDot" data-st="off" aria-hidden="true"></span><div class="lm-mid" id="lmMid"><div class="lm-st" id="lmSt"></div><div class="lm-sub" id="lmSub"></div></div>' +
    '<span class="lm-lvl" aria-hidden="true"><i id="lmLvl"></i></span><span class="lm-time" id="lmTime">0:00</span>' +
    '<button type="button" class="lm-btn lm-voice" id="lmVoice" aria-pressed="false" title="' + TV.off + '" aria-label="' + TV.off + '">' + VOZ.ICON + '</button>' +
    '<button type="button" class="lm-btn" id="lmMute" aria-pressed="false" title="' + T.mute + '" aria-label="' + T.mute + '">' + ICON.mic + '</button>' +
    '<button type="button" class="lm-btn lm-end" id="lmEnd" title="' + T.end + '" aria-label="' + T.end + '">' + ICON.end + '</button>';
  document.body.appendChild(bar);
  $('#lmMute', bar).addEventListener('click', () => setMuted(!S.muted));
  $('#lmEnd', bar).addEventListener('click', () => stop());
  $('#lmVoice', bar).addEventListener('click', () => { try { if (speaker !== nat) nat.unlock(); } catch {} setVoice(); });   /* v239 · el desbloqueo del audio, dentro del gesto */
  const hushTap = () => { if (S.on && (talking() || S.held)) shush(T.hushed); };   /* tocar la barra mientras habla = que se calle */
  $('#lmMid', bar).addEventListener('click', hushTap);
  $('#lmMid', bar).addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); hushTap(); } });
  bar.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); stop(); } else if (e.key === ' ' && e.target === bar) { e.preventDefault(); setMuted(!S.muted); } });
  return bar;
}
function place() {
  if (!bar || bar.hidden) return; const ta = document.getElementById('aiText'); if (!ta) return;
  const box = ta.closest('.chat-composer, .cc-wrap, .chat-input, .cc') || ta.parentElement || ta; const r = box.getBoundingClientRect(); const main = (document.querySelector('.chat-main') || document.body).getBoundingClientRect();
  const w = Math.min(560, Math.max(260, main.width - 24)); const left = Math.max(8, main.left + (main.width - w) / 2); const bottom = Math.max(12, window.innerHeight - r.top + 10);
  const css = 'left:' + Math.round(left) + 'px;width:' + Math.round(w) + 'px;bottom:' + Math.round(bottom) + 'px'; if (bar.dataset.css !== css) { bar.dataset.css = css; bar.style.cssText = css; }
}
function setText(el, t) { if (el && (window.BytgonI18n ? window.BytgonI18n.orig(el) : el.textContent) !== t) el.textContent = t; }   /* v255 · el original */
function setAttr(el, k, v) { if (el && (window.BytgonI18n ? window.BytgonI18n.origAttr(el, k) : el.getAttribute(k)) !== v) el.setAttribute(k, v); }
const tt = (x) => (window.BytgonI18n ? window.BytgonI18n.t(x) : x);   /* v255 · lo que DICE la llamada por su cuenta, en el idioma de la interfaz */
function paint() {
  if (!bar) return;
  const st = S.err ? 'error' : S.muted && S.on ? 'muted' : S.st;
  setAttr($('#lmDot', bar), 'data-st', st);
  const lbl = $('#lmSt', bar); setText(lbl, S.err || (S.muted && S.on ? T.muted : T[S.st] || '')); setAttr(lbl, 'aria-live', S.err ? 'assertive' : 'off');
  /* a la escucha: una nota pendiente (algo que no salió como esperabas) o, si no hay, las órdenes y el motor de voz a texto */
  const idle = S.st !== 'listening' ? '' : S.note ? S.note : S.muted ? '' : (S.noVoice ? T.noVoice + ' ' : '') + (S.half ? T.half : T.hint) + (S.engine ? ' · ' + S.engine : '') + voiceTail();
  setText($('#lmSub', bar), S.err ? '' : (S.sub || idle));
  const mid = $('#lmMid', bar); const can = S.on && (talking() || !!S.held);
  if (mid && mid.classList.contains('tap') !== can) { mid.classList.toggle('tap', can); if (can) { mid.setAttribute('role', 'button'); mid.setAttribute('tabindex', '0'); mid.setAttribute('aria-label', T.tapHush); mid.title = T.tapHush; } else { mid.removeAttribute('role'); mid.removeAttribute('tabindex'); mid.removeAttribute('aria-label'); mid.removeAttribute('title'); } }
  const m = $('#lmMute', bar); if (m && m.getAttribute('aria-pressed') !== String(S.muted)) { m.setAttribute('aria-pressed', String(S.muted)); m.innerHTML = S.muted ? ICON.micOff : ICON.mic; m.title = S.muted ? T.unmute : T.mute; m.setAttribute('aria-label', m.title); }
  const vb = $('#lmVoice', bar); if (vb) { const natOn = speaker === nat; setAttr(vb, 'aria-pressed', String(natOn)); setAttr(vb, 'title', natOn ? TV.on : TV.off); setAttr(vb, 'aria-label', natOn ? TV.on : TV.off); }   /* v239 */
  const b = document.getElementById('byCall'); if (b) { const on = S.on || S.starting; if (b.classList.contains('on') !== on) b.classList.toggle('on', on); setAttr(b, 'aria-pressed', String(on)); }
}
function set(st, sub) { S.st = st; if (sub !== undefined) S.sub = sub; paint(); }
function fail(msg, { fatal = false } = {}) { S.err = msg; paint(); if (fatal) teardown(); else setTimeout(() => { if (S.err === msg) { S.err = ''; paint(); } }, 6000); }

/* ───────────────────────── decir ───────────────────────── */
function speak(text) { const t = String(text || '').trim(); if (!t) return; S.sayQ.push(t); S.lastChunks.push(t); try { if (S.saying && speaker.prepare && S.sayQ.length === 1) speaker.prepare(t); } catch {} pump(); }
async function pump() {
  if (S.saying || !S.on || S.held) return; const t = S.sayQ.shift(); if (!t) return;
  const seq = ++S.saySeq; S.lastAct = now(); S.saying = true; S.cur = t; S.said.push(t); if (S.said.length > 8) S.said.shift(); S.spoken++; S.learnUntil = now() + 400; set('speaking', t);
  try { if (speaker.prepare && S.sayQ.length) speaker.prepare(S.sayQ[0]); } catch {}   /* v239 · la frase siguiente se pide ya, para que no haya hueco */
  try { await speaker.say(t, { onStart: () => { if (seq === S.saySeq) S.learnUntil = now() + 400; } }); } catch {}
  if (seq !== S.saySeq) return;   /* lo cortaron mientras sonaba: quien cortó ya dejó el estado como debe */
  S.saying = false; S.cur = ''; S.tailUntil = now() + 300; if (!S.on) return;
  if (S.sayQ.length) pump(); else refresh();
}
/** calla y olvida lo que faltaba por decir */
function hush() { S.saySeq++; S.sayQ = []; S.held = null; S.saying = false; S.cur = ''; S.tailUntil = now() + 200; try { speaker.cancel(); } catch {} }
/** calla YA, pero aparta lo que faltaba (la frase cortada, entera, y las siguientes) por si era una falsa alarma */
function hold() { const rest = (S.cur ? [S.cur] : []).concat(S.sayQ); S.saySeq++; S.sayQ = []; S.saying = false; S.cur = ''; S.tailUntil = now() + 200; try { speaker.cancel(); } catch {} S.held = (S.held || []).concat(rest); }
function unhold() { const h = S.held; S.held = null; if (h && h.length) S.sayQ = h.concat(S.sayQ); if (S.sayQ.length) pump(); else refresh(); }
/** el usuario le hace callar (con la voz, tocando la barra o parando el turno en el chat): no dice nada más de este turno */
function shush(sub) { hush(); if (S.turn) S.turn.mute = true; if (S.on) { refresh(); if (sub) { S.sub = sub; paint(); } } }
/** lo oído mientras hablaba no era el usuario: se retoma; a la tercera, se deja de escuchar mientras habla */
function falseAlarm(over) { if (!over) return; S.falseBarge++; if (S.falseBarge >= 3 && S.seg && S.seg.o.bargeIn) { S.seg.o.bargeIn = false; S.half = true; } unhold(); }

/* ───────────────────────── oír ───────────────────────── */
function onFrame(f) {
  if (!S.on || !S.seg) return;
  if (S.muted) { S.seg.level = 0; return; }
  const tk = sounding(); S.seg.feed(f, tk, tk && now() < S.learnUntil);
}
function engineLine(id) { const e = (S.engines || []).find((x) => x.id === id); return T.engine + (e ? (e.label || id) + (e.pays ? ' (' + e.pays + ')' : '') : id); }
async function transcribe(samples, info) {
  S.sttQ.push({ samples, info }); if (S.sttBusy) return; S.sttBusy = true;
  while (S.sttQ.length && S.on) {
    const job = S.sttQ.shift();
    try {
      const wav = C.wav16(C.to16k(job.samples, S.ctx ? S.ctx.sampleRate : 16000));
      if (!talking() && !busyNow()) set('transcribing');
      const r = await window.authedFetch('/api/transcribe?lang=' + encodeURIComponent(lang2()), { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav });
      let j = {}; try { j = await r.json(); } catch {}
      if (!S.on) break;
      if (r.ok && j.ok) { if (j.engine && j.engine !== 'none') S.engine = engineLine(j.engine); heard(String(j.text || ''), job.info); }
      else if (j.code === 'no-engine') fail((j.error || T.noEngine) + ' ' + T.fallback, { fatal: true });
      else if (j.code === 'no-credit') fail(T.noCredit, { fatal: true });
      else { falseAlarm(!!(job.info && job.info.overlap)); fail(T.sttFail); }
    } catch { if (S.on) { falseAlarm(!!(job.info && job.info.overlap)); fail(T.sttFail); } }
  }
  S.sttBusy = false; if (S.on) { settle(); refresh(); }
}
function isEcho(t, over) { const last = S.said.slice(-4); return C.looksLikeEcho(t, last.concat(last.length > 1 ? [last.join(' ')] : []), { loose: over }); }
/** una frase ya transcrita: ruido y eco se descartan; una orden se atiende aquí; lo demás se suma a lo que estás diciendo */
function heard(text, info = {}) {
  const t = String(text || '').replace(/\s+/g, ' ').trim(); const over = !!info.overlap;
  if (C.isHallucination(t)) { falseAlarm(over); settle(); noise(); return 'ruido'; }
  if (isEcho(t, over)) { falseAlarm(over); settle(); return 'eco'; }
  S.heard++; S.lastAct = now(); S.note = ''; S.noise = 0; if (over) { S.falseBarge = 0; }
  /* v287 · Control 2: quien esté manejando algo «en directo» puede quedarse con la frase (un sí o un no a un permiso, pausa, sigue, una
     corrección). Devuelve null si no es suya. «Para» no se la queda nadie: sigue a order('stop'), que pausa el turno y lo dice. */
  if (!info.nohook) { const mine = hooked(t, { busy: busyNow(), overlap: over }); if (mine) { S.utt = null; if (mine.hush) shush(); if (mine.say) speak(String(mine.say)); return 'control'; } }
  const cmd = C.command(t);
  if (cmd) { S.utt = null; return order(cmd); }
  if (!S.utt) S.utt = { parts: [], over: false, readyAt: 0 };
  S.utt.parts.push(t); S.utt.over = S.utt.over || over; S.utt.readyAt = (Number(info.at) || 0) + (info.at ? GRACE_MS : 0);
  if (!S.held && !talking()) { S.sub = T.you + S.utt.parts.join(' '); paint(); }
  return settle();
}
/* lo transcrito no era nada: a la sexta vez seguida se silencia el micrófono (cada intento es una transcripción) y se dice por qué */
function noise() { S.noise++; if (S.noise >= 6 && S.on && !S.muted) { S.noise = 0; S.note = T.noisy; setMuted(true); set('listening', ''); } }
/* v287 · ganchos de «lo oído»: fn(texto, { busy, overlap }) → null (no es mío) | { say?, hush? } (me lo quedo). Uno roto no rompe la llamada. */
const HOOKS = new Set();
function hooked(t, info) { for (const fn of HOOKS) { try { const r = fn(t, info); if (r) return r; } catch {} } return null; }
function order(cmd) {
  if (cmd === 'hangup') { stop(); return 'hangup'; }
  if (cmd === 'stop') {   /* corta lo que haya en marcha —el turno de este panel o una tarea remota— y lo confirma de viva voz */
    const was = localBusy(); const rj = remoteJob(); S.queue = ''; S.pending = null; shush();
    if (was) { const s = document.getElementById('aiSend'); try { if (s && typeof s.onclick === 'function') s.onclick(); } catch {} }
    else if (rj) { try { if (window.ConvLive && window.ConvLive.command) window.ConvLive.command('pause', rj.id); } catch {} }
    speak(tt(T.stopped)); return 'stop';
  }
  if (cmd === 'hush') { shush(T.hushed); return 'hush'; }
  if (cmd === 'repeat') { const again = S.lastChunks.slice(); hush(); S.lastChunks = []; again.forEach(speak); return 'repeat'; }
  return null;
}
/** ¿has terminado de hablar? Si no hay otra frase en marcha ni por transcribir y ha pasado el respiro, lo dicho se entrega */
function settle() {
  const u = S.utt; if (!u || !S.on) return 'nada';
  if ((S.seg && S.seg.speaking) || S.sttQ.length || now() < u.readyAt) return 'espera';
  S.utt = null; return deliver(u.parts.join(' '), u.over);
}
function deliver(text, over) {
  const b = bridge(); if (!b) { fail(T.noChat); return 'sin-chat'; }
  if (busyNow() || S.pending) { if (over) shush(); else if (S.held) unhold(); S.queue = join(S.queue, text); refresh(); return 'cola'; }
  return send(text) ? 'enviado' : 'cola';
}
const relayOn = () => { try { return !!(window.PCRelayCompose && window.PCRelayCompose.active && window.PCRelayCompose.active()); } catch { return false; } };
function send(text) {
  const b = bridge(); if (!b) return false;
  hush(); S.lastChunks = [];
  const ta = document.getElementById('aiText'); const draft = ta ? ta.value : '';
  let sent = false; try { sent = !!b.sendUserMessage(text); } catch {}
  if (ta && draft.trim() && ta.value !== draft) { ta.value = draft; try { ta.dispatchEvent(new Event('input', { bubbles: true })); } catch {} }   /* lo que tenías a medio escribir sigue ahí */
  if (!sent) { S.queue = join(S.queue, text); refresh(); return false; }
  S.pending = { text, at: now() };
  if (localBusy()) beginTurn();   /* lo normal: el panel arranca el turno en el mismo instante */
  set('thinking', T.you + text); return true;
}

/* ───────────────────────── seguir el turno del agente ───────────────────────── */
const turnNode = () => { try { return window.LA && window.LA.getCurrentTurnNode ? window.LA.getCurrentTurnNode() : null; } catch { return null; } };
const nodeText = (n) => { try { const l = n && n.querySelector ? n.querySelector('[data-role="thinking-label"]') : null; return (l && l._delta) || ''; } catch { return ''; } };
const rows = () => { try { return document.querySelectorAll('#chatStream .msg-row.assistant').length; } catch { return 0; } };
const lastAnswer = () => { try { const b = bridge(); return String(b && b.lastAssistantText ? b.lastAssistantText() : ''); } catch { return ''; } };
function beginTurn() { hookLA(); const n = turnNode(); const sent = S.pending ? S.pending.at : 0; S.turn = { chunker: new C.SpeechChunker(), acc: '', done: '', node0: n, stale: nodeText(n), prevFin: lastAnswer(), prevRows: rows(), mute: false, remote: false, sentAt: sent }; S.pending = null; S.busyPrev = true; S.lastChunks = []; }
/* El registro de actividad del panel recibe el texto COMPLETO de cada ronda del modelo en cuanto se cierra (también en una tarea remota):
   se escucha ahí. La etiqueta en vivo da la inmediatez; esto, la exactitud (entre el último trozo y la herramienta pasan milisegundos). */
/* el aviso del chat «Entregado a la tarea en curso» (el servidor ha dado el mensaje a una tarea que ya trabajaba en esta conversación):
   durante una llamada queda como nota en la barra — no ha arrancado un turno propio y puede que nadie lo conteste */
function hookToast() {
  try { const t = window.toast; if (typeof t !== 'function' || t.__lm) return;
    const w = function (m) { try { if (S.on && /Entregado a la tarea en curso/.test(String(m))) { S.note = T.inflight; paint(); } } catch {} return t.apply(this, arguments); }; w.__lm = true; window.toast = w; } catch {}
}
function hookLA() {
  try { const LA = window.LA; if (!LA || typeof LA.assistant !== 'function' || LA.assistant.__lm) return; const orig = LA.assistant;
    const w = function (a) { try { if (S.on && !S.turn && busyNow()) beginTurn();   /* un turno que no empezó la llamada y va más rápido que el sondeo */
      onRound(typeof a === 'string' ? a : String((a && a.text) || '')); } catch {} return orig.apply(this, arguments); }; w.__lm = true; LA.assistant = w; } catch {}
}
function onRound(text) { const tn = S.turn; if (!S.on || !tn || !String(text).trim()) return; const out = tn.chunker.round(text); tn.done = String(text); tn.acc = ''; if (!tn.mute) out.forEach(speak); }
/** el texto que el agente lleva escrito en ESTE turno. Al empezar, el panel aún enseña el nodo del turno anterior: ese texto no cuenta */
function liveText() {
  const tn = S.turn;
  if (!localBusy()) { const j = remoteJob(); if (j) { if (tn) { tn.remote = true; tn.stale = null; } return String(j.text || ''); } }
  const n = turnNode(); const a = nodeText(n); if (tn && tn.stale !== null) { if (n === tn.node0 && a === tn.stale) return ''; tn.stale = null; } return a;
}
function endTurn() {
  const tn = S.turn; S.turn = null; if (!tn) return;
  const fin = lastAnswer(); const acc = tn.chunker.acc || '';
  /* ¿hay respuesta nueva? (parado a mano o con error puede no haberla: entonces «la última» es la del turno anterior) */
  const fresh = fin !== tn.prevFin || rows() > tn.prevRows || (acc.length > 12 && fin.replace(/\s+/g, ' ').includes(acc.replace(/\s+/g, ' ').trim().slice(0, 40)));
  if (tn.mute) return;
  if (fresh) { tn.chunker.finish(fin).forEach(speak); if (C.hasWritten(fin)) speak(tt(T.written)); return; }
  if (tn.remote) tn.chunker.finish().forEach(speak);   /* seguida «en remoto»: su texto en vivo ES la respuesta (el chat se pone al día después) */
  /* un mensaje de la llamada que no ha tenido respuesta: el servidor lo entregó a una tarea que ya estaba en curso (acabó al momento, o el
     panel enlazó con esa tarea y la siguió hasta que soltó). Lo dice también el aviso del chat. */
  if (tn.sentAt && !tn.chunker.said.length && !S.note) { S.note = tn.remote ? T.inflight : T.noAnswer; S.sub = ''; paint(); }
}
function refresh() {
  if (!S.on) return; const busy = busyNow();
  if (talking()) { if (S.st !== 'speaking') set('speaking', S.cur || S.sub); }
  else if (S.seg && S.seg.speaking) set('hearing', S.utt ? T.you + S.utt.parts.join(' ') : '');
  else if (S.sttBusy || S.sttQ.length) set('transcribing');
  else if (busy || S.pending) set(S.turn && S.turn.chunker.acc ? 'thinking' : 'working', S.queue ? T.queued + S.queue : (S.st === 'thinking' || S.st === 'working' ? S.sub : ''));
  else set('listening', S.queue ? T.queued + S.queue : S.utt ? T.you + S.utt.parts.join(' ') : (S.st === 'listening' ? S.sub : ''));
}
function pollTurn() {
  if (!S.on) return; if (!bridge()) return; const busy = busyNow();
  if (busy && !S.busyPrev) beginTurn();   /* también un turno que no empezó la llamada (lo escribiste a mano, o el panel continúa solo) */
  if (busy && S.turn) {
    const tn = S.turn; let acc = liveText();
    if (tn.done) {   /* la ronda anterior ya se dijo entera: de la etiqueta solo cuenta lo que venga detrás */
      if (acc.startsWith(tn.done)) acc = acc.slice(tn.done.length);          /* la etiqueta sigue y acumula */
      else if (tn.done.startsWith(acc)) acc = '';                              /* aún enseña (parte de) la ronda acabada */
      else tn.done = '';                                                       /* etiqueta nueva: es la ronda siguiente */
    }
    if (acc !== tn.acc) { tn.acc = acc; if (acc) { const out = tn.chunker.push(acc); if (!tn.mute) out.forEach(speak); } }
  }
  if (!busy && S.busyPrev) { endTurn(); if (S.queue) { const q = S.queue; S.queue = ''; setTimeout(() => { if (S.on) { if (!send(q)) refresh(); } }, 200); } }
  if (!busy && S.pending && now() - S.pending.at > START_WAIT_MS) { S.pending = null; S.note = T.notStarted; set('listening', ''); }
  S.busyPrev = busy; place();
  if (S.utt) settle();
  const lv = $('#lmLvl', bar); if (lv && S.seg) { const w = S.muted ? 0 : Math.min(100, Math.round(Math.sqrt(S.seg.level || 0) * 260)); const s = w + '%'; if (lv.style.width !== s) lv.style.width = s; }
  if (!talking() && !(S.seg && S.seg.speaking) && !S.sttBusy) refresh();
}
function clock() {
  const s = Math.floor((now() - S.t0) / 1000); setText($('#lmTime', bar), Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'));
  if (busyNow() || talking() || S.pending) S.lastAct = now();   /* el ruido de fondo no cuenta: solo una frase de verdad, o el agente */
  else if (S.on && now() - S.lastAct > IDLE_MS) fail(T.idleEnd, { fatal: true });   /* nadie dice nada: se suelta el micrófono */
}

/* ───────────────────────── colgar y descolgar ───────────────────────── */
function setMuted(m) { S.muted = !!m; if (S.muted && S.seg) S.seg.stop(); if (!S.muted) { S.noise = 0; if (S.note === T.noisy) S.note = ''; S.lastAct = now(); } paint(); }
/* lo que el panel haría por su cuenta con la voz se aparta mientras dura la llamada (sin tocar lo guardado) y se devuelve al colgar */
function panelVoice(off) {
  try {
    const tts = document.getElementById('aiAutoTts'), old = document.getElementById('ccCallMode'), mic = document.getElementById('ccMic');
    if (off) { S.keep = { tts: !!(tts && tts.checked), call: !!(old && old.checked) }; if (tts) tts.checked = false; if (old) old.checked = false; if (mic && mic.classList.contains('recording') && typeof mic.onclick === 'function') mic.onclick(); try { if (typeof window.stopTts === 'function') window.stopTts(); } catch {} }
    else if (S.keep) { if (tts && S.keep.tts) tts.checked = true; if (old && S.keep.call) old.checked = true; S.keep = null; }
  } catch {}
}
async function start() {
  if (S.on || S.starting) return false; S.starting = true; S.err = ''; ensureBar(); bar.hidden = false; set('starting', ''); place();
  try {
    if (!bridge() || typeof window.authedFetch !== 'function') throw Object.assign(new Error(T.noChat), { shown: true });
    if (relayOn()) throw Object.assign(new Error(T.relay), { shown: true });
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error(window.isSecureContext === false ? T.insecure : T.noMic), { shown: true });
    if (speaker === browserSpeaker || speaker === nat) speaker = VOZ.mode() === 'natural' ? nat : browserSpeaker;   /* v239 · la voz elegida (abajo se confirma que el Router la ofrece) */
    try { if (speaker.unlock) speaker.unlock(); } catch {}                                        /* dentro del gesto */
    const AC = window.AudioContext || window.webkitAudioContext; S.ctx = new AC();               /* dentro del gesto: así captura en iOS */
    S.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    try { S.stream.getAudioTracks().forEach((tr) => { tr.onended = () => { if (S.on) fail(T.micLost, { fatal: true }); }; }); } catch {}
    try { if (S.ctx.state === 'suspended') await S.ctx.resume(); } catch {}
    S.seg = new C.Segmenter({ sr: S.ctx.sampleRate,
      onStart: ({ overlap }) => { S.segOver = !!overlap; if (overlap) hold(); set('hearing', S.utt ? T.you + S.utt.parts.join(' ') : ''); },
      onEnd: (samples, info) => { S.segOver = false; transcribe(samples, { ...info, at: now() }); },
      onDrop: () => { const over = S.segOver; S.segOver = false; falseAlarm(over); settle(); refresh(); } });
    S.src = S.ctx.createMediaStreamSource(S.stream);
    if (S.ctx.audioWorklet && window.AudioWorkletNode) { await S.ctx.audioWorklet.addModule('/assets/llamada/call-worklet.js?v=235'); S.node = new AudioWorkletNode(S.ctx, 'by-capture'); S.node.port.onmessage = (e) => onFrame(e.data); }
    else { S.node = S.ctx.createScriptProcessor(1024, 1, 1); S.node.onaudioprocess = (e) => onFrame(new Float32Array(e.inputBuffer.getChannelData(0))); }
    S.src.connect(S.node); S.node.connect(S.ctx.destination);
    panelVoice(true); hookToast(); hookLA();
    Object.assign(S, { on: true, starting: false, muted: false, t0: now(), queue: '', sayQ: [], saying: false, cur: '', held: null, segOver: false, falseBarge: 0, half: false, utt: null, said: [], lastChunks: [], heard: 0, spoken: 0, turn: null, pending: null, sub: '', busyPrev: false, lastAct: now(), noVoice: false, note: '', noise: 0 });
    document.body.classList.add('lm-on');
    S.tick = setInterval(clock, 1000); S.poll = setInterval(pollTurn, 160); clock();
    try { if (navigator.wakeLock && navigator.wakeLock.request) S.wake = await navigator.wakeLock.request('screen'); } catch {}
    engines(); set('listening', ''); place(); try { bar.focus({ preventScroll: true }); } catch {}
    S.sayQ.push(tt(T.hello)); pump();   /* se oye que la llamada está viva y que hay voz (no cuenta para «repite») */
    if (speaker === nat) VOZ.info(false).then((i) => { if (S.on && speaker === nat && !(i && i.ready)) { speaker = browserSpeaker; S.note = (i && i.why) || TV.none; paint(); } }).catch(() => {});   /* v239 */
    if (speaker === browserSpeaker) setTimeout(() => { try { if (S.on && speaker === browserSpeaker && !((window.speechSynthesis && window.speechSynthesis.getVoices()) || []).length) { S.noVoice = true; paint(); } } catch {} }, 1800);
    return true;
  } catch (e) {
    S.starting = false; const name = e && e.name;
    const msg = e && e.shown ? e.message : name === 'NotAllowedError' || name === 'SecurityError' ? T.micDenied : name === 'NotFoundError' || name === 'OverconstrainedError' ? T.noMic : (T.noMic + ' (' + String((e && e.message) || e).slice(0, 80) + ')');
    release(); S.st = 'off'; S.err = msg; paint(); setTimeout(() => { if (!S.on && !S.starting && S.err === msg) { S.err = ''; if (bar) bar.hidden = true; paint(); } }, 9000);
    return false;
  }
}
/** qué motor va a pasar la voz a texto y quién lo paga: se enseña ANTES de la primera frase */
async function engines() { try { const r = await window.authedFetch('/api/transcribe?action=engines'); const j = await r.json(); S.engines = Array.isArray(j.engines) ? j.engines : []; const e = S.engines.find((x) => x.ready); if (e && S.on && !S.engine) { S.engine = engineLine(e.id); paint(); } } catch {} }
function release() {
  try { clearInterval(S.tick); clearInterval(S.poll); } catch {} S.tick = 0; S.poll = 0;
  try { if (S.node) { if (S.node.port) S.node.port.onmessage = null; S.node.disconnect(); } } catch {} try { if (S.src) S.src.disconnect(); } catch {}
  try { if (S.stream) S.stream.getTracks().forEach((t) => t.stop()); } catch {} try { if (S.ctx) S.ctx.close(); } catch {}
  try { if (S.wake) S.wake.release(); } catch {}
  S.node = S.src = S.stream = S.ctx = S.seg = S.wake = null; S.sttQ = []; S.sttBusy = false;
}
function teardown() {
  const was = S.on; S.on = false; S.starting = false; hush(); release(); panelVoice(false); S.queue = ''; S.turn = null; S.pending = null; S.utt = null; S.st = 'off'; S.sub = '';
  try { document.body.classList.remove('lm-on'); } catch {}
  paint(); if (bar && !S.err) bar.hidden = true; else if (bar) setTimeout(() => { if (!S.on && !S.starting) { S.err = ''; bar.hidden = true; paint(); } }, 9000);
  return was;
}
function stop() { S.err = ''; return teardown(); }

/* ───────────────────────── el botón, junto al micrófono del compositor ───────────────────────── */
function mountButton() {
  const mic = document.getElementById('ccMic'); if (!mic) return false; relabelOld(); if (document.getElementById('byCall')) return true;
  const b = document.createElement('button'); b.type = 'button'; b.id = 'byCall'; b.className = 'cc-btn lm-open'; b.title = T.open; b.setAttribute('aria-label', T.open); b.setAttribute('aria-pressed', 'false'); /* mismo marcado que sus vecinos (icono de la hoja de la casa); `data-bi` da también el icono a su entrada en el menú «+» del teléfono */
  b.innerHTML = '<span class="bfi bfi-ln" style="font-size:1.85em" aria-hidden="true" data-bi="phone"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-phone"/></svg></span>';
  b.addEventListener('click', () => { if (S.on || S.starting) stop(); else start(); });
  mic.insertAdjacentElement('afterend', b); return true;
}
/* el «Modo llamada» de antes (el dictado del navegador, que escucha siempre) cambia de nombre: la llamada es el botón del teléfono */
function relabelOld() {
  try { const old = document.getElementById('ccCallMode'); const lab = old && old.closest('label'); if (!lab || lab.dataset.lm === '1') return; lab.dataset.lm = '1'; lab.title = T.oldTitle;
    const sp = lab.querySelector(':scope > span'); const tn = sp && sp.lastChild; if (tn && tn.nodeType === 3 && /llamada/i.test(tn.nodeValue)) tn.nodeValue = T.oldLabel; } catch {}
}
/* el chat se pinta después de entrar (y se repinta al cambiar de pestaña del panel): se vigila solo hasta que el botón está puesto */
let watch = 0;
function arm() { if (watch) return; let n = 0; watch = setInterval(() => { n++; if (mountButton() || n > 240) { clearInterval(watch); watch = 0; if (document.getElementById('byCall')) guard(); } }, 500); }
function guard() { const b = document.getElementById('byCall'); const host = b && b.parentElement; if (!host || !window.MutationObserver) return; const mo = new MutationObserver(() => { if (!document.getElementById('byCall')) { mo.disconnect(); arm(); } }); mo.observe(host, { childList: true }); }
window.addEventListener('resize', () => place());
window.addEventListener('pagehide', () => { if (S.on || S.starting) teardown(); });
/* al volver a la pestaña (o al encender la pantalla): el audio se reanuda y se vuelve a pedir que la pantalla no se apague */
document.addEventListener('visibilitychange', async () => { if (!S.on || document.visibilityState !== 'visible') return; try { if (S.ctx && S.ctx.state === 'suspended') await S.ctx.resume(); } catch {} try { if (navigator.wakeLock && navigator.wakeLock.request) S.wake = await navigator.wakeLock.request('screen'); } catch {} });
/* parar el turno con el botón del chat también le hace callar */
document.addEventListener('click', (e) => { try { if (S.on && e.target && e.target.closest && e.target.closest('#aiSend') && bridge() && bridge().isBusy()) shush(); } catch {} }, true);

window.BytgonCall = {
  build: BUILD, core: C, start, stop, toggle: () => (S.on || S.starting ? stop() : start()),
  state: () => ({ on: S.on, starting: S.starting, st: S.err ? 'error' : S.muted && S.on ? 'muted' : S.st, err: S.err, sub: S.sub, note: S.note, muted: S.muted, talking: talking(), held: S.held ? S.held.length : 0, barge: S.seg ? !!S.seg.o.bargeIn : null, half: S.half, pending: !!S.pending, turn: !!S.turn, queue: S.queue, saying: S.cur, heard: S.heard, spoken: S.spoken, said: S.said.slice(), engine: S.engine, lang: lang2(), speaker: speaker.name || 'propio' }),
  get speaker() { return speaker; }, set speaker(s) { speaker = s && typeof s.say === 'function' ? s : browserSpeaker; },
  get voice() { try { return localStorage.getItem('bytgon_call_voice') || ''; } catch { return ''; } }, set voice(n) { try { if (n) localStorage.setItem('bytgon_call_voice', String(n)); else localStorage.removeItem('bytgon_call_voice'); } catch {} },
  mute: (m) => setMuted(m !== false),
  onHeard: (fn) => { if (typeof fn === 'function') HOOKS.add(fn); return () => HOOKS.delete(fn); },   /* v287 · apuntar un gancho de «lo oído» (ver hooked) */
  say: (text) => { if (S.on && text) speak(String(text)); },   /* v287 · decir algo por la voz de la llamada (cuenta para su detector de eco) */
  voz: VOZ, get voiceMode() { return speaker === nat ? 'natural' : 'browser'; }, setVoiceMode: (m) => setVoice(m),   /* v239 · 'browser' | 'natural' */
  get idleMs() { return IDLE_MS; }, set idleMs(n) { const v = Number(n); if (v >= 1000) IDLE_MS = v; },   /* cuánto silencio aguanta antes de colgar sola */
  /* ganchos de prueba (los usa el banco; no hacen nada sin una llamada abierta) */
  _heard: (text, info) => (S.on ? heard(text, info || {}) : 'sin-llamada'),            /* una frase ya transcrita */
  _audio: (samples, info) => (S.on ? transcribe(samples, info || {}) : null),          /* una frase de audio (Float32Array a la frecuencia del contexto) */
  _barge: () => { if (S.on) { S.segOver = true; hold(); set('hearing', ''); } },      /* se detecta voz encima de la del agente */
  _drop: () => { if (S.on) { const over = S.segOver; S.segOver = false; falseAlarm(over); settle(); refresh(); } },   /* …y resultó ser un golpe demasiado corto */
};
if (!mountButton()) arm(); else guard();

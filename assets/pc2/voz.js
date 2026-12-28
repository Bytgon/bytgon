// assets/pc2/voz.js — CONTROL 2 · ÓRDENES DE VIVA VOZ (puro: sin DOM y sin red; lo cargan la llamada del panel, el SERVIDOR y el banco)
// =====================================================================================================================
// «…e incluso solo con hablarle por voz y decirle lo que quieras que haga en tu pantalla.» Una persona que maneja su
// ordenador hablando necesita cuatro cosas que no pueden depender de que un modelo las entienda:
//   · PARAR. «Para» gana a todo: se reconoce aquí (en el aparato que escucha Y en el servidor), no pasa por el modelo y
//     corta la tarea esté como esté. Ante la duda entre «parar» y cualquier otra cosa, se para (parar de más cuesta
//     volver a pedirlo; parar de menos puede costar un correo enviado).
//   · CONTESTAR una pregunta de permiso con la voz («sí» / «no»). Lo delicado de verdad (pagar, borrar, publicar…) pide
//     decir «confirmo»: un «sí» suelto se cuela con facilidad en una transcripción.
//   · PAUSAR, SEGUIR y cambiar el RITMO.
//   · CORREGIR sobre la marcha («no, el otro botón»): lo dicho mientras el agente trabaja le llega entre dos pasos.
// Lo que NO es nada de eso sigue su camino de siempre (un mensaje del chat: así se EMPIEZA una tarea).
// Aquí solo se DECIDE qué es una frase; quien actúa es lib/pc2-task.js → voice() (en el servidor) con la misma función.
// La palabra «para» es también una preposición («un correo para Ana»): solo es una orden cuando es la frase ENTERA.
// =====================================================================================================================
export const VOZ_BUILD = '287.0';

/** minúsculas, sin acentos ni signos, espacios simples */
export function fold(s) { return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ]+/g, ' ').trim(); }

/* palabras que acompañan a una orden sin cambiarla: se quitan del principio y del final antes de comparar */
const RELLENO = new Set(['bytgon', 'oye', 'eh', 'ey', 'hey', 'por', 'favor', 'porfa', 'porfavor', 'please', 'ya', 'ahora', 'mismo', 'now', 'right', 'anda', 'tio', 'tia', 'bueno', 'pues']);
function pelar(words) {
  let a = 0, b = words.length;
  while (a < b && RELLENO.has(words[a])) a++;
  while (b > a && RELLENO.has(words[b - 1])) b--;
  return words.slice(a, b);
}
const set = (s) => new Set(s.split('|'));

/* PARAR — frases enteras */
const STOP = set('para|parate|paralo|parala|para eso|para todo|para ahi|para la tarea|para el raton|para de una vez|paralo todo|no sigas|no sigas con eso|deja eso|dejalo|dejalo estar|sueltalo|suelta|suelta el raton|cancela|cancelar|cancelalo|cancela eso|cancela la tarea|cancela todo|aborta|abortar|basta|alto|detente|detenlo|quieto|quieta|no toques nada|no toques|no hagas nada|no lo hagas mas|corta|cortalo|fuera|stop|stop it|stop that|stop everything|stop all|halt|abort|cancel|cancel it|cancel that|cancel everything|freeze|hands off|enough|quit it');
/* …y palabras de alarma que valen aunque sigan dos o tres más («alto ahí», «detente ya mismo», «stop right there») */
const ALARMA = set('stop|alto|detente|basta|halt|abort|aborta|quieto|freeze');
/* una orden repetida por nervios: «para para para», «no no no para» */
const soloDe = (w, s) => w.length > 0 && w.every((x) => s.has(x));
const PARA_REP = set('para|stop|alto|basta|no|ya');

const YES = set('si|si si|si si si|si hazlo|si adelante|si claro|si por favor|si vale|si venga|si dale|si eso|si eso es|si correcto|si envialo|si mandalo|si pagalo|si borralo|si publicalo|si instalalo|si ejecutalo|vale|vale hazlo|vale adelante|venga|dale|adelante|hazlo|hazlo ya|ok|okay|okey|de acuerdo|claro|claro que si|correcto|eso es|perfecto hazlo|confirmo|confirmado|si confirmo|lo confirmo|confirmalo|yes|yes yes|yes do it|yes please|yes go ahead|yep|yeah|sure|go ahead|do it|confirm|confirmed|i confirm|proceed');
/* un sí que no deja lugar a dudas (lo que se exige para lo delicado): nombra la acción o dice «confirmo» */
const YES_FUERTE = set('confirmo|confirmado|si confirmo|lo confirmo|confirmalo|confirm|confirmed|i confirm');
const NO = set('no|no no|no no no|no lo hagas|no hagas eso|no hagas nada de eso|mejor no|todavia no|aun no|ahora no|que no|eso no|asi no|no gracias|ni hablar|para nada|de ninguna manera|nop|nope|no thanks|dont|do not|dont do it|do not do it|not now|no way');
const PAUSE = set('pausa|pausalo|pausala|pausa eso|pausa la tarea|haz una pausa|espera|esperate|espera un momento|espera un segundo|espera un poco|un momento|un segundo|un momentito|aguanta|aguarda|wait|wait a moment|wait a second|hold on|hold it|pause|pause it|pause that|one moment|one second|just a moment');
const RESUME = set('sigue|sigue con eso|sigue adelante|puedes seguir|ya puedes seguir|continua|continuar|continua con eso|reanuda|reanudalo|reanuda la tarea|prosigue|resume|continue|go on|carry on|keep going|you can continue');
const SLOW = set('mas despacio|ve mas despacio|vas muy rapido|mas lento|ve mas lento|despacio|con calma|slower|slow down|go slower|too fast');
const NORMAL = set('mas rapido|ve mas rapido|ritmo normal|velocidad normal|a ritmo normal|vas muy lento|faster|go faster|normal speed|speed up');
/* nuestras propias frases, oídas por el micrófono (el altavoz junto al micro): nunca son una respuesta */
const ECO = /\b(bytgon quiere|bytgon wants|di (si|confirmo|para)|say (yes|confirm|stop)|es delicado|is sensitive|shall i)\b/;

/**
 * ¿Qué es esta frase? ctx = { live, paused, busy, confirm: null | { level } }
 *   live    hay una tarea de dispositivo abierta (en esta conversación)
 *   paused  …y está en pausa
 *   busy    el agente está trabajando ahora mismo (lo dicho puede llegarle «en vuelo»)
 *   confirm hay una pregunta de permiso abierta (level 2 = cambia algo · 3 = delicado)
 * → { kind, text, … }
 *   stop      parar TODO (gana a todo; no mira ctx)
 *   yes / no  la respuesta a la pregunta abierta (yes: { strong }; no: { note? } si además explicó qué quiere)
 *   weak_yes  dijo «sí» a algo delicado: hay que pedirle «confirmo»
 *   unclear   hay una pregunta abierta y lo dicho no la contesta (frase corta)
 *   ignore    es el eco de nuestra propia pregunta
 *   pause · resume { pass } · slow · normal
 *   note      una corrección para el agente mientras trabaja
 *   pass      no es de Control: un mensaje normal
 */
export function orden(text, ctx = {}) {
  const raw = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  const f = fold(raw); const all = f ? f.split(' ') : []; const w = pelar(all); const p = w.join(' ');
  const out = (kind, extra = {}) => ({ kind, text: raw, ...extra });
  const es = (S) => S.has(p) || S.has(f);   /* con y sin las palabras de relleno («sí, por favor» está en la lista tal cual) */
  if (!f) return out('pass');
  /* 1 · PARAR: frase entera, repetida, o una palabra de alarma al principio de una frase corta */
  if (w.length <= 6 && (es(STOP) || (soloDe(w, PARA_REP) && w.some((x) => x !== 'no' && x !== 'ya')))) return out('stop');
  if (w.length >= 1 && w.length <= 4 && ALARMA.has(w[0])) return out('stop');
  if (all.length <= 7 && /\bpara\b/.test(f) && soloDe(all.filter((x) => x !== 'para'), RELLENO)) return out('stop');   /* «bytgon para ya por favor» */
  /* 2 · una pregunta abierta */
  if (ctx.confirm) {
    const level = Number(ctx.confirm.level) || 2;
    if (nuestra(f) || (/\bsi\b/.test(f) && /\bno\b/.test(f) && all.length <= 8 && !es(NO))) return out('ignore');
    if (w.length <= 5 && es(YES)) { const strong = es(YES_FUERTE) || /\bconfirm/.test(p); return level >= 3 && !strong ? out('weak_yes') : out('yes', { strong }); }
    if (w.length <= 6 && es(NO)) return out('no');
    if (w.length <= 5 && es(PAUSE)) return out('pause');
    /* «no, mándalo a Ana»: es un NO a lo que iba a hacer, y lo demás es para el agente */
    if (w[0] === 'no' && w.length > 1) return out('no', { note: raw });
    if (w.length <= 4) return out('unclear');
    return out('no', { note: raw });   /* una frase larga que no dice que sí: no se hace, y el agente oye por qué */
  }
  /* 3 · con una tarea abierta */
  if (ctx.live) {
    if (w.length <= 5 && es(PAUSE)) return out('pause');
    if (w.length <= 5 && es(RESUME)) return out('resume', { pass: !ctx.busy });
    if (w.length <= 5 && es(SLOW)) return out('slow');
    if (w.length <= 5 && es(NORMAL)) return out('normal');
    if (ctx.busy && !ctx.paused) return nuestra(f) ? out('ignore') : out('note');   /* nuestra propia voz no es una corrección */
  }
  return out('pass');
}

/**
 * Qué hace QUIEN ESCUCHA (la barra del panel, con la llamada abierta) con una frase. ctx = el de orden() + { reminded }.
 * → { kind, post, keep, hush, retry }
 *   post   mandarla al servidor (POST /api/pc2 { action:'voice' }), que la aplica con este mismo reconocedor
 *   keep   quedársela: no va al chat          hush  callar la voz de la llamada
 *   retry  si el servidor contesta que al final no era para Control (pass), devolverla al chat
 * PARAR sale hacia el servidor y NO se consume: quien escucha sigue haciendo lo suyo (pausar el turno, decirlo). Así parar no
 * depende de una sola vía.
 */
export function oido(text, ctx = {}) {
  const o = orden(text, ctx); const r = (post, keep, extra = {}) => ({ kind: o.kind, post, keep, hush: false, retry: false, ...extra });
  if (o.kind === 'pass') return r(false, false);
  if (o.kind === 'stop') return r(true, false);
  if (o.kind === 'ignore') return r(false, true);
  if (o.kind === 'unclear' && ctx.reminded) return r(false, true);   /* «di sí o no» se recuerda UNA vez por pregunta */
  if (o.kind === 'resume') return r(true, !o.pass);                  /* con el agente parado, «sigue» pasa además como mensaje */
  return r(true, true, { hush: o.kind === 'pause', retry: true });
}

/* Lo que se le DICE a la persona (corto: se oye). lang = 'es' | 'en'. */
const DICHO = {
  es: { stop: 'Parado.', stop_nada: 'No había nada en marcha.', yes: 'Vale, lo hago.', no: 'Vale, no lo hago.', weak_yes: 'Esto es delicado: di «confirmo» para hacerlo, o «no».', unclear: 'Di «sí», «no» o «para».', pause: 'En pausa.', resume: 'Sigo.', slow: 'Voy más despacio.', normal: 'Vuelvo al ritmo normal.', note: 'Se lo digo.', note_cola: 'Se lo digo en cuanto termine este paso.', critical_here: 'Eso hay que confirmarlo en tu panel de Bytgon.', nada: 'No hay ninguna pregunta abierta.' },
  en: { stop: 'Stopped.', stop_nada: 'Nothing was running.', yes: 'OK, doing it.', no: 'OK, I will not do it.', weak_yes: 'This one is sensitive: say "confirm" to do it, or "no".', unclear: 'Say "yes", "no" or "stop".', pause: 'Paused.', resume: 'Carrying on.', slow: 'Going slower.', normal: 'Back to normal speed.', note: 'I will tell it.', note_cola: 'I will tell it as soon as this step ends.', critical_here: 'That has to be confirmed in your Bytgon panel.', nada: 'There is no open question.' },
};
/* Nuestras propias frases (enteras o a trozos, como las deja una transcripción) oídas por el micrófono: nunca son una respuesta. */
const PROPIAS = Object.values(DICHO).flatMap((d) => Object.values(d)).map(fold).filter((p) => p.length >= 8);
function nuestra(f) { return ECO.test(f) || PROPIAS.some((p) => f === p || f.includes(p) || (f.length >= 12 && p.includes(f))); }
export function frase(clave, lang = 'es') { const d = DICHO[lang === 'en' ? 'en' : 'es']; return d[clave] || ''; }
/** La pregunta de permiso, para decirla en voz alta. c = { text, level } (text: «enviar el correo a Ana») */
export function preguntaHablada(c, lang = 'es') {
  const que = String((c && c.text) || '').replace(/\s+/g, ' ').trim().slice(0, 220); const lvl = Number(c && c.level) || 2;
  if (lang === 'en') return 'Bytgon wants to: ' + que + '. ' + (lvl >= 3 ? 'This one is sensitive. Say "confirm" to do it, or "no".' : 'Shall I? Say "yes" or "no".');
  return 'Bytgon quiere ' + que + '. ' + (lvl >= 3 ? 'Es delicado. Di «confirmo» para hacerlo, o «no».' : '¿Lo hago? Di «sí» o «no».');
}

export default { VOZ_BUILD, fold, orden, oido, frase, preguntaHablada };

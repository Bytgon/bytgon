// lib/pa-fallos.js — 🐲 Bytgon · v253 · «PRIMER ARRANQUE»: los fallos del ⭐ Bytgon API Router, distinguidos por su CÓDIGO y contados claro
// =====================================================================
// Hasta la v252, cuando el Router rechazaba una petición por saldo (402) el chat decía «El proveedor respondió límite de
// cuota/créditos… Detalle: …», y el planificador distinguía «sin saldo» de «límite de peticiones» leyendo las PALABRAS del texto.
// Aquí todo se decide con DATOS que da el Router, nunca con sus palabras (un texto se puede traducir; un código, no):
//   · marcar(etiqueta, respuesta, cuerpo, modelo) → al recibir un error del Router se le añade al mensaje una marca con lo que el Router
//     dice en forma de datos: su código de error (`error.code`), la cabecera `retry-after`, el saldo (`x-bytgon-balance`) y el modelo
//     pedido, y `nr=1` si el Router dice que no se reintente (`error.help.retryable: false`). La pone una línea de callOpenAICompat
//     (scripts/pa-patch-admin-ai.py). Ejemplo:
//       «Bytgon API Router [402]: Sin saldo ($0.00)… [bytgon code=insufficient_quota balance=0 mh=6770742d352e35]»
//     El modelo va en hexadecimal (`mh`) a propósito: otras partes del agente buscan PALABRAS en el mensaje del error («vision», «image»,
//     «tool»…) y el nombre de un modelo no debe engañarlas. Por lo mismo, quien no sabe qué hacer con un error marcado lo clasifica y lo
//     enseña SIN la marca (tieneMarca / sinMarca: lo usan classifyProviderError y providerFailureText), exactamente como antes.
//   · tipo(texto) → la clase del fallo para el agente y el planificador: 'balance' (402 de saldo), 'daily' (cupo gratuito del día
//     agotado: de la cuenta, de todos, o de las vías gratuitas del modelo —`free_upstream_exhausted`, Router v183.10—), 'context' (la petición no cabe en la versión gratuita) o '' (lo de siempre). La usa classifyProviderError
//     (api/admin-ai.js) → `error_kind` del turno → lib/tl-exec.js: el planificador bloquea por saldo o reintenta más tarde sin leer texto.
//   · explicar(texto, ctx) → { codigo, texto }: la frase para el chat, decidida por estado HTTP + código (las palabras del Router solo se
//     enseñan tal cual cuando ya están escritas para personas).          (pura: la prueban los bancos)
//   · texto(error) → la frase para providerFailureText, o '' si el fallo no es del Router (entonces sigue el texto de siempre). Si el
//     error trae `m3` (lo pone el Motor 3, v240, con lo mismo que dijo el Router), el turno lo atendió el Motor: un límite de ritmo de
//     segundos ya se ha esperado y reintentado allí, así que la frase no dice «prueba en unos segundos».
// Las frases empiezan como los avisos automáticos que el índice de memoria ya reconoce (lib/mm-index-worker.js, AUTO_ASSISTANT):
// «⚠️ Sin saldo…» y «No he podido completar la llamada…», para que no se guarden como dichas por el agente. Si la cuenta puede seguir
// gratis, se ofrece con la frase FRASE_OFERTA (el panel la busca para poner el botón «Seguir con el modelo gratuito»).
// Se apaga con BYTGON_PA_OFF=1: sin marca, sin clases nuevas y con los textos de antes de la v253.
// =====================================================================
import serie from './pa-serie.js';

export const PA_FALLOS_BUILD = '253.2';
/** la frase que lleva todo mensaje que ofrece seguir gratis (el panel la busca para poner el botón; no cambiarla sin cambiarla allí) */
export const FRASE_OFERTA = 'Para seguir gratis, cambia al modelo gratuito';
/** cómo se llama el Router en los errores del agente (callOpenAICompat → «<etiqueta> [<estado>]: <mensaje>») */
export const ETIQUETA = 'Bytgon API Router';
/* cupo gratuito del día agotado: el de la cuenta (o el de su red) · el de todos · el de las vías gratuitas de ESTE modelo (las comparten
   todos los usuarios; lo dice el Router desde la v183.10, con `retry-after` = lo que falta de verdad; sin ese parche llega como el 429
   «saturado» de siempre y se trata como ritmo) */
export const DIA_TUYO = ['free_daily_limit', 'free_fair_use', 'guest_daily_limit'];
export const DIA_TODOS = ['free_budget_exhausted'];
export const DIA_VIA = ['free_upstream_exhausted'];
/* un 429 genérico con `retry-after` de 10 min o más es un tope del día (el de ritmo por minuto da segundos) */
const DIA_MIN_S = 600;
const apagado = () => process.env.BYTGON_PA_OFF === '1';
/* sin conexión: mensajes fijos de Node y de undici (no son frases de nadie) */
const RED = /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH|socket hang up|network|terminated|UND_ERR|other side closed/i;
const MARCA = /\s*\[bytgon((?: [a-z_]+=[^\s\]]{1,320})+)\]/;   /* (con o sin espacio delante: un mensaje vacío deja solo la marca) */
const CODIGO_OK = /^[A-Za-z0-9_.:-]{1,64}$/;
const MODELO_OK = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,159}$/;
const MARCAS = /\s*\[bytgon(?: [a-z_]+=[^\s\]]{1,320})+\]/g;
const hex = (t) => Buffer.from(String(t), 'utf8').toString('hex');
const deHex = (h) => { try { return /^(?:[0-9a-f]{2}){1,160}$/.test(String(h || '')) ? Buffer.from(String(h), 'hex').toString('utf8') : ''; } catch { return ''; } };

/**
 * Añade al mensaje de error del Router la marca con sus datos. `respuesta` = la Response de fetch (cabeceras), `cuerpo` = el JSON
 * del error ya leído ({ error: { message, type, code } }), `modelo` = el modelo pedido. Solo para el Router; nunca lanza.
 */
export function marcar(etiqueta, respuesta, cuerpo, modelo) {
  try {
    if (apagado() || etiqueta !== ETIQUETA || !cuerpo || typeof cuerpo !== 'object') return false;
    const e = cuerpo.error; if (!e || typeof e !== 'object' || typeof e.message !== 'string' || MARCA.test(e.message)) return false;
    const cab = (n) => { try { const v = respuesta && respuesta.headers && typeof respuesta.headers.get === 'function' ? respuesta.headers.get(n) : null; return v == null ? '' : String(v).trim(); } catch { return ''; } };
    const partes = [];
    const code = String(e.code || e.type || '').trim(); if (CODIGO_OK.test(code)) partes.push('code=' + code);
    const ra = cab('retry-after'); if (/^\d{1,7}$/.test(ra)) partes.push('retry=' + Number(ra));
    const sb = cab('x-bytgon-balance'); if (/^-?\d{1,9}(\.\d{1,12})?$/.test(sb)) partes.push('balance=' + Number(sb));
    const mo = String(modelo || '').trim(); if (MODELO_OK.test(mo)) partes.push('mh=' + hex(mo));
    if ((e.help && typeof e.help === 'object' && e.help.retryable === false) || e.retryable === false) partes.push('nr=1');
    if (!partes.length) return false;
    e.message = e.message.replace(/\s+$/, '') + ' [bytgon ' + partes.join(' ') + ']';
    return true;
  } catch { return false; }
}

/**
 * Lo que dijo el Router dentro del error del agente: { status, mensaje, marca, code, retry, saldo, modelo, reintentable }
 * (`reintentable: false` = el Router dijo «no reintentes»; null = no lo dijo).
 * status 0 = no se pudo conectar · null = el fallo no es del Router. `mensaje` va sin la marca.
 */
export function delRouter(textoDelError) {
  const t = String(textoDelError || '');
  const m = /Bytgon API Router \[(\d{3})\]:\s*([\s\S]*?)(?=\s*\|\s*key#\d+:|$)/.exec(t);
  if (m) {
    let mensaje = m[2]; const k = MARCA.exec(mensaje); const o = {};
    if (k) { for (const p of k[1].trim().split(' ')) { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i)] = p.slice(i + 1); } mensaje = mensaje.replace(k[0], ''); }
    const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
    const mo = deHex(o.mh);
    return { status: Number(m[1]), mensaje: mensaje.trim(), marca: !!k, code: CODIGO_OK.test(o.code || '') ? o.code : '', retry: num(o.retry), saldo: num(o.balance), modelo: MODELO_OK.test(mo) ? mo : '', reintentable: o.nr === '1' ? false : null };
  }
  if (/Bytgon API Router:/.test(t) && RED.test(t)) return { status: 0, mensaje: '', marca: false, code: '', retry: null, saldo: null, modelo: '', reintentable: null };
  return null;
}

/** ¿Lleva el texto la marca de datos? */
export function tieneMarca(texto) { try { return MARCA.test(String(texto || '')); } catch { return false; } }
/**
 * El error (o el texto) SIN la marca, para quien no sabe qué hacer con ella: clasificarlo y enseñarlo como antes de la v253.
 * Devuelve el MISMO objeto si no llevaba marca (así quien llama sabe que no hay nada que quitar).
 */
export function sinMarca(error) {
  try {
    if (typeof error === 'string') { const t = error.replace(MARCAS, ''); return t === error ? error : t; }
    const m = error && typeof error.message === 'string' ? error.message : null; if (m == null) return error;
    const t = m.replace(MARCAS, ''); if (t === m) return error;
    const e2 = new Error(t);
    for (const k of ['kind', 'status', 'code', 'started', 'm3']) if (error[k] !== undefined) e2[k] = error[k];
    if (Array.isArray(error.providerErrors)) e2.providerErrors = error.providerErrors.map((x) => (x && typeof x === 'object' ? { ...x, message: String(x.message || '').replace(MARCAS, '') } : x));
    return e2;
  } catch { return error; }
}

/* la clase del fallo según su estado y su código (la misma para tipo() y explicar()) */
function claseDe(r) {
  if (!r) return '';
  if (r.status === 0) return 'red';
  if (r.status === 402) return (!r.code || r.code === 'insufficient_quota') ? 'saldo' : 'otro-402';
  if (r.status === 429) {
    if (DIA_VIA.includes(r.code)) return 'dia-via';
    if (DIA_TODOS.includes(r.code)) return 'dia-todos';
    if (DIA_TUYO.includes(r.code)) return 'dia-tuyo';
    if (r.reintentable === false || (r.code === 'rate_limit_error' && r.retry != null && r.retry >= DIA_MIN_S)) return 'dia';
    return 'ritmo';
  }
  if (r.status >= 500 && (r.code === 'free_unavailable' || r.reintentable === false)) return 'no-disponible';
  if (r.status === 400 && r.code === 'free_request_too_large') return 'grande';
  if (r.status === 401) return 'clave';
  if (r.status === 403) return 'rechazo';
  if (r.status === 404 && r.code === 'model_not_found') return 'modelo';
  if (r.status >= 500) return 'servicio';
  return '';
}

/**
 * La clase del fallo para el agente (classifyProviderError) y, a través de `error_kind`, para el planificador. Solo con la marca (es
 * decir, por código): 'balance' · 'daily' · 'context' · '' (= se clasifica como siempre).
 */
export function tipo(textoDelError) {
  try {
    if (apagado()) return '';
    const r = delRouter(textoDelError); if (!r || !r.marca) return '';
    const c = claseDe(r);
    if (c === 'saldo' && r.code === 'insufficient_quota') return 'balance';
    if (c === 'dia' || c === 'dia-tuyo' || c === 'dia-todos' || c === 'dia-via') return 'daily';
    if (c === 'grande') return 'context';
    return '';
  } catch { return ''; }
}

const punto = (s) => { const t = String(s || '').trim(); return !t ? '' : (/[.!?…»)]$/.test(t) ? t : t + '.'); };
const sinPunto = (s) => String(s || '').trim().replace(/[.\s]+$/, '');
/* lo que nadie escribió para una persona (la página de error de un proxy, JSON en crudo) no se enseña: se cuenta con palabras propias */
const humano = (s) => { const t = String(s || '').trim(); return (!t || /^\{\s*"raw"\s*:|<\/?[a-z!][^>]*>|^[\[{][\s\S]*[\]}]$|^\[object /i.test(t)) ? '' : t; };
const simbolo = (m) => { const c = String(m || 'USD').toUpperCase(); return c === 'USD' ? '$' : c === 'EUR' ? '€' : c; };
const saldoTxt = (n, m) => { const a = Math.abs(n); return (n < 0 ? '−' : '') + simbolo(m) + a.toFixed(a > 0 && a < 0.01 ? 4 : 2); };   /* como lo escribe el Router: «$0.05» */
const minimoTxt = (n, m) => `${Number(n)} ${simbolo(m)}`;                                                                                  /* como lo escribe el Router: «1 $» */
const LLAMADA = 'No he podido completar la llamada a Bytgon API';

/**
 * Convierte el error en una frase clara.
 *   ctx.gratis    = el modelo gratuito de serie del Router (si se conoce) · ctx.recarga = dónde recargar · ctx.recargaMin / ctx.moneda =
 *   la recarga mínima · ctx.sinSaldo = true / false / null (lo que se sabe de la cuenta) · ctx.servicio = el nombre de máquina del Router ·
 *   ctx.motor = el turno lo atendió el Motor 3 (que ya esperó y reintentó un límite de ritmo de segundos).
 */
export function explicar(textoDelError, ctx = {}) {
  const r = delRouter(textoDelError); if (!r) return null;
  const { gratis = '', recarga = '', recargaMin = null, moneda = '', sinSaldo = null, servicio = '', motor = false } = ctx || {};
  const msg = humano(r.mensaje);
  const donde = recarga || (/https?:\/\/[^\s"'<>]+\/panel#pay/.exec(r.mensaje) || [])[0] || '';   /* una dirección no es una palabra: si el Router la da, vale */
  const recargar = `recarga saldo${Number(recargaMin) > 0 ? ' (desde ' + minimoTxt(recargaMin, moneda) + ')' : ''} en ${donde || 'tu panel de Bytgon API'}`;
  const M = r.modelo; const G = gratis && gratis !== M ? gratis : '';
  const c = claseDe(r);
  if (c === 'saldo') {
    const corto = r.saldo != null && r.saldo >= 0.01;
    const que = corto
      ? `⚠️ Sin saldo suficiente en tu cuenta de Bytgon API para usar ${M ? '«' + M + '»' : 'el modelo elegido'} (tienes ${saldoTxt(r.saldo, moneda)}).`
      : `⚠️ Sin saldo en tu cuenta de Bytgon API para usar ${M ? '«' + M + '», que es de pago' : 'el modelo elegido, que es de pago'}.`;
    return { codigo: corto ? 'saldo-corto' : 'sin-saldo', texto: que + (G ? ` ${FRASE_OFERTA} «${G}»; para usar el de pago, ${recargar}.` : ` Elige un modelo gratuito en el selector de modelo o ${recargar}.`) + ' No se ha cobrado nada.' };
  }
  if (c === 'otro-402') return { codigo: 'router-402', texto: msg ? punto(msg) : `${LLAMADA}: ha rechazado la petición (error 402).` };   /* p. ej. la demo de la web: su mensaje ya lo explica */
  if (c === 'red') return { codigo: 'sin-conexion', texto: `${LLAMADA}${servicio ? ' (' + servicio + ')' : ''}: no responde. Comprueba la conexión a internet de este equipo y vuelve a intentarlo; tu mensaje y lo ya hecho están guardados. Si sigue fallando, puede ser una parada del servicio.` };
  if (c === 'dia-via') {
    /* las vías gratuitas de este modelo gastaron su cupo de hoy (de todos los usuarios): texto propio, sin la palabra «saldo» (no es
       el de la cuenta); el `retry-after` de este código es lo que falta de verdad hasta la renovación */
    const cuando = r.retry != null && r.retry >= 60 ? (r.retry < 5400 ? Math.ceil(r.retry / 60) + ' min' : 'unas ' + Math.round(r.retry / 3600) + ' h') : '';
    const que = `${LLAMADA}: el cupo gratuito de hoy para ${M ? '«' + M + '»' : 'este modelo'} se ha agotado (lo comparten todos los usuarios).`;
    const vuelve = cuando ? ` Vuelve en ${cuando}` : ' Vuelve mañana';
    const recargarSin = `recarga${Number(recargaMin) > 0 ? ' desde ' + minimoTxt(recargaMin, moneda) : ''} en ${donde || 'tu panel de Bytgon API'}`;
    const texto = G
      ? `${que}${vuelve} o elige otro modelo. ${FRASE_OFERTA} «${G}»; ${sinSaldo === false ? 'o usa uno de pago, que no tiene este límite' : 'para usar uno de pago, ' + recargarSin}.`
      : `${que}${vuelve}, elige otro modelo o ${sinSaldo === false ? 'usa uno de pago, que no tiene este límite' : recargarSin + ' para usar uno de pago'}.`;
    return { codigo: 'cupo-del-modelo', texto: texto + ' No se ha cobrado nada y lo ya hecho está guardado.' };
  }
  if (c === 'dia' || c === 'dia-tuyo' || c === 'dia-todos') {
    const codigo = c === 'dia-todos' ? 'cupo-de-todos' : 'cupo-diario';
    /* el Router ya lo explica con sus datos (cuántos, de quién, cuándo vuelve, qué hacer): se enseña tal cual y solo se añade lo que su
       frase no dice para ese código — la recarga, si la cuenta no tiene saldo (su texto de `free_daily_limit` ya la trae) — */
    /* cuándo se renueva: solo con los códigos cuyo `retry-after` es el tiempo que falta (los del cupo de la cuenta); el tope diario
       genérico manda siempre 3600, que no es la hora de la renovación */
    const vuelve = (r.code === 'free_daily_limit' || r.code === 'free_fair_use') && r.retry >= 60 ? ` Se renueva en ${r.retry < 5400 ? Math.ceil(r.retry / 60) + ' min' : 'unas ' + Math.round(r.retry / 3600) + ' h'}.` : '';
    if (msg) {
      const falta = sinSaldo === true && r.code !== 'free_daily_limit' && r.code !== 'guest_daily_limit' ? ` Para usar un modelo de pago, ${recargar}.` : '';
      return { codigo, texto: `${LLAMADA}. ${punto(msg)}${vuelve}${falta} Lo ya hecho está guardado.` };
    }
    /* sin frase legible del Router: la nuestra, según el código (de la cuenta · de todos · de este modelo) */
    const que = c === 'dia-tuyo' ? `${LLAMADA}: por hoy has agotado tu uso gratuito.` : c === 'dia-todos' ? `${LLAMADA}: el uso gratuito de hoy se ha agotado para todos.` : `${LLAMADA}: por hoy se ha acabado el uso gratuito de este modelo.`;
    const salida = vuelve
      ? (sinSaldo === false ? ' Mientras tanto, puedes elegir un modelo de pago en el selector de modelo.' : ` Mientras tanto, para seguir ahora, ${recargar} y elige un modelo de pago.`)
      : (sinSaldo === false ? ' Vuelve mañana o elige un modelo de pago en el selector de modelo.' : ` Vuelve mañana o, para seguir ahora, ${recargar} y elige un modelo de pago.`);
    return { codigo, texto: que + vuelve + salida + ' No se ha cobrado nada y lo ya hecho está guardado.' };
  }
  if (c === 'ritmo') {
    if (motor && r.retry != null && r.retry > 0 && r.retry <= 120) return { codigo: 'limite-insistente', texto: `${LLAMADA}: sigue saturado o limitando el ritmo después de varios intentos. Prueba más tarde o elige otro modelo${G ? '; para seguir gratis, cambia al modelo gratuito «' + G + '»' : ''}. Lo ya hecho está guardado.` };
    if (msg) return { codigo: 'limite', texto: `${LLAMADA}. ${punto(msg)} Lo ya hecho está guardado: cuando pase, escribe «continúa».` };
    return { codigo: 'limite', texto: `${LLAMADA}: está recibiendo demasiadas peticiones. Lo ya hecho está guardado: espera ${r.retry != null && r.retry > 0 && r.retry < DIA_MIN_S ? r.retry + ' s' : 'un momento'} y escribe «continúa».` };
  }
  if (c === 'no-disponible') return { codigo: 'no-disponible', texto: (msg ? `${LLAMADA}. ${punto(msg)}` : `${LLAMADA}: este modelo no está disponible ahora mismo (no es tu saldo y no se ha cobrado nada).`) + (G ? ` ${FRASE_OFERTA} «${G}»; o elige otro en el selector de modelo.` : ' Elige otro en el selector de modelo o vuelve a intentarlo más tarde.') + ' Lo ya hecho está guardado.' };
  if (c === 'grande') return { codigo: 'gratis-grande', texto: `${LLAMADA}: la conversación es demasiado larga para la versión gratuita del modelo y, aun resumida, no cabe. Abre una conversación nueva para seguir gratis o usa un modelo de pago, que no tiene este límite. No se ha cobrado nada.` };
  if (c === 'clave') return { codigo: 'clave', texto: `${LLAMADA}: no acepta la clave de esta instalación${msg ? ' (' + sinPunto(msg) + ')' : ''}. Vuelve a conectar tu cuenta en Proveedores.` };
  if (c === 'rechazo') return { codigo: 'rechazo', texto: (msg ? `${LLAMADA}. ${punto(msg)}` : `${LLAMADA}: ha rechazado la petición (error 403).`) + ' Revisa tu cuenta en tu panel de Bytgon API o vuelve a conectarla en Proveedores.' };
  if (c === 'modelo') {
    const que = `${LLAMADA}: el modelo ${M ? '«' + M + '»' : 'elegido'} no existe o ya no se ofrece.`;
    return { codigo: 'modelo', texto: G ? `${que} ${FRASE_OFERTA} «${G}»; o elige otro en el selector de modelo.` : `${que} Elige otro en el selector de modelo.` };
  }
  if (c === 'servicio') return { codigo: 'servicio', texto: (msg ? `${LLAMADA}. ${punto(msg)}` : `${LLAMADA}: no está disponible ahora mismo (error ${r.status}).`) + ' Lo ya hecho está guardado: escribe «continúa» para reintentarlo.' };
  return null;
}

/** La frase para el chat (o '' si este fallo no se explica aquí). Además avisa al modelo de serie de que ha habido un «sin saldo». */
export function texto(error) {
  try {
    if (apagado()) return '';
    const t = String((error && error.message) || error || ''); const r = delRouter(t); if (!r) return '';
    try { serie.anotarFallo(r); } catch { /* nunca rompe el mensaje */ }
    let f = null; try { f = serie.foto(); } catch { f = null; }
    let host = ''; try { host = new URL(serie.routerBase()).host; } catch { host = ''; }
    const rc = (f && f.recarga) || {};
    const motor = !!(error && typeof error === 'object' && error.m3 && typeof error.m3 === 'object');   /* el Motor 3 (v240) ya esperó/reintentó lo que tocaba */
    const e = explicar(t, { gratis: (f && f.gratis && f.gratis.chat) || '', recarga: rc.url || '', recargaMin: rc.min || null, moneda: rc.moneda || (f && f.moneda) || '', sinSaldo: f ? f.sin_saldo : null, servicio: host, motor });
    return e ? e.texto : '';
  } catch { return ''; }
}

export default { PA_FALLOS_BUILD, FRASE_OFERTA, ETIQUETA, DIA_TUYO, DIA_TODOS, DIA_VIA, marcar, delRouter, tieneMarca, sinMarca, tipo, explicar, texto };

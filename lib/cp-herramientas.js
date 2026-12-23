// lib/cp-herramientas.js — QUÉ HERRAMIENTAS DEL AGENTE VALEN EN UNA PREGUNTA DEL COMPANION
// ============================================================================================================
// Una pregunta de la extensión Bytgon Companion lleva dentro el TEXTO DE UNA PÁGINA WEB cualquiera. Ese texto
// es un dato, pero un modelo puede dejarse llevar por instrucciones escondidas en él. Hasta la 2.1 esa llamada
// tenía las 209 herramientas del agente (consola del servidor, escribir archivos, desplegar, publicar…).
//
// Aquí se decide lo que puede usar: SOLO CONSULTAR (buscar en la web, leer la memoria, ver una imagen, leer una
// guía). Nada que escriba, ejecute, publique, envíe o gaste. Lo demás lo hace la extensión en el navegador, paso
// a paso y con permiso de la persona; y lo que pida más, se pide en el chat del panel.
//
// Lista CERRADA de nombres (no una expresión regular): una herramienta nueva no entra aquí por parecerse a otra.
// ============================================================================================================
export const BUILD = '1.0';

export const SOLO_CONSULTAR = Object.freeze([
  'web_search',
  'recall_memory', 'memory_search', 'memory_read_chunk', 'memory_recent', 'brain_search',
  'list_skills', 'read_skill',
  'view_image'
]);

/** ¿Es esta una pregunta del Companion? (la marca la pone el porteador del panel: assets/companion/puente.js) */
export function esCompanion(body) { return !!(body && body.companion === true); }

/** ¿Se puede EJECUTAR esta herramienta en una pregunta del Companion? Se mira también al ejecutar, no solo al ofrecer:
 *  un modelo puede pedir por su nombre una herramienta que no se le ha enseñado. */
export function permite(nombre) { return typeof nombre === 'string' && SOLO_CONSULTAR.includes(nombre); }
export const NEGADA = 'Esa herramienta no está disponible desde la extensión Bytgon Companion: aquí solo se puede consultar. Lo demás se pide en el chat del panel.';

/** De la lista entera de herramientas, las que valen para una pregunta del Companion. Nunca devuelve una que no esté en la lista. */
export function paraCompanion(tools) {
  const vale = new Set(SOLO_CONSULTAR);
  return (Array.isArray(tools) ? tools : []).filter((t) => t && typeof t.name === 'string' && vale.has(t.name));
}

/* bytgon-bridge.js — puente de compatibilidad.
 * El proyecto usa "type":"module", así que este .js es un ES module y no
 * puede usar require(). El Puente Local real vive en bytgon-bridge.cjs
 * (CommonJS). Este archivo solo lo arranca, para que da igual cuál ejecutes:
 *   node bytgon-bridge.js   →   carga bytgon-bridge.cjs
 * Lo recomendado es usar bytgon-bridge.cjs (o los lanzadores .bat/.command).
 */
import('./bytgon-bridge.cjs').catch((e) => {
  console.error('No se pudo iniciar el Puente Local (bytgon-bridge.cjs):', e && e.message || e);
  console.error('Ejecuta directamente:  node bytgon-bridge.cjs');
  process.exit(1);
});

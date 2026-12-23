/* extension/bytgon-companion/porte.js — POR DÓNDE habla la extensión con tu Bytgon (Companion 2 · núcleo; puro, sin Chrome)
 * ============================================================================================================
 * Encargo del 22-dic-2026: «companion puede funcionar con panel abierto en una pestaña y también de la otra manera… deja al usuario que elija».
 *
 *   'panel'        EL PORTEADOR (de fábrica): la pestaña de tu panel llama al modelo con TU sesión. La extensión no guarda ninguna llave.
 *                  Pide tener el panel abierto en una pestaña de este navegador.
 *   'dispositivo'  SIN PANEL: el canal de dispositivo de Control 2 (una credencial POR DISPOSITIVO, que se quita en Pase de casa →
 *                  Dispositivos; nunca el testigo fijo de antes). Funciona con el panel cerrado.
 *   'auto'         Tu panel si está abierto; si no, el dispositivo si está emparejado.
 *
 * Este archivo solo DECIDE (y dice por qué no se puede, con un código). Quien transporta:
 *   · por el panel      → `pedirAlModelo()` de background.js (lo que ya hay);
 *   · por el dispositivo → el canal de a2 (`canal.js`), con este contrato mínimo, que es lo único que el fondo necesita de él:
 *         canal.listo()        → true si el canal está cargado en esta extensión
 *         canal.emparejado()   → true si este navegador tiene su credencial de dispositivo
 *         canal.decir({ id, mensajes, conv, contexto }) → Promise<{ ok: true, text } | { ok: false, error: { code, message?, retry_s? } }>
 *         canal.cortar(id)     → corta esa pregunta (para «Parar»)
 *     Los códigos de error son los de guardia.js (sin-sesion, sin-saldo, red, servidor, tarda, cortado…): la tarea los trata igual venga
 *     la respuesta por donde venga.
 * ========================================================================================================== */
export const MODOS = ['panel', 'dispositivo', 'auto'];
export const DE_FABRICA = 'panel';

/** Lo que enseña la ventana de la extensión para elegir (la extensión habla español). */
export const TEXTOS = {
  titulo: 'Cómo habla con tu Bytgon',
  panel: { nombre: 'Con mi panel abierto', nota: 'La extensión no guarda ninguna llave: habla por la pestaña de tu panel, con tu sesión. Necesita el panel abierto en una pestaña.' },
  dispositivo: { nombre: 'Sin el panel', nota: 'Este navegador se da de alta como un dispositivo de tu Bytgon, con su propia credencial. La quitas cuando quieras en Pase de casa → Dispositivos.' },
  auto: { nombre: 'Lo que haya', nota: 'Tu panel si está abierto; si no, como dispositivo.' },
  errores: {
    'sin-emparejar': 'Falta emparejar la extensión con tu Bytgon: abre tu panel y acepta el emparejado aquí.',
    'sin-panel': 'Abre tu panel de Bytgon en una pestaña de este navegador: es quien habla con el modelo.',
    'sin-dispositivo': 'Este navegador todavía no está dado de alta como dispositivo de tu Bytgon.',
    'sin-canal': 'Esta versión de la extensión no trae todavía el modo sin panel.'
  }
};

export function modoValido(m) { return MODOS.includes(m) ? m : DE_FABRICA; }

/** Por dónde va ESTA pregunta. `e` = lo que hay ahora mismo:
 *    { modo, panelEmparejado, panelAbierto, dispositivoEmparejado, canalListo }
 *  → { via: 'panel' | 'dispositivo' }                       se puede
 *  → { via: null, error: <código>, alternativa?: <modo> }   no se puede; `alternativa` = el otro modo SÍ podría (para ofrecerlo, nunca para cambiar solo) */
export function elegir(e) {
  e = e || {};
  const modo = modoValido(e.modo);
  const porPanel = !!e.panelEmparejado && !!e.panelAbierto;
  const porDispositivo = !!e.canalListo && !!e.dispositivoEmparejado;
  const noPanel = () => ({ via: null, error: e.panelEmparejado ? 'sin-panel' : 'sin-emparejar', ...(porDispositivo ? { alternativa: 'dispositivo' } : {}) });
  const noDispositivo = () => ({ via: null, error: e.canalListo ? 'sin-dispositivo' : 'sin-canal', ...(porPanel ? { alternativa: 'panel' } : {}) });
  if (modo === 'panel') return porPanel ? { via: 'panel' } : noPanel();
  if (modo === 'dispositivo') return porDispositivo ? { via: 'dispositivo' } : noDispositivo();
  /* auto: el panel primero (no hay llave que guardar); el dispositivo si no. Si no hay ninguno, se dice lo que la persona tiene más a mano */
  if (porPanel) return { via: 'panel' };
  if (porDispositivo) return { via: 'dispositivo' };
  if (e.panelEmparejado) return { via: null, error: 'sin-panel' };
  if (e.canalListo && e.dispositivoEmparejado === false && !e.panelEmparejado) return { via: null, error: 'sin-emparejar' };
  return { via: null, error: 'sin-emparejar' };
}

/** Lo que cada vía deja hacer a una pregunta del mini-chat (lo decide el SERVIDOR; esto es lo que la extensión le cuenta a la persona).
 *  Por el panel va la sesión del dueño; por el dispositivo, una credencial que NO equivale al dueño: el servidor acota el turno. */
export function alcance(via) {
  if (via === 'panel') return { conversacion: 'la del chat principal', quien: 'tu sesión (la del panel)', guardaLlave: false };
  if (via === 'dispositivo') return { conversacion: 'la del chat principal', quien: 'la credencial de este navegador', guardaLlave: true };
  return null;
}

export default { MODOS, DE_FABRICA, TEXTOS, modoValido, elegir, alcance };

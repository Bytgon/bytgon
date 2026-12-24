/* extension/bytgon-companion/hilo-arranque.js — arranca el chat del Companion en su marco (lo único que hace: darle la ventana de verdad) */
import { arranca } from './hilo.js';
arranca({ W: window, chrome: globalThis.chrome });

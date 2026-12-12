// server.shield.js — Escudo Bytgon: arranque OPCIONAL con puerta de seguridad
// ============================================================================
// Uso (VPS o Desktop), SOLO si tú lo decides:
//     node server.shield.js
// en lugar de `node server.js` (o cambia ExecStart en systemd).
//
// Qué hace: envuelve el servidor HTTP original SIN modificar server.js —
// intercepta http.createServer, antepone la puerta del Escudo (nivel 3
// BLINDADO con reglas armadas) y luego importa ./server.js tal cual.
// Es el mismo patrón aditivo que usa lib/desktop-local.js.
//
// Con el Escudo apagado/pausado/nivel<3: comportamiento 100% idéntico a
// `node server.js` (la puerta deja pasar todo).
// Para volver atrás: arranca de nuevo con `node server.js`. Nada que desinstalar.
// ============================================================================

import http from 'node:http';
import { gateRequest } from './lib/shield-gate.js';

const _createServer = http.createServer.bind(http);

http.createServer = function shieldCreateServer(...args) {
  // firmas posibles: (listener) | (options, listener)
  const idx = typeof args[0] === 'function' ? 0 : (typeof args[1] === 'function' ? 1 : -1);
  if (idx === -1) return _createServer(...args);
  const original = args[idx];
  args[idx] = async function shieldedListener(req, res) {
    try {
      const block = await gateRequest(req);
      if (block) {
        res.statusCode = block.status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.end(JSON.stringify(block.body));
      }
    } catch { /* fail-open: jamás romper el servidor */ }
    return original.call(this, req, res);
  };
  // restaura el original para no afectar a otros servidores que se creen después
  http.createServer = _createServer;
  return _createServer(...args);
};

globalThis.__bytgonShieldGate = true;   /* v231 · marca: en ESTE proceso la puerta está puesta (api/shield.js lo dice en su estado) */
console.log('[bytgon] 🛡️ Escudo activo en el arranque (server.shield.js). Nivel<3 o pausado = todo igual que siempre.');
await import('./server.js');

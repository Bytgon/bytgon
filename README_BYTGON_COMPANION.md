# 🐲 Bytgon Pixel Companion — Browser Extension (v1.0)

Tu dragón **Bytgon** ahora vive en CUALQUIER pestaña del navegador. Te acompaña
mientras navegas, abre un chat conectado a tu súper agente, automatiza webs,
abre pestañas nuevas y controla el navegador entero — **sin necesidad de
publicar nada en una tienda y sin dependencias externas**.

---

## ¿Qué hace?

- 🐉 **Mascota pixel-art flotante** en todas las webs (arrastrable, ocultable).
- 💬 **Click → menú radial** con: Chat, Automatizar web, Resumir, Nueva pestaña, Ajustes, Ocultar.
- 🧠 **Chat panel** conectado a `/api/admin-ai` de tu propio Bytgon desplegado
  (Vercel, dominio propio, etc.). Continúa la conversación entre webs.
- 🤖 **Automatización del navegador**: el agente puede devolver acciones JSON
  (`click`, `fill`, `scroll`, `goto`, `open_tab`, `extract`) que se ejecutan
  en la página actual o en pestañas nuevas.
- ⌨️ **Atajos**: `Alt+B` mostrar/ocultar mascota · `Alt+Shift+B` abrir chat.
- 🖱️ **Menú contextual**: clic derecho sobre texto/imagen → "Pregúntale a Bytgon sobre esto".
- 🌍 **Multi-idioma**: responde en el idioma del usuario (depende del backend de tu agente).

---

## Instalación (1 minuto, sin tienda)

1. Descarga `bytgon-companion.zip` y descomprímelo.
2. Abre `chrome://extensions` (también funciona en **Edge**, **Brave**, **Arc**, **Opera**).
3. Activa **Modo desarrollador** (arriba a la derecha).
4. Pulsa **Cargar descomprimida** y selecciona la carpeta `bytgon-companion`.
5. Pulsa el icono 🐲 en la barra de extensiones y configura:
   - **API Base URL**: la URL de tu Bytgon desplegado (ej. `https://bytgon.vercel.app`).
   - **Token** (opcional): tu Firebase ID token si tu `/api/admin-ai` lo exige.
6. ¡Listo! Abre cualquier web y verás a tu dragón flotando abajo a la derecha.

---

## Archivos modificados / nuevos del proyecto

| Archivo | Tipo | Descripción |
|---|---|---|
| `extension/bytgon-companion/manifest.json` | nuevo | Manifest V3 |
| `extension/bytgon-companion/background.js` | nuevo | Service worker (chat bridge + comandos) |
| `extension/bytgon-companion/content.js` | nuevo | Inyecta mascota + menú + chat en cada web |
| `extension/bytgon-companion/content.css` | nuevo | Estilos del overlay |
| `extension/bytgon-companion/popup.html` + `popup.js` | nuevos | Pantalla de ajustes |
| `extension/bytgon-companion/dragon-frames.js` | copia | Frames pixel-art (reutilizados) |
| `extension/bytgon-companion/dragon-fly.js` | copia | Sprite del dragón (reutilizado) |
| `extension/bytgon-companion/icons/icon-*.png` | nuevo | Iconos de la extensión |
| `api/admin-cors.js` | nuevo | Helper CORS para que la extensión llame al API desde cualquier origen |
| `downloads/bytgon-companion.zip` | nuevo | Paquete listo para descargar e instalar |

> **Importante**: Para que la extensión pueda llamar a `/api/admin-ai`,
> añade el helper CORS al inicio del handler:
>
> ```js
> import { cors } from './admin-cors.js';
> export default async function handler(req, res) {
>   if (cors(req, res)) return;
>   // ... resto del código existente
> }
> ```

---

## Protocolo de automatización

Cuando pidas al agente que automatice una web, su respuesta puede incluir
al final un bloque markdown:

\`\`\`bytgon-actions
[
  {"type":"fill","selector":"input[name=q]","value":"hola mundo"},
  {"type":"click","selector":"button[type=submit]"},
  {"type":"extract","selector":"h3"}
]
\`\`\`

El content script lo detecta y ejecuta sobre la pestaña activa.
Acciones soportadas: `click`, `fill`, `scroll`, `goto`, `open_tab`, `extract`.

---

## Alternativa SIN instalar nada: Bookmarklet

Si NO quieres instalar la extensión, también incluimos una versión bookmarklet
en `downloads/bytgon-bookmarklet.html`. Arrastra el botón a tu barra de
marcadores y púlsalo en cualquier web para invocar a Bytgon. Limitaciones:
no puede abrir pestañas en segundo plano ni leer otras pestañas (eso requiere
la extensión).

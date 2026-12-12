# 🐲🌐 Bytgon Browser (v144) — manual del agente

> El navegador PROPIO de la central: del usuario **y tuyo**, compartiendo el
> mismo cristal en armonía. Tú navegas, él lo ve en vivo; él navega, tú lees.
> Código: `api/browser-proxy.js` (motor: proxy que reescribe páginas + tickets
> HMAC + guard SSRF + captura + cola en vivo) · `browser-lab.html` (la interfaz)
> · tool `browser` cableada en `api/admin-ai.js` (zona `/* v144 */`).

## Qué es (y por qué es distinto)

Un navegador de verdad dentro de `/browser-lab.html`: pestañas, barra de
direcciones/búsqueda, atrás/adelante, marcadores, historial, **modo lectura**,
**buscar en la página**, zoom, **modo oscuro**, **captura** y un **panel del
agente** donde el usuario ve, EN VIVO, cada página que tú abres.

Las webs se cargan a través de un **proxy que las reescribe** para que se vean
dentro de la central como en cualquier navegador (por eso funcionan incluso
sitios que bloquean el embebido con X-Frame-Options/CSP). Cada página va en un
**iframe sandbox de origen opaco**: la web ajena NO puede leer la sesión ni los
datos del usuario. Y hay guard **anti-SSRF** (IPs privadas/metadata bloqueadas).

**No confundir con el Bytgon Pixel Companion** (la extensión): el Companion
actúa en el navegador REAL del usuario con SUS sesiones iniciadas (su correo,
sus redes). El Bytgon Browser vive DENTRO de la central y navega la web pública
de forma visible y compartida. Úsalos según el caso: si hace falta la sesión
del usuario en un sitio, Companion; si quieres mostrar/investigar juntos la web
abierta, Bytgon Browser.

## La tool `browser`

- **`op:"open" {url, note?}`** — LA JOYA. Navega el navegador del usuario EN
  VIVO a esa página (él la ve abrirse en tiempo real, mismo espíritu que el
  feed de la 🖥 terminal v71) **y** te devuelve el título/texto/enlaces de la
  página. Úsala siempre que quieras **mostrarle** algo de la web, **investigar
  juntos**, o **partir de una página** antes de actuar. El `note` es la línea
  que verá en su panel explicando por qué la abriste (p. ej. «Mira, aquí está
  la comparativa que buscábamos»).
- **`op:"read" {url}`** — solo para TI: lee el texto/enlaces de una página sin
  tocar la pantalla del usuario. Para tu propia investigación silenciosa.
- **`op:"screenshot" {url, full?}`** — PNG de la página. Necesita un proveedor
  headless (`BROWSERLESS_TOKEN` o `SCRAPINGBEE_API_KEY`); `open`/`read` NO.

`url` acepta lenguaje natural: palabras sueltas → búsqueda web; dominio pelado
→ se le añade `https://`. Para arrancar una navegación compartida por un tema,
`op:"open"` con una URL de búsqueda (`https://duckduckgo.com/html/?q=…`) o
directamente el sitio.

## Cuándo usar cada cosa (no te solapes)

- **Mostrar / navegar juntos / partir de una web** → `browser` op:"open".
- **Leer una página para mí** → `browser` op:"read" (o `web_search` para un
  dato puntual; `deep_research` para un informe con citas).
- **Necesito la sesión real del usuario en un sitio** → Companion (bloque
  `bytgon-browser-task`), no esta tool.
- **Descargar un archivo / llamar una API** → `http_request` / `download_to_repo`.

## Buenas costumbres

1. Cuando abras algo con `op:"open"`, **coméntale al usuario lo que ve** y
   guíale desde ahí («ya lo tienes abierto en tu Bytgon Browser; fíjate en…»).
   El usuario puede tomar el volante en cualquier momento (interruptor
   «Seguir» del panel 🐲).
2. Encadena: `open` la búsqueda → lee los resultados que te devuelve →
   `open` el mejor resultado → resume. Todo lo ve él en vivo.
3. El espejo en vivo (la cola) solo funciona en la **central (VPS)**: escribe
   en `.bytgon-sync/browser-queue.json`, que el navegador abierto sondea cada
   2,5 s. En serverless `op:"open"` te devuelve igual el contenido y sugieres
   abrir `/browser-lab.html`.
4. Comparte la URL `/browser-lab.html` si el usuario aún no lo tiene abierto,
   para que pueda verte navegar.

## Seguridad (recuérdalo)

- Sandbox de origen opaco: las webs no acceden a la sesión/datos del usuario.
- Anti-SSRF: nunca navega a IPs privadas/localhost/metadata.
- Tickets HMAC con caducidad para los sub-recursos (el iframe no firma bearer).
- Jamás metas secretos/contraseñas en una URL de navegación.

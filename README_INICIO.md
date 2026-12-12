# Bytgon · Inicio

El Inicio (`/home.html`) es la portada de tu Bytgon: un buscador limpio, tu escritorio de accesos y tus conversaciones recientes.
Desde la v216 es adonde lleva `/admin.html` cuando se entra sin más; con la casilla **«Entrar siempre directo al chat»** se entra al
chat como siempre y el Inicio queda en el logo de la cabecera del chat y en «Todo Bytgon».

## Qué hace

| En pantalla | Qué hace |
|---|---|
| Barra + **Buscar** (Intro) | Resultados de la web en la propia página y, encima, lo que coincide en tu Bytgon. |
| Barra + **Iniciar conversación** (Ctrl + Intro) | Abre el chat con una conversación nueva y envía lo escrito. |
| Sugerencias | Al escribir: buscar en la web, labs y conversaciones que coinciden, preguntar a Bytgon. Al tocar la barra vacía: lo que más usas. |
| **Tu escritorio** | Accesos que se mueven. «Editar»: añadir, quitar, ordenar, carpetas (suelta una ficha sobre otra), enlaces propios, restablecer. |
| **Conversaciones recientes** | Las últimas, del índice del servidor; la primera es «Continuar». |
| **Ir a mi chat** · casilla del pie | El chat de siempre · entrar siempre directo a él. |

Arrastrar: con ratón, mover la ficha; con el dedo, mantenerla pulsada; con teclado (en «Editar»), Alt + flechas. Esc cancela.

## El buscador

Es el mismo que usa el agente (`aiWebSearch`): con una clave de **Brave**, **Serper** o **Tavily** (Keys de herramientas) usa ese
motor; sin clave, DuckDuckGo y, de reserva, Wikipedia. No gasta saldo del Router. Los resultados se recuerdan cinco minutos.

## Direcciones

| Dirección | Qué abre |
|---|---|
| `/admin.html` | El Inicio, o el chat si está marcada «directo al chat». |
| `/admin.html?chat=1` | El chat, siempre. |
| `/admin.html?nueva=1&ask=texto&enviar=1` | Chat con conversación nueva, el texto escrito y enviado. Sin `enviar`, lo deja escrito. |
| `/admin.html?abrir=<id>` | El chat y, encima, esa herramienta del registro (`redes`, `conversaciones`, `terminal`, `keys`…). |
| `/admin.html?tab=<pestaña>` | Esa pestaña del panel (`skills`, `gallery`, `repo`…). |
| `/admin` · `/home` · `/inicio` | Redirigen al panel y al Inicio. |

Con cualquier parámetro en la dirección el panel abre como siempre (nunca salta al Inicio); dentro de un marco, tampoco.

## El registro único (`assets/bytgon-apps.js`)

Una sola lista de lo que hay en Bytgon. De ella salen el escritorio y el buscador del Inicio y «Todo Bytgon» del sidebar.

```js
{ id: 'video', g: 'estudios', t: 'Video Studio', d: 'corte a fotograma, capas…', i: 'clapperboard', href: '/video-studio.html', star: 1, k: 'vídeo editor reels' }
```

- `id` (minúsculas, números y guiones) · `g` grupo · `t` nombre · `d` para qué sirve · `i` icono de `assets/bytgon-icons.svg`.
- Una forma de abrirse: `href` (página), `tab` (pestaña del panel) o `act` (acción dentro del chat).
- `k` palabras para el buscador · `star` viene en el escritorio de fábrica · `ext` servicio externo · `personal` página del dueño de
  esa instalación (solo sale si su archivo existe).

**Para añadir un lab nuevo:** una línea en ese archivo. El banco (`scripts/hm-test.mjs --solo=A`) comprueba que el id es único, que el
icono existe y que la página está en el árbol. Solo se enseña lo que existe en cada instalación.

## Dónde se guarda

`data/panel/prefs.json` (solo legible por el dueño; fuera de git, de las semillas y de las actualizaciones; **no borrar**):

```json
{ "home": { "entry": "home", "desk": [ { "id": "video" }, { "id": "f_ab12cd", "t": "Mis estudios", "items": [ { "id": "musica" } ] }, { "id": "l_x1y2z3", "t": "Mi web", "href": "https://…" } ], "intro": true }, "usage": { "video": { "n": 12, "last": 1795130000000 } } }
```

`desk: null` = escritorio de fábrica. Además, este navegador guarda la marca `by_home` (cookie): es lo que lee la cabecera del panel
antes de pintar para decidir «Inicio o chat»; el panel y el Inicio la ponen al día con lo guardado en el servidor.

## API (`/api/panel`, sesión del dueño)

| Petición | Respuesta |
|---|---|
| `GET ?action=boot` | `{ build, user, exist, prefs, usage, recents, active, search }` — todo lo que pinta el Inicio. |
| `GET ?action=search&q=…&n=8` | `{ ok, provider, results: [{ title, url, snippet, host }], note? }` |
| `POST { action: 'prefs', home: { entry?, desk?, intro? } }` | `{ ok, prefs }` |
| `POST { action: 'used', id }` | `{ ok }` |

## Piezas

`home.html` · `assets/home/home.js` (página) · `assets/home/desk.js` (rejilla que se mueve, con carpetas: reutilizable) ·
`assets/home/home.css` · `assets/bytgon-apps.js` (registro) · `api/panel.js` · `lib/pn-store.js` · `assets/bytgon-mark.svg` (logo).
En el panel, los cambios van por `scripts/hm-patch-panel.py` (último de la cadena de `admin.html`).

## Pruebas

```bash
bash scripts/pv-aislado.sh node scripts/hm-test.mjs            # A registro y preferencias · B API y rutas · C Chrome
bash scripts/pv-aislado.sh node scripts/hm-test.mjs --solo=C --shots=/ruta/capturas
```

## El sidebar del chat (v234 · «Panel 2»)

El panel lateral del chat sigue el mismo criterio que el Inicio: primero lo de todos los días.

```
[marca → Inicio]                          [plegar]
[＋ Nueva conversación]                    [Buscar]
Conversaciones        (abierta)
Accesos               (los de tu escritorio del Inicio, en rejilla)   ·   Todo Bytgon
CONFIGURACIÓN ▸       (todo lo demás, en un grupo plegable)
[avatar pequeño + nombre]   [día/noche]    ← pegado al pie
```

- Los **accesos** son los de tu escritorio del Inicio (carpetas aplanadas; siete y «Todo»). Para cambiarlos, el lápiz.
- **Configuración** nace plegada. Abrir un apartado de dentro la despliega.
- El **avatar** se despliega al tocarlo (imagen o nombre) y vuelve a pequeño con su flecha.
- Arrastrar una cabecera reordena dentro de su grupo; doble clic la saca como ventana (como antes).
- Todo se recuerda en el navegador y en tu Bytgon (`data/panel/prefs.json` → `side`), con un perfil para el ordenador
  (`wide`) y otro para el cajón del teléfono y la tableta (`narrow`).

Piezas: `assets/bytgon-sidebar.js`, `assets/panel/side.css`, `lib/pn-store.js`, `api/panel.js`; banco `scripts/sb-test.mjs`.
Un apartado nuevo del sidebar se añade como siempre (un `.cs-section` con su `id` dentro de `.cs-body`): cae solo en
«Configuración». Para que sea de navegación, su id va en `NAV` (y en `DEFAULT_ORDER`) de `assets/bytgon-sidebar.js`.

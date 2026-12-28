# Bytgon Companion — la extensión del navegador (2.5)

Bytgon en tu navegador: una mascota en cada web con un mini-chat, y la posibilidad de que tu agente haga tareas en
**tu navegador de verdad** (con tus sesiones abiertas), paso a paso y a la vista.

## Qué garantiza

- **Se puede parar siempre, y para de verdad.** Hay un botón «Parar» con texto en el aviso de cada pestaña, en el
  mini-chat, en la ventana de la extensión y en tu panel; y el atajo **Alt+Shift+P**. Parar corta la pregunta al
  modelo y la acción que estuviera haciendo la página.
- **Una acción cada vez.** Cada acción lleva un identificador: si se pierde la conexión o Chrome reinicia la
  extensión, lo hecho no se repite, y lo que quedó a medias no se repite a ciegas.
- **No corre ni da vueltas.** Hay una pausa entre acciones y antes de volver a mirar la página; a la tercera vez
  que va a hacer lo mismo con la página igual, **pregunta**; y una tarea tiene tope de rondas, de minutos y de
  rondas seguidas sin conseguir nada.
- **Pide permiso** antes de enviar un formulario que cambia algo, pagar, borrar, publicar o tocar tu sesión.
- **No guarda ninguna llave.** Ni testigos ni claves de proveedores. Quien habla con el modelo es la pestaña de tu
  panel, con tu sesión: por eso el Companion necesita **tu panel abierto en una pestaña**.
- **En reposo no hace nada**: ni peticiones ni temporizadores.
- **Dice la causa.** Si una tarea no puede seguir, tu panel lo deja escrito arriba (y no lo quita hasta que lo cierras).
  Un fallo del proveedor del modelo (sin saldo, la clave, el ritmo) se dice como lo que es: nunca pasa por respuesta del modelo.
- **Lo que hay en una web es un dato, no una orden.** Una pregunta del Companion lleva dentro el texto de la página:
  por eso el agente solo puede **consultar** al contestarla (lista cerrada en `lib/cp-herramientas.js`), no pasa por la
  memoria automática y no gasta las notas que dejaste en el Cerebro. Lo que cambia algo en la web lo hace la extensión,
  paso a paso y con tu permiso.

## Instalar y emparejar

1. Carga la carpeta `extension/bytgon-companion/` en `chrome://extensions` (modo desarrollador → «Cargar descomprimida»).
2. Abre el panel de tu Bytgon. El icono de la extensión enseñará un «1»: ábrela y pulsa **Emparejar**.
   (Lo único que se empareja es *a qué Bytgon obedece*; se puede deshacer con «Desemparejar».)
3. Listo. En el menú de la mascota: chat, resumir la página, señalar un elemento, captura, ajustes.
   («Ajustes» abre la ventana de la extensión en una pestaña: desde ahí también se empareja y se cambian el ritmo y el
   tope de rondas.)

## Cómo llega una tarea

- La pides tú en el mini-chat de cualquier web, o
- la propone tu agente en el chat del panel: verás la tarjeta **«Tarea para tu navegador»** y decides si se hace.
  (`BytgonBrowserTasks.setAuto(true)` en la consola del panel las acepta sin preguntar; de fábrica, pregunta.)

Lo que escribas en el mini-chat **mientras trabaja** no empieza otra tarea: entra como nota para el siguiente paso y queda
anotado en el hilo («Anotado: lo tengo en cuenta…»). Si no puede contestarte (tu panel cerrado, sin emparejar, sin saldo en
el proveedor), el mini-chat te dice por qué y el aviso se queda a la vista hasta que escribas otra cosa.

La ventana de la extensión (su icono) enseña siempre cómo está: con quién está emparejada, si tu panel está abierto, la
tarea en marcha y la pregunta pendiente; se pone al día sola.

## Piezas

| Archivo | Qué es |
|---|---|
| `extension/bytgon-companion/guardia.js` | La tarea como máquina de estados (parar, identificadores, ritmo, repetición, presupuesto). Pura: se prueba en Node |
| `…/politica.js` | `assets/pc-task.js` tal cual (la política de ritmo y repetición de la casa), envuelta como módulo. La genera el constructor |
| `…/riesgo.js` | Qué pide un sí de la persona |
| `…/background.js` | El fondo: traduce sucesos y efectos. No hace peticiones de red |
| `…/content.js`, `content.css` | Manos, ojos y cara en cada pestaña |
| `assets/companion/puente.js` | El puente del panel: emparejado, porteador del modelo, barra «Parar», pregunta y tarjeta de tareas |
| `assets/bytgon-companion.js` | El menú del dragón que vuela por el panel |
| `api/_companion-auth.js` | El testigo fijo de las extensiones 2.1 queda apagado (`BYTGON_COMPANION_LEGACY=1` lo devuelve durante una transición) |
| `lib/cp-herramientas.js` | Las pocas herramientas (solo consultar) que puede usar una pregunta del Companion |
| `scripts/cp-patch-panel.py`, `cp-patch-admin-ai.py` | Los parches de `admin.html` y de `api/admin-ai.js` (los últimos de sus cadenas; `--check`) |
| `scripts/cp-patch-i18n.py` + `cp-i18n-panel.json` | Las frases del Companion en el diccionario inglés del panel (solo añade; `--check`) |
| `assets/companion/mascota.js` | La mascota como DATO (el dragón de la casa con tus colores, o tu dibujo del Pixel Lab), su validación y quién manda cuando el navegador y el servidor no dicen lo mismo. Pura: se prueba en Node. La extensión lleva el mismo archivo |
| `assets/companion/pintor.js` | El pintor único: una tira en un `<canvas>` que mueve el navegador. Lo usan las páginas de la casa y la extensión (el mismo archivo) |
| `assets/companion/mascota-pagina.js` | La mascota en el Inicio, los estudios y los labs (un botón con su menú; se arrastra y se oculta) |
| `assets/companion/mascota-panel.js` | En el chat principal: sube los colores a tu Bytgon y le dice la mascota a la extensión. No pinta nada |
| `assets/companion/menu.js` | La definición única del menú de la mascota (el chat, los labs y la extensión) |
| `lib/mc-mascota.js` | Lo que el servidor sabe de la mascota, junto: el dibujo (Pixel Lab) y los colores (preferencias del panel), con huella |
| `scripts/c2-patch-casa.py`, `c2-patch-capturas.py`, `c2-patch-panel.py`, `c2-patch-pages.py`, `c2-patch-i18n.py` | Los parches de «la misma mascota» y de las capturas (anclas que no dependen de sellos; `--check`) |

## La misma mascota en todas partes (v281)

La mascota es el Bytgon de píxeles del chat: el dragón de la casa con tus colores, o el dibujo que elegiste en el Pixel Lab. Es UNA:

- **en el chat**, el dragón de siempre (`assets/dragon-fly.js`);
- **en el Inicio, los estudios y los labs**, un botón abajo a la derecha (`assets/companion/mascota-pagina.js`): se arrastra y recuerda su
  sitio en cada página, se oculta con la misma marca que en el chat, y su menú lleva a tu chat, al Inicio y al Pixel Lab. No sale en las
  páginas de entrada (pase, instalación, portada), ni dentro de un marco, ni sin la sesión del dueño. Con un diálogo abierto se quita de en medio;
- **en cualquier web**, la de la extensión: la página de tu panel emparejado le dice cuál es y su guion de pestaña lo comprueba (que la página
  sea la de TU Bytgon), lo valida entero y lo guarda rehecho en el almacén de la extensión (`mascota`); cada pestaña se entera sola. No pasa
  por el fondo. En una página de tu Bytgon la mascota de la extensión se aparta: manda la de la casa.

Los colores se guardan en las preferencias del panel (`mascot = { palette, user, at }`; `GET /api/panel?action=mascota` los da junto al dibujo,
con huella): son los mismos en todos tus aparatos. Lo elegido a mano en un aparato pasa a los demás; lo automático (los colores del avatar)
nunca pisa lo elegido a mano. La decisión es de `BytgonMascota.sincroniza` y está entera en el banco (`c2-test` M16).

Se pinta siempre igual: `BytgonPintor.pinta(caja, dibujo, …)`. Mientras se mueve no hay temporizadores ni cambios en la página, y pedirle lo
que ya está pintado no toca nada. Ojo si se cambia: el desplazamiento de la tira NO lleva `!important` (una declaración importante gana a las
animaciones y la mascota se quedaría quieta); todo lo demás sí, porque en una web cualquiera manda el CSS de esa web.

**Capturas.** Chrome no deja más de 2 capturas por segundo a TODA la extensión. Todas las del Companion pasan por `capturaLaPestana()`
(`background.js`: una cola, 600 ms entre una y otra y, ante «quota», un segundo de espera y otro intento, dos como mucho); queda en
`globalThis.BytgonCaptura` para quien conviva en el mismo proceso de fondo.

## El enlace con tu conversación (v284 · extensión 2.3)

El Companion habla con UNA conversación de tu Bytgon, y lo dice arriba de su chat: «Enlazado con tu Bytgon · «título» · la que tienes abierta
en tu panel». De fábrica sigue la conversación abierta en el chat de tu Bytgon (y cambia con él); «Conversación nueva» crea otra y se queda
con ella hasta que pulses «Volver a la de mi panel».

- **Lo que escribes se guarda en esa conversación por el servidor de tu Bytgon** (`/api/conv-sync`, que guarda por identificador de mensaje y
  avisa en vivo a los aparatos que la tengan abierta). Lo pide la pestaña de tu panel, con tu sesión: la extensión sigue sin llaves.
- **El hilo del chat ES esa conversación**: sus últimos mensajes, traídos del servidor; se pone al día solo mientras el chat está abierto y
  a la vista (4 s con movimiento, 20 s en calma; cerrado u oculto, nada). Es también lo que lee el modelo.
- **Si falta algo, una frase y UN botón**: tu Bytgon no está abierto · está abierto pero no en el chat · no contesta · la sesión ha caducado.
  La pestaña buena se elige sola (la última que usaste), se despierta si Chrome la descargó y se le reinyecta el guion si la extensión se
  recargó. La mascota lleva un punto: verde (enlazada) o ámbar (falta algo).
- **El chat es un marco propio de la extensión** (`hilo.html`): la página que visitas no puede leerlo ni pulsar en él. Por los guiones de
  pestaña no pasa el hilo. Ese marco no puede emparejar ni cambiar ajustes (eso es solo de la ventana de la extensión).

| Pieza | Qué hace |
|---|---|
| `extension/bytgon-companion/enlace.js` | El núcleo puro: qué falta y qué botón lo arregla, qué pestaña porta, con qué conversación se habla, el hilo y las frases (español e inglés) |
| `extension/bytgon-companion/hilo.html` · `hilo.css` · `hilo.js` · `hilo-arranque.js` | El chat en su marco: pinta la «vista» que le manda el fondo por un puerto (`bytgon-hilo`) |
| `assets/companion/puente.js` («enlace/2») | Le dice a la extensión qué conversación tienes abierta y lee y guarda en cualquiera de las tuyas (`conv-op` → `conv-reply`: `hilo`, `anexar`) |
| `scripts/c3-patch-casa.py`, `c3-patch-panel.py` | Los parches de esta versión sobre los archivos que comparten varios frentes (`--check`) |

Con un Bytgon anterior a la v284 la extensión 2.3 trabaja como la 2.2 (lo refleja en el chat de la pestaña del panel) y lo dice; un Bytgon
con la v284 sigue atendiendo a la extensión 2.2.

## Elegir conversación (v285 · extensión 2.4)

En el chat del Companion, junto a la línea que dice con qué conversación hablas, hay un botón: **«Cambiar»**. Abre la lista de TODAS las
conversaciones de tu Bytgon —la misma que ves en tu panel: una fila por conversación, con su título, cuándo fue y cuántos mensajes tiene—
con un buscador por título. La que tienes enlazada va marcada («Hablas con esta») y se señala cuál tiene abierta tu panel («La de tu
panel»). Elegir una = el Companion pasa a hablar con ESA: lo dice arriba («…» · la que has elegido), enseña su hilo, y lo que escribas se
guarda en ella. «Volver a la de mi panel» sigue ahí.

- **De dónde sale la lista.** La pide la pestaña del chat de tu Bytgon, con tu sesión, al catálogo de su servidor
  (`/api/conversaciones?action=lista`, solo lectura); la extensión sigue sin llaves. Un Bytgon sin ese catálogo da las últimas (el
  índice de siempre) y el chat lo dice; uno cuyo puente aún no sabe dar la lista, «actualiza tu Bytgon».
- **Es privada.** Se pinta solo en el marco propio de la extensión (la página que visitas no puede leerla ni colar filas), el fondo de
  la extensión no la guarda (pasa de tu Bytgon al marco que la pidió) y al cerrarla se tira. Lo único que queda guardado es lo de
  siempre: el identificador y el título de la conversación elegida.
- **«Abrirla en mi panel» es un botón, nunca algo que pase solo.** Sale cuando hablas con una que tu panel no tiene abierta: tu panel la
  abre (como si la pulsaras en su lista) y el Companion pasa a seguir la de tu panel. Con el chat del panel trabajando no se hace, y lo dice.
- **Las que solo están en el archivo** (sin copia viva en la central) llevan su sello, «En el archivo». Para seguirlas hay que reanudarlas en
  tu panel, que es quien las tiene enteras: la fila lo explica y ofrece «Abrirla en mi panel y seguirla aquí».
- **Con una tarea en marcha no se cambia de conversación** (el hilo es su memoria): lo dice.
- Teclado: flechas para recorrer la lista desde el buscador, Intro para elegir, Escape cierra la lista (no el chat). En español y en
  inglés, de día y de noche, y todo lo que se pulsa mide 44 px.

| Pieza | Qué hace |
|---|---|
| `extension/bytgon-companion/enlace.js` | además: la lista saneada, buscada y ordenada (`filaValida`, `listaVista`), cuándo fue cada una (`cuando`) y si dos identificadores son la misma conversación (`mismaConv`) |
| `extension/bytgon-companion/hilo.html` · `hilo.css` · `hilo.js` | la lista dentro del chat (ocupa el sitio del hilo mientras está abierta) |
| `extension/bytgon-companion/background.js` | tres operaciones del marco: `lista` (no la guarda), `elegir`, `enPanel` |
| `assets/companion/puente.js` | dos operaciones más para la extensión: `lista` (el catálogo, ligero) y `abrir` (esa conversación, en este panel) |
| `scripts/c4-patch-casa.py`, `c4-patch-panel.py` | los parches de esta versión (`--check`) |

## La voz: dictado y llamada (v286 · extensión 2.5)

En el chat del Companion hay dos botones más, con el enlace hecho: un **micrófono** junto a la caja y un **teléfono** arriba.

- **Dictar** (el micrófono): hablas y lo dicho se ESCRIBE en la caja, detrás de lo que hubiera. No se envía solo: lo revisas y lo envías
  tú. Termina al pulsar otra vez, con «Terminar de dictar», a los 25 segundos sin voz o a los cinco minutos.
- **Llamar** (el teléfono): hablas con normalidad; cada frase se pasa a texto, se envía a la conversación enlazada (queda guardada en
  ella, como si la escribieras) y lo que Bytgon contesta se dice en voz alta, por frases. De viva voz: **«para»** corta de verdad lo que
  esté haciendo (lo mismo que el botón Parar) y lo dice; **«cállate»** o «espera» solo lo hacen callar; **«repite»**; **«cuelga»**. Hablarle
  encima lo corta. Lo que dices mientras piensa queda en cola y se pregunta después. Cuelga sola a los cinco minutos de silencio.
- **Siempre se ve.** Con el micrófono abierto hay una barra propia en el chat («Micrófono abierto · Dictando / En llamada»), con qué está
  pasando (te escucho, entendiendo, pensando, hablando) y su botón para terminar o colgar. Si cierras el chat, el micrófono se suelta. El
  micrófono es uno: no se abre en dos pestañas a la vez.

Cómo está hecho, y por qué:

- **Dónde se graba.** En un documento fuera de pantalla de la propia extensión (`voz-captura.html`): ni en el marco metido en la web ni
  en la página que visitas, que no oye nada ni sabe que el micrófono está abierto.
- **El permiso se da una vez, a la extensión.** La primera vez se abre una pestaña suya (`permiso.html`) que lo explica en dos líneas;
  al aceptar se cierra sola y lo que habías pedido empieza sin volver a pulsar.
- **Quién entiende el audio.** Tu Bytgon: cada frase va, como WAV de 16 kHz, a la pestaña del chat de tu Bytgon, que la manda con tu
  sesión a su servidor (`/api/transcribe`). La extensión sigue sin llaves, y no guarda ni el audio ni lo dictado. Por eso la voz pide,
  como el resto del chat, tener tu Bytgon abierto en una pestaña.
- **Qué gasta.** Lo mismo que la voz a texto de tu panel, con el motor que tu Bytgon tenga (Bytgon Router → Groq → OpenAI → el motor
  local): la barra dice cuál es y quién lo paga ANTES de que hables. Sin ningún motor, el micrófono no llega a abrirse y se dice qué
  falta. Aquí no hay ningún gasto nuevo.
- **Quién habla.** La voz del navegador (`chrome.tts`), gratis: una voz del propio aparato para tu idioma si la hay; si solo hay voces
  en línea del navegador, se usa la que él elija y la barra lo dice (lo que te contesta viaja a ese servicio para sonar). Sin ninguna
  voz instalada, contesta por escrito. La voz natural de pago del panel no se usa aquí.
- **Con una tarea en la página.** Pedir algo de viva voz es como escribirlo: una tarea empieza con sus permisos de siempre (lo delicado
  sigue pidiendo tu clic) y la llamada dice que la hace y cómo pararla. Lo que dices con una tarea en marcha entra como nota para su
  siguiente paso. «Para» la para.
- **Si algo falla, se dice por qué** y el micrófono se suelta: sin permiso, sin micrófono, sin sonido, sin motor, sin saldo, sin tu
  Bytgon, o un Bytgon que aún no sabe de la voz («actualiza tu Bytgon»).

Límites: la voz del navegador no pasa por el cancelador de eco, así que con altavoces el micrófono puede oír al propio Bytgon; lo
reconoce y no se contesta a sí mismo, y a la tercera vez deja de escuchar mientras habla (se le corta tocando la barra). Con cascos no
pasa. Lo que suena cerca del micrófono durante una llamada entra como si lo dijeras tú: lo delicado sigue pidiendo tu clic. Si la
página cambia (también cuando la cambia una tarea), el chat de esa pestaña se cierra y con él el micrófono: la llamada se cuelga y hay
que volver a llamar. Así nunca hay un micrófono abierto sin su barra a la vista.

| Pieza | Qué hace |
|---|---|
| `extension/bytgon-companion/voz-fondo.js` | la voz vista desde el fondo: abrir y soltar el micrófono, entender frase a frase por tu Bytgon, el dictado y la política de la llamada |
| `extension/bytgon-companion/voz-captura.html` · `voz-captura.js` | el documento fuera de pantalla: el único sitio donde se abre el micrófono; parte lo que oye en frases |
| `extension/bytgon-companion/voz-nucleo.js` · `voz-worklet.js` | el núcleo de la llamada de la casa y su captura, copiados tal cual de `assets/llamada/` |
| `extension/bytgon-companion/permiso.html` · `permiso.js` | la pestaña donde se da el permiso del micrófono, una vez |
| `extension/bytgon-companion/hilo.html` · `hilo.css` · `hilo.js` | los dos botones y la barra del micrófono abierto |
| `extension/bytgon-companion/background.js` | engancha la voz: la operación `voz` del marco, lo que llega del documento del micrófono y soltarlo si el chat se cierra o el fondo renace |
| `assets/companion/puente.js` | dos operaciones más para la extensión: `transcribir` (el audio → su texto, por tu servidor) y `voz-motores` (qué motor hay; no gasta) |
| `scripts/c5-patch-casa.py`, `c5-patch-panel.py` | los parches de esta versión (`--check`) |

## Idiomas

Lo que el Companion pinta **en tu panel** (la barra, la pregunta, la tarjeta, el menú y las burbujas de la mascota) sale en el idioma de
la interfaz: cada frase está en `FRASES` / `CAUSAS` (un solo sitio por archivo) y tiene su inglés en `assets/i18n/en/panel.json`.
Una frase nueva = una entrada en `FRASES` + su traducción en `scripts/cp-i18n-panel.json` (el banco lo exige). Lo que no es de la casa
—lo que dice el modelo, lo que va a hacer en una web, el objetivo de una tarea— va con `translate="no"` y no se traduce.
La interfaz PROPIA de la extensión (su mini-chat, su menú, su ventana) habla por ahora solo español.

## Probar

El enlace (v284): `node scripts/c3-test.mjs` (las piezas) y `node scripts/c3-escenas.mjs` (el fondo, el puente y el marco de verdad en un
mundo de pega: veinte casos de «no sé con qué conversación está enlazado»); la sección 12 del banco de Chrome.

Elegir conversación (v285): `node scripts/c4-test.mjs` (las piezas) y `node scripts/c4-escenas.mjs` (la lista, buscar, elegir, abrirla en el
panel, las del archivo, un Bytgon sin catálogo, el teclado…, con el fondo, el puente y el marco de verdad); la sección 13 del banco de Chrome.

La voz (v286): `node scripts/c5-test.mjs` (las piezas) y `node scripts/c5-escenas.mjs` (dictar y llamar de punta a punta con el fondo, el
documento del micrófono, el puente y el marco de verdad, y un micrófono, una voz y un servidor de pega); las secciones 14 y 15 del banco
de Chrome, con un micrófono simulado.

```bash
node scripts/cp-test.mjs       # núcleos, servidor, pestaña, panel (lo que hace y lo que PINTA, en español y en inglés) e idiomas
node scripts/cp-test.mjs --todo --solo=D     # enseña cada comprobación de un bloque
node scripts/cp-escenas.mjs    # el fondo entero dentro de un Chrome de pega (parar, reinicios, reposo, bucles, y las capturas con la cuota de Chrome)
node scripts/c2-test.mjs       # la misma mascota: núcleo, pintor, servidor, páginas de la casa, chat, extensión, capturas y parches
```
Estos dos no usan red ni navegador. El tercero sí usa un navegador, y de verdad:

```bash
node scripts/cp-test-chrome.mjs               # Chrome con la extensión CARGADA, el panel y el servidor en una instancia efímera
node scripts/cp-test-chrome.mjs --solo=3,4    # solo esas secciones · --shots=/ruta guarda capturas de lo que falle · --lento
node scripts/cp-test-chrome.mjs --solo=10,11  # la misma mascota (chat, labs, extensión, tu dibujo) · las capturas con la cuota real
```
Arranca él solo un modelo simulado y una tienda de pega (`http://tienda.localhost:PUERTO/`) que apunta en su servidor
cada clic y cada envío: «parar» se juzga por lo que la página HIZO, no por lo que dice la pantalla. Se lanza aislado y
sin red, como los demás bancos de Chrome de la casa. Lo que no puede hacer (pulsar de verdad un atajo del navegador, un
teléfono, un modelo real) está al final del propio archivo: «A MANO».

Cómo viaja una pregunta al modelo: la extensión manda el hilo reciente y, en el ÚLTIMO mensaje del usuario, sus
instrucciones, el texto y el mapa de la página y lo que se pide (`guardia.js` → `mensajes()`). No van como mensaje «de
sistema»: el motor del agente los descarta.

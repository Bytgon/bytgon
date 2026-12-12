# Puente Local de Bytgon — control de tu ordenador

Da a Bytgon **manos reales sobre tu ordenador**: abrir aplicaciones, ejecutar comandos, ver y cerrar programas, trabajar con
archivos de todo el disco, hacer capturas de pantalla y **mover el ratón y escribir en cualquier aplicación**. (El servidor donde
vive Bytgon ya lo manejaba; esto es tu PC de verdad.)

Desde la v224 hay tres cosas que conviene saber antes de nada:

- **«Parar» para de verdad.** Mientras el agente maneja tu ordenador hay una barra arriba con un botón **Parar**: corta la acción
  que esté en marcha (también un comando a medias), suelta el ratón y las teclas, no ejecuta lo que quedaba y no lanza otra ronda.
- **Si el agente se repite, te pregunta.** A la tercera vez que va a hacer lo mismo con la pantalla prácticamente igual, el panel
  se para y pregunta «¿le dejo seguir?». Sin respuesta en dos minutos, se queda parado.
- **Hay que tener el Puente al día.** El panel dice la versión del Puente que tienes abierto y, si es antiguo, te da la descarga.
  Un Puente anterior a la 224 funciona, pero no sabe pararse a mitad de una acción.

## Arrancar (una vez por sesión de trabajo)

1. Instala **Node.js** si no lo tienes: https://nodejs.org (solo la primera vez).
2. Descarga el Puente desde tu propio Bytgon: botón **Control del PC** del chat → los tres enlaces
   (`bytgon-bridge.cjs`, `.bat` para Windows, `.command` para Mac). Guárdalos en la misma carpeta.
3. Arráncalo:
   - **Windows:** doble clic en `bytgon-bridge.bat`
   - **macOS / Linux:** doble clic en `bytgon-bridge.command` (o en una terminal: `node bytgon-bridge.cjs`)
4. En la ventana verás un **PIN** y un **código**. Deja esa ventana abierta.
5. En Bytgon, botón **Control del PC** → **Conectar**. Escribe el **PIN** (cómodo, vale 10 minutos) o pega el **código** completo
   (vale siempre).

Ahora pídele cosas al agente: «abre la calculadora», «haz una captura y dime qué ventanas tengo abiertas», «crea una carpeta
Proyectos en mi escritorio», «escribe esto en el bloc de notas»…

**Para actualizar el Puente:** descarga otra vez los archivos, cierra la ventana del Puente y ábrela de nuevo. El código de
emparejar se conserva (vive en tu carpeta personal, `.bytgon-bridge/`), así que no hay que volver a conectar.

## Mientras el agente trabaja

- **La barra de arriba** dice que Bytgon está manejando tu ordenador, en qué ronda va («ronda 3 de 15») y qué hace («mirando la
  pantalla», «pulsando», «ejecutando un comando»). El botón **Parar** está siempre ahí, también en el teléfono.
- **Puedes seguir escribiendo.** Lo que tengas a medias en el cuadro de texto, y tus adjuntos, no se tocan ni se envían cuando el
  agente continúa por su cuenta.
- **Rondas.** Cada orden tuya da al agente hasta 15 rondas de acciones (40 con «autonomía total»). Al agotarlas se para y lo dice.
- **Ritmo.** Entre dos acciones hay una pausa corta, y antes de volver a mirar la pantalla espera a que se asiente lo que acaba de
  hacer. Si tu equipo va lento: en la consola del navegador, `BytgonPCTask.setPace('lento')` (y `'normal'` para volver).
- **Dónde pulsa.** El agente ve la captura reducida y da las posiciones sobre esa imagen; el panel las convierte al píxel real de
  tu pantalla (también con la pantalla escalada al 125–150 % en Windows y con un monitor a la izquierda del principal).

## Seguridad

- El Puente **solo escucha en tu propia máquina** (`127.0.0.1`): nadie de la red puede entrar.
- Cada acción exige tu **código secreto**. Sin él, el Puente solo dice que existe: ni el nombre del equipo ni el sistema.
- Lo que el agente escribe, pega o busca por título viaja como **dato**, nunca como parte de una orden: un texto leído de una web
  no puede convertirse en un comando.
- Hay **comandos catastróficos siempre bloqueados** (formatear, borrar la raíz del sistema, apagar…), tengas el modo que tengas.
- Por defecto Bytgon **te pide confirmación** antes de comandos destructivos y antes de abrir una aplicación por primera vez.
  Puedes activar **autonomía total** en el panel si prefieres que no pregunte.
- El botón **PARAR** del panel del Control del PC, además de cortar, **desactiva** el control hasta que lo reactives. La barra
  «Parar» solo corta la tarea en curso.
- **Cerrar la ventana del Puente** = Bytgon deja de poder tocar tu ordenador. `Ctrl + C` en esa ventana hace lo mismo.

### La extensión del navegador (Bytgon Companion)

- Solo acepta tareas de **tu propio Bytgon**: el servidor con el que está emparejada. Otra web no puede mandarle nada.
- Emparejarla por primera vez, o con otro servidor, lo **confirmas tú** en la ventana de la extensión: aparece un «1» en su icono y la página te lo
  recuerda con un aviso.
- Las tareas de navegador piden confirmación antes de empezar, salvo que digas lo contrario en sus ajustes.

## Manejarlo desde el móvil (estación remota)

Con el Puente abierto en casa, abre en ese navegador **Control remoto del PC** (el botón de la antena, junto al chat) y actívalo
como **estación de control**. Desde el móvil, con ese mismo botón, lo que le mandes llega al navegador de casa, que lo ejecuta y
te devuelve la respuesta **cuando el ordenador ha terminado de verdad**.

- **También puedes pararlo desde el móvil**: botón **Parar** en la barra de arriba (modo «chat como mando») y en el panel del
  control remoto. Corta lo que el ordenador de casa esté haciendo —también un comando a medias— y anula las órdenes que aún no
  habían empezado; el móvil recibe «Parado desde el móvil».
- Si la sesión de ese navegador caduca, la estación se pone **en pausa**, lo dice y comprueba una vez por minuto; al volver la
  sesión, sigue sola.
- Tras reiniciar tu Bytgon no hay que hacer nada: la estación nota que el buzón es nuevo y no pierde órdenes.

## Qué puede hacer (según tu sistema)

| Capacidad | Windows | macOS | Linux |
|---|---|---|---|
| Comandos, aplicaciones, procesos, archivos, portapapeles | sí, nativo | sí, nativo | sí, nativo |
| Captura de pantalla | sí, nativo | sí, nativo | `scrot` o ImageMagick |
| Ratón y teclado | sí, nativo (PowerShell) | teclado sí · ratón con `cliclick` | `xdotool` |
| Parar una acción a medias | sí | sí | sí |

Opcional, para ratón y teclado de precisión en cualquier sistema: `npm i -g @nut-tree-fork/nut-js`.

## Problemas frecuentes

- **«No veo el Puente»:** ¿está abierta su ventana? ¿pusiste bien el PIN?
- **El navegador bloquea el acceso local:** en Chrome o Edge, permite el acceso a «red local / dispositivos locales» para la
  dirección de tu Bytgon si te lo pregunta. (El panel no llama a tu máquina hasta que emparejas por primera vez.)
- **«Tu Puente es antiguo»:** descarga los archivos desde ese mismo aviso, cierra la ventana del Puente y ábrela otra vez.
- **Pulsa donde no es:** actualiza el Puente (el nuevo dice el tamaño real de la pantalla). Si tienes instalado `nut-js` y la
  pantalla escalada, prueba a desinstalarlo: sin él todo va por el sistema y en píxeles reales.
- **Puerto ocupado:** cierra otro Puente abierto, o arranca con otro puerto:
  `set BYTGON_BRIDGE_PORT=8790 && node bytgon-bridge.cjs` (Windows).

## Límites conocidos

- Los cambios de la v224 en Windows y macOS están comprobados leyendo y analizando sus órdenes, y el Puente entero corre en las
  pruebas sobre Linux; **en un Windows y un Mac de verdad quedan por confirmar** la captura con pantalla escalada y la parada de
  un arrastre a medias.
- Con monitores de escalas distintas, las posiciones en el monitor secundario pueden no cuadrar.
- El agente trabaja mirando capturas: es más lento que una persona y puede equivocarse. Por eso existen la barra, la pregunta de
  repetición y el tope de rondas.

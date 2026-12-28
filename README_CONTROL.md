# Control — el agente maneja tus aparatos

Con Control, tu agente **ve y maneja un aparato tuyo** —tu ordenador, tu navegador, tu teléfono— como lo harías tú: mira la
pantalla, pulsa, escribe. Tú se lo pides en el chat y lo ves mientras lo hace. Página: **`/pc2.html`** (en el Inicio y en «Todo
Bytgon» aparece como **Control**).

## En un minuto

1. Abre **Control → Dispositivos → Añadir**. Sale un código de ocho letras (y su dibujo QR). Vale una vez y caduca en diez minutos.
2. Escríbelo en el Puente de Bytgon (o en su app) del aparato que quieres emparejar. El aparato aparece en la lista, conectado
   (la lista se pone al día sola: también cuando un aparato se va o se cae).
3. En el chat, pídele algo al agente: «abre el bloc de notas y escribe la lista de la compra».
4. Mientras trabaja, en el chat hay una barra con **Parar**; en **Control → En directo** ves su pantalla y cada paso.

Si ya usabas el «Control del PC» con el Puente local de siempre: en *Dispositivos* aparece «El Puente de este equipo». Enciende
«Usar este equipo con Control» y una pestaña de tu Bytgon le llevará las órdenes mientras esté abierta.

## Lo que pide permiso

| Nivel | Qué es | ¿Pregunta? |
|---|---|---|
| Mirar | ver la pantalla, leer un archivo, la lista de programas | no |
| Moverse | mover el ratón, desplazarse, pulsar o escribir donde no hay señal de riesgo, abrir un programa o una web | no |
| Cambiar | enviar algo, escribir o mover archivos, cerrar programas, ejecutar un comando | sí (salvo «confío en esta tarea», 30 min como mucho) |
| Crítico | pagar o comprar, borrar, publicar, instalar | siempre |

La pregunta sale en la barra del chat y en *En directo*, con lo que va a hacer, por qué se pregunta y, si el agente lo ha dicho,
para qué lo quiere. Contestar en una pantalla la quita de la otra. Si nadie contesta en dos minutos, la tarea queda en pausa.

Cuando el aparato solo da la imagen de la pantalla, no hay certeza de qué hay bajo un clic: por eso la pregunta enseña el punto
exacto. Con un aparato que da la lista de elementos, manda el nombre del botón.

## Parar

El botón rojo **Parar** corta lo que esté haciendo el aparato, suelta teclas y botones y cierra la tarea. Está en la barra del chat,
en *En directo* y en el menú «⋮» de Control («Parar TODO»). Funciona desde cualquier pantalla donde tengas tu Bytgon abierto,
también desde el teléfono. Después de parar, el agente no vuelve a tocar el aparato en ese turno.

## De viva voz

Con la llamada del panel abierta:

- **«para»** («para ya», «Bytgon, para») lo para todo en el acto. «Escribe un correo para Ana» no para nada.
- La pregunta de permiso **se dice** en voz alta. Se contesta con «sí» o «no». Si es delicado, hay que decir **«confirmo»**.
- «espera» pausa; «sigue» reanuda; «más despacio» y «ritmo normal» cambian el ritmo.
- Lo que digas mientras trabaja («no, el otro botón») le llega entre un paso y el siguiente.

## Tus aparatos

- **El agente puede manejarlo**: si lo apagas, no puede ni mirarlo, y lo que estuviera haciendo se para.
- **También en tareas programadas**: sin nadie delante solo podrá mirar y moverse; nunca enviar, borrar, pagar ni ejecutar comandos.
- **Puede hablar con Bytgon**: para preguntar desde ese aparato sin tener el panel abierto. Ese turno solo puede consultar.
- **Quitar**: su credencial deja de valer en el acto. Para volver a usarlo hay que emparejarlo otra vez.

Cada aparato tiene su propia credencial; con ella solo puede hablar por su canal y solo como ese aparato (no ve tus archivos, tu
memoria, tus claves ni tus ajustes).

## El agente

La herramienta se llama **`device_control`**. Una llamada lleva hasta seis pasos, que se hacen de uno en uno:

- `devices` · `look` (captura y, si el aparato la da, la lista de elementos; `zoom` para acercarse a una zona) · `do` (los pasos) ·
  `status` · `finish` · `stop` · `diagnose`.
- Pasos: pulsar, escribir, teclas, desplazar, arrastrar, abrir un programa o una web, ventanas, portapapeles, archivos, comandos,
  esperar; y, por elemento: pulsar, escribir (queda comprobado), elegir, leer, poner el foco.

Si repite la misma acción con la pantalla igual, a la tercera no se hace; si insiste, te pregunta a ti. Cada tarea tiene un tope de
acciones y de tiempo («En directo» dice cuánto le queda); al llegar, queda en pausa.

La captura llega al modelo como imagen dentro del resultado de la herramienta (reducida; si la pantalla no ha cambiado, no se
repite). De una tarea larga viajan como imagen solo las últimas capturas —entre cuatro y seis—; de las anteriores queda lo que se
hizo, en texto. Con un modelo que no ve imágenes, o con un Bytgon que aún no sabe pasarlas, la herramienta lo dice y el agente
trabaja con la lista de elementos (si el aparato la da).

## Dónde vive cada cosa

- `data/pc2/devices.json` — tus aparatos emparejados (de cada credencial se guarda solo su huella).
- `data/pc2/tasks/` — el registro de cada tarea y su última captura. Lo tecleado en campos de contraseña no se guarda.

Son datos tuyos: no viajan en semillas ni en actualizaciones.

## Para quien escribe un Puente o una app

El aparato es quien llama al servidor: `POST /api/pc2-device`, JSON, con su credencial en la cabecera `x-pc2-token`.

- `pair { code, device }` canjea el código por la credencial.
- `hello { caps }` dice qué sabe hacer. `pull` pide trabajo (espera larga; llega una acción cada vez). `watch` vigila si hay que
  parar mientras ejecuta. `result { id, ok, result | error }` devuelve el resultado. `event` avisa (parado, adiós).
- Con el permiso «Puede hablar con Bytgon» de ese aparato: `say` (preguntar), `reply` (leer la respuesta: espera larga), `cancel`,
  `conv` (seguir una conversación), `hear` (voz a texto) y `confirm` (contestar lo normal de SUS tareas; lo delicado, nunca).
  `mascot` (no pide permiso) da la mascota de la casa: el mismo dibujo y los mismos colores que se ven en el panel.
- Cada acción lleva un `id`: repetir el mismo `id` no repite la acción. Todas las respuestas traen `stop_seq`: si sube, hay que
  parar ya (cortar lo que corre, soltar teclas y botones, vaciar lo pendiente).
- Las coordenadas que recibe el aparato van en píxeles reales de su pantalla. Una captura se devuelve reducida (lado largo de
  1568 px como mucho) junto con el tamaño real de la pantalla.

## Apagarlo

`BYTGON_PC2_OFF=1` en el entorno apaga Control en esa instalación (la página y las dos API contestan que está apagado).

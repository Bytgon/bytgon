# Las respuestas del agente en el chat

Desde la v288 el chat del panel pinta lo que escribe el agente con `assets/panel/respuesta-core.js` (el núcleo, sin DOM) y
`assets/panel/respuesta.js` (lo que pasa al tocar). Si esos guiones no cargan, el chat pinta como antes.

## Seguro por construcción

El núcleo no interpreta HTML: todo lo que viene del texto del agente sale escapado y las únicas etiquetas y atributos del
resultado son los que escribe el propio núcleo. Un enlace solo lleva `http(s)`, `mailto`, `tel` o una dirección de la propia casa.
Las imágenes de otros sitios no se cargan solas: una página con instrucciones escondidas podría sacar datos por esa dirección.

## Los archivos que cita el agente

El agente escribe rutas (`/tmp/…/final.mp4`, `data/files/home/Informes/a.pdf`) o direcciones de la propia casa. El chat las
pregunta a `/api/chat-archivos` con la sesión del dueño:

- lo que vive en una ubicación del Files Lab («Mis archivos», «Proyecto») se abre por el propio Files Lab, con un pase firmado
  de ESE archivo (12 horas, solo leer);
- lo de fuera (la carpeta temporal, la carpeta de trabajo del agente) lo entrega `/api/chat-archivos?action=ver` con un pase
  propio de ese archivo. Nunca se entrega lo que lleva credenciales por su nombre, lo de las carpetas de llaves del sistema ni
  un texto en el que el escáner de la casa encuentra una clave;
- «Guardar en Mis archivos» copia el archivo a `Mis archivos › Chat`.

Nada de esto crea una dirección pública: sin sesión no se resuelve nada y un pase abre un solo archivo y caduca.

## Cómo escribe el agente

El texto fijo del agente (`lib/ag-context.js`, «Talking to the user») le pide: bloques con su lenguaje para todo lo que se copia
(`text` para prompts y mensajes), enlaces `[nombre](https://dirección-completa)` y, para cada archivo, su ruta entera en una línea
propia, guardando lo que el usuario debe conservar en `data/files/home/`.

## Preguntas que se contestan (v289)

Cuando la última respuesta del agente deja preguntas o decisiones, debajo sale la ficha **«Tus respuestas»**:

- cada pregunta con sus opciones para marcar con un toque — de una sola respuesta, de varias, de sí o no, o una caja para
  escribir —, con la que recomienda el agente señalada y, siempre, **«Decide tú»** y **«Otra…»**;
- **Enviar respuestas** manda UN mensaje con todo contestado y numerado (`Mis respuestas:` y una línea por pregunta, «pregunta →
  respuesta»); lo que falte va como «(aún sin decidir)» y lo que hubiera escrito en la caja del chat va detrás;
- **Guardar** las deja marcadas: irán solas delante del próximo mensaje que se envíe (por ejemplo «continúa»). Una barra encima de
  la caja de escribir lo avisa, con «Enviar ahora» y una ✕ para no adjuntarlas;
- si una opción lleva una nota entre paréntesis (lo que cuesta, lo que tarda) se ve en pequeño dentro del botón, y con un aviso en
  ámbar si habla de dinero o de algo que no se puede deshacer;
- atajos **«Aceptar lo recomendado»**, **«Decide tú en todo»** y **«Explícamelo mejor»** (el agente explica cada opción con palabras
  sencillas y vuelve a preguntar; lo ya marcado va en esa misma petición);
- con el agente trabajando no se envía nada: se quedan guardadas y lo dice.

Lo marcado se recuerda por conversación en el navegador (`localStorage`, clave `bytgon_pq_v1`): sobrevive a repintados y recargas,
y se olvida al enviarlo o cuando llega otra respuesta.

**Qué cuenta como pregunta** (`preguntas` en lo que devuelve `BytgonRespuestaCore.render`): solo se mira el final de la respuesta;
una pregunta seguida de una lista corta (una lista de tareas `- [ ]` son opciones seguro; «(recomendada)» señala una; «(puedes
marcar varias)» deja marcar más de una; un elemento `___` pide respuesta escrita), una lista cuyos elementos son preguntas, y las
preguntas sueltas del final (de sí o no, «A o B», o abiertas). Como mucho ocho. Es prudente a propósito: lo de dentro de un bloque
de código o de una cita, una pregunta que el agente se contesta en la misma frase, una entre comillas, un título en forma de
pregunta o un plan con casillas no cuentan; ante la duda no hay ficha y el chat queda como en la v288.

**El agente** recibe una sola línea en su texto fijo (`lib/ag-context.js`): sus preguntas van al final, cada una en negrita y con sus
opciones como lista de tareas (la suya primero; avisando de coste o de lo que no se deshace). El mensaje `Mis respuestas:` se entiende solo.

Lo que escribe el modelo en preguntas y opciones se pinta como texto, nunca como HTML. La ficha no envía nada sola: envía la
persona, con su botón o con su próximo mensaje.

## Para quien toque esto

- La ficha es `assets/panel/preguntas.js` (`window.BytgonPreguntas`) con su hoja `assets/panel/preguntas.css`; la monta
  `BytgonRespuesta.despues(chat)` bajo la última respuesta y, si ese guion no está, sale la fila de respuestas de un toque de antes.
- Lo guardado se adjunta en el propio botón de enviar del panel (`#aiSend`): cualquier forma de enviar pasa por ahí.

- El panel llama a `BytgonRespuesta.html(texto, i)`, `.vivo(texto)`, `.antes(chat)`, `.despues(chat)` y `.copiaMensaje(texto, botón)`.
- Los enganches del panel son líneas propias marcadas «v288» en `admin.html`.
- Una frase nueva de interfaz necesita su traducción en el diccionario inglés del panel (`assets/i18n/en/panel.json`).
- El núcleo no usa el DOM: se puede probar en Node y reutilizar en otro chat (por ejemplo, el de la extensión).

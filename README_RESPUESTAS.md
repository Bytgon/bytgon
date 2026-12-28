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

## Para quien toque esto

- El panel llama a `BytgonRespuesta.html(texto, i)`, `.vivo(texto)`, `.antes(chat)`, `.despues(chat)` y `.copiaMensaje(texto, botón)`.
- Los enganches del panel son líneas propias marcadas «v288» en `admin.html`.
- Una frase nueva de interfaz necesita su traducción en el diccionario inglés del panel (`assets/i18n/en/panel.json`).
- El núcleo no usa el DOM: se puede probar en Node y reutilizar en otro chat (por ejemplo, el de la extensión).

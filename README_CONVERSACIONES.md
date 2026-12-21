# Conversaciones de Bytgon

Cómo se guardan, se listan y se abren las conversaciones del chat. (Desde la v277, «Conversaciones 3».)

## Dónde viven

| Qué | Dónde | Para qué |
|---|---|---|
| La conversación viva | `history/conv-<id>.json` | La que sigue creciendo. Cada turno se guarda aquí, también si cierras el navegador. |
| Tramos antiguos | `history/conv-<id>.tramo-<n>.json` | Solo en conversaciones muy largas (más de 3.000 mensajes): lo más antiguo pasa aquí para que el archivo principal siga ligero. |
| Copias por día | `history/AAAA-MM-DD/conversation_<hora>_<motivo>.json` | Una foto de la conversación al empezar otra, al cambiar de chat o al pasar la medianoche. |
| Imágenes y otros binarios | `data/conv-media/<aa>/<huella>.<ext>` | Lo que una herramienta generó dentro de un turno. Se guarda una sola vez por contenido. |
| Originales apartados | `data/conv-originales/` | El archivo entero de una conversación tal como estaba antes de sacarle las imágenes. |
| El catálogo | `data/panel/conv-catalog.json` | Una ficha por archivo (se rehace sola; se puede borrar). |

Todo eso son **tus datos**: no viajan en semillas ni en actualizaciones, y nada de aquí se borra solo.

## La lista

El panel pide la lista al servidor (`/api/conversaciones?action=lista`):

- **Sin duplicados** (de fábrica): una fila por conversación. Las copias por día de una misma conversación van dentro de su fila
  («3 copias»). Una copia es «la misma conversación» cuando al menos el 90 % de sus mensajes están en la otra, o cuando el final
  de un archivo es el principio del otro (uno perdió su principio y el otro lo conserva).
- **Todas**: cada archivo guardado por separado, con lo que es (en tu central, copia diaria, copia al cambiar de conversación…).
- El título de cada fila es lo primero **con contenido** que escribiste en ella (un «hola» suelto se salta). Si dos conversaciones
  empiezan con la misma frase, cada una lleva debajo lo segundo que escribiste, para distinguirlas.
- Las conversaciones que se quedaron en el saludo van juntas y plegadas al final («N conversaciones muy cortas»).
- El buscador filtra por título mientras escribes.
- «Ocultar» quita una fila de la lista en ese navegador; no borra nada y se puede volver a mostrar.

Las conversaciones importadas de otra herramienta (carpeta `history/0000-00-00/`) solo salen en «Todas».

## Abrir

Hay un solo camino. Al pulsar una fila:

1. Si ese navegador ya la tiene, se enseña al instante y se pone al día con la central.
2. Si no, la trae la central. Los mensajes llegan ligeros: cada imagen es una dirección
   (`/api/conversaciones?action=media&h=…`) con un pase de lectura de siete días.
3. Si una copia falla, se prueba la siguiente del mismo grupo.

Una conversación que reanudaste desde una copia se abre por su versión viva (la que tiene lo último que escribiste). Si hay dos
versiones vivas de la misma conversación, se abre siempre la más completa.

«Todas» abre cada archivo tal cual quedó guardado, sin completar.

## Lo que no se pierde

- **Sin tope.** Hasta la v276 la central se quedaba con los últimos 800 mensajes de cada conversación. Ya no se recorta nada.
- **Se abre completa.** Al abrir una fila, el servidor mira si algún otro archivo de esa conversación (una copia por día, otra
  versión viva) guarda mensajes que la que se abre no tiene —la central iba por detrás del navegador, o perdió su principio por el
  tope antiguo— y se los devuelve, cada uno en su sitio y sin repetir ninguno. En una conversación viva quedan guardados (una vez:
  `meta.recuperados` y `meta.recuperado_de`), y el archivo de antes se aparta en `data/conv-originales/…antes-de-completar.json`.
  En una conversación que solo vive en copias no se escribe nada: se entrega unida.
- **Las imágenes, a salvo.** Antes iban dentro del archivo de la conversación, en base64, y hacían que pesara decenas de megas. Ahora
  cada una es un archivo. El archivo original, entero, queda en `data/conv-originales/` la primera vez que se aligera.

## Para quien mantiene una instalación

- `GET /api/conversaciones?action=estado` (con sesión): cuántas conversaciones hay, cuántas copias, cuántas siguen pesadas, cuánto
  ocupa lo guardado aparte y cuántos originales hay apartados.
- Al arrancar, unos minutos después, el servidor repasa el historial y deja ligeras las conversaciones que aún llevan imágenes dentro.
  Se apaga con `BYTGON_CONV_SWEEP_OFF=1`.
- `data/conv-originales/` se puede vaciar cuando hayas comprobado que tus conversaciones se ven bien: es una copia de seguridad.
- Con un servidor sin reiniciar tras actualizar, la lista y la apertura nuevas ya funcionan (leen del disco y no escriben nada);
  guardar ligero, completar en el archivo y quitar el tope entran con el reinicio.
- Donde el historial no vive en el disco (GitHub como almacén), el panel usa la lista de antes.

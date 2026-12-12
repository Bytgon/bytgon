# Pixel Lab de Bytgon (Pixel Lab 2 · v226)

**`/pixel-lab.html`** es un editor de pixel-art: dibujas en una rejilla, animas con fotogramas, y el dibujo que elijas es **la
mascota de píxeles que vuela por tu panel**. Está pensado primero para el teléfono —se pinta arrastrando el dedo— y tus dibujos
viven **en tu Bytgon**, no en un navegador: los tienes en cualquier aparato.

## Lo esencial

| Zona | Para qué |
|---|---|
| **Lienzo** | Pintar. Un dedo (o el ratón) dibuja; dos dedos acercan y mueven la vista; la rueda acerca hacia el cursor. |
| **Herramientas** | Lápiz, goma, relleno, cuentagotas, línea, rectángulo, elipse, seleccionar y mover, mover la vista. Y tres opciones: formas rellenas, espejo y rejilla. |
| **Colores** | La paleta del dibujo. Tocar un color lo elige; el cuadro grande lo cambia (y recolorea lo pintado con él); «+» añade uno. |
| **Fotogramas** | Añadir, duplicar, ordenar, borrar; cuánto dura cada uno; «piel de cebolla» para ver el anterior debajo. |
| **Así se ve** | La animación en marcha y el botón **Usar de mascota**. |
| **Mis dibujos** (el nombre, arriba) | Todos tus dibujos con su miniatura: abrir, renombrar, duplicar, borrar (va a la papelera y se puede deshacer), dibujo nuevo. |
| **Menú «⋮»** | Importar, exportar, tamaño del lienzo, voltear, girar, mover el dibujo, versiones anteriores, atajos, día/noche. |

### Pintar

- **Con el dedo**: arrastra para dibujar; no se cuelan huecos aunque muevas rápido. La página no se desplaza mientras pintas.
  **Dos dedos**: pellizca para acercar o alejar, arrastra para mover la vista (y no pinta).
- **Con ratón**: botón izquierdo pinta, botón derecho coge el color de esa celda, la rueda acerca, **Espacio + arrastrar** mueve la vista.
- **Solo con teclado**: con el lienzo enfocado, las flechas mueven el cursor e **Intro** pinta.
- **Seleccionar y mover**: marca un rectángulo, arrástralo, y pulsa **Listo**. En su barra puedes voltearlo, duplicarlo o borrarlo.
  Todo el movimiento es un solo paso de deshacer.
- **Espejo**: lo que pintas a un lado aparece en el otro (ideal para caras y criaturas).
- **Deshacer / rehacer**: los botones de arriba, o Ctrl+Z y Ctrl+Mayús+Z. Funciona con todo: trazos, fotogramas, colores, tamaño.

Atajos: `B` lápiz · `E` goma · `G` relleno · `I` cuentagotas · `L` línea · `R` rectángulo · `O` elipse · `M` seleccionar ·
`H` mover la vista · `X` formas rellenas · `S` espejo · `#` rejilla · `,` y `.` fotograma anterior y siguiente · `+` `−` `0` zoom.

### Tamaños, colores y fotogramas

- El lienzo mide de **4 a 64** celdas de lado (no tiene que ser cuadrado). 16 o 24 van bien para iconos y mascotas; 32, para personajes.
- Hasta **255 colores** por dibujo y **60 fotogramas**. Cada fotograma puede durar lo suyo, o seguir el ritmo general.
- **«Sacar la paleta de mi avatar»** (en «⋯» de Colores) añade los colores que más pesan en la imagen de tu avatar.

### Guardar

No hay botón de guardar: **se guarda solo** en tu Bytgon al poco de cada cambio (arriba pone «Guardado», o un punto verde en el
teléfono). Y además:

- **Sin conexión** sigues dibujando: lo hecho queda a salvo en ese aparato y sube al volver la conexión, aunque hayas cerrado la página.
- **Si el dibujo cambió fuera** (lo tocaste en otro aparato, o lo retocó tu agente) y aquí sigues dibujando, **se te pregunta** con
  cuál te quedas. El que no elijas no se pierde: queda en **Versiones anteriores**.
- Si vuelves a la pestaña y aquí no había nada a medias, el dibujo **se pone al día solo**.
- **Versiones anteriores** (menú «⋮») guarda las 12 últimas copias de cada dibujo.

### Importar y exportar

- **Importar**: una imagen (PNG, JPG, WebP), un **GIF animado** (con todos sus fotogramas y duraciones), una **hoja de sprites**
  (dices cuántas columnas y filas) o un archivo de Pixel Lab. Una imagen grande se reduce a la rejilla sin suavizar. Puede entrar
  como dibujo nuevo o como fotogramas del que tienes abierto.
- **Exportar**: PNG con fondo transparente (ampliado ×1 a ×32), **GIF animado**, hoja de sprites, **CSS** (el dibujo hecho con
  sombras, sin imágenes, para pegarlo en una web) o el archivo de Pixel Lab para volver a abrirlo.

## Tu mascota

En «Así se ve», **Usar de mascota** convierte ese dibujo en el dragón de píxeles que vuela por tu panel, en todos tus aparatos.
Si lo retocas con el panel abierto en otra pestaña, cambia al momento. Para volver al dragón de la casa, pulsa el mismo botón
(«Es tu mascota»).

Ocupa siempre la misma caja que el dragón de la casa, mida lo que mida tu dibujo.

**Si venías del Pixel Lab anterior**: tu dragón de entonces se guardaba solo en un navegador. Lo sigues viendo en tu panel sin
hacer nada, y la primera vez que abras el Pixel Lab nuevo en ese navegador **pasa a tu Bytgon** y sigue siendo tu mascota.

## El agente también dibuja

Pídeselo en el chat: «dibújame un gato de 16×16», «hazle los ojos verdes», «ponlo de mascota». El agente usa la herramienta
**`pixel_art`**, que trabaja sobre **tus mismos dibujos** (los ves aparecer en «Mis dibujos») y te devuelve el enlace para abrirlo.

- Dibuja como texto: cada fila es una línea, cada carácter un color de una leyenda, `.` es transparente.
- Si se equivoca de medida, el dibujo **no se guarda** y recibe el motivo exacto (qué fila, qué carácter) para corregirlo.
- Lo que cambia deja siempre la versión anterior en «Versiones anteriores».
- **No puede borrar** dibujos: eso lo haces tú. Y solo cambia tu mascota si se lo pides.
- No usa ningún modelo de imagen ni servicio de pago: **no gasta**.

## Para quien mantiene una instalación

| Pieza | Qué es |
|---|---|
| `pixel-lab.html`, `assets/pixel/app.js`, `assets/pixel/pixel.css` | La página. |
| `assets/pixel/core.js` | El núcleo: herramientas de dibujo, formatos, GIF, CSS, texto. Sin dependencias; lo usan la página, el servidor y el agente. |
| `api/pixel.js` | La API. Pide la sesión del dueño en cada petición; los cambios, solo por POST con JSON. |
| `lib/px-store.js` | Dónde viven los dibujos. |
| `lib/px-agent.js` | La herramienta `pixel_art` del agente. |
| `assets/dragon-custom.js` | Pinta la mascota en el dragón del panel: una pregunta al servidor por carga, con huella; la animación la hace el navegador (sin temporizadores). |

**Datos** (del dueño: no viajan en semillas ni en actualizaciones): `data/pixel/index.json` (la lista y cuál es la mascota),
`data/pixel/sprites/<id>.json` (cada dibujo), `data/pixel/versions/<id>/` (sus 12 últimas versiones) y `data/pixel/trash/`
(lo borrado, los 30 últimos). Límites: 200 dibujos, 700 KB por dibujo.

**Parches**: `scripts/px-patch-panel.py` es el último de la cadena de `admin.html` y `scripts/px-patch-admin-ai.py` el último de
la de `api/admin-ai.js`.

**Bancos** (con producción de solo lectura y sin red):

```
node scripts/px-test.mjs           # núcleo, almacén, agente, mascota, parches
node scripts/px-test-b.mjs         # la API en una instancia de verdad y el agente de punta a punta
node scripts/px-test-chrome.mjs    # el laboratorio en Chrome: ratón, dedo, teclado, panel, teléfonos, día y noche
```

## Lo que no hace (todavía)

- Capas dentro de un fotograma.
- Pinceles de más de una celda.
- Compartir un dibujo con un enlace público.
- El historial de deshacer no sobrevive a recargar la página (las «Versiones anteriores», sí).

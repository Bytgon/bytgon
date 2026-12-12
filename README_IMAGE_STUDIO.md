# Bytgon Image Studio 2 (v197)

Editor de diseño por capas de Bytgon, en `/image-studio.html`: capas, vectores, texto, retoque y efectos; vectoriza cualquier
imagen, deja elegir el color antes de pintar (y no se restablece), seleccionar varios objetos y girarlos o recolorearlos a la vez,
deshacer paso a paso, y nada es difícil ni incómodo. Co-pilotado por el agente: la
interfaz, la API y el agente usan el mismo modelo de documento y las mismas operaciones.

## Qué hay

- **Mesas de trabajo** (varias por proyecto, tamaños de plataforma: Instagram, TikTok, YouTube, X, A4, tarjeta…), marcos con
  recorte, grupos, máscaras (alfa/vector), formas booleanas no destructivas (unir, restar, intersecar, excluir) y aplanar.
- **Formas**: rectángulo con cuatro esquinas, elipse con arco y anillo, polígono, estrella, línea y flecha con puntas; **pluma**
  con nodos bézier, **lápiz** con suavizado, **editor de nodos** (añadir, borrar, esquina/suave, alinear, simplificar, suavizar,
  cerrar, invertir), contorno de trazo (Outline Stroke), desplazar trazado (offset).
- **Rellenos** múltiples (sólido, lineal, radial, angular, diamante, imagen) con editor de degradados en el lienzo; **trazos**
  múltiples (interior/centro/exterior, extremos, uniones, guiones); **efectos** (sombras múltiples, sombra interior, desenfoque de
  capa y de fondo, ruido); opacidad y 16 modos de fusión.
- **Texto**: 70 familias de Google Fonts (OFL, autoalojadas) + fuentes del sistema + fuentes propias (TTF/OTF/WOFF), peso,
  cursiva, subrayado, tachado, alineación (incl. justificado), interlineado, espaciado, mayúsculas, caja auto-ancho/auto-alto/fija,
  estilos por fragmento, efectos de texto (sombra, elevar, hueco, contorno, neón, eco, relieve), estilos de texto
  guardados, texto en trazado, convertir texto en trazados.
- **Imágenes**: recorte no destructivo con asas y proporciones, ajustes no destructivos (exposición, brillo, contraste, luces,
  sombras, saturación, intensidad, temperatura, tinte, tono, nitidez, desenfoque, ruido, pixelar, viñeta, posterizar, umbral,
  presets fotográficos), **vectorizar** (vtracer en un Worker: tres modos + controles de detalle, vista previa en vivo,
  resultado agrupado por color y editable), **quitar fondo y seleccionar sujeto en el navegador** (Transformers.js + MODNet,
  gratis y sin subir datos; BEN2 de alta calidad bajo demanda), ampliar (local o con IA remota), rasterizar.
- **Capas de píxeles**: pincel (tamaño, dureza, opacidad, flujo, presión, suavizado), goma, cubo, marquesina, lazo, varita mágica,
  borrar/rellenar/invertir la selección, selección a capa; historial por parches (solo la zona pintada).
- **Estilos pegajosos por herramienta**: el color, el trazo, la fuente… se eligen antes y se recuerdan (localStorage + servidor);
  el inspector aprende de lo que cambias; el Brand Kit fija los colores iniciales del proyecto.
- **Selección múltiple con un solo cuadro**: mover, escalar, rotar (Shift 15°), voltear y editar cualquier propiedad en lote
  («Mixto» y expresiones `+10`, `*2`, `50%`); «Colores de la selección» cambia un color en todas las capas que lo usan;
  seleccionar iguales (relleno, trazo, tipo, fuente); lazo de capas; entrar en grupos con doble clic.
- **Historial** por comandos con nombres («Mover 3 capas»), coalescencia, 200 pasos, marcas, panel visual, toast «Deshacer»,
  Esc cancela cualquier arrastre; **versiones** en el servidor (40 revisiones) y **papelera** de proyectos.
- **Imán**: a bordes, centros y mesas, guías inteligentes, distancias con Alt, cuadrícula, reglas con guías arrastrables,
  zonas seguras de Instagram/TikTok/YouTube.
- **Importar**: imágenes (arrastrar, pegar, subir, URL), SVG editable (con transformaciones), proyectos JSON, fuentes.
  **Exportar**: PNG/JPG/WebP a escala o ancho fijo, por mesa, selección o todas las mesas, transparente, **SVG vectorial real**
  (degradados, máscaras, sombras, texto como trazados), **PDF vectorial** (una página por mesa), copiar al portapapeles como
  PNG/SVG, CSS de la capa para desarrolladores, guardar en la galería.
- **IA** (solo cuando la pulsas, con el coste visible y presupuesto por sesión): generar (n, semilla, tamaño, referencia,
  «Se usará: …»), editar con instrucción, **retocar con máscara pintada** (inpainting), **ampliar lienzo** (outpainting),
  vector con IA (Recraft), **paletas armónicas** calculadas en OKLCH (sin coste), proveedores y libro de costes.
- **Plantillas reales con slots** (post, story, miniatura, cabecera, portada, pin, cartel, tarjeta, flyer, diapositiva, logo,
  storyboard, ficha de personaje, moodboard) que el agente rellena con `img_templates`; plantillas propias; Brand Kits.
- **Kit común de los estudios** (`assets/studio-kit/`): diálogos propios (nunca `prompt()`), menús contextuales, paleta de
  comandos (Ctrl+K), tooltips con atajo, hoja de atajos (Ctrl+/), selector de color completo (HEX/RGB/HSL, alfa, cuentagotas de
  pantalla, recientes, colores del documento), campos numéricos con expresiones y arrastre, toasts con Deshacer, gestos táctiles.
- **Móvil**: lienzo con pinch y pan, barra inferior (Capas · Ajustes · Dibujar · IA · Más), paneles en hojas, sin desbordes.
- **Agente**: `img_studio_projects`, `img_studio_ops` (≈60 ops por id), `img_vectorize`, `img_templates`, `img_generate_pro`,
  `img_edit_pro`, `img_remove_bg`, `img_upscale`, `img_gallery`, `img_providers`; «Copiar contexto para el agente» en el estudio;
  sondeo cada 4 s y fusión a tres bandas si editáis a la vez.

## Archivos

| Archivo | Papel |
|---|---|
| `image-studio.html` | página (login, estructura, arranque) |
| `assets/image-studio.css` | disposición del estudio sobre el kit |
| `assets/studio-kit/kit.css`, `kit.js` | kit común de los estudios |
| `assets/image-studio/model.js` | modelo ims-2, ops, migración, describe, fusión, SVG (isomorfo: lo usa también el servidor) |
| `assets/image-studio/geometry.js` | Paper.js: booleanas, contorno, offset, nodos (navegador y Node) |
| `assets/image-studio/engine.js` | lienzo: Fabric 7.4, capas planas, recorte, imán, controles, filtros propios, exportación |
| `assets/image-studio/app.js`, `main.js` | controlador (estado, historial, guardado, comandos, atajos) y arranque |
| `assets/image-studio/tools.js`, `raster.js` | herramientas y capas de píxeles |
| `assets/image-studio/panels.js` | interfaz (barras, paneles, inspector, diálogos, móvil) |
| `assets/image-studio/io.js`, `clipboard.js`, `ai.js`, `fonts.js`, `styles.js`, `history.js` | importar/exportar, portapapeles, IA, fuentes, estilos pegajosos, historial |
| `assets/image-studio/workers/` | vectorizar (vtracer) y quitar fondo (Transformers.js) en segundo plano |
| `assets/vendor/` | Fabric.js 7.4 (MIT), Paper.js 0.17 (MIT), vtracer (MIT/Apache), imagetracer (dominio público), opentype.js (MIT), culori (MIT), jsPDF (MIT), svg2pdf (MIT), idb-keyval (Apache), Transformers.js (Apache) |
| `assets/models/modnet/` | MODNet cuantizado (Apache-2.0, 6,6 MB) |
| `assets/fonts/`, `assets/fonts-ot/` | pack de 70 familias OFL (woff2 para la web, woff para opentype.js) |
| `assets/bytgon-studio-icons.svg` | sprite de 403 iconos de editor (Lucide, ISC) |
| `api/image-studio.js` | API: proyectos, revisiones, papelera, subidas, miniaturas (ffmpeg), plantillas, marcas, fuentes, IA, costes, ops |
| `lib/image-templates.js` | plantillas reales con slots |
| `lib/vendor/paper/` | Paper.js para Node (booleanas en el servidor) |
| `scripts/test-bytgon-image-studio.mjs` | banco del modelo y la API (instancia efímera, router simulado, cero gasto) |
| `scripts/test-bytgon-image-studio-chrome.mjs`, `-ui.mjs` | recorridos en Chrome sin cabeza con capturas |
| `scripts/st-test-lib.mjs` | instancia efímera y ayudas de pruebas de los estudios |

Datos: `images/projects/<id>.json` (ims-2; los antiguos se migran al abrirlos), `images/revisions/`, `images/thumbs/`,
`images/trash/`, `images/uploads/`, `images/raster/`, `images/.thumbs/` (caché de miniaturas), `images/settings.json`,
`images/brands.json`, `images/templates/`.

## Pruebas

```bash
cd /opt/bytgon
node scripts/test-bytgon-image-studio.mjs            # banco: modelo, API, agente (68 comprobaciones, cero gasto)
BYTGON_PUPPETEER_DIR=/ruta/con/puppeteer-core node scripts/test-bytgon-image-studio-chrome.mjs   # recorrido (45)
BYTGON_PUPPETEER_DIR=/ruta/con/puppeteer-core node scripts/test-bytgon-image-studio-ui.mjs       # barrido de la interfaz (86)
```

Las pruebas arrancan una instancia efímera en una carpeta temporal con un `.env` vacío y un router de IA simulado: nunca tocan
`/opt/bytgon`, su nginx ni gastan dinero.

## Atajos principales

V mover · H mano (Espacio) · Z zoom · F marco · R rectángulo · O elipse · L línea · Shift+L flecha · P pluma · Shift+P lápiz ·
B pincel · E goma · G cubo · T texto · I cuentagotas · M marquesina · Shift+M lazo · W varita · C recortar · Ctrl+K paleta ·
Ctrl+/ atajos · Ctrl+G agrupar · Ctrl+Alt+G marco · Ctrl+Alt+M máscara · Alt+Shift+U/S/I/E booleanas · Alt+Shift+F aplanar ·
Ctrl+Alt+O contornear trazo · Ctrl+D duplicar · Alt+arrastrar duplica · Shift+H/V voltear · 1–0 opacidad · Alt+A/D/W/S/H/V alinear ·
Shift+1 ajustar · Shift+2 a la selección · Shift+0 100 % · Ctrl+Shift+B vectorizar · Ctrl+Shift+X quitar fondo · Ctrl+Shift+E exportar.

## Límites conocidos (honestos)

- Los efectos «sombra interior» y «desenfoque de fondo» se exportan en SVG pero en el lienzo se previsualizan de forma aproximada.
- La máscara de luminancia se trata como alfa en el lienzo (correcta en el SVG).
- El pack de fuentes es latino (subconjuntos `latin` y `latin-ext`); para otros alfabetos sube la fuente.
- Sin GPU en el VPS: el reescalado con IA y el retoque generativo van a proveedores remotos (con tu key y coste visible);
  quitar fondo y vectorizar son locales y gratis.
- PSD y PDF se importan como imagen (rasterizados por el navegador si el sistema puede abrirlos).

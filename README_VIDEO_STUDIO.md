# Bytgon Video Studio 3 (v208)

Editor de vídeo de Bytgon (`/video-studio.html`): varias pistas, precisión de fotograma, subtítulos, plantillas y exportación, co-pilotado
por el agente. Nació como Video Studio 2 (v198, 4-nov-2026) y se rehízo a fondo el 16-nov-2026 (v208). Dos principios:

1. **Un solo JSON (bvs-3) y varios intérpretes idénticos**: lo que ves en el visor es, fotograma a fotograma, lo que exporta
   cualquiera de los tres motores. No se supone: se **mide** en los bancos.
2. **Lo que hay en pantalla es lo que hay en el servidor** (v208): cada guardado se comprueba con la huella del documento y, si no
   coincide, el editor envía el documento entero. La exportación sale del servidor, así que esto es lo que garantiza que el vídeo
   exportado sea el que estabas viendo.

## Abrir y desplegar

- Página: `https://<central>/video-studio.html` (login Google; en loopback con modo local, Pase de Casa automático).
- Al instalar una versión nueva hay que reiniciar Bytgon (`sudo systemctl restart bytgon`). Hasta el reinicio la interfaz nueva funciona en **modo compatible** (lo avisa): guarda siempre el
  documento entero y exporta con el worker nuevo; los ajustes de exportación en el servidor y el estado de los motores llegan al reiniciar.
- Los proyectos antiguos (bvs-1 / bvs-2) se migran en memoria al abrirlos; el archivo no se toca hasta el primer guardado y quedan
  las revisiones en `.bytgon-video/projects/*.revs/` (80 por proyecto).

## Arquitectura (quién hace qué)

| Pieza | Archivo | Papel |
|---|---|---|
| Modelo bvs-3 | `assets/video-studio/model.js` (`lib/video-model.js` lo reexporta) | Documento isomorfo: pistas, clips, keyframes, curvas de velocidad, máscaras, color, audio, transiciones; **87 operaciones** (`OPS`) idénticas para editor, API y agente; migración bvs-1/2; tiempos cuantizados a fotograma. v208: identificadores deterministas (`op.ids`: quien aplica primero los anota y el otro lado los reproduce), huella canónica `docHash`, formato del lienzo (`ASPECTS`, `canvasSize`, op `set_canvas`, `autoFormat`), modo `magnet` de la pista principal, huecos de plantilla en `add_clip`, valores de exportación (`EXPORT_*`). |
| Compositor | `assets/video-studio/engine/compositor.js` + `shaders.js` | WebGL2: capas (recorte, máscara SDF, croma YUV, cadena de color, fx), 20 modos de fusión y 57 transiciones con las **mismas fórmulas C de ffmpeg** (blend_modes.c, vf_xfade.c, vf_curves spline natural, vf_huesaturation, vf_colortemperature, lut3d tetraédrico, chromakey/despill). El ruido `frand` de xfade se calcula en CPU en float32 y el progreso se deriva como `1.f − fracción` para caer en el mismo ulp que ffmpeg. |
| Texto / formas / stickers | `engine/text.js`, `engine/stickers.js` | Canvas 2D: layout, 19 animaciones de entrada, 12 de salida, 9 bucle, karaoke por palabras; se renderiza con el MISMO código en el visor y en la exportación (Chromium sin cabeza). |
| Medios y audio | `engine/media.js`, `engine/audio.js`, `engine/exact-video.js` | Pool de `<video>` por **carriles** (v208: dos trozos del mismo archivo a la vez; el corte siguiente ya preparado), corrección de deriva, proxies 540p, posters, picos; en la página de render, **decodificación exacta en secuencia** (WebCodecs + MP4/MOV; lo que no admite vuelve al `<video>`); **AudioContext como reloj maestro**, cadena por clip (ganancia, EQ, pan, fundidos con las curvas de afade, ducking tipo sidechaincompress), vúmetro, grabación. |
| Compilador ffmpeg | `lib/video-graph.js` | bvs-3 → `filter_complex_script`: fuentes con velocidad por tramos (recuento exacto de fotogramas, `fps=round=up` con desplazamiento de ½ fotograma = regla del visor), capas, máscaras (PNG), croma, color, viñeta, LUT, transiciones xfade, fusiones, capas HTML, audio (atempo, EQ, afade, sidechain, loudnorm), salida bt709 convertida explícitamente y etiquetada. |
| Render sin cabeza | `lib/video-headless.js`, `lib/video-layers.js`, `video-render.html`, `engine/render-entry.js` | Chromium por CDP (pipe, sin dependencias): capas HTML (texto/formas/stickers) a PNG con alfa para ffmpeg; **motor navegador** (v208): la página recorre los fotogramas y los envía en crudo (RGBA) por HTTP local al worker → ffmpeg. |
| Cola y worker | `lib/video-queue.js`, `scripts/bvs-render.mjs` | Cola persistente (1 render a la vez), recuperación tras reinicio, cancelación, registro; motores `auto`, `ffmpeg` y `browser` con **reintento automático** con otro motor si el elegido falla, comprobación de disco y limpieza de temporales. Un audio (grafo ffmpeg) y un codificador para los tres. |
| Almacén | `lib/video-store.js` | Proyectos + revisiones (80) + versiones con nombre (60) + papelera; mediateca con carpetas/etiquetas/favoritos; trabajos; token diario de medios; eventos SSE. |
| Medios | `lib/video-media.js`, `lib/video-analysis.js` | ffprobe (rotación normalizada), derivados (proxy, póster, sprite 10×N, picos, tira), inverso, estabilizado (vidstab), beats (flujo espectral + Ellis), sonoridad, escenas, silencios. Los derivados de originales sin etiqueta de color se etiquetan con la matriz que asume Chromium (bt709 ≥ 720 px, bt601 por debajo) para que el proxy y el original se vean igual. |
| API | `api/video-studio.js` (85 acciones) | Bearer / token / loopback; subida por trozos reanudable; importación por URL con comprobación SSRF; GET `file`, `render-file`, `thumb`, `events`, `export-subs`. `api/video-projects.js` y `api/video-assets.js` quedan como compatibilidad. |
| Agente | parche `patch/apply-admin-ai-video.mjs` | Herramientas `vid_projects`, `vid_ops`, `vid_assets`, `vid_render`, `vid_captions`, `vid_autocut`, `vid_template_fill`, `vid_analyze` + párrafo del prompt. El agente y la persona editan a la vez: la interfaz fusiona por operaciones (409 → replay sobre la revisión nueva), sin recargar. |
| Interfaz | `video-studio.html`, `assets/video-studio.css`, `assets/video-studio/*.js` | `app.js` (controlador, reloj, historial por comandos, guardado por ops **verificado**), `project-ui.js` (v208: formato del lienzo y menú de proyecto), `viewer.js` (visor que siempre encaja, asas, máscaras, zonas seguras, transporte), `timeline.js` (canvas virtualizado: regla, miniaturas, ondas, fundidos, keyframes, transiciones, imán, arrastres, marquesina, soltar), `inspector*.js` (pestañas keyframe-aware), `panels.js`, `captions.js`, `exporter.js`, `history.js`, `main.js`. Kit común en `assets/studio-kit/`. |

## Uso (lo esencial)

- **Línea de tiempo**: clic selecciona, arrastre mueve (pista principal magnética: el clip se **reordena** según
  dónde cae y nunca quedan huecos), bordes recortan (ripple en la principal), `Alt` = slip, `Alt+Shift` = roll, `B` cuchilla,
  `A` selección, `H` mano, rueda desplaza, `Ctrl`+rueda zoom, `N` imán, `P` magnetismo, `Ctrl+B`/`S` dividir, `Supr` eliminar (en la
  principal magnética cierra el hueco), `Shift+Supr` lo contrario, `I`/`O` rango, `M` marcador,
  `↑`/`↓` cortes, `←`/`→` fotograma, `J`/`K`/`L` lanzadera, `Espacio` reproducir, `Ctrl+K` paleta, `Ctrl+/` atajos.
- **Visor**: arrastrar mueve (imán al centro y bordes), esquinas escalan, asa superior rota (`Shift` = 15°), doble clic en texto
  edita, `Ctrl`+rueda zoom, zonas seguras TikTok/Reels/Shorts, captura PNG, cuentagotas para el croma.
- **Inspector**: cada propiedad animable lleva un rombo (off / animada / keyframe aquí); escribir sobre una propiedad animada crea
  el keyframe en el cabezal. Pestañas: Básico, Texto, Forma, Sticker, Motion, Color (looks, HSL, curvas, LUT), Efectos, Máscara,
  Croma, Velocidad (constante o curva), Audio (fundidos, EQ, ducking, normalizar, silencios), Animación (presets + keyframes),
  Transición (57). Sin selección: ajustes del proyecto.
- **Paneles**: Medios (subida por trozos, URL, carpeta del servidor, stock, grabar voz/pantalla/cámara, texto a voz), Texto,
  Stickers y formas, Transiciones, Efectos, Audio (beats, montaje al ritmo, separar voz/música), Subtítulos (whisper local,
  plantillas karaoke, importar/exportar SRT, editor de frases y palabras, traducir y palabras clave vía Router con confirmación),
  Plantillas (8 con huecos).
- **Formato** (v208): botón con la proporción actual en la barra superior y en el visor (`Ctrl+Shift+F`): 9:16, 16:9, 1:1, 4:5, 3:4,
  4:3, 2:3, 21:9, a medida, 720p–4K, «como el vídeo», rellenar / ajustar, fondo. Cambia TODO el proyecto y se deshace con `Ctrl+Z`.
  Un proyecto nuevo en «Automático» adopta el formato del primer vídeo.
- **Proyecto** (v208): el nombre abre el menú (renombrar, guardar `Ctrl+S`, guardar una copia `Ctrl+Shift+D`, versión, versiones,
  formato, exportar, nuevo, abrir). El guardado es automático y se comprueba; el punto junto al nombre dice el estado.
- **Exportar** (`Ctrl+E`): por defecto calidad Máxima, audio 320 kb/s y motor Automático; lo que cambies se recuerda en el servidor
  y «Restablecer» vuelve a lo de fábrica. Presets por plataforma, MP4/MOV/WebM/GIF/audio/PNG, resolución, fps, rango I/O,
  normalización −14 LUFS. La lista enseña progreso y tiempo restante, y deja reproducir, descargar, reintentar y ver el registro.

## Los tres motores de exportación (v208)

Los tres terminan en el mismo codificador (x264/x265/VP9/ProRes con los mismos parámetros) y llevan el mismo audio (grafo ffmpeg, con
sonoridad en dos pasadas si se pide). Solo cambia quién dibuja los fotogramas, y los bancos comprueban que dibujan lo mismo:

| Motor | Quién dibuja | Cuándo usarlo |
|---|---|---|
| **Automático** (por defecto) | hoy, ffmpeg | siempre: el más rápido y lee los originales |
| **ffmpeg** | filtros nativos (`lib/video-graph.js`) | — |
| **Navegador** | el compositor del visor en un Chromium del servidor, fotogramas en crudo | comprobar que una exportación es idéntica al visor |

Reglas del worker (`scripts/bvs-render.mjs`): GIF, audio y PNG van siempre por ffmpeg; una salida con otra proporción que el
proyecto (bandas) va por ffmpeg aunque se pida el Navegador (lo avisa); si un motor falla se reintenta con el otro y el aviso queda
en la exportación. HEVC (lo que graba un iPhone por defecto): el Chromium del servidor no lo decodifica, así que el Navegador pasa a
ffmpeg con esos medios y lo dice; vídeo girado del móvil, WebM y MP4 fragmentado funcionan en los dos.

El texto se dibuja en el servidor sin ajuste a la rejilla (`--font-render-hinting=none`, como en Windows y macOS): las
mismas letras en los dos motores y sin «temblor» cuando un texto cambia de tamaño.

Regla de fotograma (visor, página de render y compilador): en cada instante se ve el último fotograma de la fuente cuya marca de
tiempo ≤ instante de fuente + ½ fotograma + 0,1 ms (`M.FRAME_TIE`), contando desde el inicio real del archivo (`meta.startTime`).

## Verificación (todo con instancias efímeras, cero gasto)

| Banco | Script | Qué comprueba |
|---|---|---|
| Modelo | `scripts/st-video-model-test.mjs` | ops, migración, tiempos, curvas, máscaras, color |
| **Sincronización** (v208) | `scripts/vs3-sync-test.mjs` | ids iguales en navegador y servidor en TODAS las ops que crean cosas; huella; la secuencia real del 14-nov; detección y cura de un cliente antiguo |
| Compilador ffmpeg | `scripts/st-video-graph-test.mjs` | grafos reales renderizados |
| Compositor WebGL | `scripts/st-compositor-smoke.mjs` | capas, color, máscara, croma, fusiones, transiciones (con las variantes del shader) |
| API | `scripts/test-bytgon-video-studio.mjs` | auth, subida por trozos, derivados, ops, render en cola, seguridad; v208: calidad máxima por defecto, motores, ajustes de exportación, lienzo automático, miniatura de reserva |
| Fidelidad visor ↔ render | `scripts/st-video-fidelity.mjs` | 16 casos con MAD/PSNR |
| 57 transiciones | `scripts/st-video-xfade-bench.mjs` | contra el `xfade` real de ffmpeg |
| **Motores** (v208) | `scripts/vs3-engines-test.mjs` | Navegador = ffmpeg en TODOS los fotogramas (PSNR ≥ 41 dB), con fuentes variadas: fotogramas B, 24 fps en proyecto de 30 con corte fuera de rejilla, fps variable, curva de velocidad, 2×, transición entre dos trozos del mismo vídeo, MP4 fragmentado, WebM VP9, vídeo girado, texto y color, bandas, HEVC |
| Recorrido en Chrome (v198) | `scripts/test-bytgon-video-studio-chrome.mjs` | arranque, inspector, línea de tiempo, visor, reproducción, paneles, fusión con el agente, noche, móvil |
| **Recorrido en Chrome (v208)** | `scripts/vs3-chrome-test.mjs` | guardado = pantalla tras cada paso, formato, proyecto, exportación real desde el diálogo, pista magnética, plantillas, soltar en el visor, móvil |
| **Todos los controles** (v208) | `scripts/vs3-controls-test.mjs` | cada pestaña del inspector con cada tipo de clip (≈220 controles), cada comando de la paleta con y sin selección, paneles, herramientas y botones; cero errores y servidor = pantalla |
| **Sin reiniciar** (v208) | (fuera del repositorio) | interfaz y worker nuevos con el servidor anterior en memoria (solo tiene sentido antes de instalar) |

Lanzarlos siempre con producción de solo lectura: `bash scripts/pv-aislado.sh node scripts/<banco>.mjs`.
Laboratorio con una COPIA de un proyecto real y su medio enlazado en solo lectura:
`bash scripts/pv-aislado.sh node scripts/vs3-lab.mjs export ffmpeg,browser <carpeta>`.

## Límites y pendientes

- Whisper: `.bytgon-video/whisper.cpp`; Demucs y Piper se instalan desde la interfaz con confirmación. Stock
  requiere claves Pexels/Pixabay.
- La decodificación exacta de la página de render cubre MP4/MOV no fragmentado con H.264 / VP9 / AV1 de 8 bits sin rotación; el resto
  (WebM, MP4 fragmentado, vídeo girado…) usa el `<video>` (más lento, mismo resultado: lo mide el banco de motores). HEVC solo con ffmpeg.
- Proxies antiguos de vídeos sin etiqueta de color: «Regenerar proxy» desde el menú del medio.
- Edición en móvil: visor y línea de tiempo completos; paneles e inspector en hojas inferiores; el formato se abre como hoja.
- `api/admin-ai.js`: las descripciones de `vid_ops` y `vid_render` se ponen al día con `python3 scripts/vs3-patch-admin-ai.py
  api/admin-ai.js` (idempotente, solo texto), SIEMPRE el último de la cadena de parches (ag → mm → pv → vs3). Si al instalar la v208
  había otra versión preparada sobre ese archivo (v209 de Proveedores), el instalador lo deja intacto y el paso se da después con
  el paso `--agente` del instalador de la v208.

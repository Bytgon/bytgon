# Bytgon Music Studio 2 (v199)

DAW de Bytgon (`/music-studio.html`): patrones, pistas de audio, automatización, mezclador y efectos. Si la afinación general
se pone a 432 Hz, todo suena a 432 Hz; si se cambia la tonalidad, todo cambia con coherencia y suena en esa escala. Lo editan a la vez la persona (en el navegador) y el agente (por la API).

## Qué hay

| Pieza | Archivos | Qué hace |
|---|---|---|
| Modelo **mus-2** | `assets/music-studio/model.js` (+ `lib/music-model.js` para Node) | Proyecto en ticks (PPQ 192): mapa de tempo con rampas, compases, **pista de tonalidad**, **afinación global** `tuning.refHz`, progresión por grados, instrumentos (sinte, batería, sampler, smplr, soundfont), patrones con notas, playlist con clips de patrón y de audio (warp, tono, formantes), mixer ilimitado (inserts, envíos, buses, master), automatización con tensión y LFO, marcadores. Migra los proyectos del formato anterior (v1) en memoria al abrirlos. |
| Teoría | `harmony.js` | Escalas (24), acordes, numerales romanos, grados con alteración, re-mapeo por grados, conducción de voces, Camelot, detección de tonalidad, frecuencias con referencia. Convención de numerales: sin alteración = grado de la escala actual (VII en La menor = G); con alteración = respecto a la mayor (bVII en La menor = G, bVII en Do mayor = Bb). |
| Operaciones | `ops.js` (74 ops) | Las 34 ops antiguas (tiempos en beats) siguen funcionando igual para el agente; 40 nuevas (afinación, tonalidad en el tiempo, progresión, tempo track, mixer ilimitado, inserts, automatización, herramientas de piano roll, fijar tonalidad…). `describe(p)` resume el proyecto con todos los ids. |
| Compositor | `compose.js` | Batería por estilos (16), acordes con conducción de voces, bajo, arpegios, melodía con motivo; reproducible por semilla; 16 plantillas. Siempre en la escala y sobre la progresión. |
| DSP | `dsp.js` | FFT, frecuencia fundamental (YIN + refinado) a 0,1 ¢, croma y tonalidad **con la referencia A elegida**, BPM, transitorios, LUFS EBU R128, pico real, WAV 16/24/32f con dither. Lo usan los bancos y el analizador. |
| MIDI | `midi.js` | SMF leer/escribir sin dependencias; importación con instrumentos por rol GM, exportación con notas efectivas. |
| Motor | `assets/music-studio/engine/` | Tone.js 15 (vendorizado) + instrumentos propios (`instruments.js`), inserts (`inserts.js`, 25 tipos: incluye compresor con sidechain y autotune que sigue la progresión), audio re-afinado/transpuesto/estirado con Signalsmith offline y calibración (`retune.js`), grabación de audio y MIDI con captura retroactiva (`recorder.js`), planificador sobre el Transport, automatización, metrónomo tonal, medidores y **render offline con el mismo grafo** (`audio.js`). |
| Interfaz | `music-studio.html`, `assets/music-studio.css`, `app.js`, `main.js`, `panels.js`, `playlist.js`, `rack.js`, `pianoroll.js`, `mixer.js`, `inspector.js`, `exporter.js`, `widgets.js`, `history.js` | Barra de transporte con **Tonalidad · Escala · A = xxx Hz** clicables, navegador de sonidos con audición en contexto, playlist en canvas (clips, automatización, regla con tonalidad/tempo/marcadores), rack (pasos + graph editor), piano roll (herramientas FL, sellos, carriles), mixer (faders con medidor, inserts, envíos, analizador y LUFS), inspector contextual, exportación (WAV/MP3/FLAC/OGG/AAC, stems, MIDI), historial por comandos, paleta Ctrl+K, atajos de FL, móvil. |
| API | `api/music-studio.js` (+ `api/_music-legacy.js` auxiliar) + `lib/music-store.js` + `lib/music-render.js` | Proyectos con revisiones, versiones y papelera; ops con `if_rev` (fusión real con el agente); biblioteca de audio con análisis y licencias; subida por trozos; MIDI; codificación ffmpeg; rubberband; **render en servidor** con el mismo motor (Chromium sin cabeza); progresiones, Camelot; proveedores de IA con coste y stems Demucs quedan en la API antigua y solo corren a petición. |
| Página de render | `music-render.html` + `engine/render-entry.js` | Usada por el servidor y por el banco de fidelidad. |

## Reglas de afinación y tonalidad (verificadas por banco)

- La referencia vive solo en `tuning.refHz`. Sintes: frecuencia calculada. Samplers y smplr: por relación con la referencia de grabación
  del sample (440 salvo que el sample diga otra). Clips de audio con «sigue la afinación»: variante re-afinada offline (Signalsmith, tempo
  intacto, formantes conservados, calibrada a < 1 ¢) cacheada en IndexedDB. Metrónomo, audiciones, afinador y detección usan la misma A.
  La percusión y los instrumentos con «ignorar afinación» se quedan en 440.
- La tonalidad vive en `keyTrack` (con cambios en el tiempo). Cada patrón recuerda en qué tonalidad se escribieron sus notas (`keyRef`):
  al reproducir, las notas de instrumentos con «sigue la tonalidad» se **re-mapean por grados** a la tonalidad vigente (reversible;
  «Fijar» escribe el re-mapeo). La progresión se guarda en grados y se re-raíza sola. Los clips de audio con «sigue la tonalidad»
  transponen por el camino corto. La percusión no cambia.
- Banco `scripts/st-music-fidelity.mjs` (Chrome sin cabeza, FFT en Node): A = 440/432 en sinte, sampler y clip (±1 ¢), Am→C mayor suena
  C E G, percusión a 440, rampa de tempo donde dice el modelo, warp beats/repitch, stems, mute/fader/filtro, batería del pack.

## Pruebas

```bash
cd /opt/bytgon
node scripts/st-music-model-test.mjs            # núcleo: teoría, modelo, migración, compositor, MIDI, ops, DSP, almacén (79)
node scripts/test-bytgon-music-studio.mjs       # API en instancia efímera, incluye render en servidor (70)
node scripts/st-music-fidelity.mjs              # motor: frecuencias reales por FFT, tonalidad, tempo, warp, stems (19)
node scripts/test-bytgon-music-studio-chrome.mjs  # recorrido de la interfaz con capturas (día/noche/móvil)
```

Los dos bancos de Chrome necesitan Chromium (`BYTGON_CHROME` o la caché de puppeteer) y `puppeteer-core`; si no está junto al
repo, indica su carpeta con `BYTGON_PUPPETEER_DIR=/ruta/con/node_modules`. Sin ellos, se omiten (no fallan).

## Agente

Herramientas en `api/admin-ai.js`: `music_studio_projects` (list/create/describe/get/duplicate/delete/history/restore/demo),
`music_studio_ops` (las 74 ops), `music_render` (render en servidor: WAV/MP3/FLAC/OGG/AAC y stems), `music_tools` (MIDI, análisis,
teoría, progresiones, codificación, rubberband), y las antiguas `music_generate` / `music_stems` (cuestan dinero: solo a petición),
`music_samples`, `music_providers`.

## Límites conocidos

- El render en servidor necesita Chromium (ya instalado para el Video Studio). Si no está, el navegador del usuario exporta igual.
- smplr descarga sus samples de GitHub Pages la primera vez (se cachean en el navegador). Signalsmith en navegadores sin AudioWorklet
  cae a remuestreo (cambia el tempo) con aviso.
- La versión de escritorio (Electron) del antiguo Music Studio queda fuera de alcance.

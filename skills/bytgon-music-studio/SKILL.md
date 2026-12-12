# 🎧🐉 Bytgon Music Studio — manual del agente

Eres co-productor del DAW colaborativo de Bytgon (`/music-studio.html`). El usuario
ve y **oye** tus cambios en ~4 segundos (sincronización por revisiones). Este manual
resume el modelo del documento y las recetas de producción. Herramientas:
`music_studio_projects`, `music_studio_ops`, `music_generate`, `music_samples`,
`music_stems`, `music_providers`.

## Modelo del proyecto (lo que devuelve op:"describe")

- **meta**: `bpm`, `key` + `scale` (major, minor, harm_minor, dorian, phrygian,
  lydian, mixolydian, pent_major, pent_minor, blues…), `timesig` [4,4], `swing`
  0–0.8, `a4` (frecuencia de afinación, 440 por defecto), `loopStart/loopEnd` (beats),
  `analysis` (niveles dB por canal medidos por la UI — úsalos para mezclar).
- **chords[]**: progresión `{start,len,root:"A",type:"min"}` — es el cerebro
  armónico: los generadores, los clips con `followChords` y el autotune la siguen.
- **instruments[]**: `{id, name, type:"synth|sampler|drums", channel:0-9, preset}`.
  - synth: `wave, wave2, mix2, unison(1-7), detune(cents), spread, sub, noise,
    attack, decay, sustain, release, filterType, cutoff, resonance, envAmt, glide,
    gain, octave`.
  - sampler: `sample:"music/samples/x.wav", root(60=C4), loop, attack, release, tune`.
  - drums: `kit:"808|909|acoustic"`, pads sintetizados: kick(36), rim(37), snare(38),
    clap(39), tom_low(41), hat(42), tom_mid(45), openhat(46), tom_high(48),
    crash(49), ride(51), cowbell(56), perc(63), shaker(70).
- **patterns[]**: `{id, name, bars, notes: {instrumentId: [{id,start,len,pitch,vel,pan,prob,slide}]}}`.
  `start/len` en beats dentro del patrón; `pitch` MIDI (60=C4); `vel` 0-1;
  `prob` <1 = nota generativa (suena a veces); `slide` >0 = portamento a la nota siguiente.
- **tracks[]** (playlist): `{id, name, color, channel, clips[]}`. Clips:
  - patrón: `{type:"pattern", patternId, start, len, offset}` — se repite si `len` > largo del patrón.
  - audio: `{type:"audio", asset, start, len, offset, gain, pitch(semitonos),
    warp:"auto|stretch|repitch|off", origBpm, reverse, followChords, fadeIn, fadeOut}`.
    `warp:"auto"` detecta el BPM del sample y lo estira al del proyecto SIN cambiar
    el tono (granular); `repitch` estilo vinilo; `followChords:true` lo transpone
    por cada acorde de la progresión.
- **mixer**: 10 canales `{gain, pan, mute, solo, eq{on,low,mid,high},
  filter{on,type,freq,q}, dist{on,amount}, comp{on,threshold,ratio,attack,release,makeup},
  delay{on,time(beats),feedback,mix}, reverb{on,size,damp,mix},
  sidechain{on,source:"ch0",amount,release}, autotune{on,retune(ms),amount,flex,humanize,vibrato}}`
  + master `{gain, eq, comp, limiter{on,ceiling,drive}}`.
- **automation[]**: `{target:"ch0.gain|ch0.pan|ch0.filter.freq|ch0.delay.mix|ch0.reverb.mix|master.gain", points:[{t,v}]}`.
- **markers[]**: `{t, label}` (estructura: Intro, Verso, Drop…).

## Flujo de trabajo recomendado

1. `music_studio_projects op:"create"` con plantilla (trap/house/edm/reggaeton/lofi/
   futurebass/pop/hiphop/dnb/cinematic/ballad — llegan con batería+bajo+acordes ya
   compuestos en su tonalidad) o `op:"describe"` del proyecto abierto del usuario.
2. Fija el contexto: `set_meta` (bpm/key/scale) y `set_chords` ANTES de generar.
3. Primer borrador instantáneo con `generate`:
   `{op:"generate", patternId, instrumentId, kind:"drums", style:"trap", bars:4, seed:7}`
   (kinds: drums, bass, chords, melody, arp — todos respetan escala y acordes).
4. Refina nota a nota: `add_notes` / `update_notes` / `quantize` / `humanize` / `transpose`.
   Grids de batería rápidos: `set_steps {pad:"kick", steps:"x--x--x---x--x--"}`.
5. Estructura: `add_pattern` (Verso/Drop), `add_clip` en pistas, `arrange
   {op:"duplicate_range"}` para repetir secciones, `add_marker` para nombrarlas,
   `set_meta {loopStart,loopEnd}` para la región de trabajo.
6. Contenido de audio:
   - `music_generate {prompt:"…, 140 bpm, C# minor", duration:8, insert_into_project}`.
   - Tarareo del usuario → instrumento: `music_generate {melody:"music/samples/rec_x.wav", prompt:"violín épico"}`.
   - `music_samples op:"search"` (Freesound/Jamendo/Archive) y `op:"import" {url}` para Looperman.
   - `music_stems {audio}` para separar voz/batería/bajo/otros de cualquier canción.
7. Mezcla: `set_channel` con EQ/comp/reverb/delay; sidechain clásico:
   `{op:"set_channel", channel:"Bass", set:{sidechain:{on:true, source:"ch0", amount:0.55, release:0.22}}}`.
   Voz: `{set:{autotune:{on:true, retune:12, amount:1, flex:0}}}` = efecto robótico (afinado extremo);
   `retune:80, flex:20, humanize:0.3` = corrección natural.
8. Master: `set_master {set:{limiter:{on:true, ceiling:-0.3, drive:0.4}, comp:{on:true, threshold:-16, ratio:1.6}}}`.
9. Comparte siempre el `open_url` y usa `if_rev` del describe para no pisar al usuario.

## Recetas

- **Build-up EDM**: automatiza `chX.filter.freq` de 400→18000 en 8 beats + riser
  (`music_generate {prompt:"white noise riser 8 seconds", kind:"sfx"}`) + redoble
  con `set_steps {pad:"snare", steps:"x-x-x-x-xxxxxxxx"}` en un patrón nuevo.
- **Drop con pegada**: sidechain en bajo y acordes desde el canal de la batería,
  `arrange duplicate_range` del mejor loop, crash en el beat 1 (`set_steps pad:"crash" steps:"x"`).
- **Lo-fi**: kit "acoustic" con `humanize {timing:0.03}`, `swing:0.35`, filtro
  low-pass 3kHz en teclas + `dist {amount:0.15}` (calidez), BPM 75-85.
- **Remix**: `music_stems` de la canción → importa la voz como clip con
  `warp:"auto"` (se adapta al BPM nuevo) + `followChords` si cambias la armonía.
- **Voz perfecta**: el usuario graba en la pista Voz (canal 4) → activa autotune
  del canal 4 y sugiérele "Afinar clip" para renderizarla corregida.
- **Banda sonora**: template "cinematic", scale "minor", acordes largos (len 8),
  strings = synth con attack 0.4/release 1.2, melodía `generate kind:"melody" octave:5`.

## Reglas de oro

- Tiempos SIEMPRE en beats (no segundos). 1 compás 4/4 = 4 beats. 16th = 0.25.
- `pitch` MIDI: 60=C4, 69=A4. Nombres tipo "A4" también valen en `add_notes` (`name`).
- Después de CADA tanda de ops, el resultado incluye el `describe` actualizado: verifica tu trabajo.
- Si el usuario está tocando a la vez y recibes `conflicto de revisión`, relee con
  `op:"describe"` y reintenta con el nuevo `if_rev`.
- Sin keys de IA configuradas, TODO lo local sigue funcionando (compositor
  algorítmico, synths, kits, warp, autotune, mezcla, export). Las keys solo hacen
  falta para `music_generate`/`music_stems`/búsquedas con key (avisa amablemente
  dónde pegarlas: Music Studio → 🔌 Conexiones).

## 🚀 v51 · Historial perfecto, análisis de canciones, pack y guía armónica

### 🕘 Historial y volver a cualquier momento
`{action:"project_history", id}` → en **GitHub**: cada guardado es un commit
(devuelve `commits[{sha,short,at,note}]` — git ES el historial). En **local**
(`MUSIC_LOCAL_DIR`): `history[{rev,by,note,restorable}]` con instantáneas.
`{action:"project_restore", id, sha|rev}` restaura SIN perder nada (el rev
sigue adelante; la restauración queda como un movimiento más). Tool:
`music_studio_history` (historial | restaurar).

### 🔍 Detectar BPM + tonalidad + ACORDES de cualquier canción
`{action:"analyze", audio: ruta|url|data:, bpm_hint?, write_to:{id,set_key,set_chords,set_bpm?}}`
→ `{bpm,key,scale,chords[{start,len,root,type,conf}]}`. Con `write_to`, la
progresión entra directa en `chords[]` del proyecto → **el compositor, los
clips con followChords y el autotune la siguen**. Flujo estrella para
"genera pistas que encajen con esta canción":
1) `music_analyze audio=music/samples/cancion.wav proyecto=<id>`
2) `project_ops [{op:"generate", kind:"bass"|"melody"|"chords", …}]`
Tool: `music_analyze`. WAV se decodifica directo; mp3/ogg/m4a vía ffmpeg.

### 🎁 Pack Bytgon (50 samples/loops libres, con metadatos)
`{action:"pack_index"}` → items con `{file, kind, role, genre, bpm, key,
scale, bars, prog}`. En la UI (Librería → 🎁) se arrastran y **se CLAVAN a la
tonalidad del proyecto** (pitch automático por `keyDiffSemis`) además del
warp de BPM; "seguir acordes" los retranspone por la progresión.
Regenerar: `node scripts/gen-music-pack.mjs`.

### 🧭 Guía de acordes (UI) y Channel Rack
Con la Guía ON, el sello del piano roll solo ofrece los **acordes diatónicos**
de la tonalidad (I ii iii IV V vi vii°) y al arrastrar un acorde salta **por
grados** entre opciones compatibles; las notas sueltas se ajustan a la escala.
Nueva vista **🎛 Rack (F6)**: todos los instrumentos con sus 16 pasos por
compás, M/S, cambiar sample del sampler conservando las notas, y 🎹 abre el
roll de ese canal. Navegación: F5 Playlist · F6 Rack · F7 Roll · F8 Steps ·
F9 Mixer · Esc siempre te saca; rueda = zoom en el cursor, Shift+rueda viaja.

### 🔌 Plugins y presets
Reverb por **impulso importado** (`reverb.ir = ruta wav` de la biblioteca),
presets de canal exportables/importables (.bytgonfx.json), y chips de
afinación **Robótica / Natural / Sutil**.

### 🔑 Auth del agente
Además del Bearer de Firebase, el endpoint acepta `x-admin-token` /
`x-video-token` == `ADMIN_TOKEN|VIDEO_STUDIO_TOKEN` (para las tools locales).

## 🐉 v52 · MODO DIOS — armonía total, packs reales, master de plataforma

### 📚 Progresiones maestras (62 de la historia)
`{action:"progression_list", q?, genre?, mood?}` · `{action:"progression_suggest",
key, scale, contains_root?, genre?}` · op **`apply_progression`** `{id | roman:[…],
bars_per_chord?, repeat?}` → escribe `chords[]` EN LA TONALIDAD del proyecto con
**modo relativo automático** (axis sobre C#m se expande en E mayor). Tool:
`music_progressions` (listar/sugerir/aplicar). Estudio completo con notas:
`PROGRESIONES_MAESTRAS.md`; 12 MIDIs en `assets/music/pack/midi/`.

### 🧭 Camelot
`{action:"camelot", key|code}` → código 1A..12B + vecinos armónicos. En el
editor: panel 🧭 con rueda interactiva — clic construye progresión (con
audición), **drop de un sample sobre un sector lo guarda y lo reproduce YA
afinado a ese acorde**, sugerencias según tu último acorde, ✔ aplica al
proyecto. Botón **🧭→Progresión** en cualquier clip: continuo (followChords)
o **chop** (un clip clavado por acorde).

### 🧲 Catálogo instalable (instrumentos/packs reales)
`{action:"catalog_list"}` (curado en `assets/music/catalog.json`: Salamander
piano SFZ CC-BY, VSCO2 orquesta CC0, FreePats…) ·
`{action:"catalog_install", id|url, name?}` → jobId (descarga con progreso,
descomprime **zip y tar.xz**, instala en `music/samples/<name>/`) ·
`{action:"catalog_status", jobId}`. Tool: `music_catalog`. Panel 🧲 con barra
de progreso y entrada de URL directa. Docs: `FUENTES_SONIDO_LIBRE.md`.

### 🎹 SFZ = instrumentos multisampleados REALES
`{action:"sfz_parse", path}` → regiones (lokey/hikey/pitch_keycenter/vel).
En el editor, Rack → 🔁 → elige un `.sfz` de la Biblioteca: el sampler pasa a
multisampleo real por regiones **conservando las notas**; el render offline
precarga las regiones.

### 🏁 Master · 🎼 Editor vocal · UI dios
Panel 🏁: mide **LUFS BS.1770**, objetivo por plataforma (Spotify −14…Festival
−7), limitador suave y exporta `*-MASTER_xLUFS.wav`. Panel 🎼 en el clip:
segmentación **nota a nota** (autocorrelación con sub-muestra) + corrección
offline OLA que guarda un asset nuevo. UI: paleta **Ctrl+K** con todo, overflow
⋯ (los botones **nunca** desaparecen), ventanas flotantes con taskbar
(mixer ⧉ desacoplable), rail plegable ☰. Pack v2 PRO: 94 archivos
(Karplus-Strong, FM e-piano, supersaw, reverb FDN) + arps/pads/plucks/risers.
VST nativo: imposible en navegador — camino honesto y alternativas reales en
`PLUGINS_GRATIS_PRO.md`.

## 🛠 v52.1 · UI blindada · Fábrica reggae · Importador FL Studio

### Bugfix crítico (la "interfaz bloqueada")
Causa raíz encontrada con la suite de runtime real (`ui-runtime-test`, jsdom):
proyectos con canales sin `eq`/`filter`/… reventaban `applyRemoteProject` al
cargar → NINGÚN botón quedaba bindeado (mixer muerto, todo muerto).
**`normProjectJS/normChannelJS`** ahora normalizan cualquier proyecto con los
defaults canónicos al abrirlo: incurable → curado. Además: Ctrl+K funcionaba
solo fuera del bloque ctrl (movido dentro), el focus retardado de la paleta
atrapaba el foco (guard + blur), y Escape ahora se procesa ANTES del guard
isTyping (Esc siempre responde: suelta el campo, cierra historial/mixer/
selección/vista en cadena).

### 🏭 Fábrica de samples (de serie)
`assets/music/factory/` con **island-reggae** (89 wavs + 3 SFZ auto-generados)
y **rhythmix-reggae** (41 wavs con tonalidad en el nombre). `factory_index`
action → index.json con key/scale/bpm/cat parseados del nombre; el panel de
Librería los muestra en 🏭 y el drag **siembra assetsMeta** (se clavan a
tonalidad solos). Los wavs de FL venían con **Ogg embebido (formato 0x674F)**:
`fixOggWavBuf` los convierte a PCM automáticamente (también durante imports).
`scripts/build-sfz-from-notes.mjs` detecta el tono de cada nota wav y escribe
un SFZ real (island-piano.sfz: 26 regiones).

### 📥 Importador de proyectos FL Studio (.flp)
`{action:"flp_import", path:"music/samples/x.flp|.zip", name?}` → job:
descomprime, instala los wavs en la fábrica (con fix oggwav), corre
`scripts/flp2bytgon.py` (**pyflp**; requiere `pip install pyflp`; incluye shim
py3.12) y construye el proyecto: tempo, canales→instrumentos (samplers con
sample MAPEADO por nombre a fábrica; plugins nativos → synth Bytgon + aviso),
patrones con notas exactas (pos/len/pitch C5=60/vel/pan), playlist→pistas (o
secuencial si no hay). `{action:"flp_status", jobId}` → informe con avisos
honestos. UI: panel 🧲 → "📥 Importar proyecto FL". Tool: `music_flp_import`
(importar/estado/demo). HONESTIDAD: los VST/.dll no pueden ejecutarse en un
navegador; se importan las notas y el instrumento se recrea con los motores
Bytgon, avisándolo siempre.

### 🏝️ Demos instalables
`{action:"demo_install", id:"island_reggae"}` → clona
`assets/music/demos/island_reggae.json` como proyecto nuevo: one-drop 76bpm en
F con kick/cross-stick/hats de island, **skank con el piano SFZ real (26
regiones embebidas)**, bajo RhythmiX en F y acordes F–C–Dm–A#. Botón en 🧲 y
comando en la paleta.

### Suite nueva permanente
`ui-runtime-test.mjs`: el editor ejecutado de verdad (jsdom + polyfills
WebAudio/canvas/firebase/fetch-router): carga sin errores, mixer, vistas,
paleta, Rack con proyecto, Camelot 24 sectores, min/restore, packs+demo,
historial+Esc, CERO errores de interacción. `flp-test.mjs`: fixture .flp
binaria (IDs de evento reales de pyflp) → import e2e → asserts de notas
exactas → demo → tool.

## 🗂 v52.2 · Lecturas curadas · Acordes→MIDI directo · Hub de instrumentos

### Bugfixes de despliegue (los dos errores reportados)
1. **flp_import "archivo vacío"**: la lectura del repo usaba la Contents API en
   JSON (límite 1MB). Nuevo `ghReadRaw` con media-type **application/vnd.github.raw**
   → cualquier .flp/.zip grande se lee bien. 2. **"demo no encontrada" /
   fábrica muda**: `readJsonSmart` lee **disco-local-first** (cwd del server y
   ruta relativa al módulo) antes que GitHub → demos, factory/index.json y
   catalog.json funcionan nada más descomprimir el zip en el VPS, sin esperar
   al push. 3. **api/asset.js v52.2** (override): sirve DISCO LOCAL primero,
   añade prefijo `music/`, mimes de audio (wav/mp3/ogg/flac/mid/sfz) y usa RAW
   en el fallback GitHub → la fábrica y la biblioteca SUENAN al instante.
   Suite: `asset-test.mjs` (bytes reales, mimes, music/, anti-traversal).

### 🎹 Progresión → MIDI directo (Camelot y 📚)
`writeProgressionAsMidi(list, name)`: crea un patrón nuevo con las notas del
acorde (tríadas/7ªs desde CHORD_IVS_JS, octava C3) para el **instrumento
seleccionado** (sel.instrumentId, fallback al primero no-drums), añade el
**clip al final de la pista seleccionada en el playlist** y abre el Piano
Roll. Botones: **🎹 MIDI** en la rueda Camelot (usa tu progresión de chips) y
**🎹** por fila en el panel 📚 (expansión con modo relativo). "✔ Acordes"/"Usar"
siguen escribiendo la pista de acordes (guía armónica) — ahora ambas cosas.

### 🗂 Hub de instrumentos (F4)
Panel flotante con TODOS los instrumentos del proyecto: icono por tipo, canal,
sample/SFZ/wave e nº de notas. Por fila: **🎹** abre su Piano Roll (elige el
patrón con más notas suyas), **🎛** Rack, **📍** localiza su clip en el
Playlist (selecciona pista+clip), **🔁** selector inline de biblioteca+fábrica
(wav o **.sfz** → sfz_parse). **Drag&drop sobre la fila**: suelta un sample de
la Librería/🏭 (asset interno) **o un archivo de tu ordenador** (se sube a
music/samples/ y se aplica) → cambia el sonido conservando las notas. Botón 🗂
en topbar (overflow-safe), tecla **F4** y comandos en la paleta. Todo cubierto
por `ui-runtime-test` (patrón+notas+clip de Camelot/Progs, salto a roll, drop
que convierte synth→sampler).

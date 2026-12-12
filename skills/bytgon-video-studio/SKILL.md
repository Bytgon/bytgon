---
name: bytgon-video-studio
description: Editor de vídeo profesional operable por el agente con precisión milimétrica. Úsala cuando el usuario pida crear, montar o editar vídeos (redes sociales, películas, promos), cortar/mover/recortar clips, añadir textos, transiciones, keyframes, música, croma o exportar. Todo se hace por HTTP contra la API local del propio VPS (/api/video-projects y /api/video-assets); el usuario ve los cambios EN VIVO en /video-studio.html. Exporta a máxima calidad (FFmpeg y el motor del navegador dan el mismo resultado).
---

# Bytgon Video Studio — manual del agente 🐉🎬

Editor no lineal (NLE) completo integrado en este servidor. **Tú editas el mismo
proyecto que el humano ve en pantalla**: cada operación tuya aparece al instante
en su editor (`/video-studio.html?project=<id>`), y sus cambios te llegan al
volver a leer el proyecto.

- **Base local:** `http://127.0.0.1:4000` (el puerto del server.js del VPS).
- **Editor web:** `http://<host>/video-studio.html?project=<id>`
- **Token:** solo si el servidor define `VIDEO_STUDIO_TOKEN` o `ADMIN_TOKEN` →
  añade cabecera `x-video-token: <token>` (o `?token=`).
- Tiempos SIEMPRE en **segundos** con decimales (precisión de 1 ms: `5.033`).
- `tracks[0]` es la capa **superior** (se dibuja delante).

## Flujo típico (síguelo en este orden)

```bash
BASE=http://127.0.0.1:4000

# 1) Crear proyecto (o usar el id que te dé el usuario)
curl -s -X POST "$BASE/api/video-projects?action=create" \
  -H 'content-type: application/json' \
  -d '{"name":"Promo Tienda","width":1080,"height":1920,"fps":30}'
# → project.id, y los ids de las 3 pistas por defecto (Títulos/Vídeo 1/Audio 1)

# 2) Meter medios en la MEDIATECA (elige una vía):
#    a) archivo que ya está en el VPS (lo más común para ti):
curl -s -X POST "$BASE/api/video-assets?action=local" \
  -H 'content-type: application/json' \
  -d '{"path":"/opt/bytgon/assets/generated/escena1.mp4"}'
#    b) desde una URL pública:
curl -s -X POST "$BASE/api/video-assets?action=import" \
  -H 'content-type: application/json' -d '{"url":"https://…/video.mp4"}'
# → asset.id, duración, tamaño… (los proxies se generan solos en 2.º plano)

# 3) Adjuntar el asset al proyecto y montar (todo junto en UNA llamada ops):
curl -s -X POST "$BASE/api/video-projects?action=ops" \
  -H 'content-type: application/json' -d '{
  "id":"<PROJECT_ID>", "by":"bytgon",
  "ops":[
    {"op":"attach_asset","assetId":"<ASSET_ID>"},
    {"op":"add_clip","trackId":"<TRACK_VIDEO_ID>","assetId":"<ASSET_ID>","start":0}
  ]}'
# La respuesta incluye "summary": el estado completo del montaje en texto.

# 4) Ver el estado cuando lo necesites (barato en tokens):
curl -s "$BASE/api/video-projects?action=describe&id=<PROJECT_ID>"

# 5) Exportar
curl -s -X POST "$BASE/api/video-projects?action=render" \
  -H 'content-type: application/json' \
  -d '{"id":"<PROJECT_ID>","engine":"auto","crf":18}'
# → render.renderId
curl -s "$BASE/api/video-projects?action=render_status&renderId=<RID>"
# state: queued→preparing→rendering→encoding→done
# Al terminar: output.url y output.downloadUrl (sirven el MP4 con Range).
```

> **Regla de oro:** `attach_asset` ANTES de `add_clip`. Sin ficha del asset en
> el proyecto, `add_clip` falla a propósito (evita clips huérfanos).

## API de proyectos

| Método | Ruta | Descripción |
|---|---|---|
| GET | `?action=list` | Lista de proyectos |
| GET | `?id=P` (`&brief=1`) | Proyecto completo (o resumen) |
| GET | `?action=describe&id=P` | **Resumen legible del montaje** (úsalo mucho) |
| GET | `?action=events&id=P` | SSE de cambios (para UIs) |
| POST | `?action=create` | `{name,width,height,fps}` |
| POST | `?action=ops` | `{id, ops:[…], ifRev?, return?, by?}` ← **tu herramienta principal** |
| POST | `?action=save` | Guardar documento completo (lo usa la UI) |
| POST | `?action=duplicate` / `?action=delete` | `{id}` |
| POST | `?action=render` | Lanzar exportación (ver abajo) |
| GET | `?action=render_status&renderId=R` | Progreso + logTail |
| GET | `?action=renders&id=P` | Historial |
| GET | `?action=render_file&renderId=R(&download=1)` | Stream del resultado |
| POST | `?action=render_cancel` | `{renderId}` |

- `ops` acepta hasta **200 operaciones por llamada**; responde por-op:
  `results:[{i,op,ok,…}|{ok:false,error}]` + `rev` + `duration` + `summary`.
- `return:"project"` devuelve el JSON completo (gasta más tokens; normalmente
  te basta el `summary`).
- **Control de concurrencia:** pasa `ifRev` (la rev que conoces). Si el humano
  guardó entre medias recibes **409** con la rev actual → relee con
  `describe`/`?id=` y reintenta.

## API de mediateca (`/api/video-assets`)

| Método | Ruta | Descripción |
|---|---|---|
| GET | *(sin params)* | Listar assets |
| GET | `?action=status&id=A` | Estado de proxies (`pending/building/ready`) |
| GET | `?id=A&file=original|proxy|poster|filmstrip|waveform` | Stream (Range) |
| POST | *(body binario)* | Subida cruda; cabecera `x-filename: nombre.mp4` |
| POST | `?action=local` | `{path:"/ruta/absoluta/en/el/VPS", name?}` ← **tu vía habitual** |
| POST | `?action=import` | `{url}` descarga de internet |
| POST | `?action=b64` | `{name,data}` ficheros pequeños (<64 MB) |
| POST | `?action=reanalyze` / `rename` / `delete` | `{id,…}` |

Los derivados (proxy ≤480p, póster, filmstrip, waveform) se generan solos; no
hace falta esperarlos para montar ni para renderizar (usan el original).

## El formato de proyecto (bvs-2), en corto

```jsonc
{
  "settings": { "width":1080, "height":1920, "fps":30, "background":"#000000",
                "durationMode":"auto"|"fixed", "fixedDuration":60 },
  "assets":  [ { "id","name","type","ext","duration","width","height","hasAudio" } ],
  "tracks":  [ { "id","kind":"video|audio|text|overlay","name",
                 "muted","hidden","locked","volume", "clips":[Clip] } ],
  "markers": [ { "id","t","label" } ]
}
```

**Clip de medios** (`video|image|audio`): `assetId, start, duration, in`
(punto de entrada en el original, seg), `speed` (0.1–8), `volume, muted,
fadeIn, fadeOut`, `fit: cover|contain|stretch`,
`transform:{x,y,scale,rotation,opacity}` (x/y en **px desde el centro** del
lienzo), `crop:{left,top,right,bottom}` (fracciones 0–0.49 del original),
`filters:{brightness,contrast,saturation(-1..1),hue(±180),blur(px),grayscale,sepia}`,
`chroma:{color,similarity,smoothness}|null`,
`keyframes:{prop:[{t,v,ease}]}` (t **relativo al inicio del clip**; props:
`x,y,scale,rotation,opacity,volume`; ease `linear|easeIn|easeOut|easeInOut`),
`transition:{type,duration}|null` → transición **de entrada** desde el clip
anterior de la misma pista (`fade dissolve slideleft slideright slideup
slidedown wipeleft wiperight zoom`).

**Clip de texto**: `text` (usa `\n` para líneas), `style:{fontFamily,fontSize,
color,bold,italic,align,letterSpacing,lineHeight,maxWidth,shadow,stroke,
background:{color,opacity,paddingX,paddingY,radius}}`,
`animation:{in,out,inDuration,outDuration}` con tipos
`none fade fadeup fadedown pop slideleft slideright typewriter wordfade blur`.

**Clip de forma**: `shape:"rect"|"circle"`, `size:{w,h}`,
`style:{fill,radius,stroke}`.

## Catálogo de operaciones (`op`)

**Proyecto** · `rename{name}` · `set_settings{patch}`
**Pistas** · `add_track{kind,name,index}` · `remove_track{trackId}` ·
`move_track{trackId,index}` · `set_track{trackId,patch}` · `clear_track{trackId}`
**Crear clips** · `attach_asset{assetId}` · `detach_asset{assetId}` ·
`add_clip{trackId,assetId,start,in?,duration?,onOverlap?}` ·
`add_text{trackId?,text,start,duration,style?,animation?,x?,y?}` ·
`add_shape{trackId?,shape,start,duration,size?,style?,x?,y?}`
**Tiempo** · `remove_clip{clipId}` · `ripple_delete{clipId}` ·
`move_clip{clipId,start?,trackId?,onOverlap?}` ·
`trim_clip{clipId, edge:"start"|"end", to}` *(o `{in,duration}` absolutos)* ·
`split_clip{clipId,at}` · `slip_clip{clipId,by}` ·
`duplicate_clip{clipId,start?,trackId?}` · `close_gaps{trackId}` ·
`insert_gap{trackId,at,duration}`
**Propiedades** · `set_clip{clipId,patch}` (parche profundo) ·
`set_speed{clipId,speed,keepDuration?}` · `set_volume{clipId,volume?,muted?}` ·
`set_fade{clipId,fadeIn?,fadeOut?}` · `set_transform{clipId,patch}` ·
`set_filters{clipId,patch}` · `set_crop{clipId,patch}` ·
`set_chroma{clipId,enabled,color,similarity,smoothness}` · `set_fit{clipId,fit}` ·
`set_text{clipId,text?,style?,animation?}` ·
`set_transition{clipId,type,duration}` · `clear_transition{clipId}`
**Keyframes** · `set_keyframes{clipId,prop,frames:[{t,v,ease}]}` ·
`add_keyframe{clipId,prop,t,v,ease?}` · `remove_keyframe{clipId,prop,t}` ·
`clear_keyframes{clipId,prop?}`
**Marcadores** · `add_marker{t,label}` · `remove_marker{markerId}`

`onOverlap`: `"overwrite"` (defecto: recorta lo que hay debajo),
`"push"` (desplaza lo posterior), `"allow"` (permite solape).

## Exportación (render)

```jsonc
POST ?action=render
{ "id":"…", "engine":"auto"|"ffmpeg"|"browser",
  "width"?, "height"?, "fps"?, "scale"? (0.1–1),
  "crf"? (18 = alta calidad; 23 estándar; 28 ligera),
  "preset"? ("veryfast"…"slow", solo ffmpeg),
  "format":"mp4"|"webm"|"gif", "range":{"start","end"}?, "name"? }
```

Motores: `auto` (por defecto: elige el mejor para el proyecto), `ffmpeg` (el más rápido) y `browser` (el compositor del
editor en un Chromium del servidor). Dan los mismos fotogramas; si uno falla, el servidor reintenta con el otro y lo avisa.

El worker corre **desconectado** del request: puedes cerrar la sesión y
consultar `render_status` más tarde (o programarlo con tu scheduler). Estados:
`queued → preparing → rendering → encoding → done`
(o `error`/`cancelled`, con `message` y `logTail`).

## Recetas exprés

**Montaje 9:16 con música y rótulo**
```json
{"ops":[
 {"op":"attach_asset","assetId":"A1"},{"op":"attach_asset","assetId":"MUS"},
 {"op":"add_clip","trackId":"TV","assetId":"A1","start":0},
 {"op":"add_clip","trackId":"TA","assetId":"MUS","start":0,"duration":15},
 {"op":"set_fade","clipId":"<musClip>","fadeOut":1.2},
 {"op":"add_text","text":"OFERTA HOY","start":0.4,"duration":2.5,
  "style":{"fontSize":110,"color":"#FFD34D"},
  "animation":{"in":"pop","out":"fade","inDuration":0.5}}
]}
```

**Ken Burns sobre una foto (zoom + paneo con keyframes)**
```json
{"ops":[
 {"op":"add_clip","trackId":"TV","assetId":"FOTO","start":0,"duration":6},
 {"op":"set_keyframes","clipId":"C","prop":"scale",
  "frames":[{"t":0,"v":1.0,"ease":"easeInOut"},{"t":6,"v":1.18}]},
 {"op":"set_keyframes","clipId":"C","prop":"x",
  "frames":[{"t":0,"v":-40},{"t":6,"v":40}]}
]}
```

**Cortar lo aburrido y cerrar el hueco**
```json
{"ops":[
 {"op":"split_clip","clipId":"C1","at":12.4},
 {"op":"split_clip","clipId":"C1","at":8.75},
 {"op":"ripple_delete","clipId":"<trozoCentral>"}
]}
```
*(split devuelve `left`/`right`: el trozo central es el `right` del primer corte).* 

**Crossfade entre dos clips a tope**
```json
{"ops":[{"op":"set_transition","clipId":"<clipEntrante>","type":"fade","duration":0.6}]}
```

**Subtítulos sincronizados** → un `add_text` por frase con `start/duration`
exactos y `style:{fontSize:56,background:{color:"#000000","opacity":0.65,
"paddingX":22,"paddingY":10,"radius":10}}`, `animation:{in:"fade",out:"fade",
inDuration:0.15,outDuration:0.15}`, `y` positivo para bajarlos (p. ej. `y:640`
en 1080×1920).

## Trabajo en vivo con el humano

- Comparte SIEMPRE el enlace: `http://<host>/video-studio.html?project=<id>`.
- Sus ediciones suben `rev`; usa `ifRev` y trata el 409 releyendo (`describe`).
- Cada llamada `ops` tuya queda registrada (campo `by`) y el humano la ve en su
  panel 🐉 "Actividad".

## Errores comunes

- `asset no está en el proyecto` → te faltó `attach_asset`.
- `pista no encontrada` → toma los `trackId` reales del `describe`/creación.
- 409 → relee y reintenta con la nueva `rev`.
- `token requerido` → añade `x-video-token`.

## 🪄 Subtítulos automáticos (v1.1)

Transcribe la voz con tiempos **por palabra** y coloca los subtítulos como
clips de texto karaoke sobre una pista "Subtítulos". Endpoint:
`/api/video-subtitles`.

### Flujo en 2 llamadas

```bash
# 1) Transcribir el AUDIO de un clip de la línea de tiempo (recomendado):
curl -s -X POST "$BASE/api/video-subtitles?action=transcribe" \
  -H 'content-type: application/json' \
  -d '{"projectId":"<PID>","clipId":"<CLIP_DE_VIDEO>","language":"es"}'
# → {jobId}. También vale {"assetId":"<ASSET>"} para el archivo entero.

#    Espera (poll cada 1-2 s):
curl -s "$BASE/api/video-subtitles?action=status&jobId=<JOB>"
# state: queued→extracting→transcribing→done (words[], text, language)
# Se CACHEA por asset+idioma: repetir es instantáneo.

# 2) Aplicar una plantilla (segmenta, estiliza y crea los clips):
curl -s -X POST "$BASE/api/video-subtitles?action=apply" \
  -H 'content-type: application/json' -d '{
  "projectId":"<PID>", "jobId":"<JOB>", "templateId":"impacto",
  "clipId":"<CLIP_DE_VIDEO>",
  "overrides":{"yFactor":0.2,"sizeScale":1,"uppercase":true}
}'
# → {added, trackId, summary}. Crea/reemplaza la pista "Subtítulos" (índice 0)
#   y mapea los tiempos del audio original a la línea de tiempo respetando
#   in/velocidad del clip. replace:false para añadir sin borrar.
```

### Plantillas (`templateId`)

`impacto` 💥 (Anton MAYÚSCULAS, palabra activa amarilla latiendo) ·
`beast-box` 📦 (caja amarilla saltarina) · `neon` 🌈 (karaoke cian, resto en
penumbra) · `saltarin` 🦘 (palabras rebotan al aparecer) · `limpio` 🎬 (caja
oscura profesional) · `condensado` 🗼 (Bebas, activa roja creciendo) ·
`marcador` 🖍 (rotulador con subrayado rosa) · `maquina` ⌨️ (monoespaciada
tecleada) · `cine` 🎞 (serif elegante) · `gradiente` 🍭 (caja violeta→rosa,
pop palabra a palabra).

Catálogo completo con estilos: `GET ?action=templates`. Re-segmentar a mano:
`POST ?action=segment {words, templateId|options}`.

### Motores de voz→texto (`GET ?action=engines`)

Orden de autodetección: **whisper.cpp local** → **Groq** (`GROQ_API_KEY`,
whisper-large-v3-turbo, rapidísimo) → **OpenAI** (`OPENAI_API_KEY`,
whisper-1) → **Python** (faster-whisper). Basta con UNA opción. Instalar
whisper.cpp en el VPS (offline, sin claves):

```bash
apt-get install -y build-essential cmake git ffmpeg
git clone https://github.com/ggml-org/whisper.cpp /opt/whisper.cpp
cd /opt/whisper.cpp && cmake -B build && cmake --build build -j --config Release
bash ./models/download-ggml-model.sh small   # ~460 MB, multilingüe
```
(Se autodetecta en `/opt/whisper.cpp`; forzable con `WHISPER_CPP_BIN` y
`WHISPER_MODEL`.)

### Edición fina de subtítulos (ops)

Cada frase es un clip de texto normal con extras:
`words:[{w,s,e}]` (relativos al clip), `animation.word`
(`none|karaoke|karaoke-box|grow|underline|pop-in|bounce-in`) y en `style`:
`textTransform:"uppercase"`, `activeColor`, `activeBg`, `activeScale`,
`inactiveOpacity`.

- `add_subtitle {trackId?,text,start,duration,words,style?,animation?,template?}`
- `set_words {clipId, words}` · `set_text` re-reparte los tiempos si cambias
  el texto · `set_clip {patch:{words:…}}` también vale.
- Karaoke por palabra se ve en la previsualización y en la exportación (FFmpeg lo
  dibuja con libass), con las mismas tipografías del pack `fonts/`.

Herramienta lista: **video_studio_auto_subtitles** hace transcribe→espera→
apply en una sola llamada.

## ⚙️ v1.2 · Proveedores voz→texto, editor de subtítulos y fidelidad total

### Elegir motor/modelo/claves (estilo Nexus) — `/api/video-subtitles`
```bash
GET  ?action=engines            # lista ordenada por preferencia + config
GET  ?action=config             # config actual (claves enmascaradas)
POST ?action=config             # {preferred:'groq'|''(auto), order:[...],
                                #  models:{groq:'whisper-large-v3-turbo'|'whisper-large-v3', openai:'whisper-1'},
                                #  keys:{groq:'gsk_…', openai:''}}   ('' borra la clave del Studio)
```
Prioridad de claves: **las guardadas en el Studio** → variables de entorno con
la convención del Nexus de Bytgon (`GROQ_API_KEY`, `OPENAI_API_KEY`).

### Instaladores integrados (¡un clic / una llamada!)
```bash
POST ?action=install {"what":"faster-whisper"}                    # pip
POST ?action=install {"what":"whisper-cpp","model":"small"}       # binario+modelo
# → {jobId}; progreso y log en vivo con GET ?action=status&jobId=…
```
En **Windows** whisper-cpp descarga el binario oficial de GitHub Releases;
en **Linux/macOS** clona y compila con cmake (si faltan herramientas, el error
te da el `apt-get install …` exacto). El modelo baja de Hugging Face con
porcentaje. faster-whisper usa pip (con reintento `--break-system-packages`).
Todo queda en `<DATA>/whisper.cpp` y `<DATA>/subs-config.json`. La pestaña
**Subs** del editor tiene este mismo panel con botones ⬇ Instalar.

### Fidelidad de exportación
El motor **FFmpeg** ahora quema los textos con **libass (.ass)**: mismas
tipografías, cajas, bordes, sombras, MAYÚSCULAS, posición exacta y **las
mismas animaciones por palabra** (karaoke, grow, underline, pop-in,
bounce-in…). Es decir: la exportación se ve igual que el visor. FFmpeg exporta a
CRF 18 por defecto = sin pérdida visual. `BVS_TEXT_ENGINE=drawtext` fuerza el
motor antiguo si hiciera falta.

### Editor de subtítulos (✏️)
Pestaña Subs → "✏️ Editar subtítulos" (o botón en el inspector de cualquier
frase): lista de todas las frases con edición de texto en línea (los tiempos
por palabra se recolocan solos), clic en el tiempo para saltar, borrar/añadir
frases, y panel derecho que aplica EN VIVO a toda la pista: plantilla,
animación de palabra, colores, tamaño, posición Y, escala activa, opacidad de
inactivas. La frase sonando se resalta durante la reproducción.

### Arrastre inteligente
Arrastra un vídeo (de la mediateca o desde tu ordenador) **al visor**: se sube
si hace falta y se pega automáticamente al final de la última pista de vídeo
usada. Si el proyecto está virgen, el primer vídeo **configura solo** el
proyecto a sus dimensiones y fps exactos (sin perder calidad) — también al
soltarlo en la línea de tiempo o con doble clic.

Herramienta del agente: **video_studio_stt** (estado / preferir / modelo /
clave / instalar).

## ✨ v1.3 · Magia, controles PRO y 18 plantillas

### 🤫 Cortar silencios (auto-edición)
```bash
POST /api/video-projects?action=detect_silences {"id":"p…","clipId":"c…","noiseDb":-32,"minDur":0.45}
  → {silences:[{start,end}…]}   # en segundos de la LÍNEA DE TIEMPO
POST /api/video-projects?action=cut_silences {"id":"p…","clipId":"c…","padding":0.06,"minKeep":0.25}
  → {cut, saved, clips:[ids]}   # trocea, tira los silencios y COMPACTA
```
El clip se reconstruye en trozos "con voz" pegados entre sí, y los clips
posteriores de esa pista se desplazan (ripple). `padding` deja aire en cada
corte; `minKeep` descarta trocitos ínfimos. Ideal para vlogs y talking heads.

### ❄️ Congelar fotograma
```bash
POST /api/video-projects?action=freeze {"id":"p…","clipId":"c…","t":3.2,"duration":2}
```
Extrae el fotograma exacto como asset PNG (aparece en la mediateca como
"❄️ …"), parte el clip en `t` e inserta la imagen empujando lo que sigue.
Copia el transform del clip para que el plano no salte.

### 🎙 Separar audio · 🔖 marcadores (ops nuevas de `action=ops`)
```json
{"op":"detach_audio","clipId":"c…"}          → audio a su pista, vídeo en silencio
{"op":"add_marker","t":12.5,"label":"Gancho","color":"#F6B84B"}
{"op":"delete_marker","markerId":"m…"}
```
Los marcadores salen en `describeProject` (línea `MARCADORES:`), se pintan en
la regla del editor (tecla **M** para añadir, **Alt+clic** para borrar).

### ⬇ Exportar subtítulos
```bash
GET /api/video-subtitles?action=export&projectId=p…&format=srt   # o vtt
```
Descarga la pista de subtítulos como `.srt`/`.vtt` estándar (botones ⬇ SRT /
⬇ VTT en el editor de subtítulos).

### 🎛 Controles PRO de texto — paridad total
El inspector (una frase) y el editor de subtítulos (toda la pista) usan ahora
**exactamente el mismo panel**: fuente del pack, tamaño, negrita/cursiva,
color, alineación, espaciado, MAYÚSCULAS, **trazo** (grosor+color), **sombra**
(desenfoque, distancia, color, intensidad), **caja de fondo** (color, opacidad,
relleno, radio), animación de palabra + colores/escala/opacidad del karaoke y
animación de frase con duraciones. Todo con deslizadores en vivo, y todo se
exporta idéntico en los dos motores (FFmpeg con libass y el navegador).

### 🎬 8 plantillas nuevas (18 en total)
`gigante` 🗯 (UNA palabra enorme por pantalla) · `inverso` ⬛ (caja blanca
palabra activa) · `fuego` 🔥 · `dorado` 🏆 · `contorno` 🫥 (letras huecas que
se rellenan al hablar) · `comic` 💥 · `suave` 🌸 · `noticiero` 📰 (banda roja).

### Looks de color con un clic
Selector "Look" en clips de vídeo/imagen: Cine cálido, Frío, Vintage, B/N,
Vívido, Noche, Suave — presets sobre `filters`, idénticos en ambos motores.

## 🎞 v1.4 · Visor manipulable e instalador blindado

### 🖐 Visor manipulable
Clic sobre un clip en el visor lo selecciona; arrástralo para moverlo (si
tiene keyframes de posición, se desplazan con él); tiradores en las esquinas
para escalar; **doble clic** alterna encaje Cubrir↔Contener. Los vídeos de
tamaño distinto al lienzo entran por defecto en **cover** (sin bordes negros)
en el visor y en la exportación por igual.

### Estilos de subtítulo (remate)
Nuevos controles compartidos: **Distancia X** de sombra e **Interlínea**; y en
el inspector, selector de **plantilla por frase**. El trazo en FFmpeg/ASS usa
ahora exactamente la mitad del grosor CSS → borde idéntico entre motores.

### Instalador voz→texto blindado
Python se detecta como `python3`/`python`/`py -3` y repara pip con
`ensurepip`; whisper.cpp en Windows cae a **enlace directo** si la API de
GitHub falla (límite de peticiones) y a **PowerShell Expand-Archive** si no
hay tar; es **idempotente** (si el binario ya está, instala solo lo que falte,
p.ej. el modelo); y en Linux como **root** instala él mismo
build-essential/cmake/git con apt-get.

## 🛡 v1.5 · Historial de revisiones, deshacer indestructible y zoom sin límites

### 🕘 Historial de movimientos + volver a cualquier punto
Cada guardado (tuyo o del usuario) queda registrado con quién y qué:
```bash
POST /api/video-projects?action=history {"id":"p…"}
  → {rev, history:[{rev,at,by,note,restorable}…]}   # más reciente primero
POST /api/video-projects?action=restore {"id":"p…","rev":42,"by":"bytgon"}
  → restaura ese momento EXACTO como movimiento nuevo (nada se pierde)
```
El servidor guarda una instantánea completa de las últimas **80 revisiones**
(`<DATA>/projects/<id>.revs/`). Bytgon puede deshacer cualquier cosa —suya o
del usuario— restaurando la revisión anterior. En el editor: botón **🕘** en
la cabecera con la lista (🧑 usuario · 🐉 Bytgon · ↩ restauraciones) y
"↩ Volver aquí".

### Deshacer/rehacer arreglado de raíz
El fallo: los snapshots locales guardaban la revisión antigua → al deshacer,
el guardado chocaba en 409 y la recarga revertía el deshacer (por eso los
marcadores parecían imborrables). Ahora la revisión **nunca retrocede** al
restaurar snapshots, el guardado en 409 **reintenta una vez sobre la última
revisión (manda el usuario)**, los eventos SSE atrasados/propios se ignoran y
las recargas remotas conservan selección, tiempo y scroll.

### Zoom de la línea de tiempo sin límites
Rango **0.2 → 5000 px/s** con deslizador logarítmico junto a −/＋: de ver un
proyecto de horas entero (pistas diminutas) a examinar cada corte fotograma a
fotograma. La regla ahora es **virtual** (dibuja solo el viewport, pegada a la
izquierda) → fluida a cualquier ancho. Ajustar todo: botón ⤢, tecla **F** o
clic en la cifra del zoom. Ctrl+rueda hace zoom en el punto del cursor.

### Selección, copiar y timecode editable
El texto de paneles, avisos, historial y logs ya se puede **seleccionar y
copiar** (errores incluidos). El timecode grande: **clic para escribir** un
tiempo (`90`, `1:30`, `0:01:30.5`) y saltar, y botón **📋** para copiarlo.

## 🎚 v1.6 · Voz/música, clips vinculados, multiselección y 11 motions

### 🎤 Laboratorio de audio (tool `video_studio_audio`)
```bash
GET  /api/video-audio?action=engines            # karaoke (ffmpeg, ya) · demucs (IA)
POST /api/video-audio?action=separate {assetId | projectId+clipId, mode}
  mode=karaoke → 1 asset 🎼 música sin voz (cancelación de fase, instantáneo)
  mode=stems   → 2 assets 🎤 voz + 🎼 música (IA demucs; instala con action=install)
GET  /api/video-audio?action=status&jobId=…     # progreso/log
```
La tool espera el trabajo y devuelve los `assetId` creados. Para **quitar la
música** de un vídeo: `detach_audio` al clip → borra el clip de audio → añade
el asset 🎤 voz en la pista de audio → `set_link` con ambos.

### 🔗 Clips vinculados
`detach_audio` ahora deja vídeo y audio **vinculados** (comparten `link` y en
el editor se mueven juntos). Op `set_link`:
`{op:'set_link', clipIds:[a,b]}` vincula · `{op:'set_link', clipId, link:null}`
desvincula el grupo entero. `describe` marca 🔗 en los clips vinculados.

### 👥 Multiselección (editor)
Shift+clic añade/quita; **arrastrar en zona vacía** dibuja un marco que
selecciona todo lo que toca; arrastrar un clip mueve el grupo (más sus
vinculados); Supr elimina el grupo; panel de grupo con 🔗 Vincular /
⛓ Desvincular / 🗑.

### 🖱 Navegación
Rueda = **zoom donde apunta el ratón** · Shift+rueda (o gesto ↔ del trackpad)
= viajar por la línea de tiempo · Alt+rueda = subir/bajar pistas. Al acercar,
la regla dibuja **cada fotograma** (ticks y números :ff) y el imán ajusta los
arrastres al fotograma exacto.

### 🔀 Transiciones (UI)
Ambos motores ya renderizaban `clip.transition {type,duration}`; ahora el
inspector muestra el selector cuando el clip está pegado al anterior. Tipos:
fade, dissolve, zoom, slideleft/right/up/down, wipeleft/right. Por ops:
`set_clip {patch:{transition:{type:'fade',duration:0.6}}}`.


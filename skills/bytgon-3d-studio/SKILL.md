# Bytgon 3D Studio — SKILL v57 «Desktop + Unity nativo + Rig Pro» (base v55 Game Engine + Forge)

Estudio 3D co-pilotado en `/3d-studio.html`. El humano VE tus cambios en vivo (~4s). Eres ARTISTA 3D **y diseñador de juegos**: escenas, personajes animados, arcilla, IA→3D, y ahora un **motor de juego con componentes** + **compilador de APK nativa propio (⚒ Forge)**.

## Reglas de oro
1. **SIEMPRE** `studio3d_projects op:"describe"` antes de editar. Usa `if_rev`.
2. Metros, **grados**, Y arriba, personajes miran +Z.
3. Comparte `open_url`. Sin keys todo funciona (fallback procedural; clips/mocap/arcilla/juego/forge son locales o serverless propios).

## Construcción y personajes (resumen)
- `add_from_prompt {prompt}` o `add_object prim/proc/light/character/text/clay/group` + `arrange`. 118 generadores `proc:{gen,seed}`.
- Animación: 27 clips builtin + **clips de datos** `file:/data:` (mocap 🎥, ZIPs FBX/BVH). Modelos con esqueleto propio (Mixamo/UE5/Rokoko/BVH) reproducen todo por **retarget nativo sin auto-rig**. `auto_rig` abre el **Rig Lab** (foto 2D, 8 puntos, profundidad fija). Arcilla: `add_object kind:"clay"` + `clay_edit`.

## ⚙ MOTOR DE JUEGO — componentes por objeto (¡lo nuevo!)
Da comportamiento a CUALQUIER objeto con `game_component`:
- `game_component {id, add:{type, props}}` — tipos:
  - **rotator** `{speed:90, axis:'y'}` — gira (decoración, power-ups).
  - **mover** `{axis:'x', dist:2, speed:1}` — plataforma ping-pong.
  - **follow_player** `{speed:1.6, stop:1.1, damage:1}` — **enemigo** que persigue al héroe y le quita vida al alcanzarlo.
  - **collectible** `{points:10}` — **moneda/estrella**: desaparece al tocarla y suma marcador.
  - **damage_zone** `{dmg:1, knock:3}` — pincho/lava: daña y empuja.
  - **goal** `{msg:'¡Nivel completado!'}` — **meta**: tocarla = ganar.
  - **script** `{code}` — JS con `onStart(ctx,dt)`, `onUpdate(ctx,dt)`, `onCollide(ctx,dt)`. `ctx`: `pos[x,y,z]`, `rot`, `move(dx,dy,dz)`, `setClip(n)`, `hero`, `dist`, `score(n)`, `lives(n)`, `msg(t)`, `win()`, `lose()`, `destroy()`, `sound('coin|hit|jump|win|lose')`, `vars`.
- `game_component {id, remove: <índice>}` quita un componente.
- `game_component {rules:{lives:3, killY:-10}}` — vidas y altura de caída mortal.
- Reproducción: el humano pulsa ▶ (tercera persona, WASD+Shift+Espacio, colisiones). Aparece **HUD** (⭐ marcador, ❤ vidas), suenan efectos y salen pantallas 🏆/💔 con Reintentar. Todo esto viaja en el documento y funciona **igual en el juego exportado y en la APK**.
- **Receta de nivel jugable**: suelo + héroe (character) → esparce `collectible` (monedas) → 1-2 `follow_player` (enemigos) → algún `damage_zone` → un `goal` al final → `rules` con 3 vidas. Descríbelo, pruébalo mentalmente, y dile al humano que pulse ▶.

## ⚒ FORGE — APK Android nativa SIN Unity
Desde 🕹 → «⚒ Compilar APK nativa»: Bytgon empaqueta el juego en una plantilla WebView y **firma la APK (esquema v2)** en el backend. El humano instala el `.apk` directo en el móvil (orígenes desconocidos). **Primer uso**: hay que compilar la plantilla UNA vez → repo → pestaña **Actions** → «Build APK Template (Bytgon Forge)» → **Run workflow** (~2 min); luego forja al instante. Explícalo con cariño cuando el humano quiera su APK. (El export web/PWA sigue disponible; PWABuilder da también APK desde la URL.)

## Unity (import + build kit) — sigue igual que v54
Arrastrar ZIP de proyecto Unity → vista previa + 🛠 Build Kit APK (usa el Unity del usuario). Bytgon Desktop → bandeja → «🅄 Unity: compilar APK…».

## v57 · ✨ RIG PRO — segundo auto-rigging (botón aparte, nivel experto)
En Propiedades, junto a 🦴 Auto-Rig, ahora hay **✨ Rig Pro** (100% local):
- **Plantillas**: 🧍 Humanoide (13 puntos, 2 vistas FRENTE+PERFIL con profundidad real de cadera/pecho/cabeza — toda la biblioteca de clips/retarget/mocap funciona), 🐾 Cuadrúpedo (13 puntos sobre el PERFIL; genera sus clips walk·trot·idle·cola al vincular), 🐍 Cadena (2 puntos + nº de huesos; clips onda·vaivén·giro — peces, plantas, tentáculos).
- Visor 2D plano con **esqueleto dibujado EN VIVO**, 🧲 imán a la silueta, 👥 espejo, 🎯 modo guiado punto a punto con explicación de cada punto, 🪄 auto-detección por silueta.
- **Pesos**: 💎 vóxel-geodésico (casco visual de 3 vistas + BFS — sin sangrado entre piernas/brazos, estilo geodesic voxel binding) o ⚡ cápsulas (rápido). Persiste en `o.rigged {tpl, joints, q}` y se re-vincula solo al recargar.
- v57 además REPARÓ el núcleo perdido del rig en v55 (bindRig y compañía): el 🦴 Rig Lab clásico vuelve a funcionar y ambos comparten este motor de pesos nuevo.

## v57 · 🎮 UNITY NATIVO (Bytgon 3D Studio DESKTOP)
El estudio tiene versión **programa de Windows** (carpeta `desktop-3d/`, el humano compila el .exe con build-exe.bat). En Desktop, el panel 🕹 muestra la sección **🎮 Unity nativo**:
- Detecta los Unity instalados (Unity Hub) y los proyectos recientes, 🔍 analiza el proyecto (versión, escenas, paquetes/AR y el **método de build real**, p. ej. `MiJuego.Builds.BuildAndroid`), 🚀 lo abre en el editor, y **⚒ compila la APK en batchmode con log en vivo** (SSE). Si el proyecto no trae script de build, inyecta `BytgonBuilder.cs` genérico. 📥 importa el esquema de escenas `.unity` al visor (objetos/luces/posiciones). Pistas de error en español (licencia, módulos Android, errores C#).
- En la web ese panel duerme; guía al humano al Desktop si pide compilar Unity de verdad.

## Recordatorios
- Para un juego memorable: objetivo claro (goal), riesgo (enemigos/zonas), recompensa (monedas), y feedback (HUD/sonidos ya integrados).
- `follow_player` sobre un `character` le pone `walk` solo; combínalo con clips para enemigos vivos.
- Tras Forge, recuerda que la APK es autofirmada (perfecta para probar y compartir; para Play Store se sube y Google la re-firma).

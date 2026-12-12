# Instaladores de Bytgon

[English](README.md) · **Español**

Bytgon se instala igual en un servidor que en tu ordenador: es la misma semilla. Lo que cambia es **quién lo arranca y quién llega
a su puerta**.

| Dónde | Una línea | Qué deja |
|---|---|---|
| **Linux y macOS** (tu usuario, sin administrador) | `curl -fsSL https://bytgon.com/instalar.sh \| bash` | `~/Bytgon` |
| **Windows 10 y 11** (PowerShell, sin administrador) | `irm https://bytgon.com/instalar.ps1 \| iex` | `%LOCALAPPDATA%\Bytgon` |
| **Windows 10 y 11** (símbolo del sistema —cmd—, sin PowerShell) | `curl -fsSL https://bytgon.com/instalar.cmd -o "%TEMP%\bytgon-instalar.cmd" && "%TEMP%\bytgon-instalar.cmd"` | lo mismo |
| **Servidor o VPS** (root) | `curl -fsSL https://bytgon.com/instalar.sh \| sudo bash` | `/opt/bytgon`, servicio, nginx, HTTPS |
| **Android** (Termux, de F-Droid) | `curl -fsSL https://bytgon.com/instalar-termux.sh \| bash` | `~/Bytgon` dentro de Termux |
| **iPhone y iPad** | no se instala: se usa uno alojado | ver `IPHONE.md` |
| **Desde una copia del código** | `bash instaladores/instalar.sh` (en Windows: `instaladores\instalar.cmd`) | usa esa carpeta |

Todos comprueban la huella (SHA-256) de lo que descargan, se pueden volver a lanzar las veces que haga falta y **nunca pisan tus
datos ni tu `.env`**. Con `--probar` (en Windows: `$env:BYTGON_PROBAR = '1'` en PowerShell, o `--probar` detrás de
`bytgon-instalar.cmd"` en el símbolo del sistema) miran tu equipo y dicen qué harían, sin cambiar nada. Lo primero que dicen es
**qué Bytgon van a instalar** (su versión); lo último, **cómo abrirlo, pararlo y desinstalarlo**, con la orden exacta de tu equipo.

**De dónde baja cada cosa.** Bytgon (la semilla), de `bytgon.com` (`/api/semilla`). Node.js, solo si tu equipo no tiene uno válido,
de `nodejs.org` (con su huella). Las dos dependencias opcionales de vídeo, del registro de npm (`ffmpeg-static` baja su binario de
GitHub; con `--ligero` no se baja nada de eso). En Termux, Node y las herramientas vienen de los repositorios de Termux.

**Idioma.** Los instaladores hablan español o inglés. Siguen, por este orden: `--idioma es|en` (en PowerShell, `$env:BYTGON_IDIOMA`),
`?lang=es|en` en la dirección que pegas (`…/instalar.sh?lang=es`) y el idioma de tu sistema. Lo elegido queda en el `.env` de la
instalación como `BYTGON_LANG`, y la interfaz de Bytgon empieza en ese idioma.

## En tu ordenador

```
~/Bytgon/                         (en Windows: %LOCALAPPDATA%\Bytgon\)
  app/        Bytgon y TUS datos: conversaciones, memoria, archivos y tu .env
  node/       Node.js 22 portable, el oficial de nodejs.org (solo si tu equipo no tenía uno válido)
  bytgon      el mando (bytgon.cmd en Windows)
  desinstalar.sh · «Desinstalar Bytgon.command» (macOS) · «Desinstalar Bytgon.cmd» (Windows)     para quitarlo: ver «Desinstalar»
  COMO-DESINSTALAR.txt   lo mismo, por escrito       (en una instalación en inglés: «Uninstall Bytgon…», uninstall.sh, HOW-TO-UNINSTALL.txt)
```

- **Node.** Si tu equipo ya tiene Node 22 o posterior con npm, se usa ese. Si no, se baja el binario oficial de
  `nodejs.org/dist/latest-v22.x/`, se comprueba contra su `SHASUMS256.txt` y se deja en `node/`. No se instala nada en el sistema.
- **Dependencias.** `npm install --omit=dev` baja dos paquetes para vídeo y miniaturas (ffmpeg y ffprobe): unos 150 MB de descarga
  y 420 MB en disco. Con `--ligero` se saltan (Bytgon funciona; no habrá exportación de vídeo ni miniaturas hasta que los pongas).
- **Tu `.env`** nace con unas pocas líneas: `PORT`, `SETUP_TOKEN` (tu pase de instalación), `BYTGON_HUEVO` (tu huevo),
  `BYTGON_LANG` y `BYTGON_HOST=127.0.0.1`.
- **Privado de fábrica.** Con `BYTGON_HOST=127.0.0.1` Bytgon solo escucha en tu propio equipo: nadie de tu red llega a su puerta
  (y Windows no pregunta por el cortafuegos). Para entrar desde el móvil en casa: `bytgon red abrir`. Para volver: `bytgon red cerrar`.
- **Tu pase de instalación.** El enlace que se abre al terminar (`…/setup.html?token=…`) lleva un pase: mientras no crees tu acceso,
  nadie de fuera puede crearlo sin él. En cuanto lo creas, el pase deja de valer.
- **Arranque automático.** Linux: una unidad de systemd de tu usuario. macOS: un LaunchAgent. Windows: un archivo en la carpeta
  Inicio. Android: Termux:Boot. Se quita con `bytgon arranque no` (o no se pone, con `--sin-arranque-automatico`).

### Opciones

Se añaden detrás de `bash -s --` (por ejemplo `curl -fsSL https://bytgon.com/instalar.sh | bash -s -- --huevo fuego --ligero`); en
Windows son variables: `$env:BYTGON_HUEVO = 'fuego'` antes de la línea, o parámetros si guardas el archivo (`-Huevo fuego -Ligero`).
En el símbolo del sistema se escriben igual que en Linux, detrás de `bytgon-instalar.cmd"` (`… && "%TEMP%\bytgon-instalar.cmd" --huevo
fuego --ligero`), o como variables (`set BYTGON_HUEVO=fuego`).

| Opción | Windows | Qué hace |
|---|---|---|
| `--idioma es\|en` | `BYTGON_IDIOMA` · `-Idioma` | El idioma del instalador y de la interfaz. |
| `--huevo agua\|fuego\|tierra\|viento` | `BYTGON_HUEVO` · `-Huevo` | El huevo de tu dragón. Si copias la línea de la web de Bytgon ya lo lleva elegido (`…/instalar.sh?huevo=fuego`); lo que digas aquí manda. |
| `--probar` | `BYTGON_PROBAR=1` · `-Probar` | Mira tu equipo y dice qué haría. No cambia nada. |
| `--ligero` | `-Ligero` | Sin las dependencias de vídeo (ffmpeg y ffprobe): 420 MB menos. |
| `--puerto 4000` · `--dir ~/Bytgon` | `BYTGON_PUERTO` · `BYTGON_DIR` | Otro puerto (si está ocupado se usa el siguiente libre) u otra carpeta. |
| `--red` | `-Red` | Que se pueda entrar desde otros aparatos de tu red desde el principio. |
| `--sin-nube` | `-SinNube` | Deja `BYTGON_CLOUD=0`: sin registro, sin latido y sin avisos de versión (ver el README). |
| `--sin-arranque-automatico` · `--sin-abrir` | `-SinArranque` · `-SinAbrir` | No lo arranca solo al iniciar sesión · no abre el navegador al terminar. |
| `--node-portable` | `-NodePortable` | Baja el Node oficial aunque tu equipo ya tenga uno. |
| `--reparar` | `-Reparar` | Vuelve a poner el código de la semilla. No toca tus datos ni tu `.env`. |

### El mando

```
bytgon estado                 ¿está en marcha?, dónde, con qué Node, si escucha solo aquí o en tu red
bytgon iniciar | parar | reiniciar
bytgon abrir                  lo arranca si hace falta y abre tu navegador
bytgon enlace                 vuelve a enseñar tu enlace de instalación (o la dirección, si ya tienes acceso)
bytgon registro [líneas]      lo último que ha dicho el servidor
bytgon actualizar             pregunta si hay versión nueva, la aplica (con copia de seguridad) y reinicia
bytgon red abrir | cerrar     que se pueda entrar desde otros aparatos de tu red, o no
bytgon arranque si | no       que arranque solo al iniciar sesión, o no
bytgon desinstalar            lo quita todo (pregunta antes). Con --conservar-datos guarda tus datos en ~/Bytgon-mis-datos-…
bytgon ayuda                  todas las órdenes, y cómo desinstalar
```

El mando se llama por su ruta: `~/Bytgon/bytgon` en Linux, macOS y Android (respetando las mayúsculas; en Linux, si `~/.local/bin`
está en tu PATH, también vale `bytgon` a secas) y `"%LOCALAPPDATA%\Bytgon\bytgon.cmd"` en Windows (en PowerShell, con `&` delante:
`& "$env:LOCALAPPDATA\Bytgon\bytgon.cmd" estado`). El instalador te escribe la tuya al terminar.

Las órdenes se entienden también en inglés: `status`, `start`, `stop`, `restart`, `open`, `link`, `log`, `update`,
`network open|close`, `autostart yes|no` y `uninstall` (con `--yes` y `--keep-data`).

El mando es `instaladores/local.mjs`: el mismo programa en todos los sistemas, escrito en Node, sin bash ni PowerShell.

### Desinstalar

| Dónde | Cómo |
|---|---|
| **Windows** | Configuración → Aplicaciones → **Bytgon** → Desinstalar · o doble clic en **Desinstalar Bytgon.cmd** (en `%LOCALAPPDATA%\Bytgon`) · o `"%LOCALAPPDATA%\Bytgon\bytgon.cmd" desinstalar` (en PowerShell, con `&` delante) |
| **macOS** | doble clic en **Desinstalar Bytgon.command** (en `~/Bytgon`) · o `~/Bytgon/bytgon desinstalar` |
| **Linux y Android (Termux)** | `~/Bytgon/bytgon desinstalar` · o `sh ~/Bytgon/desinstalar.sh` |

- **Pregunta antes** y avisa de que se borran tus datos: `quitar` lo borra todo, `guardar` quita Bytgon y deja tus datos en
  `~/Bytgon-mis-datos-<fecha>`, Intro no hace nada. Sin preguntar: `--si`; para conservar los datos: `--conservar-datos`.
- **Para Bytgon y lo comprueba.** Si no consigue pararlo, no borra nada y lo dice. Nunca para un programa que no sea el Bytgon de
  esa carpeta, aunque escuche en el mismo puerto.
- **Dice la verdad.** Al acabar mira qué queda: la carpeta, el arranque automático, los accesos, la entrada de «Aplicaciones» de
  Windows y si alguien sigue contestando en su puerto. Si queda algo, lo enseña («NO se ha desinstalado del todo», qué y por qué),
  sale con código de error y deja el mando en su sitio: se arregla lo que lo impide (lo normal en Windows: una ventana o una
  terminal abierta dentro de esa carpeta) y se repite la misma orden.
- **Lo que no es de Bytgon no se toca**: si en esa carpeta hay archivos tuyos, se quedan (y lo dice). Si Bytgon vive en TU copia
  del código (instalado con `bash instaladores/instalar.sh` desde ella), se quita el mando y tu carpeta se queda como está.
- En Windows, lo último (Node y el propio mando) lo borra un paso mínimo que se ejecuta desde la carpeta temporal cuando el mando
  ya ha terminado; él comprueba cómo ha quedado y lo dice.

### Windows: dos vías

- **PowerShell** (`irm … | iex`): vale con el Windows PowerShell 5.1 que trae Windows y con PowerShell 7. No usa `exit` (no te
  cierra la ventana) y no deja nada en tu sesión salvo `$BYTGON_INSTALAR_OK`. Si prefieres guardar el archivo y lanzarlo, Windows
  pide permitirlo: `powershell -ExecutionPolicy Bypass -File instalar.ps1 -Huevo fuego`.
- **Símbolo del sistema** (`curl … && …`): para equipos sin PowerShell o con PowerShell restringido. Usa solo lo que trae Windows
  10 (versión 1803 o posterior) y Windows 11 —`curl`, `tar` y `certutil`— y Node. Mismas opciones y mismo resultado.
- Las dos instalan en `%LOCALAPPDATA%\Bytgon`, sin administrador, y dejan a Bytgon apuntado en Configuración → Aplicaciones (en el
  registro de tu usuario).

## En un servidor

`instalar.sh`, como root, descarga la semilla en `/opt/bytgon`, comprueba su huella y le pasa el testigo al instalador de siempre
(`scripts/instalar-bytgon.sh`): Node 22, servicio systemd siempre encendido, nginx en el puerto 80, HTTPS, cortafuegos y, al final,
un enlace con tu pase de instalación. Si ya hay un Bytgon en esa carpeta no descarga nada: repasa la instalación y te da el enlace.

Lanzado desde bytgon.com («Instalar en mi servidor»), la orden lleva un identificador de un solo uso y el instalador va contando
cada paso a la página, que al final enseña el enlace de entrada. Ese enlace pasa por bytgon.com solo para enseñártelo: se guarda
en memoria como mucho 15 minutos, no se escribe en disco, y deja de valer en cuanto creas tu acceso. Si no quieres que salga de tu
servidor: `--sin-avisar` (el enlace aparece igual en tu terminal).

## En Android (Termux)

Funciona el corazón: el chat con tu agente, la memoria, los estudios en el navegador del teléfono, las tareas programadas mientras
Termux siga vivo. **Lo que no hay o no está probado en el teléfono:**

- **Exportar vídeo con el motor del navegador, y el Browser Lab en el servidor:** no hay Chromium para Termux. La exportación
  con ffmpeg sí (con `pkg install ffmpeg`, que el instalador pone).
- **Modelos locales (Ollama) y voz a texto local (whisper.cpp):** no se instalan aquí.
- **Las dependencias de npm no se instalan:** `ffmpeg-static` no trae binario para Android y `ffprobe-static` tampoco; se usan los
  de Termux.
- **La Terminal de Bytgon:** sin probar. Abre sus sesiones con una lista de carpetas pensada para Linux de escritorio y de servidor,
  así que es probable que no encuentre los programas de Termux.
- **Launch Lab:** sin aislamiento (no hay systemd) y sin probar.
- **Android para el proceso** cuando cierras Termux, cuando necesita memoria o por el ahorro de batería. Para evitarlo: el bloqueo
  de Termux («Acquire wakelock»), quitarle la optimización de batería y Termux:Boot para que vuelva al encender.
- Nada de esto se ha probado todavía en un teléfono de verdad.

## Para quien desarrolla

- `instalar.sh`, `instalar.ps1`, `instalar.cmd` e `instalar-termux.sh` llevan unas marcas (`__BYTGON_ORIGEN__`, `__BYTGON_SEMILLA_SHA256__`…) que
  bytgon.com rellena al servirlos. En esta copia están sin rellenar y los guiones preguntan a `/api/estado`.
- Para probarlos contra otros servidores: `BYTGON_ORIGEN` (de dónde baja la semilla), `BYTGON_NODE_DIST` (de dónde baja Node),
  `BYTGON_NPM_REGISTRY` (registro de npm) y `BYTGON_SIN_ABRIR=1`.
- No se puede lanzar el modo servidor en una máquina que ya tenga un Bytgon de verdad para «probar»: escribe la unidad del servicio
  y la configuración de nginx.
- `.github/workflows/instaladores.yml` instala de verdad en Linux, macOS y Windows con cada cambio de los instaladores. Solo arranca
  solo en un repositorio público; en una copia privada de Bytgon corre únicamente cuando lo lanzas a mano («Run workflow»). En
  Windows prueba las dos vías (PowerShell 5.1 y cmd), con el Node del equipo y con el portable, y desinstala de cuatro maneras
  comprobando que no queda nada (`ci/comprobar-mando.mjs`, `ci/comprobar-desinstalado.mjs`).
- **Los instaladores de Windows se pueden comprobar sin Windows**: `node instaladores/ci/comprobar-ps1.mjs` y
  `node instaladores/ci/comprobar-cmd.mjs` los leen y avisan de lo que rompería en un equipo de verdad (una variable que se llama
  como un parámetro, sintaxis de PowerShell 7, algo que no es ASCII, un `.cmd` sin saltos CRLF, una etiqueta que no existe, un
  mensaje sin su traducción…). `instalar.cmd` tiene que guardarse con saltos de línea CRLF.
- `instalar.cmd` son dos mitades: órdenes de cmd (opciones, Node) y, al final, un trozo de JavaScript (las líneas marcadas
  `/*BYTGONJS*/`) que el propio archivo saca con `findstr` y ejecuta con Node: baja la semilla, comprueba su huella, la
  descomprime y le pasa el testigo a `local.mjs`.

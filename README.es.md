# Bytgon

[English](README.md) · **Español**

**Tu agente de IA personal, de código abierto. Vive en tu ordenador o en tu servidor, y es tuyo.**

[![Bytgon: tu agente personal de IA. Abierto. Privado. Tuyo.](docs/readme/01-portada.webp)](https://bytgon.com/es/)

<sub>Capturas de bytgon.com · pulsa cualquier imagen para abrir la web.</sub>

Bytgon es un agente con manos: conversa contigo y, además, hace cosas en la máquina donde vive — abre una terminal, escribe y
despliega webs, crea imágenes, vídeo, música y 3D en sus estudios, recuerda lo que le cuentas, programa tareas y publica en tus
redes. Todo desde tu navegador, con un panel que se parece a un escritorio. Nace de un huevo de dragón: el dragón es su avatar.

[![Cuatro estudios, un dragón: imagen, vídeo, música y 3D](docs/readme/03-estudios.webp)](https://bytgon.com/es/#estudios)

<!-- licencia:resumen:inicio -->
- **Gratis y de código abierto.** Licencia Apache 2.0. Sin suscripciones, sin planes, sin enlaces de referidos dentro.
<!-- licencia:resumen:fin -->
- **Tuyo.** Corre en tu equipo. Tus conversaciones, tu memoria y tus archivos son carpetas de tu disco.
- **Con el modelo que quieras.** Conecta una cuenta gratuita de Bytgon API en un clic, usa tu propia clave o modelos locales.

[![100 % gratis. 100 % tuyo.](docs/readme/08-gratis-y-tuyo.webp)](https://bytgon.com/es/#manifiesto)

> Estado: primera versión pública. La interfaz está en español y en inglés (el inglés es nuevo y alguna pantalla puede salir aún
> en español: si ves una, avísanos). Se ha probado a fondo en servidores Linux; los instaladores de Windows, macOS y Android son
> nuevos y están mucho menos probados. Si algo falla, cuéntanoslo.

## Pruébalo antes

[![Pídele lo que quieras: la demo viva de bytgon.com](docs/readme/02-pidele.webp)](https://bytgon.com/es/#buscar)

La web, https://bytgon.com, tiene una demo viva: cada visitante recibe un Bytgon temporal para él solo, aislado de los demás y con
un modelo gratuito ya conectado. Sin instalar nada.

## Instalar

[![¿Empezamos? Tu dragón te está esperando](docs/readme/13-empezamos.webp)](https://bytgon.com/es/#huevos)

| Dónde | Pega esto |
|---|---|
| **Linux o macOS** (tu ordenador, sin administrador) | `curl -fsSL https://bytgon.com/instalar.sh \| bash` |
| **Windows 10 / 11** (PowerShell, sin administrador) | `irm https://bytgon.com/instalar.ps1 \| iex` |
| **Windows 10 / 11** (Símbolo del sistema —cmd—, sin PowerShell) | `curl -fsSL https://bytgon.com/instalar.cmd -o "%TEMP%\bytgon-instalar.cmd" && "%TEMP%\bytgon-instalar.cmd"` |
| **Tu servidor o VPS** (como root) | `curl -fsSL https://bytgon.com/instalar.sh \| sudo bash` |
| **Android** (dentro de Termux, de F-Droid) | `curl -fsSL https://bytgon.com/instalar-termux.sh \| bash` |
| **iPhone / iPad** | No se instala: se usa como app uno alojado en tu ordenador o tu servidor → [`instaladores/IPHONE.md`](instaladores/IPHONE.md) |
| **Desde esta copia del código** | `bash instaladores/instalar.sh` (en Windows: `instaladores\instalar.cmd`) |

[![Elige dónde va a vivir: API, Hosting o en tu ordenador](docs/readme/06-donde-vive.webp)](https://bytgon.com/es/#instalar)

Al terminar se abre tu navegador con **un enlace que lleva tu pase de instalación**. Escribes tu correo (y, si quieres, una
contraseña) y ya estás dentro. El modelo y todo lo demás se conectan después, desde el panel.

- El instalador habla español o inglés según el idioma de tu sistema. Para elegirlo: añade `?lang=es` a la dirección
  (`…/instalar.sh?lang=es`) o pasa `--idioma es` (`| bash -s -- --idioma es`; en Windows, `$env:BYTGON_IDIOMA = 'es'` antes de la
  línea en PowerShell, o `--idioma es` detrás de `bytgon-instalar.cmd"` en el símbolo del sistema).
- ¿Quieres mirar antes de tocar nada? Añade `--probar` (`| bash -s -- --probar`): dice qué haría y no cambia nada.
- ¿Otro huevo? `--huevo fuego` (hay cuatro: `agua`, `fuego`, `tierra`, `viento`).
- Al terminar te dice qué Bytgon ha instalado y las órdenes exactas para abrirlo, pararlo y desinstalarlo.
- Todas las opciones, lo que deja en tu equipo y cómo se quita: [`instaladores/LEEME.md`](instaladores/LEEME.md).

[![¿Ya tienes un servidor? Una línea y listo](docs/readme/07-servidor.webp)](https://bytgon.com/es/#vps)

### Desde el código (sin pasar por bytgon.com)

Este repositorio es Bytgon entero: se puede poner en marcha sin bytgon.com.

1. Consigue el código: clona este repositorio, o descárgalo como ZIP y descomprímelo. Abre una terminal en esa carpeta.
2. Arráncalo, de una de estas dos maneras:
   - **Con el instalador, desde tu copia** (lo recomendado): `bash instaladores/instalar.sh` en Linux y macOS;
     `instaladores\instalar.cmd` en Windows. Usa el código de esa carpeta y no descarga nada de bytgon.com. Si el equipo no tiene
     Node.js 22, baja el oficial de nodejs.org a `~/Bytgon/node` y comprueba su huella. Escribe un `.env` en tu copia (puerto, pase
     de instalación, «solo este equipo»), deja el mando `bytgon` en `~/Bytgon` (en Windows, `%LOCALAPPDATA%\Bytgon`), arranca
     Bytgon y abre tu navegador. Al desinstalar se quita ese mando y tu copia del código se queda como está.
   - **A mano**, con Node.js 22 ya instalado: `BYTGON_HOST=127.0.0.1 node server.js`, y abre
     `http://127.0.0.1:4000/setup.html` (en PowerShell: `$env:BYTGON_HOST = '127.0.0.1'; node server.js`). No hace falta instalar
     nada con npm para que arranque (`npm install --omit=dev` solo añade las dos dependencias opcionales de vídeo). Sin
     `BYTGON_HOST=127.0.0.1` escucha en toda tu red y, mientras no crees tu acceso, puede crearlo quien llegue primero: hazlo
     enseguida. `PORT=4001` cambia el puerto.

### Desinstalar

En tu ordenador Bytgon vive en una carpeta (`~/Bytgon`; en Windows, `%LOCALAPPDATA%\Bytgon`) y no instala nada en el sistema.

| Dónde | Cómo |
|---|---|
| **Windows** | Configuración → Aplicaciones → **Bytgon** → Desinstalar · o doble clic en **Desinstalar Bytgon.cmd**, en `%LOCALAPPDATA%\Bytgon` · o, en el símbolo del sistema, `"%LOCALAPPDATA%\Bytgon\bytgon.cmd" desinstalar` (en PowerShell: `& "$env:LOCALAPPDATA\Bytgon\bytgon.cmd" desinstalar`) |
| **macOS** | doble clic en **Desinstalar Bytgon.command**, en `~/Bytgon` · o `~/Bytgon/bytgon desinstalar` |
| **Linux** y **Android** (Termux) | `~/Bytgon/bytgon desinstalar` · o `sh ~/Bytgon/desinstalar.sh` |

Pregunta antes de borrar nada, para Bytgon lo primero y al final comprueba y dice la verdad: o no queda nada, o exactamente qué no
se ha podido quitar y cómo terminar. **Desinstalar borra también tus datos** (conversaciones, memoria, archivos y claves): para
conservarlos, contesta `guardar` cuando pregunte o añade `--conservar-datos`; quedan en una carpeta `Bytgon-mis-datos-<fecha>` en tu
carpeta personal. En una instalación en inglés los archivos se llaman `Uninstall Bytgon.cmd`, `Uninstall Bytgon.command` y
`uninstall.sh`; `desinstalar` y `uninstall` valen en todas. Una instalación en un servidor (`sudo bash`) es un servicio del sistema
y todavía no tiene desinstalador.

### Más de un Bytgon en el mismo servidor

El instalador de servidor pone **un** Bytgon por máquina. Cada Bytgon de más va en su propio contenedor (Docker), con su carpeta, su
puerto, sus datos, su dueño y sus actualizaciones, sin tocar el primero:

```bash
curl -fsSL https://bytgon.com/instalar.sh | sudo bash -s -- --nombre tienda --dominio tienda.midominio.com
```

Sin `--dominio` queda en `http://IP:puerto`. Para verlos, pararlos o quitarlos: `sudo bash /opt/bytgon-tienda/app/scripts/otro-bytgon.sh --lista`.
¿Montaste uno a mano en Docker y no le llegan las actualizaciones? `sudo bash scripts/otro-bytgon.sh --adoptar <contenedor o dominio>`
lo pasa a esta forma conservando sus datos y su dirección. Todo el detalle: [`README_VARIOS_BYTGON.md`](README_VARIOS_BYTGON.md).

### Requisitos

- **Node.js 22.** En tu ordenador no hace falta que lo tengas: el instalador baja el oficial de nodejs.org a la carpeta de Bytgon,
  comprueba su huella y no instala nada en el sistema. En un servidor lo instala él.
- **Disco:** unos 50 MB de Bytgon (la descarga son unos 31 MB), más Node (unos 140 MB si hay que bajarlo) y dos dependencias para
  vídeo y miniaturas (ffmpeg y ffprobe: 420 MB en disco). En total, cerca de 610 MB. Con `--ligero` se instala sin esas dos: unos 190 MB.
- **Sistemas:** Linux (x64 y ARM64), macOS, Windows 10/11 (x64 y ARM64; la vía del símbolo del sistema pide Windows 10 versión
  1803 o posterior, que ya trae `curl` y `tar`), Android con Termux.
- Opcionales: `python3` (para la terminal en directo; en Windows no la hay todavía), Chromium (para exportar vídeo con el navegador).
- **El equipo donde vive Bytgon tiene que estar encendido para que trabaje.**

## Conectar un modelo

Un Bytgon recién instalado no tiene modelo hasta que conectas uno. Hay tres maneras, todas desde el panel:

1. **Una cuenta gratuita de Bytgon API, en un clic.** Bytgon API (https://api.bytgon.com) es un servicio aparte, del equipo de
   Bytgon. La cuenta gratuita incluye un modelo de texto gratuito y unas pocas imágenes gratis al día, con límites de uso
   razonable; los modelos de pago se pagan por uso. Es opcional.
2. **Tu propia clave** del proveedor de IA que prefieras. La pantalla *Proveedores* enseña los que Bytgon admite y dónde da cada
   uno sus claves.
3. **Modelos locales**, en tu propio equipo, en tu servidor o dentro de tu navegador.

Se pueden mezclar: eliges un modelo por conversación y otro para cada tipo de trabajo (leer imágenes, crearlas, vídeo…).

## Privado de fábrica

- **En tu ordenador solo escucha en tu propio equipo** (`BYTGON_HOST=127.0.0.1`): nadie de tu red —la wifi de una cafetería, por
  ejemplo— llega siquiera a su puerta. Si quieres entrar desde tu móvil en casa: `bytgon red abrir`.
- **Pase de instalación.** Mientras no crees tu acceso, nadie puede crearlo desde fuera sin el pase que lleva tu enlace. Después,
  solo entra quien tú digas (correo, contraseña, Google o un código QR para emparejar otro aparato).
- **Tus datos son archivos tuyos:** `history/` (conversaciones), `memory/` (memoria y avatar), `data/` (lo de cada estudio) y
  `.env` (tus claves). No hay cuenta obligatoria en ningún sitio.
- **En un servidor, Bytgon corre como administrador (root)** para poder gestionar nginx y los certificados, y el agente tiene manos
  de verdad en esa máquina: instálalo en un servidor que sea para él.

### Qué sale de tu equipo (y cómo se apaga)

Bytgon no lleva analítica ni publicidad. Esto es **todo** lo que una instalación envía por su cuenta a los servidores del equipo de
Bytgon («Bytgon Cloud», `api.bytgon.com`):

| Qué | Cuándo | Qué datos van |
|---|---|---|
| **Registro de la instalación** | La primera vez que alguien abre el instalador o el panel | Un identificador al azar creado en tu equipo, la versión de Bytgon, la versión de Node, el sistema operativo y su versión, y el dominio por el que se entra (en un ordenador: `127.0.0.1` o `local`; el nombre de tu equipo no se envía nunca) |
| **Latido** | Como mucho una vez al día, cuando se usa el panel | Ese identificador, la versión y el dominio |
| **¿Hay versión nueva?** | Cada 6 horas, con el panel abierto | La versión que tienes y el identificador |
| **Código por correo** | Solo si pides entrar con un código a tu correo y no has puesto tu propio servicio de correo | Tu dirección de correo y el código de 6 cifras (para poder enviártelo) |
| **Aviso de versión nueva por correo** | Solo si hay dueños con correo y no has puesto tu propio servicio de correo | Los correos de los dueños (hasta 3), la versión y el dominio |
| **«Continuar con Google»** | Solo si pulsas ese botón | Lo necesario para que Google te identifique y te devuelva a tu Bytgon |

Como en cualquier conexión a internet, el servidor que la recibe ve la dirección IP desde la que llega.

**Para apagarlo todo:** instala con `--sin-nube`, o añade `BYTGON_CLOUD=0` a tu `.env` y reinicia. Con esa sola línea Bytgon no hace
ninguna llamada a Bytgon Cloud: ni registro, ni latido, ni comprobación de versiones. Sin Bytgon Cloud no hay avisos de versiones
nuevas, ni códigos por correo (salvo con tu propio servicio de correo), ni «Continuar con Google»; lo demás funciona igual.

Además, **lo que tú conectas sale hacia quien tú eliges:** lo que le escribes al agente va al proveedor de IA que hayas puesto
(también el resumen que el agente se hace para aprender de cada tarea); publicar en una red va a esa red; y algunas páginas cargan
librerías de sitios públicos (la de inicio de sesión de Google, de gstatic.com; three.js en el 3D Studio; los modelos que corren en
tu navegador). La lista entera está en [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).

## Cómo se actualiza

Cuando hay una versión nueva, el panel te avisa. Un clic (o `bytgon actualizar` en tu ordenador) y Bytgon:

1. descarga la actualización y comprueba su huella;
2. guarda una copia de cada archivo que va a cambiar;
3. pone los archivos nuevos — **nunca** toca `.env`, `history/`, `memory/` ni `data/`;
4. se reinicia y comprueba que responde; si no, vuelve él solo a la versión anterior.

También puedes no actualizar nunca: nada caduca.

## Tu dragón

[![Elige tu huevo: agua, fuego, tierra o viento](docs/readme/04-huevos.webp)](https://bytgon.com/es/#huevos)

Cada Bytgon nace con un huevo. Hay cuatro —agua (el azul de siempre), fuego, tierra y viento— y lo eliges al instalar o, después,
en **Avatar Lab → «Elige tu huevo»**. Cuando quieras lo abres («Eclosionar»): es gratis, no usa ningún modelo de pago y te deja
un dragón con sus tres poses. A partir de ahí es tuyo: cámbiale la descripción, ponle tus propias imágenes o hazlo evolucionar.

[![De este huevo nacerá tu dragón](docs/readme/05-dragon.webp)](https://bytgon.com/es/#nacera)

## Qué hay en esta carpeta

| | |
|---|---|
| `server.js`, `api/`, `lib/` | El servidor y el agente |
| `admin.html`, `home.html`, los `*-lab.html` y `*-studio.html`, `assets/` | El panel, el Inicio, los laboratorios y los estudios |
| `instaladores/` | Los instaladores y el mando `bytgon` |
| `scripts/` | El instalador de servidor y los pocos guiones de ayuda que una instalación necesita |
| `skills/`, `models/` | Lo que el agente sabe hacer de fábrica y las semillas de su modelo propio |
| `README_*.md`, `BYTGON_GUIA_*.md` | La guía de cada pieza |
| `LICENSE`, `NOTICE`, `MARCA.md`, `THIRD_PARTY_LICENSES.md` | La licencia, la atribución, el uso del nombre y las piezas de terceros |

Dos cosas que aún no están aquí: los bancos de pruebas y las herramientas de desarrollo que citan las guías (`scripts/*-test.mjs` y
parecidos). Hoy dependen de los servidores del propio proyecto y aún no están listos para publicarse.

### Piezas opcionales con sus propias condiciones

- **FFmpeg** se descarga al instalar (dos paquetes de npm) y corre como programa aparte, con su propia licencia (compilaciones
  GPL/LGPL). Con `--ligero` no se instala.

## Licencia

[![Código abierto, de verdad: licencia Apache 2.0](docs/readme/12-codigo-abierto.webp)](https://bytgon.com/es/#licencia)

<!-- licencia:licencia:inicio -->
Bytgon se publica con la **licencia Apache 2.0** (el texto que manda es el del archivo `LICENSE`). En palabras de andar por casa:

- **Úsalo gratis, también para ganar dinero.** En casa, en tu empresa o para tus clientes.
- **Lo que creas con Bytgon es tuyo.** Tus webs, tus vídeos, tu música, tus textos: úsalos, cámbialos, véndelos. La licencia cubre
  el código de Bytgon, no lo que haces con él.
- **Puedes vender servicios con él:** instalar agentes de Bytgon, alojarlos, mantenerlos, formar a gente.
- **Puedes cambiar el código y redistribuirlo.** Conserva los archivos `LICENSE` y `NOTICE`, y di qué has cambiado.

Solo pedimos que, **para proyectos grandes, si construyes un agente similar** basado en la mayoría del código de Bytgon o copiando
gran parte del código de Bytgon, incluyas Bytgon en la licencia —«basado en Bytgon»— y no presentes como propio un agente que es una
variante copiada de Bytgon sin reconocerlo. Si tu proyecto es grande, esa mención nos ayuda todavía más.

Y si te apetece, cuéntanoslo: tu agradecimiento o tu testimonio son una gran ayuda.

(El nombre «Bytgon» y su dragón tienen su propia página: `MARCA.md`.)
<!-- licencia:licencia:fin -->

Bytgon se ha hecho para ayudar: te lo regalamos con el deseo de que sirva para cosas buenas.

## Contribuir

Los avisos de fallos, las ideas, las traducciones y el código son bienvenidos. Empieza por [`CONTRIBUTING.es.md`](CONTRIBUTING.es.md)
y el [código de conducta](CODE_OF_CONDUCT.es.md). Puedes escribirnos en español o en inglés.

[![¿Quieres apoyar a Bytgon?](docs/readme/14-apoyar.webp)](https://bytgon.com/es/#donar)

## Seguridad

Bytgon tiene manos de verdad en la máquina donde vive: trátalo como tratarías a alguien con acceso a tu equipo. Si encuentras un
fallo de seguridad, **cuéntanoslo en privado** en contact@bytgon.com antes de publicarlo — ver [`SECURITY.md`](SECURITY.md).

## Quién está detrás

[![Bytgon nace para ayudar](docs/readme/09-nace-para-ayudar.webp)](https://bytgon.com/es/#manifiesto)

Un proyecto independiente, hecho por un equipo pequeño y sin inversores detrás. Si quieres ayudar: úsalo, cuéntalo, avísanos de
lo que falla y, si te apetece, usa Bytgon API o haz una donación en https://bytgon.com. Nada de eso es necesario: tienes el mismo
Bytgon que todo el mundo.

[![Lo que hay detrás de Bytgon](docs/readme/11-lo-que-hay-detras.webp)](https://bytgon.com/es/#manifiesto)

Contacto: contact@bytgon.com · https://bytgon.com

[![Muchas gracias, mucho amor y muchas bendiciones](docs/readme/10-gracias.webp)](https://bytgon.com/es/#manifiesto)

Muchas gracias, mucho amor y muchas bendiciones. 💛

[![bytgon.com](docs/readme/15-pie.webp)](https://bytgon.com/es/#pie)

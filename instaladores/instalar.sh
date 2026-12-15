#!/usr/bin/env bash
# instalar.sh — 🐲 BYTGON EN TU ORDENADOR O EN TU SERVIDOR, EN UN PASO
# =============================================================================================================================
#   En tu ordenador (Linux o macOS), SIN permisos de administrador:
#       curl -fsSL https://bytgon.com/instalar.sh | bash
#   En tu servidor o VPS (como root):
#       curl -fsSL https://bytgon.com/instalar.sh | sudo bash
#   Desde una copia del código (esta carpeta):
#       bash instaladores/instalar.sh
#
# EN TU ORDENADOR (modo usuario) deja todo dentro de ~/Bytgon y no toca nada más de tu sistema:
#     ~/Bytgon/app/      Bytgon (el código) y TUS datos: conversaciones, memoria, archivos, .env
#     ~/Bytgon/node/     Node.js 22 portable, el oficial de nodejs.org, comprobado con su huella (solo si tu equipo no tiene uno válido)
#     ~/Bytgon/bytgon    el mando:  iniciar · parar · reiniciar · estado · abrir · enlace · registro · actualizar · red · arranque · desinstalar
#                        (es instaladores/local.mjs, el mismo programa en todos los sistemas)
#   Arranca Bytgon en segundo plano, lo deja preparado para arrancar solo al iniciar sesión (systemd de usuario en Linux, LaunchAgent
#   en macOS; se quita con «bytgon arranque no») y abre tu navegador en http://127.0.0.1:PUERTO con tu pase de instalación.
#   De fábrica solo escucha en tu propio equipo (BYTGON_HOST=127.0.0.1): nadie de tu red llega a él hasta que tú digas «bytgon red abrir».
#
# EN UN SERVIDOR (root) descarga Bytgon en /opt/bytgon y le pasa el testigo a su instalador de siempre (scripts/instalar-bytgon.sh):
#   Node 22, servicio siempre encendido, nginx en el puerto 80, HTTPS, cortafuegos y, al final, UN enlace con tu pase de instalación.
#
# Opciones (después de «bash -s --» si lo lanzas con curl):
#   --probar              mira tu equipo y dice qué haría; NO cambia ni descarga nada
#   --local | --servidor  fuerza el modo (por defecto: servidor si eres root, local si no)
#   --dir RUTA            dónde instalar (local: ~/Bytgon · servidor: /opt/bytgon)
#   --puerto N            puerto (4000; en local, si está ocupado se usa el siguiente libre)
#   --huevo ID            el huevo de tu dragón: agua (por defecto) · fuego · tierra · viento
#   --idioma es|en        el idioma del instalador y de la interfaz (por defecto, el de tu sistema; queda en el .env como BYTGON_LANG)
#   --dominio X           (servidor) prepara además ese dominio con HTTPS
#   --nombre X            (servidor) instala OTRO Bytgon en esta misma máquina, en su propio contenedor, sin tocar el que ya hay
#                         (se llama «X»; admite --dominio y --puerto). Después se manejan con  scripts/otro-bytgon.sh --lista
#   --red                 (local) escucha también en tu red desde el principio (para entrar desde el móvil)
#   --sin-arranque-automatico · --sin-abrir · --sin-nube (no registra la instalación ni late contra Bytgon Cloud)
#   --ligero              no instala las dos dependencias de vídeo (ffmpeg y ffprobe, ~150 MB de descarga): se pueden poner después
#   --node-portable       usa el Node portable aunque tu equipo ya tenga uno válido
#   --reparar             vuelve a poner el código de la semilla sobre una instalación que ya existe (tus datos no se tocan)
#   --clave X             la clave de las descargas mientras bytgon.com esté en pruebas
#   --sin-avisar          (servidor, lanzado desde la web) no manda el progreso ni el enlace final a la página
# Se puede volver a lanzar las veces que haga falta: nunca pisa tus datos ni tu .env.
# No pide sudo en modo usuario, no ejecuta guiones de terceros y comprueba la huella (sha256) de todo lo que descarga.
# =============================================================================================================================

# Lo que rellena bytgon.com al servir este archivo (en la copia del repositorio se quedan tal cual y se pregunta a /api/estado)
BYT_I_ORIGEN='__BYTGON_ORIGEN__'
BYT_I_VERSION='__BYTGON_SEMILLA_VERSION__'
BYT_I_SHA256='__BYTGON_SEMILLA_SHA256__'
BYT_I_BYTES='__BYTGON_SEMILLA_BYTES__'
BYT_I_CLAVE='__BYTGON_CLAVE__'
BYT_I_SESION='__BYTGON_SESION__'
BYT_I_DOMINIO='__BYTGON_SESION_DOMINIO__'
BYT_I_HUEVO='__BYTGON_HUEVO__'
BYT_I_LANG='__BYTGON_LANG__'
VERSION_INSTALADOR_PUBLICO=271      # número interno de este instalador (queda en la ficha de la instalación). NO es la versión de Bytgon

main() {
set -uo pipefail
umask 022

# ───────────────────────────── mensajes ─────────────────────────────
if [ -t 1 ]; then C1=$'\033[1;33m'; C2=$'\033[1;32m'; C3=$'\033[1;31m'; C4=$'\033[0;36m'; C0=$'\033[0m'; else C1=''; C2=''; C3=''; C4=''; C0=''; fi
decir(){ printf '\n%s🐲 %s%s\n' "$C1" "$(tr_ "$*")" "$C0"; }
ok(){ printf '%s   ✓ %s%s\n' "$C2" "$(tr_ "$*")" "$C0"; }
nota(){ printf '%s   · %s%s\n' "$C4" "$(tr_ "$*")" "$C0"; }
aviso(){ printf '%s   ⚠ %s%s\n' "$C1" "$(tr_ "$*")" "$C0"; }
fallo(){ local m; m="$(tr_ "$*")"; printf '\n%s✕ %s%s\n' "$C3" "$m" "$C0" >&2; avisa error "$m" error; limpiar_tmp; exit 1; }
tiene(){ command -v "$1" >/dev/null 2>&1; }
PASO=0; titulo(){ PASO=$((PASO+1)); decir "$PASO · $*"; }
incr(){ case "$1" in __BYTGON_*) printf '' ;; *) printf '%s' "$1" ;; esac; }

# ───────────────────────────── idioma (español o inglés) ─────────────────────────────
# Manda, por este orden: --idioma es|en (más abajo) · BYTGON_IDIOMA · lo que venía en la dirección (…/instalar.sh?lang=en) · el idioma
# de tu sistema (si es español, español; si no, inglés). El instalador está escrito en español: en inglés, cada mensaje ya compuesto
# pasa por las reglas de TRAD_EN (lo que no tenga regla sale en español). En español no se toca nada.
idioma_de(){ case "$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z')" in es|es[_.@-]*|esp*|spa*|castellano) printf es ;; en|en[_.@-]*|eng*|ing*) printf en ;; *) printf '' ;; esac; }
IDIOMA="$(idioma_de "${BYTGON_IDIOMA:-}")"
[ -n "$IDIOMA" ] || IDIOMA="$(idioma_de "$(incr "$BYT_I_LANG")")"
if [ -z "$IDIOMA" ]; then IDIOMA="$(idioma_de "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}")"; [ "$IDIOMA" = es ] || IDIOMA=en; fi
# (las reglas van en una función y no dentro de «$( … )»: el bash 3.2 de macOS no entiende un here-document dentro de una
# sustitución de órdenes —cuenta sus apóstrofos y paréntesis y la cierra donde no es—)
trad_en(){ cat <<'TRAD_EN_FIN'
# >>> TRAD_EN (lo incrusta idiomas/poner-idiomas.py: no editar aquí)
s#^✕ puerto no válido: \(.*\)$#✕ invalid port: \1#
s#^✕ dominio no válido: \(.*\) (ejemplo: mibytgon.com)$#✕ invalid domain: \1 (example: mybytgon.com)#
s#^✕ la clave lleva caracteres que no esperaba$#✕ the key contains unexpected characters#
s#^✕ no puedo crear una carpeta temporal$#✕ cannot create a temporary folder#
s#^✕ La instalación en un servidor necesita root. Lánzalo así:  \(.*\)   (o, para tu ordenador, sin sudo y sin --servidor)$#✕ Installing on a server needs root. Run it like this:  \1   (or, for your own computer, without sudo and without --servidor)#
s#^✕ La instalación no terminó. Arriba está el motivo; se puede volver a lanzar la misma orden.$#✕ The installation did not finish. The reason is above; the same command can be run again.#
s#^opción desconocida: \(.*\) (la ignoro)$#unknown option: \1 (ignored)#
s#^no conozco el idioma «\(.*\)» (vale es o en)$#unknown language «\1» (use es or en)#
s#^no conozco el huevo «\(.*\)»: uso el de agua (hay cuatro: agua, fuego, tierra, viento)$#unknown egg «\1»: using the water one (there are four: agua, fuego, tierra, viento)#
s#^Eres root y has pedido el modo local: Bytgon quedará en la carpeta de root y solo para este usuario.$#You are root and asked for local mode: Bytgon will live in root's folder, for this user only.#
s#^Bytgon\(.*\) · instalador para \(.*\) · modo servidor\(.*\)$#Bytgon\1 · installer for \2 · server mode\3#
s#^Bytgon\(.*\) · instalador para \(.*\) · modo local\(.*\)$#Bytgon\1 · installer for \2 · local mode\3#
s# · SOLO MIRAR (--probar)$# · LOOK ONLY (--probar)#
s#^Las descargas de Bytgon están cerradas con una clave mientras se terminan las pruebas. Si la tienes, lánzalo así:  \(.*\)clave=TU-CLAVE\(.*\)$#Bytgon downloads are locked with a key while testing is being finished. If you have it, run:  \1clave=YOUR-KEY\2#
s#^Esta orden de instalación ya no vale (caducó o ya se usó). Vuelve a \(.*\) y pide una nueva.$#This installation command is no longer valid (it expired or was already used). Go back to \1 and ask for a new one.#
s#^No llego a nodejs.org para descargar Node (\(.*\)). Comprueba tu conexión y vuelve a lanzarme.$#Cannot reach nodejs.org to download Node (\1). Check your connection and run me again.#
s#^No llego a \(.*\). Comprueba tu conexión a internet y vuelve a lanzar el instalador (se puede repetir las veces que haga falta).$#Cannot reach \1. Check your internet connection and run the installer again (it can be repeated as many times as needed).#
s#^No he podido descargar Bytgon de \(.*\) (respuesta \(.*\)). Vuelve a intentarlo en un minuto.$#Could not download Bytgon from \1 (response \2). Try again in a minute.#
s#^descargando Bytgon \(.*\)(\(.*\)de \(.*\))…$#downloading Bytgon \1(\2from \3)…#
s#^descargando \(.*\) de nodejs.org…$#downloading \1 from nodejs.org…#
s#^No tengo con qué comprobar la descarga (ni sha256sum, ni shasum, ni openssl).$#I have nothing to verify the download with (no sha256sum, shasum or openssl).#
s#^La descarga no coincide con su huella (esperaba \(.*\)… y llegó \(.*\)…). No instalo nada: vuelve a intentarlo.$#The download does not match its hash (expected \1… and got \2…). Nothing installed: try again.#
s#^descarga comprobada (sha256 \(.*\))$#download verified (sha256 \1)#
s#^El modo servidor es para Linux. En un Mac, lánzalo sin sudo: se instala para tu usuario.$#Server mode is for Linux. On a Mac, run it without sudo: it installs for your user.#
s#^carpeta: \(.*\) · puerto: \(.*\) · huevo: \(.*\) · dominio: \(.*\)$#folder: \1 · port: \2 · egg: \3 · domain: \4#
s#^carpeta: \(.*\) · puerto: \(.*\) · huevo: \(.*\)$#folder: \1 · port: \2 · egg: \3#
s#^Preparando el servidor (\(.*\))$#Preparing the server (\1)#
s#^\([0-9]*\) · El servidor$#\1 · The server#
s#^\([0-9]*\) · Descarga de Bytgon$#\1 · Downloading Bytgon#
s#^\([0-9]*\) · Tu equipo$#\1 · Your machine#
s#^instalando \(.*\)…$#installing \1…#
s#^No tengo curl y no he podido instalarlo. Instálalo (apt install curl) y vuelve a lanzarme.$#curl is missing and I could not install it. Install it (apt install curl) and run me again.#
s#^quedan solo \(.*\) MB libres en el disco: Bytgon con sus dependencias ocupa unos 700 MB$#only \1 MB free on the disk: Bytgon with its dependencies takes about 700 MB#
s#^ya hay un Bytgon en \(.*\): no descargo nada (para volver a poner el código de la semilla: --reparar)$#there is already a Bytgon in \1: nothing downloaded (to put the package's code back: --reparar)#
s#^Descargando Bytgon$#Downloading Bytgon#
s#^Descomprimiendo$#Unpacking#
s#^La carpeta \(.*\) ya existe, no está vacía y no es un Bytgon. Elige otra con --dir /ruta/nueva$#The folder \1 already exists, is not empty and is not a Bytgon. Choose another one with --dir /new/path#
s#^No he podido descomprimir la semilla (hace falta unzip o python3: apt install unzip).$#Could not unpack the package (unzip or python3 is needed: apt install unzip).#
s#^La semilla descargada no trae lo que esperaba (falta server.js). No instalo nada.$#The downloaded package does not contain what was expected (server.js is missing). Nothing installed.#
s#^No he podido escribir en \(.*\)\.$#Could not write to \1.#
s#^No puedo entrar en \(.*\)$#Cannot enter \1#
s#^con tu dominio, cuando el DNS apunte aquí: \(.*\)  (el mismo pase)$#with your domain, once the DNS points here: \1  (the same pass)#
s#^Bytgon ya vive en tu servidor$#Bytgon now lives on your server#
s#^   Vuelve a la página de \(.*\): el enlace de entrada ya te está esperando allí.$#   Go back to the \1 page: your entry link is already waiting for you there.#
s#^No hay Node oficial para este equipo (\(.*\)). Instala Node \(.*\) o posterior con el gestor de tu sistema y vuelve a lanzarme.$#There is no official Node for this machine (\1). Install Node \2 or later with your system's package manager and run me again.#
s#^Este sistema usa musl (Alpine): el Node oficial no funciona aquí. Instálalo con «apk add nodejs npm» y vuelve a lanzarme.$#This system uses musl (Alpine): the official Node does not work here. Install it with «apk add nodejs npm» and run me again.#
s#^nodejs.org no publica Node \(.*\) para \(.*\)\.$#nodejs.org does not publish Node \1 for \2.#
s#^No encuentro la huella de \(.*\) en la lista de nodejs.org: no lo instalo.$#Cannot find the hash of \1 in nodejs.org's list: not installing it.#
s#^La descarga de Node se cortó. Vuelve a lanzarme: se puede repetir.$#The Node download was cut off. Run me again: it can be repeated.#
s#^El Node descargado no coincide con la huella que publica nodejs.org. No lo instalo.$#The downloaded Node does not match the hash published by nodejs.org. Not installing it.#
s#^No puedo escribir en \(.*\)$#Cannot write to \1#
s#^No he podido descomprimir Node en \(.*\)\.$#Could not unpack Node in \1.#
s#^El Node oficial no arranca en este equipo (\(.*\)). Suele ser un sistema muy antiguo: instala Node \(.*\) con el gestor de tu sistema y vuelve a lanzarme.$#The official Node does not start on this machine (\1). It is usually a very old system: install Node \2 with your system's package manager and run me again.#
s#^ya tenías el Node portable de Bytgon (\(.*\))$#you already had Bytgon's portable Node (\1)#
s#^uso el Node de tu equipo: \(.*\)$#using your machine's Node: \1#
s#^En Termux hace falta el Node de Termux:  pkg install nodejs-lts   (y vuelve a lanzarme)$#On Termux you need Termux's Node:  pkg install nodejs-lts   (and run me again)#
s#^Node \(.*\) portable en \(.*\) (el oficial de nodejs.org, huella comprobada)$#portable Node \1 in \2 (the official one from nodejs.org, hash verified)#
s#^No sé cuál es tu carpeta personal (HOME).$#I do not know which is your home folder (HOME).#
s#^Este instalador es para Linux y macOS. En Windows: abre PowerShell y pega   \(.*\)   (o, en el símbolo del sistema:   \(.*\))$#This installer is for Linux and macOS. On Windows: open PowerShell and paste   \1   (or, in the Command Prompt:   \2)#
s#^Hace falta curl (o wget) para descargar. Instálalo y vuelve a lanzarme.$#curl (or wget) is needed to download. Install it and run me again.#
s#^Hace falta tar. Instálalo y vuelve a lanzarme.$#tar is needed. Install it and run me again.#
s#^No puedo crear \(.*\)$#Cannot create \1#
s#^La carpeta \(.*\) ya existe y no es un Bytgon. Muévela o elige otra carpeta con --dir.$#The folder \1 already exists and is not a Bytgon. Move it or choose another folder with --dir.#
s#^Quedan solo \(.*\) MB libres en tu disco y Bytgon necesita al menos 350 MB (unos 900 MB con las dependencias de vídeo). Libera espacio y vuelve a lanzarme.$#Only \1 MB free on your disk and Bytgon needs at least 350 MB (about 900 MB with the video dependencies). Free some space and run me again.#
s#^quedan \(.*\) MB libres: instalo sin las dependencias de vídeo (ffmpeg y ffprobe ocupan ~420 MB). Podrás ponerlas después con «npm install» en \(.*\)$#\1 MB free: installing without the video dependencies (ffmpeg and ffprobe take ~420 MB). You can add them later with «npm install» in \2#
s#^uso la copia del código que hay en \(.*\) (no descargo nada y no toco tus datos)$#using the copy of the code in \1 (nothing downloaded and your data untouched)#
s#^ya hay un Bytgon en \(.*\): no descargo nada y no toco tus datos (para volver a poner su código: --reparar)$#there is already a Bytgon in \1: nothing downloaded and your data untouched (to put its code back: --reparar)#
s#^No he podido descomprimir Bytgon.$#Could not unpack Bytgon.#
s#^No he podido reponer el código en \(.*\)\.$#Could not put the code back in \1.#
s#^código de la semilla \(.*\) repuesto en \(.*\) (tus datos, intactos)$#code of package \1 put back in \2 (your data, untouched)#
s#^server.js no pasa la comprobación con Node \(.*\). La copia está dañada: vuelve a lanzarme con --reparar.$#server.js does not pass the check with Node \1. The copy is damaged: run me again with --reparar.#
s#^Esta copia de Bytgon es anterior a los instaladores públicos (le falta instaladores/local.mjs). Vuelve a lanzarme con --reparar: repone el código y no toca tus datos.$#This copy of Bytgon predates the public installers (instaladores/local.mjs is missing). Run me again with --reparar: it puts the code back and does not touch your data.#
s#^Bytgon \(.*\) en \(/.*\)$#Bytgon \1 in \2#
s# MB libres · carpeta # MB free · folder #
s# MB libres$# MB free#
s#Instalador del servidor de Bytgon\(.*\) · carpeta: #Bytgon server installer\1 · folder: #
s#modo: \(.*\) · puerto: \(.*\) · root: \(.*\) · systemd: \(.*\) · paquetes: #mode: \1 · port: \2 · root: \3 · systemd: \4 · packages: #
s#Necesito permisos de administrador para instalar Node, el servicio y nginx — pido sudo…#I need administrator rights to install Node, the service and nginx — asking for sudo…#
s#Herramientas base$#Base tools#
s#faltan:\(.*\) → los instalo$#missing:\1 → installing them#
s#curl, tar y ca-certificates listos$#curl, tar and ca-certificates ready#
s#Node.js y npm$#Node.js and npm#
s#descargando \(.*\) (~50 MB)…#downloading \1 (~50 MB)…#
s#Node \(.*\) + npm \(.*\) instalados en \(.*\) (tarball oficial)#Node \1 + npm \2 installed in \3 (official tarball)#
s#no hay Node → instalo Node \(.*\) + npm#no Node found → installing Node \1 + npm#
s#Node \(.*\) es antiguo → instalo Node \(.*\)$#Node \1 is old → installing Node \2#
s#No he podido instalar Node \(.*\) + npm. A mano (Debian/Ubuntu):  \(.*\)   — y vuelve a ejecutar este instalador.#Could not install Node \1 + npm. By hand (Debian/Ubuntu):  \2   — and run this installer again.#
s#Dependencias (ffmpeg-static, ffprobe-static — solo para el estudio de vídeo)$#Dependencies (ffmpeg-static, ffprobe-static — only for the video studio)#
s#saltado (--sin-npm)#skipped (--sin-npm)#
s#saltado (--sin-servicio)#skipped (--sin-servicio)#
s#node_modules ya está completo#node_modules is already complete#
s#npm install… (puede tardar un minuto; si tu red bloquea GitHub, sigo sin ellas)#npm install… (it can take a minute; if your network blocks GitHub, I go on without them)#
s#dependencias instaladas$#dependencies installed#
s#instaladas sin descargar los binarios de ffmpeg (red). El vídeo usará el ffmpeg del sistema: apt install ffmpeg#installed without downloading the ffmpeg binaries (network). Video will use the system ffmpeg: apt install ffmpeg#
s#npm install falló — Bytgon arranca igual (solo el estudio de vídeo necesita ffmpeg). Reintenta luego: npm install#npm install failed — Bytgon starts anyway (only the video studio needs ffmpeg). Retry later: npm install#
s#Comprobación del corazón$#Checking the heart#
s#.env listo (con tu pase de instalación: solo quien lo traiga podrá crear el acceso de dueño)#.env ready (with your installation pass: only whoever carries it can create the owner's access)#
s#Bytgon siempre encendido$#Bytgon always on#
s#servicio bytgon ACTIVO y respondiendo en #bytgon service ACTIVE and answering on #
s#el servicio no responde todavía. Últimas líneas del registro:#the service is not answering yet. Last lines of the log:#
s#el puerto \(.*\) está ocupado por otro proceso: usa --puerto 4100#port \1 is taken by another process: use --puerto 4100#
s#Bytgon no arrancó. Mira: #Bytgon did not start. Look at: #
s#Bytgon no arrancó (mira \(.*\))#Bytgon did not start (look at \1)#
s#Bytgon corriendo en segundo plano (pid \(.*\); log: \(.*\))#Bytgon running in the background (pid \1; log: \2)#
s#Puerta de entrada (nginx en el puerto 80)$#Front door (nginx on port 80)#
s#saltado → Bytgon responde directo en el puerto #skipped → Bytgon answers directly on port #
s#no pude instalar nginx: entra por \(.*\) (abre ese puerto en el firewall)#could not install nginx: go in through \1 (open that port in the firewall)#
s#nginx sirve Bytgon en el puerto 80 (http://TU-IP/ abre directo)#nginx serves Bytgon on port 80 (http://YOUR-IP/ opens directly)#
s#nginx cargó pero no responde en :80 (¿otro servicio ocupa el puerto 80?). Bytgon sigue en el puerto #nginx loaded but does not answer on :80 (is another service using port 80?). Bytgon is still on port #
s#nginx -t falló; restauro la configuración anterior. Detalle:#nginx -t failed; restoring the previous configuration. Detail:#
s#^\(.*\)saltado$#\1skipped#
s#ufw: puertos 80 y 443 abiertos (SSH intacto)#ufw: ports 80 and 443 open (SSH untouched)#
s#firewalld: http y https abiertos#firewalld: http and https open#
s#sin firewall local activo (si tu proveedor tiene firewall en su panel, abre el puerto 80 y 443)#no local firewall active (if your provider has a firewall in its panel, open ports 80 and 443)#
s#¿Dónde vive?$#Where does it live?#
s#dominio \(.*\) asignado a Bytgon: vhost listo y HTTPS real en ~1 min (si el DNS ya apunta a \(.*\))#domain \1 assigned to Bytgon: vhost ready and real HTTPS in ~1 min (if the DNS already points to \2)#
s#no pude asignar \(.*\): #could not assign \1: #
s#si otra web de este servidor ya usa ese dominio, Bytgon no lo toca: elige otro (p. ej. \(.*\)) o decide en Setup → 🌐#if another site on this server already uses that domain, Bytgon does not touch it: choose another (e.g. \1) or decide in Setup → 🌐#
s#🐲  BYTGON YA VIVE EN ESTE SERVIDOR#🐲  BYTGON NOW LIVES ON THIS SERVER#
s#Abre ESTE enlace en tu navegador (lleva tu pase de instalación: es solo tuyo):#Open THIS link in your browser (it carries your installation pass: it is yours alone):#
s#1 · Escribe tu correo (y, si quieres, una contraseña) → «Crear mi acceso y entrar»#1 · Type your email (and a password, if you want one) and create your access#
s#2 · Ya estás dentro. La IA y todo lo demás se conectan después, desde el panel.#2 · You are in. The model and everything else are connected later, from the panel.#
s#¿Pierdes el enlace? En este servidor:  #Lost the link? On this server:  #
s#Con tu dominio:         \(.*\)   (el mismo pase; HTTPS real solo, en ~1 min)#With your domain:        \1   (the same pass; real HTTPS by itself, in ~1 min)#
s#Cifrado y con micrófono: \(.*\)   (certificado del propio servidor: acepta el aviso una vez)#Encrypted, with microphone: \1   (the server's own certificate: accept the warning once)#
s#Después, la dirección de todos los días:  #After that, the everyday address:  #
s#Accesible desde fuera: sí$#Reachable from outside: yes#
s#Accesible desde fuera: no (¿firewall del proveedor?)#Reachable from outside: no (provider's firewall?)#
s#Accesible desde fuera: no comprobado#Reachable from outside: not checked#
s#Servicio: systemctl status bytgon · registro: journalctl -u bytgon -f · reiniciar: systemctl restart bytgon#Service: systemctl status bytgon · log: journalctl -u bytgon -f · restart: systemctl restart bytgon#
s#Proceso: pid \(.*\) · registro: #Process: pid \1 · log: #
s#Dominio propio: apunta el DNS a \(.*\) y abre http://tudominio/ — Bytgon crea el HTTPS solo.#Your own domain: point the DNS to \1 and open http://yourdomain/ — Bytgon sets up HTTPS by itself.#
s#Mucho amor y muchas bendiciones. 💛#Much love and many blessings. 💛#
s#Otro Bytgon en este servidor: «\(.*\)»#Another Bytgon on this server: "\1"#
s#^Esta versión de Bytgon todavía no sabe instalar un segundo Bytgon en el mismo servidor.$#This version of Bytgon cannot install a second Bytgon on the same server yet.#
s#^¿quieres OTRO Bytgon en este servidor, sin tocar este? Vuelve a lanzarme con --nombre <nombre> \[--dominio X\]$#Want ANOTHER Bytgon on this server, without touching this one? Run me again with --nombre <name> [--dominio X]#
s#En este servidor ya hay un Bytgon (servicio «bytgon» en \(.*\)). Para instalar OTRO sin tocarlo:  sudo bash \(.*\)/scripts/otro-bytgon.sh <nombre> \[--dominio X\]#This server already has a Bytgon (service "bytgon" in \1). To install ANOTHER one without touching it:  sudo bash \2/scripts/otro-bytgon.sh <name> [--dominio X]#
# <<< TRAD_EN
TRAD_EN_FIN
}
TRAD_EN="$(trad_en)"
tr_(){ if [ "$IDIOMA" = en ]; then printf '%s' "$1" | sed -e "$TRAD_EN" 2>/dev/null || printf '%s' "$1"; else printf '%s' "$1"; fi; }
dile(){ printf '%s\n' "$(tr_ "$*")" >&2; }

# ───────────────────────────── argumentos ─────────────────────────────
MODO=""; PROBAR=0; DIR_ARG="${BYTGON_DIR:-}"; PUERTO_ARG="${BYTGON_PUERTO:-}"; HUEVO="${BYTGON_HUEVO:-}"; DOMINIO=""
NOMBRE_OTRO=""; RED=0; AUTOARRANQUE=1; ABRIR=1; NUBE=1; LIGERO=0; NODE_PORTABLE=0; REPARAR=0; AVISAR=1; TERMUX=0; CLAVE="${BYTGON_CLAVE:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --probar|--comprobar|--dry-run) PROBAR=1 ;;
    --local|--usuario) MODO="local" ;;
    --servidor|--vps) MODO="servidor" ;;
    --termux) TERMUX=1; MODO="local" ;;
    --dir) shift; DIR_ARG="${1:-}" ;;            --dir=*) DIR_ARG="${1#*=}" ;;
    --puerto|--port) shift; PUERTO_ARG="${1:-}" ;; --puerto=*|--port=*) PUERTO_ARG="${1#*=}" ;;
    --huevo) shift; HUEVO="${1:-}" ;;            --huevo=*) HUEVO="${1#*=}" ;;
    --dominio|--domain) shift; DOMINIO="${1:-}" ;; --dominio=*|--domain=*) DOMINIO="${1#*=}" ;;
    --clave) shift; CLAVE="${1:-}" ;;            --clave=*) CLAVE="${1#*=}" ;;
    --nombre|--name) shift; NOMBRE_OTRO="${1:-}"; MODO="servidor" ;; --nombre=*|--name=*) NOMBRE_OTRO="${1#*=}"; MODO="servidor" ;;
    --idioma|--lang) shift; _i="$(idioma_de "${1:-}")"; if [ -n "$_i" ]; then IDIOMA="$_i"; else aviso "no conozco el idioma «${1:-}» (vale es o en)"; fi ;;
    --idioma=*|--lang=*) _i="$(idioma_de "${1#*=}")"; if [ -n "$_i" ]; then IDIOMA="$_i"; else aviso "no conozco el idioma «${1#*=}» (vale es o en)"; fi ;;
    --red) RED=1 ;;
    --sin-arranque-automatico|--sin-autoarranque) AUTOARRANQUE=0 ;;
    --sin-abrir) ABRIR=0 ;;
    --sin-nube) NUBE=0 ;;
    --ligero|--sin-npm) LIGERO=1 ;;
    --node-portable) NODE_PORTABLE=1 ;;
    --reparar) REPARAR=1 ;;
    --sin-avisar) AVISAR=0 ;;
    -h|--help|ayuda) if [ "$IDIOMA" = en ]; then echo "Bytgon installer. Options: --idioma es|en (language) · --probar (look only, changes nothing) · --local | --servidor · --dir PATH · --puerto N (port) · --huevo agua|fuego|tierra|viento (egg) · --dominio X (server: domain) · --red (reachable from your network) · --ligero (without the video dependencies) · --sin-nube (no calls to Bytgon Cloud) · --sin-abrir (do not open the browser) · --sin-arranque-automatico (do not start at login) · --node-portable · --reparar (put the code back; your data untouched). Full guide: instaladores/README.md"; elif [ -f "${BASH_SOURCE[0]:-}" ]; then sed -n '2,42p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; else echo "Opciones: --probar --local --servidor --dir RUTA --puerto N --huevo ID --dominio X --red --ligero --sin-nube --sin-abrir --sin-arranque-automatico --reparar --clave X"; fi; exit 0 ;;
    *) aviso "opción desconocida: $1 (la ignoro)" ;;
  esac
  shift
done
[ "${BYTGON_SIN_ABRIR:-}" = 1 ] && ABRIR=0

ORIGEN="${BYTGON_ORIGEN:-$(incr "$BYT_I_ORIGEN")}"; ORIGEN="${ORIGEN:-https://bytgon.com}"; ORIGEN="${ORIGEN%/}"
NODE_DIST="${BYTGON_NODE_DIST:-https://nodejs.org/dist}"; NODE_DIST="${NODE_DIST%/}"
NODE_RAMA=22                                   # la rama de Node probada con Bytgon
SEM_VERSION="$(incr "$BYT_I_VERSION")"; SEM_SHA="$(incr "$BYT_I_SHA256")"; SEM_BYTES="$(incr "$BYT_I_BYTES")"
[ -n "$CLAVE" ] || CLAVE="$(incr "$BYT_I_CLAVE")"
SESION="${BYTGON_SESION:-$(incr "$BYT_I_SESION")}"
[ -n "$DOMINIO" ] || DOMINIO="$(incr "$BYT_I_DOMINIO")"
[ -n "$HUEVO" ] || HUEVO="$(incr "$BYT_I_HUEVO")"
HUEVO="$(printf '%s' "${HUEVO:-agua}" | tr 'A-Z' 'a-z' | tr -d ' ')"
case "$HUEVO" in agua|fuego|tierra|viento) ;; *) aviso "no conozco el huevo «$HUEVO»: uso el de agua (hay cuatro: agua, fuego, tierra, viento)"; HUEVO="agua" ;; esac
case "${PUERTO_ARG:-4000}" in ''|*[!0-9]*) dile "✕ puerto no válido: $PUERTO_ARG"; exit 1 ;; esac
if [ -n "$DOMINIO" ] && ! printf '%s' "$DOMINIO" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'; then dile "✕ dominio no válido: $DOMINIO (ejemplo: mibytgon.com)"; exit 1; fi
case "$CLAVE" in *[!A-Za-z0-9._~-]*) dile "✕ la clave lleva caracteres que no esperaba"; exit 1 ;; esac
case "$SESION" in *[!A-Za-z0-9_-]*) SESION="" ;; esac

# ───────────────────────────── utilidades ─────────────────────────────
TMP=""
limpiar_tmp(){ if [ -n "$TMP" ] && [ -d "$TMP" ]; then rm -rf "$TMP" 2>/dev/null || true; fi; }
trap 'limpiar_tmp' EXIT
trap 'limpiar_tmp; exit 130' INT TERM
hacer_tmp(){ [ -n "$TMP" ] && return 0; TMP="$(mktemp -d "${TMPDIR:-/tmp}/bytgon-instalar.XXXXXX" 2>/dev/null)" || TMP="${TMPDIR:-/tmp}/bytgon-instalar.$$"; mkdir -p "$TMP" || { dile "✕ no puedo crear una carpeta temporal"; exit 1; }; }
CURL_CLAVE=()
[ -n "$CLAVE" ] && CURL_CLAVE=(-H "x-bytgon-clave: $CLAVE")
bajar(){   # bajar URL DESTINO [con-clave]  → 0 si bajó
  local url="$1" dst="$2" clave="${3:-}"
  if tiene curl; then
    if [ -n "$clave" ] && [ ${#CURL_CLAVE[@]} -gt 0 ]; then curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 --max-time 1800 -sS "${CURL_CLAVE[@]}" -o "$dst" "$url"
    else curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 --max-time 1800 -sS -o "$dst" "$url"; fi
  elif tiene wget; then
    if [ -n "$clave" ] && [ -n "$CLAVE" ]; then wget -q --tries=3 --timeout=30 --header="x-bytgon-clave: $CLAVE" -O "$dst" "$url"; else wget -q --tries=3 --timeout=30 -O "$dst" "$url"; fi
  else return 127; fi
}
leer(){ local f; hacer_tmp; f="$TMP/leer.$$.$RANDOM"; bajar "$1" "$f" "${2:-}" >/dev/null 2>&1 || { rm -f "$f"; return 1; }; cat "$f"; rm -f "$f"; }
codigo_http(){   # el código con que responde una dirección (con HEAD: no descarga nada)
  local c=""; tiene curl || { echo 000; return; }
  if [ ${#CURL_CLAVE[@]} -gt 0 ]; then c="$(curl -s -I -o /dev/null -m 20 -w '%{http_code}' "${CURL_CLAVE[@]}" "$1" 2>/dev/null)"; else c="$(curl -s -I -o /dev/null -m 20 -w '%{http_code}' "$1" 2>/dev/null)"; fi
  printf '%s' "${c:-000}"
}
sha_de(){
  if tiene sha256sum; then sha256sum "$1" | awk '{print $1}'
  elif tiene shasum; then shasum -a 256 "$1" | awk '{print $1}'
  elif tiene openssl; then openssl dgst -sha256 "$1" | awk '{print $NF}'
  else return 1; fi
}
aleatorio(){ if tiene openssl; then openssl rand -hex 16 2>/dev/null; else head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n'; fi; }
mb_de(){ awk -v b="${1:-0}" 'BEGIN { printf "%.0f", b / 1048576 }'; }
libre_mb(){ df -Pk "$1" 2>/dev/null | awk 'NR==2 { printf "%d", $4 / 1024 }'; }
json_txt(){ printf '%s' "$1" | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | cut -c1-300; }
asegura_env(){ grep -qs "^$1=" .env 2>/dev/null && return 0; printf '%s=%s\n' "$1" "$2" >> .env; }   # jamás pisa lo que ya hay
valor_env(){ grep "^$1=" "$2" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"'"'" ; }

# Progreso hacia la página de bytgon.com (solo si la instalación se lanzó desde allí). Nunca bloquea ni hace fallar nada.
N_AVISO=0
avisa(){   # avisa CLAVE TEXTO [estado] [enlace]
  [ -n "${SESION:-}" ] && [ "${AVISAR:-1}" = 1 ] && [ "${PROBAR:-0}" = 0 ] && tiene curl || return 0
  N_AVISO=$((N_AVISO+1))
  local cuerpo; cuerpo="{\"n\":$N_AVISO,\"clave\":\"$(json_txt "$1")\",\"texto\":\"$(json_txt "$(tr_ "$2")")\",\"estado\":\"$(json_txt "${3:-en-curso}")\""
  [ -n "${4:-}" ] && cuerpo="$cuerpo,\"enlace\":\"$(json_txt "$4")\""
  curl -fsS -m 8 -X POST "$ORIGEN/api/instalacion/$SESION/paso" -H 'content-type: application/json' -d "$cuerpo}" >/dev/null 2>&1 || true
}

# ───────────────────────────── el equipo ─────────────────────────────
SO="$(uname -s 2>/dev/null || echo desconocido)"; ARQ_RAW="$(uname -m 2>/dev/null || echo desconocida)"
case "$ARQ_RAW" in x86_64|amd64) ARQ="x64" ;; aarch64|arm64) ARQ="arm64" ;; *) ARQ="" ;; esac
case "$SO" in Linux) SO_NODE="linux" ;; Darwin) SO_NODE="darwin" ;; *) SO_NODE="" ;; esac
case "${PREFIX:-}" in *com.termux*) TERMUX=1; [ -n "$MODO" ] || MODO="local" ;; esac
[ "$TERMUX" = 1 ] && SO_NODE="android"
MUSL=0; if [ "$SO" = Linux ] && [ "$TERMUX" = 0 ]; then { [ -f /etc/alpine-release ] || (ldd --version 2>&1 | grep -qi musl); } && MUSL=1; fi
WSL=0; grep -qi microsoft /proc/version 2>/dev/null && WSL=1
SOY_ROOT=0; [ "$(id -u 2>/dev/null || echo 1)" = "0" ] && SOY_ROOT=1
[ -n "$MODO" ] || { if [ "$SOY_ROOT" = 1 ]; then MODO="servidor"; else MODO="local"; fi; }
NOMBRE_SO="$SO"; if [ -r /etc/os-release ]; then NOMBRE_SO="$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-Linux}")"; elif [ "$SO" = Darwin ]; then NOMBRE_SO="macOS $(sw_vers -productVersion 2>/dev/null || true)"; fi
[ "$TERMUX" = 1 ] && NOMBRE_SO="Android (Termux)"

# ¿Me han lanzado desde una copia del código? (instaladores/instalar.sh con server.js al lado)
AQUI=""; EN_SITIO=""
if [ -f "${BASH_SOURCE[0]:-}" ]; then
  AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd -P)"
  if [ -n "$AQUI" ] && [ -f "$AQUI/../server.js" ] && [ -f "$AQUI/../package.json" ]; then EN_SITIO="$(cd "$AQUI/.." && pwd -P)"; fi
fi

if [ "$MODO" = "servidor" ] && [ "$SOY_ROOT" = 0 ]; then
  dile "✕ La instalación en un servidor necesita root. Lánzalo así:  curl -fsSL $ORIGEN/instalar.sh | sudo bash   (o, para tu ordenador, sin sudo y sin --servidor)"; exit 1
fi
if [ "$MODO" = "local" ] && [ "$SOY_ROOT" = 1 ] && [ "$TERMUX" = 0 ]; then
  aviso "Eres root y has pedido el modo local: Bytgon quedará en la carpeta de root y solo para este usuario."
fi

# La primera línea dice QUÉ Bytgon se va a instalar: la versión de la semilla que sirve bytgon.com (o la de esta copia del código)
VER_BYTGON="$SEM_VERSION"
if [ -z "$VER_BYTGON" ] && [ -n "$EN_SITIO" ] && [ -f "$EN_SITIO/VERSION-SEMILLA.json" ]; then VER_BYTGON="$(sed -n 's/.*"version" *: *"\([0-9][0-9.]*\)".*/\1/p' "$EN_SITIO/VERSION-SEMILLA.json" | head -n1)"; fi
decir "Bytgon${VER_BYTGON:+ $VER_BYTGON} · instalador para $NOMBRE_SO · $ARQ_RAW · modo $MODO$([ "$PROBAR" = 1 ] && printf ' · SOLO MIRAR (--probar)')"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
#  LA SEMILLA: de dónde sale, cuánto pesa y cuál es su huella
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
URL_SEMILLA="$ORIGEN/api/semilla"; [ -n "$SESION" ] && URL_SEMILLA="$ORIGEN/i/$SESION/semilla"
conocer_semilla(){   # rellena SEM_VERSION, SEM_SHA y SEM_BYTES si este archivo no los trae escritos
  [ -n "$SEM_SHA" ] && return 0
  local j; j="$(leer "$ORIGEN/api/estado" con-clave)" || return 1
  SEM_SHA="$(printf '%s' "$j" | tr -d '\n' | sed -n 's/.*"semilla"[^}]*"sha256" *: *"\([0-9a-f]\{64\}\)".*/\1/p')"
  SEM_VERSION="$(printf '%s' "$j" | tr -d '\n' | sed -n 's/.*"semilla"[^}]*"version" *: *"\([0-9.]*\)".*/\1/p')"
  SEM_BYTES="$(printf '%s' "$j" | tr -d '\n' | sed -n 's/.*"semilla"[^}]*"bytes" *: *\([0-9]*\).*/\1/p')"
  [ -n "$SEM_SHA" ]
}
explicar_puerta(){   # por qué no se puede descargar
  local c; c="$(codigo_http "$URL_SEMILLA")"
  case "$c" in
    401|403) fallo "Las descargas de Bytgon están cerradas con una clave mientras se terminan las pruebas. Si la tienes, lánzalo así:  curl -fsSL '$ORIGEN/instalar.sh?clave=TU-CLAVE' | bash" ;;
    404|410) fallo "Esta orden de instalación ya no vale (caducó o ya se usó). Vuelve a $ORIGEN y pide una nueva." ;;
    000) fallo "No llego a $ORIGEN. Comprueba tu conexión a internet y vuelve a lanzar el instalador (se puede repetir las veces que haga falta)." ;;
    *) fallo "No he podido descargar Bytgon de $ORIGEN (respuesta $c). Vuelve a intentarlo en un minuto." ;;
  esac
}
bajar_semilla(){   # bajar_semilla DESTINO.zip  → descarga y COMPRUEBA la huella
  local zip="$1" got
  conocer_semilla || explicar_puerta
  nota "descargando Bytgon ${SEM_VERSION:+$SEM_VERSION }(${SEM_BYTES:+$(mb_de "$SEM_BYTES") MB, }de $ORIGEN)…"
  bajar "$URL_SEMILLA" "$zip" con-clave 2>/dev/null || explicar_puerta
  got="$(sha_de "$zip")" || fallo "No tengo con qué comprobar la descarga (ni sha256sum, ni shasum, ni openssl)."
  [ "$got" = "$SEM_SHA" ] || { rm -f "$zip"; fallo "La descarga no coincide con su huella (esperaba ${SEM_SHA:0:12}… y llegó ${got:0:12}…). No instalo nada: vuelve a intentarlo."; }
  ok "descarga comprobada (sha256 ${SEM_SHA:0:16}…)"
}

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
#  MODO SERVIDOR (root): descargar en /opt/bytgon y pasar el testigo al instalador de la semilla
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
instalar_paquetes(){
  if tiene apt-get; then DEBIAN_FRONTEND=noninteractive apt-get update -qq </dev/null >/dev/null 2>&1 || true; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$@" </dev/null >/dev/null 2>&1
  elif tiene dnf; then dnf install -y -q "$@" </dev/null >/dev/null 2>&1
  elif tiene yum; then yum install -y -q "$@" </dev/null >/dev/null 2>&1
  elif tiene apk; then apk add --no-cache -q "$@" </dev/null >/dev/null 2>&1
  elif tiene zypper; then zypper -n -q install "$@" </dev/null >/dev/null 2>&1
  elif tiene pacman; then pacman -Sy --noconfirm --needed -q "$@" </dev/null >/dev/null 2>&1
  else return 1; fi
}
descomprimir_sin_node(){   # descomprimir_sin_node ZIP DESTINO
  if tiene unzip; then unzip -q -o "$1" -d "$2"
  elif tiene python3; then python3 -c 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); [sys.exit("ruta rara: " + n) for n in z.namelist() if n.startswith("/") or ".." in n.split("/")]; z.extractall(sys.argv[2])' "$1" "$2"
  elif tiene bsdtar; then bsdtar -xf "$1" -C "$2"
  else return 127; fi
}
otro_bytgon(){   # v271 · OTRO Bytgon en este servidor: cada uno en su contenedor (lo hace scripts/otro-bytgon.sh de la semilla)
  [ "$SO" = Linux ] || fallo "El modo servidor es para Linux. En un Mac, lánzalo sin sudo: se instala para tu usuario."
  if [ "$PROBAR" = 1 ]; then
    echo "MODO=servidor"; echo "IDIOMA=$IDIOMA"; echo "OTRO_BYTGON=$NOMBRE_OTRO"; echo "DOMINIO=${DOMINIO:-}"
    echo "PLAN=descargar la semilla de $ORIGEN y comprobar su huella; scripts/otro-bytgon.sh $NOMBRE_OTRO (contenedor propio en /opt/bytgon-$NOMBRE_OTRO, su puerto${DOMINIO:+, $DOMINIO con HTTPS}); enlace con el pase"
    echo "NO_SE_HA_CAMBIADO_NADA=si"; exit 0
  fi
  titulo "Otro Bytgon en este servidor: «$NOMBRE_OTRO»"
  tiene curl || { nota "instalando curl…"; instalar_paquetes curl ca-certificates || true; }
  tiene curl || fallo "No tengo curl y no he podido instalarlo. Instálalo (apt install curl) y vuelve a lanzarme."
  hacer_tmp; bajar_semilla "$TMP/semilla.zip"
  tiene unzip || tiene python3 || tiene bsdtar || { nota "instalando unzip…"; instalar_paquetes unzip || true; }
  mkdir -p "$TMP/semilla" && descomprimir_sin_node "$TMP/semilla.zip" "$TMP/semilla" || fallo "No he podido descomprimir la semilla (hace falta unzip o python3: apt install unzip)."
  [ -f "$TMP/semilla/scripts/otro-bytgon.sh" ] || fallo "Esta versión de Bytgon todavía no sabe instalar un segundo Bytgon en el mismo servidor."
  local a=("$NOMBRE_OTRO" --huevo "$HUEVO" --idioma "$IDIOMA") rc=0
  [ -n "$DOMINIO" ] && a+=(--dominio "$DOMINIO"); [ -n "$PUERTO_ARG" ] && a+=(--puerto "$PUERTO_ARG"); [ "$LIGERO" = 1 ] && a+=(--ligero)
  BYTGON_SEMILLA_ZIP="$TMP/semilla.zip" BYTGON_ORIGEN="$ORIGEN" bash "$TMP/semilla/scripts/otro-bytgon.sh" "${a[@]}" || rc=$?
  limpiar_tmp; exit "$rc"
}
modo_servidor(){
  [ -n "$NOMBRE_OTRO" ] && otro_bytgon
  local DIR="${DIR_ARG:-/opt/bytgon}" PUERTO="${PUERTO_ARG:-4000}" hay=0
  [ "$SO" = Linux ] || fallo "El modo servidor es para Linux. En un Mac, lánzalo sin sudo: se instala para tu usuario."
  [ -n "$EN_SITIO" ] && [ -z "$DIR_ARG" ] && DIR="$EN_SITIO"
  [ -f "$DIR/server.js" ] && hay=1
  nota "carpeta: $DIR · puerto: $PUERTO · huevo: $HUEVO${DOMINIO:+ · dominio: $DOMINIO}"
  if [ "$PROBAR" = 1 ]; then
    echo "MODO=servidor"; echo "IDIOMA=$IDIOMA"; echo "DIR=$DIR"; echo "YA_HAY_BYTGON=$([ $hay = 1 ] && echo si || echo no)"; echo "HUEVO=$HUEVO"; echo "DOMINIO=${DOMINIO:-}"
    echo "LIBRE_MB=$(libre_mb "$(dirname "$DIR")")"
    if [ $hay = 1 ] && [ "$REPARAR" = 0 ]; then echo "PLAN=no descargo nada (ya hay un Bytgon en $DIR); repaso la instalación con su instalador y enseño el enlace"
    else echo "PLAN=descargar la semilla de $ORIGEN y comprobar su huella; descomprimir en $DIR; scripts/instalar-bytgon.sh (Node $NODE_RAMA, servicio, nginx, HTTPS, cortafuegos); enlace con el pase"; fi
    [ $hay = 1 ] && bash "$DIR/scripts/instalar-bytgon.sh" --comprobar --dir "$DIR" --puerto "$PUERTO" 2>/dev/null | grep -E '^[A-Z_]+=' || true
    echo "NO_SE_HA_CAMBIADO_NADA=si"; exit 0
  fi
  avisa preparar "Preparando el servidor ($NOMBRE_SO)"
  titulo "El servidor"
  tiene curl || { nota "instalando curl…"; instalar_paquetes curl ca-certificates || true; }
  tiene curl || fallo "No tengo curl y no he podido instalarlo. Instálalo (apt install curl) y vuelve a lanzarme."
  local L; L="$(libre_mb "$(dirname "$DIR")")"; [ -n "$L" ] && [ "$L" -lt 1200 ] && aviso "quedan solo ${L} MB libres en el disco: Bytgon con sus dependencias ocupa unos 700 MB"
  ok "$NOMBRE_SO · $ARQ_RAW · ${L:-?} MB libres"
  if [ $hay = 1 ] && [ "$REPARAR" = 0 ]; then
    ok "ya hay un Bytgon en $DIR: no descargo nada (para volver a poner el código de la semilla: --reparar)"
    nota "¿quieres OTRO Bytgon en este servidor, sin tocar este? Vuelve a lanzarme con --nombre <nombre> [--dominio X]"
  else
    titulo "Descarga de Bytgon"
    avisa descarga "Descargando Bytgon"
    if [ -d "$DIR" ] && [ $hay = 0 ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then fallo "La carpeta $DIR ya existe, no está vacía y no es un Bytgon. Elige otra con --dir /ruta/nueva"; fi
    hacer_tmp; bajar_semilla "$TMP/semilla.zip"
    avisa descomprimir "Descomprimiendo"
    tiene unzip || tiene python3 || tiene bsdtar || { nota "instalando unzip…"; instalar_paquetes unzip || true; }
    mkdir -p "$TMP/semilla" && descomprimir_sin_node "$TMP/semilla.zip" "$TMP/semilla" || fallo "No he podido descomprimir la semilla (hace falta unzip o python3: apt install unzip)."
    [ -f "$TMP/semilla/server.js" ] && [ -f "$TMP/semilla/scripts/instalar-bytgon.sh" ] || fallo "La semilla descargada no trae lo que esperaba (falta server.js). No instalo nada."
    mkdir -p "$DIR" && cp -R "$TMP/semilla/." "$DIR/" || fallo "No he podido escribir en $DIR."
    ok "Bytgon ${SEM_VERSION:-} en $DIR"
  fi
  cd "$DIR" || fallo "No puedo entrar en $DIR"
  [ -f .env ] || { printf '# 🐲 Bytgon — variables de entorno (creado por instalar.sh %s el %s)\n' "$VERSION_INSTALADOR_PUBLICO" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > .env; chmod 600 .env 2>/dev/null || true; }
  asegura_env BYTGON_HUEVO "$HUEVO"
  asegura_env BYTGON_LANG "$IDIOMA"
  [ "$NUBE" = 0 ] && asegura_env BYTGON_CLOUD 0
  # el instalador de la casa hace el resto; su salida se enseña tal cual y cada paso se cuenta a la página
  local args=(--dir "$DIR" --puerto "$PUERTO"); [ -n "$DOMINIO" ] && args+=(--dominio "$DOMINIO"); [ "$LIGERO" = 1 ] && args+=(--sin-npm)
  hacer_tmp; local sal="$TMP/instalador.salida" rc=0 linea t
  : > "$sal"
  ( BYTGON_DIR="$DIR" PORT="$PUERTO" bash "$DIR/scripts/instalar-bytgon.sh" "${args[@]}" </dev/null 2>&1; echo "__RC__=$?" ) | while IFS= read -r linea; do
    case "$linea" in __RC__=*) printf '%s\n' "$linea" >> "$sal"; continue ;; esac
    # el instalador de la casa se presenta con SU número interno («Instalador Bytgon v222»): parece una versión antigua de Bytgon
    if [[ "$linea" =~ ^(.*)Instalador\ Bytgon\ v[0-9.]+\ ·\ (.*)$ ]]; then linea="${BASH_REMATCH[1]}Instalador del servidor de Bytgon${SEM_VERSION:+ $SEM_VERSION} · ${BASH_REMATCH[2]}"; fi
    printf '%s\n' "$(tr_ "$linea")"; printf '%s\n' "$linea" >> "$sal"
    t="$(printf '%s' "$linea" | sed -n 's/^.*🐲 [0-9][0-9]* · \(.*\)$/\1/p' | sed 's/\x1b\[[0-9;]*m//g')"
    [ -n "$t" ] && avisa paso "$t"
  done
  rc="$(sed -n 's/^__RC__=//p' "$sal" | tail -n1)"; rc="${rc:-1}"
  if [ "$rc" != 0 ]; then
    avisa error "$(grep -E '✕|⚠' "$sal" | tail -n1 | sed 's/\x1b\[[0-9;]*m//g' | cut -c1-200)" error
    printf '\n%s%s%s\n' "$C3" "$(tr_ "✕ La instalación no terminó. Arriba está el motivo; se puede volver a lanzar la misma orden.")" "$C0" >&2; limpiar_tmp; exit 1
  fi
  local enlace; enlace="$(sed -n 's/^BYTGON_SETUP_URL=//p' "$sal" | tail -n1)"
  [ -n "$DOMINIO" ] && [ -n "$enlace" ] && nota "con tu dominio, cuando el DNS apunte aquí: https://$DOMINIO/setup.html?token=…  (el mismo pase)"
  avisa listo "Bytgon ya vive en tu servidor" listo "$enlace"
  [ -n "$SESION" ] && [ "$AVISAR" = 1 ] && printf '%s\n\n' "$(tr_ "   Vuelve a la página de $ORIGEN: el enlace de entrada ya te está esperando allí.")"
  limpiar_tmp; exit 0
}

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
#  MODO LOCAL (tu ordenador, sin administrador): todo dentro de ~/Bytgon
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
node_mayor(){ "$1" -e 'process.stdout.write(String(process.versions.node.split(".")[0]))' 2>/dev/null || echo 0; }
node_del_sistema(){   # imprime la ruta de un Node ≥ 22 con npm, o nada
  local n; n="$(command -v node 2>/dev/null)" || return 1
  [ -n "$n" ] && [ "$(node_mayor "$n")" -ge "$NODE_RAMA" ] 2>/dev/null || return 1
  tiene npm && NODE_DISABLE_COMPILE_CACHE=1 npm -v >/dev/null 2>&1 || return 1       # (sin la caché de compilación de npm: no dejar nada en /tmp)
  printf '%s' "$n"
}
instalar_node_portable(){   # deja ~/Bytgon/node con el Node oficial; comprueba su huella
  local ext="tar.gz" idx="$NODE_DIST/latest-v${NODE_RAMA}.x" sums fichero sha got
  [ -n "$SO_NODE" ] && [ -n "$ARQ" ] || fallo "No hay Node oficial para este equipo ($SO $ARQ_RAW). Instala Node $NODE_RAMA o posterior con el gestor de tu sistema y vuelve a lanzarme."
  [ "$MUSL" = 1 ] && fallo "Este sistema usa musl (Alpine): el Node oficial no funciona aquí. Instálalo con «apk add nodejs npm» y vuelve a lanzarme."
  { [ "$SO" = Darwin ] || tiene xz; } && ext="tar.xz"
  hacer_tmp
  sums="$(leer "$idx/SHASUMS256.txt")" || fallo "No llego a nodejs.org para descargar Node ($idx). Comprueba tu conexión y vuelve a lanzarme."
  fichero="$(printf '%s\n' "$sums" | grep -Eo "node-v${NODE_RAMA}\.[0-9]+\.[0-9]+-${SO_NODE}-${ARQ}\.${ext}" | head -n1)"
  [ -n "$fichero" ] || fallo "nodejs.org no publica Node $NODE_RAMA para $SO_NODE-$ARQ."
  sha="$(printf '%s\n' "$sums" | awk -v f="$fichero" '$2 == f { print $1 }' | head -n1)"
  [ -n "$sha" ] || fallo "No encuentro la huella de $fichero en la lista de nodejs.org: no lo instalo."
  nota "descargando $fichero de nodejs.org…"
  bajar "$idx/$fichero" "$TMP/$fichero" || fallo "La descarga de Node se cortó. Vuelve a lanzarme: se puede repetir."
  got="$(sha_de "$TMP/$fichero")" || fallo "No tengo con qué comprobar la descarga (ni sha256sum, ni shasum, ni openssl)."
  [ "$got" = "$sha" ] || fallo "El Node descargado no coincide con la huella que publica nodejs.org. No lo instalo."
  rm -rf "$BH/node.nuevo"; mkdir -p "$BH/node.nuevo" || fallo "No puedo escribir en $BH"
  # sin las cabeceras para compilar (include/, ~60 MB), ni la documentación (share/), ni el historial de cambios: rutas EXACTAS del
  # primer nivel (un comodín se llevaría también carpetas «include» o «share» de dentro de npm), y un repaso después por si este tar no las entiende
  local top="${fichero%.tar.*}" z="-xzf"; [ "$ext" = "tar.xz" ] && z="-xJf"
  tar "$z" "$TMP/$fichero" -C "$BH/node.nuevo" --strip-components=1 --exclude="$top/include" --exclude="$top/share" --exclude="$top/CHANGELOG.md" 2>/dev/null
  rm -rf "$BH/node.nuevo/include" "$BH/node.nuevo/share" "$BH/node.nuevo/CHANGELOG.md"
  [ -x "$BH/node.nuevo/bin/node" ] || { rm -rf "$BH/node.nuevo"; fallo "No he podido descomprimir Node en $BH."; }
  "$BH/node.nuevo/bin/node" -e 'process.exit(0)' >/dev/null 2>&1 || { local e; e="$("$BH/node.nuevo/bin/node" -v 2>&1 | head -n2 | tr '\n' ' ')"; rm -rf "$BH/node.nuevo"; fallo "El Node oficial no arranca en este equipo ($e). Suele ser un sistema muy antiguo: instala Node $NODE_RAMA con el gestor de tu sistema y vuelve a lanzarme."; }
  rm -rf "$BH/node.viejo"; [ -d "$BH/node" ] && mv "$BH/node" "$BH/node.viejo"
  mv "$BH/node.nuevo" "$BH/node" && rm -rf "$BH/node.viejo"
  rm -f "$TMP/$fichero"
  printf '%s\n' "${fichero%.tar.*}" > "$BH/node/BYTGON-NODE.txt"
}
descomprimir_con_node(){   # ZIP DESTINO — con el propio Node: no depende de «unzip» y no deja salir ninguna ruta de su carpeta
  "$NODE" - "$1" "$2" <<'UNZIP'
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const [zip, dest] = process.argv.slice(2); const b = fs.readFileSync(zip);
let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
if (e < 0) { console.error('zip dañado'); process.exit(2); }
const n = b.readUInt16LE(e + 10); let p = b.readUInt32LE(e + 16); const root = path.resolve(dest) + path.sep;
for (let i = 0; i < n; i++) {
  if (b.readUInt32LE(p) !== 0x02014b50) { console.error('zip dañado'); process.exit(2); }
  const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), attr = b.readUInt32LE(p + 38), off = b.readUInt32LE(p + 42);
  const name = b.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + xl + cl;
  if (!name || name.endsWith('/')) continue;
  const out = path.resolve(dest, name);
  if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || !out.startsWith(root)) { console.error('ruta rara en el zip: ' + name); process.exit(2); }
  const lnl = b.readUInt16LE(off + 26), lxl = b.readUInt16LE(off + 28); const data = b.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
  if (method !== 0 && method !== 8) { console.error('compresión que no conozco en ' + name); process.exit(2); }
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, method === 8 ? zlib.inflateRawSync(data) : data);
  const mode = (attr >>> 16) & 0o777; if (mode & 0o100) { try { fs.chmodSync(out, 0o755); } catch (x) { /* Windows */ } }
}
UNZIP
}
modo_local(){
  local PUERTO="${PUERTO_ARG:-4000}" hay=0 puso="instalador" L
  [ -n "${HOME:-}" ] && [ -d "$HOME" ] || fallo "No sé cuál es tu carpeta personal (HOME)."
  BH="${DIR_ARG:-$HOME/Bytgon}"; APP="$BH/app"
  if [ -n "$EN_SITIO" ]; then APP="$EN_SITIO"; puso="copia"; fi       # desde una copia del código: Bytgon se queda donde está
  case "$BH" in /*) ;; *) BH="$(pwd -P)/$BH"; [ "$puso" = instalador ] && APP="$BH/app" ;; esac
  [ -f "$APP/server.js" ] && hay=1
  [ "$TERMUX" = 0 ] && [ -z "$SO_NODE" ] && fallo "Este instalador es para Linux y macOS. En Windows: abre PowerShell y pega   irm $ORIGEN/instalar.ps1 | iex   (o, en el símbolo del sistema:   curl -fsSL $ORIGEN/instalar.cmd -o \"%TEMP%\\bytgon-instalar.cmd\" && \"%TEMP%\\bytgon-instalar.cmd\")"

  # ── --probar: mirar y contar, sin tocar nada ──
  if [ "$PROBAR" = 1 ]; then
    local ns; ns="$(node_del_sistema || true)"
    echo "MODO=local"; echo "IDIOMA=$IDIOMA"; echo "CARPETA=$BH"; echo "APP=$APP"; echo "YA_HAY_BYTGON=$([ $hay = 1 ] && echo si || echo no)"
    echo "SISTEMA=$NOMBRE_SO ($SO $ARQ_RAW$([ "$WSL" = 1 ] && printf ', WSL')$([ "$MUSL" = 1 ] && printf ', musl'))"
    echo "NODE_DEL_SISTEMA=${ns:-no hay uno válido (hace falta $NODE_RAMA o posterior, con npm)}"
    echo "LIBRE_MB=$(libre_mb "$HOME")"; echo "HUEVO=$HUEVO"; echo "PUERTO_PEDIDO=$PUERTO"; echo "ESCUCHA=$([ "$RED" = 1 ] && echo 'tu red' || echo 'solo este equipo (127.0.0.1)')"
    echo "ARRANQUE_AUTOMATICO=$([ "$AUTOARRANQUE" = 1 ] && echo si || echo no)"
    echo "PLAN=$([ -z "$ns" ] || [ "$NODE_PORTABLE" = 1 ] && [ "$TERMUX" = 0 ] && printf 'bajar Node %s portable de nodejs.org a %s/node y comprobar su huella; ' "$NODE_RAMA" "$BH")$([ $hay = 0 ] && printf 'bajar la semilla de %s y comprobar su huella; descomprimir en %s; ' "$ORIGEN" "$APP")$([ "$LIGERO" = 1 ] || [ "$TERMUX" = 1 ] || printf 'npm install (ffmpeg y ffprobe); ').env con PORT, SETUP_TOKEN, BYTGON_HUEVO y BYTGON_HOST; el mando $BH/bytgon; arrancar; abrir el navegador"
    echo "NO_SE_HA_CAMBIADO_NADA=si"; exit 0
  fi

  titulo "Tu equipo"
  tiene curl || tiene wget || fallo "Hace falta curl (o wget) para descargar. Instálalo y vuelve a lanzarme."
  tiene tar || fallo "Hace falta tar. Instálalo y vuelve a lanzarme."
  mkdir -p "$BH" 2>/dev/null || fallo "No puedo crear $BH"
  [ -w "$BH" ] || fallo "No puedo escribir en $BH"
  BH="$(cd "$BH" && pwd -P)"; [ "$puso" = instalador ] && APP="$BH/app"       # rutas reales (sin enlaces): el mando las compara con las del proceso
  if [ $hay = 0 ] && [ -e "$APP" ]; then rmdir "$APP" 2>/dev/null || fallo "La carpeta $APP ya existe y no es un Bytgon. Muévela o elige otra carpeta con --dir."; fi
  L="$(libre_mb "$BH")"
  if [ -n "$L" ] && [ $hay = 0 ]; then
    if [ "$L" -lt 350 ]; then fallo "Quedan solo ${L} MB libres en tu disco y Bytgon necesita al menos 350 MB (unos 900 MB con las dependencias de vídeo). Libera espacio y vuelve a lanzarme."; fi
    if [ "$L" -lt 1000 ] && [ "$LIGERO" = 0 ] && [ "$TERMUX" = 0 ]; then aviso "quedan ${L} MB libres: instalo sin las dependencias de vídeo (ffmpeg y ffprobe ocupan ~420 MB). Podrás ponerlas después con «npm install» en $APP"; LIGERO=1; fi
  fi
  ok "$NOMBRE_SO · $ARQ_RAW · ${L:-?} MB libres · carpeta $BH"

  titulo "Node.js"
  NODE=""
  if [ -x "$BH/node/bin/node" ] && [ "$(node_mayor "$BH/node/bin/node")" -ge "$NODE_RAMA" ] 2>/dev/null; then NODE="$BH/node/bin/node"; ok "ya tenías el Node portable de Bytgon ($("$NODE" -v))"
  elif [ "$NODE_PORTABLE" = 0 ] || [ "$TERMUX" = 1 ]; then NODE="$(node_del_sistema || true)"; [ -n "$NODE" ] && ok "uso el Node de tu equipo: $NODE ($("$NODE" -v))"; fi
  if [ -z "$NODE" ]; then
    [ "$TERMUX" = 1 ] && fallo "En Termux hace falta el Node de Termux:  pkg install nodejs-lts   (y vuelve a lanzarme)"
    instalar_node_portable; NODE="$BH/node/bin/node"
    ok "Node $("$NODE" -v) portable en $BH/node (el oficial de nodejs.org, huella comprobada)"
  fi
  local NODE_BIN_DIR; NODE_BIN_DIR="$(dirname "$NODE")"; export PATH="$NODE_BIN_DIR:$PATH"

  titulo "Bytgon"
  if [ "$puso" = copia ]; then ok "uso la copia del código que hay en $APP (no descargo nada y no toco tus datos)"
  elif [ $hay = 1 ] && [ "$REPARAR" = 0 ]; then
    ok "ya hay un Bytgon en $APP: no descargo nada y no toco tus datos (para volver a poner su código: --reparar)"
  else
    hacer_tmp; bajar_semilla "$TMP/semilla.zip"
    rm -rf "$BH/app.nuevo"; mkdir -p "$BH/app.nuevo" && descomprimir_con_node "$TMP/semilla.zip" "$BH/app.nuevo" || { rm -rf "$BH/app.nuevo"; fallo "No he podido descomprimir Bytgon."; }
    [ -f "$BH/app.nuevo/server.js" ] && [ -f "$BH/app.nuevo/package.json" ] || { rm -rf "$BH/app.nuevo"; fallo "La semilla descargada no trae lo que esperaba (falta server.js). No instalo nada."; }
    if [ $hay = 1 ]; then cp -R "$BH/app.nuevo/." "$APP/" && rm -rf "$BH/app.nuevo" || fallo "No he podido reponer el código en $APP."; ok "código de la semilla ${SEM_VERSION:-} repuesto en $APP (tus datos, intactos)"
    else mv "$BH/app.nuevo" "$APP" || fallo "No he podido crear $APP"; ok "Bytgon ${SEM_VERSION:-} en $APP"; fi
    rm -f "$TMP/semilla.zip"
  fi
  cd "$APP" || fallo "No puedo entrar en $APP"
  "$NODE" --check server.js 2>/dev/null || fallo "server.js no pasa la comprobación con Node $("$NODE" -v). La copia está dañada: vuelve a lanzarme con --reparar."

  # ── a partir de aquí sigue el propio Bytgon: instaladores/local.mjs (el mismo en Linux, macOS, Windows y Termux) ──
  # dependencias de vídeo, tu .env, el mando «bytgon», el arranque automático, arrancar y abrir tu navegador
  [ -f "$APP/instaladores/local.mjs" ] || fallo "Esta copia de Bytgon es anterior a los instaladores públicos (le falta instaladores/local.mjs). Vuelve a lanzarme con --reparar: repone el código y no toca tus datos."
  local args=(instalar --home "$BH" --app "$APP" --puerto "$PUERTO" --huevo "$HUEVO" --puesto-por "$puso" --instalador "$VERSION_INSTALADOR_PUBLICO" --paso "$PASO" --idioma "$IDIOMA")
  [ "$RED" = 1 ] && args+=(--red); [ "$LIGERO" = 1 ] && args+=(--ligero); [ "$NUBE" = 0 ] && args+=(--sin-nube)
  [ "$AUTOARRANQUE" = 0 ] && args+=(--sin-arranque); [ "$ABRIR" = 0 ] && args+=(--sin-abrir)
  limpiar_tmp; TMP=""
  "$NODE" "$APP/instaladores/local.mjs" "${args[@]}" </dev/null
  exit $?
}

if [ "$MODO" = "servidor" ]; then modo_servidor; else modo_local; fi
}

main "$@"

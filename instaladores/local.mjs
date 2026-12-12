#!/usr/bin/env node
// instaladores/local.mjs — BYTGON EN TU ORDENADOR: la mitad común del instalador y EL MANDO
// =====================================================================================================================
// Es el mismo programa en Linux, macOS, Windows y Android (Termux). Solo usa Node (22 o posterior): ni bash, ni PowerShell.
//
//   Lo llaman instalar.sh e instalar.ps1 cuando ya han dejado Node y la semilla en su sitio:
//     node local.mjs instalar --home ~/Bytgon --app ~/Bytgon/app [--puerto N] [--huevo agua|fuego|tierra|viento]
//                             [--red] [--ligero] [--sin-nube] [--sin-arranque] [--sin-abrir] [--puesto-por instalador|copia]
//   y hace lo demás: dependencias de vídeo (npm), tu .env (PORT, SETUP_TOKEN, BYTGON_HUEVO, BYTGON_HOST), el mando «bytgon»,
//   el arranque automático, arrancar Bytgon y abrir tu navegador con tu pase de instalación.
//
//   Y es el MANDO que queda en tu carpeta (~/Bytgon/bytgon · bytgon.cmd en Windows):
//     bytgon iniciar | parar | reiniciar | estado | abrir | enlace | registro [líneas] | actualizar [contraseña]
//            red abrir|cerrar | arranque si|no | desinstalar [--si] [--conservar-datos] | ayuda
//   Para DESINSTALAR quedan además, a la vista en esa carpeta, un archivo que se abre con doble clic o con una orden
//   («Desinstalar Bytgon.cmd» · «Desinstalar Bytgon.command» · desinstalar.sh) y la nota COMO-DESINSTALAR.txt.
//     (y en inglés: start | stop | restart | status | open | link | log | update | network open|close | autostart yes|no |
//      uninstall [--yes] [--keep-data])
//
// Reglas: nunca pisa tu .env ni tus datos; no pide permisos de administrador; no llama a nadie de fuera salvo npm (dependencias)
// y, en «actualizar», a tu propio Bytgon. El proceso de Bytgon se lanza suelto, con su número en .bytgon-sync/bytgon.pid — la misma
// convención que usa el actualizador de la casa para reiniciar tras una actualización.
// =====================================================================================================================
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const LOCAL_BUILD = 261;
/* BYTGON_PRUEBAS_PLATAFORMA (solo para los bancos): este programa se comporta como en ese sistema («win32», «darwin») aunque corra
   en otro. En el equipo de una persona nadie pone esa variable. */
const PLAT = process.env.BYTGON_PRUEBAS_PLATAFORMA || process.platform; const SIMULADO = PLAT !== process.platform;
const WIN = PLAT === 'win32', MAC = PLAT === 'darwin';
const TERMUX = !SIMULADO && (process.platform === 'android' || /com\.termux/.test(process.env.PREFIX || ''));
const YO = fileURLToPath(import.meta.url);
const HUEVOS = ['agua', 'fuego', 'tierra', 'viento'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* ───────────────────────────── idioma (español o inglés) ─────────────────────────────
   local.mjs se escribe en español. Con IDIOMA 'en', todo lo que se escribe pasa por estas reglas (lo que no tenga regla sale en
   español); con 'es' sale tal cual. Lo decide: --idioma · BYTGON_LANG del .env de la instalación · BYTGON_IDIOMA · el sistema. */
const idiomaDe = (x) => { const s = String(x || '').toLowerCase(); return /^(es([_.@-]|$)|esp|spa|castellano)/.test(s) ? 'es' : (/^(en([_.@-]|$)|eng|ing)/.test(s) ? 'en' : ''); };
const idiomaDelSistema = () => { let l = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || ''; if (!idiomaDe(l)) { try { l = Intl.DateTimeFormat().resolvedOptions().locale || ''; } catch { l = ''; } } return idiomaDe(l) === 'es' ? 'es' : 'en'; };
let IDIOMA = idiomaDe(process.env.BYTGON_IDIOMA) || idiomaDelSistema();
const TRAD_EN = [
/* >>> TRAD_EN (lo incrusta idiomas/poner-idiomas-mjs.py: no editar aquí) */
  [/No encuentro la instalación de Bytgon en (.*) \(falta instalacion\.json\)\. Vuelve a lanzar el instalador: lo repone sin tocar tus datos\./g, 'Cannot find the Bytgon installation in $1 (instalacion.json is missing). Run the installer again: it puts it back without touching your data.'],
  [/No encuentro Bytgon en (.*)\./g, 'Cannot find Bytgon in $1.'],
  [/🐲 Bytgon ya está en marcha \(proceso (\d+)\) → /g, '🐲 Bytgon is already running (process $1) → '],
  [/🐲 Bytgon ya está en marcha → /g, '🐲 Bytgon is already running → '],
  [/⚠ En el puerto (\d+) ya responde un Bytgon que no es el de (.*)\. Cambia PORT en su \.env o para el otro\./g, '⚠ On port $1 another Bytgon is already answering, not the one in $2. Change PORT in its .env or stop the other one.'],
  [/🐲 Bytgon en marcha → /g, '🐲 Bytgon running → '],
  [/✕ Bytgon no ha arrancado\. Últimas líneas del registro \((.*)\):/g, '✕ Bytgon did not start. Last lines of the log ($1):'],
  [/^Bytgon ya estaba parado\.$/gm, 'Bytgon was already stopped.'],
  [/^Bytgon parado\.$/gm, 'Bytgon stopped.'],
  [/⚠ No he podido parar Bytgon \(proceso (\d+)\)\. /g, '⚠ Could not stop Bytgon (process $1). '],
  [/⚠ Bytgon sigue en marcha en el puerto (\d+) y no he podido saber cuál es su proceso para pararlo\. /g, '⚠ Bytgon is still running on port $1 and I could not tell which process it is, to stop it. '],
  [/Para cerrarlo tú:  /g, 'To close it yourself:  '],
  [/Ciérralo desde el Administrador de tareas \(se llama «Node\.js»; o reinicia el equipo\) y vuelve a intentarlo\./g, 'Close it from Task Manager (it is called «Node.js»; or restart the machine) and try again.'],
  [/Mira cuál es con  lsof -i :(\d+)  , ciérralo con «kill» y vuelve a intentarlo\./g, 'Find it with  lsof -i :$1  , close it with «kill» and try again.'],
  [/Tu Bytgon ya tiene dueño\. Entra aquí:  (\S+)   \(desde este equipo no pide pase; desde otro aparato, \/pase\.html\)/g, 'Your Bytgon already has an owner. Go in here:  $1   (from this machine no pass is asked; from another device, /pase.html)'],
  [/Tu enlace de instalación \(lleva tu pase: es solo tuyo\):/g, 'Your installation link (it carries your pass: it is yours alone):'],
  [/^Abre en tu navegador: /gm, 'Open in your browser: '],
  [/🐲 Bytgon EN MARCHA · proceso (\d+) · (\S+) · versión /g, '🐲 Bytgon RUNNING · process $1 · $2 · version '],
  [/🐲 Bytgon EN MARCHA · proceso (\d+) · /g, '🐲 Bytgon RUNNING · process $1 · '],
  [/🐲 Bytgon EN MARCHA · (\S+) · versión /g, '🐲 Bytgon RUNNING · $1 · version '],
  [/🐲 Bytgon EN MARCHA · /g, '🐲 Bytgon RUNNING · '],
  [/   para desinstalarlo: (.*) desinstalar   ·   todas las órdenes: (.*) ayuda/g, '   to uninstall it: $1 uninstall   ·   every command: $2 help'],
  [/Bytgon está PARADO  \(para arrancarlo: bytgon iniciar\)/g, 'Bytgon is STOPPED  (to start it: bytgon iniciar)'],
  [/^   carpeta: /gm, '   folder:  '],
  [/   red:     solo este equipo \((.*)\)\. Para entrar desde el móvil en tu red: bytgon red abrir/g, '   network: this machine only ($1). To get in from your phone on your network: bytgon red abrir'],
  [/   red:     ABIERTO a tu red \(cualquier aparato de tu red llega a su puerta; para cerrarlo: bytgon red cerrar\)/g, '   network: OPEN to your network (any device on your network reaches its door; to close it: bytgon red cerrar)'],
  [/   arranque automático: sí \(carpeta Inicio de Windows\)/g, '   starts at login: yes (Windows Startup folder)'],
  [/   arranque automático: sí \(systemd de usuario\)/g, '   starts at login: yes (user systemd)'],
  [/   arranque automático: sí \((.*)\)/g, '   starts at login: yes ($1)'],
  [/   arranque automático: preparado pero apagado/g, '   starts at login: prepared but off'],
  [/   arranque automático: no$/gm, '   starts at login: no'],
  [/   Bytgon Cloud: apagado \(sin registro ni latido; tampoco avisos de actualización\)/g, '   Bytgon Cloud: off (no registration, no heartbeat; no update notices either)'],
  [/^uso: bytgon red abrir \| cerrar$/gm, 'usage: bytgon network open | close   (in Spanish: red abrir | cerrar)'],
  [/^Abierto a tu red\. Reiniciando…$/gm, 'Open to your network. Restarting…'],
  [/^Solo este equipo\. Reiniciando…$/gm, 'This machine only. Restarting…'],
  [/Desde otro aparato de tu misma red: (\S+)   \(o, dentro de Bytgon, Pase de casa → Emparejar otro aparato\)/g, 'From another device on your same network: $1   (or, inside Bytgon, pair another device from the house pass)'],
  [/LA-IP-DE-ESTE-EQUIPO/g, 'THIS-MACHINE-IP'],
  [/Bytgon arrancará solo al iniciar sesión en Windows\./g, 'Bytgon will start by itself when you sign in to Windows.'],
  [/Bytgon arrancará solo al iniciar sesión \(LaunchAgent\)\./g, 'Bytgon will start by itself when you log in (LaunchAgent).'],
  [/Listo\. Hace falta la app «Termux:Boot» \(de F-Droid\), abierta una vez, para que Android lo lance al encender\./g, 'Done. The «Termux:Boot» app (from F-Droid), opened once, is needed for Android to launch it at boot.'],
  [/⚠ Este sistema no tiene systemd de usuario: arráncalo tú con «bytgon iniciar» al encender\./g, '⚠ This system has no user systemd: start it yourself with «bytgon iniciar» after booting.'],
  [/⚠ No he podido activar el arranque automático\./g, '⚠ Could not turn on starting at login.'],
  [/Bytgon arrancará solo al iniciar sesión \(systemd de usuario\)\./g, 'Bytgon will start by itself when you log in (user systemd).'],
  [/   En un equipo sin pantalla, para que arranque sin que nadie inicie sesión:  /g, '   On a machine without a screen, to start it without anyone logging in:  '],
  [/^Bytgon ya no arranca solo\.$/gm, 'Bytgon no longer starts by itself.'],
  [/^arranque automático: (.*)   ·   uso: bytgon arranque si \| no$/gm, 'starts at login: $1   ·   usage: bytgon autostart yes | no'],
  [/Tu Bytgon todavía no tiene dueño: abre primero tu enlace \(bytgon enlace\), crea tu acceso y vuelve a lanzar «bytgon actualizar»\./g, 'Your Bytgon has no owner yet: open your link first (bytgon enlace), create your access and run «bytgon actualizar» again.'],
  [/Esta instalación es la que publica las actualizaciones: no se actualiza sola\./g, 'This installation is the one that publishes updates: it does not update itself.'],
  [/No he podido preguntar por actualizaciones: /g, 'Could not ask for updates: '],
  [/Tu Bytgon está al día \(versión (.*)\)\./g, 'Your Bytgon is up to date (version $1).'],
  [/Hay una versión nueva: (.*) \(tienes la (.*)\)\./g, 'There is a new version: $1 (you have $2).'],
  [/Esta versión pide una contraseña:  bytgon actualizar LA-CONTRASEÑA/g, 'This version asks for a password:  bytgon actualizar THE-PASSWORD'],
  [/No se ha podido empezar: /g, 'Could not start: '],
  [/Actualizando \(copia de seguridad, archivos nuevos y reinicio\)…/g, 'Updating (backup, new files and restart)…'],
  [/✓ Actualizado a la (.*)\./g, '✓ Updated to $1.'],
  [/✕ La actualización no arrancó y se ha vuelto a la versión anterior: /g, '✕ The update did not start and the previous version has been restored: '],
  [/✕ Tras actualizar, Bytgon no arranca: mira «bytgon registro»\./g, '✕ After updating, Bytgon does not start: look at «bytgon registro».'],
  [/Sigue en marcha: mira «bytgon estado» en un minuto\./g, 'Still in progress: look at «bytgon estado» in a minute.'],
  [/Esta copia de Bytgon no la descargó el instalador \(es tu carpeta (.*)\): quito el mando, Node y el arranque automático, y dejo tu carpeta como está\./g, 'This copy of Bytgon was not downloaded by the installer (it is your folder $1): removing the command, Node and starting at login, and leaving your folder as it is.'],
  [/Para desinstalar sin preguntar:  (.*) desinstalar --si   \(añade --conservar-datos para guardar tus conversaciones, memoria y archivos\)/g, 'To uninstall without asking:  $1 uninstall --yes   (add --keep-data to keep your conversations, memory and files)'],
  [/Vas a quitar Bytgon de este equipo \((.*)\)\./g, 'You are about to remove Bytgon from this machine ($1).'],
  [/También se BORRARÁN tus datos \(conversaciones, memoria, archivos y claves de (.*)\)\./g, 'Your data will be DELETED too (conversations, memory, files and keys in $1).'],
  [/Escribe  quitar  para borrarlo todo,  guardar  para quitar Bytgon y conservar tus datos, o pulsa Intro para dejarlo como está: /g, 'Type  remove  to delete everything,  keep  to remove Bytgon and keep your data, or press Enter to leave it as it is: '],
  [/Escribe  quitar  para seguir: /g, 'Type  remove  to go on: '],
  [/^No se ha quitado nada\.$/gm, 'Nothing has been removed.'],
  [/^Tus datos quedan guardados en /gm, 'Your data are kept in '],
  [/Bytgon se ha quitado de este equipo\. Gracias por probarlo\. 💛/g, 'Bytgon has been removed from this machine. Thank you for trying it. 💛'],
  [/✕ No se ha desinstalado nada: Bytgon sigue en marcha\. Cuando lo hayas cerrado, vuelve a lanzar:  (.*) desinstalar$/gm, '✕ Nothing has been uninstalled: Bytgon is still running. Once you have closed it, run again:  $1 uninstall'],
  [/✕ No he podido guardar tus datos en (.*) \((.*)\)\. No se ha borrado nada de (.*)\. Vuelve a lanzar:  (.*) desinstalar --conservar-datos/g, '✕ Could not save your data in $1 ($2). Nothing has been deleted from $3. Run again:  $4 uninstall --keep-data'],
  [/✕ Bytgon NO se ha desinstalado del todo\. Queda:/g, '✕ Bytgon has NOT been completely uninstalled. What is left:'],
  [/: algún programa la está usando\)/g, ': some program is using it)'],
  [/: no hay permiso para borrarla\)/g, ': no permission to delete it)'],
  [/  \(sigue ahí\)/g, '  (still there)'],
  [/     · el arranque automático: /g, '     · starting at login: '],
  [/la entrada «Bytgon» de Aplicaciones de Windows/g, 'the «Bytgon» entry in Windows Apps'],
  [/un Bytgon de esta carpeta contestando en el puerto (\d+)/g, 'a Bytgon from this folder answering on port $1'],
  [/   Cierra lo que esté usando esa carpeta \(una terminal o una ventana abiertas dentro de ella, un antivirus analizándola\) y vuelve a lanzar:  (.*) desinstalar$/gm, '   Close whatever is using that folder (a terminal or a window open inside it, an antivirus scanning it) and run again:  $1 uninstall'],
  [/   Mira de quién son esos archivos y sus permisos y vuelve a lanzar:  (.*) desinstalar$/gm, '   Check who owns those files and their permissions, and run again:  $1 uninstall'],
  [/   Lo último \(Node y el mando\) se borra solo en unos segundos\. Si dentro de un minuto (.*) sigue ahí, bórrala a mano: ya no hay nada de Bytgon en marcha\./g, '   The last bits (Node and the command) delete themselves in a few seconds. If $1 is still there in a minute, delete it by hand: nothing of Bytgon is running any more.'],
  [/   Borra tú la carpeta (.*): ya no hay ningún proceso de Bytgon en marcha\./g, '   Delete the folder $1 yourself: no Bytgon process is running any more.'],
  [/En (.*) quedan archivos que no son de Bytgon \((.*)\): no se han tocado\./g, 'In $1 there are files that are not part of Bytgon ($2): they have not been touched.'],
  [/uso: node local\.mjs instalar --home CARPETA --app CARPETA-DE-BYTGON/g, 'usage: node local.mjs instalar --home FOLDER --app BYTGON-FOLDER'],
  [/En (.*) no hay un Bytgon \(falta server\.js\)\./g, 'There is no Bytgon in $1 (server.js is missing).'],
  [/Hace falta Node 22 o posterior \(este es (.*)\)\./g, 'Node 22 or later is needed (this one is $1).'],
  [/server\.js no pasa la comprobación con Node (.*)\. La copia está dañada: vuelve a lanzar el instalador con «reparar»\./g, 'server.js does not pass the check with Node $1. The copy is damaged: run the installer again with «reparar».'],
  [/(\d+) · Dependencias de vídeo \(ffmpeg y ffprobe\)/g, '$1 · Video dependencies (ffmpeg and ffprobe)'],
  [/en Android se usan ffmpeg y ffprobe de Termux \(pkg install ffmpeg\): no se instala nada con npm/g, 'on Android, Termux\'s ffmpeg and ffprobe are used (pkg install ffmpeg): nothing is installed with npm'],
  [/saltado: Bytgon arranca sin ellas\. Para ponerlas después, «npm install --omit=dev» en /g, 'skipped: Bytgon starts without them. To add them later, «npm install --omit=dev» in '],
  [/no hay npm: sigo sin ellas \(solo afectan al vídeo, a las miniaturas y a convertir imágenes\)/g, 'no npm: going on without them (they only affect video, thumbnails and image conversion)'],
  [/npm install… \(unos 150 MB de descarga; puede tardar unos minutos\)/g, 'npm install… (about 150 MB of download; it can take a few minutes)'],
  [/instaladas sin el binario de ffmpeg \(no se pudo descargar\)\. Si tu equipo tiene ffmpeg, Bytgon usa ese/g, 'installed without the ffmpeg binary (it could not be downloaded). If your machine has ffmpeg, Bytgon uses that one'],
  [/npm install no ha podido terminar: Bytgon arranca igual \(solo afecta al vídeo\)\. Para reintentarlo, «npm install --omit=dev» en /g, 'npm install could not finish: Bytgon starts anyway (it only affects video). To retry, «npm install --omit=dev» in '],
  [/en Linux ARM el paquete no trae ffprobe: instala el ffmpeg de tu sistema \(apt install ffmpeg\) para el vídeo y las miniaturas/g, 'on Linux ARM the package has no ffprobe: install your system\'s ffmpeg (apt install ffmpeg) for video and thumbnails'],
  [/✓ dependencias instaladas/g, '✓ dependencies installed'],
  [/✓ ya estaban instaladas/g, '✓ they were already installed'],
  [/(\d+) · Tu configuración/g, '$1 · Your configuration'],
  [/No encuentro un puerto libre entre (\d+) y (\d+)\. Elige uno con --puerto N\./g, 'Cannot find a free port between $1 and $2. Choose one with --puerto N.'],
  [/el puerto (\d+) está ocupado: uso el (\d+)/g, 'port $1 is taken: using $2'],
  [/\.env listo: puerto (\d+) · huevo de (\S+) · solo este equipo · con tu pase de instalación/g, '.env ready: port $1 · $2 egg · this machine only · with your installation pass'],
  [/\.env listo: puerto (\d+) · huevo de (\S+) · abierto a tu red · con tu pase de instalación/g, '.env ready: port $1 · $2 egg · open to your network · with your installation pass'],
  [/acceso directo «Bytgon» en el Escritorio y en el menú Inicio/g, '«Bytgon» shortcut on the Desktop and in the Start menu'],
  [/archivo «Bytgon\.cmd» en el Escritorio \(ábrelo para entrar\)/g, '«Bytgon.cmd» file on the Desktop (open it to go in)'],
  [/Bytgon\.command en (.*) \(doble clic para abrirlo\)/g, 'Bytgon.command in $1 (double-click to open it)'],
  [/«Bytgon» en el menú de aplicaciones/g, '«Bytgon» in the applications menu'],
  [/(\d+) · Arranque$/gm, '$1 · Starting'],
  [/Bytgon no ha arrancado\. Mira el registro:  /g, 'Bytgon did not start. Look at the log:  '],
  [/sin arranque automático \(para ponerlo: (.*) arranque si\)/g, 'not starting at login (to turn it on: $1 arranque si)'],
  [/🐲  BYTGON YA VIVE EN TU EQUIPO/g, '🐲  BYTGON NOW LIVES ON YOUR MACHINE'],
  [/   Ábrelo en tu navegador \(el enlace lleva tu pase de instalación: es solo tuyo\):/g, '   Open it in your browser (the link carries your installation pass: it is yours alone):'],
  [/   Ábrelo en tu navegador:/g, '   Open it in your browser:'],
  [/   1 · Escribe tu correo \(y, si quieres, una contraseña\) → «Crear mi acceso y entrar»/g, '   1 · Type your email (and a password, if you want one) and create your access'],
  [/   2 · Ya estás dentro\. La IA y todo lo demás se conectan después, desde el panel\./g, '   2 · You are in. The model and everything else are connected later, from the panel.'],
  [/sigue en marcha el Bytgon de antes: no he podido reiniciarlo para que use lo nuevo/g, 'the previous Bytgon is still running: I could not restart it so that it uses the new code'],
  [/   Versión instalada: Bytgon /g, '   Installed version: Bytgon '],
  [/   Abrirlo otra vez:  (.*) abrir      Pararlo:  (.*) parar      Todas las órdenes:  (.*) ayuda/g, '   Open it again:  $1 open      Stop it:  $2 stop      Every command:  $3 help'],
  [/   Desinstalarlo:  (.*) desinstalar      \(o abre el archivo «(.*)» de (.*)\)/g, '   Uninstall it:  $1 uninstall      (or open the file «$2» in $3)'],
  [/   Desinstalarlo:  (.*) desinstalar      \(o doble clic en «(.*)», en (.*)\)/g, '   Uninstall it:  $1 uninstall      (or double-click «$2», in $3)'],
  [/   Desinstalarlo:  (.*) desinstalar      \(o:  sh (.*)\)/g, '   Uninstall it:  $1 uninstall      (or:  sh $2)'],
  [/   Desinstalar borra también tus datos; para guardarlos, añade --conservar-datos\./g, '   Uninstalling also deletes your data; to keep them, add --keep-data.'],
  [/   Solo se abre desde este equipo\. Para entrar desde tu móvil en casa:  /g, '   It only opens from this machine. To get in from your phone at home:  '],
  [/   Mientras quieras que trabaje, tu equipo tiene que estar encendido\./g, '   While you want it to work, your machine has to be on.'],
  [/   Mucho amor y muchas bendiciones\. 💛/g, '   Much love and many blessings. 💛'],
  [/abriendo tu navegador…/g, 'opening your browser…'],
  [/bytgon — el mando de tu Bytgon\n   iniciar · parar · reiniciar · estado · abrir · enlace · registro \[líneas\] · actualizar \[contraseña\] · red abrir\|cerrar · arranque si\|no · desinstalar/g, 'bytgon — the command of your Bytgon\n   iniciar (start) · parar (stop) · reiniciar (restart) · estado (status) · abrir (open) · enlace (link) · registro [lines] (log) · actualizar [password] (update) · red abrir|cerrar (network open|close) · arranque si|no (autostart yes|no) · desinstalar (uninstall)'],
  [/   Para desinstalarlo:  (.*) desinstalar   \(pregunta antes; borra también tus datos, salvo con --conservar-datos\)/g, '   To uninstall it:  $1 uninstall   (it asks first; it also deletes your data, unless you add --keep-data)'],
  [/   En PowerShell, escribe  &  delante de la orden\./g, '   In PowerShell, type  &  before the command.'],
  [/^Aún no hay registro\.$/gm, 'There is no log yet.'],
  [/No conozco «(.*)»\.  bytgon iniciar · parar · reiniciar · estado · abrir · enlace · registro · actualizar · red abrir\|cerrar · arranque si\|no · desinstalar/g, 'I do not know «$1».  bytgon start · stop · restart · status · open · link · log · update · network open|close · autostart yes|no · uninstall'],
  [/Bytgon en este equipo\n/g, 'Bytgon on this machine\n'],
  [/      Bytgon y tus datos \(conversaciones, memoria, archivos, \.env\)/g, '      Bytgon and your data (conversations, memory, files, .env)'],
  [/      Node\.js portable \(si hizo falta\)/g, '      portable Node.js (if it was needed)'],
  [/      para desinstalar Bytgon \(pregunta antes de borrar nada\)/g, '      to uninstall Bytgon (it asks before deleting anything)'],
  [/      el mando:  iniciar · parar · reiniciar · estado · abrir · enlace · registro · actualizar · red abrir\|cerrar · arranque si\|no · desinstalar/g, '      the command:  iniciar (start) · parar (stop) · reiniciar (restart) · estado (status) · abrir (open) · enlace (link) · registro (log) · actualizar (update) · red abrir|cerrar (network open|close) · arranque si|no (autostart yes|no) · desinstalar (uninstall)'],
  [/^Entra en:  /gm, 'Go in at:  '],
/* <<< TRAD_EN */
];
const TR = (s) => { if (IDIOMA !== 'en' || typeof s !== 'string' || !s) return s; for (const [rx, a] of TRAD_EN) { rx.lastIndex = 0; s = s.replace(rx, a); } return s; };
const out = (s = '') => process.stdout.write(TR(s) + '\n');
const tiene = (cmd) => { const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' }); return r.status === 0; };
const C = process.stdout.isTTY && !process.env.NO_COLOR ? { y: '\x1b[1;33m', g: '\x1b[1;32m', r: '\x1b[1;31m', c: '\x1b[0;36m', z: '\x1b[0m' } : { y: '', g: '', r: '', c: '', z: '' };
const decir = (t) => out(`\n${C.y}🐲 ${t}${C.z}`), bien = (t) => out(`${C.g}   ✓ ${t}${C.z}`), nota = (t) => out(`${C.c}   · ${t}${C.z}`), aviso = (t) => out(`${C.y}   ⚠ ${t}${C.z}`);
class Fallo extends Error {}
const fallo = (t) => { throw new Fallo(t); };

/* ───────────────────────────── dónde está cada cosa ───────────────────────────── */
function real(p) { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
/** La ficha de la instalación: <home>/instalacion.json { app, node, puesto_por, instalador }. */
function ficha(home) { try { const j = JSON.parse(fs.readFileSync(path.join(home, 'instalacion.json'), 'utf8')); if (j && j.app && j.node) return j; } catch { /* sin ficha */ } return null; }
function contexto(argv, { paraQuitar = false } = {}) {
  /* como mando: la carpeta la dice BYTGON_HOME (la pone el lanzador) o, si no, donde vive este archivo */
  const home = real(process.env.BYTGON_HOME || (path.basename(YO) === 'mando.mjs' ? path.dirname(YO) : path.join(os.homedir(), WIN ? path.join('AppData', 'Local', 'Bytgon') : 'Bytgon')));
  let f = ficha(home);
  /* para desinstalar basta con que la carpeta sea la de un Bytgon: una desinstalación que se quedó a medias se puede terminar */
  if (!f && paraQuitar && (fs.existsSync(path.join(home, 'mando.mjs')) || fs.existsSync(path.join(home, 'app', 'server.js')))) f = { app: path.join(home, 'app'), node: process.execPath, puesto_por: 'instalador' };
  if (!f) fallo(`No encuentro la instalación de Bytgon en ${home} (falta instalacion.json). Vuelve a lanzar el instalador: lo repone sin tocar tus datos.`);
  const app = real(f.app); if (!paraQuitar && !fs.existsSync(path.join(app, 'server.js'))) fallo(`No encuentro Bytgon en ${app}.`);
  return { home, app, node: fs.existsSync(f.node) ? f.node : process.execPath, puestoPor: f.puesto_por || 'instalador', argv };
}
const pidFile = (app) => path.join(app, '.bytgon-sync', 'bytgon.pid');
const logFile = (app) => path.join(app, '.bytgon-sync', 'bytgon.log');

/* ───────────────────────────── el .env (nunca se pisa lo que ya hay) ───────────────────────────── */
function leerEnv(app) { let t = ''; try { t = fs.readFileSync(path.join(app, '.env'), 'utf8').replace(/^﻿/, ''); } catch { t = ''; } return t; }
const envTiene = (t, k) => new RegExp('^' + k + '=', 'm').test(t);
const envValor = (t, k) => { const m = new RegExp('^' + k + '=(.*)$', 'm').exec(t); return m ? m[1].trim().replace(/^["']|["']$/g, '') : ''; };
function escribirEnv(app, t) { const f = path.join(app, '.env'); const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, t.endsWith('\n') ? t : t + '\n', { mode: 0o600 }); fs.renameSync(tmp, f); try { fs.chmodSync(f, 0o600); } catch { /* Windows */ } }
function envPoner(app, k, v) { let t = leerEnv(app); const linea = k + '=' + v; if (envTiene(t, k)) t = t.replace(new RegExp('^' + k + '=.*$', 'm'), linea); else t = (t && !t.endsWith('\n') ? t + '\n' : t) + linea + '\n'; escribirEnv(app, t); }
const puertoDe = (app) => Number(envValor(leerEnv(app), 'PORT')) || 4000;
const baseDe = (app) => 'http://127.0.0.1:' + puertoDe(app);
const versionDe = (app) => { try { return String(JSON.parse(fs.readFileSync(path.join(app, 'VERSION-SEMILLA.json'), 'utf8')).version || ''); } catch { return ''; } };
const tieneDueno = (app) => { try { return /"(devices|emails)":\[\{/.test(fs.readFileSync(path.join(app, 'memory', '.desktop', 'owners.json'), 'utf8').replace(/\s+/g, '')); } catch { return false; } };

/* ───────────────────────────── el proceso ─────────────────────────────
   Cuál es «el Bytgon de ESTA carpeta» se decide con pruebas, nunca por parecido:
     · por su carpeta de trabajo, donde el sistema deja saberla (Linux y Android: /proc · macOS: lsof): es exacto;
     · donde no (Windows): el número apuntado en .bytgon-sync/bytgon.pid + que ese proceso ESCUCHE en el puerto de esta instalación;
       y si ese archivo se perdió, que quien contesta en ese puerto diga que su carpeta es esta (/api/ping → root).
   Un Node que no cumpla eso NO se toca, aunque escuche en el mismo puerto. */
function puertoLibre(p) {   /* nadie escucha ahí: se mira conectando Y abriendo */
  return new Promise((res) => { const c = net.connect({ port: p, host: '127.0.0.1' }); c.setTimeout(700);
    c.on('connect', () => { c.destroy(); res(false); }); c.on('timeout', () => { c.destroy(); res(false); });
    c.on('error', () => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); }); });
}
/** Lo que contesta /api/ping de esa dirección: null si nadie contesta; si contesta, lo que dice ({ ok, root… }). */
async function pingDe(base, ms = 2500) { try { const r = await fetch(base + '/api/ping', { signal: AbortSignal.timeout(ms) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { j = null; } return j && typeof j === 'object' ? j : { ok: false }; } catch { return null; } }
async function ping(base, ms = 2500) { const j = await pingDe(base, ms); return !!(j && j.ok === true); }
/** ¿Son la misma carpeta? (rutas reales; en Windows y macOS, sin distinguir mayúsculas) */
function mismaRuta(a, b) { if (!a || !b) return false; const n = (p) => { let r = real(String(p)); if (r.length > 3) r = r.replace(/[\\/]+$/, ''); return WIN || MAC ? r.toLowerCase() : r; }; return n(a) === n(b); }
/** ¿Quién contesta en el puerto de esta instalación?  'mio' = un Bytgon que corre desde ESTA carpeta (lo dice él: /api/ping → root)
 *  · 'otro' = otra cosa (otro programa, u otro Bytgon) · 'nadie'. */
async function quienResponde(cx, ms = 2500, port = puertoDe(cx.app)) {
  const j = await pingDe('http://127.0.0.1:' + port, ms); if (j === null) return (await puertoLibre(port)) ? 'nadie' : 'otro';
  return j.ok === true && j.root && mismaRuta(j.root, cx.app) ? 'mio' : 'otro';
}
const vive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** Un programa de Windows por su ruta completa (%SystemRoot%\System32): no depende del PATH de esa persona. */
const sistema32 = (exe) => { const d = process.env.SystemRoot || process.env.windir || ''; const f = d ? path.join(d, 'System32', exe) : ''; return f && fs.existsSync(f) ? f : exe; };
/** De la salida de «netstat -ano» de Windows, EN CUALQUIER IDIOMA: los procesos que escuchan (TCP) en ese puerto. No se mira la
 *  palabra del estado («LISTENING», «ABHÖREN»…, que va traducida): quien escucha es quien no tiene dirección remota (0.0.0.0:0 · [::]:0). */
export function pidsDeNetstat(texto, port) {
  const pids = new Set();
  for (const l of String(texto || '').split(/\r?\n/)) {
    const c = l.trim().split(/\s+/); if (c.length < 5 || c[0].toUpperCase() !== 'TCP') continue;       /* TCP · local · remota · estado… · PID */
    const m = /:(\d+)$/.exec(c[1]); if (!m || Number(m[1]) !== Number(port)) continue;
    if (!/^(0\.0\.0\.0|\[::\]|\*):(0|\*)$/.test(c[2])) continue;
    const pid = Number(c[c.length - 1]); if (Number.isInteger(pid) && pid > 0) pids.add(pid);
  }
  return [...pids];
}
function escuchaEn(port) {   /* los procesos que escuchan en ese puerto (lo que el sistema deje saber) */
  const pids = new Set();
  try {
    if (WIN) { const r = spawnSync(sistema32('netstat.exe'), ['-ano'], { encoding: 'utf8', windowsHide: true, timeout: 20000 }); for (const p of pidsDeNetstat(r.stdout, port)) pids.add(p); }
    else if (tiene('lsof')) { const r = spawnSync('lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }); for (const l of String(r.stdout || '').split('\n')) if (/^\d+$/.test(l.trim())) pids.add(Number(l.trim())); }
    else if (tiene('ss')) { const r = spawnSync('ss', ['-ltnpH'], { encoding: 'utf8' }); for (const l of String(r.stdout || '').split('\n')) { if (!new RegExp('[:.\\]]' + port + '\\s').test(l)) continue; for (const m of l.matchAll(/pid=(\d+)/g)) pids.add(Number(m[1])); } }
  } catch { /* sin herramientas: se queda con el archivo */ }
  return [...pids];
}
/** La carpeta de trabajo de ese proceso, si el sistema deja saberla ('' si no: Windows, o un proceso que no es de este usuario). */
function cwdDe(pid) {
  if (!SIMULADO && process.platform !== 'win32') {
    const l = '/proc/' + pid + '/cwd';
    try { return fs.realpathSync(l); } catch { try { return fs.readlinkSync(l).replace(/ \(deleted\)$/, ''); } catch { /* sin /proc (macOS) o sin permiso */ } }
  }
  if (WIN) return '';
  try { const r = spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', timeout: 10000 }); if (r.status === 0) { for (const l of String(r.stdout).split('\n')) if (l.startsWith('n') && l.length > 1) return real(l.slice(1).replace(/ \(deleted\)$/, '')); } } catch { /* sin lsof */ }
  return '';
}
/** (Windows) el programa de ese proceso, en minúsculas («node.exe»); '' si no se puede saber. */
function imagenWin(pid) { try { const r = spawnSync(sistema32('tasklist.exe'), ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 20000 }); const m = /^"([^"]+)","(\d+)"/m.exec(String(r.stdout || '')); return m && Number(m[2]) === Number(pid) ? m[1].toLowerCase() : ''; } catch { return ''; } }
/** El proceso del servidor de ESTA instalación (0 si no está en marcha, o si no hay forma de saber cuál es). */
async function pidVivo(cx) {
  const port = puertoDe(cx.app); let pidF = 0; let joven = false;
  try { const st = fs.statSync(pidFile(cx.app)); pidF = Number(fs.readFileSync(pidFile(cx.app), 'utf8').trim()) || 0; joven = Date.now() - st.mtimeMs < 90000; } catch { pidF = 0; }
  if (pidF && (pidF === process.pid || !vive(pidF))) pidF = 0;
  const oyentes = escuchaEn(port).filter((p) => p !== process.pid); const visto = new Map();
  const ver = (p) => { if (!visto.has(p)) { const c = cwdDe(p); visto.set(p, c ? (mismaRuta(c, cx.app) ? 'si' : 'no') : '?'); } return visto.get(p); };
  if (pidF && ver(pidF) === 'si') return pidF;
  for (const p of oyentes) if (ver(p) === 'si') return p;
  /* a partir de aquí, solo procesos de los que el sistema no deja saber la carpeta (Windows) */
  const esNode = (p) => { if (!WIN) return true; const i = imagenWin(p); return !i || /^node(\.exe)?$/.test(i); };
  const dudosos = oyentes.filter((p) => ver(p) === '?'); const apuntado = pidF && ver(pidF) === '?' && esNode(pidF) ? pidF : 0;
  if (apuntado && dudosos.includes(apuntado)) {                                   /* el apuntado, y escucha en el puerto de esta instalación… */
    const j = await pingDe('http://127.0.0.1:' + port);                           /* …salvo que conteste diciendo que es el Bytgon de OTRA carpeta (un número de proceso reutilizado) */
    return j && j.ok === true && j.root && !mismaRuta(j.root, cx.app) ? 0 : apuntado;
  }
  if (!apuntado && !dudosos.length) return 0;
  if ((await quienResponde(cx)) === 'mio') {
    const c = dudosos.filter(esNode); if (c.length === 1) return c[0];              /* se perdió el apunte, pero quien escucha ahí dice que es el de esta carpeta */
    if (!oyentes.length && apuntado) return apuntado;                              /* el sistema no dice quién escucha: vale el apuntado */
  }
  if (apuntado && joven) return apuntado;                                          /* recién lanzado: todavía no escucha */
  return 0;
}
/** Termina ese proceso (en Windows, con los que haya lanzado). No comprueba nada: eso lo hace quien llama. */
function terminar(pid, fuerte = false) {
  if (WIN) { try { if (spawnSync(sistema32('taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 30000 }).status === 0) return; } catch { /* sin taskkill */ } }
  try { process.kill(pid, WIN ? undefined : (fuerte ? 'SIGKILL' : 'SIGTERM')); } catch { /* ya no está, o no es de este usuario */ }
}
const comoCerrar = (cx, pid) => (WIN
  ? (pid ? `Para cerrarlo tú:  taskkill /PID ${pid} /T /F` : `Ciérralo desde el Administrador de tareas (se llama «Node.js»; o reinicia el equipo) y vuelve a intentarlo.`)
  : (pid ? `Para cerrarlo tú:  kill -9 ${pid}` : `Mira cuál es con  lsof -i :${puertoDe(cx.app)}  , ciérralo con «kill» y vuelve a intentarlo.`));
async function iniciar(cx, { callado = false } = {}) {
  const base = baseDe(cx.app); let pid = await pidVivo(cx);
  if (pid) { if (!callado) out(`🐲 Bytgon ya está en marcha (proceso ${pid}) → ${base}`); return true; }
  const ya = await pingDe(base);
  if (ya && ya.ok === true) {
    if (ya.root && mismaRuta(ya.root, cx.app)) { if (!callado) out(`🐲 Bytgon ya está en marcha → ${base}`); return true; }       /* es el de esta carpeta, aunque el sistema no diga con qué proceso */
    out(`⚠ En el puerto ${puertoDe(cx.app)} ya responde un Bytgon que no es el de ${cx.app}. Cambia PORT en su .env o para el otro.`); return false;
  }
  for (const d of ['.bytgon-sync', 'memory', 'data', 'history']) fs.mkdirSync(path.join(cx.app, d), { recursive: true });
  const fd = fs.openSync(logFile(cx.app), 'a');
  const env = { ...process.env, PORT: String(puertoDe(cx.app)), BYTGON_PROJECT_ROOT: cx.app, NODE_BIN: cx.node, PATH: path.dirname(cx.node) + path.delimiter + (process.env.PATH || '') };
  for (const k of ['BYTGON_HOME', 'BYT_MANDO', 'BYT_NODE', 'BYT_REMATE', 'BYT_PAUSA', 'BYT_RC', 'BYTGON_PRUEBAS_PLATAFORMA']) delete env[k];
  const child = spawn(cx.node, ['server.js'], { cwd: cx.app, env, detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
  let muerto = false; child.on('error', () => { muerto = true; }); child.on('exit', () => { muerto = true; }); child.unref(); fs.closeSync(fd);
  fs.writeFileSync(pidFile(cx.app), String(child.pid || 0) + '\n');
  for (let i = 0; i < 90 && !muerto; i++) {
    const j = await pingDe(base, 1500);
    if (j && j.ok === true && (!j.root || mismaRuta(j.root, cx.app))) { pid = (await pidVivo(cx)) || child.pid; fs.writeFileSync(pidFile(cx.app), pid + '\n'); if (!callado) out(`🐲 Bytgon en marcha → ${base}`); return true; }
    await sleep(700);
  }
  out(`✕ Bytgon no ha arrancado. Últimas líneas del registro (${logFile(cx.app)}):`); out(cola(logFile(cx.app), 20).map((l) => '     ' + l).join('\n')); return false;
}
/** Para el Bytgon de esta carpeta Y LO COMPRUEBA. Devuelve true si ya no corre (o no corría) y false si sigue en marcha. */
async function parar(cx, { callado = false } = {}) {
  let paro = false;
  for (let ronda = 0; ronda < 3; ronda++) {
    const pid = await pidVivo(cx); if (!pid) break;
    terminar(pid); for (let i = 0; i < 30 && vive(pid); i++) await sleep(500);
    if (vive(pid)) { terminar(pid, true); for (let i = 0; i < 12 && vive(pid); i++) await sleep(300); }
    if (vive(pid)) { out(`⚠ No he podido parar Bytgon (proceso ${pid}). ${comoCerrar(cx, pid)}`); return false; }
    paro = true;
  }
  /* comprobación: ¿sigue contestando el Bytgon de esta carpeta? (un proceso que no se ha podido identificar) */
  let quien = await quienResponde(cx, 1500); for (let i = 0; i < 10 && quien === 'mio' && paro; i++) { await sleep(300); quien = await quienResponde(cx, 1500); }
  if (quien === 'mio') { out(`⚠ Bytgon sigue en marcha en el puerto ${puertoDe(cx.app)} y no he podido saber cuál es su proceso para pararlo. ${comoCerrar(cx, 0)}`); return false; }
  try { fs.unlinkSync(pidFile(cx.app)); } catch { /* no estaba */ }
  if (!callado) out(paro ? 'Bytgon parado.' : 'Bytgon ya estaba parado.'); return true;
}
function cola(file, n) { try { const t = fs.readFileSync(file, 'utf8'); return t.split(/\r?\n/).filter(Boolean).slice(-n); } catch { return []; } }

/* ───────────────────────────── abrir, enlace, estado, red ───────────────────────────── */
function abrirUrl(u) {
  try {
    if (TERMUX && tiene('termux-open-url')) return spawnSync('termux-open-url', [u], { stdio: 'ignore' }).status === 0;
    if (WIN) { spawn('cmd', ['/d', '/c', 'start', '""', u], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref(); return true; }
    if (MAC) return spawnSync('open', [u], { stdio: 'ignore' }).status === 0;
    if (/microsoft/i.test(os.release())) { if (tiene('wslview')) return spawnSync('wslview', [u], { stdio: 'ignore' }).status === 0; if (tiene('cmd.exe')) { spawn('cmd.exe', ['/c', 'start', '', u], { detached: true, stdio: 'ignore' }).unref(); return true; } }
    if ((process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && tiene('xdg-open')) { spawn('xdg-open', [u], { detached: true, stdio: 'ignore' }).unref(); return true; }
  } catch { /* sin escritorio */ }
  return false;
}
function enlaceDe(app) { const t = leerEnv(app); const base = baseDe(app); const tok = envValor(t, 'SETUP_TOKEN'); return tieneDueno(app) ? base + '/' : (tok ? base + '/setup.html?token=' + tok : base + '/setup.html'); }
function enlace(cx) {
  if (tieneDueno(cx.app)) out(`Tu Bytgon ya tiene dueño. Entra aquí:  ${baseDe(cx.app)}/   (desde este equipo no pide pase; desde otro aparato, /pase.html)`);
  else out(`Tu enlace de instalación (lleva tu pase: es solo tuyo):\n\n   ${enlaceDe(cx.app)}\n`);
}
async function abrir(cx) { if (!(await pidVivo(cx)) && !(await iniciar(cx))) return false; const u = enlaceDe(cx.app); if (!abrirUrl(u)) out('Abre en tu navegador: ' + u); return true; }
async function estado(cx) {
  const t = leerEnv(cx.app); const base = baseDe(cx.app); const pid = await pidVivo(cx); const host = envValor(t, 'BYTGON_HOST'); const M = comoLlamar(cx.home);
  if (pid || (await quienResponde(cx)) === 'mio') { const v = await versionViva(base); out(`🐲 Bytgon EN MARCHA · ${pid ? 'proceso ' + pid + ' · ' : ''}${base}${v ? ' · versión ' + v : ''}`); }
  else out('Bytgon está PARADO  (para arrancarlo: bytgon iniciar)');
  out('   carpeta: ' + cx.app); out(`   Node:    ${cx.node} (${process.version})`);
  out(host ? `   red:     solo este equipo (${host}). Para entrar desde el móvil en tu red: bytgon red abrir` : '   red:     ABIERTO a tu red (cualquier aparato de tu red llega a su puerta; para cerrarlo: bytgon red cerrar)');
  out('   arranque automático: ' + arranqueEstado(cx));
  if (envValor(t, 'BYTGON_CLOUD') === '0') out('   Bytgon Cloud: apagado (sin registro ni latido; tampoco avisos de actualización)');
  out(`   para desinstalarlo: ${M} desinstalar   ·   todas las órdenes: ${M} ayuda`);
  return true;
}
const versionViva = async (base) => { try { return String((await (await fetch(base + '/api/update?action=ping', { signal: AbortSignal.timeout(2500) })).json()).version || ''); } catch { return ''; } };
function ipLocal() { for (const l of Object.values(os.networkInterfaces())) for (const i of l || []) if (i.family === 'IPv4' && !i.internal) return i.address; return ''; }
async function red(cx, que) {
  if (que !== 'abrir' && que !== 'cerrar') { out('uso: bytgon red abrir | cerrar'); return false; }
  envPoner(cx.app, 'BYTGON_HOST', que === 'abrir' ? '' : '127.0.0.1');
  out(que === 'abrir' ? 'Abierto a tu red. Reiniciando…' : 'Solo este equipo. Reiniciando…'); if (!(await parar(cx, { callado: true }))) return false; if (!(await iniciar(cx))) return false;
  if (que === 'abrir') out(`Desde otro aparato de tu misma red: http://${ipLocal() || 'LA-IP-DE-ESTE-EQUIPO'}:${puertoDe(cx.app)}/pase.html   (o, dentro de Bytgon, Pase de casa → Emparejar otro aparato)`);
  return true;
}

/* ───────────────────────────── arranque automático ───────────────────────────── */
const lanzador = (home) => path.join(home, WIN ? 'bytgon.cmd' : 'bytgon');
const UNIDAD = () => path.join(os.homedir(), '.config', 'systemd', 'user', 'bytgon.service');
const PLIST = () => path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.bytgon.agente.plist');
const BOOT = () => path.join(os.homedir(), '.termux', 'boot', 'bytgon');
const INICIO_WIN = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Bytgon.cmd');
const systemdUsuario = () => !WIN && !MAC && !TERMUX && tiene('systemctl') && spawnSync('systemctl', ['--user', 'show-environment'], { stdio: 'ignore', timeout: 8000 }).status === 0;
function arranqueEstado() {
  if (WIN) return fs.existsSync(INICIO_WIN()) ? 'sí (carpeta Inicio de Windows)' : 'no';
  if (MAC) return fs.existsSync(PLIST()) ? 'sí (LaunchAgent)' : 'no';
  if (TERMUX) return fs.existsSync(BOOT()) ? 'sí (Termux:Boot)' : 'no';
  if (fs.existsSync(UNIDAD())) return spawnSync('systemctl', ['--user', 'is-enabled', 'bytgon.service'], { stdio: 'ignore' }).status === 0 ? 'sí (systemd de usuario)' : 'preparado pero apagado';
  return 'no';
}
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function arranque(cx, que) {
  if (que === 'si' || que === 'sí') {
    const L = lanzador(cx.home);
    if (WIN) { fs.mkdirSync(path.dirname(INICIO_WIN()), { recursive: true }); fs.writeFileSync(INICIO_WIN(), `@echo off\r\nchcp 65001 >nul\r\nrem Bytgon: arranca al iniciar sesion (lo crea "bytgon arranque si"; se quita con "bytgon arranque no")\r\nstart "" /min "%ComSpec%" /d /c call "${L.replace(/%/g, '%%%%')}" iniciar\r\n`); out('Bytgon arrancará solo al iniciar sesión en Windows.'); return true; }
    if (MAC) {
      fs.mkdirSync(path.dirname(PLIST()), { recursive: true });
      fs.writeFileSync(PLIST(), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n  <key>Label</key><string>com.bytgon.agente</string>\n  <key>ProgramArguments</key><array><string>/bin/sh</string><string>${xml(L)}</string><string>iniciar</string></array>\n  <key>RunAtLoad</key><true/>\n  <key>AbandonProcessGroup</key><true/>\n  <key>StandardOutPath</key><string>${xml(path.join(cx.home, 'arranque.log'))}</string>\n  <key>StandardErrorPath</key><string>${xml(path.join(cx.home, 'arranque.log'))}</string>\n</dict></plist>\n`);
      const uid = String(os.userInfo().uid); spawnSync('launchctl', ['bootout', 'gui/' + uid + '/com.bytgon.agente'], { stdio: 'ignore' });
      if (spawnSync('launchctl', ['bootstrap', 'gui/' + uid, PLIST()], { stdio: 'ignore' }).status !== 0) spawnSync('launchctl', ['load', '-w', PLIST()], { stdio: 'ignore' });
      out('Bytgon arrancará solo al iniciar sesión (LaunchAgent).'); return true;
    }
    if (TERMUX) { fs.mkdirSync(path.dirname(BOOT()), { recursive: true }); fs.writeFileSync(BOOT(), `#!/data/data/com.termux/files/usr/bin/sh\ntermux-wake-lock\nsh "${L}" iniciar\n`, { mode: 0o700 }); out('Listo. Hace falta la app «Termux:Boot» (de F-Droid), abierta una vez, para que Android lo lance al encender.'); return true; }
    if (!systemdUsuario()) { out('⚠ Este sistema no tiene systemd de usuario: arráncalo tú con «bytgon iniciar» al encender.'); return false; }
    fs.mkdirSync(path.dirname(UNIDAD()), { recursive: true });
    fs.writeFileSync(UNIDAD(), `# Bytgon — arranque al iniciar sesión (lo crea «bytgon arranque si»; se quita con «bytgon arranque no»)\n[Unit]\nDescription=Bytgon (tu agente personal)\n\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStart=/bin/sh "${L}" iniciar\nExecStop=/bin/sh "${L}" parar\nTimeoutStartSec=120\n\n[Install]\nWantedBy=default.target\n`);
    spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
    if (spawnSync('systemctl', ['--user', 'enable', 'bytgon.service'], { stdio: 'ignore' }).status !== 0) { out('⚠ No he podido activar el arranque automático.'); return false; }
    out('Bytgon arrancará solo al iniciar sesión (systemd de usuario).'); out(`   En un equipo sin pantalla, para que arranque sin que nadie inicie sesión:  sudo loginctl enable-linger ${os.userInfo().username}`); return true;
  }
  if (que === 'no') {
    if (fs.existsSync(UNIDAD())) { spawnSync('systemctl', ['--user', 'disable', 'bytgon.service'], { stdio: 'ignore' }); fs.rmSync(UNIDAD(), { force: true }); spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' }); }
    if (fs.existsSync(PLIST())) { if (spawnSync('launchctl', ['bootout', 'gui/' + os.userInfo().uid + '/com.bytgon.agente'], { stdio: 'ignore' }).status !== 0) spawnSync('launchctl', ['unload', '-w', PLIST()], { stdio: 'ignore' }); fs.rmSync(PLIST(), { force: true }); }
    fs.rmSync(BOOT(), { force: true }); if (WIN) fs.rmSync(INICIO_WIN(), { force: true });
    out('Bytgon ya no arranca solo.'); return true;
  }
  out(`arranque automático: ${arranqueEstado(cx)}   ·   uso: bytgon arranque si | no`); return true;
}

/* ───────────────────────────── actualizar (habla con TU Bytgon, por su API) ───────────────────────────── */
async function actualizar(cx, clave = '') {
  if (!(await pidVivo(cx)) && !(await iniciar(cx))) return false;
  const base = baseDe(cx.app); const J = async (p, o = {}) => { const r = await fetch(base + p, { signal: AbortSignal.timeout(60000), ...o }); let j = {}; try { j = await r.json(); } catch { /* sin cuerpo */ } j.http = r.status; return j; };
  const s = await J('/api/desktop-session');
  if (!s.token) { out('Tu Bytgon todavía no tiene dueño: abre primero tu enlace (bytgon enlace), crea tu acceso y vuelve a lanzar «bytgon actualizar».'); return false; }
  const H = { Authorization: 'Bearer ' + s.token, 'content-type': 'application/json' };
  const c = await J('/api/update?action=check', { method: 'POST', headers: H, body: JSON.stringify({ force: true }) });
  if (c.publisher) { out('Esta instalación es la que publica las actualizaciones: no se actualiza sola.'); return true; }
  if (c.ok === false && !c.latest) { out('No he podido preguntar por actualizaciones: ' + (c.error || c.code || c.http)); return false; }
  if (!c.latest || !c.available) { out(`Tu Bytgon está al día (versión ${c.current}).`); return true; }
  out(`Hay una versión nueva: ${c.latest.version} (tienes la ${c.current}).`); if (c.latest.notes) out(String(c.latest.notes).split('\n').slice(0, 12).map((l) => '   ' + l).join('\n'));
  const body = {}; if (c.latest.requires_password) { if (!clave) { out('Esta versión pide una contraseña:  bytgon actualizar LA-CONTRASEÑA'); return false; } body.password = clave; }
  const a = await J('/api/update?action=apply', { method: 'POST', headers: H, body: JSON.stringify(body) });
  if (a.ok === false) { out('No se ha podido empezar: ' + (a.error || a.code || a.http)); return false; }
  out('Actualizando (copia de seguridad, archivos nuevos y reinicio)…'); let enReinicio = 0;
  for (let i = 0; i < 200; i++) {
    await sleep(2000); let st = null; try { st = await J('/api/update?action=status', { headers: H }); } catch { continue; }
    const r = st && st.result; if (!r || String(r.version) !== String(c.latest.version)) continue;
    if (r.ok === true || r.ok === false) { out(r.ok ? `✓ Actualizado a la ${r.version}.` : `✕ La actualización no arrancó y se ha vuelto a la versión anterior: ${r.error || r.stage || ''}`); return !!r.ok; }
    /* sin bash (Windows) nadie reinicia: lo hace el mando cuando los archivos nuevos ya están puestos */
    if (WIN && r.stage === 'restarting' && ++enReinicio >= 4) {
      await parar(cx, { callado: true }); const ok = await iniciar(cx, { callado: true });
      try { fs.writeFileSync(path.join(cx.app, '.bytgon-sync', 'update-result.json'), JSON.stringify({ version: String(c.latest.version), ok, stage: ok ? 'done' : 'restarting', error: ok ? null : 'no arrancó tras actualizar', restart: 'mando', port: puertoDe(cx.app), at: new Date().toISOString() }, null, 2)); } catch { /* el aviso del panel caduca solo */ }
      out(ok ? `✓ Actualizado a la ${c.latest.version}.` : '✕ Tras actualizar, Bytgon no arranca: mira «bytgon registro».'); return ok;
    }
  }
  out('Sigue en marcha: mira «bytgon estado» en un minuto.'); return true;
}

/* ───────────────────────────── desinstalar ─────────────────────────────
   Dice la verdad. Para Bytgon y LO COMPRUEBA: si no puede pararlo, no borra nada. Borra, y mira lo que queda: si queda algo dice
   QUÉ y cómo terminar, sale con error y deja el mando en su sitio para volver a intentarlo. Nunca anuncia que se ha quitado solo
   por haber llegado al final. Lo último que se borra es el propio mando (en Windows lo hace, al salir, un guion mínimo en la carpeta
   temporal: ni Node puede borrar su propio programa ni un .cmd puede borrarse a media ejecución). */
function preguntar(q) { return new Promise((res) => { process.stdout.write(TR(q)); let b = ''; process.stdin.setEncoding('utf8'); process.stdin.once('data', (d) => { b += d; process.stdin.pause(); res(b.trim()); }); process.stdin.resume(); }); }
function accesosWin() { const d = process.env.USERPROFILE ? [path.join(process.env.USERPROFILE, 'Desktop'), path.join(process.env.USERPROFILE, 'OneDrive', 'Desktop'), path.join(process.env.USERPROFILE, 'OneDrive', 'Escritorio')] : []; const p = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'); return [...d, p].flatMap((x) => ['Bytgon.lnk', 'Bytgon.url', 'Bytgon.cmd'].map((n) => path.join(x, n))); }
const esAccesoNuestro = (f) => { try { return f.endsWith('.lnk') ? fs.existsSync(f) : /bytgon/i.test(fs.readFileSync(f, 'utf8')); } catch { return false; } };
/* los archivos para desinstalar que deja el instalador en la carpeta (el nombre, en el idioma de la instalación) */
const DES = { es: { win: 'Desinstalar Bytgon.cmd', mac: 'Desinstalar Bytgon.command', sh: 'desinstalar.sh', txt: 'COMO-DESINSTALAR.txt' }, en: { win: 'Uninstall Bytgon.cmd', mac: 'Uninstall Bytgon.command', sh: 'uninstall.sh', txt: 'HOW-TO-UNINSTALL.txt' } };
const archivoDes = (id = IDIOMA) => { const n = DES[id === 'en' ? 'en' : 'es']; return WIN ? n.win : (MAC ? n.mac : n.sh); };
const DES_TODOS = Object.values(DES).flatMap((n) => [n.win, n.mac, n.sh]); const DES_TXT = Object.values(DES).map((n) => n.txt);
/** Cómo se escribe el mando en la terminal de esa persona: la orden EXACTA de su sistema. */
function comoLlamar(home, consola = '') {
  const L = lanzador(home);
  if (WIN) { if (/^[A-Za-z0-9_.:\\/~-]+$/.test(L)) return L; return consola === 'powershell' ? `& "${L}"` : `"${L}"`; }       /* sin espacios vale igual en cmd y en PowerShell */
  const bin = path.join(os.homedir(), '.local', 'bin');
  if ((process.env.PATH || '').split(path.delimiter).includes(bin) && fs.existsSync(path.join(bin, 'bytgon')) && real(path.join(bin, 'bytgon')) === real(L)) return 'bytgon';
  const h = os.homedir(); const corto = h && h !== '/' && L.startsWith(h + path.sep) ? '~' + L.slice(h.length) : L;
  return /^[A-Za-z0-9_.@%+=:,/~-]+$/.test(corto) ? corto : `"${L}"`;
}
/* (Windows) la entrada «Bytgon» de Configuración → Aplicaciones, con su botón «Desinstalar». En el registro del usuario: sin administrador. */
const claveReg = (home) => 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Bytgon' + (mismaRuta(home, path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Bytgon')) ? '' : '-' + crypto.createHash('sha1').update(real(home).toLowerCase()).digest('hex').slice(0, 8));
function regWin(args) { try { const r = spawnSync(sistema32('reg.exe'), args, { encoding: 'utf8', windowsHide: true, timeout: 20000 }); return r.status === 0; } catch { return false; } }
function apuntarEnWindows(home, app, version) {
  const k = claveReg(home); const pon = (n, v, t = 'REG_SZ') => regWin(['add', k, '/v', n, '/t', t, '/d', String(v), '/f']);
  return pon('DisplayName', 'Bytgon') && pon('UninstallString', `"${path.join(home, archivoDes())}"`) && pon('InstallLocation', home) && pon('DisplayIcon', path.join(app, 'favicon.ico')) && pon('Publisher', 'Bytgon')
    && (version ? pon('DisplayVersion', version) : true) && pon('NoModify', 1, 'REG_DWORD') && pon('NoRepair', 1, 'REG_DWORD');
}
/** (Windows) el último paso de la desinstalación: un guion mínimo, solo ASCII y con saltos CRLF, que el lanzador ejecuta cuando Node
 *  ya ha salido. Borra Node, el mando y la carpeta (solo si queda vacía: lo que no es de Bytgon no se toca), MIRA cómo ha quedado y
 *  lo dice. Recibe la carpeta como argumento (así da igual que la ruta lleve acentos) y al terminar se borra a sí mismo. */
export function guionRemate(idioma) {
  const en = idioma === 'en';
  const nuestros = ['bytgon.cmd', ...new Set([DES.es.win, DES.en.win]), 'mando.mjs', 'mando.mjs.nuevo', 'instalacion.json', ...DES_TXT, 'LEEME.txt', 'README.txt', 'arranque.log'];
  const lista = nuestros.map((n) => (/\s/.test(n) ? `"${n}"` : n)).join(' ');
  return [
    '@echo off',
    'rem Bytgon - ultimo paso de la desinstalacion. Lo crea "bytgon desinstalar" y se borra solo al terminar.',
    'set "BYT_BH=%~f1"',
    'set "BYT_FIN=1"',
    'if not defined BYT_BH goto fin',
    'if not exist "%BYT_BH%\\instalacion.json" goto fin',
    'set "BYT_N=0"',
    ':otra',
    'if exist "%BYT_BH%\\node" rmdir /s /q "%BYT_BH%\\node" >nul 2>&1',
    `for %%F in (${lista}) do if exist "%BYT_BH%\\%%~F" del /f /q "%BYT_BH%\\%%~F" >nul 2>&1`,
    'set "BYT_QUEDA="',
    'if exist "%BYT_BH%\\node" set "BYT_QUEDA=1"',
    `for %%F in (${lista}) do if exist "%BYT_BH%\\%%~F" set "BYT_QUEDA=1"`,
    'if not defined BYT_QUEDA goto vacia',
    'set /a BYT_N+=1',
    'if %BYT_N% GEQ 10 goto queda',
    'cd /d "%TEMP%" >nul 2>&1',
    'ping -n 2 127.0.0.1 >nul',
    'goto otra',
    ':vacia',
    'rmdir "%BYT_BH%" >nul 2>&1',
    'if not exist "%BYT_BH%\\" goto bien',
    'cd /d "%TEMP%" >nul 2>&1',
    'rmdir "%BYT_BH%" >nul 2>&1',
    'if not exist "%BYT_BH%\\" goto bien',
    en ? 'echo In "%BYT_BH%" there are files that are not part of Bytgon: they have not been touched.' : 'echo En "%BYT_BH%" quedan archivos que no son de Bytgon: no se han tocado.',
    ':bien',
    en ? 'echo Bytgon has been removed from this machine. Thank you for trying it.' : 'echo Bytgon se ha quitado de este equipo. Gracias por probarlo.',
    'set "BYT_FIN=0"',
    'goto fin',
    ':queda',
    en ? 'echo X Bytgon has NOT been completely removed. These files of Bytgon are still in "%BYT_BH%":' : 'echo X Bytgon NO se ha desinstalado del todo. En "%BYT_BH%" siguen estos archivos de Bytgon:',
    'dir /b /a "%BYT_BH%"',
    en ? 'echo   Close whatever is using that folder and delete it by hand: no Bytgon process is running any more.' : 'echo   Cierra lo que este usando esa carpeta y borrala a mano: ya no hay ningun proceso de Bytgon en marcha.',
    ':fin',
    'if defined BYT_PAUSA pause',
    '(goto) 2>nul & del /f /q "%~f0" >nul 2>&1 & cmd /d /c exit %BYT_FIN%',
    '',
  ].join('\r\n');
}
async function desinstalar(cx, args) {
  const si = args.includes('--si') || args.includes('--sí') || args.includes('-y') || args.includes('--yes'); let datos = (args.includes('--conservar-datos') || args.includes('--keep-data')) ? 1 : 0;
  const port = puertoDe(cx.app); const otraVez = `${comoLlamar(cx.home)} desinstalar`;
  if (cx.puestoPor !== 'instalador') { out(`Esta copia de Bytgon no la descargó el instalador (es tu carpeta ${cx.app}): quito el mando, Node y el arranque automático, y dejo tu carpeta como está.`); datos = 2; }
  if (!si) {
    if (!process.stdin.isTTY) { out(`Para desinstalar sin preguntar:  ${otraVez} --si   (añade --conservar-datos para guardar tus conversaciones, memoria y archivos)`); return false; }
    out(`Vas a quitar Bytgon de este equipo (${cx.home}).`);
    if (datos === 0) {
      out(`También se BORRARÁN tus datos (conversaciones, memoria, archivos y claves de ${cx.app}).`);
      const r = (await preguntar('Escribe  quitar  para borrarlo todo,  guardar  para quitar Bytgon y conservar tus datos, o pulsa Intro para dejarlo como está: ')).toLowerCase();
      if (['guardar', 'conservar', 'keep'].includes(r)) datos = 1; else if (!['quitar', 'remove'].includes(r)) { out('No se ha quitado nada.'); return false; }
    } else if (!['quitar', 'remove'].includes((await preguntar('Escribe  quitar  para seguir: ')).toLowerCase())) { out('No se ha quitado nada.'); return false; }
  }
  try { process.chdir(os.tmpdir()); } catch { /* da igual */ }       /* este proceso no puede quedarse «dentro» de lo que va a borrar */

  /* 1 · parar, y comprobarlo. Si no se puede, NO se borra nada */
  if (!(await parar(cx, { callado: true }))) { out(`✕ No se ha desinstalado nada: Bytgon sigue en marcha. Cuando lo hayas cerrado, vuelve a lanzar:  ${otraVez}`); return false; }

  /* 2 · el arranque automático y los accesos */
  arranque(cx, 'no');
  const enl = path.join(os.homedir(), '.local', 'bin', 'bytgon'); try { if (fs.lstatSync(enl).isSymbolicLink() && real(enl) === real(lanzador(cx.home))) fs.unlinkSync(enl); } catch { /* no estaba */ }
  try { fs.rmSync(path.join(os.homedir(), '.local', 'share', 'applications', 'bytgon.desktop'), { force: true }); } catch { /* se dice abajo si sigue ahí */ }
  if (WIN) { for (const f of accesosWin()) { if (esAccesoNuestro(f)) { try { fs.rmSync(f, { force: true }); } catch { /* se dice abajo */ } } } regWin(['delete', claveReg(cx.home), '/f']); }

  /* 3 · tus datos, si pediste guardarlos. Si no se pueden guardar, no se borra nada */
  if (datos === 1) {
    const sello = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14); const G = path.join(os.homedir(), 'Bytgon-mis-datos-' + sello);
    try {
      fs.mkdirSync(G, { recursive: true });
      for (const a of ['.env', 'memory', 'data', 'history', '.bytgon-sync', '.skills', 'images', 'music', '3d']) { const src = path.join(cx.app, a); if (!fs.existsSync(src)) continue; try { fs.renameSync(src, path.join(G, a)); } catch { fs.cpSync(src, path.join(G, a), { recursive: true }); } }
      for (const f of ['bytgon.pid', 'bytgon.log']) fs.rmSync(path.join(G, '.bytgon-sync', f), { force: true });
    } catch (e) { out(`✕ No he podido guardar tus datos en ${G} (${(e && (e.code || e.message)) || 'error'}). No se ha borrado nada de ${cx.app}. Vuelve a lanzar:  ${otraVez} --conservar-datos`); return false; }
    out('Tus datos quedan guardados en ' + G);
  }

  /* 4 · borrar, sin tragarse los errores */
  const fallos = []; const existe = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
  const quitar = (p) => { if (!existe(p)) return; try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch (e) { fallos.push([p, (e && (e.code || e.message)) || 'error']); return; } if (existe(p)) fallos.push([p, 'sigue ahí']); };
  if (datos !== 2 && real(cx.app).startsWith(cx.home + path.sep)) quitar(cx.app);
  for (const f of ['node.viejo', 'node.nuevo', 'app.nuevo', '.cache', '.instalando', 'bytgon.nuevo']) quitar(path.join(cx.home, f));

  /* 5 · ¿qué queda? */
  const queda = async () => {
    const q = fallos.map(([p, por]) => `${p}  (${por}${/EBUSY|EPERM|ENOTEMPTY|EACCES/.test(por) ? (WIN ? ': algún programa la está usando' : ': no hay permiso para borrarla') : ''})`);
    for (const a of [UNIDAD(), PLIST(), BOOT(), ...(WIN ? [INICIO_WIN()] : [])]) if (existe(a)) q.push('el arranque automático: ' + a);
    if (existe(path.join(os.homedir(), '.local', 'share', 'applications', 'bytgon.desktop'))) q.push(path.join(os.homedir(), '.local', 'share', 'applications', 'bytgon.desktop'));
    if (WIN) { for (const f of accesosWin()) if (esAccesoNuestro(f)) q.push(f); if (regWin(['query', claveReg(cx.home)])) q.push('la entrada «Bytgon» de Aplicaciones de Windows'); }
    if ((await quienResponde(cx, 1500, port)) === 'mio') q.push(`un Bytgon de esta carpeta contestando en el puerto ${port}`);
    return q;
  };
  const noTermino = (q) => {
    out('✕ Bytgon NO se ha desinstalado del todo. Queda:'); for (const x of q) out('     · ' + x);
    out(`   ${WIN ? 'Cierra lo que esté usando esa carpeta (una terminal o una ventana abiertas dentro de ella, un antivirus analizándola)' : 'Mira de quién son esos archivos y sus permisos'} y vuelve a lanzar:  ${otraVez}`);
    return false;
  };
  let q = await queda(); if (q.length) return noTermino(q);

  /* 6 · lo último: Node, el mando, su ficha y la carpeta (solo si queda vacía: lo que no es de Bytgon no se toca) */
  const ultimos = ['arranque.log', 'LEEME.txt', 'README.txt', ...DES_TXT, 'Bytgon.command', ...DES_TODOS, 'mando.mjs.nuevo'];
  const nodeDir = path.join(cx.home, 'node');
  if (WIN) {
    const remate = process.env.BYT_REMATE || '';
    if (/[\\/]bytgon-remate-\d+\.cmd$/i.test(remate)) {
      let escrito = false; try { fs.writeFileSync(remate, guionRemate(IDIOMA)); escrito = true; } catch { escrito = false; }
      if (escrito) return true;       /* el lanzador le pasa el testigo: él borra lo que falta, lo comprueba y dice cómo ha quedado */
    }
    /* sin ese testigo (un lanzador anterior a la versión 261, o el mando llamado a mano): lo que este proceso no puede borrar se
       borra en diferido, cuando ya ha salido. Aquí no se puede comprobar: se dice tal cual. */
    for (const f of [...ultimos.filter((x) => !/\.cmd$/i.test(x)), 'instalacion.json', 'mando.mjs']) quitar(path.join(cx.home, f));
    const cmds = ['bytgon.cmd', DES.es.win, DES.en.win].map((f) => `del /f /q "${path.join(cx.home, f)}"`).join(' & ');
    try { spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', `ping -n 4 127.0.0.1 >nul & rmdir /s /q "${nodeDir}" & ${cmds} & rmdir "${cx.home}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, cwd: os.tmpdir() }).unref(); } catch { /* se dice abajo */ }
    out('Bytgon se ha quitado de este equipo. Gracias por probarlo. 💛');
    out(`   Lo último (Node y el mando) se borra solo en unos segundos. Si dentro de un minuto ${cx.home} sigue ahí, bórrala a mano: ya no hay nada de Bytgon en marcha.`);
    return true;
  }
  quitar(nodeDir); for (const f of ultimos) quitar(path.join(cx.home, f));
  q = await queda(); if (q.length) return noTermino(q);
  for (const f of ['instalacion.json', 'mando.mjs', 'bytgon']) quitar(path.join(cx.home, f));
  if (fallos.length) { out('✕ Bytgon NO se ha desinstalado del todo. Queda:'); for (const [p, por] of fallos) out(`     · ${p}  (${por})`); out(`   Borra tú la carpeta ${cx.home}: ya no hay ningún proceso de Bytgon en marcha.`); return false; }
  let ajenos = []; try { fs.rmdirSync(cx.home); } catch { try { ajenos = fs.readdirSync(cx.home); } catch { ajenos = []; } }
  if (ajenos.length) out(`En ${cx.home} quedan archivos que no son de Bytgon (${ajenos.slice(0, 4).join(', ')}${ajenos.length > 4 ? '…' : ''}): no se han tocado.`);
  out('Bytgon se ha quitado de este equipo. Gracias por probarlo. 💛'); return true;
}

/* ───────────────────────────── instalar (la mitad común) ───────────────────────────── */
function opciones(argv) { const o = { _: [] }; for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (!a.startsWith('--')) { o._.push(a); continue; } const k = a.slice(2); const eq = k.indexOf('='); if (eq > 0) o[k.slice(0, eq)] = k.slice(eq + 1); else if (['home', 'app', 'puerto', 'huevo', 'puesto-por', 'instalador', 'paso', 'idioma', 'consola'].includes(k)) o[k] = argv[++i] || ''; else o[k] = true; } return o; }
function npmDe(node) {   /* [programa, argumentos previos] para lanzar npm con ESE node */
  const d = path.dirname(node); for (const c of [path.join(d, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(d, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')]) if (fs.existsSync(c)) return [node, [c]];
  if (tiene(WIN ? 'npm.cmd' : 'npm')) return WIN ? [process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm.cmd']] : ['npm', []];
  return null;
}
export function escribirLanzadores(home, app, node) {
  fs.copyFileSync(YO, path.join(home, 'mando.mjs.nuevo')); fs.renameSync(path.join(home, 'mando.mjs.nuevo'), path.join(home, 'mando.mjs'));
  const en = IDIOMA === 'en';
  if (WIN) {
    /* rutas relativas a la carpeta del propio lanzador: sin problemas con nombres de usuario con acentos. Solo ASCII y saltos CRLF.
       Cosas que no son casualidad (no deshacer):
        · al desinstalar se sale de la carpeta (cd a la temporal): Windows no deja borrar la carpeta en la que está una ventana;
        · BYT_REMATE: si la desinstalación ha ido bien, el mando deja ahí el último paso y el lanzador LE PASA EL TESTIGO (sin
          «call»: no se vuelve a este archivo, que para entonces ya puede borrarse sin «No se ha encontrado el archivo por lotes»). */
    const rel = (p) => (real(p).toLowerCase().startsWith(home.toLowerCase() + path.sep) ? '%~dp0' + path.relative(home, real(p)).split(path.sep).join('\\') : null);
    const n = rel(node) || 'node'; const a = rel(app);
    fs.writeFileSync(path.join(home, 'bytgon.cmd'), [
      '@echo off',
      en ? 'rem bytgon.cmd - the command of your Bytgon (created by the installer; run it again if you delete this file)' : 'rem bytgon.cmd - el mando de tu Bytgon (lo crea el instalador; relanzalo si borras este archivo)',
      'setlocal',
      'set "BYTGON_HOME=%~dp0."',
      `set "BYT_NODE=${n}"`,
      'set "BYT_MANDO=%~dp0mando.mjs"',
      ...(a ? [`if exist "${a}\\instaladores\\local.mjs" set "BYT_MANDO=${a}\\instaladores\\local.mjs"`] : []),
      'set "BYT_REMATE=%TEMP%\\bytgon-remate-%RANDOM%%RANDOM%.cmd"',
      'if /i "%~1"=="desinstalar" cd /d "%TEMP%" >nul 2>&1',
      'if /i "%~1"=="uninstall" cd /d "%TEMP%" >nul 2>&1',
      '"%BYT_NODE%" "%BYT_MANDO%" %*',
      'set "BYT_RC=%ERRORLEVEL%"',
      en ? 'if "%BYT_RC%"=="9009" echo Bytgon: Node.js was not found. Run the Bytgon installer again: it puts it back without touching your data.' : 'if "%BYT_RC%"=="9009" echo Bytgon: no encuentro Node.js. Vuelve a lanzar el instalador de Bytgon: lo repone sin tocar tus datos.',
      'if exist "%BYT_REMATE%" "%BYT_REMATE%" "%~dp0."',
      'if defined BYT_PAUSA pause',
      'exit /b %BYT_RC%',
      '',
    ].join('\r\n'));
  } else {
    const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
    fs.writeFileSync(path.join(home, 'bytgon.nuevo'), `#!/bin/sh\n# bytgon — el mando de tu Bytgon (lo crea el instalador; relánzalo si lo borras)\nBYTGON_HOME=${q(home)}; export BYTGON_HOME\nN=${q(node)}; [ -x "$N" ] || N="$(command -v node)"\nM=${q(path.join(app, 'instaladores', 'local.mjs'))}; [ -f "$M" ] || M="$BYTGON_HOME/mando.mjs"\nexec "$N" "$M" "$@"\n`, { mode: 0o755 });
    fs.renameSync(path.join(home, 'bytgon.nuevo'), path.join(home, 'bytgon')); try { fs.chmodSync(path.join(home, 'bytgon'), 0o755); } catch { /* ya */ }
  }
}
/** Los archivos para DESINSTALAR que quedan a la vista en la carpeta: uno para abrir (doble clic o una orden) y una nota corta. */
export function escribirDesinstalar(home, consola = '') {
  const en = IDIOMA === 'en'; const nombre = archivoDes(); const M = comoLlamar(home, consola);
  for (const viejo of DES_TODOS) if (viejo !== nombre) { try { fs.rmSync(path.join(home, viejo), { force: true }); } catch { /* da igual */ } }      /* si cambió el idioma de la instalación */
  for (const viejo of DES_TXT) if (viejo !== DES[en ? 'en' : 'es'].txt) { try { fs.rmSync(path.join(home, viejo), { force: true }); } catch { /* da igual */ } }
  if (WIN) {
    fs.writeFileSync(path.join(home, nombre), [
      '@echo off',
      en ? 'rem Uninstall Bytgon: open this file (double click). It asks before deleting anything.' : 'rem Desinstalar Bytgon: abre este archivo (doble clic). Pregunta antes de borrar nada.',
      'setlocal',
      'set "BYT_PAUSA=1"',
      'if not exist "%~dp0bytgon.cmd" goto falta',
      '"%~dp0bytgon.cmd" desinstalar %*',
      ':falta',
      en ? 'echo bytgon.cmd is not in this folder. Run the Bytgon installer again (it puts it back without touching your data) and try once more.' : 'echo No encuentro bytgon.cmd en esta carpeta. Vuelve a lanzar el instalador de Bytgon (lo repone sin tocar tus datos) y prueba otra vez.',
      'pause',
      'exit /b 1',
      '',
    ].join('\r\n'));
  } else {
    const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
    fs.writeFileSync(path.join(home, nombre), `#!/bin/sh\n# ${en ? 'Uninstall Bytgon: it asks before deleting anything.' : 'Desinstalar Bytgon: pregunta antes de borrar nada.'}\ncd "$HOME" 2>/dev/null || cd /\nexec sh ${q(lanzador(home))} desinstalar "$@"\n`, { mode: 0o755 });
    try { fs.chmodSync(path.join(home, nombre), 0o755); } catch { /* ya */ }
  }
  const abrir = WIN ? (en ? `open (double click) the file «${nombre}» in this folder. It is also in Windows Settings → Apps → Bytgon → Uninstall.` : `abre (doble clic) el archivo «${nombre}» de esta carpeta. También está en Configuración de Windows → Aplicaciones → Bytgon → Desinstalar.`)
    : (MAC ? (en ? `double-click the file «${nombre}» in this folder (it opens Terminal).` : `haz doble clic en el archivo «${nombre}» de esta carpeta (se abre Terminal).`)
      : (en ? `in a terminal:   sh ${path.join(home, nombre)}` : `en una terminal:   sh ${path.join(home, nombre)}`));
  const t = en
    ? `HOW TO UNINSTALL BYTGON FROM THIS MACHINE\n\n  · The easy way: ${abrir}\n  · Or type this in a terminal:\n        ${M} uninstall\n\nIt asks before deleting anything. Uninstalling ALSO DELETES YOUR DATA (conversations, memory, files and keys).\nTo remove Bytgon and keep them, answer «keep» when it asks, or add  --keep-data  to the command: they are left in a folder\ncalled «Bytgon-mis-datos-DATE» inside your home folder.\n\nJust stop it (without uninstalling):        ${M} stop\nSo that it does not start by itself:        ${M} autostart no\nEvery command:                              ${M} help\n`
    : `CÓMO DESINSTALAR BYTGON DE ESTE EQUIPO\n\n  · Lo más fácil: ${abrir}\n  · O escribe esto en una terminal:\n        ${M} desinstalar\n\nPregunta antes de borrar nada. Desinstalar BORRA TAMBIÉN TUS DATOS (conversaciones, memoria, archivos y claves).\nPara quitar Bytgon y conservarlos, contesta «guardar» cuando pregunte, o añade  --conservar-datos  a la orden: quedan en una\ncarpeta «Bytgon-mis-datos-FECHA» dentro de tu carpeta personal.\n\nSolo pararlo (sin desinstalar):            ${M} parar\nPara que no arranque solo:                 ${M} arranque no\nTodas las órdenes:                         ${M} ayuda\n`;
  fs.writeFileSync(path.join(home, DES[en ? 'en' : 'es'].txt), (WIN ? '﻿' + t.replace(/\n/g, '\r\n') : t));
  return nombre;
}
function accesosDirectos(home, app) {
  const L = lanzador(home);
  if (WIN) {
    /* un acceso directo de verdad (.lnk) si PowerShell deja; si no, un archivo que hace lo mismo al abrirlo */
    const env = { ...process.env, BYT_TARGET: L, BYT_WD: home, BYT_ICON: path.join(app, 'favicon.ico') };
    const ps = "$ErrorActionPreference='Stop'; $f=Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders'; $w=New-Object -ComObject WScript.Shell; foreach($d in @($f.Desktop,$f.Programs)){ if($d){ $s=$w.CreateShortcut((Join-Path $d 'Bytgon.lnk')); $s.TargetPath=$env:BYT_TARGET; $s.Arguments='abrir'; $s.WorkingDirectory=$env:BYT_WD; if(Test-Path $env:BYT_ICON){$s.IconLocation=$env:BYT_ICON}; $s.WindowStyle=7; $s.Description='Bytgon'; $s.Save() } }; Write-Output 'hecho'";
    let ok = false; try { const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { encoding: 'utf8', env, windowsHide: true, timeout: 30000 }); ok = r.status === 0 && /hecho/.test(String(r.stdout)); } catch { ok = false; }
    if (!ok) { const d = path.join(process.env.USERPROFILE || os.homedir(), 'Desktop'); try { if (fs.existsSync(d)) fs.writeFileSync(path.join(d, 'Bytgon.cmd'), `@echo off\r\nchcp 65001 >nul\r\nrem Bytgon: abre tu agente\r\n"${L}" abrir\r\n`); } catch { /* sin escritorio */ } }
    return ok ? 'acceso directo «Bytgon» en el Escritorio y en el menú Inicio' : 'archivo «Bytgon.cmd» en el Escritorio (ábrelo para entrar)';
  }
  if (MAC) { fs.writeFileSync(path.join(home, 'Bytgon.command'), `#!/bin/sh\nexec /bin/sh "${L}" abrir\n`, { mode: 0o755 }); return 'Bytgon.command en ' + home + ' (doble clic para abrirlo)'; }
  if (TERMUX) return '';
  const apps = path.join(os.homedir(), '.local', 'share', 'applications');
  if (fs.existsSync(apps)) { try { fs.writeFileSync(path.join(apps, 'bytgon.desktop'), `[Desktop Entry]\nType=Application\nName=Bytgon\nComment=Tu agente personal\nExec=/bin/sh "${L}" abrir\nIcon=${path.join(app, 'assets', 'bytgon-icon-512.png')}\nTerminal=false\nCategories=Utility;\n`); return '«Bytgon» en el menú de aplicaciones'; } catch { /* sin menú */ } }
  return '';
}
async function instalar(argv) {
  const o = opciones(argv); IDIOMA = idiomaDe(o.idioma) || IDIOMA;
  if (!o.home || !o.app) fallo('uso: node local.mjs instalar --home CARPETA --app CARPETA-DE-BYTGON');
  fs.mkdirSync(o.home, { recursive: true }); const home = real(o.home); const app = real(o.app); const node = process.execPath;
  if (!fs.existsSync(path.join(app, 'server.js')) || !fs.existsSync(path.join(app, 'package.json'))) fallo(`En ${app} no hay un Bytgon (falta server.js).`);
  if (Number(process.versions.node.split('.')[0]) < 22) fallo(`Hace falta Node 22 o posterior (este es ${process.version}).`);
  const huevo = HUEVOS.includes(String(o.huevo || '').toLowerCase()) ? String(o.huevo).toLowerCase() : 'agua';
  const puestoPor = o['puesto-por'] === 'copia' ? 'copia' : 'instalador'; const inst = Number(o.instalador) || LOCAL_BUILD;
  let paso = Number(o.paso) || 0; const titulo = (t) => decir(`${++paso} · ${t}`);

  const chk = spawnSync(node, ['--check', path.join(app, 'server.js')], { stdio: 'ignore' }); if (chk.status !== 0) fallo(`server.js no pasa la comprobación con Node ${process.version}. La copia está dañada: vuelve a lanzar el instalador con «reparar».`);

  titulo('Dependencias de vídeo (ffmpeg y ffprobe)');
  const nm = path.join(app, 'node_modules');
  if (TERMUX) nota('en Android se usan ffmpeg y ffprobe de Termux (pkg install ffmpeg): no se instala nada con npm');
  else if (o.ligero) nota('saltado: Bytgon arranca sin ellas. Para ponerlas después, «npm install --omit=dev» en ' + app);
  else if (fs.existsSync(path.join(nm, 'ffmpeg-static')) && fs.existsSync(path.join(nm, 'ffprobe-static'))) bien('ya estaban instaladas');
  else {
    const npm = npmDe(node);
    if (!npm) aviso('no hay npm: sigo sin ellas (solo afectan al vídeo, a las miniaturas y a convertir imágenes)');
    else {
      nota('npm install… (unos 150 MB de descarga; puede tardar unos minutos)');
      const cache = path.join(home, '.cache', 'npm'); fs.mkdirSync(cache, { recursive: true }); const log = path.join(home, '.cache', 'npm-install.log');
      const env = { ...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false', NODE_DISABLE_COMPILE_CACHE: '1', PATH: path.dirname(node) + path.delimiter + (process.env.PATH || '') }; if (process.env.BYTGON_NPM_REGISTRY) env.npm_config_registry = process.env.BYTGON_NPM_REGISTRY;
      const correr = (extra) => { const fd = fs.openSync(log, 'a'); const r = spawnSync(npm[0], [...npm[1], 'install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error', ...extra], { cwd: app, env, stdio: ['ignore', fd, fd], windowsHide: true, timeout: 30 * 60e3 }); fs.closeSync(fd); return r.status === 0; };
      if (correr([])) bien('dependencias instaladas');
      else if (correr(['--ignore-scripts'])) aviso('instaladas sin el binario de ffmpeg (no se pudo descargar). Si tu equipo tiene ffmpeg, Bytgon usa ese');
      else aviso('npm install no ha podido terminar: Bytgon arranca igual (solo afecta al vídeo). Para reintentarlo, «npm install --omit=dev» en ' + app);
      fs.rmSync(cache, { recursive: true, force: true });
      if (process.platform === 'linux' && process.arch === 'arm64' && !tiene('ffprobe')) nota('en Linux ARM el paquete no trae ffprobe: instala el ffmpeg de tu sistema (apt install ffmpeg) para el vídeo y las miniaturas');
    }
  }

  titulo('Tu configuración');
  let t = leerEnv(app); if (!t) t = `# 🐲 Bytgon — variables de entorno (creado por el instalador ${inst} el ${new Date().toISOString()})\n`; if (!t.endsWith('\n')) t += '\n';
  if (!envTiene(t, 'PORT')) { const p0 = Number(o.puerto) || 4000; let p = p0, n = 0; while (n < 25 && !(await puertoLibre(p))) { p++; n++; } if (n >= 25) fallo(`No encuentro un puerto libre entre ${p0} y ${p}. Elige uno con --puerto N.`); if (p !== p0) nota(`el puerto ${p0} está ocupado: uso el ${p}`); t += `PORT=${p}\n`; }
  if (!envTiene(t, 'SETUP_TOKEN')) t += `SETUP_TOKEN=${crypto.randomBytes(16).toString('hex')}\n`;
  if (!envTiene(t, 'BYTGON_HUEVO')) t += `BYTGON_HUEVO=${huevo}\n`;
  /* de fábrica, solo este equipo. (Una instalación que ya tenía dueño y no llevaba esta línea se deja como estaba: abierta.) */
  if (!envTiene(t, 'BYTGON_HOST')) { if (o.red) t += 'BYTGON_HOST=\n'; else if (!tieneDueno(app)) t += 'BYTGON_HOST=127.0.0.1\n'; }
  if (o['sin-nube'] && !envTiene(t, 'BYTGON_CLOUD')) t += 'BYTGON_CLOUD=0\n';
  if (!envTiene(t, 'BYTGON_LANG')) t += `BYTGON_LANG=${IDIOMA}\n`;       /* el idioma con que arranca la interfaz (lo lee la capa de idiomas del panel) */
  escribirEnv(app, t);
  for (const d of ['memory', 'data', 'history', '.bytgon-sync']) fs.mkdirSync(path.join(app, d), { recursive: true });
  const port = puertoDe(app); const url = `http://127.0.0.1:${port}/`; const tok = envValor(t, 'SETUP_TOKEN');
  const so = WIN ? 'Windows ' + os.release() : (MAC ? 'macOS ' + os.release() : (TERMUX ? 'Android (Termux)' : (() => { try { return (/^PRETTY_NAME="?([^"\n]+)/m.exec(fs.readFileSync('/etc/os-release', 'utf8')) || [])[1] || 'Linux'; } catch { return 'Linux'; } })()));
  const inf = path.join(app, '.bytgon-sync', 'instalacion.json');
  fs.writeFileSync(inf, JSON.stringify({ instalador: inst, modo: 'local', fecha: new Date().toISOString(), dir: app, os: so, node: process.version, puerto: port, arranque: 'usuario', nginx: 0, ip: '127.0.0.1', url, url_https: '', url_dominio: '', setup_url: url + 'setup.html?token=' + tok, accesible_desde_fuera: 'no' }, null, 2) + '\n', { mode: 0o600 });
  try { fs.chmodSync(inf, 0o600); } catch { /* Windows */ }
  const host = envValor(t, 'BYTGON_HOST');
  bien(`.env listo: puerto ${port} · huevo de ${envValor(t, 'BYTGON_HUEVO') || huevo} · ${host ? 'solo este equipo' : 'abierto a tu red'} · con tu pase de instalación`);

  /* la ficha, el mando y los accesos */
  fs.writeFileSync(path.join(home, 'instalacion.json'), JSON.stringify({ app, node, puesto_por: puestoPor, instalador: inst, creado: new Date().toISOString() }, null, 2) + '\n');
  escribirLanzadores(home, app, node);
  const L = lanzador(home); const corto = WIN ? 'bytgon.cmd' : 'bytgon';
  if (!WIN) { const bin = path.join(os.homedir(), '.local', 'bin'); try { if (fs.existsSync(bin) && !fs.existsSync(path.join(bin, 'bytgon'))) fs.symlinkSync(L, path.join(bin, 'bytgon')); } catch { /* sin permiso: da igual */ } }
  /* desinstalar, a la vista: un archivo en la carpeta (doble clic o una orden), una nota corta y, en Windows, la entrada de Aplicaciones */
  const consola = o.consola === 'powershell' || o.consola === 'cmd' ? o.consola : ''; const M = comoLlamar(home, consola); const des = escribirDesinstalar(home, consola);
  if (WIN) apuntarEnWindows(home, app, versionDe(app));
  fs.writeFileSync(path.join(home, IDIOMA === 'en' ? 'README.txt' : 'LEEME.txt'), TR(`Bytgon en este equipo\n  ${app}\n      Bytgon y tus datos (conversaciones, memoria, archivos, .env)\n  ${path.join(home, 'node')}\n      Node.js portable (si hizo falta)\n  ${L}\n      el mando:  iniciar · parar · reiniciar · estado · abrir · enlace · registro · actualizar · red abrir|cerrar · arranque si|no · desinstalar\n  ${path.join(home, des)}\n      para desinstalar Bytgon (pregunta antes de borrar nada)\nEntra en:  ${url}\n`));
  const acc = accesosDirectos(home, app); if (acc) nota(acc);

  titulo('Arranque');
  const cx = { home, app, node, puestoPor, argv: [] };
  if (!(await parar(cx, { callado: true }))) aviso('sigue en marcha el Bytgon de antes: no he podido reiniciarlo para que use lo nuevo');
  if (!(await iniciar(cx))) fallo(`Bytgon no ha arrancado. Mira el registro:  ${L} registro`);
  if (o['sin-arranque']) nota(`sin arranque automático (para ponerlo: ${corto} arranque si)`); else arranque(cx, 'si');

  const link = enlaceDe(app); const ver = (await versionViva(baseDe(app))) || versionDe(app);
  out(`\n${C.g}══════════════════════════════════════════════════════════════════\n   🐲  BYTGON YA VIVE EN TU EQUIPO\n══════════════════════════════════════════════════════════════════${C.z}`);
  if (ver) out(`   Versión instalada: Bytgon ${ver}`);
  out(`\n   Ábrelo en tu navegador${tieneDueno(app) ? '' : ' (el enlace lleva tu pase de instalación: es solo tuyo)'}:\n\n   ${C.y}${link}${C.z}`);
  if (!tieneDueno(app)) { out('\n   1 · Escribe tu correo (y, si quieres, una contraseña) → «Crear mi acceso y entrar»'); out('   2 · Ya estás dentro. La IA y todo lo demás se conectan después, desde el panel.'); }
  out(`\n   Abrirlo otra vez:  ${M} abrir      Pararlo:  ${M} parar      Todas las órdenes:  ${M} ayuda`);
  out(`   Desinstalarlo:  ${M} desinstalar      ${WIN ? `(o abre el archivo «${des}» de ${home})` : (MAC ? `(o doble clic en «${des}», en ${home})` : `(o:  sh ${path.join(home, des)})`)}`);
  out('   Desinstalar borra también tus datos; para guardarlos, añade --conservar-datos.');
  if (host) out(`   Solo se abre desde este equipo. Para entrar desde tu móvil en casa:  ${M} red abrir`);
  out('   Mientras quieras que trabaje, tu equipo tiene que estar encendido.'); out('   Mucho amor y muchas bendiciones. 💛\n');
  out('BYTGON_URL=' + url); out('BYTGON_SETUP_URL=' + url + 'setup.html?token=' + tok); out('BYTGON_DIR=' + home);
  if (!o['sin-abrir'] && process.env.BYTGON_SIN_ABRIR !== '1' && abrirUrl(link)) nota('abriendo tu navegador…');
  return true;
}

/* ───────────────────────────── entrada ───────────────────────────── */
async function main() {
  const [cmd = 'estado', ...rest] = process.argv.slice(2);
  if (cmd === 'instalar') return instalar(rest);
  if (['-h', '--help', 'ayuda', 'help'].includes(cmd)) {
    let M = 'bytgon'; try { const h = process.env.BYTGON_HOME ? real(process.env.BYTGON_HOME) : ''; const f = h ? ficha(h) : null; if (f) { M = comoLlamar(h); IDIOMA = idiomaDe(envValor(leerEnv(real(f.app)), 'BYTGON_LANG')) || IDIOMA; } } catch { M = 'bytgon'; }
    out('bytgon — el mando de tu Bytgon\n   iniciar · parar · reiniciar · estado · abrir · enlace · registro [líneas] · actualizar [contraseña] · red abrir|cerrar · arranque si|no · desinstalar');
    out(`   Para desinstalarlo:  ${M} desinstalar   (pregunta antes; borra también tus datos, salvo con --conservar-datos)`);
    if (WIN && M.startsWith('"')) out('   En PowerShell, escribe  &  delante de la orden.');
    return true;
  }
  const cx = contexto(rest, { paraQuitar: cmd === 'desinstalar' || cmd === 'uninstall' });
  IDIOMA = idiomaDe(envValor(leerEnv(cx.app), 'BYTGON_LANG')) || IDIOMA;       /* el mando habla el idioma de la instalación */
  switch (cmd) {
    case 'iniciar': case 'start': return iniciar(cx);
    case 'parar': case 'stop': return parar(cx);
    case 'reiniciar': case 'restart': await parar(cx, { callado: true }); return iniciar(cx);
    case 'estado': case 'status': return estado(cx);
    case 'abrir': case 'open': return abrir(cx);
    case 'enlace': case 'pase': case 'link': enlace(cx); return true;
    case 'registro': case 'log': { const l = cola(logFile(cx.app), Number(rest[0]) || 60); out(l.length ? l.join('\n') : 'Aún no hay registro.'); return true; }
    case 'actualizar': case 'update': return actualizar(cx, rest[0] || '');
    case 'red': case 'network': return red(cx, ({ open: 'abrir', close: 'cerrar' })[rest[0]] || rest[0]);
    case 'arranque': case 'autostart': return arranque(cx, ({ yes: 'si', on: 'si', no: 'no', off: 'no' })[rest[0]] || rest[0]);
    case 'desinstalar': case 'uninstall': return desinstalar(cx, rest);
    default: out(`No conozco «${cmd}».  bytgon iniciar · parar · reiniciar · estado · abrir · enlace · registro · actualizar · red abrir|cerrar · arranque si|no · desinstalar`); return false;
  }
}
if (process.argv[1] && real(process.argv[1]) === real(YO)) {
  main().then((ok) => { process.exitCode = ok === false ? 1 : 0; }, (e) => { process.stdout.write(`\n${C.r}✕ ${e instanceof Fallo ? TR(e.message) : ((e && e.stack) || e)}${C.z}\n`); process.exitCode = 1; });
}

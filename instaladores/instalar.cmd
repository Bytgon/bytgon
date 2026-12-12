@echo off
rem instalar.cmd - BYTGON EN TU WINDOWS, DESDE EL SIMBOLO DEL SISTEMA (cmd), EN UN PASO
rem =============================================================================================================================
rem   Windows 10 (version 1803 o posterior) y 11, x64 y ARM64 - SIN PowerShell y SIN permisos de administrador.
rem   Abre el simbolo del sistema (tecla Windows, escribe cmd, Enter), descarga este archivo y lanzalo:
rem
rem       curl -fsSL https://bytgon.com/instalar.cmd -o bytgon-instalar.cmd
rem       bytgon-instalar.cmd
rem
rem   (bytgon.com te da las dos cosas en una sola linea para copiar y pegar.)
rem
rem   Hace lo mismo que instalar.ps1, el instalador de PowerShell: deja todo dentro de tu carpeta AppData\Local\Bytgon
rem       app\          Bytgon (el codigo) y TUS datos: conversaciones, memoria, archivos, .env
rem       node\         Node.js 22 portable, el oficial de nodejs.org, comprobado con su huella (solo si tu equipo no tiene uno valido)
rem       bytgon.cmd    el mando:  iniciar - parar - reiniciar - estado - abrir - enlace - registro - actualizar - red - arranque - desinstalar
rem       "Desinstalar Bytgon.cmd"   para quitarlo: se abre con doble clic y pregunta antes de borrar nada (o: bytgon.cmd desinstalar)
rem   arranca Bytgon en segundo plano, lo deja preparado para arrancar al iniciar sesion, pone un acceso directo, lo apunta en
rem   Configuracion - Aplicaciones y abre tu navegador con tu pase de instalacion. De fabrica solo escucha en tu propio equipo.
rem   Al terminar dice como abrirlo, pararlo y desinstalarlo.
rem
rem   OPCIONES, detras del nombre del archivo:
rem       --huevo fuego        el huevo de tu dragon: agua (por defecto), fuego, tierra o viento
rem       --idioma en          el idioma del instalador y de la interfaz: es o en (por defecto, el de tu Windows)
rem       --puerto 4100        otro puerto (4000; si esta ocupado se usa el siguiente libre)
rem       --dir D:\Bytgon      otra carpeta
rem       --red                escucha tambien en tu red (para entrar desde el movil)
rem       --ligero             sin las dos dependencias de video (ffmpeg y ffprobe, unos 150 MB de descarga)
rem       --sin-nube           no registra la instalacion ni late contra Bytgon Cloud
rem       --sin-arranque-automatico      --sin-abrir (no abre el navegador)
rem       --node-portable      usa el Node portable aunque tu equipo ya tenga uno valido
rem       --reparar            vuelve a poner el codigo de la semilla sobre una instalacion que ya existe (tus datos no se tocan)
rem       --probar             mira tu equipo y dice que haria: NO cambia ni descarga nada
rem       --clave X            la clave de las descargas mientras bytgon.com este en pruebas
rem   Tambien valen como variables, igual que en PowerShell:  set BYTGON_HUEVO=fuego   (BYTGON_IDIOMA, BYTGON_PUERTO, BYTGON_DIR,
rem   BYTGON_RED=1, BYTGON_LIGERO=1, BYTGON_SIN_NUBE=1, BYTGON_SIN_ARRANQUE=1, BYTGON_SIN_ABRIR=1, BYTGON_NODE_PORTABLE=1,
rem   BYTGON_REPARAR=1, BYTGON_PROBAR=1, BYTGON_CLAVE).
rem
rem   Desde una copia del codigo (esta carpeta, con server.js al lado): abre instaladores\instalar.cmd y Bytgon se queda donde esta.
rem   Se puede volver a lanzar las veces que haga falta: nunca pisa tus datos ni tu .env. Comprueba la huella (SHA-256) de todo lo
rem   que descarga y no ejecuta guiones de terceros.
rem
rem   Nota para quien lo lea: aqui solo se usa lo que trae Windows (curl.exe, tar.exe, certutil.exe, findstr.exe). Este archivo hace lo
rem   minimo: opciones, Node (el del equipo o el portable) y pasar el testigo. La semilla la baja y la comprueba el trozo de Node que
rem   va al final (las lineas marcadas, detras de la ultima orden) y el resto lo hace el propio Bytgon (instaladores\local.mjs, el
rem   mismo programa en todos los sistemas). Solo ASCII y saltos de linea CRLF: con saltos LF las etiquetas fallan.
rem =============================================================================================================================
setlocal EnableExtensions DisableDelayedExpansion
rem este archivo y su carpeta, guardados ANTES de leer las opciones: shift tambien desplaza el parametro 0 y despues ya no serian este archivo
set "YO=%~f0"
set "YO_DIR=%~dp0"

rem --- lo que rellena bytgon.com al servir este archivo (en la copia del repositorio se quedan tal cual y se pregunta a /api/estado)
set "I_ORIGEN=__BYTGON_ORIGEN__"
set "I_VERSION=__BYTGON_SEMILLA_VERSION__"
set "I_SHA256=__BYTGON_SEMILLA_SHA256__"
set "I_BYTES=__BYTGON_SEMILLA_BYTES__"
set "I_CLAVE=__BYTGON_CLAVE__"
set "I_HUEVO=__BYTGON_HUEVO__"
set "I_LANG=__BYTGON_LANG__"
if "%I_ORIGEN:~0,9%"=="__BYTGON_" set "I_ORIGEN="
if "%I_VERSION:~0,9%"=="__BYTGON_" set "I_VERSION="
if "%I_SHA256:~0,9%"=="__BYTGON_" set "I_SHA256="
if "%I_BYTES:~0,9%"=="__BYTGON_" set "I_BYTES="
if "%I_CLAVE:~0,9%"=="__BYTGON_" set "I_CLAVE="
if "%I_HUEVO:~0,9%"=="__BYTGON_" set "I_HUEVO="
if "%I_LANG:~0,9%"=="__BYTGON_" set "I_LANG="
rem numero interno de este instalador (queda en la ficha de la instalacion). NO es la version de Bytgon
set "VERSION_INSTALADOR=261"
set "NODE_RAMA=22"
set "RC=1"
set "W="
set "COLA=1"

rem --- opciones: primero las variables, despues lo que venga detras del nombre del archivo
set "HUEVO=%BYTGON_HUEVO%"
set "PUERTO=%BYTGON_PUERTO%"
set "DIR_ARG=%BYTGON_DIR%"
set "CLAVE=%BYTGON_CLAVE%"
set "ARG_IDIOMA=%BYTGON_IDIOMA%"
set "RED="
set "LIGERO="
set "SIN_NUBE="
set "SIN_ARRANQUE="
set "SIN_ABRIR="
set "NODE_PORTABLE="
set "REPARAR="
set "PROBAR="
set "AYUDA="
if "%BYTGON_RED%"=="1" set "RED=1"
if "%BYTGON_LIGERO%"=="1" set "LIGERO=1"
if "%BYTGON_SIN_NUBE%"=="1" set "SIN_NUBE=1"
if "%BYTGON_SIN_ARRANQUE%"=="1" set "SIN_ARRANQUE=1"
if "%BYTGON_SIN_ABRIR%"=="1" set "SIN_ABRIR=1"
if "%BYTGON_NODE_PORTABLE%"=="1" set "NODE_PORTABLE=1"
if "%BYTGON_REPARAR%"=="1" set "REPARAR=1"
if "%BYTGON_PROBAR%"=="1" set "PROBAR=1"
set "RARAS="
:args
if "%~1"=="" goto args_fin
if /i "%~1"=="--probar" set "PROBAR=1" & shift & goto args
if /i "%~1"=="--comprobar" set "PROBAR=1" & shift & goto args
if /i "%~1"=="--huevo" set "HUEVO=%~2" & shift & shift & goto args
if /i "%~1"=="--idioma" set "ARG_IDIOMA=%~2" & shift & shift & goto args
if /i "%~1"=="--lang" set "ARG_IDIOMA=%~2" & shift & shift & goto args
if /i "%~1"=="--puerto" set "PUERTO=%~2" & shift & shift & goto args
if /i "%~1"=="--port" set "PUERTO=%~2" & shift & shift & goto args
if /i "%~1"=="--dir" set "DIR_ARG=%~2" & shift & shift & goto args
if /i "%~1"=="--clave" set "CLAVE=%~2" & shift & shift & goto args
if /i "%~1"=="--red" set "RED=1" & shift & goto args
if /i "%~1"=="--ligero" set "LIGERO=1" & shift & goto args
if /i "%~1"=="--sin-nube" set "SIN_NUBE=1" & shift & goto args
if /i "%~1"=="--sin-arranque-automatico" set "SIN_ARRANQUE=1" & shift & goto args
if /i "%~1"=="--sin-autoarranque" set "SIN_ARRANQUE=1" & shift & goto args
if /i "%~1"=="--sin-arranque" set "SIN_ARRANQUE=1" & shift & goto args
if /i "%~1"=="--sin-abrir" set "SIN_ABRIR=1" & shift & goto args
if /i "%~1"=="--node-portable" set "NODE_PORTABLE=1" & shift & goto args
if /i "%~1"=="--reparar" set "REPARAR=1" & shift & goto args
if /i "%~1"=="--help" set "AYUDA=1" & shift & goto args
if /i "%~1"=="-h" set "AYUDA=1" & shift & goto args
if /i "%~1"=="ayuda" set "AYUDA=1" & shift & goto args
set "RARAS=1"
shift
goto args
:args_fin

rem --- idioma: --idioma o BYTGON_IDIOMA; si no, el que venia en la direccion (?lang=); si no, el de Windows (espanol o, si no, ingles)
set "IDIOMA="
call :idioma_de "%ARG_IDIOMA%"
if not defined IDIOMA call :idioma_de "%I_LANG%"
if not defined IDIOMA call :idioma_del_sistema
if not defined IDIOMA set "IDIOMA=en"

if not defined AYUDA goto sin_ayuda
if "%IDIOMA%"=="es" echo Instalador de Bytgon para el simbolo del sistema. Opciones: --probar (solo mirar) --huevo agua/fuego/tierra/viento --idioma es/en --puerto N --dir CARPETA --red --ligero --sin-nube --sin-abrir --sin-arranque-automatico --node-portable --reparar --clave X. Guia completa: instaladores\LEEME.md
if "%IDIOMA%"=="en" echo Bytgon installer for the Command Prompt. Options: --probar (look only, changes nothing) --huevo agua/fuego/tierra/viento (egg) --idioma es/en (language) --puerto N (port) --dir FOLDER --red (reachable from your network) --ligero (without the video dependencies) --sin-nube --sin-abrir --sin-arranque-automatico --node-portable --reparar --clave X. Full guide: instaladores\README.md
set "RC=0"
goto fin
:sin_ayuda
if not defined RARAS goto sin_raras
if "%IDIOMA%"=="es" echo    ! hay opciones que no conozco: las ignoro (lista: --help)
if "%IDIOMA%"=="en" echo    ! there are options I do not know: ignored (list: --help)
:sin_raras

rem --- el equipo
set "ARQ=%PROCESSOR_ARCHITEW6432%"
if not defined ARQ set "ARQ=%PROCESSOR_ARCHITECTURE%"
set "NODE_ARQ="
if /i "%ARQ%"=="AMD64" set "NODE_ARQ=x64"
if /i "%ARQ%"=="ARM64" set "NODE_ARQ=arm64"
if not defined NODE_ARQ goto e_arq

set "ORIGEN=%BYTGON_ORIGEN%"
if not defined ORIGEN set "ORIGEN=%I_ORIGEN%"
if not defined ORIGEN set "ORIGEN=https://bytgon.com"
if "%ORIGEN:~-1%"=="/" set "ORIGEN=%ORIGEN:~0,-1%"
set "NODE_DIST=%BYTGON_NODE_DIST%"
if not defined NODE_DIST set "NODE_DIST=https://nodejs.org/dist"
if "%NODE_DIST:~-1%"=="/" set "NODE_DIST=%NODE_DIST:~0,-1%"
if not defined CLAVE set "CLAVE=%I_CLAVE%"
if not defined CLAVE goto clave_ok
for /f "delims=ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._~-" %%Z in ("%CLAVE%") do goto e_clave
:clave_ok

if not defined HUEVO set "HUEVO=%I_HUEVO%"
if not defined HUEVO set "HUEVO=agua"
set "HV="
if /i "%HUEVO%"=="agua" set "HV=agua"
if /i "%HUEVO%"=="fuego" set "HV=fuego"
if /i "%HUEVO%"=="tierra" set "HV=tierra"
if /i "%HUEVO%"=="viento" set "HV=viento"
if defined HV goto huevo_ok
if "%IDIOMA%"=="es" echo    ! No conozco ese huevo: uso el de agua (hay cuatro: agua, fuego, tierra, viento).
if "%IDIOMA%"=="en" echo    ! Unknown egg: using the water one (there are four: agua, fuego, tierra, viento).
set "HV=agua"
:huevo_ok
set "HUEVO=%HV%"
if not defined PUERTO set "PUERTO=4000"
for /f "delims=0123456789" %%Z in ("%PUERTO%") do goto e_puerto

rem --- la carpeta (siempre absoluta y sin barra al final)
set "BH=%DIR_ARG%"
if not defined BH if defined LOCALAPPDATA set "BH=%LOCALAPPDATA%\Bytgon"
if not defined BH set "BH=%USERPROFILE%\AppData\Local\Bytgon"
for %%D in ("%BH%") do set "BH=%%~fD"
if "%BH:~-1%"=="\" set "BH=%BH:~0,-1%"
if "%BH:~1%"==":" set "BH=%BH%\Bytgon"
set "APP=%BH%\app"
set "PUSO=instalador"
rem desde una copia del codigo (instaladores\instalar.cmd con server.js al lado): Bytgon se queda donde esta
if not exist "%YO_DIR%..\server.js" goto sin_copia
if not exist "%YO_DIR%..\package.json" goto sin_copia
for %%D in ("%YO_DIR%..") do set "APP=%%~fD"
set "PUSO=copia"
:sin_copia
set "HAY="
if exist "%APP%\server.js" set "HAY=1"

set "VERTXT="
if defined I_VERSION set "VERTXT= %I_VERSION%"
echo(
if "%IDIOMA%"=="es" echo ^>^> Bytgon%VERTXT% - instalador para Windows %ARQ% - simbolo del sistema (cmd)
if "%IDIOMA%"=="en" echo ^>^> Bytgon%VERTXT% - installer for Windows %ARQ% - Command Prompt (cmd)

rem --- el Node del equipo: vale si es el 22 o posterior y trae npm
set "NODE_SIS="
if defined NODE_PORTABLE goto node_sis_fin
for %%X in (node.exe) do set "NODE_SIS=%%~$PATH:X"
if not defined NODE_SIS goto node_sis_fin
"%NODE_SIS%" -e "process.exit(Number(process.versions.node.split('.')[0])<%NODE_RAMA%?1:0)" >nul 2>&1
if errorlevel 1 set "NODE_SIS="
if not defined NODE_SIS goto node_sis_fin
set "NPM_SIS="
for %%X in (npm.cmd) do set "NPM_SIS=%%~$PATH:X"
if not defined NPM_SIS set "NODE_SIS="
:node_sis_fin

rem ------------------------------------------------------------------ --probar: mirar y contar, sin tocar nada
if not defined PROBAR goto instalar
echo MODO=local
echo IDIOMA=%IDIOMA%
call :di "CARPETA=" BH
call :di "APP=" APP
if defined HAY echo YA_HAY_BYTGON=si
if not defined HAY echo YA_HAY_BYTGON=no
echo SISTEMA=Windows %ARQ%
if defined NODE_SIS call :di "NODE_DEL_SISTEMA=" NODE_SIS
if not defined NODE_SIS echo NODE_DEL_SISTEMA=no hay uno valido (hace falta %NODE_RAMA% o posterior, con npm)
call :libre "%BH:~0,3%"
echo LIBRE_MB=%LIBRE_MB%
echo HUEVO=%HUEVO%
echo PUERTO_PEDIDO=%PUERTO%
if defined RED echo ESCUCHA=tu red
if not defined RED echo ESCUCHA=solo este equipo (127.0.0.1)
set "PLAN="
if defined NODE_SIS goto plan_sin_node
if exist "%BH%\node\node.exe" goto plan_sin_node
set "PLAN=bajar Node %NODE_RAMA% portable de nodejs.org y comprobar su huella; "
:plan_sin_node
if not defined HAY set "PLAN=%PLAN%bajar la semilla de %ORIGEN% y comprobar su huella; descomprimirla; "
if not defined LIGERO set "PLAN=%PLAN%npm install (ffmpeg y ffprobe); "
set "PLAN=%PLAN%.env con PORT, SETUP_TOKEN, BYTGON_HUEVO y BYTGON_HOST; el mando bytgon.cmd; accesos directos; arrancar; abrir el navegador"
echo PLAN=%PLAN%
echo NO_SE_HA_CAMBIADO_NADA=si
set "RC=0"
goto fin

rem ------------------------------------------------------------------ 1 - tu equipo
:instalar
echo(
if "%IDIOMA%"=="es" echo ^>^> 1 - Tu equipo
if "%IDIOMA%"=="en" echo ^>^> 1 - Your machine
set "FINDSTR=%SystemRoot%\System32\findstr.exe"
if not exist "%FINDSTR%" set "FINDSTR="
if not defined FINDSTR for %%X in (findstr.exe) do set "FINDSTR=%%~$PATH:X"
if not defined FINDSTR goto e_findstr
if not exist "%BH%\" mkdir "%BH%" >nul 2>&1
if not exist "%BH%\" goto e_carpeta
set "W=%BH%\.instalando"
if exist "%W%\" rmdir /s /q "%W%" >nul 2>&1
mkdir "%W%" >nul 2>&1
if not exist "%W%\" goto e_carpeta
call :libre "%BH%\"
if not defined LIBRE_MB goto libre_fin
if defined HAY goto libre_fin
if %LIBRE_MB% LSS 400 goto e_disco
if defined LIGERO goto libre_fin
if %LIBRE_MB% GEQ 1000 goto libre_fin
if "%IDIOMA%"=="es" echo    ! Queda poco sitio libre (%LIBRE_MB% MB): instalo sin las dependencias de video. Podras ponerlas despues.
if "%IDIOMA%"=="en" echo    ! Little free space (%LIBRE_MB% MB): installing without the video dependencies. You can add them later.
set "LIGERO=1"
:libre_fin
if "%IDIOMA%"=="es" call :di "   + Windows %ARQ% - carpeta " BH
if "%IDIOMA%"=="en" call :di "   + Windows %ARQ% - folder " BH

rem ------------------------------------------------------------------ 2 - Node.js
echo(
echo ^>^> 2 - Node.js
set "NODE="
if not exist "%BH%\node\node.exe" goto node_del_equipo
"%BH%\node\node.exe" -e "process.exit(Number(process.versions.node.split('.')[0])<%NODE_RAMA%?1:0)" >nul 2>&1
if errorlevel 1 goto node_del_equipo
set "NODE=%BH%\node\node.exe"
if "%IDIOMA%"=="es" echo    + ya tenias el Node portable de Bytgon
if "%IDIOMA%"=="en" echo    + you already had the portable Node of Bytgon
goto node_listo
:node_del_equipo
if not defined NODE_SIS goto node_bajar
set "NODE=%NODE_SIS%"
if "%IDIOMA%"=="es" call :di "   + uso el Node de tu equipo: " NODE
if "%IDIOMA%"=="en" call :di "   + using the Node of your machine: " NODE
goto node_listo

:node_bajar
rem el oficial de nodejs.org, con curl, certutil y tar de Windows. Todo con nombres cortos dentro de la carpeta de trabajo: asi da
rem igual que la ruta de tu usuario lleve espacios o acentos
set "CURL=%SystemRoot%\System32\curl.exe"
if not exist "%CURL%" set "CURL="
if not defined CURL for %%X in (curl.exe) do set "CURL=%%~$PATH:X"
set "TAR=%SystemRoot%\System32\tar.exe"
if not exist "%TAR%" set "TAR="
if not defined TAR for %%X in (tar.exe) do set "TAR=%%~$PATH:X"
set "CERTUTIL=%SystemRoot%\System32\certutil.exe"
if not exist "%CERTUTIL%" set "CERTUTIL="
if not defined CERTUTIL for %%X in (certutil.exe) do set "CERTUTIL=%%~$PATH:X"
if not defined CURL goto e_herramientas
if not defined TAR goto e_herramientas
if not defined CERTUTIL goto e_herramientas
pushd "%W%"
if errorlevel 1 goto e_carpeta
"%CURL%" -fsSL --retry 3 --retry-delay 2 --connect-timeout 20 -o SHASUMS256.txt "%NODE_DIST%/latest-v%NODE_RAMA%.x/SHASUMS256.txt"
if errorlevel 1 goto e_nodejs
set "NSHA="
set "NFILE="
for /f "usebackq tokens=1,2" %%A in (`findstr /r /c:"node-v%NODE_RAMA%\.[0-9][0-9]*\.[0-9][0-9]*-win-%NODE_ARQ%\.zip" SHASUMS256.txt`) do if not defined NSHA set "NSHA=%%A" & set "NFILE=%%B"
if not defined NFILE goto e_nodelista
if "%IDIOMA%"=="es" echo    - descargando %NFILE% de nodejs.org...
if "%IDIOMA%"=="en" echo    - downloading %NFILE% from nodejs.org...
"%CURL%" -fL -sS --retry 3 --retry-delay 2 --connect-timeout 20 -o node.zip "%NODE_DIST%/latest-v%NODE_RAMA%.x/%NFILE%"
if errorlevel 1 goto e_nodebaja
set "HASH="
for /f "skip=1 delims=" %%H in ('"%CERTUTIL%" -hashfile node.zip SHA256') do if not defined HASH set "HASH=%%H"
if not defined HASH goto e_nodehuella
set "HASH=%HASH: =%"
if /i not "%HASH%"=="%NSHA%" goto e_nodehuella
"%TAR%" -xf node.zip
if errorlevel 1 goto e_nodezip
set "NTOP=%NFILE:~0,-4%"
if not exist "%NTOP%\node.exe" goto e_nodezip
if exist "%BH%\node.viejo\" rmdir /s /q "%BH%\node.viejo" >nul 2>&1
if exist "%BH%\node\" move "%BH%\node" "%BH%\node.viejo" >nul 2>&1
if exist "%BH%\node\" goto e_nodeuso
move "%NTOP%" "%BH%\node" >nul 2>&1
if not exist "%BH%\node\node.exe" goto e_nodezip
if exist "%BH%\node.viejo\" rmdir /s /q "%BH%\node.viejo" >nul 2>&1
popd
set "NODE=%BH%\node\node.exe"
"%NODE%" -e "process.exit(0)" >nul 2>&1
if errorlevel 1 goto e_nodearranca
if "%IDIOMA%"=="es" call :di "   + Node portable (el oficial de nodejs.org, huella comprobada) en " BH
if "%IDIOMA%"=="en" call :di "   + portable Node (the official one from nodejs.org, hash verified) in " BH
:node_listo

rem ------------------------------------------------------------------ 3 - Bytgon: lo hace Node (el trozo del final de este archivo)
copy /y "%YO%" "%W%\instalar.cmd" >nul 2>&1
if not exist "%W%\instalar.cmd" goto e_carpeta
pushd "%W%"
if errorlevel 1 goto e_carpeta
rem se buscan las lineas que llevan la marca (escrita aqui en dos trozos, para que esta linea no se saque a si misma). Solo
rem letras, y sin mas opciones de findstr que /c: lo mismo da que la tome por texto o por expresion
set "MARCA=BYTGON"
"%FINDSTR%" /c:"%MARCA%JS" instalar.cmd > paso2.js
popd
set "TAM=0"
for %%S in ("%W%\paso2.js") do set "TAM=%%~zS"
if not defined TAM set "TAM=0"
if %TAM% LSS 500 goto e_paso2
set "BYT_HOME=%BH%"
set "BYT_APP=%APP%"
set "BYT_PUESTO_POR=%PUSO%"
set "BYT_PUERTO=%PUERTO%"
set "BYT_HUEVO=%HUEVO%"
set "BYT_IDIOMA=%IDIOMA%"
set "BYT_ORIGEN=%ORIGEN%"
set "BYT_CLAVE=%CLAVE%"
set "BYT_SEM_SHA=%I_SHA256%"
set "BYT_SEM_VERSION=%I_VERSION%"
set "BYT_SEM_BYTES=%I_BYTES%"
set "BYT_INSTALADOR=%VERSION_INSTALADOR%"
set "BYT_CONSOLA=cmd"
set "BYT_RED=%RED%"
set "BYT_LIGERO=%LIGERO%"
set "BYT_SIN_NUBE=%SIN_NUBE%"
set "BYT_SIN_ARRANQUE=%SIN_ARRANQUE%"
set "BYT_SIN_ABRIR=%SIN_ABRIR%"
set "BYT_REPARAR=%REPARAR%"
"%NODE%" "%W%\paso2.js"
set "RC=%ERRORLEVEL%"
goto fin

rem ------------------------------------------------------------------ errores (cada uno dice que pasa y que hacer)
:e_arq
set "COLA="
if "%IDIOMA%"=="es" echo X Bytgon necesita un Windows de 64 bits.
if "%IDIOMA%"=="en" echo X Bytgon needs a 64-bit Windows.
goto fin
:e_clave
set "COLA="
if "%IDIOMA%"=="es" echo X La clave lleva caracteres que no esperaba.
if "%IDIOMA%"=="en" echo X The key contains unexpected characters.
goto fin
:e_puerto
set "COLA="
if "%IDIOMA%"=="es" echo X Puerto no valido. Tiene que ser un numero, por ejemplo: --puerto 4100
if "%IDIOMA%"=="en" echo X Invalid port. It has to be a number, for example: --puerto 4100
goto fin
:e_findstr
if "%IDIOMA%"=="es" echo X No encuentro findstr.exe, que viene con Windows. Usa el instalador de PowerShell de bytgon.com.
if "%IDIOMA%"=="en" echo X findstr.exe, which comes with Windows, was not found. Use the PowerShell installer from bytgon.com.
goto fin
:e_carpeta
if "%IDIOMA%"=="es" call :di "X No puedo crear o usar la carpeta (elige otra con --dir): " BH
if "%IDIOMA%"=="en" call :di "X Cannot create or use the folder (choose another one with --dir): " BH
goto fin
:e_disco
if "%IDIOMA%"=="es" echo X Quedan solo %LIBRE_MB% MB libres y Bytgon necesita al menos 400 MB (unos 900 MB con las dependencias de video). Libera espacio y vuelve a lanzarme.
if "%IDIOMA%"=="en" echo X Only %LIBRE_MB% MB free and Bytgon needs at least 400 MB (about 900 MB with the video dependencies). Free some space and run me again.
goto fin
:e_herramientas
if "%IDIOMA%"=="es" echo X Para bajar Node hacen falta curl.exe, tar.exe y certutil.exe, que vienen con Windows 10 (1803 o posterior) y 11. En este equipo falta alguno: instala Node.js 22 desde nodejs.org y vuelve a lanzarme, o usa el instalador de PowerShell de bytgon.com.
if "%IDIOMA%"=="en" echo X Downloading Node needs curl.exe, tar.exe and certutil.exe, which come with Windows 10 (1803 or later) and 11. One of them is missing here: install Node.js 22 from nodejs.org and run me again, or use the PowerShell installer from bytgon.com.
goto fin
:e_nodejs
popd
if "%IDIOMA%"=="es" echo X No llego a nodejs.org para descargar Node. Comprueba tu conexion y vuelve a lanzarme.
if "%IDIOMA%"=="en" echo X Cannot reach nodejs.org to download Node. Check your connection and run me again.
goto fin
:e_nodelista
popd
if "%IDIOMA%"=="es" echo X nodejs.org no publica Node %NODE_RAMA% para win-%NODE_ARQ%, o no entiendo su lista de huellas: no instalo Node.
if "%IDIOMA%"=="en" echo X nodejs.org does not publish Node %NODE_RAMA% for win-%NODE_ARQ%, or I cannot read its hash list: not installing Node.
goto fin
:e_nodebaja
popd
if "%IDIOMA%"=="es" echo X La descarga de Node se corto. Vuelve a lanzarme: se puede repetir.
if "%IDIOMA%"=="en" echo X The Node download was cut off. Run me again: it can be repeated.
goto fin
:e_nodehuella
popd
if "%IDIOMA%"=="es" echo X El Node descargado no coincide con la huella que publica nodejs.org. No lo instalo.
if "%IDIOMA%"=="en" echo X The downloaded Node does not match the hash published by nodejs.org. Not installing it.
goto fin
:e_nodezip
popd
if "%IDIOMA%"=="es" call :di "X No he podido descomprimir Node en " BH
if "%IDIOMA%"=="en" call :di "X Could not unpack Node in " BH
goto fin
:e_nodeuso
popd
if "%IDIOMA%"=="es" echo X El Node portable de Bytgon esta en uso y no puedo cambiarlo. Para Bytgon (bytgon.cmd parar) y vuelve a lanzarme.
if "%IDIOMA%"=="en" echo X Bytgon's portable Node is in use and cannot be replaced. Stop Bytgon (bytgon.cmd stop) and run me again.
goto fin
:e_nodearranca
if "%IDIOMA%"=="es" echo X El Node descargado no arranca en este equipo.
if "%IDIOMA%"=="en" echo X The downloaded Node does not start on this machine.
goto fin
:e_paso2
if "%IDIOMA%"=="es" echo X Este archivo ha llegado incompleto. Vuelve a descargarlo de bytgon.com.
if "%IDIOMA%"=="en" echo X This file arrived incomplete. Download it again from bytgon.com.
goto fin

rem ------------------------------------------------------------------ final: recoger y salir con el resultado
:fin
if not defined W goto fin_pausa
if exist "%W%\" rmdir /s /q "%W%" >nul 2>&1
:fin_pausa
if "%RC%"=="0" goto fin_salir
if defined PROBAR goto fin_salir
if not defined COLA goto fin_salir
echo(
if "%IDIOMA%"=="es" echo    Se puede volver a lanzar la misma orden. Si se repite, cuentanoslo en el chat de soporte de bytgon.com con este mensaje.
if "%IDIOMA%"=="en" echo    The same command can be run again. If it happens again, tell us in the support chat at bytgon.com with this message.
:fin_salir
if "%BYTGON_SIN_PAUSA%"=="1" goto fin_ya
call :doble_clic
if not defined DOBLE goto fin_ya
echo(
pause
:fin_ya
exit /b %RC%

rem ------------------------------------------------------------------ subrutinas
:idioma_de
set "V=%~1"
if not defined V exit /b 0
if /i "%V%"=="es" set "IDIOMA=es"
if /i "%V:~0,3%"=="es-" set "IDIOMA=es"
if /i "%V:~0,3%"=="es_" set "IDIOMA=es"
if /i "%V:~0,3%"=="esp" set "IDIOMA=es"
if /i "%V:~0,3%"=="spa" set "IDIOMA=es"
if /i "%V:~0,3%"=="cas" set "IDIOMA=es"
if /i "%V%"=="en" set "IDIOMA=en"
if /i "%V:~0,3%"=="en-" set "IDIOMA=en"
if /i "%V:~0,3%"=="en_" set "IDIOMA=en"
if /i "%V:~0,3%"=="eng" set "IDIOMA=en"
if /i "%V:~0,3%"=="ing" set "IDIOMA=en"
exit /b 0

:idioma_del_sistema
set "LOC="
for /f "tokens=3" %%L in ('reg query "HKCU\Control Panel\International" /v LocaleName 2^>nul') do set "LOC=%%L"
if not defined LOC exit /b 0
if /i "%LOC:~0,2%"=="es" set "IDIOMA=es"
exit /b 0

rem megas libres en la unidad de esa carpeta: la ultima linea de dir trae los bytes libres; sin sus seis ultimos digitos son megas
:libre
set "LIBRE_MB="
set "LIBRE_B="
for /f "tokens=3" %%F in ('dir /-c "%~1" 2^>nul') do set "LIBRE_B=%%F"
if not defined LIBRE_B exit /b 0
for /f "delims=0123456789" %%Z in ("%LIBRE_B%") do set "LIBRE_B="
if not defined LIBRE_B exit /b 0
set "LIBRE_MB=%LIBRE_B:~0,-6%"
if not defined LIBRE_MB set "LIBRE_MB=0"
exit /b 0

rem escribe un texto fijo seguido del valor de una variable, tal cual (una ruta puede llevar signos que romperian un echo normal)
:di
setlocal EnableDelayedExpansion
echo(%~1!%~2!
endlocal
exit /b 0

rem si esta ventana la abrio un doble clic (o cmd /c), al terminar se cerraria sin dejar leer nada: se espera una tecla
:doble_clic
set "DOBLE="
setlocal EnableDelayedExpansion
set "L=!CMDCMDLINE!"
if not "!L: /c =!"=="!L!" (endlocal & set "DOBLE=1" & exit /b 0)
endlocal
exit /b 0

rem =============================================================================================================================
rem  A partir de aqui no hay ordenes de cmd: es el trozo de Node (JavaScript). Este archivo se copia a si mismo, saca las lineas
rem  que empiezan por la marca y las ejecuta con Node:  la semilla (preguntar, descargar, comprobar la huella, descomprimir sin
rem  dejar salir ninguna ruta de su carpeta) y el paso a instaladores\local.mjs.
rem =============================================================================================================================
/*BYTGONJS*/ 'use strict';
/*BYTGONJS*/ const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
/*BYTGONJS*/ const { spawnSync } = require('child_process');
/*BYTGONJS*/ const E = process.env, en = E.BYT_IDIOMA === 'en';
/*BYTGONJS*/ const T = (es, eng) => (en ? eng : es);
/*BYTGONJS*/ const bien = (t) => console.log('   + ' + t), nota = (t) => console.log('   - ' + t);
/*BYTGONJS*/ const fallo = (t) => { console.log('\nX ' + t); process.exit(1); };
/*BYTGONJS*/ function descomprimir(b, dest) {
/*BYTGONJS*/   let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
/*BYTGONJS*/   if (e < 0) throw new Error('zip');
/*BYTGONJS*/   const n = b.readUInt16LE(e + 10); let p = b.readUInt32LE(e + 16); const root = path.resolve(dest) + path.sep;
/*BYTGONJS*/   for (let i = 0; i < n; i++) {
/*BYTGONJS*/     if (b.readUInt32LE(p) !== 0x02014b50) throw new Error('zip');
/*BYTGONJS*/     const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30);
/*BYTGONJS*/     const cl = b.readUInt16LE(p + 32), attr = b.readUInt32LE(p + 38), off = b.readUInt32LE(p + 42);
/*BYTGONJS*/     const name = b.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + xl + cl;
/*BYTGONJS*/     if (!name || name.endsWith('/')) continue;
/*BYTGONJS*/     const out = path.resolve(dest, name);
/*BYTGONJS*/     const rara = name.startsWith('/') || name.includes('\\') || name.includes(':') || name.split('/').includes('..') || !out.startsWith(root);
/*BYTGONJS*/     if (rara || (method !== 0 && method !== 8)) throw new Error('zip: ' + name);
/*BYTGONJS*/     const lnl = b.readUInt16LE(off + 26), lxl = b.readUInt16LE(off + 28);
/*BYTGONJS*/     const data = b.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
/*BYTGONJS*/     fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, method === 8 ? zlib.inflateRawSync(data) : data);
/*BYTGONJS*/     if (((attr >>> 16) & 0o100) !== 0) { try { fs.chmodSync(out, 0o755); } catch (x) { /* Windows */ } }
/*BYTGONJS*/   }
/*BYTGONJS*/ }
/*BYTGONJS*/ (async () => {
/*BYTGONJS*/   const BH = E.BYT_HOME, APP = E.BYT_APP, CLAVE = E.BYT_CLAVE || '';
/*BYTGONJS*/   if (!BH || !APP) fallo('BYT_HOME / BYT_APP');
/*BYTGONJS*/   const ORIGEN = (E.BYT_ORIGEN || 'https://bytgon.com').replace(/\/+$/, '');
/*BYTGONJS*/   const hay = fs.existsSync(path.join(APP, 'server.js')), reparar = E.BYT_REPARAR === '1', copia = E.BYT_PUESTO_POR === 'copia';
/*BYTGONJS*/   console.log('\n>> 3 - Bytgon');
/*BYTGONJS*/   if (copia) {
/*BYTGONJS*/     bien(T('uso la copia del codigo que hay en ' + APP + ' (no descargo nada y no toco tus datos)', 'using the copy of the code in ' + APP + ' (nothing downloaded and your data untouched)'));
/*BYTGONJS*/   } else if (hay && !reparar) {
/*BYTGONJS*/     bien(T('ya hay un Bytgon en ' + APP + ': no descargo nada y no toco tus datos (para volver a poner su codigo: --reparar)', 'there is already a Bytgon in ' + APP + ': nothing downloaded and your data untouched (to put its code back: --reparar)'));
/*BYTGONJS*/   } else {
/*BYTGONJS*/     let sha = E.BYT_SEM_SHA || '', ver = E.BYT_SEM_VERSION || '', bytes = E.BYT_SEM_BYTES || '';
/*BYTGONJS*/     const cab = CLAVE ? { 'x-bytgon-clave': CLAVE } : {};
/*BYTGONJS*/     const pedir = async (u) => { try { return await fetch(u, { headers: cab }); } catch (x) { return null; } };
/*BYTGONJS*/     const conClave = T('Las descargas de Bytgon estan cerradas con una clave mientras se terminan las pruebas. Si la tienes, anade a la orden:  --clave TU-CLAVE', 'Bytgon downloads are locked with a key while testing is being finished. If you have it, add to the command:  --clave YOUR-KEY');
/*BYTGONJS*/     const sinRed = T('No he podido descargar Bytgon de ' + ORIGEN + '. Comprueba tu conexion y vuelve a lanzarme.', 'Could not download Bytgon from ' + ORIGEN + '. Check your connection and run me again.');
/*BYTGONJS*/     if (!sha) {
/*BYTGONJS*/       const r = await pedir(ORIGEN + '/api/estado'); if (r && (r.status === 401 || r.status === 403)) fallo(conClave);
/*BYTGONJS*/       let j = null; try { j = r && r.ok ? await r.json() : null; } catch (x) { j = null; }
/*BYTGONJS*/       if (!j || !j.semilla || !j.semilla.sha256) fallo(T('No he podido preguntar a ' + ORIGEN + ' por la semilla. Comprueba tu conexion y vuelve a lanzarme.', 'Could not ask ' + ORIGEN + ' about the package. Check your connection and run me again.'));
/*BYTGONJS*/       sha = String(j.semilla.sha256); ver = String(j.semilla.version || ''); bytes = String(j.semilla.bytes || '');
/*BYTGONJS*/     }
/*BYTGONJS*/     const mb = /^\d+$/.test(bytes) ? ' (' + Math.floor(Number(bytes) / 1048576) + ' MB)' : '';
/*BYTGONJS*/     nota(T('descargando Bytgon ' + ver + mb + ' de ' + ORIGEN + '...', 'downloading Bytgon ' + ver + mb + ' from ' + ORIGEN + '...'));
/*BYTGONJS*/     const r = await pedir(ORIGEN + '/api/semilla'); if (!r) fallo(sinRed);
/*BYTGONJS*/     if (r.status === 401 || r.status === 403) fallo(conClave);
/*BYTGONJS*/     if (!r.ok) fallo(sinRed);
/*BYTGONJS*/     let zip = null; try { zip = Buffer.from(await r.arrayBuffer()); } catch (x) { fallo(sinRed); }
/*BYTGONJS*/     if (crypto.createHash('sha256').update(zip).digest('hex') !== sha.toLowerCase()) fallo(T('La descarga no coincide con su huella. No instalo nada: vuelve a intentarlo.', 'The download does not match its hash. Nothing installed: try again.'));
/*BYTGONJS*/     bien(T('descarga comprobada (SHA-256)', 'download verified (SHA-256)'));
/*BYTGONJS*/     const nuevo = path.join(BH, 'app.nuevo'); fs.rmSync(nuevo, { recursive: true, force: true }); fs.mkdirSync(nuevo, { recursive: true });
/*BYTGONJS*/     try { descomprimir(zip, nuevo); } catch (x) { fs.rmSync(nuevo, { recursive: true, force: true }); fallo(T('No he podido descomprimir Bytgon.', 'Could not unpack Bytgon.')); }
/*BYTGONJS*/     if (!fs.existsSync(path.join(nuevo, 'server.js'))) { fs.rmSync(nuevo, { recursive: true, force: true }); fallo(T('La semilla descargada no trae lo que esperaba (falta server.js). No instalo nada.', 'The downloaded package does not contain what was expected (server.js is missing). Nothing installed.')); }
/*BYTGONJS*/     if (hay) {
/*BYTGONJS*/       fs.cpSync(nuevo, APP, { recursive: true, force: true }); fs.rmSync(nuevo, { recursive: true, force: true });
/*BYTGONJS*/       bien(T('codigo de la semilla ' + ver + ' repuesto en ' + APP + ' (tus datos, intactos)', 'code of package ' + ver + ' put back in ' + APP + ' (your data, untouched)'));
/*BYTGONJS*/     } else {
/*BYTGONJS*/       if (fs.existsSync(APP)) {
/*BYTGONJS*/         if (fs.readdirSync(APP).length) { fs.rmSync(nuevo, { recursive: true, force: true }); fallo(T('La carpeta ' + APP + ' ya existe y no es un Bytgon. Muevela o elige otra con --dir.', 'The folder ' + APP + ' already exists and is not a Bytgon. Move it or choose another one with --dir.')); }
/*BYTGONJS*/         fs.rmdirSync(APP);
/*BYTGONJS*/       }
/*BYTGONJS*/       fs.renameSync(nuevo, APP); bien(T('Bytgon ' + ver + ' en ' + APP, 'Bytgon ' + ver + ' in ' + APP));
/*BYTGONJS*/     }
/*BYTGONJS*/   }
/*BYTGONJS*/   const local = path.join(APP, 'instaladores', 'local.mjs');
/*BYTGONJS*/   if (!fs.existsSync(local)) fallo(T('Esta copia de Bytgon es anterior a los instaladores publicos. Vuelve a lanzarme con --reparar: repone el codigo y no toca tus datos.', 'This copy of Bytgon predates the public installers. Run me again with --reparar: it puts the code back and does not touch your data.'));
/*BYTGONJS*/   const a = [local, 'instalar', '--home', BH, '--app', APP, '--puerto', E.BYT_PUERTO || '4000', '--huevo', E.BYT_HUEVO || 'agua'];
/*BYTGONJS*/   a.push('--puesto-por', copia ? 'copia' : 'instalador', '--instalador', E.BYT_INSTALADOR || '261', '--paso', '3', '--idioma', en ? 'en' : 'es', '--consola', E.BYT_CONSOLA || 'cmd');
/*BYTGONJS*/   for (const [k, f] of [['BYT_RED', '--red'], ['BYT_LIGERO', '--ligero'], ['BYT_SIN_NUBE', '--sin-nube'], ['BYT_SIN_ARRANQUE', '--sin-arranque'], ['BYT_SIN_ABRIR', '--sin-abrir']]) if (E[k] === '1') a.push(f);
/*BYTGONJS*/   const env = {}; for (const k of Object.keys(E)) if (!/^BYT_/i.test(k)) env[k] = E[k];
/*BYTGONJS*/   try { process.chdir(BH); } catch (x) { /* da igual */ }
/*BYTGONJS*/   const r = spawnSync(process.execPath, a, { stdio: 'inherit', env });
/*BYTGONJS*/   if (r.status !== 0) fallo(T('La instalacion no termino. Arriba esta el motivo; se puede volver a lanzar la misma orden.', 'The installation did not finish. The reason is above; the same command can be run again.'));
/*BYTGONJS*/ })().catch((x) => fallo(T('Algo ha fallado: ', 'Something failed: ') + ((x && x.message) || x)));

# instalar.ps1 - BYTGON EN TU WINDOWS, EN UN PASO
# =============================================================================================================================
#   Windows 10 y 11 (x64 y ARM64) - PowerShell 5.1 o posterior - SIN permisos de administrador.
#   Abre PowerShell (el normal, no "como administrador") y pega:
#
#       irm https://bytgon.com/instalar.ps1 | iex
#
#   (Prefieres el simbolo del sistema, cmd? Hay otro instalador que no usa PowerShell: https://bytgon.com/instalar.cmd )
#
#   Deja todo dentro de %LOCALAPPDATA%\Bytgon y no toca nada mas de tu sistema:
#       app\          Bytgon (el codigo) y TUS datos: conversaciones, memoria, archivos, .env
#       node\         Node.js 22 portable, el oficial de nodejs.org, comprobado con su huella (solo si tu equipo no tiene uno valido)
#       bytgon.cmd    el mando:  iniciar - parar - reiniciar - estado - abrir - enlace - registro - actualizar - red - arranque - desinstalar
#       "Desinstalar Bytgon.cmd"   para quitarlo: se abre con doble clic y pregunta antes de borrar nada (o: bytgon.cmd desinstalar)
#   Arranca Bytgon en segundo plano, lo deja preparado para arrancar al iniciar sesion (se quita con "bytgon.cmd arranque no"),
#   pone un acceso directo en el Escritorio y en el menu Inicio, lo apunta en Configuracion -> Aplicaciones (para desinstalarlo
#   tambien desde ahi) y abre tu navegador en http://127.0.0.1:PUERTO con tu pase de instalacion. De fabrica solo escucha en tu
#   propio equipo: Windows no te preguntara por el cortafuegos. Al terminar dice como abrirlo, pararlo y desinstalarlo.
#
#   OPCIONES - escribelas ANTES de la linea de arriba:
#       $env:BYTGON_HUEVO = 'fuego'        el huevo de tu dragon: agua (por defecto), fuego, tierra o viento
#       $env:BYTGON_IDIOMA = 'en'          el idioma del instalador y de la interfaz: es o en (por defecto, el de tu Windows)
#       $env:BYTGON_PUERTO = '4100'        otro puerto (4000; si esta ocupado se usa el siguiente libre)
#       $env:BYTGON_DIR = 'D:\Bytgon'      otra carpeta
#       $env:BYTGON_RED = '1'              escucha tambien en tu red (para entrar desde el movil)
#       $env:BYTGON_LIGERO = '1'           sin las dos dependencias de video (ffmpeg y ffprobe, unos 150 MB de descarga)
#       $env:BYTGON_SIN_NUBE = '1'         no registra la instalacion ni late contra Bytgon Cloud
#       $env:BYTGON_SIN_ARRANQUE = '1'     sin arranque automatico      $env:BYTGON_SIN_ABRIR = '1'   no abre el navegador
#       $env:BYTGON_NODE_PORTABLE = '1'    usa el Node portable aunque tu equipo ya tenga uno valido
#       $env:BYTGON_REPARAR = '1'          vuelve a poner el codigo de la semilla sobre una instalacion que ya existe (tus datos no se tocan)
#       $env:BYTGON_PROBAR = '1'           mira tu equipo y dice que haria: NO cambia ni descarga nada
#       $env:BYTGON_CLAVE = '...'          la clave de las descargas mientras bytgon.com este en pruebas
#   O guardalo y lanzalo con parametros:   powershell -ExecutionPolicy Bypass -File instalar.ps1 -Huevo fuego -Probar
#
#   Se puede volver a lanzar las veces que haga falta: nunca pisa tus datos ni tu .env.
#   Comprueba la huella (SHA-256) de todo lo que descarga y no ejecuta guiones de terceros.
#
#   Nota para quien lo lea: este guion usa SOLO cmdlets y operadores de PowerShell (ni tipos de .NET, ni Add-Type, ni objetos COM),
#   para que funcione igual en equipos con App Control / "Constrained Language". La segunda mitad de la instalacion la hace el
#   propio Bytgon con Node (instaladores\local.mjs, el mismo programa en todos los sistemas).
# =============================================================================================================================

& {
param(
  [string]$Huevo = $env:BYTGON_HUEVO,
  [string]$Puerto = $env:BYTGON_PUERTO,
  [string]$Dir = $env:BYTGON_DIR,
  [string]$Clave = $env:BYTGON_CLAVE,
  [string]$Idioma = $env:BYTGON_IDIOMA,
  [switch]$Red,
  [switch]$Ligero,
  [switch]$SinNube,
  [switch]$SinArranque,
  [switch]$SinAbrir,
  [switch]$NodePortable,
  [switch]$Reparar,
  [switch]$Probar
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'        # sin la barra de progreso, las descargas van mucho mas rapido en PowerShell 5.1
$global:BYTGON_INSTALAR_OK = $false             # lo unico que queda en tu sesion: si el instalador termino bien (este guion no usa "exit")

# Lo que rellena bytgon.com al servir este archivo (en la copia del repositorio se quedan tal cual y se pregunta a /api/estado)
$I_ORIGEN  = '__BYTGON_ORIGEN__'
$I_VERSION = '__BYTGON_SEMILLA_VERSION__'
$I_SHA256  = '__BYTGON_SEMILLA_SHA256__'
$I_BYTES   = '__BYTGON_SEMILLA_BYTES__'
$I_CLAVE   = '__BYTGON_CLAVE__'
$I_HUEVO   = '__BYTGON_HUEVO__'
$I_LANG    = '__BYTGON_LANG__'
$VERSION_INSTALADOR = 261                         # numero interno de este instalador (queda en la ficha de la instalacion). NO es la version de Bytgon
$NODE_RAMA = 22                                  # la rama de Node probada con Bytgon

function Incr([string]$v) { if ($v -like '__BYTGON_*') { return '' } return $v }

# --- idioma (espanol o ingles). Manda: -Idioma o $env:BYTGON_IDIOMA; si no, lo que venia en la direccion (.../instalar.ps1?lang=en);
# si no, el de Windows (si es espanol, espanol; si no, ingles). El instalador esta escrito en espanol: en ingles, cada mensaje ya
# compuesto pasa por las reglas de $TRAD_EN (lo que no tenga regla sale en espanol). En espanol no se toca nada. ---
function IdiomaDe([string]$x) {
  if ($x -match '^(es([_.@-]|$)|esp|spa|castellano)') { return 'es' }
  if ($x -match '^(en([_.@-]|$)|eng|ing)') { return 'en' }
  return ''
}
$LENGUA = IdiomaDe $Idioma
if (-not $LENGUA) { $LENGUA = IdiomaDe (Incr $I_LANG) }
if (-not $LENGUA) {
  $cultura = ''
  try { $cultura = (Get-UICulture).Name } catch { $cultura = '' }
  if ((IdiomaDe $cultura) -eq 'es') { $LENGUA = 'es' } else { $LENGUA = 'en' }
}
$TRAD_EN = @(
# >>> TRAD_EN (lo incrusta idiomas/poner-idiomas-ps1.py: no editar aqui)
    @('^Este instalador es para Windows\. En Linux y macOS:  ', 'This installer is for Windows. On Linux and macOS:  '),
    @('^Hace falta PowerShell 5\.1 o posterior \(viene con Windows 10 y 11\)\.$', 'PowerShell 5.1 or later is needed (it comes with Windows 10 and 11).'),
    @('^Bytgon necesita un Windows de 64 bits \(este es (.*)\)\.$', 'Bytgon needs a 64-bit Windows (this one is $1).'),
    @('^La clave lleva caracteres que no esperaba\.$', 'The key contains unexpected characters.'),
    @('^No conozco el huevo "(.*)": uso el de agua \(hay cuatro: agua, fuego, tierra, viento\)\.$', 'Unknown egg "$1": using the water one (there are four: agua, fuego, tierra, viento).'),
    @('^Puerto no valido: ', 'Invalid port: '),
    @('^Bytgon(.*) - instalador para Windows ', 'Bytgon$1 - installer for Windows '),
    @('^1 - Tu equipo$', '1 - Your machine'),
    @('^Quedan solo (\d+) MB libres y Bytgon necesita al menos 400 MB \(unos 900 MB con las dependencias de video\)\. Libera espacio y vuelve a lanzarme\.$', 'Only $1 MB free and Bytgon needs at least 400 MB (about 900 MB with the video dependencies). Free some space and run me again.'),
    @('^Quedan (\d+) MB libres: instalo sin las dependencias de video\. Podras ponerlas despues\.$', '$1 MB free: installing without the video dependencies. You can add them later.'),
    @('^Windows (\S+) - carpeta ', 'Windows $1 - folder '),
    @('^ya tenias el Node portable de Bytgon$', 'you already had the portable Node of Bytgon'),
    @('^uso el Node de tu equipo: ', 'using the Node of your machine: '),
    @('^No llego a nodejs\.org para descargar Node \((.*)\)\. Comprueba tu conexion y vuelve a lanzarme\.$', 'Cannot reach nodejs.org to download Node ($1). Check your connection and run me again.'),
    @('^nodejs\.org no publica Node (\d+) para (.*)\.$', 'nodejs.org does not publish Node $1 for $2.'),
    @('^No entiendo la lista de huellas de nodejs\.org: no instalo Node\.$', 'I cannot read the hash list of nodejs.org: not installing Node.'),
    @('^No encuentro la huella de Node en la lista de nodejs\.org: no lo instalo\.$', 'Cannot find the hash of Node in the nodejs.org list: not installing it.'),
    @('^descargando (.*) de nodejs\.org\.\.\.$', 'downloading $1 from nodejs.org...'),
    @('^La descarga de Node se corto\. Vuelve a lanzarme: se puede repetir\.$', 'The Node download was cut off. Run me again: it can be repeated.'),
    @('^El Node descargado no coincide con la huella que publica nodejs\.org\. No lo instalo\.$', 'The downloaded Node does not match the hash published by nodejs.org. Not installing it.'),
    @('^No he podido descomprimir Node en (.*)\.$', 'Could not unpack Node in $1.'),
    @('^El Node descargado no arranca en este equipo\.$', 'The downloaded Node does not start on this machine.'),
    @('^Node (\S+) portable en (.*) \(el oficial de nodejs\.org, huella comprobada\)$', 'portable Node $1 in $2 (the official one from nodejs.org, hash verified)'),
    @('^ya hay un Bytgon en (.*): no descargo nada y no toco tus datos \(para volver a poner su codigo: (.*)\)$', 'there is already a Bytgon in $1: nothing downloaded and your data untouched (to put its code back: $2)'),
    @('^No he podido preguntar a (.*) por la semilla\. Si las descargas piden clave:  (.*)clave=TU-CLAVE(.*)$', 'Could not ask $1 about the package. If downloads ask for a key:  $2clave=YOUR-KEY$3'),
    @('^descargando Bytgon (.*) de (\S+)\.\.\.$', 'downloading Bytgon $1 from $2...'),
    @('^Las descargas de Bytgon estan cerradas con una clave mientras se terminan las pruebas\. Si la tienes:  (.*)clave=TU-CLAVE(.*)$', 'Bytgon downloads are locked with a key while testing is being finished. If you have it:  $1clave=YOUR-KEY$2'),
    @('^No he podido descargar Bytgon de (.*)\. Comprueba tu conexion y vuelve a lanzarme\.$', 'Could not download Bytgon from $1. Check your connection and run me again.'),
    @('^La descarga no coincide con su huella\. No instalo nada: vuelve a intentarlo\.$', 'The download does not match its hash. Nothing installed: try again.'),
    @('^descarga comprobada \(SHA-256\)$', 'download verified (SHA-256)'),
    @('^No he podido descomprimir Bytgon\.$', 'Could not unpack Bytgon.'),
    @('^La semilla descargada no trae lo que esperaba \(falta server\.js\)\. No instalo nada\.$', 'The downloaded package does not contain what was expected (server.js is missing). Nothing installed.'),
    @('^codigo de la semilla (.*) repuesto en (.*) \(tus datos, intactos\)$', 'code of package $1 put back in $2 (your data, untouched)'),
    @('^La carpeta (.*) ya existe y no es un Bytgon\. Muevela o elige otra con (.*)\.$', 'The folder $1 already exists and is not a Bytgon. Move it or choose another one with $2.'),
    @('^Esta copia de Bytgon es anterior a los instaladores publicos\. Vuelve a lanzarme con (.*): repone el codigo y no toca tus datos\.$', 'This copy of Bytgon predates the public installers. Run me again with $1: it puts the code back and does not touch your data.'),
    @('^La instalacion no termino\. Arriba esta el motivo; se puede volver a lanzar la misma orden\.$', 'The installation did not finish. The reason is above; the same command can be run again.'),
    @('^Algo ha fallado: ', 'Something failed: '),
    @('^  Se puede volver a lanzar la misma orden\. Si se repite, cuentanoslo en el chat de soporte de bytgon\.com con este mensaje\.$', '  The same command can be run again. If it happens again, tell us in the support chat at bytgon.com with this message.'),
    @('^Bytgon (\S+) en (.*)$', 'Bytgon $1 in $2')
# <<< TRAD_EN
)
function Tr([string]$t) {
  if ($LENGUA -ne 'en') { return $t }
  foreach ($regla in $TRAD_EN) { $t = $t -replace $regla[0], $regla[1] }
  return $t
}
function Decir([string]$t) { Write-Host ''; Write-Host ('>> ' + (Tr $t)) -ForegroundColor Yellow }
function Bien([string]$t)  { Write-Host ('   + ' + (Tr $t)) -ForegroundColor Green }
function Nota([string]$t)  { Write-Host ('   - ' + (Tr $t)) -ForegroundColor Cyan }
function Aviso([string]$t) { Write-Host ('   ! ' + (Tr $t)) -ForegroundColor Yellow }
function Fallo([string]$t) { throw ('BYTGON: ' + (Tr $t)) }

# --- opciones que llegan por variables de entorno ---
if ($env:BYTGON_RED -eq '1') { $Red = $true }
if ($env:BYTGON_LIGERO -eq '1') { $Ligero = $true }
if ($env:BYTGON_SIN_NUBE -eq '1') { $SinNube = $true }
if ($env:BYTGON_SIN_ARRANQUE -eq '1') { $SinArranque = $true }
if ($env:BYTGON_SIN_ABRIR -eq '1') { $SinAbrir = $true }
if ($env:BYTGON_NODE_PORTABLE -eq '1') { $NodePortable = $true }
if ($env:BYTGON_REPARAR -eq '1') { $Reparar = $true }
if ($env:BYTGON_PROBAR -eq '1') { $Probar = $true }

$TMP = ''
try {
  # ------------------------------------------------------------------ el equipo
  if ($env:OS -ne 'Windows_NT') { Fallo 'Este instalador es para Windows. En Linux y macOS:  curl -fsSL https://bytgon.com/instalar.sh | bash' }
  if ($PSVersionTable.PSVersion.Major -lt 5) { Fallo 'Hace falta PowerShell 5.1 o posterior (viene con Windows 10 y 11).' }
  $arq = $env:PROCESSOR_ARCHITEW6432
  if (-not $arq) { $arq = $env:PROCESSOR_ARCHITECTURE }
  if ($arq -eq 'ARM64') { $nodeArq = 'arm64' }
  elseif ($arq -eq 'AMD64') { $nodeArq = 'x64' }
  else { Fallo ('Bytgon necesita un Windows de 64 bits (este es ' + $arq + ').') }

  $ORIGEN = $env:BYTGON_ORIGEN
  if (-not $ORIGEN) { $ORIGEN = Incr $I_ORIGEN }
  if (-not $ORIGEN) { $ORIGEN = 'https://bytgon.com' }
  $ORIGEN = $ORIGEN -replace '/+$', ''
  $NODE_DIST = $env:BYTGON_NODE_DIST
  if (-not $NODE_DIST) { $NODE_DIST = 'https://nodejs.org/dist' }
  $NODE_DIST = $NODE_DIST -replace '/+$', ''
  $semVersion = Incr $I_VERSION
  $semSha = Incr $I_SHA256
  $semBytes = Incr $I_BYTES
  if (-not $Clave) { $Clave = Incr $I_CLAVE }
  if ($Clave -and ($Clave -notmatch '^[A-Za-z0-9._~-]{1,64}$')) { Fallo 'La clave lleva caracteres que no esperaba.' }

  if (-not $Huevo) { $Huevo = Incr $I_HUEVO }      # el que elegiste en la web (.../instalar.ps1?huevo=fuego)
  if (-not $Huevo) { $Huevo = 'agua' }
  $Huevo = ($Huevo -replace '\s', '')
  if (@('agua', 'fuego', 'tierra', 'viento') -notcontains $Huevo) { Aviso ('No conozco el huevo "' + $Huevo + '": uso el de agua (hay cuatro: agua, fuego, tierra, viento).'); $Huevo = 'agua' }
  if (-not $Puerto) { $Puerto = '4000' }
  if ($Puerto -notmatch '^\d{1,5}$') { Fallo ('Puerto no valido: ' + $Puerto) }

  if ($Dir) {
    $BH = ($Dir -replace '[\\/]+$', '')            # sin barra al final: "D:\Mi Bytgon\" romperia las comillas al pasarsela a Node
    if ($BH -match '^[A-Za-z]:$') { $BH = $BH + '\' }
    if (-not (Split-Path -IsAbsolute $BH)) { $BH = Join-Path (Get-Location -PSProvider FileSystem).ProviderPath $BH }
  }
  else { $BH = Join-Path $env:LOCALAPPDATA 'Bytgon' }
  $APP = Join-Path $BH 'app'
  $hay = Test-Path -LiteralPath (Join-Path $APP 'server.js')

  $verTxt = ''
  if ($semVersion) { $verTxt = ' ' + $semVersion }       # la version de Bytgon que se va a instalar (la que sirve bytgon.com)
  Decir ('Bytgon' + $verTxt + ' - instalador para Windows ' + $arq + ' - PowerShell ' + $PSVersionTable.PSVersion.Major + '.' + $PSVersionTable.PSVersion.Minor + ' (' + $ExecutionContext.SessionState.LanguageMode + ')')

  # ------------------------------------------------------------------ utilidades
  function Bajar([string]$Url, [string]$Destino, [bool]$ConClave) {
    $cab = @{}
    if ($ConClave -and $Clave) { $cab['x-bytgon-clave'] = $Clave }
    Invoke-WebRequest -Uri $Url -OutFile $Destino -UseBasicParsing -Headers $cab
  }
  function Huella([string]$Archivo) { return (Get-FileHash -LiteralPath $Archivo -Algorithm SHA256).Hash }
  function Descomprimir([string]$Zip, [string]$Destino) {
    # tar.exe viene con Windows 10 (1803) y posteriores y es mucho mas rapido; si no esta, Expand-Archive. Se usa el de Windows por
    # su ruta completa: otro "tar" que hubiera antes en el PATH (el de Git, MSYS2...) no entiende las rutas con letra de unidad.
    $tarExe = ''
    if ($env:SystemRoot) {
      $tarWin = Join-Path (Join-Path $env:SystemRoot 'System32') 'tar.exe'
      if (Test-Path -LiteralPath $tarWin) { $tarExe = $tarWin }
    }
    if (-not $tarExe) {
      $tarCmd = Get-Command tar.exe -ErrorAction SilentlyContinue
      if ($tarCmd) { $tarExe = $tarCmd.Source }
    }
    if ($tarExe) {
      & $tarExe -xf $Zip -C $Destino
      if ($LASTEXITCODE -eq 0) { return }
    }
    Expand-Archive -LiteralPath $Zip -DestinationPath $Destino -Force
  }
  function NodeDelSistema {
    $c = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $c) { return '' }
    $mayor = & $c.Source -p "process.versions.node.split('.')[0]"
    if ($LASTEXITCODE -ne 0) { return '' }
    if (([int]$mayor) -lt $NODE_RAMA) { return '' }
    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { return '' }
    return $c.Source
  }
  function PreguntarSemilla {
    # version, huella y tamano de la semilla, preguntados a /api/estado (cuando este archivo no los trae escritos)
    $cab = @{}
    if ($Clave) { $cab['x-bytgon-clave'] = $Clave }
    $j = Invoke-RestMethod -Uri ($ORIGEN + '/api/estado') -Headers $cab -UseBasicParsing
    if ($j -and $j.semilla -and $j.semilla.sha256) { return @{ sha = [string]$j.semilla.sha256; version = [string]$j.semilla.version; bytes = [string]$j.semilla.bytes } }
    return $null
  }
  function LibreMB([string]$Carpeta) {
    # megas libres en la unidad de esa carpeta ('' si no se puede saber: una carpeta de red, por ejemplo)
    try {
      $u = (Split-Path -Qualifier $Carpeta) -replace ':', ''
      $d = Get-PSDrive -Name $u -ErrorAction Stop
      return [string]([int]($d.Free / 1MB))
    }
    catch { return '' }
  }

  # ------------------------------------------------------------------ -Probar: mirar y contar, sin tocar nada
  $nodeSis = ''
  if (-not $NodePortable) { $nodeSis = NodeDelSistema }
  $rutaNodePortable = Join-Path (Join-Path $BH 'node') 'node.exe'
  if ($Probar) {
    $libre = LibreMB $BH
    Write-Host ('MODO=local')
    Write-Host ('IDIOMA=' + $LENGUA)
    Write-Host ('CARPETA=' + $BH)
    Write-Host ('YA_HAY_BYTGON=' + $(if ($hay) { 'si' } else { 'no' }))
    Write-Host ('SISTEMA=Windows ' + $arq)
    Write-Host ('NODE_DEL_SISTEMA=' + $(if ($nodeSis) { $nodeSis } else { 'no hay uno valido (hace falta ' + $NODE_RAMA + ' o posterior, con npm)' }))
    Write-Host ('LIBRE_MB=' + $libre)
    Write-Host ('HUEVO=' + $Huevo)
    Write-Host ('PUERTO_PEDIDO=' + $Puerto)
    Write-Host ('ESCUCHA=' + $(if ($Red) { 'tu red' } else { 'solo este equipo (127.0.0.1)' }))
    $plan = ''
    if ((-not $nodeSis) -and (-not (Test-Path -LiteralPath $rutaNodePortable))) { $plan = $plan + 'bajar Node ' + $NODE_RAMA + ' portable de nodejs.org y comprobar su huella; ' }
    if (-not $hay) { $plan = $plan + 'bajar la semilla de ' + $ORIGEN + ' y comprobar su huella; descomprimir en ' + $APP + '; ' }
    if (-not $Ligero) { $plan = $plan + 'npm install (ffmpeg y ffprobe); ' }
    $plan = $plan + '.env con PORT, SETUP_TOKEN, BYTGON_HUEVO y BYTGON_HOST; el mando bytgon.cmd; accesos directos; arrancar; abrir el navegador'
    Write-Host ('PLAN=' + $plan)
    Write-Host 'NO_SE_HA_CAMBIADO_NADA=si'
    $global:BYTGON_INSTALAR_OK = $true
    return
  }

  # ------------------------------------------------------------------ 1 - tu equipo
  Decir '1 - Tu equipo'
  if (-not (Test-Path -LiteralPath $BH)) { New-Item -ItemType Directory -Path $BH -Force | Out-Null }
  $libreTxt = LibreMB $BH
  if ($libreTxt -and (-not $hay)) {
    $libre = [int]$libreTxt
    if ($libre -lt 400) { Fallo ('Quedan solo ' + $libre + ' MB libres y Bytgon necesita al menos 400 MB (unos 900 MB con las dependencias de video). Libera espacio y vuelve a lanzarme.') }
    if (($libre -lt 1000) -and (-not $Ligero)) { Aviso ('Quedan ' + $libre + ' MB libres: instalo sin las dependencias de video. Podras ponerlas despues.'); $Ligero = $true }
  }
  $TMP = Join-Path $env:TEMP ('bytgon-instalar-' + (Get-Random))
  New-Item -ItemType Directory -Path $TMP -Force | Out-Null
  Bien ('Windows ' + $arq + ' - carpeta ' + $BH)

  # ------------------------------------------------------------------ 2 - Node.js
  Decir '2 - Node.js'
  $NODE = ''
  if (Test-Path -LiteralPath $rutaNodePortable) {
    $mayor = & $rutaNodePortable -p "process.versions.node.split('.')[0]"
    if (($LASTEXITCODE -eq 0) -and (([int]$mayor) -ge $NODE_RAMA)) { $NODE = $rutaNodePortable; Bien 'ya tenias el Node portable de Bytgon' }
  }
  if ((-not $NODE) -and $nodeSis) { $NODE = $nodeSis; Bien ('uso el Node de tu equipo: ' + $NODE) }
  if (-not $NODE) {
    $idx = $NODE_DIST + '/latest-v' + $NODE_RAMA + '.x'
    $sumsFile = Join-Path $TMP 'SHASUMS256.txt'
    try { Bajar ($idx + '/SHASUMS256.txt') $sumsFile $false }
    catch { Fallo ('No llego a nodejs.org para descargar Node (' + $idx + '). Comprueba tu conexion y vuelve a lanzarme.') }
    $patron = 'node-v' + $NODE_RAMA + '\.\d+\.\d+-win-' + $nodeArq + '\.zip\s*$'
    $linea = Get-Content -LiteralPath $sumsFile | Where-Object { $_ -match $patron } | Select-Object -First 1
    if (-not $linea) { Fallo ('nodejs.org no publica Node ' + $NODE_RAMA + ' para win-' + $nodeArq + '.') }
    $partes = @(($linea -split '\s+') | Where-Object { $_ })
    if ($partes.Count -lt 2) { Fallo 'No entiendo la lista de huellas de nodejs.org: no instalo Node.' }
    $sha = $partes[0]
    $fichero = $partes[1]
    if ($sha -notmatch '^[0-9a-fA-F]{64}$') { Fallo 'No encuentro la huella de Node en la lista de nodejs.org: no lo instalo.' }
    Nota ('descargando ' + $fichero + ' de nodejs.org...')
    $zipNode = Join-Path $TMP $fichero
    try { Bajar ($idx + '/' + $fichero) $zipNode $false }
    catch { Fallo 'La descarga de Node se corto. Vuelve a lanzarme: se puede repetir.' }
    if ((Huella $zipNode) -ne $sha) { Fallo 'El Node descargado no coincide con la huella que publica nodejs.org. No lo instalo.' }
    $nuevo = Join-Path $BH 'node.nuevo'
    if (Test-Path -LiteralPath $nuevo) { Remove-Item -LiteralPath $nuevo -Recurse -Force }
    New-Item -ItemType Directory -Path $nuevo -Force | Out-Null
    Descomprimir $zipNode $nuevo
    $dentro = Get-ChildItem -LiteralPath $nuevo -Directory | Select-Object -First 1
    if ((-not $dentro) -or (-not (Test-Path -LiteralPath (Join-Path $dentro.FullName 'node.exe')))) { Fallo ('No he podido descomprimir Node en ' + $BH + '.') }
    $viejo = Join-Path $BH 'node.viejo'
    $destinoNode = Join-Path $BH 'node'
    if (Test-Path -LiteralPath $viejo) { Remove-Item -LiteralPath $viejo -Recurse -Force }
    if (Test-Path -LiteralPath $destinoNode) { Rename-Item -LiteralPath $destinoNode -NewName 'node.viejo' }
    Move-Item -LiteralPath $dentro.FullName -Destination $destinoNode
    Remove-Item -LiteralPath $nuevo -Recurse -Force
    if (Test-Path -LiteralPath $viejo) { Remove-Item -LiteralPath $viejo -Recurse -Force }
    Remove-Item -LiteralPath $zipNode -Force
    $NODE = $rutaNodePortable
    $ver = & $NODE -v
    if ($LASTEXITCODE -ne 0) { Fallo 'El Node descargado no arranca en este equipo.' }
    Bien ('Node ' + $ver + ' portable en ' + $destinoNode + ' (el oficial de nodejs.org, huella comprobada)')
  }

  # ------------------------------------------------------------------ 3 - Bytgon
  Decir '3 - Bytgon'
  if ($hay -and (-not $Reparar)) {
    Bien ('ya hay un Bytgon en ' + $APP + ': no descargo nada y no toco tus datos (para volver a poner su codigo: $env:BYTGON_REPARAR = "1")')
  }
  else {
    if (-not $semSha) {
      $info = $null
      try { $info = PreguntarSemilla }
      catch { $info = $null }
      if ($info) { $semSha = $info.sha; $semVersion = $info.version; $semBytes = $info.bytes }
    }
    if (-not $semSha) { Fallo ('No he podido preguntar a ' + $ORIGEN + ' por la semilla. Si las descargas piden clave:  irm "' + $ORIGEN + '/instalar.ps1?clave=TU-CLAVE" | iex') }
    $mb = ''
    if ($semBytes -match '^\d+$') { $mb = ' (' + [string]([int](([double]$semBytes) / 1MB)) + ' MB)' }
    Nota ('descargando Bytgon ' + $semVersion + $mb + ' de ' + $ORIGEN + '...')
    $zipSem = Join-Path $TMP 'semilla.zip'
    try { Bajar ($ORIGEN + '/api/semilla') $zipSem $true }
    catch {
      $m = [string]$_
      if ($m -match '(^|\D)40[13](\D|$)') { Fallo ('Las descargas de Bytgon estan cerradas con una clave mientras se terminan las pruebas. Si la tienes:  irm "' + $ORIGEN + '/instalar.ps1?clave=TU-CLAVE" | iex') }
      Fallo ('No he podido descargar Bytgon de ' + $ORIGEN + '. Comprueba tu conexion y vuelve a lanzarme.')
    }
    if ((Huella $zipSem) -ne $semSha) { Fallo 'La descarga no coincide con su huella. No instalo nada: vuelve a intentarlo.' }
    Bien 'descarga comprobada (SHA-256)'
    $appNuevo = Join-Path $BH 'app.nuevo'
    if (Test-Path -LiteralPath $appNuevo) { Remove-Item -LiteralPath $appNuevo -Recurse -Force }
    New-Item -ItemType Directory -Path $appNuevo -Force | Out-Null
    # se descomprime con el propio Node: no deja salir ninguna ruta de su carpeta
    $js = Join-Path $TMP 'descomprimir.js'
    $codigo = @'
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const [zip, dest] = process.argv.slice(2); const b = fs.readFileSync(zip);
let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
if (e < 0) { console.error('zip roto'); process.exit(2); }
const n = b.readUInt16LE(e + 10); let p = b.readUInt32LE(e + 16); const root = path.resolve(dest) + path.sep;
for (let i = 0; i < n; i++) {
  if (b.readUInt32LE(p) !== 0x02014b50) { console.error('zip roto'); process.exit(2); }
  const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
  const name = b.toString('utf8', p + 46, p + 46 + nl); p += 46 + nl + xl + cl;
  if (!name || name.endsWith('/')) continue;
  const out = path.resolve(dest, name);
  if (name.startsWith('/') || name.includes('\\') || name.includes(':') || name.split('/').includes('..') || !out.startsWith(root)) { console.error('ruta rara en el zip: ' + name); process.exit(2); }
  const lnl = b.readUInt16LE(off + 26), lxl = b.readUInt16LE(off + 28); const data = b.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
  if (method !== 0 && method !== 8) { console.error('compresion desconocida en ' + name); process.exit(2); }
  fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, method === 8 ? zlib.inflateRawSync(data) : data);
}
'@
    Set-Content -LiteralPath $js -Value $codigo -Encoding ASCII
    & $NODE $js $zipSem $appNuevo
    if ($LASTEXITCODE -ne 0) { Fallo 'No he podido descomprimir Bytgon.' }
    if (-not (Test-Path -LiteralPath (Join-Path $appNuevo 'server.js'))) { Fallo 'La semilla descargada no trae lo que esperaba (falta server.js). No instalo nada.' }
    if ($hay) {
      Get-ChildItem -LiteralPath $appNuevo -Force | Copy-Item -Destination $APP -Recurse -Force
      Remove-Item -LiteralPath $appNuevo -Recurse -Force
      Bien ('codigo de la semilla ' + $semVersion + ' repuesto en ' + $APP + ' (tus datos, intactos)')
    }
    else {
      if (Test-Path -LiteralPath $APP) {
        if (@(Get-ChildItem -LiteralPath $APP -Force).Count -gt 0) { Fallo ('La carpeta ' + $APP + ' ya existe y no es un Bytgon. Muevela o elige otra con $env:BYTGON_DIR.') }
        Remove-Item -LiteralPath $APP -Force
      }
      Move-Item -LiteralPath $appNuevo -Destination $APP
      Bien ('Bytgon ' + $semVersion + ' en ' + $APP)
    }
  }

  # ------------------------------------------------------------------ el resto lo hace el propio Bytgon (instaladores\local.mjs)
  # dependencias de video, tu .env, el mando bytgon.cmd, accesos directos, arranque automatico, arrancar y abrir tu navegador
  $local = Join-Path (Join-Path $APP 'instaladores') 'local.mjs'
  if (-not (Test-Path -LiteralPath $local)) { Fallo 'Esta copia de Bytgon es anterior a los instaladores publicos. Vuelve a lanzarme con $env:BYTGON_REPARAR = "1": repone el codigo y no toca tus datos.' }
  $a = @('instalar', '--home', $BH, '--app', $APP, '--puerto', $Puerto, '--huevo', $Huevo, '--puesto-por', 'instalador', '--instalador', ([string]$VERSION_INSTALADOR), '--paso', '3', '--idioma', $LENGUA, '--consola', 'powershell')
  if ($Red) { $a = $a + '--red' }
  if ($Ligero) { $a = $a + '--ligero' }
  if ($SinNube) { $a = $a + '--sin-nube' }
  if ($SinArranque) { $a = $a + '--sin-arranque' }
  if ($SinAbrir) { $a = $a + '--sin-abrir' }
  if ($TMP -and (Test-Path -LiteralPath $TMP)) { Remove-Item -LiteralPath $TMP -Recurse -Force -ErrorAction SilentlyContinue; $TMP = '' }
  & $NODE $local @a
  if ($LASTEXITCODE -ne 0) { Fallo ('La instalacion no termino. Arriba esta el motivo; se puede volver a lanzar la misma orden.') }
  $global:BYTGON_INSTALAR_OK = $true
}
catch {
  $m = [string]$_
  Write-Host ''
  if ($m -like 'BYTGON: *') { Write-Host ('X ' + ($m -replace '^BYTGON: ', '')) -ForegroundColor Red }
  else { Write-Host ('X ' + (Tr ('Algo ha fallado: ' + $m))) -ForegroundColor Red; Write-Host (Tr '  Se puede volver a lanzar la misma orden. Si se repite, cuentanoslo en el chat de soporte de bytgon.com con este mensaje.') -ForegroundColor Red }
  Write-Host ''
}
finally {
  if ($TMP -and (Test-Path -LiteralPath $TMP)) { Remove-Item -LiteralPath $TMP -Recurse -Force -ErrorAction SilentlyContinue }
}
} @args

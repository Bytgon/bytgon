#!/usr/bin/env bash
# scripts/instalar-bytgon.sh — 🐲 BYTGON NACE EN UN PASO (instalador v166)
# ============================================================================
# Para quien recibe una 🥚 semilla de Bytgon (o clona el proyecto):
#
#   unzip semilla-bytgon-*.zip -d /opt/bytgon && cd /opt/bytgon
#   bash scripts/instalar-bytgon.sh
#
# …y ya está. Con root (o sudo) hace TODO él solo:
#   1 · Node 22 + npm si faltan o están viejos (tarball oficial de nodejs.org;
#       si no puede, NodeSource; si no, los paquetes de la distro). Ese era el
#       fallo clásico: «apt install nodejs» en Ubuntu trae node SIN npm.
#   2 · Dependencias (2, ligeras; si no se pueden bajar NO bloquea nada).
#   3 · Comprueba server.js, crea .env (con un pase del instalador), carpetas.
#   4 · Servicio systemd «bytgon» siempre encendido (o nohup si no hay systemd).
#   5 · nginx en el puerto 80 → Node (así http://TU-IP/ abre directo, sin :4000);
#       el propio Bytgon añade https://TU-IP/ (autofirmado) y, si un día le
#       apuntas un dominio, su HTTPS real (Let's Encrypt) solo.
#   6 · Firewall (ufw / firewalld): abre 80 y 443 y mantiene el SSH.
#   7 · Te enseña UN enlace que lleva tu pase de instalación. Lo abres, escribes tu
#       correo → «Crear mi acceso y entrar». Cero cuentas externas, cero ficheros que
#       editar; la IA y lo demás se conectan después, desde el panel.
#
# Modos y opciones:
#   (sin argumentos)   instalación completa si eres root/sudo; si no, --probar
#   --probar           arranca en primer plano (Ctrl+C para parar), sin tocar el sistema
#   --comprobar        diagnóstico: qué hay y qué haría (no cambia nada)
#   --enlace           vuelve a enseñar el enlace con tu pase de instalación (no cambia nada)
#   --systemd          (compatibilidad v164) = instalación completa
#   --puerto N         puerto de Node (por defecto 4000, o $PORT)
#   --dominio X        además prepara el dominio X (DNS → esta IP) con HTTPS
#   --dir RUTA         carpeta de Bytgon (por defecto: donde vive este script)
#   --sin-nginx · --sin-servicio · --sin-firewall · --sin-npm
# Variables: BYTGON_DIR, PORT, BYTGON_NODE_VERSION (22), PUBLIC_IP,
#            BYTGON_CENTRAL + BYTGON_TICKET (avisa a la central que sembró).
# Idempotente: se puede volver a ejecutar las veces que haga falta.
# ============================================================================

# ── auto-cura de finales de línea Windows (CRLF) ──
if [ -f "${0:-}" ] && head -c 4000 "$0" 2>/dev/null | tr -d '\0' | grep -q $'\r'; then
  sed -i 's/\r$//' "$0" && exec bash "$0" "$@"
fi

set -uo pipefail
export DEBIAN_FRONTEND=noninteractive
VERSION_INSTALADOR=222

# ────────────────────────── colores y mensajes ──────────────────────────
if [ -t 1 ]; then C1=$'\033[1;33m'; C2=$'\033[1;32m'; C3=$'\033[1;31m'; C4=$'\033[0;36m'; C0=$'\033[0m'; else C1=''; C2=''; C3=''; C4=''; C0=''; fi
decir(){ printf '\n%s🐲 %s%s\n' "$C1" "$*" "$C0"; }
ok(){ printf '%s   ✓ %s%s\n' "$C2" "$*" "$C0"; }
nota(){ printf '%s   · %s%s\n' "$C4" "$*" "$C0"; }
aviso(){ printf '%s   ⚠ %s%s\n' "$C1" "$*" "$C0"; }
fallo(){ printf '\n%s✕ %s%s\n' "$C3" "$*" "$C0"; exit 1; }
tiene(){ command -v "$1" >/dev/null 2>&1; }
paso=0; titulo(){ paso=$((paso+1)); decir "$paso · $*"; }

# ────────────────────────── argumentos ──────────────────────────
MODO="completo"; PUERTO="${PORT:-4000}"; DOMINIO=""; DIR_ARG="${BYTGON_DIR:-}"
CON_NGINX=1; CON_SERVICIO=1; CON_FIREWALL=1; CON_NPM=1
NODE_MAYOR_MIN=20; NODE_QUIERO="${BYTGON_NODE_VERSION:-22}"
ARGS_ORIG=("$@")
while [ $# -gt 0 ]; do
  case "$1" in
    --probar|--foreground|--prueba) MODO="probar" ;;
    --comprobar|--check|--dry-run) MODO="comprobar" ;;
    --enlace|--link|--pase) MODO="enlace" ;;
    --systemd|--completo|--instalar) MODO="completo" ;;
    --puerto|--port) shift; PUERTO="${1:-4000}" ;;
    --puerto=*|--port=*) PUERTO="${1#*=}" ;;
    --dominio|--domain) shift; DOMINIO="${1:-}" ;;
    --dominio=*|--domain=*) DOMINIO="${1#*=}" ;;
    --dir) shift; DIR_ARG="${1:-}" ;;
    --dir=*) DIR_ARG="${1#*=}" ;;
    --sin-nginx|--no-nginx) CON_NGINX=0 ;;
    --sin-servicio|--no-service) CON_SERVICIO=0 ;;
    --sin-firewall|--no-firewall) CON_FIREWALL=0 ;;
    --sin-npm|--no-npm) CON_NPM=0 ;;
    -h|--help|ayuda)
      sed -n '2,37p' "$0" 2>/dev/null || echo "bash scripts/instalar-bytgon.sh [--probar|--comprobar] [--puerto N] [--dominio X]"; exit 0 ;;
    *) aviso "opción desconocida: $1 (la ignoro)" ;;
  esac
  shift
done
case "$PUERTO" in ''|*[!0-9]*) fallo "puerto no válido: $PUERTO";; esac
if [ -n "$DOMINIO" ] && ! printf '%s' "$DOMINIO" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'; then
  fallo "dominio no válido: $DOMINIO (ejemplo: mibytgon.com)"
fi

# ────────────────────────── dónde vive Bytgon ──────────────────────────
localizar_raiz(){
  if [ -n "$DIR_ARG" ] && [ -f "$DIR_ARG/server.js" ]; then cd "$DIR_ARG" && return 0; fi
  if [ -f "${0:-}" ]; then
    local d; d="$(cd "$(dirname "$0")/.." 2>/dev/null && pwd -P)"
    if [ -n "$d" ] && [ -f "$d/server.js" ]; then cd "$d" && return 0; fi
  fi
  [ -f ./server.js ] && return 0
  [ -f /opt/bytgon/server.js ] && cd /opt/bytgon && return 0
  return 1
}
localizar_raiz || fallo "No encuentro server.js. Entra en la carpeta de Bytgon (cd /opt/bytgon) o usa --dir /ruta/a/bytgon"
RAIZ="$(pwd -P)"

# ────────────────────────── modo --enlace (v222) ──────────────────────────
# Vuelve a enseñar el enlace que lleva el pase de instalación. No instala, no cambia y no reinicia nada.
# Desde la v222, un Bytgon recién instalado solo deja crear el acceso de dueño a quien traiga ese pase
# (o a quien entre desde el propio equipo): así nadie se adelanta mientras tanto.
if [ "$MODO" = "enlace" ]; then
  [ -r .env ] || fallo "No puedo leer el .env de $RAIZ (prueba con sudo)."
  TOK="$(grep '^SETUP_TOKEN=' .env 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"'"'" )"
  P_ENV="$(grep '^PORT=' .env 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"'"'" )"
  if [ -z "$TOK" ]; then
    aviso "Este Bytgon no tiene pase de instalación (se instaló a mano, sin SETUP_TOKEN en el .env)."
    nota "ábrelo desde este mismo equipo: http://127.0.0.1:${P_ENV:-4000}/setup.html (ahí no hace falta pase)"
    nota "o lanza la instalación completa, que lo crea: sudo bash scripts/instalar-bytgon.sh"
    exit 1
  fi
  BASE=""
  [ -r .bytgon-sync/instalacion.json ] && BASE="$(sed -n 's/.*"url": *"\([^"]*\)".*/\1/p' .bytgon-sync/instalacion.json 2>/dev/null | head -n1)"
  if [ -z "$BASE" ]; then IP_L="${PUBLIC_IP:-$(hostname -I 2>/dev/null | awk '{print $1}')}"; BASE="http://${IP_L:-127.0.0.1}:${P_ENV:-4000}/"; fi
  printf '\n   Tu enlace de instalación (lleva tu pase: es solo tuyo, no lo compartas):\n\n   %s%ssetup.html?token=%s%s\n\n' "$C1" "$BASE" "$TOK" "$C0"
  printf '   · Ábrelo en tu navegador, escribe tu correo y pulsa «Crear mi acceso y entrar».\n'
  printf '   · ¿Entras por tu dominio? Cambia el principio por https://TU-DOMINIO/ : el pase es el mismo.\n'
  if [ -r memory/.desktop/owners.json ] && tr -d ' \n\r\t' < memory/.desktop/owners.json 2>/dev/null | grep -Eq '"(devices|emails)":\[\{'; then
    printf '   · Este Bytgon YA tiene dueño: para entrar se usa el pase de casa (/pase.html, con tu correo o Google).\n     El enlace de arriba sigue abriendo el instalador, por si lo necesitas.\n'
  fi
  printf '\n'
  echo "BYTGON_SETUP_URL=${BASE}setup.html?token=$TOK"
  exit 0
fi

# ────────────────────────── detección del sistema ──────────────────────────
ARCH_RAW="$(uname -m 2>/dev/null || echo desconocida)"
case "$ARCH_RAW" in
  x86_64|amd64) NODE_ARCH="x64" ;;
  aarch64|arm64) NODE_ARCH="arm64" ;;
  armv7l|armv7) NODE_ARCH="armv7l" ;;
  *) NODE_ARCH="" ;;
esac
OS_ID="?"; OS_VER="?"; OS_NOMBRE="Linux"
if [ -r /etc/os-release ]; then
  OS_ID="$(. /etc/os-release 2>/dev/null; echo "${ID:-?}")"
  OS_VER="$(. /etc/os-release 2>/dev/null; echo "${VERSION_ID:-?}")"
  OS_NOMBRE="$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-Linux}")"
fi
PKG=""
if tiene apt-get; then PKG="apt"; elif tiene dnf; then PKG="dnf"; elif tiene yum; then PKG="yum";
elif tiene apk; then PKG="apk"; elif tiene zypper; then PKG="zypper"; elif tiene pacman; then PKG="pacman"; fi
MUSL=0; { [ -f /etc/alpine-release ] || (ldd --version 2>&1 | grep -qi musl); } && MUSL=1
SOY_ROOT=0; [ "$(id -u 2>/dev/null || echo 1)" = "0" ] && SOY_ROOT=1
HAY_SYSTEMD=0; tiene systemctl && [ -d /run/systemd/system ] && HAY_SYSTEMD=1

node_mayor(){ node -e 'console.log(process.versions.node.split(".")[0])' 2>/dev/null || echo 0; }
necesita_node(){
  tiene node || return 0
  tiene npm  || return 0
  [ "$(node_mayor)" -lt "$NODE_MAYOR_MIN" ] && return 0
  return 1
}

# ────────────────────────── root / sudo ──────────────────────────
if [ "$MODO" = "completo" ] && [ "$SOY_ROOT" = 0 ]; then
  if tiene sudo && [ -f "${0:-}" ]; then
    decir "Necesito permisos de administrador para instalar Node, el servicio y nginx — pido sudo…"
    exec sudo -H env BYTGON_DIR="$RAIZ" PORT="$PUERTO" BYTGON_NODE_VERSION="$NODE_QUIERO" \
      PUBLIC_IP="${PUBLIC_IP:-}" BYTGON_CENTRAL="${BYTGON_CENTRAL:-}" BYTGON_TICKET="${BYTGON_TICKET:-}" \
      bash "$0" "${ARGS_ORIG[@]}"
  fi
  aviso "No soy root y no hay sudo: instalo en modo usuario (sin servicio, sin nginx). Para la instalación completa: sudo bash scripts/instalar-bytgon.sh"
  CON_NGINX=0; CON_FIREWALL=0
fi

decir "Instalador Bytgon v$VERSION_INSTALADOR · $OS_NOMBRE · $ARCH_RAW · carpeta: $RAIZ"
nota "modo: $MODO · puerto: $PUERTO · root: $SOY_ROOT · systemd: $HAY_SYSTEMD · paquetes: ${PKG:-ninguno}${DOMINIO:+ · dominio: $DOMINIO}"

# ────────────────────────── --comprobar ──────────────────────────
if [ "$MODO" = "comprobar" ]; then
  echo "INSTALADOR=$VERSION_INSTALADOR"
  echo "RAIZ=$RAIZ"
  echo "OS=$OS_ID $OS_VER ($ARCH_RAW, musl=$MUSL, paquetes=${PKG:-ninguno})"
  echo "NODE=$(tiene node && node -v || echo ausente)"
  echo "NPM=$(tiene npm && npm -v 2>/dev/null || echo ausente)"
  echo "NECESITA_NODE=$(necesita_node && echo si || echo no)"
  echo "NODE_MODULES=$([ -d node_modules ] && echo si || echo no)"
  echo "ROOT=$SOY_ROOT SYSTEMD=$HAY_SYSTEMD NGINX=$(tiene nginx && echo si || echo no) UFW=$(tiene ufw && echo si || echo no)"
  echo "SERVICIO=$([ "$HAY_SYSTEMD" = 1 ] && systemctl is-active bytgon 2>/dev/null || echo n/a)"
  echo "ENV=$([ -f .env ] && echo si || echo no) SETUP_TOKEN=$(grep -qs '^SETUP_TOKEN=' .env && echo si || echo no)"
  echo "PLAN=$(necesita_node && printf 'instalar Node %s + npm; ' "$NODE_QUIERO")$([ -d node_modules ] || printf 'npm install; ')node --check; .env; $([ "$HAY_SYSTEMD" = 1 ] && printf 'servicio systemd; ' || printf 'nohup; ')$([ "$CON_NGINX" = 1 ] && printf 'nginx :80; ')firewall; URL"
  exit 0
fi

# ────────────────────────── v271 · ¿ya hay OTRO Bytgon en este servidor? ──────────────────────────
# El servicio se llama «bytgon» y la puerta de nginx «bytgon.conf»: una segunda instalación en otra carpeta se los quedaría y
# dejaría sin servicio a la primera. Los Bytgon de más van cada uno en su contenedor: scripts/otro-bytgon.sh.
if [ "$MODO" = "completo" ] && [ "$SOY_ROOT" = 1 ] && tiene systemctl && [ -d /run/systemd/system ] && [ "${BYTGON_SEGUNDO_A_LA_FUERZA:-}" != 1 ]; then
  _u="$(systemctl show bytgon -p LoadState -p WorkingDirectory -p ExecStart 2>/dev/null || true)"
  if printf '%s' "$_u" | grep -q 'LoadState=loaded'; then
    _wd="$(printf '%s\n' "$_u" | sed -n 's/^WorkingDirectory=//p' | head -n1)"
    _real="$(cd "$_wd" 2>/dev/null && pwd -P || true)"
    if [ -n "$_real" ] && [ "$_real" != "$RAIZ" ] && [ -f "$_real/server.js" ] && ! printf '%s' "$_u" | grep -qF "$RAIZ/server.js"; then
      printf '\n%s✕ %s%s\n' "$C3" "En este servidor ya hay un Bytgon (servicio «bytgon» en $_real). Para instalar OTRO sin tocarlo:  sudo bash $RAIZ/scripts/otro-bytgon.sh <nombre> [--dominio X]" "$C0"
      exit 3
    fi
  fi
fi

# ────────────────────────── herramientas base ──────────────────────────
instalar_paquetes(){   # instala paquetes del sistema sin bloquear nunca
  [ "$SOY_ROOT" = 1 ] || return 1
  case "$PKG" in
    apt) apt-get update -qq </dev/null >/dev/null 2>&1 || true
         apt-get install -y -qq --no-install-recommends "$@" </dev/null >/dev/null 2>&1 ;;
    dnf) dnf install -y -q "$@" </dev/null >/dev/null 2>&1 ;;
    yum) yum install -y -q "$@" </dev/null >/dev/null 2>&1 ;;
    apk) apk add --no-cache -q "$@" </dev/null >/dev/null 2>&1 ;;
    zypper) zypper -n -q install "$@" </dev/null >/dev/null 2>&1 ;;
    pacman) pacman -Sy --noconfirm --needed -q "$@" </dev/null >/dev/null 2>&1 ;;
    *) return 1 ;;
  esac
}

titulo "Herramientas base"
FALTAN=""
for h in curl tar; do tiene "$h" || FALTAN="$FALTAN $h"; done
tiene sha256sum || FALTAN="$FALTAN coreutils"
if [ -n "$FALTAN" ]; then
  nota "faltan:$FALTAN → los instalo"
  case "$PKG" in
    apt) instalar_paquetes curl tar ca-certificates coreutils ;;
    dnf|yum) instalar_paquetes curl tar ca-certificates coreutils ;;
    apk) instalar_paquetes curl tar ca-certificates coreutils ;;
    *) instalar_paquetes curl tar ca-certificates ;;
  esac
fi
tiene curl || fallo "No tengo curl y no he podido instalarlo. Instálalo (apt install curl) y vuelve a ejecutar."
ok "curl, tar y ca-certificates listos"

# ────────────────────────── Node + npm ──────────────────────────
titulo "Node.js y npm"
verificar_node(){
  hash -r 2>/dev/null || true
  tiene node && tiene npm && [ "$(node_mayor)" -ge "$NODE_MAYOR_MIN" ]
}
instalar_node_tarball(){
  # Binario oficial de nodejs.org → PREFIX (por defecto /usr/local): funciona en
  # cualquier distro con glibc, sin repos, y TRAE npm dentro.
  [ "$MUSL" = 0 ] || return 1
  [ -n "$NODE_ARCH" ] || return 1
  local prefix="${BYTGON_NODE_PREFIX:-/usr/local}"
  [ "$SOY_ROOT" = 1 ] || prefix="${BYTGON_NODE_PREFIX:-$HOME/.local}"
  local idx="https://nodejs.org/dist/latest-v${NODE_QUIERO}.x"
  local sums fichero sha tmp
  sums="$(curl -fsSL --max-time 30 "$idx/SHASUMS256.txt" 2>/dev/null)" || { nota "no pude leer $idx/SHASUMS256.txt"; return 1; }
  fichero="$(printf '%s\n' "$sums" | grep -Eo "node-v${NODE_QUIERO}\.[0-9]+\.[0-9]+-linux-${NODE_ARCH}\.tar\.gz" | head -n1)"
  [ -n "$fichero" ] || { nota "no hay tarball para linux-$NODE_ARCH"; return 1; }
  sha="$(printf '%s\n' "$sums" | grep " $fichero\$" | awk '{print $1}')"
  tmp="$(mktemp -d 2>/dev/null || echo /tmp/bytgon-node.$$)"; mkdir -p "$tmp"
  nota "descargando $fichero (~50 MB)…"
  curl -fL --retry 3 --max-time 600 -o "$tmp/$fichero" "$idx/$fichero" 2>/dev/null || { rm -rf "$tmp"; nota "descarga fallida"; return 1; }
  if tiene sha256sum && [ -n "$sha" ]; then
    (cd "$tmp" && echo "$sha  $fichero" | sha256sum -c --quiet - >/dev/null 2>&1) || { rm -rf "$tmp"; nota "checksum incorrecto"; return 1; }
  fi
  mkdir -p "$prefix" || { rm -rf "$tmp"; return 1; }
  tar -xzf "$tmp/$fichero" -C "$prefix" --strip-components=1 \
      --exclude='*/CHANGELOG.md' --exclude='*/README.md' --exclude='*/LICENSE' 2>/dev/null || { rm -rf "$tmp"; nota "no pude extraer en $prefix"; return 1; }
  rm -rf "$tmp"
  export PATH="$prefix/bin:$PATH"
  hash -r 2>/dev/null || true
  [ -x "$prefix/bin/node" ] && [ -e "$prefix/bin/npm" ] || return 1
  ok "Node $("$prefix/bin/node" -v) + npm $("$prefix/bin/npm" -v 2>/dev/null) instalados en $prefix (tarball oficial)"
  return 0
}
instalar_node_nodesource(){
  [ "$SOY_ROOT" = 1 ] || return 1
  case "$PKG" in
    apt) curl -fsSL --max-time 60 "https://deb.nodesource.com/setup_${NODE_QUIERO}.x" 2>/dev/null | bash - </dev/null >/dev/null 2>&1 \
           && apt-get install -y -qq nodejs </dev/null >/dev/null 2>&1 ;;
    dnf|yum) curl -fsSL --max-time 60 "https://rpm.nodesource.com/setup_${NODE_QUIERO}.x" 2>/dev/null | bash - </dev/null >/dev/null 2>&1 \
           && $PKG install -y -q nodejs </dev/null >/dev/null 2>&1 ;;
    *) return 1 ;;
  esac
}
instalar_node_distro(){
  [ "$SOY_ROOT" = 1 ] || return 1
  case "$PKG" in
    apt) instalar_paquetes nodejs npm ;;
    dnf|yum) instalar_paquetes nodejs npm ;;
    apk) instalar_paquetes nodejs npm ;;
    zypper) instalar_paquetes "nodejs${NODE_QUIERO}" "npm${NODE_QUIERO}" || instalar_paquetes nodejs npm ;;
    pacman) instalar_paquetes nodejs npm ;;
    *) return 1 ;;
  esac
}
if necesita_node; then
  if tiene node && ! tiene npm; then
    nota "hay Node $(node -v) pero NO hay npm (típico de «apt install nodejs» en Ubuntu/Debian) → instalo Node $NODE_QUIERO completo"
  elif tiene node; then
    nota "Node $(node -v) es antiguo → instalo Node $NODE_QUIERO"
  else
    nota "no hay Node → instalo Node $NODE_QUIERO + npm"
  fi
  instalar_node_tarball || { nota "probando NodeSource…"; instalar_node_nodesource; } || true
  verificar_node || { nota "probando los paquetes de la distro…"; instalar_node_distro; } || true
  verificar_node || {
    # último recurso: acepta Node 18 + npm si existen (funciona, aunque sea viejo)
    hash -r 2>/dev/null || true
    if tiene node && tiene npm && [ "$(node_mayor)" -ge 18 ]; then
      aviso "sigo con Node $(node -v) (viejo pero funcional). Recomendado: Node $NODE_QUIERO."
    else
      fallo "No he podido instalar Node $NODE_QUIERO + npm. A mano (Debian/Ubuntu):  curl -fsSL https://deb.nodesource.com/setup_${NODE_QUIERO}.x | sudo bash - && sudo apt-get install -y nodejs   — y vuelve a ejecutar este instalador."
    fi
  }
fi
NODE_BIN="$(command -v node)"; NPM_BIN="$(command -v npm || true)"
ok "Node $(node -v) en $NODE_BIN · npm $(npm -v 2>/dev/null || echo '?')"

# ────────────────────────── dependencias ──────────────────────────
titulo "Dependencias (ffmpeg-static, ffprobe-static — solo para el estudio de vídeo)"
if [ "$CON_NPM" = 0 ]; then
  nota "saltado (--sin-npm)"
elif [ -d node_modules/ffmpeg-static ] && [ -d node_modules/ffprobe-static ]; then
  ok "node_modules ya está completo"
elif [ -n "$NPM_BIN" ]; then
  nota "npm install… (puede tardar un minuto; si tu red bloquea GitHub, sigo sin ellas)"
  if npm install --omit=dev --no-audit --no-fund --loglevel=error </dev/null >/dev/null 2>&1; then
    ok "dependencias instaladas"
  elif npm install --omit=dev --no-audit --no-fund --ignore-scripts --loglevel=error </dev/null >/dev/null 2>&1; then
    aviso "instaladas sin descargar los binarios de ffmpeg (red). El vídeo usará el ffmpeg del sistema: apt install ffmpeg"
  else
    aviso "npm install falló — Bytgon arranca igual (solo el estudio de vídeo necesita ffmpeg). Reintenta luego: npm install"
  fi
else
  aviso "sin npm: sigo sin dependencias (solo afecta al estudio de vídeo)"
fi

# ────────────────────────── comprobación + .env + carpetas ──────────────────────────
titulo "Comprobación del corazón"
node --check server.js 2>/dev/null || fallo "server.js no pasa node --check con Node $(node -v). La semilla está dañada o Node es demasiado viejo."
ok "server.js ✓"

aleatorio(){ if tiene openssl; then openssl rand -hex 16 2>/dev/null; else head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n'; fi; }
asegura_env(){   # asegura_env CLAVE VALOR → añade solo si no existe (jamás pisa)
  grep -qs "^$1=" .env 2>/dev/null && return 0
  printf '%s=%s\n' "$1" "$2" >> .env
}
[ -f .env ] || { printf '# 🐲 Bytgon — variables de entorno (creado por el instalador v%s el %s)\n' "$VERSION_INSTALADOR" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > .env; }
asegura_env PORT "$PUERTO"
asegura_env SETUP_TOKEN "$(aleatorio)"
chmod 600 .env 2>/dev/null || true
SETUP_TOKEN_VAL="$(grep '^SETUP_TOKEN=' .env | head -n1 | cut -d= -f2- | tr -d '"'"'" )"
mkdir -p memory data history .bytgon-sync 2>/dev/null || true
ok ".env listo (con tu pase de instalación: solo quien lo traiga podrá crear el acceso de dueño)"

# ────────────────────────── modo --probar ──────────────────────────
if [ "$MODO" = "probar" ]; then
  decir "Arrancando Bytgon en primer plano (Ctrl+C para parar)…"
  nota "en este equipo:      http://localhost:$PUERTO/setup.html"
  nota "desde otro equipo:   http://IP-DE-ESTE-EQUIPO:$PUERTO/setup.html?token=$SETUP_TOKEN_VAL"
  nota "para dejarlo siempre encendido: sudo bash scripts/instalar-bytgon.sh"
  PORT="$PUERTO" BYTGON_PROJECT_ROOT="$RAIZ" exec "$NODE_BIN" server.js
fi

# ────────────────────────── servicio ──────────────────────────
esperar_ping(){   # esperar_ping URL segundos
  local i=0; while [ $i -lt "$2" ]; do
    if curl -fsS --max-time 3 "$1" 2>/dev/null | grep -q '"ok":true'; then return 0; fi
    sleep 1; i=$((i+1))
  done; return 1
}
ARRANQUE="ninguno"
titulo "Bytgon siempre encendido"
if [ "$CON_SERVICIO" = 0 ]; then
  nota "saltado (--sin-servicio)"
elif [ "$SOY_ROOT" = 1 ] && [ "$HAY_SYSTEMD" = 1 ]; then
  UNIT=/etc/systemd/system/bytgon.service
  cat > "$UNIT" <<UNIDAD
# Generado por scripts/instalar-bytgon.sh v$VERSION_INSTALADOR — $(date -u +%Y-%m-%dT%H:%M:%SZ)
[Unit]
Description=Bytgon SuperAgente (autoalojado)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$RAIZ
EnvironmentFile=-$RAIZ/.env
Environment=PORT=$PUERTO
Environment=BYTGON_PROJECT_ROOT=$RAIZ
ExecStart=$NODE_BIN $RAIZ/server.js
Restart=always
RestartSec=3
# root: Bytgon administra nginx/HTTPS de sus dominios él solo
User=root
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
UNIDAD
  systemctl daemon-reload
  systemctl enable bytgon >/dev/null 2>&1 || true
  systemctl restart bytgon
  if esperar_ping "http://127.0.0.1:$PUERTO/api/ping" 45; then
    ok "servicio bytgon ACTIVO y respondiendo en 127.0.0.1:$PUERTO"
    ARRANQUE="systemd"
  else
    aviso "el servicio no responde todavía. Últimas líneas del registro:"
    journalctl -u bytgon -n 25 --no-pager 2>/dev/null | sed 's/^/     /' || true
    if tiene ss && ss -ltn 2>/dev/null | grep -q ":$PUERTO "; then aviso "el puerto $PUERTO está ocupado por otro proceso: usa --puerto 4100"; fi
    fallo "Bytgon no arrancó. Mira: journalctl -u bytgon -f"
  fi
else
  # sin systemd (contenedor, WSL, usuario sin root): segundo plano con nohup
  PIDF=".bytgon-sync/bytgon.pid"
  if [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF" 2>/dev/null)" 2>/dev/null; then kill "$(cat "$PIDF")" 2>/dev/null || true; sleep 1; fi
  PORT="$PUERTO" BYTGON_PROJECT_ROOT="$RAIZ" nohup "$NODE_BIN" server.js > .bytgon-sync/bytgon.log 2>&1 </dev/null &
  echo $! > "$PIDF"
  if esperar_ping "http://127.0.0.1:$PUERTO/api/ping" 45; then
    ok "Bytgon corriendo en segundo plano (pid $(cat "$PIDF"); log: .bytgon-sync/bytgon.log)"
    [ "$HAY_SYSTEMD" = 1 ] || nota "sin systemd en esta máquina: para que arranque solo tras reiniciar, ejecuta este instalador de nuevo al encender"
    ARRANQUE="nohup"
  else
    tail -n 25 .bytgon-sync/bytgon.log 2>/dev/null | sed 's/^/     /' || true
    fallo "Bytgon no arrancó (mira .bytgon-sync/bytgon.log)"
  fi
fi

# ────────────────────────── nginx :80 ──────────────────────────
NGINX_OK=0
titulo "Puerta de entrada (nginx en el puerto 80)"
if [ "$CON_NGINX" = 0 ] || [ "$SOY_ROOT" = 0 ]; then
  nota "saltado → Bytgon responde directo en el puerto $PUERTO"
else
  tiene nginx || { nota "instalando nginx…"; instalar_paquetes nginx || true; }
  if ! tiene nginx; then
    aviso "no pude instalar nginx: entra por http://TU-IP:$PUERTO/ (abre ese puerto en el firewall)"
  else
    if [ -d /etc/nginx/sites-enabled ]; then
      NCONF=/etc/nginx/sites-available/bytgon.conf; NLINK=/etc/nginx/sites-enabled/bytgon.conf
    else
      mkdir -p /etc/nginx/conf.d; NCONF=/etc/nginx/conf.d/bytgon.conf; NLINK=""
    fi
    NPREV=""; [ -f "$NCONF" ] && NPREV="$(cat "$NCONF")"
    cat > "$NCONF" <<NGX
# Generado por scripts/instalar-bytgon.sh v$VERSION_INSTALADOR — puerta de entrada de Bytgon.
# Todo (web + /api) va al Node de Bytgon en 127.0.0.1:$PUERTO. Los dominios y
# el HTTPS los gestiona el propio Bytgon (lib/domain-auto.js) en otros archivos.
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    client_max_body_size 200m;

    location /.well-known/acme-challenge/ { root /var/www/html; }

    # bytgon-secure — jamás servir secretos como estático
    location ~ /\.(?!well-known/acme-challenge/) { deny all; }
    location ~* \.(env|pem|key|sqlite|db)\$ { deny all; }

    location / {
        proxy_pass http://127.0.0.1:$PUERTO;
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host  \$host;
        proxy_set_header Upgrade           \$http_upgrade;
        proxy_set_header Connection        "upgrade";
        proxy_read_timeout 600s;
        proxy_buffering off;
        proxy_cache off;
    }
}
NGX
    [ -n "$NLINK" ] && ln -sfn "$NCONF" "$NLINK"
    # la página «Welcome to nginx» de serie compite por default_server → fuera
    [ -L /etc/nginx/sites-enabled/default ] && rm -f /etc/nginx/sites-enabled/default
    mkdir -p /var/www/html 2>/dev/null || true
    NT="$(nginx -t 2>&1)"
    if printf '%s' "$NT" | grep -qi 'duplicate default server'; then
      # RHEL/Alma/Rocky: nginx.conf trae su propio default_server en :80 → se lo quitamos (con copia)
      if [ -f /etc/nginx/nginx.conf ] && grep -q 'default_server' /etc/nginx/nginx.conf; then
        cp -n /etc/nginx/nginx.conf /etc/nginx/nginx.conf.antes-de-bytgon 2>/dev/null || true
        sed -i 's/\(listen[^;]*\) default_server/\1/' /etc/nginx/nginx.conf
        NT="$(nginx -t 2>&1)"
      fi
    fi
    if printf '%s' "$NT" | grep -q 'syntax is ok'; then
      if [ "$HAY_SYSTEMD" = 1 ]; then systemctl enable nginx >/dev/null 2>&1 || true; systemctl restart nginx 2>/dev/null || nginx -s reload 2>/dev/null || nginx 2>/dev/null || true
      else nginx -s reload 2>/dev/null || nginx 2>/dev/null || true; fi
      if esperar_ping "http://127.0.0.1/api/ping" 15; then
        ok "nginx sirve Bytgon en el puerto 80 (http://TU-IP/ abre directo)"; NGINX_OK=1
        # reinicio suave para que Bytgon vea nginx y active https://IP/ (autofirmado) enseguida
        [ "$ARRANQUE" = "systemd" ] && { systemctl restart bytgon; esperar_ping "http://127.0.0.1:$PUERTO/api/ping" 45 >/dev/null || true; }
      else
        aviso "nginx cargó pero no responde en :80 (¿otro servicio ocupa el puerto 80?). Bytgon sigue en el puerto $PUERTO"
      fi
    else
      aviso "nginx -t falló; restauro la configuración anterior. Detalle:"; printf '%s\n' "$NT" | sed 's/^/     /'
      if [ -n "$NPREV" ]; then printf '%s\n' "$NPREV" > "$NCONF"; else rm -f "$NCONF" "$NLINK"; fi
      nginx -s reload 2>/dev/null || true
    fi
    # certbot para cuando llegue un dominio (Bytgon lo usa solo); no bloquea
    if ! tiene certbot; then
      case "$PKG" in apt) instalar_paquetes certbot python3-certbot-nginx || true ;; dnf|yum) instalar_paquetes certbot python3-certbot-nginx || true ;; esac
    fi
  fi
fi

# ────────────────────────── firewall ──────────────────────────
titulo "Firewall"
if [ "$CON_FIREWALL" = 0 ] || [ "$SOY_ROOT" = 0 ]; then
  nota "saltado"
elif tiene ufw && ufw status 2>/dev/null | grep -q 'Status: active'; then
  ufw allow 22/tcp >/dev/null 2>&1 || true
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  [ "$NGINX_OK" = 1 ] || ufw allow "$PUERTO/tcp" >/dev/null 2>&1 || true
  ok "ufw: puertos 80 y 443 abiertos (SSH intacto)"
elif tiene firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-service=http >/dev/null 2>&1 || true
  firewall-cmd --permanent --add-service=https >/dev/null 2>&1 || true
  [ "$NGINX_OK" = 1 ] || firewall-cmd --permanent --add-port="$PUERTO/tcp" >/dev/null 2>&1 || true
  firewall-cmd --reload >/dev/null 2>&1 || true
  ok "firewalld: http y https abiertos"
else
  ok "sin firewall local activo (si tu proveedor tiene firewall en su panel, abre el puerto 80 y 443)"
fi

# ────────────────────────── IP pública y comprobación ──────────────────────────
titulo "¿Dónde vive?"
IP_PUB="${PUBLIC_IP:-}"
for u in "https://api.ipify.org" "https://ifconfig.me/ip" "https://icanhazip.com"; do
  [ -n "$IP_PUB" ] && break
  IP_PUB="$(curl -4 -fsS --max-time 5 "$u" 2>/dev/null | tr -d ' \n\r')"
  printf '%s' "$IP_PUB" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' || IP_PUB=""
done
if [ -z "$IP_PUB" ]; then
  for ip in $(hostname -I 2>/dev/null || ip -4 -o addr show 2>/dev/null | awk '{print $4}' | cut -d/ -f1); do
    printf '%s' "$ip" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' || continue
    printf '%s' "$ip" | grep -Eq '^(10\.|127\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.)' && { [ -z "${IP_PRIV:-}" ] && IP_PRIV="$ip"; continue; }
    IP_PUB="$ip"; break
  done
fi
[ -n "$IP_PUB" ] || IP_PUB="${IP_PRIV:-127.0.0.1}"
if [ "$NGINX_OK" = 1 ]; then URL="http://$IP_PUB/"; URL_HTTPS="https://$IP_PUB/"; else URL="http://$IP_PUB:$PUERTO/"; URL_HTTPS=""; fi
[ -n "$DOMINIO" ] && URL_DOM="http://$DOMINIO/" || URL_DOM=""
SETUP_URL="${URL}setup.html?token=$SETUP_TOKEN_VAL"
FUERA="no comprobado"
if [ "$IP_PUB" != "127.0.0.1" ] && [ "${IP_PUB}" != "${IP_PRIV:-}" ]; then
  if curl -fsS --max-time 8 "${URL}api/ping" 2>/dev/null | grep -q '"ok":true'; then FUERA="sí"; else FUERA="no (¿firewall del proveedor?)"; fi
fi

# dominio opcional (v172 · por INTENCIÓN): se ASIGNA en el registro de dominios de Bytgon
# (/var/lib/bytgon/domains.json) — ya no se «pide» enviando una cabecera Host. Si otro vhost
# de este servidor ya sirve ese dominio, Bytgon se niega y lo dice (nunca captura webs ajenas).
if [ -n "$DOMINIO" ] && [ "$ARRANQUE" != "ninguno" ] && [ "$SOY_ROOT" = 1 ]; then
  if SALIDA_DOM="$(bash scripts/bytgon-domain.sh assign "$DOMINIO" --by installer --puerto "$PUERTO" --dir "$RAIZ" 2>&1)"; then
    ok "dominio $DOMINIO asignado a Bytgon: vhost listo y HTTPS real en ~1 min (si el DNS ya apunta a $IP_PUB)"
  else
    aviso "no pude asignar $DOMINIO: $(printf '%s' "$SALIDA_DOM" | tail -n 2 | tr '\n' ' ')"
    nota "si otra web de este servidor ya usa ese dominio, Bytgon no lo toca: elige otro (p. ej. bytgon.$DOMINIO) o decide en Setup → 🌐"
  fi
fi

# resumen para el instalador web (/api/setup-status lo lee) — privado (lleva el pase)
cat > .bytgon-sync/instalacion.json <<JSON
{
  "instalador": $VERSION_INSTALADOR,
  "fecha": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "dir": "$RAIZ",
  "os": "$OS_NOMBRE",
  "node": "$(node -v)",
  "npm": "$(npm -v 2>/dev/null || echo '')",
  "puerto": $PUERTO,
  "arranque": "$ARRANQUE",
  "nginx": $NGINX_OK,
  "ip": "$IP_PUB",
  "url": "$URL",
  "url_https": "$URL_HTTPS",
  "url_dominio": "$URL_DOM",
  "setup_url": "$SETUP_URL",
  "accesible_desde_fuera": "$FUERA"
}
JSON
chmod 600 .bytgon-sync/instalacion.json 2>/dev/null || true

# aviso a la central que sembró esta semilla (si vino con ticket) — nunca bloquea
if [ -n "${BYTGON_CENTRAL:-}" ] && [ -n "${BYTGON_TICKET:-}" ]; then
  curl -fsS --max-time 8 -X POST "${BYTGON_CENTRAL%/}/api/replica?action=plantar-listo&t=${BYTGON_TICKET}" \
    -H 'content-type: application/json' \
    -d "{\"url\":\"$URL\",\"ip\":\"$IP_PUB\",\"node\":\"$(node -v)\",\"instalador\":$VERSION_INSTALADOR,\"nginx\":$NGINX_OK}" >/dev/null 2>&1 || true
fi

# ────────────────────────── el cartel final ──────────────────────────
printf '\n%s' "$C2"
cat <<CARTEL
══════════════════════════════════════════════════════════════════
   🐲  BYTGON YA VIVE EN ESTE SERVIDOR
══════════════════════════════════════════════════════════════════
CARTEL
printf '%s' "$C0"
# v222 — UN enlace: lleva el pase de instalación, y sin él nadie de fuera puede crear el acceso de dueño
printf '\n   Abre ESTE enlace en tu navegador (lleva tu pase de instalación: es solo tuyo):\n\n   %s%s%s\n' "$C1" "$SETUP_URL" "$C0"
printf '\n   1 · Escribe tu correo (y, si quieres, una contraseña) → «Crear mi acceso y entrar»\n'
printf '   2 · Ya estás dentro. La IA y todo lo demás se conectan después, desde el panel.\n'
printf '\n   ¿Pierdes el enlace? En este servidor:  sudo bash scripts/instalar-bytgon.sh --enlace\n'
[ -n "$URL_DOM" ] && printf '   Con tu dominio:         %ssetup.html?token=…   (el mismo pase; HTTPS real solo, en ~1 min)\n' "$URL_DOM"
[ -n "$URL_HTTPS" ] && printf '   Cifrado y con micrófono: %ssetup.html?token=…   (certificado del propio servidor: acepta el aviso una vez)\n' "$URL_HTTPS"
printf '   Después, la dirección de todos los días:  %s\n' "$URL"
printf '\n   Accesible desde fuera: %s\n' "$FUERA"
case "$ARRANQUE" in
  systemd) printf '   Servicio: systemctl status bytgon · registro: journalctl -u bytgon -f · reiniciar: systemctl restart bytgon\n' ;;
  nohup)   printf '   Proceso: pid %s · registro: .bytgon-sync/bytgon.log\n' "$(cat .bytgon-sync/bytgon.pid 2>/dev/null)" ;;
esac
printf '   Dominio propio: apunta el DNS a %s y abre http://tudominio/ — Bytgon crea el HTTPS solo.\n' "$IP_PUB"
printf '   Mucho amor y muchas bendiciones. 💛\n\n'
# líneas legibles por máquina (las usa 🌱 Plantar de la central)
echo "BYTGON_URL=$URL"
echo "BYTGON_SETUP_URL=$SETUP_URL"
[ -n "$URL_HTTPS" ] && echo "BYTGON_HTTPS_URL=$URL_HTTPS"
exit 0

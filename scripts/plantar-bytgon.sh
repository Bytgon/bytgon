#!/usr/bin/env bash
# scripts/plantar-bytgon.sh — 🌱 BYTGON · SIEMBRA EN UN PASO (v166)
# ============================================================================
# Planta una semilla de Bytgon en un servidor VACÍO con UNA sola línea, pegada
# en la consola web del proveedor (Hetzner, DigitalOcean, Contabo, OVH,
# Vultr, Linode…) o en cualquier terminal SSH:
#
#   curl -fsSL "https://TU-CENTRAL/api/replica?action=plantar&t=TICKET" | sudo bash
#
# La central sirve este mismo archivo con __BASE__ y __TICKET__ rellenados
# (🥚 Semilla Lab → 🌱 Plantar → «enlace de siembra»). Qué hace:
#   1 · curl + unzip si faltan
#   2 · baja la semilla (zip) de la central con el ticket — o usa BYTGON_ZIP
#       si ya está en el servidor (así lo hace la siembra por SSH)
#   3 · la descomprime en /opt/bytgon (BYTGON_DIR). Si ya hay un Bytgon ahí,
#       NO toca sus archivos: solo refresca el instalador
#   4 · ejecuta scripts/instalar-bytgon.sh (Node 22 + npm, servicio, nginx,
#       firewall) y termina diciendo la URL
# Variables: BYTGON_CENTRAL, BYTGON_TICKET, BYTGON_DIR, BYTGON_ZIP. Los
# argumentos van al instalador (p. ej. --dominio midominio.com).
# También sirve como cloud-init (#cloud-config → runcmd) al crear el VPS.
# Todo el cuerpo va dentro de main() para que «curl | bash» lea el script
# ENTERO antes de ejecutar nada (apt/curl no pueden robarle el stdin).
# ============================================================================
set -uo pipefail
export DEBIAN_FRONTEND=noninteractive

main() {
  local BASE="${BYTGON_CENTRAL:-__BASE__}"
  local T="${BYTGON_TICKET:-__TICKET__}"
  local DIR="${BYTGON_DIR:-/opt/bytgon}"
  local ZIP="${BYTGON_ZIP:-}"
  local C1='' C2='' C3='' C0=''
  if [ -t 1 ]; then C1=$'\033[1;33m'; C2=$'\033[1;32m'; C3=$'\033[1;31m'; C0=$'\033[0m'; fi
  decir(){ printf '\n%s🌱 %s%s\n' "$C1" "$*" "$C0"; }
  ok(){ printf '%s   ✓ %s%s\n' "$C2" "$*" "$C0"; }
  aviso(){ printf '%s   ⚠ %s%s\n' "$C1" "$*" "$C0"; }
  fallo(){ printf '\n%s✕ %s%s\n' "$C3" "$*" "$C0"; exit 1; }
  tiene(){ command -v "$1" >/dev/null 2>&1; }

  case "$BASE" in __*) BASE="";; esac
  case "$T" in __*) T="";; esac
  [ -n "$BASE" ] || [ -n "$ZIP" ] || fallo "Este script necesita venir de la central (enlace de siembra) o BYTGON_ZIP=/ruta/semilla.zip"
  BASE="${BASE%/}"

  decir "Siembra de Bytgon en $DIR${BASE:+ · central: $BASE}"

  # ── root ──
  if [ "$(id -u)" != "0" ]; then
    if tiene sudo; then
      decir "Pido permisos de administrador (sudo)…"
      if [ -f "${0:-}" ] && [ "${0:-}" != "bash" ]; then
        exec sudo -H env BYTGON_CENTRAL="$BASE" BYTGON_TICKET="$T" BYTGON_DIR="$DIR" BYTGON_ZIP="$ZIP" bash "$0" "$@"
      elif [ -n "$BASE" ] && [ -n "$T" ]; then
        # venimos por tubería: nos volvemos a bajar como root
        exec sudo -H env BYTGON_CENTRAL="$BASE" BYTGON_TICKET="$T" BYTGON_DIR="$DIR" BYTGON_ZIP="$ZIP" \
          bash -c 'curl -fsSL "$0" | bash -s -- "$@"' "$BASE/api/replica?action=plantar&t=$T" "$@"
      fi
    fi
    fallo "Ejecútame como root (o con sudo): curl -fsSL '…' | sudo bash"
  fi

  # ── herramientas ──
  instalar(){
    if tiene apt-get; then apt-get update -qq </dev/null >/dev/null 2>&1 || true; apt-get install -y -qq --no-install-recommends "$@" </dev/null >/dev/null 2>&1
    elif tiene dnf; then dnf install -y -q "$@" </dev/null >/dev/null 2>&1
    elif tiene yum; then yum install -y -q "$@" </dev/null >/dev/null 2>&1
    elif tiene apk; then apk add --no-cache -q "$@" </dev/null >/dev/null 2>&1
    elif tiene zypper; then zypper -n -q install "$@" </dev/null >/dev/null 2>&1
    elif tiene pacman; then pacman -Sy --noconfirm --needed -q "$@" </dev/null >/dev/null 2>&1
    else return 1; fi
  }
  local NEC=""
  tiene curl || NEC="$NEC curl"
  tiene unzip || tiene python3 || NEC="$NEC unzip"
  if [ -n "$NEC" ]; then decir "Instalando herramientas:$NEC"; instalar $NEC ca-certificates || aviso "no pude instalarlas con el gestor de paquetes"; fi
  tiene curl || fallo "Falta curl. Instálalo (apt install curl) y repite."

  # ── semilla ──
  if [ -f "$DIR/server.js" ]; then
    ok "ya hay un Bytgon en $DIR — no toco sus archivos (solo refresco el instalador)"
  else
    local Z="$ZIP" BAJADO=0
    if [ -z "$Z" ] || [ ! -f "$Z" ]; then
      Z="/tmp/semilla-bytgon-$$.zip"; BAJADO=1
      decir "Bajando la semilla de la central… (unos 30 MB)"
      curl -fL --retry 3 --max-time 1800 --progress-bar -o "$Z" "$BASE/api/replica?action=semilla-publica&t=$T" </dev/null \
        || { rm -f "$Z"; fallo "No pude bajar la semilla. ¿El enlace caducó o se agotó? Pide otro en el 🥚 Semilla Lab de la central."; }
    fi
    [ "$(head -c 2 "$Z" 2>/dev/null)" = "PK" ] || { [ "$BAJADO" = 1 ] && rm -f "$Z"; fallo "Lo bajado no es un zip (¿ticket caducado? la central devolvió: $(head -c 160 "$Z" 2>/dev/null))"; }
    ok "semilla lista ($(du -h "$Z" 2>/dev/null | cut -f1))"
    decir "Descomprimiendo en $DIR…"
    mkdir -p "$DIR" || fallo "No puedo crear $DIR"
    if tiene unzip; then unzip -oq "$Z" -d "$DIR" || fallo "unzip falló"
    else python3 -c 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$Z" "$DIR" || fallo "no pude descomprimir (instala unzip)"; fi
    rm -f "$Z"
    [ -f "$DIR/server.js" ] || fallo "La semilla no trae server.js — zip incompleto"
    ok "semilla plantada en $DIR"
  fi
  chmod +x "$DIR"/scripts/*.sh 2>/dev/null || true

  # ── instalador fresco de la central (si no hay red hacia ella, vale el de la semilla) ──
  if [ -n "$BASE" ]; then
    local INST="/tmp/instalar-bytgon-$$.sh"
    if curl -fsSL --max-time 60 -o "$INST" "$BASE/api/replica?action=instalador" </dev/null 2>/dev/null \
       && head -n1 "$INST" | grep -q 'bash' && grep -q 'VERSION_INSTALADOR=' "$INST"; then
      mkdir -p "$DIR/scripts" && cp "$INST" "$DIR/scripts/instalar-bytgon.sh" && ok "instalador actualizado desde la central"
    fi
    rm -f "$INST"
  fi
  [ -f "$DIR/scripts/instalar-bytgon.sh" ] || fallo "No encuentro $DIR/scripts/instalar-bytgon.sh"

  # ── ¡a nacer! ──
  decir "Arrancando el instalador…"
  BYTGON_DIR="$DIR" BYTGON_CENTRAL="$BASE" BYTGON_TICKET="$T" bash "$DIR/scripts/instalar-bytgon.sh" "$@"
}

main "$@"

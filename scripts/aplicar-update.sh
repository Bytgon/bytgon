#!/usr/bin/env bash
# scripts/aplicar-update.sh — 🚀 el último tramo de una actualización (v170)
# ============================================================================
# Lo lanza lib/updater.js DESACOPLADO del servicio (systemd-run o setsid) cuando
# los archivos nuevos ya están copiados y la copia de seguridad hecha:
#   1 · reinicia Bytgon (systemctl restart bytgon si la unidad es la de ESTA raíz;
#       si no, el proceso nohup del instalador: .bytgon-sync/bytgon.pid)
#   2 · espera /api/ping hasta 90 s
#   3 · si no responde: restaura la copia de seguridad
#       (.bytgon-sync/backup/update-<version>/files.txt) y reinicia otra vez
#   4 · escribe .bytgon-sync/update-result.json {version, ok, stage, error, at}
#
#   uso: aplicar-update.sh <version> [--sin-revertir] [--sin-reinicio]
#   env: BYTGON_PROJECT_ROOT (raíz; por defecto la carpeta padre del script)
#        BYTGON_PORT (por defecto PORT del .env o 4000)
#        BYTGON_UPDATE_WAIT (segundos de espera del ping; por defecto 90)
#        BYTGON_UPDATE_NO_RESTART=1 (= --sin-reinicio: no reinicia, solo comprueba)
# Registro: .bytgon-sync/update-<version>.log
# ============================================================================
set -u

VERSION="${1:-}"; shift || true
SIN_REVERTIR=0; SIN_REINICIO="${BYTGON_UPDATE_NO_RESTART:-0}"
for a in "$@"; do
  case "$a" in
    --sin-revertir) SIN_REVERTIR=1 ;;
    --sin-reinicio) SIN_REINICIO=1 ;;
  esac
done
case "$VERSION" in
  ''|*[!0-9.]*) echo "uso: aplicar-update.sh <version> [--sin-revertir] [--sin-reinicio]" >&2; exit 2 ;;
esac

AQUI="$(cd "$(dirname "$0")" && pwd)"
RAIZ="${BYTGON_PROJECT_ROOT:-$(dirname "$AQUI")}"
RAIZ="$(cd "$RAIZ" 2>/dev/null && pwd -P)" || { echo "raíz no válida" >&2; exit 2; }
cd "$RAIZ" || exit 2
PUERTO="${BYTGON_PORT:-}"
if [ -z "$PUERTO" ] && [ -f .env ]; then PUERTO="$(grep -E '^PORT=' .env | head -n1 | cut -d= -f2- | tr -d "\"'" )"; fi
PUERTO="${PUERTO:-4000}"
ESPERA="${BYTGON_UPDATE_WAIT:-90}"
BK=".bytgon-sync/backup/update-$VERSION"
RESULT=".bytgon-sync/update-result.json"
LOG=".bytgon-sync/update-$VERSION.log"
mkdir -p .bytgon-sync 2>/dev/null || true
MODO="ninguno"

log(){ printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$LOG" >&2; }
json_str(){ printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr '\n' ' ' | cut -c1-400; }
# escribir_resultado <ok|false|null> <stage> <error> [extra-json-fields]
escribir_resultado(){
  local ok="$1" stage="$2" error="$3" extra="${4:-}"
  local err_json="null"; [ -n "$error" ] && err_json="\"$(json_str "$error")\""
  local tmp="$RESULT.tmp.$$"
  printf '{\n  "version": "%s",\n  "ok": %s,\n  "stage": "%s",\n  "error": %s,\n  "restart": "%s",\n  "port": %s%s,\n  "at": "%s"\n}\n' \
    "$VERSION" "$ok" "$stage" "$err_json" "$MODO" "$PUERTO" "$extra" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$tmp" && mv -f "$tmp" "$RESULT"
}

tiene(){ command -v "$1" >/dev/null 2>&1; }
unidad_es_esta_raiz(){
  tiene systemctl && [ -d /run/systemd/system ] || return 1
  local t; t="$(systemctl show bytgon -p LoadState -p ExecStart -p WorkingDirectory 2>/dev/null)" || return 1
  printf '%s' "$t" | grep -q 'LoadState=loaded' || return 1
  printf '%s' "$t" | grep -qF "$RAIZ/server.js" && return 0
  printf '%s' "$t" | grep -qF "WorkingDirectory=$RAIZ" && return 0
  return 1
}
node_bin(){ if [ -n "${NODE_BIN:-}" ] && [ -x "$NODE_BIN" ]; then printf '%s' "$NODE_BIN"; elif tiene node; then command -v node; else printf '%s' /usr/bin/node; fi; }

reiniciar(){
  if [ "$SIN_REINICIO" = 1 ]; then MODO="sin-reinicio"; log "modo sin reinicio: no toco el proceso"; return 0; fi
  if [ "$(id -u)" = 0 ] && unidad_es_esta_raiz; then
    MODO="systemd"; log "systemctl restart bytgon"
    systemctl restart bytgon && return 0
    log "systemctl restart falló"; return 1
  fi
  local PIDF=".bytgon-sync/bytgon.pid"
  if [ -f "$PIDF" ]; then
    MODO="nohup"
    : > .bytgon-sync/reiniciando 2>/dev/null || true     # v271 · «estoy cambiando el proceso»: el vigilante de un contenedor espera
    local pid; pid="$(cat "$PIDF" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && [ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null)" = "$RAIZ" ]; then
      log "parando el proceso $pid (nohup)"; kill "$pid" 2>/dev/null || true
      local i=0; while [ $i -lt 15 ] && kill -0 "$pid" 2>/dev/null; do sleep 1; i=$((i+1)); done
      kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true
    fi
    local NB; NB="$(node_bin)"
    log "arrancando de nuevo con nohup ($NB server.js en :$PUERTO)"
    PORT="$PUERTO" BYTGON_PROJECT_ROOT="$RAIZ" nohup "$NB" server.js >> .bytgon-sync/bytgon.log 2>&1 </dev/null &
    echo $! > "$PIDF"
    rm -f .bytgon-sync/reiniciando 2>/dev/null || true
    return 0
  fi
  MODO="ninguno"; return 1
}

esperar_ping(){   # esperar_ping segundos
  local i=0
  while [ "$i" -lt "$1" ]; do
    if curl -fsS --max-time 3 "http://127.0.0.1:$PUERTO/api/ping" 2>/dev/null | grep -q '"ok":true'; then return 0; fi
    sleep 1; i=$((i+1))
  done
  return 1
}
version_viva(){ curl -fsS --max-time 3 "http://127.0.0.1:$PUERTO/api/update?action=ping" 2>/dev/null | sed -n 's/.*"version":"\([0-9.]*\)".*/\1/p'; }

restaurar(){
  [ -f "$BK/files.txt" ] || { log "no hay copia de seguridad en $BK"; return 1; }
  local n=0 r=0
  while IFS="$(printf '\t')" read -r existed rel; do
    [ -n "$rel" ] || continue
    case "$rel" in /*|*..*) log "ruta rara en la copia, saltada: $rel"; continue ;; esac
    if [ "$existed" = 1 ]; then
      if [ -f "$BK/$rel" ]; then mkdir -p "$(dirname "$RAIZ/$rel")"; cp -p "$BK/$rel" "$RAIZ/$rel.bytgon-upd-tmp" && mv -f "$RAIZ/$rel.bytgon-upd-tmp" "$RAIZ/$rel"; n=$((n+1)); fi
    else
      rm -f "$RAIZ/$rel" 2>/dev/null && r=$((r+1))
    fi
  done < "$BK/files.txt"
  log "restaurados $n archivos, retirados $r nuevos (copia $BK)"
  return 0
}

# ───────────────────────────── main ─────────────────────────────
log "🚀 v$VERSION · raíz $RAIZ · puerto $PUERTO"
escribir_resultado null restarting ""
if ! reiniciar; then
  # v271 · dentro de un contenedor montado a mano, quien reinicia es Docker: se dice con su orden
  if [ -f /.dockerenv ] || grep -qsE 'docker|containerd|kubepods' /proc/1/cgroup 2>/dev/null; then
    log "estoy dentro de un contenedor que no trae el vigilante de Bytgon: los archivos están aplicados; reinicia el contenedor (docker restart <nombre>)"
    escribir_resultado true done "" ', "restarted": false, "container": true, "warning": "los archivos de la versión nueva ya están puestos, pero este Bytgon vive en un contenedor que no sé reiniciar desde dentro: reinícialo tú (docker restart <su nombre>) y quedará actualizado"'
    exit 0
  fi
  log "no sé cómo reiniciar Bytgon aquí (ni unidad systemd de esta raíz ni .bytgon-sync/bytgon.pid): reinícialo a mano"
  escribir_resultado true done "" ', "restarted": false, "warning": "los archivos están aplicados pero no pude reiniciar el servicio: reinícialo a mano (systemctl restart bytgon)"'
  exit 0
fi
escribir_resultado null checking ""
if esperar_ping "$ESPERA"; then
  VIVA="$(version_viva)"
  if [ "$SIN_REINICIO" = 1 ]; then
    escribir_resultado true done "" ', "restarted": false, "live_version": "'"$VIVA"'"'
  elif [ -n "$VIVA" ] && [ "$VIVA" != "$VERSION" ]; then
    log "⚠ responde, pero la versión viva es v$VIVA (¿el servicio ejecuta otra copia? mira: systemctl cat bytgon)"
    escribir_resultado true done "" ', "restarted": true, "live_version": "'"$VIVA"'", "warning": "responde pero la versión viva es v'"$VIVA"'"'
  else
    log "✅ Bytgon v$VERSION responde en :$PUERTO"
    escribir_resultado true done "" ', "restarted": true, "live_version": "'"$VIVA"'"'
  fi
  exit 0
fi

log "✕ /api/ping no responde tras ${ESPERA}s"
if [ "$SIN_REVERTIR" = 1 ]; then
  escribir_resultado false checking "Bytgon no responde tras reiniciar (sin revertir: mira el registro del servicio)"
  exit 1
fi
escribir_resultado null reverting ""
if restaurar; then
  reiniciar || true
  if esperar_ping "$ESPERA"; then
    log "↩ revertido a la versión anterior: responde de nuevo"
    escribir_resultado false reverted "Bytgon no respondió tras actualizar a v$VERSION; se restauró la copia de seguridad y vuelve a funcionar" ', "reverted": true'
  else
    log "✕ tampoco responde tras revertir"
    escribir_resultado false reverted "Bytgon no respondió ni tras revertir: mira journalctl -u bytgon -n 80 (o .bytgon-sync/bytgon.log)" ', "reverted": true'
  fi
else
  escribir_resultado false reverting "no responde y no hay copia de seguridad que restaurar"
fi
exit 1

#!/usr/bin/env bash
# instalar-termux.sh — 🐲 BYTGON EN TU ANDROID, DENTRO DE TERMUX
# =============================================================================================================================
#   1 · Instala Termux desde F-Droid (https://f-droid.org/packages/com.termux/) o desde su GitHub. La versión de Google Play
#       es experimental y va por detrás: no la uses para esto.
#   2 · Abre Termux y pega:
#           curl -fsSL https://bytgon.com/instalar-termux.sh | bash
#
# Qué hace: instala con el gestor de Termux lo que Bytgon necesita (Node.js, Python para la terminal, ffmpeg para vídeo y
# miniaturas) y después hace lo mismo que el instalador de un ordenador: Bytgon en ~/Bytgon, solo para este aparato
# (http://127.0.0.1:4000), con tu pase de instalación, y abre el navegador del teléfono.
#
# Opciones: las de instalar.sh (--huevo, --puerto, --red, --sin-abrir, --sin-nube, --probar…) y además
#   --sin-ffmpeg     no instala ffmpeg (ahorra ~150 MB; sin él no hay vídeo, miniaturas ni conversión de imágenes)
#
# LO QUE NO HAY EN EL TELÉFONO (ver instaladores/LEEME.md): exportar vídeo con navegador (no hay Chromium), modelos locales,
# voz a texto local, control del PC, y Android para el proceso si cierras Termux o el sistema necesita memoria.
# =============================================================================================================================
BYT_I_ORIGEN='__BYTGON_ORIGEN__'
BYT_I_CLAVE='__BYTGON_CLAVE__'
BYT_I_HUEVO='__BYTGON_HUEVO__'
BYT_I_LANG='__BYTGON_LANG__'

principal() {
set -uo pipefail
incr(){ case "$1" in __BYTGON_*) printf '' ;; *) printf '%s' "$1" ;; esac; }
decir(){ printf '\n🐲 %s\n' "$(tr_ "$*")"; }
fallo(){ printf '\n✕ %s\n' "$(tr_ "$*")" >&2; exit 1; }
tiene(){ command -v "$1" >/dev/null 2>&1; }

# idioma: --idioma · BYTGON_IDIOMA · lo que venía en la dirección (?lang=) · el del teléfono (si es español, español; si no, inglés)
idioma_de(){ case "$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z')" in es|es[_.@-]*|esp*|spa*|castellano) printf es ;; en|en[_.@-]*|eng*|ing*) printf en ;; *) printf '' ;; esac; }
IDIOMA="$(idioma_de "${BYTGON_IDIOMA:-}")"
[ -n "$IDIOMA" ] || IDIOMA="$(idioma_de "$(incr "$BYT_I_LANG")")"
if [ -z "$IDIOMA" ]; then IDIOMA="$(idioma_de "$(getprop persist.sys.locale 2>/dev/null || true)")"; [ -n "$IDIOMA" ] || IDIOMA="$(idioma_de "${LC_ALL:-${LANG:-}}")"; [ "$IDIOMA" = es ] || IDIOMA=en; fi
# (las reglas van en una función y no dentro de «$( … )»: el bash 3.2 de macOS no entiende un here-document dentro de una
# sustitución de órdenes —cuenta sus apóstrofos y paréntesis y la cierra donde no es—)
trad_en(){ cat <<'TRAD_EN_FIN'
# >>> TRAD_EN (lo incrusta idiomas/poner-idiomas.py: no editar aquí)
s#^la clave lleva caracteres que no esperaba$#the key contains unexpected characters#
s#^Esto es para Termux (Android). En un ordenador:  \(.*\)$#This is for Termux (Android). On a computer:  \1#
s#^No encuentro «pkg»: ¿es un Termux completo? Instálalo desde F-Droid.$#Cannot find «pkg»: is this a full Termux? Install it from F-Droid.#
s#^Bytgon en Android (Termux) · tu teléfono · #Bytgon on Android (Termux) · your phone · #
s#^Bytgon en Android (Termux) · #Bytgon on Android (Termux) · #
s#^Instalando con el gestor de Termux: \(.*\)$#Installing with Termux's package manager: \1#
s#^   (si Termux pregunta por un archivo de configuración, pulsa Intro para dejar el suyo)$#   (if Termux asks about a configuration file, press Enter to keep its own)#
s#^Termux no ha podido instalar \(.*\). Prueba «pkg update» y vuelve a lanzarme.$#Termux could not install \1. Try «pkg update» and run me again.#
s#^Sigue sin haber Node. Prueba:  pkg install nodejs-lts$#There is still no Node. Try:  pkg install nodejs-lts#
s#^El Node de Termux es demasiado antiguo (\(.*\)). Prueba:  pkg upgrade nodejs-lts$#Termux's Node is too old (\1). Try:  pkg upgrade nodejs-lts#
s#^no puedo crear un archivo temporal$#cannot create a temporary file#
s#^No he podido bajar el instalador de \(.*\) (si las descargas piden clave:  \(.*\)clave=TU-CLAVE).$#Could not download the installer from \1 (if downloads ask for a key:  \2clave=YOUR-KEY).#
s#^El instalador ha llegado incompleto. Vuelve a intentarlo.$#The installer arrived incomplete. Try again.#
s#^   En el teléfono, para que Android no lo pare:$#   On the phone, so that Android does not stop it:#
s#^     · deja la notificación de Termux y pulsa en ella «Acquire wakelock» (o escribe: termux-wake-lock)$#     · keep Termux's notification and tap «Acquire wakelock» on it (or type: termux-wake-lock)#
s#^     · en Ajustes → Batería, quítale a Termux la optimización de batería$#     · in Settings → Battery, turn off battery optimisation for Termux#
s#^     · para que arranque al encender: instala «Termux:Boot» (F-Droid), ábrela una vez y escribe:  \(.*\)$#     · to start it when the phone boots: install «Termux:Boot» (F-Droid), open it once and type:  \1#
# <<< TRAD_EN
TRAD_EN_FIN
}
TRAD_EN="$(trad_en)"
tr_(){ if [ "$IDIOMA" = en ]; then printf '%s' "$1" | sed -e "$TRAD_EN" 2>/dev/null || printf '%s' "$1"; else printf '%s' "$1"; fi; }
ORIGEN="${BYTGON_ORIGEN:-$(incr "$BYT_I_ORIGEN")}"; ORIGEN="${ORIGEN:-https://bytgon.com}"; ORIGEN="${ORIGEN%/}"
CLAVE="${BYTGON_CLAVE:-$(incr "$BYT_I_CLAVE")}"
CON_FFMPEG=1; PROBAR=0; PASAR=()
while [ $# -gt 0 ]; do
  case "$1" in
    --sin-ffmpeg) CON_FFMPEG=0 ;;
    --clave) shift; CLAVE="${1:-}" ;;
    --clave=*) CLAVE="${1#*=}" ;;
    --probar|--comprobar) PROBAR=1; PASAR+=("$1") ;;
    --idioma|--lang) shift; _i="$(idioma_de "${1:-}")"; [ -n "$_i" ] && IDIOMA="$_i" ;;
    --idioma=*|--lang=*) _i="$(idioma_de "${1#*=}")"; [ -n "$_i" ] && IDIOMA="$_i" ;;
    *) PASAR+=("$1") ;;
  esac
  shift
done
case "$CLAVE" in *[!A-Za-z0-9._~-]*) fallo "la clave lleva caracteres que no esperaba" ;; esac
# el huevo que elegiste en la web (…/instalar-termux.sh?huevo=fuego), salvo que aquí digas otro con --huevo o BYTGON_HUEVO
HUEVO_WEB="$(incr "$BYT_I_HUEVO")"; DICE_HUEVO=0
for a in ${PASAR[@]+"${PASAR[@]}"}; do case "$a" in --huevo|--huevo=*) DICE_HUEVO=1 ;; esac; done
case "$HUEVO_WEB" in agua|fuego|tierra|viento) [ "$DICE_HUEVO" = 0 ] && [ -z "${BYTGON_HUEVO:-}" ] && PASAR+=(--huevo "$HUEVO_WEB") ;; esac

case "${PREFIX:-}" in
  *com.termux*) ;;
  *) fallo "Esto es para Termux (Android). En un ordenador:  curl -fsSL $ORIGEN/instalar.sh | bash" ;;
esac
tiene pkg || fallo "No encuentro «pkg»: ¿es un Termux completo? Instálalo desde F-Droid."
decir "Bytgon en Android (Termux) · $(getprop ro.product.model 2>/dev/null || echo 'tu teléfono') · Android $(getprop ro.build.version.release 2>/dev/null || echo '?')"

# qué falta
FALTAN=()
if ! tiene node || [ "$(node -e 'process.stdout.write(String(process.versions.node.split(".")[0]))' 2>/dev/null || echo 0)" -lt 22 ] 2>/dev/null; then
  if tiene node; then FALTAN+=(nodejs); else FALTAN+=(nodejs-lts); fi      # si ya hay un «nodejs» antiguo se actualiza ese (nodejs y nodejs-lts no conviven)
fi
tiene python3 || FALTAN+=(python)
tiene curl || FALTAN+=(curl)
if [ "$CON_FFMPEG" = 1 ] && ! tiene ffmpeg; then FALTAN+=(ffmpeg); fi
if [ "$PROBAR" = 1 ]; then
  echo "TERMUX=si"; echo "PAQUETES_QUE_INSTALARIA=${FALTAN[*]:-ninguno}"
else
  if [ ${#FALTAN[@]} -gt 0 ]; then
    decir "Instalando con el gestor de Termux: ${FALTAN[*]}"
    printf '%s\n' "$(tr_ '   (si Termux pregunta por un archivo de configuración, pulsa Intro para dejar el suyo)')"
    pkg install -y "${FALTAN[@]}" || fallo "Termux no ha podido instalar ${FALTAN[*]}. Prueba «pkg update» y vuelve a lanzarme."
  fi
  tiene node || fallo "Sigue sin haber Node. Prueba:  pkg install nodejs-lts"
  [ "$(node -e 'process.stdout.write(String(process.versions.node.split(".")[0]))')" -ge 22 ] || fallo "El Node de Termux es demasiado antiguo ($(node -v)). Prueba:  pkg upgrade nodejs-lts"
fi

# el resto lo hace el instalador común, en su modo Termux
AQUI=""; [ -f "${BASH_SOURCE[0]:-}" ] && AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd -P)"
if [ -n "$AQUI" ] && [ -f "$AQUI/instalar.sh" ]; then
  exec bash "$AQUI/instalar.sh" --termux --idioma "$IDIOMA" ${CLAVE:+--clave "$CLAVE"} ${PASAR[@]+"${PASAR[@]}"}
fi
T="$(mktemp "${TMPDIR:-/tmp}/bytgon-instalar.XXXXXX")" || fallo "no puedo crear un archivo temporal"
if [ -n "$CLAVE" ]; then curl -fsSL -H "x-bytgon-clave: $CLAVE" -o "$T" "$ORIGEN/instalar.sh?clave=$CLAVE"; else curl -fsSL -o "$T" "$ORIGEN/instalar.sh"; fi \
  || { rm -f "$T"; fallo "No he podido bajar el instalador de $ORIGEN (si las descargas piden clave:  …/instalar-termux.sh?clave=TU-CLAVE)."; }
bash -n "$T" 2>/dev/null || { rm -f "$T"; fallo "El instalador ha llegado incompleto. Vuelve a intentarlo."; }
BYTGON_ORIGEN="$ORIGEN" bash "$T" --termux --idioma "$IDIOMA" ${CLAVE:+--clave "$CLAVE"} ${PASAR[@]+"${PASAR[@]}"}; rc=$?
rm -f "$T"
if [ $rc = 0 ] && [ "$PROBAR" = 0 ]; then
  printf '%s\n' "$(tr_ '   En el teléfono, para que Android no lo pare:')"
  printf '%s\n' "$(tr_ '     · deja la notificación de Termux y pulsa en ella «Acquire wakelock» (o escribe: termux-wake-lock)')"
  printf '%s\n' "$(tr_ '     · en Ajustes → Batería, quítale a Termux la optimización de batería')"
  printf '%s\n\n' "$(tr_ '     · para que arranque al encender: instala «Termux:Boot» (F-Droid), ábrela una vez y escribe:  ~/Bytgon/bytgon arranque si')"
fi
exit $rc
}

principal "$@"

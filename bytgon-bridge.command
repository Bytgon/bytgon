#!/bin/bash
# ============================================================
#  Puente Local de Bytgon · macOS / Linux · doble clic
#  Da a Bytgon el control de ESTE ordenador (no el VPS).
# ============================================================
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  [!] No encuentro Node.js. Instálalo una vez desde https://nodejs.org"
  echo
  read -r -p "  Pulsa Enter para cerrar..." _
  exit 1
fi

echo
echo "  Arrancando el Puente Local de Bytgon…"
echo "  Deja esta ventana ABIERTA mientras uses el control del PC."
echo "  Para cerrarlo: Ctrl+C o cierra la ventana."
echo
node "$(dirname "$0")/bytgon-bridge.cjs"

echo
echo "  El Puente se ha cerrado. Bytgon ya no puede tocar este PC."
read -r -p "  Pulsa Enter para salir..." _

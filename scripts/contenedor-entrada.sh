#!/bin/bash
# scripts/contenedor-entrada.sh — el vigilante de un Bytgon que vive en un contenedor (el mismo que lleva dentro la imagen de
# scripts/otro-bytgon.sh; este archivo se GENERA de él: no editarlo a mano). Úsalo como orden del contenedor en vez de
# «node server.js» y el actualizador podrá reiniciar el servidor sin que el contenedor se caiga.
# El vigilante del contenedor: arranca Bytgon, lo vuelve a levantar si se cae y deja al actualizador reiniciarlo (este anota el
# proceso nuevo en .bytgon-sync/bytgon.pid y marca .bytgon-sync/reiniciando mientras cambia uno por otro).
cd "${BYTGON_PROJECT_ROOT:-/bytgon}" || exit 1
mkdir -p .bytgon-sync
if [ ! -d node_modules ] && [ -f package.json ] && [ "${BYTGON_SIN_NPM:-}" != 1 ]; then
  echo "[bytgon] primera vez: instalando dependencias (npm install)…"
  npm install --omit=dev --no-audit --no-fund >> .bytgon-sync/npm.log 2>&1 || echo "[bytgon] npm install no terminó (mira .bytgon-sync/npm.log); sigo sin las dependencias de vídeo"
fi
PIDF=.bytgon-sync/bytgon.pid; MARCA=.bytgon-sync/reiniciando
arranca() { rm -f "$MARCA"; node server.js & echo $! > "$PIDF"; }
vivo() { local p; p="$(cat "$PIDF" 2>/dev/null)"; [ -n "$p" ] && kill -0 "$p" 2>/dev/null; }
trap 'p="$(cat "$PIDF" 2>/dev/null)"; [ -n "$p" ] && kill -TERM "$p" 2>/dev/null; i=0; while [ $i -lt 20 ] && vivo; do sleep 0.5; i=$((i+1)); done; exit 0' TERM INT
arranca; caidas=0; ultima=$(date +%s)
while :; do
  sleep 2
  vivo && continue
  # el servidor no está: si lo está cambiando el actualizador (marca reciente), se le deja hacer hasta 3 minutos
  if [ -f "$MARCA" ] && [ $(( $(date +%s) - $(stat -c %Y "$MARCA" 2>/dev/null || echo 0) )) -lt 180 ]; then continue; fi
  ahora=$(date +%s); [ $((ahora - ultima)) -gt 300 ] && caidas=0; caidas=$((caidas + 1)); ultima=$ahora
  [ $caidas -gt 8 ] && { echo "[bytgon] se cae una y otra vez: lo dejo (docker logs / .bytgon-sync/bytgon.log)"; exit 1; }
  echo "[bytgon] el servidor no está en marcha: lo arranco (intento $caidas)"; sleep $((caidas > 3 ? 10 : 1)); arranca
done

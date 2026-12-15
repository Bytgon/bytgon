#!/usr/bin/env bash
# =============================================================================================================================
# scripts/otro-bytgon.sh — OTRO BYTGON EN ESTE MISMO SERVIDOR, sin tocar el que ya tienes.            (Bytgon 271)
#
# El instalador de servidor da UN Bytgon por máquina (su servicio «bytgon», su nginx). Cada Bytgon de más vive en SU CONTENEDOR
# (Docker): su carpeta, su puerto, sus datos, su dueño y sus actualizaciones. No comparte nada con el primero ni puede pisarlo.
#
#   sudo bash otro-bytgon.sh <nombre> [--dominio X] [--puerto N] [--huevo agua|fuego|tierra|viento] [--idioma es|en] [--ligero]
#        crea «bytgon-<nombre>» en /opt/bytgon-<nombre>/ y da el enlace para estrenarlo
#        --dominio X   lo publica en https://X (hace falta nginx; el certificado se pide solo). Sin dominio: http://IP:PUERTO
#        --ligero      imagen sin navegador ni ffmpeg del sistema (más pequeña; no hay capturas ni exportación por navegador)
#   sudo bash otro-bytgon.sh --lista                      los que hay, su versión y si responden
#   sudo bash otro-bytgon.sh --enlace <nombre>            su enlace de estreno
#   sudo bash otro-bytgon.sh --registro <nombre> [n]      las últimas líneas de su Bytgon
#   sudo bash otro-bytgon.sh --parar | --arrancar | --reiniciar <nombre>
#   sudo bash otro-bytgon.sh --quitar <nombre> [--con-datos]     quita el contenedor (los datos se quedan salvo --con-datos)
#   sudo bash otro-bytgon.sh --adoptar <contenedor|dominio> [--nombre X]
#        pasa a esta forma un Bytgon que alguien montó a mano en Docker: copia su carpeta y sus datos, lo arranca en el MISMO
#        puerto con las actualizaciones encendidas y deja el contenedor de antes parado (no lo borra). Si algo falla, vuelve atrás.
#   --probar (con cualquiera de las de crear o adoptar): dice qué haría y no cambia nada
#
# Se actualizan solos como cualquier Bytgon (aviso en su panel → «Actualizar ahora»): dentro del contenedor hay un pequeño
# vigilante que deja al actualizador reiniciar el servidor sin que el contenedor se caiga.
# No ejecuta guiones de terceros; la semilla se baja de bytgon.com y se comprueba su huella (sha256).
# =============================================================================================================================
set -uo pipefail
export LC_ALL=C.UTF-8 PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[ -n "${BYTGON_OTRO_PATH:-}" ] && PATH="$BYTGON_OTRO_PATH:$PATH"     # (pruebas) órdenes de pega delante de las de verdad
RAIZ="${BYTGON_OTRO_RAIZ:-/opt}"; ORIGEN="${BYTGON_ORIGEN:-https://bytgon.com}"; ORIGEN="${ORIGEN%/}"
IMG_V=1; ACME=/var/www/otrobytgon-acme; NGX="${BYTGON_OTRO_NGINX_DIR:-/etc/nginx}"
IDIOMA="${BYTGON_LANG:-}"; case "${IDIOMA:-${LANG:-es}}" in en*|EN*) IDIOMA=en ;; *) IDIOMA=es ;; esac
T() { if [ "$IDIOMA" = en ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }
di() { printf '%s\n' "$*"; }; ok() { printf '  ✓ %s\n' "$*"; }; nota() { printf '  · %s\n' "$*"; }
falla() { printf '  ✕ %s\n' "$*" >&2; exit 1; }
tiene() { command -v "$1" >/dev/null 2>&1; }

ACCION=crear; N=""; DOMINIO=""; PUERTO=""; HUEVO=agua; LIGERO=0; PROBAR=0; CON_DATOS=0; ARG2=""; NOMBRE_NUEVO=""
while [ $# -gt 0 ]; do
  case "$1" in
    --lista|--list) ACCION=lista ;;
    --enlace|--registro|--parar|--arrancar|--reiniciar|--quitar|--adoptar) ACCION="${1#--}"; shift; N="${1:-}" ;;
    --dominio|--domain) shift; DOMINIO="${1:-}" ;;  --dominio=*|--domain=*) DOMINIO="${1#*=}" ;;
    --puerto|--port) shift; PUERTO="${1:-}" ;;      --puerto=*|--port=*) PUERTO="${1#*=}" ;;
    --huevo) shift; HUEVO="${1:-agua}" ;;           --huevo=*) HUEVO="${1#*=}" ;;
    --idioma|--lang) shift; case "${1:-}" in en*) IDIOMA=en ;; *) IDIOMA=es ;; esac ;;
    --nombre|--name) shift; NOMBRE_NUEVO="${1:-}" ;; --nombre=*|--name=*) NOMBRE_NUEVO="${1#*=}" ;;
    --ligero) LIGERO=1 ;; --probar|--dry-run) PROBAR=1 ;; --con-datos) CON_DATOS=1 ;;
    -h|--help|ayuda) sed -n '2,25p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    --*) falla "$(T "opción desconocida: $1" "unknown option: $1")" ;;
    *) if [ -z "$N" ]; then N="$1"; else ARG2="$1"; fi ;;
  esac
  shift
done
[ "$(id -u)" = 0 ] || falla "$(T 'Hace falta root:  sudo bash otro-bytgon.sh …' 'Root is needed:  sudo bash otro-bytgon.sh …')"
nombre_ok() { [[ "$1" =~ ^[a-z][a-z0-9-]{1,29}$ ]]; }
C() { printf 'bytgon-%s' "$1"; }                       # el contenedor de un nombre
B() { printf '%s/bytgon-%s' "$RAIZ" "$1"; }            # su carpeta
existe() { [ -f "$(B "$1")/otro-bytgon.json" ]; }
dato() { sed -n "s/.*\"$2\": *\"\\{0,1\\}\\([^\",}]*\\)\"\\{0,1\\}.*/\\1/p" "$(B "$1")/otro-bytgon.json" 2>/dev/null | head -n1; }
pide_existente() { nombre_ok "$N" && existe "$N" || falla "$(T "no hay ningún Bytgon que se llame «$N» (míralos con --lista)" "there is no Bytgon called \"$N\" (see them with --lista)")"; }
ip_publica() { local i; i="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n1)"; printf '%s' "${i:-127.0.0.1}"; }
ocupado() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return 0; return 1; }
espera_ping() { local i=0; while [ "$i" -lt "$2" ]; do curl -fsS -m 3 "http://127.0.0.1:$1/api/ping" 2>/dev/null | grep -q '"ok":true' && return 0; sleep 2; i=$((i + 2)); done; return 1; }
url_de() { local d p; d="$(dato "$1" dominio)"; p="$(dato "$1" puerto)"; if [ -n "$d" ]; then printf '%s://%s' "$(dato "$1" esquema)" "$d"; else printf 'http://%s:%s' "$(ip_publica)" "$p"; fi; }
enlace_de() { local t; t="$(grep -E '^SETUP_TOKEN=' "$(B "$1")/app/.env" 2>/dev/null | head -n1 | cut -d= -f2-)"; printf '%s/setup.html?token=%s' "$(url_de "$1")" "$t"; }
pon_env() { local f="$1" k="$2" v="$3"; if grep -qs "^$k=" "$f"; then sed -i "s|^$k=.*|$k=$v|" "$f"; else printf '%s=%s\n' "$k" "$v" >> "$f"; fi; }

docker_listo() {
  if ! tiene docker; then
    [ "$PROBAR" = 1 ] && { nota "$(T 'instalaría Docker (paquete docker.io)' 'would install Docker (docker.io package)')"; return 0; }
    tiene apt-get || falla "$(T 'Hace falta Docker y no sé instalarlo en este sistema: instálalo y vuelve a lanzarme.' 'Docker is needed and I cannot install it on this system: install it and run me again.')"
    nota "$(T 'instalando Docker (docker.io)…' 'installing Docker (docker.io)…')"
    DEBIAN_FRONTEND=noninteractive apt-get update -qq >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io >/dev/null 2>&1 || falla "$(T 'no pude instalar Docker (apt install docker.io)' 'could not install Docker (apt install docker.io)')"
  fi
  docker info >/dev/null 2>&1 || { systemctl start docker >/dev/null 2>&1; sleep 2; docker info >/dev/null 2>&1 || falla "$(T 'Docker está instalado pero no responde (systemctl start docker)' 'Docker is installed but not answering (systemctl start docker)')"; }
}
imagen() {     # construye (una vez) la imagen donde corre cada Bytgon de más; el código NO va dentro: se monta
  local tag="bytgon-contenedor:$IMG_V"; [ "$LIGERO" = 1 ] && tag="$tag-ligero"; [ -n "${BYTGON_OTRO_IMAGEN:-}" ] && tag="$BYTGON_OTRO_IMAGEN"
  IMG="$tag"; docker image inspect "$tag" >/dev/null 2>&1 && return 0
  [ "$PROBAR" = 1 ] && { nota "$(T "construiría la imagen $tag (unos minutos la primera vez)" "would build the image $tag (a few minutes the first time)")"; return 0; }
  nota "$(T "preparando la imagen $tag (solo la primera vez; tarda unos minutos)…" "preparing the image $tag (first time only; takes a few minutes)…")"
  local d extra="" chrome=""; d="$(mktemp -d)" || falla "mktemp"
  [ "$LIGERO" = 1 ] || { extra="ffmpeg chromium fonts-noto-core fonts-noto-color-emoji"; chrome="BYTGON_CHROME=/usr/bin/chromium"; }
  cat > "$d/bytgon-entrada" <<'ENTRADA'
#!/bin/bash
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
ENTRADA
  cat > "$d/Dockerfile" <<DOCKER
# bytgon-contenedor · lo que un Bytgon encuentra en su sistema: Node 22, python3, git y utilidades${extra:+, navegador y ffmpeg}.
# El código de Bytgon NO va en la imagen: se monta en /bytgon (así sus actualizaciones y sus datos viven en el servidor).
FROM node:22-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8
RUN apt-get update \\
 && apt-get install -y --no-install-recommends ca-certificates curl wget git unzip zip xz-utils bzip2 file jq less nano procps psmisc tzdata \\
      python3 python3-pip python3-venv fontconfig fonts-liberation fonts-dejavu-core $extra \\
 && apt-get clean && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* /usr/share/doc/* /usr/share/man/* && fc-cache -f \\
 && groupadd -g 20000 bytgon && useradd -u 20000 -g 20000 -d /home/bytgon -s /bin/bash -M bytgon \\
 && mkdir -p /bytgon /home/bytgon && chown 20000:20000 /bytgon /home/bytgon
COPY bytgon-entrada /usr/local/bin/bytgon-entrada
RUN chmod 755 /usr/local/bin/bytgon-entrada
ENV HOME=/home/bytgon USER=bytgon LOGNAME=bytgon SHELL=/bin/bash PUPPETEER_SKIP_DOWNLOAD=1 PIP_BREAK_SYSTEM_PACKAGES=1 \\
    npm_config_update_notifier=false npm_config_fund=false BYTGON_CONTENEDOR=1 $chrome
USER 20000:20000
WORKDIR /bytgon
CMD ["/usr/local/bin/bytgon-entrada"]
DOCKER
  if docker build -q -t "$tag" "$d" > "$d/build.log" 2>&1; then rm -rf -- "${d:?}"; ok "$(T "imagen $tag lista" "image $tag ready")"
  else tail -n 15 "$d/build.log" >&2; rm -rf -- "${d:?}"; falla "$(T 'no pude construir la imagen (arriba, lo que dice Docker)' 'could not build the image (Docker says the above)')"; fi
}
semilla_a() {   # deja la semilla de bytgon.com descomprimida en $1 (comprobando su huella)
  local dest="$1" zip sha quiero
  tiene unzip || { DEBIAN_FRONTEND=noninteractive apt-get install -y -qq unzip >/dev/null 2>&1 || true; }
  tiene unzip || falla "$(T 'hace falta unzip (apt install unzip)' 'unzip is needed (apt install unzip)')"
  if [ -n "${BYTGON_SEMILLA_ZIP:-}" ]; then zip="$BYTGON_SEMILLA_ZIP"; [ -f "$zip" ] || falla "no existe $zip"
  else
    zip="$(mktemp)"; quiero="$(curl -fsS -m 30 "$ORIGEN/api/estado" 2>/dev/null | sed -n 's/.*"sha256":"\([0-9a-f]\{64\}\)".*/\1/p')"
    [ -n "$quiero" ] || { rm -f "$zip"; falla "$(T "no llego a $ORIGEN para bajar Bytgon" "cannot reach $ORIGEN to download Bytgon")"; }
    nota "$(T 'bajando Bytgon…' 'downloading Bytgon…')"
    curl -fsSL -m 900 -o "$zip" "$ORIGEN/api/semilla" || { rm -f "$zip"; falla "$(T 'la descarga de Bytgon ha fallado' 'the Bytgon download failed')"; }
    sha="$(sha256sum "$zip" | cut -d' ' -f1)"; [ "$sha" = "$quiero" ] || { rm -f "$zip"; falla "$(T 'la descarga no coincide con su huella: no la uso' 'the download does not match its checksum: not using it')"; }
  fi
  mkdir -p "$dest" && unzip -q -o "$zip" -d "$dest" || falla "$(T 'no pude descomprimir Bytgon' 'could not unpack Bytgon')"
  [ -n "${BYTGON_SEMILLA_ZIP:-}" ] || rm -f "$zip"
  [ -f "$dest/server.js" ] || falla "$(T 'lo descargado no parece un Bytgon (falta server.js)' 'the download does not look like a Bytgon (no server.js)')"
}
lanza() {      # lanza <nombre> <puerto> <ip de escucha>
  docker run -d --name "$(C "$1")" --hostname "$(C "$1")" --restart unless-stopped --init \
    --label bytgon.otro=1 --label "bytgon.nombre=$1" --cap-drop ALL --security-opt no-new-privileges --pids-limit 4096 --shm-size 256m \
    -e PORT=4000 -e BYTGON_PROJECT_ROOT=/bytgon -p "$3:$2:4000" -v "$(B "$1")/app:/bytgon" -v "$(B "$1")/casa:/home/bytgon" "$IMG" >/dev/null
}
vhost() {      # vhost <nombre> <dominio> <puerto>  → deja ESQUEMA=https|http|"" (sin nginx)
  local n="$1" d="$2" p="$3" f l proxy
  f="$NGX/sites-available/otrobytgon-$n.conf"; l="$NGX/sites-enabled/otrobytgon-$n.conf"
  ESQUEMA=""; [ -n "${BYTGON_OTRO_SIN_NGINX:-}" ] && return 0
  tiene nginx && [ -d "$NGX/sites-available" ] || { nota "$(T "aquí no hay nginx: «$d» no se publica (queda en su puerto)" "there is no nginx here: \"$d\" is not published (it stays on its port)")"; return 0; }
  proxy="proxy_pass http://127.0.0.1:$p; proxy_http_version 1.1; proxy_set_header Host \$host; proxy_set_header X-Real-IP \$remote_addr; proxy_set_header X-Forwarded-For \$remote_addr; proxy_set_header X-Forwarded-Proto \$scheme; proxy_set_header Upgrade \$http_upgrade; proxy_set_header Connection \$http_connection; proxy_buffering off; proxy_request_buffering off; proxy_read_timeout 3600s; proxy_send_timeout 3600s;"
  mkdir -p "$ACME"
  printf '# otro-bytgon · %s → contenedor bytgon-%s (generado por scripts/otro-bytgon.sh: no editar a mano)\nserver { listen 80; listen [::]:80; server_name %s; client_max_body_size 300m; location /.well-known/acme-challenge/ { root %s; } location / { %s } }\n' "$d" "$n" "$d" "$ACME" "$proxy" > "$f"
  ln -sfn "$f" "$l"
  if ! nginx -t >/dev/null 2>&1; then rm -f "$l" "$f"; nginx -t >/dev/null 2>&1 && systemctl reload nginx 2>/dev/null; nota "$(T "nginx no acepta la configuración de «$d»: retirada (queda en su puerto)" "nginx rejects the configuration for \"$d\": removed (it stays on its port)")"; return 0; fi
  systemctl reload nginx 2>/dev/null || nginx -s reload 2>/dev/null; ESQUEMA=http
  tiene certbot || { nota "$(T "sin certbot: «$d» queda en http (sin candado)" "no certbot: \"$d\" stays on http (no padlock)")"; return 0; }
  if [ -f "/etc/letsencrypt/live/$d/fullchain.pem" ] || certbot certonly --webroot -w "$ACME" -d "$d" -n --agree-tos --register-unsafely-without-email --keep-until-expiring --deploy-hook "systemctl reload nginx" >/dev/null 2>&1; then
    printf '# otro-bytgon · %s → contenedor bytgon-%s (generado por scripts/otro-bytgon.sh: no editar a mano)\nserver { listen 80; listen [::]:80; server_name %s; location /.well-known/acme-challenge/ { root %s; } location / { return 301 https://%s$request_uri; } }\nserver { listen 443 ssl; listen [::]:443 ssl; server_name %s; ssl_certificate /etc/letsencrypt/live/%s/fullchain.pem; ssl_certificate_key /etc/letsencrypt/live/%s/privkey.pem; ssl_protocols TLSv1.2 TLSv1.3; client_max_body_size 300m; server_tokens off; location /.well-known/acme-challenge/ { root %s; } location / { %s } }\n' "$d" "$n" "$d" "$ACME" "$d" "$d" "$d" "$d" "$ACME" "$proxy" > "$f.n"
    cp -p "$f" "$f.http"; mv -f "$f.n" "$f"
    if nginx -t >/dev/null 2>&1; then systemctl reload nginx 2>/dev/null || nginx -s reload 2>/dev/null; rm -f "$f.http"; ESQUEMA=https
    else mv -f "$f.http" "$f"; nginx -t >/dev/null 2>&1 && { systemctl reload nginx 2>/dev/null || true; }; nota "$(T 'el certificado está, pero nginx no acepta el HTTPS: se queda en http' 'the certificate is there, but nginx rejects the HTTPS block: staying on http')"; fi
  else nota "$(T "no pude sacar el certificado de «$d» (¿apunta ya a este servidor?): queda en http; relánzame con --dominio cuando apunte" "could not get the certificate for \"$d\" (does it point to this server yet?): staying on http")"; fi
}
ficha() { printf '{ "nombre": "%s", "puerto": %s, "escucha": "%s", "dominio": "%s", "esquema": "%s", "imagen": "%s", "creado": "%s", "origen": "%s" }\n' "$1" "$2" "$3" "$4" "$5" "$IMG" "$(date -u +%FT%TZ)" "$6" > "$(B "$1")/otro-bytgon.json"; }
final() {      # final <nombre>
  local u; u="$(url_de "$1")"
  di ""; di "  ✅ $(T "Bytgon «$1» está en marcha:" "Bytgon \"$1\" is up:")  $u"
  di "     $(T 'Ábrelo y crea tu acceso con este enlace (solo vale una vez):' 'Open it and create your access with this link (works once):')"
  di "     $(enlace_de "$1")"
  di "     $(T "Se actualiza solo, como cualquier Bytgon (aviso en su panel). Para verlos todos:  sudo bash $(B "$1")/app/scripts/otro-bytgon.sh --lista" "It updates itself like any Bytgon (notice in its panel). To see them all:  sudo bash $(B "$1")/app/scripts/otro-bytgon.sh --lista")"
}

A_MEDIAS=""
deshacer_a_medias() {   # crear se ha cortado: se retira lo que este guion acababa de poner (nunca nada que ya existiera)
  [ -n "$A_MEDIAS" ] || return 0; local n="$A_MEDIAS"; A_MEDIAS=""
  printf '  · %s\n' "$(T "no se ha podido terminar: retiro lo que había empezado a poner de «$n»" "could not finish: removing what I had started to set up for \"$n\"")" >&2
  docker rm -f "$(C "$n")" >/dev/null 2>&1 || true
  if [ -f "$NGX/sites-available/otrobytgon-$n.conf" ]; then rm -f "$NGX/sites-enabled/otrobytgon-$n.conf" "$NGX/sites-available/otrobytgon-$n.conf" "$NGX/sites-available/otrobytgon-$n.conf.http"; nginx -t >/dev/null 2>&1 && { systemctl reload nginx 2>/dev/null || true; }; fi
  rm -rf -- "${RAIZ:?}/bytgon-${n:?}"
}
case "$ACCION" in
lista)
  hay=0; for f in "$RAIZ"/bytgon-*/otro-bytgon.json; do [ -f "$f" ] || continue; n="$(basename "$(dirname "$f")")"; n="${n#bytgon-}"; nombre_ok "$n" || continue; hay=1
    v="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$(B "$n")/app/VERSION-SEMILLA.json" 2>/dev/null | head -n1)"; p="$(dato "$n" puerto)"
    e="$(docker inspect -f '{{.State.Status}}' "$(C "$n")" 2>/dev/null | head -n1)"; [ -n "$e" ] || e="$(T 'sin-contenedor' 'no-container')"
    r="$(T 'no responde' 'not answering')"; curl -fsS -m 4 "http://127.0.0.1:$p/api/ping" 2>/dev/null | grep -q '"ok":true' && r="$(T 'responde' 'answering')"
    nube="$(curl -fsS -m 6 "http://127.0.0.1:$p/api/owner?action=status" 2>/dev/null | grep -o '"cloud":{"enabled":[a-z]*' | grep -o '[a-z]*$')"
    printf '  %-18s v%-6s %-9s %-12s %s%s\n' "$n" "${v:-?}" "$e" "$r" "$(url_de "$n")" "$([ "$nube" = false ] && printf ' · ⚠ %s' "$(T 'actualizaciones APAGADAS (BYTGON_CLOUD=0 en su .env)' 'updates OFF (BYTGON_CLOUD=0 in its .env)')")"
  done; [ $hay = 1 ] || di "$(T '  (ninguno todavía)  Para crear uno:  sudo bash otro-bytgon.sh <nombre> [--dominio X]' '  (none yet)  To create one:  sudo bash otro-bytgon.sh <name> [--dominio X]')" ;;
enlace) pide_existente; enlace_de "$N"; echo ;;
registro) pide_existente; docker logs --tail "${ARG2:-40}" "$(C "$N")" 2>&1; [ -f "$(B "$N")/app/.bytgon-sync/bytgon.log" ] && tail -n "${ARG2:-40}" "$(B "$N")/app/.bytgon-sync/bytgon.log" ;;
parar) pide_existente; docker stop -t 20 "$(C "$N")" >/dev/null && ok "$(T 'parado' 'stopped')" ;;
arrancar) pide_existente; docker start "$(C "$N")" >/dev/null && espera_ping "$(dato "$N" puerto)" 120 && ok "$(T 'en marcha' 'running')" || falla "$(T 'no responde' 'not answering')" ;;
reiniciar) pide_existente; docker restart -t 20 "$(C "$N")" >/dev/null && espera_ping "$(dato "$N" puerto)" 120 && ok "$(T 'reiniciado' 'restarted')" || falla "$(T 'no responde' 'not answering')" ;;
quitar) nombre_ok "$N" && { existe "$N" || [ -f "$(B "$N")/otro-bytgon.quitado.json" ]; } || falla "$(T "no hay ningún Bytgon que se llame «$N» (míralos con --lista)" "there is no Bytgon called \"$N\" (see them with --lista)")"
  docker rm -f "$(C "$N")" >/dev/null 2>&1 || true
  if [ -f "$NGX/sites-available/otrobytgon-$N.conf" ]; then rm -f "$NGX/sites-enabled/otrobytgon-$N.conf" "$NGX/sites-available/otrobytgon-$N.conf"; nginx -t >/dev/null 2>&1 && { systemctl reload nginx 2>/dev/null || true; }; fi
  if [ "$CON_DATOS" = 1 ]; then rm -rf -- "${RAIZ:?}/bytgon-${N:?}"; ok "$(T "«$N» quitado, con sus datos" "\"$N\" removed, with its data")"
  else [ -f "$(B "$N")/otro-bytgon.json" ] && mv -f "$(B "$N")/otro-bytgon.json" "$(B "$N")/otro-bytgon.quitado.json"; ok "$(T "«$N» quitado. Sus datos siguen en $(B "$N"); para borrarlos también:  sudo bash $0 --quitar $N --con-datos" "\"$N\" removed. Its data stays in $(B "$N"); to delete it too:  sudo bash $0 --quitar $N --con-datos")"; fi ;;
crear)
  [ -n "$N" ] || { sed -n '2,25p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 2; }
  nombre_ok "$N" || falla "$(T 'el nombre va en minúsculas, cifras y guiones, de 2 a 30 y empezando por letra (ejemplo: tienda)' 'the name uses lowercase letters, digits and hyphens, 2 to 30, starting with a letter (example: shop)')"
  [ -e "$(B "$N")" ] && falla "$(T "ya existe $(B "$N"): elige otro nombre (o quítalo antes con --quitar)" "$(B "$N") already exists: choose another name")"
  case "$HUEVO" in agua|fuego|tierra|viento) ;; *) HUEVO=agua ;; esac
  [ -z "$DOMINIO" ] || [[ "$DOMINIO" =~ ^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,24}$ ]] || falla "$(T "«$DOMINIO» no parece un dominio" "\"$DOMINIO\" does not look like a domain")"
  if [ -n "$PUERTO" ]; then [[ "$PUERTO" =~ ^[0-9]{2,5}$ ]] && ! ocupado "$PUERTO" || falla "$(T "el puerto $PUERTO no vale o está ocupado" "port $PUERTO is invalid or busy")"
  else PUERTO=4001; while ocupado "$PUERTO" || grep -qs "\"puerto\": $PUERTO," "$RAIZ"/bytgon-*/otro-bytgon.json; do PUERTO=$((PUERTO + 1)); [ "$PUERTO" -gt 4999 ] && falla "sin puertos libres"; done; fi
  di "$(T "Otro Bytgon en este servidor · «$N» · puerto $PUERTO${DOMINIO:+ · $DOMINIO}" "Another Bytgon on this server · \"$N\" · port $PUERTO${DOMINIO:+ · $DOMINIO}")"
  docker_listo; imagen
  if [ "$PROBAR" = 1 ]; then nota "$(T "bajaría Bytgon de $ORIGEN a $(B "$N")/app, lo arrancaría en el contenedor $(C "$N") y te daría su enlace. No he cambiado nada." "would download Bytgon from $ORIGEN to $(B "$N")/app, start it in the container $(C "$N") and give you its link. Nothing changed.")"; exit 0; fi
  A_MEDIAS="$N"; trap 'deshacer_a_medias' EXIT
  mkdir -p "$(B "$N")/casa"; semilla_a "$(B "$N")/app"
  ESCUCHA=0.0.0.0; ESQUEMA=""; [ -n "$DOMINIO" ] && vhost "$N" "$DOMINIO" "$PUERTO"
  [ -n "$ESQUEMA" ] && ESCUCHA=127.0.0.1 || DOMINIO=""
  [ -n "${BYTGON_OTRO_ESCUCHA:-}" ] && ESCUCHA="$BYTGON_OTRO_ESCUCHA"      # (pruebas) fuerza la dirección de escucha
  E="$(B "$N")/app/.env"; touch "$E"; chmod 600 "$E"
  pon_env "$E" PORT 4000; pon_env "$E" SETUP_TOKEN "$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"; pon_env "$E" BYTGON_HUEVO "$HUEVO"; pon_env "$E" BYTGON_LANG "$IDIOMA"
  if [ -n "$DOMINIO" ]; then pon_env "$E" BYTGON_PUBLIC_URL "$ESQUEMA://$DOMINIO"; else pon_env "$E" BYTGON_PUBLIC_URL "http://$(ip_publica):$PUERTO"; fi
  [ -n "${BYTGON_OTRO_ENV:-}" ] && printf '%s\n' "$BYTGON_OTRO_ENV" >> "$E"
  ficha "$N" "$PUERTO" "$ESCUCHA" "$DOMINIO" "$ESQUEMA" "semilla"
  chown -R 20000:20000 "$(B "$N")/app" "$(B "$N")/casa"
  lanza "$N" "$PUERTO" "$ESCUCHA" || falla "$(T 'Docker no ha podido arrancar el contenedor' 'Docker could not start the container')"
  nota "$(T 'arrancando (la primera vez instala sus dependencias: un minuto o dos)…' 'starting (the first time it installs its dependencies: a minute or two)…')"
  espera_ping "$PUERTO" "${BYTGON_OTRO_ESPERA:-420}" || { docker logs --tail 12 "$(C "$N")" 2>&1 | sed 's/^/     /' >&2; falla "$(T 'no ha llegado a responder (arriba, lo último que dijo)' 'it never answered (above, the last thing it said)')"; }
  A_MEDIAS=""; trap - EXIT
  final "$N" ;;
adoptar)
  [ -n "$N" ] || falla "$(T 'dime qué adoptar: el nombre del contenedor o su dominio' 'tell me what to adopt: the container name or its domain')"
  docker_listo; V=""
  if docker inspect "$N" >/dev/null 2>&1; then V="$N"
  else   # por dominio: el puerto al que lo manda nginx → el contenedor que publica ese puerto
    pp="$(grep -rls "server_name[^;]*[ \t]$N[ ;]" "$NGX/sites-enabled" "$NGX/conf.d" 2>/dev/null | head -n1)"; hp=""
    [ -n "$pp" ] && hp="$(sed -n 's/.*proxy_pass *http:\/\/\(127\.0\.0\.1\|localhost\):\([0-9]*\).*/\2/p' "$pp" | head -n1)"
    [ -n "$hp" ] && V="$(docker ps -a --format '{{.Names}}\t{{.Ports}}' | awk -F'\t' -v p=":$hp->" 'index($2, p) {print $1; exit}')"
    [ -n "$V" ] || falla "$(T "no encuentro qué contenedor sirve «$N» (nginx → 127.0.0.1:puerto → contenedor). Dame el nombre del contenedor (docker ps)." "cannot find which container serves \"$N\". Give me the container name (docker ps).")"
    [ -n "$DOMINIO" ] || DOMINIO="$N"
  fi
  [ "$(docker inspect -f '{{index .Config.Labels "bytgon.otro"}}' "$V" 2>/dev/null)" = 1 ] && falla "$(T "«$V» ya es un Bytgon de los de este guion: no hay nada que adoptar" "\"$V\" is already managed by this script: nothing to adopt")"
  WD="$(docker inspect -f '{{.Config.WorkingDir}}' "$V")"; ARR="$(docker inspect -f '{{.State.Running}}' "$V")"
  for c in "$WD" /app /bytgon /opt/bytgon /usr/src/app; do [ -n "$c" ] || continue; TMPF="$(mktemp -u)"; if docker cp "$V:$c/VERSION-SEMILLA.json" "$TMPF" >/dev/null 2>&1; then WD="$c"; VV="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$TMPF" | head -n1)"; rm -f "$TMPF"; break; fi; WD=""; done
  [ -n "$WD" ] || falla "$(T "en «$V» no encuentro un Bytgon (busco VERSION-SEMILLA.json en su carpeta de trabajo)" "I cannot find a Bytgon inside \"$V\"")"
  L="$(docker port "$V" 2>/dev/null | grep -v '\[::\]' | head -n1)"; HIP="$(printf '%s' "$L" | sed -n 's/.*-> \(.*\):\([0-9]*\)$/\1/p')"; HP="$(printf '%s' "$L" | sed -n 's/.*-> .*:\([0-9]*\)$/\1/p')"
  [ -n "$HP" ] || falla "$(T "«$V» no publica ningún puerto en el servidor: no sé por dónde se entra a él. (Si nginx lo alcanza por su IP interna, publícale un puerto y vuelve a lanzarme.)" "\"$V\" publishes no port on the host: I cannot tell how it is reached.")"
  [ -n "$PUERTO" ] && falla "$(T '--puerto no va con --adoptar: se conserva el suyo' '--puerto does not go with --adoptar: its port is kept')"
  N2="$NOMBRE_NUEVO"; [ -n "$N2" ] || N2="$(printf '%s' "${DOMINIO:-$V}" | tr 'A-Z' 'a-z' | sed -e 's/\.[a-z]*$//' -e 's/[^a-z0-9]\{1,\}/-/g' -e 's/^[^a-z]*//' -e 's/-*$//' | cut -c1-30)"
  nombre_ok "$N2" || falla "$(T "no saco un nombre válido de «${DOMINIO:-$V}»: dímelo con --nombre" "cannot derive a valid name: give one with --nombre")"
  [ -e "$(B "$N2")" ] && falla "$(T "ya existe $(B "$N2"): elige otro nombre con --nombre" "$(B "$N2") already exists: choose another name with --nombre")"
  di "$(T "Adoptar «$V» (Bytgon ${VV:-?} en $WD, puerto $HP) → «$N2» en $(B "$N2")" "Adopt \"$V\" (Bytgon ${VV:-?} in $WD, port $HP) → \"$N2\" in $(B "$N2")")"
  imagen
  [ "$PROBAR" = 1 ] && { nota "$(T "pararía «$V», copiaría su carpeta con todos sus datos, lo arrancaría en el mismo puerto con las actualizaciones encendidas y dejaría «$V» parado sin borrarlo. No he cambiado nada." "would stop \"$V\", copy its folder with all its data, start it on the same port with updates on and leave \"$V\" stopped. Nothing changed.")"; exit 0; }
  volver() { docker rm -f "$(C "$N2")" >/dev/null 2>&1; [ "$ARR" = true ] && docker start "$V" >/dev/null 2>&1; mv "$(B "$N2")" "$(B "$N2").fallido-$(date +%s)" 2>/dev/null; falla "$1 — $(T "he vuelto a arrancar «$V»: todo sigue como estaba" "\"$V\" has been started again: everything is as it was")"; }
  mkdir -p "$(B "$N2")/app" "$(B "$N2")/casa"
  nota "$(T "parando «$V» y copiando su carpeta (sus datos no se tocan: es una copia)…" "stopping \"$V\" and copying its folder (its data is not touched: this is a copy)…")"
  docker stop -t 30 "$V" >/dev/null 2>&1
  docker cp "$V:$WD/." "$(B "$N2")/app/" >/dev/null 2>&1 && [ -f "$(B "$N2")/app/server.js" ] || volver "$(T 'no pude copiar su carpeta' 'could not copy its folder')"
  E="$(B "$N2")/app/.env"; touch "$E"; chmod 600 "$E"
  # lo que el contenedor de antes recibía por su entorno pasa a su .env (si no estaba ya), menos lo propio de la imagen y lo que apagaba la nube
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$V" | while IFS= read -r l; do k="${l%%=*}"; [ -n "$k" ] || continue
    case "$k" in PATH|HOME|HOSTNAME|TERM|LANG|LC_ALL|PWD|SHLVL|USER|LOGNAME|SHELL|NODE_VERSION|YARN_VERSION|NPM_CONFIG_*|npm_config_*|DEBIAN_FRONTEND|PORT|BYTGON_CLOUD|BYTGON_CLOUD_URL|BYTGON_PROJECT_ROOT|BYTGON_CONTENEDOR) continue ;; esac
    [[ "$k" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue; grep -qs "^$k=" "$E" || printf '%s\n' "$l" >> "$E"; done
  sed -i -e '/^BYTGON_CLOUD=0[[:space:]]*$/d' -e '/^BYTGON_CLOUD_URL=http:\/\/127\.0\.0\.1/d' "$E"; pon_env "$E" PORT 4000
  ESQ=""; if [ -n "$DOMINIO" ]; then ESQ=https; grep -qs '^BYTGON_PUBLIC_URL=' "$E" || pon_env "$E" BYTGON_PUBLIC_URL "https://$DOMINIO"; fi
  rm -f "$(B "$N2")/app/.bytgon-sync/bytgon.pid" "$(B "$N2")/app/.bytgon-sync/reiniciando"
  [ -n "${BYTGON_OTRO_ENV:-}" ] && printf '%s\n' "$BYTGON_OTRO_ENV" >> "$E"
  ficha "$N2" "$HP" "${HIP:-0.0.0.0}" "$DOMINIO" "$ESQ" "adoptado de $V"
  chown -R 20000:20000 "$(B "$N2")/app" "$(B "$N2")/casa"
  lanza "$N2" "$HP" "${HIP:-0.0.0.0}" || volver "$(T 'Docker no ha podido arrancar el contenedor nuevo' 'Docker could not start the new container')"
  espera_ping "$HP" "${BYTGON_OTRO_ESPERA:-300}" || volver "$(T 'el Bytgon nuevo no responde' 'the new Bytgon is not answering')"
  docker update --restart=no "$V" >/dev/null 2>&1
  nube="$(curl -fsS -m 8 "http://127.0.0.1:$HP/api/owner?action=status" 2>/dev/null | grep -o '"cloud":{"enabled":[a-z]*' | grep -o '[a-z]*$')"
  di ""; di "  ✅ $(T "«$N2» está en marcha en el mismo sitio de antes (puerto $HP${DOMINIO:+ · https://$DOMINIO}), con sus datos y su mismo dueño." "\"$N2\" is running where it was (port $HP${DOMINIO:+ · https://$DOMINIO}), with its data and its owner.")"
  [ "$nube" = true ] && di "     $(T 'Actualizaciones: ENCENDIDAS. Abre su panel y verás el aviso de la última versión.' 'Updates: ON. Open its panel and you will see the notice of the latest version.')" || di "     ⚠ $(T 'Sus actualizaciones siguen apagadas: mira BYTGON_CLOUD en' 'Its updates are still off: check BYTGON_CLOUD in') $E"
  di "     $(T "El contenedor de antes («$V») queda PARADO y sin borrar. Cuando veas que todo va bien:  docker rm $V" "The old container (\"$V\") is left STOPPED, not deleted. When you are happy:  docker rm $V")" ;;
esac

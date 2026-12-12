#!/usr/bin/env bash
# scripts/bytgon-domain.sh — 🌐 Dominios de Bytgon por INTENCIÓN del dueño (v172)
# =====================================================================
# Uso (como root):
#   sudo bash scripts/bytgon-domain.sh audit                      # informe: capturas, basura, conflictos (no cambia nada)
#   sudo bash scripts/bytgon-domain.sh release midominio.com www.midominio.com
#                                                                 # Bytgon deja de servir esos dominios (copias de seguridad,
#                                                                 # nginx -t + reload, registro «external»: no vuelve a tocarlos)
#   sudo bash scripts/bytgon-domain.sh assign mibytgon.com        # asignar a Bytgon (vhost + HTTPS). Con un vhost ajeno que ya
#                                                                 # lo sirva se NIEGA salvo --takeover (reversible con release)
#   sudo bash scripts/bytgon-domain.sh forget www.www.host.tld    # olvidar un heredado/basura
#   sudo bash scripts/bytgon-domain.sh clean [--sospechosos]      # olvidar la basura evidente (y sospechosos si se pide)
#   sudo bash scripts/bytgon-domain.sh migrate [--reiniciar]      # registrar heredados + liberar capturas + olvidar basura
#   sudo bash scripts/bytgon-domain.sh restore-vhost /etc/nginx/bytgon-disabled/<copia>
# Opciones: --json · --puerto N · --dir /ruta/al/bytgon · --reiniciar · --sin-dns
# Nunca toca certificados de Let's Encrypt ni archivos de otras webs.
# =====================================================================
set -euo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CODIGO="$(cd "$AQUI/.." && pwd)"                       # donde vive lib/domain-cli.mjs
RAIZ="${BYTGON_PROJECT_ROOT:-$CODIGO}"                 # raíz del proyecto (normalmente la misma)
prev=""; for a in "$@"; do case "$a" in --dir=*) RAIZ="${a#--dir=}";; esac; [ "$prev" = "--dir" ] && RAIZ="$a"; prev="$a"; done
if [ "${BYTGON_DOMAIN_TEST:-}" != "1" ] && [ "$(id -u)" -ne 0 ]; then
  echo "Ejecuta como root:  sudo bash $0 $*" >&2; exit 1
fi
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || { echo "falta node" >&2; exit 1; }
[ -f "$CODIGO/lib/domain-cli.mjs" ] || { echo "no encuentro $CODIGO/lib/domain-cli.mjs" >&2; exit 1; }
export BYTGON_PROJECT_ROOT="$RAIZ"
exec "$NODE_BIN" "$CODIGO/lib/domain-cli.mjs" "$@"

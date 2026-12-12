#!/usr/bin/env bash
# scripts/bytgon-blog-inject.sh - Bytgon Blog 2 (v196) - ayudante con permisos de administrador para instalaciones donde el
# proceso Bytgon NO corre como root (cuando Bytgon es root lo hace el mismo, sin este ayudante).
# =====================================================================
#   check                                  -> imprime "ok" (para saber si se puede llamar con sudo -n)
#   nginx <vhost> <conf-base64> <clave>    -> escribe la config generada por Bytgon en /etc/nginx/bytgon-blog/, anade
#                                             "include ...;" en los bloques server que sirven contenido, valida con "nginx -t"
#                                             y recarga; si algo falla restaura el vhost TAL CUAL estaba (copia fuera de sites-enabled).
#   nginx-remove <vhost>                   -> quita el include y recarga, dejando el vhost como estaba.
# Para que Bytgon lo ejecute solo (instalaciones no-root), anade con visudo:
#   bytgon ALL=(root) NOPASSWD: /usr/bin/bash /opt/bytgon/scripts/bytgon-blog-inject.sh *
# Solo ASCII. Requiere bash, python3, nginx y systemctl.
# =====================================================================
set -euo pipefail
MODE="${1:-}"; A="${2:-}"; B="${3:-}"; C="${4:-}"
CONF_DIR="${BYTGON_NGINX_BLOG_DIR:-/etc/nginx/bytgon-blog}"
case "$MODE" in
  check) echo ok; exit 0 ;;
  nginx)
    VH="$A"; [ -f "$VH" ] || { echo "vhost no encontrado: $VH" >&2; exit 2; }
    CONF="$(printf '%s' "$B" | base64 -d 2>/dev/null || true)"; [ -n "$CONF" ] || { echo "config vacia" >&2; exit 2; }
    KEY="$C"; [ -n "$KEY" ] || { echo "falta la clave" >&2; exit 2; }
    mkdir -p "$CONF_DIR/backups"
    BASE="$(basename "$VH" | tr -c 'A-Za-z0-9._-\n' '_')"; CONF_PATH="$CONF_DIR/$BASE.conf"; BK="$CONF_DIR/backups/$BASE.install.$(date +%s).conf"
    cp "$VH" "$BK"; PREV=""; [ -f "$CONF_PATH" ] && PREV="$(cat "$CONF_PATH")"
    printf '%s' "$CONF" > "$CONF_PATH"
    python3 - "$VH" "$CONF_PATH" "$KEY" <<'PY'
import re, sys
vh, conf, key = sys.argv[1], sys.argv[2], sys.argv[3]
txt = open(vh, encoding='utf-8', errors='surrogateescape').read()
txt = re.sub(r'[ \t]*# bytgon-blog:start[^\n]*\n[\s\S]*?# bytgon-blog:end[^\n]*\n?', '', txt)
lines = txt.split('\n'); depth = 0; cur = None; blocks = []
for i, line in enumerate(lines):
    nc = re.sub(r'#.*$', '', line)
    if depth == 0 and re.match(r'^\s*server\s*\{', nc): cur = {'open': i, 'serves': False, 'close': -1, 'redirect': False}
    if cur and (re.search(r'\bproxy_pass\b', nc) or re.match(r'^\s*root\s+\S', nc)): cur['serves'] = True
    if cur and depth == 1 and re.match(r'^\s*return\s+30[1278]\b', nc): cur['redirect'] = True
    for ch in nc:
        if ch == '{': depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0 and cur: cur['close'] = i; blocks.append(cur); cur = None
serving = [b for b in blocks if b['serves'] and not b['redirect'] and b['close'] > b['open']]
if not serving: print('ningun bloque server sirve contenido', file=sys.stderr); sys.exit(3)
inserts = []
for b in serving:
    inserts.append((b['open'], '    # bytgon-blog:start %s\n    include %s;\n    # bytgon-blog:end' % (key, conf)))
    for i in range(b['open'] + 1, b['close']):
        m = re.match(r'^(\s*)proxy_pass\b', lines[i])
        if m: ind = m.group(1); inserts.append((i, ind + '# bytgon-blog:start ' + key + '-ae\n' + ind + 'proxy_set_header Accept-Encoding "";\n' + ind + '# bytgon-blog:end'))
for at, block in sorted(inserts, key=lambda x: -x[0]): lines.insert(at + 1, block)
open(vh, 'w', encoding='utf-8', errors='surrogateescape').write('\n'.join(lines))
PY
    if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then echo "instalado en $VH (copia: $BK)"; else cp "$BK" "$VH"; if [ -n "$PREV" ]; then printf '%s' "$PREV" > "$CONF_PATH"; else rm -f "$CONF_PATH"; fi; nginx -t 2>&1 | tail -3 >&2; echo "nginx -t fallo: vhost restaurado" >&2; exit 4; fi
    ;;
  nginx-remove)
    VH="$A"; [ -f "$VH" ] || { echo "vhost no encontrado: $VH" >&2; exit 2; }
    mkdir -p "$CONF_DIR/backups"; BASE="$(basename "$VH" | tr -c 'A-Za-z0-9._-\n' '_')"; BK="$CONF_DIR/backups/$BASE.remove.$(date +%s).conf"; cp "$VH" "$BK"
    python3 - "$VH" <<'PY'
import re, sys
vh = sys.argv[1]; txt = open(vh, encoding='utf-8', errors='surrogateescape').read()
open(vh, 'w', encoding='utf-8', errors='surrogateescape').write(re.sub(r'[ \t]*# bytgon-blog:start[^\n]*\n[\s\S]*?# bytgon-blog:end[^\n]*\n?', '', txt))
PY
    rm -f "$CONF_DIR/$BASE.conf"
    if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then echo "retirado de $VH"; else cp "$BK" "$VH"; echo "nginx -t fallo: vhost restaurado" >&2; exit 4; fi
    ;;
  *) echo "uso: $0 check | nginx <vhost> <conf-base64> <clave> | nginx-remove <vhost>" >&2; exit 1 ;;
esac

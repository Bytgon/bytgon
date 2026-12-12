#!/usr/bin/env bash
# scripts/bytgon-analytics-inject.sh - Bytgon Analytics v191 - ayudante con permisos de administrador (solo para instalaciones
# donde el proceso Bytgon NO corre como root; cuando Bytgon es root lo hace el mismo, sin este ayudante).
# =====================================================================
#   check                               -> imprime "ok" (para saber si se puede llamar con sudo -n)
#   files <carpeta> <fragmento-base64>  -> inserta el fragmento antes de </head> en todos los .html (idempotente, marcadores,
#                                          copia .bytgon-analytics.bak)
#   remove <carpeta>                    -> quita el fragmento de todos los .html de la carpeta
#   nginx <vhost> <conf-base64>         -> escribe la config (generada por Bytgon) en /etc/nginx/bytgon-analytics/, anade
#                                          "include ...;" en los bloques server que sirven contenido (proxy_pass o root),
#                                          valida con "nginx -t" y recarga; si algo falla restaura el vhost TAL CUAL estaba.
#                                          La copia de seguridad va FUERA de sites-enabled (nunca rompe nginx).
#   nginx-remove <vhost>                -> quita el include y recarga, dejando el vhost como estaba.
# Para que Bytgon lo ejecute solo (instalaciones no-root), anade con visudo:
#   bytgon ALL=(root) NOPASSWD: /usr/bin/bash /opt/bytgon/scripts/bytgon-analytics-inject.sh *
# Solo ASCII. Requiere bash, sed, python3.
# =====================================================================
set -euo pipefail
MODE="${1:-}"; A="${2:-}"; B="${3:-}"
NG_CLEAN_PY=$'import re,sys\nvh=sys.argv[1]\ntxt=open(vh,encoding="utf-8",errors="surrogateescape").read()\nout=re.sub(r"[ \\t]*# bytgon-analytics:start[^\\n]*\\n[\\s\\S]*?# bytgon-analytics:end[^\\n]*\\n?","",txt)\nopen(vh,"w",encoding="utf-8",errors="surrogateescape").write(out)'
case "$MODE" in
  check) echo ok; exit 0 ;;

  files)
    ROOT="$A"; [ -d "$ROOT" ] || { echo "carpeta no encontrada: $ROOT" >&2; exit 2; }
    SNIP="$(printf '%s' "$B" | base64 -d 2>/dev/null || true)"; [ -n "$SNIP" ] || { echo "fragmento vacio" >&2; exit 2; }
    KEY="$(printf '%s' "$SNIP" | sed -n 's/.*data-site="\([^"]*\)".*/\1/p' | head -1)"
    BLOCK="<!-- bytgon-analytics:start ${KEY} -->
${SNIP}
<!-- bytgon-analytics:end -->"
    n=0; c=0
    while IFS= read -r -d '' f; do
      n=$((n+1))
      python3 - "$f" "$BLOCK" <<'PY' && c=$((c+1)) || true
import re, sys, shutil, os
f, block = sys.argv[1], sys.argv[2]
html = open(f, encoding='utf-8', errors='surrogateescape').read()
clean = re.sub(r'<!-- bytgon-analytics:start [^>]*-->[\s\S]*?<!-- bytgon-analytics:end -->\s*', '', html)
if block in html and html.count('bytgon-analytics:start') == 1:
    sys.exit(1)
if re.search(r'</head>', clean, re.I):
    out = re.sub(r'</head>', lambda m: block + '\n</head>', clean, count=1, flags=re.I)
elif re.search(r'<head[^>]*>', clean, re.I):
    out = re.sub(r'(<head[^>]*>)', lambda m: m.group(1) + '\n' + block, clean, count=1, flags=re.I)
elif re.search(r'<body[^>]*>', clean, re.I):
    out = re.sub(r'(<body[^>]*>)', lambda m: m.group(1) + '\n' + block, clean, count=1, flags=re.I)
else:
    out = block + '\n' + clean
if out == html:
    sys.exit(1)
bak = f + '.bytgon-analytics.bak'
if not os.path.exists(bak):
    shutil.copyfile(f, bak)
open(f, 'w', encoding='utf-8', errors='surrogateescape').write(out)
PY
    done < <(find "$ROOT" -maxdepth 7 -type f \( -iname '*.html' -o -iname '*.htm' \) -not -path '*/node_modules/*' -not -path '*/.git/*' -print0)
    echo "archivos: $n cambiados: $c"
    ;;

  remove)
    ROOT="$A"; [ -d "$ROOT" ] || { echo "carpeta no encontrada: $ROOT" >&2; exit 2; }
    c=0
    while IFS= read -r -d '' f; do
      if grep -q '<!-- bytgon-analytics:start' "$f"; then
        python3 - "$f" <<'PY' && c=$((c+1)) || true
import re, sys
f = sys.argv[1]
html = open(f, encoding='utf-8', errors='surrogateescape').read()
out = re.sub(r'<!-- bytgon-analytics:start [^>]*-->[\s\S]*?<!-- bytgon-analytics:end -->\s*', '', html)
if out == html: sys.exit(1)
open(f, 'w', encoding='utf-8', errors='surrogateescape').write(out)
PY
      fi
    done < <(find "$ROOT" -maxdepth 7 -type f \( -iname '*.html' -o -iname '*.htm' \) -not -path '*/node_modules/*' -print0)
    echo "limpiados: $c"
    ;;

  nginx)
    VH="$A"; [ -f "$VH" ] || { echo "vhost no encontrado: $VH" >&2; exit 2; }
    CONF_TXT="$(printf '%s' "$B" | base64 -d 2>/dev/null || true)"; [ -n "$CONF_TXT" ] || { echo "config vacia" >&2; exit 2; }
    KEY="$(printf '%s' "$CONF_TXT" | sed -n 's/.*data-site="\([^"]*\)".*/\1/p' | head -1)"
    NAME="$(basename "$VH" | sed 's/[^A-Za-z0-9._-]/_/g')"
    CONF_DIR=/etc/nginx/bytgon-analytics; BK_DIR="$CONF_DIR/backups"; STRAY="$CONF_DIR/stray"; mkdir -p "$CONF_DIR" "$BK_DIR" "$STRAY"; CONF="$CONF_DIR/$NAME.conf"
    SED_DIR="$(dirname "$VH")"
    for b in "$SED_DIR"/*.bytgon-analytics.bak; do [ -e "$b" ] && mv -f "$b" "$STRAY/$(basename "$b").$(date +%s)" || true; done 2>/dev/null || true
    printf '%s\n' "$CONF_TXT" > "$CONF"
    BK="$BK_DIR/$NAME.$(date +%s).conf"; cp "$VH" "$BK"
    python3 - "$VH" "$CONF" "$KEY" <<'PY'
import re, sys
vh, conf, key = sys.argv[1], sys.argv[2], sys.argv[3]
txt = open(vh, encoding='utf-8', errors='surrogateescape').read()
txt = re.sub(r'[ \t]*# bytgon-analytics:start[^\n]*\n[\s\S]*?# bytgon-analytics:end[^\n]*\n?', '', txt)
lines = txt.split('\n'); depth=0; cur=None; blocks=[]
for i,l in enumerate(lines):
    nc=re.sub(r'#.*$','',l)
    if depth==0 and re.match(r'\s*server\s*\{', nc): cur={'open':i,'serves':False,'close':-1}
    if cur and (re.search(r'\bproxy_pass\b', nc) or re.match(r'\s*root\s+\S', nc)): cur['serves']=True
    for ch in nc:
        if ch=='{': depth+=1
        elif ch=='}':
            depth-=1
            if depth==0 and cur: cur['close']=i; blocks.append(cur); cur=None
serving=[b for b in blocks if b['serves'] and b['close']>b['open']]
if not serving: sys.stderr.write('ningun bloque server sirve contenido (ni proxy_pass ni root)\n'); sys.exit(4)
inc='    # bytgon-analytics:start '+key+'\n    include '+conf+';\n    # bytgon-analytics:end'
inserts=[]
for b in serving:
    inserts.append((b['open'], inc))
    for i in range(b['open']+1, b['close']):
        m=re.match(r'(\s*)proxy_pass\b', lines[i])
        if m:
            ind=m.group(1); inserts.append((i, ind+'# bytgon-analytics:start '+key+'-ae\n'+ind+'proxy_set_header Accept-Encoding "";\n'+ind+'# bytgon-analytics:end'))
for at,block in sorted(inserts, key=lambda x:-x[0]): lines.insert(at+1, block)
open(vh,'w',encoding='utf-8',errors='surrogateescape').write('\n'.join(lines))
PY
    rc=$?
    if [ "$rc" != "0" ]; then cp "$BK" "$VH"; rm -f "$CONF"; echo "no se pudo inyectar (rc=$rc): vhost restaurado tal cual" >&2; exit 4; fi
    if nginx -t 2>/tmp/bytgon-ngt.$$; then systemctl reload nginx; echo "nginx: incluido y recargado"; rm -f /tmp/bytgon-ngt.$$; else cp "$BK" "$VH"; rm -f "$CONF"; echo "nginx -t fallo: vhost restaurado (la web no se ha tocado)" >&2; cat /tmp/bytgon-ngt.$$ >&2; rm -f /tmp/bytgon-ngt.$$; exit 3; fi
    ;;

  nginx-remove)
    VH="$A"; [ -f "$VH" ] || { echo "vhost no encontrado: $VH" >&2; exit 2; }
    NAME="$(basename "$VH" | sed 's/[^A-Za-z0-9._-]/_/g')"
    CONF_DIR=/etc/nginx/bytgon-analytics; BK_DIR="$CONF_DIR/backups"; mkdir -p "$BK_DIR"; CONF="$CONF_DIR/$NAME.conf"
    BK="$BK_DIR/$NAME.remove.$(date +%s).conf"; cp "$VH" "$BK"
    python3 - "$VH" <<PY
${NG_CLEAN_PY}
PY
    if nginx -t 2>/dev/null; then rm -f "$CONF"; systemctl reload nginx; echo "nginx: quitado y recargado"; else cp "$BK" "$VH"; echo "nginx -t fallo: vhost restaurado" >&2; exit 3; fi
    ;;

  *) echo "uso: $0 files <carpeta> <b64> | remove <carpeta> | nginx <vhost> <conf-b64> | nginx-remove <vhost> | check" >&2; exit 1 ;;
esac

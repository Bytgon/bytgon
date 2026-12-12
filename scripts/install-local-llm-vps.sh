#!/usr/bin/env bash
# =====================================================================
# scripts/install-local-llm-vps.sh — v52
# Convierte tu VPS en el cerebro local de Bytgon en UN comando:
#   1) Instala Ollama (si falta) y lo deja como servicio.
#   2) Descarga las bases compactas (Qwen2.5 0.5B + 1.5B).
#   3) Crea el modelo propio: bytgon-cc (+ bytgon-cc-nano).
#   4) Te deja el endpoint listo para /api/local-llm.
#
#   Uso:   bash scripts/install-local-llm-vps.sh [--max] [--coder]
#          --max    añade la base 3B y crea bytgon-cc-max
#          --coder  añade qwen2.5-coder 1.5B y crea bytgon-cc-coder
# =====================================================================
set -euo pipefail

BOLD='\033[1m'; GREEN='\033[32m'; YELLOW='\033[33m'; NC='\033[0m'
say() { echo -e "${BOLD}${GREEN}[bytgon-local]${NC} $*"; }
warn() { echo -e "${BOLD}${YELLOW}[bytgon-local]${NC} $*"; }

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODELFILE="$ROOT/models/bytgon-cc/Modelfile"

# 1) Ollama
if ! command -v ollama >/dev/null 2>&1; then
  say "Instalando Ollama…"
  curl -fsSL https://ollama.com/install.sh | sh
else
  say "Ollama ya instalado: $(ollama --version 2>/dev/null | head -1)"
fi

# Servicio en marcha (el instalador crea systemd; por si acaso)
if command -v systemctl >/dev/null 2>&1; then
  sudo systemctl enable ollama 2>/dev/null || true
  sudo systemctl start ollama 2>/dev/null || true
fi
# Espera a que el puerto responda
for i in $(seq 1 20); do
  curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1 && break
  [ "$i" = 1 ] && say "Esperando a que Ollama arranque…"
  sleep 1
done

# 2) Bases compactas
say "Descargando bases (una sola vez; quedan en /usr/share/ollama)…"
ollama pull qwen2.5:1.5b-instruct
ollama pull qwen2.5:0.5b-instruct

WANT_MAX=0; WANT_CODER=0
for a in "$@"; do
  [ "$a" = "--max" ] && WANT_MAX=1
  [ "$a" = "--coder" ] && WANT_CODER=1
done
[ "$WANT_MAX" = 1 ] && ollama pull qwen2.5:3b-instruct
[ "$WANT_CODER" = 1 ] && ollama pull qwen2.5-coder:1.5b-instruct

# 3) Crear bytgon-cc desde el Modelfile del repo (o embebido si no existe)
create_variant() { # $1=nombre $2=base
  local name="$1" base="$2" tmp
  say "Creando ${name} (base ${base})…"
  if [ -f "$MODELFILE" ]; then
    tmp="$(mktemp)"
    sed "s|^FROM .*|FROM ${base}|" "$MODELFILE" > "$tmp"
    ollama create "$name" -f "$tmp"
    rm -f "$tmp"
  else
    warn "No encuentro $MODELFILE — creando con persona embebida mínima."
    ollama create "$name" -f /dev/stdin <<EOF
FROM ${base}
PARAMETER temperature 0.6
PARAMETER num_ctx 8192
SYSTEM """Eres Bytgon CC (Compact Cognition), el modelo propio, local y open-source del agente Bytgon: compacto, veloz y ultra razonador. Responde en el idioma del usuario: primero lo esencial en 1-3 frases, luego el detalle solo si aporta. Calcula paso a paso, sé honesto con tus límites e integra los bloques [MEMORIA BYTGON]/[PLAN]/[COUNCIL] sin citarlos."""
EOF
  fi
}
create_variant "bytgon-cc"      "qwen2.5:1.5b-instruct"
create_variant "bytgon-cc-nano" "qwen2.5:0.5b-instruct"
[ "$WANT_MAX" = 1 ]   && create_variant "bytgon-cc-max"   "qwen2.5:3b-instruct"
[ "$WANT_CODER" = 1 ] && create_variant "bytgon-cc-coder" "qwen2.5-coder:1.5b-instruct"

# 4) Nota de entorno
if ! grep -qs '^OLLAMA_URL=' "$ROOT/.env" 2>/dev/null; then
  echo 'OLLAMA_URL=http://127.0.0.1:11434' >> "$ROOT/.env" || true
  say "Añadido OLLAMA_URL a .env"
fi

say "Prueba rápida:"
ollama run bytgon-cc "Preséntate en una frase." || true

echo
say "✅ Listo. En el panel de Bytgon: sección 🐉 Modelos locales → runtime VPS."
say "   El endpoint /api/local-llm ya detectará Ollama automáticamente."

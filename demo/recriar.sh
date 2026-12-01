#!/bin/bash
# Recria todo o ambiente de demonstração: bancos demo_* (estrutura + catálogos), API e front, e os dados fictícios.
set -euo pipefail
PASTA="$(cd "$(dirname "$0")" && pwd)"
"$PASTA/criar_bancos.sh"
"$PASTA/subir.sh"
cd "$PASTA/.."
node demo/gerar_dados.js

#!/bin/bash
# Grava uma sessão logada no front de demonstração (container saxweb-demo) e imprime o cookie.
# Uso: api/demo/sessao.sh [SID] [usuario_id=1] [modulo=1]
#   SID: identificador da sessão (ex.: openssl rand -hex 16; o CodeIgniter 4.7 só aceita 32 caracteres); se omitido, é gerado. Use o cookie
#        ci_session=<SID> em http://localhost:8095 (navegador, curl -b "ci_session=<SID>" ou Chrome headless).
#   usuario_id: 1 = Demonstração (supervisor); 2 a 5 = colaboradores fictícios sem supervisor
#               (para os prints de "Acesso Negado").
#   modulo: 1 Vendas, 2 Compras, 3 Financeiro, 11 Parâmetros (troque depois abrindo /modulos/ID).
set -euo pipefail
SID="${1:-$(openssl rand -hex 16)}"
USUARIO="${2:-1}"
MODULO="${3:-1}"
CONTAINER="${CONTAINER_FRONT:-saxweb-demo}"
PASTA="$(cd "$(dirname "$0")" && pwd)"
cd "$PASTA/.."
TOKEN="$(node demo/token.js "$USUARIO")"
DADOS="$(node -e '
  const u = Number(process.argv[1]);
  const c = require("./demo/dados/colaboradores.js").find((x) => x.codigo === u) || { nome: "Demonstração", supervisor: "S" };
  process.stdout.write(c.nome + "|" + c.supervisor);' "$USUARIO")"
NOME="${DADOS%|*}"; SUP="${DADOS##*|}"
docker cp "$PASTA/sessao.php" "$CONTAINER":/tmp/sessao_demo.php >/dev/null
docker exec "$CONTAINER" php /tmp/sessao_demo.php "$SID" "$TOKEN" "$USUARIO" "$NOME" "$SUP" "$MODULO" >/dev/null
echo "SID=$SID"
echo "Cookie: ci_session=$SID  (http://localhost:8095 — $NOME, supervisor $SUP)"

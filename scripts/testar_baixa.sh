#!/bin/bash
# Testes da baixa de títulos antes do commit: os testes de unidade (test/financeiro, banco simulado, inclui a trava
# scripts/verificar_baixas.js) e os de integração com MySQL de verdade (test/integracao, bancos descartáveis itbaixa_*).
# Recria os bancos de teste no início, apaga no fim (mesmo com falha) e sai com erro se algum teste falhar.
#
# Uso: scripts/testar_baixa.sh                (da raiz da API)
#      INTEGRACAO_MANTER=1 scripts/testar_baixa.sh   mantém os bancos itbaixa_* para investigar uma falha
# Variáveis: INTEGRACAO_DB_HOST/PORT (127.0.0.1:3307), INTEGRACAO_PREFIXO (itbaixa), INTEGRACAO_ORIGEM (demo) ou
#            INTEGRACAO_ESTRUTURA (arquivo de estrutura exportado; ver test/integracao/README.md).
set -uo pipefail

cd "$(dirname "$0")/.."
inicio=$(date +%s)
falhou=0

echo "== 1/3 Testes de unidade da baixa (test/financeiro)"
npx jest test/financeiro || falhou=1

echo "== 2/3 Bancos de teste"
if [ -n "${INTEGRACAO_ESTRUTURA:-}" ]; then
  node test/integracao/banco/estrutura.js criar --de-arquivo "$INTEGRACAO_ESTRUTURA" || exit 1
else
  node test/integracao/banco/estrutura.js criar || exit 1
fi
node -e "require('./test/integracao/banco/cenario').gravarBase().catch((e) => { console.error(e.message); process.exit(1); })" || exit 1

echo "== 3/3 Testes de integração (test/integracao)"
# --no-turbo-escape: no Node 20 uma compilação do V8 (escape analysis) às vezes não termina e o processo não sai
INTEGRACAO_REUSAR=1 node --no-turbo-escape node_modules/jest/bin/jest.js -c jest.integracao.config.js || falhou=1

if [ "${INTEGRACAO_MANTER:-}" != "1" ]; then
  node test/integracao/banco/estrutura.js apagar >/dev/null || true
fi

echo "Tempo total: $(( $(date +%s) - inicio ))s"
if [ "$falhou" != "0" ]; then echo "FALHOU: corrija antes do commit."; exit 1; fi
echo "OK: baixa de títulos conferida."

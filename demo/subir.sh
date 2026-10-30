#!/bin/bash
# Sobe o ambiente de demonstração:
#  - API demo na porta 3030 (DB_PREFIX=demo, sem as rotinas agendadas — sem-cron.js)
#  - front saxweb-demo (container) na porta 8095 apontando para essa API
#  - Conciliadora simulada na porta 3099 (demo/conciliadora_simulada.js)
# Reexecutar reinicia os dois. Log da API: $TMPDIR/saxweb-demo/api.log
#
# Variáveis opcionais: PORTA_API (3030), PORTA_FRONT (8095), PORTA_CONCILIADORA (3099), FRONT_DIR (/Users/rodneyfarias/saxweb3.0),
#                      IMAGEM_FRONT (saxweb30-app), VOLUME_VENDOR (saxweb30_vendor)
set -euo pipefail

PORTA_API="${PORTA_API:-3030}"
PORTA_FRONT="${PORTA_FRONT:-8095}"
FRONT_DIR="${FRONT_DIR:-/Users/rodneyfarias/saxweb3.0}"
IMAGEM_FRONT="${IMAGEM_FRONT:-saxweb30-app}"
VOLUME_VENDOR="${VOLUME_VENDOR:-saxweb30_vendor}"
PASTA_API="$(cd "$(dirname "$0")/.." && pwd)"
RUN="${TMPDIR:-/tmp}/saxweb-demo"; mkdir -p "$RUN"

# --- Conciliadora simulada (a API demo chama este endereço no lugar da Conciliadora) ---
PORTA_CONCILIADORA="${PORTA_CONCILIADORA:-3099}"
if [ -f "$RUN/conciliadora.pid" ] && kill -0 "$(cat "$RUN/conciliadora.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/conciliadora.pid")"; sleep 1
fi
nohup node "$(dirname "$0")/conciliadora_simulada.js" "$PORTA_CONCILIADORA" > "$RUN/conciliadora.log" 2>&1 &
echo $! > "$RUN/conciliadora.pid"

# --- API ---
if [ -f "$RUN/api.pid" ] && kill -0 "$(cat "$RUN/api.pid")" 2>/dev/null; then
  kill "$(cat "$RUN/api.pid")"; sleep 1
fi
PID_PORTA="$(lsof -tiTCP:"$PORTA_API" -sTCP:LISTEN 2>/dev/null || true)"
if [ -n "$PID_PORTA" ]; then
  echo "A porta $PORTA_API está ocupada pelo processo $PID_PORTA (não iniciado por este script). Encerre-o antes." >&2
  exit 1
fi
cd "$PASTA_API"
# As variáveis do ambiente prevalecem sobre o .env (dotenv não sobrescreve): o demo usa sempre o MySQL local
# (DEMO_DB_HOST/DEMO_DB_PORT) com uma empresa só (MULTI_EMPRESA=N), mesmo com o .env apontando para outra
# base ou com várias empresas; usuário e senha: DB_USER/DB_PASSWORD ou, sem eles, DB_LOCAL_*; as PLUGZAPI_* são exigidas
# pelo dotenv-safe e ficam vazias na demonstração (sem envio de WhatsApp)
PLUGZAPI_INSTANCIA= PLUGZAPI_TOKEN= PLUGZAPI_CLIENT_TOKEN= PLUGZAPI_TEST= \
CONCILIADORA_URL_SIMULADA="http://127.0.0.1:$PORTA_CONCILIADORA/api" \
MULTI_EMPRESA=N DB_HOST="${DEMO_DB_HOST:-127.0.0.1}" DB_PORT="${DEMO_DB_PORT:-3307}" DB_PREFIX=demo PORT="$PORTA_API" nohup node -r ./demo/sem-cron.js app.js > "$RUN/api.log" 2>&1 &
echo $! > "$RUN/api.pid"
for i in $(seq 1 30); do
  lsof -tiTCP:"$PORTA_API" -sTCP:LISTEN >/dev/null 2>&1 && break
  sleep 1
done
lsof -tiTCP:"$PORTA_API" -sTCP:LISTEN >/dev/null 2>&1 || { echo "A API não subiu; veja $RUN/api.log" >&2; tail -20 "$RUN/api.log" >&2; exit 1; }
echo "API demo: http://localhost:$PORTA_API (PID $(cat "$RUN/api.pid"), log $RUN/api.log)"

# --- Front ---
# O JS das telas chama a API pelo endereço fixo em public/dist/js/api_config.js (não usa o API_URL do
# container). Gera uma cópia com a porta da API demo e monta por cima do original, só neste container
# (o arquivo versionado não é alterado; a cópia fica fora do repositório, em $RUN).
sed -E "s#^const api_url = \"[^\"]*\";#const api_url = \"http://localhost:$PORTA_API\";#" \
  "$FRONT_DIR/public/dist/js/api_config.js" > "$RUN/api_config.js"
grep -q "localhost:$PORTA_API" "$RUN/api_config.js" || { echo "Não consegui trocar o api_url em api_config.js" >&2; exit 1; }
docker rm -f saxweb-demo >/dev/null 2>&1 || true
docker run -d --name saxweb-demo -p "$PORTA_FRONT":80 \
  -v "$FRONT_DIR":/var/www/html -v "$VOLUME_VENDOR":/var/www/html/vendor \
  -v "$RUN/api_config.js":/var/www/html/public/dist/js/api_config.js:ro \
  -e API_URL="http://host.docker.internal:$PORTA_API" "$IMAGEM_FRONT" >/dev/null
echo "Front demo: http://localhost:$PORTA_FRONT (container saxweb-demo)"
echo "Sessão logada: $(dirname "$0")/sessao.sh [SID]   — ou entre com o usuário demo / senha Demo@2026"

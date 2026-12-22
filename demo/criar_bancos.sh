#!/bin/bash
# Recria do zero os bancos do ambiente de demonstração (demo_*) com a mesma ESTRUTURA dos bancos
# de origem (engepad_* por padrão) — nenhum dado é copiado aqui. Os catálogos públicos/técnicos são
# copiados por copiar_catalogos.sh e os dados fictícios são gerados por gerar_dados.js.
#
# Uso: api/demo/criar_bancos.sh [prefixo_origem] [prefixo_destino]
#      (padrão: engepad -> demo)
#
# Credenciais: usa DB_USER/DB_PASSWORD do .env da API (nada é gravado neste arquivo) e o
# mysql/mysqldump de dentro do container MySQL (variável MYSQL_CONTAINER, padrão mysql56).
set -euo pipefail

ORIGEM="${1:-engepad}"
DESTINO="${2:-demo}"
CONTAINER="${MYSQL_CONTAINER:-mysql56}"
# pedagogico: tabela feriado (Financeiro > Cadastros > Feriados) e turma
# sped_efd: CIAP (prod_ciap e mvto_ciap)
BANCOS="publico principal financeiro xlog producao pedagogico sped_efd"

if [ "$DESTINO" = "$ORIGEM" ] || [ "$DESTINO" = "engepad" ]; then
  echo "Destino inválido: $DESTINO" >&2; exit 1
fi

PASTA_API="$(cd "$(dirname "$0")/.." && pwd)"
ler_env() { grep -E "^$1=" "$PASTA_API/.env" | head -1 | tr -d '\r' | cut -d= -f2- | sed -E "s/^['\"]//;s/['\"]$//"; }
DB_USER="$(ler_env DB_USER)"; DB_USER="${DB_USER:-xkey}"
DB_PASSWORD="$(ler_env DB_PASSWORD)"

mysql_c() { docker exec -i -e P="$DB_PASSWORD" -e U="$DB_USER" "$CONTAINER" sh -c 'mysql -h127.0.0.1 -u"$U" -p"$P" --default-character-set=utf8 "$@"' -- "$@" 2>&1 | grep -v "Using a password" || true; }
dump_c() { docker exec -i -e P="$DB_PASSWORD" -e U="$DB_USER" "$CONTAINER" sh -c 'mysqldump -h127.0.0.1 -u"$U" -p"$P" --default-character-set=utf8 "$@"' -- "$@" 2> >(grep -v "Using a password" >&2); }

# O usuário da API precisa de permissão nos bancos de destino
GRANTS="$(mysql_c -N -e "SHOW GRANTS")"
if ! echo "$GRANTS" | grep -qE "ON \*\.\*|ON \`${DESTINO}_"; then
  echo "O usuário $DB_USER não tem permissão em ${DESTINO}_*. Conceda com o root do container:" >&2
  echo "  docker exec -it $CONTAINER sh -c 'mysql -uroot -p\"\$MYSQL_ROOT_PASSWORD\" -e \"GRANT ALL ON \\\`${DESTINO}\\\\_%\\\`.* TO '\\''$DB_USER'\\''@'\\''%'\\''\"'" >&2
  exit 1
fi

# Cria todos os bancos vazios antes de importar: há views de um banco que leem tabelas de outro
for b in $BANCOS; do
  o="${ORIGEM}_$b"; d="${DESTINO}_$b"
  if mysql_c -N -e "SHOW DATABASES LIKE '$o'" | grep -q "$o"; then
    mysql_c -e "SET FOREIGN_KEY_CHECKS=0; DROP DATABASE IF EXISTS \`$d\`; CREATE DATABASE \`$d\` DEFAULT CHARACTER SET latin1"
    # mysql_c não para no erro: se o DROP falhou, o banco antigo (com dados e histórico) continuaria aí
    if [ "$(mysql_c -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$d'")" != "0" ]; then
      echo "Não foi possível apagar o banco $d (o DROP DATABASE falhou): confira e rode de novo." >&2; exit 1
    fi
  else
    echo "Banco de origem $o não existe — ignorado." >&2
  fi
done

importar() {
  local o="${ORIGEM}_$1" d="${DESTINO}_$1"
  # Estrutura: tabelas, views, triggers e rotinas, sem dados; troca as referências ao prefixo de origem,
  # zera o AUTO_INCREMENT e tira o DEFINER (o objeto passa a ser do usuário que importa)
  dump_c --no-data --routines --triggers --add-drop-trigger --skip-comments --single-transaction "$o" \
    | sed -E "s/\`${ORIGEM}_/\`${DESTINO}_/g; s/([^a-zA-Z0-9_])${ORIGEM}_(principal|publico|financeiro|xlog|producao|sped_efd|pedagogico)/\1${DESTINO}_\2/g; s/ AUTO_INCREMENT=[0-9]+//; s/DEFINER=\`[^\`]*\`@\`[^\`]*\`//g" \
    | mysql_c "$d"
}

# Duas passadas: a segunda refaz os bancos cuja importação citou um objeto de outro banco ainda não criado
PENDENTES=""
for b in $BANCOS; do
  mysql_c -N -e "SHOW DATABASES LIKE '${DESTINO}_$b'" | grep -q . || continue
  echo "== ${ORIGEM}_$b -> ${DESTINO}_$b"
  SAIDA="$(importar "$b")"
  if [ -n "$SAIDA" ]; then PENDENTES="$PENDENTES $b"; fi
done
for b in $PENDENTES; do
  echo "== 2ª passada: ${DESTINO}_$b"
  SAIDA="$(importar "$b")"
  if [ -n "$SAIDA" ]; then echo "$SAIDA" >&2; echo "Falha ao importar ${DESTINO}_$b" >&2; exit 1; fi
done
# Colunas da separação (seção 4 do scripts_banco/script_separacao_caixa_parametros.sql) que faltam na base
# de origem: sem SITUACAO a Separação pendente responde 500 (Unknown column 'm.SITUACAO')
coluna_separacao() {
  local existe
  existe="$(mysql_c -N -e "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='${DESTINO}_principal' AND table_name='movimento_pro_orca' AND column_name='$1'")"
  if [ "$existe" = "0" ]; then
    mysql_c -e "ALTER TABLE \`${DESTINO}_principal\`.movimento_pro_orca ADD COLUMN $1 $2"
    echo "   ${DESTINO}_principal.movimento_pro_orca: coluna $1 criada"
  fi
}
coluna_separacao CAIXA_ID "INT NULL AFTER CONTATO_ID"
coluna_separacao DATA_INICIO_SEPARACAO "DATETIME NULL AFTER CAIXA_ID"
coluna_separacao DATA_FIM_SEPARACAO "DATETIME NULL AFTER DATA_INICIO_SEPARACAO"
coluna_separacao ORIGEM "VARCHAR(20) DEFAULT 'SAXWEB' AFTER DATA_FIM_SEPARACAO"
coluna_separacao SITUACAO "ENUM('A', 'AL', 'L') NOT NULL DEFAULT 'A' AFTER DATA_REGISTRO"

for b in $BANCOS; do
  echo "   ${DESTINO}_$b: $(mysql_c -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DESTINO}_$b'") tabelas/views"
done

# Conferência: nenhuma view/trigger/rotina dos bancos de destino pode citar o prefixo de origem
REST="$(mysql_c -N -e "
  SELECT CONCAT('view ',table_schema,'.',table_name) FROM information_schema.views WHERE table_schema LIKE '${DESTINO}\\_%' AND view_definition LIKE '%${ORIGEM}\\_%'
  UNION ALL SELECT CONCAT('trigger ',trigger_schema,'.',trigger_name) FROM information_schema.triggers WHERE trigger_schema LIKE '${DESTINO}\\_%' AND action_statement LIKE '%${ORIGEM}\\_%'
  UNION ALL SELECT CONCAT('rotina ',routine_schema,'.',routine_name) FROM information_schema.routines WHERE routine_schema LIKE '${DESTINO}\\_%' AND routine_definition LIKE '%${ORIGEM}\\_%'")"
if [ -n "$REST" ]; then echo "ATENÇÃO: objetos ainda citam ${ORIGEM}_:"; echo "$REST"; exit 1; fi
echo "Estrutura criada. Copiando os catálogos públicos/técnicos..."
"$(dirname "$0")/copiar_catalogos.sh" "$ORIGEM" "$DESTINO"
echo "Pronto. Próximo passo: suba a API demo (demo/subir.sh) e rode node demo/gerar_dados.js"

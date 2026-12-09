#!/bin/bash
# Cria a base MODELO (modelo_*): a matriz de onde sai a base de todo cliente novo (rota POST /implantacao).
#
# Copia da origem (engepad_* por padrão) só a ESTRUTURA (tabelas, views, triggers e rotinas, sem dados e sem
# DEFINER) e os catálogos oficiais e técnicos (lista em implantacao/catalogos.txt, a mesma da rota). Nenhuma tabela
# de cadastro, movimento, log ou configuração de empresa é copiada. Ficam de fora os objetos de manutenção da
# origem: backups (bkp_*), temporários (temp000...), *_old e as tabelas de nome com ponto (engepad_principal.venda).
#
# A estrutura e as versões anotadas (principal.versao_script_sax) vêm da MESMA origem, então a modelo nasce
# consistente: o "Atualizar banco" (ou o último passo da rota) só aplica o que for mais novo que a origem.
#
# Uso:  implantacao/criar_modelo.sh [prefixo_origem] [prefixo_destino]      (padrão: engepad -> modelo)
# Roda no servidor do MySQL ou em qualquer máquina com mysql/mysqldump no PATH (cliente 5.6 ou mais novo).
#
# Variáveis opcionais: MYSQL_HOST_ORIGEM e MYSQL_HOST_DESTINO (padrão: DB_LOCAL_HOST ou DB_HOST do .env da API, ou
# 127.0.0.1), MYSQL_PORTA (padrão DB_PORT ou 3306). Credenciais: DB_USER/DB_PASSWORD do .env da API; a senha vai só
# pela variável MYSQL_PWD do processo, nunca na linha de comando nem neste arquivo.
set -euo pipefail

ORIGEM="${1:-engepad}"
DESTINO="${2:-modelo}"
# sped_efd e pedagogico fazem parte da implantação do desktop; o demo não cria o sped_efd, a base de cliente precisa
BANCOS="publico principal financeiro producao xlog pedagogico sped_efd"

for p in "$ORIGEM" "$DESTINO"; do
  [[ "$p" =~ ^[A-Za-z0-9_]{1,40}$ ]] || { echo "Prefixo inválido: $p" >&2; exit 1; }
done
if [ "$DESTINO" = "$ORIGEM" ] || [ "$DESTINO" = "engepad" ] || [ "$DESTINO" = "demo" ]; then
  echo "Destino inválido: $DESTINO" >&2; exit 1
fi

PASTA_API="$(cd "$(dirname "$0")/.." && pwd)"
ler_env() { grep -E "^$1=" "$PASTA_API/.env" | head -1 | tr -d '\r' | cut -d= -f2- | sed -E "s/^['\"]//;s/['\"]$//" || true; }
DB_USER="$(ler_env DB_USER)"; DB_USER="${DB_USER:-xkey}"
export MYSQL_PWD="$(ler_env DB_PASSWORD)"
HOST_PADRAO="$(ler_env DB_LOCAL_HOST)"; HOST_PADRAO="${HOST_PADRAO:-$(ler_env DB_HOST)}"; HOST_PADRAO="${HOST_PADRAO:-127.0.0.1}"
HOST_O="${MYSQL_HOST_ORIGEM:-$HOST_PADRAO}"
HOST_D="${MYSQL_HOST_DESTINO:-$HOST_PADRAO}"
PORTA="${MYSQL_PORTA:-$(ler_env DB_PORT)}"; PORTA="${PORTA:-3306}"

mysql_o() { mysql -h"$HOST_O" -P"$PORTA" -u"$DB_USER" --default-character-set=utf8 "$@"; }
mysql_d() { mysql -h"$HOST_D" -P"$PORTA" -u"$DB_USER" --default-character-set=utf8 "$@"; }
dump_o()  { mysqldump -h"$HOST_O" -P"$PORTA" -u"$DB_USER" --default-character-set=utf8 "$@"; }

# Objetos de manutenção que não fazem parte da estrutura oficial
FILTRO_FORA="(table_name LIKE 'bkp\\_%' OR table_name LIKE '%.%' OR table_name LIKE '%\\_old' OR table_name LIKE '%-old' OR table_name REGEXP '^temp[0-9]+\$')"

# O destino não pode existir (a rota e este script nunca apagam banco): para refazer, apague os modelo_* à mão
for b in $BANCOS; do
  mysql_o -N -e "SHOW DATABASES LIKE '${ORIGEM}_$b'" | grep -q . || { echo "Banco de origem ${ORIGEM}_$b não existe." >&2; exit 1; }
  if mysql_d -N -e "SHOW DATABASES LIKE '${DESTINO}_$b'" | grep -q .; then
    echo "O banco ${DESTINO}_$b já existe: nada foi alterado. Para refazer, apague os bancos ${DESTINO}_* antes." >&2; exit 1
  fi
done

# Cria todos os bancos vazios antes de importar: há views de um banco que leem tabelas de outro
for b in $BANCOS; do
  mysql_d -e "CREATE DATABASE \`${DESTINO}_$b\` DEFAULT CHARACTER SET latin1"
done

importar() {
  local b="$1" o="${ORIGEM}_$1" d="${DESTINO}_$1"
  local ignorar
  ignorar="$(mysql_o -N -e "SELECT CONCAT('--ignore-table=', table_schema, '.', table_name) FROM information_schema.tables WHERE table_schema='$o' AND $FILTRO_FORA")"
  # Estrutura sem dados; troca as referências ao prefixo de origem, zera o AUTO_INCREMENT e tira o DEFINER
  # (o objeto passa a ser do usuário que importa)
  # shellcheck disable=SC2086
  dump_o --no-data --routines --triggers --add-drop-trigger --skip-comments --single-transaction $ignorar "$o" \
    | sed -E "s/\`${ORIGEM}_/\`${DESTINO}_/g; s/([^a-zA-Z0-9_])${ORIGEM}_(principal|publico|financeiro|xlog|producao|sped_efd|pedagogico)/\1${DESTINO}_\2/g; s/ AUTO_INCREMENT=[0-9]+//; s/DEFINER=\`[^\`]*\`@\`[^\`]*\`//g" \
    | mysql_d "$d"
}

# Duas passadas: a segunda refaz os bancos cuja importação citou um objeto de outro banco ainda não criado
PENDENTES=""
for b in $BANCOS; do
  echo "== ${ORIGEM}_$b -> ${DESTINO}_$b"
  if ! importar "$b" 2>/dev/null; then PENDENTES="$PENDENTES $b"; fi
done
for b in $PENDENTES; do
  echo "== 2ª passada: ${DESTINO}_$b"
  importar "$b" || { echo "Falha ao importar ${DESTINO}_$b" >&2; exit 1; }
done

# Conferência: nenhuma view/trigger/rotina dos bancos de destino pode citar o prefixo de origem
REST="$(mysql_d -N -e "
  SELECT CONCAT('view ',table_schema,'.',table_name) FROM information_schema.views WHERE table_schema LIKE '${DESTINO}\\_%' AND view_definition LIKE '%${ORIGEM}\\_%'
  UNION ALL SELECT CONCAT('trigger ',trigger_schema,'.',trigger_name) FROM information_schema.triggers WHERE trigger_schema LIKE '${DESTINO}\\_%' AND action_statement LIKE '%${ORIGEM}\\_%'
  UNION ALL SELECT CONCAT('rotina ',routine_schema,'.',routine_name) FROM information_schema.routines WHERE routine_schema LIKE '${DESTINO}\\_%' AND routine_definition LIKE '%${ORIGEM}\\_%'")"
if [ -n "$REST" ]; then echo "ATENÇÃO: objetos ainda citam ${ORIGEM}_:"; echo "$REST"; exit 1; fi

# Catálogos: banco:tabela [limpeza]. Dados copiados por mysqldump, para valer também com a origem em outro servidor
echo "Copiando os catálogos..."
while read -r item resto; do
  [ -z "$item" ] && continue
  case "$item" in \#*) continue;; esac
  b="${item%%:*}"; t="${item#*:}"
  existe="$(mysql_o -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${ORIGEM}_$b' AND table_name='$t'")"
  if [ "$existe" != "1" ]; then echo "   (sem ${ORIGEM}_$b.$t na origem: ignorado)"; continue; fi
  { echo "SET FOREIGN_KEY_CHECKS=0; SET SESSION sql_mode='';"
    dump_o --no-create-info --skip-triggers --skip-comments --single-transaction --skip-add-locks --skip-disable-keys "${ORIGEM}_$b" "$t"
  } | mysql_d "${DESTINO}_$b"
  printf "   %-40s %8s\n" "${DESTINO}_$b.$t" "$(mysql_d -N -e "SELECT COUNT(*) FROM \`${DESTINO}_$b\`.\`$t\`")"
done < "$(dirname "$0")/catalogos.txt"

# Parâmetros: zera o que aponta para pastas e backups do cliente de origem
# (as colunas não aceitam NULL: ULT_BACKUP volta ao valor padrão da coluna)
mysql_d -e "SET SESSION sql_mode=''; UPDATE \`${DESTINO}_principal\`.parametros SET FOTOS='', DIRIMPR_PCP='', ULT_BACKUP='0000-00-00 00:00:00'"

echo "Resumo da base ${DESTINO}:"
for b in $BANCOS; do
  echo "   ${DESTINO}_$b: $(mysql_d -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DESTINO}_$b'") tabelas/views"
done
echo "   versões anotadas: $(mysql_d -N -e "SELECT COUNT(*), IFNULL(MAX(versao),'-') FROM \`${DESTINO}_principal\`.versao_script_sax" | tr '\t' ' ') (origem: $(mysql_o -N -e "SELECT COUNT(*), IFNULL(MAX(versao),'-') FROM \`${ORIGEM}_principal\`.versao_script_sax" | tr '\t' ' '))"
echo "Pronto. Registre a base no cadastro central e rode o \"Atualizar banco\" para trazer as versões mais novas que a origem."

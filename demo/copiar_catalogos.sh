#!/bin/bash
# Copia dos bancos de origem (engepad_*) para os de demonstração (demo_*) SOMENTE os catálogos
# públicos/técnicos: tabelas oficiais (IBGE, NCM, CEST, CNAE, FEBRABAN, IBPT...), o catálogo de
# permissões/menus do SAX e os parâmetros técnicos do sistema. Nenhuma tabela com dados de
# empresa, cliente, fornecedor, colaborador ou movimento é copiada (essas são geradas por gerar_dados.js).
#
# Uso: api/demo/copiar_catalogos.sh [prefixo_origem] [prefixo_destino]   (padrão: engepad -> demo)
set -euo pipefail

ORIGEM="${1:-engepad}"
DESTINO="${2:-demo}"
CONTAINER="${MYSQL_CONTAINER:-mysql56}"
[ "$DESTINO" = "engepad" ] && { echo "Destino inválido" >&2; exit 1; }

PASTA_API="$(cd "$(dirname "$0")/.." && pwd)"
ler_env() { grep -E "^$1=" "$PASTA_API/.env" | head -1 | tr -d '\r' | cut -d= -f2- | sed -E "s/^['\"]//;s/['\"]$//"; }
DB_USER="$(ler_env DB_USER)"; DB_USER="${DB_USER:-xkey}"
DB_PASSWORD="$(ler_env DB_PASSWORD)"
mysql_c() { docker exec -i -e P="$DB_PASSWORD" -e U="$DB_USER" "$CONTAINER" sh -c 'mysql -h127.0.0.1 -u"$U" -p"$P" --default-character-set=utf8 "$@"' -- "$@" 2>&1 | grep -v "Using a password" || true; }

# banco:tabela  — motivo (o mesmo texto está na README)
CATALOGOS="
publico:estados                 IBGE - unidades da federação
publico:municipios              IBGE - municípios
publico:paises                  BACEN/IBGE - países
publico:class_fiscal            NCM (classificação fiscal)
publico:cad_cest                CEST
publico:ibpt                    IBPT - alíquotas aproximadas por NCM
publico:cad_ativ                CNAE - atividades econômicas
publico:cad_anp                 ANP - códigos de combustíveis
publico:lista_servicos          LC 116 - lista de serviços
publico:lista_servicos_nbs      NBS - nomenclatura de serviços
publico:fundo_combate_pobreza   FCP por UF
publico:bancos                  FEBRABAN - lista de bancos
publico:modulos_sistema         módulos do SAX (menu do desktop)
publico:formularios             telas do SAX (catálogo técnico)
publico:webservice_tabela       catálogo técnico de tabelas do webservice
publico:webservice_campo        catálogo técnico de campos do webservice
principal:permissoes_modulo     catálogo de permissões - módulos
principal:permissoes_item       catálogo de permissões - itens (inclui os códigos 1000+ do SAX Web)
principal:permissoes_funcoes    catálogo de permissões - funções (.01 Consultar, .02 Novo...)
principal:pag_ini_usuario       páginas iniciais possíveis do SAX Web
principal:parametro_api_sax     tokens de aplicação (header token-api-sax) e o que cada um pode acessar
principal:parametros            parâmetros técnicos do sistema (sem dados de empresa)
principal:classificacao_tributaria_ibscbs  Reforma tributária - cClassTrib
principal:situacao_tributaria_ibscbs       Reforma tributária - CST IBS/CBS
principal:codigos_nfse_nac      NFS-e Nacional - códigos de tributação
principal:camex                 Lista Camex (NCMs da tabela Camex de Vendas > Tributações; os itens manuais são gerados por gerar_dados.js)
principal:versao_sax            versões do SAX (o desktop/API consultam)
principal:plano_contabil_receita  Receita Federal - plano de contas referencial (catálogo oficial, igual em todas as bases)
"

while read -r item motivo <&3; do
  [ -z "$item" ] && continue
  b="${item%%:*}"; t="${item#*:}"
  o="\`${ORIGEM}_$b\`.\`$t\`"; d="\`${DESTINO}_$b\`.\`$t\`"
  existe="$(mysql_c -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${ORIGEM}_$b' AND table_name='$t'")"
  if [ "$existe" != "1" ]; then echo "   (sem $o na origem — ignorado)"; continue; fi
  SAIDA="$(mysql_c -e "SET SESSION sql_mode=''; DELETE FROM $d; INSERT INTO $d SELECT * FROM $o;")"
  [ -n "$SAIDA" ] && { echo "$SAIDA" >&2; echo "Falha ao copiar $t" >&2; exit 1; }
  printf "   %-45s %8s  %s\n" "${DESTINO}_$b.$t" "$(mysql_c -N -e "SELECT COUNT(*) FROM $d")" "$motivo"
done 3<<< "$CATALOGOS"

# Parâmetros: a linha copiada não tem dados de empresa, mas zera o que aponta para pastas/servidores do cliente
mysql_c -e "UPDATE \`${DESTINO}_principal\`.parametros SET FOTOS='', DIRIMPR_PCP='', ULT_BACKUP=NULL" < /dev/null
echo "Catálogos copiados."

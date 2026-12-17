#!/bin/bash
# Copia o ambiente de demonstração (demo_*, MySQL local) COM os dados fictícios para outro prefixo e servidor,
# para um acesso de teste fora desta máquina (ex.: avaliação da Shopee Open Platform, chamado 52493).
#
# Uso:  demo/publicar_demo.sh <prefixo_destino> <servidor> [porta]
#       RECRIAR=S demo/publicar_demo.sh saxdemo 192.168.100.241     apaga e refaz o destino
#
# - Só lê o demo_*. Sem RECRIAR=S, recusa destino que já exista. O destino tem de começar por "saxdemo".
# - Os gatilhos entram só depois dos dados: com eles ativos a carga duplica linhas (ex.: cad_orca_status).
# - Ficam de fora as tabelas bkp e as de nome com ponto ("demo_principal.config_pdv"...), vazias e sem uso.
# - NÃO limpa senhas, tokens nem integrações: o demo usa senhas escritas no repositório. Faça a limpeza antes de
#   expor o banco (docs/conciliacao_marketplace/05_shopee_levantamento.md, seção 6).
set -euo pipefail
D="${1:-}"; H="${2:-}"; PORTA="${3:-3306}"
case "$D" in saxdemo*) ;; *) echo "Uso: $0 <prefixo que comece por saxdemo> <servidor> [porta]" >&2; exit 1;; esac
[[ "$D" =~ ^[a-z0-9_]+$ ]] && [ -n "$H" ] || { echo "Prefixo ou servidor inválido." >&2; exit 1; }
CONTAINER="${MYSQL_CONTAINER:-mysql56}"; BANCOS="publico principal financeiro xlog producao pedagogico"
ENV_API="${ENV_API:-$(cd "$(dirname "$0")/.." && pwd)/.env}"
ler() { grep -E "^$1=" "$ENV_API" | head -1 | tr -d '\r' | cut -d= -f2- | sed -E "s/^['\"]//;s/['\"]$//"; }
U="$(ler DB_USER)"; P="$(ler DB_PASSWORD)"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
loc() { docker exec -i -e MYSQL_PWD="$P" -e U="$U" "$CONTAINER" sh -c 'mysql -h127.0.0.1 -u"$U" --default-character-set=utf8 "$@"' -- "$@"; }
dump() { docker exec -i -e MYSQL_PWD="$P" -e U="$U" "$CONTAINER" sh -c 'mysqldump -h127.0.0.1 -u"$U" --default-character-set=utf8 --skip-comments "$@"' -- "$@"; }
rem() { docker exec -i -e MYSQL_PWD="$P" -e U="$U" -e H="$H" -e PO="$PORTA" "$CONTAINER" sh -c 'mysql -h"$H" -P"$PO" -u"$U" --compress --default-character-set=utf8 "$@"' -- "$@"; }
trocar() { sed -E "s/\`demo_/\`${D}_/g; s/([^a-zA-Z0-9_])demo_(principal|publico|financeiro|xlog|producao|pedagogico|sped_efd)/\1${D}_\2/g; s/DEFINER=\`[^\`]*\`@\`[^\`]*\`//g; s/ AUTO_INCREMENT=[0-9]+//"; }
tabelas() { loc -N -e "SELECT table_name FROM information_schema.tables WHERE table_schema='demo_$1' AND table_type='BASE TABLE' AND table_name NOT REGEXP 'bkp|[.]'"; }
fora() { loc -N -e "SELECT CONCAT('--ignore-table=demo_$1.',table_name) FROM information_schema.tables WHERE table_schema='demo_$1' AND (table_name REGEXP 'bkp|[.]' $2)"; }
contar() { tabelas "$1" | awk -v b="$2" '{printf "%sSELECT \x27%s\x27 t,COUNT(*) n FROM `%s`.`%s`", (NR>1?" UNION ALL ":""), $0, b, $0}'; }

for b in $BANCOS; do
  if [ -n "$(rem -N -e "SELECT 1 FROM information_schema.schemata WHERE schema_name='${D}_$b'")" ]; then
    [ "${RECRIAR:-}" = S ] || { echo "${D}_$b já existe em $H. Use RECRIAR=S para apagar e refazer." >&2; exit 1; }
    rem -e "SET FOREIGN_KEY_CHECKS=0; DROP DATABASE \`${D}_$b\`"
  fi
done
for b in $BANCOS; do rem -e "CREATE DATABASE \`${D}_$b\` DEFAULT CHARACTER SET latin1"; done
estrutura() { { echo "SET FOREIGN_KEY_CHECKS=0;"; dump --no-data --routines --skip-triggers $(fora "$1" "") "demo_$1" | trocar; } | rem "$2" "${D}_$1"; }
refazer=""
for b in $BANCOS; do estrutura "$b" --force 2> "$T/$b.err" || true; [ ! -s "$T/$b.err" ] || refazer="$refazer $b"; echo "estrutura $b"; done
# Segunda passada só onde uma view citou banco ainda sem tabelas; aqui qualquer erro para o script
for b in $refazer; do echo "estrutura $b (2ª passada)"; estrutura "$b" --batch; done
for b in $BANCOS; do
  { echo "SET FOREIGN_KEY_CHECKS=0;"; dump --no-create-info --skip-triggers --single-transaction --hex-blob $(fora "$b" "OR table_type='VIEW'") "demo_$b"; } | rem "${D}_$b"
  echo "dados $b"
done
for b in $BANCOS; do dump --no-data --no-create-info --triggers $(fora "$b" "") "demo_$b" | trocar | rem "${D}_$b"; done
echo "Conferindo..."
erro=0
for b in $BANCOS; do
  contar "$b" "demo_$b" | loc -N > "$T/a"; contar "$b" "${D}_$b" | rem -N > "$T/b"
  if diff "$T/a" "$T/b" > "$T/dif"; then echo "$b: $(wc -l < "$T/a" | tr -d ' ') tabelas iguais"; else echo "$b: DIFERENÇAS"; head -10 "$T/dif"; erro=1; fi
done
G="SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema LIKE"
echo "gatilhos: demo $(loc -N -e "$G 'demo\\_%'"), $D $(rem -N -e "$G '${D}\\_%'")"
[ $erro = 0 ] && echo "Cópia completa. Falta limpar senhas, tokens e integrações antes de expor." || exit 1

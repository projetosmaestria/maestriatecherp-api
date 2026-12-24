# DRE contábil — etapa 3: como ficou

Data: 24/12/2026. Decisões 11 a 15 de `01_levantamento.md`. O desktop não tem DRE contábil. O DRE do financeiro (`dre`, permissão 149) é gerencial e não muda.

## Cálculo (`services/contabil/dre.js`)

- `GET /contabil_dre?filial&exercicio&mes&periodo` e `/opcoes`, com a permissão 167.05. Período: `mes`, `acumulado` (janeiro até o mês) ou `anual`, ao lado do mesmo período do ano anterior.
- Valor da conta: créditos menos débitos dos **lançamentos**. Receita sai positiva e despesa, negativa. O sinal não vem da natureza do plano: na base de testes todas as contas de resultado estão devedoras, inclusive as de receita.
- Lançamentos de apuração e de encerramento (`TIPO_LANCAMENTO` A e E) ficam fora. Sem isso, o DRE de um ano encerrado daria zero.
- Só contas de resultado (tipo R). Cada analítica entra uma vez, na linha da conta configurada mais próxima dela no plano (mesma regra do demonstrativo anual).
- Conta de resultado com valor e sem linha volta em `fora`, com o motivo. A tela mostra o aviso e o resultado com e sem ela.
- Provisório: algum mês do período em aberto, ou sem competência depois do último encerrado.

## Linhas (`/contabil_dre/linhas`, permissão 167.06)

- Um cadastro só, para todas as empresas. Tipos: `CONTAS` (soma as contas da linha) e `SUBTOTAL` (soma todas as linhas de contas acima dele).
- Uma conta só pode estar em uma linha (422). Conta que não é de resultado é recusada.
- Modelo pronto com 17 linhas, na ordem do art. 187 da Lei 6.404/1976 (texto conferido no site do Planalto). Só com o cadastro vazio (409). Vem sem contas: cada cliente liga as do seu plano.
- Inclusão, alteração, exclusão e mudança de ordem vão para o log de alterações (`contabil_dre_linha`).

## Banco e permissão

- `scripts_banco/script_dre_contabil.sql`: tabelas `contabil_dre_linha` e `contabil_dre_conta` no banco principal e as funções 167.05 e 167.06. Nenhum impacto na lógica do desktop.
- `ID_CONTA` é único. Conta apagada do plano aparece na linha como "não existe mais no plano".
- As funções 167.05 e 167.06 estão no `PERMISSOES.xml` do desktop, depois de "Balanço patrimonial" (167.04), no ramo `tarefa/balanco-patrimonial-permissao` do newsax. Sem o XML, o desktop apaga as duas do catálogo quando regera as permissões.
- O script foi gravado na `versao_script_sax` como 4.5.2.3 (id 3551, 24/12/2026).

## Fora desta etapa

- Registro J150 da ECD: as linhas de hoje não guardam o código de aglutinação. Conferir o manual da ECD antes de começar.
- CPC 51 (exercícios a partir de 2027): confirmar com o contador se alcança os clientes. As linhas são configuráveis, mas as categorias novas pediriam outro modelo.

## Testes

`test/contabil/dre.test.js` na API, `tests/telas/dre.spec.js` no SAX Web e a empresa 31 do demo (`demo/dados/balanco_patrimonial.js` e `demo/dados/dre_contabil.js`).

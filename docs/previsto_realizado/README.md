# Previsto x realizado (Financeiro)

Migração para o SAX Web das telas do desktop "Previsão e realização de receitas e despesas" (`u_relprevistorealizado.pas`,
permissão 169) e "Relatório comparativo de cenários" (`u_relcomparacenario.pas`, permissão 170), que usam os cenários
de Financeiro > Cenários (`principal.cenarios` + `principal.cenario_previsao`).

- API: `GET /previsto_realizado/opcoes`, `GET /previsto_realizado` e `GET /previsto_realizado/detalhes`
  (`controllers/financeiro/previsto_realizado.js`, `services/financeiro/previsto_realizado.js`).
- Front: Financeiro > Previsto x realizado (`financial/planned_actual`). Wiki: `saxweb-previsto-x-realizado`.
- Testes: `test/financeiro/previsto_realizado.test.js`. Dados do demo: `demo/dados/previsto_realizado.js`.

## Decisões (aprovadas em 12/12/2026)

1. Uma tela com três visões: por cenário (mês a mês), comparar cenários (2 a 12, do mesmo ano) e por centro de custo
   (1 a 8 centros, cada um com o cenário dele no ano e na empresa: o de maior código; centro sem cenário mostra só o
   realizado, com aviso).
2. Realizado por competência: o mesmo motor do DRE Gerencial (`services/financeiro/dre.js` `somarTitulos`), com rateio,
   cartão corporativo e situação do título (todos, pagos, em aberto).
3. Realizado por caixa: lançamentos conciliados (`mv_conta`, pela data da conciliação) com rateio (`mv_conta_rateio`),
   sem as contas de transferência e cartão, como o Dashboard Caixa.
4. A comparação usa a mesma regra de realizado das outras visões.
5. Limites ampliados: 12 meses, até 12 cenários, até 8 centros (o desktop tinha menos).
6. Permissões: 169.02 (por cenário e por centro) e 170.01 (comparar), já existentes no `PERMISSOES.xml` e na TRV do
   desktop (Financeiro > Movimentação); conferidas na API em todos os endpoints.
7. Relatórios contábeis com cenário ficam no Contábil (outro ramo).
8. Teto de gastos: selo na coluna e despesa acima do previsto destacada, com aviso da quantidade de contas.

## Regras

- Filtros do realizado de cada coluna = os do cenário: empresa (cenário de todas as empresas = as liberadas ao
  usuário), centro de custo, projeto e atividade. Empresa não liberada: 404/422.
- Sintéticas somam as analíticas incluídas abaixo delas pelo prefixo do código contábil com ponto (`01.` não inclui
  `010`), mais o realizado lançado na própria sintética (ex.: rateio na conta "Receitas"); os totais de receita,
  despesa e resultado batem com o topo da árvore.
- Diferença: receita = realizado − previsto; despesa = previsto − realizado (positivo = favorável). % = realizado / previsto.
- Parâmetros: `EXIBIR_CONTASRESULTADOCENARIO` (tipo de conta fixo em Resultado) e `EXIGIR_EMPRESA` (visão por centro
  abre na empresa do login), no catálogo `utils/parametros_catalogo.js`.

## Defeitos do desktop que não foram repetidos

Totais das sintéticas sem filtro de ano/mês; centro de custo e projeto passados trocados; INSERT do ano 9999 inválido;
competência repetida em todos os meses; índice da lista na comparação; Excel pulando linhas; nenhuma conferência de
permissão. A tabela de trabalho do desktop `previsao_realizado_diferenca` não é usada.

## Banco

Sem mudança de estrutura. `ct_pagar`/`ct_receb.COMPETENCIA` não tem índice (o DRE Gerencial já funciona assim).

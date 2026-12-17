# Análise por centro de custo (TFrm_RelAnaliseFinanceira)

Desktop:

- `FINANCEIRO/forms_relatorio/u_relAnaliseFinanceira.pas` / `.dfm` (TFrm_RelAnaliseFinanceira): menu Financeiro >
  Relatórios > Análise por Centro de Custo (`MenuRelAnalise` do `u_menufinanceiro`). Sem conferência de permissão.
- Relatório FastReport `RELATORIO/arquivos_de_relatorio/relatorioPagarRecebCentroCusto.fr3`.

SAX Web: Financeiro > Relatórios gerenciais > Análise por centro de custo (`financial/cost_center_analysis`).

- API: `GET /analise_centro_custo` e `GET /analise_centro_custo/opcoes`;
- código: `controllers/financeiro/analise_centro_custo.js` (permissões, filtros, cache, paginação e busca) e
  `services/financeiro/analise_centro_custo.js` (consultas e funções puras de montagem);
- reaproveita o motor dos relatórios de títulos (`services/financeiro/relatorio_titulos.js`: partes por rateio,
  agrupamento, comparação, empresas e parâmetros) e a visibilidade das listagens de Contas a receber
  (`acessoRecebimentos`/`condicaoAcesso`) e do Relatório de pagamentos (`acessoPagamentos`, `SQL_PAGO`);
- testes: `test/financeiro/analise_centro_custo.test.js`.

## O que o desktop faz

Filtros:

- empresa (TODAS ou uma, sem respeitar as empresas liberadas do usuário);
- filtro de data: lançamento, vencimento ou competência (MM/AAAA);
- situação: todos, recebidos (`VALOR_PAGO > 0`) ou pendentes (`VALOR_PAGO = 0`);
- centro de custo, projeto e plano financeiro (um de cada);
- agrupar por: nenhum, plano financeiro, centro de custo ou projeto.

O SQL junta `ct_receb`/`ct_pagar` com `ct_rateio` (uma linha por linha do rateio, valor = `ra.VALOR`) e só usa
títulos com `AGRUP_DESTINO` nulo ou 0. O relatório imprime as seções Pagamentos e Recebimentos, com o subtotal de
cada grupo, e no fim o Resultado = total a receber − total a pagar.

### Problemas do desktop (corrigidos na web)

1. **Filtro de plano financeiro ignorado**: `variaveisRelatorio[5]` recebe o plano e logo depois é sobrescrita pelo
   centro de custo, então o plano nunca filtra.
2. **Valor do rateio desatualizado**: soma `ra.VALOR` mesmo quando as linhas do rateio não fecham com o valor do
   título (título alterado depois do rateio). Em uma base de cliente, 871 dos 1.054 títulos rateados de 2026 tinham o
   rateio a 100% com valor diferente do título (ex.: título de 101,53 com rateio de 399,72). Na web a parte vale o
   valor do título × percentual da linha; quando as linhas fecham com o título, usa a fração exata do `VALOR`.
3. **Rateio de título agrupado**: o `JOIN` com o rateio não repetia o filtro de `AGRUP_DESTINO`.
4. **Empresas**: a lista não respeitava as empresas liberadas do usuário.
5. **Permissão**: nenhuma.

## Decisões da web

- **Permissões**: recebimentos com a 375.01 (Relatório de recebimentos) e pagamentos com a 386.01 (Relatório de
  pagamentos), com a visibilidade das listagens de cada um. Quem tem só uma vê só a natureza dela e o resultado fica
  vazio (ele precisa das duas). Sem nenhuma, 403 e o menu bloqueado. Os textos das permissões 375 e 386 citam a análise.
- **Filtros**: período obrigatório (até 60 meses) por lançamento (padrão), vencimento, pagamento/recebimento ou
  competência (lista `IN` dos MM/AAAA do período); empresa (só as liberadas); situação (todas, baixados, pendentes);
  vários planos, centros de custo e projetos (até 200 de cada, aplicados em cada linha do rateio); naturezas;
  busca por cliente/fornecedor, documento ou grupo.
- **Agrupar**: centro de custo (padrão), plano financeiro, projeto (só com o módulo de projetos) ou nenhum.
- **Visões**: analítico (as partes dos títulos, recebimentos primeiro, com a linha da natureza e a de cada grupo com o
  subtotal) e sintético (uma linha por grupo com recebimentos, pagamentos e resultado previsto/realizado).
- **Resumo**: por natureza, títulos (contados uma vez mesmo rateados), valor, pago e em aberto; resultado previsto
  (valor a receber − valor a pagar) e realizado (recebido − pago).
- **Situação do título**: baixado, pendente ou perdido.
- **Exportação**: CSV, XLSX e PDF das duas visões (`financial/cost_center_analysis/exportar/{formato}`), com os filtros
  descritos no cabeçalho; o PDF analítico vai em blocos de 50 linhas (dompdf).

## Desempenho

- Os nomes (clientes, fornecedores, planos, centros, projetos, atividades e empresas) são lidos uma vez por código, em
  lotes de 5.000, fora da consulta principal: tirar as colunas de texto da consulta derrubou o tempo de 9 s para cerca
  de 5 s nos recebimentos da maior base testada (link remoto).
- A análise montada fica 3 minutos em memória por usuário, base e filtros; paginar, ordenar e buscar não consultam de
  novo.
- Limite de 100.000 títulos (o dos relatórios de títulos): acima disso, 422 pedindo um período menor.

## Conferência com o desktop

- Base com rateios corretos, 05/2025 a 10/2025: recebimentos iguais ao desktop; pagamentos diferentes só nos 3 títulos
  com rateio que não fecha (diferença de 18,12, o problema 2).
- Bases com rateios desatualizados: as diferenças são todas do problema 2.

## Mudança no motor dos relatórios de títulos

`relatorio_titulos.aplicarRateio`: quando as linhas do rateio somam o valor do título, a parte usa a fração exata do
`VALOR` da linha em vez do percentual de 3 casas. Vale também para os relatórios de recebimentos e de pagamentos (os
testes deles continuam passando); só muda centavos de arredondamento.

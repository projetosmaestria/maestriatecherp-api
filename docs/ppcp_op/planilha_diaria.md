# Planilha diária de controle (PPCP > Ordens de produção > Exportar)

Relatório `relatorioPlanilhaDiariaPCP` do desktop, no SAX Web desde 22/12/2026.
API: `GET /ordens_producao/planilha_diaria` (`controllers/ppcp/ordens_producao_planilha.js`), permissão 424.04.
Front: `ProductionOrders::planilhaDiaria()` e `production_orders/utils/planilha_diaria.js`.

## Decisões (22/12/2026)

1. Sai pela listagem de Ordens de produção, menu Exportar, em PDF e XLSX.
2. A janela pede o tipo de data (previsão, início ou término), o período (do dia 1º do mês até hoje) e a célula de trabalho.
   A busca, a empresa e o filtro avançado da tela também valem; a situação e o período da tela, não.
3. Ordem com vários pedidos tem uma linha por pedido, com a quantidade ligada a cada um (`ped_prod.QUANTIDADE`). O total
   conta cada ordem uma vez e é separado por unidade (o desktop somava as linhas e misturava as unidades).
4. A célula vem das operações da própria ordem (`operacao_producao.COD_CELULA_TER`). Sem filtro, saem todas na ordem do
   roteiro; com filtro, só a escolhida.
5. A coluna "Dealer" do desktop passa a se chamar "Marca" (`cad_prod.MARCA`).
6. Respeita as empresas liberadas e a 400.12 (sem ela, só as ordens do próprio usuário).
7. "Célula de trabalho" também é coluna da grid (`celulas`) e campo do filtro avançado (`celula`).

## Detalhes

- O desktop costuma gravar `ped_prod.QUANTIDADE` nula. Nesse caso a linha mostra a quantidade da ordem, inclusive quando
  ela tem mais de um pedido: não há como saber a parte de cada um.
- Ordem sem pedido também sai, com cliente e pedido em branco.
- No XLSX os totais ficam em outra aba, porque somar a coluna repetiria a ordem com mais de um pedido.
- Quando o período é por previsão ou término, o PDF mostra essa data abaixo do início.

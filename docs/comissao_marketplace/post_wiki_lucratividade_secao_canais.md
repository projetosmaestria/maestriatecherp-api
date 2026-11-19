# Rascunho: seção nova do post "SAX Web: lucratividade de pedidos" (saxweb-lucratividade-de-pedidos)

- Prints (demo): `desktop_lucratividade_canais.png`, `desktop_lucratividade_canais_grid.png`, `celular_lucratividade_notas_ml_grid.png`.
- Não publicado. Também atualizar a tabela de filtros (novo filtro "Canal") e a lista de visões ("Canais").

---

## Rentabilidade por canal (marketplace × venda direta)

A Lucratividade de pedidos mostra quanto cada canal de venda deixa de resultado depois das comissões e tarifas dos marketplaces.

**Canal da venda:** o pedido da nota marcado como marketplace leva o nome do marketplace (o intermediador informado no pedido); os demais são **Venda direta**.

**Filtro Canal:** Todos, Venda direta, Marketplace (todos) ou um marketplace específico.

**Visão Canais** (em "Ver por"): uma linha por canal com notas, valor líquido, custo médio, **comissões e tarifas**, **frete do marketplace**, **outros descontos/acréscimos** (cupom, devoluções do canal, diferenças), **resultado** e **% resultado** (resultado ÷ valor líquido), além do lucro e da % de lucro sem o marketplace. Clique num canal para ver as notas dele.

**Notas e itens:** ganharam as colunas **Comissões e tarifas** e **Resultado após o marketplace**; o canal aparece embaixo do número da nota. O indicador "Comissões e tarifas do marketplace" mostra o total do período e o resultado após o marketplace.

### Pontos de atenção

- Os valores do marketplace são os mesmos do demonstrativo **Comissão marketplace** do pedido (planilha importada na web, planilha do desktop ou regra de comissão, nessa ordem) e são divididos entre os itens pelo valor de cada item.
- O frete do marketplace segue o quadro "Frete" do demonstrativo: frete cobrado do cliente, menos o cobrado pelo canal e o frete a pagar.
- Pedido faturado em várias notas: cada nota leva a parte dela pelo valor dos itens.
- Notas de devolução continuam descontando a venda, mas não levam comissões (as devoluções do canal já vêm da planilha do marketplace).
- O IPI não entra no valor líquido da lucratividade (entra no valor de venda do demonstrativo); por isso a margem pode ter pequena diferença.
- A exportação (XLSX, CSV e PDF) traz as novas colunas e a visão Canais.

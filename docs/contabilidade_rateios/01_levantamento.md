# Contabilidade, rateios e geração em Recebimentos e Pagamentos

Menu do botão direito da consulta de títulos do SAX desktop, em 22/12/2026 (refatoração, sem chamado).

| Desktop | Fonte | SAX Web |
|---|---|---|
| Recebimentos > Gerar Contabilidade | `u_consultaReceber.pas`, `BAIXAR_RECEBER.pas`, `u_cadastroLoteContabil.pas` | Mais ações > Gerar contabilidade |
| Recebimentos > Gerar Faturamento | `u_consultaReceber.pas` (`popGerarFaturamento`), `FuncoesVendas.pas` (`FaturarPeloRecebimento`) | Mais ações > Gerar faturamento |
| Recebimentos > Contrato Pedagógico | `u_consultaReceber.pas` | Mais ações > Contrato de origem (Contrato pedagógico em escola) |
| Pagamentos > Gerar Contabilidade | `PAGAR.pas`, `BAIXAR_PAGAR.pas` | Mais ações > Gerar contabilidade |
| Pagamentos > Recalcular rateio deste pagamento | `PAGAR.pas`, `uRateioUtils.pas` | Mais ações > Recalcular rateio |
| Pagamentos > Recalcular 300 rateios dos pagamentos | `PAGAR.pas`, `uRateioUtils.pas` | Botão "Recalcular rateios" |

## Decisões (aprovadas em 22/12/2026)

**Contabilidade**

1. Nas duas telas, no "Mais ações" da linha e da prévia, com a mesma janela de lote. Nos pagamentos a conta movimento dá o crédito e a pessoa informa os débitos; nos recebimentos ela dá o débito e a pessoa informa os créditos.
2. O item só aparece com o módulo Contábil contratado. Com a integração desligada, o clique explica o motivo.
3. A baixa de vários títulos tem um lote único; a janela lista os títulos incluídos.
4. Data e competência do lote são as da baixa.
5. Depois da baixa de recebimento a tela oferece o lote, como já fazia em Pagamentos.
6. No estorno e na exclusão, o lote encerrado (ou de competência encerrada) bloqueia; o aberto é excluído junto.
7. Título de locação com a integração imobiliária ligada fica fora, com aviso.
8. Permissão: a de baixar (102.08 e 115.07).

**Rateios**

9. Recalcular um título mostra antes e depois e pede confirmação; os centavos ficam na última linha. Vale para título pago e não mexe no rateio da baixa (`mv_conta_rateio`).
10. Em lote, a tela lista os títulos com diferença maior que 0,01, para mais ou para menos, e a pessoa marca quais corrigir (até 300 por vez). Agrupado em outro título fica fora.
11. Permissão 115.21 (Ratear) e registro no histórico de cada título. Só em Pagamentos.

**Faturamento e contrato**

12. Só título recebido, de parcela de pedido ou contrato, sem nota, em empresa com `FATURAR_AO_RECEBER_PARCELA` = 'S'. A nota sai no valor recebido, sem baixar estoque e sem gerar outro título.
13. O pedido não passa para "faturado" a cada parcela.
14. A janela pede transação, série e destinatário (cliente ou responsável financeiro). Permissão 019.16.
15. Depois da baixa de um único título, a tela oferece o faturamento. Na baixa de vários, não.
16. O atalho do contrato vale para qualquer título vindo de contrato ou pedido.

**Banco**

17. Só dois índices (`script_contabil_lote_indices.sql`). Nenhuma coluna e nenhum código de permissão novo.

## Diferenças de propósito em relação ao desktop

- O desktop muda a situação do pedido para faturado já na primeira parcela; o SAX Web não muda (decisão 13).
- "Recalcular 300 rateios" do desktop pega os 300 primeiros sem mostrar quais e só enxerga diferença num dos sentidos.
- Rateio cujos percentuais não somam 100% não é recalculado: a última linha absorveria a diferença inteira. A tela explica e manda corrigir em Ratear.
- O rateio em lote é tudo ou nada: um título que não possa ser recalculado recusa o pedido inteiro.

## Como a nota do recebimento é reconhecida

A nota não tem ordem de faturamento. Ela é ligada ao título por `ct_receb.CHAVE_MVTO`, a parcela fica com `par_orca.FATURADO = 'S'` e os vínculos com os itens do pedido são gravados com quantidade 0. Na exclusão ou no cancelamento da nota, `faturar_pedido/estorno.js` (`condicaoNotaDoTitulo`) reconhece esses vínculos e só desliga o título, que continua recebido; sem isso a exclusão apagaria o título.

## Onde está

- API: `services/financeiro/baixa/lote_contabil.js`, `services/financeiro/rateio_recalculo.js`, `services/vendas/faturar_recebimento.js`; rotas em `/baixa_titulos/(pagar|receber)/contabil`, `/baixa_titulos/recursos`, `/contas_pagar/rateios/*` e `/contas_receber/:id/(origem|faturar)`.
- Front: `financial/baixa/lote_contabil.js`, `financial/baixa/recursos.js`, `financial/payments/utils/rateio_recalculo.js`, `financial/receipts/utils/faturar.js`.

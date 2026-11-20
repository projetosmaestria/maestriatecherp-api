# Lançamento de orçamento — decisões aprovadas em 20/11/2026

Comparação em `comparacao.md`. Aprovadas as recomendações:

1. Preço como o desktop (cliente, forma de pagamento, promoção, índice) na rotina única de preços da API — prioridade 1.
2. Desconto máximo pela regra do desktop (produto/tabela/unidade ou forma de pagamento), liberação pelo supervisor 017.14.
3. Preço mínimo conferido; alterar o unitário exige 017.61.
4. Cliente bloqueado/sem crédito/títulos vencidos: aviso no orçamento e bloqueio na aprovação, liberação 017.21.
5. Carteira do vendedor (001.18) aplicada no orçamento.
6. Comissão gravada como o desktop (vend_orca/comis_gerorca), vários vendedores.
7. "Aprovar" com as conferências e efeitos do FuncaoFinalizarOrc (etapa própria).
8. Validade visível, alteração com 017.66.
9. Forma personalizada (017.29), dia fixo do mês e data base — depois das anteriores.
10. Unidade de venda por item (017.65).
11. Sem ajuste manual de tributação por item: vale a regra fiscal do cadastro.
12. "Não aprovar" e "Solicitar aprovação" (017.81): medir o uso nas bases antes de decidir.
13. Projeto, mídia, grades, lotes, cotação de frete e conta corrente do vendedor: medir o uso antes de priorizar.
14. Defeitos da web corrigidos numa entrega à parte, primeiro.

Etapas: 1) defeitos da web + permissões de e-mail/impressão; 2) preço, desconto máximo e preço mínimo; 3) cliente
(bloqueio, crédito, carteira); 4) comissão e vários vendedores; 5) aprovação (conferências e efeitos), validade e
estoque; 6) pagamento negociado, unidade de venda e itens menores.

## Etapa 1 — confirmação (20/11/2026)
Imprimir e enviar por e-mail conferem 017.09 Visualizar (orçamento, OS, contrato em aberto) e 019.08 (pedido), como a
rotina de impressão do desktop (`FuncaoImprimirOrca`), e não 017.08/019.07.

# SAX PDV: lote e série na venda

- Data: 25/12/2026. Pedido: trazer para o SAX PDV a escolha de lote/série da Venda rápida do desktop.
- Fontes: desktop `../newsax` (ramo develop, só consulta) e a API. As 16 decisões abaixo foram aprovadas em 25/12/2026.
- Sem mudança de banco e sem permissão nova.

## Como o desktop faz

- `VENDAS/PDV/uVendaRapidaItemServico.pas` (ValidarEstoque): ao incluir o produto com "Controla lote/série" que a transação movimenta, abre a escolha; sem confirmar, o item não entra.
- `_Shared/u_selectloteserie.pas` (ExibirDados, btnOKClick, FormKeyPress): lista os lotes com saldo no setor da transação, sem o separado para pedidos quando a fórmula do estoque real prevê; `LISTAR_LOTE_SERIE_PEDIDO` define se lista todos (TODOS) ou só o digitado (ENTER).
- `VENDAS/PDV/uVendaRapidaFaturamento.pas` (GravarLotesSeries): grava `mvto_lotes_series` TIPO F e baixa o saldo do lote.

Defeitos que não foram copiados: concluir com quantidade faltando; a leitura do lote preencher o saldo inteiro dele; o leitor não achar nada no controle "por lote e série" com a lista completa.

## Decisões

1. O lote é pedido ao incluir o item; cancelar não inclui.
2. Lote: vem sugerido pela validade mais próxima e Enter confirma. Série: o operador sempre lê ou escolhe.
3. O campo da janela aceita lote ou série. Série soma 1; lote preenche só o que falta.
4. `LISTAR_LOTE_SERIE_PEDIDO` vale no PDV: TODOS lista com a sugestão, ENTER começa vazia.
5. A soma tem de ser igual à quantidade; pode usar vários lotes.
6. O saldo do lote aparece na unidade vendida.
7. O separado para pedido de venda ou ordem de produção não fica disponível; a API confere de novo ao gravar.
8. Vencido fica fora da sugestão, mas pode ser escolhido, com aviso.
9. Lote inativo não aparece (e é recusado ao gravar).
10. Sem saldo não vende e não cria lote no caixa, mesmo com estoque negativo permitido.
11. F7 no item reabre a escolha; o usado em outra linha da venda é descontado do saldo.
12. Sem conexão, o produto com lote/série é recusado já na leitura, e a venda que já tem um não é guardada offline.
13. O cupom e a reimpressão mostram o lote/série abaixo do item.
14. Rastreabilidade no XML da NFC-e pela regra da nota de saída (parâmetro ligado, um só lote com fabricação e validade). **Pendente:** a API grava o dado, mas o SysNF ainda não monta o grupo `rastro` no XML (conferido em 25/12/2026).
15. O cancelamento devolve a quantidade aos mesmos lotes (rotina única de estoque).
16. Nenhuma permissão nova.

## Onde está

- `GET /pdv/lotes` e a conferência ao gravar: `services/vendas/pdv/lotes.js`. A reserva por lote: `services/estoque/lotes_consultas.js` (`reservadoNoSetor`).
- A soma, a série = 1 e o saldo do lote são conferidos pela nota de saída e pela rotina única, como nas outras telas.

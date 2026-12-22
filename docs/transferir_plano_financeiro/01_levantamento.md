# Transferir plano financeiro

Tela do desktop: `FINANCEIRO/forms_cadastro/u_transferemovimentocontas.pas` (`TFRM_TransfereMovimentoContas`, "Transferência de
movimentação de conta"). No SAX Web: Financeiro > Transferir plano financeiro (`financial/plan_transfer`), API `/transferir_plano`.

## O que o desktop faz

Três `UPDATE` que trocam `CENTRO_CUSTO` (o plano financeiro) em `ct_receb`, `ct_pagar` e `mv_conta`, por plano de origem e período,
com pagos/abertos nos títulos e conciliado e débito/crédito nos lançamentos.

Defeitos que não foram copiados:

- o filtro de pagos/abertos dos pagamentos lia a escolha dos recebimentos;
- a busca de fornecedor usava uma coluna que não existe (`cad_forn.NOME`);
- erro de gravação era engolido e a tela dizia que deu certo;
- não mostrava o que ia mudar, não gravava log, não olhava a empresa liberada nem o rateio.

## Decisões (22/12/2026)

1. Nome "Transferir plano financeiro", junto da Transferência entre contas.
2. Permissão 125.01, a do menu do desktop. Títulos de nota fiscal pedem também 141.04 (recebimentos) ou 143.04 (pagamentos).
3. Filtros: origem, destino, período, empresa, cliente, fornecedor, pagos/abertos de cada lado, conciliação e débito/crédito. Período =
   `DATA_LANCAMENTO` nos títulos e `DATA_MVTO` nos lançamentos. Só o cliente (ou só o fornecedor) deixa apenas o lado dele e os
   lançamentos das baixas dele.
4. Prévia obrigatória, com os ignorados e o motivo; dá para desmarcar registros.
5. Título e lançamento juntos (padrão): o lançamento da baixa (`contas_mvtos`) acompanha o título quando está no plano de origem. O que
   pagou vários títulos só muda se todos mudarem ou já estiverem no destino.
6. Pagos, recebidos e conciliados entram. Valor, saldo e conciliação não mudam.
7. Ficam de fora: rateio, título descontado no banco e registros de empresas ou contas não liberadas.
8. Destino só ativo e operacional; a origem pode estar inativa. Receita para despesa (ou o contrário) só avisa.
9. Tudo ou nada, até 5.000 registros por vez. Se algo mudou desde a prévia, 409. O teto de gastos vale nos pagamentos em aberto.
10. Uma linha no histórico de cada registro e um resumo no log do desktop.

## Banco

Sem alteração de estrutura. As três tabelas têm índice em `CENTRO_CUSTO`. A gravação trava as linhas da prévia (`FOR UPDATE`, sempre na
ordem recebimentos, pagamentos, lançamentos), lê de novo, compara e só então grava em lotes de 1.000.

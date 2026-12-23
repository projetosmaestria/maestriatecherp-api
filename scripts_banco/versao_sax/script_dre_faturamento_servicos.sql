/***DRE: descricao da variavel Faturamento com produtos e servicos***/
/***IGNORAR_FALHA***/
UPDATE banco_financeiro.dre_variavel
   SET DESCRICAO = 'Valor dos produtos e dos servicos (total do item menos o desconto) das notas de venda do periodo, das transacoes com Gerar BI, menos as devolucoes de venda.'
 WHERE ORIGEM = 'C' AND IDENTIFICADOR = 'faturamento'
   AND DESCRICAO LIKE 'Valor dos produtos (total do item menos o desconto) das notas de venda do per%';

/***DRE: cria a variavel calculada Faturamento***/
/***IGNORAR_FALHA***/
INSERT INTO banco_financeiro.dre_variavel (NOME, IDENTIFICADOR, ORIGEM, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Faturamento', 'faturamento', 'C', 'Valor dos produtos (total do item menos o desconto) das notas de venda do periodo, das transacoes com Gerar BI, menos as devolucoes de venda.', 'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM banco_financeiro.dre_variavel WHERE LOWER(TRIM(IDENTIFICADOR)) = 'faturamento');
/***DRE: cria a variavel calculada Frete***/
/***IGNORAR_FALHA***/
INSERT INTO banco_financeiro.dre_variavel (NOME, IDENTIFICADOR, ORIGEM, DESCRICAO, ATIVO, DATA_CADASTRO)
SELECT 'Frete', 'frete', 'C', 'Frete dos produtos (rateado nos itens) das notas de venda do periodo, das transacoes com Gerar BI, menos as devolucoes de venda.', 'S', NOW()
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM banco_financeiro.dre_variavel WHERE LOWER(TRIM(IDENTIFICADOR)) = 'frete');

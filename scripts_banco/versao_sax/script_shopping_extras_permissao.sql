/*** SAX WEB: script_shopping_extras_permissao.sql ***/

/***PERMISSAO 179.05 - EXCLUIR (SHOPPING > EXTRAS)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '179', 'Shopping > Faturamento - Extra', 'Excluir', '05', '179.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '179.05');

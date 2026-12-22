/*** SAX WEB: script_shopping_locacoes_permissao.sql ***/

/***PERMISSAO 706.05 - RELATORIOS (SHOPPING > LOCACOES)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '706', 'Locações', 'Relatórios', '05', '706.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '706.05');

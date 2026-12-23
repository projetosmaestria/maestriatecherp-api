/*** SAX WEB: script_link_pagamento_gerar_permissao.sql ***/

/***INCLUINDO A FUNCAO 1027.07***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1027', 'Links de pagamento', 'Gerar link', '07', '1027.07', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1027.07');

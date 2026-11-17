/*** SAX WEB: script_caixa_carrinho_liberar_permissao.sql ***/

/***INCLUINDO A FUNCAO 1001.07 LIBERAR CARRINHO MANUALMENTE***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES (0, '1001', 'Caixas / Carrinhos', 'Liberar carrinho manualmente', '07', '1001.07', NULL);

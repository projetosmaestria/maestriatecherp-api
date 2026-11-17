/*** SAX WEB: script_separacao_assumir_digitar_permissoes.sql ***/

/***INCLUINDO AS FUNCOES 580.05 (DIGITAR O CODIGO NA CONFERENCIA) E 580.06 (ASSUMIR A SEPARACAO DE OUTRO COLABORADOR)***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES (0, '580', 'Vendas - Separacao de pedidos', 'Digitar o codigo do produto na conferencia', '05', '580.05', NULL), (0, '580', 'Vendas - Separacao de pedidos', 'Assumir a separacao de outro colaborador', '06', '580.06', NULL);

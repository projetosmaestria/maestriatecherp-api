/*** SAX WEB: script_contas_receber_alteracao_dinamica.sql ***/

/***PERMISSAO 153.02 - ALTERAR VENDEDOR DE TITULOS DE NOTA FISCAL (ALTERACAO DINAMICA DE RECEBIMENTOS)***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES (0, '153', 'Efetuar alteracao dinamica de recebimentos', 'Alterar vendedor de titulos de nota fiscal', '02', '153.02', NULL);

/***CORRIGINDO O NOME DO ITEM 153 (ESTAVA TROCADO COM O 152)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`permissoes_funcoes` SET ITEM_NOME = 'Efetuar alteracao dinamica de recebimentos' WHERE ITEM_CODIGO = '153';

/***CORRIGINDO O NOME DO ITEM 152 (ESTAVA TROCADO COM O 153)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`permissoes_funcoes` SET ITEM_NOME = 'Alterar tipos de pagamento' WHERE ITEM_CODIGO = '152';

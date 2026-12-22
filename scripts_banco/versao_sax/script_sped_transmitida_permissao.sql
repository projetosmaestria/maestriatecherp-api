/*** SAX WEB: script_sped_transmitida_permissao.sql ***/

/***INCLUINDO A FUNCAO 383.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '383', 'Sped Fiscal e Sped Pis/Cofins', 'Marcar como transmitida', '03', '383.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '383.03');

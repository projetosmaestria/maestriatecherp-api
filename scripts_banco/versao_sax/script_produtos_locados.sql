/*** SAX WEB: script_produtos_locados.sql ***/

/***CRIANDO O INDICE CHAVE_MVTO_DEVOLUCAO EM PRODUTOS_LOCADOS (DEVOLUCAO DA LOCACAO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`produtos_locados` ADD INDEX `CHAVE_MVTO_DEVOLUCAO` (`CHAVE_MVTO_DEVOLUCAO`);

/***PERMISSOES COM CODIGO DE 4 CARACTERES (FAIXA 1000 DO SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1042 - RELATORIO DE PRODUTOS LOCADOS (VENDAS, RELATORIO GERENCIAL, AO LADO DA 026)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1042 - Relatorio de produtos locados'), '1042', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '026' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1042') LIMIT 1;

/***INCLUINDO A FUNCAO 1042.01 CONSULTAR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1042', 'Relatorio de produtos locados', 'Consultar', '01', '1042.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1042.01');

/***INCLUINDO A FUNCAO 1042.02 RELATORIOS***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1042', 'Relatorio de produtos locados', 'Relatorios', '02', '1042.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1042.02');

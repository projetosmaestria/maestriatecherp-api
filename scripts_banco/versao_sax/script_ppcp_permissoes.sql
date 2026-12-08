/*** SAX WEB: script_ppcp_permissoes.sql ***/

/***AMPLIANDO PERMISSOES_FUNCOES.ITEM_CODIGO PARA 4 CARACTERES (CODIGOS 1000+), COMO NO SCRIPT_MOTORISTAS_CAIXAS_PERMISSOES***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` VARCHAR(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1007 - ROTEIROS DE PRODUCAO (PPCP, CADASTRO, AO LADO DA 431)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(CONVERT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1) USING utf8), CONVERT(X'31303037202D20526F746569726F732064652070726F6475C3A7C3A36F' USING utf8)), '1007', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '431' AND i.modulo_id = 7 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1007') LIMIT 1;

/***INCLUINDO A PERMISSAO 1008 - MOTIVOS DE PERDA (PPCP, CADASTRO, AO LADO DA 431)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1008 - Motivos de perda'), '1008', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '431' AND i.modulo_id = 7 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1008') LIMIT 1;

/***INCLUINDO A PERMISSAO 1009 - OPERADORES (PPCP, CADASTRO, AO LADO DA 431)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1009 - Operadores'), '1009', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '431' AND i.modulo_id = 7 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1009') LIMIT 1;

/***INCLUINDO A PERMISSAO 1010 - LOTES DE PRODUCAO (PPCP, CADASTRO, AO LADO DA 431)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(CONVERT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1) USING utf8), CONVERT(X'31303130202D204C6F7465732064652070726F6475C3A7C3A36F' USING utf8)), '1010', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '431' AND i.modulo_id = 7 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1010') LIMIT 1;

/***INCLUINDO AS FUNCOES DAS PERMISSOES 1007 A 1010 (SO AS QUE FALTAM E SO COM O CATALOGO DO PPCP JA CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, p.CODIGO, p.NOME, f.ITEM, f.NUMERO, CONCAT(p.CODIGO, '.', f.NUMERO), NULL FROM (SELECT '1007' AS CODIGO, CONVERT(X'526F746569726F732064652070726F6475C3A7C3A36F' USING utf8) AS NOME UNION ALL SELECT '1008', CONVERT('Motivos de perda' USING utf8) UNION ALL SELECT '1009', CONVERT('Operadores' USING utf8) UNION ALL SELECT '1010', CONVERT(X'4C6F7465732064652070726F6475C3A7C3A36F' USING utf8)) p CROSS JOIN (SELECT '01' AS NUMERO, CONVERT('Consultar' USING utf8) AS ITEM UNION ALL SELECT '02', CONVERT('Novo' USING utf8) UNION ALL SELECT '03', CONVERT('Alterar' USING utf8) UNION ALL SELECT '04', CONVERT('Excluir' USING utf8) UNION ALL SELECT '05', CONVERT(X'52656C6174C3B372696F73' USING utf8)) f WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = CONCAT(p.CODIGO, '.', f.NUMERO)) AND EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` y WHERE y.ITEM_CODIGO = '431') ORDER BY p.CODIGO, f.NUMERO;

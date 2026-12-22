/*** SAX WEB: script_pedagogia_transferencias.sql ***/

/***AMPLIANDO PERMISSOES_FUNCOES.ITEM_CODIGO PARA 4 CARACTERES (CODIGOS 1000+)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` VARCHAR(4) NOT NULL DEFAULT '0';

/***INCLUINDO O GRUPO TURMAS NO MODULO PEDAGOGICO (COM O MODULO CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, 'Turmas', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM DUAL WHERE EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` y WHERE y.modulo_id = 4) AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Turmas');

/***INCLUINDO A PERMISSAO 1062 - TRANSFERENCIAS NO GRUPO DO ITEM 434 (OU NO GRUPO TURMAS)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, CONCAT(CHAR(9), CONVERT(X'31303632202D205472616E73666572C3AA6E63696173' USING utf8)), '1062', 'funcao', 'GET', g.id, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM (SELECT COALESCE((SELECT MIN(a.ITEM_PAI_ID) FROM `banco_principal`.`permissoes_item` a WHERE a.opcao = '434' AND a.ITEM_PAI_ID > 0), (SELECT MIN(b.id) FROM `banco_principal`.`permissoes_item` b WHERE b.modulo_id = 4 AND b.tipo = 'menu' AND b.nome = 'Turmas')) AS id) g WHERE g.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1062');

/***INCLUINDO AS FUNCOES DA PERMISSAO 1062 (SO AS QUE FALTAM E SO COM O CATALOGO CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1062', CONVERT(X'5472616E73666572C3AA6E63696173' USING utf8), f.ITEM, f.NUMERO, CONCAT('1062.', f.NUMERO), NULL FROM (SELECT '01' AS NUMERO, 'Consultar' AS ITEM UNION ALL SELECT '02', 'Transferir aluno' UNION ALL SELECT '03', CONVERT(X'416C7465726172206F627365727661C3A7C3A36F' USING utf8) UNION ALL SELECT '04', CONVERT(X'44657366617A6572207472616E73666572C3AA6E636961' USING utf8) UNION ALL SELECT '05', CONVERT(X'52656C6174C3B372696F73' USING utf8)) f WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = CONCAT('1062.', f.NUMERO)) AND EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` y WHERE y.ITEM_CODIGO = '434') ORDER BY f.NUMERO;

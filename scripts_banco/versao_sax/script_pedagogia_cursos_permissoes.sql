/*** SAX WEB: script_pedagogia_cursos_permissoes.sql ***/

/***AMPLIANDO PERMISSOES_FUNCOES.ITEM_CODIGO PARA 4 CARACTERES (CODIGOS 1000+)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` VARCHAR(4) NOT NULL DEFAULT '0';

/***INCLUINDO O GRUPO CURSOS NO MODULO PEDAGOGICO (SO COM O MODULO CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, 'Cursos', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM DUAL WHERE EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` y WHERE y.modulo_id = 4) AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Cursos');

/***INCLUINDO A PERMISSAO 1055 - CURSOS NO GRUPO CURSOS***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, CONCAT(CHAR(9), '1055 - Cursos'), '1055', 'funcao', 'GET', g.id, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM (SELECT MIN(id) AS id FROM `banco_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Cursos') g WHERE g.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1055');

/***INCLUINDO A PERMISSAO 1056 - PACOTES E SUB-PACOTES NO GRUPO CURSOS***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, CONCAT(CHAR(9), '1056 - Pacotes e sub-pacotes'), '1056', 'funcao', 'GET', g.id, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM (SELECT MIN(id) AS id FROM `banco_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Cursos') g WHERE g.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1056');

/***INCLUINDO AS FUNCOES DAS PERMISSOES 1055 E 1056 (SO AS QUE FALTAM E SO COM O CATALOGO CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, p.CODIGO, p.NOME, f.ITEM, f.NUMERO, CONCAT(p.CODIGO, '.', f.NUMERO), NULL FROM (SELECT '1055' AS CODIGO, CONVERT('Cursos' USING utf8) AS NOME UNION ALL SELECT '1056', CONVERT('Pacotes e sub-pacotes' USING utf8)) p CROSS JOIN (SELECT '01' AS NUMERO, CONVERT('Consultar' USING utf8) AS ITEM UNION ALL SELECT '02', CONVERT('Novo' USING utf8) UNION ALL SELECT '03', CONVERT('Alterar' USING utf8) UNION ALL SELECT '04', CONVERT('Excluir' USING utf8) UNION ALL SELECT '05', CONVERT(X'52656C6174C3B372696F73' USING utf8)) f WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = CONCAT(p.CODIGO, '.', f.NUMERO)) AND EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` y WHERE y.ITEM_CODIGO = '431') ORDER BY p.CODIGO, f.NUMERO;

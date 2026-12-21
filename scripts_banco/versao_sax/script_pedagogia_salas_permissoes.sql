/*** SAX WEB: script_pedagogia_salas_permissoes.sql ***/

/***AMPLIANDO PERMISSOES_FUNCOES.ITEM_CODIGO PARA 4 CARACTERES (CODIGOS 1000+)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` VARCHAR(4) NOT NULL DEFAULT '0';

/***INCLUINDO O GRUPO SALAS DE AULA NO MODULO PEDAGOGICO (SO COM O MODULO CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, 'Salas de Aula', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM DUAL WHERE EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` y WHERE y.modulo_id = 4) AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Salas de Aula');

/***INCLUINDO A PERMISSAO 1058 - SALAS DE AULA NO GRUPO SALAS DE AULA***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, CONCAT(CHAR(9), '1058 - Salas de aula'), '1058', 'funcao', 'GET', g.id, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM (SELECT MIN(id) AS id FROM `banco_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Salas de Aula') g WHERE g.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1058');

/***INCLUINDO AS FUNCOES DA PERMISSAO 1058 (SO AS QUE FALTAM E SO COM O CATALOGO CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1058', CONVERT('Salas de aula' USING utf8), f.ITEM, f.NUMERO, CONCAT('1058.', f.NUMERO), NULL FROM (SELECT '01' AS NUMERO, CONVERT('Consultar' USING utf8) AS ITEM UNION ALL SELECT '02', CONVERT('Novo' USING utf8) UNION ALL SELECT '03', CONVERT('Alterar' USING utf8) UNION ALL SELECT '04', CONVERT('Excluir' USING utf8) UNION ALL SELECT '05', CONVERT(X'52656C6174C3B372696F73' USING utf8)) f WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = CONCAT('1058.', f.NUMERO)) AND EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` y WHERE y.ITEM_CODIGO = '431') ORDER BY f.NUMERO;

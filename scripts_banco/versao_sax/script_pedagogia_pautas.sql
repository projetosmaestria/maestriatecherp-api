/*** SAX WEB: script_pedagogia_pautas.sql ***/

/***AMPLIANDO PERMISSOES_FUNCOES.ITEM_CODIGO PARA 4 CARACTERES (CODIGOS 1000+)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` VARCHAR(4) NOT NULL DEFAULT '0';

/***INCLUINDO O GRUPO PAUTAS DE CHAMADA NO MODULO PEDAGOGICO (SO SEM O ITEM 180 E COM O MODULO CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, 'Pautas de chamada', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM DUAL WHERE EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` y WHERE y.modulo_id = 4) AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '180') AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Pautas de chamada');

/***INCLUINDO A PERMISSAO 1059 - PAUTAS DE CHAMADA NO GRUPO DO ITEM 180 (OU NO GRUPO PAUTAS DE CHAMADA)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT 4, CONCAT(CHAR(9), '1059 - Pautas de chamada'), '1059', 'funcao', 'GET', g.id, (SELECT COALESCE(MAX(m.ITEM_IDX), 0) + 1 FROM `banco_principal`.`permissoes_item` m WHERE m.modulo_id = 4) FROM (SELECT COALESCE((SELECT MIN(a.ITEM_PAI_ID) FROM `banco_principal`.`permissoes_item` a WHERE a.opcao = '180' AND a.ITEM_PAI_ID > 0), (SELECT MIN(b.id) FROM `banco_principal`.`permissoes_item` b WHERE b.modulo_id = 4 AND b.tipo = 'menu' AND b.nome = 'Pautas de chamada')) AS id) g WHERE g.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1059');

/***INCLUINDO AS FUNCOES DA PERMISSAO 1059 (SO AS QUE FALTAM E SO COM O CATALOGO CARREGADO)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1059', CONVERT('Pautas de chamada' USING utf8), f.ITEM, f.NUMERO, CONCAT('1059.', f.NUMERO), NULL FROM (SELECT '01' AS NUMERO, CONVERT('Consultar' USING utf8) AS ITEM UNION ALL SELECT '02', CONVERT(X'4C616EC3A76172206368616D616461' USING utf8) UNION ALL SELECT '03', CONVERT(X'52656C6174C3B372696F73' USING utf8) UNION ALL SELECT '04', CONVERT('Finalizar/estornar disciplina' USING utf8) UNION ALL SELECT '05', CONVERT('Justificar falta' USING utf8) UNION ALL SELECT '06', CONVERT(X'4167656E6461722F6578636C756972207265706F7369C3A7C3A36F' USING utf8)) f WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = CONCAT('1059.', f.NUMERO)) AND EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` y WHERE y.ITEM_CODIGO = '431') ORDER BY f.NUMERO;

/***PAUTA_AULA: REPOSICOES DAS LINHAS REPETIDAS (MESMO CONTRATO NA MESMA AULA) PASSAM PARA A DE MENOR CODIGO***/
/***IGNORAR_FALHA***/
UPDATE `banco_pedagogico`.`pauta_aula_reposicao` r JOIN `banco_pedagogico`.`pauta_aula` pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA JOIN (SELECT LIG_ID_PAUTA, LIG_ID_CONTRATO, MIN(ID_CONTROLE) fica FROM `banco_pedagogico`.`pauta_aula` GROUP BY LIG_ID_PAUTA, LIG_ID_CONTRATO HAVING COUNT(*) > 1) d ON d.LIG_ID_PAUTA = pa.LIG_ID_PAUTA AND d.LIG_ID_CONTRATO = pa.LIG_ID_CONTRATO SET r.LIG_ID_PAUTA_AULA = d.fica WHERE pa.ID_CONTROLE <> d.fica;

/***PAUTA_AULA: REMOVENDO AS LINHAS REPETIDAS (FICA A DE MENOR CODIGO)***/
/***IGNORAR_FALHA***/
DELETE pa FROM `banco_pedagogico`.`pauta_aula` pa JOIN (SELECT LIG_ID_PAUTA, LIG_ID_CONTRATO, MIN(ID_CONTROLE) fica FROM `banco_pedagogico`.`pauta_aula` GROUP BY LIG_ID_PAUTA, LIG_ID_CONTRATO HAVING COUNT(*) > 1) d ON d.LIG_ID_PAUTA = pa.LIG_ID_PAUTA AND d.LIG_ID_CONTRATO = pa.LIG_ID_CONTRATO WHERE pa.ID_CONTROLE <> d.fica;

/***PAUTA_AULA: INDICE UNICO DE UM CONTRATO POR AULA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_pedagogico`.`pauta_aula` ADD UNIQUE KEY `UNQ_PAUTA_AULA_CONTRATO` (`LIG_ID_PAUTA`, `LIG_ID_CONTRATO`);

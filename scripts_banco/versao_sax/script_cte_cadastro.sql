/*** SAX WEB: script_cte_cadastro.sql ***/

/***REMOVENDO A CHAVE ERRADA DE CTE_IBSCBS (APONTAVA PARA MVTO_PRODUTOS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cte_ibscbs` DROP FOREIGN KEY `FK_cte_IBSCBS_CTE`;

/***CTE_IBSCBS.CTE_ID PASSA A ACEITAR NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cte_ibscbs` MODIFY `CTE_ID` int(10) unsigned DEFAULT NULL COMMENT 'cad_cte.ID_CTE';

/***IBS/CBS SEM CT-E FICA SEM VINCULO (NULO)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`cte_ibscbs` i LEFT JOIN `banco_principal`.`cad_cte` c ON c.`ID_CTE` = i.`CTE_ID` SET i.`CTE_ID` = NULL WHERE i.`CTE_ID` IS NOT NULL AND c.`ID_CTE` IS NULL;

/***LIGANDO CTE_IBSCBS AO CAD_CTE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cte_ibscbs` ADD CONSTRAINT `FK_CTE_IBSCBS_CADCTE` FOREIGN KEY (`CTE_ID`) REFERENCES `banco_principal`.`cad_cte` (`ID_CTE`) ON DELETE CASCADE ON UPDATE CASCADE;

/***INDICE IDX_CADCTE_SERIE_NUMERO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cad_cte` ADD INDEX `IDX_CADCTE_SERIE_NUMERO` (`LIG_ID_SERIE`, `NUMERO_CTE`);

/***INDICE IDX_CADCTE_CHAVE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cad_cte` ADD INDEX `IDX_CADCTE_CHAVE` (`CHAVE_CTE`);

/***INDICE IDX_CADCTE_SAIDA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cad_cte` ADD INDEX `IDX_CADCTE_SAIDA` (`DATA_SAIDA_ENTRADA`);

/***INDICE IDX_CTEPARCELAS_CTE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cte_parcelas` ADD INDEX `IDX_CTEPARCELAS_CTE` (`LIG_ID_CTE`);

/***INDICE IDX_CTECOMPL_CTE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cte_complementar` ADD INDEX `IDX_CTECOMPL_CTE` (`LIG_ID_CTE`);

/***INCLUINDO A PERMISSAO 1065 - CADASTRO DE CT-E (AO LADO DA 033)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1065 - Cadastro de CT-e'), '1065', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '033' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1065') LIMIT 1;

/***INCLUINDO A FUNCAO 1065.01 INCLUIR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1065', 'Cadastro de CT-e', 'Incluir', '01', '1065.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1065.01');

/***INCLUINDO A FUNCAO 1065.02 ALTERAR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1065', 'Cadastro de CT-e', 'Alterar', '02', '1065.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1065.02');

/***LIBERANDO A 1065 A QUEM JA TRANSMITE CT-E (033.20), SO NA PRIMEIRA VEZ***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes` (VENDEDOR, OPCOES, MODULO_ID) SELECT p.VENDEDOR, f.opcao, p.MODULO_ID FROM `banco_principal`.`permissoes` p JOIN (SELECT '1065.01' AS opcao UNION ALL SELECT '1065.02') f WHERE p.OPCOES = '033.20' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes` x WHERE x.OPCOES LIKE '1065.%');

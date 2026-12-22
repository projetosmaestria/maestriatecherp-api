-- ==============================================================================
-- Cadastro de CT-e no SAX Web (etapa 6.1: CT-e normal, modal rodoviário)
-- Decisões 13 e 14 de docs/cte/01_levantamento_cadastro.md. Telas: Venda e Faturamento > Vendas > Consulta CT-e.
-- Tabelas: cte_ibscbs, cad_cte, cte_parcelas, cte_complementar, permissoes_item, permissoes_funcoes, permissoes
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Reexecutável: cada parte só roda quando falta. Backup de cte_ibscbs antes de aplicar.
--   1. cte_ibscbs.CTE_ID apontava para mvto_produtos(CODIGO): gravar o IBS/CBS de um CT-e falhava (ou apagava junto com
--      o item de uma nota). Passa a apontar para cad_cte, com ON DELETE CASCADE. Código sem CT-e vira NULL (não é excluído).
--   2. Índices: número por série (numeração e repetição), chave de acesso, data de saída (consulta) e CT-e das parcelas e
--      do complemento.
--   3. Permissão 1065 - Cadastro de CT-e (.01 Incluir, .02 Alterar), liberada a quem já tem a 033.20 (transmitir) só na
--      primeira vez: rodar de novo não devolve a permissão retirada de alguém.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. IBS/CBS do CT-e ligado ao CT-e --------------------------------------------

SET @sql = IF(EXISTS(SELECT 1 FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cte_ibscbs' AND CONSTRAINT_NAME = 'FK_cte_IBSCBS_CTE' AND REFERENCED_TABLE_NAME = 'mvto_produtos'),
  'ALTER TABLE `${DB_PREFIX}_principal`.`cte_ibscbs` DROP FOREIGN KEY `FK_cte_IBSCBS_CTE`',
  'SELECT ''a chave para mvto_produtos ja saiu'' AS situacao');
PREPARE cmd FROM @sql; EXECUTE cmd; DEALLOCATE PREPARE cmd;

SET @sql = IF(NOT EXISTS(SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cte_ibscbs' AND COLUMN_NAME = 'CTE_ID' AND IS_NULLABLE = 'YES' AND COLUMN_TYPE LIKE '%unsigned%'),
  'ALTER TABLE `${DB_PREFIX}_principal`.`cte_ibscbs` MODIFY `CTE_ID` int(10) unsigned DEFAULT NULL COMMENT ''cad_cte.ID_CTE''',
  'SELECT ''CTE_ID ja aceita nulo'' AS situacao');
PREPARE cmd FROM @sql; EXECUTE cmd; DEALLOCATE PREPARE cmd;

UPDATE `${DB_PREFIX}_principal`.`cte_ibscbs` i LEFT JOIN `${DB_PREFIX}_principal`.`cad_cte` c ON c.`ID_CTE` = i.`CTE_ID`
   SET i.`CTE_ID` = NULL
 WHERE i.`CTE_ID` IS NOT NULL AND c.`ID_CTE` IS NULL;

SET @sql = IF(NOT EXISTS(SELECT 1 FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cte_ibscbs' AND CONSTRAINT_NAME = 'FK_CTE_IBSCBS_CADCTE'),
  'ALTER TABLE `${DB_PREFIX}_principal`.`cte_ibscbs` ADD CONSTRAINT `FK_CTE_IBSCBS_CADCTE` FOREIGN KEY (`CTE_ID`) REFERENCES `${DB_PREFIX}_principal`.`cad_cte` (`ID_CTE`) ON DELETE CASCADE ON UPDATE CASCADE',
  'SELECT ''a chave para cad_cte ja existe'' AS situacao');
PREPARE cmd FROM @sql; EXECUTE cmd; DEALLOCATE PREPARE cmd;

-- 2. Índices ---------------------------------------------------------------------

SET @sql = IF(NOT EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_cte' AND INDEX_NAME = 'IDX_CADCTE_SERIE_NUMERO'),
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_cte` ADD INDEX `IDX_CADCTE_SERIE_NUMERO` (`LIG_ID_SERIE`, `NUMERO_CTE`)',
  'SELECT ''IDX_CADCTE_SERIE_NUMERO ja existe'' AS situacao');
PREPARE cmd FROM @sql; EXECUTE cmd; DEALLOCATE PREPARE cmd;

SET @sql = IF(NOT EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_cte' AND INDEX_NAME = 'IDX_CADCTE_CHAVE'),
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_cte` ADD INDEX `IDX_CADCTE_CHAVE` (`CHAVE_CTE`)',
  'SELECT ''IDX_CADCTE_CHAVE ja existe'' AS situacao');
PREPARE cmd FROM @sql; EXECUTE cmd; DEALLOCATE PREPARE cmd;

SET @sql = IF(NOT EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_cte' AND INDEX_NAME = 'IDX_CADCTE_SAIDA'),
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_cte` ADD INDEX `IDX_CADCTE_SAIDA` (`DATA_SAIDA_ENTRADA`)',
  'SELECT ''IDX_CADCTE_SAIDA ja existe'' AS situacao');
PREPARE cmd FROM @sql; EXECUTE cmd; DEALLOCATE PREPARE cmd;

SET @sql = IF(NOT EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cte_parcelas' AND INDEX_NAME = 'IDX_CTEPARCELAS_CTE'),
  'ALTER TABLE `${DB_PREFIX}_principal`.`cte_parcelas` ADD INDEX `IDX_CTEPARCELAS_CTE` (`LIG_ID_CTE`)',
  'SELECT ''IDX_CTEPARCELAS_CTE ja existe'' AS situacao');
PREPARE cmd FROM @sql; EXECUTE cmd; DEALLOCATE PREPARE cmd;

SET @sql = IF(NOT EXISTS(SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cte_complementar' AND INDEX_NAME = 'IDX_CTECOMPL_CTE'),
  'ALTER TABLE `${DB_PREFIX}_principal`.`cte_complementar` ADD INDEX `IDX_CTECOMPL_CTE` (`LIG_ID_CTE`)',
  'SELECT ''IDX_CTECOMPL_CTE ja existe'' AS situacao');
PREPARE cmd FROM @sql; EXECUTE cmd; DEALLOCATE PREPARE cmd;

-- 3. Permissão 1065 - Cadastro de CT-e (ao lado da 033, em Venda e Faturamento > Faturamento) ---

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1065 - Cadastro de CT-e'), '1065', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '033' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1065') LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1065', 'Cadastro de CT-e', 'Incluir', '01', '1065.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1065.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1065', 'Cadastro de CT-e', 'Alterar', '02', '1065.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1065.02');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes` (VENDEDOR, OPCOES, MODULO_ID) SELECT p.VENDEDOR, f.opcao, p.MODULO_ID FROM `${DB_PREFIX}_principal`.`permissoes` p JOIN (SELECT '1065.01' AS opcao UNION ALL SELECT '1065.02') f WHERE p.OPCOES = '033.20' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes` x WHERE x.OPCOES LIKE '1065.%');

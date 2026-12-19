-- ==============================================================================
-- Integrações > Balanças no SAX Web (19/12/2026): carga de produtos para balanças etiquetadoras
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Tabelas do desktop (uFrmParametroBalanca / uFrmProdutoBalancaFilial / uIntegracaoBalanca):
--
--   1. balancas (principal)            chave primária em ID (só havia KEY ID); CAMINHO_TXT de 50 para 255 caracteres
--                                      (pasta de rede cabe); chave única (FILIAL, MODELO_BALANCA) — um modelo por empresa,
--                                      como o desktop grava — só quando não há repetidos (listados; nada é apagado);
--                                      colunas novas só da web, todas aceitando nulo: CARGA_VERSAO, CARGA_DATA,
--                                      CARGA_ESTACAO e CARGA_MENSAGEM (última carga gravada pelo SAX Balança na pasta).
--   2. integracao_balanca (principal)  chave primária em ID; vínculo com produto ou balança que não existe mais recebe
--                                      NULL (órfãos não são excluídos); repetidos (mesma empresa, produto e balança)
--                                      são removidos, fica o de menor ID; chave única (FILIAL, PRODUTO_ID, BALANCA_ID)
--                                      e índice (BALANCA_ID, FILIAL) para montar a carga.
--
-- Sem chave estrangeira (o desktop grava 0 para "sem vínculo").
-- Impacto no SAX desktop: nenhum no funcionamento. O desktop lê com SELECT * e não conhece as colunas novas; as chaves
-- únicas só impedem o que ele já evita (um modelo por empresa; o vínculo do produto é apagado e gravado de novo).
-- Reexecutável (estrutura conferida antes de cada ALTER).
-- ==============================================================================

SET NAMES utf8;

-- 1. balancas -------------------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'balancas' AND INDEX_NAME = 'PRIMARY');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`balancas` ADD PRIMARY KEY (`ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

ALTER TABLE `${DB_PREFIX}_principal`.`balancas` MODIFY `CAMINHO_TXT` VARCHAR(255) DEFAULT NULL;

SELECT 'balancas: modelo repetido na empresa (chave unica NAO criada)' AS aviso, FILIAL, MODELO_BALANCA, COUNT(*) AS qtd, GROUP_CONCAT(ID) AS ids
  FROM `${DB_PREFIX}_principal`.`balancas` GROUP BY FILIAL, MODELO_BALANCA HAVING COUNT(*) > 1;
SET @repetidas := (SELECT COUNT(*) FROM (SELECT FILIAL FROM `${DB_PREFIX}_principal`.`balancas`
                    GROUP BY FILIAL, MODELO_BALANCA HAVING COUNT(*) > 1) r);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'balancas' AND INDEX_NAME = 'UNQ_BALANCAS_FILIAL_MODELO');
SET @sql := IF(@existe = 0 AND @repetidas = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`balancas` ADD UNIQUE KEY `UNQ_BALANCAS_FILIAL_MODELO` (`FILIAL`, `MODELO_BALANCA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'balancas' AND COLUMN_NAME = 'CARGA_VERSAO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`balancas` ADD COLUMN `CARGA_VERSAO` VARCHAR(16) DEFAULT NULL COMMENT ''SAX Web: versao da ultima carga gravada pelo SAX Balanca na pasta''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'balancas' AND COLUMN_NAME = 'CARGA_DATA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`balancas` ADD COLUMN `CARGA_DATA` DATETIME DEFAULT NULL COMMENT ''SAX Web: quando a estacao informou a ultima carga''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'balancas' AND COLUMN_NAME = 'CARGA_ESTACAO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`balancas` ADD COLUMN `CARGA_ESTACAO` VARCHAR(60) DEFAULT NULL COMMENT ''SAX Web: computador que gravou a ultima carga''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'balancas' AND COLUMN_NAME = 'CARGA_MENSAGEM');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`balancas` ADD COLUMN `CARGA_MENSAGEM` VARCHAR(255) DEFAULT NULL COMMENT ''SAX Web: resultado da ultima gravacao (pasta ou erro)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. integracao_balanca ---------------------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_balanca' AND INDEX_NAME = 'PRIMARY');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_balanca` ADD PRIMARY KEY (`ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Órfãos: o vínculo com o que não existe mais recebe NULL (as colunas já aceitam nulo)
SELECT 'integracao_balanca: produto inexistente (vinculo vira NULL)' AS aviso, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_balanca` i
 WHERE IFNULL(i.PRODUTO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` p WHERE p.CODIGO = i.PRODUTO_ID);
UPDATE `${DB_PREFIX}_principal`.`integracao_balanca` i
   SET i.PRODUTO_ID = NULL
 WHERE IFNULL(i.PRODUTO_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` p WHERE p.CODIGO = i.PRODUTO_ID);

SELECT 'integracao_balanca: balanca inexistente (vinculo vira NULL)' AS aviso, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_balanca` i
 WHERE IFNULL(i.BALANCA_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`balancas` b WHERE b.ID = i.BALANCA_ID);
UPDATE `${DB_PREFIX}_principal`.`integracao_balanca` i
   SET i.BALANCA_ID = NULL
 WHERE IFNULL(i.BALANCA_ID, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`balancas` b WHERE b.ID = i.BALANCA_ID);

-- Repetidos (mesma empresa, produto e balança): fica o de menor ID
SELECT 'integracao_balanca: vinculo repetido (removido, fica o de menor ID)' AS aviso, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_principal`.`integracao_balanca` a
  JOIN `${DB_PREFIX}_principal`.`integracao_balanca` b
    ON b.FILIAL = a.FILIAL AND b.PRODUTO_ID = a.PRODUTO_ID AND b.BALANCA_ID = a.BALANCA_ID AND b.ID < a.ID;
DELETE a FROM `${DB_PREFIX}_principal`.`integracao_balanca` a
  JOIN `${DB_PREFIX}_principal`.`integracao_balanca` b
    ON b.FILIAL = a.FILIAL AND b.PRODUTO_ID = a.PRODUTO_ID AND b.BALANCA_ID = a.BALANCA_ID AND b.ID < a.ID;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_balanca' AND INDEX_NAME = 'UNQ_INTEGRACAO_BALANCA_PRODUTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_balanca` ADD UNIQUE KEY `UNQ_INTEGRACAO_BALANCA_PRODUTO` (`FILIAL`, `PRODUTO_ID`, `BALANCA_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_balanca' AND INDEX_NAME = 'IDX_INTEGRACAO_BALANCA_BALANCA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_balanca` ADD INDEX `IDX_INTEGRACAO_BALANCA_BALANCA` (`BALANCA_ID`, `FILIAL`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

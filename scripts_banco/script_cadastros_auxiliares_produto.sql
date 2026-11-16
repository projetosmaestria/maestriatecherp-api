-- ==============================================================================
-- Cadastros auxiliares de produtos (Marcas, Grupos, Subgrupos, Categorias e Unidades de medida) — revisão do
-- banco aprovada em 14/11/2026 (refeitura das cinco telas no SAX Web)
-- Tabelas: cad_prod, grades, cad_pgru, cad_unid, unid_prod e unid_grade (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz:
--   1. Índices nas colunas de vínculo usadas pelas contagens e filtros (só cria o que falta):
--      cad_prod.CATEGORIA, grades.CATEGORIA, cad_pgru.CATEGORIA_PRODUTO_ID, unid_grade.CODUNID e cad_unid.SIGLA.
--   2. Remove o índice repetido cad_prod.IDX_MARCA (o índice MARCA, na mesma coluna, fica), só se MARCA existir.
--   3. Produtos e grades com um par grupo/subgrupo que não existe (subgrupo apagado ou de outro grupo) passam a
--      SUBGRUPO = 0, o "sem subgrupo" do desktop (a coluna é NOT NULL e o desktop trata 0 como vazio). O grupo fica.
--   4. unid_grade.SIGLA de char(3) para char(10), igual a cad_unid.SIGLA e unid_prod.SIGLA (só se for menor).
--   5. Cópias da sigla e da descrição da unidade nas unidades dos produtos e das grades (unid_prod/unid_grade)
--      que divergem da unidade cadastrada (cad_unid, pelo CODUNID) passam a ser iguais a ela (descrição com até 50
--      caracteres, o tamanho da cópia). Inclui as diferenças só de maiúsculas e minúsculas.
--   Não cria unicidade em nome/sigla (repetidos existentes ficam; a API recusa um novo igual).
--
-- Reexecutável: a segunda execução não muda nada. Sem gatilhos nessas tabelas (conferido em 14/11/2026 na
-- engepad, no demo, na cloa e na tele). Faça backup de cad_prod, grades, unid_prod, unid_grade, cad_pgru e cad_unid
-- antes de aplicar.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

-- 1. Índices de vínculo (o nome segue o padrão do desktop: o nome da coluna) -----------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'CATEGORIA' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` ADD INDEX `CATEGORIA` (`CATEGORIA`)', 'SELECT ''cad_prod: índice da categoria já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'grades' AND COLUMN_NAME = 'CATEGORIA' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`grades` ADD INDEX `CATEGORIA` (`CATEGORIA`)', 'SELECT ''grades: índice da categoria já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_pgru' AND COLUMN_NAME = 'CATEGORIA_PRODUTO_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_pgru` ADD INDEX `CATEGORIA_PRODUTO_ID` (`CATEGORIA_PRODUTO_ID`)', 'SELECT ''cad_pgru: índice da categoria já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'unid_grade' AND COLUMN_NAME = 'CODUNID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`unid_grade` ADD INDEX `CODUNID` (`CODUNID`)', 'SELECT ''unid_grade: índice da unidade já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_unid' AND COLUMN_NAME = 'SIGLA' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_unid` ADD INDEX `SIGLA` (`SIGLA`)', 'SELECT ''cad_unid: índice da sigla já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Índice repetido da marca em cad_prod ---------------------------------------------------------------------

SET @marca := (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND INDEX_NAME = 'MARCA' AND COLUMN_NAME = 'MARCA' AND SEQ_IN_INDEX = 1);
SET @repetido := (SELECT COUNT(*) FROM information_schema.STATISTICS
                   WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND INDEX_NAME = 'IDX_MARCA');
SET @sql := IF(@marca = 1 AND @repetido > 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` DROP INDEX `IDX_MARCA`', 'SELECT ''cad_prod: sem índice repetido da marca'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Par grupo/subgrupo inexistente vira "sem subgrupo" (0) -----------------------------------------------------

UPDATE `${DB_PREFIX}_publico`.`cad_prod`
   SET `SUBGRUPO` = 0
 WHERE `SUBGRUPO` <> 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`subgrupos` s WHERE s.`COD_GRUPO` = `cad_prod`.`GRUPO` AND s.`CODIGO` = `cad_prod`.`SUBGRUPO`);

UPDATE `${DB_PREFIX}_publico`.`grades`
   SET `SUBGRUPO` = 0
 WHERE `SUBGRUPO` <> 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`subgrupos` s WHERE s.`COD_GRUPO` = `grades`.`GRUPO` AND s.`CODIGO` = `grades`.`SUBGRUPO`);

-- 4. Sigla da unidade da grade com 10 caracteres (mantém se aceita nulo e o padrão 'UND') -----------------------

SET @tamanho := (SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'unid_grade' AND COLUMN_NAME = 'SIGLA');
SET @nulo := (SELECT IS_NULLABLE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'unid_grade' AND COLUMN_NAME = 'SIGLA');
SET @sql := IF(@tamanho < 10,
  CONCAT('ALTER TABLE `${DB_PREFIX}_publico`.`unid_grade` MODIFY `SIGLA` CHAR(10) ', IF(@nulo = 'YES', 'NULL', 'NOT NULL'), ' DEFAULT ''UND'''),
  'SELECT ''unid_grade: sigla já tem 10 caracteres ou mais'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tamanho := (SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'unid_prod' AND COLUMN_NAME = 'SIGLA');
SET @nulo := (SELECT IS_NULLABLE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'unid_prod' AND COLUMN_NAME = 'SIGLA');
SET @sql := IF(@tamanho < 10,
  CONCAT('ALTER TABLE `${DB_PREFIX}_publico`.`unid_prod` MODIFY `SIGLA` CHAR(10) ', IF(@nulo = 'YES', 'NULL', 'NOT NULL'), ' DEFAULT ''UND'''),
  'SELECT ''unid_prod: sigla já tem 10 caracteres ou mais'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. Cópias da sigla/descrição da unidade iguais à unidade cadastrada -------------------------------------------

UPDATE `${DB_PREFIX}_publico`.`unid_prod` u
  JOIN `${DB_PREFIX}_publico`.`cad_unid` c ON c.`CODIGO` = u.`CODUNID`
   SET u.`SIGLA` = TRIM(c.`SIGLA`), u.`DESCRICAO` = LEFT(TRIM(c.`DESCRICAO`), 50)
 WHERE TRIM(c.`SIGLA`) <> '' AND CHAR_LENGTH(TRIM(c.`SIGLA`)) <= 10
   AND (BINARY TRIM(u.`SIGLA`) <> BINARY TRIM(c.`SIGLA`) OR BINARY TRIM(u.`DESCRICAO`) <> BINARY LEFT(TRIM(c.`DESCRICAO`), 50));

UPDATE `${DB_PREFIX}_publico`.`unid_grade` u
  JOIN `${DB_PREFIX}_publico`.`cad_unid` c ON c.`CODIGO` = u.`CODUNID`
   SET u.`SIGLA` = TRIM(c.`SIGLA`), u.`DESCRICAO` = LEFT(TRIM(c.`DESCRICAO`), 50)
 WHERE TRIM(c.`SIGLA`) <> '' AND CHAR_LENGTH(TRIM(c.`SIGLA`)) <= 10
   AND (SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'unid_grade' AND COLUMN_NAME = 'SIGLA') >= CHAR_LENGTH(TRIM(c.`SIGLA`))
   AND (BINARY TRIM(u.`SIGLA`) <> BINARY TRIM(c.`SIGLA`) OR BINARY TRIM(u.`DESCRICAO`) <> BINARY LEFT(TRIM(c.`DESCRICAO`), 50));

-- Conferência (deve dar 0 nas quatro linhas) ---------------------------------------------------------------------

SELECT 'produtos com par grupo/subgrupo inexistente' item, COUNT(*) qtd FROM `${DB_PREFIX}_publico`.`cad_prod` p
 WHERE p.`SUBGRUPO` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`subgrupos` s WHERE s.`COD_GRUPO` = p.`GRUPO` AND s.`CODIGO` = p.`SUBGRUPO`)
UNION ALL
SELECT 'grades com par grupo/subgrupo inexistente', COUNT(*) FROM `${DB_PREFIX}_publico`.`grades` g
 WHERE g.`SUBGRUPO` <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`subgrupos` s WHERE s.`COD_GRUPO` = g.`GRUPO` AND s.`CODIGO` = g.`SUBGRUPO`)
UNION ALL
SELECT 'unidades de produtos diferentes da unidade', COUNT(*) FROM `${DB_PREFIX}_publico`.`unid_prod` u JOIN `${DB_PREFIX}_publico`.`cad_unid` c ON c.`CODIGO` = u.`CODUNID`
 WHERE TRIM(c.`SIGLA`) <> '' AND CHAR_LENGTH(TRIM(c.`SIGLA`)) <= 10
   AND (BINARY TRIM(u.`SIGLA`) <> BINARY TRIM(c.`SIGLA`) OR BINARY TRIM(u.`DESCRICAO`) <> BINARY LEFT(TRIM(c.`DESCRICAO`), 50))
UNION ALL
SELECT 'unidades de grades diferentes da unidade', COUNT(*) FROM `${DB_PREFIX}_publico`.`unid_grade` u JOIN `${DB_PREFIX}_publico`.`cad_unid` c ON c.`CODIGO` = u.`CODUNID`
 WHERE TRIM(c.`SIGLA`) <> '' AND CHAR_LENGTH(TRIM(c.`SIGLA`)) <= 10
   AND (BINARY TRIM(u.`SIGLA`) <> BINARY TRIM(c.`SIGLA`) OR BINARY TRIM(u.`DESCRICAO`) <> BINARY LEFT(TRIM(c.`DESCRICAO`), 50));

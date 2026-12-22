-- ==============================================================================
-- Shopping (etapa 6): índices das tabelas da chamada de capital
-- Desktop: Forms And Units/SHOPPING (u_consultaOrdensChamadaCapital.pas e FuncoesShopping.pas)
-- Tabelas: shp_chamadacap_box, shp_chamadacap_previa e shp_chamadacap_definitivo (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- NENHUM REGISTRO é alterado ou apagado e nenhuma coluna muda. As três tabelas só têm a chave primária: cada consulta por
-- ordem, box, proprietário ou título lê a tabela inteira. Índices não únicos; cada um só é criado se a coluna ainda não for
-- a primeira de outro índice. Sem chave estrangeira: o desktop grava ID_BOX 0 no definitivo agrupado.
-- Reexecutável. Impacto no desktop: nenhum.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- shp_chamadacap_box.ID_ORDEM: boxes e títulos de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_chamadacap_box' AND COLUMN_NAME = 'ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_chamadacap_box` ADD INDEX `IDX_SHP_CHCAP_BOX_ORDEM` (`ID_ORDEM`)',
  'SELECT ''shp_chamadacap_box já tem índice em ID_ORDEM'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_chamadacap_box.ID_BOX: chamadas de capital de um box (exclusão do box)
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_chamadacap_box' AND COLUMN_NAME = 'ID_BOX' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_chamadacap_box` ADD INDEX `IDX_SHP_CHCAP_BOX_BOX` (`ID_BOX`)',
  'SELECT ''shp_chamadacap_box já tem índice em ID_BOX'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_chamadacap_box.ID_CT_RECEB: ordem de um título
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_chamadacap_box' AND COLUMN_NAME = 'ID_CT_RECEB' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_chamadacap_box` ADD INDEX `IDX_SHP_CHCAP_BOX_TITULO` (`ID_CT_RECEB`)',
  'SELECT ''shp_chamadacap_box já tem índice em ID_CT_RECEB'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_chamadacap_previa.ID_ORDEM: prévia de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_chamadacap_previa' AND COLUMN_NAME = 'ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_chamadacap_previa` ADD INDEX `IDX_SHP_CHCAP_PREVIA_ORDEM` (`ID_ORDEM`)',
  'SELECT ''shp_chamadacap_previa já tem índice em ID_ORDEM'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_chamadacap_previa.ID_BOX: prévias de um box
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_chamadacap_previa' AND COLUMN_NAME = 'ID_BOX' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_chamadacap_previa` ADD INDEX `IDX_SHP_CHCAP_PREVIA_BOX` (`ID_BOX`)',
  'SELECT ''shp_chamadacap_previa já tem índice em ID_BOX'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_chamadacap_previa.ID_PROPRIETARIO: prévias de um proprietário
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_chamadacap_previa' AND COLUMN_NAME = 'ID_PROPRIETARIO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_chamadacap_previa` ADD INDEX `IDX_SHP_CHCAP_PREVIA_PROP` (`ID_PROPRIETARIO`)',
  'SELECT ''shp_chamadacap_previa já tem índice em ID_PROPRIETARIO'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_chamadacap_definitivo.ID_ORDEM: definitivo de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_chamadacap_definitivo' AND COLUMN_NAME = 'ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_chamadacap_definitivo` ADD INDEX `IDX_SHP_CHCAP_DEFIN_ORDEM` (`ID_ORDEM`)',
  'SELECT ''shp_chamadacap_definitivo já tem índice em ID_ORDEM'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_chamadacap_definitivo.ID_PROPRIETARIO: definitivos de um proprietário
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_chamadacap_definitivo' AND COLUMN_NAME = 'ID_PROPRIETARIO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_chamadacap_definitivo` ADD INDEX `IDX_SHP_CHCAP_DEFIN_PROP` (`ID_PROPRIETARIO`)',
  'SELECT ''shp_chamadacap_definitivo já tem índice em ID_PROPRIETARIO'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Compras e Estoque > Lotes de montagem (tela refeita em 18/11/2026).
-- Parametrizado com ${DB_PREFIX}; reexecutável (cada índice é criado só se não existir). Nenhum registro é excluído
-- nem alterado e nenhuma chave estrangeira é criada (o SAX desktop grava 0 para "sem vínculo").
--
-- 1. principal.cad_lote(ORIGEM)  IDX_CAD_LOTE_ORIGEM: filtro e visibilidade pelo setor de origem (empresa do setor).
-- 2. principal.resp_lote(LOTE)   IDX_RESP_LOTE_LOTE: responsáveis do lote (prévia, grid, exclusão); a tabela só tinha a PK.
-- 3. principal.resp_lote(ID_RESPONSAVEL)  IDX_RESP_LOTE_RESPONSAVEL: filtro "Responsável".
-- 4. principal.resp_lote(LOTE, ID_RESPONSAVEL) UNIQUE  UNQ_RESP_LOTE: o mesmo responsável uma vez por lote (o desktop
--    já impede a repetição na tela, CadLote.pas btnAddRespClick). Criado só sem repetidos: com repetidos, o script não
--    cria a chave e lista os pares repetidos (relatório) para correção manual.

-- 1. cad_lote.ORIGEM -------------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_lote' AND INDEX_NAME = 'IDX_CAD_LOTE_ORIGEM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_lote` ADD INDEX `IDX_CAD_LOTE_ORIGEM` (`ORIGEM`)',
  'SELECT ''IDX_CAD_LOTE_ORIGEM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. resp_lote.LOTE --------------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'resp_lote' AND INDEX_NAME = 'IDX_RESP_LOTE_LOTE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`resp_lote` ADD INDEX `IDX_RESP_LOTE_LOTE` (`LOTE`)',
  'SELECT ''IDX_RESP_LOTE_LOTE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. resp_lote.ID_RESPONSAVEL ----------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'resp_lote' AND INDEX_NAME = 'IDX_RESP_LOTE_RESPONSAVEL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`resp_lote` ADD INDEX `IDX_RESP_LOTE_RESPONSAVEL` (`ID_RESPONSAVEL`)',
  'SELECT ''IDX_RESP_LOTE_RESPONSAVEL já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. UNIQUE resp_lote(LOTE, ID_RESPONSAVEL) --------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'resp_lote' AND INDEX_NAME = 'UNQ_RESP_LOTE');
SET @repetidos := (SELECT COUNT(*) FROM (SELECT `LOTE`, `ID_RESPONSAVEL` FROM `${DB_PREFIX}_principal`.`resp_lote`
                   GROUP BY `LOTE`, `ID_RESPONSAVEL` HAVING COUNT(*) > 1) r);
SET @sql := IF(@existe > 0,
  'SELECT ''UNQ_RESP_LOTE já existe'' AS aviso',
  IF(@repetidos = 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`resp_lote` ADD UNIQUE KEY `UNQ_RESP_LOTE` (`LOTE`, `ID_RESPONSAVEL`)',
    'SELECT ''resp_lote repetido (UNQ_RESP_LOTE não criada)'' AS relatorio, `LOTE` AS lote, `ID_RESPONSAVEL` AS responsavel, COUNT(*) AS vezes FROM `${DB_PREFIX}_principal`.`resp_lote` GROUP BY `LOTE`, `ID_RESPONSAVEL` HAVING COUNT(*) > 1'));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

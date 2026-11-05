-- ==============================================================================
-- Séries: índices usados pelo cadastro de séries do SAX Web
-- Tabelas: ${DB_PREFIX}_principal.cad_nf (SERIE, NUMERO_NF) e ${DB_PREFIX}_publico.cad_clie (SERIE)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo:
--   - cad_nf (SERIE, NUMERO_NF): ao reduzir o último número de uma série, o SAX Web confere se já existe
--     faturamento com número acima (para não repetir nota). Só com o índice SERIE, essa conferência levou
--     até 44 s numa base com 762 mil faturamentos; com o índice composto é imediata.
--   - cad_clie (SERIE): a exclusão de séries confere se algum cliente usa a série; hoje não há índice.
-- Pode rodar mais de uma vez: cada índice só é criado se ainda não existir (e se a tabela existir).
--
-- Impacto no desktop: nenhum na lógica. A criação do índice na cad_nf pode levar alguns minutos em
-- clientes grandes; no MySQL 5.6+ (InnoDB) o índice é criado sem bloquear leituras e gravações, mas
-- prefira um horário de pouco movimento.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_nf')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_nf' AND INDEX_NAME = 'IDX_CAD_NF_SERIE_NUMERO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`cad_nf` ADD INDEX `IDX_CAD_NF_SERIE_NUMERO` (`SERIE`, `NUMERO_NF`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_publico`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND INDEX_NAME = 'IDX_CAD_CLIE_SERIE'),
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_clie` ADD INDEX `IDX_CAD_CLIE_SERIE` (`SERIE`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

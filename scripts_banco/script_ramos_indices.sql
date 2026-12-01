-- ==============================================================================
-- Imobiliária > Cadastros > Ramos de atividade: descrição única, índice dos clientes por ramo e limpeza dos
-- clientes ligados a ramos que já foram excluídos
-- Tabelas: ${DB_PREFIX}_principal.ramos e ${DB_PREFIX}_publico.cad_clie
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo:
--   - ramos só tinha a chave primária: nada impedia dois ramos com a mesma descrição. A chave única segue a
--     collation da coluna (sem diferenciar maiúsculas de minúsculas), a mesma regra da API e do desktop;
--   - a exclusão de um ramo confere os clientes que o usam (cad_clie.LIG_ID_RAMO), e a coluna não tinha índice;
--   - o desktop excluía ramos sem conferir o uso: clientes ficaram apontando para códigos que não existem mais
--     (na Ingá, 18 clientes em 9 códigos). Eles passam a 0 ("sem ramo", o valor que o desktop grava).
--
--   ramos(DESCRICAO)          UK_RAMOS_DESCRICAO (única)
--   cad_clie(LIG_ID_RAMO)     IDX_CAD_CLIE_RAMO
--
-- Se a base já tiver descrições repetidas, a chave única não é criada (a conferência do fim mostra as repetições,
-- que devem ser acertadas no cadastro antes de rodar de novo). Sem chave estrangeira: o desktop grava 0 para
-- "sem ramo".
--
-- Backup: antes de zerar, os clientes órfãos são copiados para ${DB_PREFIX}_publico.bkp_cad_clie_ramo_orfao
-- (CODIGO, LIG_ID_RAMO antigo, data). Para desfazer:
--   UPDATE ${DB_PREFIX}_publico.cad_clie c JOIN ${DB_PREFIX}_publico.bkp_cad_clie_ramo_orfao b ON b.CODIGO = c.CODIGO
--      SET c.LIG_ID_RAMO = b.LIG_ID_RAMO;
--
-- Pode rodar mais de uma vez: só cria o que falta e só zera o que ainda estiver órfão.
--
-- Impacto no desktop: nenhum na lógica. O cadastro de ramos do desktop (develop, commit 69822426a) já confere a
-- descrição repetida e o uso em clientes; versões anteriores passam a receber erro do banco ao gravar descrição
-- repetida. Os clientes órfãos já apareciam sem ramo no cadastro de clientes (o código não existia).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @tem_unica = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ramos' AND COLUMN_NAME = 'DESCRICAO' AND SEQ_IN_INDEX = 1 AND NON_UNIQUE = 0);
SELECT COUNT(*) INTO @repetidas FROM (SELECT UPPER(TRIM(DESCRICAO)) d FROM `${DB_PREFIX}_principal`.`ramos` GROUP BY d HAVING COUNT(*) > 1) r;

SET @sql = IF(NOT @tem_unica AND @repetidas = 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ramos` ADD UNIQUE INDEX `UK_RAMOS_DESCRICAO` (`DESCRICAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_publico`;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND COLUMN_NAME = 'LIG_ID_RAMO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_clie` ADD INDEX `IDX_CAD_CLIE_RAMO` (`LIG_ID_RAMO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Clientes ligados a ramos excluídos: backup e 0 ("sem ramo")
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`bkp_cad_clie_ramo_orfao` (
    `CODIGO` int(11) NOT NULL,
    `LIG_ID_RAMO` int(11) NOT NULL,
    `DATA_BACKUP` datetime NOT NULL,
    PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Backup do script_ramos_indices.sql: clientes ligados a ramos excluidos';

INSERT IGNORE INTO `${DB_PREFIX}_publico`.`bkp_cad_clie_ramo_orfao` (CODIGO, LIG_ID_RAMO, DATA_BACKUP)
SELECT c.CODIGO, c.LIG_ID_RAMO, NOW()
  FROM `${DB_PREFIX}_publico`.`cad_clie` c
 WHERE c.LIG_ID_RAMO > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ramos` r WHERE r.ID_RAMO = c.LIG_ID_RAMO);

UPDATE `${DB_PREFIX}_publico`.`cad_clie` c
   SET c.LIG_ID_RAMO = 0
 WHERE c.LIG_ID_RAMO > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ramos` r WHERE r.ID_RAMO = c.LIG_ID_RAMO);

-- Conferência: índices criados, descrições repetidas (devem ser 0) e clientes ainda órfãos (devem ser 0)
SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, IF(NON_UNIQUE = 0, 'única', 'comum') AS tipo
  FROM information_schema.STATISTICS
 WHERE (TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'ramos' AND COLUMN_NAME = 'DESCRICAO')
    OR (TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_clie' AND COLUMN_NAME = 'LIG_ID_RAMO');
SELECT @repetidas AS descricoes_repetidas,
       (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`bkp_cad_clie_ramo_orfao`) AS clientes_no_backup,
       (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`cad_clie` c
         WHERE c.LIG_ID_RAMO > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ramos` r WHERE r.ID_RAMO = c.LIG_ID_RAMO)) AS clientes_orfaos;

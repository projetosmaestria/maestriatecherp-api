-- ==============================================================================
-- Imobiliária > Contratos de administração: índices, unicidade e vínculos das tabelas do contrato
-- Tabelas: ${DB_PREFIX}_principal.contrato_adm, contrato_adm_repasse, contrato_adm_extras,
--          contrato_adm_auditoria e anexos_contrato_adm
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela de contratos de administração do SAX Web, 11/11/2026):
--   1. contrato_adm não tinha índice pelo imóvel (busca do contrato ativo do imóvel no cadastro, na prévia de
--      Imóveis e na conferência de "um contrato ativo por imóvel");
--   2. contrato_adm_repasse, contrato_adm_extras e contrato_adm_auditoria só tinham a chave primária, e são lidas
--      pelo contrato (LIG_ID_CONTRATO) no cadastro, na consulta, nas ordens de repasse e na DIMOB. No repasse, a
--      chave única (LIG_ID_CONTRATO, LIG_ID_PROPRIETARIO) impede o mesmo proprietário duas vezes no contrato;
--      se a base já tiver repetidos, entra só o índice comum e a conferência do fim mostra as repetições;
--   3. anexos_contrato_adm tinha a chave estrangeira FK_CONTRATO apontando para contrato_adm_ol (tabela antiga),
--      com ON DELETE CASCADE: anexo de contrato que não existe na tabela antiga era recusado pelo banco (por isso
--      nenhum anexo gravado). A chave estrangeira sai (o desktop grava 0 para "sem vínculo"; a API valida o
--      contrato) e o índice do contrato fica.
--
-- Registros órfãos (contrato que não existe mais em contrato_adm) não são excluídos: o vínculo recebe NULL (a
-- coluna passa a aceitar nulo só quando há órfãos). Na auditoria, o número do contrato excluído vai antes para o
-- início da mensagem ("Contrato 123: ..."), para o histórico não perder a referência.
--
-- Pode rodar mais de uma vez: só cria o que falta (índice já existente começando pela coluna não é recriado).
--
-- Impacto no desktop: nenhum na lógica. O desktop já grava um proprietário uma vez por contrato (o cadastro
-- confere a repetição); com a chave única, uma repetição que escapasse vira erro na gravação. Os anexos do
-- contrato passam a ser gravados também pelo desktop (antes o banco recusava). Colunas que passarem a aceitar
-- NULL continuam recebendo valor em toda gravação do desktop.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- Comando condicional: executa @sql (ou nada, quando é 'DO 0')
-- (MySQL 5.6 não tem IF fora de procedure; PREPARE/EXECUTE resolve sem DELIMITER)

-- 1. contrato_adm: índice pelo imóvel ------------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm' AND COLUMN_NAME = 'LIG_ID_IMOVEL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm` ADD INDEX `IDX_CONTRATO_ADM_IMOVEL` (`LIG_ID_IMOVEL`, `TIPO_IMOVEL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. contrato_adm_repasse: órfãos, índice e unicidade proprietário por contrato -------------------------------

SET @orfaos = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`contrato_adm_repasse` r
    WHERE r.`LIG_ID_CONTRATO` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = r.`LIG_ID_CONTRATO`));
SET @sql = IF(@orfaos > 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_repasse` MODIFY `LIG_ID_CONTRATO` INT(11) NULL DEFAULT 0 COMMENT ''Codigo ID do contrato de administracao (NULL = contrato excluido)''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
UPDATE `${DB_PREFIX}_principal`.`contrato_adm_repasse` r
   SET r.`LIG_ID_CONTRATO` = NULL
 WHERE @orfaos > 0 AND r.`LIG_ID_CONTRATO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = r.`LIG_ID_CONTRATO`);
SET @orfaos_repasse = @orfaos;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_repasse' AND COLUMN_NAME = 'LIG_ID_CONTRATO' AND SEQ_IN_INDEX = 1);
SET @repetidos_repasse = (SELECT COUNT(*) FROM (SELECT `LIG_ID_CONTRATO`, `LIG_ID_PROPRIETARIO` FROM `${DB_PREFIX}_principal`.`contrato_adm_repasse`
    WHERE `LIG_ID_CONTRATO` IS NOT NULL GROUP BY `LIG_ID_CONTRATO`, `LIG_ID_PROPRIETARIO` HAVING COUNT(*) > 1) x);
SET @sql = IF(NOT @tem_indice,
    IF(@repetidos_repasse = 0,
        'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_repasse` ADD UNIQUE INDEX `UK_CONTRATO_ADM_REPASSE_PROPRIETARIO` (`LIG_ID_CONTRATO`, `LIG_ID_PROPRIETARIO`)',
        'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_repasse` ADD INDEX `IDX_CONTRATO_ADM_REPASSE_CONTRATO` (`LIG_ID_CONTRATO`)'),
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. contrato_adm_extras: órfãos e índice pelo contrato -------------------------------------------------------

SET @orfaos = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`contrato_adm_extras` e
    WHERE e.`LIG_ID_CONTRATO` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = e.`LIG_ID_CONTRATO`));
SET @sql = IF(@orfaos > 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_extras` MODIFY `LIG_ID_CONTRATO` INT(11) NULL DEFAULT 0 COMMENT ''Codigo ID do contrato de administracao (NULL = contrato excluido)''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
UPDATE `${DB_PREFIX}_principal`.`contrato_adm_extras` e
   SET e.`LIG_ID_CONTRATO` = NULL
 WHERE @orfaos > 0 AND e.`LIG_ID_CONTRATO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = e.`LIG_ID_CONTRATO`);
SET @orfaos_extras = @orfaos;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_extras' AND COLUMN_NAME = 'LIG_ID_CONTRATO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_extras` ADD INDEX `IDX_CONTRATO_ADM_EXTRAS_CONTRATO` (`LIG_ID_CONTRATO`, `SITUACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. contrato_adm_auditoria: órfãos (número do contrato na mensagem) e índice ---------------------------------

SET @orfaos = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`contrato_adm_auditoria` x
    WHERE x.`LIG_ID_CONTRATO` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = x.`LIG_ID_CONTRATO`));
SET @sql = IF(@orfaos > 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_auditoria` MODIFY `LIG_ID_CONTRATO` INT(11) NULL DEFAULT 0 COMMENT ''Codigo ID do contrato de administracao (NULL = contrato excluido; o numero fica no inicio da mensagem)''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
UPDATE `${DB_PREFIX}_principal`.`contrato_adm_auditoria` x
   SET x.`MENSAGEM` = CONCAT('Contrato ', x.`LIG_ID_CONTRATO`, ': ', x.`MENSAGEM`),
       x.`LIG_ID_CONTRATO` = NULL
 WHERE @orfaos > 0 AND x.`LIG_ID_CONTRATO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = x.`LIG_ID_CONTRATO`);
SET @orfaos_auditoria = @orfaos;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_auditoria' AND COLUMN_NAME = 'LIG_ID_CONTRATO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_auditoria` ADD INDEX `IDX_CONTRATO_ADM_AUDITORIA_CONTRATO` (`LIG_ID_CONTRATO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. anexos_contrato_adm: sai a chave estrangeira (apontava para contrato_adm_ol), ficam o índice e os órfãos NULL

SET @fk = (SELECT k.`CONSTRAINT_NAME` FROM information_schema.KEY_COLUMN_USAGE k
    WHERE k.`TABLE_SCHEMA` = '${DB_PREFIX}_principal' AND k.`TABLE_NAME` = 'anexos_contrato_adm'
      AND k.`COLUMN_NAME` = 'LIG_ID_CONTRATO' AND k.`REFERENCED_TABLE_NAME` IS NOT NULL LIMIT 1);
SET @sql = IF(@fk IS NOT NULL,
    CONCAT('ALTER TABLE `${DB_PREFIX}_principal`.`anexos_contrato_adm` DROP FOREIGN KEY `', @fk, '`'),
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @orfaos = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`anexos_contrato_adm` x
    WHERE x.`LIG_ID_CONTRATO` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = x.`LIG_ID_CONTRATO`));
SET @sql = IF(@orfaos > 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`anexos_contrato_adm` MODIFY `LIG_ID_CONTRATO` INT(11) NULL DEFAULT 0 COMMENT ''Codigo Id do contrato de administracao (NULL = contrato excluido)''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
UPDATE `${DB_PREFIX}_principal`.`anexos_contrato_adm` x
   SET x.`LIG_ID_CONTRATO` = NULL
 WHERE @orfaos > 0 AND x.`LIG_ID_CONTRATO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = x.`LIG_ID_CONTRATO`);
SET @orfaos_anexos = @orfaos;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'anexos_contrato_adm' AND COLUMN_NAME = 'LIG_ID_CONTRATO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`anexos_contrato_adm` ADD INDEX `IDX_ANEXOS_CONTRATO_ADM_CONTRATO` (`LIG_ID_CONTRATO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Conferência: índices criados, chave estrangeira retirada, órfãos anulados e repetições do repasse
SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, IF(NON_UNIQUE = 0, 'única', 'comum') AS tipo,
       GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
   AND TABLE_NAME IN ('contrato_adm', 'contrato_adm_repasse', 'contrato_adm_extras', 'contrato_adm_auditoria', 'anexos_contrato_adm')
 GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE;
SELECT @fk AS chave_estrangeira_retirada_dos_anexos, @orfaos_repasse AS repasses_orfaos, @orfaos_extras AS extras_orfaos,
       @orfaos_auditoria AS auditorias_orfas, @orfaos_anexos AS anexos_orfaos, @repetidos_repasse AS proprietarios_repetidos_no_repasse;

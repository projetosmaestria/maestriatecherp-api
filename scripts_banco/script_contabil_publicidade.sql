-- ==============================================================================
-- Contábil > Planejamento e realização em publicidade no SAX Web: contas por empresa, recuperação de despesa,
-- unicidade e vínculos órfãos (12/12/2026)
-- Tabelas: ${DB_PREFIX}_principal.contabil_publicidade (contas do relatório de cada empresa) e
--          ${DB_PREFIX}_principal.contabil_competencia (SALDO_ACUMULADO_PUBLICIDADE, o saldo anterior do relatório)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Tela migrada do desktop (CONTABIL/u_PlanejamentoRealizacaoPublicidade.pas, feito para o ALAC; API
-- services/contabil/publicidade.js). Revisão do banco de 12/12/2026 (só SELECT): contabil_publicidade existe no demo e
-- na engepad locais, vazia, sem chave única nem índice; o desktop apaga e regrava as contas da empresa ao gerar o Excel
-- (a mesma conta pode entrar duas vezes) e trata a conta 134 como "recuperação de despesa" fixa no código;
-- SALDO_ACUMULADO_PUBLICIDADE existe nas duas bases, nula em todas as competências.
--
--   0. conferência antes (só SELECT)
--   1. cópia de contabil_publicidade em contabil_publicidade_bkp_20261212 (uma vez só)
--   2. coluna RECUPERACAO ('S' = conta de receita que entra como recuperação de despesa; padrão 'N')
--   3. conta repetida na mesma empresa: fica a de menor ID (as demais são removidas)
--   4. vínculos órfãos → NULL: conta que não existe no plano contábil e empresa que não existe (as colunas passam a
--      aceitar nulo só na base que tiver órfão). Nenhum registro é excluído
--   5. chave única UNQ_CONTABIL_PUBLICIDADE_FILIAL_CONTA (FILIAL, ID_CONTA) e índice IDX_CONTABIL_PUBLICIDADE_CONTA
--   6. SALDO_ACUMULADO_PUBLICIDADE em contabil_competencia, quando falta (bases antigas)
--   7. conferência depois (só SELECT)
--
-- Impacto no SAX desktop: nenhum na leitura. O desktop não conhece RECUPERACAO (continua com a conta 134 fixa) e, ao
-- gerar o Excel, apaga e regrava as contas da empresa: a marcação de recuperação feita no SAX Web volta para 'N' e
-- precisa ser refeita na tela. Com a chave única, conta repetida passa a ser recusada (o desktop não repete: grava a
-- lista marcada uma vez). NULL nos vínculos órfãos é lido como 0 (a conta ou a empresa já não existiam).
-- Reexecutável: só copia na primeira vez e só cria coluna e índice que faltarem.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 0. Conferência antes (só SELECT) ---------------------------------------------------------------------------------

SELECT 'contas da publicidade' AS conferencia, COUNT(*) AS quantidade FROM `contabil_publicidade`
UNION ALL
SELECT 'conta repetida na mesma empresa (linhas a mais)', COUNT(*) FROM `contabil_publicidade` c
    WHERE EXISTS (SELECT 1 FROM `contabil_publicidade` p WHERE p.`FILIAL` = c.`FILIAL` AND p.`ID_CONTA` = c.`ID_CONTA` AND p.`ID` < c.`ID`)
UNION ALL
SELECT 'conta que não existe no plano contábil', COUNT(*) FROM `contabil_publicidade` c
    WHERE c.`ID_CONTA` > 0 AND NOT EXISTS (SELECT 1 FROM `plano_contabil` p WHERE p.`CODIGO` = c.`ID_CONTA`)
UNION ALL
SELECT 'empresa que não existe', COUNT(*) FROM `contabil_publicidade` c
    WHERE c.`FILIAL` > 0 AND NOT EXISTS (SELECT 1 FROM `empresas` e WHERE e.`FILIAL` = c.`FILIAL`);

-- 1. Cópia da tabela (só na primeira vez) ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contabil_publicidade_bkp_20261212` LIKE `${DB_PREFIX}_principal`.`contabil_publicidade`;
SET @copiou = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`contabil_publicidade_bkp_20261212`);
SET @sql = IF(@copiou = 0, 'INSERT INTO `${DB_PREFIX}_principal`.`contabil_publicidade_bkp_20261212` (`ID`, `FILIAL`, `ID_CONTA`, `DEB_CRE`) SELECT `ID`, `FILIAL`, `ID_CONTA`, `DEB_CRE` FROM `${DB_PREFIX}_principal`.`contabil_publicidade`', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Recuperação de despesa ------------------------------------------------------------------------------------------

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'contabil_publicidade' AND COLUMN_NAME = 'RECUPERACAO'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_publicidade` ADD COLUMN `RECUPERACAO` char(1) NOT NULL DEFAULT ''N'' COMMENT ''S = conta de receita que entra como recuperacao de despesa (SAX Web)''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Conta repetida na mesma empresa: fica a de menor ID -------------------------------------------------------------

DELETE c FROM `${DB_PREFIX}_principal`.`contabil_publicidade` c
    JOIN `${DB_PREFIX}_principal`.`contabil_publicidade` p ON p.`FILIAL` = c.`FILIAL` AND p.`ID_CONTA` = c.`ID_CONTA` AND p.`ID` < c.`ID`;

-- 4. Vínculos órfãos → NULL (a coluna passa a aceitar nulo só quando há órfão) --------------------------------------

SET @orfas = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`contabil_publicidade` c WHERE c.`ID_CONTA` > 0
    AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`plano_contabil` p WHERE p.`CODIGO` = c.`ID_CONTA`));
SET @sql = IF(@orfas > 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_publicidade` MODIFY `ID_CONTA` int(10) NULL DEFAULT ''0''', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
UPDATE `${DB_PREFIX}_principal`.`contabil_publicidade` c SET c.`ID_CONTA` = NULL WHERE c.`ID_CONTA` > 0
    AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`plano_contabil` p WHERE p.`CODIGO` = c.`ID_CONTA`);

SET @orfas = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`contabil_publicidade` c WHERE c.`FILIAL` > 0
    AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.`FILIAL` = c.`FILIAL`));
SET @sql = IF(@orfas > 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_publicidade` MODIFY `FILIAL` int(10) NULL DEFAULT ''0''', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
UPDATE `${DB_PREFIX}_principal`.`contabil_publicidade` c SET c.`FILIAL` = NULL WHERE c.`FILIAL` > 0
    AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.`FILIAL` = c.`FILIAL`);

-- 5. Chave única e índice --------------------------------------------------------------------------------------------

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'contabil_publicidade' AND INDEX_NAME = 'UNQ_CONTABIL_PUBLICIDADE_FILIAL_CONTA'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_publicidade` ADD UNIQUE KEY `UNQ_CONTABIL_PUBLICIDADE_FILIAL_CONTA` (`FILIAL`, `ID_CONTA`)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'contabil_publicidade' AND INDEX_NAME = 'IDX_CONTABIL_PUBLICIDADE_CONTA'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_publicidade` ADD INDEX `IDX_CONTABIL_PUBLICIDADE_CONTA` (`ID_CONTA`)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 6. Saldo anterior da publicidade nas competências (bases antigas) --------------------------------------------------

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'contabil_competencia' AND COLUMN_NAME = 'SALDO_ACUMULADO_PUBLICIDADE'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_competencia` ADD COLUMN `SALDO_ACUMULADO_PUBLICIDADE` decimal(10,2) NULL DEFAULT NULL');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 7. Conferência depois (só SELECT) --------------------------------------------------------------------------------

SELECT 'contas da publicidade' AS conferencia, COUNT(*) AS quantidade FROM `contabil_publicidade`
UNION ALL
SELECT 'marcadas como recuperação de despesa', COUNT(*) FROM `contabil_publicidade` WHERE `RECUPERACAO` = 'S'
UNION ALL
SELECT 'vínculos nulos (órfãos)', COUNT(*) FROM `contabil_publicidade` WHERE `ID_CONTA` IS NULL OR `FILIAL` IS NULL
UNION ALL
SELECT 'cópia (contabil_publicidade_bkp_20261212)', COUNT(*) FROM `contabil_publicidade_bkp_20261212`;

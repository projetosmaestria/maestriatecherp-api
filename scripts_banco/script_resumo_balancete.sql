-- ==============================================================================
-- Contábil > Resumo do balancete no SAX Web: blocos configuráveis, unicidade, índices e vínculos órfãos (11/12/2026)
-- Tabelas: ${DB_PREFIX}_principal.resumo_contabil (blocos), resumo_contabil_contas (contas de cada bloco) e
--          resumo_contabil_saldos (saldos gravados pelo desktop; o SAX Web não usa)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Tela migrada do desktop (CONTABIL/forms_cadastro/u_cadastroContasResumo.pas e CONTABIL/u_relResumoBalancete.pas,
-- feitos para o ALAC; API services/contabil/resumo_balancete.js). Revisão do banco de 11/12/2026 (só SELECT): as três
-- tabelas existem só no demo e na engepad locais, vazias; o desktop:
--   - fixava o significado dos blocos 1 a 6 no código (diferença I = 1 + 2 − 3, II = I − 4, III = II − 5,
--     IV = III + 6); aqui cada bloco passa a ter a operação no resultado e, se quiser, uma linha de diferença depois;
--   - gravava as contas com "replace into" sem chave única (a mesma conta podia entrar duas vezes no bloco);
--   - não tinha índice nos vínculos nem chave estrangeira (não criar: o desktop grava 0 para "sem vínculo");
--   - gravava os saldos em decimal(10,2) (até 99.999.999,99).
--
--   0. conferência antes (só SELECT)
--   1. cópia das três tabelas em *_bkp_20261211 (uma vez só)
--   2. colunas OPERACAO ('+' soma, '-' subtrai, 'N' não entra no resultado) e DIFERENCA (nome da linha de diferença
--      mostrada depois do bloco; vazio = sem linha) em resumo_contabil; na primeira vez, os blocos 1 a 6 recebem a
--      regra que o desktop fixava (3, 4 e 5 subtraem; diferenças depois dos blocos 3, 4, 5 e 6, com os nomes do desktop)
--   3. conta repetida no mesmo bloco: fica a de menor ID (as demais são removidas)
--   4. vínculos órfãos → NULL: bloco que não existe e conta que não existe no plano contábil, nas contas e nos saldos
--      (as colunas NOT NULL dos saldos passam a aceitar nulo só na base que tiver órfão). Nenhum registro é excluído
--   5. chave única UNQ_RESUMO_CONTAS_BLOCO_CONTA (ID_BLOCO, ID_CONTA) e índice IDX_RESUMO_CONTAS_CONTA (ID_CONTA);
--      índice IDX_RESUMO_SALDOS_COMPETENCIA (EXERCICIO, COMPETENCIA, ID_BLOCO) nos saldos
--   6. saldos em decimal(15,2)
--   7. conferência depois (só SELECT)
--
-- Permissões: 167.02 (Resumo do balancete) e 167.03 (Configurar o resumo) no script_resumo_balancete_permissoes.sql.
-- Impacto no SAX desktop: nenhum. As colunas novas têm valor padrão e o desktop não as lê (continua com a regra fixa
-- dos blocos 1 a 6); o "replace into" das contas passa a substituir a linha repetida em vez de duplicá-la; NULL nos
-- vínculos órfãos é lido como 0 (a conta ou o bloco já não existiam).
-- Reexecutável: só copia na primeira vez, só cria coluna e índice que faltarem e só preenche a regra dos blocos quando
-- a coluna OPERACAO é criada (não desfaz a configuração feita na tela).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 0. Conferência antes (só SELECT) ---------------------------------------------------------------------------------

SELECT 'blocos' AS conferencia, COUNT(*) AS quantidade FROM `resumo_contabil`
UNION ALL
SELECT 'contas nos blocos', COUNT(*) FROM `resumo_contabil_contas`
UNION ALL
SELECT 'conta repetida no mesmo bloco (linhas a mais)', COUNT(*) FROM `resumo_contabil_contas` c
    WHERE EXISTS (SELECT 1 FROM `resumo_contabil_contas` p WHERE p.`ID_BLOCO` = c.`ID_BLOCO` AND p.`ID_CONTA` = c.`ID_CONTA` AND p.`ID` < c.`ID`)
UNION ALL
SELECT 'conta de bloco que não existe', COUNT(*) FROM `resumo_contabil_contas` c
    WHERE c.`ID_BLOCO` > 0 AND NOT EXISTS (SELECT 1 FROM `resumo_contabil` b WHERE b.`ID` = c.`ID_BLOCO`)
UNION ALL
SELECT 'conta que não existe no plano contábil', COUNT(*) FROM `resumo_contabil_contas` c
    WHERE c.`ID_CONTA` > 0 AND NOT EXISTS (SELECT 1 FROM `plano_contabil` p WHERE p.`CODIGO` = c.`ID_CONTA`)
UNION ALL
SELECT 'saldos gravados pelo desktop', COUNT(*) FROM `resumo_contabil_saldos`;

-- 1. Cópia das tabelas (só na primeira vez) -------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`resumo_contabil_bkp_20261211` LIKE `${DB_PREFIX}_principal`.`resumo_contabil`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`resumo_contabil_contas_bkp_20261211` LIKE `${DB_PREFIX}_principal`.`resumo_contabil_contas`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`resumo_contabil_saldos_bkp_20261211` LIKE `${DB_PREFIX}_principal`.`resumo_contabil_saldos`;
SET @copiou = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`resumo_contabil_bkp_20261211`)
    + (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`resumo_contabil_contas_bkp_20261211`)
    + (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`resumo_contabil_saldos_bkp_20261211`);
SET @sql = IF(@copiou = 0, 'INSERT INTO `${DB_PREFIX}_principal`.`resumo_contabil_bkp_20261211` SELECT * FROM `${DB_PREFIX}_principal`.`resumo_contabil`', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@copiou = 0, 'INSERT INTO `${DB_PREFIX}_principal`.`resumo_contabil_contas_bkp_20261211` SELECT * FROM `${DB_PREFIX}_principal`.`resumo_contabil_contas`', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@copiou = 0, 'INSERT INTO `${DB_PREFIX}_principal`.`resumo_contabil_saldos_bkp_20261211` SELECT * FROM `${DB_PREFIX}_principal`.`resumo_contabil_saldos`', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Operação e linha de diferença de cada bloco --------------------------------------------------------------------

SET @tinha_operacao = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'resumo_contabil' AND COLUMN_NAME = 'OPERACAO');
SET @sql = IF(@tinha_operacao, 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`resumo_contabil` ADD COLUMN `OPERACAO` char(1) NOT NULL DEFAULT ''+'' COMMENT ''Bloco no resultado: + soma, - subtrai, N nao entra (SAX Web)''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'resumo_contabil' AND COLUMN_NAME = 'DIFERENCA'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`resumo_contabil` ADD COLUMN `DIFERENCA` varchar(80) NULL DEFAULT NULL COMMENT ''Nome da linha de diferenca mostrada depois do bloco; vazio = sem linha (SAX Web)''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Regra que o desktop fixava nos blocos 1 a 6 (só quando a coluna acabou de ser criada)
SET @sql = IF(@tinha_operacao, 'DO 0',
    'UPDATE `${DB_PREFIX}_principal`.`resumo_contabil` SET `OPERACAO` = ''-'' WHERE `ID` IN (3, 4, 5)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@tinha_operacao, 'DO 0',
    'UPDATE `${DB_PREFIX}_principal`.`resumo_contabil` SET `DIFERENCA` = CASE `ID`
        WHEN 3 THEN ''Diferença I = disponível (+) depósitos judiciais (-) provisões comprometidas''
        WHEN 4 THEN ''Diferença II = diferença I (-) contas a pagar''
        WHEN 5 THEN ''Diferença III = diferença II (-) fundo de reserva''
        WHEN 6 THEN ''Diferença IV = diferença III (+) contas a receber'' END
     WHERE `ID` IN (3, 4, 5, 6)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Conta repetida no mesmo bloco: fica a de menor ID -------------------------------------------------------------

DELETE c FROM `resumo_contabil_contas` c
    JOIN `resumo_contabil_contas` p ON p.`ID_BLOCO` = c.`ID_BLOCO` AND p.`ID_CONTA` = c.`ID_CONTA` AND p.`ID` < c.`ID`;

-- 4. Vínculos órfãos → NULL ----------------------------------------------------------------------------------------

UPDATE `resumo_contabil_contas` SET `ID_BLOCO` = NULL
    WHERE `ID_BLOCO` > 0 AND `ID_BLOCO` NOT IN (SELECT `ID` FROM `resumo_contabil`);
UPDATE `resumo_contabil_contas` SET `ID_CONTA` = NULL
    WHERE `ID_CONTA` > 0 AND `ID_CONTA` NOT IN (SELECT `CODIGO` FROM `plano_contabil`);

SET @orfaos = (SELECT COUNT(*) FROM `resumo_contabil_saldos` s WHERE s.`ID_BLOCO` > 0
    AND NOT EXISTS (SELECT 1 FROM `resumo_contabil` b WHERE b.`ID` = s.`ID_BLOCO`));
SET @sql = IF(@orfaos > 0 AND EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'resumo_contabil_saldos' AND COLUMN_NAME = 'ID_BLOCO' AND IS_NULLABLE = 'NO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`resumo_contabil_saldos` MODIFY `ID_BLOCO` int(10) NULL DEFAULT ''0''', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_principal`.`resumo_contabil_saldos` SET `ID_BLOCO` = NULL WHERE `ID_BLOCO` > 0 AND `ID_BLOCO` NOT IN (SELECT `ID` FROM `${DB_PREFIX}_principal`.`resumo_contabil`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @orfaos = (SELECT COUNT(*) FROM `resumo_contabil_saldos` s WHERE s.`ID_CONTA` > 0
    AND NOT EXISTS (SELECT 1 FROM `plano_contabil` p WHERE p.`CODIGO` = s.`ID_CONTA`));
SET @sql = IF(@orfaos > 0 AND EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'resumo_contabil_saldos' AND COLUMN_NAME = 'ID_CONTA' AND IS_NULLABLE = 'NO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`resumo_contabil_saldos` MODIFY `ID_CONTA` int(10) NULL DEFAULT ''0''', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_principal`.`resumo_contabil_saldos` SET `ID_CONTA` = NULL WHERE `ID_CONTA` > 0 AND `ID_CONTA` NOT IN (SELECT `CODIGO` FROM `${DB_PREFIX}_principal`.`plano_contabil`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. Chave única e índices -----------------------------------------------------------------------------------------

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'resumo_contabil_contas' AND INDEX_NAME = 'UNQ_RESUMO_CONTAS_BLOCO_CONTA'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`resumo_contabil_contas` ADD UNIQUE KEY `UNQ_RESUMO_CONTAS_BLOCO_CONTA` (`ID_BLOCO`, `ID_CONTA`)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'resumo_contabil_contas' AND INDEX_NAME = 'IDX_RESUMO_CONTAS_CONTA'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`resumo_contabil_contas` ADD KEY `IDX_RESUMO_CONTAS_CONTA` (`ID_CONTA`)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
        AND TABLE_NAME = 'resumo_contabil_saldos' AND INDEX_NAME = 'IDX_RESUMO_SALDOS_COMPETENCIA'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_principal`.`resumo_contabil_saldos` ADD KEY `IDX_RESUMO_SALDOS_COMPETENCIA` (`EXERCICIO`, `COMPETENCIA`, `ID_BLOCO`)');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 6. Saldos em decimal(15,2) ---------------------------------------------------------------------------------------

ALTER TABLE `resumo_contabil_saldos`
    MODIFY `SALDO_CONDOMINIO` decimal(15,2) NOT NULL DEFAULT '0.00',
    MODIFY `SALDO_PUBLICIDADE` decimal(15,2) NOT NULL DEFAULT '0.00';

-- 7. Conferência depois (só SELECT) --------------------------------------------------------------------------------

SELECT `ID`, `SEQUENCIA`, `BLOCO`, `OPERACAO`, `DIFERENCA` FROM `resumo_contabil` ORDER BY `SEQUENCIA`, `ID`;
SELECT 'conta repetida no mesmo bloco (linhas a mais)' AS conferencia, COUNT(*) AS quantidade FROM `resumo_contabil_contas` c
    WHERE EXISTS (SELECT 1 FROM `resumo_contabil_contas` p WHERE p.`ID_BLOCO` = c.`ID_BLOCO` AND p.`ID_CONTA` = c.`ID_CONTA` AND p.`ID` < c.`ID`)
UNION ALL
SELECT 'conta de bloco que não existe', COUNT(*) FROM `resumo_contabil_contas` c
    WHERE c.`ID_BLOCO` > 0 AND NOT EXISTS (SELECT 1 FROM `resumo_contabil` b WHERE b.`ID` = c.`ID_BLOCO`)
UNION ALL
SELECT 'conta que não existe no plano contábil', COUNT(*) FROM `resumo_contabil_contas` c
    WHERE c.`ID_CONTA` > 0 AND NOT EXISTS (SELECT 1 FROM `plano_contabil` p WHERE p.`CODIGO` = c.`ID_CONTA`);

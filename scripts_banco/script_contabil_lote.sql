-- ==============================================================================
-- Contábil > Lote de lançamentos: índices de busca e vínculos órfãos
-- Tabelas: ${DB_PREFIX}_principal.contabil_lote (lote), contabil_lote_mvto (lançamentos do lote) e
--          contabil_mvto_baixa (baixas parciais usadas pela integração da imobiliária)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela Lote de lançamentos do SAX Web, 07/12/2026):
--   - contabil_lote só tem a chave (ID_LOTE): a listagem por empresa e competência, o filtro por data do lançamento,
--     a busca pelo título (LIG_ID_CHAVE) e a contagem de lotes da competência liam a tabela inteira;
--   - contabil_lote_mvto só tem a chave e o lote: a busca pelo título (CHAVE_MVTO) e a conferência do uso de uma conta
--     (LIG_ID_DEBITO / LIG_ID_CREDITO) liam os 240 mil lançamentos;
--   - contabil_mvto_baixa sem índice no lote: a exclusão do lote e o recálculo liam a tabela inteira.
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos local: 64.885 lotes, 240.177 lançamentos):
--   - lote → competência (LIG_ID_COMPETENCIA → contabil_competencia): 53.832 zerados (lotes antigos da integração,
--     "sem vínculo" do desktop; a tela usa a empresa, o ano e o mês do lote) e 1 órfão → NULL;
--   - lote → histórico (LIG_ID_HISTORICO): sempre 0 (o desktop não grava); órfãos → NULL se houver;
--   - lançamento → histórico padrão (LIG_ID_HISTORICO → contabil_historico): 68 zerados e 2 órfãos → NULL;
--   - lançamento → lote: sem órfãos (a chave estrangeira FK_LOTE já existe); baixa parcial → lote: sem órfãos;
--   - lançamento → contas (LIG_ID_DEBITO / LIG_ID_CREDITO): nenhum zerado; 2 débitos com conta que não existe no
--     plano financeiro. **Ficam como estão**: a conta é o próprio lançamento contábil (anular perderia a conta já
--     exportada para a contabilidade) e a tela pede a correção da conta ao alterar o lote;
--   - competências repetidas (mesma empresa, ano e mês): nenhuma.
-- A coluna que recebe NULL só é alterada para aceitar nulo quando a base tem órfãos nela (as demais ficam iguais).
-- Sem chave estrangeira nova: o desktop grava 0 para "sem vínculo".
--
-- Pode rodar mais de uma vez: só cria o índice que faltar e só anula o que ainda for órfão.
-- Backup antes de aplicar: contabil_lote e contabil_lote_mvto (só se a conferência inicial mostrar órfãos).
--
-- Impacto no desktop: nenhum na lógica. Com NULL no vínculo órfão, o desktop lê 0 (sem vínculo), como já mostrava
-- para o código que não existia. Os ALTER travam a tabela enquanto criam o índice (alguns segundos na maior base).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 0. Conferência antes (só SELECT) ---------------------------------------------------------------------------------

SELECT 'lote com competência que não existe' AS conferencia, COUNT(*) AS quantidade FROM `contabil_lote` l
    WHERE l.`LIG_ID_COMPETENCIA` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_competencia` c WHERE c.`CODIGO` = l.`LIG_ID_COMPETENCIA`)
UNION ALL
SELECT 'lote com histórico que não existe', COUNT(*) FROM `contabil_lote` l
    WHERE l.`LIG_ID_HISTORICO` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = l.`LIG_ID_HISTORICO`)
UNION ALL
SELECT 'lançamento com histórico que não existe', COUNT(*) FROM `contabil_lote_mvto` m
    WHERE m.`LIG_ID_HISTORICO` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = m.`LIG_ID_HISTORICO`);

-- 1. Índices do lote: empresa e competência, data do lançamento e título da integração ----------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote' AND COLUMN_NAME = 'FILIAL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote` ADD INDEX `IDX_CONTABIL_LOTE_COMPETENCIA` (`FILIAL`, `EXERCICIO`, `COMPETENCIA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote' AND COLUMN_NAME = 'DATA_LANCAMENTO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote` ADD INDEX `IDX_CONTABIL_LOTE_DATA` (`DATA_LANCAMENTO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote' AND COLUMN_NAME = 'LIG_ID_CHAVE' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote` ADD INDEX `IDX_CONTABIL_LOTE_CHAVE` (`LIG_ID_CHAVE`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Índices dos lançamentos: título da integração e contas ------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote_mvto' AND COLUMN_NAME = 'CHAVE_MVTO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_mvto` ADD INDEX `IDX_CONTABIL_MVTO_CHAVE` (`CHAVE_MVTO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote_mvto' AND COLUMN_NAME = 'LIG_ID_DEBITO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_mvto` ADD INDEX `IDX_CONTABIL_MVTO_DEBITO` (`LIG_ID_DEBITO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote_mvto' AND COLUMN_NAME = 'LIG_ID_CREDITO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_mvto` ADD INDEX `IDX_CONTABIL_MVTO_CREDITO` (`LIG_ID_CREDITO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Índice das baixas parciais pelo lote ------------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_mvto_baixa' AND COLUMN_NAME = 'LIG_ID_LOTE' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_mvto_baixa` ADD INDEX `IDX_CONTABIL_MVTO_BAIXA_LOTE` (`LIG_ID_LOTE`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. Lote com competência que não existe → NULL (a coluna passa a aceitar nulo só se houver órfão) ----------------

SET @orfaos = (SELECT COUNT(*) FROM `contabil_lote` l WHERE l.`LIG_ID_COMPETENCIA` > 0
    AND NOT EXISTS (SELECT 1 FROM `contabil_competencia` c WHERE c.`CODIGO` = l.`LIG_ID_COMPETENCIA`));
SET @nao_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote' AND COLUMN_NAME = 'LIG_ID_COMPETENCIA' AND IS_NULLABLE = 'NO');
SET @sql = IF(@orfaos > 0 AND @nao_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote` MODIFY `LIG_ID_COMPETENCIA` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da competencia''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_principal`.`contabil_lote` SET `LIG_ID_COMPETENCIA` = NULL WHERE `LIG_ID_COMPETENCIA` > 0 AND `LIG_ID_COMPETENCIA` NOT IN (SELECT `CODIGO` FROM `${DB_PREFIX}_principal`.`contabil_competencia`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. Lote com histórico que não existe → NULL ----------------------------------------------------------------------

SET @orfaos = (SELECT COUNT(*) FROM `contabil_lote` l WHERE l.`LIG_ID_HISTORICO` > 0
    AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = l.`LIG_ID_HISTORICO`));
SET @nao_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote' AND COLUMN_NAME = 'LIG_ID_HISTORICO' AND IS_NULLABLE = 'NO');
SET @sql = IF(@orfaos > 0 AND @nao_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote` MODIFY `LIG_ID_HISTORICO` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID do historico''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_principal`.`contabil_lote` SET `LIG_ID_HISTORICO` = NULL WHERE `LIG_ID_HISTORICO` > 0 AND `LIG_ID_HISTORICO` NOT IN (SELECT `ID_HISTORICO` FROM `${DB_PREFIX}_principal`.`contabil_historico`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 6. Lançamento com histórico padrão que não existe → NULL --------------------------------------------------------

SET @orfaos = (SELECT COUNT(*) FROM `contabil_lote_mvto` m WHERE m.`LIG_ID_HISTORICO` > 0
    AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = m.`LIG_ID_HISTORICO`));
SET @nao_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote_mvto' AND COLUMN_NAME = 'LIG_ID_HISTORICO' AND IS_NULLABLE = 'NO');
SET @sql = IF(@orfaos > 0 AND @nao_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_mvto` MODIFY `LIG_ID_HISTORICO` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID do historico''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_principal`.`contabil_lote_mvto` SET `LIG_ID_HISTORICO` = NULL WHERE `LIG_ID_HISTORICO` > 0 AND `LIG_ID_HISTORICO` NOT IN (SELECT `ID_HISTORICO` FROM `${DB_PREFIX}_principal`.`contabil_historico`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 7. Conferência depois (só SELECT) ------------------------------------------------------------------------------

SELECT 'vínculos órfãos restantes (devem ser 0)' AS conferencia,
    (SELECT COUNT(*) FROM `contabil_lote` l WHERE l.`LIG_ID_COMPETENCIA` > 0
        AND NOT EXISTS (SELECT 1 FROM `contabil_competencia` c WHERE c.`CODIGO` = l.`LIG_ID_COMPETENCIA`))
    + (SELECT COUNT(*) FROM `contabil_lote` l WHERE l.`LIG_ID_HISTORICO` > 0
        AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = l.`LIG_ID_HISTORICO`))
    + (SELECT COUNT(*) FROM `contabil_lote_mvto` m WHERE m.`LIG_ID_HISTORICO` > 0
        AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = m.`LIG_ID_HISTORICO`)) AS quantidade
UNION ALL
SELECT 'índices criados (devem ser 7)', COUNT(DISTINCT `INDEX_NAME`) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME IN ('contabil_lote', 'contabil_lote_mvto', 'contabil_mvto_baixa')
    AND `INDEX_NAME` IN ('IDX_CONTABIL_LOTE_COMPETENCIA', 'IDX_CONTABIL_LOTE_DATA', 'IDX_CONTABIL_LOTE_CHAVE', 'IDX_CONTABIL_MVTO_CHAVE',
        'IDX_CONTABIL_MVTO_DEBITO', 'IDX_CONTABIL_MVTO_CREDITO', 'IDX_CONTABIL_MVTO_BAIXA_LOTE');

-- ==============================================================================
-- Contábil > Histórico contábil no SAX Web: descrição sem espaços nas pontas, índice e vínculos órfãos (10/12/2026)
-- Tabelas: ${DB_PREFIX}_principal.contabil_historico (cadastro) e as que guardam o código do histórico:
--          contabil_lote_mvto, contabil_lote, contabil_parametros, contabil_param_imobiliaria_historico
--          e ${DB_PREFIX}_financeiro.ct_mvto (histórico padrão do recebimento e do pagamento da conta movimento)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Tela migrada do desktop (CONTABIL/forms_consulta/u_consultaHistoricoContabil.pas e
-- forms_cadastro/u_cadastroHistoricoContabil.pas; API services/contabil/historico.js). Revisão do banco de 10/12/2026
-- nas 24 bases locais com a tabela (só SELECT):
--   - históricos: 22 na ingaempreendimentos, 36 na novo, 1 na eletran2015, 6 no demo; as demais vazias;
--   - 1 descrição com espaço nas pontas (ingaempreendimentos); nenhuma descrição repetida, mesmo sem diferenciar
--     maiúsculas (a tela passa a recusar repetidas);
--   - código relacional repetido em históricos diferentes na ingaempreendimentos (337 em 3, 345 em 2): fica como está
--     (a tela só avisa: na exportação contábil esses históricos saem com o mesmo código);
--   - vínculos com histórico que não existe: 2 lançamentos na ingaempreendimentos e 1 na novo (também tratados pelo
--     script_contabil_lote.sql), 4 contas movimento na tabacaria (histórico do recebimento = 1, sem históricos
--     cadastrados); nenhum em lotes, parâmetros da integração contábil e históricos por serviço da imobiliária;
--   - nenhuma chave estrangeira para contabil_historico (o desktop grava 0 para "sem vínculo"; não criar);
--   - contabil_lote_mvto.LIG_ID_HISTORICO sem índice: a conferência do uso do histórico (exclusão, contagem de
--     lançamentos na tela) lia todos os lançamentos (240 mil na ingaempreendimentos).
--
--   0. conferência antes (só SELECT)
--   1. cópia de contabil_historico em contabil_historico_bkp_20261210 (uma vez só)
--   2. descrição sem espaços nas pontas
--   3. índice IDX_CONTABIL_MVTO_HISTORICO (LIG_ID_HISTORICO) em contabil_lote_mvto
--   4. histórico que não existe → NULL em lançamentos, lotes, contas movimento (recebimento e pagamento), parâmetros
--      da integração contábil e históricos por serviço da imobiliária; a coluna NOT NULL passa a aceitar nulo só
--      na base que tiver órfão nela. Nenhum registro é excluído
--   5. conferência depois (só SELECT)
--
-- Permissões: nenhuma mudança (a 172.01 - Acessar libera consultar, cadastrar, alterar e excluir, como no desktop).
-- Impacto no SAX desktop: nenhum na lógica. Com NULL no vínculo órfão, o desktop lê 0 (sem histórico), como já
-- mostrava para o código que não existia; a descrição sem espaços nas pontas é a mesma que o desktop passou a gravar
-- (commit f27c902b3 do newsax). O ALTER do índice trava contabil_lote_mvto por alguns segundos na maior base.
-- Reexecutável: só copia na primeira vez, só cria o índice que faltar e só anula o que ainda for órfão.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 0. Conferência antes (só SELECT) ---------------------------------------------------------------------------------

SELECT 'históricos cadastrados' AS conferencia, COUNT(*) AS quantidade FROM `contabil_historico`
UNION ALL
SELECT 'descrição com espaço nas pontas', COUNT(*) FROM `contabil_historico` WHERE CHAR_LENGTH(`DESCRICAO`) <> CHAR_LENGTH(TRIM(`DESCRICAO`))
UNION ALL
SELECT 'lançamento com histórico que não existe', COUNT(*) FROM `contabil_lote_mvto` m
    WHERE m.`LIG_ID_HISTORICO` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = m.`LIG_ID_HISTORICO`)
UNION ALL
SELECT 'lote com histórico que não existe', COUNT(*) FROM `contabil_lote` l
    WHERE l.`LIG_ID_HISTORICO` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = l.`LIG_ID_HISTORICO`)
UNION ALL
SELECT 'conta movimento com histórico (recebimento ou pagamento) que não existe', COUNT(*) FROM `${DB_PREFIX}_financeiro`.`ct_mvto` c
    WHERE (c.`LIG_ID_HISTORICO` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = c.`LIG_ID_HISTORICO`))
       OR (c.`LIG_ID_HISTORICO_PAGAR` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = c.`LIG_ID_HISTORICO_PAGAR`))
UNION ALL
SELECT 'histórico por serviço da imobiliária com histórico que não existe', COUNT(*) FROM `contabil_param_imobiliaria_historico` i
    WHERE i.`LIG_ID_HISTORICO` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = i.`LIG_ID_HISTORICO`);

-- 1. Cópia do cadastro (só na primeira vez) -------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contabil_historico_bkp_20261210` LIKE `${DB_PREFIX}_principal`.`contabil_historico`;
SET @copiou = (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`contabil_historico_bkp_20261210`);
SET @sql = IF(@copiou = 0,
    'INSERT INTO `${DB_PREFIX}_principal`.`contabil_historico_bkp_20261210` SELECT * FROM `${DB_PREFIX}_principal`.`contabil_historico`',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Descrição sem espaços nas pontas -------------------------------------------------------------------------------

UPDATE `${DB_PREFIX}_principal`.`contabil_historico` SET `DESCRICAO` = TRIM(`DESCRICAO`) WHERE CHAR_LENGTH(`DESCRICAO`) <> CHAR_LENGTH(TRIM(`DESCRICAO`));

-- 3. Índice dos lançamentos pelo histórico ------------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_lote_mvto' AND COLUMN_NAME = 'LIG_ID_HISTORICO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_mvto` ADD INDEX `IDX_CONTABIL_MVTO_HISTORICO` (`LIG_ID_HISTORICO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4a. Lançamento com histórico que não existe → NULL -------------------------------------------------------------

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

-- 4b. Lote com histórico que não existe → NULL ---------------------------------------------------------------------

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

-- 4c. Conta movimento com histórico do recebimento que não existe → NULL -----------------------------------------

USE `${DB_PREFIX}_financeiro`;
SET @orfaos = (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`ct_mvto` c WHERE c.`LIG_ID_HISTORICO` > 0
    AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = c.`LIG_ID_HISTORICO`));
SET @nao_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
    AND TABLE_NAME = 'ct_mvto' AND COLUMN_NAME = 'LIG_ID_HISTORICO' AND IS_NULLABLE = 'NO');
SET @sql = IF(@orfaos > 0 AND @nao_nulo,
    'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_mvto` MODIFY `LIG_ID_HISTORICO` int(10) NULL DEFAULT ''0'' COMMENT ''Codigo ID do historico padrao no recebimento''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_financeiro`.`ct_mvto` SET `LIG_ID_HISTORICO` = NULL WHERE `LIG_ID_HISTORICO` > 0 AND `LIG_ID_HISTORICO` NOT IN (SELECT `ID_HISTORICO` FROM `${DB_PREFIX}_principal`.`contabil_historico`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4d. Conta movimento com histórico do pagamento que não existe → NULL -------------------------------------------

SET @orfaos = (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`ct_mvto` c WHERE c.`LIG_ID_HISTORICO_PAGAR` > 0
    AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = c.`LIG_ID_HISTORICO_PAGAR`));
SET @nao_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
    AND TABLE_NAME = 'ct_mvto' AND COLUMN_NAME = 'LIG_ID_HISTORICO_PAGAR' AND IS_NULLABLE = 'NO');
SET @sql = IF(@orfaos > 0 AND @nao_nulo,
    'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_mvto` MODIFY `LIG_ID_HISTORICO_PAGAR` int(10) NULL DEFAULT ''0'' COMMENT ''Codigo ID do historico padrao no pagamento''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_financeiro`.`ct_mvto` SET `LIG_ID_HISTORICO_PAGAR` = NULL WHERE `LIG_ID_HISTORICO_PAGAR` > 0 AND `LIG_ID_HISTORICO_PAGAR` NOT IN (SELECT `ID_HISTORICO` FROM `${DB_PREFIX}_principal`.`contabil_historico`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4e. Parâmetros da integração contábil com histórico que não existe → NULL (colunas já aceitam nulo) ------------

USE `${DB_PREFIX}_principal`;
UPDATE `${DB_PREFIX}_principal`.`contabil_parametros` p SET
    p.`ID_HISTO_RESULTADO_EXERCICIO` = IF(p.`ID_HISTO_RESULTADO_EXERCICIO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_RESULTADO_EXERCICIO`), NULL, p.`ID_HISTO_RESULTADO_EXERCICIO`),
    p.`ID_HISTO_LUCRO_PREJUIZO_EXERCICIO` = IF(p.`ID_HISTO_LUCRO_PREJUIZO_EXERCICIO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_LUCRO_PREJUIZO_EXERCICIO`), NULL, p.`ID_HISTO_LUCRO_PREJUIZO_EXERCICIO`),
    p.`ID_HISTO_JUROS_PAGOS` = IF(p.`ID_HISTO_JUROS_PAGOS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_JUROS_PAGOS`), NULL, p.`ID_HISTO_JUROS_PAGOS`),
    p.`ID_HISTO_MULTAS_PAGOS` = IF(p.`ID_HISTO_MULTAS_PAGOS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_MULTAS_PAGOS`), NULL, p.`ID_HISTO_MULTAS_PAGOS`),
    p.`ID_HISTO_DESCONTOS_RECEBIDOS` = IF(p.`ID_HISTO_DESCONTOS_RECEBIDOS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_DESCONTOS_RECEBIDOS`), NULL, p.`ID_HISTO_DESCONTOS_RECEBIDOS`),
    p.`ID_HISTO_JUROS_RECEBIDOS` = IF(p.`ID_HISTO_JUROS_RECEBIDOS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_JUROS_RECEBIDOS`), NULL, p.`ID_HISTO_JUROS_RECEBIDOS`),
    p.`ID_HISTO_MULTAS_RECEBIDOS` = IF(p.`ID_HISTO_MULTAS_RECEBIDOS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_MULTAS_RECEBIDOS`), NULL, p.`ID_HISTO_MULTAS_RECEBIDOS`),
    p.`ID_HISTO_ACRESCIMOS_RECEBIDOS` = IF(p.`ID_HISTO_ACRESCIMOS_RECEBIDOS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_ACRESCIMOS_RECEBIDOS`), NULL, p.`ID_HISTO_ACRESCIMOS_RECEBIDOS`),
    p.`ID_HISTO_DESCONTOS_CONCEDIDOS` = IF(p.`ID_HISTO_DESCONTOS_CONCEDIDOS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_DESCONTOS_CONCEDIDOS`), NULL, p.`ID_HISTO_DESCONTOS_CONCEDIDOS`),
    p.`ID_HISTO_NFSE_IRRF` = IF(p.`ID_HISTO_NFSE_IRRF` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_NFSE_IRRF`), NULL, p.`ID_HISTO_NFSE_IRRF`),
    p.`ID_HISTO_NFSE_PIS` = IF(p.`ID_HISTO_NFSE_PIS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_NFSE_PIS`), NULL, p.`ID_HISTO_NFSE_PIS`),
    p.`ID_HISTO_NFSE_COFINS` = IF(p.`ID_HISTO_NFSE_COFINS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_NFSE_COFINS`), NULL, p.`ID_HISTO_NFSE_COFINS`),
    p.`ID_HISTO_NFSE_CSLL` = IF(p.`ID_HISTO_NFSE_CSLL` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` h WHERE h.`ID_HISTORICO` = p.`ID_HISTO_NFSE_CSLL`), NULL, p.`ID_HISTO_NFSE_CSLL`);

-- 4f. Histórico por serviço da imobiliária com histórico que não existe → NULL ----------------------------------

SET @orfaos = (SELECT COUNT(*) FROM `contabil_param_imobiliaria_historico` i WHERE i.`LIG_ID_HISTORICO` > 0
    AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = i.`LIG_ID_HISTORICO`));
SET @nao_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_param_imobiliaria_historico' AND COLUMN_NAME = 'LIG_ID_HISTORICO' AND IS_NULLABLE = 'NO');
SET @sql = IF(@orfaos > 0 AND @nao_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_historico` MODIFY `LIG_ID_HISTORICO` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID do historico contabil''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_historico` SET `LIG_ID_HISTORICO` = NULL WHERE `LIG_ID_HISTORICO` > 0 AND `LIG_ID_HISTORICO` NOT IN (SELECT `ID_HISTORICO` FROM `${DB_PREFIX}_principal`.`contabil_historico`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. Conferência depois (só SELECT) ------------------------------------------------------------------------------

SELECT 'vínculos órfãos restantes (devem ser 0)' AS conferencia,
    (SELECT COUNT(*) FROM `contabil_lote_mvto` m WHERE m.`LIG_ID_HISTORICO` > 0
        AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = m.`LIG_ID_HISTORICO`))
    + (SELECT COUNT(*) FROM `contabil_lote` l WHERE l.`LIG_ID_HISTORICO` > 0
        AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = l.`LIG_ID_HISTORICO`))
    + (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`ct_mvto` c
        WHERE (c.`LIG_ID_HISTORICO` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = c.`LIG_ID_HISTORICO`))
           OR (c.`LIG_ID_HISTORICO_PAGAR` > 0 AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = c.`LIG_ID_HISTORICO_PAGAR`)))
    + (SELECT COUNT(*) FROM `contabil_param_imobiliaria_historico` i WHERE i.`LIG_ID_HISTORICO` > 0
        AND NOT EXISTS (SELECT 1 FROM `contabil_historico` h WHERE h.`ID_HISTORICO` = i.`LIG_ID_HISTORICO`)) AS quantidade
UNION ALL
SELECT 'descrição com espaço nas pontas (deve ser 0)', COUNT(*) FROM `contabil_historico` WHERE CHAR_LENGTH(`DESCRICAO`) <> CHAR_LENGTH(TRIM(`DESCRICAO`))
UNION ALL
SELECT 'índice IDX_CONTABIL_MVTO_HISTORICO (deve ser 1)', COUNT(DISTINCT `INDEX_NAME`) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_mvto' AND COLUMN_NAME = 'LIG_ID_HISTORICO';

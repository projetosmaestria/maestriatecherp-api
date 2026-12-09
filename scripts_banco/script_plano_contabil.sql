-- ==============================================================================
-- Contábil e Escrita > Plano contábil: cópias que faltam do plano idêntico, vínculos órfãos e índice repetido
-- Tabelas: ${DB_PREFIX}_principal.plano_contabil e plano_financeiro (ID_CODIGO_CONTABIL)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela Plano contábil do SAX Web, 07/12/2026; 22 bases com plano contábil, só SELECT):
--   - todas as bases estão com o parâmetro PLANO_IDENTICO = 'S' (plano contábil = cópia do plano financeiro, com o
--     mesmo CODIGO), mas a cópia está incompleta em algumas: contas do plano financeiro apontam (ID_CODIGO_CONTABIL)
--     para conta contábil que não existe — macadi 170, engepad 11, aguia 3, tele 3, revtex 1, rsconnect 1,
--     ssindustria 1. Com o plano idêntico, a cópia que falta é recriada a partir do plano financeiro (como o desktop
--     faz ao gravar a conta), sem apagar nem alterar nenhuma conta contábil existente;
--   - titular gravado (ID_CONTA_TITULAR) de conta que não existe — revtex 163, rstelecom 15, ssindustria 14,
--     macadi 11, aguia 7, rsconnect 6, ingaempreendimentos 4, aluplom 1 → NULL (a coluna passa a aceitar nulo só
--     se houver órfão). O titular certo vem do código: a tela "Atualizar titular das contas" (SAX Web e desktop)
--     recalcula todos;
--   - vínculo do plano financeiro (ID_CODIGO_CONTABIL) que continuar órfão depois da cópia → NULL;
--   - plano_contabil tem dois índices únicos iguais em CODIGO (FK_CODIGO e FK_REDUZIDO): sai o FK_REDUZIDO;
--   - sem códigos contábeis repetidos e sem CODIGO nulo em nenhuma base. Chave primária ID_PLANO; únicos em
--     COD_CONTABIL e CODIGO; índice em NOME. Sem chave estrangeira nova: o desktop grava 0 para "sem titular".
--
-- Pode rodar mais de uma vez: só copia o que falta, só anula o que ainda for órfão e só tira o índice se existir.
-- Backup antes de aplicar: plano_contabil e plano_financeiro (só se a conferência inicial mostrar algo a fazer).
--
-- Impacto no desktop: nenhum na lógica. As contas recriadas são as mesmas que o desktop criaria ao gravar a conta do
-- plano financeiro. Com NULL no titular ou no vínculo órfão, o desktop lê 0 (sem vínculo), como já mostrava para o
-- código que não existia.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 0. Conferência antes (só SELECT) ---------------------------------------------------------------------------------

SELECT 'plano idêntico ao financeiro (S/N)' AS conferencia, (SELECT MAX(`PLANO_IDENTICO`) FROM `parametros`) AS quantidade
UNION ALL
SELECT 'conta do plano financeiro sem a cópia no plano contábil (plano idêntico)', COUNT(*) FROM `plano_financeiro` f
    WHERE TRIM(f.`COD_CONTABIL`) <> '' AND NOT EXISTS (SELECT 1 FROM `plano_contabil` c WHERE c.`CODIGO` = f.`CODIGO`)
UNION ALL
SELECT 'conta contábil com titular que não existe', COUNT(*) FROM `plano_contabil` p
    WHERE p.`ID_CONTA_TITULAR` > 0 AND NOT EXISTS (SELECT 1 FROM `plano_contabil` t WHERE t.`CODIGO` = p.`ID_CONTA_TITULAR`)
UNION ALL
SELECT 'plano financeiro ligado a conta contábil que não existe', COUNT(*) FROM `plano_financeiro` f
    WHERE f.`ID_CODIGO_CONTABIL` > 0 AND NOT EXISTS (SELECT 1 FROM `plano_contabil` c WHERE c.`CODIGO` = f.`ID_CODIGO_CONTABIL`)
UNION ALL
SELECT 'índice repetido FK_REDUZIDO em plano_contabil (1 = existe)', COUNT(DISTINCT `INDEX_NAME`) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'plano_contabil' AND `INDEX_NAME` = 'FK_REDUZIDO';

-- 1. Plano idêntico: recria a cópia que falta (mesmo mapeamento do desktop: AtualizarNoPlanoContabilIdentico) -------
--    Só com PLANO_IDENTICO = 'S'; conta contábil que já tem o mesmo código contábil com outro reduzido fica como está
--    (INSERT IGNORE) e aparece na conferência final.

SET @identico = (SELECT COALESCE(MAX(`PLANO_IDENTICO`), 'S') FROM `parametros`) <> 'N';
SET @sql = IF(@identico,
    'INSERT IGNORE INTO `${DB_PREFIX}_principal`.`plano_contabil` (`CODIGO`, `NOME`, `ANA_SIN`, `NIVEL`, `COD_CONTABIL`, `TIPO_CONTA`, `ATIVA`, `COD_RELACIONAL`, `ID_CONTA_TITULAR`, `DEB_CRE`, `DATA_CADASTRO`)
     SELECT f.`CODIGO`, LEFT(TRIM(f.`NOME`), 200), IF(f.`TIPO` = ''T'', ''S'', ''A''), f.`SUPERIOR`, TRIM(f.`COD_CONTABIL`),
        IF(f.`TIPO_CONTA` IN (''A'', ''P'', ''R'', ''L'', ''C''), f.`TIPO_CONTA`, ''A''), IF(f.`ATIVO` = ''N'', ''N'', ''S''),
        LEFT(COALESCE(NULLIF(TRIM(f.`COD_RELACIONAL`), ''''), ''0''), 20), f.`ID_CONTA_TITULAR`, IF(f.`RECEITA_DESPESA` = ''R'', ''C'', ''D''), CURRENT_DATE
     FROM `${DB_PREFIX}_principal`.`plano_financeiro` f
     WHERE TRIM(f.`COD_CONTABIL`) <> ''''
        AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`plano_contabil` c WHERE c.`CODIGO` = f.`CODIGO`)
     ORDER BY f.`COD_CONTABIL`',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Titular que não existe → NULL (a coluna passa a aceitar nulo só se houver órfão) --------------------------------

SET @orfaos = (SELECT COUNT(*) FROM `plano_contabil` p WHERE p.`ID_CONTA_TITULAR` > 0
    AND NOT EXISTS (SELECT 1 FROM `plano_contabil` t WHERE t.`CODIGO` = p.`ID_CONTA_TITULAR`));
SET @nao_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'plano_contabil' AND COLUMN_NAME = 'ID_CONTA_TITULAR' AND IS_NULLABLE = 'NO');
SET @sql = IF(@orfaos > 0 AND @nao_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`plano_contabil` MODIFY `ID_CONTA_TITULAR` int(10) NULL DEFAULT ''0'' COMMENT ''Codigo reduzido da conta titular''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
-- Tabela derivada: o MySQL não deixa ler a própria tabela no UPDATE
SET @sql = IF(@orfaos > 0,
    'UPDATE `${DB_PREFIX}_principal`.`plano_contabil` SET `ID_CONTA_TITULAR` = NULL WHERE `ID_CONTA_TITULAR` > 0 AND `ID_CONTA_TITULAR` NOT IN (SELECT x.`CODIGO` FROM (SELECT `CODIGO` FROM `${DB_PREFIX}_principal`.`plano_contabil` WHERE `CODIGO` IS NOT NULL) x)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Plano financeiro ligado a conta contábil que não existe (depois da cópia) ----------------------------------------
--    a) com a conta contábil de mesmo código contábil (outro reduzido: macadi tem 55), liga a ela, como a geração do
--       plano idêntico do desktop liga pelo código contábil;
--    b) o que continuar órfão → NULL.

UPDATE `plano_financeiro` f
    JOIN `plano_contabil` c ON TRIM(c.`COD_CONTABIL`) = TRIM(f.`COD_CONTABIL`) AND TRIM(f.`COD_CONTABIL`) <> ''
    SET f.`ID_CODIGO_CONTABIL` = c.`CODIGO`
    WHERE f.`ID_CODIGO_CONTABIL` > 0 AND NOT EXISTS (SELECT 1 FROM (SELECT `CODIGO` FROM `plano_contabil`) x WHERE x.`CODIGO` = f.`ID_CODIGO_CONTABIL`);

UPDATE `plano_financeiro` f SET f.`ID_CODIGO_CONTABIL` = NULL
    WHERE f.`ID_CODIGO_CONTABIL` > 0 AND NOT EXISTS (SELECT 1 FROM `plano_contabil` c WHERE c.`CODIGO` = f.`ID_CODIGO_CONTABIL`);

-- 4. Índice único repetido em CODIGO: sai o FK_REDUZIDO (o FK_CODIGO fica) -------------------------------------------

SET @repetido = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'plano_contabil' AND `INDEX_NAME` = 'FK_REDUZIDO')
    AND EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'plano_contabil' AND `INDEX_NAME` = 'FK_CODIGO' AND COLUMN_NAME = 'CODIGO');
SET @sql = IF(@repetido, 'ALTER TABLE `${DB_PREFIX}_principal`.`plano_contabil` DROP INDEX `FK_REDUZIDO`', 'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. Conferência depois (só SELECT) ------------------------------------------------------------------------------

SELECT 'conta do plano financeiro sem a cópia (plano idêntico; conflito de código se > 0)' AS conferencia,
    IF((SELECT COALESCE(MAX(`PLANO_IDENTICO`), 'S') FROM `parametros`) = 'N', 0, (SELECT COUNT(*) FROM `plano_financeiro` f
        WHERE TRIM(f.`COD_CONTABIL`) <> '' AND NOT EXISTS (SELECT 1 FROM `plano_contabil` c WHERE c.`CODIGO` = f.`CODIGO`))) AS quantidade
UNION ALL
SELECT 'vínculos órfãos restantes (devem ser 0)',
    (SELECT COUNT(*) FROM `plano_contabil` p WHERE p.`ID_CONTA_TITULAR` > 0
        AND NOT EXISTS (SELECT 1 FROM `plano_contabil` t WHERE t.`CODIGO` = p.`ID_CONTA_TITULAR`))
    + (SELECT COUNT(*) FROM `plano_financeiro` f WHERE f.`ID_CODIGO_CONTABIL` > 0
        AND NOT EXISTS (SELECT 1 FROM `plano_contabil` c WHERE c.`CODIGO` = f.`ID_CODIGO_CONTABIL`))
UNION ALL
SELECT 'índice repetido FK_REDUZIDO (deve ser 0)', COUNT(DISTINCT `INDEX_NAME`) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'plano_contabil' AND `INDEX_NAME` = 'FK_REDUZIDO';

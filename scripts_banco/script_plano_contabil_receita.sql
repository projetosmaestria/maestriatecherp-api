-- ==============================================================================
-- Contábil e Escrita > Plano contábil Receita Federal: conta da Receita do plano financeiro em conta sintética,
-- data final zerada do catálogo e índice do vínculo
-- Tabelas: ${DB_PREFIX}_principal.plano_contabil_receita e plano_financeiro (RECEITA_ID)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela Plano contábil Receita Federal do SAX Web, 08/12/2026; 23 bases, só SELECT):
--   - plano_contabil_receita é o plano de contas referencial da Receita (713 contas: 113 sintéticas e 600
--     analíticas), o mesmo em todas as bases (mesmo conteúdo, cadastrado em 29/09/2021). Chave primária ID e única
--     em CODIGO; sem códigos repetidos. A data final de validade (DT_FIM) está gravada com a data zero do Delphi
--     (30/11/1899) nas 713 contas de todas as bases: passa a NULL (sem data final);
--   - plano_financeiro.RECEITA_ID guarda a conta da Receita escolhida no cadastro do plano financeiro (0 ou NULL = sem
--     conta). Sem vínculo órfão em nenhuma base. Vínculos com conta sintética (grupo), que o SPED não aceita: os 6
--     que existem apontam para "1 - ATIVO", a primeira linha da consulta, gravada pelo defeito do desktop que
--     devolvia a linha em foco quando a janela de pesquisa era fechada sem escolher (corrigido no commit 2b321739c
--     do newsax) — ingaempreendimentos 1, neosistem 1, rstelecom 1, vestsul 2, wclunca 1 → NULL. Os vínculos com
--     conta analítica (aluplom 8, engepad 1) ficam;
--   - plano_financeiro não tem índice em RECEITA_ID (a tela da Receita conta e lista as contas ligadas): índice
--     IDX_PLANO_FINANCEIRO_RECEITA, só se a coluna ainda não abrir um índice. Sem chave estrangeira: o desktop grava 0
--     para "sem conta".
--
-- Pode rodar mais de uma vez: só anula o que ainda apontar para conta sintética ou inexistente e só cria o índice se
-- faltar. Nada é excluído.
-- Backup antes de aplicar: plano_financeiro (só se a conferência inicial mostrar vínculo a limpar).
--
-- Impacto no desktop: nenhum na lógica. O cadastro do plano financeiro lê NULL como 0 (sem conta) e, desde o commit
-- 2b321739c, só aceita conta analítica; a consulta mostra a data final em branco em vez de 30/11/1899.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 0. Conferência antes (só SELECT) ---------------------------------------------------------------------------------

SELECT 'contas do plano da Receita' AS conferencia, COUNT(*) AS quantidade FROM `plano_contabil_receita`
UNION ALL
SELECT 'contas do plano da Receita com a data final zerada (antes de 1900)', COUNT(*) FROM `plano_contabil_receita` WHERE `DT_FIM` < '1900-01-01'
UNION ALL
SELECT 'plano financeiro ligado a conta da Receita analítica', COUNT(*) FROM `plano_financeiro` f
    JOIN `plano_contabil_receita` r ON r.`ID` = f.`RECEITA_ID` WHERE r.`TIPO` = 'A'
UNION ALL
SELECT 'plano financeiro ligado a conta da Receita sintética (vai para NULL)', COUNT(*) FROM `plano_financeiro` f
    JOIN `plano_contabil_receita` r ON r.`ID` = f.`RECEITA_ID` WHERE r.`TIPO` <> 'A'
UNION ALL
SELECT 'plano financeiro ligado a conta da Receita que não existe (vai para NULL)', COUNT(*) FROM `plano_financeiro` f
    WHERE f.`RECEITA_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `plano_contabil_receita` r WHERE r.`ID` = f.`RECEITA_ID`);

-- 1. Conta da Receita sintética ou inexistente no plano financeiro → NULL ------------------------------------------

UPDATE `plano_financeiro` f
    LEFT JOIN `plano_contabil_receita` r ON r.`ID` = f.`RECEITA_ID`
SET f.`RECEITA_ID` = NULL
WHERE f.`RECEITA_ID` > 0 AND (r.`ID` IS NULL OR r.`TIPO` <> 'A');

-- 2. Data final zerada do Delphi (30/11/1899) → sem data final ----------------------------------------------------

UPDATE `plano_contabil_receita` SET `DT_FIM` = NULL WHERE `DT_FIM` < '1900-01-01';

-- 3. Índice do vínculo do plano financeiro com a conta da Receita -------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'plano_financeiro'
                   AND COLUMN_NAME = 'RECEITA_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`plano_financeiro` ADD INDEX `IDX_PLANO_FINANCEIRO_RECEITA` (`RECEITA_ID`)',
  'SELECT ''plano_financeiro: índice em RECEITA_ID já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. Conferência depois (só SELECT) --------------------------------------------------------------------------------

SELECT 'contas do plano da Receita com a data final zerada (esperado 0)' AS conferencia, COUNT(*) AS quantidade
    FROM `plano_contabil_receita` WHERE `DT_FIM` < '1900-01-01'
UNION ALL
SELECT 'plano financeiro ligado a conta da Receita sintética ou inexistente (esperado 0)', COUNT(*) FROM `plano_financeiro` f
    LEFT JOIN `plano_contabil_receita` r ON r.`ID` = f.`RECEITA_ID`
    WHERE f.`RECEITA_ID` > 0 AND (r.`ID` IS NULL OR r.`TIPO` <> 'A')
UNION ALL
SELECT 'plano financeiro ligado a conta da Receita analítica', COUNT(*) FROM `plano_financeiro` f
    JOIN `plano_contabil_receita` r ON r.`ID` = f.`RECEITA_ID` WHERE r.`TIPO` = 'A';

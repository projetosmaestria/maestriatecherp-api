-- ==============================================================================
-- Financeiro > Cenários no SAX Web (06/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Tela migrada do desktop (FINANCEIRO/forms_consulta/u_consultacenario.pas, u_cadastrocenario.pas e u_consultaprevisao.pas;
-- API services/financeiro/cenario; levantamento e decisões em docs/cenarios/01_levantamento.md). Revisão do banco de
-- 06/12/2026 nas 117 bases do servidor de testes (25 com cenários, 90 cenários, 35.986 previsões):
--   - 178 contas repetidas no mesmo cenário (177 na base "novo", 1 na "rstelecom"): sempre uma linha sem valor;
--   - 30.254 previsões com ANO = 0 (o desktop antigo gravava assim; a consulta do desktop filtra pela empresa e a API
--     só pelo cenário); empresa sempre igual à do cenário;
--   - 4 bases antigas sem as colunas ID_PROJETO, ID_ATIVIDADE e TETO_GASTOS (nenhuma com cenário).
--
--   1. cópia de cenario_previsao em cenario_previsao_bkp_20261206 (uma vez só)
--   2. colunas ID_PROJETO, ID_ATIVIDADE e TETO_GASTOS em cenarios, se faltarem (como o desktop atual cria)
--   3. contas repetidas no mesmo cenário: fica a linha com valor (a de maior soma dos meses; empate, a de menor ID)
--   4. empresa e ano da previsão iguais aos do cenário
--   5. chave única UNQ_CENARIO_PREVISAO_CONTA (CENARIO, ID_CONTA) e índice IDX_CENARIOS_ANO (ANO, LIG_ID_CENTROCUSTO)
--   6. permissão 168 - Cenários: .01 passa a "Consultar" e entram .02 Novo, .03 Alterar, .04 Excluir e .05 Relatórios
--
-- Previsões de conta que não existe mais (ID_CONTA nulo, do script_cenario_previsao_fk_plano.sql) não são apagadas.
-- Impacto no SAX desktop: a consulta da previsão passa a mostrar as linhas que tinham ANO = 0 (estavam só nos relatórios);
-- incluir a mesma conta duas vezes no mesmo cenário passa a ser recusado pelo banco (o "Atualizar contas" do desktop já
-- conferia antes). As funções 168.02 a .05 também estão no PERMISSOES.xml (newsax, ramo tarefa/cenarios-permissoes);
-- o desktop continua conferindo só a .01 ao abrir a tela.
-- Reexecutável.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 1. cópia (só na primeira vez)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cenario_previsao_bkp_20261206` LIKE `${DB_PREFIX}_principal`.`cenario_previsao`;
SET @copiou := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`cenario_previsao_bkp_20261206`);
SET @sql := IF(@copiou = 0,
  'INSERT INTO `${DB_PREFIX}_principal`.`cenario_previsao_bkp_20261206` SELECT * FROM `${DB_PREFIX}_principal`.`cenario_previsao`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. colunas das bases antigas
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cenarios' AND COLUMN_NAME = 'ID_PROJETO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cenarios` ADD COLUMN `ID_PROJETO` INT(10) NOT NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cenarios' AND COLUMN_NAME = 'ID_ATIVIDADE');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cenarios` ADD COLUMN `ID_ATIVIDADE` INT(10) NOT NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cenarios' AND COLUMN_NAME = 'TETO_GASTOS');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cenarios` ADD COLUMN `TETO_GASTOS` ENUM(''S'',''N'') NOT NULL DEFAULT ''N'' COMMENT ''o cenario sera utilizado para analise de teto de gastos''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. contas repetidas no mesmo cenário: sai a linha que tem outra "melhor" (mais valor; empate, menor ID)
DELETE FROM `${DB_PREFIX}_principal`.`cenario_previsao` WHERE ID IN (SELECT x.ID FROM (
  SELECT cp.ID FROM `${DB_PREFIX}_principal`.`cenario_previsao` cp
    JOIN `${DB_PREFIX}_principal`.`cenario_previsao` outra
      ON outra.CENARIO = cp.CENARIO AND outra.ID_CONTA = cp.ID_CONTA AND outra.ID <> cp.ID
     AND ( (ABS(outra.VALOR_JAN)+ABS(outra.VALOR_FEV)+ABS(outra.VALOR_MAR)+ABS(outra.VALOR_ABR)+ABS(outra.VALOR_MAI)+ABS(outra.VALOR_JUN)
            +ABS(outra.VALOR_JUL)+ABS(outra.VALOR_AGO)+ABS(outra.VALOR_SET)+ABS(outra.VALOR_OUT)+ABS(outra.VALOR_NOV)+ABS(outra.VALOR_DEZ))
         > (ABS(cp.VALOR_JAN)+ABS(cp.VALOR_FEV)+ABS(cp.VALOR_MAR)+ABS(cp.VALOR_ABR)+ABS(cp.VALOR_MAI)+ABS(cp.VALOR_JUN)
            +ABS(cp.VALOR_JUL)+ABS(cp.VALOR_AGO)+ABS(cp.VALOR_SET)+ABS(cp.VALOR_OUT)+ABS(cp.VALOR_NOV)+ABS(cp.VALOR_DEZ))
        OR ( (ABS(outra.VALOR_JAN)+ABS(outra.VALOR_FEV)+ABS(outra.VALOR_MAR)+ABS(outra.VALOR_ABR)+ABS(outra.VALOR_MAI)+ABS(outra.VALOR_JUN)
              +ABS(outra.VALOR_JUL)+ABS(outra.VALOR_AGO)+ABS(outra.VALOR_SET)+ABS(outra.VALOR_OUT)+ABS(outra.VALOR_NOV)+ABS(outra.VALOR_DEZ))
           = (ABS(cp.VALOR_JAN)+ABS(cp.VALOR_FEV)+ABS(cp.VALOR_MAR)+ABS(cp.VALOR_ABR)+ABS(cp.VALOR_MAI)+ABS(cp.VALOR_JUN)
              +ABS(cp.VALOR_JUL)+ABS(cp.VALOR_AGO)+ABS(cp.VALOR_SET)+ABS(cp.VALOR_OUT)+ABS(cp.VALOR_NOV)+ABS(cp.VALOR_DEZ))
           AND outra.ID < cp.ID ) )
) x);

-- 4. empresa e ano da previsão = os do cenário
UPDATE `${DB_PREFIX}_principal`.`cenario_previsao` cp JOIN `${DB_PREFIX}_principal`.`cenarios` c ON c.CODIGO = cp.CENARIO
   SET cp.FILIAL = c.FILIAL, cp.ANO = c.ANO
 WHERE cp.FILIAL <> c.FILIAL OR cp.ANO <> c.ANO;

-- 5. chave única por cenário e conta; índice da busca do teto de gastos e da listagem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cenario_previsao' AND INDEX_NAME = 'UNQ_CENARIO_PREVISAO_CONTA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cenario_previsao` ADD UNIQUE KEY `UNQ_CENARIO_PREVISAO_CONTA` (`CENARIO`, `ID_CONTA`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cenarios' AND INDEX_NAME = 'IDX_CENARIOS_ANO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cenarios` ADD KEY `IDX_CENARIOS_ANO` (`ANO`, `LIG_ID_CENTROCUSTO`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 6. permissão 168 - Cenários (mesmo item e NUMERO_LINHA_ARQUIVO da 168.01)
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM = 'Consultar' WHERE ITEM_IDX = '168.01';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '168', f.ITEM_NOME, 'Novo', '02', '168.02', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '168.01';
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '168', f.ITEM_NOME, 'Alterar', '03', '168.03', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '168.01';
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '168', f.ITEM_NOME, 'Excluir', '04', '168.04', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '168.01';
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '168', f.ITEM_NOME, 'Relatórios', '05', '168.05', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '168.01';

-- Conferência (só leitura): repetidas e divergentes devem voltar zero; funções da 168 devem ser 5
SELECT (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`cenario_previsao` WHERE ID_CONTA IS NOT NULL GROUP BY CENARIO, ID_CONTA HAVING COUNT(*) > 1) r) AS repetidas,
       (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`cenario_previsao` cp JOIN `${DB_PREFIX}_principal`.`cenarios` c ON c.CODIGO = cp.CENARIO
         WHERE cp.FILIAL <> c.FILIAL OR cp.ANO <> c.ANO) AS divergentes,
       (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE ITEM_CODIGO = '168') AS funcoes_168;

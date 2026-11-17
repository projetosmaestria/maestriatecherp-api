-- ==============================================================================
-- Imobiliária > Reajuste de aluguel: índices, vínculos com registros inexistentes e repetidos das tabelas do reajuste
-- Tabelas: ${DB_PREFIX}_principal.reajuste_aluguel, mvto_reajustes, mvto_reajustesparcelas, mvto_reajustefaturloja
--          e reajuste_aluguel_filtro
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela "Reajuste anual de aluguel" do SAX Web, 16/11/2026):
--   as tabelas só têm a chave primária e as duas chaves estrangeiras (mvto_reajustes.FK_ID_REAJUSTE, NO ACTION, e
--   reajuste_aluguel_filtro.fk_idx_reajuste, RESTRICT). A listagem busca por ano/mês e empresa, a prévia e o
--   definitivo leem os movimentos pelo reajuste e pela locação, e a tela do contrato de locação mostra o histórico de
--   reajustes pelo imóvel: tudo percorria as tabelas inteiras.
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos, 364 reajustes de 2016 a 2026: 357 definitivos, 2 em
-- prévia e 5 em aberto):
--   - mvto_reajustesparcelas (4.648 linhas): 4.623 com reajuste que não existe mais (a exclusão do reajuste no desktop
--     não apagava as parcelas da prévia, corrigido em 16/11/2026) e 24 com locação inexistente;
--   - mvto_reajustefaturloja (1.648 linhas): 3 com locação inexistente e 124 grupos repetidos (mesmo reajuste e mesma
--     locação, 161 linhas a mais): o desktop gravava o faturamento mínimo uma vez por imóvel da locação, e não uma vez
--     por locação (corrigido em 16/11/2026);
--   - mvto_reajustes (1.667 linhas): 3 com locação inexistente; nenhum repetido; reajuste sempre existente (chave
--     estrangeira);
--   - reajuste_aluguel_filtro (343 linhas): 4 com locação inexistente e 1 locação repetida no mesmo reajuste;
--   - reajuste_aluguel: empresa e índice financeiro sempre existentes.
--   Na engepad as tabelas estão vazias.
--
-- O que o script faz:
--   1. guarda uma cópia das tabelas alteradas (bkp_<tabela>_20261116), para conferir ou desfazer;
--   2. remove as linhas repetidas do faturamento mínimo e do filtro de locações (fica a de menor código);
--   3. vínculos com registro inexistente (reajuste ou locação) passam a NULL — as linhas não são excluídas; as colunas
--      passam a aceitar nulo (o desktop sempre grava o código, então nada muda para ele);
--   4. cria os índices de busca e de vínculo onde ainda não existem.
-- Sem chave única no movimento do faturamento mínimo: a API e o desktop gravam uma linha por locação e apagam as do
-- reajuste antes de calcular de novo. Sem chave estrangeira nova (o desktop grava 0 para "sem vínculo").
--
-- Pode rodar mais de uma vez: as cópias só são criadas na primeira vez, os repetidos e os órfãos já tratados não
-- aparecem de novo e índice já existente começando pela coluna não é recriado.
--
-- Impacto no desktop: nenhum na lógica (as consultas do reajuste e o histórico de reajustes ficam mais rápidos).
-- O relatório do reajuste (relatorioMvtoReajustesAluguel.fr3) deixa de somar o faturamento mínimo repetido.
--
-- As linhas de locacao_imoveis alteradas pelo erro antigo do reajuste definitivo (que reajustava o mesmo imóvel em
-- todas as locações dele) são corrigidas por um script à parte: script_reajuste_aluguel_correcao_imoveis.sql.
-- ==============================================================================

-- 1. Cópia das tabelas alteradas ---------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_mvto_reajustesparcelas_20261116` AS SELECT * FROM `${DB_PREFIX}_principal`.`mvto_reajustesparcelas`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_mvto_reajustefaturloja_20261116` AS SELECT * FROM `${DB_PREFIX}_principal`.`mvto_reajustefaturloja`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_mvto_reajustes_20261116` AS SELECT * FROM `${DB_PREFIX}_principal`.`mvto_reajustes`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_reajuste_aluguel_filtro_20261116` AS SELECT * FROM `${DB_PREFIX}_principal`.`reajuste_aluguel_filtro`;

-- 2. Repetidos ---------------------------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

-- 2.1 Faturamento mínimo: uma linha por reajuste e locação (fica a de menor código)
DELETE f FROM `${DB_PREFIX}_principal`.`mvto_reajustefaturloja` f
  JOIN `${DB_PREFIX}_principal`.`mvto_reajustefaturloja` o
    ON o.`LIG_ID_REAJUSTE` = f.`LIG_ID_REAJUSTE` AND o.`LIG_ID_LOCACAO` = f.`LIG_ID_LOCACAO` AND o.`ID` < f.`ID`;

-- 2.2 Filtro de locações: uma linha por reajuste e locação
DELETE f FROM `${DB_PREFIX}_principal`.`reajuste_aluguel_filtro` f
  JOIN `${DB_PREFIX}_principal`.`reajuste_aluguel_filtro` o
    ON o.`LIG_ID_REAJUSTE` = f.`LIG_ID_REAJUSTE` AND o.`LIG_ID_LOCACAO` = f.`LIG_ID_LOCACAO` AND o.`ID` < f.`ID`;

-- 3. Vínculos com registro inexistente passam a NULL ------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`mvto_reajustesparcelas`
  MODIFY `LIG_ID_REAJUSTE` int(11) NULL DEFAULT '0',
  MODIFY `LIG_ID_LOCACAO` int(11) NULL DEFAULT '0';
ALTER TABLE `${DB_PREFIX}_principal`.`mvto_reajustefaturloja`
  MODIFY `LIG_ID_REAJUSTE` int(11) NULL DEFAULT '0' COMMENT 'Codigo ID reajuste',
  MODIFY `LIG_ID_LOCACAO` int(11) NULL DEFAULT '0' COMMENT 'Codigo ID locacao';
ALTER TABLE `${DB_PREFIX}_principal`.`mvto_reajustes`
  MODIFY `LIG_ID_LOCACAO` int(11) NULL DEFAULT '0' COMMENT 'Codigo ID do contrato de locacao';
ALTER TABLE `${DB_PREFIX}_principal`.`reajuste_aluguel_filtro`
  MODIFY `LIG_ID_LOCACAO` int(11) NULL DEFAULT '0' COMMENT 'Codigo ID da locacao';

UPDATE `${DB_PREFIX}_principal`.`mvto_reajustesparcelas` x SET x.`LIG_ID_REAJUSTE` = NULL
 WHERE x.`LIG_ID_REAJUSTE` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`reajuste_aluguel` r WHERE r.`ID_REAJUSTE` = x.`LIG_ID_REAJUSTE`);
UPDATE `${DB_PREFIX}_principal`.`mvto_reajustesparcelas` x SET x.`LIG_ID_LOCACAO` = NULL
 WHERE x.`LIG_ID_LOCACAO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = x.`LIG_ID_LOCACAO`);
UPDATE `${DB_PREFIX}_principal`.`mvto_reajustefaturloja` x SET x.`LIG_ID_REAJUSTE` = NULL
 WHERE x.`LIG_ID_REAJUSTE` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`reajuste_aluguel` r WHERE r.`ID_REAJUSTE` = x.`LIG_ID_REAJUSTE`);
UPDATE `${DB_PREFIX}_principal`.`mvto_reajustefaturloja` x SET x.`LIG_ID_LOCACAO` = NULL
 WHERE x.`LIG_ID_LOCACAO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = x.`LIG_ID_LOCACAO`);
UPDATE `${DB_PREFIX}_principal`.`mvto_reajustes` x SET x.`LIG_ID_LOCACAO` = NULL
 WHERE x.`LIG_ID_LOCACAO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = x.`LIG_ID_LOCACAO`);
UPDATE `${DB_PREFIX}_principal`.`reajuste_aluguel_filtro` x SET x.`LIG_ID_LOCACAO` = NULL
 WHERE x.`LIG_ID_LOCACAO` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = x.`LIG_ID_LOCACAO`);

-- 4. Índices de busca e de vínculo -------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

-- 4.1 Reajuste: ano/mês de referência (busca da listagem e conferência de reajuste repetido no mês)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'reajuste_aluguel' AND COLUMN_NAME = 'ANO_REAJUSTE' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`reajuste_aluguel` ADD INDEX `IDX_REAJUSTE_ALUGUEL_REFERENCIA` (`ANO_REAJUSTE`, `MES_REAJUSTE`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4.2 Reajuste: empresa (empresas liberadas para o usuário)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'reajuste_aluguel' AND COLUMN_NAME = 'LIG_ID_FILIAL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`reajuste_aluguel` ADD INDEX `IDX_REAJUSTE_ALUGUEL_FILIAL` (`LIG_ID_FILIAL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4.3 Movimento do reajuste: locação (locação já em outro reajuste, remover locação da lista)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_reajustes' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_reajustes` ADD INDEX `IDX_MVTO_REAJUSTES_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4.4 Movimento do reajuste: imóvel (histórico de reajustes no contrato de locação, estorno)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_reajustes' AND COLUMN_NAME = 'LIG_ID_IMOVEL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_reajustes` ADD INDEX `IDX_MVTO_REAJUSTES_IMOVEL` (`LIG_ID_IMOVEL`, `TIPO_IMOVEL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4.5 Parcelas da prévia: reajuste (apagadas a cada prévia/definitivo e na exclusão)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_reajustesparcelas' AND COLUMN_NAME = 'LIG_ID_REAJUSTE' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_reajustesparcelas` ADD INDEX `IDX_MVTO_REAJUSTESPARCELAS_REAJUSTE` (`LIG_ID_REAJUSTE`, `LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4.6 Faturamento mínimo: reajuste (apagado a cada prévia/definitivo, estorno e exclusão)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_reajustefaturloja' AND COLUMN_NAME = 'LIG_ID_REAJUSTE' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_reajustefaturloja` ADD INDEX `IDX_MVTO_REAJUSTEFATURLOJA_REAJUSTE` (`LIG_ID_REAJUSTE`, `LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4.7 Filtro de locações: locação
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'reajuste_aluguel_filtro' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`reajuste_aluguel_filtro` ADD INDEX `IDX_REAJUSTE_ALUGUEL_FILTRO_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. Conferência (só leitura) ------------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
   AND TABLE_NAME IN ('reajuste_aluguel', 'mvto_reajustes', 'mvto_reajustesparcelas', 'mvto_reajustefaturloja', 'reajuste_aluguel_filtro')
 GROUP BY TABLE_NAME, INDEX_NAME;

-- Repetidos (esperado: nenhum) e vínculos nulos (os que apontavam para registro inexistente)
SELECT 'faturamento minimo repetido' AS conferencia, COUNT(*) AS qtd FROM (
  SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_reajustefaturloja` GROUP BY `LIG_ID_REAJUSTE`, `LIG_ID_LOCACAO` HAVING COUNT(*) > 1) z
UNION ALL
SELECT 'filtro repetido', COUNT(*) FROM (
  SELECT 1 FROM `${DB_PREFIX}_principal`.`reajuste_aluguel_filtro` GROUP BY `LIG_ID_REAJUSTE`, `LIG_ID_LOCACAO` HAVING COUNT(*) > 1) z
UNION ALL
SELECT 'parcelas sem reajuste (NULL)', COUNT(*) FROM `${DB_PREFIX}_principal`.`mvto_reajustesparcelas` WHERE `LIG_ID_REAJUSTE` IS NULL
UNION ALL
SELECT 'parcelas sem locacao (NULL)', COUNT(*) FROM `${DB_PREFIX}_principal`.`mvto_reajustesparcelas` WHERE `LIG_ID_LOCACAO` IS NULL
UNION ALL
SELECT 'faturamento minimo sem locacao (NULL)', COUNT(*) FROM `${DB_PREFIX}_principal`.`mvto_reajustefaturloja` WHERE `LIG_ID_LOCACAO` IS NULL
UNION ALL
SELECT 'movimento sem locacao (NULL)', COUNT(*) FROM `${DB_PREFIX}_principal`.`mvto_reajustes` WHERE `LIG_ID_LOCACAO` IS NULL
UNION ALL
SELECT 'filtro sem locacao (NULL)', COUNT(*) FROM `${DB_PREFIX}_principal`.`reajuste_aluguel_filtro` WHERE `LIG_ID_LOCACAO` IS NULL;

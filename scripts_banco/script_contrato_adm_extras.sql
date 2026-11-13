-- ==============================================================================
-- Imobiliária > Lançamentos extras do proprietário: índices da tabela de extras do contrato de administração
-- Tabela: ${DB_PREFIX}_principal.contrato_adm_extras
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela de lançamentos extras do proprietário do SAX Web, 12/11/2026):
--   a tabela só tinha a chave primária e o índice (LIG_ID_CONTRATO, SITUACAO) de script_contrato_adm.sql, mas é
--   filtrada pelo proprietário (listagem, conferência de lançamento repetido no mês), pela data de referência
--   (período da listagem e replicação) e pela ordem de repasse (as consultas da ordem de repasse do desktop,
--   u_dm_ordensRepasse, leem os extras por LIG_ID_ORDEM_ADM).
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos, 5.258 lançamentos): nenhum contrato, proprietário,
-- serviço ou imóvel zerado ou órfão; nenhuma ordem de repasse inexistente. Não há unicidade possível: o mesmo
-- serviço pode ser lançado mais de uma vez no mês com valores diferentes (170 grupos, todos faturados).
-- Sem chave estrangeira (o desktop grava 0 para "sem vínculo"); a API confere os códigos ao gravar.
--
-- Pode rodar mais de uma vez: só cria o índice que falta (índice já existente começando pela coluna não é recriado).
--
-- Impacto no desktop: nenhum na lógica (só índices; a consulta e a ordem de repasse ficam mais rápidas).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Proprietário ----------------------------------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_extras' AND COLUMN_NAME = 'LIG_ID_PROPRIETARIO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_extras` ADD INDEX `IDX_CONTRATO_ADM_EXTRAS_PROPRIETARIO` (`LIG_ID_PROPRIETARIO`, `DATA_REFER`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Data de referência ----------------------------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_extras' AND COLUMN_NAME = 'DATA_REFER' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_extras` ADD INDEX `IDX_CONTRATO_ADM_EXTRAS_REFERENCIA` (`DATA_REFER`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Ordem de repasse ------------------------------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_extras' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_extras` ADD INDEX `IDX_CONTRATO_ADM_EXTRAS_ORDEM` (`LIG_ID_ORDEM_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Conferência --------------------------------------------------------------------------------------------------

SELECT INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contrato_adm_extras'
 GROUP BY INDEX_NAME;

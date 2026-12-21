-- ==============================================================================
-- Previsão de viagem do orçamento no SAX Web (18/12/2026, chamado 51693): tipo de veículo ativo e CT-e do frete
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- As tabelas da previsão de viagem (previsao_viagem_orcamento, dados_previsao_viagem_orcamento,
-- parcela_previsao_viagem_orcamento, carga_produto_tipoveiculo) e cad_tipoveiculo.VALOR_KM são criadas pelo SAX desktop.
--
--   1. publico.cad_tipoveiculo.ATIVO                         enum('N','S') padrão S: tipo inativo não entra na
--                                                            sugestão de veículos do orçamento web (ex.: modalidade
--                                                            que a empresa não tem no momento). O desktop não lê.
--   2. principal.dados_previsao_viagem_orcamento.COM_CTE     enum('N','S') padrão N: o frete do orçamento é com CT-e.
--                                                            O desktop não lê.
-- Cada seção só roda quando a tabela existe e a coluna falta. Reexecutável.
-- ==============================================================================

-- 1. Tipo de veículo ativo -----------------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_tipoveiculo');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_tipoveiculo' AND COLUMN_NAME = 'ATIVO');
SET @sql := IF(@tabela = 1 AND @existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_tipoveiculo` ADD COLUMN `ATIVO` ENUM(''N'',''S'') NOT NULL DEFAULT ''S'' COMMENT ''SAX Web: N = fora da sugestao de veiculos da previsao de viagem''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Frete com CT-e ------------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'dados_previsao_viagem_orcamento');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'dados_previsao_viagem_orcamento' AND COLUMN_NAME = 'COM_CTE');
SET @sql := IF(@tabela = 1 AND @existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`dados_previsao_viagem_orcamento` ADD COLUMN `COM_CTE` ENUM(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''SAX Web: S = frete do orcamento com CT-e''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Conferência
SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT FROM information_schema.COLUMNS
 WHERE (TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_tipoveiculo' AND COLUMN_NAME = 'ATIVO')
    OR (TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'dados_previsao_viagem_orcamento' AND COLUMN_NAME = 'COM_CTE');

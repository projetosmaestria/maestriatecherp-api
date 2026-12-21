-- ==============================================================================
-- Previsão de viagem: distância pela rota do Google Maps (chamado 51693, 19/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Serviço: services/vendas/previsao_viagem/rota.js (botão "Calcular pela rota" do orçamento)
--
--   1. empresa_parametros (principal)  google_maps_chave: chave da API do Google Maps da empresa (criada pelo cliente
--                                      no Google Cloud, com a Routes API). NULL/vazio = sem o botão (vale o km da
--                                      cidade). Empresas > Parâmetros da empresa > Regras das telas > Faturamentos;
--                                      a tela e o log mostram só os 4 últimos caracteres.
--
-- Impacto no SAX desktop: nenhum (coluna nova só da tabela do SAX Web).
-- Reexecutável (a coluna é conferida antes de criar).
-- ==============================================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------------- 1. empresa_parametros
USE `${DB_PREFIX}_principal`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'google_maps_chave') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `google_maps_chave` VARCHAR(255) NULL COMMENT ''Previsao de viagem: chave da API do Google Maps da empresa (distancia pela rota)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

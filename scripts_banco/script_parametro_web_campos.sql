-- ==============================================================================
-- Campos dos pedidos do SAX Web por empresa (Parâmetros da empresa > SAX Web)
-- Tabela: parametro_web_campos (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Uma linha por empresa + módulo + campo (antes a leitura de GET /empresa/:id criava linhas e podia
-- repetir em leituras simultâneas). Desde 31/10/2026 a API não cria mais linhas na leitura: sem linha vale o
-- padrão e ela é criada só ao gravar (PUT /campos).
--
-- ANTES de rodar, confira se há repetidos (o script NÃO apaga nada; com repetidos o índice único falha):
--   SELECT id_empresa, modulo, campo, COUNT(*) FROM `${DB_PREFIX}_principal`.`parametro_web_campos`
--    GROUP BY 1, 2, 3 HAVING COUNT(*) > 1;
-- Tabela só do SAX Web: nenhum impacto no SAX desktop.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`parametro_web_campos`
  ADD UNIQUE KEY `uk_parametro_web_campos` (`id_empresa`, `modulo`, `campo`),
  ADD KEY `idx_parametro_web_campos_empresa` (`id_empresa`);

-- ==============================================================================
-- Ver de novo o token de integração da API (SAX Web, 29/12/2026)
-- Tabela: ${DB_PREFIX}_principal.parametro_api_sax
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: a coluna é conferida em information_schema.
--
-- TOKEN_CIFRADO: o token de integração cifrado pela API (AES-256-GCM, chave derivada do SECRET do servidor;
-- services/geral/parametros_api/segredo.js), para um supervisor ou o acesso restrito poder vê-lo de novo em
-- Parâmetros > Parâmetros da API. A conferência do token continua só pelo TOKEN_HASH.
-- Os tokens de integração que já existem ficam com NULL: deles só há a assinatura e não podem ser mostrados
-- (é preciso gerar um novo).
--
-- Impacto no desktop: nenhum (ele não lê nem grava a coluna). Depende do script_token_api_usuario.sql.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametro_api_sax' AND COLUMN_NAME = 'TOKEN_CIFRADO') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`parametro_api_sax` ADD COLUMN `TOKEN_CIFRADO` VARCHAR(255) NULL DEFAULT NULL COMMENT ''Token de integracao cifrado pela API (para o supervisor ver de novo)''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- ==============================================================================
-- Tokens da API ligados a usuário de integração (SAX Web, 10/12/2026 — chamado 52429)
-- Tabelas: ${DB_PREFIX}_principal.parametro_api_sax, ${DB_PREFIX}_publico.cad_vend,
--          ${DB_PREFIX}_principal.permissoes_funcoes (470.05)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: colunas e índices conferidos em information_schema; INSERT IGNORE na permissão.
--
-- Parâmetros > Parâmetros da API (470). O token passa a ser de dois tipos:
--   APLICACAO  — SAX Web, aplicativo, SAX Separação: vai junto com o login (JWT) de um usuário, como sempre foi;
--   INTEGRACAO — ligado a um colaborador marcado como usuário de integração (cad_vend.INTEGRACAO = 'S', sem acesso
--                ao sistema): a integração troca o token por um JWT de 1 hora (POST /auth/integracao) e a API aplica
--                as permissões, a liberação de filial e as restrições desse colaborador.
-- Todos os tokens que já existem ficam como APLICACAO (comportamento de hoje na API do SAX Web); a conversão em
-- integração é feita na tela ("Converter em token de integração"), que cria o colaborador com as permissões
-- equivalentes às colunas recurso×método.
--
-- Novas colunas em parametro_api_sax:
--   TIPO, COLABORADOR_ID          tipo do token e o colaborador da integração (sem chave estrangeira: regra do desktop)
--   TOKEN_HASH, TOKEN_PREFIXO     SHA-256 do token e os 8 primeiros caracteres (tokens de integração novos só têm o hash;
--                                 TOKEN passa a aceitar NULL)
--   TOKEN_ANTERIOR_HASH/_ATE      token anterior, aceito até a data (7 dias depois de "Gerar novo token")
--   VALIDADE, AVISO_VALIDADE_EM   validade opcional e quando o aviso de vencimento foi enviado
--   LIMITE_MINUTO                 requisições por minuto (NULL = padrão da API, 120)
--   IPS_PERMITIDOS                IPs ou faixas CIDR separados por vírgula (vazio = qualquer IP)
--   ACEITA_TOKEN_DIRETO_ATE       até quando o token pode ir direto em toda chamada, sem a troca por JWT
--   ULTIMO_USO, ULTIMO_IP, ULTIMA_FORMA   último uso (DIRETO ou JWT)
-- Índice único em TOKEN_HASH (sem tokens repetidos; NULL não conflita).
--
-- Impacto no desktop: a API do desktop (api-sax) continua lendo TOKEN e as colunas recurso×método, que não são
-- apagadas. Tokens de integração novos não têm TOKEN em texto, então não funcionam na api-sax (são só da API do SAX
-- Web). A tela do desktop (uFrmParametrosAPISAX) mostra esses tokens com o campo Token vazio; não os grave por lá.
-- O colaborador de integração tem ACESSO = 'N': o login do desktop (u_login.pas) já o recusa. A coluna INTEGRACAO
-- não é lida nem alterada pelo desktop. A função 470.05 também entra no PERMISSOES.xml do desktop.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Cópia de segurança (uma vez)
SET @sql := IF((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametro_api_sax_bkp_20261210') = 0,
  'CREATE TABLE `${DB_PREFIX}_principal`.`parametro_api_sax_bkp_20261210` AS SELECT * FROM `${DB_PREFIX}_principal`.`parametro_api_sax`', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- TOKEN aceita NULL (tokens de integração novos guardam só o hash)
ALTER TABLE `${DB_PREFIX}_principal`.`parametro_api_sax` MODIFY `TOKEN` VARCHAR(51) NULL DEFAULT NULL;
UPDATE `${DB_PREFIX}_principal`.`parametro_api_sax` SET TOKEN = NULL WHERE TOKEN = '';

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametro_api_sax' AND COLUMN_NAME = 'TIPO') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`parametro_api_sax`
     ADD COLUMN `TIPO` ENUM(''APLICACAO'',''INTEGRACAO'') NOT NULL DEFAULT ''APLICACAO'' COMMENT ''APLICACAO = com login de usuario, INTEGRACAO = colaborador de integracao (SAX Web)'',
     ADD COLUMN `COLABORADOR_ID` INT(10) NULL DEFAULT NULL COMMENT ''Colaborador de integracao (publico.cad_vend)'',
     ADD COLUMN `TOKEN_HASH` CHAR(64) NULL DEFAULT NULL COMMENT ''SHA-256 do token'',
     ADD COLUMN `TOKEN_PREFIXO` VARCHAR(12) NULL DEFAULT NULL,
     ADD COLUMN `TOKEN_ANTERIOR_HASH` CHAR(64) NULL DEFAULT NULL,
     ADD COLUMN `TOKEN_ANTERIOR_ATE` DATETIME NULL DEFAULT NULL,
     ADD COLUMN `VALIDADE` DATE NULL DEFAULT NULL,
     ADD COLUMN `AVISO_VALIDADE_EM` DATE NULL DEFAULT NULL,
     ADD COLUMN `LIMITE_MINUTO` INT(10) NULL DEFAULT NULL COMMENT ''Requisicoes por minuto (NULL = padrao da API)'',
     ADD COLUMN `IPS_PERMITIDOS` VARCHAR(1000) NULL DEFAULT NULL,
     ADD COLUMN `ACEITA_TOKEN_DIRETO_ATE` DATE NULL DEFAULT NULL,
     ADD COLUMN `ULTIMO_USO` DATETIME NULL DEFAULT NULL,
     ADD COLUMN `ULTIMO_IP` VARCHAR(45) NULL DEFAULT NULL,
     ADD COLUMN `ULTIMA_FORMA` VARCHAR(6) NULL DEFAULT NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Hash e prefixo dos tokens que já existem
UPDATE `${DB_PREFIX}_principal`.`parametro_api_sax`
   SET TOKEN_HASH = SHA2(TOKEN, 256), TOKEN_PREFIXO = LEFT(TOKEN, 8)
 WHERE TOKEN IS NOT NULL AND TOKEN_HASH IS NULL;

-- Conferência antes da chave única: tokens repetidos devem voltar vazio (se não, gere um token novo para um deles)
SELECT TOKEN_PREFIXO, COUNT(*) AS repetidos FROM `${DB_PREFIX}_principal`.`parametro_api_sax`
 WHERE TOKEN_HASH IS NOT NULL GROUP BY TOKEN_HASH HAVING COUNT(*) > 1;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametro_api_sax' AND INDEX_NAME = 'UNQ_PARAMETRO_API_SAX_HASH') = 0
  AND (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`parametro_api_sax` WHERE TOKEN_HASH IS NOT NULL GROUP BY TOKEN_HASH HAVING COUNT(*) > 1) r) = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`parametro_api_sax` ADD UNIQUE INDEX `UNQ_PARAMETRO_API_SAX_HASH` (`TOKEN_HASH`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametro_api_sax' AND INDEX_NAME = 'IDX_PARAMETRO_API_SAX_ANTERIOR') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`parametro_api_sax` ADD INDEX `IDX_PARAMETRO_API_SAX_ANTERIOR` (`TOKEN_ANTERIOR_HASH`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametro_api_sax' AND INDEX_NAME = 'IDX_PARAMETRO_API_SAX_COLABORADOR') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`parametro_api_sax` ADD INDEX `IDX_PARAMETRO_API_SAX_COLABORADOR` (`COLABORADOR_ID`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Permissão 470.05 (API SAX): Ver / gerar novo token, no mesmo item da 470.01. NUMERO_LINHA_ARQUIVO nulo, como toda
-- função criada pelo SAX Web (a função também está no PERMISSOES.xml do desktop, que a recria ao regerar o catálogo)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '470', f.ITEM_NOME, 'Ver / gerar novo token', '05', '470.05', NULL
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '470.01';

USE `${DB_PREFIX}_publico`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'INTEGRACAO') = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_vend` ADD COLUMN `INTEGRACAO` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = usuario de integracao da API (sem login; SAX Web)''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Conferência (só leitura)
SELECT (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`parametro_api_sax`) AS tokens,
       (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`parametro_api_sax` WHERE TOKEN_HASH IS NULL) AS sem_hash,
       (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE ITEM_CODIGO = '470') AS funcoes_470;

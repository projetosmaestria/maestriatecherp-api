-- ==============================================================================
-- Contábil e Escrita > Créditos de CBS/IBS > Configurar: segunda entrega da credencial real e da validação da
-- integração da CBS, parte A (services/fiscal/credencial_cbs e services/fiscal/credito_ibscbs/recusa_token.js).
-- Decisões aprovadas em 22/12/2026 (docs/fiscal/credencial_cbs.md, "Segunda entrega: decisões").
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: colunas e valores do enum conferidos no information_schema.
--
-- Depende de script_credencial_cbs.sql (cbs_validacao) e script_painel_cbs.sql (cbs_formato_novo), já aplicados.
--
-- O que faz (${DB_PREFIX}_principal):
--   1. coluna MODO em cbs_validacao (decisão 14): PRODUCAO_RESTRITA (a validação de sempre, com os DARFs de teste) ou
--      PRODUCAO_LEITURA (na Produção, só pelo Acesso restrito: token e as quatro buscas, nunca DARF). As validações já
--      gravadas ficam como PRODUCAO_RESTRITA;
--   2. valor TOKEN no enum cbs_formato_novo.API (decisão 6): recusa do token num formato que o SAX não conhece (status e
--      corpo fora da lista de recusas confirmadas), registrada como "formato novo" para o painel e o monitor da CBS.
--
-- Sem este script: a validação em Produção (somente leitura) responde 409 (sem_script) e a recusa desconhecida do token
-- só vai para o console; o resto segue como antes.
--
-- Impacto no SAX desktop: nenhum. O desktop não lê cbs_validacao nem cbs_formato_novo.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Modo da validação
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cbs_validacao');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cbs_validacao' AND COLUMN_NAME = 'MODO');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cbs_validacao` ADD COLUMN `MODO` enum(''PRODUCAO_RESTRITA'',''PRODUCAO_LEITURA'') NOT NULL DEFAULT ''PRODUCAO_RESTRITA'' COMMENT ''Produção restrita (com DARF de teste) ou Produção somente leitura (token e buscas, sem DARF; só Acesso restrito)'' AFTER `AMBIENTE`',
  'SELECT ''cbs_validacao.MODO já existe (ou a tabela não existe: aplique antes o script_credencial_cbs)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

USE `${DB_PREFIX}_principal`;

-- 2. TOKEN no enum da API dos formatos novos
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cbs_formato_novo');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cbs_formato_novo' AND COLUMN_NAME = 'API' AND COLUMN_TYPE LIKE '%''TOKEN''%');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cbs_formato_novo` MODIFY COLUMN `API` enum(''CREDITOS'',''DEBITOS'',''PAGAMENTOS'',''RECOLHIMENTOS'',''SITUACAO'',''TOKEN'') NOT NULL COMMENT ''Arquivo em que a novidade apareceu (SITUACAO = situação do tíquete; TOKEN = recusa do token em formato desconhecido)''',
  'SELECT ''cbs_formato_novo.API já aceita TOKEN (ou a tabela não existe: aplique antes o script_painel_cbs)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

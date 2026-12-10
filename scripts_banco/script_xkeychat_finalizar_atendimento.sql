-- ==============================================================================
-- XKEYchat: finalizar o atendimento depois da cobrança automática (10/12/2026)
-- Chamado: https://app.xkeysti.com.br/v2/chamados/details/52430
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras: api/docs/xkeychat/README.md ("Finalizar o atendimento")
--
--   1. parametros_cobranca_automatica (principal)  coluna nova FINALIZAR_ATENDIMENTO (S/N, padrão N): depois do envio da
--                                                  regra, o atendimento aberto pela mensagem é concluído no XKEYchat
--                                                  (desktop e SAX Web; não vale para regra com chatbot)
--   2. xkeychat_envio (principal, só da web)       coluna nova FINALIZACAO: resultado da conclusão do atendimento
--                                                  (Finalizado / Não finalizado: motivo)
--
-- Impacto no SAX desktop: a tela Parâmetros do sistema > Financeiro > Cobrança Automática e o serviço de cobrança passam a
-- ler e gravar FINALIZAR_ATENDIMENTO (a versão nova do desktop precisa da coluna: aplicar o script antes). Coluna com
-- valor padrão; versões antigas do desktop continuam gravando a regra sem ela. Sem chave estrangeira nova.
-- Reexecutável (colunas conferidas antes).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. parametros_cobranca_automatica.FINALIZAR_ATENDIMENTO ------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'parametros_cobranca_automatica' AND COLUMN_NAME = 'FINALIZAR_ATENDIMENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`parametros_cobranca_automatica` ADD COLUMN `FINALIZAR_ATENDIMENTO` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = conclui no XKEYchat o atendimento aberto pelo envio da regra (nao vale com chatbot)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. xkeychat_envio.FINALIZACAO (só quando a tabela da web existe) ----------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'xkeychat_envio');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'xkeychat_envio' AND COLUMN_NAME = 'FINALIZACAO');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`xkeychat_envio` ADD COLUMN `FINALIZACAO` VARCHAR(255) DEFAULT NULL COMMENT ''Conclusao do atendimento no XKEYchat depois do envio (cobranca automatica com FINALIZAR_ATENDIMENTO)'' AFTER `SESSAO_ID`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

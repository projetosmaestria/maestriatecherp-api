-- ==============================================================================
-- E-mail dos alertas da CBS (services/fiscal/painel_cbs/email.js): os alertas do Painel da CBS também por e-mail.
-- Decisões aprovadas em 22/12/2026 (docs/fiscal/email_alertas_cbs.md).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS e colunas conferidas no information_schema.
--
-- Depende de script_painel_cbs.sql (tabela cbs_alerta_resumo e os parâmetros dos alertas da CBS) e de
-- script_notificacoes.sql (avisoslog com as colunas do SAX Web), já aplicados.
--
-- O que faz:
--   1. ${DB_PREFIX}_principal.empresa_parametros: cbs_alerta_email ("Enviar os alertas da CBS por e-mail", nulo = N) e
--      cbs_alerta_email_adicionais (até 5 e-mails separados por ";" que recebem o resumo diário, o crédito travado e o
--      fechamento do período);
--   2. ${DB_PREFIX}_principal.cbs_alerta_email_usuario: a escolha de cada colaborador ("Receber os alertas por e-mail"
--      no Painel da CBS); sem linha, recebe;
--   3. ${DB_PREFIX}_xlog.avisoslog: EMAIL_SITUACAO, EMAIL_PARA, EMAIL_EM e EMAIL_ERRO, o registro do envio por e-mail
--      junto do aviso do sino (para quem, se saiu e o motivo da falha).
--
-- Impacto no SAX desktop: nenhum. O desktop não lê a tabela nova e as colunas novas aceitam nulo (o programa de bandeja
-- lê avisoslog pelas colunas que já conhece).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Parâmetros da empresa (Empresas > Parâmetros da empresa > Contábil: alertas da CBS)
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros');

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cbs_alerta_email');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cbs_alerta_email` enum(''N'',''S'') DEFAULT NULL COMMENT ''Alertas da CBS: enviar também por e-mail (nulo = N)''',
  'SELECT ''cbs_alerta_email já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cbs_alerta_email_adicionais');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cbs_alerta_email_adicionais` varchar(255) DEFAULT NULL COMMENT ''Alertas da CBS: até 5 e-mails adicionais separados por ponto e vírgula (resumo diário, crédito travado e fechamento)''',
  'SELECT ''cbs_alerta_email_adicionais já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Escolha de cada colaborador (sem linha = recebe)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_alerta_email_usuario` (
  `USUARIO` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `RECEBER` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'Receber os alertas da CBS por e-mail (Painel da CBS)',
  `ALTERADO_EM` datetime NOT NULL,
  PRIMARY KEY (`USUARIO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: alertas da CBS - escolha de cada colaborador sobre o e-mail';

USE `${DB_PREFIX}_xlog`;

-- 3. Registro do envio por e-mail junto do aviso do sino
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'avisoslog');

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'avisoslog' AND COLUMN_NAME = 'EMAIL_SITUACAO');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`avisoslog` ADD COLUMN `EMAIL_SITUACAO` enum(''ENVIADO'',''FALHOU'') DEFAULT NULL COMMENT ''SAX Web: envio do aviso por e-mail (nulo = não foi por e-mail)''',
  'SELECT ''avisoslog.EMAIL_SITUACAO já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'avisoslog' AND COLUMN_NAME = 'EMAIL_PARA');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`avisoslog` ADD COLUMN `EMAIL_PARA` varchar(150) DEFAULT NULL COMMENT ''SAX Web: e-mail para o qual o aviso foi enviado''',
  'SELECT ''avisoslog.EMAIL_PARA já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'avisoslog' AND COLUMN_NAME = 'EMAIL_EM');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`avisoslog` ADD COLUMN `EMAIL_EM` datetime DEFAULT NULL COMMENT ''SAX Web: quando o e-mail do aviso foi tentado''',
  'SELECT ''avisoslog.EMAIL_EM já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'avisoslog' AND COLUMN_NAME = 'EMAIL_ERRO');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`avisoslog` ADD COLUMN `EMAIL_ERRO` varchar(255) DEFAULT NULL COMMENT ''SAX Web: motivo da falha do e-mail do aviso''',
  'SELECT ''avisoslog.EMAIL_ERRO já existe (ou a tabela não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

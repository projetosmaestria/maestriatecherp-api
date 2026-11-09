-- ==============================================================================
-- Financeiro > Aprovação de contas a pagar por alçadas (motor de alçadas): tabelas, parâmetros e gatilhos
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O título continua em ct_pagar (desktop e SAX Web). O motor acompanha cada título que entra na aprovação em
-- tabelas próprias, ligadas pelo código do título, sem chave estrangeira (o desktop grava 0 para "sem vínculo";
-- a API valida). LIBERADO_PAGAMENTO = 'S' passa a significar "autorizado a pagar" e só o motor grava 'S' nos
-- títulos que estão na aprovação (a conexão do motor marca @alcada_motor = 1).
--
--   1. alcada_nivel          níveis (N1, N2...): ordem, faixa de valor e prazo de decisão (SLA)
--   2. alcada_regra          nível mínimo e escalonamento por empresa, plano financeiro (com as contas filhas),
--                            centro de custo e projeto (obra)
--   3. alcada_aprovador      usuário × nível × empresa × centro de custo × projeto, plena/compartilhada, vigência
--   4. alcada_substituto     substituto do titular no período de afastamento
--   5. aprovacao_titulo      um por título na aprovação: situação, nível exigido e atual, SLA e o retrato aprovado
--   6. aprovacao_etapa       cadeia de aprovação do título (um passo por nível, por ciclo)
--   7. aprovacao_trilha      trilha de cada ação, só inclusão, com hash encadeado por título
--   8. aprovacao_pendencia   dúvida enviada para pendente: destinatário, prazo e resposta (usada na etapa 2)
--   9. motivo_reprovacao     motivos de reprovação de uso frequente
--  10. empresa_parametros    alcada_ativa, alcada_data_corte, alcada_documento_ausente, alcada_prazo_pendente_horas
--  11. Gatilhos              aprovacao_trilha (sem UPDATE/DELETE); os de ct_pagar estão em script_ct_pagar_gatilhos.sql
--
-- Impacto no SAX desktop: nenhuma coluna nova nas tabelas dele. Nas empresas com alcada_ativa = 'S', o título lançado
-- a partir da data de corte entra no motor e, até a cadeia terminar, o banco recusa a baixa e a liberação feita fora
-- do motor (erro "Título aguardando aprovação por alçada..."). Empresas sem a alçada ativa não mudam em nada.
-- O MySQL 5.6 aceita um gatilho por momento/evento: o script para se ct_pagar já tiver gatilho BEFORE UPDATE,
-- BEFORE INSERT ou AFTER INSERT de outra origem (confira antes de aplicar em cada cliente).
-- Rodar depois do script_separacao_caixa_parametros.sql (que cria empresa_parametros). Reexecutável.
-- ==============================================================================

USE `${DB_PREFIX}_financeiro`;

-- 1. Níveis -----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `alcada_nivel` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CODIGO` VARCHAR(10) NOT NULL COMMENT 'Sigla do nível (N1, N2...)',
  `NOME` VARCHAR(60) NOT NULL DEFAULT '' COMMENT 'Ex.: Coordenação, Gerência, Diretoria',
  `ORDEM` INT(11) NOT NULL COMMENT 'Posição na cadeia (1 = primeiro a decidir)',
  `VALOR_MIN` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'Valor da parcela a partir do qual o nível é exigido',
  `VALOR_MAX` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'Até este valor; 0 = sem teto',
  `HORAS_SLA` INT(11) NOT NULL DEFAULT 24 COMMENT 'Prazo para o nível decidir, em horas',
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_ALCADA_NIVEL_CODIGO` (`CODIGO`),
  KEY `IX_ALCADA_NIVEL_ORDEM` (`ORDEM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: níveis de alçada do contas a pagar';

-- 2. Regras (nível mínimo e escalonamento) ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `alcada_regra` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` VARCHAR(100) NOT NULL DEFAULT '',
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL; 0 = todas',
  `PLANO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'plano_financeiro.CODIGO (ct_pagar.CENTRO_CUSTO), vale também para as contas filhas; 0 = todos',
  `CENTRO_CUSTO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'centro_custo.CODIGO (ct_pagar.DEPART); 0 = todos',
  `PROJETO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'projeto.ID_PROJETO (ct_pagar.ID_PROJETO, obra); 0 = todos',
  `NIVEL_MINIMO_ID` INT(11) NOT NULL DEFAULT 0 COMMENT 'alcada_nivel.ID exigido no mínimo; 0 = só pelo valor',
  `ESCALONA` INT(11) NOT NULL DEFAULT 0 COMMENT 'Sobe este número de níveis acima do exigido',
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_ALCADA_REGRA_FILIAL` (`FILIAL`, `ATIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: regras de nível de alçada do contas a pagar';

-- 3. Aprovadores ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `alcada_aprovador` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `NIVEL_ID` INT(11) NOT NULL COMMENT 'alcada_nivel.ID',
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL; 0 = todas',
  `CENTRO_CUSTO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'centro_custo.CODIGO; 0 = todos',
  `PROJETO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'projeto.ID_PROJETO; 0 = todos',
  `PLENA` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = decide sozinho até o próprio nível; N = compartilhada (só o próprio passo)',
  `VIGENCIA_INI` DATE NOT NULL,
  `VIGENCIA_FIM` DATE DEFAULT NULL COMMENT 'NULL = sem fim',
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_ALCADA_APROVADOR_NIVEL` (`NIVEL_ID`, `FILIAL`),
  KEY `IX_ALCADA_APROVADOR_USUARIO` (`USUARIO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: aprovadores por nível de alçada';

-- 4. Substitutos ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `alcada_substituto` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `TITULAR_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO do aprovador afastado',
  `SUBSTITUTO_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO de quem assume a fila',
  `INICIO` DATE NOT NULL,
  `FIM` DATE NOT NULL,
  `MOTIVO` VARCHAR(200) NOT NULL DEFAULT '',
  `CANCELADO` CHAR(1) NOT NULL DEFAULT 'N',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_ALCADA_SUBSTITUTO_TITULAR` (`TITULAR_ID`, `INICIO`, `FIM`),
  KEY `IX_ALCADA_SUBSTITUTO_SUBSTITUTO` (`SUBSTITUTO_ID`, `INICIO`, `FIM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: substitutos de aprovadores afastados';

-- 5. Título na aprovação ----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `aprovacao_titulo` (
  `PAGAR_ID` INT(10) NOT NULL COMMENT 'ct_pagar.CODIGO',
  `FILIAL` INT(10) NOT NULL DEFAULT 0,
  `SITUACAO` VARCHAR(2) NOT NULL DEFAULT 'A' COMMENT 'A a aprovar, P pendente, R reprovado, AP autorizado a pagar, X fora da aprovação (agrupado)',
  `REABRIR` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = o motor precisa (re)montar a cadeia (título novo ou alterado)',
  `CICLO` INT(11) NOT NULL DEFAULT 0 COMMENT 'Cada (re)abertura monta uma cadeia nova',
  `NIVEL_EXIGIDO_ID` INT(11) NOT NULL DEFAULT 0 COMMENT 'alcada_nivel.ID exigido',
  `ETAPA_ATUAL` INT(11) NOT NULL DEFAULT 0 COMMENT 'aprovacao_etapa.ID aguardando decisão; 0 = nenhuma',
  `PRAZO_SLA` DATETIME DEFAULT NULL COMMENT 'Prazo para a etapa atual decidir',
  `SEM_APROVADOR` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = o nível exigido não tem aprovador vigente para o título',
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'Retrato do título na montagem da cadeia',
  `FORNECEDOR` INT(10) NOT NULL DEFAULT 0,
  `PLANO_ID` INT(10) NOT NULL DEFAULT 0,
  `CENTRO_CUSTO_ID` INT(10) NOT NULL DEFAULT 0,
  `PROJETO_ID` INT(10) NOT NULL DEFAULT 0,
  `DADOS_BANCARIOS_HASH` CHAR(64) NOT NULL DEFAULT '' COMMENT 'SHA-256 dos dados bancários do fornecedor na montagem',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  `AUTORIZADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`PAGAR_ID`),
  KEY `IX_APROVACAO_TITULO_SITUACAO` (`SITUACAO`, `FILIAL`),
  KEY `IX_APROVACAO_TITULO_REABRIR` (`REABRIR`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: títulos a pagar na aprovação por alçada';

-- 6. Cadeia de aprovação ----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `aprovacao_etapa` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `PAGAR_ID` INT(10) NOT NULL,
  `CICLO` INT(11) NOT NULL DEFAULT 1,
  `ORDEM` INT(11) NOT NULL COMMENT 'Ordem do nível na cadeia',
  `NIVEL_ID` INT(11) NOT NULL,
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A aguardando, S aprovado, R reprovado, D dispensado (sem aprovador / plena acima), C cancelado (reabertura)',
  `DECIDIDO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO',
  `DECIDIDO_EM` DATETIME DEFAULT NULL,
  `INICIO` DATETIME DEFAULT NULL COMMENT 'Quando a etapa passou a aguardar decisão',
  PRIMARY KEY (`ID`),
  KEY `IX_APROVACAO_ETAPA_TITULO` (`PAGAR_ID`, `CICLO`, `ORDEM`),
  KEY `IX_APROVACAO_ETAPA_NIVEL` (`NIVEL_ID`, `SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: cadeia de aprovação de cada título a pagar';

-- 7. Trilha (só inclusão) ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `aprovacao_trilha` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `PAGAR_ID` INT(10) NOT NULL,
  `CICLO` INT(11) NOT NULL DEFAULT 0,
  `ACAO` VARCHAR(20) NOT NULL COMMENT 'ENTRADA, CADEIA, APROVOU, REPROVOU, PENDENTE, RESPONDEU, DESFEZ, REABERTO, AUTORIZADO, DISPENSADO, FORA, SUBSTITUTO...',
  `NIVEL_ID` INT(11) NOT NULL DEFAULT 0,
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO; 0 = sistema',
  `TITULAR_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'Aprovador titular quando quem decidiu foi o substituto',
  `ORIGEM` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'WEB, APP, SISTEMA, DESKTOP',
  `DISPOSITIVO` VARCHAR(120) NOT NULL DEFAULT '',
  `IP` VARCHAR(45) NOT NULL DEFAULT '',
  `DATA_HORA` DATETIME NOT NULL,
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'Valor do título no instante da ação',
  `FORNECEDOR` INT(10) NOT NULL DEFAULT 0 COMMENT 'Favorecido no instante da ação',
  `FORNECEDOR_NOME` VARCHAR(120) NOT NULL DEFAULT '',
  `MOTIVO` VARCHAR(1000) NOT NULL DEFAULT '',
  `DETALHE` TEXT COMMENT 'JSON com dados da ação (cadeia, nível exigido, campos alterados...)',
  `ASSINATURA` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Prova da assinatura por PIN/biometria (etapa 3)',
  `HASH_ANTERIOR` CHAR(64) NOT NULL DEFAULT '',
  `HASH` CHAR(64) NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_APROVACAO_TRILHA_TITULO` (`PAGAR_ID`, `ID`),
  KEY `IX_APROVACAO_TRILHA_USUARIO` (`USUARIO_ID`, `DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: trilha de auditoria da aprovação por alçada (só inclusão)';

-- 8. Pendências -------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `aprovacao_pendencia` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `PAGAR_ID` INT(10) NOT NULL,
  `ETAPA_ID` INT(11) NOT NULL DEFAULT 0,
  `CRIADO_POR` INT(10) NOT NULL,
  `CRIADO_EM` DATETIME NOT NULL,
  `DUVIDA` VARCHAR(1000) NOT NULL,
  `DESTINATARIO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Financeiro, Comprador, Fiscal, Engenharia ou U:<usuário>',
  `DESTINATARIO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO quando é uma pessoa',
  `PRAZO` DATETIME NOT NULL,
  `RESPOSTA` VARCHAR(1000) NOT NULL DEFAULT '',
  `RESPONDIDO_POR` INT(10) NOT NULL DEFAULT 0,
  `RESPONDIDO_EM` DATETIME DEFAULT NULL,
  `ALERTADO_EM` DATETIME DEFAULT NULL COMMENT 'Último alerta de prazo vencido',
  PRIMARY KEY (`ID`),
  KEY `IX_APROVACAO_PENDENCIA_TITULO` (`PAGAR_ID`),
  KEY `IX_APROVACAO_PENDENCIA_ABERTA` (`RESPONDIDO_EM`, `PRAZO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: dúvidas (pendente) da aprovação por alçada';

-- 9. Motivos de reprovação --------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `motivo_reprovacao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` VARCHAR(100) NOT NULL,
  `ORDEM` INT(11) NOT NULL DEFAULT 0,
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'S',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_MOTIVO_REPROVACAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: motivos de reprovação de títulos a pagar';

INSERT IGNORE INTO `motivo_reprovacao` (`DESCRICAO`, `ORDEM`) VALUES
  ('Divergência de valor', 1), ('Falta documento fiscal', 2), ('Serviço não executado', 3),
  ('Fornecedor incorreto', 4), ('Fora do orçamento', 5), ('Outro', 99);

-- 10. Parâmetros por empresa (empresa_parametros, tabela só do SAX Web) -----------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'alcada_ativa');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `alcada_ativa` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''Contas a pagar: S = títulos passam pela aprovação por alçada''',
  'SELECT ''alcada_ativa já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'alcada_data_corte');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `alcada_data_corte` DATE DEFAULT NULL COMMENT ''Alçadas: só títulos lançados a partir desta data entram na aprovação''',
  'SELECT ''alcada_data_corte já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'alcada_documento_ausente');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `alcada_documento_ausente` CHAR(1) NOT NULL DEFAULT ''J'' COMMENT ''Alçadas: título sem documento fiscal: B = bloqueia a aprovação, J = exige justificativa''',
  'SELECT ''alcada_documento_ausente já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'alcada_prazo_pendente_horas');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `alcada_prazo_pendente_horas` INT(11) NOT NULL DEFAULT 24 COMMENT ''Alçadas: prazo padrão de retorno de uma dúvida (pendente), em horas''',
  'SELECT ''alcada_prazo_pendente_horas já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 11. Gatilhos --------------------------------------------------------------------------------------------------
-- Os gatilhos de ct_pagar (entrada no motor, trava da liberação e da baixa, reabertura) ficam em
-- script_ct_pagar_gatilhos.sql, junto com as travas do pagamento por remessa (o MySQL 5.6 aceita um gatilho por
-- momento/evento): rode-o depois deste e do script_pagamento_remessa.sql. Aqui ficam só os da trilha.
DROP TRIGGER IF EXISTS `aprovacao_trilha_bu`;
DROP TRIGGER IF EXISTS `aprovacao_trilha_bd`;

DELIMITER $$

CREATE TRIGGER `aprovacao_trilha_bu` BEFORE UPDATE ON `aprovacao_trilha` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A trilha de aprovação não pode ser alterada.';
END$$

CREATE TRIGGER `aprovacao_trilha_bd` BEFORE DELETE ON `aprovacao_trilha` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A trilha de aprovação não pode ser excluída.';
END$$

DELIMITER ;

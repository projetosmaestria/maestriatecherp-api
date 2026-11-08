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
--  11. Gatilhos              ct_pagar (entrada no motor, trava da liberação e da baixa, reabertura) e
--                            aprovacao_trilha (sem UPDATE/DELETE)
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
-- Para se ct_pagar já tiver gatilho de outra origem nos momentos usados aqui (o MySQL 5.6 aceita um por momento/evento)
SET @outro := (SELECT GROUP_CONCAT(TRIGGER_NAME) FROM information_schema.TRIGGERS
                WHERE EVENT_OBJECT_SCHEMA = '${DB_PREFIX}_financeiro' AND EVENT_OBJECT_TABLE = 'ct_pagar'
                  AND CONCAT(ACTION_TIMING, ' ', EVENT_MANIPULATION) IN ('BEFORE INSERT', 'AFTER INSERT', 'BEFORE UPDATE')
                  AND TRIGGER_NAME NOT IN ('alcada_ct_pagar_bi', 'alcada_ct_pagar_ai', 'alcada_ct_pagar_bu'));
SET @sql := IF(@outro IS NULL, 'SELECT ''ct_pagar sem gatilhos de outra origem'' AS aviso',
  CONCAT('SIGNAL SQLSTATE ''45000'' SET MESSAGE_TEXT = ''ct_pagar já tem gatilho de outra origem: ', @outro, ''''));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

DROP TRIGGER IF EXISTS `alcada_ct_pagar_bi`;
DROP TRIGGER IF EXISTS `alcada_ct_pagar_ai`;
DROP TRIGGER IF EXISTS `alcada_ct_pagar_bu`;
DROP TRIGGER IF EXISTS `aprovacao_trilha_bu`;
DROP TRIGGER IF EXISTS `aprovacao_trilha_bd`;

DELIMITER $$

-- Título novo em aberto (sem provisão, sem agrupamento) de empresa com a alçada ativa, a partir da data de corte:
-- nasce sem liberação (BEFORE) e entra no motor para montar a cadeia (AFTER, quando o código já existe).
-- Título que já nasce pago (conciliação, conciliadora) fica fora da alçada. Com @alcada_motor = 1 quem grava decide.
CREATE TRIGGER `alcada_ct_pagar_bi` BEFORE INSERT ON `ct_pagar` FOR EACH ROW
BEGIN
  IF IFNULL(@alcada_motor, 0) = 0 AND NEW.VALOR_PAGO = 0 AND NEW.PROVISAO <> 'S' AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    SET NEW.LIBERADO_PAGAMENTO = 'N';
  END IF;
END$$

CREATE TRIGGER `alcada_ct_pagar_ai` AFTER INSERT ON `ct_pagar` FOR EACH ROW
BEGIN
  -- Com @alcada_motor = 1 (ex.: restante da baixa parcial de título autorizado) quem grava decide a aprovação
  IF IFNULL(@alcada_motor, 0) = 0 AND NEW.VALOR_PAGO = 0 AND NEW.PROVISAO <> 'S' AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    INSERT IGNORE INTO `aprovacao_titulo` (`PAGAR_ID`, `FILIAL`, `SITUACAO`, `REABRIR`, `VALOR`, `FORNECEDOR`, `CRIADO_EM`, `ATUALIZADO_EM`)
    VALUES (NEW.CODIGO, NEW.FILIAL, 'A', 'S', NEW.VALOR, NEW.FORNECEDOR, NOW(), NOW());
  END IF;
END$$

-- Título na aprovação: (1) provisão que vira título entra no motor; (2) agrupado sai da fila e volta se o
-- agrupamento for desfeito; (3) valor, fornecedor, plano, centro de custo, projeto ou empresa alterados reabrem a
-- aprovação; (4) a liberação só é gravada pelo motor; (5) a baixa só depois de autorizado (AP).
-- A conexão do motor (SAX Web) marca @alcada_motor = 1 e grava a liberação; as conferências 3 a 5 não valem para ela.
CREATE TRIGGER `alcada_ct_pagar_bu` BEFORE UPDATE ON `ct_pagar` FOR EACH ROW
BEGIN
  DECLARE v_sit VARCHAR(2);
  DECLARE v_motor INT DEFAULT IFNULL(@alcada_motor, 0);
  SET v_sit = (SELECT `SITUACAO` FROM `aprovacao_titulo` WHERE `PAGAR_ID` = OLD.CODIGO);

  IF v_sit IS NULL AND OLD.PROVISAO = 'S' AND NEW.PROVISAO <> 'S' AND NEW.VALOR_PAGO = 0 AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    INSERT IGNORE INTO `aprovacao_titulo` (`PAGAR_ID`, `FILIAL`, `SITUACAO`, `REABRIR`, `VALOR`, `FORNECEDOR`, `CRIADO_EM`, `ATUALIZADO_EM`)
    VALUES (OLD.CODIGO, NEW.FILIAL, 'A', 'S', NEW.VALOR, NEW.FORNECEDOR, NOW(), NOW());
    SET NEW.LIBERADO_PAGAMENTO = 'N';
    SET v_sit = 'A';
  END IF;

  IF v_sit IS NOT NULL THEN
    IF NEW.AGRUP_DESTINO <> 0 AND OLD.AGRUP_DESTINO = 0 THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'X', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET v_sit = 'X';
    ELSEIF NEW.AGRUP_DESTINO = 0 AND OLD.AGRUP_DESTINO <> 0 AND v_sit = 'X' THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'A', `REABRIR` = 'S', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET NEW.LIBERADO_PAGAMENTO = 'N';
      SET v_sit = 'A';
    END IF;
  END IF;

  IF v_sit IS NOT NULL AND v_sit <> 'X' AND v_motor = 0 THEN
    IF OLD.VALOR_PAGO = 0 AND NEW.VALOR_PAGO = 0
       AND (NEW.VALOR <> OLD.VALOR OR NEW.FORNECEDOR <> OLD.FORNECEDOR OR NEW.CENTRO_CUSTO <> OLD.CENTRO_CUSTO
            OR NEW.DEPART <> OLD.DEPART OR IFNULL(NEW.ID_PROJETO, 0) <> IFNULL(OLD.ID_PROJETO, 0) OR NEW.FILIAL <> OLD.FILIAL) THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'A', `REABRIR` = 'S', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET NEW.LIBERADO_PAGAMENTO = 'N';
      SET v_sit = 'A';
    END IF;
    IF NEW.LIBERADO_PAGAMENTO = 'S' AND OLD.LIBERADO_PAGAMENTO <> 'S' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título com aprovação por alçada: a liberação é feita pela cadeia de aprovação.';
    END IF;
    IF v_sit <> 'AP' AND (NEW.VALOR_PAGO > OLD.VALOR_PAGO OR (NEW.COD_CAIXA <> OLD.COD_CAIXA AND NEW.COD_CAIXA <> 0)) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título aguardando aprovação por alçada: a baixa só é permitida depois da cadeia concluída.';
    END IF;
  END IF;
END$$

CREATE TRIGGER `aprovacao_trilha_bu` BEFORE UPDATE ON `aprovacao_trilha` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A trilha de aprovação não pode ser alterada.';
END$$

CREATE TRIGGER `aprovacao_trilha_bd` BEFORE DELETE ON `aprovacao_trilha` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A trilha de aprovação não pode ser excluída.';
END$$

DELIMITER ;

-- ==============================================================================
-- Meus relatórios: envio agendado por e-mail (etapa 3 do gerador) - 24/12/2026
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Análise e decisões: api/docs/gerador_relatorios/01_analise.md, seção 14
--
--   principal.relatorio_personalizado_agendamento                quando, em que formato e com que respostas enviar
--   principal.relatorio_personalizado_agendamento_destinatario   colaboradores que recebem
--   principal.relatorio_personalizado_agendamento_envio          fila e histórico, apagados em 90 dias
--
-- A permissão 1071.07 - Agendar envio já foi criada por script_relatorio_personalizado.sql, que roda antes deste.
-- USUARIO_ID = cad_vend.CODIGO (banco público): sem chave estrangeira entre bancos; a API valida.
-- Excluir o relatório apaga os agendamentos dele (ON DELETE CASCADE).
-- Impacto no SAX desktop: nenhum (ele não lê estas tabelas). Reexecutável.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`relatorio_personalizado_agendamento` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `RELATORIO_ID` INT(10) NOT NULL,
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'Quem agendou (cad_vend.CODIGO)',
  `FILIAL` INT(10) NOT NULL COMMENT 'Empresa da conta de e-mail que envia (empresas.FILIAL)',
  `FREQUENCIA` ENUM('DIARIA','SEMANAL','MENSAL') NOT NULL DEFAULT 'MENSAL',
  `DIAS_SEMANA` VARCHAR(13) NULL DEFAULT NULL COMMENT 'Semanal: 0 = domingo a 6 = sabado, separados por virgula',
  `DIA_MES` TINYINT(3) NULL DEFAULT NULL COMMENT 'Mensal: 1 a 31 (mes mais curto usa o ultimo dia)',
  `HORA` CHAR(5) NOT NULL COMMENT 'HH:MM, horario de Brasilia',
  `FORMATO` ENUM('XLSX','CSV','PDF') NOT NULL DEFAULT 'XLSX',
  `RESPOSTAS` MEDIUMTEXT NULL COMMENT 'Periodo e respostas das perguntas do relatorio em JSON',
  `ASSUNTO` VARCHAR(150) NULL DEFAULT NULL COMMENT 'Nulo = nome do relatorio',
  `MENSAGEM` VARCHAR(2000) NULL DEFAULT NULL,
  `ENVIAR_VAZIO` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = envia mesmo sem registros',
  `ATIVO` ENUM('S','N') NOT NULL DEFAULT 'S',
  `MOTIVO_SUSPENSAO` VARCHAR(255) NULL DEFAULT NULL COMMENT 'Preenchido quando a rotina suspende o envio',
  `FALHAS_SEGUIDAS` SMALLINT(5) NOT NULL DEFAULT 0,
  `PROXIMO_ENVIO` DATETIME NULL DEFAULT NULL COMMENT 'Nulo = pausado',
  `DATA_CADASTRO` DATETIME NOT NULL,
  `DATA_ALTERACAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_RELATORIO_AGENDAMENTO_RELATORIO` (`RELATORIO_ID`),
  KEY `IDX_RELATORIO_AGENDAMENTO_PROXIMO` (`ATIVO`, `PROXIMO_ENVIO`),
  CONSTRAINT `FK_RELATORIO_AGENDAMENTO_RELATORIO` FOREIGN KEY (`RELATORIO_ID`)
    REFERENCES `relatorio_personalizado` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Gerador de relatorios do SAX Web: envios agendados';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`relatorio_personalizado_agendamento_destinatario` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `AGENDAMENTO_ID` INT(10) NOT NULL,
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'Colaborador que recebe (cad_vend.CODIGO)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_RELATORIO_DESTINATARIO` (`AGENDAMENTO_ID`, `USUARIO_ID`),
  CONSTRAINT `FK_RELATORIO_DESTINATARIO_AGENDAMENTO` FOREIGN KEY (`AGENDAMENTO_ID`)
    REFERENCES `relatorio_personalizado_agendamento` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Gerador de relatorios do SAX Web: destinatarios dos envios';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`relatorio_personalizado_agendamento_envio` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `AGENDAMENTO_ID` INT(10) NOT NULL,
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'Destinatario (cad_vend.CODIGO)',
  `PREVISTO` DATETIME NOT NULL COMMENT 'Horario do envio, que com o destinatario, impede envio em dobro',
  `ORIGEM` ENUM('AGENDADO','MANUAL') NOT NULL DEFAULT 'AGENDADO',
  `SITUACAO` ENUM('PENDENTE','ENVIANDO','ENVIADO','VAZIO','SEM_ACESSO','ERRO') NOT NULL DEFAULT 'PENDENTE',
  `TENTATIVAS` TINYINT(3) NOT NULL DEFAULT 0,
  `PROXIMA_TENTATIVA` DATETIME NOT NULL COMMENT 'Enviando: quando a tentativa e dada como interrompida',
  `LINHAS` INT(10) NOT NULL DEFAULT 0,
  `ERRO` VARCHAR(500) NULL DEFAULT NULL,
  `DATA_ENVIO` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_RELATORIO_ENVIO` (`AGENDAMENTO_ID`, `PREVISTO`, `USUARIO_ID`),
  KEY `IDX_RELATORIO_ENVIO_FILA` (`SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IDX_RELATORIO_ENVIO_PREVISTO` (`PREVISTO`),
  CONSTRAINT `FK_RELATORIO_ENVIO_AGENDAMENTO` FOREIGN KEY (`AGENDAMENTO_ID`)
    REFERENCES `relatorio_personalizado_agendamento` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Gerador de relatorios do SAX Web: fila e historico dos envios';

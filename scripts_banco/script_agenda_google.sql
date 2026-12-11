-- ==============================================================================
-- Agenda: Google Agenda (etapa 2 da Agenda com Google e link de agendamento, 09/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Decisões: api/docs/agenda/README.md. Depende de script_agenda_link.sql (índice da agenda).
--
--   1. agenda_google_conta (principal)   NOVA: a conta Google de cada colaborador, com os acessos do OAuth cifrados
--                                        (AES-256-GCM com a chave GOOGLE_AGENDA_CHAVE do .env da API, nunca no banco)
--   2. agenda_google_evento (principal)  NOVA: par linha da agenda × evento no Google, com a assinatura do que foi
--                                        enviado (só regrava o que mudou) e o link do Google Meet
--
-- A integração é ativada por empresa na Loja de integrações (integracao_empresa, chave google_agenda): este script
-- não ativa nada.
-- Impacto no SAX desktop: nenhum (o desktop não lê as tabelas novas). agenda_google_evento.AGENDA_ID não tem chave
-- estrangeira: o desktop exclui compromissos sem saber do Google; a sincronização percebe a linha que sumiu e apaga o
-- evento no Google.
-- Reexecutável (CREATE TABLE IF NOT EXISTS).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Conta Google de cada colaborador -----------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`agenda_google_conta` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Colaborador (cad_vend.CODIGO) dono da agenda ligada ao Google',
  `EMAIL` varchar(150) NOT NULL DEFAULT '' COMMENT 'Conta Google autorizada',
  `ACESSO_CIFRADO` text COMMENT 'Access token cifrado (AES-256-GCM, chave fora do banco)',
  `RENOVACAO_CIFRADA` text COMMENT 'Refresh token cifrado (AES-256-GCM, chave fora do banco)',
  `EXPIRA_EM` datetime DEFAULT NULL COMMENT 'Vencimento do access token (horário de Brasília)',
  `ESCOPOS` varchar(500) NOT NULL DEFAULT '' COMMENT 'Permissões concedidas no Google',
  `SITUACAO` char(1) NOT NULL DEFAULT 'C' COMMENT 'C conectada, E conectar de novo (autorização expirada ou revogada), D desconectada',
  `ERRO` varchar(500) DEFAULT NULL COMMENT 'Último erro da sincronização',
  `ULTIMA_SINCRONIZACAO` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_AGENDA_GOOGLE_CONTA_COLABORADOR` (`COLABORADOR_ID`),
  KEY `IDX_AGENDA_GOOGLE_CONTA_SITUACAO` (`SITUACAO`),
  CONSTRAINT `FK_AGENDA_GOOGLE_CONTA_COLABORADOR` FOREIGN KEY (`COLABORADOR_ID`) REFERENCES `${DB_PREFIX}_publico`.`cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: conta Google de cada colaborador (SAX Web)';

-- 2. Eventos enviados ao Google -----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`agenda_google_evento` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONTA_ID` int(11) NOT NULL COMMENT 'agenda_google_conta.ID',
  `AGENDA_ID` int(11) NOT NULL COMMENT 'Linha da agenda (agenda.ID_AGENDA) do colaborador; sem chave estrangeira (o desktop exclui sem avisar)',
  `GOOGLE_ID` varchar(1024) NOT NULL COMMENT 'Id do evento no calendário principal do Google',
  `ASSINATURA` char(64) NOT NULL DEFAULT '' COMMENT 'SHA-256 do que foi enviado (só regrava quando muda)',
  `MEET` varchar(255) DEFAULT NULL COMMENT 'Link do Google Meet criado para a reunião (pedidos aceitos pelo link)',
  `DATA_SINCRONIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_AGENDA_GOOGLE_EVENTO` (`CONTA_ID`, `AGENDA_ID`),
  KEY `IDX_AGENDA_GOOGLE_EVENTO_AGENDA` (`AGENDA_ID`),
  CONSTRAINT `FK_AGENDA_GOOGLE_EVENTO_CONTA` FOREIGN KEY (`CONTA_ID`) REFERENCES `agenda_google_conta` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Agenda: compromissos do SAX enviados ao Google Agenda (SAX Web)';

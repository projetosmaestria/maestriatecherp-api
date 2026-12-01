-- ==============================================================================
-- Aprovação de contas a pagar por alçadas, etapa 3: aparelhos do aplicativo (PIN e push) e códigos de uso único
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   principal.app_dispositivo     aparelho do usuário no aplicativo: identificador, nome, plataforma, token de push
--                                 (FCM), hash do PIN de assinatura (scrypt + sal), tentativas e bloqueio
--   financeiro.aprovacao_desafio  código de uso único para assinar uma decisão (ação + títulos), válido por 2 minutos
--
-- Só tabelas do SAX Web: nenhum impacto no desktop. Rodar depois do script_alcadas_pagar_etapa2.sql. Reexecutável.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `app_dispositivo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `DISPOSITIVO_ID` VARCHAR(64) NOT NULL COMMENT 'Identificador gerado pelo aplicativo na instalação',
  `NOME` VARCHAR(120) NOT NULL DEFAULT '' COMMENT 'Modelo do aparelho',
  `PLATAFORMA` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'android, ios',
  `PUSH_TOKEN` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Token do Firebase Cloud Messaging; vazio = sem push',
  `PIN_HASH` VARCHAR(128) NOT NULL DEFAULT '' COMMENT 'scrypt do PIN de assinatura (hex); vazio = sem PIN',
  `PIN_SAL` VARCHAR(32) NOT NULL DEFAULT '',
  `TENTATIVAS` INT(11) NOT NULL DEFAULT 0 COMMENT 'PIN errado seguidos',
  `BLOQUEADO_ATE` DATETIME DEFAULT NULL,
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ULTIMO_USO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_APP_DISPOSITIVO` (`USUARIO_ID`, `DISPOSITIVO_ID`),
  KEY `IX_APP_DISPOSITIVO_PUSH` (`USUARIO_ID`, `ATIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: aparelhos do aplicativo (PIN de assinatura e push)';

USE `${DB_PREFIX}_financeiro`;

CREATE TABLE IF NOT EXISTS `aprovacao_desafio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` INT(10) NOT NULL,
  `DISPOSITIVO_ID` VARCHAR(64) NOT NULL,
  `NONCE` CHAR(64) NOT NULL COMMENT 'Código aleatório (hex)',
  `ACAO` VARCHAR(20) NOT NULL COMMENT 'aprovar, reprovar, pendente, lote',
  `TITULOS` VARCHAR(2000) NOT NULL COMMENT 'Códigos dos títulos, separados por vírgula',
  `CRIADO_EM` DATETIME NOT NULL,
  `EXPIRA_EM` DATETIME NOT NULL,
  `USADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_APROVACAO_DESAFIO_USUARIO` (`USUARIO_ID`, `CRIADO_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: códigos de uso único da assinatura das decisões (aplicativo)';

-- ==============================================================================
-- Log de alterações dos cadastros feitas pelo SAX Web (auditoria)
-- Banco Alvo: MySQL 5.6+ (${DB_PREFIX}_xlog) — substitua ${DB_PREFIX} pelo prefixo do cliente
--
-- Cada linha registra quem (usuário de cad_vend), quando, de onde (IP) e o que foi feito
-- (I = inclusão, A = alteração, E = exclusão) em um registro, com a lista campo a campo
-- do que mudou em ALTERACOES (JSON: [{"campo","rotulo","de","para"}]).
-- Gravada pela API em utils/auditoria.js; um resumo também vai para a tabela `log`.
-- ==============================================================================

USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `log_alteracao` (
  `ID` BIGINT(20) NOT NULL AUTO_INCREMENT,
  `DATA_HORA` DATETIME NOT NULL,
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'Código do usuário (cad_vend.CODIGO)',
  `APELIDO` VARCHAR(20) NOT NULL DEFAULT '' COMMENT 'Apelido do usuário no momento da ação',
  `ORIGEM` VARCHAR(20) NOT NULL DEFAULT 'SAXWEB',
  `IP` VARCHAR(45) DEFAULT NULL,
  `TABELA` VARCHAR(64) NOT NULL COMMENT 'Tabela principal do cadastro (ex.: cad_forn, cad_status)',
  `REGISTRO_ID` VARCHAR(50) NOT NULL COMMENT 'Código do registro alterado',
  `ACAO` ENUM('I','A','E') NOT NULL COMMENT 'I = inclusão, A = alteração, E = exclusão',
  `RESUMO` VARCHAR(255) NOT NULL DEFAULT '',
  `ALTERACOES` MEDIUMTEXT COMMENT 'JSON: [{"campo","rotulo","de","para"}]',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_ALTERACAO_REGISTRO` (`TABELA`, `REGISTRO_ID`, `DATA_HORA`),
  KEY `IDX_LOG_ALTERACAO_USUARIO` (`USUARIO_ID`, `DATA_HORA`),
  KEY `IDX_LOG_ALTERACAO_DATA` (`DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Log de alterações dos cadastros (SAX Web)';

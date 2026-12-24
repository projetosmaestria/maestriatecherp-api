-- ==============================================================================
-- Regras de imposto com vigência e aprovação (docs/contador/01_decisoes.md, etapa 4)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad). Reexecutável.
--
-- ${DB_PREFIX}_principal.regra_imposto_alteracao: a alteração de regra que ainda não vale (data futura ou à espera de
-- aprovação) e o histórico das que já foram aplicadas, recusadas ou canceladas. Na data, a API grava a regra nas tabelas
-- de sempre. Sem chave estrangeira: REGRA_ID aponta para a tabela do IMPOSTO, em bancos diferentes.
-- PENDENTE_CHAVE (IMPOSTO:REGRA_ID, nula depois de concluída) garante uma alteração pendente por regra.
--
-- Sem o script, as regras continuam sendo gravadas na hora, com a simulação; programar e aprovar ficam indisponíveis.
-- Impacto no SAX desktop: nenhum (tabela que ele não lê nem grava; as tabelas de regra não mudam). Não altera dados.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `regra_imposto_alteracao` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `IMPOSTO` ENUM('ICMS','CFOP','IPI_II','PIS_COFINS','IBS_CBS','FCP','ISS','CONTRIB_PREV','CTE_ICMS','CTE_PIS_COFINS') NOT NULL,
  `REGRA_ID` INT(10) NULL DEFAULT NULL COMMENT 'Codigo na tabela de regras do imposto, nulo = regra nova ainda nao aplicada',
  `PENDENTE_CHAVE` VARCHAR(40) NULL DEFAULT NULL COMMENT 'IMPOSTO:REGRA_ID enquanto pendente (uma por regra)',
  `DESCRICAO` VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Descricao da regra',
  `DADOS` MEDIUMTEXT NOT NULL COMMENT 'JSON: a regra como a tela mandou e o texto do log',
  `DADOS_ANTES` MEDIUMTEXT NULL COMMENT 'JSON: a regra como estava, para nao gravar por cima de outra alteracao',
  `VIGENCIA_INICIO` DATE NOT NULL COMMENT 'Dia em que passa a valer',
  `SITUACAO` ENUM('AGUARDANDO_APROVACAO','PROGRAMADA','APLICADA','RECUSADA','CANCELADA','ERRO') NOT NULL,
  `USUARIO_ID` INT(10) NOT NULL COMMENT 'cad_vend.CODIGO de quem alterou',
  `DATA_CADASTRO` DATETIME NOT NULL,
  `APROVADOR_ID` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO de quem aprovou ou recusou',
  `DATA_APROVACAO` DATETIME NULL DEFAULT NULL,
  `DATA_APLICACAO` DATETIME NULL DEFAULT NULL,
  `MOTIVO` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Da recusa, do cancelamento ou do erro',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_REGRA_IMPOSTO_ALTERACAO_PENDENTE` (`PENDENTE_CHAVE`),
  KEY `IDX_REGRA_IMPOSTO_ALTERACAO_SITUACAO` (`SITUACAO`, `VIGENCIA_INICIO`),
  KEY `IDX_REGRA_IMPOSTO_ALTERACAO_REGRA` (`IMPOSTO`, `REGRA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: alteracoes de regra de imposto programadas ou para aprovar';

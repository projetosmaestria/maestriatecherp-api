-- ==============================================================================
-- Arquivo do recibo do SPED Fiscal e do SPED PIS/COFINS (docs/contador/01_decisoes.md, etapa 5)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad). Reexecutável.
--
-- ${DB_PREFIX}_principal.sped_recibo_arquivo: o arquivo do recibo de entrega (PDF, .rec...), um por arquivo transmitido.
-- GERACAO_ID aponta para sped_geracao ou sped_contrib_geracao, conforme o TIPO: por isso não há chave estrangeira. As
-- gerações não são apagadas pelo sistema.
--
-- Sem o script, tudo funciona, menos anexar o recibo (o número dele continua sendo gravado).
-- Impacto no SAX desktop: nenhum (tabela que ele não lê nem grava). Não altera dados.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `sped_recibo_arquivo` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `TIPO` ENUM('SPED_FISCAL','SPED_PIS_COFINS') NOT NULL,
  `GERACAO_ID` INT(11) NOT NULL COMMENT 'sped_geracao.ID ou sped_contrib_geracao.ID, conforme o TIPO',
  `NOME` VARCHAR(150) NOT NULL COMMENT 'Nome do arquivo enviado',
  `TAMANHO` INT(10) NOT NULL COMMENT 'Bytes',
  `SHA256` CHAR(64) NOT NULL COMMENT 'SHA-256 do arquivo (hexadecimal)',
  `ARQUIVO` MEDIUMBLOB NOT NULL,
  `USUARIO_ID` INT(11) NULL DEFAULT NULL COMMENT 'Quem anexou (cad_vend.CODIGO)',
  `DATA_CADASTRO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_RECIBO_ARQUIVO` (`TIPO`, `GERACAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: arquivo do recibo de entrega do SPED';

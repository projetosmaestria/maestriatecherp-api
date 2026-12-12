-- ==============================================================================
-- SPED Fiscal (EFD ICMS/IPI) leiaute 021 (2027): indicador de benefício por código de ajuste (12/12/2026)
-- Sem chamado: Refatoração: migração do Gerar SPED Fiscal para o SAX Web (etapa 0: desktop para 2027)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   sped_ajuste_beneficio (principal, nova)   um registro por código de ajuste (COD_AJ do C197/D197 ou COD_AJ_APUR do
--                                              E111/E220/1921, tabelas 5.1.1 e 5.3 da UF) com o IND_BENEFICIO que vai
--                                              no arquivo a partir de 01/01/2027 (NT 2026.001, Guia Prático 3.2.4):
--                                              0 não compõe o cálculo; 1, 2 e 3 compõem a repercussão das alíneas a, b e
--                                              c do art. 385, V, da LC 214/2025; 9 compõe repercussão não prevista
--                                              nessas alíneas. Código sem registro na tabela vai como 0.
--
-- Impacto no SAX desktop: Contábil > Gerar SPED Fiscal lê a tabela ao gerar o arquivo (sem a tabela, todos os ajustes
-- vão como 0). Tabela nova, sem chave estrangeira; nenhuma tabela existente é alterada. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_ajuste_beneficio` (
  `COD_AJ` VARCHAR(10) NOT NULL COMMENT 'Codigo do ajuste da apuracao (E111/E220/1921) ou do documento (C197/D197), com a UF',
  `IND_BENEFICIO` CHAR(1) NOT NULL DEFAULT '0' COMMENT '0 nao compoe; 1, 2, 3 alineas a, b, c do art. 385, V, da LC 214/2025; 9 nao prevista nelas',
  `DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Descricao do ajuste para quem consulta a tabela',
  `DATA_ALTERACAO` DATETIME DEFAULT NULL,
  `LIG_ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Usuario que gravou por ultimo',
  PRIMARY KEY (`COD_AJ`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SPED Fiscal: indicador de beneficio (IND_BENEFICIO, leiaute 021) por codigo de ajuste';

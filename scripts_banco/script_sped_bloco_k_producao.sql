-- ==============================================================================
-- SPED Fiscal: producao no bloco K (etapa 4c, entrega 3; 23/12/2026)
-- Sem chamado: Refatoracao: migracao do Gerar SPED Fiscal para o SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras e decisoes: docs/sped_fiscal/bloco_k.md
--
--   sped_estoque_apuracao           LEIAUTE da apuracao e totais das ordens (PRODUCOES e PRODUCOES_FORA)
--   sped_estoque_producao           ordens de producao e montagens do mes (K230), com o motivo das que ficam de fora
--   sped_estoque_consumo            componentes consumidos por dia em cada ordem (K235)
--   sped_estoque_reclassificacao    produto que passou para outro codigo, informado na tela (K220)
--
-- Rodar depois de script_sped_bloco_k.sql e junto com o script_sped_leiaute.sql, ANTES de publicar a API.
--
-- Impacto no SAX desktop: nenhum (tabelas e colunas so do SAX Web). Reexecutavel.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- ADICIONANDO CAMPO LEIAUTE EM SPED_ESTOQUE_APURACAO
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'sped_estoque_apuracao' AND COLUMN_NAME = 'LEIAUTE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`sped_estoque_apuracao` ADD COLUMN `LEIAUTE` ENUM(''SALDOS'',''SIMPLIFICADO'',''COMPLETO'') NOT NULL DEFAULT ''SALDOS'' COMMENT ''Leiaute do bloco K na apuracao (K010)'' AFTER `CORRECOES`',
  'SELECT ''LEIAUTE: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO PRODUCOES EM SPED_ESTOQUE_APURACAO
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'sped_estoque_apuracao' AND COLUMN_NAME = 'PRODUCOES');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`sped_estoque_apuracao` ADD COLUMN `PRODUCOES` INT(11) NOT NULL DEFAULT 0 COMMENT ''Ordens que vao no arquivo (K230)'' AFTER `LEIAUTE`',
  'SELECT ''PRODUCOES: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO PRODUCOES_FORA EM SPED_ESTOQUE_APURACAO
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'sped_estoque_apuracao' AND COLUMN_NAME = 'PRODUCOES_FORA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`sped_estoque_apuracao` ADD COLUMN `PRODUCOES_FORA` INT(11) NOT NULL DEFAULT 0 COMMENT ''Ordens que ficaram de fora, com o motivo'' AFTER `PRODUCOES`',
  'SELECT ''PRODUCOES_FORA: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_estoque_producao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_APURACAO` INT(11) NOT NULL,
  `ORIGEM` ENUM('ORDEM','MONTAGEM') NOT NULL COMMENT 'Ordem de producao ou lote de montagem',
  `DOCUMENTO` VARCHAR(30) NOT NULL COMMENT 'Codigo da ordem, ou LM e o codigo do lote (COD_DOC_OP)',
  `PRODUTO` INT(11) NOT NULL COMMENT 'Produto produzido (cad_prod.CODIGO)',
  `TIPO_ITEM` CHAR(2) NOT NULL DEFAULT '' COMMENT 'TIPO_ITEM do 0200 na apuracao, vazio = fora do bloco K',
  `DATA_INICIO` DATE NOT NULL,
  `DATA_CONCLUSAO` DATE DEFAULT NULL COMMENT 'Nulo = nao concluida ate o fim do mes',
  `QUANTIDADE` DECIMAL(19,6) NOT NULL COMMENT 'Quantidade que entrou no estoque no mes, na unidade base',
  `MOTIVO` ENUM('TIPO_DO_PRODUTO','SEM_ENTRADA','SEM_CONSUMO') DEFAULT NULL COMMENT 'Por que nao vai no arquivo, nulo = vai',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ESTOQUE_PRODUCAO` (`ID_APURACAO`, `DOCUMENTO`, `PRODUTO`),
  KEY `IDX_SPED_ESTOQUE_PRODUCAO_PRODUTO` (`PRODUTO`),
  CONSTRAINT `FK_SPED_ESTOQUE_PRODUCAO_APURACAO` FOREIGN KEY (`ID_APURACAO`) REFERENCES `${DB_PREFIX}_principal`.`sped_estoque_apuracao` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, bloco K: ordens de producao do mes (K230)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_estoque_consumo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_PRODUCAO` INT(11) NOT NULL,
  `DATA` DATE NOT NULL COMMENT 'Saida do estoque (DT_SAIDA)',
  `PRODUTO` INT(11) NOT NULL COMMENT 'Componente (cad_prod.CODIGO)',
  `TIPO_ITEM` CHAR(2) NOT NULL,
  `QUANTIDADE` DECIMAL(19,6) NOT NULL COMMENT 'Consumo na unidade base, com a perda',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ESTOQUE_CONSUMO` (`ID_PRODUCAO`, `DATA`, `PRODUTO`),
  KEY `IDX_SPED_ESTOQUE_CONSUMO_PRODUTO` (`PRODUTO`),
  CONSTRAINT `FK_SPED_ESTOQUE_CONSUMO_PRODUCAO` FOREIGN KEY (`ID_PRODUCAO`) REFERENCES `${DB_PREFIX}_principal`.`sped_estoque_producao` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, bloco K: componentes consumidos em cada ordem (K235)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_estoque_reclassificacao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_APURACAO` INT(11) NOT NULL,
  `DATA` DATE NOT NULL,
  `PRODUTO_ORIGEM` INT(11) NOT NULL COMMENT 'Produto que saiu (cad_prod.CODIGO)',
  `PRODUTO_DESTINO` INT(11) NOT NULL COMMENT 'Produto que entrou (cad_prod.CODIGO)',
  `QUANTIDADE_ORIGEM` DECIMAL(19,6) NOT NULL COMMENT 'Na unidade base do produto que saiu',
  `QUANTIDADE_DESTINO` DECIMAL(19,6) NOT NULL COMMENT 'Na unidade base do produto que entrou',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem informou (cad_vend.CODIGO)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ESTOQUE_RECLASSIFICACAO` (`ID_APURACAO`, `DATA`, `PRODUTO_ORIGEM`, `PRODUTO_DESTINO`),
  KEY `IDX_SPED_ESTOQUE_RECLASSIFICACAO_ORIGEM` (`PRODUTO_ORIGEM`),
  KEY `IDX_SPED_ESTOQUE_RECLASSIFICACAO_DESTINO` (`PRODUTO_DESTINO`),
  CONSTRAINT `FK_SPED_ESTOQUE_RECLASSIFICACAO_APURACAO` FOREIGN KEY (`ID_APURACAO`) REFERENCES `${DB_PREFIX}_principal`.`sped_estoque_apuracao` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, bloco K: reclassificacao de produto em outro codigo (K220)';

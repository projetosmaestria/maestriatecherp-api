-- ==============================================================================
-- Documentos com o contador (docs/contador/01_decisoes.md, etapa 6, entrega 3)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad). Reexecutável.
--
-- Em ${DB_PREFIX}_principal:
--   contador_documento             documentos por empresa, categoria e mês, com validade opcional;
--   contador_arquivo.DOCUMENTO_ID  coluna nova: os arquivos de cada um (a tabela é do script_contador_guias.sql).
--
-- Permissão 1077 - Pendências e documentos: funções novas 04 Enviar documentos, 05 Excluir documentos e 06 Documentos de folha.
-- Os grupos prontos do contador recebem só a 04. A 06 é liberada pessoa a pessoa (dados pessoais).
--
-- Ordem: depois do script_contador_pendencias.sql.
-- Impacto no SAX desktop: nenhum (ele não usa essas tabelas).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `contador_documento` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `CATEGORIA` ENUM('CONTRATO_SOCIAL','CERTIDAO','ALVARA_LICENCA','PROCURACAO','CONTRATO','EXTRATO_BANCARIO','BALANCO_RELATORIO','FOLHA_PAGAMENTO','OUTRO') NOT NULL COMMENT 'FOLHA_PAGAMENTO pede a permissao 1077.06',
  `TITULO` VARCHAR(120) NOT NULL,
  `COMPETENCIA` DATE NULL DEFAULT NULL COMMENT 'Mes do documento (dia 1), nulo = sem mes',
  `VALIDADE` DATE NULL DEFAULT NULL COMMENT 'Nulo = sem validade',
  `OBSERVACAO` VARCHAR(500) NULL DEFAULT NULL,
  `LADO` ENUM('EMPRESA','CONTADOR') NOT NULL COMMENT 'Quem enviou',
  `ID_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CONTADOR_DOCUMENTO_CATEGORIA` (`FILIAL`, `CATEGORIA`, `COMPETENCIA`),
  KEY `IDX_CONTADOR_DOCUMENTO_VALIDADE` (`VALIDADE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: documentos trocados com o contador';

-- Arquivos dos documentos: coluna, índice e chave que faltarem
DELIMITER //
DROP PROCEDURE IF EXISTS `sax_documento_arquivo`//
CREATE PROCEDURE `sax_documento_arquivo`()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contador_arquivo' AND COLUMN_NAME = 'DOCUMENTO_ID') THEN
    ALTER TABLE `contador_arquivo` ADD COLUMN `DOCUMENTO_ID` INT(10) NULL DEFAULT NULL COMMENT 'contador_documento.ID';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contador_arquivo' AND INDEX_NAME = 'IDX_CONTADOR_ARQUIVO_DOCUMENTO') THEN
    ALTER TABLE `contador_arquivo` ADD INDEX `IDX_CONTADOR_ARQUIVO_DOCUMENTO` (`DOCUMENTO_ID`);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contador_arquivo' AND CONSTRAINT_NAME = 'FK_CONTADOR_ARQUIVO_DOCUMENTO') THEN
    ALTER TABLE `contador_arquivo` ADD CONSTRAINT `FK_CONTADOR_ARQUIVO_DOCUMENTO` FOREIGN KEY (`DOCUMENTO_ID`) REFERENCES `contador_documento` (`ID`) ON DELETE CASCADE;
  END IF;
END//
DELIMITER ;
CALL `sax_documento_arquivo`();
DROP PROCEDURE IF EXISTS `sax_documento_arquivo`;

-- Permissão 1077: funções dos documentos. NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendências e documentos', 'Enviar documentos', '04', '1077.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.04');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendências e documentos', 'Excluir documentos', '05', '1077.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.05');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendências e documentos', 'Documentos de folha', '06', '1077.06', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.06');

-- Grupos prontos do contador (script_acesso_contador.sql): só enviar
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT g.ID, f.ITEM_IDX FROM `${DB_PREFIX}_principal`.`grupo_usuario` g JOIN `${DB_PREFIX}_principal`.`permissoes_funcoes` f ON f.ITEM_IDX = '1077.04' WHERE LOWER(TRIM(g.DESCRICAO)) IN ('contador (consulta)', 'contador (fiscal)') AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);

-- Conferência
SELECT f.ITEM_IDX, f.ITEM, COUNT(p.OPCOES) grupos
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f LEFT JOIN `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p ON p.OPCOES = f.ITEM_IDX
 WHERE f.ITEM_CODIGO = '1077' GROUP BY f.ITEM_IDX, f.ITEM ORDER BY f.ITEM_IDX;

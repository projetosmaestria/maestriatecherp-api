-- ==============================================================================
-- Pendências com o contador (docs/contador/01_decisoes.md, etapa 6, entrega 2)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad). Reexecutável.
--
-- Em ${DB_PREFIX}_principal:
--   contador_pendencia            pedidos entre a empresa e o contador (título, prazo, quem pediu, situação);
--   contador_pendencia_mensagem   a conversa de cada um;
--   contador_arquivo.MENSAGEM_ID  coluna nova: os anexos das mensagens (a tabela é do script_contador_guias.sql).
--
-- Permissão 1077 - Pendências e documentos (01 Consultar, 02 Abrir e responder pendências, 03 Excluir ou cancelar
-- pendências), ao lado da 383. Os grupos prontos do contador recebem as duas primeiras. Os documentos entram na próxima
-- entrega, com as funções seguintes.
--
-- Ordem: depois do script_contador_guias.sql.
-- Impacto no SAX desktop: nenhum (ele não usa essas tabelas).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `contador_pendencia` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `TITULO` VARCHAR(120) NOT NULL,
  `PRAZO` DATE NULL DEFAULT NULL COMMENT 'Nulo = sem prazo',
  `LADO` ENUM('EMPRESA','CONTADOR') NOT NULL COMMENT 'Quem pediu',
  `SITUACAO` ENUM('ABERTA','RESPONDIDA','CONCLUIDA','CANCELADA') NOT NULL DEFAULT 'ABERTA' COMMENT 'ABERTA aguarda o outro lado e RESPONDIDA aguarda quem pediu',
  `MOTIVO` VARCHAR(255) NULL DEFAULT NULL COMMENT 'Motivo do cancelamento',
  `ID_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'Quem abriu (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  `DATA_MOVIMENTO` DATETIME NOT NULL COMMENT 'Ultima mensagem ou mudanca de situacao',
  PRIMARY KEY (`ID`),
  KEY `IDX_CONTADOR_PENDENCIA_SITUACAO` (`FILIAL`, `SITUACAO`),
  KEY `IDX_CONTADOR_PENDENCIA_PRAZO` (`PRAZO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: pendencias entre a empresa e o contador';

CREATE TABLE IF NOT EXISTS `contador_pendencia_mensagem` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `PENDENCIA_ID` INT(10) NOT NULL,
  `LADO` ENUM('EMPRESA','CONTADOR') NOT NULL COMMENT 'Quem escreveu',
  `TEXTO` VARCHAR(2000) NULL DEFAULT NULL COMMENT 'Nulo = so arquivos',
  `ID_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CONTADOR_PENDENCIA_MENSAGEM` (`PENDENCIA_ID`),
  CONSTRAINT `FK_CONTADOR_PENDENCIA_MENSAGEM` FOREIGN KEY (`PENDENCIA_ID`) REFERENCES `contador_pendencia` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: conversa das pendencias com o contador';

-- Anexos das mensagens: coluna, índice e chave que faltarem
DELIMITER //
DROP PROCEDURE IF EXISTS `sax_pendencia_arquivo`//
CREATE PROCEDURE `sax_pendencia_arquivo`()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contador_arquivo' AND COLUMN_NAME = 'MENSAGEM_ID') THEN
    ALTER TABLE `contador_arquivo` ADD COLUMN `MENSAGEM_ID` INT(10) NULL DEFAULT NULL COMMENT 'contador_pendencia_mensagem.ID';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contador_arquivo' AND INDEX_NAME = 'IDX_CONTADOR_ARQUIVO_MENSAGEM') THEN
    ALTER TABLE `contador_arquivo` ADD INDEX `IDX_CONTADOR_ARQUIVO_MENSAGEM` (`MENSAGEM_ID`);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'contador_arquivo' AND CONSTRAINT_NAME = 'FK_CONTADOR_ARQUIVO_MENSAGEM') THEN
    ALTER TABLE `contador_arquivo` ADD CONSTRAINT `FK_CONTADOR_ARQUIVO_MENSAGEM` FOREIGN KEY (`MENSAGEM_ID`) REFERENCES `contador_pendencia_mensagem` (`ID`) ON DELETE CASCADE;
  END IF;
END//
DELIMITER ;
CALL `sax_pendencia_arquivo`();
DROP PROCEDURE IF EXISTS `sax_pendencia_arquivo`;

-- Permissão 1077 - Pendências e documentos
ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1077 - Pendências e documentos'), '1077', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '383' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1077') LIMIT 1;

-- NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendências e documentos', 'Consultar', '01', '1077.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendências e documentos', 'Abrir e responder pendências', '02', '1077.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1077', 'Pendências e documentos', 'Excluir ou cancelar pendências', '03', '1077.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1077.03');

-- Grupos prontos do contador (script_acesso_contador.sql)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT g.ID, f.ITEM_IDX FROM `${DB_PREFIX}_principal`.`grupo_usuario` g JOIN `${DB_PREFIX}_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('1077.01', '1077.02') WHERE LOWER(TRIM(g.DESCRICAO)) IN ('contador (consulta)', 'contador (fiscal)') AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);

-- Conferência
SELECT f.ITEM_IDX, f.ITEM, COUNT(p.OPCOES) grupos
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f LEFT JOIN `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p ON p.OPCOES = f.ITEM_IDX
 WHERE f.ITEM_CODIGO = '1077' GROUP BY f.ITEM_IDX, f.ITEM ORDER BY f.ITEM_IDX;

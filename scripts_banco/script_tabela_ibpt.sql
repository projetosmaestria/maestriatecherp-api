-- ==============================================================================
-- Tabela IBPT (Parâmetros e Configurações > Tabela IBPT) - 24/12/2026
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   publico.ibpt_importacao   tabela nova: UF, versão, vigência, arquivo, quantidades, usuário e data de cada importação do SAX Web
--   permissão 1072 - Tabela IBPT: 01 Consultar, 02 Importar, 03 Relatórios, ao lado da 467 - Importação FEB. Ninguém
--   recebe a permissão: supervisores já têm acesso total.
--
-- A tabela publico.ibpt não muda. Impacto no SAX desktop: nenhum (ele continua lendo e importando a ibpt; quando a troca
-- é feita no desktop, o SAX Web percebe e mostra a vigência como desconhecida).
-- Reexecutável. Rodar depois do script_motoristas_caixas_permissoes.sql (código de permissão com 4 caracteres).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`ibpt_importacao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `UF` CHAR(2) NOT NULL COMMENT 'Estado da tabela importada',
  `VERSAO` VARCHAR(20) NULL DEFAULT NULL COMMENT 'Versao do arquivo do IBPT (ex.: 26.2.A)',
  `VIGENCIA_INICIO` DATE NULL DEFAULT NULL,
  `VIGENCIA_FIM` DATE NULL DEFAULT NULL,
  `CHAVE` VARCHAR(20) NULL DEFAULT NULL COMMENT 'Chave do arquivo do IBPT',
  `FONTE` VARCHAR(60) NULL DEFAULT NULL COMMENT 'Fonte informada no arquivo',
  `ARQUIVO` VARCHAR(150) NOT NULL COMMENT 'Nome do arquivo importado',
  `FORMATO` ENUM('CSV_IBPT','PLANILHA') NOT NULL,
  `QTD_NCM` INT(11) NOT NULL DEFAULT 0,
  `QTD_NBS` INT(11) NOT NULL DEFAULT 0,
  `QTD_SERVICOS` INT(11) NOT NULL DEFAULT 0,
  `PRIMEIRO_ID` INT(11) NULL DEFAULT NULL COMMENT 'Menor ibpt.ID desta importacao, diferente = tabela trocada no SAX desktop depois',
  `USUARIO_ID` INT(11) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_IMPORTACAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Tabela IBPT: importacoes feitas no SAX Web';

USE `${DB_PREFIX}_principal`;

-- PERMISSÃO 1072 - Tabela IBPT
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1072 - Tabela IBPT'), '1072', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '467' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1072') LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1072', 'Tabela IBPT', 'Consultar', '01', '1072.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1072.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1072', 'Tabela IBPT', 'Importar', '02', '1072.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1072.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1072', 'Tabela IBPT', 'Relatórios', '03', '1072.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1072.03');

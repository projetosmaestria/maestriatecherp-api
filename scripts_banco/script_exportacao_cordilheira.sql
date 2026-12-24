-- ==============================================================================
-- Exportação contábil para o Cordilheira (Contábil e Escrita > Exportação) - 24/12/2026
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/contabil/exportacao_cordilheira/01_levantamento.md
--
--   principal.contabil_lote_exportacao          quantidade, total, data e usuário do encerramento (todas aceitam nulo)
--   principal.contabil_lote_exportacao_envio    tabela nova: lançamentos enviados em cada lote (aviso "já enviado no lote X")
--   principal.contabil_lote_exportacao_arquivo  tabela nova: arquivo gerado no SAX Web (gzip), para baixar de novo
--   principal.contabil_lote_mvto                índice pelo lote de exportação
--   principal.contabil_lote                     índice por empresa e data do lançamento
--   principal.empresa_parametros                sigla da empresa e dia no nome do arquivo
--   permissão 1070 - Exportação contábil (Cordilheira): 01 Consultar, 02 Gerar, 03 Excluir, 04 Encerrar, 05 Reabrir, 06 Relatórios,
--   ao lado da 164 - Consulta Lançamentos. Ninguém recebe a permissão: supervisores já têm acesso total.
--
-- Os lotes que já existem ficam abertos, como estão. As tabelas novas não têm chave estrangeira para a de lotes: numa
-- base antiga em MyISAM a criação falharia; a API limpa as linhas ao excluir ou refazer o lote.
-- Impacto no SAX desktop: nenhum no funcionamento. O desktop não respeita o encerramento feito no SAX Web (a tela dele
-- não confere o STATUS ao excluir nem ao gerar de novo).
-- Reexecutável. Rodar depois do script_separacao_caixa_parametros.sql (que cria empresa_parametros).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_exportacao' AND COLUMN_NAME = 'QTD_LANCAMENTOS');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_exportacao` ADD COLUMN `QTD_LANCAMENTOS` INT(11) NULL DEFAULT NULL COMMENT ''SAX Web: lancamentos no arquivo, nulo = gerado no desktop''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_exportacao' AND COLUMN_NAME = 'VALOR_TOTAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_exportacao` ADD COLUMN `VALOR_TOTAL` DECIMAL(15,2) NULL DEFAULT NULL COMMENT ''SAX Web: total do arquivo''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_exportacao' AND COLUMN_NAME = 'DATA_ENCERRAMENTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_exportacao` ADD COLUMN `DATA_ENCERRAMENTO` DATETIME NULL DEFAULT NULL COMMENT ''SAX Web: quando o lote foi encerrado''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_exportacao' AND COLUMN_NAME = 'USUARIO_ENCERRAMENTO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_exportacao` ADD COLUMN `USUARIO_ENCERRAMENTO` INT(11) NULL DEFAULT NULL COMMENT ''SAX Web: quem encerrou (cad_vend.CODIGO)''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cordilheira_sigla');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cordilheira_sigla` VARCHAR(10) NULL DEFAULT NULL COMMENT ''Contabil: sigla da empresa no nome do arquivo do Cordilheira''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'cordilheira_dia_no_nome');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `cordilheira_dia_no_nome` ENUM(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''Contabil: dia e mes no nome do arquivo do Cordilheira''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contabil_lote_exportacao_envio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_LOTE` INT(11) NOT NULL COMMENT 'contabil_lote_exportacao.ID_LOTE',
  `ID_MVTO` INT(11) NOT NULL COMMENT 'contabil_lote_mvto.ID_MVTO enviado no arquivo',
  `ID_LOTE_CONTABIL` INT(11) NOT NULL COMMENT 'contabil_lote.ID_LOTE do lancamento',
  `VALOR` DECIMAL(10,2) NOT NULL DEFAULT 0.00 COMMENT 'Valor enviado',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CONTABIL_LOTE_EXPORTACAO_ENVIO` (`ID_LOTE`, `ID_MVTO`),
  KEY `IDX_CONTABIL_LOTE_EXPORTACAO_ENVIO_MVTO` (`ID_MVTO`),
  KEY `IDX_CONTABIL_LOTE_EXPORTACAO_ENVIO_CONTABIL` (`ID_LOTE_CONTABIL`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Exportacao contabil (Cordilheira): lancamentos enviados em cada lote';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contabil_lote_exportacao_arquivo` (
  `ID_LOTE` INT(11) NOT NULL COMMENT 'contabil_lote_exportacao.ID_LOTE',
  `DATA_GERACAO` DATETIME NOT NULL COMMENT 'Igual a do lote, diferente = lote refeito no desktop depois',
  `CONTEUDO` MEDIUMBLOB NOT NULL COMMENT 'Arquivo gerado, compactado com gzip',
  PRIMARY KEY (`ID_LOTE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Exportacao contabil (Cordilheira): arquivo gerado no SAX Web';

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_mvto' AND INDEX_NAME = 'IDX_CONTABIL_LOTE_MVTO_EXPORTACAO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_mvto` ADD KEY `IDX_CONTABIL_LOTE_MVTO_EXPORTACAO` (`LOTE_EXPORTACAO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote' AND INDEX_NAME = 'IDX_CONTABIL_LOTE_FILIAL_DATA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote` ADD KEY `IDX_CONTABIL_LOTE_FILIAL_DATA` (`FILIAL`, `DATA_LANCAMENTO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contabil_lote_exportacao' AND INDEX_NAME = 'IDX_CONTABIL_LOTE_EXPORTACAO_FILIAL');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_lote_exportacao` ADD KEY `IDX_CONTABIL_LOTE_EXPORTACAO_FILIAL` (`LIG_ID_FILIAL`, `DATA_INICIAL`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- PERMISSÃO 1070 - Exportação contábil (Cordilheira)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1070 - Exportação contábil (Cordilheira)'), '1070', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '164' AND i.modulo_id = 2 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1070') LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportação contábil (Cordilheira)', 'Consultar', '01', '1070.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportação contábil (Cordilheira)', 'Gerar', '02', '1070.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportação contábil (Cordilheira)', 'Excluir', '03', '1070.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.03');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportação contábil (Cordilheira)', 'Encerrar', '04', '1070.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.04');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportação contábil (Cordilheira)', 'Reabrir', '05', '1070.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.05');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1070', 'Exportação contábil (Cordilheira)', 'Relatórios', '06', '1070.06', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1070.06');

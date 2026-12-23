-- ==============================================================================
-- SPED Fiscal: estoque do bloco K (etapa 4c, entrega 2; 22/12/2026)
-- Sem chamado: Refatoracao: migracao do Gerar SPED Fiscal para o SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras e decisoes: docs/sped_fiscal/bloco_k.md
--
--   sped_estoque_apuracao   uma linha por empresa e mes: origem do saldo, situacao e totais
--   sped_estoque_saldo      saldo de cada produto no fim do mes, proprio ou com terceiros (K200)
--   sped_estoque_correcao   diferencas em meses ja transmitidos, informadas no mes da apuracao (K280)
--   empresa_parametros      sped_bloco_k (leiaute do bloco K)
--   cad_prod                TIPO_ITEM_SPED (tipo do item no SPED, vazio = pelo tipo do produto)
--   permissao 1067          Estoque do bloco K (01 Consultar, 02 Apurar, 03 Fechar e reabrir o mes, 04 Relatorios),
--                           ao lado da 398 - CIAP. Ninguem recebe as funcoes.
--
-- Rodar depois de script_motoristas_caixas_permissoes.sql (codigos de 4 digitos) e ANTES de publicar a API.
--
-- Impacto no SAX desktop: nenhum (tabelas novas e uma coluna nova em cad_prod, que aceita nulo; a permissao entra no
-- PERMISSOES.xml e na CONTABIL-TREEVIEW.TRV; sped_efd.k200 nao e usada). Reexecutavel.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_estoque_apuracao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(11) NOT NULL COMMENT 'Empresa (empresas.FILIAL)',
  `ANO` SMALLINT(4) NOT NULL,
  `MES` TINYINT(2) NOT NULL,
  `ORIGEM` ENUM('MOVIMENTOS','INVENTARIO') NOT NULL COMMENT 'Estoque com todos os movimentos ate o fim do mes ou inventario encerrado na mesma data',
  `INVENTARIO` INT(11) DEFAULT NULL COMMENT 'Codigo do inventario (inventarios.CODIGO), so na origem INVENTARIO',
  `SITUACAO` ENUM('ABERTA','FECHADA') NOT NULL DEFAULT 'ABERTA',
  `ITENS` INT(11) NOT NULL DEFAULT 0 COMMENT 'Saldos que vao no arquivo',
  `NEGATIVOS` INT(11) NOT NULL DEFAULT 0 COMMENT 'Saldos negativos, fora do arquivo',
  `TERCEIROS` INT(11) NOT NULL DEFAULT 0 COMMENT 'Saldos com terceiros ou de terceiros que vao no arquivo',
  `CORRECOES` INT(11) NOT NULL DEFAULT 0 COMMENT 'Diferencas encontradas em meses ja transmitidos',
  `AVISOS` TEXT COMMENT 'Pontos a conferir da apuracao (JSON)',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem apurou (cad_vend.CODIGO)',
  `DATA_APURACAO` DATETIME NOT NULL,
  `ID_USUARIO_FECHAMENTO` INT(11) DEFAULT NULL,
  `DATA_FECHAMENTO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ESTOQUE_APURACAO` (`FILIAL`, `ANO`, `MES`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, bloco K: apuracao do estoque do mes por empresa';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_estoque_saldo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_APURACAO` INT(11) NOT NULL,
  `PRODUTO` INT(11) NOT NULL COMMENT 'Produto (cad_prod.CODIGO)',
  `TIPO_ITEM` CHAR(2) NOT NULL COMMENT 'TIPO_ITEM do 0200 na apuracao',
  `TIPO_ESTOQUE` ENUM('PROPRIO','PROPRIO_COM_TERCEIROS','DE_TERCEIROS') NOT NULL COMMENT 'IND_EST do K200: 0, 1 e 2',
  `PARTICIPANTE` VARCHAR(12) NOT NULL DEFAULT '' COMMENT 'C ou F e o codigo do cliente ou fornecedor, vazio no estoque proprio',
  `QUANTIDADE` DECIMAL(19,3) NOT NULL COMMENT 'Saldo na unidade base do produto',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ESTOQUE_SALDO` (`ID_APURACAO`, `PRODUTO`, `TIPO_ESTOQUE`, `PARTICIPANTE`),
  KEY `IDX_SPED_ESTOQUE_SALDO_PRODUTO` (`PRODUTO`),
  CONSTRAINT `FK_SPED_ESTOQUE_SALDO_APURACAO` FOREIGN KEY (`ID_APURACAO`) REFERENCES `${DB_PREFIX}_principal`.`sped_estoque_apuracao` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, bloco K: saldo de cada produto no fim do mes (K200)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_estoque_correcao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_APURACAO` INT(11) NOT NULL COMMENT 'Apuracao do mes em que a correcao e informada',
  `DATA_ESTOQUE` DATE NOT NULL COMMENT 'Fim do mes corrigido (DT_EST do K280)',
  `PRODUTO` INT(11) NOT NULL COMMENT 'Produto (cad_prod.CODIGO)',
  `TIPO_ITEM` CHAR(2) NOT NULL COMMENT 'TIPO_ITEM do 0200 na apuracao',
  `TIPO_ESTOQUE` ENUM('PROPRIO','PROPRIO_COM_TERCEIROS','DE_TERCEIROS') NOT NULL,
  `PARTICIPANTE` VARCHAR(12) NOT NULL DEFAULT '',
  `QUANTIDADE_INFORMADA` DECIMAL(19,3) NOT NULL COMMENT 'Saldo ja transmitido, com as correcoes anteriores',
  `QUANTIDADE_ATUAL` DECIMAL(19,3) NOT NULL COMMENT 'Saldo da mesma data calculado agora',
  `INCLUIR` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = vai no arquivo (K280)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ESTOQUE_CORRECAO` (`ID_APURACAO`, `DATA_ESTOQUE`, `PRODUTO`, `TIPO_ESTOQUE`, `PARTICIPANTE`),
  KEY `IDX_SPED_ESTOQUE_CORRECAO_PRODUTO` (`PRODUTO`),
  CONSTRAINT `FK_SPED_ESTOQUE_CORRECAO_APURACAO` FOREIGN KEY (`ID_APURACAO`) REFERENCES `${DB_PREFIX}_principal`.`sped_estoque_apuracao` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, bloco K: correcao do estoque de meses ja transmitidos (K280)';

-- ADICIONANDO CAMPO SPED_BLOCO_K EM EMPRESA_PARAMETROS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'sped_bloco_k');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `sped_bloco_k` ENUM(''NAO_GERA'',''SALDOS'',''SIMPLIFICADO'',''COMPLETO'') NOT NULL DEFAULT ''NAO_GERA'' COMMENT ''SPED Fiscal: leiaute do bloco K (K010)''',
  'SELECT ''sped_bloco_k: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO TIPO_ITEM_SPED EM CAD_PROD
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'TIPO_ITEM_SPED');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` ADD COLUMN `TIPO_ITEM_SPED` ENUM(''MERCADORIA_PARA_REVENDA'',''MATERIA_PRIMA'',''EMBALAGEM'',''PRODUTO_EM_PROCESSO'',''PRODUTO_ACABADO'',''SUBPRODUTO'',''PRODUTO_INTERMEDIARIO'',''USO_E_CONSUMO'',''ATIVO_IMOBILIZADO'',''OUTROS_INSUMOS'',''OUTRAS'') DEFAULT NULL COMMENT ''Tipo do item no SPED Fiscal (TIPO_ITEM do 0200), nulo = pelo tipo do produto''',
  'SELECT ''TIPO_ITEM_SPED: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- PERMISSAO 1067 - ESTOQUE DO BLOCO K
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1067 - Estoque do bloco K'), '1067', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '398' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1067') LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1067', 'Estoque do bloco K', 'Consultar', '01', '1067.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1067.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1067', 'Estoque do bloco K', 'Apurar', '02', '1067.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1067.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1067', 'Estoque do bloco K', 'Fechar e reabrir o mês', '03', '1067.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1067.03');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1067', 'Estoque do bloco K', 'Relatórios', '04', '1067.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1067.04');

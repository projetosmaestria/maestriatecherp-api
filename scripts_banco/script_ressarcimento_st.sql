-- ==============================================================================
-- Ressarcimento de ICMS ST no SAX Web (etapa 4b do SPED Fiscal, entregas 1 e 2; 22/12/2026)
-- Sem chamado: Refatoracao: Ressarcimento de ICMS ST no SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras e decisoes: docs/sped_fiscal/ressarcimento_st.md
--
--   ressarcimento_st_entrada    compras com ST (destacado, retido, guia ou informado) e a quantidade ja usada no desktop
--   ressarcimento_st_apuracao   uma linha por empresa e mes: metodo da UF, situacao e totais
--   ressarcimento_st_item       itens de saida do mes que dao direito ao ressarcimento
--   ressarcimento_st_consumo    entradas usadas em cada item, com a quantidade e os valores
--   empresa_parametros          ressarcimento_st_saxweb e ressarcimento_st_ajuste_rs
--   permissao 1066              Ressarcimento de ST (01 Consultar, 02 Apurar, 03 Fechar e reabrir o mes, 04 Relatorios),
--                               ao lado da 398 - CIAP. Ninguem recebe as funcoes.
--
-- Rodar depois de script_motoristas_caixas_permissoes.sql (codigos de 4 digitos).
--
-- Impacto no SAX desktop: nenhum (tabelas novas; a permissao entra no PERMISSOES.xml e na CONTABIL-TREEVIEW.TRV; sped_efd.recuperacao_st e recuperacao_mvto so sao lidas). Reexecutavel.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(11) NOT NULL COMMENT 'Empresa (empresas.FILIAL)',
  `ID_NOTA` INT(11) NOT NULL COMMENT 'Nota de compra (cad_nf.CODIGO)',
  `ID_MVTO` INT(11) NOT NULL COMMENT 'Item da nota (mvto_produtos.CODIGO)',
  `ITEM` INT(11) NOT NULL COMMENT 'Numero do item na nota',
  `PRODUTO` INT(11) NOT NULL COMMENT 'Produto (cad_prod.CODIGO)',
  `DATA_ENTRADA` DATE NOT NULL COMMENT 'Data de entrada da nota',
  `QUANTIDADE` DECIMAL(19,7) NOT NULL COMMENT 'Quantidade na unidade base do produto',
  `ORIGEM` ENUM('NOTA','XML','GUIA','INFORMADA','PENDENTE') NOT NULL COMMENT 'De onde veio o ST: destacado na nota, retido lido do XML, guia de recolhimento, informado pelo usuario ou ainda sem valor',
  `RESPONSAVEL` ENUM('REMETENTE_DIRETO','REMETENTE_INDIRETO','PROPRIO_DECLARANTE') NOT NULL COMMENT 'Quem reteve o ST (COD_RESP_RET do C176)',
  `BASE_ICMS` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'Base da operacao propria do fornecedor (total do item)',
  `BASE_ST` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'Base da retencao (total do item)',
  `ALIQUOTA_ST` DECIMAL(6,2) NOT NULL DEFAULT 0 COMMENT 'Aliquota interna do produto na retencao',
  `VALOR_ICMS` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'ICMS proprio da operacao anterior (total do item)',
  `VALOR_ST` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'ICMS ST retido (total do item)',
  `VALOR_FCP_ST` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'FCP retido por ST (total do item)',
  `USADA_DESKTOP` DECIMAL(19,7) NOT NULL DEFAULT 0 COMMENT 'Quantidade ja usada pelo SAX desktop, importada uma vez de recuperacao_st',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem informou os valores (cad_vend.CODIGO)',
  `DATA_ALTERACAO` DATETIME NOT NULL COMMENT 'Ultima gravacao',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_RESSARCIMENTO_ST_ENTRADA_MVTO` (`ID_MVTO`),
  KEY `IDX_RESSARCIMENTO_ST_ENTRADA_PRODUTO` (`FILIAL`, `PRODUTO`, `DATA_ENTRADA`),
  KEY `IDX_RESSARCIMENTO_ST_ENTRADA_NOTA` (`ID_NOTA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Ressarcimento de ICMS ST: compras com ST e o saldo de cada uma';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`ressarcimento_st_apuracao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(11) NOT NULL COMMENT 'Empresa (empresas.FILIAL)',
  `ANO` SMALLINT(4) NOT NULL,
  `MES` TINYINT(2) NOT NULL,
  `UF` CHAR(2) NOT NULL COMMENT 'UF da empresa na apuracao',
  `METODO` ENUM('ULTIMAS_ENTRADAS','MEDIA_PONDERADA') NOT NULL COMMENT 'Regra de calculo da UF',
  `SITUACAO` ENUM('ABERTA','FECHADA') NOT NULL DEFAULT 'ABERTA',
  `DESATUALIZADA` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = um mes anterior mudou, precisa apurar de novo',
  `VALOR_ICMS` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'ICMS proprio a recuperar no mes',
  `VALOR_ST` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'ICMS ST a recuperar no mes',
  `VALOR_FCP_ST` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'FCP ST do mes, fora do total',
  `VALOR_TOTAL` DECIMAL(17,2) NOT NULL DEFAULT 0 COMMENT 'Total a recuperar no mes',
  `ITENS` INT(11) NOT NULL DEFAULT 0 COMMENT 'Itens de saida calculados',
  `PENDENTES` INT(11) NOT NULL DEFAULT 0 COMMENT 'Itens de saida com pendencia',
  `PROTOCOLO` VARCHAR(60) DEFAULT NULL COMMENT 'Protocolo do arquivo da UF (ADRC-ST, DRCST)',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem apurou (cad_vend.CODIGO)',
  `DATA_APURACAO` DATETIME NOT NULL,
  `ID_USUARIO_FECHAMENTO` INT(11) DEFAULT NULL,
  `DATA_FECHAMENTO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_RESSARCIMENTO_ST_APURACAO` (`FILIAL`, `ANO`, `MES`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Ressarcimento de ICMS ST: apuracao do mes por empresa';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`ressarcimento_st_item` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_APURACAO` INT(11) NOT NULL,
  `ID_NOTA` INT(11) NOT NULL COMMENT 'Nota de saida (cad_nf.CODIGO)',
  `ID_MVTO` INT(11) NOT NULL COMMENT 'Item da nota (mvto_produtos.CODIGO)',
  `ITEM` INT(11) NOT NULL COMMENT 'Numero do item na nota',
  `PRODUTO` INT(11) NOT NULL COMMENT 'Produto (cad_prod.CODIGO)',
  `CFOP` CHAR(4) NOT NULL,
  `DATA_SAIDA` DATE NOT NULL,
  `MOTIVO` ENUM('SAIDA_OUTRA_UF','EXPORTACAO','SAIDA_INTERNA_NOVA_ST') NOT NULL COMMENT 'Motivo do ressarcimento (COD_MOT_RES do C176)',
  `QUANTIDADE` DECIMAL(19,7) NOT NULL COMMENT 'Quantidade vendida na unidade base',
  `SITUACAO` ENUM('CALCULADO','ENTRADA_SEM_VALOR','SALDO_INSUFICIENTE') NOT NULL,
  `VALOR_ICMS` DECIMAL(17,2) NOT NULL DEFAULT 0,
  `VALOR_ST` DECIMAL(17,2) NOT NULL DEFAULT 0,
  `VALOR_FCP_ST` DECIMAL(17,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_RESSARCIMENTO_ST_ITEM` (`ID_APURACAO`, `ID_MVTO`),
  KEY `IDX_RESSARCIMENTO_ST_ITEM_NOTA` (`ID_NOTA`),
  CONSTRAINT `FK_RESSARCIMENTO_ST_ITEM_APURACAO` FOREIGN KEY (`ID_APURACAO`) REFERENCES `${DB_PREFIX}_principal`.`ressarcimento_st_apuracao` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Ressarcimento de ICMS ST: itens de saida do mes';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`ressarcimento_st_consumo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_ITEM` INT(11) NOT NULL,
  `ID_ENTRADA` INT(11) NOT NULL,
  `QUANTIDADE` DECIMAL(19,7) NOT NULL COMMENT 'Quantidade desta entrada usada no item (na media, a parte proporcional)',
  `VALOR_ICMS` DECIMAL(17,2) NOT NULL DEFAULT 0,
  `VALOR_ST` DECIMAL(17,2) NOT NULL DEFAULT 0,
  `VALOR_FCP_ST` DECIMAL(17,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_RESSARCIMENTO_ST_CONSUMO` (`ID_ITEM`, `ID_ENTRADA`),
  KEY `IDX_RESSARCIMENTO_ST_CONSUMO_ENTRADA` (`ID_ENTRADA`),
  CONSTRAINT `FK_RESSARCIMENTO_ST_CONSUMO_ITEM` FOREIGN KEY (`ID_ITEM`) REFERENCES `${DB_PREFIX}_principal`.`ressarcimento_st_item` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_RESSARCIMENTO_ST_CONSUMO_ENTRADA` FOREIGN KEY (`ID_ENTRADA`) REFERENCES `${DB_PREFIX}_principal`.`ressarcimento_st_entrada` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Ressarcimento de ICMS ST: entradas usadas em cada item de saida';

-- ADICIONANDO CAMPO RESSARCIMENTO_ST_SAXWEB EM EMPRESA_PARAMETROS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'ressarcimento_st_saxweb');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `ressarcimento_st_saxweb` ENUM(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''Ressarcimento de ICMS ST calculado pelo SAX Web, no lugar do SAX desktop''',
  'SELECT ''ressarcimento_st_saxweb: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ADICIONANDO CAMPO RESSARCIMENTO_ST_AJUSTE_RS EM EMPRESA_PARAMETROS
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'ressarcimento_st_ajuste_rs');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `ressarcimento_st_ajuste_rs` ENUM(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''RS: empresa optante do ajuste do ICMS ST (RICMS, Livro III, art. 25-B), que nao usa o C176''',
  'SELECT ''ressarcimento_st_ajuste_rs: nada a fazer'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- PERMISSAO 1066 - RESSARCIMENTO DE ST
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1066 - Ressarcimento de ST'), '1066', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '398' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1066') LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1066', 'Ressarcimento de ST', 'Consultar', '01', '1066.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1066.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1066', 'Ressarcimento de ST', 'Apurar', '02', '1066.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1066.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1066', 'Ressarcimento de ST', 'Fechar e reabrir o mês', '03', '1066.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1066.03');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1066', 'Ressarcimento de ST', 'Relatórios', '04', '1066.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1066.04');

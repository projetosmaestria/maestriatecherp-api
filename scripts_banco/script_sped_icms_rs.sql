-- ==============================================================================
-- SPED Fiscal: importacao e antecipacao do ICMS no RS (etapa 4d, entrega 6; 23/12/2026)
-- Sem chamado: Refatoracao: migracao do Gerar SPED Fiscal para o SAX Web
-- Banco Alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Regras e decisoes: docs/sped_fiscal/regras_uf.md
--
--   sped_icms_rs        uma linha por nota de entrada: antecipacao (Livro I, art. 46, par. 4) ou importacao, com o mes do
--                       debito e do credito e, na importacao, o desembaraco, a forma de pagamento e a guia
--   sped_icms_rs_item   base, aliquotas, debito e credito de cada item da nota
--   permissao 1068      Importacao e antecipacao do RS (01 Consultar, 02 Incluir, 03 Alterar, 04 Excluir, 05 Relatorios),
--                       ao lado da 398 - CIAP. Ninguem recebe as funcoes.
--
-- Rodar depois de script_motoristas_caixas_permissoes.sql (codigos de 4 digitos), junto com o script_sped_leiaute.sql novo
-- (C112) e ANTES de publicar a API.
--
-- Impacto no SAX desktop: nenhum (tabelas novas; a permissao entra no PERMISSOES.xml e na CONTABIL-TREEVIEW.TRV;
-- sped_efd.antecipacao_icms continua so do desktop e nao e lida). Reexecutavel.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_icms_rs` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(11) NOT NULL COMMENT 'Empresa da nota (empresas.FILIAL)',
  `TIPO` ENUM('ANTECIPACAO','IMPORTACAO') NOT NULL,
  `ID_NOTA` INT(11) NOT NULL COMMENT 'Nota de entrada (cad_nf.CODIGO)',
  `COMPETENCIA_DEBITO` DATE NOT NULL COMMENT 'Primeiro dia do mes do debito: entrada na antecipacao, desembaraco na importacao',
  `COMPETENCIA_CREDITO` DATE DEFAULT NULL COMMENT 'Primeiro dia do mes do credito, nulo = sem credito',
  `TOTAL_DEBITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Soma do debito dos itens',
  `TOTAL_CREDITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Soma do credito dos itens',
  `DATA_DESEMBARACO` DATE DEFAULT NULL COMMENT 'So na importacao',
  `FORMA_PAGAMENTO` ENUM('PAGAMENTO_FATO_GERADOR','SISTEMA_ESPECIAL','COMPENSACAO_SALDO') DEFAULT NULL COMMENT 'So na importacao',
  `GUIA_TIPO` ENUM('DOCUMENTO_ESTADUAL','GNRE') DEFAULT NULL COMMENT 'COD_DA do C112',
  `GUIA_NUMERO` VARCHAR(60) DEFAULT NULL,
  `GUIA_VALOR` DECIMAL(15,2) DEFAULT NULL COMMENT 'Total da guia, com juros e multa',
  `GUIA_VENCIMENTO` DATE DEFAULT NULL,
  `GUIA_PAGAMENTO` DATE DEFAULT NULL,
  `AUTORIZACAO` VARCHAR(20) DEFAULT NULL COMMENT 'Numero da autorizacao da compensacao com saldo credor',
  `OBSERVACAO` VARCHAR(255) DEFAULT NULL,
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Quem gravou por ultimo (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  `DATA_ALTERACAO` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ICMS_RS_NOTA` (`ID_NOTA`, `TIPO`),
  KEY `IDX_SPED_ICMS_RS_DEBITO` (`FILIAL`, `COMPETENCIA_DEBITO`),
  KEY `IDX_SPED_ICMS_RS_CREDITO` (`FILIAL`, `COMPETENCIA_CREDITO`),
  KEY `IDX_SPED_ICMS_RS_PAGAMENTO` (`FILIAL`, `GUIA_PAGAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, RS: antecipacao e importacao por nota de entrada';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_icms_rs_item` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `ID_LANCAMENTO` INT(11) NOT NULL,
  `ITEM` INT(11) NOT NULL COMMENT 'Numero do item na nota (mvto_produtos.ITEM)',
  `PRODUTO` INT(11) NOT NULL COMMENT 'Produto (cad_prod.CODIGO)',
  `BASE` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'Base de calculo do ICMS da nota',
  `ALIQUOTA` DECIMAL(6,2) NOT NULL DEFAULT 0.00 COMMENT 'Aliquota do ICMS da nota',
  `ICMS` DECIMAL(15,2) NOT NULL DEFAULT 0.00 COMMENT 'ICMS da nota',
  `ALIQUOTA_INTERNA` DECIMAL(6,2) DEFAULT NULL COMMENT 'So na antecipacao',
  `VALOR_DEBITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  `VALOR_CREDITO` DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_SPED_ICMS_RS_ITEM` (`ID_LANCAMENTO`, `ITEM`),
  KEY `IDX_SPED_ICMS_RS_ITEM_PRODUTO` (`PRODUTO`),
  CONSTRAINT `FK_SPED_ICMS_RS_ITEM_LANCAMENTO` FOREIGN KEY (`ID_LANCAMENTO`) REFERENCES `${DB_PREFIX}_principal`.`sped_icms_rs` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal, RS: valores de cada item da antecipacao e da importacao';

-- PERMISSAO 1068 - IMPORTACAO E ANTECIPACAO DO RS
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1068 - Importação e antecipação do RS'), '1068', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '398' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1068') LIMIT 1;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importação e antecipação do RS', 'Consultar', '01', '1068.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.01');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importação e antecipação do RS', 'Incluir', '02', '1068.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.02');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importação e antecipação do RS', 'Alterar', '03', '1068.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.03');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importação e antecipação do RS', 'Excluir', '04', '1068.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.04');
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1068', 'Importação e antecipação do RS', 'Relatórios', '05', '1068.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1068.05');

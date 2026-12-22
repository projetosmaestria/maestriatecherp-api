-- ==============================================================================
-- DARF da CBS (services/fiscal/darf_cbs): DARF do saldo do período (contribuinte, PCONT) na tela Débitos de CBS e DARF
-- das notas do fornecedor (adquirente, RAD) na tela Créditos de CBS/IBS. Decisões aprovadas em 22/12/2026
-- (docs/fiscal/darf_cbs.md).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS, coluna conferida no information_schema, permissões com NOT EXISTS.
--
-- Depende de script_creditos_ibscbs.sql (credencial) e de script_debitos_cbs.sql (permissão 1060), já aplicados.
--
-- O que faz:
--   1. ${DB_PREFIX}_principal: tabelas novas cbs_darf (cada DARF pedido à Receita) e cbs_darf_documento (notas do DARF
--      do adquirente e o abatimento nos títulos do fornecedor);
--   2. ${DB_PREFIX}_principal.empresa_parametros: darf_cbs_fornecedor, darf_cbs_plano_financeiro, darf_cbs_centro_custo e
--      darf_cbs_forma_pagamento (título a pagar criado com o DARF; nulo = em branco);
--   3. funções novas: 1060.05 Gerar DARF do período e 1052.07 Gerar DARF das notas do fornecedor. Ninguém recebe.
--
-- Impacto no SAX desktop: nenhum na estrutura existente. O título do DARF é um ct_pagar comum (o desktop o vê e baixa) com
-- o PDF em anexo (anexo + anexo_conta_pagar, aba de anexos de Pagamentos). PAGAR_ID e NOTA sem chave estrangeira: o
-- desktop exclui títulos e notas.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Tabelas
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_darf` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ (o DARF vale para todos os estabelecimentos)',
  `TIPO` enum('CONTRIBUINTE','ADQUIRENTE') NOT NULL COMMENT 'CONTRIBUINTE = saldo do período (PCONT), ADQUIRENTE = notas do fornecedor (RAD)',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') NOT NULL COMMENT 'PRODUCAO_RESTRITA = DARF de teste: nunca cria título',
  `PERIODO` date DEFAULT NULL COMMENT 'CONTRIBUINTE: primeiro dia do período de apuração',
  `OPCAO` enum('PAGAMENTO_TOTAL','PAGAMENTO_PARCIAL') NOT NULL DEFAULT 'PAGAMENTO_TOTAL',
  `VALOR_PEDIDO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Pagamento parcial: valor pedido (no ADQUIRENTE, a soma das notas)',
  `SALDO_NA_GERACAO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Saldo devedor do período (ou a apropriar das notas) segundo a Receita ao pedir: base da conferência do pagamento',
  `SITUACAO` enum('SOLICITADO','GERADO','ERRO','SUBSTITUIDO','VENCIDO','PAGO') NOT NULL DEFAULT 'SOLICITADO',
  `TIQUETE` varchar(100) DEFAULT NULL COMMENT 'tiqueteSolicitacao da Receita (a URL de download nunca é gravada)',
  `SOLICITADO_EM` datetime NOT NULL,
  `PROXIMA_VERIFICACAO` datetime DEFAULT NULL,
  `GERADO_EM` datetime DEFAULT NULL,
  `VENCIMENTO` date DEFAULT NULL COMMENT 'dataMaximaPagamento da Receita',
  `VALOR_PRINCIPAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `VALOR_MULTA` decimal(18,2) NOT NULL DEFAULT '0.00',
  `VALOR_JUROS` decimal(18,2) NOT NULL DEFAULT '0.00',
  `VALOR_TOTAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `CODIGO_BARRAS` varchar(48) NOT NULL DEFAULT '' COMMENT 'Código de barras como a Receita devolveu (só números)',
  `CHAVE_PIX` text COMMENT 'PIX copia e cola',
  `PDF` mediumblob COMMENT 'PDF do DARF, baixado ao gerar (a validade do link da Receita não é informada)',
  `CONFERIDO_CONTADOR` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = confirmou "Conferi com o contador" com documentos pendentes no período',
  `PENDENCIAS` int(10) NOT NULL DEFAULT '0' COMMENT 'Documentos pendentes no período ao pedir',
  `ABATER` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'ADQUIRENTE: S = abater o valor nos títulos abertos do fornecedor quando o DARF for gerado',
  `CRIAR_TITULO` enum('N','S') NOT NULL DEFAULT 'S',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL do título a pagar',
  `PAGAR_ID` int(10) DEFAULT NULL COMMENT 'ct_pagar.CODIGO do título do DARF',
  `ANEXO_ID` int(10) DEFAULT NULL COMMENT 'anexo.ID do PDF no título',
  `SUBSTITUI_ID` int(10) DEFAULT NULL COMMENT 'DARF anterior que este substituiu',
  `MOTIVO_SUBSTITUICAO` varchar(255) DEFAULT NULL,
  `PAGO_RECEITA_EM` datetime DEFAULT NULL COMMENT 'Quando a busca seguinte mostrou o saldo quitado (selo "Pago segundo a Receita")',
  `ALERTA_EM` datetime DEFAULT NULL COMMENT 'Último alerta de vencimento ou de título baixado sem a Receita confirmar',
  `CODIGO_ERRO` varchar(60) DEFAULT NULL,
  `MENSAGEM` varchar(500) DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO de quem pediu',
  PRIMARY KEY (`ID`),
  KEY `IDX_CBS_DARF_BASE` (`CNPJ_BASE`,`TIPO`,`SITUACAO`),
  KEY `IDX_CBS_DARF_PERIODO` (`CNPJ_BASE`,`PERIODO`),
  KEY `IDX_CBS_DARF_VERIFICAR` (`SITUACAO`,`PROXIMA_VERIFICACAO`),
  KEY `IDX_CBS_DARF_PAGAR` (`PAGAR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: DARF da CBS pedidos à Receita (contribuinte e adquirente)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cbs_darf_documento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DARF_ID` int(10) NOT NULL,
  `CHAVE` varchar(100) NOT NULL COMMENT 'Chave de acesso enviada no chaveDFE',
  `CREDITO_DOCUMENTO_ID` int(10) DEFAULT NULL COMMENT 'credito_ibscbs_documento.ID',
  `NOTA` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da nota de compra',
  `VALOR_INFORMADO` decimal(18,2) DEFAULT NULL COMMENT 'Pagamento parcial: valor pedido para a nota',
  `VALOR_ESTIMADO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'CBS a apropriar da nota segundo a Receita ao pedir',
  `ABATIDO_PAGAR_ID` int(10) DEFAULT NULL COMMENT 'ct_pagar.CODIGO do título do fornecedor que recebeu o abatimento',
  `VALOR_ABATIDO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Somado ao DESCONTO do título do fornecedor (desfeito se o DARF for substituído)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_DARF_DOCUMENTO` (`DARF_ID`,`CHAVE`),
  KEY `IDX_CBS_DARF_DOCUMENTO_CHAVE` (`CHAVE`),
  CONSTRAINT `FK_CBS_DARF_DOCUMENTO_DARF` FOREIGN KEY (`DARF_ID`) REFERENCES `cbs_darf` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: notas do DARF da CBS do adquirente';

-- 2. Parâmetros da empresa (título a pagar do DARF)
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros');

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'darf_cbs_fornecedor');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `darf_cbs_fornecedor` int(10) DEFAULT NULL COMMENT ''DARF da CBS: fornecedor (cad_forn) do título a pagar - a Receita Federal''',
  'SELECT ''darf_cbs_fornecedor já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'darf_cbs_plano_financeiro');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `darf_cbs_plano_financeiro` int(10) DEFAULT NULL COMMENT ''DARF da CBS: plano financeiro do título a pagar''',
  'SELECT ''darf_cbs_plano_financeiro já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'darf_cbs_centro_custo');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `darf_cbs_centro_custo` int(10) DEFAULT NULL COMMENT ''DARF da CBS: centro de custo do título a pagar''',
  'SELECT ''darf_cbs_centro_custo já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'darf_cbs_forma_pagamento');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `darf_cbs_forma_pagamento` int(10) DEFAULT NULL COMMENT ''DARF da CBS: forma de pagamento (tip_rece) do título a pagar''',
  'SELECT ''darf_cbs_forma_pagamento já existe (ou empresa_parametros não existe)'' AS aviso');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 3. Funções novas (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web; o desktop as tem no PERMISSOES.xml)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1060', 'Débitos de CBS', 'Gerar DARF do período', '05', '1060.05', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1060.05');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1052', 'Créditos de CBS/IBS', 'Gerar DARF das notas do fornecedor', '07', '1052.07', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1052.07');

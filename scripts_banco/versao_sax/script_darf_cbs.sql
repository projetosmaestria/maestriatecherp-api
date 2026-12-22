/*** SAX WEB: script_darf_cbs.sql ***/

/***CRIANDO TABELA CBS_DARF (DARF DA CBS PEDIDOS A RECEITA)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_darf` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ (o DARF vale para todos os estabelecimentos)',
  `TIPO` enum('CONTRIBUINTE','ADQUIRENTE') NOT NULL COMMENT 'CONTRIBUINTE = saldo do periodo (PCONT), ADQUIRENTE = notas do fornecedor (RAD)',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') NOT NULL COMMENT 'PRODUCAO_RESTRITA = DARF de teste: nunca cria titulo',
  `PERIODO` date DEFAULT NULL COMMENT 'CONTRIBUINTE: primeiro dia do periodo de apuracao',
  `OPCAO` enum('PAGAMENTO_TOTAL','PAGAMENTO_PARCIAL') NOT NULL DEFAULT 'PAGAMENTO_TOTAL',
  `VALOR_PEDIDO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Pagamento parcial: valor pedido (no ADQUIRENTE, a soma das notas)',
  `SALDO_NA_GERACAO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Saldo devedor do periodo (ou a apropriar das notas) segundo a Receita ao pedir: base da conferencia do pagamento',
  `SITUACAO` enum('SOLICITADO','GERADO','ERRO','SUBSTITUIDO','VENCIDO','PAGO') NOT NULL DEFAULT 'SOLICITADO',
  `TIQUETE` varchar(100) DEFAULT NULL COMMENT 'tiqueteSolicitacao da Receita (a URL de download nunca e gravada)',
  `SOLICITADO_EM` datetime NOT NULL,
  `PROXIMA_VERIFICACAO` datetime DEFAULT NULL,
  `GERADO_EM` datetime DEFAULT NULL,
  `VENCIMENTO` date DEFAULT NULL COMMENT 'dataMaximaPagamento da Receita',
  `VALOR_PRINCIPAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `VALOR_MULTA` decimal(18,2) NOT NULL DEFAULT '0.00',
  `VALOR_JUROS` decimal(18,2) NOT NULL DEFAULT '0.00',
  `VALOR_TOTAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `CODIGO_BARRAS` varchar(48) NOT NULL DEFAULT '' COMMENT 'Codigo de barras como a Receita devolveu (so numeros)',
  `CHAVE_PIX` text COMMENT 'PIX copia e cola',
  `PDF` mediumblob COMMENT 'PDF do DARF, baixado ao gerar (a validade do link da Receita nao e informada)',
  `CONFERIDO_CONTADOR` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = confirmou "Conferi com o contador" com documentos pendentes no periodo',
  `PENDENCIAS` int(10) NOT NULL DEFAULT '0' COMMENT 'Documentos pendentes no periodo ao pedir',
  `ABATER` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'ADQUIRENTE: S = abater o valor nos titulos abertos do fornecedor quando o DARF for gerado',
  `CRIAR_TITULO` enum('N','S') NOT NULL DEFAULT 'S',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL do titulo a pagar',
  `PAGAR_ID` int(10) DEFAULT NULL COMMENT 'ct_pagar.CODIGO do titulo do DARF',
  `ANEXO_ID` int(10) DEFAULT NULL COMMENT 'anexo.ID do PDF no titulo',
  `SUBSTITUI_ID` int(10) DEFAULT NULL COMMENT 'DARF anterior que este substituiu',
  `MOTIVO_SUBSTITUICAO` varchar(255) DEFAULT NULL,
  `PAGO_RECEITA_EM` datetime DEFAULT NULL COMMENT 'Quando a busca seguinte mostrou o saldo quitado (selo "Pago segundo a Receita")',
  `ALERTA_EM` datetime DEFAULT NULL COMMENT 'Ultimo alerta de vencimento ou de titulo baixado sem a Receita confirmar',
  `CODIGO_ERRO` varchar(60) DEFAULT NULL,
  `MENSAGEM` varchar(500) DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO de quem pediu',
  PRIMARY KEY (`ID`),
  KEY `IDX_CBS_DARF_BASE` (`CNPJ_BASE`,`TIPO`,`SITUACAO`),
  KEY `IDX_CBS_DARF_PERIODO` (`CNPJ_BASE`,`PERIODO`),
  KEY `IDX_CBS_DARF_VERIFICAR` (`SITUACAO`,`PROXIMA_VERIFICACAO`),
  KEY `IDX_CBS_DARF_PAGAR` (`PAGAR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: DARF da CBS pedidos a Receita (contribuinte e adquirente)';

/***CRIANDO TABELA CBS_DARF_DOCUMENTO (NOTAS DO DARF DO ADQUIRENTE)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_darf_documento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DARF_ID` int(10) NOT NULL,
  `CHAVE` varchar(100) NOT NULL COMMENT 'Chave de acesso enviada no chaveDFE',
  `CREDITO_DOCUMENTO_ID` int(10) DEFAULT NULL COMMENT 'credito_ibscbs_documento.ID',
  `NOTA` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da nota de compra',
  `VALOR_INFORMADO` decimal(18,2) DEFAULT NULL COMMENT 'Pagamento parcial: valor pedido para a nota',
  `VALOR_ESTIMADO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'CBS a apropriar da nota segundo a Receita ao pedir',
  `ABATIDO_PAGAR_ID` int(10) DEFAULT NULL COMMENT 'ct_pagar.CODIGO do titulo do fornecedor que recebeu o abatimento',
  `VALOR_ABATIDO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Somado ao DESCONTO do titulo do fornecedor (desfeito se o DARF for substituido)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_DARF_DOCUMENTO` (`DARF_ID`,`CHAVE`),
  KEY `IDX_CBS_DARF_DOCUMENTO_CHAVE` (`CHAVE`),
  CONSTRAINT `FK_CBS_DARF_DOCUMENTO_DARF` FOREIGN KEY (`DARF_ID`) REFERENCES `cbs_darf` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: notas do DARF da CBS do adquirente';

/***PARAMETRO DA EMPRESA DARF_CBS_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `darf_cbs_fornecedor` int(10) DEFAULT NULL COMMENT 'DARF da CBS: fornecedor (cad_forn) do titulo a pagar - a Receita Federal';

/***PARAMETRO DA EMPRESA DARF_CBS_PLANO_FINANCEIRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `darf_cbs_plano_financeiro` int(10) DEFAULT NULL COMMENT 'DARF da CBS: plano financeiro do titulo a pagar';

/***PARAMETRO DA EMPRESA DARF_CBS_CENTRO_CUSTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `darf_cbs_centro_custo` int(10) DEFAULT NULL COMMENT 'DARF da CBS: centro de custo do titulo a pagar';

/***PARAMETRO DA EMPRESA DARF_CBS_FORMA_PAGAMENTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `darf_cbs_forma_pagamento` int(10) DEFAULT NULL COMMENT 'DARF da CBS: forma de pagamento (tip_rece) do titulo a pagar';

/***INCLUINDO A FUNCAO 1060.05 GERAR DARF DO PERIODO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1060', 'Debitos de CBS', 'Gerar DARF do periodo', '05', '1060.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1060.05');

/***INCLUINDO A FUNCAO 1052.07 GERAR DARF DAS NOTAS DO FORNECEDOR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1052', 'Creditos de CBS/IBS', 'Gerar DARF das notas do fornecedor', '07', '1052.07', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1052.07');

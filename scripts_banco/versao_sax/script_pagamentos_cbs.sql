/*** SAX WEB: script_pagamentos_cbs.sql ***/

/***CRIANDO TABELA CBS_PAGAMENTO_CONSULTA (BUSCAS DOS PAGAMENTOS NA RECEITA)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_pagamento_consulta` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ',
  `API` enum('PAGAMENTOS','RECOLHIMENTOS') NOT NULL COMMENT 'PAGAMENTOS = o que quita a CBS da empresa (PCONT e RAD dos clientes), RECOLHIMENTOS = o que a empresa recolheu como compradora',
  `ORIGEM` enum('USUARIO','AUTOMATICA') NOT NULL DEFAULT 'USUARIO',
  `SITUACAO` enum('PENDENTE','EM_PROCESSAMENTO','CONCLUIDA','ERRO','EXPIRADA') NOT NULL DEFAULT 'PENDENTE',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') DEFAULT NULL,
  `TIQUETE` varchar(100) DEFAULT NULL COMMENT 'tiqueteSolicitacao da Receita (a URL de download nunca e gravada)',
  `SOLICITADA_EM` datetime NOT NULL,
  `PROXIMA_VERIFICACAO` datetime DEFAULT NULL,
  `CONCLUIDA_EM` datetime DEFAULT NULL,
  `GERADO_EM` datetime DEFAULT NULL COMMENT 'Data em que a Receita gerou o arquivo',
  `COBRE_DE` date DEFAULT NULL COMMENT 'Inicio do periodo que a busca cobre',
  `COBRE_ATE` date DEFAULT NULL COMMENT 'Fim do periodo que a busca cobre',
  `PAGAMENTOS` int(10) NOT NULL DEFAULT '0' COMMENT 'Quantos pagamentos (numeros de DARF) vieram no arquivo',
  `CODIGO_ERRO` varchar(60) DEFAULT NULL,
  `MENSAGEM` varchar(500) DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  PRIMARY KEY (`ID`),
  KEY `IDX_CBS_PAGAMENTO_CONSULTA_BASE` (`CNPJ_BASE`,`API`,`SITUACAO`),
  KEY `IDX_CBS_PAGAMENTO_CONSULTA_DIA` (`CNPJ_BASE`,`API`,`SOLICITADA_EM`),
  KEY `IDX_CBS_PAGAMENTO_CONSULTA_VERIFICAR` (`SITUACAO`,`PROXIMA_VERIFICACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: pagamentos de CBS - buscas na Receita';

/***CRIANDO TABELA CBS_PAGAMENTO (PAGAMENTOS E RECOLHIMENTOS DA CBS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ',
  `API` enum('PAGAMENTOS','RECOLHIMENTOS') NOT NULL,
  `NUMERO_DARF` varchar(17) NOT NULL COMMENT 'numeroDARF informado pela Receita',
  `TIPO` enum('ADQUIRENTE','CONTRIBUINTE') NOT NULL COMMENT 'ADQUIRENTE = RAD (tipo 1), CONTRIBUINTE = PCONT (tipo 2)',
  `ORIGEM` enum('PAGO_PELA_EMPRESA','RECOLHIDO_POR_CLIENTE','RECOLHIDO_PELA_EMPRESA') NOT NULL COMMENT 'Calculada ao gravar pela API e pelo tipo',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') NOT NULL,
  `DATA_ARRECADACAO` date NOT NULL,
  `NI_ADQUIRENTE` varchar(14) DEFAULT NULL COMMENT 'Quem recolheu (RAD)',
  `NI_CONTRIBUINTE` varchar(14) DEFAULT NULL COMMENT 'Contribuinte do PCONT',
  `PRINCIPAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `MULTA` decimal(18,2) NOT NULL DEFAULT '0.00',
  `JUROS` decimal(18,2) NOT NULL DEFAULT '0.00',
  `TOTAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL das notas do RAD (nulo = da raiz, PCONT ou notas de varias empresas)',
  `DARF_ID` int(10) DEFAULT NULL COMMENT 'cbs_darf.ID ligado',
  `PAGAR_ID` int(10) DEFAULT NULL COMMENT 'ct_pagar.CODIGO (do DARF ligado ou escolhido a mao)',
  `LIGACAO` enum('NUMERO','COMPARACAO','MANUAL') DEFAULT NULL,
  `LIGACAO_BLOQUEADA` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = desligado pelo usuario: a ligacao automatica nao religa o DARF desligado',
  `DARF_DESLIGADO_ID` int(10) DEFAULT NULL COMMENT 'cbs_darf.ID desligado pelo usuario (nao volta a ser ligado sozinho)',
  `CANDIDATOS` varchar(255) DEFAULT NULL COMMENT 'Ids dos DARFs que servem (mais de um: A conferir)',
  `LIGADO_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO (ligacao manual)',
  `LIGADO_EM` datetime DEFAULT NULL,
  `SITUACAO` enum('CONCILIADO','TITULO_EM_ABERTO','SEM_TITULO','SEM_DARF_NO_SAX','A_CONFERIR','VALOR_DIFERENTE','NAO_ABATIDO','CLIENTE_RECEBER_ABERTO','CLIENTE_CONFERIDO') NOT NULL DEFAULT 'SEM_DARF_NO_SAX',
  `ALERTAS` varchar(255) DEFAULT NULL COMMENT 'Motivos ja avisados no sino (um aviso por pagamento e motivo)',
  `CONSULTA_ID` int(10) DEFAULT NULL COMMENT 'cbs_pagamento_consulta.ID da busca que gravou por ultimo',
  `CRIADO_EM` datetime NOT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_PAGAMENTO` (`CNPJ_BASE`,`API`,`NUMERO_DARF`),
  KEY `IDX_CBS_PAGAMENTO_ARRECADACAO` (`CNPJ_BASE`,`DATA_ARRECADACAO`),
  KEY `IDX_CBS_PAGAMENTO_SITUACAO` (`SITUACAO`),
  KEY `IDX_CBS_PAGAMENTO_DARF` (`DARF_ID`),
  KEY `IDX_CBS_PAGAMENTO_PAGAR` (`PAGAR_ID`),
  KEY `IDX_CBS_PAGAMENTO_FILIAL` (`FILIAL`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: pagamentos e recolhimentos da CBS informados pela Receita';

/***CRIANDO TABELA CBS_PAGAMENTO_ITEM (COMPOSICAO DOS PAGAMENTOS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_pagamento_item` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PAGAMENTO_ID` int(10) NOT NULL,
  `SEQUENCIAL` int(10) NOT NULL,
  `PERIODO` date DEFAULT NULL COMMENT 'Primeiro dia do periodo de apuracao (pa)',
  `VENCIMENTO` date DEFAULT NULL,
  `NI_CONTRIBUINTE` varchar(14) DEFAULT NULL,
  `NI_FORNECEDOR` varchar(14) DEFAULT NULL COMMENT 'Recolhimentos: o fornecedor da nota',
  `CHAVE` varchar(100) DEFAULT NULL COMMENT 'chaveDFE (RAD)',
  `PRINCIPAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `MULTA` decimal(18,2) NOT NULL DEFAULT '0.00',
  `JUROS` decimal(18,2) NOT NULL DEFAULT '0.00',
  `TOTAL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `NOTA` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO: a venda (recolhido por cliente) ou a compra (recolhido pela empresa)',
  `DEBITO_DOCUMENTO_ID` int(10) DEFAULT NULL COMMENT 'debito_cbs_documento.ID',
  `CREDITO_DOCUMENTO_ID` int(10) DEFAULT NULL COMMENT 'credito_ibscbs_documento.ID',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL da nota',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_PAGAMENTO_ITEM` (`PAGAMENTO_ID`,`SEQUENCIAL`),
  KEY `IDX_CBS_PAGAMENTO_ITEM_CHAVE` (`CHAVE`),
  KEY `IDX_CBS_PAGAMENTO_ITEM_NOTA` (`NOTA`),
  CONSTRAINT `FK_CBS_PAGAMENTO_ITEM` FOREIGN KEY (`PAGAMENTO_ID`) REFERENCES `cbs_pagamento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: composicao dos pagamentos de CBS';

/***CRIANDO TABELA CBS_PAGAMENTO_HISTORICO (VERSOES ANTERIORES DOS PAGAMENTOS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_pagamento_historico` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PAGAMENTO_ID` int(10) NOT NULL,
  `CONSULTA_ID` int(10) DEFAULT NULL COMMENT 'Busca que trouxe a versao nova',
  `TOTAL` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Total da versao anterior',
  `ITENS` mediumtext COMMENT 'JSON da composicao anterior',
  `GRAVADO_EM` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CBS_PAGAMENTO_HISTORICO` (`PAGAMENTO_ID`),
  CONSTRAINT `FK_CBS_PAGAMENTO_HISTORICO` FOREIGN KEY (`PAGAMENTO_ID`) REFERENCES `cbs_pagamento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: versoes anteriores dos pagamentos de CBS';

/***COLUNA CBS_DARF.NUMERO_DARF***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cbs_darf` ADD COLUMN `NUMERO_DARF` varchar(17) DEFAULT NULL COMMENT 'Numero do DARF (retorno da Receita ou posicoes 20 a 36 do codigo de barras)';

/***INDICE IDX_CBS_DARF_NUMERO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cbs_darf` ADD KEY `IDX_CBS_DARF_NUMERO` (`NUMERO_DARF`);

/***INCLUINDO A PERMISSAO 1063 - PAGAMENTOS DE CBS (CONTABIL, ESCRITA FISCAL, RELATORIOS, AO LADO DA 1060)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1063 - Pagamentos de CBS'), '1063', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '1060' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1063') LIMIT 1;

/***INCLUINDO A FUNCAO 1063.01 CONSULTAR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1063', 'Pagamentos de CBS', 'Consultar', '01', '1063.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1063.01');

/***INCLUINDO A FUNCAO 1063.02 BUSCAR NA RECEITA***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1063', 'Pagamentos de CBS', 'Buscar na Receita', '02', '1063.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1063.02');

/***INCLUINDO A FUNCAO 1063.03 LIGAR E DESLIGAR TITULO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1063', 'Pagamentos de CBS', 'Ligar e desligar titulo', '03', '1063.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1063.03');

/***INCLUINDO A FUNCAO 1063.04 RELATORIOS***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1063', 'Pagamentos de CBS', 'Relatorios', '04', '1063.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1063.04');

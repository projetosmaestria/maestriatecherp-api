/*** SAX WEB: script_integracao_commerceplus.sql ***/

/***CRIANDO CHAVE UNICA UNQ_INTEGRACAO_COMMERCEPLUS_EMPRESA EM INTEGRACAO_COMMERCEPLUS (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD UNIQUE KEY `UNQ_INTEGRACAO_COMMERCEPLUS_EMPRESA` (`EMPRESA_ID`);

/***ADICIONANDO CAMPO PROCESSADO_POR EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT 'SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa. NULL = desktop';

/***ADICIONANDO CAMPO CREDENCIAIS_WEB EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT 'SAX Web: usuario, senha e acesso ao FTP cifrados pela API (AES-256-GCM, chave fora do banco). Os campos do desktop nao sao alterados';

/***ADICIONANDO CAMPO SETOR_PEDIDO_ID EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: setor de estoque dos pedidos importados (vazio = 1o setor de integracao_commerceplus_setor_e; o desktop usava o setor 1)';

/***ADICIONANDO CAMPO VENDEDOR_PADRAO_ID EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `VENDEDOR_PADRAO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: vendedor dos pedidos importados (o desktop usava o usuario que sincronizou)';

/***ADICIONANDO CAMPO FRETE_PEDIDO EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `FRETE_PEDIDO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: modalidade do frete dos pedidos (C, F, T, R, D, S). NULL = C (CIF, como o desktop)';

/***ADICIONANDO CAMPO INTEGRAR_ESTOQUE EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `INTEGRAR_ESTOQUE` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o estoque dos produtos ligados. NULL = S';

/***ADICIONANDO CAMPO INTEGRAR_PRECO EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `INTEGRAR_PRECO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o preco dos produtos ligados. NULL = S';

/***ADICIONANDO CAMPO INTEGRAR_PRODUTO EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `INTEGRAR_PRODUTO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o cadastro dos produtos ligados. NULL = S';

/***ADICIONANDO CAMPO ENVIAR_XML EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `ENVIAR_XML` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o XML da nota ao pedido da loja. NULL = N';

/***ADICIONANDO CAMPO CONFERENCIA_NOTURNA EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = reenvia de madrugada o estoque e o preco de todos os produtos ligados. NULL = N';

/***ADICIONANDO CAMPO ULTIMA_CONFERENCIA EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima conferencia de estoque e preco';

/***ADICIONANDO CAMPO DATA_ALTERACAO_WEB EM INTEGRACAO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima gravacao da configuracao pela web';

/***CRIANDO CHAVE UNICA UNQ_COMMERCEPLUS_SETOR_EST EM INTEGRACAO_COMMERCEPLUS_SETOR_E (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_commerceplus_setor_e` ADD UNIQUE KEY `UNQ_COMMERCEPLUS_SETOR_EST` (`INTEGRACAO_COMMERCEPLUS_ID`, `SETOR_ESTOQUE_ID`);

/***CRIANDO TABELA INTEGRACAO_COMMERCEPLUS_PAGAMENTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`integracao_commerceplus_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` varchar(20) NOT NULL COMMENT 'CNPJ da instituicao de pagamento na loja, so numeros (cnpjinstituicaopagamento)',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome da instituicao para o usuario',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Forma/condicao de pagamento do SAX (opcional): prazos das parcelas',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_COMMERCEPLUS_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_COMMERCEPLUS_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_COMMERCEPLUS_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Commerceplus: de-para das instituicoes de pagamento da loja (SAX Web)';

/***CRIANDO TABELA PEDIDO_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pedido_commerceplus` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` varchar(40) NOT NULL COMMENT 'idpedido na loja (gravado tambem em cad_orca.ID_INTERNA, como o desktop)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `STATUS_LOJA` varchar(40) DEFAULT NULL COMMENT 'status do pedido na loja na ultima vez em que foi tratado (NULL = ainda nao tratado)',
  `CANAL_VENDA` varchar(100) DEFAULT NULL COMMENT 'canal do pedido',
  `FORMA_PAGAMENTO` varchar(20) DEFAULT NULL COMMENT 'CNPJ da instituicao de pagamento (cnpjinstituicaopagamento)',
  `DATA_PEDIDO_LOJA` datetime DEFAULT NULL COMMENT 'data do pedido na loja',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da loja (itens, totais, pagamento, entrega)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Aviso para o usuario (ex.: instituicao de pagamento sem de-para, cancelado na loja)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro ou motivo da espera',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `ULTIMA_CONSULTA` datetime DEFAULT NULL COMMENT 'Ultima consulta do pedido na loja para saber se foi cancelado',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota avisada a loja',
  `RETORNO_XML_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota com o XML enviado',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO avisado a loja',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL COMMENT 'Codigo de rastreio avisado a loja',
  `RETORNO_STATUS` varchar(20) DEFAULT NULL COMMENT 'Ultima situacao avisada a loja: preparando, enviado ou entregue',
  `RETORNO_DATA` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_COMMERCEPLUS_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_COMMERCEPLUS_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_COMMERCEPLUS_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Commerceplus: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';

/***CRIANDO CHAVE UNICA UNQ_PRODUTO_COMMERCEPLUS_FILIAL EM PRODUTO_COMMERCEPLUS_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_commerceplus_filial` ADD UNIQUE KEY `UNQ_PRODUTO_COMMERCEPLUS_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_PRODUTO_COMMERCEPLUS_EMPRESA EM PRODUTO_COMMERCEPLUS_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_commerceplus_filial` ADD INDEX `IDX_PRODUTO_COMMERCEPLUS_EMPRESA` (`EMPRESA_ID`, `PRODUTO_ID`);

/***CRIANDO INDICE IDX_PRODUTO_COMMERCEPLUS_CODIGO EM PRODUTO_COMMERCEPLUS_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_commerceplus_ids` ADD INDEX `IDX_PRODUTO_COMMERCEPLUS_CODIGO` (`EMPRESA_ID`, `COMMERCEPLUS_ID`);

/***CRIANDO INDICE IDX_PRODUTO_COMMERCEPLUS_PRODUTO EM PRODUTO_COMMERCEPLUS_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_commerceplus_ids` ADD INDEX `IDX_PRODUTO_COMMERCEPLUS_PRODUTO` (`PRODUTO_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_GRADE_COMMERCEPLUS_CODIGO EM GRADE_COMMERCEPLUS_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_commerceplus_ids` ADD INDEX `IDX_GRADE_COMMERCEPLUS_CODIGO` (`EMPRESA_ID`, `COMMERCEPLUS_ID`);

/***CRIANDO INDICE IDX_FORNECEDOR_MARKETPLACE_CODIGO EM FORNECEDOR_MARKETPLACES_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`fornecedor_marketplaces_ids` ADD INDEX `IDX_FORNECEDOR_MARKETPLACE_CODIGO` (`MARKETPLACE`, `MARKETPLACE_ID`);

/***CRIANDO TABELA LOG_COMMERCEPLUS***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`log_commerceplus` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, produto, estoque, preco, nota...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_COMMERCEPLUS_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_COMMERCEPLUS_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Commerceplus: log das chamadas a loja (SAX Web)';

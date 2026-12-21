/*** SAX WEB: script_integracao_sisecommerce.sql ***/

/***CRIANDO CHAVE UNICA UNQ_INTEGRACAO_SISECOMMERCE_EMPRESA EM INTEGRACAO_SISECOMMERCE (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD UNIQUE KEY `UNQ_INTEGRACAO_SISECOMMERCE_EMPRESA` (`EMPRESA_ID`);

/***ADICIONANDO CAMPO PROCESSADO_POR EM INTEGRACAO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT 'SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa (o desktop deve pular). NULL = desktop';

/***ADICIONANDO CAMPO CREDENCIAIS_WEB EM INTEGRACAO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT 'SAX Web: token cifrado pela API (AES-256-GCM, chave fora do banco). O TOKEN do desktop nao e alterado';

/***ADICIONANDO CAMPO SETOR_PEDIDO_ID EM INTEGRACAO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: setor de estoque dos pedidos importados (vazio = 1o setor de integracao_sisecommerce_setor_est; o desktop usava o setor 1)';

/***ADICIONANDO CAMPO FRETE_PEDIDO EM INTEGRACAO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD COLUMN `FRETE_PEDIDO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: modalidade do frete dos pedidos (C, F, T, R, D, S). NULL = C (CIF, como o desktop)';

/***ADICIONANDO CAMPO INTEGRAR_PRECO EM INTEGRACAO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD COLUMN `INTEGRAR_PRECO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o preco dos produtos ligados. NULL = S';

/***ADICIONANDO CAMPO CONFERENCIA_NOTURNA EM INTEGRACAO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = reenvia de madrugada o estoque e o preco de todos os produtos ligados. NULL = N';

/***ADICIONANDO CAMPO ULTIMA_CONFERENCIA EM INTEGRACAO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima conferencia de estoque e preco';

/***ADICIONANDO CAMPO DATA_ALTERACAO_WEB EM INTEGRACAO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima gravacao da configuracao pela web';

/***CRIANDO CHAVE UNICA UNQ_SISECOMMERCE_SETOR_EST EM INTEGRACAO_SISECOMMERCE_SETOR_EST (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_sisecommerce_setor_est` ADD UNIQUE KEY `UNQ_SISECOMMERCE_SETOR_EST` (`INTEGRACAO_SISECOMMERCE_ID`, `SETOR_ESTOQUE_ID`);

/***CRIANDO INDICE IDX_VENDEDORES_SISECOMMERCE_CUPOM EM VENDEDORES_SAX_SISECOMMERCE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vendedores_sax_sisecommerce` ADD INDEX `IDX_VENDEDORES_SISECOMMERCE_CUPOM` (`INTEGRACAO_SISECOMMERCE_ID`, `SISECOMMERCE_ID`);

/***CRIANDO TABELA INTEGRACAO_SISECOMMERCE_PAGAMENTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`integracao_sisecommerce_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` varchar(100) NOT NULL COMMENT 'Codigo da forma de pagamento na loja (pagamento.forma_de_pagamento_id)',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome da forma para o usuario (pagamento.forma_de_pagamento_nome)',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Forma/condicao de pagamento do SAX (opcional): prazos das parcelas',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_SISECOMMERCE_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_SISECOMMERCE_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_SISECOMMERCE_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SIS eCommerce: de-para das formas de pagamento da loja (SAX Web)';

/***CRIANDO TABELA PEDIDO_SISECOMMERCE***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pedido_sisecommerce` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` varchar(40) NOT NULL COMMENT 'id do pedido na loja (gravado tambem em cad_orca.ID_INTERNA, como o desktop)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `STATUS_LOJA` int(10) DEFAULT NULL COMMENT 'status_codigo do pedido na ultima vez em que foi tratado (NULL = ainda nao tratado)',
  `CANAL_VENDA` varchar(100) DEFAULT NULL COMMENT 'canal_venda_nome (ou canal_venda_id) do pedido',
  `FORMA_PAGAMENTO` varchar(100) DEFAULT NULL COMMENT 'pagamento.forma_de_pagamento_id',
  `DATA_PEDIDO_LOJA` datetime DEFAULT NULL COMMENT 'data do pedido na loja',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da loja (itens, totais, pagamento, entrega)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: forma de pagamento sem de-para)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_SISECOMMERCE_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_SISECOMMERCE_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_SISECOMMERCE_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SIS eCommerce: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';

/***CRIANDO CHAVE UNICA UNQ_PRODUTO_SISECOMMERCE_FILIAL EM PRODUTO_SISECOMMERCE_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_sisecommerce_filial` ADD UNIQUE KEY `UNQ_PRODUTO_SISECOMMERCE_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`);

/***CRIANDO CHAVE UNICA UNQ_GRADE_SISECOMMERCE_FILIAL EM GRADE_SISECOMMERCE_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_sisecommerce_filial` ADD UNIQUE KEY `UNQ_GRADE_SISECOMMERCE_FILIAL` (`GRADE_ID`, `EMPRESA_ID`);

/***CRIANDO CHAVE UNICA UNQ_PADRONIZADO_SISECOMMERCE_FILIAL EM PADRONIZADO_SISECOMMERCE_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_sisecommerce_filial` ADD UNIQUE KEY `UNQ_PADRONIZADO_SISECOMMERCE_FILIAL` (`PADRONIZADO_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_PRODUTO_SISECOMMERCE_CODIGO EM PRODUTO_SISECOMMERCE_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_sisecommerce_ids` ADD INDEX `IDX_PRODUTO_SISECOMMERCE_CODIGO` (`EMPRESA_ID`, `SISECOMMERCE_ID`);

/***CRIANDO INDICE IDX_GRADE_SISECOMMERCE_CODIGO EM GRADE_SISECOMMERCE_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_sisecommerce_ids` ADD INDEX `IDX_GRADE_SISECOMMERCE_CODIGO` (`EMPRESA_ID`, `SISECOMMERCE_ID`);

/***CRIANDO INDICE IDX_PADRONIZADO_SISECOMMERCE_CODIGO EM PADRONIZADO_SISECOMMERCE_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_sisecommerce_ids` ADD INDEX `IDX_PADRONIZADO_SISECOMMERCE_CODIGO` (`EMPRESA_ID`, `SISECOMMERCE_ID`);

/***CRIANDO INDICE IDX_FORNECEDOR_MARKETPLACE_CODIGO EM FORNECEDOR_MARKETPLACES_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`fornecedor_marketplaces_ids` ADD INDEX `IDX_FORNECEDOR_MARKETPLACE_CODIGO` (`MARKETPLACE`, `MARKETPLACE_ID`);

/***CRIANDO TABELA LOG_SISECOMMERCE***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`log_sisecommerce` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, estoque, preco...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_SISECOMMERCE_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_SISECOMMERCE_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SIS eCommerce: log das chamadas a loja (SAX Web)';

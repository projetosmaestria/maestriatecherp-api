/*** SAX WEB: script_integracao_anymarket.sql ***/

/***JUNTANDO SETORES DE CONFIGURACOES ANYMARKET REPETIDAS NA DE MENOR ID***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`integracao_anymarket_setor_est` s JOIN `banco_principal`.`integracao_anymarket` a ON a.ID = s.INTEGRACAO_ANYMARKET_ID JOIN (SELECT EMPRESA_ID, MIN(ID) AS MANTER FROM `banco_principal`.`integracao_anymarket` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) m ON m.EMPRESA_ID = a.EMPRESA_ID AND a.ID <> m.MANTER SET s.INTEGRACAO_ANYMARKET_ID = m.MANTER;

/***JUNTANDO VENDEDORES DE CONFIGURACOES ANYMARKET REPETIDAS NA DE MENOR ID***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`vendedores_sax_anymarket` v JOIN `banco_principal`.`integracao_anymarket` a ON a.ID = v.INTEGRACAO_ANYMARKET_ID JOIN (SELECT EMPRESA_ID, MIN(ID) AS MANTER FROM `banco_principal`.`integracao_anymarket` GROUP BY EMPRESA_ID HAVING COUNT(*) > 1) m ON m.EMPRESA_ID = a.EMPRESA_ID AND a.ID <> m.MANTER SET v.INTEGRACAO_ANYMARKET_ID = m.MANTER;

/***REMOVENDO CONFIGURACOES ANYMARKET REPETIDAS (FICA A DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE a FROM `banco_principal`.`integracao_anymarket` a JOIN `banco_principal`.`integracao_anymarket` b ON b.EMPRESA_ID = a.EMPRESA_ID AND b.ID < a.ID;

/***CRIANDO CHAVE UNICA UNQ_INTEGRACAO_ANYMARKET_EMPRESA EM INTEGRACAO_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_anymarket` ADD UNIQUE KEY `UNQ_INTEGRACAO_ANYMARKET_EMPRESA` (`EMPRESA_ID`);

/***ADICIONANDO CAMPO CREDENCIAIS_WEB EM INTEGRACAO_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_anymarket` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT 'SAX Web: token da AnyMarket cifrado pela API (AES-256-GCM, chave fora do banco). A web nunca grava em TOKEN';

/***ADICIONANDO CAMPO PROCESSADO_POR EM INTEGRACAO_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_anymarket` ADD COLUMN `PROCESSADO_POR` ENUM('DESKTOP','WEB') DEFAULT NULL COMMENT 'SAX Web: WEB = a API le o feed de pedidos e processa a fila desta empresa (o desktop deve pular). NULL = desktop';

/***ADICIONANDO CAMPO VENDEDOR_PADRAO_ID EM INTEGRACAO_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_anymarket` ADD COLUMN `VENDEDOR_PADRAO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: vendedor dos pedidos sem vendedor ligado ao marketplace (cad_vend.CODIGO); o pedido entra com aviso';

/***ADICIONANDO CAMPO TRANSPORTADORA_PADRAO_ID EM INTEGRACAO_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_anymarket` ADD COLUMN `TRANSPORTADORA_PADRAO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: transportadora quando a do pedido nao tem cadastro em transportadora_anymarket nem pelo estado (cad_forn.CODIGO)';

/***ADICIONANDO CAMPO DATA_ALTERACAO_WEB EM INTEGRACAO_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_anymarket` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima gravacao da configuracao pela web';

/***REMOVENDO SETORES REPETIDOS EM INTEGRACAO_ANYMARKET_SETOR_EST (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE a FROM `banco_principal`.`integracao_anymarket_setor_est` a JOIN `banco_principal`.`integracao_anymarket_setor_est` b ON b.`INTEGRACAO_ANYMARKET_ID` <=> a.`INTEGRACAO_ANYMARKET_ID` AND b.`SETOR_ESTOQUE_ID` <=> a.`SETOR_ESTOQUE_ID` AND b.`ID` < a.`ID`;

/***CRIANDO CHAVE UNICA UNQ_ANYMARKET_SETOR_EST EM INTEGRACAO_ANYMARKET_SETOR_EST***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_anymarket_setor_est` ADD UNIQUE KEY `UNQ_ANYMARKET_SETOR_EST` (`INTEGRACAO_ANYMARKET_ID`, `SETOR_ESTOQUE_ID`);

/***ADICIONANDO CAMPO PREENCHER_FRETE EM VENDEDORES_SAX_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vendedores_sax_anymarket` ADD COLUMN `PREENCHER_FRETE` ENUM('S','N') NOT NULL DEFAULT 'S' COMMENT 'N = o frete do pedido vai so para as observacoes e sai do total (como no desktop)';

/***ORFAOS DE VENDEDORES_SAX_ANYMARKET.INTEGRACAO_ANYMARKET_ID VIRAM NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`vendedores_sax_anymarket` SET `INTEGRACAO_ANYMARKET_ID` = NULL WHERE `INTEGRACAO_ANYMARKET_ID` <> 0 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`integracao_anymarket` o WHERE o.`ID` = `vendedores_sax_anymarket`.`INTEGRACAO_ANYMARKET_ID`);

/***CRIANDO INDICE IDX_VENDEDORES_ANYMARKET_MARKETPLACE EM VENDEDORES_SAX_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vendedores_sax_anymarket` ADD INDEX `IDX_VENDEDORES_ANYMARKET_MARKETPLACE` (`INTEGRACAO_ANYMARKET_ID`, `ANYMARKET_ID`);

/***CRIANDO TABELA PEDIDO_ANYMARKET***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pedido_anymarket` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `ANYMARKET_ID` bigint(20) NOT NULL COMMENT 'id do pedido na AnyMarket (orders/{id})',
  `FEED_TOKEN` varchar(100) DEFAULT NULL COMMENT 'token do feed ainda nao confirmado (PUT orders/feeds/{id})',
  `FEED_CONFIRMADO` datetime DEFAULT NULL COMMENT 'ultima confirmacao do feed (so depois de gravar)',
  `STATUS_ANYMARKET` varchar(30) DEFAULT NULL COMMENT 'status na ultima leitura (PENDING, PAID_WAITING_SHIP, INVOICED, CANCELED...)',
  `MARKETPLACE` varchar(50) DEFAULT NULL COMMENT 'marketPlace (MERCADO_LIVRE, SHOPEE, MAGAZINE_LUIZA...)',
  `MARKETPLACE_NUMERO` varchar(60) DEFAULT NULL COMMENT 'marketPlaceNumber (numero do pedido no marketplace)',
  `CONTA` varchar(100) DEFAULT NULL COMMENT 'accountName (conta do marketplace na AnyMarket)',
  `FULFILLMENT` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = enviado pelo marketplace (Full)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `DATA_PEDIDO_ANYMARKET` datetime DEFAULT NULL COMMENT 'createdAt (horario de Brasilia)',
  `DATA_ATUALIZACAO_ANYMARKET` datetime DEFAULT NULL COMMENT 'ultima leitura do pedido na AnyMarket',
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido (itens, totais, pagamento, entrega), sem e-mail nem telefone',
  `SITUACAO` enum('AGUARDANDO','IMPORTADO','COM_ERRO','DESCARTADO','CANCELADO') NOT NULL DEFAULT 'AGUARDANDO',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: Intermediador sem cadastro)',
  `AVISOS` varchar(500) DEFAULT NULL COMMENT 'Avisos da importacao (vendedor padrao, Full a faturar manualmente...)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reimportou ou descartou',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota informada (INVOICED)',
  `RETORNO_XML_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO do ultimo XML enviado (orders/{id}/nfe)',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO do ultimo rastreio enviado',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL COMMENT 'Ultimo codigo de rastreio enviado',
  `RETORNO_STATUS` varchar(30) DEFAULT NULL COMMENT 'Ultimo status enviado pelo SAX (INVOICED, PAID_WAITING_DELIVERY, CONCLUDED, CANCELED)',
  `RETORNO_DATA` datetime DEFAULT NULL COMMENT 'Ultimo retorno enviado',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_ANYMARKET_ID` (`EMPRESA_ID`, `ANYMARKET_ID`),
  KEY `IDX_PEDIDO_ANYMARKET_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_ANYMARKET_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='AnyMarket: pedidos lidos do feed e vinculo com o cad_orca (SAX Web)';

/***REMOVENDO PRODUTOS REPETIDOS EM PRODUTO_ANYMARKET_FILIAL (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE a FROM `banco_publico`.`produto_anymarket_filial` a JOIN `banco_publico`.`produto_anymarket_filial` b ON b.`PRODUTO_ID` <=> a.`PRODUTO_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;

/***CRIANDO CHAVE UNICA UNQ_PRODUTO_ANYMARKET_FILIAL EM PRODUTO_ANYMARKET_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_anymarket_filial` ADD UNIQUE KEY `UNQ_PRODUTO_ANYMARKET_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`);

/***REMOVENDO GRADES REPETIDOS EM GRADE_ANYMARKET_FILIAL (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE a FROM `banco_publico`.`grade_anymarket_filial` a JOIN `banco_publico`.`grade_anymarket_filial` b ON b.`GRADE_ID` <=> a.`GRADE_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;

/***CRIANDO CHAVE UNICA UNQ_GRADE_ANYMARKET_FILIAL EM GRADE_ANYMARKET_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_anymarket_filial` ADD UNIQUE KEY `UNQ_GRADE_ANYMARKET_FILIAL` (`GRADE_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_PRODUTO_ANYMARKET_CODIGO EM PRODUTO_ANYMARKET_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_anymarket_ids` ADD INDEX `IDX_PRODUTO_ANYMARKET_CODIGO` (`EMPRESA_ID`, `ANYMARKET_ID`);

/***REMOVENDO CODIGOS DE GRADE REPETIDOS EM GRADE_ANYMARKET_IDS (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE a FROM `banco_publico`.`grade_anymarket_ids` a JOIN `banco_publico`.`grade_anymarket_ids` b ON b.`GRADE_ID` <=> a.`GRADE_ID` AND b.`ANYMARKET_ID` <=> a.`ANYMARKET_ID` AND b.`EMPRESA_ID` <=> a.`EMPRESA_ID` AND b.`ID` < a.`ID`;

/***CRIANDO CHAVE UNICA UNQ_GRADE_ANYMARKET_IDS EM GRADE_ANYMARKET_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_anymarket_ids` ADD UNIQUE KEY `UNQ_GRADE_ANYMARKET_IDS` (`GRADE_ID`, `ANYMARKET_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_GRADE_ANYMARKET_CODIGO EM GRADE_ANYMARKET_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_anymarket_ids` ADD INDEX `IDX_GRADE_ANYMARKET_CODIGO` (`EMPRESA_ID`, `ANYMARKET_ID`);

/***CRIANDO TABELA PADRONIZADO_ANYMARKET_IDS***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`padronizado_anymarket_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'cad_padr.CODIGO (kit)',
  `ANYMARKET_ID` varchar(20) NOT NULL DEFAULT '' COMMENT 'Codigo do SKU do kit na AnyMarket',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  `TIPO_CODIGO` enum('SKU','ID') DEFAULT 'SKU' COMMENT 'SKU = partnerId; ID = id do SKU na AnyMarket',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PADRONIZADO_ANYMARKET_ID` (`PADRONIZADO_ID`, `ANYMARKET_ID`, `EMPRESA_ID`),
  KEY `IDX_PADRONIZADO_ANYMARKET_CODIGO` (`EMPRESA_ID`, `ANYMARKET_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='AnyMarket: codigo do kit (padronizado) na AnyMarket por empresa (SAX Web)';

/***CRIANDO INDICE IDX_TRANSPORTADORA_ANYMARKET_CODIGO EM TRANSPORTADORA_ANYMARKET***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`transportadora_anymarket` ADD INDEX `IDX_TRANSPORTADORA_ANYMARKET_CODIGO` (`ANYMARKET_ID`);

/***REMOVENDO ESTADOS REPETIDOS EM FORNECEDOR_ANYMARKET_ESTADOS (FICA O DE MENOR ID)***/
/***IGNORAR_FALHA***/
DELETE a FROM `banco_publico`.`fornecedor_anymarket_estados` a JOIN `banco_publico`.`fornecedor_anymarket_estados` b ON b.`FORNECEDOR_ID` <=> a.`FORNECEDOR_ID` AND b.`ESTADO` <=> a.`ESTADO` AND b.`ID` < a.`ID`;

/***CRIANDO CHAVE UNICA UNQ_FORNECEDOR_ANYMARKET_ESTADO EM FORNECEDOR_ANYMARKET_ESTADOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`fornecedor_anymarket_estados` ADD UNIQUE KEY `UNQ_FORNECEDOR_ANYMARKET_ESTADO` (`FORNECEDOR_ID`, `ESTADO`);

/***CRIANDO TABELA LOG_ANYMARKET***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`log_anymarket` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL base e sem o token)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, fila, estoque, preco...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_ANYMARKET_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_ANYMARKET_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='AnyMarket: log das chamadas a AnyMarket (SAX Web)';

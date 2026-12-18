/*** SAX WEB: script_integracao_lojaintegrada.sql ***/

/***CRIANDO CHAVE UNICA UNQ_INTEGRACAO_LOJAINTEGRADA_EMPRESA EM INTEGRACAO_LOJAINTEGRADA (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD UNIQUE KEY `UNQ_INTEGRACAO_LOJAINTEGRADA_EMPRESA` (`EMPRESA_ID`);

/***ADICIONANDO CAMPO PROCESSADO_POR EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT 'SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa (o desktop deve pular). NULL = desktop';

/***ADICIONANDO CAMPO CREDENCIAIS_WEB EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT 'SAX Web: chave da API e chave da aplicacao cifradas pela API (AES-256-GCM, chave fora do banco)';

/***ADICIONANDO CAMPO SETOR_PEDIDO_ID EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: setor de estoque dos pedidos importados (vazio = 1o setor de integracao_lojaintegrada_set_es)';

/***ADICIONANDO CAMPO TRANSPORTADORA_PADRAO_ID EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `TRANSPORTADORA_PADRAO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: transportadora quando a forma de envio da loja nao tem cadastro (cad_forn.LOJAINTEGRADA_ID) nem estado';

/***ADICIONANDO CAMPO FRETE_PEDIDO EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `FRETE_PEDIDO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: modalidade do frete dos pedidos (C, F, T, R, D, S). NULL = C (CIF, como o desktop)';

/***ADICIONANDO CAMPO IMPORTAR_EM_ANALISE EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `IMPORTAR_EM_ANALISE` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = pedido com pagamento em analise entra como orcamento (junto com aguardando pagamento). NULL = S';

/***ADICIONANDO CAMPO INTEGRAR_ESTOQUE EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `INTEGRAR_ESTOQUE` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o estoque dos produtos ligados. NULL = S';

/***ADICIONANDO CAMPO INTEGRAR_PRECO EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `INTEGRAR_PRECO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o preco (cheio, promocional e custo) dos produtos ligados. NULL = S';

/***ADICIONANDO CAMPO ENVIAR_CUSTO EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `ENVIAR_CUSTO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o custo medio junto com o preco (o desktop enviava). NULL = S';

/***ADICIONANDO CAMPO ENVIAR_NOTA EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `ENVIAR_NOTA` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = informa a NF-e autorizada no pedido da loja. NULL = S';

/***ADICIONANDO CAMPO SITUACAO_FATURADO EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `SITUACAO_FATURADO` VARCHAR(50) DEFAULT NULL COMMENT 'SAX Web: situacao do pedido na loja ao autorizar a nota (ex.: pedido_em_separacao, vazio = nao muda)';

/***ADICIONANDO CAMPO ENVIAR_RASTREIO EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `ENVIAR_RASTREIO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o codigo de rastreio e a situacao pedido_enviado/pedido_entregue. NULL = S';

/***ADICIONANDO CAMPO ENVIAR_CANCELAMENTO EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `ENVIAR_CANCELAMENTO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = pedido cancelado no SAX vira pedido_cancelado na loja. NULL = S';

/***ADICIONANDO CAMPO CONFERENCIA_NOTURNA EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = reenvia de madrugada o estoque e o preco de todos os produtos ligados. NULL = N';

/***ADICIONANDO CAMPO ULTIMA_CONFERENCIA EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima conferencia noturna de estoque e preco';

/***ADICIONANDO CAMPO DATA_ALTERACAO_WEB EM INTEGRACAO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima gravacao da configuracao pela web';

/***CRIANDO CHAVE UNICA UNQ_LOJAINTEGRADA_SET_ES EM INTEGRACAO_LOJAINTEGRADA_SET_ES (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_lojaintegrada_set_es` ADD UNIQUE KEY `UNQ_LOJAINTEGRADA_SET_ES` (`INTEGRACAO_LOJAINTEGRADA_ID`, `SETOR_ESTOQUE_ID`);

/***CRIANDO INDICE IDX_VENDEDORES_LOJAINTEGRADA_CUPOM EM VENDEDORES_SAX_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vendedores_sax_lojaintegrada` ADD INDEX `IDX_VENDEDORES_LOJAINTEGRADA_CUPOM` (`INTEGRACAO_LOJAINTEGRADA_ID`, `LOJAINTEGRADA_ID`);

/***CRIANDO TABELA INTEGRACAO_LOJAINTEGRADA_PAGAMENTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`integracao_lojaintegrada_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` varchar(100) NOT NULL COMMENT 'Codigo da forma de pagamento na loja (pagamentos[].forma_pagamento.codigo), ex.: pagali-cartao, pix, boleto',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome da forma para o usuario',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Forma/condicao de pagamento do SAX (opcional): prazos das parcelas',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_LOJAINTEGRADA_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_LOJAINTEGRADA_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_LOJAINTEGRADA_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Loja Integrada: de-para das formas de pagamento da loja (SAX Web)';

/***CRIANDO TABELA PEDIDO_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pedido_lojaintegrada` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` bigint(20) NOT NULL COMMENT 'Numero do pedido na loja (usado nas chamadas e visto pelo cliente)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `SITUACAO_LOJA` varchar(50) DEFAULT NULL COMMENT 'situacao.codigo do pedido na loja (aguardando_pagamento, pedido_pago...)',
  `FORMA_PAGAMENTO` varchar(100) DEFAULT NULL COMMENT 'forma_pagamento.codigo do 1o pagamento',
  `ENVIO_ID` int(11) DEFAULT NULL COMMENT 'envios[0].id (usado para mandar o rastreio)',
  `DATA_MODIFICACAO_LOJA` datetime DEFAULT NULL COMMENT 'data_modificacao do pedido na ultima leitura (horario da loja)',
  `DATA_PEDIDO_LOJA` datetime DEFAULT NULL COMMENT 'data_criacao do pedido na loja',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da loja (itens, totais, pagamento, entrega)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado, C cancelado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: forma de pagamento sem de-para)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota informada a loja',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO do ultimo rastreio enviado',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL COMMENT 'Ultimo codigo de rastreio enviado a loja',
  `RETORNO_SITUACAO` varchar(50) DEFAULT NULL COMMENT 'Ultima situacao enviada a loja pelo SAX',
  `RETORNO_DATA` datetime DEFAULT NULL COMMENT 'Ultimo retorno enviado a loja',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_LOJAINTEGRADA_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_LOJAINTEGRADA_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_LOJAINTEGRADA_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Loja Integrada: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';

/***CRIANDO TABELA GRADE_LOJAINTEGRADA_FILIAL***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`grade_lojaintegrada_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_LOJAINTEGRADA` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_LOJAINTEGRADA_FILIAL` (`GRADE_ID`, `EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;

/***CRIANDO CHAVE UNICA UNQ_PRODUTO_LOJAINTEGRADA_FILIAL EM PRODUTO_LOJAINTEGRADA_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_lojaintegrada_filial` ADD UNIQUE KEY `UNQ_PRODUTO_LOJAINTEGRADA_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`);

/***CRIANDO CHAVE UNICA UNQ_PADRONIZADO_LOJAINTEGRADA_FILIAL EM PADRONIZADO_LOJAINTEGRADA_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_lojaintegrada_filial` ADD UNIQUE KEY `UNQ_PADRONIZADO_LOJAINTEGRADA_FILIAL` (`PADRONIZADO_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_PRODUTO_LOJAINTEGRADA_CODIGO EM PRODUTO_LOJAINTEGRADA_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_lojaintegrada_ids` ADD INDEX `IDX_PRODUTO_LOJAINTEGRADA_CODIGO` (`EMPRESA_ID`, `LOJAINTEGRADA_ID`);

/***CRIANDO INDICE IDX_GRADE_LOJAINTEGRADA_CODIGO EM GRADE_LOJAINTEGRADA_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_lojaintegrada_ids` ADD INDEX `IDX_GRADE_LOJAINTEGRADA_CODIGO` (`EMPRESA_ID`, `LOJAINTEGRADA_ID`);

/***CRIANDO INDICE IDX_PADRONIZADO_LOJAINTEGRADA_CODIGO EM PADRONIZADO_LOJAINTEGRADA_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_lojaintegrada_ids` ADD INDEX `IDX_PADRONIZADO_LOJAINTEGRADA_CODIGO` (`EMPRESA_ID`, `LOJAINTEGRADA_ID`);

/***CRIANDO TABELA LOG_LOJAINTEGRADA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`log_lojaintegrada` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja e sem a query, que leva as chaves)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, estoque, preco...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_LOJAINTEGRADA_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_LOJAINTEGRADA_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Loja Integrada: log das chamadas a loja (SAX Web)';

/*** SAX WEB: script_integracao_tray.sql ***/

/***CRIANDO CHAVE UNICA UNQ_INTEGRACAO_TRAY_EMPRESA EM INTEGRACAO_TRAY (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD UNIQUE KEY `UNQ_INTEGRACAO_TRAY_EMPRESA` (`EMPRESA_ID`);

/***ADICIONANDO CAMPO PROCESSADO_POR EM INTEGRACAO_TRAY***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT 'SAX Web: WEB = a API importa os pedidos e processa a fila desta empresa. NULL = desktop';

/***ADICIONANDO CAMPO CREDENCIAIS_WEB EM INTEGRACAO_TRAY***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT 'SAX Web: acesso (tokens) e FTP cifrados pela API (AES-256-GCM, chave fora do banco). Os campos do desktop nao sao alterados';

/***ADICIONANDO CAMPO SETOR_PEDIDO_ID EM INTEGRACAO_TRAY***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: setor de estoque dos pedidos importados (vazio = 1o setor de integracao_tray_setor_estoq)';

/***ADICIONANDO CAMPO FRETE_PEDIDO EM INTEGRACAO_TRAY***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD COLUMN `FRETE_PEDIDO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: modalidade do frete dos pedidos (C, F, T, R, D, S). NULL = C (CIF, como o desktop)';

/***ADICIONANDO CAMPO INTEGRAR_PRODUTO EM INTEGRACAO_TRAY***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD COLUMN `INTEGRAR_PRODUTO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envia o cadastro dos produtos, grades e categorias ligados. NULL = S';

/***ADICIONANDO CAMPO CONFERENCIA_NOTURNA EM INTEGRACAO_TRAY***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = reenvia de madrugada o estoque e o preco de todos os anuncios ligados. NULL = N';

/***ADICIONANDO CAMPO ULTIMA_CONFERENCIA EM INTEGRACAO_TRAY***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima conferencia de estoque e preco';

/***ADICIONANDO CAMPO DATA_ALTERACAO_WEB EM INTEGRACAO_TRAY***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima gravacao da configuracao pela web';

/***CRIANDO CHAVE UNICA UNQ_TRAY_SETOR_ESTOQUE_WEB EM INTEGRACAO_TRAY_SETOR_ESTOQ (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_tray_setor_estoq` ADD UNIQUE KEY `UNQ_TRAY_SETOR_ESTOQUE_WEB` (`INTEGRACAO_TRAY_ID`, `SETOR_ESTOQUE_ID`);

/***CRIANDO TABELA INTEGRACAO_TRAY_PAGAMENTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`integracao_tray_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` varchar(100) NOT NULL COMMENT 'Nome da forma de pagamento na loja (payment_method)',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Descricao para o usuario',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Forma/condicao de pagamento do SAX (opcional): prazos das parcelas',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_TRAY_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_TRAY_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_TRAY_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Tray: de-para das formas de pagamento da loja (SAX Web)';

/***CRIANDO TABELA PEDIDO_TRAY***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pedido_tray` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` varchar(40) NOT NULL COMMENT 'id do pedido na loja (gravado tambem em cad_orca.ID_INTERNA e COD_EXTERNO, como o desktop)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `STATUS_LOJA` varchar(60) DEFAULT NULL COMMENT 'situacao do pedido na loja na ultima vez em que foi tratado (NULL = ainda nao tratado)',
  `MODIFICADO_LOJA` varchar(20) DEFAULT NULL COMMENT 'data da ultima alteracao na loja (modified) quando foi tratado',
  `CANAL_VENDA` varchar(100) DEFAULT NULL COMMENT 'canal do pedido (point_sale)',
  `NUMERO_MARKETPLACE` varchar(60) DEFAULT NULL COMMENT 'numero do pedido no marketplace de origem',
  `FORMA_PAGAMENTO` varchar(100) DEFAULT NULL COMMENT 'forma de pagamento na loja (payment_method)',
  `DATA_PEDIDO_LOJA` datetime DEFAULT NULL COMMENT 'data do pedido na loja',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da loja (itens, totais, pagamento, entrega)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado, C cancelado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Aviso para o usuario (ex.: forma de pagamento sem de-para, cancelado na loja)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro ou motivo da espera',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `ULTIMA_CONSULTA` datetime DEFAULT NULL COMMENT 'Ultima consulta do orcamento na loja depois que saiu das listas',
  `COMPRA_SITUACAO` varchar(10) DEFAULT NULL COMMENT 'Pedido de compra automatico: PENDENTE, GERADA, SEM_COMPRA ou ERRO. NULL = nao se aplica',
  `COMPRA_MENSAGEM` text COMMENT 'Pedidos de compra gerados ou o ultimo erro',
  `COMPRA_TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `COMPRA_PROXIMA` datetime DEFAULT NULL COMMENT 'Proxima tentativa automatica do pedido de compra',
  `RETORNO_NOTA_ID` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota enviada a loja',
  `RETORNO_RASTREIO_ID` int(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO enviado a loja',
  `RETORNO_RASTREIO` varchar(60) DEFAULT NULL COMMENT 'Codigo de rastreio enviado a loja',
  `RETORNO_STATUS` varchar(20) DEFAULT NULL COMMENT 'Ultimo aviso a loja: nota ou enviado',
  `RETORNO_DATA` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_TRAY_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_TRAY_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_TRAY_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IDX_PEDIDO_TRAY_COMPRA` (`COMPRA_SITUACAO`, `COMPRA_PROXIMA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Tray: pedidos lidos da loja e vinculo com o cad_orca (SAX Web)';

/***CRIANDO TABELA TRAY_FOTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`tray_foto` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `TIPO` varchar(10) NOT NULL COMMENT 'PRODUTO ou VARIACAO (tipo do anuncio na loja)',
  `TRAY_ID` int(10) NOT NULL COMMENT 'Codigo do anuncio na loja',
  `ASSINATURA` varchar(64) NOT NULL COMMENT 'Resumo das fotos enviadas (muda quando uma foto muda)',
  `QUANTIDADE` tinyint(3) NOT NULL DEFAULT '0' COMMENT 'Posicoes ocupadas na loja no ultimo envio',
  `DATA_ENVIO` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_TRAY_FOTO` (`EMPRESA_ID`, `TIPO`, `TRAY_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Tray: fotos ja enviadas a cada anuncio (SAX Web)';

/***CRIANDO CHAVE UNICA UNQ_PRODUTO_TRAY_FILIAL EM PRODUTO_TRAY_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_tray_filial` ADD UNIQUE KEY `UNQ_PRODUTO_TRAY_FILIAL` (`PRODUTO_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_PRODUTO_TRAY_EMPRESA EM PRODUTO_TRAY_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_tray_filial` ADD INDEX `IDX_PRODUTO_TRAY_EMPRESA` (`EMPRESA_ID`, `PRODUTO_ID`);

/***CRIANDO INDICE IDX_PRODUTO_TRAY_CODIGO EM PRODUTO_TRAY_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_tray_ids` ADD INDEX `IDX_PRODUTO_TRAY_CODIGO` (`EMPRESA_ID`, `TRAY_ID`);

/***CRIANDO CHAVE UNICA UNQ_GRADE_TRAY_FILIAL EM GRADE_TRAY_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_tray_filial` ADD UNIQUE KEY `UNQ_GRADE_TRAY_FILIAL` (`GRADE_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_GRADE_TRAY_EMPRESA EM GRADE_TRAY_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_tray_filial` ADD INDEX `IDX_GRADE_TRAY_EMPRESA` (`EMPRESA_ID`, `GRADE_ID`);

/***CRIANDO INDICE IDX_GRADE_TRAY_CODIGO EM GRADE_TRAY_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`grade_tray_ids` ADD INDEX `IDX_GRADE_TRAY_CODIGO` (`EMPRESA_ID`, `TRAY_ID`);

/***CRIANDO CHAVE UNICA UNQ_PADRONIZADO_TRAY_FILIAL EM PADRONIZADO_TRAY_FILIAL (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_tray_filial` ADD UNIQUE KEY `UNQ_PADRONIZADO_TRAY_FILIAL` (`PADRONIZADO_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_PADRONIZADO_TRAY_EMPRESA EM PADRONIZADO_TRAY_FILIAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_tray_filial` ADD INDEX `IDX_PADRONIZADO_TRAY_EMPRESA` (`EMPRESA_ID`, `PADRONIZADO_ID`);

/***CRIANDO INDICE IDX_PADRONIZADO_TRAY_CODIGO EM PADRONIZADO_TRAY_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`padronizado_tray_ids` ADD INDEX `IDX_PADRONIZADO_TRAY_CODIGO` (`EMPRESA_ID`, `TRAY_ID`);

/***CRIANDO INDICE IDX_TRANSPORTADORA_TRAY_CODIGO EM FORNECEDOR_TRANSPORTAD_TRAY_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`fornecedor_transportad_tray_ids` ADD INDEX `IDX_TRANSPORTADORA_TRAY_CODIGO` (`TRAY_ID`);

/***CRIANDO INDICE IDX_FORNECEDOR_MARKETPLACE_CODIGO EM FORNECEDOR_MARKETPLACES_IDS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`fornecedor_marketplaces_ids` ADD INDEX `IDX_FORNECEDOR_MARKETPLACE_CODIGO` (`MARKETPLACE`, `MARKETPLACE_ID`);

/***CRIANDO TABELA LOG_TRAY***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`log_tray` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL da loja e sem o acesso)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos, fila...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_TRAY_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_TRAY_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Tray: log das chamadas a loja (SAX Web)';

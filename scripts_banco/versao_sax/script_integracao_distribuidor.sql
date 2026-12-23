/*** SAX WEB: script_integracao_distribuidor.sql ***/

/***CRIANDO CHAVE UNICA UNQ_INTEGRACAO_DISTRIBUIDOR_EMPRESA EM INTEGRACAO_DISTRIBUIDOR (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD UNIQUE KEY `UNQ_INTEGRACAO_DISTRIBUIDOR_EMPRESA` (`EMPRESA_ID`);

/***ADICIONANDO CAMPO PROCESSADO_POR EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT 'SAX Web: WEB = a API importa os pedidos e envia os produtos desta empresa. NULL = desktop';

/***ADICIONANDO CAMPO CREDENCIAIS_WEB EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT 'SAX Web: usuario, senha e identificador cifrados pela API (AES-256-GCM, chave fora do banco). Os campos do desktop nao sao alterados';

/***ADICIONANDO CAMPO TOKEN_WEB EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `TOKEN_WEB` TEXT COMMENT 'SAX Web: token de acesso cifrado pela API, renovado sozinho quando vence';

/***ADICIONANDO CAMPO VENDEDOR_PADRAO_ID EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `VENDEDOR_PADRAO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: vendedor do pedido quando o e-mail do vendedor nao identifica um so colaborador';

/***ADICIONANDO CAMPO SETOR_PEDIDO_ID EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `SETOR_PEDIDO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: setor de estoque dos pedidos importados (o desktop usava o setor 1)';

/***ADICIONANDO CAMPO TIPO_RECEBIMENTO_PADRAO_ID EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `TIPO_RECEBIMENTO_PADRAO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: tipo de recebimento das parcelas sem ligacao propria';

/***ADICIONANDO CAMPO FORMA_PAGAMENTO_PADRAO_ID EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `FORMA_PAGAMENTO_PADRAO_ID` INT(10) DEFAULT NULL COMMENT 'SAX Web: forma de pagamento quando a do distribuidor nao tem ligacao nem codigo igual no SAX';

/***ADICIONANDO CAMPO STATUS_CANCELADOS EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `STATUS_CANCELADOS` VARCHAR(50) DEFAULT NULL COMMENT 'SAX Web: codigos de status do distribuidor que significam cancelado, separados por virgula';

/***ADICIONANDO CAMPO CALCULO_ESTOQUE EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `CALCULO_ESTOQUE` VARCHAR(20) DEFAULT NULL COMMENT 'SAX Web: estoque enviado: ESTOQUE_ATUAL (NULL) ou ESTOQUE_REAL. O desktop enviava 10 fixo';

/***ADICIONANDO CAMPO SETORES_ESTOQUE EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `SETORES_ESTOQUE` VARCHAR(200) DEFAULT NULL COMMENT 'SAX Web: setores somados no estoque enviado (setores.CODIGO separados por virgula)';

/***ADICIONANDO CAMPO ULTIMA_LEITURA EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `ULTIMA_LEITURA` DATETIME DEFAULT NULL COMMENT 'SAX Web: inicio da ultima leitura completa dos pedidos';

/***ADICIONANDO CAMPO DATA_ALTERACAO_WEB EM INTEGRACAO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_distribuidor` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima gravacao da configuracao pela web';

/***CRIANDO TABELA INTEGRACAO_DISTRIBUIDOR_PAGAMENTO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`integracao_distribuidor_pagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `FORMA` int(10) NOT NULL COMMENT 'Codigo da forma de pagamento no distribuidor (forma_pagamento)',
  `DESCRICAO` varchar(100) DEFAULT NULL COMMENT 'Nome da forma para o usuario',
  `FORMA_PAGAMENTO_ID` int(10) DEFAULT NULL COMMENT 'cad_fpgt.CODIGO',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO (vazio = o tipo padrao da integracao)',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DISTRIBUIDOR_PAGAMENTO_FORMA` (`EMPRESA_ID`, `FORMA`),
  KEY `IDX_DISTRIBUIDOR_PAGAMENTO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_DISTRIBUIDOR_PAGAMENTO_FPGT` (`FORMA_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='API Distribuidor: ligacao das formas de pagamento (SAX Web)';

/***CRIANDO TABELA PEDIDO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pedido_distribuidor` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` varchar(20) NOT NULL COMMENT 'id do pedido no distribuidor (tambem em cad_orca.ID_INTERNA e APIDISTRIBUIDOR_ID, como o desktop)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do orcamento/pedido gravado no SAX',
  `STATUS_DISTRIBUIDOR` varchar(20) DEFAULT NULL COMMENT 'Codigo do status no distribuidor',
  `CANCELADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = cancelado no distribuidor',
  `FORMA_PAGAMENTO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da forma de pagamento no distribuidor (0 = nao informada)',
  `VENDEDOR_EMAIL` varchar(100) DEFAULT NULL,
  `INTEGRADOR_NOME` varchar(100) DEFAULT NULL,
  `INTEGRADOR_DOCUMENTO` varchar(20) DEFAULT NULL,
  `DATA_PEDIDO_DISTRIBUIDOR` datetime DEFAULT NULL,
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `DADOS` mediumtext COMMENT 'JSON do pedido na ultima leitura (a API do distribuidor nao le um pedido pelo id)',
  `ASSINATURA` char(40) DEFAULT NULL COMMENT 'Conteudo que esta no SAX (da importacao ou da ultima atualizacao)',
  `ASSINATURA_LIDA` char(40) DEFAULT NULL COMMENT 'Ultimo conteudo lido: diferente de ASSINATURA = alterado no distribuidor',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P aguardando, I importado, E erro, G descartado',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Aviso ou erro para o usuario',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Texto completo do aviso ou erro',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou, atualizou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_DISTRIBUIDOR_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_DISTRIBUIDOR_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_DISTRIBUIDOR_SITUACAO` (`EMPRESA_ID`, `SITUACAO`),
  KEY `IDX_PEDIDO_DISTRIBUIDOR_DATA` (`DATA_PEDIDO_DISTRIBUIDOR`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='API Distribuidor: pedidos lidos e vinculo com o cad_orca (SAX Web)';

/***INCLUINDO A PERMISSAO 1069 - API DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1069 - API Distribuidor'), '1069', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '433' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1069') LIMIT 1;

/***INCLUINDO A FUNCAO 1069.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1069', 'API Distribuidor', 'Consultar pedidos', '01', '1069.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1069.01');

/***INCLUINDO A FUNCAO 1069.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1069', 'API Distribuidor', 'Sincronizar pedidos', '02', '1069.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1069.02');

/***INCLUINDO A FUNCAO 1069.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1069', 'API Distribuidor', 'Enviar produtos', '03', '1069.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1069.03');

/***INCLUINDO A FUNCAO 1069.04***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1069', 'API Distribuidor', 'Excluir pendencias', '04', '1069.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1069.04');

/***CRIANDO CHAVE UNICA UNQ_PRODUTO_DISTRIBUIDOR EM PRODUTO_DISTRIBUIDOR (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_distribuidor` ADD UNIQUE KEY `UNQ_PRODUTO_DISTRIBUIDOR` (`PRODUTO_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_PRODUTO_DISTRIBUIDOR_EMPRESA EM PRODUTO_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`produto_distribuidor` ADD INDEX `IDX_PRODUTO_DISTRIBUIDOR_EMPRESA` (`EMPRESA_ID`, `PRODUTO_ID`);

/***CRIANDO TABELA LOG_DISTRIBUIDOR***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`log_distribuidor` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Caminho chamado (sem a URL do distribuidor)',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Status HTTP (0 = sem resposta)',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, pedidos ou produto',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Mensagem de erro resumida (dados pessoais mascarados)',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_DISTRIBUIDOR_EMPRESA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_DISTRIBUIDOR_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='API Distribuidor: log das chamadas (SAX Web)';

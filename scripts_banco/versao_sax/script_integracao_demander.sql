/*** SAX WEB: script_integracao_demander.sql ***/

/***CRIANDO CHAVE UNICA UNQ_INTEGRACAO_DEMANDER_EMPRESA EM INTEGRACAO_DEMANDER (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_demander` ADD UNIQUE KEY `UNQ_INTEGRACAO_DEMANDER_EMPRESA` (`EMPRESA_ID`);

/***ADICIONANDO CAMPO PROCESSADO_POR EM INTEGRACAO_DEMANDER***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_demander` ADD COLUMN `PROCESSADO_POR` VARCHAR(10) DEFAULT NULL COMMENT 'SAX Web: WEB = a API importa os pedidos desta empresa (o desktop pula). NULL = desktop';

/***ADICIONANDO CAMPO CREDENCIAIS_WEB EM INTEGRACAO_DEMANDER***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_demander` ADD COLUMN `CREDENCIAIS_WEB` TEXT COMMENT 'SAX Web: token da Demander cifrado pela API (AES-256-GCM, chave fora do banco)';

/***ADICIONANDO CAMPO DATA_ALTERACAO_WEB EM INTEGRACAO_DEMANDER***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_demander` ADD COLUMN `DATA_ALTERACAO_WEB` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima gravacao dos parametros pela web';

/***CENTRO DE CUSTO QUE NAO EXISTE MAIS NA INTEGRACAO DEMANDER VIRA NULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`integracao_demander` SET `CENTRO_CUSTO_PEDIDO_ID` = NULL WHERE `CENTRO_CUSTO_PEDIDO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`centro_custo` c WHERE c.`CODIGO` = `integracao_demander`.`CENTRO_CUSTO_PEDIDO_ID`);

/***STATUS QUE NAO EXISTE MAIS NA INTEGRACAO DEMANDER VIRA NULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`integracao_demander` SET `STATUS_PEDIDO_ID` = NULL WHERE `STATUS_PEDIDO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`cad_status` s WHERE s.`CODIGO` = `integracao_demander`.`STATUS_PEDIDO_ID`);

/***SETOR DE ESTOQUE QUE NAO EXISTE MAIS NA INTEGRACAO DEMANDER VIRA NULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`integracao_demander` SET `SETOR_ESTOQUE_PADRAO_ID` = NULL WHERE `SETOR_ESTOQUE_PADRAO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`setores` s WHERE s.`CODIGO` = `integracao_demander`.`SETOR_ESTOQUE_PADRAO_ID`);

/***TABELA DE PRECOS QUE NAO EXISTE MAIS NA INTEGRACAO DEMANDER VIRA NULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`integracao_demander` SET `TABELA_PRECO_PEDIDO_PADRAO_ID` = NULL WHERE `TABELA_PRECO_PEDIDO_PADRAO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`tab_precos` t WHERE t.`CODIGO` = `integracao_demander`.`TABELA_PRECO_PEDIDO_PADRAO_ID`);

/***TIPO DE PEDIDO QUE NAO EXISTE MAIS NA INTEGRACAO DEMANDER VIRA NULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`integracao_demander` SET `TIPO_PEDIDO_PADRAO_ID` = NULL WHERE `TIPO_PEDIDO_PADRAO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`tipos_pedidos` t WHERE t.`CODIGO` = `integracao_demander`.`TIPO_PEDIDO_PADRAO_ID`);

/***CRIANDO CHAVE UNICA UNQ_DEMANDER_TIPO_PEDIDO (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`demander_tipo_pedido` ADD UNIQUE KEY `UNQ_DEMANDER_TIPO_PEDIDO` (`INTEGRACAO_DEMANDER_ID`, `TIPO_PEDIDO_ID`);

/***CRIANDO CHAVE UNICA UNQ_FATURAMENTO_PEDIDO_DEMANDER (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`faturamento_pedido_demander` ADD UNIQUE KEY `UNQ_FATURAMENTO_PEDIDO_DEMANDER` (`INTEGRACAO_DEMANDER_ID`, `EMPRESA_ID`);

/***CRIANDO INDICE IDX_CAD_CLIE_DEMANDER EM CAD_CLIE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_clie` ADD KEY `IDX_CAD_CLIE_DEMANDER` (`DEMANDER_ID`);

/***CRIANDO TABELA PEDIDO_DEMANDER***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pedido_demander` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL,
  `NUMERO` bigint(20) NOT NULL COMMENT 'Numero do pedido na Demander (registro 16, campo 12, vai para cad_orca.COD_EXTERNO e ID_INTERNA)',
  `IDENTIFICADOR` bigint(20) DEFAULT NULL COMMENT 'Identificador do pedido na Demander (registro 16, campo 1, vai para cad_orca.DEMANDER_ID)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento gravado no SAX',
  `STATUS_DEMANDER` int(10) DEFAULT NULL COMMENT 'Codigo do status do pedido na Demander',
  `CANCELADO_DEMANDER` enum('N','S') NOT NULL DEFAULT 'N',
  `DATA_PEDIDO_DEMANDER` datetime DEFAULT NULL COMMENT 'Data e hora de emissao na Demander',
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VENDEDOR_ID` int(10) DEFAULT NULL COMMENT 'Codigo do vendedor informado pela Demander (cad_vend.CODIGO)',
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `LINHAS` mediumtext COMMENT 'Linhas do arquivo da Demander deste pedido (registros 16, 17 e o 18 do cliente)',
  `ASSINATURA` char(40) DEFAULT NULL COMMENT 'SHA-1 das linhas: igual = sem mudanca desde a ultima leitura',
  `SITUACAO` enum('AGUARDANDO','IMPORTADO','COM_ERRO','DESCARTADO','CANCELADO') NOT NULL DEFAULT 'AGUARDANDO',
  `ORIGEM` enum('LEITURA','PRONTA_ENTREGA') NOT NULL DEFAULT 'LEITURA' COMMENT 'LEITURA = rotina/sincronizar, PRONTA_ENTREGA = enviado pela Demander',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: vendedor nao encontrado)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Ultimo erro ou avisos',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_DEMANDER_NUMERO` (`EMPRESA_ID`, `NUMERO`),
  KEY `IDX_PEDIDO_DEMANDER_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_DEMANDER_SITUACAO` (`EMPRESA_ID`, `SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IDX_PEDIDO_DEMANDER_DATA` (`DATA_PEDIDO_DEMANDER`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Demander: pedidos lidos do portal B2B (SAX Web)';

/***CRIANDO TABELA LOG_DEMANDER***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`log_demander` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL,
  `ROTA` varchar(250) DEFAULT NULL COMMENT 'Etapa da chamada (consulta do periodo ou download do arquivo), sem token',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT 'HTTP, 0 = sem resposta',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL,
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Resumo do erro, com dados pessoais mascarados',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_DEMANDER_EMPRESA` (`EMPRESA_ID`, `DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Demander: log das chamadas da API do SAX Web';

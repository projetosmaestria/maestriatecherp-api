/*** SAX WEB: script_integracao_mercos_pedidos.sql ***/

/***CRIANDO TABELA PEDIDO_MERCOS_IMPORTACAO (PEDIDOS DA MERCOS LIDOS PELO SAX WEB)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pedido_mercos_importacao` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL COMMENT 'Empresa (FILIAL) da integracao que leu o pedido',
  `MERCOS_ID` bigint(20) NOT NULL COMMENT 'id do pedido na Mercos (vai para cad_orca.COD_EXTERNO)',
  `NUMERO` varchar(20) DEFAULT NULL COMMENT 'numero do pedido na Mercos (visto pelo representante)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento de venda gravado no SAX',
  `PEDIDO_COMPRA_ID` int(10) DEFAULT NULL COMMENT 'cad_comp.CODIGO quando o tipo de pedido da Mercos vira pedido de compra',
  `STATUS_MERCOS` enum('CANCELADO','ORCAMENTO','PEDIDO') DEFAULT NULL COMMENT 'status do pedido na Mercos na ultima leitura (0, 1 e 2 na API)',
  `DATA_ALTERACAO_MERCOS` datetime DEFAULT NULL COMMENT 'ultima_alteracao do pedido na ultima leitura (horario da Mercos)',
  `DATA_EMISSAO` date DEFAULT NULL COMMENT 'data_emissao do pedido na Mercos',
  `CLIENTE_MERCOS_ID` bigint(20) DEFAULT NULL,
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da Mercos (itens, totais, pagamento, entrega)',
  `SITUACAO` enum('AGUARDANDO','IMPORTADO','COM_ERRO','DESCARTADO','CANCELADO') NOT NULL DEFAULT 'AGUARDANDO',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: forma de pagamento sem vinculo)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Pendencias e ultimo erro, uma por linha',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_MERCOS_IMPORTACAO` (`EMPRESA_ID`, `MERCOS_ID`),
  KEY `IDX_PEDIDO_MERCOS_IMPORTACAO_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_MERCOS_IMPORTACAO_COMPRA` (`PEDIDO_COMPRA_ID`),
  KEY `IDX_PEDIDO_MERCOS_IMPORTACAO_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IDX_PEDIDO_MERCOS_IMPORTACAO_EMISSAO` (`DATA_EMISSAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Mercos: pedidos lidos pela API do SAX Web e o pedido gravado no SAX';

/***CRIANDO INDICE IDX_CAD_COMP_CODIGO_EXTERNO EM CAD_COMP (FALHA SE JA EXISTIR)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cad_comp` ADD INDEX `IDX_CAD_COMP_CODIGO_EXTERNO` (`CODIGO_EXTERNO`);

/***UNINDO REPETIDOS DE SETOR_ESTOQUE_TIPO_PEDID_MERCOS (MESMO COLABORADOR E TIPO DE PEDIDO: FICA O MAIS RECENTE)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_publico`.`setor_estoque_tipo_pedid_mercos` WHERE ID IN (SELECT ID FROM (SELECT s.ID FROM `banco_publico`.`setor_estoque_tipo_pedid_mercos` s JOIN (SELECT VENDEDOR_ID, TIPO_PEDIDO_ID, MAX(ID) AS fica FROM `banco_publico`.`setor_estoque_tipo_pedid_mercos` GROUP BY VENDEDOR_ID, TIPO_PEDIDO_ID HAVING COUNT(*) > 1) r ON r.VENDEDOR_ID = s.VENDEDOR_ID AND r.TIPO_PEDIDO_ID = s.TIPO_PEDIDO_ID WHERE s.ID <> r.fica) apagar);

/***CRIANDO CHAVE UNICA UNQ_SETOR_TIPO_PEDIDO_MERCOS EM SETOR_ESTOQUE_TIPO_PEDID_MERCOS (FALHA SE JA EXISTIR)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`setor_estoque_tipo_pedid_mercos` ADD UNIQUE KEY `UNQ_SETOR_TIPO_PEDIDO_MERCOS` (`VENDEDOR_ID`, `TIPO_PEDIDO_ID`);

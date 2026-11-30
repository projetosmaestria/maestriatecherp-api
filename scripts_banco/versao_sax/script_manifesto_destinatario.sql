/*** SAX WEB: script_manifesto_destinatario.sql (Documentos fiscais recebidos - MD-e e Distribuicao DF-e) ***/

/***CRIANDO TABELA DFE_CONFIGURACAO (QUEM PROCESSA, CERTIFICADO A1 CIFRADO E AGENDAMENTO POR EMPRESA)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`dfe_configuracao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL COMMENT 'empresas.FILIAL',
  `PROCESSADO_POR` enum('DESKTOP','WEB') NOT NULL DEFAULT 'DESKTOP' COMMENT 'Quem consulta a SEFAZ e manifesta: DESKTOP (padrao) ou WEB (a API do SAX Web, e o desktop pula a empresa). Nunca os dois',
  `AMBIENTE_WEB` tinyint(1) NOT NULL DEFAULT '2' COMMENT 'Ambiente da SEFAZ usado pela web: 1 = producao, 2 = homologacao (independe de param_nfe.AMBIENTE)',
  `AGENDADO` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'S = a rotina automatica da API consulta a SEFAZ desta empresa (de hora em hora)',
  `CONSULTAR_CTE` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = consulta tambem os CT-e destinados (tomador)',
  `PRAZOS_REDUZIDOS` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'S = empresa obrigada a manifestacao (combustiveis, cigarros, bebidas...) com prazo conclusivo reduzido',
  `PRAZO_CONCLUSIVA_DIAS` smallint(3) DEFAULT NULL COMMENT 'Prazo da manifestacao conclusiva em dias quando PRAZOS_REDUZIDOS = S',
  `CERTIFICADO_PFX` mediumtext COMMENT 'Arquivo .pfx/.p12 cifrado pela API (AES-256-GCM, chave fora do banco)',
  `CERTIFICADO_SENHA` text COMMENT 'Senha do .pfx cifrada pela API (nunca volta para a tela)',
  `CERTIFICADO_TITULAR` varchar(255) DEFAULT NULL,
  `CERTIFICADO_CNPJ` varchar(14) DEFAULT NULL,
  `CERTIFICADO_EMISSOR` varchar(255) DEFAULT NULL,
  `CERTIFICADO_SERIE` varchar(64) DEFAULT NULL,
  `CERTIFICADO_VALIDO_DE` datetime DEFAULT NULL,
  `CERTIFICADO_VALIDADE` datetime DEFAULT NULL,
  `CERTIFICADO_ENVIADO_EM` datetime DEFAULT NULL,
  `CERTIFICADO_ENVIADO_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `AVISO_VENCIMENTO` varchar(10) DEFAULT NULL COMMENT 'Ultimo aviso de vencimento do certificado enviado ao sino (30, 15 ou 5 dias)',
  `PROXIMA_CONSULTA_NFE` datetime DEFAULT NULL COMMENT 'Antes disto a web nao consulta a distribuicao da NF-e (espera de 1 h da NT 2014.002)',
  `ULTIMO_RETORNO_NFE` varchar(255) DEFAULT NULL,
  `MAX_NSU_CTE` bigint(20) DEFAULT NULL,
  `DATA_ULTIMA_CONSULTA_CTE` datetime DEFAULT NULL,
  `DATA_BLOQUEIO_CTE` datetime DEFAULT NULL COMMENT 'Ultimo bloqueio (cStat 656) da distribuicao do CT-e',
  `PROXIMA_CONSULTA_CTE` datetime DEFAULT NULL,
  `ULTIMO_RETORNO_CTE` varchar(255) DEFAULT NULL,
  `CONSULTANDO_ATE` datetime DEFAULT NULL COMMENT 'Trava: uma consulta por vez por empresa (vence sozinha)',
  `DATA_ALTERACAO_WEB` datetime DEFAULT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DFE_CONFIGURACAO_FILIAL` (`FILIAL`),
  CONSTRAINT `FK_DFE_CONFIGURACAO_EMPRESA` FOREIGN KEY (`FILIAL`) REFERENCES `banco_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: Documentos fiscais recebidos (MD-e) - configuracao por empresa';

/***CRIANDO TABELA DFE_DOCUMENTO_XML (XML DO RESUMO E DO DOCUMENTO COMPLETO COMPRIMIDOS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`dfe_documento_xml` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `NFE_DESTINADAS_ID` int(10) NOT NULL,
  `TIPO` enum('RESUMO','COMPLETO') NOT NULL,
  `SCHEMA_XML` varchar(40) NOT NULL DEFAULT '' COMMENT 'Schema do docZip (resNFe_v1.01.xsd, procNFe_v4.00.xsd, procCTe_v4.00.xsd...)',
  `NSU` bigint(20) DEFAULT NULL,
  `XML_GZ` mediumblob NOT NULL COMMENT 'XML comprimido (gzip)',
  `TAMANHO` int(10) NOT NULL DEFAULT '0' COMMENT 'Bytes do XML sem compressao',
  `DATA` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DFE_DOCUMENTO_XML` (`NFE_DESTINADAS_ID`, `TIPO`),
  CONSTRAINT `FK_DFE_DOCUMENTO_XML_NFE` FOREIGN KEY (`NFE_DESTINADAS_ID`) REFERENCES `banco_principal`.`nfe_destinadas` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: XML dos documentos recebidos (fora de nfe_destinadas para a listagem nao ler longtext)';

/***CRIANDO TABELA LOG_DFE (COMUNICACAO DO SAX WEB COM A SEFAZ, 30 DIAS, SEM DADOS DO CERTIFICADO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_xlog`.`log_dfe` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `SERVICO` varchar(20) NOT NULL DEFAULT '' COMMENT 'DIST_NFE, DIST_CTE, CHAVE_NFE, EVENTO_NFE, EVENTO_CTE',
  `AMBIENTE` tinyint(1) NOT NULL DEFAULT '2',
  `STATUS_HTTP` smallint(5) NOT NULL DEFAULT '0' COMMENT '0 = sem resposta',
  `CSTAT` smallint(5) DEFAULT NULL,
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `ULT_NSU` bigint(20) DEFAULT NULL,
  `MAX_NSU` bigint(20) DEFAULT NULL,
  `DOCUMENTOS` smallint(5) NOT NULL DEFAULT '0',
  `ORIGEM` varchar(20) DEFAULT NULL COMMENT 'rotina, buscar, manifestar, xml, testar',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Motivo resumido, sem certificado, senha nem XML',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_DFE_EMPRESA_DATA` (`EMPRESA_ID`, `DATA`),
  KEY `IDX_LOG_DFE_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: chamadas a SEFAZ (Distribuicao DF-e e eventos)';

/***NFE_DESTINADAS: CHAVE UNICA POR EMPRESA, TIPO E CHAVE (FALHA SE HOUVER REPETIDO - NADA E APAGADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nfe_destinadas` ADD UNIQUE KEY `UNQ_NFE_DESTINADAS_EMPRESA_CHAVE` (`EMPRESA`, `TIPO_NFE`, `CHAVE_NFE`);

/***NFE_DESTINADAS: A CHAVE DEIXA DE SER UNICA NA TABELA INTEIRA (DUAS EMPRESAS PODEM RECEBER O MESMO DOCUMENTO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nfe_destinadas` DROP INDEX `CHAVE_NFE`;

/***NFE_DESTINADAS: INDICE NA CHAVE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nfe_destinadas` ADD INDEX `IDX_NFE_DESTINADAS_CHAVE` (`CHAVE_NFE`);

/***NFE_DESTINADAS: INDICE EMPRESA + TIPO + EMISSAO (LISTAGEM)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nfe_destinadas` ADD INDEX `IDX_NFE_DESTINADAS_EMPRESA_EMISSAO` (`EMPRESA`, `TIPO_NFE`, `DATA_EMISSAO`);

/***NFE_DESTINADAS: INDICE EMPRESA + TIPO + NSU***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nfe_destinadas` ADD INDEX `IDX_NFE_DESTINADAS_EMPRESA_NSU` (`EMPRESA`, `TIPO_NFE`, `NSU`);

/***NFE_DESTINADAS: CAMPO DATA_AUTORIZACAO (DATA E HORA DA AUTORIZACAO, BASE DOS PRAZOS DA MANIFESTACAO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nfe_destinadas` ADD COLUMN `DATA_AUTORIZACAO` datetime DEFAULT NULL COMMENT 'SAX Web: data e hora da autorizacao (dhRecbto), base dos prazos da manifestacao';

/***NFE_DESTINADAS: CAMPO AVISOS_PRAZO (AVISOS DE PRAZO JA ENVIADOS AO SINO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nfe_destinadas` ADD COLUMN `AVISOS_PRAZO` varchar(30) NOT NULL DEFAULT '' COMMENT 'SAX Web: avisos de prazo ja enviados (C5 = ciencia 5 dias, N15/N5 = conclusiva 15 e 5 dias)';

/***NFE_DESTINADAS: NOTA LANCADA INEXISTENTE VIRA NULO (ORFAOS)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`nfe_destinadas` n LEFT JOIN `banco_principal`.`cad_nf` nf ON nf.CODIGO = n.NOTA_FISCAL_CTE_ID SET n.NOTA_FISCAL_CTE_ID = NULL WHERE IFNULL(n.NOTA_FISCAL_CTE_ID, 0) <> 0 AND nf.CODIGO IS NULL;

/***EVE_MANIFESTO: FIM DO INDICE UNICO POR NOTA (SO CABIA UM EVENTO POR NOTA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`eve_manifesto` DROP INDEX `idx_eve_manifesto`;

/***EVE_MANIFESTO: RENUMERA OS EVENTOS COM ID REPETIDO OU ZERO (NADA E APAGADO)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`eve_manifesto` e JOIN (SELECT ID FROM `banco_principal`.`eve_manifesto` GROUP BY ID HAVING COUNT(*) > 1 OR ID = 0) d ON d.ID = e.ID JOIN (SELECT @dfe_n := (SELECT IFNULL(MAX(ID), 0) FROM `banco_principal`.`eve_manifesto`)) ini SET e.ID = (@dfe_n := @dfe_n + 1);

/***EVE_MANIFESTO: CHAVE PRIMARIA SO NO ID, COM AUTO_INCREMENT (UM COMANDO SO: SE FALHAR, NADA MUDA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`eve_manifesto` DROP PRIMARY KEY, MODIFY `ID` int(10) NOT NULL AUTO_INCREMENT, ADD PRIMARY KEY (`ID`);

/***EVE_MANIFESTO: INDICE POR NOTA (VARIOS EVENTOS POR NOTA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`eve_manifesto` ADD INDEX `IDX_EVE_MANIFESTO_NFE` (`ID_NFE_DESTINADAS`);

/***EVE_MANIFESTO: CAMPO DATA_HORA_EVENTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`eve_manifesto` ADD COLUMN `DATA_HORA_EVENTO` datetime DEFAULT NULL COMMENT 'SAX Web: data e hora do registro do evento';

/***EVE_MANIFESTO: CAMPO JUSTIFICATIVA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`eve_manifesto` ADD COLUMN `JUSTIFICATIVA` varchar(255) DEFAULT NULL COMMENT 'SAX Web: justificativa (operacao nao realizada / desacordo)';

/***EVE_MANIFESTO: CAMPO USUARIO_ID***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`eve_manifesto` ADD COLUMN `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'SAX Web: cad_vend.CODIGO de quem manifestou';

/***EVE_MANIFESTO: CAMPO ORIGEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`eve_manifesto` ADD COLUMN `ORIGEM` varchar(10) DEFAULT NULL COMMENT 'SAX Web: WEB quando enviado pela web (NULL = desktop)';

/***EVE_MANIFESTO: EVENTO DE NOTA INEXISTENTE VIRA NULO (ORFAOS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`eve_manifesto` MODIFY `ID_NFE_DESTINADAS` int(10) NULL DEFAULT '0' COMMENT 'Codigo ID do nfe_detinadas';

/***EVE_MANIFESTO: NOTA INEXISTENTE VIRA NULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`eve_manifesto` e LEFT JOIN `banco_principal`.`nfe_destinadas` n ON n.ID = e.ID_NFE_DESTINADAS SET e.ID_NFE_DESTINADAS = NULL WHERE IFNULL(e.ID_NFE_DESTINADAS, 0) <> 0 AND n.ID IS NULL;

/***XML_MANIFESTO_NFE: INDICE POR NOTA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`xml_manifesto_nfe` ADD INDEX `IDX_XML_MANIFESTO_NFE_NOTA` (`ID_NFE_DESTINADAS`);

/***CTE_DESTINADAS_DOCUMENTOS: INDICE NA CHAVE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cte_destinadas_documentos` ADD INDEX `IDX_CTE_DESTINADAS_DOC_CHAVE` (`CHAVE`);

/***NFE_DESTINADAS: COMENTARIO DA SITUACAO DO MANIFESTO COM OS VALORES GRAVADOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`nfe_destinadas` MODIFY `SITUACAO_MANIFESTO` int(1) NOT NULL DEFAULT '0' COMMENT '0 sem manifestacao, 1 confirmacao (210200), 2 ciencia (210210), 3 desconhecimento (210220) na NF-e ou desacordo (610110) no CT-e, 4 operacao nao realizada (210240, so NF-e)';

/***NFE_DESTINADAS: NF-E CONFIRMADA SEM EVENTO DE CONFIRMACAO MAS COM CIENCIA VOLTA PARA CIENCIA (IMPORTAR XML ANTIGO)***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`nfe_destinadas` n SET n.SITUACAO_MANIFESTO = 2 WHERE n.TIPO_NFE = 'NFE' AND n.SITUACAO_MANIFESTO = 1 AND EXISTS (SELECT 1 FROM `banco_principal`.`eve_manifesto` e WHERE e.ID_NFE_DESTINADAS = n.ID AND e.EVENTO = 210210) AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`eve_manifesto` e WHERE e.ID_NFE_DESTINADAS = n.ID AND e.EVENTO = 210200);

/***NFE_DESTINADAS: CT-E SEM SITUACAO MAS COM EVENTO REGISTRADO FICA EM DESACORDO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`nfe_destinadas` n SET n.SITUACAO_MANIFESTO = 3 WHERE n.TIPO_NFE = 'CTE' AND n.SITUACAO_MANIFESTO = 0 AND EXISTS (SELECT 1 FROM `banco_principal`.`eve_manifesto` e WHERE e.ID_NFE_DESTINADAS = n.ID);

/***PERMISSOES: ITEM_CODIGO COM 4 CARACTERES (FAIXA 1000+ DO SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1043 - DOCUMENTOS FISCAIS RECEBIDOS (MD-E) NA ARVORE, AO LADO DA 033 EM CADA MODULO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1043 - Documentos fiscais recebidos (MD-e)'), '1043', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `banco_principal`.`permissoes_item` i
 WHERE i.opcao = '033'
   AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1043' AND x.modulo_id = i.modulo_id);

/***INCLUINDO AS FUNCOES DA PERMISSAO 1043***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Consultar', '01', '1043.01', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Buscar na SEFAZ', '02', '1043.02', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Manifestar', '03', '1043.03', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', CONVERT(X'4C616EC3A7617220656E7472616461' USING utf8), '04', '1043.04', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', CONVERT(X'52656C6174C3B372696F73' USING utf8), '05', '1043.05', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', CONVERT(X'436572746966696361646F206520636F6E666967757261C3A7C3A36F' USING utf8), '06', '1043.06', NULL);

/***ACENTUANDO OS NOMES DAS FUNCOES 1043.04 A .06 (IGUAIS AO PERMISSOES.XML) ONDE A VERSAO ANTERIOR GRAVOU SEM ACENTO***/
UPDATE `banco_principal`.`permissoes_funcoes` SET ITEM = CONVERT(X'4C616EC3A7617220656E7472616461' USING utf8) WHERE ITEM_IDX = '1043.04' AND ITEM = 'Lancar entrada';
UPDATE `banco_principal`.`permissoes_funcoes` SET ITEM = CONVERT(X'52656C6174C3B372696F73' USING utf8) WHERE ITEM_IDX = '1043.05' AND ITEM = 'Relatorios';
UPDATE `banco_principal`.`permissoes_funcoes` SET ITEM = CONVERT(X'436572746966696361646F206520636F6E666967757261C3A7C3A36F' USING utf8) WHERE ITEM_IDX = '1043.06' AND ITEM = 'Certificado e configuracao';

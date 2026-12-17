/*** SAX WEB: script_creditos_ibscbs.sql ***/

/***CRIANDO TABELA CREDITO_IBSCBS_CONFIGURACAO (CREDENCIAL DA RECEITA POR RAIZ DE CNPJ)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`credito_ibscbs_configuracao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ (a apuracao da CBS e do IBS junta todos os estabelecimentos)',
  `CLIENT_ID` text COMMENT 'ClientId do portal da Receita, cifrado pela API (AES-256-GCM, chave fora do banco)',
  `CLIENT_SECRET` text COMMENT 'ClientSecret cifrado pela API, nunca volta para a tela',
  `CREDENCIAL_EM` datetime DEFAULT NULL,
  `CREDENCIAL_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') NOT NULL DEFAULT 'PRODUCAO_RESTRITA',
  `AGENDADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = busca diaria dos creditos da CBS na Receita',
  `SOLICITANDO_ATE` datetime DEFAULT NULL COMMENT 'Trava: uma solicitacao por vez (vence sozinha)',
  `ALTERADO_EM` datetime DEFAULT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CREDITO_IBSCBS_CONFIG` (`CNPJ_BASE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: creditos de CBS/IBS - credencial da Receita por raiz de CNPJ';

/***CRIANDO TABELA CREDITO_IBSCBS_CONSULTA (BUSCAS NA RECEITA E ARQUIVOS IMPORTADOS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`credito_ibscbs_consulta` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL,
  `TRIBUTO` enum('CBS','IBS') NOT NULL,
  `TIPO` enum('API','ARQUIVO') NOT NULL,
  `ORIGEM` enum('USUARIO','AUTOMATICA') NOT NULL DEFAULT 'USUARIO',
  `SITUACAO` enum('PENDENTE','EM_PROCESSAMENTO','CONCLUIDA','ERRO','EXPIRADA') NOT NULL DEFAULT 'PENDENTE',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') DEFAULT NULL,
  `TIQUETE` varchar(100) DEFAULT NULL COMMENT 'tiqueteSolicitacao da Receita (a URL de download nunca e gravada)',
  `SOLICITADA_EM` datetime NOT NULL,
  `PROXIMA_VERIFICACAO` datetime DEFAULT NULL,
  `CONCLUIDA_EM` datetime DEFAULT NULL,
  `GERADO_EM` datetime DEFAULT NULL COMMENT 'Data em que a Receita ou o Comite Gestor gerou o arquivo',
  `COBRE_DE` date DEFAULT NULL COMMENT 'Inicio do periodo de documentos que a consulta cobre',
  `COBRE_ATE` date DEFAULT NULL COMMENT 'Fim do periodo que a consulta cobre (documento fora de todos os periodos fica como nao consultado)',
  `DOCUMENTOS` int(10) NOT NULL DEFAULT '0',
  `ARQUIVO_NOME` varchar(150) DEFAULT NULL,
  `ARQUIVO_HASH` char(64) DEFAULT NULL COMMENT 'SHA-256 do arquivo importado',
  `CODIGO_ERRO` varchar(60) DEFAULT NULL,
  `MENSAGEM` varchar(500) DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  PRIMARY KEY (`ID`),
  KEY `IDX_CREDITO_IBSCBS_CONSULTA_BASE` (`CNPJ_BASE`,`TRIBUTO`,`SITUACAO`,`SOLICITADA_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: creditos de CBS/IBS - buscas na Receita e arquivos importados';

/***CRIANDO TABELA CREDITO_IBSCBS_DOCUMENTO (DOCUMENTOS COM O IBS E A CBS DESTACADOS NO XML)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`credito_ibscbs_documento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ da empresa que tem o credito',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL, nulo quando o documento so existe na Receita',
  `NOTA` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO (sem chave estrangeira: o desktop exclui notas)',
  `TIPO` enum('AQUISICAO','ESTORNO','NAO_APLICA') NOT NULL DEFAULT 'AQUISICAO' COMMENT 'ESTORNO = devolucao de compra ou nota de credito que reduz o credito da nota referenciada, NAO_APLICA = lida e fora dos creditos',
  `CHAVE` varchar(100) DEFAULT NULL COMMENT 'Chave de acesso (44 na NF-e e no CT-e, 50 na NFS-e nacional)',
  `CHAVE_REFERENCIADA` varchar(100) DEFAULT NULL COMMENT 'Nota de origem, quando TIPO = ESTORNO e so uma nota e citada',
  `MODELO` char(2) DEFAULT NULL,
  `NUMERO` varchar(20) NOT NULL DEFAULT '',
  `SERIE` varchar(20) NOT NULL DEFAULT '',
  `EMITENTE_DOC` varchar(14) NOT NULL DEFAULT '',
  `EMITENTE_NOME` varchar(150) NOT NULL DEFAULT '',
  `EMITENTE_REGIME` tinyint(1) DEFAULT NULL COMMENT 'CRT do XML (1 e 2 Simples, 3 normal, 4 MEI)',
  `FINALIDADE` tinyint(1) DEFAULT NULL COMMENT 'finNFe do XML',
  `EMISSAO` date DEFAULT NULL,
  `ENTRADA` date DEFAULT NULL,
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `CANCELADO` enum('N','S') NOT NULL DEFAULT 'N',
  `ORIGEM_XML` enum('SEM_XML','NOTA_LANCADA','DOCUMENTO_RECEBIDO') NOT NULL DEFAULT 'SEM_XML',
  `TEM_IBSCBS` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = o XML tem o grupo de IBS/CBS',
  `MONOFASICO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = o XML tem valores monofasicos (nao somados no destacado)',
  `DESTACADO_CBS` decimal(15,2) NOT NULL DEFAULT '0.00',
  `DESTACADO_IBS_ESTADUAL` decimal(15,2) NOT NULL DEFAULT '0.00',
  `DESTACADO_IBS_MUNICIPAL` decimal(15,2) NOT NULL DEFAULT '0.00',
  `SEM_DIREITO_CBS` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Parte sem direito, pela classificacao dos itens e uso pessoal',
  `SEM_DIREITO_IBS` decimal(15,2) NOT NULL DEFAULT '0.00',
  `SEM_DIREITO_MANUAL` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = o usuario marcou o documento inteiro sem direito',
  `SEM_DIREITO_MOTIVO` varchar(255) DEFAULT NULL,
  `SEM_DIREITO_USUARIO` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `SEM_DIREITO_EM` datetime DEFAULT NULL,
  `LIDO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CREDITO_IBSCBS_DOC_CHAVE` (`CNPJ_BASE`,`CHAVE`),
  UNIQUE KEY `UNQ_CREDITO_IBSCBS_DOC_NOTA` (`NOTA`),
  KEY `IDX_CREDITO_IBSCBS_DOC_EMISSAO` (`TIPO`,`EMISSAO`,`FILIAL`),
  KEY `IDX_CREDITO_IBSCBS_DOC_REFERENCIA` (`CHAVE_REFERENCIADA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: creditos de CBS/IBS - documentos com o IBS e a CBS destacados no XML';

/***CRIANDO TABELA CREDITO_IBSCBS_DOCUMENTO_ITEM (ITENS DO XML COM IBS E CBS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`credito_ibscbs_documento_item` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DOCUMENTO_ID` int(10) NOT NULL,
  `ITEM` int(10) NOT NULL COMMENT 'nItem do XML',
  `DESCRICAO` varchar(150) NOT NULL DEFAULT '',
  `PRODUTO` int(10) DEFAULT NULL COMMENT 'cad_prod.CODIGO, quando o item confere com o da nota lancada',
  `CST` varchar(3) DEFAULT NULL,
  `CLASSIFICACAO` varchar(6) DEFAULT NULL COMMENT 'cClassTrib',
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `BASE_CALCULO` decimal(15,2) NOT NULL DEFAULT '0.00',
  `ALIQUOTA_CBS` decimal(9,4) NOT NULL DEFAULT '0.0000',
  `VALOR_CBS` decimal(15,2) NOT NULL DEFAULT '0.00',
  `ALIQUOTA_IBS_ESTADUAL` decimal(9,4) NOT NULL DEFAULT '0.0000',
  `VALOR_IBS_ESTADUAL` decimal(15,2) NOT NULL DEFAULT '0.00',
  `ALIQUOTA_IBS_MUNICIPAL` decimal(9,4) NOT NULL DEFAULT '0.0000',
  `VALOR_IBS_MUNICIPAL` decimal(15,2) NOT NULL DEFAULT '0.00',
  `SEM_DIREITO` enum('OPERACAO_SEM_CREDITO','USO_CONSUMO_PESSOAL') DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CREDITO_IBSCBS_ITEM` (`DOCUMENTO_ID`,`ITEM`),
  CONSTRAINT `FK_CREDITO_IBSCBS_ITEM_DOC` FOREIGN KEY (`DOCUMENTO_ID`) REFERENCES `banco_principal`.`credito_ibscbs_documento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: creditos de CBS/IBS - itens do XML com IBS e CBS';

/***CRIANDO TABELA CREDITO_IBSCBS_OFICIAL (CREDITOS INFORMADOS PELA RECEITA E PELO COMITE GESTOR)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`credito_ibscbs_oficial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DOCUMENTO_ID` int(10) NOT NULL,
  `TRIBUTO` enum('CBS','IBS') NOT NULL,
  `PERIODO` date NOT NULL COMMENT 'Primeiro dia do periodo de apuracao (no IBS, o mes do lancamento)',
  `ORIGEM` smallint(5) NOT NULL DEFAULT '0' COMMENT 'CBS: origem do credito na tabela da Receita',
  `LANCAMENTO` bigint(20) NOT NULL DEFAULT '0' COMMENT 'IBS: ID da linha do extrato (cada linha e definitiva e os valores sao somados), CBS: 0',
  `HISTORICO` varchar(150) DEFAULT NULL COMMENT 'IBS: descricao do lancamento (MOV)',
  `REGISTRO` datetime DEFAULT NULL,
  `ATUALIZACAO` datetime DEFAULT NULL,
  `EXCEDENTE` decimal(18,2) NOT NULL DEFAULT '0.00',
  `APURADO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `INAPROPRIAVEL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `SUSPENSO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `PRESCRITO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `A_APROPRIAR` decimal(18,2) NOT NULL DEFAULT '0.00',
  `APROPRIADO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `INUTILIZAVEL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `UTILIZADO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `RESTABELECIDO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `SALDO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Saldo credor: apropriado e ainda nao utilizado',
  `PEDIDO_RESSARCIMENTO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `CONSULTA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CREDITO_IBSCBS_OFICIAL` (`DOCUMENTO_ID`,`TRIBUTO`,`PERIODO`,`ORIGEM`,`LANCAMENTO`),
  KEY `IDX_CREDITO_IBSCBS_OFICIAL_CONSULTA` (`CONSULTA_ID`),
  CONSTRAINT `FK_CREDITO_IBSCBS_OFICIAL_DOC` FOREIGN KEY (`DOCUMENTO_ID`) REFERENCES `banco_principal`.`credito_ibscbs_documento` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_CREDITO_IBSCBS_OFICIAL_CONSULTA` FOREIGN KEY (`CONSULTA_ID`) REFERENCES `banco_principal`.`credito_ibscbs_consulta` (`ID`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: creditos de CBS/IBS - creditos informados pela Receita e pelo Comite Gestor';

/***PARAMETRO: CREDITO SO DEPOIS DO PAGAMENTO PELO FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `credito_ibscbs_exigir_extincao` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'Creditos de CBS/IBS: S = o credito so vale depois do pagamento do tributo pelo fornecedor';

/***PERMISSOES COM CODIGO DE 4 CARACTERES (FAIXA 1000 DO SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1052 - CREDITOS DE CBS/IBS (CONTABIL, ESCRITA FISCAL, RELATORIOS, AO LADO DA 313)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1052 - Creditos de CBS/IBS'), '1052', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '313' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1052') LIMIT 1;

/***INCLUINDO A FUNCAO 1052.01 CONSULTAR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1052', 'Creditos de CBS/IBS', 'Consultar', '01', '1052.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1052.01');

/***INCLUINDO A FUNCAO 1052.02 BUSCAR NA RECEITA***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1052', 'Creditos de CBS/IBS', 'Buscar na Receita', '02', '1052.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1052.02');

/***INCLUINDO A FUNCAO 1052.03 IMPORTAR ARQUIVO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1052', 'Creditos de CBS/IBS', 'Importar arquivo', '03', '1052.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1052.03');

/***INCLUINDO A FUNCAO 1052.04 MARCAR SEM DIREITO A CREDITO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1052', 'Creditos de CBS/IBS', 'Marcar sem direito a credito', '04', '1052.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1052.04');

/***INCLUINDO A FUNCAO 1052.05 RELATORIOS***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1052', 'Creditos de CBS/IBS', 'Relatorios', '05', '1052.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1052.05');

/***INCLUINDO A FUNCAO 1052.06 CONFIGURAR CREDENCIAL DA RECEITA***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1052', 'Creditos de CBS/IBS', 'Configurar credencial da Receita', '06', '1052.06', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1052.06');

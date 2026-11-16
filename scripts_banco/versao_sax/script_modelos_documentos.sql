/*** SAX WEB: script_modelos_documentos.sql ***/

/***CRIANDO TABELA DOCUMENTO_MODELO (MODELOS DE DOCUMENTOS DO SAX WEB)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`documento_modelo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `TIPO` varchar(30) NOT NULL COMMENT 'orcamento_venda, pedido_venda, contrato_venda',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT '0 = todas as empresas',
  `PADRAO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = modelo padrao do tipo na empresa',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `LIBERADO_TODOS` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = todos os usuarios usam, N = so os de documento_modelo_usuario (supervisor usa todos)',
  `CONTEUDO` mediumtext COMMENT 'HTML do corpo com as variaveis {{grupo.campo}}',
  `CABECALHO` mediumtext COMMENT 'HTML do cabecalho repetido em cada pagina',
  `RODAPE` mediumtext COMMENT 'HTML do rodape repetido em cada pagina',
  `PAGINA` text COMMENT 'JSON: orientacao, margens, alturas do cabecalho e do rodape, fonte (mm/pt)',
  `VERSAO` int(11) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(10) NOT NULL DEFAULT 'web' COMMENT 'web, desktop (importado de publico.config_impressao) ou arquivo',
  `ORIGEM_ID` int(11) DEFAULT NULL COMMENT 'config_impressao.CODIGO quando importado do desktop',
  `CRIADO_EM` datetime DEFAULT NULL,
  `CRIADO_POR` int(10) DEFAULT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `ATUALIZADO_POR` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_DOCUMENTO_MODELO_TIPO_FILIAL` (`TIPO`, `FILIAL`, `ATIVO`),
  KEY `IDX_DOCUMENTO_MODELO_DESCRICAO` (`DESCRICAO`),
  KEY `IDX_DOCUMENTO_MODELO_ORIGEM` (`ORIGEM`, `ORIGEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Modelos de documentos (SAX Web)';

/***CRIANDO TABELA DOCUMENTO_MODELO_VERSAO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`documento_modelo_versao` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `MODELO_ID` int(11) NOT NULL,
  `VERSAO` int(11) NOT NULL DEFAULT '1',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `CONTEUDO` mediumtext,
  `CABECALHO` mediumtext,
  `RODAPE` mediumtext,
  `PAGINA` text,
  `GRAVADO_EM` datetime DEFAULT NULL,
  `GRAVADO_POR` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_DOCUMENTO_MODELO_VERSAO_MODELO` (`MODELO_ID`, `VERSAO`),
  CONSTRAINT `FK_DOCUMENTO_MODELO_VERSAO_MODELO` FOREIGN KEY (`MODELO_ID`) REFERENCES `banco_principal`.`documento_modelo` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Versoes anteriores dos modelos de documentos (SAX Web)';

/***CRIANDO TABELA DOCUMENTO_MODELO_USUARIO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`documento_modelo_usuario` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `MODELO_ID` int(11) NOT NULL,
  `USUARIO_ID` int(10) NOT NULL COMMENT 'publico.cad_vend.CODIGO',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DOCUMENTO_MODELO_USUARIO` (`MODELO_ID`, `USUARIO_ID`),
  KEY `IDX_DOCUMENTO_MODELO_USUARIO_USUARIO` (`USUARIO_ID`),
  CONSTRAINT `FK_DOCUMENTO_MODELO_USUARIO_MODELO` FOREIGN KEY (`MODELO_ID`) REFERENCES `banco_principal`.`documento_modelo` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Modelos de documentos liberados por usuario (SAX Web)';

/***PERMISSAO 1034 - MODELOS DE DOCUMENTOS***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1034 - Modelos de documentos'), '1034', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `banco_principal`.`permissoes_item` i
 WHERE i.opcao IN ('080', '085', '1032')
   AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1034')
 ORDER BY FIELD(i.opcao, '080', '085', '1032')
 LIMIT 1;

/***FUNCOES DA PERMISSAO 1034***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1034', 'Modelos de documentos', 'Consultar', '01', '1034.01', NULL),
  (0, '1034', 'Modelos de documentos', 'Novo', '02', '1034.02', NULL),
  (0, '1034', 'Modelos de documentos', 'Alterar', '03', '1034.03', NULL),
  (0, '1034', 'Modelos de documentos', 'Excluir', '04', '1034.04', NULL),
  (0, '1034', 'Modelos de documentos', 'Relatorios', '05', '1034.05', NULL),
  (0, '1034', 'Modelos de documentos', 'Importar do desktop', '06', '1034.06', NULL),
  (0, '1034', 'Modelos de documentos', 'Definir como padrao', '07', '1034.07', NULL);

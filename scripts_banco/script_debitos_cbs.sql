-- ==============================================================================
-- Contábil e Escrita > Relatórios gerenciais > Débitos de CBS (services/fiscal/debito_cbs).
-- Decisões aprovadas em 21/12/2026 (docs/fiscal/debitos_cbs.md).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: CREATE TABLE IF NOT EXISTS e permissões com NOT EXISTS.
--
-- O que faz (${DB_PREFIX}_principal):
--   1. quatro tabelas novas: debito_cbs_consulta, debito_cbs_documento, debito_cbs_oficial e debito_cbs_historico;
--   2. permissão 1060 - Débitos de CBS (01 Consultar, 02 Buscar na Receita, 03 Justificar divergência, 04 Relatórios), em
--      Contábil e Escrita > Escrita Fiscal > Relatórios, ao lado da 313. Ninguém recebe as funções.
--
-- A credencial da Receita é a mesma dos créditos (credito_ibscbs_configuracao, script_creditos_ibscbs.sql, que precisa
-- ter sido aplicado antes).
--
-- Impacto no SAX desktop: nenhum. Nenhuma coluna existente muda; NOTA aponta para cad_nf e CTE para cad_cte sem chave
-- estrangeira (o desktop exclui notas).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Tabelas
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`debito_cbs_consulta` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ (a apuração da CBS junta todos os estabelecimentos)',
  `ORIGEM` enum('USUARIO','AUTOMATICA') NOT NULL DEFAULT 'USUARIO',
  `SITUACAO` enum('PENDENTE','EM_PROCESSAMENTO','CONCLUIDA','ERRO','EXPIRADA') NOT NULL DEFAULT 'PENDENTE',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') DEFAULT NULL,
  `TIQUETE` varchar(100) DEFAULT NULL COMMENT 'tiqueteSolicitacao da Receita (a URL de download nunca é gravada)',
  `SOLICITADA_EM` datetime NOT NULL,
  `PROXIMA_VERIFICACAO` datetime DEFAULT NULL,
  `CONCLUIDA_EM` datetime DEFAULT NULL,
  `GERADO_EM` datetime DEFAULT NULL COMMENT 'Data em que a Receita gerou o arquivo',
  `COBRE_DE` date DEFAULT NULL COMMENT 'Início do período de documentos que a consulta cobre',
  `COBRE_ATE` date DEFAULT NULL COMMENT 'Fim do período que a consulta cobre (documento fora de todos os períodos fica como não consultado)',
  `DOCUMENTOS` int(10) NOT NULL DEFAULT '0',
  `CODIGO_ERRO` varchar(60) DEFAULT NULL,
  `MENSAGEM` varchar(500) DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  PRIMARY KEY (`ID`),
  KEY `IDX_DEBITO_CBS_CONSULTA_BASE` (`CNPJ_BASE`,`SITUACAO`),
  KEY `IDX_DEBITO_CBS_CONSULTA_DIA` (`CNPJ_BASE`,`SOLICITADA_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: débitos de CBS - buscas na Receita';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`debito_cbs_documento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ da empresa que tem o débito',
  `ORIGEM_LINHA` enum('SAX','RECEITA') NOT NULL DEFAULT 'SAX' COMMENT 'SAX = documento emitido pela empresa no SAX; RECEITA = só a Receita informou',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL; nulo quando o documento só existe na Receita e a chave não é de uma filial',
  `NOTA` int(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO (sem chave estrangeira: o desktop exclui notas)',
  `CTE` int(10) DEFAULT NULL COMMENT 'cad_cte.ID_CTE, quando o documento é um CT-e emitido',
  `CHAVE` varchar(100) DEFAULT NULL COMMENT 'Chave de acesso (44 na NF-e, NFC-e e CT-e, 50 na NFS-e nacional)',
  `MODELO` char(2) DEFAULT NULL,
  `NUMERO` varchar(20) NOT NULL DEFAULT '',
  `SERIE` varchar(20) NOT NULL DEFAULT '',
  `DESTINATARIO_DOC` varchar(14) NOT NULL DEFAULT '' COMMENT 'Cliente, tomador ou destinatário',
  `DESTINATARIO_NOME` varchar(150) NOT NULL DEFAULT '',
  `FINALIDADE` tinyint(1) DEFAULT NULL COMMENT 'finNFe do XML',
  `EMISSAO` date DEFAULT NULL,
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `CANCELADO` enum('N','S') NOT NULL DEFAULT 'N',
  `ORIGEM_XML` enum('SEM_XML','NOTA_LANCADA') NOT NULL DEFAULT 'SEM_XML',
  `TEM_IBSCBS` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = o XML tem o grupo de IBS/CBS',
  `DESTACADO_CBS` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'CBS destacada no XML autorizado',
  `SAX_CBS` decimal(15,2) DEFAULT NULL COMMENT 'CBS gravada nos itens da nota (mvto_produtos_ibscbs); nulo quando não há',
  `JUSTIFICADO` enum('N','S') NOT NULL DEFAULT 'N',
  `JUSTIFICADO_SITUACAO` varchar(30) DEFAULT NULL COMMENT 'Situação justificada: outra situação depois volta a ficar pendente',
  `JUSTIFICATIVA` varchar(255) DEFAULT NULL,
  `JUSTIFICADO_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `JUSTIFICADO_EM` datetime DEFAULT NULL,
  `LIDO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DEBITO_CBS_CHAVE` (`CNPJ_BASE`,`CHAVE`),
  KEY `IDX_DEBITO_CBS_NOTA` (`NOTA`),
  KEY `IDX_DEBITO_CBS_CTE` (`CTE`),
  KEY `IDX_DEBITO_CBS_EMISSAO` (`CNPJ_BASE`,`EMISSAO`),
  KEY `IDX_DEBITO_CBS_FILIAL` (`FILIAL`,`EMISSAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: débitos de CBS - documentos emitidos pela empresa e os que a Receita informou';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`debito_cbs_oficial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DOCUMENTO_ID` int(10) NOT NULL,
  `PERIODO` date NOT NULL COMMENT 'Primeiro dia do período de apuração',
  `ORIGEM` smallint(5) NOT NULL DEFAULT '0' COMMENT 'Origem do débito na tabela da Receita (0 = normal)',
  `REGISTRO` datetime DEFAULT NULL,
  `ATUALIZACAO` datetime DEFAULT NULL,
  `EXCEDENTE` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Parte não processada por inconsistência com o documento vinculado',
  `APURADO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `INEXIGIVEL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `SUSPENSO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `PGTO_ANTECIPADO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `EXTINTO` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Compensado com créditos ou pago',
  `SALDO_DEVEDOR` decimal(18,2) NOT NULL DEFAULT '0.00' COMMENT 'Exigível: não extinto, suspenso nem inexigível',
  `CONSULTA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_DEBITO_CBS_OFICIAL` (`DOCUMENTO_ID`,`PERIODO`,`ORIGEM`),
  KEY `IDX_DEBITO_CBS_OFICIAL_CONSULTA` (`CONSULTA_ID`),
  KEY `IDX_DEBITO_CBS_OFICIAL_PERIODO` (`PERIODO`),
  CONSTRAINT `FK_DEBITO_CBS_OFICIAL_DOC` FOREIGN KEY (`DOCUMENTO_ID`) REFERENCES `debito_cbs_documento` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_DEBITO_CBS_OFICIAL_CONSULTA` FOREIGN KEY (`CONSULTA_ID`) REFERENCES `debito_cbs_consulta` (`ID`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: débitos de CBS - posição atual informada pela Receita';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`debito_cbs_historico` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DOCUMENTO_ID` int(10) NOT NULL,
  `PERIODO` date NOT NULL,
  `ORIGEM` smallint(5) NOT NULL DEFAULT '0',
  `CONSULTA_ID` int(10) DEFAULT NULL,
  `ATUALIZACAO` datetime DEFAULT NULL COMMENT 'Data da mudança na Receita',
  `GRAVADO_EM` datetime NOT NULL,
  `EXCEDENTE` decimal(18,2) NOT NULL DEFAULT '0.00',
  `APURADO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `INEXIGIVEL` decimal(18,2) NOT NULL DEFAULT '0.00',
  `SUSPENSO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `PGTO_ANTECIPADO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `EXTINTO` decimal(18,2) NOT NULL DEFAULT '0.00',
  `SALDO_DEVEDOR` decimal(18,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  KEY `IDX_DEBITO_CBS_HISTORICO_DOC` (`DOCUMENTO_ID`,`PERIODO`,`ORIGEM`),
  CONSTRAINT `FK_DEBITO_CBS_HISTORICO_DOC` FOREIGN KEY (`DOCUMENTO_ID`) REFERENCES `debito_cbs_documento` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: débitos de CBS - cada mudança dos valores informados pela Receita';

-- 2. Permissão 1060
ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1060 - Débitos de CBS'), '1060', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '313'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1060')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1060', 'Débitos de CBS', 'Consultar', '01', '1060.01', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1060.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1060', 'Débitos de CBS', 'Buscar na Receita', '02', '1060.02', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1060.02');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1060', 'Débitos de CBS', 'Justificar divergência', '03', '1060.03', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1060.03');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1060', 'Débitos de CBS', 'Relatórios', '04', '1060.04', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1060.04');

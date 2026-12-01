-- ==============================================================================
-- Documentos fiscais recebidos (MD-e e Distribuicao DF-e) no SAX Web - etapa 0
-- Tabelas: dfe_configuracao e dfe_documento_xml (novas), nfe_destinadas, eve_manifesto, xml_manifesto_nfe,
--          cte_destinadas_documentos, permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal);
--          log_dfe (nova, ${DB_PREFIX}_xlog)
-- Banco alvo: MySQL 5.6+ - substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Decisoes: docs/manifesto_destinatario/decisoes.md. Versao do desktop: versao_sax/script_manifesto_destinatario.sql
-- (mesmos comandos). Reexecutavel: cada comando que ja foi aplicado falha sem mudar nada (rode com --force) ou
-- refaz o mesmo resultado. Nada e apagado: orfaos viram NULL e eventos com ID repetido sao renumerados.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Criando tabela dfe_configuracao (quem processa, certificado a1 cifrado e agendamento por empresa)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`dfe_configuracao` (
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
  CONSTRAINT `FK_DFE_CONFIGURACAO_EMPRESA` FOREIGN KEY (`FILIAL`) REFERENCES `${DB_PREFIX}_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: Documentos fiscais recebidos (MD-e) - configuracao por empresa';

-- Criando tabela dfe_documento_xml (xml do resumo e do documento completo comprimidos)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`dfe_documento_xml` (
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
  CONSTRAINT `FK_DFE_DOCUMENTO_XML_NFE` FOREIGN KEY (`NFE_DESTINADAS_ID`) REFERENCES `${DB_PREFIX}_principal`.`nfe_destinadas` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: XML dos documentos recebidos (fora de nfe_destinadas para a listagem nao ler longtext)';

-- Criando tabela log_dfe (comunicacao do sax web com a sefaz, 30 dias, sem dados do certificado)
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`log_dfe` (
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

-- Nfe_destinadas: chave unica por empresa, tipo e chave (falha se houver repetido - nada e apagado)
ALTER TABLE `${DB_PREFIX}_principal`.`nfe_destinadas` ADD UNIQUE KEY `UNQ_NFE_DESTINADAS_EMPRESA_CHAVE` (`EMPRESA`, `TIPO_NFE`, `CHAVE_NFE`);

-- Nfe_destinadas: a chave deixa de ser unica na tabela inteira (duas empresas podem receber o mesmo documento)
ALTER TABLE `${DB_PREFIX}_principal`.`nfe_destinadas` DROP INDEX `CHAVE_NFE`;

-- Nfe_destinadas: indice na chave
ALTER TABLE `${DB_PREFIX}_principal`.`nfe_destinadas` ADD INDEX `IDX_NFE_DESTINADAS_CHAVE` (`CHAVE_NFE`);

-- Nfe_destinadas: indice empresa + tipo + emissao (listagem)
ALTER TABLE `${DB_PREFIX}_principal`.`nfe_destinadas` ADD INDEX `IDX_NFE_DESTINADAS_EMPRESA_EMISSAO` (`EMPRESA`, `TIPO_NFE`, `DATA_EMISSAO`);

-- Nfe_destinadas: indice empresa + tipo + nsu
ALTER TABLE `${DB_PREFIX}_principal`.`nfe_destinadas` ADD INDEX `IDX_NFE_DESTINADAS_EMPRESA_NSU` (`EMPRESA`, `TIPO_NFE`, `NSU`);

-- Nfe_destinadas: campo data_autorizacao (data e hora da autorizacao, base dos prazos da manifestacao)
ALTER TABLE `${DB_PREFIX}_principal`.`nfe_destinadas` ADD COLUMN `DATA_AUTORIZACAO` datetime DEFAULT NULL COMMENT 'SAX Web: data e hora da autorizacao (dhRecbto), base dos prazos da manifestacao';

-- Nfe_destinadas: campo avisos_prazo (avisos de prazo ja enviados ao sino)
ALTER TABLE `${DB_PREFIX}_principal`.`nfe_destinadas` ADD COLUMN `AVISOS_PRAZO` varchar(30) NOT NULL DEFAULT '' COMMENT 'SAX Web: avisos de prazo ja enviados (C5 = ciencia 5 dias, N15/N5 = conclusiva 15 e 5 dias)';

-- Nfe_destinadas: nota lancada inexistente vira nulo (orfaos)
UPDATE `${DB_PREFIX}_principal`.`nfe_destinadas` n LEFT JOIN `${DB_PREFIX}_principal`.`cad_nf` nf ON nf.CODIGO = n.NOTA_FISCAL_CTE_ID SET n.NOTA_FISCAL_CTE_ID = NULL WHERE IFNULL(n.NOTA_FISCAL_CTE_ID, 0) <> 0 AND nf.CODIGO IS NULL;

-- Eve_manifesto: fim do indice unico por nota (so cabia um evento por nota)
ALTER TABLE `${DB_PREFIX}_principal`.`eve_manifesto` DROP INDEX `idx_eve_manifesto`;

-- Eve_manifesto: renumera os eventos com id repetido ou zero (nada e apagado)
UPDATE `${DB_PREFIX}_principal`.`eve_manifesto` e JOIN (SELECT ID FROM `${DB_PREFIX}_principal`.`eve_manifesto` GROUP BY ID HAVING COUNT(*) > 1 OR ID = 0) d ON d.ID = e.ID JOIN (SELECT @dfe_n := (SELECT IFNULL(MAX(ID), 0) FROM `${DB_PREFIX}_principal`.`eve_manifesto`)) ini SET e.ID = (@dfe_n := @dfe_n + 1);

-- Eve_manifesto: chave primaria so no id, com auto_increment (um comando so: se falhar, nada muda)
ALTER TABLE `${DB_PREFIX}_principal`.`eve_manifesto` DROP PRIMARY KEY, MODIFY `ID` int(10) NOT NULL AUTO_INCREMENT, ADD PRIMARY KEY (`ID`);

-- Eve_manifesto: indice por nota (varios eventos por nota)
ALTER TABLE `${DB_PREFIX}_principal`.`eve_manifesto` ADD INDEX `IDX_EVE_MANIFESTO_NFE` (`ID_NFE_DESTINADAS`);

-- Eve_manifesto: campo data_hora_evento
ALTER TABLE `${DB_PREFIX}_principal`.`eve_manifesto` ADD COLUMN `DATA_HORA_EVENTO` datetime DEFAULT NULL COMMENT 'SAX Web: data e hora do registro do evento';

-- Eve_manifesto: campo justificativa
ALTER TABLE `${DB_PREFIX}_principal`.`eve_manifesto` ADD COLUMN `JUSTIFICATIVA` varchar(255) DEFAULT NULL COMMENT 'SAX Web: justificativa (operacao nao realizada / desacordo)';

-- Eve_manifesto: campo usuario_id
ALTER TABLE `${DB_PREFIX}_principal`.`eve_manifesto` ADD COLUMN `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'SAX Web: cad_vend.CODIGO de quem manifestou';

-- Eve_manifesto: campo origem
ALTER TABLE `${DB_PREFIX}_principal`.`eve_manifesto` ADD COLUMN `ORIGEM` varchar(10) DEFAULT NULL COMMENT 'SAX Web: WEB quando enviado pela web (NULL = desktop)';

-- Eve_manifesto: evento de nota inexistente vira nulo (orfaos)
ALTER TABLE `${DB_PREFIX}_principal`.`eve_manifesto` MODIFY `ID_NFE_DESTINADAS` int(10) NULL DEFAULT '0' COMMENT 'Codigo ID do nfe_detinadas';

-- Eve_manifesto: nota inexistente vira nulo
UPDATE `${DB_PREFIX}_principal`.`eve_manifesto` e LEFT JOIN `${DB_PREFIX}_principal`.`nfe_destinadas` n ON n.ID = e.ID_NFE_DESTINADAS SET e.ID_NFE_DESTINADAS = NULL WHERE IFNULL(e.ID_NFE_DESTINADAS, 0) <> 0 AND n.ID IS NULL;

-- Xml_manifesto_nfe: indice por nota
ALTER TABLE `${DB_PREFIX}_principal`.`xml_manifesto_nfe` ADD INDEX `IDX_XML_MANIFESTO_NFE_NOTA` (`ID_NFE_DESTINADAS`);

-- Cte_destinadas_documentos: indice na chave
ALTER TABLE `${DB_PREFIX}_principal`.`cte_destinadas_documentos` ADD INDEX `IDX_CTE_DESTINADAS_DOC_CHAVE` (`CHAVE`);

-- Nfe_destinadas: comentario da situacao do manifesto com os valores gravados
ALTER TABLE `${DB_PREFIX}_principal`.`nfe_destinadas` MODIFY `SITUACAO_MANIFESTO` int(1) NOT NULL DEFAULT '0' COMMENT '0 sem manifestacao, 1 confirmacao (210200), 2 ciencia (210210), 3 desconhecimento (210220) na NF-e ou desacordo (610110) no CT-e, 4 operacao nao realizada (210240, so NF-e)';

-- Nfe_destinadas: nf-e confirmada sem evento de confirmacao mas com ciencia volta para ciencia (importar xml antigo)
UPDATE `${DB_PREFIX}_principal`.`nfe_destinadas` n SET n.SITUACAO_MANIFESTO = 2 WHERE n.TIPO_NFE = 'NFE' AND n.SITUACAO_MANIFESTO = 1 AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`eve_manifesto` e WHERE e.ID_NFE_DESTINADAS = n.ID AND e.EVENTO = 210210) AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`eve_manifesto` e WHERE e.ID_NFE_DESTINADAS = n.ID AND e.EVENTO = 210200);

-- Nfe_destinadas: ct-e sem situacao mas com evento registrado fica em desacordo
UPDATE `${DB_PREFIX}_principal`.`nfe_destinadas` n SET n.SITUACAO_MANIFESTO = 3 WHERE n.TIPO_NFE = 'CTE' AND n.SITUACAO_MANIFESTO = 0 AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`eve_manifesto` e WHERE e.ID_NFE_DESTINADAS = n.ID);

-- Permissoes: item_codigo com 4 caracteres (faixa 1000+ do sax web)
ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Incluindo a permissao 1043 - documentos fiscais recebidos (md-e) na arvore, ao lado da 033 em cada modulo
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1043 - Documentos fiscais recebidos (MD-e)'), '1043', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '033'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1043' AND x.modulo_id = i.modulo_id);

-- Incluindo as funcoes da permissao 1043
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Consultar', '01', '1043.01', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Buscar na SEFAZ', '02', '1043.02', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Manifestar', '03', '1043.03', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Lançar entrada', '04', '1043.04', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Relatórios', '05', '1043.05', NULL),
  (0, '1043', 'Documentos fiscais recebidos (MD-e)', 'Certificado e configuração', '06', '1043.06', NULL);

-- Acentuando os nomes das funcoes 1043.04 a .06 (iguais ao PERMISSOES.xml do desktop) onde o script anterior gravou sem acento
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM = 'Lançar entrada' WHERE ITEM_IDX = '1043.04' AND ITEM = 'Lancar entrada';
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM = 'Relatórios' WHERE ITEM_IDX = '1043.05' AND ITEM = 'Relatorios';
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM = 'Certificado e configuração' WHERE ITEM_IDX = '1043.06' AND ITEM = 'Certificado e configuracao';

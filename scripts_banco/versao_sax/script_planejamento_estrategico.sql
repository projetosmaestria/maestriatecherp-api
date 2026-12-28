/*** SAX WEB: script_planejamento_estrategico.sql ***/

/***CRIANDO TABELA PE_INDICADOR***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pe_indicador` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `INDICADOR` VARCHAR(40) NOT NULL COMMENT 'Chave do indicador no catalogo da API',
  `ATIVO` ENUM('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = a empresa nao acompanha este indicador',
  `RESPONSAVEL_ID` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO de quem responde pelo indicador',
  `ALTERADO_POR` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_ALTERACAO` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PE_INDICADOR` (`FILIAL`, `INDICADOR`),
  KEY `IDX_PE_INDICADOR_RESPONSAVEL` (`RESPONSAVEL_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: indicadores do planejamento estrategico escolhidos por empresa';

/***CRIANDO TABELA PE_META***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pe_meta` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `INDICADOR` VARCHAR(40) NOT NULL COMMENT 'Chave do indicador no catalogo da API',
  `COMPETENCIA` DATE NOT NULL COMMENT 'Primeiro dia do mes',
  `VALOR` DECIMAL(18,4) NOT NULL,
  `ALTERADO_POR` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_ALTERACAO` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PE_META` (`FILIAL`, `INDICADOR`, `COMPETENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: meta mensal de cada indicador do planejamento estrategico';

/***CRIANDO TABELA PE_INFLUENCIA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pe_influencia` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `INDICADOR_ORIGEM` VARCHAR(40) NOT NULL COMMENT 'Indicador que influencia',
  `INDICADOR_DESTINO` VARCHAR(40) NOT NULL COMMENT 'Indicador influenciado (nivel acima)',
  `PESO` DECIMAL(5,2) NOT NULL COMMENT 'Percentual de influencia. So as diferencas do padrao do catalogo',
  `ALTERADO_POR` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `DATA_ALTERACAO` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PE_INFLUENCIA` (`FILIAL`, `INDICADOR_ORIGEM`, `INDICADOR_DESTINO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: pesos de influencia entre indicadores alterados pela empresa';

/***CRIANDO TABELA PE_VALOR_DIARIO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pe_valor_diario` (
  `ID` BIGINT(20) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `INDICADOR` VARCHAR(40) NOT NULL COMMENT 'Chave do indicador no catalogo da API',
  `DATA` DATE NOT NULL COMMENT 'Dia da foto. O valor e o acumulado do mes ate este dia',
  `VALOR` DECIMAL(18,4) NULL DEFAULT NULL COMMENT 'Vazio = sem dados para calcular',
  `CALCULADO_EM` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PE_VALOR_DIARIO` (`FILIAL`, `INDICADOR`, `DATA`),
  KEY `IDX_PE_VALOR_DIARIO_DATA` (`FILIAL`, `DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: foto diaria do valor de cada indicador (historico)';

/***CRIANDO TABELA PE_OBJETIVO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pe_objetivo` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `PERSPECTIVA` ENUM('FINANCEIRA','CLIENTES','PROCESSOS','PESSOAS') NOT NULL,
  `TITULO` VARCHAR(150) NOT NULL,
  `DESCRICAO` TEXT NULL,
  `ANO` SMALLINT(4) NOT NULL,
  `ORDEM` INT(10) NOT NULL DEFAULT '0',
  `RESPONSAVEL_ID` INT(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `ATIVO` ENUM('N','S') NOT NULL DEFAULT 'S',
  `USUARIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Quem criou (cad_vend.CODIGO)',
  `DATA_CADASTRO` DATETIME NOT NULL,
  `ALTERADO_POR` INT(10) NULL DEFAULT NULL,
  `DATA_ALTERACAO` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_PE_OBJETIVO_ANO` (`FILIAL`, `ANO`, `PERSPECTIVA`),
  KEY `IDX_PE_OBJETIVO_RESPONSAVEL` (`RESPONSAVEL_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: objetivos estrategicos por perspectiva';

/***CRIANDO TABELA PE_OBJETIVO_INDICADOR***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pe_objetivo_indicador` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `OBJETIVO_ID` INT(10) NOT NULL,
  `INDICADOR` VARCHAR(40) NOT NULL COMMENT 'Chave do indicador no catalogo da API',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PE_OBJETIVO_INDICADOR` (`OBJETIVO_ID`, `INDICADOR`),
  CONSTRAINT `FK_PE_OBJETIVO_INDICADOR` FOREIGN KEY (`OBJETIVO_ID`) REFERENCES `banco_principal`.`pe_objetivo` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: indicadores que medem cada objetivo estrategico';

/***CRIANDO TABELA PE_ACAO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`pe_acao` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `INDICADOR` VARCHAR(40) NOT NULL COMMENT 'Indicador que o plano de acao quer melhorar',
  `OBJETIVO_ID` INT(10) NULL DEFAULT NULL,
  `PROJETO_ID` INT(10) NULL DEFAULT NULL COMMENT 'publico.projeto.ID_PROJETO. Sem chave estrangeira: tabela do desktop',
  `TAREFA_ID` INT(10) NULL DEFAULT NULL COMMENT 'publico.projeto_tarefa.ID, quando o plano e uma tarefa do projeto',
  `USUARIO_ID` INT(10) NULL DEFAULT NULL COMMENT 'Quem vinculou (cad_vend.CODIGO)',
  `DATA_CADASTRO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_PE_ACAO_INDICADOR` (`FILIAL`, `INDICADOR`),
  KEY `IDX_PE_ACAO_OBJETIVO` (`OBJETIVO_ID`),
  KEY `IDX_PE_ACAO_PROJETO` (`PROJETO_ID`),
  KEY `IDX_PE_ACAO_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PE_ACAO_OBJETIVO` FOREIGN KEY (`OBJETIVO_ID`) REFERENCES `banco_principal`.`pe_objetivo` (`ID`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: planos de acao (projeto ou tarefa) ligados aos indicadores';

/***ADICIONANDO CAMPO PERFIL_NEGOCIO EM EMPRESAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresas` ADD COLUMN `PERFIL_NEGOCIO` ENUM('INDUSTRIA','DISTRIBUICAO','VAREJO','ASSINATURA','SERVICOS_TECNICOS','PROJETOS','EDUCACAO','IMOBILIARIA','ALIMENTACAO') NULL DEFAULT NULL COMMENT 'SAX Web: perfil de negocio (modelo de indicadores do planejamento estrategico). Vazio = ainda nao escolhido';

/***PREENCHENDO O PERFIL DE NEGOCIO PELO TIPO DE SISTEMA***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`empresas` SET `PERFIL_NEGOCIO` = CASE `SISTEMA` WHEN 'O' THEN 'SERVICOS_TECNICOS' WHEN 'E' THEN 'EDUCACAO' WHEN 'L' THEN 'VAREJO' END WHERE `PERFIL_NEGOCIO` IS NULL AND `SISTEMA` IN ('O', 'E', 'L');

/***INCLUINDO A PERMISSAO 1078***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1078 - Planejamento estrategico'), '1078', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '1049' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1078') LIMIT 1;

/***INCLUINDO A FUNCAO 1078.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1078', 'Planejamento estrategico', 'Consultar', '01', '1078.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1078.01');

/***INCLUINDO A FUNCAO 1078.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1078', 'Planejamento estrategico', 'Exportar', '02', '1078.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1078.02');

/***INCLUINDO A PERMISSAO 1079***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1079 - Objetivos e planos de acao'), '1079', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '1049' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1079') LIMIT 1;

/***INCLUINDO A FUNCAO 1079.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de acao', 'Consultar', '01', '1079.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.01');

/***INCLUINDO A FUNCAO 1079.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de acao', 'Novo', '02', '1079.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.02');

/***INCLUINDO A FUNCAO 1079.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de acao', 'Alterar', '03', '1079.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.03');

/***INCLUINDO A FUNCAO 1079.04***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de acao', 'Excluir', '04', '1079.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.04');

/***INCLUINDO A FUNCAO 1079.05***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de acao', 'Relatorios', '05', '1079.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.05');

/***INCLUINDO A PERMISSAO 1080***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1080 - Metas e indicadores'), '1080', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '1049' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1080') LIMIT 1;

/***INCLUINDO A FUNCAO 1080.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1080', 'Metas e indicadores', 'Consultar', '01', '1080.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1080.01');

/***INCLUINDO A FUNCAO 1080.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1080', 'Metas e indicadores', 'Alterar indicadores e responsaveis', '02', '1080.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1080.02');

/***INCLUINDO A FUNCAO 1080.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1080', 'Metas e indicadores', 'Alterar metas', '03', '1080.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1080.03');

/***INCLUINDO A FUNCAO 1080.04***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1080', 'Metas e indicadores', 'Alterar pesos de influencia', '04', '1080.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1080.04');

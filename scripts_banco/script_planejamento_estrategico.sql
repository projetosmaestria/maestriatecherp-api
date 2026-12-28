-- ==============================================================================
-- Planejamento estratégico no BI, etapa 1: estrutura (sem chamado: melhoria interna)
-- Banco alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad). Reexecutável.
--
-- Em ${DB_PREFIX}_principal:
--   empresas.PERFIL_NEGOCIO  perfil de negócio da empresa (nove valores), que escolhe o modelo de indicadores. A coluna
--                            SISTEMA (O, P, L, E) não muda: o desktop e três regras do SAX Web continuam lendo dela.
--                            Preenchimento inicial: Oficina -> SERVICOS_TECNICOS, Educação -> EDUCACAO, Livraria -> VAREJO;
--                            "Padrão" fica vazio (a empresa escolhe na tela de parâmetros).
--   pe_indicador             indicadores que a empresa acompanha e o responsável de cada um (o catálogo fica na API);
--   pe_meta                  meta de cada indicador por mês;
--   pe_influencia            pesos de influência alterados pela empresa (só as diferenças do padrão do catálogo);
--   pe_valor_diario          foto diária do valor de cada indicador, para o histórico;
--   pe_objetivo              objetivos estratégicos por perspectiva, e pe_objetivo_indicador, os indicadores de cada um;
--   pe_acao                  plano de ação: projeto ou tarefa do Gerenciamento de projetos ligado a um indicador.
-- Sem chave estrangeira para cad_vend, projeto e projeto_tarefa (outro banco e tabelas do desktop): a API confere.
--
-- Permissões novas, ao lado da 1049 (módulo CRM e BI): 1078 - Planejamento estratégico, 1079 - Objetivos e planos de
-- ação e 1080 - Metas e indicadores. Ninguém as recebe até serem liberadas.
--
-- Ordem: depois do script_motoristas_caixas_permissoes.sql e do script que cria a 1049 (status de oportunidades).
-- Impacto no SAX desktop: nenhum. Ele ignora a coluna e as tabelas novas.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `pe_indicador` (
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

CREATE TABLE IF NOT EXISTS `pe_meta` (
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

CREATE TABLE IF NOT EXISTS `pe_influencia` (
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

CREATE TABLE IF NOT EXISTS `pe_valor_diario` (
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

CREATE TABLE IF NOT EXISTS `pe_objetivo` (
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

CREATE TABLE IF NOT EXISTS `pe_objetivo_indicador` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `OBJETIVO_ID` INT(10) NOT NULL,
  `INDICADOR` VARCHAR(40) NOT NULL COMMENT 'Chave do indicador no catalogo da API',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PE_OBJETIVO_INDICADOR` (`OBJETIVO_ID`, `INDICADOR`),
  CONSTRAINT `FK_PE_OBJETIVO_INDICADOR` FOREIGN KEY (`OBJETIVO_ID`) REFERENCES `pe_objetivo` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: indicadores que medem cada objetivo estrategico';

CREATE TABLE IF NOT EXISTS `pe_acao` (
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
  CONSTRAINT `FK_PE_ACAO_OBJETIVO` FOREIGN KEY (`OBJETIVO_ID`) REFERENCES `pe_objetivo` (`ID`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: planos de acao (projeto ou tarefa) ligados aos indicadores';

-- Perfil de negócio da empresa (coluna, se faltar)
DELIMITER //
DROP PROCEDURE IF EXISTS `sax_pe_coluna`//
CREATE PROCEDURE `sax_pe_coluna`()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresas' AND COLUMN_NAME = 'PERFIL_NEGOCIO') THEN
    ALTER TABLE `empresas` ADD COLUMN `PERFIL_NEGOCIO` ENUM('INDUSTRIA','DISTRIBUICAO','VAREJO','ASSINATURA','SERVICOS_TECNICOS','PROJETOS','EDUCACAO','IMOBILIARIA','ALIMENTACAO') NULL DEFAULT NULL COMMENT 'SAX Web: perfil de negocio (modelo de indicadores do planejamento estrategico). Vazio = ainda nao escolhido';
  END IF;
END//
DELIMITER ;

CALL `sax_pe_coluna`();
DROP PROCEDURE IF EXISTS `sax_pe_coluna`;

UPDATE `${DB_PREFIX}_principal`.`empresas` SET `PERFIL_NEGOCIO` = CASE `SISTEMA` WHEN 'O' THEN 'SERVICOS_TECNICOS' WHEN 'E' THEN 'EDUCACAO' WHEN 'L' THEN 'VAREJO' END WHERE `PERFIL_NEGOCIO` IS NULL AND `SISTEMA` IN ('O', 'E', 'L');

-- Permissões 1078 a 1080
ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1078 - Planejamento estratégico'), '1078', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '1049' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1078') LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1078', 'Planejamento estratégico', 'Consultar', '01', '1078.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1078.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1078', 'Planejamento estratégico', 'Exportar', '02', '1078.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1078.02');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1079 - Objetivos e planos de ação'), '1079', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '1049' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1079') LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de ação', 'Consultar', '01', '1079.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de ação', 'Novo', '02', '1079.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.02');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de ação', 'Alterar', '03', '1079.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.03');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de ação', 'Excluir', '04', '1079.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.04');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1079', 'Objetivos e planos de ação', 'Relatórios', '05', '1079.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1079.05');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1080 - Metas e indicadores'), '1080', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `${DB_PREFIX}_principal`.`permissoes_item` i WHERE i.opcao = '1049' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1080') LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1080', 'Metas e indicadores', 'Consultar', '01', '1080.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1080.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1080', 'Metas e indicadores', 'Alterar indicadores e responsáveis', '02', '1080.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1080.02');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1080', 'Metas e indicadores', 'Alterar metas', '03', '1080.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1080.03');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1080', 'Metas e indicadores', 'Alterar pesos de influência', '04', '1080.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1080.04');

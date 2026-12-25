/*** SAX WEB: script_contador_guias.sql ***/

/***CRIANDO TABELA CONTADOR_GUIA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`contador_guia` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(10) NOT NULL COMMENT 'empresas.FILIAL',
  `TIPO` ENUM('DAS','PIS_COFINS','IRPJ_CSLL','IRRF','INSS','FGTS','ICMS','ICMS_ST','DIFAL_FCP','ISS','OUTRA') NOT NULL,
  `DESCRICAO` VARCHAR(100) NULL DEFAULT NULL COMMENT 'Nome da guia, obrigatorio no tipo OUTRA',
  `COMPETENCIA` DATE NOT NULL COMMENT 'Primeiro dia do mes',
  `VENCIMENTO` DATE NOT NULL,
  `VALOR` DECIMAL(15,2) NOT NULL,
  `CODIGO_BARRAS` VARCHAR(44) NULL DEFAULT NULL,
  `OBSERVACAO` VARCHAR(500) NULL DEFAULT NULL,
  `SITUACAO` ENUM('ATIVA','SUBSTITUIDA','CANCELADA') NOT NULL DEFAULT 'ATIVA' COMMENT 'Recebida, gerada e paga saem do titulo',
  `MOTIVO` VARCHAR(255) NULL DEFAULT NULL COMMENT 'Motivo do cancelamento',
  `SUBSTITUI_ID` INT(10) NULL DEFAULT NULL COMMENT 'Guia que esta substituiu',
  `PAGAR_ID` INT(10) NULL DEFAULT NULL COMMENT 'ct_pagar.CODIGO. Sem chave estrangeira: o desktop pode excluir o titulo',
  `ID_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'Quem enviou (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CONTADOR_GUIA_MES` (`FILIAL`, `COMPETENCIA`, `TIPO`),
  KEY `IDX_CONTADOR_GUIA_VENCIMENTO` (`VENCIMENTO`),
  KEY `IDX_CONTADOR_GUIA_PAGAR` (`PAGAR_ID`),
  KEY `IDX_CONTADOR_GUIA_SUBSTITUI` (`SUBSTITUI_ID`),
  CONSTRAINT `FK_CONTADOR_GUIA_SUBSTITUI` FOREIGN KEY (`SUBSTITUI_ID`) REFERENCES `banco_principal`.`contador_guia` (`ID`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: guias de impostos trocadas com o contador';

/***CRIANDO TABELA CONTADOR_ARQUIVO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`contador_arquivo` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `GUIA_ID` INT(10) NULL DEFAULT NULL,
  `NOME` VARCHAR(150) NOT NULL,
  `TAMANHO` INT(10) NOT NULL,
  `SHA256` CHAR(64) NOT NULL,
  `ARQUIVO` MEDIUMBLOB NOT NULL,
  `ID_USUARIO` INT(10) NULL DEFAULT NULL COMMENT 'Quem enviou (cad_vend.CODIGO)',
  `DATA_INCLUSAO` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CONTADOR_ARQUIVO_GUIA` (`GUIA_ID`),
  CONSTRAINT `FK_CONTADOR_ARQUIVO_GUIA` FOREIGN KEY (`GUIA_ID`) REFERENCES `banco_principal`.`contador_guia` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: arquivos trocados com o contador';

/***ADICIONANDO CAMPO GUIA_DAS_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_das_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia DAS do Simples: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_DAS_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_das_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia DAS do Simples: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_DAS_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_das_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia DAS do Simples: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_PIS_COFINS_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_pis_cofins_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia PIS e COFINS: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_PIS_COFINS_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_pis_cofins_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia PIS e COFINS: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_PIS_COFINS_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_pis_cofins_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia PIS e COFINS: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_IRPJ_CSLL_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_irpj_csll_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia IRPJ e CSLL: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_IRPJ_CSLL_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_irpj_csll_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia IRPJ e CSLL: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_IRPJ_CSLL_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_irpj_csll_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia IRPJ e CSLL: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_IRRF_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_irrf_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia IRRF: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_IRRF_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_irrf_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia IRRF: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_IRRF_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_irrf_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia IRRF: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_INSS_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_inss_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia INSS: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_INSS_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_inss_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia INSS: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_INSS_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_inss_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia INSS: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_FGTS_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_fgts_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia FGTS: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_FGTS_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_fgts_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia FGTS: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_FGTS_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_fgts_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia FGTS: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_ICMS_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_icms_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia ICMS: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_ICMS_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_icms_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia ICMS: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_ICMS_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_icms_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia ICMS: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_ICMS_ST_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_icms_st_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia ICMS ST: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_ICMS_ST_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_icms_st_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia ICMS ST: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_ICMS_ST_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_icms_st_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia ICMS ST: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_DIFAL_FCP_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_difal_fcp_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia DIFAL e FCP: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_DIFAL_FCP_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_difal_fcp_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia DIFAL e FCP: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_DIFAL_FCP_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_difal_fcp_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia DIFAL e FCP: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_ISS_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_iss_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia ISS: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_ISS_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_iss_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia ISS: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_ISS_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_iss_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia ISS: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_OUTRA_FORNECEDOR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_outra_fornecedor` INT(10) NULL DEFAULT NULL COMMENT 'Guia Outras guias: fornecedor do titulo';

/***ADICIONANDO CAMPO GUIA_OUTRA_PLANO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_outra_plano` INT(10) NULL DEFAULT NULL COMMENT 'Guia Outras guias: plano financeiro do titulo';

/***ADICIONANDO CAMPO GUIA_OUTRA_CENTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_outra_centro` INT(10) NULL DEFAULT NULL COMMENT 'Guia Outras guias: centro de custo do titulo';

/***ADICIONANDO CAMPO GUIA_AVISO_EMAIL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `guia_aviso_email` VARCHAR(255) NULL DEFAULT NULL COMMENT 'E-mails avisados quando chega guia e antes do vencimento';

/***AJUSTANDO ITEM_CODIGO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1076***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1076 - Guias e impostos'), '1076', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '383' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1076') LIMIT 1;

/***INCLUINDO A FUNCAO 1076.01***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1076', 'Guias e impostos', 'Consultar', '01', '1076.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1076.01');

/***INCLUINDO A FUNCAO 1076.02***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1076', 'Guias e impostos', 'Enviar', '02', '1076.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1076.02');

/***INCLUINDO A FUNCAO 1076.03***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1076', 'Guias e impostos', 'Excluir ou cancelar', '03', '1076.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1076.03');

/***INCLUINDO A FUNCAO 1076.04***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1076', 'Guias e impostos', 'Gerar conta a pagar', '04', '1076.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1076.04');

/***INCLUINDO A PERMISSAO NOS GRUPOS DO CONTADOR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES) SELECT g.ID, f.ITEM_IDX FROM `banco_principal`.`grupo_usuario` g JOIN `banco_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('1076.01', '1076.02') WHERE LOWER(TRIM(g.DESCRICAO)) IN ('contador (consulta)', 'contador (fiscal)') AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);

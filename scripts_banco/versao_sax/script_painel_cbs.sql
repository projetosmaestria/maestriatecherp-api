/*** SAX WEB: script_painel_cbs.sql ***/

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.CREDENCIAL_RECUSADA_EM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_RECUSADA_EM` datetime DEFAULT NULL COMMENT 'Quando a Receita negou o token (ClientId/ClientSecret recusados), nulo = credencial aceita';

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.CREDENCIAL_RECUSA_MENSAGEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_RECUSA_MENSAGEM` varchar(255) DEFAULT NULL COMMENT 'Mensagem da recusa (sem o segredo)';

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.CREDENCIAL_RECUSA_AVISADA_EM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_RECUSA_AVISADA_EM` datetime DEFAULT NULL COMMENT 'Quando quem configura a credencial (1052.06) foi avisado da recusa (um aviso por recusa)';

/***CRIANDO TABELA CBS_ALERTA_RESUMO (ULTIMO RESUMO DE ATENCAO POR USUARIO E MOTIVO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_alerta_resumo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO (0 = controle das rotinas, ex.: fechamento do periodo ja avisado)',
  `MOTIVO` varchar(80) NOT NULL COMMENT 'Bloco e motivo (ex.: DEBITOS:VALOR_DIFERENTE, CREDITOS:TRAVADO, FECHAMENTO:1:2026-11)',
  `QUANTIDADE` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(18,2) NOT NULL DEFAULT '0.00',
  `ENVIADO_EM` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_ALERTA_RESUMO` (`USUARIO_ID`,`MOTIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: painel da CBS - ultimo resumo de atencao enviado por usuario e motivo';

/***CRIANDO TABELA CBS_FORMATO_NOVO (CAMPOS E VALORES DA RECEITA QUE O SAX NAO CONHECE)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_formato_novo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `API` enum('CREDITOS','DEBITOS','PAGAMENTOS','RECOLHIMENTOS','SITUACAO') NOT NULL COMMENT 'Arquivo em que a novidade apareceu (SITUACAO = situacao do tiquete)',
  `CAMINHO` varchar(255) NOT NULL COMMENT 'Caminho do campo (ex.: apuracao[].creditos[].cbs.novoCampo) ou campo=valor desconhecido',
  `EXEMPLO` varchar(255) DEFAULT NULL COMMENT 'Valor de exemplo (cortado, sem dados sigilosos)',
  `PRIMEIRA_VEZ` datetime NOT NULL,
  `ULTIMA_VEZ` datetime NOT NULL,
  `VEZES` int(10) NOT NULL DEFAULT '1' COMMENT 'Em quantos arquivos apareceu',
  `AVISADO_EM` datetime DEFAULT NULL COMMENT 'Quando os supervisores foram avisados (uma vez por API e caminho)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_FORMATO_NOVO` (`API`,`CAMINHO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: painel da CBS - campos e valores da Receita que o SAX ainda nao conhece';

/***COLUNA EMPRESA_PARAMETROS.CBS_ALERTA_DIAS_CREDITO_TRAVADO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `cbs_alerta_dias_credito_travado` int(10) DEFAULT NULL COMMENT 'Alertas da CBS: dias em Aguardando o fornecedor para o credito contar como travado (nulo = 30)';

/***COLUNA EMPRESA_PARAMETROS.CBS_ALERTA_DIA_FECHAMENTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `cbs_alerta_dia_fechamento` int(10) DEFAULT NULL COMMENT 'Alertas da CBS: dia do mes do aviso de fechamento do periodo anterior (nulo = 10)';

/***INCLUINDO A PERMISSAO 1064 - PAINEL DA CBS (CONTABIL, ESCRITA FISCAL, RELATORIOS, AO LADO DA 1063)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1064 - Painel da CBS'), '1064', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao IN ('1063', '1060') AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1064') ORDER BY i.opcao DESC LIMIT 1;

/***INCLUINDO A FUNCAO 1064.01 CONSULTAR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1064', 'Painel da CBS', 'Consultar', '01', '1064.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1064.01');

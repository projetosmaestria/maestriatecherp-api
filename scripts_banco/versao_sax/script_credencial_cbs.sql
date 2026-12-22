/*** SAX WEB: script_credencial_cbs.sql ***/

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.CREDENCIAL_TESTADA_EM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_TESTADA_EM` datetime DEFAULT NULL COMMENT 'Quando a credencial gravada foi testada pela ultima vez (so o token, sem gastar a cota)';

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.CREDENCIAL_TESTE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_TESTE` enum('ACEITA','RECUSADA','SEM_RESPOSTA') DEFAULT NULL COMMENT 'Resultado do ultimo teste: aceita, recusada pela Receita ou sem resposta (fora do ar, tempo esgotado ou busca desligada)';

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.CREDENCIAL_TESTE_MENSAGEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_TESTE_MENSAGEM` varchar(400) DEFAULT NULL COMMENT 'Mensagem do ultimo teste (sem o segredo)';

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.CREDENCIAL_VALIDADE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_VALIDADE` date DEFAULT NULL COMMENT 'Validade da credencial, quando a Receita informar (nulo = nao informada)';

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.CREDENCIAL_VALIDADE_AVISADA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `CREDENCIAL_VALIDADE_AVISADA` date DEFAULT NULL COMMENT 'Validade ja avisada no sino (um aviso por validade, 15 dias antes)';

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.PRODUCAO_CONFIRMADA_EM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `PRODUCAO_CONFIRMADA_EM` datetime DEFAULT NULL COMMENT 'Quando a troca para a Producao da Receita foi confirmada (aviso da producao beta)';

/***COLUNA CREDITO_IBSCBS_CONFIGURACAO.PRODUCAO_CONFIRMADA_POR***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`credito_ibscbs_configuracao` ADD COLUMN `PRODUCAO_CONFIRMADA_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO de quem confirmou a Producao';

/***CRIANDO TABELA CBS_VALIDACAO (VALIDACAO DA INTEGRACAO DA CBS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_validacao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CNPJ_BASE` char(8) NOT NULL COMMENT 'Raiz do CNPJ validada',
  `AMBIENTE` enum('PRODUCAO','PRODUCAO_RESTRITA') NOT NULL DEFAULT 'PRODUCAO_RESTRITA',
  `SITUACAO` enum('EM_ANDAMENTO','CONCLUIDA','COM_FALHAS') NOT NULL DEFAULT 'EM_ANDAMENTO',
  `INICIADA_EM` datetime NOT NULL,
  `INICIADA_POR` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO (supervisor ou acesso restrito)',
  `CONCLUIDA_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CBS_VALIDACAO_BASE` (`CNPJ_BASE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: validacao da integracao da CBS com a Receita (producao restrita)';

/***CRIANDO TABELA CBS_VALIDACAO_PASSO (PASSOS DA VALIDACAO DA CBS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_validacao_passo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `VALIDACAO_ID` int(10) NOT NULL COMMENT 'cbs_validacao.ID',
  `PASSO` varchar(30) NOT NULL COMMENT 'token, creditos, debitos, pagamentos, recolhimentos, darf_pcont ou darf_rad',
  `SITUACAO` enum('PENDENTE','EM_ANDAMENTO','OK','FALHOU','PULADO') NOT NULL DEFAULT 'PENDENTE',
  `INICIO` datetime DEFAULT NULL,
  `FIM` datetime DEFAULT NULL,
  `SEGUNDOS` int(10) DEFAULT NULL COMMENT 'Fim menos inicio',
  `ESTIMADO_SEGUNDOS` int(10) DEFAULT NULL COMMENT 'Tempo estimado informado pela Receita (tEASegundos)',
  `REGISTRO_ID` int(10) DEFAULT NULL COMMENT 'Busca ou DARF criado pelo passo',
  `TIQUETE` varchar(100) DEFAULT NULL,
  `HTTP` int(10) DEFAULT NULL COMMENT 'Status HTTP da resposta da Receita',
  `MENSAGEM` varchar(400) DEFAULT NULL,
  `RESPOSTA` mediumtext COMMENT 'JSON bruto baixado da Receita (cortado em 4 MB), sem token e sem URL assinada',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CBS_VALIDACAO_PASSO` (`VALIDACAO_ID`,`PASSO`),
  KEY `IDX_CBS_VALIDACAO_PASSO_TIQUETE` (`TIQUETE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: passos da validacao da integracao da CBS';

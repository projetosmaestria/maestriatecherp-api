/*** SAX WEB: script_email_alertas_cbs.sql ***/

/***COLUNA EMPRESA_PARAMETROS.CBS_ALERTA_EMAIL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `cbs_alerta_email` enum('N','S') DEFAULT NULL COMMENT 'Alertas da CBS: enviar tambem por e-mail (nulo = N)';

/***COLUNA EMPRESA_PARAMETROS.CBS_ALERTA_EMAIL_ADICIONAIS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `cbs_alerta_email_adicionais` varchar(255) DEFAULT NULL COMMENT 'Alertas da CBS: ate 5 e-mails adicionais separados por ponto e virgula (resumo diario, credito travado e fechamento)';

/***CRIANDO TABELA CBS_ALERTA_EMAIL_USUARIO (ESCOLHA DE CADA COLABORADOR SOBRE O E-MAIL)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`cbs_alerta_email_usuario` (
  `USUARIO` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `RECEBER` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'Receber os alertas da CBS por e-mail (Painel da CBS)',
  `ALTERADO_EM` datetime NOT NULL,
  PRIMARY KEY (`USUARIO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SAX Web: alertas da CBS - escolha de cada colaborador sobre o e-mail';

/***COLUNA AVISOSLOG.EMAIL_SITUACAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`avisoslog` ADD COLUMN `EMAIL_SITUACAO` enum('ENVIADO','FALHOU') DEFAULT NULL COMMENT 'SAX Web: envio do aviso por e-mail (nulo = nao foi por e-mail)';

/***COLUNA AVISOSLOG.EMAIL_PARA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`avisoslog` ADD COLUMN `EMAIL_PARA` varchar(150) DEFAULT NULL COMMENT 'SAX Web: e-mail para o qual o aviso foi enviado';

/***COLUNA AVISOSLOG.EMAIL_EM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`avisoslog` ADD COLUMN `EMAIL_EM` datetime DEFAULT NULL COMMENT 'SAX Web: quando o e-mail do aviso foi tentado';

/***COLUNA AVISOSLOG.EMAIL_ERRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`avisoslog` ADD COLUMN `EMAIL_ERRO` varchar(255) DEFAULT NULL COMMENT 'SAX Web: motivo da falha do e-mail do aviso';

/*** SAX WEB: script_sped_ajuste_beneficio.sql ***/

/***CRIANDO TABELA SPED_AJUSTE_BENEFICIO (IND_BENEFICIO DO SPED FISCAL A PARTIR DE 2027)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`sped_ajuste_beneficio` (`COD_AJ` VARCHAR(10) NOT NULL COMMENT 'Codigo do ajuste da apuracao (E111/E220/1921) ou do documento (C197/D197), com a UF', `IND_BENEFICIO` CHAR(1) NOT NULL DEFAULT '0' COMMENT '0 nao compoe. 1, 2, 3 alineas a, b, c do art. 385, V, da LC 214/2025. 9 nao prevista nelas', `DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Descricao do ajuste para quem consulta a tabela', `DATA_ALTERACAO` DATETIME DEFAULT NULL, `LIG_ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Usuario que gravou por ultimo', PRIMARY KEY (`COD_AJ`)) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='SPED Fiscal: indicador de beneficio (IND_BENEFICIO, leiaute 021) por codigo de ajuste';

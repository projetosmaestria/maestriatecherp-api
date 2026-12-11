/*** SAX WEB: script_orcamento_email_link.sql ***/

/***ENVIO_EMAIL_ORCAMENTO EM CAD_VEND (P PADRAO DA EMPRESA, C CONTA DO COLABORADOR, E CONTA DA EMPRESA; O DESKTOP IGNORA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_vend` ADD COLUMN `ENVIO_EMAIL_ORCAMENTO` CHAR(1) NULL DEFAULT 'P' COMMENT 'SAX Web: conta do e-mail do orcamento (P padrao da empresa, C colaborador, E empresa)';

/***ASSUNTO DO E-MAIL DO ORCAMENTO (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `orcamento_email_assunto` VARCHAR(200) NULL COMMENT 'Orcamentos: assunto do e-mail (marcadores {tipo} {numero} {cliente} {empresa} {vendedor}); vazio = o do sistema';

/***VALIDADE MAXIMA DO LINK ONLINE DO ORCAMENTO (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `orcamento_validade_link_dias` INT(11) NOT NULL DEFAULT '30' COMMENT 'Orcamentos: validade maxima do link online (dias, ate 90)';

/***LINK ONLINE DO ORCAMENTO/PEDIDO PARA O CLIENTE (SAX WEB)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`orcamento_link` (`ID` int(10) NOT NULL AUTO_INCREMENT, `ORCAMENTO_ID` int(10) NOT NULL COMMENT 'principal.cad_orca.CODIGO', `FILIAL` int(10) DEFAULT NULL COMMENT 'principal.empresas.FILIAL do orcamento', `FASE` char(1) NOT NULL DEFAULT 'O' COMMENT 'O orcamento em aberto (encerra ao virar pedido), P pedido', `TOKEN_HASH` char(64) NOT NULL COMMENT 'SHA-256 do codigo do link', `TOKEN_CIFRADO` varchar(200) DEFAULT NULL COMMENT 'Codigo cifrado pela API (AES-256-GCM), para reenviar o mesmo link', `CRIADO_EM` datetime NOT NULL, `CRIADO_POR` int(10) NOT NULL DEFAULT '0' COMMENT 'publico.cad_vend.CODIGO', `EXPIRA_EM` datetime NOT NULL, `REVOGADO_EM` datetime DEFAULT NULL, `REVOGADO_POR` int(10) DEFAULT NULL, `ENVIADO_EM` datetime DEFAULT NULL, `ENVIADO_POR` int(10) DEFAULT NULL, `ENVIADO_CANAL` char(1) DEFAULT NULL COMMENT 'C copiado, W WhatsApp Web, X XKEYchat, E e-mail', `ENVIADO_PARA` varchar(255) DEFAULT NULL, `PRIMEIRO_ACESSO` datetime DEFAULT NULL, `ULTIMO_ACESSO` datetime DEFAULT NULL, `ACESSOS` int(10) NOT NULL DEFAULT '0', PRIMARY KEY (`ID`), UNIQUE KEY `UNQ_ORCAMENTO_LINK_TOKEN` (`TOKEN_HASH`), KEY `IDX_ORCAMENTO_LINK_ORCAMENTO` (`ORCAMENTO_ID`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: link online do orcamento/pedido para o cliente';

/***ACESSOS AO LINK ONLINE DO ORCAMENTO (SAX WEB)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`orcamento_link_acesso` (`ID` int(10) NOT NULL AUTO_INCREMENT, `LINK_ID` int(10) NOT NULL, `DATA_HORA` datetime NOT NULL, `IP` varchar(45) NOT NULL DEFAULT '', `NAVEGADOR` varchar(255) DEFAULT NULL, `ACAO` char(1) NOT NULL DEFAULT 'V' COMMENT 'V abriu, D baixou o PDF', PRIMARY KEY (`ID`), KEY `IDX_ORCAMENTO_LINK_ACESSO_LINK` (`LINK_ID`, `DATA_HORA`), CONSTRAINT `FK_ORCAMENTO_LINK_ACESSO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `banco_principal`.`orcamento_link` (`ID`) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: acessos ao link online do orcamento';

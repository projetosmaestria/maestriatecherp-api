/*** SAX WEB: script_retrabalho_termo.sql ***/

/***CRIANDO TABELA RETRABALHO_TERMO (TERMO DE ENTREGA DOS RETRABALHOS)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`retrabalho_termo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RETRABALHO` INT(11) NOT NULL COMMENT 'retrabalho.CODIGO',
  `FILIAL` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL do retrabalho no momento do termo',
  `DATA_ENTREGA` DATE NOT NULL,
  `HORA_ENTREGA` TIME DEFAULT NULL,
  `RESPONSAVEL` VARCHAR(100) NOT NULL DEFAULT '' COMMENT 'Responsavel na obra que recebe',
  `DOCUMENTO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Documento do responsavel (opcional)',
  `OBSERVACAO` VARCHAR(1000) NOT NULL DEFAULT '',
  `FORMA` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P so PDF (assinatura no papel), X XKEYchat, W WhatsApp Web',
  `CELULAR` VARCHAR(20) NOT NULL DEFAULT '' COMMENT '55 + DDD + numero (X e W)',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'G' COMMENT 'G gerado (aguardando assinatura), A aguardando resposta, C confirmado, D com problema',
  `ENVIO_ID` INT(11) DEFAULT NULL COMMENT 'xkeychat_envio.ID da mensagem de confirmacao',
  `DATA_ENVIO` DATETIME DEFAULT NULL,
  `RESPOSTA` VARCHAR(1000) DEFAULT NULL COMMENT 'Texto respondido no WhatsApp',
  `RESPOSTA_MENSAGEM_ID` VARCHAR(64) DEFAULT NULL,
  `DATA_RESPOSTA` DATETIME DEFAULT NULL,
  `CONFIRMADO_POR` CHAR(1) DEFAULT NULL COMMENT 'W resposta no WhatsApp, A termo assinado anexado, M manual',
  `ANEXO_ID` INT(11) DEFAULT NULL COMMENT 'retrabalho_anexo.ID do termo assinado',
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ALTERADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ALTERADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_RETRABALHO_TERMO_RETRABALHO` (`RETRABALHO`),
  KEY `IX_RETRABALHO_TERMO_SITUACAO` (`FILIAL`, `SITUACAO`, `DATA_ENVIO`),
  KEY `IX_RETRABALHO_TERMO_ENVIO` (`ENVIO_ID`),
  KEY `IX_RETRABALHO_TERMO_ANEXO` (`ANEXO_ID`),
  CONSTRAINT `FK_RETRABALHO_TERMO_RETRABALHO` FOREIGN KEY (`RETRABALHO`) REFERENCES `banco_principal`.`retrabalho` (`CODIGO`) ON DELETE CASCADE,
  CONSTRAINT `FK_RETRABALHO_TERMO_ANEXO` FOREIGN KEY (`ANEXO_ID`) REFERENCES `banco_principal`.`retrabalho_anexo` (`ID`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: termos de entrega dos retrabalhos (PPCP > Retrabalhos)';

/***PARAMETRO DA EMPRESA: TEXTO DO TERMO DE ENTREGA DOS RETRABALHOS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `retrabalho_termo_texto` TEXT NULL COMMENT 'Retrabalhos: declaracao do termo de entrega em PDF (vazio = padrao)';

/***PARAMETRO DA EMPRESA: MENSAGEM DO TERMO DE ENTREGA PELO WHATSAPP***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `retrabalho_termo_mensagem` TEXT NULL COMMENT 'Retrabalhos: mensagem do WhatsApp que pede a confirmacao do termo (vazio = padrao)';

/***FUNCAO 1048.09 TERMO DE ENTREGA DOS RETRABALHOS***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1048', 'Retrabalhos', 'Termo de entrega', '09', '1048.09', NULL);

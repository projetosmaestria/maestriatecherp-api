/*** SAX WEB: script_integracao_magento2.sql (secao 8: etapas 3, 4 e 5 - fila, estoque, preco e retorno a loja) ***/

/***ADICIONANDO CAMPO ENVIAR_FATURA EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ENVIAR_FATURA` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = ao faturar o pedido no SAX cria a fatura (invoice) na loja. NULL = N';

/***ADICIONANDO CAMPO COMENTARIO_FATURADO EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `COMENTARIO_FATURADO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = ao faturar grava um comentario com a nota no pedido da loja. NULL = S';

/***ADICIONANDO CAMPO STATUS_FATURADO EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `STATUS_FATURADO` VARCHAR(50) DEFAULT NULL COMMENT 'SAX Web: status do pedido na loja junto com o comentario de faturado (vazio = nao muda)';

/***ADICIONANDO CAMPO NOTIFICAR_CLIENTE EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `NOTIFICAR_CLIENTE` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = a loja avisa o cliente por e-mail (fatura, envio e comentario). NULL = S';

/***ADICIONANDO CAMPO ENVIAR_RASTREIO EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ENVIAR_RASTREIO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = envio (ship) com o codigo de rastreio na loja. NULL = S';

/***ADICIONANDO CAMPO ENVIAR_CANCELAMENTO EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ENVIAR_CANCELAMENTO` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = pedido cancelado no SAX e cancelado na loja. NULL = S';

/***ADICIONANDO CAMPO CONFERENCIA_NOTURNA EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `CONFERENCIA_NOTURNA` CHAR(1) DEFAULT NULL COMMENT 'SAX Web: S = reenvia de madrugada o estoque e o preco de todos os produtos ligados. NULL = N';

/***ADICIONANDO CAMPO ULTIMA_CONFERENCIA EM INTEGRACAO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`integracao_magento2` ADD COLUMN `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL COMMENT 'SAX Web: ultima conferencia noturna de estoque e preco';

/***ADICIONANDO CAMPO RETORNO_NOTA_ID EM PEDIDO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pedido_magento2` ADD COLUMN `RETORNO_NOTA_ID` INT(10) DEFAULT NULL COMMENT 'cad_nf.CODIGO da ultima nota avisada a loja (comentario/fatura)';

/***ADICIONANDO CAMPO RETORNO_FATURA_ID EM PEDIDO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pedido_magento2` ADD COLUMN `RETORNO_FATURA_ID` VARCHAR(30) DEFAULT NULL COMMENT 'Id da fatura (invoice) criada na loja';

/***ADICIONANDO CAMPO RETORNO_ENVIO_ID EM PEDIDO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pedido_magento2` ADD COLUMN `RETORNO_ENVIO_ID` VARCHAR(30) DEFAULT NULL COMMENT 'Id do envio (shipment) criado na loja';

/***ADICIONANDO CAMPO RETORNO_RASTREIO_ID EM PEDIDO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pedido_magento2` ADD COLUMN `RETORNO_RASTREIO_ID` INT(10) DEFAULT NULL COMMENT 'codigo_rastreamento.CODIGO do ultimo rastreio enviado';

/***ADICIONANDO CAMPO RETORNO_RASTREIO EM PEDIDO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pedido_magento2` ADD COLUMN `RETORNO_RASTREIO` VARCHAR(60) DEFAULT NULL COMMENT 'Ultimo codigo de rastreio enviado a loja';

/***ADICIONANDO CAMPO RETORNO_CANCELADO EM PEDIDO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pedido_magento2` ADD COLUMN `RETORNO_CANCELADO` DATETIME DEFAULT NULL COMMENT 'Quando o cancelamento do SAX foi enviado (ou descartado) para a loja';

/***ADICIONANDO CAMPO RETORNO_DATA EM PEDIDO_MAGENTO2***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`pedido_magento2` ADD COLUMN `RETORNO_DATA` DATETIME DEFAULT NULL COMMENT 'Ultimo retorno (fatura, envio ou cancelamento) enviado a loja';

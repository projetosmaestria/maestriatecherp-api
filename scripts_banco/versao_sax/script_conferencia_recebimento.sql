/*** SAX WEB: script_conferencia_recebimento.sql ***/

/***CRIANDO COLUNA TIPO_PEDIDO EM SEPARACAO_SESSAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_sessao` ADD COLUMN `TIPO_PEDIDO` CHAR(1) NOT NULL DEFAULT 'V' COMMENT 'V = pedido de venda (cad_orca), C = pedido de compra (cad_comp)' AFTER `ORCAMENTO`;

/***CRIANDO INDICE IDX_SEPARACAO_SESSAO_TIPO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_sessao` ADD INDEX `IDX_SEPARACAO_SESSAO_TIPO` (`TIPO_PEDIDO`, `ORCAMENTO`);

/***CRIANDO COLUNA TIPO_PEDIDO EM SEPARACAO_OCORRENCIA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_ocorrencia` ADD COLUMN `TIPO_PEDIDO` CHAR(1) NOT NULL DEFAULT 'V' COMMENT 'V = pedido de venda (cad_orca), C = pedido de compra (cad_comp)' AFTER `ORCAMENTO`;

/***CRIANDO INDICE IDX_SEPARACAO_OCORRENCIA_TIPO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_ocorrencia` ADD INDEX `IDX_SEPARACAO_OCORRENCIA_TIPO` (`TIPO_PEDIDO`, `DATA_HORA`);

/***COMENTARIO DOS TIPOS DE OCORRENCIA (AVARIA, FALTA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_xlog`.`separacao_ocorrencia` MODIFY COLUMN `TIPO` VARCHAR(30) NOT NULL COMMENT 'NAO_ENCONTRADO, FORA_DO_PEDIDO, ACIMA_DO_VENDIDO, LOTE_SERIE, PRODUTO_INATIVO, AVARIA, FALTA, OUTRO';

/***CRIANDO COLUNA TIPO_PEDIDO EM FOTOS_SEPARACAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`fotos_separacao` ADD COLUMN `TIPO_PEDIDO` CHAR(1) NOT NULL DEFAULT 'V' COMMENT 'V = pedido de venda (cad_orca), C = pedido de compra (cad_comp)' AFTER `ORCAMENTO_ID`;

/***CRIANDO INDICE IDX_FOTOS_SEPARACAO_TIPO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`fotos_separacao` ADD INDEX `idx_fotos_separacao_tipo` (`TIPO_PEDIDO`, `ORCAMENTO_ID`, `SEQUENCIA`);

/***CRIANDO COLUNA CONFERENCIA_CEGA_COMPRA EM EMPRESA_PARAMETROS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `conferencia_cega_compra` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = conferencia do recebimento (pedido de compra) sem mostrar a quantidade pedida';

/*** SAX WEB: script_pagamento_sicoob_api.sql ***/

/***CANAL API NO CONVENIO DE PAGAMENTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` MODIFY COLUMN `CANAL` CHAR(3) NOT NULL DEFAULT 'IB' COMMENT 'IB = Internet Banking, VAN = troca automatica, API = direto na API do banco (Sicoob)';

/***ADICIONANDO CAMPO AMBIENTE EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `AMBIENTE` ENUM('PRODUCAO','TESTES') NOT NULL DEFAULT 'PRODUCAO' COMMENT 'Ambiente da API do banco (so no canal API)';

/***ADICIONANDO CAMPO CLIENT_ID_CIFRADO EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `CLIENT_ID_CIFRADO` TEXT DEFAULT NULL COMMENT 'client_id do aplicativo de pagamentos no banco, cifrado';

/***ADICIONANDO CAMPO CERTIFICADO_ORIGEM EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `CERTIFICADO_ORIGEM` ENUM('PROPRIO','COBRANCA','EMPRESA') NOT NULL DEFAULT 'PROPRIO' COMMENT 'Certificado A1: PROPRIO = enviado no convenio, COBRANCA = o do convenio de boletos, EMPRESA = o dos Documentos recebidos (MD-e)';

/***ADICIONANDO CAMPO CERTIFICADO_CIFRADO EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `CERTIFICADO_CIFRADO` MEDIUMTEXT DEFAULT NULL COMMENT 'Certificado A1 (PFX em base64), cifrado';

/***ADICIONANDO CAMPO CERTIFICADO_SENHA_CIFRADA EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `CERTIFICADO_SENHA_CIFRADA` TEXT DEFAULT NULL COMMENT 'Senha do certificado, cifrada';

/***ADICIONANDO CAMPO CERTIFICADO_TITULAR EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `CERTIFICADO_TITULAR` VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Titular do certificado enviado';

/***ADICIONANDO CAMPO CERTIFICADO_DOCUMENTO EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `CERTIFICADO_DOCUMENTO` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'CNPJ do certificado enviado';

/***ADICIONANDO CAMPO CERTIFICADO_VALIDADE EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `CERTIFICADO_VALIDADE` DATETIME DEFAULT NULL COMMENT 'Validade do certificado enviado';

/***ADICIONANDO CAMPO ULTIMA_CONSULTA EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `ULTIMA_CONSULTA` DATETIME DEFAULT NULL COMMENT 'Ultima conversa com o banco pela API (teste, envio ou consulta)';

/***ADICIONANDO CAMPO ULTIMA_MENSAGEM EM PAGAMENTO_CONVENIO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_convenio` ADD COLUMN `ULTIMA_MENSAGEM` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Resultado da ultima conversa com o banco';

/***ADICIONANDO CAMPO CHAVE_ENVIO EM PAGAMENTO_REMESSA_ITEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_remessa_item` ADD COLUMN `CHAVE_ENVIO` VARCHAR(64) NOT NULL DEFAULT '' COMMENT 'Chave unica do envio pela API (idempotencia), gravada antes de enviar';

/***ADICIONANDO CAMPO LOTE_API EM PAGAMENTO_REMESSA_ITEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_remessa_item` ADD COLUMN `LOTE_API` VARCHAR(36) NOT NULL DEFAULT '' COMMENT 'Lote do PIX no banco (UUID)';

/***ADICIONANDO CAMPO ID_BANCO EM PAGAMENTO_REMESSA_ITEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_remessa_item` ADD COLUMN `ID_BANCO` VARCHAR(64) NOT NULL DEFAULT '' COMMENT 'Identificacao devolvida pelo banco. Vazio com CHAVE_ENVIO preenchida = envio sem resposta, conferir no banco';

/***ADICIONANDO CAMPO CONSULTADO_EM EM PAGAMENTO_REMESSA_ITEM***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_remessa_item` ADD COLUMN `CONSULTADO_EM` DATETIME DEFAULT NULL COMMENT 'Ultima consulta da situacao no banco';

/***ADICIONANDO CAMPO AGUARDA_ASSINATURA EM PAGAMENTO_TITULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_titulo` ADD COLUMN `AGUARDA_ASSINATURA` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = enviado pela API e esperando a assinatura do responsavel no aplicativo do banco';

/***INDICE DA CONSULTA DOS PAGAMENTOS NO BANCO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`pagamento_remessa_item` ADD KEY `IX_PAGAMENTO_REMESSA_ITEM_CONSULTA` (`SITUACAO`, `CONSULTADO_EM`);

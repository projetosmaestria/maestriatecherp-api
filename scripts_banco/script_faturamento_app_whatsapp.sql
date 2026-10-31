-- ==============================================================================
-- Faturamento de entrada pelo aplicativo, fotos do faturamento, aprovação de
-- pagamentos e confirmação pelo WhatsApp do fornecedor (Helena / FlwChat)
-- Bancos: ${DB_PREFIX}_financeiro e ${DB_PREFIX}_principal
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   1. ct_pagar.DATA_APROVACAO: data/hora da aprovação do pagamento. A aprovação usa as
--      colunas que o desktop já tem (LIBERADO_PAGAMENTO 'N'/'S' e APROVADOR_ID).
--   2. cad_nf_fotos: fotos tiradas pelo aplicativo no faturamento (arquivo em disco,
--      aqui só o registro). Excluídas junto com a nota.
--   3. whatsapp_aprovacao_pagamento: cada mensagem enviada ao fornecedor pedindo a
--      confirmação do faturamento e a resposta recebida.
--   4. empresa_parametros: liga/desliga o WhatsApp no faturamento de entrada do app,
--      texto da mensagem e chave secreta do webhook do Helena. Inclui também as colunas
--      e a tabela de status de separação que o model da API já usava e que faltavam no
--      banco (antes em migracao_parametros_separacao.js; sem elas GET /empresa_parametros
--      respondia 500).
--
-- Impacto no SAX desktop: só colunas novas (anuláveis ou com padrão) no fim de ct_pagar e
-- de empresa_parametros (tabela do SAX Web) e tabelas novas. Inclusões do desktop em
-- ct_pagar continuam funcionando (DATA_APROVACAO fica nula). Sem chave estrangeira em
-- campos que o desktop grava com 0.
--
-- Pode ser executado mais de uma vez: cada coluna/tabela só é criada se ainda não existir.
-- ==============================================================================

-- 1. Contas a pagar: data da aprovação ----------------------------------------------

USE `${DB_PREFIX}_financeiro`;

DROP PROCEDURE IF EXISTS `tmp_fat_app_ct_pagar`;

DELIMITER $$
CREATE PROCEDURE `tmp_fat_app_ct_pagar`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ct_pagar' AND COLUMN_NAME = 'DATA_APROVACAO') THEN
        ALTER TABLE `ct_pagar`
          ADD COLUMN `DATA_APROVACAO` DATETIME NULL DEFAULT NULL
              COMMENT 'Data e hora da aprovação do pagamento (LIBERADO_PAGAMENTO = S)';
    END IF;
END$$
DELIMITER ;

CALL `tmp_fat_app_ct_pagar`();
DROP PROCEDURE IF EXISTS `tmp_fat_app_ct_pagar`;

-- 2. Fotos do faturamento -----------------------------------------------------------

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `cad_nf_fotos` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `NF_ID` INT(10) NOT NULL COMMENT 'cad_nf.CODIGO',
  `NOME_ARQUIVO` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Nome original do arquivo enviado',
  `CAMINHO` VARCHAR(500) NOT NULL COMMENT 'Caminho completo do arquivo no servidor',
  `TAMANHO` INT(10) NOT NULL DEFAULT 0 COMMENT 'Bytes',
  `MIME` VARCHAR(50) NOT NULL DEFAULT 'image/jpeg',
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO de quem enviou',
  `DATA_HORA` DATETIME NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CAD_NF_FOTOS_NF` (`NF_ID`),
  CONSTRAINT `FK_CAD_NF_FOTOS_NF` FOREIGN KEY (`NF_ID`) REFERENCES `cad_nf` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Fotos do faturamento (aplicativo)';

-- 3. Envios de WhatsApp para aprovação de pagamento -------------------------------

CREATE TABLE IF NOT EXISTS `whatsapp_aprovacao_pagamento` (
  `ID` INT(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'empresas.FILIAL',
  `NF_ID` INT(10) NOT NULL COMMENT 'cad_nf.CODIGO',
  `FORNECEDOR_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_forn.CODIGO',
  `TELEFONE` VARCHAR(20) NOT NULL DEFAULT '',
  `MENSAGEM_ID` VARCHAR(64) NULL DEFAULT NULL COMMENT 'id da mensagem enviada no Helena',
  `SESSION_ID` VARCHAR(64) NULL DEFAULT NULL COMMENT 'sessionId (conversa) no Helena',
  `TEXTO_ENVIADO` TEXT NULL,
  `STATUS` ENUM('ENVIADO','RESPONDIDO','APROVADO','RECUSADO','FALHA','EXPIRADO') NOT NULL DEFAULT 'ENVIADO',
  `ERRO` VARCHAR(500) NULL DEFAULT NULL COMMENT 'Motivo da falha no envio',
  `RESPOSTA` VARCHAR(1000) NULL DEFAULT NULL COMMENT 'Último texto respondido pelo fornecedor',
  `RESPOSTA_MENSAGEM_ID` VARCHAR(64) NULL DEFAULT NULL COMMENT 'id da última mensagem de resposta processada',
  `DATA_ENVIO` DATETIME NULL DEFAULT NULL,
  `DATA_RESPOSTA` DATETIME NULL DEFAULT NULL,
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_vend.CODIGO de quem lançou o faturamento',
  PRIMARY KEY (`ID`),
  KEY `IDX_WAP_NF` (`NF_ID`),
  KEY `IDX_WAP_SESSAO` (`EMPRESA_ID`, `SESSION_ID`),
  KEY `IDX_WAP_TELEFONE` (`EMPRESA_ID`, `TELEFONE`),
  KEY `IDX_WAP_STATUS` (`STATUS`),
  CONSTRAINT `FK_WAP_NF` FOREIGN KEY (`NF_ID`) REFERENCES `cad_nf` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='WhatsApp de confirmação do faturamento ao fornecedor';

-- Respostas já processadas (idempotência do webhook: a mesma mensagem não é tratada duas vezes)
CREATE TABLE IF NOT EXISTS `whatsapp_mensagem_processada` (
  `MENSAGEM_ID` VARCHAR(64) NOT NULL,
  `EMPRESA_ID` INT(10) NOT NULL DEFAULT 0,
  `DATA_HORA` DATETIME NOT NULL,
  PRIMARY KEY (`MENSAGEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Mensagens do webhook do Helena já processadas';

-- 4. Parâmetros da empresa ----------------------------------------------------------

CREATE TABLE IF NOT EXISTS `empresa_param_status_separacao` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `empresa_id` INT NOT NULL,
  `status_id` INT NOT NULL,
  `data_cadastro` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_empresa_status` (`empresa_id`, `status_id`),
  KEY `idx_empresa_id` (`empresa_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

DROP PROCEDURE IF EXISTS `tmp_fat_app_empresa_parametros`;

DELIMITER $$
CREATE PROCEDURE `tmp_fat_app_empresa_parametros`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'status_iniciar_separacao') THEN
        ALTER TABLE `empresa_parametros` ADD COLUMN `status_iniciar_separacao` INT NULL AFTER `nomenclatura_caixa`;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'status_finalizar_separacao') THEN
        ALTER TABLE `empresa_parametros` ADD COLUMN `status_finalizar_separacao` INT NULL AFTER `status_iniciar_separacao`;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'whatsapp_faturamento_entrada') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `whatsapp_faturamento_entrada` CHAR(1) NOT NULL DEFAULT 'N'
              COMMENT 'S = envia WhatsApp ao fornecedor no faturamento de entrada lançado pelo aplicativo';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'mensagem_whatsapp_faturamento') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `mensagem_whatsapp_faturamento` TEXT NULL
              COMMENT 'Texto da mensagem (marcadores {fornecedor} {empresa} {numero_nf} {valor_total} {parcelas} {chave_pix}); vazio = padrão';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'whatsapp_webhook_chave') THEN
        ALTER TABLE `empresa_parametros`
          ADD COLUMN `whatsapp_webhook_chave` VARCHAR(64) NULL DEFAULT NULL
              COMMENT 'Chave secreta da URL do webhook do Helena desta empresa',
          ADD UNIQUE KEY `uk_empresa_parametros_webhook` (`whatsapp_webhook_chave`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_fat_app_empresa_parametros`();
DROP PROCEDURE IF EXISTS `tmp_fat_app_empresa_parametros`;

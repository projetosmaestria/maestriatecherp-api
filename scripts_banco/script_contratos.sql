-- ==============================================================================
-- Vendas > Contratos (cad_orca TIPO 4) no SAX Web — decisões de 15/11/2026
-- Tabelas: cad_orca, motivo_can_contrato, permissoes_funcoes e as novas contrato_reajuste e contrato_assinatura
--          (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz:
--   1. Índices de busca da listagem de contratos em cad_orca: FIM_VIGENCIA (aviso de vencimento), INICIO_VIGENCIA e
--      CLIENTE_FINANC (só cria o que falta).
--   2. Órfãos viram NULL (não são excluídos):
--      - cad_orca.CLIENTE_FINANC passa a aceitar nulo (era NOT NULL DEFAULT 0; o padrão 0 continua, o desktop lê nulo como 0)
--        e o cliente financeiro que não existe em cad_clie vira NULL;
--      - motivo_can_contrato.LIG_ID_CONTRATO sem o contrato e LIG_ID_MOTIVO_CANCELAMENTO_CONTRATO sem o motivo viram NULL.
--      Sem chave estrangeira nesses campos (o desktop grava 0 para "sem vínculo").
--   3. Tabelas só do SAX Web:
--      - contrato_reajuste: histórico dos reajustes (percentual, índice, valor antes/depois, parcelas e títulos);
--      - contrato_assinatura: envios para assinatura eletrônica e a situação (ENVIADO, ASSINADO, RECUSADO, CANCELADO).
--   4. Permissões novas no item 017 (Vendas - Orcamentos), na ordem, depois da 017.83:
--      017.84 Reajustar contratos, 017.85 Renovar contratos, 017.86 Enviar contrato para assinatura eletrônica.
--      As mesmas linhas entram no PERMISSOES.xml do desktop (senão o desktop as apaga ao regerar o catálogo).
--   5. (depois da versão 4.3.1.5) integracao_assinaturaeletronicad4sign.STATUS_ASSINATURA_CONCLUIDA: status do
--      contrato quando a assinatura D4Sign termina (com ALTERA_STATUS = S; 0 = não troca). O desktop só troca o status
--      ao solicitar (STATUS_SOLICITACAO_ASSINATURA); a coluna nova é lida pela API do SAX Web.
--
-- Reexecutável: a segunda execução não muda nada. Faça backup de cad_orca, motivo_can_contrato e permissoes_funcoes
-- antes de aplicar. Impacto no desktop: só os índices, CLIENTE_FINANC aceitando nulo (o desktop continua gravando 0)
-- e as três funções novas na árvore de permissões.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Índices da listagem ---------------------------------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'FIM_VIGENCIA' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_FIM_VIGENCIA` (`FIM_VIGENCIA`)', 'SELECT ''cad_orca: índice do fim da vigência já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'INICIO_VIGENCIA' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_INICIO_VIGENCIA` (`INICIO_VIGENCIA`)', 'SELECT ''cad_orca: índice do início da vigência já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'CLIENTE_FINANC' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CLIENTE_FINANC` (`CLIENTE_FINANC`)', 'SELECT ''cad_orca: índice do cliente financeiro já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Órfãos viram NULL -----------------------------------------------------------------------------------------

SET @nulo := (SELECT IS_NULLABLE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'CLIENTE_FINANC');
SET @sql := IF(@nulo = 'NO', 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` MODIFY `CLIENTE_FINANC` int(10) NULL DEFAULT ''0''', 'SELECT ''cad_orca: CLIENTE_FINANC já aceita nulo'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`cad_orca` o
   SET o.`CLIENTE_FINANC` = NULL
 WHERE o.`CLIENTE_FINANC` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` c WHERE c.`CODIGO` = o.`CLIENTE_FINANC`);

UPDATE `${DB_PREFIX}_principal`.`motivo_can_contrato` m
   SET m.`LIG_ID_CONTRATO` = NULL
 WHERE m.`LIG_ID_CONTRATO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_orca` o WHERE o.`CODIGO` = m.`LIG_ID_CONTRATO`);

UPDATE `${DB_PREFIX}_principal`.`motivo_can_contrato` m
   SET m.`LIG_ID_MOTIVO_CANCELAMENTO_CONTRATO` = NULL
 WHERE m.`LIG_ID_MOTIVO_CANCELAMENTO_CONTRATO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`motivo_cancelamento_contrato` x
                    WHERE x.`ID_MOTIVO_CANCELAMENTO_CONTRATO` = m.`LIG_ID_MOTIVO_CANCELAMENTO_CONTRATO`);

-- 3. Tabelas do SAX Web ----------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contrato_reajuste` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CONTRATO_ID` int(10) NOT NULL COMMENT 'cad_orca.CODIGO (TIPO 4)',
  `DATA` date NOT NULL,
  `HORA` time NOT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO de quem reajustou',
  `PERCENTUAL` decimal(9,4) NOT NULL DEFAULT '0.0000',
  `INDICE` varchar(60) DEFAULT NULL COMMENT 'Indice informado (IGP-M, IPCA...) - so referencia',
  `VALOR_ANTES` decimal(12,2) NOT NULL DEFAULT '0.00',
  `VALOR_DEPOIS` decimal(12,2) NOT NULL DEFAULT '0.00',
  `PARCELAS` int(10) NOT NULL DEFAULT '0' COMMENT 'Parcelas reajustadas',
  `TITULOS` int(10) NOT NULL DEFAULT '0' COMMENT 'Titulos em aberto reajustados',
  `OBSERVACAO` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_CONTRATO_REAJUSTE_CONTRATO` (`CONTRATO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: historico dos reajustes de contratos de venda';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`contrato_assinatura` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CONTRATO_ID` int(10) NOT NULL COMMENT 'cad_orca.CODIGO (TIPO 4)',
  `PLATAFORMA` enum('XKEY','D4SIGN') NOT NULL,
  `DOCUMENTO_ID` varchar(200) NOT NULL DEFAULT '' COMMENT 'document_key (XKEY) ou uuid (D4Sign)',
  `CHAVE_ASSINATURA` varchar(200) NOT NULL DEFAULT '' COMMENT 'signing_key (XKEY) ou key_signer (D4Sign)',
  `SITUACAO` enum('ENVIADO','ASSINADO','RECUSADO','CANCELADO','ERRO') NOT NULL DEFAULT 'ENVIADO',
  `SIGNATARIOS` text COMMENT 'JSON [{nome, email, celular}]',
  `RETORNO_CHAVE` char(32) NOT NULL COMMENT 'Chave secreta do retorno (webhook) deste envio',
  `ENVIADO_EM` datetime NOT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL,
  `MENSAGEM` varchar(500) DEFAULT NULL,
  `URL` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CONTRATO_ASSINATURA_RETORNO` (`RETORNO_CHAVE`),
  KEY `IDX_CONTRATO_ASSINATURA_CONTRATO` (`CONTRATO_ID`),
  KEY `IDX_CONTRATO_ASSINATURA_DOCUMENTO` (`DOCUMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: envios de contratos de venda para assinatura eletronica';

-- 4. Permissões novas no item 017 (depois da 017.83; NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web) ------------

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '017', 'Vendas - Orcamentos', 'Reajustar contratos', '84', '017.84', NULL),
  (0, '017', 'Vendas - Orcamentos', 'Renovar contratos', '85', '017.85', NULL),
  (0, '017', 'Vendas - Orcamentos', 'Enviar contrato para assinatura eletrônica', '86', '017.86', NULL);

-- 5. Status do contrato ao concluir a assinatura D4Sign (depois da versão 4.3.1.5) --------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'integracao_assinaturaeletronicad4sign' AND COLUMN_NAME = 'STATUS_ASSINATURA_CONCLUIDA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`integracao_assinaturaeletronicad4sign` ADD COLUMN `STATUS_ASSINATURA_CONCLUIDA` int(10) DEFAULT ''0'' COMMENT ''SAX Web: status do contrato ao concluir a assinatura (com ALTERA_STATUS = S, 0 = nao troca)'' AFTER `STATUS_SOLICITACAO_ASSINATURA`', 'SELECT ''integracao_assinaturaeletronicad4sign: STATUS_ASSINATURA_CONCLUIDA já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

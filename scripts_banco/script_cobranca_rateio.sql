-- ==============================================================================
-- Financeiro > Cobrança registrada pelo SAX Web: rateio de crédito no banco (Sicoob, API v3 e CNAB 240 segmento Y-50)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente
-- Depende de script_cobranca_bancaria.sql (etapa 1) e script_cobranca_cnab.sql (etapa 2).
--
-- O banco divide o valor pago do boleto entre a conta da empresa e as contas de até 5 fornecedores, por percentual
-- (o Sicoob calcula sobre o valor cobrado: juros e multa entram na divisão). Chamado 52427.
--
--   _financeiro
--   1. cobranca_convenio        + RATEIO: S = os boletos do tipo vão ao banco com o rateio de crédito
--   2. tipo_recebimento_rateio  destinatários do rateio de cada tipo de recebimento (fornecedor + percentual); a conta
--                               da empresa fica com o restante (100% menos a soma), sem sobras
--   3. cobranca_titulo_rateio   o rateio enviado com cada boleto (dados bancários e percentuais do momento do envio):
--                               mudar o rateio do tipo não muda os boletos já enviados. CONTA_PAGAR_ID = título a pagar
--                               (já baixado) lançado para o destinatário quando o banco liquida o boleto
--
-- Sem chave estrangeira (como as demais tabelas da cobrança): o tipo de recebimento e o fornecedor não são excluídos
-- enquanto houver rateio (a API confere). O split antigo do desktop (tip_rece.SPLIT + tipo_recebimento_forneced_split)
-- não é alterado.
-- Permissões: nenhuma nova (configurar: 113.05; o resto segue a cobrança registrada).
-- Impacto no SAX desktop: nenhum (só tabelas e coluna do SAX Web). Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_convenio' AND COLUMN_NAME = 'RATEIO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_convenio` ADD COLUMN `RATEIO` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = boletos com rateio de crédito no banco (destinatários em tipo_recebimento_rateio)''', 'SELECT ''cobranca_convenio.RATEIO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

CREATE TABLE IF NOT EXISTS `tipo_recebimento_rateio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `TIPO_RECEBIMENTO_ID` INT(10) NOT NULL COMMENT 'tip_rece.CODIGO',
  `FORNECEDOR_ID` INT(10) NOT NULL COMMENT 'cad_forn.CODIGO (banco _publico): conta que recebe a parte do rateio',
  `PERCENTUAL` DECIMAL(6,3) NOT NULL DEFAULT 0 COMMENT 'Percentual do valor pago (3 casas, como o banco)',
  `ORDEM` TINYINT(2) NOT NULL DEFAULT 1,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_TIPO_RECEBIMENTO_RATEIO` (`TIPO_RECEBIMENTO_ID`, `FORNECEDOR_ID`),
  KEY `IX_TIPO_RECEBIMENTO_RATEIO_FORN` (`FORNECEDOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Rateio de crédito no banco: destinatários por tipo de recebimento (SAX Web)';

CREATE TABLE IF NOT EXISTS `cobranca_titulo_rateio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `COBRANCA_TITULO_ID` INT(11) NOT NULL COMMENT 'cobranca_titulo.ID',
  `PARCELA` TINYINT(2) NOT NULL DEFAULT 1 COMMENT 'Ordem do destinatário no boleto (CNAB: parcela do Y-50)',
  `PRINCIPAL` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = conta da empresa (do convênio), com o restante',
  `FORNECEDOR_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'cad_forn.CODIGO (0 na conta da empresa)',
  `PERCENTUAL` DECIMAL(6,3) NOT NULL DEFAULT 0,
  `BANCO` CHAR(3) NOT NULL DEFAULT '',
  `AGENCIA` VARCHAR(5) NOT NULL DEFAULT '',
  `AGENCIA_DV` CHAR(1) NOT NULL DEFAULT '',
  `CONTA` VARCHAR(12) NOT NULL DEFAULT '',
  `CONTA_DV` CHAR(1) NOT NULL DEFAULT '',
  `TITULAR` VARCHAR(50) NOT NULL DEFAULT '',
  `DOCUMENTO` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'CPF/CNPJ do titular',
  `CONTA_PAGAR_ID` INT(10) NOT NULL DEFAULT 0 COMMENT 'ct_pagar.CODIGO lançado na liquidação (0 = ainda não)',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_COBRANCA_TITULO_RATEIO_TITULO` (`COBRANCA_TITULO_ID`),
  KEY `IX_COBRANCA_TITULO_RATEIO_PAGAR` (`CONTA_PAGAR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Rateio de crédito enviado com cada boleto (SAX Web)';

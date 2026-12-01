-- ==============================================================================
-- Financeiro > Cobrança registrada pelo SAX Web, etapa 2: remessa e retorno CNAB 240 (Sicoob e Caixa SIGCB)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de script_cobranca_bancaria.sql (etapa 1).
--
--   _financeiro
--   1. cobranca_remessa        arquivo de remessa gerado pelo SAX Web: convênio, número sequencial (o mesmo
--                              tip_rece.SEQ_REMESSA do desktop), nome, situação (GERADA, BAIXADA = arquivo baixado pelo
--                              usuário, DESCARTADA), totais, conteúdo e hash
--   2. cobranca_remessa_item   cada comando da remessa: boleto, título, movimento (ENTRADA, BAIXA, VENCIMENTO, VALOR),
--                              comando da fila, valor e vencimento enviados
--   3. cobranca_retorno        arquivo de retorno importado: hash único por convênio (o mesmo retorno nunca é
--                              processado duas vezes), número, data, totais, conteúdo e resumo
--   4. cobranca_evento         + RETORNO_ID, OCORRENCIA (código do banco) e MOTIVOS
--   5. cobranca_convenio       + LAYOUT_ARQUIVO e LAYOUT_LOTE (versões do layout no header) e ARQUIVO_TESTE (S = remessa
--                              de teste, homologação da Caixa)
--   6. cobranca_titulo e cobranca_fila + REMESSA_ID (situações novas ENVIADO e EM_REMESSA, sem mudança de estrutura)
--
-- Permissões: nenhuma nova (gerar remessa = 113.03; importar retorno = 145.01, que já existe no desktop).
-- Impacto no SAX desktop: nenhum (só tabelas e colunas do SAX Web). Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

CREATE TABLE IF NOT EXISTS `cobranca_remessa` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` INT(11) NOT NULL,
  `NSA` INT(11) NOT NULL COMMENT 'Número sequencial do arquivo (tip_rece.SEQ_REMESSA, o mesmo do desktop)',
  `NOME_ARQUIVO` VARCHAR(60) NOT NULL DEFAULT '',
  `SITUACAO` VARCHAR(12) NOT NULL DEFAULT 'GERADA' COMMENT 'GERADA, BAIXADA (arquivo baixado para enviar ao banco), DESCARTADA',
  `QTD_TITULOS` INT(11) NOT NULL DEFAULT 0,
  `QTD_REGISTROS` INT(11) NOT NULL DEFAULT 0,
  `VALOR_TOTAL` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `CONTEUDO` MEDIUMTEXT,
  `HASH` CHAR(64) NOT NULL DEFAULT '',
  `GERADA_EM` DATETIME DEFAULT NULL,
  `GERADA_POR` INT(10) NOT NULL DEFAULT 0,
  `BAIXADA_EM` DATETIME DEFAULT NULL,
  `BAIXADA_POR` INT(10) NOT NULL DEFAULT 0,
  `DESCARTADA_EM` DATETIME DEFAULT NULL,
  `DESCARTADA_POR` INT(10) NOT NULL DEFAULT 0,
  `OBSERVACAO` VARCHAR(500) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  KEY `IX_COBRANCA_REMESSA_CONVENIO` (`CONVENIO_ID`, `NSA`),
  KEY `IX_COBRANCA_REMESSA_SITUACAO` (`SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: arquivo de remessa CNAB da cobrança registrada';

CREATE TABLE IF NOT EXISTS `cobranca_remessa_item` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `REMESSA_ID` INT(11) NOT NULL,
  `FILA_ID` INT(11) NOT NULL DEFAULT 0,
  `COBRANCA_TITULO_ID` INT(11) NOT NULL DEFAULT 0,
  `CONTA_RECEBER_ID` INT(10) NOT NULL DEFAULT 0,
  `MOVIMENTO` VARCHAR(12) NOT NULL COMMENT 'ENTRADA, BAIXA, VENCIMENTO, VALOR',
  `NOSSO_NUMERO_TEXTO` VARCHAR(25) NOT NULL DEFAULT '',
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `VENCIMENTO` DATE DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_COBRANCA_REMESSA_ITEM_REMESSA` (`REMESSA_ID`),
  KEY `IX_COBRANCA_REMESSA_ITEM_RECEBER` (`CONTA_RECEBER_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: comandos de cada remessa CNAB da cobrança registrada';

CREATE TABLE IF NOT EXISTS `cobranca_retorno` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` INT(11) NOT NULL,
  `NOME_ARQUIVO` VARCHAR(120) NOT NULL DEFAULT '',
  `HASH` CHAR(64) NOT NULL,
  `NSA` INT(11) NOT NULL DEFAULT 0,
  `DATA_GERACAO` DATE DEFAULT NULL,
  `QTD_OCORRENCIAS` INT(11) NOT NULL DEFAULT 0,
  `QTD_BAIXADOS` INT(11) NOT NULL DEFAULT 0,
  `QTD_REJEITADOS` INT(11) NOT NULL DEFAULT 0,
  `QTD_IGNORADOS` INT(11) NOT NULL DEFAULT 0,
  `VALOR_PAGO` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `RESUMO` TEXT COMMENT 'JSON com a contagem por ocorrência',
  `CONTEUDO` MEDIUMTEXT,
  `IMPORTADO_EM` DATETIME DEFAULT NULL,
  `IMPORTADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COBRANCA_RETORNO_HASH` (`CONVENIO_ID`, `HASH`),
  KEY `IX_COBRANCA_RETORNO_DATA` (`IMPORTADO_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: arquivo de retorno CNAB da cobrança registrada';

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_evento' AND COLUMN_NAME = 'RETORNO_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_evento` ADD COLUMN `RETORNO_ID` INT(11) NOT NULL DEFAULT 0 COMMENT ''cobranca_retorno.ID (ocorrência vinda de arquivo de retorno)'', ADD COLUMN `OCORRENCIA` VARCHAR(3) NOT NULL DEFAULT '''' COMMENT ''Código da ocorrência no banco'', ADD COLUMN `MOTIVOS` VARCHAR(40) NOT NULL DEFAULT '''' COMMENT ''Motivos da ocorrência, separados por vírgula'', ADD KEY `IX_COBRANCA_EVENTO_RETORNO` (`RETORNO_ID`)', 'SELECT ''cobranca_evento.RETORNO_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_convenio' AND COLUMN_NAME = 'LAYOUT_ARQUIVO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_convenio` ADD COLUMN `LAYOUT_ARQUIVO` VARCHAR(3) NOT NULL DEFAULT '''' COMMENT ''Versão do layout no header de arquivo (vazio = a do perfil do banco)'', ADD COLUMN `LAYOUT_LOTE` VARCHAR(3) NOT NULL DEFAULT '''' COMMENT ''Versão do layout no header de lote (vazio = a do perfil do banco)'', ADD COLUMN `ARQUIVO_TESTE` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = remessa de teste (homologação no banco)''', 'SELECT ''cobranca_convenio.LAYOUT_ARQUIVO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_titulo' AND COLUMN_NAME = 'REMESSA_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_titulo` ADD COLUMN `REMESSA_ID` INT(11) NOT NULL DEFAULT 0 COMMENT ''Remessa CNAB em que a entrada foi enviada''', 'SELECT ''cobranca_titulo.REMESSA_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cobranca_fila' AND COLUMN_NAME = 'REMESSA_ID');
SET @sql := IF(@existe = 0, 'ALTER TABLE `cobranca_fila` ADD COLUMN `REMESSA_ID` INT(11) NOT NULL DEFAULT 0 COMMENT ''Remessa CNAB que levou o comando (canal CNAB)'', ADD KEY `IX_COBRANCA_FILA_REMESSA` (`REMESSA_ID`)', 'SELECT ''cobranca_fila.REMESSA_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ==============================================================================
-- Notas de débito e de crédito da Reforma Tributária (chamado 52439, Nortefer; etapa 5)
-- Tabelas: principal.transacoes, principal.nfe_evento_reforma (nova)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Mesma estrutura do script do SAX desktop (VENDAS/script_atualizacao_bd/script_notas_debito_credito_reforma.sql):
--   1. principal.transacoes.TIPO_NOTA_DEBITO    os 9 tipos da NF-e de débito (finNFe 6, tpNFDebito 01 a 09); a base pode ter
--                                               a coluna só com PAGAMENTO_ANTECIPADO (script_nota_debito_antecipado.sql)
--   2. principal.transacoes.TIPO_NOTA_CREDITO   os 6 tipos da NF-e de crédito (finNFe 5, tpNFCredito 01 a 06)
--   3. principal.nfe_evento_reforma             eventos da NF-e do IBS/CBS enviados pelo desktop (o SAX Web não usa)
--
-- Os valores já gravados são mantidos. Pode rodar antes ou depois do script_nota_debito_antecipado.sql e do script do
-- desktop, em qualquer ordem. Reexecutável.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 1. Nota de débito ------------------------------------------------------------------------------------------------
SET @tipo = (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'transacoes' AND COLUMN_NAME = 'TIPO_NOTA_DEBITO');
SET @sql = IF(@tipo LIKE '%RETORNO_RECUSA_PARCIAL%', 'DO 0', CONCAT(
  'ALTER TABLE `${DB_PREFIX}_principal`.`transacoes` ', IF(@tipo IS NULL, 'ADD', 'MODIFY'),
  ' COLUMN `TIPO_NOTA_DEBITO` enum(''TRANSFERENCIA_CREDITO_COOPERATIVA'',''ANULACAO_CREDITO_SAIDAS_IMUNES'',''DEBITOS_NAO_PROCESSADOS'',''MULTA_JUROS'',''TRANSFERENCIA_CREDITO_SUCESSAO'',''PAGAMENTO_ANTECIPADO'',''PERDA_ESTOQUE'',''DESENQUADRAMENTO_SIMPLES'',''RETORNO_RECUSA_PARCIAL'') NULL DEFAULT NULL COMMENT ''NF-e de Debito (finNFe 6): tpNFDebito 01 a 09 na ordem do enum; NULL = nota comum'''));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Nota de crédito -----------------------------------------------------------------------------------------------
SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'transacoes' AND COLUMN_NAME = 'TIPO_NOTA_CREDITO'), 'DO 0',
  'ALTER TABLE `${DB_PREFIX}_principal`.`transacoes` ADD COLUMN `TIPO_NOTA_CREDITO` enum(''MULTA_JUROS'',''CREDITO_PRESUMIDO_IBS_ZFM'',''RETORNO'',''REDUCAO_VALORES'',''TRANSFERENCIA_CREDITO_SUCESSAO'',''RETORNO_RECUSA_PARCIAL'') NULL DEFAULT NULL COMMENT ''NF-e de Credito (finNFe 5): tpNFCredito 01 a 06 na ordem do enum; NULL = nota comum'' AFTER `TIPO_NOTA_DEBITO`');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Eventos da NF-e da reforma (gravados só pelo desktop) -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`nfe_evento_reforma` (
  `ID` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `NOTA_ID` int(10) NOT NULL COMMENT 'cad_nf.CODIGO',
  `FILIAL` int(10) NOT NULL COMMENT 'Empresa que enviou o evento (empresas.FILIAL)',
  `CHAVE_NFE` char(44) NOT NULL,
  `TIPO_EVENTO` char(6) NOT NULL COMMENT 'tpEvento: 112110, 112130, 112140, 211120, 211124, 211128 ou 211130',
  `SEQUENCIA` int(10) NOT NULL COMMENT 'nSeqEvento',
  `PROTOCOLO` varchar(20) NOT NULL DEFAULT '',
  `DATA_HORA` datetime NOT NULL COMMENT 'dhRegEvento do retorno',
  `STATUS` smallint(5) NOT NULL COMMENT 'cStat do retorno (135 ou 136)',
  `MOTIVO` varchar(255) NOT NULL DEFAULT '',
  `XML` mediumtext COMMENT 'XML do retorno do evento',
  `USUARIO_ID` int(10) NULL DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `CRIADO_EM` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_NFE_EVENTO_REFORMA` (`CHAVE_NFE`,`TIPO_EVENTO`,`SEQUENCIA`),
  KEY `IDX_NFE_EVENTO_REFORMA_NOTA` (`NOTA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Eventos da NF-e da reforma tributaria (IBS/CBS) enviados pelo SAX desktop';

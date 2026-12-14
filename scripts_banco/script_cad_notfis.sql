-- ==============================================================================
-- Histórico do arquivo NOTFIS (SAX Web, 14/12/2026; sem chamado: refatoração)
-- Tabela: ${DB_PREFIX}_principal.cad_notfis (Compra e Estoque > Compras > Gerar arquivo NOTFIS, permissão 694)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: CREATE TABLE IF NOT EXISTS e as colunas da web conferidas em information_schema.
--
-- O desktop (uFrmConsultaGeracaoNotfis / uFrmGeracaoArquivoNotfis, chamado 39428 de 2022) grava e lista os arquivos
-- gerados em cad_notfis, mas a tabela nunca foi criada nos bancos: a consulta do desktop dá erro ao abrir. Este script
-- cria a tabela com as colunas que o desktop usa e três colunas da web: QTDE_NOTAS e VALOR_TOTAL (resumo do arquivo) e
-- ARQUIVO (o arquivo gerado, para baixar de novo igual).
-- Impacto no desktop: passa a abrir a consulta "Arquivo NOTFIS". As colunas da web aceitam nulo e o desktop não as cita
-- (os INSERT/UPDATE dele listam as colunas).
-- Sem a tabela, o SAX Web gera o arquivo e guarda o sequencial, mas não mostra histórico.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`cad_notfis` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Sequencial do arquivo (parametros.NOTFIS_SEQUENCIAL)',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa das notas',
  `TRANSPORTADORA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Transportadora (cad_forn.CODIGO)',
  `EXPEDICAO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Expedicao (expedicoes.CODIGO); 0 = por periodo',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem gerou (cad_vend.CODIGO)',
  `DATA_INICIAL` date DEFAULT NULL,
  `DATA_FINAL` date DEFAULT NULL,
  `DATA_CADASTRO` date DEFAULT NULL,
  `LOCAL_ARQUIVO` varchar(255) DEFAULT NULL COMMENT 'Pasta onde o desktop gravou; SAX Web (download) na web',
  `NOME_ARQUIVO` varchar(100) DEFAULT NULL,
  `VERSAO` varchar(10) DEFAULT NULL COMMENT 've31 = PROCEDA 3.1; ve50 = PROCEDA 5.0',
  `QTDE_NOTAS` int(10) DEFAULT NULL COMMENT 'Notas no arquivo (SAX Web)',
  `VALOR_TOTAL` decimal(15,2) DEFAULT NULL COMMENT 'Soma do total das notas (SAX Web)',
  `ARQUIVO` mediumblob COMMENT 'Arquivo gerado, latin1 com CRLF (SAX Web)',
  PRIMARY KEY (`ID`),
  KEY `IDX_CAD_NOTFIS_FILIAL` (`FILIAL`, `ID`),
  KEY `IDX_CAD_NOTFIS_TRANSPORTADORA` (`TRANSPORTADORA_ID`),
  KEY `IDX_CAD_NOTFIS_EXPEDICAO` (`EXPEDICAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Arquivos NOTFIS gerados para as transportadoras';

-- Bancos onde a tabela já tenha sido criada à mão, sem as colunas da web
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_notfis' AND COLUMN_NAME = 'QTDE_NOTAS') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_notfis` ADD COLUMN `QTDE_NOTAS` int(10) DEFAULT NULL COMMENT ''Notas no arquivo (SAX Web)''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_notfis' AND COLUMN_NAME = 'VALOR_TOTAL') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_notfis` ADD COLUMN `VALOR_TOTAL` decimal(15,2) DEFAULT NULL COMMENT ''Soma do total das notas (SAX Web)''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_notfis' AND COLUMN_NAME = 'ARQUIVO') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_notfis` ADD COLUMN `ARQUIVO` mediumblob COMMENT ''Arquivo gerado, latin1 com CRLF (SAX Web)''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

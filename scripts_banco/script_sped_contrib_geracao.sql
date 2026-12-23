-- ==============================================================================
-- SPED PIS/COFINS (EFD-Contribuições): histórico das gerações do arquivo pela API (etapa 5, entrega 3; 23/12/2026)
-- Sem chamado: Refatoração: migração do Gerar SPED PIS/COFINS para o SAX Web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   sped_contrib_geracao (principal, nova)   uma linha por arquivo gerado (docs/sped_contribuicoes/04_tela.md): pessoa
--                                            jurídica (raiz do CNPJ), mês, original ou retificadora, recibo do arquivo
--                                            anterior, opções da tela (JSON), quem gerou e quando, situação, arquivo
--                                            gravado e totais. A tabela sped_contribuicoes do desktop não é alterada.
--
-- Rodar depois do script_sped_contrib_apuracao.sql e antes de publicar a API.
-- Impacto no SAX desktop: nenhum (tabela nova, só a API grava e lê). Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_contrib_geracao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `RAIZ_CNPJ` CHAR(8) NOT NULL COMMENT 'Primeiros 8 caracteres do CNPJ',
  `FILIAL` INT(11) NOT NULL COMMENT 'Matriz do arquivo (empresas.FILIAL)',
  `ANO` SMALLINT(6) NOT NULL,
  `MES` TINYINT(4) NOT NULL,
  `DT_INI` DATE NOT NULL COMMENT 'Data inicial do periodo (DT_INI do 0000)',
  `DT_FIN` DATE NOT NULL COMMENT 'Data final do periodo (DT_FIN do 0000)',
  `FINALIDADE` ENUM('ORIGINAL','RETIFICADORA') NOT NULL DEFAULT 'ORIGINAL' COMMENT 'TIPO_ESCRIT do 0000',
  `RECIBO_ANTERIOR` VARCHAR(60) DEFAULT NULL COMMENT 'Recibo do arquivo que a retificadora substitui',
  `REGIME` ENUM('NAO_CUMULATIVO','CUMULATIVO','AMBOS') DEFAULT NULL COMMENT 'COD_INC_TRIB do 0110',
  `COD_VER` CHAR(3) NOT NULL COMMENT 'Versao do leiaute (sped_contrib_leiaute_versao)',
  `OPCOES` MEDIUMTEXT COMMENT 'Opcoes escolhidas na tela (JSON)',
  `ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Usuario que gerou (cad_vend.CODIGO)',
  `DATA_INICIO` DATETIME NOT NULL COMMENT 'Inicio da geracao',
  `DATA_FIM` DATETIME DEFAULT NULL COMMENT 'Fim da geracao (concluida ou com erro)',
  `SITUACAO` ENUM('PROCESSANDO','CONCLUIDA','ERRO','TRANSMITIDA') NOT NULL DEFAULT 'PROCESSANDO',
  `DATA_TRANSMISSAO` DATE DEFAULT NULL COMMENT 'Quando o usuario informou a transmissao',
  `RECIBO` VARCHAR(60) DEFAULT NULL COMMENT 'Numero do recibo da transmissao',
  `ARQUIVO` VARCHAR(255) DEFAULT NULL COMMENT 'Caminho do arquivo gravado (fora da pasta publica)',
  `NOME_ARQUIVO` VARCHAR(120) DEFAULT NULL COMMENT 'Nome do arquivo para o download',
  `TAMANHO_ARQUIVO` INT(11) DEFAULT NULL COMMENT 'Tamanho em bytes',
  `SHA256` CHAR(64) DEFAULT NULL COMMENT 'SHA-256 do arquivo (hexadecimal)',
  `QTD_LINHAS` INT(11) DEFAULT NULL COMMENT 'Linhas do arquivo (QTD_LIN do 9999)',
  `VALOR_PIS` DECIMAL(15,2) DEFAULT NULL COMMENT 'PIS a pagar no mes (M200)',
  `VALOR_COFINS` DECIMAL(15,2) DEFAULT NULL COMMENT 'COFINS a pagar no mes (M600)',
  `TOTAIS` MEDIUMTEXT COMMENT 'Linhas por registro, apuracao e avisos (JSON)',
  `MENSAGEM_ERRO` MEDIUMTEXT COMMENT 'Erro da geracao ou bloqueios da validacao (JSON)',
  PRIMARY KEY (`ID`),
  KEY `IDX_SPED_CONTRIB_GERACAO_MES` (`RAIZ_CNPJ`, `ANO`, `MES`, `SITUACAO`),
  KEY `IDX_SPED_CONTRIB_GERACAO_FILIAL` (`FILIAL`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED PIS/COFINS: arquivos gerados pela API (historico)';

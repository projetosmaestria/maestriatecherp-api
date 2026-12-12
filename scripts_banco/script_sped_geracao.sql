-- ==============================================================================
-- SPED Fiscal (EFD ICMS/IPI): histórico das gerações do arquivo pela API (etapa 2, parte 2a; 12/12/2026)
-- Sem chamado: Refatoração: migração do Gerar SPED Fiscal para o SAX Web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   sped_geracao (principal, nova)   uma linha por arquivo gerado (decisão 4 da etapa 2, docs/sped_fiscal/motor.md):
--                                    empresa (FILIAL), período, finalidade (0 original, 1 substituto), perfil, versão
--                                    do leiaute, opções da tela (JSON), quem gerou e quando, situação (P processando,
--                                    C concluída, E erro, T transmitida), arquivo gravado (caminho, nome, tamanho e
--                                    SHA-256), totais por registro (JSON) e a geração original de referência no
--                                    arquivo substituto. A tabela cad_sped do desktop não é alterada.
--
-- Impacto no SAX desktop: nenhum (tabela nova, só a API grava e lê). Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_geracao` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` INT(11) NOT NULL COMMENT 'Empresa (empresas.FILIAL)',
  `ANO` SMALLINT(4) NOT NULL,
  `MES` TINYINT(2) NOT NULL,
  `DT_INI` DATE NOT NULL COMMENT 'Data inicial do periodo (DT_INI do 0000)',
  `DT_FIN` DATE NOT NULL COMMENT 'Data final do periodo (DT_FIN do 0000)',
  `FINALIDADE` CHAR(1) NOT NULL DEFAULT '0' COMMENT 'COD_FIN do 0000: 0 original, 1 substituto',
  `PERFIL` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'IND_PERFIL do 0000: A, B ou C',
  `COD_VER` CHAR(3) NOT NULL COMMENT 'Versao do leiaute (sped_leiaute_versao)',
  `OPCOES` TEXT COMMENT 'Opcoes escolhidas na tela (JSON)',
  `LIG_ID_USUARIO` INT(11) DEFAULT NULL COMMENT 'Usuario que gerou (cad_vend.CODIGO)',
  `DATA_INICIO` DATETIME NOT NULL COMMENT 'Inicio da geracao',
  `DATA_FIM` DATETIME DEFAULT NULL COMMENT 'Fim da geracao (concluida ou com erro)',
  `DATA_TRANSMISSAO` DATETIME DEFAULT NULL COMMENT 'Quando o usuario informou a transmissao',
  `RECIBO` VARCHAR(60) DEFAULT NULL COMMENT 'Numero do recibo da transmissao',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P processando, C concluida, E erro, T transmitida',
  `ARQUIVO` VARCHAR(255) DEFAULT NULL COMMENT 'Caminho do arquivo gravado (fora da pasta publica)',
  `NOME_ARQUIVO` VARCHAR(120) DEFAULT NULL COMMENT 'Nome do arquivo para o download',
  `TAMANHO_ARQUIVO` BIGINT(20) DEFAULT NULL COMMENT 'Tamanho em bytes',
  `SHA256` CHAR(64) DEFAULT NULL COMMENT 'SHA-256 do arquivo (hexadecimal)',
  `QTD_LINHAS` INT(11) DEFAULT NULL COMMENT 'Linhas do arquivo (QTD_LIN do 9999)',
  `TOTAIS` TEXT COMMENT 'Quantidade de linhas por registro (JSON)',
  `MENSAGEM_ERRO` TEXT COMMENT 'Erro da geracao ou resumo das validacoes',
  `ID_GERACAO_ORIGINAL` INT(11) DEFAULT NULL COMMENT 'Geracao que o arquivo substituto substitui (sped_geracao.ID)',
  PRIMARY KEY (`ID`),
  KEY `IDX_SPED_GERACAO_PERIODO` (`FILIAL`, `ANO`, `MES`, `SITUACAO`),
  KEY `IDX_SPED_GERACAO_ORIGINAL` (`ID_GERACAO_ORIGINAL`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal: arquivos gerados pela API (historico)';

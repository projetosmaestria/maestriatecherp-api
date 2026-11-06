-- ==============================================================================
-- Notificações do SAX Web (sino da barra superior) na tabela de avisos do desktop
-- Banco Alvo: MySQL 5.6+ (${DB_PREFIX}_xlog) — substitua ${DB_PREFIX} pelo prefixo do cliente
--
-- A tabela avisoslog já existe no desktop (lida pelo programa de bandeja SAXTryIcon, que faz
-- SELECT * e mostra HISTORICO). O SAX Web acrescenta tipo, título, link, arquivo, registro de
-- origem e situação, para avisos de vários tipos de registro e relatórios gerados em segundo plano.
-- Colunas novas têm valor padrão: os INSERTs do desktop (que citam as colunas) continuam valendo.
-- Marcar como lida usa os mesmos campos da bandeja (VISUALIZADO_USUARIO, DATA_/HORA_VISUALIZADO).
-- Reexecutável: cria a tabela se faltar e só acrescenta o que ainda não existe.
-- A API faz o mesmo ajuste sozinha na primeira abertura de cada empresa (utils/notificacao.js): mantenha os dois iguais.
-- Rode com o cliente em UTF-8 (mysql --default-character-set=utf8) para os comentários manterem os acentos.
-- ==============================================================================

USE `${DB_PREFIX}_xlog`;

CREATE TABLE IF NOT EXISTS `avisoslog` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_AVISO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_AVISO` time NOT NULL DEFAULT '00:00:00',
  `HISTORICO` text,
  `USUARIO_ALERTADO` enum('S','N') DEFAULT 'N',
  `VISUALIZADO_USUARIO` enum('S','N') DEFAULT 'N',
  `DATA_VISUALIZADO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_VISUALIZADO` time NOT NULL DEFAULT '00:00:00',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `DATA_AVISO` (`DATA_AVISO`) USING BTREE,
  KEY `VISUALIZADO_USUARIO` (`VISUALIZADO_USUARIO`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Log do Sistema';

DROP PROCEDURE IF EXISTS `tmp_avisoslog_notificacoes`;

DELIMITER $$
CREATE PROCEDURE `tmp_avisoslog_notificacoes`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'avisoslog' AND COLUMN_NAME = 'TIPO') THEN
        ALTER TABLE `avisoslog`
          ADD COLUMN `TIPO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Vazio = aviso do desktop; RELATORIO, ... = SAX Web',
          ADD COLUMN `TITULO` VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Título no sino (o texto fica em HISTORICO)',
          ADD COLUMN `LINK` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Tela do SAX Web aberta ao clicar (caminho relativo)',
          ADD COLUMN `ARQUIVO` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Arquivo gerado para baixar (nome no servidor do SAX Web)',
          ADD COLUMN `NOME_ARQUIVO` VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Nome do arquivo ao baixar',
          ADD COLUMN `REGISTRO_TABELA` VARCHAR(64) NOT NULL DEFAULT '' COMMENT 'Tabela do registro de origem',
          ADD COLUMN `REGISTRO_ID` VARCHAR(50) NOT NULL DEFAULT '' COMMENT 'Código do registro de origem',
          ADD COLUMN `SITUACAO` CHAR(1) NOT NULL DEFAULT 'C' COMMENT 'P = em processamento, C = concluída, E = erro',
          ADD COLUMN `PARAMETROS` MEDIUMTEXT NULL COMMENT 'JSON com os parâmetros da tarefa em segundo plano',
          ADD COLUMN `EXPIRA_EM` DATETIME NULL DEFAULT NULL COMMENT 'Quando o arquivo é apagado';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'avisoslog' AND INDEX_NAME = 'IDX_AVISOSLOG_USUARIO') THEN
        ALTER TABLE `avisoslog` ADD KEY `IDX_AVISOSLOG_USUARIO` (`USUARIO_ID`, `VISUALIZADO_USUARIO`, `DATA_AVISO`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_avisoslog_notificacoes`();

DROP PROCEDURE IF EXISTS `tmp_avisoslog_notificacoes`;

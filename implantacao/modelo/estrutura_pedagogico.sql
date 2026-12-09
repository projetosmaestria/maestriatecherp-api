
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
DROP TABLE IF EXISTS `aula`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `aula` (
  `ID_AULA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_DISCIPLINA` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `DURACAO` time NOT NULL DEFAULT '00:00:00' COMMENT 'Tempo da aula',
  `PRIORIDADE` int(10) NOT NULL DEFAULT '0' COMMENT 'Indica a ordem em que as aulas serao aplicadas.',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `ID_MIGRACAO` int(10) DEFAULT NULL,
  `DIFERENCIAL_AULA` text,
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id da aula no SAXWeb',
  PRIMARY KEY (`ID_AULA`),
  KEY `IX_AULA_DISCIPLINA` (`LIG_ID_DISCIPLINA`),
  CONSTRAINT `FK_AULA_DISCIPLINA` FOREIGN KEY (`LIG_ID_DISCIPLINA`) REFERENCES `disciplina` (`ID_DISCIPLINA`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `aula_conteudo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `aula_conteudo` (
  `ID_CONTEUDO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_AULA` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `PRIORIDADE` int(10) NOT NULL DEFAULT '0' COMMENT 'Indica a ordem em que o conteudo programatico devera ser aplicado.',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `ID_MIGRACAO` int(10) DEFAULT NULL,
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id do conteúdo no SAXWeb',
  `DIFERENCIAL_AULA` text,
  PRIMARY KEY (`ID_CONTEUDO`),
  KEY `IX_CONTEUDO_AULA` (`LIG_ID_AULA`),
  CONSTRAINT `FK_CONTEUDO_AULA` FOREIGN KEY (`LIG_ID_AULA`) REFERENCES `aula` (`ID_AULA`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `avaliacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `avaliacao` (
  `ID_AVALIACAO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CONTRATO` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_TURMA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_DISCIPLINA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_TIPOAVALIACAO` int(10) NOT NULL DEFAULT '0' COMMENT 'Registro vem da tabela CAD_STATUS',
  `NOTA_AVALIACAO` decimal(2,1) DEFAULT '0.0',
  `PESO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_AVALIACAO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_CADASTRO` date DEFAULT NULL,
  `DATA_ALTERACAO` date DEFAULT NULL,
  `OBS` varchar(100) CHARACTER SET latin1 DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_AVALIACAO`),
  KEY `IX_AVALIACAO_TURMA` (`LIG_ID_TURMA`),
  KEY `IX_AVALIACAO_DISCIPLINA` (`LIG_ID_DISCIPLINA`),
  KEY `IX_AVALIACAO_CONTRATO` (`LIG_ID_CONTRATO`),
  KEY `IX_AVALIACAO_TIPOAVALIACAO` (`LIG_ID_TIPOAVALIACAO`),
  CONSTRAINT `FK_AVALIACAO_CONTRATO` FOREIGN KEY (`LIG_ID_CONTRATO`) REFERENCES `modelo_principal`.`cad_orca` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_AVALIACAO_DISCIPLINA` FOREIGN KEY (`LIG_ID_DISCIPLINA`) REFERENCES `disciplina` (`ID_DISCIPLINA`),
  CONSTRAINT `FK_AVALIACAO_TIPOAVALIACAO` FOREIGN KEY (`LIG_ID_TIPOAVALIACAO`) REFERENCES `modelo_publico`.`cad_status` (`CODIGO`),
  CONSTRAINT `FK_AVALIACAO_TURMA` FOREIGN KEY (`LIG_ID_TURMA`) REFERENCES `turma` (`ID_TURMA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `avaliacao_rel`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `avaliacao_rel` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_COD_AVALIACAO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo das avaliacoes definido em cad_status',
  `LIG_COD_ALUNO` int(11) NOT NULL DEFAULT '0',
  `NOTA` decimal(10,1) NOT NULL DEFAULT '0.0',
  `LIG_ID_CURSO` int(11) NOT NULL DEFAULT '0',
  `LIG_ID_TURMA` int(11) NOT NULL DEFAULT '0',
  `LIG_ID_PACOTE` int(11) NOT NULL DEFAULT '0',
  `LIG_ID_DISCIPLINA` int(11) NOT NULL DEFAULT '0',
  `LIG_ID_CONTRATO` int(11) DEFAULT NULL,
  `LIG_ID_STATUS_CONTRATO` int(11) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `avaliacoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `avaliacoes` (
  `ID_AVALIACAO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CURSO` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_TURMA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_DISCIPLINA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_TIPOAVALIACAO` int(10) NOT NULL DEFAULT '0' COMMENT 'Registro vem da tabela CAD_STATUS',
  `PESO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_CADASTRO` date DEFAULT NULL,
  `DATA_ALTERACAO` date DEFAULT NULL,
  `OBS` varchar(100) CHARACTER SET latin1 DEFAULT NULL,
  `SINCRONIZADO` int(10) NOT NULL DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_AVALIACAO`),
  KEY `FK_AVALIACOES_DISCIPLINA` (`LIG_ID_DISCIPLINA`),
  KEY `FK_AVALIACOES_TIPOAVALIACAO` (`LIG_ID_TIPOAVALIACAO`),
  KEY `FK_AVALIACOES_TURMA` (`LIG_ID_TURMA`),
  KEY `FK_AVALIACOES_CURSO` (`LIG_ID_CURSO`),
  CONSTRAINT `FK_AVALIACOES_CURSO` FOREIGN KEY (`LIG_ID_CURSO`) REFERENCES `curso` (`ID_CURSO`),
  CONSTRAINT `FK_AVALIACOES_DISCIPLINA` FOREIGN KEY (`LIG_ID_DISCIPLINA`) REFERENCES `disciplina` (`ID_DISCIPLINA`),
  CONSTRAINT `FK_AVALIACOES_TIPOAVALIACAO` FOREIGN KEY (`LIG_ID_TIPOAVALIACAO`) REFERENCES `modelo_publico`.`cad_status` (`CODIGO`),
  CONSTRAINT `FK_AVALIACOES_TURMA` FOREIGN KEY (`LIG_ID_TURMA`) REFERENCES `turma` (`ID_TURMA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 ROW_FORMAT=COMPACT;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `avaliacoes_notas`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `avaliacoes_notas` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_AVALIACAO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da avaliacao',
  `LIG_ID_ALUNO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do aluno (cad_clie.CODIGO)',
  `LIG_ID_CONTRATO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do contrato (cad_orca.CODIGO)',
  `LIG_ID_TIPOAVALIACAO` int(10) NOT NULL DEFAULT '0' COMMENT 'Registro vem da tabela CAD_STATUS',
  `NOTA` decimal(3,1) NOT NULL DEFAULT '0.0' COMMENT 'Nota de avaliacao',
  `DATA_AVALIACAO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`ID`),
  KEY `FK_AVALIACOES_ID` (`LIG_ID_AVALIACAO`),
  KEY `FK_AVALIACOES_NOTAS_CONTRATO` (`LIG_ID_CONTRATO`),
  CONSTRAINT `FK_AVALIACOES_ID` FOREIGN KEY (`LIG_ID_AVALIACAO`) REFERENCES `avaliacoes` (`ID_AVALIACAO`) ON DELETE CASCADE,
  CONSTRAINT `FK_AVALIACOES_NOTAS_CONTRATO` FOREIGN KEY (`LIG_ID_CONTRATO`) REFERENCES `modelo_principal`.`cad_orca` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Nota dos alunos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contrato_disciplina`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `contrato_disciplina` (
  `LIG_ID_CONTRATO` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_DISCIPLINA` int(10) NOT NULL DEFAULT '0',
  `SITUACAO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'True  = Disciplina finalizada  |  False = Disciplina pendende de aula, ou com conteudo pendende de aula.',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`LIG_ID_CONTRATO`,`LIG_ID_DISCIPLINA`),
  KEY `IX_CONTRATO_DISCIPLINA_02` (`LIG_ID_DISCIPLINA`),
  KEY `IX_CONTRATO_DISCIPLINA_01` (`LIG_ID_CONTRATO`),
  CONSTRAINT `FK_CONTRATO_DISCIPLINA_01` FOREIGN KEY (`LIG_ID_CONTRATO`) REFERENCES `modelo_principal`.`cad_orca` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CONTRATO_DISCIPLINA_02` FOREIGN KEY (`LIG_ID_DISCIPLINA`) REFERENCES `disciplina` (`ID_DISCIPLINA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contrato_turma`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `contrato_turma` (
  `ID_CONTROLE` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CONTRATO` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_TURMA_ORIGEM` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_TURMA_DESTINO` int(10) DEFAULT NULL COMMENT 'Informa o codigo da turma que o aluno foi transferido, caso seja transferido',
  `SITUACAO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'True' COMMENT 'True = Contrato ativo na turma de origem | False = Contrato inativo na turma',
  `OBS` text CHARACTER SET latin1 COMMENT 'Descricao do motivo da transferencia',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_TRANSFERENCIA` date DEFAULT '0000-00-00',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_CONTROLE`),
  KEY `IX_CONTRATO_TURMA` (`LIG_ID_CONTRATO`),
  KEY `IX_CONTRATO_TURMA_ORIGEM` (`LIG_ID_TURMA_ORIGEM`),
  KEY `IX_CONTRATO_TURMA_DESTINO` (`LIG_ID_TURMA_DESTINO`),
  CONSTRAINT `FK_CONTRATO_TURMA_CONTRATO` FOREIGN KEY (`LIG_ID_CONTRATO`) REFERENCES `modelo_principal`.`cad_orca` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CONTRATO_TURMA_DESTINO` FOREIGN KEY (`LIG_ID_TURMA_DESTINO`) REFERENCES `turma` (`ID_TURMA`),
  CONSTRAINT `FK_CONTRATO_TURMA_ORIGEM` FOREIGN KEY (`LIG_ID_TURMA_ORIGEM`) REFERENCES `turma` (`ID_TURMA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `curso`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `curso` (
  `ID_CURSO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CATEGORIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Referencia a tabela cad_status | registro = 0 INDEFINIDO',
  `DESCRICAO` varchar(100) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `SIGLA` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `IDADE_MINIMA` int(10) NOT NULL DEFAULT '0',
  `FORMATO` varchar(20) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `TIPO_AVALIACAO` varchar(50) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `REQ_FUNDAMENTAL` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'Valores: True/False - REQUISITO EXIGIDO = ENSINO FUNDAMENTAL',
  `REQ_ENSINOMEDIO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'Valores: True/False - REQUISITO EXIGIDO = ENSINO MEDIO',
  `REQ_INFORMATICA` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'Valores: True/False - REQUISITO EXIGIDO = INFORMATICA BASICA',
  `AULA_MATRICULA` int(10) NOT NULL DEFAULT '0' COMMENT 'IRA DEFINIR QUANTAS AULAS O ALUNO PODE PERDER PARA FAZER UMA MATRICULA',
  `OBS` text CHARACTER SET latin1,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `LIG_ID_RELATORIO` int(11) DEFAULT NULL,
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id do curso no SAXWeb',
  PRIMARY KEY (`ID_CURSO`),
  UNIQUE KEY `UNQ_CURSO_SIGLA` (`SIGLA`),
  KEY `IX_CURSO_CATEGORIA` (`LIG_ID_CATEGORIA`),
  CONSTRAINT `FK_CURSO_CATEGORIA` FOREIGN KEY (`LIG_ID_CATEGORIA`) REFERENCES `modelo_publico`.`cad_status` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `curso_condicao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `curso_condicao` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CURSO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do curso',
  `LIG_ID_TIPO_CONDICAO` int(11) DEFAULT NULL COMMENT 'Codigo ID do tipo de condicao parcelamento',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Condicoes de parcelamento do curso';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `curso_desconto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `curso_desconto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CURSO_ID` int(10) NOT NULL DEFAULT '0',
  `TIPO_CONDICAO_PARCELA_ID` int(10) NOT NULL DEFAULT '0',
  `TIPOVALORDESCONTOPONTUALIDADE` enum('VALOR','PERCENTUAL') NOT NULL DEFAULT 'VALOR',
  `VALOR_DESCONTO_PONTUALIDADE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CARENCIA_DESCONTO_PONTUALIDADE` int(3) NOT NULL DEFAULT '0',
  `CONDICAO_PADRAO` enum('True','False') DEFAULT 'False',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CURSO_TIPO_DESCONTO` (`CURSO_ID`,`TIPO_CONDICAO_PARCELA_ID`),
  KEY `FK_TIPO_CONDICAO_CURSO_TIPO` (`TIPO_CONDICAO_PARCELA_ID`),
  CONSTRAINT `FK_CURSO_DESCONTO_CURSO` FOREIGN KEY (`CURSO_ID`) REFERENCES `curso` (`ID_CURSO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_TIPO_CONDICAO_CURSO_TIPO` FOREIGN KEY (`TIPO_CONDICAO_PARCELA_ID`) REFERENCES `modelo_principal`.`tipo_condicao_parcela_orcamento` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `curso_disciplina`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `curso_disciplina` (
  `ID_CONTROLE` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CURSO` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PACOTE` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PACOTESUB` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_DISCIPLINA` int(10) NOT NULL DEFAULT '0',
  `PRIORIDADE` int(10) NOT NULL DEFAULT '0',
  `MEDIA` decimal(5,2) NOT NULL DEFAULT '0.00',
  `PERC_FREQUENCIA` decimal(5,2) NOT NULL DEFAULT '0.00',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_CONTROLE`),
  KEY `IX_CURSO_DISCIPLINA_CURSO` (`LIG_ID_CURSO`),
  KEY `IX_CURSO_DISCIPLINA_PACOTESUB` (`LIG_ID_PACOTESUB`),
  KEY `IX_CURSO_DISCIPLINA_PACOTE` (`LIG_ID_PACOTE`),
  KEY `IX_CURSO_DISCIPLINA_DISCIPLINA` (`LIG_ID_DISCIPLINA`),
  KEY `LIG_ID_CURSO` (`LIG_ID_CURSO`),
  KEY `LIG_ID_PACOTE` (`LIG_ID_PACOTE`),
  KEY `LIG_ID_PACOTESUB` (`LIG_ID_PACOTESUB`),
  KEY `LIG_ID_DISCIPLINA` (`LIG_ID_DISCIPLINA`),
  KEY `PRIORIDADE` (`PRIORIDADE`),
  KEY `MEDIA` (`MEDIA`),
  KEY `PERC_FREQUENCIA` (`PERC_FREQUENCIA`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`),
  KEY `SINCRONIZADO` (`SINCRONIZADO`),
  CONSTRAINT `FK_CURSO_DISCIPLINA_CURSO` FOREIGN KEY (`LIG_ID_CURSO`) REFERENCES `curso` (`ID_CURSO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CURSO_DISCIPLINA_DISCIPLINA` FOREIGN KEY (`LIG_ID_DISCIPLINA`) REFERENCES `disciplina` (`ID_DISCIPLINA`),
  CONSTRAINT `FK_CURSO_DISCIPLINA_PACOTE` FOREIGN KEY (`LIG_ID_PACOTE`) REFERENCES `pacote` (`ID_PACOTE`),
  CONSTRAINT `FK_CURSO_DISCIPLINA_PACOTESUB` FOREIGN KEY (`LIG_ID_PACOTESUB`) REFERENCES `pacote_sub` (`ID_PACOTE_SUB`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `curso_empresa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `curso_empresa` (
  `LIG_ID_EMPRESA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_CURSO` int(10) NOT NULL DEFAULT '0',
  `SITUACAO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'Valores: True/False - True: Empresa PODE fazer mov. futuras no curso. False: Empresa NAO pode fazer mov. futura no curso',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`LIG_ID_EMPRESA`,`LIG_ID_CURSO`),
  KEY `IX_CURSO_EMPRESA_CURSO` (`LIG_ID_CURSO`),
  KEY `IX_CURSO_EMPRESA_EMPRESA` (`LIG_ID_EMPRESA`),
  CONSTRAINT `FK_CURSO_EMPRESA_CURSO` FOREIGN KEY (`LIG_ID_CURSO`) REFERENCES `curso` (`ID_CURSO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CURSO_EMPRESA_EMPRESA` FOREIGN KEY (`LIG_ID_EMPRESA`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `curso_pacote`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `curso_pacote` (
  `ID_CONTROLE` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CURSO` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PACOTE` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PACOTESUB` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_CONTROLE`),
  KEY `IX_CURSO_PACOTE_CURSO` (`LIG_ID_CURSO`),
  KEY `IX_CURSO_PACOTE_SUBPACOTE` (`LIG_ID_PACOTESUB`),
  KEY `IX_CURSO_PACOTE_PACOTE` (`LIG_ID_PACOTE`),
  CONSTRAINT `FK_CURSO_PACOTE_CURSO` FOREIGN KEY (`LIG_ID_CURSO`) REFERENCES `curso` (`ID_CURSO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CURSO_PACOTE_PACOTE` FOREIGN KEY (`LIG_ID_PACOTE`) REFERENCES `pacote` (`ID_PACOTE`),
  CONSTRAINT `FK_CURSO_PACOTE_PACOTESUB` FOREIGN KEY (`LIG_ID_PACOTESUB`) REFERENCES `pacote_sub` (`ID_PACOTE_SUB`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `disciplina`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `disciplina` (
  `ID_DISCIPLINA` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `VALOR` decimal(5,2) NOT NULL DEFAULT '0.00',
  `SIGLA` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `SITUACAO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'True' COMMENT 'Valores: True/False - True: ATIVO - False: INATIVO',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `ID_MIGRACAO` int(10) DEFAULT NULL,
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id da disciplina no SAXWeb',
  PRIMARY KEY (`ID_DISCIPLINA`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `VALOR` (`VALOR`),
  KEY `SIGLA` (`SIGLA`),
  KEY `SITUACAO` (`SITUACAO`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`),
  KEY `DATA_ALTERACAO` (`DATA_ALTERACAO`),
  KEY `SINCRONIZADO` (`SINCRONIZADO`),
  KEY `ID_MIGRACAO` (`ID_MIGRACAO`),
  KEY `id_saxweb` (`id_saxweb`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `extra_classe`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `extra_classe` (
  `ID_EXTRA_CLASSE` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) DEFAULT 'INDEFINIDO',
  `LIG_ID_STATUS` int(10) NOT NULL DEFAULT '0' COMMENT 'Define o tipo de atividade extra classe',
  `LIG_ID_RESPONSAVEL` int(10) NOT NULL DEFAULT '0',
  `CAPACIDADE` int(10) NOT NULL DEFAULT '0' COMMENT 'Define a capacidade de pessoas que à atividade/sala suporta',
  `PERMITE_ALUNO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'True' COMMENT 'True = SIM | False = NAO',
  `SITUACAO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'True' COMMENT 'True = ATIVO | False = INATIVO',
  `VALOR` decimal(5,2) NOT NULL DEFAULT '0.00',
  `OBS_GERAL` text CHARACTER SET latin1,
  `DATA_CADASTRO` date DEFAULT NULL,
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT NULL COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `CONCLUIDO` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID_EXTRA_CLASSE`),
  KEY `IX_EXTRA_STATUS` (`LIG_ID_STATUS`),
  KEY `IX_EXTRA_RESPONSAVEL` (`LIG_ID_RESPONSAVEL`),
  CONSTRAINT `FK_EXTRA_RESPONSAVEL` FOREIGN KEY (`LIG_ID_RESPONSAVEL`) REFERENCES `modelo_publico`.`cad_vend` (`CODIGO`),
  CONSTRAINT `FK_EXTRA_STATUS` FOREIGN KEY (`LIG_ID_STATUS`) REFERENCES `modelo_publico`.`cad_status` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Atividades Extra Classe';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `extra_classe_horario`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `extra_classe_horario` (
  `ID_REGISTRO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_EXTRA_CLASSE` int(10) NOT NULL DEFAULT '0' COMMENT 'Ligação com à atividade extra classe',
  `LIG_ID_SALA` int(10) NOT NULL DEFAULT '0',
  `DATA_ATIVIDADE` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data que ocorrerá à atividade',
  `HORA_INICIAL` time DEFAULT NULL,
  `HORA_FINAL` time DEFAULT NULL,
  `DATA_CADASTRO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT NULL COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `EXTRA_CLASSE_PAUTA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID_REGISTRO`),
  KEY `IX_EXTRA_HORARIO_SALA` (`LIG_ID_SALA`),
  KEY `IX_EXTRA_HORARIO_ATIVIDADE` (`LIG_ID_EXTRA_CLASSE`),
  CONSTRAINT `FK_EXTRA_HORARIO_ATIVIDADE` FOREIGN KEY (`LIG_ID_EXTRA_CLASSE`) REFERENCES `extra_classe` (`ID_EXTRA_CLASSE`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_EXTRA_HORARIO_SALA` FOREIGN KEY (`LIG_ID_SALA`) REFERENCES `sala` (`ID_SALA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `extra_classe_matricula`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `extra_classe_matricula` (
  `ID_MATRICULA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_PESSOA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_EXTRA_CLASSE` int(10) NOT NULL DEFAULT '0',
  `OBS_GERAL` text,
  `SITUACAO` varchar(5) DEFAULT 'True' COMMENT 'True = ATIVO | False = INATIVO',
  `DATA_CADASTRO` date DEFAULT NULL,
  `DATA_ALTERACAO` date DEFAULT NULL,
  PRIMARY KEY (`ID_MATRICULA`),
  KEY `IX_EXTRA_MATRICULA_PESSOA` (`LIG_ID_PESSOA`),
  KEY `IX_EXTRA_MATRICULA_EXTRACLASSE` (`LIG_ID_EXTRA_CLASSE`),
  CONSTRAINT `FK_EXTRA_MATRICULA_EXTRACLASSE` FOREIGN KEY (`LIG_ID_EXTRA_CLASSE`) REFERENCES `extra_classe` (`ID_EXTRA_CLASSE`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_EXTRA_MATRICULA_PESSOA` FOREIGN KEY (`LIG_ID_PESSOA`) REFERENCES `modelo_publico`.`cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Inserir pessoas a uma atividade extra classe';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `extra_classe_pauta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `extra_classe_pauta` (
  `ID_CHAMADA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_MATRICULA` int(10) NOT NULL DEFAULT '0',
  `PRESENCA` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'True = Presente | False = Faltou | Null = Provavelmente nao estava matriculado na atividade no dia da chamada',
  `DATA_AULA` date NOT NULL DEFAULT '0000-00-00',
  `DATA_CADASTRO` date DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  PRIMARY KEY (`ID_CHAMADA`),
  KEY `IX_EXTRA_PAUTA_MATRICULA` (`LIG_ID_MATRICULA`),
  CONSTRAINT `FK_EXTRA_PAUTA_MATRICULA` FOREIGN KEY (`LIG_ID_MATRICULA`) REFERENCES `extra_classe_matricula` (`ID_MATRICULA`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Lista de Chamada da Atividade Extra Classe';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `feriado`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `feriado` (
  `ID_FERIADO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_EMPRESA` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `TIPO_PEDAGOGICO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'Valores: True/False - VERIFICA SE TEM AULAS NESSE DIA',
  `TIPO_ADMINISTRATIVO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'Valores: True/False - VERIFICA SE EXITEM RECEBIMENTOS NESSE DIA',
  `PERIODO_INICIAL` date NOT NULL DEFAULT '0000-00-00',
  `PERIODO_FINAL` date NOT NULL DEFAULT '0000-00-00',
  `REPLICAR_PERFIL` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'Valores: True/False - ENVIAR ESSE REGISTRO PARA TODAS AS EMPRESAS (CLOUD)',
  `SITUACAO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'True' COMMENT 'Valores: True/False - True: ATIVO - False: INATIVO',
  `DATA_CADASTRO` date DEFAULT NULL,
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `TURMA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID_FERIADO`),
  KEY `IX_FERIADO_EMPRESA` (`LIG_ID_EMPRESA`),
  CONSTRAINT `FK_FERIADO_EMPRESA` FOREIGN KEY (`LIG_ID_EMPRESA`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pacote`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pacote` (
  `ID_PACOTE` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `SITUACAO` varchar(5) NOT NULL DEFAULT 'True' COMMENT 'Valores: True/False - True: ATIVO - False: INATIVO',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT '0000-00-00',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id do pacote equivale ao ''Livro'' no SAXWeb',
  PRIMARY KEY (`ID_PACOTE`),
  UNIQUE KEY `UNQ_PACOTE_NOME` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pacote_sub`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pacote_sub` (
  `ID_PACOTE_SUB` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_PACOTE` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `SITUACAO` varchar(5) NOT NULL DEFAULT 'True' COMMENT 'Valores: True/False - True: ATIVO - False: INATIVO',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_PACOTE_SUB`),
  KEY `IX_PACOTESUB_PACOTE` (`LIG_ID_PACOTE`),
  CONSTRAINT `FK_PACOTESUB` FOREIGN KEY (`LIG_ID_PACOTE`) REFERENCES `pacote` (`ID_PACOTE`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `parametro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `parametro` (
  `ID_PARAMETRO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_EMPRESA` int(10) NOT NULL DEFAULT '0',
  `LIG_STATUS_CONTRATO_01` int(10) DEFAULT '0' COMMENT 'Status de um contrato no momento da matricula',
  `LIG_STATUS_CONTRATO_02` int(10) DEFAULT NULL COMMENT 'Status de um contrato, no momento que for [baixado] no financeiro a primeira parcela da matricula',
  `PERC_MIN_CONTRATO_02` decimal(5,2) DEFAULT NULL COMMENT '% minimo a ser baixado para que o [status] seja aplicado ao contrato',
  `LIG_STATUS_CONTRATO_03` int(10) DEFAULT NULL COMMENT 'Status de um contrato, no momento em que o [aluno] receber/gerar a primeira presenca/pauta',
  `LIG_STATUS_CONTRATO_04` int(10) DEFAULT NULL COMMENT 'Status de um contrato, caso um aluno tenha apenas registros de faltas em suas pautas [SEM PRESENCA]',
  `LIG_STATUS_CONTRATO_05` int(10) DEFAULT NULL COMMENT 'Status de um contrato, caso um aluno tenha [X] faltas em sequencia',
  `NUM_FALTAS_CONTRATO_05` int(10) DEFAULT NULL COMMENT 'Numero de faltas para aplicar o [STATUS_CONTRATO_05]',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `LIG_STATUS_CONTRATO_06` int(10) DEFAULT NULL,
  `CONTRATO_SEM_TURMA` int(2) DEFAULT NULL,
  `LIG_RELATORIO_01` int(10) DEFAULT NULL,
  `LIG_RELATORIO_02` int(10) DEFAULT NULL,
  `LIG_RELATORIO_03` int(10) DEFAULT NULL,
  `LIG_ID_STATUS_TURMA01` int(10) DEFAULT NULL,
  `LIG_ID_STATUS_TURMA02` int(10) DEFAULT NULL,
  `LIG_ID_STATUS_TURMA03` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID_PARAMETRO`),
  KEY `IX_PARAMETRO_EMPRESA` (`LIG_ID_EMPRESA`),
  CONSTRAINT `FK_PARAMETRO_EMPRESA` FOREIGN KEY (`LIG_ID_EMPRESA`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pauta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pauta` (
  `ID_PAUTA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_TURMA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PROFESSOR` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_DISCIPLINA` int(10) NOT NULL DEFAULT '0',
  `SITUACAO_PAUTA` varchar(5) NOT NULL DEFAULT 'False' COMMENT 'False = PrePauta | True = Pauta',
  `SITUACAO_DISCIPLINA` varchar(5) NOT NULL DEFAULT 'False' COMMENT 'True  = Disciplina finalizada | False = Disciplina pendende de aula, ou com conteudo pendende de aula',
  `JUSTIFICATIVA` varchar(100) DEFAULT NULL COMMENT 'Quando houver troca de professor, justifica-se aqui...',
  `OBS` text COMMENT 'Observacoes / Diario de aula-pauta',
  `AULA_DATA` date DEFAULT NULL,
  `AULA_TEMPO` time DEFAULT NULL,
  `FREQUENTE` int(10) NOT NULL DEFAULT '0' COMMENT 'Armazena o total de aluno/contratos com status considerado como frequente na pauta atual - valor sera utilizado para calcular a evasão',
  `EVASAO` int(10) NOT NULL DEFAULT '0' COMMENT 'Mostrar o total de perda/recuperacao de alunos de uma turma',
  `HORA_CADASTRO` time DEFAULT NULL,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `AULA_HORA` time DEFAULT NULL,
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id da pauta no SAXWeb',
  `PRE_PAUTA_MANUAL` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID_PAUTA`),
  KEY `IX_PAUTA_TURMA` (`LIG_ID_TURMA`),
  KEY `IX_PAUTA_PROFESSOR` (`LIG_ID_PROFESSOR`),
  KEY `IX_PAUTA_DISCIPLINA` (`LIG_ID_DISCIPLINA`),
  KEY `IDX_AULA_DATA` (`AULA_DATA`),
  CONSTRAINT `FK_PAUTA_DISCIPLINA` FOREIGN KEY (`LIG_ID_DISCIPLINA`) REFERENCES `disciplina` (`ID_DISCIPLINA`),
  CONSTRAINT `FK_PAUTA_PROFESSOR` FOREIGN KEY (`LIG_ID_PROFESSOR`) REFERENCES `modelo_publico`.`cad_vend` (`CODIGO`),
  CONSTRAINT `FK_PAUTA_TURMA` FOREIGN KEY (`LIG_ID_TURMA`) REFERENCES `turma` (`ID_TURMA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pauta_aula`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pauta_aula` (
  `ID_CONTROLE` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CONTRATO` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PAUTA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_ALUNO` int(10) NOT NULL DEFAULT '0',
  `PRESENCA` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'True  = Presente | False = Faltou | Null    = Provavelmente nao estava matriculado na turma no dia da chamada',
  `FALTA_JUSTIFICADA` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'True = Falta com justificativa e sem reposição | False = Falta sem justificativa e sem reposicao',
  `FALTA_JUSTIFICATIVA` varchar(100) CHARACTER SET latin1 DEFAULT NULL COMMENT 'Aluno podera justificar uma falta sem reposição aqui..',
  `REPOSICAO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'False' COMMENT 'True = Existe Reposicao para esta aula/aluno',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `LIG_ID_STATUS` int(10) DEFAULT NULL,
  `FALTAS_CONSECUTIVAS` int(3) DEFAULT NULL,
  `EVASAO` enum('S','N') DEFAULT 'N',
  `CONTATO_EFETUADO` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Contato efetuado para esta pauta',
  PRIMARY KEY (`ID_CONTROLE`),
  KEY `IX_PAUTA_AULA_ALUNO` (`LIG_ID_ALUNO`),
  KEY `IX_PAUTA_AULA_CONTRATO` (`LIG_ID_CONTRATO`),
  KEY `IX_PAUTA_AULA` (`LIG_ID_PAUTA`),
  KEY `IDX_PRESENCA` (`PRESENCA`),
  CONSTRAINT `FK_PAUTA_AULA` FOREIGN KEY (`LIG_ID_PAUTA`) REFERENCES `pauta` (`ID_PAUTA`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_PAUTA_AULA_ALUNO` FOREIGN KEY (`LIG_ID_ALUNO`) REFERENCES `modelo_publico`.`cad_clie` (`CODIGO`),
  CONSTRAINT `FK_PAUTA_AULA_CONTRATO` FOREIGN KEY (`LIG_ID_CONTRATO`) REFERENCES `modelo_principal`.`cad_orca` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pauta_aula_reposicao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pauta_aula_reposicao` (
  `ID_REPOSICAO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_PAUTA_AULA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_TURMA` int(10) DEFAULT NULL COMMENT 'Null = Significa que a reposicao sera em um dia especifico e nao em outra turma',
  `LIG_ID_PROFESSOR` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_SALA` int(10) NOT NULL DEFAULT '0',
  `TIPO_REPOSICAO` int(10) NOT NULL DEFAULT '0' COMMENT '1 = Repor esta aula em outra turma | 2 = Repor esta aula em dia especial',
  `PRESENCA` varchar(5) CHARACTER SET latin1 DEFAULT NULL COMMENT 'True = Presente | False = Faltou | Null = Provavelmente nao estava matriculado na turma no dia da chamada',
  `HORA_INICIO` time NOT NULL DEFAULT '00:00:00',
  `HORA_FIM` time NOT NULL DEFAULT '00:00:00',
  `JUSTIFICATIVA` text CHARACTER SET latin1,
  `DATA_REPOSICAO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_REPOSICAO`),
  KEY `IX_PAUTA_REPOSICAO_TURMA` (`LIG_ID_TURMA`),
  KEY `IX_PAUTA_REPOSICAO_SALA` (`LIG_ID_SALA`),
  KEY `IX_PAUTA_REPOSICAO_AULA` (`LIG_ID_PAUTA_AULA`),
  KEY `IX_PAUTA_REPOSICAO_PROFESSOR` (`LIG_ID_PROFESSOR`),
  CONSTRAINT `FK_PAUTA_REPOSICAO_AULA` FOREIGN KEY (`LIG_ID_PAUTA_AULA`) REFERENCES `pauta_aula` (`ID_CONTROLE`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_PAUTA_REPOSICAO_PROFESSOR` FOREIGN KEY (`LIG_ID_PROFESSOR`) REFERENCES `modelo_publico`.`cad_vend` (`CODIGO`),
  CONSTRAINT `FK_PAUTA_REPOSICAO_SALA` FOREIGN KEY (`LIG_ID_SALA`) REFERENCES `sala` (`ID_SALA`),
  CONSTRAINT `FK_PAUTA_REPOSICAO_TURMA` FOREIGN KEY (`LIG_ID_TURMA`) REFERENCES `turma` (`ID_TURMA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8 */ ;
/*!50003 SET character_set_results = utf8 */ ;
/*!50003 SET collation_connection  = utf8_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS TRI_AULA_REPOSICAO_INSERT_02 */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 trigger TRI_AULA_REPOSICAO_INSERT_02
after insert on modelo_pedagogico.pauta_aula_reposicao
for each row
begin
  update modelo_pedagogico.pauta_aula set reposicao = "True" where id_controle = new.lig_id_pauta_aula;
end */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8 */ ;
/*!50003 SET character_set_results = utf8 */ ;
/*!50003 SET collation_connection  = utf8_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS TRI_AULA_REPOSICAO_DELETE_02 */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 trigger TRI_AULA_REPOSICAO_DELETE_02
after delete on modelo_pedagogico.pauta_aula_reposicao
for each row
begin
  update modelo_pedagogico.pauta_aula set reposicao = "False" where id_controle = old.lig_id_pauta_aula;
end */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `pauta_conteudo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pauta_conteudo` (
  `ID_CONTROLE` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_PAUTA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_CONTEUDO` int(10) NOT NULL DEFAULT '0',
  `SITUACAO` varchar(5) NOT NULL DEFAULT 'False' COMMENT 'True  = Conteudo ministrado | False = Conteudo pendente de aula',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_CONTROLE`),
  KEY `IX_AULA_CONTEUDO` (`LIG_ID_CONTEUDO`),
  KEY `IX_AULA_CONTEUDO_PAUTA` (`LIG_ID_PAUTA`),
  CONSTRAINT `FK_AULA_CONTEUDO` FOREIGN KEY (`LIG_ID_CONTEUDO`) REFERENCES `aula_conteudo` (`ID_CONTEUDO`),
  CONSTRAINT `FK_AULA_CONTEUDO_PAUTA` FOREIGN KEY (`LIG_ID_PAUTA`) REFERENCES `pauta` (`ID_PAUTA`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sala`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `sala` (
  `ID_SALA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_EMPRESA` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `SITUACAO` varchar(5) CHARACTER SET latin1 NOT NULL DEFAULT 'True' COMMENT 'Valores: True/False - True: ATIVO - False: INATIVO',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `OBS` text CHARACTER SET latin1 COMMENT 'Observações gerais',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_SALA`),
  UNIQUE KEY `IX_SALA_NOME` (`LIG_ID_EMPRESA`,`DESCRICAO`),
  KEY `IX_SALA_EMPRESA` (`LIG_ID_EMPRESA`),
  CONSTRAINT `FK_SALA_EMPRESA` FOREIGN KEY (`LIG_ID_EMPRESA`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `turma`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `turma` (
  `ID_TURMA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_STATUS` int(10) NOT NULL DEFAULT '0' COMMENT 'Irá definir a situacao de uma turma em um determinado momento',
  `LIG_ID_CURSO` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PACOTE` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `CAPACIDADE_ALUNO` int(10) NOT NULL DEFAULT '0',
  `OBS` text CHARACTER SET latin1,
  `DATA_INICIO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_TERMINO` date DEFAULT '0000-00-00',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  `ID_MIGRACAO` int(10) DEFAULT NULL,
  `PERMITIR_MATRICULA` enum('True','False') NOT NULL DEFAULT 'True',
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id da turma no SAXWeb',
  `TURMA_ORIGEM_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID_TURMA`),
  UNIQUE KEY `UNQ_TURMA_DESCRICAO` (`DESCRICAO`),
  KEY `IX_TURMA_PACOTE` (`LIG_ID_PACOTE`),
  KEY `IX_TURMA_CURSO` (`LIG_ID_CURSO`),
  KEY `IX_TURMA_STATUS` (`LIG_ID_STATUS`),
  KEY `LIG_ID_STATUS` (`LIG_ID_STATUS`),
  KEY `LIG_ID_CURSO` (`LIG_ID_CURSO`),
  KEY `LIG_ID_PACOTE` (`LIG_ID_PACOTE`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `CAPACIDADE_ALUNO` (`CAPACIDADE_ALUNO`),
  KEY `DATA_INICIO` (`DATA_INICIO`),
  KEY `DATA_TERMINO` (`DATA_TERMINO`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`),
  KEY `DATA_ALTERACAO` (`DATA_ALTERACAO`),
  KEY `SINCRONIZADO` (`SINCRONIZADO`),
  KEY `ID_MIGRACAO` (`ID_MIGRACAO`),
  KEY `PERMITIR_MATRICULA` (`PERMITIR_MATRICULA`),
  KEY `id_saxweb` (`id_saxweb`),
  KEY `FK_TURMA_ORIGEM` (`TURMA_ORIGEM_ID`),
  CONSTRAINT `FK_TURMA_CURSO` FOREIGN KEY (`LIG_ID_CURSO`) REFERENCES `curso` (`ID_CURSO`),
  CONSTRAINT `FK_TURMA_ORIGEM` FOREIGN KEY (`TURMA_ORIGEM_ID`) REFERENCES `turma` (`ID_TURMA`) ON UPDATE CASCADE,
  CONSTRAINT `FK_TURMA_PACOTE` FOREIGN KEY (`LIG_ID_PACOTE`) REFERENCES `pacote` (`ID_PACOTE`),
  CONSTRAINT `FK_TURMA_STATUS` FOREIGN KEY (`LIG_ID_STATUS`) REFERENCES `modelo_publico`.`cad_status` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8 */ ;
/*!50003 SET character_set_results = utf8 */ ;
/*!50003 SET collation_connection  = utf8_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS TRI_PAUTA_DELETE_01 */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 trigger TRI_PAUTA_DELETE_01
after update on modelo_pedagogico.turma
for each row
begin
  if ((old.lig_id_curso <> new.lig_id_curso) or (old.data_inicio <> new.data_inicio)) then        
    delete from modelo_pedagogico.pauta where lig_id_turma = old.id_turma; 
  end if;  
end */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `turma_horario`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `turma_horario` (
  `ID_CONTROLE` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_TURMA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_SUBPACOTE` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_SALA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PROFESSOR` int(10) NOT NULL DEFAULT '0',
  `DIA_SEMANA` varchar(20) CHARACTER SET latin1 NOT NULL DEFAULT '',
  `HORA_INICIAL` time NOT NULL DEFAULT '00:00:00',
  `HORA_FINAL` time NOT NULL DEFAULT '00:00:00',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `SINCRONIZADO` int(10) DEFAULT '0' COMMENT 'Utilizado para as rotinas de sincronizacao de dados / webservices',
  PRIMARY KEY (`ID_CONTROLE`),
  KEY `IX_TURMA_HORARIO_SUBPACOTE` (`LIG_ID_SUBPACOTE`),
  KEY `IX_TURMA_HORARIO_TURMA` (`LIG_ID_TURMA`),
  KEY `IX_TURMA_HORARIO_SALA` (`LIG_ID_SALA`),
  KEY `IX_TURMA_HORARIO_PROFESSOR` (`LIG_ID_PROFESSOR`),
  KEY `IX_TURMA_HORARIO` (`LIG_ID_PROFESSOR`),
  CONSTRAINT `FK_TURMA_HORARIO_PROFESSOR` FOREIGN KEY (`LIG_ID_PROFESSOR`) REFERENCES `modelo_publico`.`cad_vend` (`CODIGO`),
  CONSTRAINT `FK_TURMA_HORARIO_SALA` FOREIGN KEY (`LIG_ID_SALA`) REFERENCES `sala` (`ID_SALA`),
  CONSTRAINT `FK_TURMA_HORARIO_SUBPACOTE` FOREIGN KEY (`LIG_ID_SUBPACOTE`) REFERENCES `pacote_sub` (`ID_PACOTE_SUB`),
  CONSTRAINT `FK_TURMA_HORARIO_TURMA` FOREIGN KEY (`LIG_ID_TURMA`) REFERENCES `turma` (`ID_TURMA`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8 */ ;
/*!50003 SET character_set_results = utf8 */ ;
/*!50003 SET collation_connection  = utf8_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS TRI_PAUTA_DELETE_02 */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 trigger TRI_PAUTA_DELETE_02
after delete on modelo_pedagogico.turma_horario 
for each row
begin
  delete from modelo_pedagogico.pauta where lig_id_turma = old.lig_id_turma; 
end */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;


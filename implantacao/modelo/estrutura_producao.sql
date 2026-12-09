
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
DROP TABLE IF EXISTS `ajuste_empenho`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ajuste_empenho` (
  `PRODUCAO` int(10) NOT NULL DEFAULT '0',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  `CUSTO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `QUANTIDADE` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `UTILIZADO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PERDIDO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `DEVOLVIDO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `SUBST` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PROD_SUBST` int(10) NOT NULL DEFAULT '0',
  `QTDE_PROD` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `LOTE_PRODUTO` varchar(11) NOT NULL DEFAULT '0',
  `SETOR` int(11) NOT NULL DEFAULT '0',
  `ULTIMO_VALOR` decimal(10,2) DEFAULT NULL COMMENT 'Valor digitado no utilizado',
  KEY `IDX_AJUSTE_PRODUCAO` (`PRODUCAO`),
  KEY `IDX_AJUSTE_PRODUTO` (`PRODUTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Produtos da Produção';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apon_perda`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apon_perda` (
  `ITEM` int(11) NOT NULL DEFAULT '0',
  `PRODUCAO` int(11) NOT NULL DEFAULT '0' COMMENT 'produção',
  `PRODUTO_ORIGINAL` int(11) NOT NULL DEFAULT '0' COMMENT 'produto que gerou a perda',
  `PRODUTO_PERDA` int(11) NOT NULL DEFAULT '0' COMMENT 'Produto da perda',
  `QTDE` double DEFAULT '0' COMMENT 'Quantidade perdida',
  `LOTE` varchar(255) DEFAULT NULL COMMENT 'Lote de produção',
  `MOTIVO` int(11) DEFAULT NULL,
  `OPERACAO_PRODUCAO_ID` int(11) DEFAULT NULL COMMENT 'operacao_producao.ID onde a perda foi apontada',
  `MVTO_ID` int(11) DEFAULT NULL COMMENT 'mvto_produtos.CODIGO da baixa do componente perdido',
  `SETOR` int(11) DEFAULT NULL COMMENT 'Setor de onde o componente foi baixado',
  `USUARIO_ID` int(11) DEFAULT NULL COMMENT 'Colaborador que apontou (cad_vend.CODIGO)',
  `DATA_HORA` datetime DEFAULT NULL COMMENT 'Momento do apontamento da perda',
  PRIMARY KEY (`PRODUCAO`,`ITEM`),
  KEY `IDX_APON_PERDA_MOTIVO` (`MOTIVO`),
  KEY `IDX_APON_PERDA_OPERACAO` (`OPERACAO_PRODUCAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apon_retalho`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apon_retalho` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `PRODUCAO` int(11) NOT NULL DEFAULT '0',
  `OPERACAO_PRODUCAO_ID` int(11) DEFAULT NULL,
  `PRODUTO_ORIGINAL` int(11) NOT NULL DEFAULT '0',
  `PRODUTO_ENGENHARIA` int(11) NOT NULL DEFAULT '0',
  `PRODUTO_RETALHO` int(11) DEFAULT NULL,
  `QTDE` double DEFAULT '0',
  `UNIDADE` varchar(10) DEFAULT NULL,
  `DIMENSOES` varchar(100) DEFAULT NULL,
  `OBSERVACAO` varchar(255) DEFAULT NULL,
  `DATA_HORA` datetime DEFAULT NULL,
  `USUARIO_ID` int(11) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_APON_RETALHO_PRODUCAO` (`PRODUCAO`),
  KEY `IDX_APON_RETALHO_OPERACAO` (`OPERACAO_PRODUCAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Retalhos apontados no fim das operacoes (SAX Web)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apontamento`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apontamento` (
  `ID_REGISTRO` int(11) NOT NULL AUTO_INCREMENT,
  `PRODUCAO` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  `COD_BARRAS` varchar(80) DEFAULT '0000000000000',
  `OPERACAO` int(10) NOT NULL DEFAULT '0',
  `DATA_INICIO` date DEFAULT '0000-00-00',
  `DATA_TERMINO` date DEFAULT '0000-00-00',
  `HORA_INICIO` time DEFAULT '00:00:00',
  `HORA_TERMINO` time DEFAULT '00:00:00',
  `TEMPO_PREV` time DEFAULT '00:00:00',
  `TEMPO_GASTO` time DEFAULT '00:00:00',
  `PRIORIDADE` int(11) DEFAULT '0',
  `SITUACAO` varchar(15) NOT NULL DEFAULT 'NAO INICIADA',
  `OBSERVACAO` text,
  `OPERACAO_PRODUCAO_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID_REGISTRO`),
  KEY `IDX_PRODUCAO` (`PRODUCAO`),
  KEY `IDX_OPERACAO` (`OPERACAO`),
  KEY `IDX_PRIORIDADE` (`PRIORIDADE`),
  KEY `IDX_APONTAMENTO_COD_BARRAS` (`COD_BARRAS`),
  KEY `IDX_APONTAMENTO_OPERACAO_PRODUCAO` (`OPERACAO_PRODUCAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Operações da Produção';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apontamento_detalhe`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apontamento_detalhe` (
  `ID_APONTAMENTO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_OPERACAO` varchar(13) NOT NULL DEFAULT '0' COMMENT 'Relaciona-se com o atributo COD_BARRAS da entidade APONTAMENTO',
  `DATA_INICIO` date DEFAULT NULL,
  `DATA_FIM` date DEFAULT NULL,
  `HORA_INICIO` time DEFAULT NULL,
  `HORA_FIM` time DEFAULT NULL,
  `PRODUZIDO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PERDIDO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `DATA_CADASTRO` date DEFAULT NULL,
  `COD_FORNECEDOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do Fornecedor',
  `COD_BARRAS_APONTAMENTO` varchar(13) NOT NULL DEFAULT '' COMMENT 'Código de barras do apontamento',
  `COD_BARRAS_ENTRADA` varchar(13) NOT NULL DEFAULT '' COMMENT 'Código de barras do apontamento de entrada',
  `ENCERRAMENTO_PARCIAL` enum('S','N') DEFAULT 'N',
  `LOTE` int(10) DEFAULT NULL,
  `PRODUCAO` int(11) DEFAULT NULL,
  `OPERACAO` int(11) DEFAULT NULL,
  `USUARIO_ID` int(11) DEFAULT NULL COMMENT 'Colaborador que apontou (cad_vend.CODIGO), SAX Web',
  PRIMARY KEY (`ID_APONTAMENTO`),
  KEY `IDX_APONT_DETALHE_OPERACAO` (`LIG_ID_OPERACAO`),
  KEY `IDX_APONT_DETALHE_ENTRADA` (`COD_BARRAS_ENTRADA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apontamento_entrada`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apontamento_entrada` (
  `ID_ENTRADA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_OPERACAO` varchar(13) NOT NULL DEFAULT '0' COMMENT 'Relaciona-se com o atributo COD_BARRAS da entidade APONTAMENTO',
  `QUANTIDADE` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `DATA_ENTRADA` date DEFAULT NULL,
  `HORA_ENTRADA` time DEFAULT NULL,
  `DATA_CADASTRO` date DEFAULT NULL,
  `COD_FORNECEDOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do Fornecedor',
  `COD_BARRAS_ENTRADA` varchar(13) NOT NULL DEFAULT '' COMMENT 'Código de barras do apontamento de  entrada',
  `USUARIO_ID` int(11) DEFAULT NULL COMMENT 'Colaborador que lancou a entrada (cad_vend.CODIGO), SAX Web',
  PRIMARY KEY (`ID_ENTRADA`),
  KEY `IDX_APONT_ENTRADA_OPERACAO` (`LIG_ID_OPERACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apontamento_parada`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apontamento_parada` (
  `ID_PARADA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_OPERACAO` varchar(13) NOT NULL DEFAULT '0' COMMENT 'Relaciona-se com o atributo COD_BARRAS da entidade APONTAMENTO',
  `LIG_ID_STATUS` int(10) NOT NULL DEFAULT '0',
  `DATA_INICIO` date DEFAULT NULL,
  `HORA_INICIO` time DEFAULT NULL,
  `HORA_FIM` time DEFAULT NULL,
  `DATA_CADASTRO` date DEFAULT NULL,
  `USUARIO_ID` int(11) DEFAULT NULL COMMENT 'Colaborador que pausou (cad_vend.CODIGO), SAX Web',
  PRIMARY KEY (`ID_PARADA`),
  KEY `IDX_APONT_PARADA_OPERACAO` (`LIG_ID_OPERACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_apon`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_apon` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `OPERACAO` int(11) DEFAULT NULL,
  `PRODUCAO` int(11) DEFAULT NULL,
  `PERDIDO` decimal(16,7) DEFAULT NULL,
  `PRODUZIDO` decimal(16,7) DEFAULT NULL,
  `TEMPO_GASTO` varchar(20) DEFAULT '0000-00-00 00:00:00',
  `INICIO` timestamp NULL DEFAULT '0000-00-00 00:00:00',
  `FINAL` timestamp NULL DEFAULT '0000-00-00 00:00:00',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=DYNAMIC;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `carac_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `carac_prod` (
  `PRODUCAO` int(10) DEFAULT '0',
  `CARAC` int(10) DEFAULT '0',
  `ITEM` int(10) DEFAULT '0',
  `VALOR` decimal(16,7) DEFAULT '0.0000000',
  KEY `IDX_CARAC_PROD_PRODUCAO` (`PRODUCAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `celulas_trab`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `celulas_trab` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(100) NOT NULL DEFAULT '',
  `TIPO` enum('I','E') NOT NULL DEFAULT 'I' COMMENT 'I = Interno, E = Externo',
  `CALENDARIO` int(11) NOT NULL DEFAULT '0',
  `TEMPO_CELULA` time NOT NULL DEFAULT '00:00:00',
  `INFORMAR_PERDA` enum('S','N') DEFAULT 'S',
  `TIPO_TEMPO` enum('CONTINUO','UTIL') NOT NULL DEFAULT 'CONTINUO',
  `DISPOSITIVO` enum('S','N') NOT NULL DEFAULT 'N',
  `DISPOSITIVO_TIPO` enum('IP','SERIAL') NOT NULL DEFAULT 'IP',
  `DISPOSITIVO_ENDERECO` varchar(50) DEFAULT NULL,
  `DISPOSITIVO_PORTA` varchar(5) DEFAULT NULL,
  `ESTOQUE_ID` int(10) DEFAULT NULL,
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo (SAX Web)',
  `IMPRESSORA_LINGUAGEM` enum('ZPL','ESCPOS','PPLA') DEFAULT 'ZPL',
  `IMPRESSORA_TIPO` enum('LOCAL','IP','API') DEFAULT NULL,
  `IMPRESSORA_ENDERECO` varchar(100) DEFAULT NULL COMMENT 'Endereco da impressora (IP ou nome da impressora local)',
  `DEPARTAMENTO_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'Departamento do SAX (departamento.ID); 0 = sem departamento',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_CELULAS_TRAB_CALENDARIO` (`CALENDARIO`),
  KEY `IDX_CELULAS_TRAB_DEPARTAMENTO` (`DEPARTAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Células de Trabalho';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `conjunto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `conjunto` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `REF_CONJUNTO` varchar(100) NOT NULL DEFAULT '',
  `GABARITO` varchar(100) DEFAULT NULL,
  `OBS` varchar(255) DEFAULT NULL,
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo (SAX Web)',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `etiquetas_producoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `etiquetas_producoes` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUCOES_ID` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE_ETIQUETAS` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE_ETIQUETAS_IMPRESSAS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ferramentas`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ferramentas` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO` int(10) DEFAULT '0',
  `VIDA_UTIL` float(5,2) NOT NULL DEFAULT '0.00',
  `TIPO_VIDA` varchar(100) DEFAULT 'HORAS' COMMENT 'MINUTOS, HORAS, DIAS MESES',
  `DT_AQUISICAO` date DEFAULT '0000-00-00',
  `VIDA_ACUMULATIVA` varchar(100) DEFAULT NULL,
  `CUSTO_HORA` float(14,4) NOT NULL DEFAULT '0.0000',
  `REFERENCIA` varchar(100) DEFAULT NULL,
  `QUANTIDADE` float(10,4) NOT NULL DEFAULT '0.0000',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo (SAX Web)',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fila_impressao_etiqueta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fila_impressao_etiqueta` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `SERVICO` varchar(100) NOT NULL COMMENT 'Nome do serviço de impressão (celulas_trab.IMPRESSORA_ENDERECO com tipo API)',
  `CELULA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Célula de trabalho do usuário (celulas_trab.CODIGO)',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem pediu a impressão (publico.cad_vend.CODIGO)',
  `LINGUAGEM` varchar(10) NOT NULL DEFAULT 'ZPL' COMMENT 'ZPL ou ESCPOS',
  `COD_BARRAS` varchar(60) NOT NULL DEFAULT '',
  `PRODUTO` varchar(200) NOT NULL DEFAULT '',
  `PRODUCAO` varchar(60) NOT NULL DEFAULT '',
  `CLIENTE` varchar(200) NOT NULL DEFAULT '',
  `OPERACAO` varchar(80) NOT NULL DEFAULT '',
  `COPIAS` int(10) NOT NULL DEFAULT '1',
  `COMANDOS` mediumblob NOT NULL COMMENT 'Bytes prontos para a impressora (ZPL ou ESC/POS)',
  `STATUS` char(1) NOT NULL DEFAULT 'P' COMMENT 'P pendente, E entregue ao agente, I impresso, X erro',
  `TENTATIVAS` int(10) NOT NULL DEFAULT '0',
  `LOTE` varchar(40) DEFAULT NULL COMMENT 'Identificador da entrega ao agente',
  `DATA_CRIACAO` datetime NOT NULL,
  `DATA_ENTREGA` datetime DEFAULT NULL,
  `DATA_CONFIRMACAO` datetime DEFAULT NULL,
  `ERRO` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_FILA_ETIQ_SERVICO` (`SERVICO`,`STATUS`,`ID`),
  KEY `IDX_FILA_ETIQ_LOTE` (`LOTE`),
  KEY `IDX_FILA_ETIQ_DATA` (`DATA_CRIACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Fila de etiquetas para o agente de impressão (impressora tipo API)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `horario`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `horario` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `Descricao` varchar(150) NOT NULL DEFAULT '',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo (SAX Web)',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `horariodomingo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `horariodomingo` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `ENTRADA1` time DEFAULT NULL,
  `SAIDA1` time DEFAULT NULL,
  `ENTRADA2` time DEFAULT NULL,
  `SAIDA2` time DEFAULT NULL,
  `ENTRADA3` time DEFAULT NULL,
  `SAIDA3` time DEFAULT NULL,
  `ENTINTERVALO1` time DEFAULT NULL,
  `SAIINTERVALO1` time DEFAULT NULL,
  `ENTINTERVALO2` time DEFAULT NULL,
  `SAIINTERVALO2` time DEFAULT NULL,
  `ENTINTERVALO3` time DEFAULT NULL,
  `SAIINTERVALO3` time DEFAULT NULL,
  `CODIGODOM` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_HORARIODOMINGO` (`CODIGODOM`),
  KEY `CODIGODOM` (`CODIGODOM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `horarioquarta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `horarioquarta` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `ENTRADA1` time DEFAULT NULL,
  `SAIDA1` time DEFAULT NULL,
  `ENTRADA2` time DEFAULT NULL,
  `SAIDA2` time DEFAULT NULL,
  `ENTRADA3` time DEFAULT NULL,
  `SAIDA3` time DEFAULT NULL,
  `ENTINTERVALO1` time DEFAULT NULL,
  `SAIINTERVALO1` time DEFAULT NULL,
  `ENTINTERVALO2` time DEFAULT NULL,
  `SAIINTERVALO2` time DEFAULT NULL,
  `ENTINTERVALO3` time DEFAULT NULL,
  `SAIINTERVALO3` time DEFAULT NULL,
  `CODIGOQUAR` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_HORARIOQUARTA` (`CODIGOQUAR`),
  KEY `CODIGOQUAR` (`CODIGOQUAR`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `horarioquinta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `horarioquinta` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `ENTRADA1` time DEFAULT NULL,
  `SAIDA1` time DEFAULT NULL,
  `ENTRADA2` time DEFAULT NULL,
  `SAIDA2` time DEFAULT NULL,
  `ENTRADA3` time DEFAULT NULL,
  `SAIDA3` time DEFAULT NULL,
  `ENTINTERVALO1` time DEFAULT NULL,
  `SAIINTERVALO1` time DEFAULT NULL,
  `ENTINTERVALO2` time DEFAULT NULL,
  `SAIINTERVALO2` time DEFAULT NULL,
  `ENTINTERVALO3` time DEFAULT NULL,
  `SAIINTERVALO3` time DEFAULT NULL,
  `CODIGOQUI` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_HORARIOQUINTA` (`CODIGOQUI`),
  KEY `CODIGOQUIN` (`CODIGOQUI`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `horariosabado`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `horariosabado` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `ENTRADA1` time DEFAULT NULL,
  `SAIDA1` time DEFAULT NULL,
  `ENTRADA2` time DEFAULT NULL,
  `SAIDA2` time DEFAULT NULL,
  `ENTRADA3` time DEFAULT NULL,
  `SAIDA3` time DEFAULT NULL,
  `ENTINTERVALO1` time DEFAULT NULL,
  `SAIINTERVALO1` time DEFAULT NULL,
  `ENTINTERVALO2` time DEFAULT NULL,
  `SAIINTERVALO2` time DEFAULT NULL,
  `ENTINTERVALO3` time DEFAULT NULL,
  `SAIINTERVALO3` time DEFAULT NULL,
  `CODIGOSAB` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_HORARIOSABADO` (`CODIGOSAB`),
  KEY `CODIGOSAB` (`CODIGOSAB`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `horariosegunda`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `horariosegunda` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `ENTRADA1` time DEFAULT NULL,
  `SAIDA1` time DEFAULT NULL,
  `ENTRADA2` time DEFAULT NULL,
  `SAIDA2` time DEFAULT NULL,
  `ENTRADA3` time DEFAULT NULL,
  `SAIDA3` time DEFAULT NULL,
  `ENTINTERVALO1` time DEFAULT NULL,
  `SAIINTERVALO1` time DEFAULT NULL,
  `ENTINTERVALO2` time DEFAULT NULL,
  `SAIINTERVALO2` time DEFAULT NULL,
  `ENTINTERVALO3` time DEFAULT NULL,
  `SAIINTERVALO3` time DEFAULT NULL,
  `CODIGOSEG` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_HORARIOSEGUNDA` (`CODIGOSEG`),
  KEY `CODIGOSEG` (`CODIGOSEG`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `horariosexta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `horariosexta` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `ENTRADA1` time DEFAULT NULL,
  `SAIDA1` time DEFAULT NULL,
  `ENTRADA2` time DEFAULT NULL,
  `SAIDA2` time DEFAULT NULL,
  `ENTRADA3` time DEFAULT NULL,
  `SAIDA3` time DEFAULT NULL,
  `ENTINTERVALO1` time DEFAULT NULL,
  `SAIINTERVALO1` time DEFAULT NULL,
  `ENTINTERVALO2` time DEFAULT NULL,
  `SAIINTERVALO2` time DEFAULT NULL,
  `ENTINTERVALO3` time DEFAULT NULL,
  `SAIINTERVALO3` time DEFAULT NULL,
  `CODIGOSEX` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_HORARIOSEXTA` (`CODIGOSEX`),
  KEY `CODIGOSEX` (`CODIGOSEX`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `horarioterca`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `horarioterca` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `ENTRADA1` time DEFAULT NULL,
  `SAIDA1` time DEFAULT NULL,
  `ENTRADA2` time DEFAULT NULL,
  `SAIDA2` time DEFAULT NULL,
  `ENTRADA3` time DEFAULT NULL,
  `SAIDA3` time DEFAULT NULL,
  `ENTINTERVALO1` time DEFAULT NULL,
  `SAIINTERVALO1` time DEFAULT NULL,
  `ENTINTERVALO2` time DEFAULT NULL,
  `SAIINTERVALO2` time DEFAULT NULL,
  `ENTINTERVALO3` time DEFAULT NULL,
  `SAIINTERVALO3` time DEFAULT NULL,
  `CODIGOTER` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_HORARIOTERCA` (`CODIGOTER`),
  KEY `CODIGOTER` (`CODIGOTER`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `import_estrutura`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `import_estrutura` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `PEDIDO_ID` varchar(50) NOT NULL,
  `PRODUTO_ID` varchar(50) NOT NULL,
  `DATA_IMPORTACAO` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itemconjunto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itemconjunto` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CONJUNTO` int(11) NOT NULL DEFAULT '0',
  `COD_PROD` int(11) NOT NULL DEFAULT '0',
  `QTDE_TOTAL` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `CONJUNTO` (`CONJUNTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itemoperacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itemoperacao` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `OPERACAO` int(10) DEFAULT NULL,
  `TEMPO_PREV` varchar(50) DEFAULT '',
  `COD_RECURSO` int(11) NOT NULL DEFAULT '0',
  `COD_CELULA_TER` int(11) NOT NULL DEFAULT '0',
  `CEL_TER` enum('C','T') NOT NULL DEFAULT 'C' COMMENT 'C = Celula de Trabalho; T = Terceiro',
  `SETUP` varchar(10) DEFAULT '',
  `LOTE_PADRAO` decimal(10,5) DEFAULT NULL,
  `FERRAMENTA` int(11) DEFAULT NULL,
  `FERRAMENTA_TIPO` enum('F','C') NOT NULL DEFAULT 'F' COMMENT 'F = ferramenta; C = conjunto (código em FERRAMENTA)',
  `DESCRICAO` varchar(100) DEFAULT NULL,
  `TIPO_LINHA` varchar(50) DEFAULT NULL,
  `LINHA_PRODUCAO` varchar(50) DEFAULT NULL,
  `TEMPO_PADRAO` time DEFAULT NULL,
  `SEQUENCIA` int(11) NOT NULL DEFAULT '0',
  `SOBREPOSICAO` varchar(3) NOT NULL DEFAULT '' COMMENT 'Sim ou Não',
  `TEMPO_SOBRE` varchar(50) DEFAULT NULL,
  `MODELO_LOTE` int(10) DEFAULT NULL COMMENT 'FK da tabela modelo_lote que define um roteiro modelo para as produções geradas por um lote de produção',
  PRIMARY KEY (`CODIGO`),
  KEY `FK_MODELO_LOTE` (`MODELO_LOTE`),
  KEY `IDX_ITEMOPERACAO_RECURSO` (`COD_RECURSO`),
  KEY `IDX_ITEMOPERACAO_CELULA` (`COD_CELULA_TER`),
  KEY `IDX_ITEMOPERACAO_FERRAMENTA` (`FERRAMENTA`),
  KEY `IDX_ITEMOPERACAO_OPERACAO` (`OPERACAO`,`SEQUENCIA`),
  CONSTRAINT `FK_MODELO_LOTE` FOREIGN KEY (`MODELO_LOTE`) REFERENCES `modelo_principal`.`modelo_lote` (`idmodelo`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `lote_producao_pedido`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `lote_producao_pedido` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LOTE` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_PEDIDO` int(10) NOT NULL DEFAULT '0',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `LOTE` (`LOTE`),
  KEY `PRODUCAO` (`LIG_ID_PEDIDO`),
  KEY `PRODUTO` (`PRODUTO`),
  KEY `ITEM` (`ITEM`),
  CONSTRAINT `FKLote` FOREIGN KEY (`LOTE`) REFERENCES `modelo_principal`.`lotes_producao` (`idlotes_producao`),
  CONSTRAINT `FKProduto` FOREIGN KEY (`PRODUTO`) REFERENCES `modelo_publico`.`cad_prod` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Lote Produção Pedido';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `maquinas`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `maquinas` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `CELULA_TRAB` int(11) DEFAULT NULL,
  `N_OPERACAO` int(11) DEFAULT NULL,
  `N_OPERADORES` int(11) DEFAULT NULL,
  `EXIGE_FERRAMENTA` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = SIM, N = NÃO',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo (SAX Web)',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=DYNAMIC COMMENT='Máquinas e Equipamentos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `maquinas_conjunto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `maquinas_conjunto` (
  `ID_MAQUINA_CONJUNTO` int(11) NOT NULL AUTO_INCREMENT,
  `ID_CONJUNTO` int(10) DEFAULT NULL,
  `ID_MAQUINA` int(10) DEFAULT NULL,
  `PRIORIDADE` int(11) DEFAULT NULL,
  PRIMARY KEY (`ID_MAQUINA_CONJUNTO`),
  KEY `IDX_MAQCONJ_MAQUINA` (`ID_MAQUINA`),
  KEY `IDX_MAQCONJ_CONJUNTO` (`ID_CONJUNTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `maquinas_ferramentas`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `maquinas_ferramentas` (
  `ID_MAQUINA_FERRAMENTA` int(11) NOT NULL AUTO_INCREMENT,
  `ID_FERRAMENTA` int(10) DEFAULT NULL,
  `ID_MAQUINA` int(10) DEFAULT NULL,
  `PRIORIDADE` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID_MAQUINA_FERRAMENTA`),
  KEY `IDX_MAQFER_MAQUINA` (`ID_MAQUINA`),
  KEY `IDX_MAQFER_FERRAMENTA` (`ID_FERRAMENTA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `motivo_parada`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `motivo_parada` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `motivo_perda`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `motivo_perda` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo (SAX Web)',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `oper_suboper`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `oper_suboper` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `OPERACAO` int(11) NOT NULL DEFAULT '0',
  `SUBOPERACAO` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='tabela intermediaria da operacao com a suboperacao';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `operacao_producao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `operacao_producao` (
  `Id` int(11) NOT NULL AUTO_INCREMENT,
  `PRODUCAO` int(11) NOT NULL DEFAULT '0',
  `COD_BARRAS` varchar(80) DEFAULT '0000000000000',
  `SEQUENCIA` int(11) NOT NULL DEFAULT '0',
  `CODIGO_OP` int(11) NOT NULL DEFAULT '0',
  `OPERACAO` int(10) NOT NULL DEFAULT '0',
  `TEMPO_PREV` varchar(50) DEFAULT NULL,
  `COD_RECURSO` int(11) NOT NULL DEFAULT '0',
  `COD_CELULA_TER` int(11) DEFAULT NULL,
  `SETUP` varchar(10) DEFAULT NULL,
  `LOTE_PADRAO` decimal(10,5) DEFAULT NULL,
  `FERRAMENTA` int(11) DEFAULT NULL,
  `FERRAMENTA_TIPO` enum('F','C') NOT NULL DEFAULT 'F' COMMENT 'F = ferramenta; C = conjunto (código em FERRAMENTA)',
  `DESCRICAO` varchar(100) DEFAULT NULL,
  `TIPO_LINHA` varchar(50) DEFAULT NULL,
  `LINHA_PRODUCAO` varchar(50) DEFAULT NULL,
  `TEMPO_PADRAO` time DEFAULT NULL,
  `SOBREPOSICAO` varchar(3) NOT NULL DEFAULT 'SIM',
  `TEMPO_SOBRE` varchar(50) DEFAULT NULL,
  `SITUACAO` varchar(15) NOT NULL DEFAULT 'NÃO INICIADA' COMMENT 'Situação da operação',
  `id_lote_producao_operacao` int(10) DEFAULT NULL COMMENT 'Chave estrangeira que vincula uma operação a um lote de produção para fins de apontamento',
  `DATA_INICIO` datetime DEFAULT NULL,
  `DATA_FIM` datetime DEFAULT NULL,
  PRIMARY KEY (`Id`),
  KEY `IDX_PRODUCAO` (`PRODUCAO`),
  KEY `IDX_OPERACAO` (`OPERACAO`),
  KEY `IDX_CODIGO_OP` (`CODIGO_OP`),
  KEY `IDX_COD_RECURSO` (`COD_RECURSO`),
  KEY `IDX_COD_CELULA_TER` (`COD_CELULA_TER`),
  KEY `fk_id_lote_operacao` (`id_lote_producao_operacao`),
  CONSTRAINT `fk_id_lote_operacao` FOREIGN KEY (`id_lote_producao_operacao`) REFERENCES `modelo_principal`.`lotes_producao_operacao` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `operacoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `operacoes` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_PRODUTO` int(11) NOT NULL DEFAULT '0',
  `GRUPO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Grupo de produtos (publico.cad_pgru) do roteiro de grupo, 0 = roteiro do produto (COD_PRODUTO)',
  `ROTEIRO` int(11) NOT NULL DEFAULT '0',
  `SETOR` int(11) DEFAULT NULL COMMENT 'FK da tabela setores para que as operações tenham a saida de estoque do setor aqui indicado',
  PRIMARY KEY (`CODIGO`),
  KEY `FK_SETOR_OPERACOES` (`SETOR`),
  KEY `IDX_OPERACOES_PRODUTO_ROTEIRO` (`COD_PRODUTO`,`ROTEIRO`),
  KEY `IDX_OPERACOES_GRUPO_ROTEIRO` (`GRUPO_ID`,`ROTEIRO`),
  CONSTRAINT `FK_SETOR_OPERACOES` FOREIGN KEY (`SETOR`) REFERENCES `modelo_principal`.`setores` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Processos de Produção';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `operadores`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `operadores` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(150) NOT NULL DEFAULT '',
  `STATUS` enum('A','I') NOT NULL DEFAULT 'A' COMMENT 'A = Ativo, I = Inativo',
  `OPERADOR` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `parada_maquina`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `parada_maquina` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `COD_RECURSO` int(11) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(150) NOT NULL DEFAULT '',
  `MAQUINAPAR` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `MAQUINAREC` (`MAQUINAPAR`),
  CONSTRAINT `MAQUINA` FOREIGN KEY (`MAQUINAPAR`) REFERENCES `maquinas` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ped_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ped_prod` (
  `PRODUCAO` int(10) NOT NULL DEFAULT '0',
  `PEDIDO` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) DEFAULT NULL,
  `AMBIENTE_ID` int(10) DEFAULT NULL,
  `CONTATO_ID` int(10) DEFAULT NULL,
  `QUANTIDADE` decimal(16,7) DEFAULT NULL,
  KEY `IDX_PED_PROD_PRODUCAO` (`PRODUCAO`),
  KEY `IDX_PED_PROD_PEDIDO` (`PEDIDO`),
  KEY `IDX_PED_PROD_AMBIENTE` (`AMBIENTE_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Contratos/Pedidos de Venda associados à Produção';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `producoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `producoes` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `LOTE` varchar(20) NOT NULL DEFAULT '',
  `INICIO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `PREVISAO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `URGENTE` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = Sim; N = Não',
  `OBSERVACOES` text NOT NULL,
  `SITUACAO` enum('A','E') NOT NULL DEFAULT 'A' COMMENT 'A = Aberta; E = Encerrada',
  `TERMINO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `COD_PRODUCAO` varchar(7) NOT NULL DEFAULT '',
  `usuario_inspecao` varchar(55) DEFAULT NULL,
  `data_inspecao` date DEFAULT NULL,
  `obs_inspecao` varchar(1024) DEFAULT '',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `LOTE_PRODUCAO` int(11) DEFAULT NULL COMMENT 'FK da tabela lotes_producao informa se a OP refere-se a um lote',
  `referencia` int(10) DEFAULT NULL COMMENT 'Referencia do produto produzido',
  `SETOR_PRODUTO_ACABADO_ID` int(10) DEFAULT NULL,
  `PRODUCAO_USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Usuario responsavel pela produção',
  `TAG` varchar(30) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_PRODUTO` (`PRODUTO`),
  KEY `FK_LOTE_OP` (`LOTE_PRODUCAO`),
  KEY `fk_referencia_producao` (`referencia`),
  KEY `TAG` (`TAG`),
  KEY `IDX_PRODUCOES_FILIAL` (`FILIAL`),
  KEY `IDX_PRODUCOES_USUARIO` (`PRODUCAO_USUARIO_ID`),
  KEY `IDX_PRODUCOES_SITUACAO_INICIO` (`SITUACAO`,`INICIO`),
  KEY `IDX_PRODUCOES_COD_PRODUCAO` (`COD_PRODUCAO`),
  CONSTRAINT `FK_LOTE_OP` FOREIGN KEY (`LOTE_PRODUCAO`) REFERENCES `modelo_principal`.`lotes_producao` (`idlotes_producao`),
  CONSTRAINT `fk_referencia_producao` FOREIGN KEY (`referencia`) REFERENCES `modelo_publico`.`cad_prod_referencia` (`COD_PROD_REFERENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Produções';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `recursos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `recursos` (
  `CODIGO` bigint(1) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(100) DEFAULT NULL,
  `CALENDARIO` int(11) NOT NULL DEFAULT '0',
  `TIPO` enum('O','M') NOT NULL DEFAULT 'O' COMMENT 'O = Operador; M = Maquina;',
  `COD_TIPO` int(11) NOT NULL DEFAULT '0',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo (SAX Web)',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_RECURSOS_TIPO` (`TIPO`,`COD_TIPO`),
  KEY `IDX_RECURSOS_CALENDARIO` (`CALENDARIO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=DYNAMIC;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `suboperacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `suboperacao` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(150) NOT NULL DEFAULT '',
  `FERRA_CONJUNTO` int(11) DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;


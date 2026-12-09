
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
DROP TABLE IF EXISTS `ambientes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ambientes` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo ID',
  `DESCRICAO` varchar(200) NOT NULL DEFAULT '' COMMENT 'Descricao do ambiente',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `SETOR_ESTOQUE_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cadastro de ambientes de uma obra';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `anuncio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `anuncio` (
  `ID_ANUNCIO` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_TEMPLETE` int(11) DEFAULT NULL,
  `DT_CADASTRO` date DEFAULT NULL,
  `DESCRICAO` varchar(50) DEFAULT NULL,
  `STATUS` smallint(1) DEFAULT NULL,
  PRIMARY KEY (`ID_ANUNCIO`),
  KEY `FK_LIG_ID_TEMPLETE` (`LIG_ID_TEMPLETE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `assoc_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `assoc_prod` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `PROD_ASSOCIADO` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ASSOCPROD` (`PRODUTO`,`PROD_ASSOCIADO`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Tabela de associação de produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `assoc_vend`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `assoc_vend` (
  `VENDEDOR` int(10) NOT NULL DEFAULT '0',
  `ASSOCIADO` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ASSOCVEND` (`VENDEDOR`,`ASSOCIADO`) USING BTREE,
  KEY `VENDEDOR` (`VENDEDOR`),
  CONSTRAINT `assoc_vend_ibfk_1` FOREIGN KEY (`VENDEDOR`) REFERENCES `cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Associações entre Vendedores/Indicações';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `autor_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `autor_prod` (
  `AUTOR` int(10) NOT NULL DEFAULT '0',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `SEQ` bigint(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_AUTORPROD` (`AUTOR`,`PRODUTO`) USING BTREE,
  KEY `IDX_PRODUTO` (`PRODUTO`),
  KEY `IDX_AUTOR` (`AUTOR`),
  KEY `IDX_SEQ` (`SEQ`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Produtos do Autor';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `autores`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `autores` (
  `CODIGO` bigint(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(100) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `NOME` (`NOME`),
  KEY `IDX_CODIGO` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Autores de Livros';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `autores_edicao_produto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `autores_edicao_produto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `AUTOR_ID` int(10) NOT NULL DEFAULT '0',
  `COMISSAO` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Percentual de comissao',
  PRIMARY KEY (`ID`),
  KEY `FK_AUTORES_EDICAO_PRODUTO` (`PRODUTO_ID`),
  KEY `FK_PRODUTO_EDICAO_AUTOR` (`AUTOR_ID`),
  CONSTRAINT `FK_AUTORES_EDICAO_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_PRODUTO_EDICAO_AUTOR` FOREIGN KEY (`AUTOR_ID`) REFERENCES `cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `bancos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `bancos` (
  `CODIGO` char(5) NOT NULL DEFAULT '',
  `NOME` varchar(100) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `ISPB` char(8) NOT NULL DEFAULT '' COMMENT 'Código ISPB do banco no Banco Central (PIX por dados bancários)',
  PRIMARY KEY (`CODIGO`),
  KEY `NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Bancos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `beneficio_fiscal_produto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `beneficio_fiscal_produto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CODIGO_BENEFICIO_FISCAL` varchar(10) DEFAULT NULL,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `CST_00` enum('S','N') DEFAULT 'N',
  `CST_10` enum('S','N') DEFAULT 'N',
  `CST_20` enum('S','N') DEFAULT 'N',
  `CST_30` enum('S','N') DEFAULT 'N',
  `CST_40` enum('S','N') DEFAULT 'N',
  `CST_41` enum('S','N') DEFAULT 'N',
  `CST_50` enum('S','N') DEFAULT 'N',
  `CST_51` enum('S','N') DEFAULT 'N',
  `CST_60` enum('S','N') DEFAULT 'N',
  `CST_70` enum('S','N') DEFAULT 'N',
  `CST_90` enum('S','N') DEFAULT 'N',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '1',
  `CST_61` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_BENEFICIO_FISCAL_PRODUTO` (`CODIGO_BENEFICIO_FISCAL`,`PRODUTO_ID`,`EMPRESA_ID`),
  KEY `FK_BENEFICIO_FISCAL_FILIAL` (`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_anp`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_anp` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CODIGO_ANP` int(11) NOT NULL DEFAULT '0' COMMENT 'Código na tabela ANP (AGÊNCIA NACIONAL DO PETRÓLEO, GÁS NATURAL E BIOCOMBUSTÍVEIS)',
  `DESCRICAO` varchar(255) DEFAULT NULL COMMENT 'Descrição na tabela ANP (AGÊNCIA NACIONAL DO PETRÓLEO, GÁS NATURAL E BIOCOMBUSTÍVEIS)',
  `INDICADOR_ORIGEM_COMBUSTIVEL` enum('S','N') DEFAULT 'S',
  PRIMARY KEY (`ID`),
  KEY `CODIGO_ANP` (`CODIGO_ANP`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tabela de Códigos de Produto da ANP (Combustíveis)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_ativ`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_ativ` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CNAE` char(9) NOT NULL DEFAULT '0000-0/00' COMMENT 'Subclasse do C.N.A.E.',
  `NOME` varchar(200) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativa, N = Inativa (SAX Web)',
  PRIMARY KEY (`CODIGO`),
  KEY `NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Atividades/Profissões';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_categ`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_categ` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `DATA_CADASTRO` date DEFAULT NULL,
  `DATA_ULTIMA_ALTERACAO` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `ANYMARKET_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_cest`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_cest` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CEST` varchar(7) NOT NULL,
  `NCM` varchar(8) DEFAULT NULL,
  `DESCRICAO` varchar(512) DEFAULT NULL,
  `ID_CLASSFISCAL` int(10) NOT NULL DEFAULT '0' COMMENT 'codigo ID class_fiscal',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_clie`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_clie` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_SITE` int(10) NOT NULL DEFAULT '0',
  `FIS_JUR` char(1) NOT NULL DEFAULT '',
  `NOME` varchar(100) NOT NULL DEFAULT '',
  `APELIDO` varchar(100) NOT NULL DEFAULT '',
  `CPF` varchar(20) NOT NULL DEFAULT '',
  `RG` varchar(20) NOT NULL DEFAULT '',
  `SUFRAMA` char(9) NOT NULL DEFAULT '',
  `ATAC_VAREJO` enum('A','V') NOT NULL DEFAULT 'V' COMMENT 'A = Cliente atacadista; V = Cliente Varejista',
  `CMC` varchar(15) NOT NULL DEFAULT '' COMMENT 'Inscrição Municipal',
  `CONTRIB` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `ATIV_EMPR` enum('D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT 'U' COMMENT 'D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `DATA_NASC` date NOT NULL DEFAULT '0000-00-00',
  `SITE` varchar(50) NOT NULL DEFAULT '' COMMENT 'Site do cliente',
  `EMAIL_FISCAL` text,
  `ENDERECO` varchar(100) NOT NULL DEFAULT '',
  `NUMERO` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO` varchar(255) NOT NULL DEFAULT '',
  `BAIRRO` varchar(100) NOT NULL DEFAULT '',
  `CEP` char(9) NOT NULL DEFAULT '00000-000',
  `CIDADE` varchar(50) NOT NULL DEFAULT '',
  `ESTADO` char(2) NOT NULL DEFAULT '',
  `PAIS` char(4) NOT NULL DEFAULT '1058',
  `TELEFONE_COM` varchar(15) DEFAULT '' COMMENT 'Comercial',
  `TELEFONE_RES` varchar(15) DEFAULT '' COMMENT 'Residencial',
  `CELULAR` varchar(15) DEFAULT '',
  `TOLLFREE` varchar(15) DEFAULT NULL,
  `EMAIL` text,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_RECAD` date NOT NULL DEFAULT '0000-00-00',
  `VENDEDOR` int(10) NOT NULL DEFAULT '0',
  `REDE_GRUPO` int(10) NOT NULL DEFAULT '0',
  `OBSERVACOES` blob NOT NULL,
  `TIPO_REC` int(10) NOT NULL DEFAULT '0',
  `TRANSPORTADORA` int(10) NOT NULL DEFAULT '0',
  `ENDERECO_C` varchar(100) NOT NULL DEFAULT '',
  `NUMERO_C` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO_C` varchar(255) NOT NULL DEFAULT '',
  `BAIRRO_C` varchar(100) NOT NULL DEFAULT '',
  `CIDADE_C` varchar(50) NOT NULL DEFAULT '',
  `ESTADO_C` char(2) NOT NULL DEFAULT '',
  `PAIS_C` char(4) NOT NULL DEFAULT '1058',
  `CEP_C` char(9) NOT NULL DEFAULT '00000-000',
  `EMAIL_C` text,
  `ENDERECO_E` varchar(100) NOT NULL DEFAULT '',
  `NUMERO_E` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO_E` varchar(255) NOT NULL DEFAULT '',
  `BAIRRO_E` varchar(100) NOT NULL DEFAULT '',
  `CIDADE_E` varchar(50) NOT NULL DEFAULT '',
  `ESTADO_E` char(2) NOT NULL DEFAULT '',
  `PAIS_E` char(4) NOT NULL DEFAULT '1058',
  `CEP_E` char(9) NOT NULL DEFAULT '00000-000',
  `EMAIL_E` text,
  `CREDITO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `MIDIA` enum('','E','N','I','J','L','O','P','R','V','T') NOT NULL DEFAULT '' COMMENT '_ = (Outro); E = E-mail; N = Indicação; I = Indicação; J = Jornal; L = Lista Telefônica; O = Outdoor/Banner; P = Panfleto; R = Rádio; V = Revista; T = Televisão',
  `LOCAL_TRABALHO` varchar(50) NOT NULL DEFAULT '',
  `CARGO` varchar(20) NOT NULL DEFAULT '',
  `SALARIO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TEMPO_SERVICO` varchar(20) NOT NULL DEFAULT '',
  `RAMAL` varchar(10) NOT NULL DEFAULT '',
  `ESTADO_CIVIL` char(1) NOT NULL DEFAULT 'S',
  `SEXO` char(1) NOT NULL DEFAULT '',
  `RESIDENCIA` char(1) NOT NULL DEFAULT '',
  `CONJUGE` varchar(50) NOT NULL DEFAULT '',
  `CPF_CONJUGE` varchar(20) NOT NULL DEFAULT '',
  `RG_CONJUGE` varchar(20) NOT NULL DEFAULT '',
  `LOCAL_TRABALHO_CONJUGE` varchar(50) NOT NULL DEFAULT '',
  `DATA_CONTRATACAO_CONJUGE` date NOT NULL DEFAULT '0000-00-00',
  `CEP_CONJUGE` char(9) NOT NULL DEFAULT '00000-000',
  `ENDERECO_CONJUGE` varchar(100) NOT NULL DEFAULT '',
  `NUMERO_CONJUGE` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO_CONJUGE` varchar(150) NOT NULL DEFAULT '',
  `BAIRRO_CONJUGE` varchar(100) NOT NULL DEFAULT '',
  `CIDADE_CONJUGE` varchar(50) NOT NULL DEFAULT '',
  `ESTADO_CONJUGE` char(2) NOT NULL DEFAULT '',
  `PAIS_CONJUGE` char(4) NOT NULL DEFAULT '1058',
  `TELEFONE_COM_CONJUGE` varchar(15) NOT NULL DEFAULT '',
  `CARGO_CONJUGE` varchar(40) NOT NULL DEFAULT '',
  `SALARIO_CONJUGE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TELEFONE_FAX_CONJUGE` varchar(15) NOT NULL DEFAULT '',
  `DATA_NASC_CONJUGE` date NOT NULL DEFAULT '0000-00-00',
  `REGIME_BENS_CONJUGE` enum('P','U','S','A') DEFAULT 'P' COMMENT 'P=Comunhao Parcial; U=Comunhao Universal; S=Separacao total de bens; A=Participação final nos aquestos',
  `PAI` varchar(50) NOT NULL DEFAULT '',
  `MAE` varchar(50) NOT NULL DEFAULT '',
  `CEP_PAI_MAE` char(9) NOT NULL DEFAULT '00000-000' COMMENT 'CEP do Pai/Mãe',
  `ENDERECO_PAI_MAE` varchar(100) NOT NULL DEFAULT '',
  `NUMERO_PAI_MAE` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO_PAI_MAE` varchar(150) NOT NULL DEFAULT '',
  `BAIRRO_PAI_MAE` varchar(100) NOT NULL DEFAULT '',
  `CIDADE_PAI_MAE` varchar(50) NOT NULL DEFAULT '',
  `ESTADO_PAI_MAE` char(2) NOT NULL DEFAULT '',
  `PAIS_PAI_MAE` char(4) NOT NULL DEFAULT '1058',
  `TELEFONE_PAI_MAE` varchar(15) NOT NULL DEFAULT '',
  `RESTRICOES` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `NUM_CONSULTA` bigint(10) NOT NULL DEFAULT '0',
  `CONTABIL` varchar(50) NOT NULL DEFAULT '' COMMENT 'Contabilidade',
  `CONTABIL_TEL` varchar(15) DEFAULT '' COMMENT 'Contabilidade',
  `REF4` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Comercial (1)',
  `EMAIL4` varchar(50) NOT NULL DEFAULT '',
  `TOLLFREE4` varchar(15) DEFAULT NULL,
  `CONTATO4` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Comercial (1)',
  `TEL4` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (4)',
  `CLIENTE_DESDE4` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (1)',
  `FORMA_PGTO4` bigint(1) NOT NULL DEFAULT '0' COMMENT 'Referência Comercial (1)',
  `PONTUAL4` bigint(1) NOT NULL DEFAULT '0' COMMENT 'Referência Comercial (1)',
  `DATA_MAIOR_COMPRA4` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (1)',
  `VAL_MAIOR_COMPRA4` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Referência Comercial (1)',
  `DATA_ULT_COMPRA4` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (1)',
  `VAL_ULT_COMPRA4` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Referência Comercial (1)',
  `REF5` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Comercial (2)',
  `EMAIL5` varchar(50) NOT NULL DEFAULT '',
  `TOLLFREE5` varchar(15) DEFAULT NULL,
  `CONTATO5` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Comercial (2)',
  `TEL5` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (5)',
  `CLIENTE_DESDE5` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (2)',
  `FORMA_PGTO5` bigint(3) NOT NULL DEFAULT '0' COMMENT 'Referência Comercial (2)',
  `PONTUAL5` bigint(3) NOT NULL DEFAULT '0' COMMENT 'Referência Comercial (2)',
  `DATA_MAIOR_COMPRA5` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (2)',
  `VAL_MAIOR_COMPRA5` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Referência Comercial (2)',
  `DATA_ULT_COMPRA5` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (2)',
  `VAL_ULT_COMPRA5` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Referência Comercial (2)',
  `REF6` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Comercial (3)',
  `EMAIL6` varchar(50) NOT NULL DEFAULT '',
  `TOLLFREE6` varchar(15) DEFAULT NULL,
  `CONTATO6` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Comercial (3)',
  `TEL6` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (6)',
  `CLIENTE_DESDE6` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (3)',
  `FORMA_PGTO6` bigint(3) NOT NULL DEFAULT '0' COMMENT 'Referência Comercial (3)',
  `PONTUAL6` bigint(3) NOT NULL DEFAULT '0' COMMENT 'Referência Comercial (3)',
  `DATA_MAIOR_COMPRA6` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (3)',
  `VAL_MAIOR_COMPRA6` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Referência Comercial (3)',
  `DATA_ULT_COMPRA6` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Referência Comercial (3)',
  `VAL_ULT_COMPRA6` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Referência Comercial (3)',
  `REF1` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Pessoal (1)',
  `TEL1` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (1)',
  `REF2` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Pessoal (2)',
  `TEL2` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (2)',
  `REF3` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Pessoal (3)',
  `TEL3` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (3)',
  `BANCO7` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (1)',
  `AGENCIA7` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (1)',
  `CONTA7` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (1)',
  `REF7` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (1)',
  `TEL7` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (7)',
  `BANCO8` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (2)',
  `AGENCIA8` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (2)',
  `CONTA8` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (2)',
  `REF8` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (2)',
  `TEL8` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (8)',
  `BANCO9` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (3)',
  `AGENCIA9` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (3)',
  `CONTA9` varchar(20) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (3)',
  `REF9` varchar(50) NOT NULL DEFAULT '' COMMENT 'Referência Bancária (3)',
  `TEL9` varchar(15) DEFAULT '' COMMENT 'Referência Comercial (9)',
  `LIMITE_CREDITO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PRIMEIRA_COMPRA` date NOT NULL DEFAULT '0000-00-00',
  `VALOR_PRIM_COMPRA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ULTIMA_COMPRA` date NOT NULL DEFAULT '0000-00-00',
  `VALOR_ULT_COMPRA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `BLOQUEADO` char(1) NOT NULL DEFAULT 'N',
  `DIAS_BLOQUEIO` int(10) NOT NULL DEFAULT '0',
  `COD_TABELA` int(10) NOT NULL DEFAULT '0',
  `SERASA_ATUALIZADO` date NOT NULL DEFAULT '0000-00-00',
  `MONITORADO_ATE` date NOT NULL DEFAULT '0000-00-00',
  `PERC_PONTUAL` decimal(5,2) NOT NULL DEFAULT '0.00',
  `QTDE_PONTUAL` bigint(1) NOT NULL DEFAULT '0',
  `MAIOR_ACUMULO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DT_MAIOR_ACUMULO` date NOT NULL DEFAULT '0000-00-00',
  `EMPREST` decimal(10,2) NOT NULL DEFAULT '0.00',
  `BANCO_EMPREST` varchar(100) NOT NULL DEFAULT '',
  `QTDE_EMPREST` bigint(10) NOT NULL DEFAULT '0',
  `CHEQ_DEVOL_EMPRESA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `QTDE_CHEQ_DEVOL_EMPRESA` bigint(10) NOT NULL DEFAULT '0',
  `CHEQ_DEVOL_OUTROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `QTDE_CHEQ_DEVOL_OUTROS` bigint(10) NOT NULL DEFAULT '0',
  `PROTESTOS_EMPRESA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `QTDE_PROTESTOS_EMPRESA` bigint(10) NOT NULL DEFAULT '0',
  `PROTESTOS_OUTROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `QTDE_PROTESTOS_OUTROS` bigint(10) NOT NULL DEFAULT '0',
  `TITULOS_EMPRESA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `QTDE_TITULOS_EMPRESA` bigint(10) NOT NULL DEFAULT '0',
  `TITULOS_OUTROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `QTDE_TITULOS_OUTROS` int(10) NOT NULL DEFAULT '0',
  `HISTORICO` varchar(3000) DEFAULT '',
  `CONSUMIDOR_FINAL` char(1) NOT NULL DEFAULT 'S',
  `PERC_DESC` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PERC_ACRESC` decimal(10,2) NOT NULL DEFAULT '0.00',
  `SERIE` int(10) NOT NULL DEFAULT '0',
  `DIA_VENC` int(2) NOT NULL DEFAULT '1',
  `SENHA` varchar(50) NOT NULL DEFAULT '',
  `QUOTA_EMAIL` int(10) NOT NULL DEFAULT '0',
  `CORTESIA` char(1) NOT NULL DEFAULT 'N',
  `SITUACAO` int(11) DEFAULT '0',
  `BLOQ_MOTIVO` text,
  `DIA_VENC_PADRAO` int(2) NOT NULL DEFAULT '0',
  `COBRAR_ACRESC` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CRED_LIBERADO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CEP_T` varchar(9) NOT NULL DEFAULT '',
  `ENDERECO_T` varchar(40) NOT NULL DEFAULT '',
  `NUMERO_T` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO_T` varchar(255) NOT NULL DEFAULT '',
  `BAIRRO_T` varchar(100) NOT NULL DEFAULT '',
  `CIDADE_T` varchar(50) NOT NULL DEFAULT '',
  `ESTADO_T` char(2) NOT NULL DEFAULT '',
  `PAIS_T` char(4) NOT NULL DEFAULT '',
  `TELEFONE_T` varchar(15) NOT NULL DEFAULT '',
  `OBS_BANCARIA` blob NOT NULL COMMENT 'Observações bancárias',
  `OBS_COMERCIAL1` blob NOT NULL COMMENT 'Observações Comerciais (1)',
  `OBS_COMERCIAL2` blob NOT NULL COMMENT 'Observações Comerciais (2)',
  `OBS_COMERCIAL3` blob NOT NULL COMMENT 'Observações Comerciais (3)',
  `OBS_PESSOAL` blob NOT NULL COMMENT 'Observações Pessoais',
  `EXIGIR_CONTATO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Exigir contato nos Contratos/O.S/Orçamentos de venda',
  `VAL_FATOR` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Fator kg',
  `POTENCIAL_COMPRA` enum('0','20','40','60','80','100') DEFAULT NULL COMMENT 'Potencial de compra do cliente.',
  `DATA_ULT_CONTATO` date DEFAULT '0000-00-00' COMMENT 'Data do ultimo registro de contato',
  `CLIENTE_CONTATO` enum('S','N') DEFAULT 'N' COMMENT 'S = SIM, N= NÃO',
  `COD_CONTA` bigint(10) DEFAULT '0',
  `DATA_PROX_CONTATO` date DEFAULT NULL,
  `FRETE` enum('C','F','T','R','D','S','') DEFAULT NULL COMMENT 'C = Por conta do Emitente (C.I.F.); F = Por conta do Destinatário (F.O.B.); T = Por conta de Terceiros; R = Pelo Proprio Remetente; D = Pelo Proprio Destinatario; S = (Sem frete), ''''=nulo',
  `COD_CIDADE_IBGE` int(10) DEFAULT '0',
  `COD_CIDADE_IBGE_COB` int(10) DEFAULT '0',
  `COD_CIDADE_IBGE_ENT` int(10) DEFAULT '1058',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `DESTACAR` enum('N','S') DEFAULT 'N' COMMENT 'Destacar no site. N = Não, S = Sim',
  `LIG_ID_LEAD` int(10) DEFAULT NULL COMMENT 'Deve relacionar com a tabela crm_lead do BD principal | Modulo CRM',
  `LIG_ID_RAMO` int(11) DEFAULT NULL COMMENT 'Codigo ID do ramo, deve relacionar com a tabela banco_principal.ramos',
  `LIG_ID_PLANO_FINANCEIRO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo reduzido da conta no plano financeiro (CODIGO)',
  `REGIME_TRIBUT` enum('S','SE','N') NOT NULL DEFAULT 'N' COMMENT 'S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `TIPO_ASSINANTE` enum('CO','IN','RE','RU','OP','PS','MD','IG','OU') NOT NULL DEFAULT 'OU' COMMENT 'CO=Comercial; IN=Industrial; RE=Residencial/Pessoa Física; RU=Produtor Rural; OP=Órgão da administração pública estadual; PS=Prestador de serviço de telecomunicação; MD=Missões Diplomáticas, Repartições Consulares; IG=Igrejas e Templos de qualquer natureza; OU=Outros',
  `FORNECEDOR_COPIA_ID` int(10) DEFAULT NULL,
  `IMPORTACAO_ID` int(10) DEFAULT NULL,
  `INDICADOR_PRESENCA` int(1) NOT NULL DEFAULT '-1' COMMENT 'Indicador de Presença (pcNao, pcPresencial, pcInternet, pcTeleatendimento, pcEntregaDomicilio, pcPresencialForaEstabelecimento, pcOutros)',
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id do cliente no SAXWeb',
  `MAGENTO_ID` int(10) DEFAULT NULL,
  `DATA_ULT_ENVIO_CATALOGO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data envio do ultimo catalogo',
  `DESCRICAO_ADICIONAL` varchar(200) DEFAULT '',
  `DATA_HORA_RETORNO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00' COMMENT 'Data hora de retorno ao cliente',
  `RETORNO_CONCLUIDO` enum('S','N') NOT NULL DEFAULT 'N',
  `EXIBIR_PRECO_API_ECOMMERCE` enum('S','N') DEFAULT 'N',
  `RECEBE_CATALOGO` enum('S','N') NOT NULL DEFAULT 'N',
  `DATA_FALECIMENTO` date DEFAULT NULL,
  `FORNECEDOR_PADRAO_ID` int(10) DEFAULT NULL,
  `DATA_ATRIBUICAO_VENDEDOR` date DEFAULT NULL COMMENT 'Data da ultima atribuicao de vendedor',
  `MIDIA_CRM_ID` int(10) DEFAULT NULL,
  `CAMPANHA_CRM_ID` int(10) DEFAULT NULL,
  `EVENTO_CRM_ID` int(10) DEFAULT NULL,
  `UTILIZA_GESTAO_FOTOS` enum('S','N') DEFAULT 'N',
  `UTILIZA_DISTRIBUICAO_AUTOMATICA` enum('S','N') DEFAULT 'N',
  `ESTRANGEIRO` enum('S','N') DEFAULT 'N' COMMENT 'Cliente é estrangeiro?',
  `TRANSACAO_PADRAO_ID` int(10) DEFAULT NULL,
  `TIPO_RECEBIMENTO_PADRAO_ID` int(10) DEFAULT NULL,
  `FORMA_PAGAMENTO_PADRAO_ID` int(10) DEFAULT NULL,
  `EMPRESA_PADRAO_ID` int(10) DEFAULT NULL COMMENT 'Empresa padrao para Orcamento/Pedido/Ordem de Servico',
  `EXIGIR_CLIENTE_FINANCEIRO` enum('S','N') DEFAULT 'N',
  `RENOMEIA_ARQUIVOS` enum('S','N') DEFAULT 'N' COMMENT 'Renomeia arquivos, no upload de fotos Zangraf',
  `TIPO_UPLOAD` enum('RST','FTP') DEFAULT 'RST' COMMENT 'Tipo de envio de arquivos, no upload de fotos Zangraf',
  `CORRECAO_AUTOMATICA` enum('S','N') NOT NULL DEFAULT 'N',
  `EMAIL_APROVAR_NF_NFS` varchar(100) DEFAULT NULL COMMENT 'Limite maximo de 100 caracteres',
  `ID_EMPRESA_DEST` int(10) DEFAULT NULL,
  `HORA_INICIO_JANELA_ENTREGA` time DEFAULT NULL,
  `HORA_TERMINO_JANELA_ENTREGA` time DEFAULT NULL,
  `HELENA_ID` text,
  `PROJURIS_ID` int(10) DEFAULT NULL,
  `PERC_DESC_ADICIONAL_FINANCEIRO` decimal(5,2) DEFAULT NULL,
  `REPRESENTANTE_ID` int(10) DEFAULT NULL COMMENT 'Representante legal',
  `DEMANDER_ID` int(10) DEFAULT NULL,
  `NAO_RECEBER_WHATSAPP` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = o cliente pediu para nao receber mensagens por WhatsApp (respeitado pelo SAX Web)',
  PRIMARY KEY (`CODIGO`),
  KEY `VENDEDOR` (`VENDEDOR`),
  KEY `CPF` (`CPF`),
  KEY `LOCALIDADE` (`ESTADO`,`CIDADE`),
  KEY `COD_SITE` (`COD_SITE`),
  KEY `FIS_JUR` (`FIS_JUR`),
  KEY `ATAC_VAREJO` (`ATAC_VAREJO`),
  KEY `REDE_GRUPO` (`REDE_GRUPO`),
  KEY `FK_CLIENTE_FORNECEDOR_PADRAO` (`FORNECEDOR_PADRAO_ID`),
  KEY `APELIDO` (`APELIDO`,`CODIGO`,`COD_SITE`,`FIS_JUR`,`NOME`,`CPF`,`RG`,`SUFRAMA`,`ATAC_VAREJO`,`CMC`,`CONTRIB`,`ATIV_EMPR`,`DATA_NASC`,`SITE`,`ENDERECO`) USING BTREE,
  KEY `NOME` (`NOME`,`CMC`,`CONTRIB`,`ATIV_EMPR`,`DATA_NASC`,`SITE`,`ENDERECO`,`NUMERO`,`COMPLEMENTO`,`BAIRRO`) USING BTREE,
  KEY `IDX_CAD_CLIE_RAMO` (`LIG_ID_RAMO`),
  KEY `IDX_CAD_CLIE_SERIE` (`SERIE`),
  KEY `IDX_CAD_CLIE_PROJURIS` (`PROJURIS_ID`),
  KEY `IDX_CAD_CLIE_HELENA_ID` (`HELENA_ID`(40)),
  CONSTRAINT `FK_CLIENTE_FORNECEDOR_PADRAO` FOREIGN KEY (`FORNECEDOR_PADRAO_ID`) REFERENCES `cad_forn` (`CODIGO`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Clientes';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_clie_auditoria`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_clie_auditoria` (
  `ID_AUDITORIA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_CLIENTE` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do cliente',
  `LIG_ID_USUARIO` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do usuário',
  `REGISTRO` varchar(5) DEFAULT 'False' COMMENT 'Registro automatico = True | Registro manual = False',
  `STATUS` varchar(30) NOT NULL DEFAULT '' COMMENT 'Indica um status/tipo da mensagem gerada..',
  `MENSAGEM` text NOT NULL COMMENT 'Mensagem de auditagem, pode ser manual (usuário) ou automatico (sistema)',
  `DATA_REGISTRO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data do registro (current_date)',
  `HORA_REGISTRO` time NOT NULL DEFAULT '00:00:00',
  `DATA_ALTERACAO` date DEFAULT NULL,
  `EFETIVADO` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Contato efetivado',
  PRIMARY KEY (`ID_AUDITORIA`),
  KEY `IX_CLIENTE_AUDITORIA_CLIENTE` (`LIG_ID_CLIENTE`),
  KEY `IX_CLIENTE_AUDITORIA_USUARIO` (`LIG_ID_USUARIO`),
  CONSTRAINT `FK_CLIENTE_AUDITORIA_CLIENTE` FOREIGN KEY (`LIG_ID_CLIENTE`) REFERENCES `cad_clie` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CLIENTE_AUDITORIA_USUARIO` FOREIGN KEY (`LIG_ID_USUARIO`) REFERENCES `cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Histórico de observações do cliente';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_clie_prospect`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_clie_prospect` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_SITE` int(10) DEFAULT '0',
  `FIS_JUR` char(1) DEFAULT NULL,
  `NOME` varchar(100) DEFAULT NULL,
  `APELIDO` varchar(100) DEFAULT NULL,
  `CPF` varchar(20) DEFAULT NULL,
  `RG` varchar(20) DEFAULT NULL,
  `SUFRAMA` char(9) DEFAULT NULL,
  `ATAC_VAREJO` enum('A','V') DEFAULT 'V',
  `CMC` varchar(15) DEFAULT NULL,
  `CONTRIB` enum('N','S') DEFAULT 'N',
  `ATIV_EMPR` enum('D','I','O','M','E','F','P','R','U') DEFAULT 'U',
  `DATA_NASC` date DEFAULT '0000-00-00',
  `SITE` varchar(50) DEFAULT NULL,
  `EMAIL_FISCAL` varchar(100) DEFAULT NULL,
  `ENDERECO` varchar(100) DEFAULT NULL,
  `NUMERO` varchar(10) DEFAULT NULL,
  `COMPLEMENTO` varchar(100) DEFAULT NULL,
  `BAIRRO` varchar(100) DEFAULT NULL,
  `CEP` char(9) DEFAULT '00000-000',
  `CIDADE` varchar(50) DEFAULT NULL,
  `ESTADO` char(2) DEFAULT NULL,
  `PAIS` char(4) DEFAULT '1058',
  `TELEFONE_COM` varchar(15) DEFAULT NULL,
  `TELEFONE_RES` varchar(15) DEFAULT NULL,
  `CELULAR` varchar(15) DEFAULT NULL,
  `TOLLFREE` varchar(15) DEFAULT NULL,
  `EMAIL` varchar(100) DEFAULT NULL,
  `DATA_CADASTRO` date DEFAULT '0000-00-00',
  `DATA_RECAD` date DEFAULT '0000-00-00',
  `VENDEDOR` int(10) DEFAULT '0',
  `REDE_GRUPO` int(10) DEFAULT '0',
  `OBSERVACOES` blob,
  `FPAGAMENTO` int(10) DEFAULT '0',
  `TIPO_REC` int(10) DEFAULT '0',
  `TRANSPORTADORA` int(10) DEFAULT '0',
  `ENDERECO_C` varchar(100) DEFAULT NULL,
  `NUMERO_C` varchar(10) DEFAULT NULL,
  `COMPLEMENTO_C` varchar(100) DEFAULT NULL,
  `BAIRRO_C` varchar(100) DEFAULT NULL,
  `CIDADE_C` varchar(50) DEFAULT NULL,
  `ESTADO_C` char(2) DEFAULT NULL,
  `PAIS_C` char(4) DEFAULT '1058',
  `CEP_C` char(9) DEFAULT '00000-000',
  `EMAIL_C` varchar(100) DEFAULT NULL,
  `ENDERECO_E` varchar(100) DEFAULT NULL,
  `NUMERO_E` varchar(10) DEFAULT NULL,
  `COMPLEMENTO_E` varchar(100) DEFAULT NULL,
  `BAIRRO_E` varchar(100) DEFAULT NULL,
  `CIDADE_E` varchar(50) DEFAULT NULL,
  `ESTADO_E` char(2) DEFAULT NULL,
  `PAIS_E` char(4) DEFAULT '1058',
  `CEP_E` char(9) DEFAULT '00000-000',
  `EMAIL_E` varchar(100) DEFAULT NULL,
  `CREDITO` decimal(10,2) DEFAULT '0.00',
  `MIDIA` enum('','E','N','I','J','L','O','P','R','V','T') DEFAULT NULL,
  `LOCAL_TRABALHO` varchar(50) DEFAULT NULL,
  `CARGO` varchar(20) DEFAULT NULL,
  `SALARIO` decimal(10,2) DEFAULT '0.00',
  `TEMPO_SERVICO` varchar(20) DEFAULT NULL,
  `RAMAL` varchar(10) DEFAULT NULL,
  `ESTADO_CIVIL` char(1) DEFAULT 'S',
  `SEXO` char(1) DEFAULT NULL,
  `RESIDENCIA` char(1) DEFAULT NULL,
  `CONJUGE` varchar(50) DEFAULT NULL,
  `CPF_CONJUGE` varchar(20) DEFAULT NULL,
  `RG_CONJUGE` varchar(20) DEFAULT NULL,
  `LOCAL_TRABALHO_CONJUGE` varchar(50) DEFAULT NULL,
  `DATA_CONTRATACAO_CONJUGE` date DEFAULT '0000-00-00',
  `CEP_CONJUGE` char(9) DEFAULT '00000-000',
  `ENDERECO_CONJUGE` varchar(100) DEFAULT NULL,
  `NUMERO_CONJUGE` varchar(10) DEFAULT NULL,
  `COMPLEMENTO_CONJUGE` varchar(100) DEFAULT NULL,
  `BAIRRO_CONJUGE` varchar(100) DEFAULT NULL,
  `CIDADE_CONJUGE` varchar(50) DEFAULT NULL,
  `ESTADO_CONJUGE` char(2) DEFAULT NULL,
  `PAIS_CONJUGE` char(4) DEFAULT '1058',
  `TELEFONE_COM_CONJUGE` varchar(15) DEFAULT NULL,
  `CARGO_CONJUGE` varchar(40) DEFAULT NULL,
  `SALARIO_CONJUGE` decimal(10,2) DEFAULT '0.00',
  `TELEFONE_FAX_CONJUGE` varchar(15) DEFAULT NULL,
  `DATA_NASC_CONJUGE` date DEFAULT '0000-00-00',
  `PAI` varchar(50) DEFAULT NULL,
  `MAE` varchar(50) DEFAULT NULL,
  `CEP_PAI_MAE` char(9) DEFAULT '00000-000',
  `ENDERECO_PAI_MAE` varchar(100) DEFAULT NULL,
  `NUMERO_PAI_MAE` varchar(10) DEFAULT NULL,
  `COMPLEMENTO_PAI_MAE` varchar(100) DEFAULT NULL,
  `BAIRRO_PAI_MAE` varchar(100) DEFAULT NULL,
  `CIDADE_PAI_MAE` varchar(50) DEFAULT NULL,
  `ESTADO_PAI_MAE` char(2) DEFAULT NULL,
  `PAIS_PAI_MAE` char(4) DEFAULT '1058',
  `TELEFONE_PAI_MAE` varchar(15) DEFAULT NULL,
  `RESTRICOES` enum('N','S') DEFAULT 'N',
  `NUM_CONSULTA` bigint(10) DEFAULT '0',
  `CONTABIL` varchar(50) DEFAULT NULL,
  `CONTABIL_TEL` varchar(15) DEFAULT NULL,
  `REF4` varchar(50) DEFAULT NULL,
  `EMAIL4` varchar(50) DEFAULT NULL,
  `TOLLFREE4` varchar(15) DEFAULT NULL,
  `CONTATO4` varchar(50) DEFAULT NULL,
  `TEL4` varchar(15) DEFAULT NULL,
  `CLIENTE_DESDE4` date DEFAULT '0000-00-00',
  `FORMA_PGTO4` bigint(1) DEFAULT '0',
  `PONTUAL4` bigint(1) DEFAULT '0',
  `DATA_MAIOR_COMPRA4` date DEFAULT '0000-00-00',
  `VAL_MAIOR_COMPRA4` decimal(10,2) DEFAULT '0.00',
  `DATA_ULT_COMPRA4` date DEFAULT '0000-00-00',
  `VAL_ULT_COMPRA4` decimal(10,2) DEFAULT '0.00',
  `REF5` varchar(50) DEFAULT NULL,
  `EMAIL5` varchar(50) DEFAULT NULL,
  `TOLLFREE5` varchar(15) DEFAULT NULL,
  `CONTATO5` varchar(50) DEFAULT NULL,
  `TEL5` varchar(15) DEFAULT NULL,
  `CLIENTE_DESDE5` date DEFAULT '0000-00-00',
  `FORMA_PGTO5` bigint(3) DEFAULT '0',
  `PONTUAL5` bigint(3) DEFAULT '0',
  `DATA_MAIOR_COMPRA5` date DEFAULT '0000-00-00',
  `VAL_MAIOR_COMPRA5` decimal(10,2) DEFAULT '0.00',
  `DATA_ULT_COMPRA5` date DEFAULT '0000-00-00',
  `VAL_ULT_COMPRA5` decimal(10,2) DEFAULT '0.00',
  `REF6` varchar(50) DEFAULT NULL,
  `EMAIL6` varchar(50) DEFAULT NULL,
  `TOLLFREE6` varchar(15) DEFAULT NULL,
  `CONTATO6` varchar(50) DEFAULT NULL,
  `TEL6` varchar(15) DEFAULT NULL,
  `CLIENTE_DESDE6` date DEFAULT '0000-00-00',
  `FORMA_PGTO6` bigint(3) DEFAULT '0',
  `PONTUAL6` bigint(3) DEFAULT '0',
  `DATA_MAIOR_COMPRA6` date DEFAULT '0000-00-00',
  `VAL_MAIOR_COMPRA6` decimal(10,2) DEFAULT '0.00',
  `DATA_ULT_COMPRA6` date DEFAULT '0000-00-00',
  `VAL_ULT_COMPRA6` decimal(10,2) DEFAULT '0.00',
  `REF1` varchar(50) DEFAULT NULL,
  `TEL1` varchar(15) DEFAULT NULL,
  `REF2` varchar(50) DEFAULT NULL,
  `TEL2` varchar(15) DEFAULT NULL,
  `REF3` varchar(50) DEFAULT NULL,
  `TEL3` varchar(15) DEFAULT NULL,
  `BANCO7` varchar(20) DEFAULT NULL,
  `AGENCIA7` varchar(20) DEFAULT NULL,
  `CONTA7` varchar(20) DEFAULT NULL,
  `REF7` varchar(50) DEFAULT NULL,
  `TEL7` varchar(15) DEFAULT NULL,
  `BANCO8` varchar(20) DEFAULT NULL,
  `AGENCIA8` varchar(20) DEFAULT NULL,
  `CONTA8` varchar(20) DEFAULT NULL,
  `REF8` varchar(50) DEFAULT NULL,
  `TEL8` varchar(15) DEFAULT NULL,
  `BANCO9` varchar(20) DEFAULT NULL,
  `AGENCIA9` varchar(20) DEFAULT NULL,
  `CONTA9` varchar(20) DEFAULT NULL,
  `REF9` varchar(50) DEFAULT NULL,
  `TEL9` varchar(15) DEFAULT NULL,
  `LIMITE_CREDITO` decimal(10,2) DEFAULT '0.00',
  `PRIMEIRA_COMPRA` date DEFAULT '0000-00-00',
  `VALOR_PRIM_COMPRA` decimal(10,2) DEFAULT '0.00',
  `ULTIMA_COMPRA` date DEFAULT '0000-00-00',
  `VALOR_ULT_COMPRA` decimal(10,2) DEFAULT '0.00',
  `ATIVO` char(1) DEFAULT 'S',
  `BLOQUEADO` char(1) DEFAULT 'N',
  `DIAS_BLOQUEIO` int(10) DEFAULT '0',
  `COD_TABELA` int(10) DEFAULT '0',
  `SERASA_ATUALIZADO` date DEFAULT '0000-00-00',
  `MONITORADO_ATE` date DEFAULT '0000-00-00',
  `PERC_PONTUAL` decimal(5,2) DEFAULT '0.00',
  `QTDE_PONTUAL` bigint(1) DEFAULT '0',
  `MAIOR_ACUMULO` decimal(10,2) DEFAULT '0.00',
  `DT_MAIOR_ACUMULO` date DEFAULT '0000-00-00',
  `EMPREST` decimal(10,2) DEFAULT '0.00',
  `BANCO_EMPREST` varchar(100) DEFAULT NULL,
  `QTDE_EMPREST` bigint(10) DEFAULT '0',
  `CHEQ_DEVOL_EMPRESA` decimal(10,2) DEFAULT '0.00',
  `QTDE_CHEQ_DEVOL_EMPRESA` bigint(10) DEFAULT '0',
  `CHEQ_DEVOL_OUTROS` decimal(10,2) DEFAULT '0.00',
  `QTDE_CHEQ_DEVOL_OUTROS` bigint(10) DEFAULT '0',
  `PROTESTOS_EMPRESA` decimal(10,2) DEFAULT '0.00',
  `QTDE_PROTESTOS_EMPRESA` bigint(10) DEFAULT '0',
  `PROTESTOS_OUTROS` decimal(10,2) DEFAULT '0.00',
  `QTDE_PROTESTOS_OUTROS` bigint(10) DEFAULT '0',
  `TITULOS_EMPRESA` decimal(10,2) DEFAULT '0.00',
  `QTDE_TITULOS_EMPRESA` bigint(10) DEFAULT '0',
  `TITULOS_OUTROS` decimal(10,2) DEFAULT '0.00',
  `QTDE_TITULOS_OUTROS` int(10) DEFAULT '0',
  `HISTORICO` varchar(3000) DEFAULT NULL,
  `CONSUMIDOR_FINAL` char(1) DEFAULT 'S',
  `PERC_DESC` decimal(10,2) DEFAULT '0.00',
  `PERC_ACRESC` decimal(10,2) DEFAULT '0.00',
  `SERIE` int(10) DEFAULT '0',
  `DIA_VENC` int(2) DEFAULT '1',
  `SENHA` varchar(50) DEFAULT NULL,
  `QUOTA_EMAIL` int(10) DEFAULT '0',
  `CORTESIA` char(1) DEFAULT 'N',
  `SITUACAO` int(11) DEFAULT '0',
  `BLOQ_MOTIVO` text,
  `DIA_VENC_PADRAO` int(2) DEFAULT '0',
  `COBRAR_ACRESC` enum('N','S') DEFAULT 'N',
  `NO_SITE` enum('N','S') DEFAULT 'N',
  `CRED_LIBERADO` decimal(10,2) DEFAULT '0.00',
  `CEP_T` varchar(9) DEFAULT NULL,
  `ENDERECO_T` varchar(40) DEFAULT NULL,
  `NUMERO_T` varchar(10) DEFAULT NULL,
  `COMPLEMENTO_T` varchar(100) DEFAULT NULL,
  `BAIRRO_T` varchar(100) DEFAULT NULL,
  `CIDADE_T` varchar(50) DEFAULT NULL,
  `ESTADO_T` char(2) DEFAULT NULL,
  `PAIS_T` char(4) DEFAULT NULL,
  `TELEFONE_T` varchar(15) DEFAULT NULL,
  `OBS_BANCARIA` blob,
  `OBS_COMERCIAL1` blob,
  `OBS_COMERCIAL2` blob,
  `OBS_COMERCIAL3` blob,
  `OBS_PESSOAL` blob,
  `EXIGIR_CONTATO` enum('N','S') DEFAULT 'N',
  `VAL_FATOR` decimal(10,2) DEFAULT '0.00',
  `POTENCIAL_COMPRA` enum('0','20','40','60','80','100') DEFAULT NULL,
  `DATA_ULT_CONTATO` date DEFAULT '0000-00-00',
  `CLIENTE_CONTATO` enum('S','N') DEFAULT 'N',
  `COD_CONTA` bigint(10) DEFAULT '0',
  `DATA_PROX_CONTATO` date DEFAULT NULL,
  `FRETE` enum('S','F','C','T') DEFAULT 'S',
  `COD_CIDADE_IBGE` int(10) DEFAULT '0',
  `COD_CIDADE_IBGE_COB` int(10) DEFAULT '0',
  `COD_CIDADE_IBGE_ENT` int(10) DEFAULT '1058',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `CODIGO` (`CODIGO`),
  KEY `NOME` (`NOME`),
  KEY `APELIDO` (`APELIDO`),
  KEY `VENDEDOR` (`VENDEDOR`),
  KEY `CPF` (`CPF`),
  KEY `LOCALIDADE` (`CIDADE`),
  KEY `COD_SITE` (`COD_SITE`),
  KEY `FIS_JUR` (`FIS_JUR`),
  KEY `ATAC_VAREJO` (`ATAC_VAREJO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_extratobanco_desvinculados`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_extratobanco_desvinculados` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CAD_EXTRATOBANCO_ID` int(11) DEFAULT NULL,
  `LINHA_ID` int(11) DEFAULT NULL,
  `ID_REGISTRO` varchar(100) DEFAULT NULL,
  `TITULO_ID` int(11) NOT NULL,
  `TIPO_TITULO` varchar(20) NOT NULL,
  `DATA_DESVINCULO` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`CODIGO`),
  KEY `idx_linha_titulo` (`LINHA_ID`,`TITULO_ID`,`TIPO_TITULO`),
  KEY `idx_fitid_titulo` (`ID_REGISTRO`,`TITULO_ID`,`TIPO_TITULO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Conciliação bancária do SAX Web: pares linha do extrato x título que não devem voltar a ser sugeridos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_extratobanco_linhas`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_extratobanco_linhas` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CAD_EXTRATOBANCO_ID` int(10) NOT NULL DEFAULT '0',
  `ID_REGISTRO` varchar(100) DEFAULT NULL,
  `TIPO` enum('D','C','O') DEFAULT NULL,
  `DATA` date DEFAULT NULL,
  `VALOR` decimal(18,2) DEFAULT NULL,
  `DESCRICAO` varchar(255) DEFAULT NULL,
  `NUMERO_DOCUMENTO` varchar(15) DEFAULT NULL,
  `CONCILIADO` enum('S','N') DEFAULT NULL,
  `MV_CONTA_ID` varchar(200) DEFAULT NULL,
  `TIPO_TEXTO_ID` int(10) DEFAULT NULL,
  `PAGAR_ID` int(10) DEFAULT '0',
  `CNPJ_CPF` varchar(18) DEFAULT NULL,
  `CT_MOVTO_ID` int(10) DEFAULT NULL COMMENT 'Conta movimento da linha (ct_mvto.CODIGO), copiada do cabeçalho',
  `CHAVE_BANCO` varchar(120) DEFAULT NULL COMMENT 'Identificador da transação no banco (FITID do OFX ou id do Open Finance), único por conta',
  `ORIGEM_EXTRATO` char(1) DEFAULT NULL COMMENT 'O = arquivo OFX, F = Open Finance',
  `SUGESTAO_TIPO` char(1) DEFAULT NULL COMMENT 'Sugestão do SAX Web: L = lançamento da conta, T = título, R = regra de texto',
  `SUGESTAO_ID` int(10) DEFAULT NULL COMMENT 'mv_conta.CODIGO, ct_receb/ct_pagar.CODIGO ou cad_extratobanco_texto.CODIGO',
  `SUGESTAO_PAGAR_RECEB` char(1) DEFAULT NULL COMMENT 'Título sugerido: R = a receber, P = a pagar',
  `SUGESTAO_NIVEL` char(1) DEFAULT NULL COMMENT 'S = sugerida (valor exato e até 3 dias), V = revisar (até 10%)',
  `SUGESTAO_DIFERENCA` decimal(18,2) DEFAULT NULL COMMENT 'Valor do banco menos o valor sugerido',
  `SUGESTAO_MOTIVO` varchar(200) DEFAULT NULL COMMENT 'Por que foi sugerido (texto para a tela)',
  `SUGESTAO_MANUAL` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = escolhida pelo usuário (o recálculo não troca)',
  `IGNORADA` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = linha ignorada na conciliação (com motivo)',
  `IGNORADA_MOTIVO` varchar(200) DEFAULT NULL,
  `IGNORADA_USUARIO` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `IGNORADA_EM` datetime DEFAULT NULL,
  `CONCILIACAO_ACAO` char(1) DEFAULT NULL COMMENT 'Como foi conciliada no SAX Web: L lançamento existente, T baixa de título, N título novo, D lançamento direto (regra), P conta a pagar da regra, X transferência',
  `CONCILIACAO_USUARIO` int(10) DEFAULT NULL COMMENT 'cad_vend.CODIGO',
  `CONCILIACAO_EM` datetime DEFAULT NULL,
  `SITUACAO_BANCO` char(1) DEFAULT NULL COMMENT 'P = pendente no banco (Open Finance PENDING): fora do saldo do banco e da sugestao, NULL = lancada',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `uq_extrato_conta_chave` (`CT_MOVTO_ID`,`CHAVE_BANCO`),
  KEY `Indice Cad_ExtratoBanco` (`CAD_EXTRATOBANCO_ID`),
  KEY `idx_extrato_conta_data` (`CT_MOVTO_ID`,`DATA`),
  KEY `idx_extrato_mv_conta` (`MV_CONTA_ID`(20))
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_extratobanco_saldo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_extratobanco_saldo` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CT_MOVTO_ID` int(10) NOT NULL COMMENT 'Conta movimento (ct_mvto.CODIGO, banco financeiro), validada na API',
  `DATA` date NOT NULL COMMENT 'Dia a que o saldo se refere',
  `MOMENTO` datetime DEFAULT NULL COMMENT 'Hora em que o banco informou o saldo (Open Finance: updateDateTime)',
  `TIPO` char(1) NOT NULL DEFAULT 'C' COMMENT 'C = contabil (OFX LEDGERBAL), D = disponivel (OFX AVAILBAL, Open Finance)',
  `ORIGEM` char(1) NOT NULL COMMENT 'O = arquivo OFX, F = Open Finance, M = informado a mao',
  `SALDO` decimal(18,2) NOT NULL,
  `MOVIMENTO_DIA` decimal(18,2) DEFAULT NULL COMMENT 'Open Finance: entradas menos saidas do proprio dia ja no extrato quando o saldo foi lido',
  `PROXIMA_ATUALIZACAO` datetime DEFAULT NULL COMMENT 'Open Finance: nextUpdate (o banco so atualiza o saldo a cada 6 horas)',
  `EXTRATO_ID` int(10) DEFAULT NULL COMMENT 'cad_extratobanco_tabela.CODIGO quando veio de arquivo',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Quem importou, sincronizou ou digitou (cad_vend.CODIGO)',
  `OBSERVACAO` varchar(200) DEFAULT NULL COMMENT 'Saldo informado a mao: de onde veio o valor',
  `CRIADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `uq_extrato_saldo_leitura` (`CT_MOVTO_ID`,`DATA`,`TIPO`,`ORIGEM`,`MOMENTO`),
  KEY `idx_extrato_saldo_conta_data` (`CT_MOVTO_ID`,`DATA`),
  KEY `idx_extrato_saldo_extrato` (`EXTRATO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Conciliacao bancaria do SAX Web: saldos informados pelo banco (OFX, Open Finance) ou a mao';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_extratobanco_tabela`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_extratobanco_tabela` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `ARQUIVO` varchar(255) DEFAULT NULL,
  `BANCO` varchar(5) DEFAULT NULL,
  `AGENCIA` varchar(10) DEFAULT NULL,
  `CONTA` varchar(20) DEFAULT NULL,
  `DATA_IMPORTACAO` date DEFAULT NULL,
  `DATA_INICIO` date DEFAULT NULL,
  `DATA_FINAL` date DEFAULT NULL,
  `CONCILIADO` enum('S','N','P') DEFAULT NULL,
  `VALOR_TOTAL_C_ARQUIVO` decimal(18,2) DEFAULT NULL,
  `VALOR_TOTAL_D_ARQUIVO` decimal(18,2) DEFAULT NULL,
  `CT_MOVTO_ID` int(10) DEFAULT NULL,
  `ORIGEM` char(1) DEFAULT NULL COMMENT 'O = arquivo OFX, F = Open Finance (SAX Web)',
  `SALDO_BANCO` decimal(18,2) DEFAULT NULL COMMENT 'Saldo informado pelo banco no arquivo (LEDGERBAL)',
  `DATA_SALDO` date DEFAULT NULL COMMENT 'Data do saldo informado pelo banco',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Quem importou (cad_vend.CODIGO)',
  PRIMARY KEY (`CODIGO`),
  KEY `idx_extrato_tabela_conta` (`CT_MOVTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_extratobanco_texto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_extratobanco_texto` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CT_MOVTO_ID` int(10) DEFAULT NULL,
  `BANCO` char(5) DEFAULT NULL,
  `DESCRICAO` varchar(50) DEFAULT NULL,
  `TIPO_TEXTO_ID` int(10) DEFAULT NULL COMMENT 'Tipo de lançamento - Taxa, Fornecedor, Cliente, Banco',
  `CENTRO_CUSTO` int(10) DEFAULT NULL,
  `LIG_ID_CENTROCUSTO` int(10) DEFAULT NULL COMMENT 'ID do centro de custo. Tabela principal.centro_custo.CODIGO',
  `HISTORICO` text,
  `GERA_CONTAS_A_PAGAR` enum('S','N') DEFAULT 'N',
  `FORNECEDOR_ID` int(10) DEFAULT '0',
  `FILIAL_ID` int(10) DEFAULT '0',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_extratobanco_tipo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_extratobanco_tipo` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(20) DEFAULT NULL,
  `TIPO_TEXTO` enum('T','F','C','B') DEFAULT NULL COMMENT 'Tipo de texto se refere, Tarifa, Forncedor, Cliente, Banco',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_forn`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_forn` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `RAZAO_SOCIAL` varchar(100) NOT NULL DEFAULT '',
  `NOME_FANTASIA` varchar(100) NOT NULL DEFAULT '',
  `FIS_JUR` enum('F','J') NOT NULL DEFAULT 'J' COMMENT 'F = Pessoa Física; J = Pessoa Jurídica',
  `REGIME_TRIBUT` enum('S','SE','N') NOT NULL DEFAULT 'N' COMMENT 'S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `ATIV_EMPR` enum('D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT 'U' COMMENT 'D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `PARA_CONSUMO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `ENDERECO` varchar(100) NOT NULL DEFAULT '',
  `NUMERO` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO` varchar(100) NOT NULL DEFAULT '',
  `BAIRRO` varchar(100) NOT NULL DEFAULT '',
  `CIDADE` varchar(50) NOT NULL DEFAULT '',
  `ESTADO` char(2) NOT NULL DEFAULT '',
  `PAIS` char(4) NOT NULL DEFAULT '1058' COMMENT '0000',
  `CEP` char(9) NOT NULL DEFAULT '00000-000',
  `TELEFONE` varchar(15) NOT NULL DEFAULT '',
  `FAX` varchar(15) NOT NULL DEFAULT '',
  `TOLL_FREE` varchar(14) NOT NULL DEFAULT '',
  `email` varchar(255) DEFAULT NULL,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `OBSERVACOES` varchar(255) NOT NULL DEFAULT '',
  `OBSERVACOES2` varchar(255) NOT NULL DEFAULT '',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `CONTRIB` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `INSCRICAO` varchar(20) NOT NULL DEFAULT '',
  `SUFRAMA` char(9) NOT NULL DEFAULT '',
  `ATIVIDADE` int(10) NOT NULL DEFAULT '0',
  `CREDITO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CENTRO_CUSTO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do plano financeiro (CODIGO)',
  `ATIVO` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `BANCO` char(5) NOT NULL DEFAULT '000-0',
  `AGENCIA` varchar(10) NOT NULL DEFAULT '',
  `CONTA` varchar(20) NOT NULL DEFAULT '',
  `CELULAR` varchar(15) NOT NULL DEFAULT '',
  `COD_CIDADE_IBGE` int(10) DEFAULT '0',
  `DEPART` int(11) DEFAULT NULL COMMENT 'Codigo ID do centro de custo (tabela publico.departamentos)',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `REPOSICOES_MES` int(10) NOT NULL DEFAULT '0' COMMENT 'Quantidade de reposições no mês (em dias)',
  `DIAS_ENTREGA` int(10) NOT NULL DEFAULT '0' COMMENT 'Dias para o fornecedor realizar a entrega',
  `CLIENTE_COPIA_ID` int(10) DEFAULT NULL,
  `PRODUTOR_EXTERNO` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'S=Sim, N=Nao',
  `NOME_TITULAR_CONTA` varchar(100) DEFAULT NULL,
  `TRANSPORTADORA` int(11) DEFAULT '0',
  `TAF` int(11) DEFAULT '0' COMMENT 'Termo de Autorização de Fretamento – TAF',
  `REGESTADUAL` int(25) DEFAULT '0' COMMENT 'Número do Registro Estadual',
  `REDE_GRUPO` int(10) DEFAULT NULL,
  `PRECODE_ID` int(10) DEFAULT NULL,
  `TRANSPORTADORA_MKX_ID` int(10) DEFAULT NULL,
  `SITE` enum('S','N') DEFAULT 'N',
  `PRAZO_PREVISAO_ENTREGA_DIAS` int(3) DEFAULT NULL,
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `QTDE_COPIA_IMPRIMIR_FATURAMENTO` int(2) DEFAULT '0',
  `TRAY_ID` varchar(50) DEFAULT NULL,
  `IMPORTACAO_ID` int(10) DEFAULT NULL,
  `EMAIL_COMPRA_AUTOMATICA` varchar(255) DEFAULT NULL,
  `PREV_ENTREGA_COMPRA_AUTOMATICA` int(3) DEFAULT NULL,
  `FORMA_PGTO_COMPRA_AUTOMATICA_ID` int(10) DEFAULT NULL,
  `TIPO_PGTO_COMPRA_AUTOMATICA_ID` int(10) DEFAULT NULL,
  `TRANSPORTADOR_MAGENTO` varchar(30) DEFAULT '',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `SKYHUB_ID` varchar(100) DEFAULT NULL,
  `DATAFRETE_ID` int(10) DEFAULT NULL,
  `COMMERCEPLUS_ID` varchar(50) DEFAULT NULL,
  `TRANSPORTADORA_SSW` enum('S','N') DEFAULT 'N',
  `IMPRESSAO_ETIQUETA_PRECODE` enum('NENHUM','TERMICA','PADRAO') DEFAULT 'NENHUM',
  `INTEGRACOMMERCE_ID` varchar(30) DEFAULT NULL,
  `SITE_RASTREIO` varchar(100) DEFAULT NULL,
  `LOJAINTEGRADA_ID` varchar(100) DEFAULT NULL,
  `MAGENTO2_ID` varchar(50) DEFAULT NULL,
  `SISECOMMERCE_ID` varchar(50) DEFAULT NULL,
  `PLUG4MARKET_ID` varchar(100) DEFAULT NULL,
  `SETOR_ESTOQUE_DROPSHIP_ID` int(10) DEFAULT NULL,
  `CONTROLA_MULTIPLAS_UNIDADES` enum('S','N') DEFAULT 'N',
  `FORMA_PAGTO_PEDIDO_DROPSHIP_ID` int(10) DEFAULT NULL,
  `TIPO_PAGTO_PEDIDO_DROPSHIP_ID` int(10) DEFAULT NULL,
  `PROJETO_ID` int(10) DEFAULT NULL,
  `ATIVIDADE_ID` int(10) DEFAULT NULL,
  `PERCENTUAL_SPLIT` decimal(5,2) DEFAULT NULL,
  `TIPO_PAGAMENTO_SPLIT_ID` int(10) DEFAULT NULL,
  `PLANO_FINANCEIRO_SPLIT_ID` int(10) DEFAULT NULL,
  `CENTRO_CUSTO_SPLIT_ID` int(10) DEFAULT NULL,
  `PROJETO_SPLIT_ID` int(10) DEFAULT NULL,
  `ATIVIDADE_SPLIT_ID` int(10) DEFAULT NULL,
  `PROJETOATIVIDADE_CT_RECEB_SPLIT` enum('S','N') DEFAULT 'N',
  `TOKEN_API_INTELIPOST` text,
  `TRANSPORTADORA_INTELIPOST` varchar(100) DEFAULT NULL,
  `EMBARCADOR_INTELIPOST` varchar(100) DEFAULT NULL,
  `CHAVE_PIX` varchar(250) DEFAULT NULL,
  `VTEX_ID` text,
  `FRENET_ID` int(10) DEFAULT NULL,
  `VENDEDOR_COPIA_ID` int(10) DEFAULT NULL COMMENT 'codigo ID do cad_vend.CODIGO',
  `AGRUP_CHAMADACAP` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'Agrupar na chamada de capital',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_TRANSPORTADORA_PRECODE` (`PRECODE_ID`),
  UNIQUE KEY `UNQ_MKX_TRANSPORTADORA` (`TRANSPORTADORA_MKX_ID`),
  KEY `RAZAO_SOCIAL` (`RAZAO_SOCIAL`),
  KEY `NOME_FANTASIA` (`NOME_FANTASIA`),
  KEY `CNPJ` (`CNPJ`),
  KEY `IDX_CAD_FORN_ATIVIDADE` (`ATIVIDADE`),
  KEY `IDX_CAD_FORN_BANCO` (`BANCO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Fornecedores';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_fpgt`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_fpgt` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(500) NOT NULL DEFAULT '',
  `DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ACRESCIMO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DESC_MAXIMO` decimal(10,2) NOT NULL DEFAULT '100.00',
  `NUM_PARCELAS` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `INTERVALO` int(10) NOT NULL DEFAULT '0',
  `DIAS_ENTRADA` int(10) NOT NULL DEFAULT '0',
  `PRAZO_MEDIO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ATIVO` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `SITE` enum('S','N') DEFAULT 'N',
  `CODIGO_EXTERNO` varchar(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Formas de Pagamento';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_marc`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_marc` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Marcas (Veículos)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_midia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_midia` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_mode`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_mode` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `MARCA` int(10) DEFAULT '0',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `IDX_MODELO_MARCA` (`MARCA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Modelos (Veículos)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_motorista`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_motorista` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(200) NOT NULL DEFAULT '0',
  `CNH` varchar(15) NOT NULL DEFAULT '0',
  `CATEGORIA` varchar(3) NOT NULL DEFAULT '0',
  `CPF` varchar(20) DEFAULT NULL,
  `VALIDADE` date NOT NULL DEFAULT '0000-00-00',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`ID`),
  KEY `IDX_MOTORISTA_NOME` (`NOME`),
  KEY `IDX_MOTORISTA_CPF` (`CPF`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_padr`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_padr` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `PROD_SERV` char(1) NOT NULL DEFAULT '',
  `ATIVO` char(1) DEFAULT 'S',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `IDENTIFICACAO` varchar(50) NOT NULL DEFAULT '',
  `VALOR_TOTAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  `INFORMACAO_HTML` blob,
  `INFORMACAO_RTF` blob,
  `DESCRICAO_ECOMMERCE` text,
  `NUM_FABRICANTE` varchar(80) NOT NULL DEFAULT '',
  `MARCA_ID` int(10) NOT NULL DEFAULT '0',
  `GRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `SUBGRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `GARANTIA` int(10) NOT NULL DEFAULT '0',
  `APLICACAO` blob,
  `OBSERVACOES1` text,
  `OBSERVACOES2` text,
  `OBSERVACOES3` text,
  `PESO` decimal(10,4) DEFAULT NULL,
  `CLASSIFICACAO_FISCAL_ID` int(10) NOT NULL DEFAULT '0',
  `ORIGEM` char(1) NOT NULL DEFAULT '0',
  `NUM_ORIGINAL` varchar(80) NOT NULL DEFAULT '',
  `OUTRO_COD` varchar(150) NOT NULL DEFAULT '',
  `PERMITIR_VENDA_SAX` enum('S','N') DEFAULT 'S',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `INTEGRAR_WAPSTORE` enum('S','N') DEFAULT 'N',
  `DESTACAR` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Destacar no site. N = Não, S = Sim',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Padronizados';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_pgru`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_pgru` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `NOME_REDUZIDO` varchar(50) DEFAULT NULL,
  `MKX_ID` int(10) DEFAULT NULL,
  `MERCOS_ID` int(10) DEFAULT NULL,
  `GERAR_LOTEPRODUCAO` enum('N','S') DEFAULT 'N' COMMENT 'Sim: Produtos deste grupo irao gerar lote de producao',
  `ROTEIRO_PADRAO` int(11) DEFAULT NULL COMMENT 'Número do roteiro de grupo (producao.operacoes, GRUPO_ID) usado na OP dos produtos sem roteiro próprio',
  `VIRTUEMART_ID` int(10) DEFAULT NULL,
  `MAGENTO_ID` int(10) DEFAULT NULL,
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `INTEGRADO_INTEGRACOMMERCE` enum('S','N') DEFAULT 'N',
  `SKYHUB_ID` int(10) DEFAULT NULL,
  `DATA_ULTIMA_ALTERACAO` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `ANYMARKET_ID` int(10) DEFAULT NULL,
  `TRAYCORP_ID` int(10) DEFAULT NULL,
  `LOJAINTEGRADA_ID` int(10) DEFAULT NULL,
  `MAGENTO2_ID` int(10) DEFAULT NULL,
  `PLUG4MARKET_ID` varchar(50) DEFAULT NULL,
  `TRAY_ID` int(10) DEFAULT NULL,
  `CATEGORIA_PRODUTO_ID` int(10) DEFAULT NULL,
  `POSCONTROLE_ID` varchar(50) DEFAULT NULL,
  `VTEX_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `NOME` (`NOME`),
  KEY `CATEGORIA_PRODUTO_ID` (`CATEGORIA_PRODUTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Grupos (Produtos)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_pmar`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_pmar` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `VIRTUEMART_ID` int(10) DEFAULT NULL,
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `DATA_ULTIMA_ALTERACAO` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `ANYMARKET_ID` int(10) DEFAULT NULL,
  `TRAYCORP_ID` int(10) DEFAULT NULL,
  `LOJAINTEGRADA_ID` int(10) DEFAULT NULL,
  `MAGENTO2_ID` int(10) DEFAULT NULL,
  `TRAY_ID` int(10) DEFAULT NULL,
  `VTEX_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Marcas (Produtos)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_prod` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `GRUPO` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(150) DEFAULT NULL,
  `DESCR_REDUZ` varchar(60) DEFAULT NULL,
  `CARAC_DESCR` enum('C','I','N') NOT NULL DEFAULT 'N' COMMENT 'C = Durante a inclusão do Produto; I = Apenas em impressões; N = (Não incluir)',
  `NUM_FABRICANTE` varchar(80) NOT NULL DEFAULT '',
  `NUM_ORIGINAL` varchar(80) NOT NULL DEFAULT '',
  `OUTRO_COD` varchar(150) DEFAULT NULL,
  `APLICACAO` blob NOT NULL,
  `LOCAL_PRODUTO` varchar(20) NOT NULL DEFAULT '',
  `ULT_FORNECEDOR` int(10) NOT NULL DEFAULT '0',
  `ULT_FATUR` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do último Faturamento de Compra',
  `ULT_COMPRA` date NOT NULL DEFAULT '0000-00-00',
  `ULT_RECALC` date NOT NULL DEFAULT '0000-00-00',
  `BLOQ_RECALC` char(1) DEFAULT 'N',
  `ULT_CUSTO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `CUSTO_MEDIO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_RECAD` date NOT NULL DEFAULT '0000-00-00',
  `DATA_LANCAMENTO` date NOT NULL DEFAULT '0000-00-00',
  `INDEXADO` char(1) NOT NULL DEFAULT 'N',
  `PPB` varchar(20) NOT NULL DEFAULT '',
  `MARCA` int(10) NOT NULL DEFAULT '0',
  `USAR_DESC` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `MOV_SALDO` char(1) NOT NULL DEFAULT 'S',
  `NIVEL` char(1) NOT NULL DEFAULT '',
  `MSG_PRODUTO` varchar(255) NOT NULL DEFAULT '',
  `OBSERVACOES1` text,
  `OBSERVACOES2` text,
  `OBSERVACOES3` text,
  `SUBGRUPO` int(10) NOT NULL DEFAULT '0',
  `GARANTIA` int(10) NOT NULL DEFAULT '0',
  `peso` decimal(10,4) DEFAULT NULL,
  `TIPO` int(2) NOT NULL DEFAULT '0',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CONTR_LOTE_SERIE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CLASS_FISCAL` int(10) NOT NULL DEFAULT '0',
  `ORIGEM` char(1) NOT NULL DEFAULT '0',
  `VAL_INCLUSAO_DIG` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `JUST_INCLUSAO_DIG` varchar(255) NOT NULL DEFAULT '',
  `ESTOQUE_MIN` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PORCAO` int(10) NOT NULL DEFAULT '0',
  `UND_PORCAO` enum('0','1','2') NOT NULL DEFAULT '0' COMMENT '0 = g; 1 = ml; 2 = un',
  `MED_INT` int(10) NOT NULL DEFAULT '0',
  `MED_DEC` enum('0','1','2','3','4','5') NOT NULL DEFAULT '0' COMMENT '0 = 0; 1 = 1/4; 2 = 1/3; 3 = 1/2; 4 = 2/3; 5 = 3/4',
  `MED_UTIL` enum('19','23','20','12','13','01','02','00','22','15','04','14','07','08','21','10','26','06','11','09','25','16','24','18','17','05','03') NOT NULL DEFAULT '19' COMMENT '00 = Colher de sopa; 01 = Colher de café; 02 = Colher de chá; 03 = Xícara; 04 = De xícara; 05 = Unidade; 06 = Pacote; 07 = Fatia; 08 = Fatia fina; 09 = Pedaço; 10 = Folha; 11 = Pão; 12 = Biscoito; 13 = Bisnaguinha; 14 = Disco; 15 = Copo; 16 = Porção',
  `DESTACAR` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Destacar no site. N = Não, S = Sim',
  `CATEGORIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Código da categoria',
  `LOCAL_ARQ` blob,
  `CODIGO_PROD_IMPORT` int(10) DEFAULT NULL,
  `ID_EXTERNO` int(10) DEFAULT '0',
  `BASE` enum('A','B','C') DEFAULT NULL,
  `VIDA_UTIL` decimal(5,2) DEFAULT NULL,
  `TIPO_VIDA` varchar(8) DEFAULT NULL,
  `VIDA_ACUMULATIVA` varchar(100) DEFAULT NULL,
  `REFERENCIA` varchar(150) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `DIAS_ADICIONAIS_PARA_ENTREGA` int(2) DEFAULT NULL,
  `COR_ID` int(10) DEFAULT NULL,
  `MATERIAL_ADICIONAL_ID` int(10) DEFAULT NULL,
  `GENERO_ID` int(10) DEFAULT NULL,
  `GARANTIA_ID` int(10) DEFAULT NULL,
  `VARIACAO_ID` int(10) DEFAULT NULL,
  `ESTILO_ID` int(10) DEFAULT NULL,
  `LAVAGEM_ID` int(10) DEFAULT NULL,
  `MATERIAL_ID` int(10) DEFAULT NULL,
  `TAMANHO_ID` int(10) DEFAULT NULL,
  `DECOTE_ID` int(10) DEFAULT NULL,
  `TIPO_LAVAGEM_ID` int(10) DEFAULT NULL,
  `TECIDO_ID` int(10) DEFAULT NULL,
  `COR_ARMACAO_ID` int(10) DEFAULT NULL,
  `COR_SECUNDARIA_BRACOS_ID` int(10) DEFAULT NULL,
  `INFORMACAO_HTML` blob,
  `INFORMACAO_RTF` blob,
  `DESCRICAO_ECOMMERCE` text,
  `SELECIONADO_RESUMO_PROJETOS` enum('S','N') DEFAULT 'N',
  `ESTOQUE_MAX` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `CODIGO_ANP` int(10) NOT NULL DEFAULT '0' COMMENT 'Código da tabela anp (Agência Nacional do Petróleo, Gás Natural e Biocombustíveis)',
  `VALOR_UNIDADE_PRODUZIDA` decimal(11,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Valor da unidade produzida - PCP',
  `IMPORTACAO_ID` int(10) DEFAULT NULL,
  `ROTEIRO_PADRAO` int(11) DEFAULT NULL COMMENT 'Roteiro padrão',
  `IMPORTACAO_ID_PRODUTO` int(10) DEFAULT NULL,
  `projeto` int(10) DEFAULT NULL COMMENT 'Chave estrangeira com tabela projetos',
  `atividade` int(10) DEFAULT NULL COMMENT 'Chave estrangeira com tabela projetos_atividades',
  `FCI_PRODUTO` varchar(50) DEFAULT '00000000-0000-0000-0000-000000000000' COMMENT 'Ficha de Controle de Importação do Produto',
  `PRODUTO_SEM_GTIN` enum('S','N') DEFAULT 'N' COMMENT 'Produto sem GTIN no XML',
  `EDICAO_CONSIDERAR_COMISSAO_VENDEDOR` enum('S','N') DEFAULT 'N' COMMENT 'Considerar comissão do vendedor nos direitos autorais na base de calculo',
  `EDICAO_CONSIDERAR_DESCONTOS` enum('S','N') DEFAULT 'N' COMMENT 'Considerar descontos no calculo de direitos autorais na base de calculo',
  `EDICAO_CONSIDERAR_IMPOSTOS` enum('S','N') DEFAULT 'N' COMMENT 'Considerar impostos no cálculo de direitos autorais na base de calculo',
  `ID_MOEDA` int(10) DEFAULT NULL COMMENT 'FK da tabela moedas, identifica a unidade monetária do produto',
  `INDICE_MOEDA` decimal(7,4) DEFAULT NULL COMMENT 'Indice de conversão monetária aplicado ao produto',
  `cm_cubico` decimal(10,3) DEFAULT NULL,
  `CEST` varchar(7) NOT NULL DEFAULT '0',
  `CBENEF_PROD` varchar(10) DEFAULT NULL COMMENT 'Código do Beneficíario Fiscal',
  `INTEGRADO_MKX` enum('S','N') DEFAULT 'N',
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `DESCRICAO_ECOMMERCE_LINGUA_2` text,
  `VOLUMES` decimal(5,2) DEFAULT NULL,
  `VIRTUEMART_ID` int(10) DEFAULT NULL,
  `MAGENTO_ID` int(10) DEFAULT NULL,
  `COMPRA_AUTOMATICA` enum('S','N') DEFAULT 'N',
  `FORNECEDOR_COMPRA_AUTOMATICA_ID` int(10) DEFAULT NULL,
  `INTEGRAR_SAXWEB` enum('S','N') DEFAULT 'N',
  `CORPEM_ID` int(10) DEFAULT NULL,
  `INTEGRAR_CORPEM` enum('S','N') DEFAULT 'N',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `INTEGRAR_WAPSTORE` enum('S','N') DEFAULT 'N',
  `LOTE_ECONOMICO` decimal(10,4) DEFAULT NULL,
  `INTEGRAR_INTEGRACOMMERCE` enum('S','N') DEFAULT 'N',
  `INTEGRADO_INTEGRACOMMERCE` enum('S','N') DEFAULT 'N',
  `SKYHUB_ID` int(10) DEFAULT NULL,
  `INTEGRAR_SKYHUB` enum('S','N') DEFAULT 'N',
  `CROSSDOCKING_SKYHUB` int(11) DEFAULT NULL,
  `ATIVAR_RECURSOS_WMS` enum('S','N') DEFAULT 'N' COMMENT 'Gerenciamento de Armazem ',
  `DATA_ATIVAR_RECURSOS_WMS` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data da ativacao do recurso',
  `ATIVAR_DROPSHIP` enum('S','N') NOT NULL DEFAULT 'N',
  `DATA_ATIVAR_DROPSHIP` date DEFAULT NULL,
  `COMPLEMENTO_NFE` varchar(250) DEFAULT NULL,
  `PRAZO_DIAS_LOTE_MONT` int(10) NOT NULL DEFAULT '0',
  `CODIGO_ANVISA` varchar(13) DEFAULT NULL,
  `PRECO_MAXIMO_CONSUMIDOR` decimal(16,7) DEFAULT NULL,
  `ID_MODELO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID tabela modelo_produto',
  `URL_VIDEO` text,
  `ID_PROJETO` int(10) DEFAULT NULL COMMENT 'Codigo ID do projeto',
  `ID_ATIVIDADE` int(10) DEFAULT NULL COMMENT 'Codigo ID da atividade ligada ao projeto',
  `PRODUTO_ORIGEM_ID` int(10) DEFAULT NULL,
  `CLASSIFICACAO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Classificação do Produto',
  `DURABILIDADE_QUILOMETROS` decimal(10,2) DEFAULT '0.00',
  `DURABILIDADE_HORAS` decimal(10,2) DEFAULT '0.00',
  `VEICULO_ID` int(10) DEFAULT '0',
  `DESTACAR_ORCAMENTO` enum('S','N') DEFAULT 'N',
  `VALOR_COMISSAO_MONTAGEM` decimal(10,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Valor da comissão do item montado',
  `DESTACAR_GRID` enum('S','N') DEFAULT 'N',
  `DESCRICAO_ANTERIOR` varchar(150) DEFAULT NULL,
  `PRODUTO_SUCATA_ID` int(10) DEFAULT NULL,
  `FATOR_PRODUTO_SUCATA` decimal(17,4) DEFAULT NULL,
  `FATOR_SUCATA` enum('PESO_PRODUTO','FATOR_PRODUTO') DEFAULT 'FATOR_PRODUTO',
  PRIMARY KEY (`CODIGO`),
  KEY `GRUPO` (`GRUPO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `NUM_FABRICANTE` (`NUM_FABRICANTE`),
  KEY `NUM_ORIGINAL` (`NUM_ORIGINAL`),
  KEY `GRADE` (`GRADE`),
  KEY `SUBGRUPO` (`SUBGRUPO`),
  KEY `MARCA` (`MARCA`),
  KEY `ULT_FORNECEDOR` (`ULT_FORNECEDOR`),
  KEY `TIPO` (`TIPO`),
  KEY `OUTRO_COD` (`OUTRO_COD`),
  KEY `IDX_CLASS_FISCAL` (`CLASS_FISCAL`),
  KEY `IDX_ULT_FATUR` (`ULT_FATUR`),
  KEY `FK_CAD_PROD_MATERIAL_ADICIONAL` (`MATERIAL_ADICIONAL_ID`),
  KEY `FK_CAD_PROD_` (`LAVAGEM_ID`),
  KEY `FK_CAD_PROD_COR` (`COR_ID`),
  KEY `FK_CAD_PROD_COR_ARMACAO` (`COR_ARMACAO_ID`),
  KEY `FK_CAD_PROD_COR_SECUND_BRACOS` (`COR_SECUNDARIA_BRACOS_ID`),
  KEY `FK_CAD_PROD_DECOTE` (`DECOTE_ID`),
  KEY `FK_CAD_PROD_ESTILO` (`ESTILO_ID`),
  KEY `FK_CAD_PROD_GARANTIA` (`GARANTIA_ID`),
  KEY `FK_CAD_PROD_GENERO` (`GENERO_ID`),
  KEY `FK_CAD_PROD_MATERIAL` (`MATERIAL_ID`),
  KEY `FK_CAD_PROD_TAMANHO` (`TAMANHO_ID`),
  KEY `FK_CAD_PROD_TECIDO` (`TECIDO_ID`),
  KEY `FK_CAD_PROD_TIPO_LAVAGEM` (`TIPO_LAVAGEM_ID`),
  KEY `FK_CAD_PROD_VARIACAO` (`VARIACAO_ID`),
  KEY `fk_prod_projeto` (`projeto`),
  KEY `fk_prod_atividade` (`atividade`),
  KEY `FK_PROD_MOEDA` (`ID_MOEDA`),
  KEY `FK_PRODUTO_ORIGEM_PRODUTO` (`PRODUTO_ORIGEM_ID`),
  KEY `IDX_CAD_PROD_CODIGO_ANP` (`CODIGO_ANP`),
  KEY `IDX_CAD_PROD_CEST` (`CEST`),
  KEY `CATEGORIA` (`CATEGORIA`),
  KEY `IDX_PROD_VEICULO` (`VEICULO_ID`),
  CONSTRAINT `FK_CAD_PROD_` FOREIGN KEY (`LAVAGEM_ID`) REFERENCES `lavagem` (`ID`),
  CONSTRAINT `FK_CAD_PROD_COR` FOREIGN KEY (`COR_ID`) REFERENCES `cor` (`ID`),
  CONSTRAINT `FK_CAD_PROD_COR_ARMACAO` FOREIGN KEY (`COR_ARMACAO_ID`) REFERENCES `cor_armacao` (`ID`),
  CONSTRAINT `FK_CAD_PROD_COR_SECUND_BRACOS` FOREIGN KEY (`COR_SECUNDARIA_BRACOS_ID`) REFERENCES `cor_secundaria_bracos` (`ID`),
  CONSTRAINT `FK_CAD_PROD_DECOTE` FOREIGN KEY (`DECOTE_ID`) REFERENCES `decote` (`ID`),
  CONSTRAINT `FK_CAD_PROD_ESTILO` FOREIGN KEY (`ESTILO_ID`) REFERENCES `estilo` (`ID`),
  CONSTRAINT `FK_CAD_PROD_GARANTIA` FOREIGN KEY (`GARANTIA_ID`) REFERENCES `garantia` (`ID`),
  CONSTRAINT `FK_CAD_PROD_GENERO` FOREIGN KEY (`GENERO_ID`) REFERENCES `genero` (`ID`),
  CONSTRAINT `FK_CAD_PROD_LAVAGEM` FOREIGN KEY (`LAVAGEM_ID`) REFERENCES `lavagem` (`ID`),
  CONSTRAINT `FK_CAD_PROD_MATERIAL` FOREIGN KEY (`MATERIAL_ID`) REFERENCES `material` (`ID`),
  CONSTRAINT `FK_CAD_PROD_MATERIAL_ADICIONAL` FOREIGN KEY (`MATERIAL_ADICIONAL_ID`) REFERENCES `material_adicional` (`ID`),
  CONSTRAINT `FK_CAD_PROD_TAMANHO` FOREIGN KEY (`TAMANHO_ID`) REFERENCES `tamanho` (`ID`),
  CONSTRAINT `FK_CAD_PROD_TECIDO` FOREIGN KEY (`TECIDO_ID`) REFERENCES `tecido` (`ID`),
  CONSTRAINT `FK_CAD_PROD_TIPO_LAVAGEM` FOREIGN KEY (`TIPO_LAVAGEM_ID`) REFERENCES `tipo_lavagem` (`ID`),
  CONSTRAINT `FK_CAD_PROD_VARIACAO` FOREIGN KEY (`VARIACAO_ID`) REFERENCES `variacao` (`ID`),
  CONSTRAINT `FK_PRODUTO_ORIGEM_PRODUTO` FOREIGN KEY (`PRODUTO_ORIGEM_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `FK_PROD_MOEDA` FOREIGN KEY (`ID_MOEDA`) REFERENCES `modelo_principal`.`moedas` (`ID`),
  CONSTRAINT `cad_prod_ibfk_1` FOREIGN KEY (`GRUPO`) REFERENCES `cad_pgru` (`CODIGO`),
  CONSTRAINT `fk_prod_atividade` FOREIGN KEY (`atividade`) REFERENCES `projeto_atividades` (`ID_ATIVIDADE`),
  CONSTRAINT `fk_prod_projeto` FOREIGN KEY (`projeto`) REFERENCES `projeto` (`ID_PROJETO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_prod_migracao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_prod_migracao` (
  `Id` int(11) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EDICAO_ID` int(10) DEFAULT NULL,
  `ITEM_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`Id`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_prod_referencia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_prod_referencia` (
  `COD_PROD_REFERENCIA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_COD_PRODUTO` int(10) NOT NULL DEFAULT '0',
  `LIG_COD_REFERENCIA` int(10) NOT NULL DEFAULT '0',
  `REFERENCIA` varchar(20) NOT NULL DEFAULT '',
  `COD_BARRAS` varchar(15) DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `INTEGRA_COLETOR` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`COD_PROD_REFERENCIA`),
  KEY `FK_REFERENCIA` (`LIG_COD_REFERENCIA`),
  KEY `FK_PRODUTO` (`LIG_COD_PRODUTO`),
  KEY `IDX_LIG_COD_REFERENCIA` (`LIG_COD_REFERENCIA`),
  CONSTRAINT `cad_prod_referencia_ibfk_2` FOREIGN KEY (`LIG_COD_REFERENCIA`) REFERENCES `referencia` (`COD_REFERENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_serv`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_serv` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `APLICACAO` varchar(255) NOT NULL DEFAULT '',
  `GRUPO` int(10) DEFAULT '0',
  `MARCA` int(10) NOT NULL DEFAULT '0',
  `MODELO` int(10) NOT NULL DEFAULT '0',
  `TIPO_SERV` int(10) DEFAULT '0',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `GARANTIA` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `LBV` decimal(10,3) NOT NULL DEFAULT '0.000',
  `CUSTO_MEDIO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `ULT_CUSTO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `ATIVO` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `OUTRO_COD` varchar(20) DEFAULT NULL,
  `CODIGO_LISTA_SERVICO` int(11) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `CODIGO_ITEM_DOCUMENTO_FISCAL` varchar(4) NOT NULL DEFAULT '0000' COMMENT 'Código da Tabela de Classificação do Item de Documento Fiscal. NF-s Modelo 21 e 22',
  `SAXWEB_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `APLICACAO` (`APLICACAO`),
  KEY `GRUPO` (`GRUPO`),
  KEY `MARCA` (`MARCA`),
  KEY `IX_CAD_SERV_TIPO_SERV` (`TIPO_SERV`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Serviços';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_sgru`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_sgru` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Grupos (Serviços)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_status`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_status` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `COR` int(10) NOT NULL DEFAULT '0',
  `SITUACAO` varchar(5) DEFAULT 'True' COMMENT 'True  = ATIVO | False = INATIVO',
  `DATA_CADASTRO` date DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT '0000-00-00',
  `MOSTRAR_CONTRATO` varchar(5) DEFAULT 'False',
  `MOSTRAR_AVALIACAO` varchar(5) DEFAULT 'False' COMMENT 'Utilizado pelo Pedagogigo, irá mostar apenas status para tipos de avaliacoes (provas, trabalhos, apresentacoes)',
  `MOSTRAR_PAUTA` varchar(5) DEFAULT 'False' COMMENT 'Utilizado pelo Pedagogico, definição para listar os alunos em uma pauta de chamada',
  `FREQUENCIA_ALUNO_TURMA` varchar(5) DEFAULT 'False' COMMENT 'Utilizado pelo Pedagogico, ira¡ considerar alunos com este status \r\ncomo frequentes e conta-los no calculo de evasao.',
  `MOSTRAR_CURSO` varchar(5) NOT NULL DEFAULT 'False' COMMENT 'Utilizado pelo Pedagogico para identificar cursos por categoria/status',
  `CONTAR_ALUNO_TURMA` varchar(5) DEFAULT 'False' COMMENT 'Utilizado pelo Pedagogico, irá ser usado para para considerar que um aluno esta matriculado/ativo em uma turma',
  `MOSTRAR_TURMA` varchar(5) DEFAULT 'False' COMMENT 'Utilizado no pedagogico, Irá definir a situacao de uma turma em um determinado momento',
  `MOSTRAR_EXTRA_CLASSE` varchar(5) DEFAULT 'False' COMMENT 'Utilizado no pedagogico, irá definir o TIPO de uma atividade extra classe',
  `MOSTRAR_HISTORICO_OBS` varchar(5) DEFAULT NULL COMMENT 'Utilizado pelo Pedagogico para identificar os status de historico de observação',
  `MOSTRAR_MOTIVO_PAUSA` varchar(5) DEFAULT 'False',
  `MOSTRAR_FASE` varchar(5) DEFAULT 'False' COMMENT 'Utilizado pelo CRM para identificar uma fase dentro de estrategcas e oportunidades',
  `MOSTRAR_TIPOENDERECO` varchar(5) DEFAULT 'False',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `STATUS_PROJETO` varchar(5) DEFAULT 'False',
  `ALTERA_STATUS_CONTRATO_MANUAL` varchar(5) NOT NULL DEFAULT 'False' COMMENT 'Utilizado pelo contrato pedagogico, ira definir se o status pode ser selecionado na alteracao manual dostatus do contrato',
  `EDITORA_LOTE_ENVIO` varchar(5) DEFAULT NULL,
  `ENCERRA_ESTRATEGIA` varchar(5) DEFAULT 'False' COMMENT 'Utilizado pelo CRM para identificar se a fase encerra a estratégia',
  `mostrar_lead` varchar(5) DEFAULT 'False' COMMENT 'Utilizado pelo CRM para identificar a situação do lead',
  `NAO_EXIBIR_TURMA_CONSULTA` varchar(5) DEFAULT 'False' COMMENT 'Utilizado para que a turma nao seja mostrada na consulta padrao de turmas',
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id da aula no SAXWeb',
  `MOSTRAR_FINANCEIRO` varchar(5) DEFAULT 'False' COMMENT 'Utilizado no Financeiro',
  `CRM_DEFINIR_FASE_MANUALMENTE` varchar(5) NOT NULL DEFAULT 'True',
  `CRM_CONTATO_TELEFONICO` enum('S','N') DEFAULT 'N',
  `SITE` enum('S','N') DEFAULT 'N',
  `ORDEM` int(2) DEFAULT NULL,
  `APROVAR_ORDEM_SERVICO` enum('S','N') DEFAULT 'N',
  `VISIVEL_CLIENTE_ONLINE` enum('S','N') DEFAULT 'N' COMMENT 'Define se campo é visível para o cliente online',
  `EXIBIR_EM_ORCAMENTOS` enum('S','N') DEFAULT 'N' COMMENT 'Utilizar em orcamentos',
  `EXIBIR_EM_PEDIDOS` enum('S','N') DEFAULT 'N' COMMENT 'Utilizar em pedidos',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_STATUS` (`DESCRICAO`,`COR`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_tiposacoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_tiposacoes` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date DEFAULT '0000-00-00',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_tipoveiculo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_tipoveiculo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '0',
  `VALOR_KM` decimal(11,2) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_unid`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_unid` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo Id da unidade de medida',
  `SIGLA` char(10) NOT NULL DEFAULT '' COMMENT 'Sigla da unidade de medida',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Descricao da unidade de medida',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `SIGLA_UNIDADE_TRIBUTARIA` char(10) NOT NULL DEFAULT '' COMMENT 'Sigla da unidade de medida tributária',
  `DESCRICAO_UNIDADE_TRIBUTARIA` varchar(100) NOT NULL DEFAULT '' COMMENT 'Descrição da unidade de medida tributária',
  `TIPO_MEDIDA` varchar(50) NOT NULL DEFAULT '' COMMENT 'Campo utilizado no CTE',
  `DATA_CADASTRO` date DEFAULT NULL,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `POSCONTROLE_ID` varchar(50) DEFAULT NULL,
  `POSCONTROLE_NAME` varchar(10) DEFAULT NULL,
  `UNIDADE_BALANCA` enum('tpvPeso','tpvUnidade') DEFAULT 'tpvPeso' COMMENT '0 = tpvPeso , 1 = tpvUnidade',
  `UTILIZA_BALANCA` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`CODIGO`),
  KEY `SIGLA` (`SIGLA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tabela de unidades de medida';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_unid_bak`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_unid_bak` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo Id da unidade de medida',
  `SIGLA` char(10) NOT NULL DEFAULT '' COMMENT 'Sigla da unidade de medida',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Descricao da unidade de medida',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `SIGLA_UNIDADE_TRIBUTARIA` char(10) CHARACTER SET latin1 NOT NULL DEFAULT '' COMMENT 'Sigla da unidade de medida tributária',
  `DESCRICAO_UNIDADE_TRIBUTARIA` varchar(100) CHARACTER SET latin1 NOT NULL DEFAULT '' COMMENT 'Descrição da unidade de medida tributária',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 ROW_FORMAT=COMPACT COMMENT='Tabela de unidades de medida';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_veic`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_veic` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE` int(10) DEFAULT '0',
  `PLACA` varchar(8) NOT NULL DEFAULT '',
  `MARCA` int(10) DEFAULT '0',
  `MODELO` int(10) DEFAULT '0',
  `ANO` varchar(4) NOT NULL DEFAULT '',
  `COR` int(10) NOT NULL DEFAULT '0',
  `ULT_ATENDIMENTO` date NOT NULL DEFAULT '0000-00-00',
  `ULT_KM` int(10) NOT NULL DEFAULT '0',
  `ULT_MECANICO` int(10) DEFAULT '0',
  `OBSERVACOES` varchar(255) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `ULT_REVISAO` date NOT NULL DEFAULT '0000-00-00',
  `ULT_KM_REV` int(10) NOT NULL DEFAULT '0',
  `ULT_MECANICO_REV` int(10) DEFAULT '0',
  `COMBUSTIVEL` varchar(15) NOT NULL DEFAULT 'OUTRO',
  `TRANSPORTADORA` int(10) DEFAULT '0',
  `FROTA` varchar(10) DEFAULT NULL COMMENT 'Número que identifica a frota do veículo',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `RENAVAN` varchar(11) NOT NULL DEFAULT '0' COMMENT 'Número Renavan',
  `TPPROP` int(1) DEFAULT '0' COMMENT 'Tipo de Proprietário do Veículo: 0=TAC-AGREGADO, 1=TAC-INDEPENDENTE, 2=OUTROS, 3=PROPRIO',
  `PESO` decimal(10,2) DEFAULT '0.00' COMMENT 'Peso do veiculo',
  `TARA` decimal(10,2) DEFAULT '0.00' COMMENT 'Tara do veiculo',
  `UF_PLACA` char(2) DEFAULT NULL COMMENT 'UF da placa',
  `ULTIMO_HORIMETRO` decimal(10,2) DEFAULT '0.00',
  `DATA_ULTIMO_HORIMETRO` date DEFAULT '0000-00-00',
  `ULTIMO_HORIMETRO_REVISAO` decimal(10,2) DEFAULT '0.00',
  `DATA_ULTIMO_HORIMETRO_REVISAO` date DEFAULT '0000-00-00',
  `CONTROLA_MANUTENCAO` enum('QUILOMETROS','HORAS') DEFAULT 'QUILOMETROS',
  `PESO_TARA` decimal(20,3) DEFAULT '0.000',
  `DATA_TARA` date NOT NULL DEFAULT '0000-00-00',
  `HORA_TARA` varchar(5) NOT NULL DEFAULT '0',
  `TIPO_VEICULO_ID` int(10) DEFAULT '0',
  `DEVICE_ID` int(10) DEFAULT '0',
  `INFO_RODO_TIPO_CARROCERIA` char(2) NOT NULL DEFAULT '00' COMMENT '00-Nao Aplicavel, 01-Aberta, 02-Fechada/Bau, 03-Granelera, 04-Porta Container, 05-Sider',
  `INFO_RODO_TIPO_RODADO` char(2) NOT NULL DEFAULT '06' COMMENT '01-Truck, 02-Toco, 03-Cavalo mecanico, 04-VAN, 05-Utilitario, 06-Outros',
  `VEICULO_PROPRIETARIO_ID` int(10) DEFAULT NULL,
  `REBOQUE_PLACA` char(8) NOT NULL DEFAULT '',
  `REBOQUE_TIPO_CARROCERIA` char(2) NOT NULL DEFAULT '00' COMMENT '00-Não Aplicável, 01-Aberta, 02-Fechada/Baú, 03-Granelera, 04-POrta Container, 05-Sider',
  `REBOQUE_RENAVAN` varchar(20) NOT NULL DEFAULT '00',
  `REBOQUE_UF` char(2) NOT NULL DEFAULT '' COMMENT 'UF do Reboque',
  `REBOQUE_CAPACIDADE` decimal(10,2) DEFAULT '0.00' COMMENT 'Capacidade do Reboque',
  `REBOQUE_TARA` decimal(10,2) DEFAULT '0.00' COMMENT 'Tara do Reboque',
  `REBOQUE_PROPRIETARIO_ID` int(10) DEFAULT NULL,
  `REBOQUE_TIPO_PROPRIETARIO` char(1) NOT NULL DEFAULT '1' COMMENT '0-TAC Agregado, 1-TAC Independente, 2-Outros',
  `REBOQUE_PROPRIETARIO_RNTRC` varchar(8) NOT NULL DEFAULT '' COMMENT 'Registro Nacional de Transportadores Rodoviário de Carga',
  `VEICULO_PROPRIETARIO_RNTRC` varchar(8) NOT NULL DEFAULT '' COMMENT 'RNTRC do proprietario do veiculo',
  PRIMARY KEY (`CODIGO`),
  KEY `PLACA` (`PLACA`),
  KEY `CLIENTE` (`CLIENTE`),
  KEY `MARCA` (`MARCA`),
  KEY `IDX_MODELO` (`MODELO`),
  KEY `DEVICE_ID` (`DEVICE_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Veículos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_vend`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_vend` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO` char(1) NOT NULL DEFAULT 'V' COMMENT 'F=Funcionario, I=Indicação, V=Vendedor, P=Professor, T=Tecnico',
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `DATA_NASC` date NOT NULL DEFAULT '0000-00-00',
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `ENDERECO` varchar(100) NOT NULL DEFAULT '',
  `NUMERO` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO` varchar(100) NOT NULL DEFAULT '',
  `BAIRRO` varchar(100) NOT NULL DEFAULT '',
  `CIDADE` varchar(50) NOT NULL DEFAULT '',
  `ESTADO` char(2) NOT NULL DEFAULT '',
  `CEP` char(9) NOT NULL DEFAULT '00000-000',
  `TELEFONE` varchar(15) NOT NULL DEFAULT '',
  `CELULAR` varchar(15) NOT NULL DEFAULT '',
  `EMAIL` varchar(50) NOT NULL DEFAULT '',
  `CPF` varchar(20) NOT NULL DEFAULT '',
  `RG` varchar(20) NOT NULL DEFAULT '',
  `FUNCAO` varchar(100) NOT NULL DEFAULT '',
  `CTPS_NUM` varchar(20) NOT NULL DEFAULT '',
  `CTPS_SERIE` varchar(10) NOT NULL DEFAULT '',
  `BANCO` varchar(20) NOT NULL DEFAULT '',
  `AGENCIA` varchar(20) NOT NULL DEFAULT '',
  `CONTA_CORRENTE` varchar(20) NOT NULL DEFAULT '',
  `TITULAR` varchar(100) NOT NULL DEFAULT '',
  `NUM_REGISTRO` varchar(20) NOT NULL DEFAULT '',
  `ULT_SAL_VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ULT_SAL_DATA` date NOT NULL DEFAULT '0000-00-00',
  `ULT_FERIAS_INICIO` date NOT NULL DEFAULT '0000-00-00',
  `ULT_FERIAS_FIM` date NOT NULL DEFAULT '0000-00-00',
  `REMUNERACAO1` decimal(10,2) NOT NULL DEFAULT '0.00',
  `REMUNERACAO2` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_CONTRAT` date NOT NULL DEFAULT '0000-00-00',
  `DATA_DEMISSAO` date NOT NULL DEFAULT '0000-00-00',
  `OBS_CONTRAT` text,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `OBSERVACOES` blob NOT NULL,
  `SENHA` varchar(80) NOT NULL DEFAULT '',
  `ACESSO` char(1) NOT NULL DEFAULT 'N',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `GERAR_PAGAMENTO` char(1) NOT NULL DEFAULT 'N',
  `SUPERVISOR` char(1) NOT NULL DEFAULT 'N',
  `ULT_SENHA` date NOT NULL DEFAULT '0000-00-00',
  `COMISSIONADO` char(1) NOT NULL DEFAULT 'S',
  `DEPART` int(10) NOT NULL DEFAULT '0',
  `SETOR` int(10) NOT NULL DEFAULT '0',
  `MOBILE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `DATA_ATIVACAO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data da ativacao',
  `BLOQUEADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Bloqueado S=Sim, N=Não',
  `TIPO_LOJA_MMN` int(10) DEFAULT NULL COMMENT 'Tipo de loja (tipo_loja)',
  `COD_CIDADE_IBGE` int(10) DEFAULT '0',
  `COD_PAIS_IBGE` char(4) NOT NULL DEFAULT '1058',
  `GESTOR_EQUIPE` enum('S','N') DEFAULT 'N',
  `COLABORADOR_SUPERVISOR_ID` int(10) DEFAULT NULL,
  `TIPO_CONFIG_EMAIL` varchar(10) DEFAULT 'HTML',
  `NOME_EMAIL` varchar(100) DEFAULT NULL,
  `ASSINATURA_EMAIL` text,
  `HOST_EMAIL` varchar(100) DEFAULT NULL,
  `USUARIO_EMAIL` varchar(50) DEFAULT NULL,
  `SENHA_EMAIL` varchar(50) DEFAULT NULL,
  `AUTENTICACAO_EMAIL` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `PORTA_EMAIL` int(10) DEFAULT '0',
  `GRUPO_USUARIO_ID` int(10) DEFAULT NULL,
  `DEPARTAMENTO_ID` int(10) DEFAULT NULL,
  `IMPORTACAO_ID` int(10) DEFAULT NULL,
  `COD_BARRAS` varchar(13) DEFAULT NULL COMMENT 'Codigo barras do vendedor',
  `id_saxweb` int(10) DEFAULT NULL COMMENT 'Id do colaborador no SAXWeb',
  `PRECODE_ID` int(10) DEFAULT NULL COMMENT 'Codigo precode correspondente',
  `TIPRECE_PRECODE_ID` int(10) DEFAULT NULL COMMENT 'Tipo de recebimento precode do colaborador afiliado',
  `MERCOS_ID` int(10) DEFAULT NULL,
  `VIRTUEMART_ID` int(10) DEFAULT NULL,
  `IDIOMA_SISTEMA` enum('PORTUGUES_BRASIL','ESPANHOL_CASTELHANO') DEFAULT 'PORTUGUES_BRASIL',
  `GERAR_RANQUE_VENDAS` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'S=Gerar ranque vendas, N=nao gerar',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `CLIENTE_ID` int(10) DEFAULT NULL COMMENT 'Codigo ID cliente vinculado para gerar credito',
  `SKYHUB_ID` varchar(20) DEFAULT NULL,
  `AVISAR_VENCIMENTO_ULTIMO_CONTATO` enum('S','N') DEFAULT 'N' COMMENT 'Aviso do vencimento do prazo para entrar em contato com cliente',
  `TIPO_RECEBIMENTO_SKYHUB_ID` int(10) DEFAULT NULL,
  `GERAR_TODAS_PARCELAS_SKYHUB` enum('S','N') DEFAULT 'N',
  `INTEGRACOMMERCE_ID` varchar(30) DEFAULT NULL,
  `TENTATIVAS_SENHA_ERRADA` int(11) DEFAULT NULL,
  `DATA_BLOQUEIO_SENHA_ERRADA` datetime DEFAULT NULL,
  `LIMITE_CONTA_CORRENTE_NEGATIVO` decimal(9,2) DEFAULT NULL,
  `SALDO_CONTA_CORRENTE` decimal(11,2) DEFAULT NULL,
  `TRAY_ID` varchar(100) DEFAULT NULL,
  `TRAYCORP_ID` varchar(100) DEFAULT NULL,
  `DROPSHIP_ATIVO` enum('S','N') DEFAULT 'N',
  `AVISAR_SOLICITACAO_ULTIMO_CUSTO` enum('S','N') DEFAULT 'N',
  `CONSIDERAR_PEDIDOS_VENDA` enum('S','N') DEFAULT 'N',
  `TIPO_PEDIDO` int(10) DEFAULT NULL,
  `ATUALIZAR_CLIENTES_VENDEDOR_AUT` enum('S','N') DEFAULT 'S',
  `URL_BI_MENU_VENDA` text,
  `URL_BI_MENU_COMPRA` text,
  `URL_BI_MENU_FINANCEIRO` text,
  `URL_BI_MENU_CONTABIL` text,
  `URL_BI_MENU_PPCP` text,
  `URL_BI_MENU_PEDAGOGICO` text,
  `URL_BI_MENU_EDITORA` text,
  `URL_BI_MENU_IMOBILIARIA` text,
  `URL_BI_MENU_PROJETO` text,
  `URL_BI_MENU_CRM` text,
  `CALCULO_CONTA_CORRENTE_ATIVA` enum('S','N') DEFAULT 'S',
  `SETOR_MKTZAP_ID` int(10) DEFAULT NULL,
  `OPERADOR_MKTZAP_ID` int(10) DEFAULT NULL,
  `GRAVAR_ORCAMENTO_SALDO_NEGATIVO` enum('S','N') DEFAULT 'S',
  `AUTENTICACAO_EMAIL_TLS` enum('N','S') NOT NULL DEFAULT 'N',
  `AUTENTICACAO_EMAIL_TLS_TIPO` enum('utNoTLSSupport','utUseImplicitTLS','utUseRequireTLS','utUseExplicitTLS') DEFAULT 'utUseImplicitTLS',
  `COMISSAO_FORNECEDOR_ID` int(11) DEFAULT '0',
  `COMISSAO_CENTRO_CUSTO_ID` int(11) DEFAULT '0',
  `COMISSAO_PLANO_CONTAS_ID` int(11) DEFAULT '0',
  `COMISSAO_PROJETO_ID` int(11) DEFAULT '0',
  `COMISSAO_ATIVIDADE_ID` int(11) DEFAULT '0',
  `CHAVE_PIX` varchar(500) DEFAULT NULL,
  `PRAZO_MESES_CONTA_CORRENTE` int(2) DEFAULT '0',
  `OPERADOR_XKEYCHAT` varchar(500) DEFAULT NULL,
  `DEPARTAMENTO_XKEYCHAT` varchar(500) DEFAULT NULL,
  `AVISAR_VENCIMENTO_FERIAS` enum('S','N') DEFAULT 'N' COMMENT 'receber alertas de vencimento de ferias',
  `FORNECEDOR_COPIA_ID` int(10) DEFAULT NULL COMMENT 'codigo ID do cad_forn.CODIGO',
  `AVISAR_VENCIMENTO_RECEBIMENTO` enum('S','N') DEFAULT 'N' COMMENT 'receber alertas de titulos a receber vencidos',
  `POSCONTROLE_USERS_ID` varchar(500) DEFAULT NULL,
  `HELENA_ID` text,
  `NOME_ATENDENTE_RTSOLUTION` varchar(100) DEFAULT NULL,
  `NUMERO_CNH` varchar(30) DEFAULT NULL COMMENT 'informar numero CNH com o dv, texto livre',
  `CARTEIRA_HELENA_ID` text,
  `PROJURIS_ID` text,
  `USUARIO_WINDOWS` text,
  `FOTO_PERFIL` varchar(50) DEFAULT NULL,
  `AVISAR_SOLICITACAO_APROVACAO` enum('S','N') DEFAULT 'N',
  `AVISAR_COTACAO_FATURAMENTO` enum('S','N') DEFAULT 'N',
  `PAG_INICIAL` int(10) DEFAULT '0',
  `PAG_UNICA` tinyint(4) DEFAULT '0',
  `CELULA_TRABALHO` int(10) DEFAULT NULL,
  `XKEY_USUARIO_ID` int(11) DEFAULT NULL COMMENT 'Id do usuario da Xkey (saxwebv2 users.id) para o login pelo e-mail e senha da Xkey; NULL = sem vinculo',
  `TROCAR_SENHA` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = trocar a senha no proximo acesso (definida pelo supervisor no SAX Web)',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `unq_usuario_mercos_id` (`MERCOS_ID`),
  UNIQUE KEY `unq_cad_vend_xkey_usuario` (`XKEY_USUARIO_ID`),
  KEY `APELIDO` (`APELIDO`),
  KEY `TIPO` (`TIPO`),
  KEY `NOME` (`NOME`),
  KEY `LOCALIDADE` (`ESTADO`,`CIDADE`),
  KEY `CPF` (`CPF`),
  KEY `FK_VENDEDOR_DEPARTAMENTO` (`DEPARTAMENTO_ID`),
  KEY `FK_VEND_GRUPO_USUARIO` (`GRUPO_USUARIO_ID`),
  KEY `CELULA_TRABALHO` (`CELULA_TRABALHO`),
  KEY `IDX_CAD_VEND_PROJURIS` (`PROJURIS_ID`(20)),
  CONSTRAINT `FK_VENDEDOR_DEPARTAMENTO` FOREIGN KEY (`DEPARTAMENTO_ID`) REFERENCES `modelo_principal`.`departamento` (`ID`),
  CONSTRAINT `cad_vend_ibfk_1` FOREIGN KEY (`GRUPO_USUARIO_ID`) REFERENCES `modelo_principal`.`grupo_usuario` (`ID`) ON UPDATE NO ACTION,
  CONSTRAINT `cad_vend_ibfk_2` FOREIGN KEY (`GRUPO_USUARIO_ID`) REFERENCES `modelo_principal`.`grupo_usuario` (`ID`) ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Vendedores/Funcionários/Indicações';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_vend_auditoria`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_vend_auditoria` (
  `ID_AUDITORIA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_USUARIO` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do usuário',
  `LIG_ID_USUARIO_HIST` int(10) NOT NULL DEFAULT '0',
  `MENSAGEM` text CHARACTER SET utf8 NOT NULL COMMENT 'Mensagem de auditagem, pode ser manual (usuário) ou automatico (sistema)',
  `DATA_REGISTRO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data do registro (current_date)',
  `HORA_REGISTRO` time NOT NULL DEFAULT '00:00:00',
  PRIMARY KEY (`ID_AUDITORIA`) USING BTREE,
  KEY `IX_USUARIO_AUDITORIA_USUARIO` (`LIG_ID_USUARIO`) USING BTREE,
  KEY `IX_USUARIO_HIST_AUDITORIA_USUARIO` (`LIG_ID_USUARIO_HIST`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Histórico de observações do colaborador';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `carac_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `carac_grade` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `DESCRICAO_REDUZIDA` varchar(50) DEFAULT NULL,
  `SITE` enum('S','N') DEFAULT 'N',
  `MAGENTO_ID` int(10) DEFAULT NULL,
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `CARACTERISTICA_WAPSTORE_ID` varchar(5) DEFAULT NULL,
  `CARACTERISTICA_VISUAL` enum('S','N') DEFAULT 'N',
  `CARACTERISTICA_PLUG4MARKET` enum('COR','TAMANHO','VOLTAGEM','SABOR','GENERO','CAMPO_EXTRA') DEFAULT NULL,
  `MERCOS_ID` varchar(50) DEFAULT NULL,
  `ORDEM` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_CARAC_GRADE_DESCRICAO` (`DESCRICAO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Características de Grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `carac_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `carac_prod` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `CARAC` int(10) NOT NULL DEFAULT '0',
  `VALOR` varchar(20) DEFAULT '0,0000000',
  `MULT` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Multiplicar? (N = Não; S = Sim)',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CARACPROD` (`PRODUTO`,`CARAC`) USING BTREE,
  KEY `CARAC` (`CARAC`),
  CONSTRAINT `carac_prod_ibfk_2` FOREIGN KEY (`CARAC`) REFERENCES `caracteristicas` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Características do Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `caracteristica_padronizado`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `caracteristica_padronizado` (
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `CARACTERISTICA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR` varchar(20) DEFAULT '0,0000000',
  `MULT` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Multiplicar? (N = Não; S = Sim)',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_CARACTERISTICA_PADRONIZADO` (`PADRONIZADO_ID`,`CARACTERISTICA_ID`) USING BTREE,
  KEY `FK_CARAC_PADRONIZADO_CARACTERISTICA_ID` (`CARACTERISTICA_ID`),
  KEY `FK_CARAC_PADRONIZADO_PADRONIZADO_ID` (`PADRONIZADO_ID`),
  CONSTRAINT `FK_CARAC_PADRONIZADO_CARACTERISTICA_ID` FOREIGN KEY (`CARACTERISTICA_ID`) REFERENCES `caracteristicas` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CARAC_PADRONIZADO_PADRONIZADO_ID` FOREIGN KEY (`PADRONIZADO_ID`) REFERENCES `cad_padr` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Características do Padronizado';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `caracteristicas`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `caracteristicas` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `UNIDADE` char(3) NOT NULL DEFAULT 'UND',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `UTILIZADA_CALCULO_PESO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Estrutura cadastrada para calculo do peso dos produtos nos parametros do sistema',
  `UTILIZADA_CALCULO_VOLUME` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Estrutura cadastrada para calculo do volume dos produtos nos parametros do sistema',
  `DESCRICAO_REDUZIDA` varchar(50) DEFAULT NULL,
  `TIPO` enum('NUMERO','TEXTO') DEFAULT 'NUMERO',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Características de Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `caracteristicas_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `caracteristicas_grade` (
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `CARAC` int(10) NOT NULL DEFAULT '0',
  `VALOR` varchar(20) DEFAULT '0,0000000',
  `MULT` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Multiplicar? (N = Não; S = Sim)',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_CARACPROD` (`GRADE_ID`,`CARAC`) USING BTREE,
  KEY `CARAC` (`CARAC`),
  CONSTRAINT `caracteristicas_grade_ibfk_2` FOREIGN KEY (`CARAC`) REFERENCES `caracteristicas` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Características da Grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `categoria_grupo_p4m_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `categoria_grupo_p4m_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `PLUG4MARKET_ID` text NOT NULL,
  `PLUG4MARKET_ALTERNATIVE_ID` text NOT NULL,
  `PLUG4MARKET_DESCRICAO` text NOT NULL,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_CATEGORIA_GRUPO_P4M_IDS_GRUPO` (`GRUPO_ID`),
  KEY `FK_CATEGORIA_GRUPO_P4M_IDS_EMPRESA` (`EMPRESA_ID`),
  CONSTRAINT `FK_CATEGORIA_GRUPO_P4M_IDS_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CATEGORIA_GRUPO_P4M_IDS_GRUPO` FOREIGN KEY (`GRUPO_ID`) REFERENCES `cad_pgru` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `categoria_grupo_vtex_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `categoria_grupo_vtex_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `VTEX_ID` text NOT NULL,
  `VTEX_DESCRICAO` text NOT NULL,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_CATEGORIA_GRUPO_VTEX_IDS_GRUPO` (`GRUPO_ID`),
  KEY `FK_CATEGORIA_GRUPO_VTEX_IDS_EMPRESA` (`EMPRESA_ID`),
  CONSTRAINT `FK_CATEGORIA_GRUPO_VTEX_IDS_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CATEGORIA_GRUPO_VTEX_IDS_GRUPO` FOREIGN KEY (`GRUPO_ID`) REFERENCES `cad_pgru` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `categoria_padronizado_wapstore`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `categoria_padronizado_wapstore` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) DEFAULT '0',
  `EMPRESA_ID` int(10) DEFAULT '0',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `PRINCIPAL` enum('S','N') DEFAULT 'N',
  `DESCRICAO` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `FK_categoria_padronizado_wapstore_cad_padr` (`PADRONIZADO_ID`) USING BTREE,
  CONSTRAINT `FK_categoria_padronizado_wapstore_cad_padr` FOREIGN KEY (`PADRONIZADO_ID`) REFERENCES `cad_padr` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `categoria_produto_wapstore`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `categoria_produto_wapstore` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `PRINCIPAL` enum('S','N') DEFAULT 'N',
  `DESCRICAO` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_CATEGORIA_PRODUTO_WAPSTORE_PRODUTO` (`PRODUTO_ID`),
  CONSTRAINT `FK_CATEGORIA_PRODUTO_WAPSTORE_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `categoria_subgrupo_p4m_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `categoria_subgrupo_p4m_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SUBGRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `PLUG4MARKET_ID` text NOT NULL,
  `PLUG4MARKET_ALTERNATIVE_ID` text NOT NULL,
  `PLUG4MARKET_DESCRICAO` text NOT NULL,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_CATEGORIA_SUBGRUPO_P4M_IDS_GRUPO` (`SUBGRUPO_ID`),
  KEY `FK_CATEGORIA_SUBGRUPO_P4M_IDS_EMPRESA` (`EMPRESA_ID`),
  CONSTRAINT `FK_CATEGORIA_SUBGRUPO_P4M_IDS_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CATEGORIA_SUBGRUPO_P4M_IDS_GRUPO` FOREIGN KEY (`SUBGRUPO_ID`) REFERENCES `subgrupos` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `categoria_subgrupo_vtex_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `categoria_subgrupo_vtex_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SUBGRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `VTEX_ID` text NOT NULL,
  `VTEX_DESCRICAO` text NOT NULL,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_CATEGORIA_SUBGRUPO_VTEX_IDS_GRUPO` (`SUBGRUPO_ID`),
  KEY `FK_CATEGORIA_SUBGRUPO_VTEX_IDS_EMPRESA` (`EMPRESA_ID`),
  CONSTRAINT `FK_CATEGORIA_SUBGRUPO_VTEX_IDS_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CATEGORIA_SUBGRUPO_VTEX_IDS_GRUPO` FOREIGN KEY (`SUBGRUPO_ID`) REFERENCES `subgrupos` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `centro_distribuicao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `centro_distribuicao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `DATA_CADASTRO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `TRAYCORP_ID` int(10) DEFAULT NULL,
  `PRECODE_ID` varchar(50) DEFAULT NULL,
  `INTELIPOST_ID` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `checklists`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `checklists` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` char(100) NOT NULL DEFAULT '',
  `CONTRIB` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Check-lists';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cidades_fornecedor`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cidades_fornecedor` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `SIGLA` varchar(5) NOT NULL DEFAULT '0' COMMENT 'Sigla da cidade usado pela transportadora',
  `CIDADE` varchar(50) NOT NULL DEFAULT '0',
  `UF` varchar(2) NOT NULL DEFAULT '0',
  `CEP_INI` varchar(8) NOT NULL DEFAULT '0' COMMENT 'Faixa de CEP inicial',
  `CEP_FIN` varchar(8) NOT NULL DEFAULT '0' COMMENT 'Faixa de CEP final',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `ID_FORN` (`FORNECEDOR_ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cidades_regra_issqn`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cidades_regra_issqn` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `REGRA_ISSQN_ID` int(10) NOT NULL DEFAULT '0',
  `CODIGO_IBGE` char(7) DEFAULT NULL,
  `CODIGO_SERVICO_MUNICIPIO` varchar(10) DEFAULT NULL,
  `CODIGO_BENEFICIO_MUNICIPIO` varchar(20) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_CIDADES_REGRA_ISSQN_REGRA` (`REGRA_ISSQN_ID`),
  CONSTRAINT `FK_CIDADES_REGRA_ISSQN_REGRA` FOREIGN KEY (`REGRA_ISSQN_ID`) REFERENCES `regras_issqn` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `class_fiscal`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `class_fiscal` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `NCM` char(10) NOT NULL DEFAULT '0000.00.00',
  `EX` char(2) NOT NULL DEFAULT '00',
  `DESCRICAO` text,
  `CODIGO_EFD` int(10) DEFAULT NULL COMMENT 'Codigo referente tabela 4.3.11 EFD-Contribuições',
  `GERAR_EFD` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Gera contribuição previdenciaria - bloco P/EFD',
  `CODIGO_IBPT` int(11) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `DATA_INICIO` date DEFAULT NULL,
  `DATA_FIM` date DEFAULT NULL,
  `NUMERO_ATO` varchar(10) DEFAULT NULL,
  `ANO_ATO` varchar(4) DEFAULT NULL,
  `QTDE_ALERTAS_VALIDADE` int(10) DEFAULT NULL COMMENT 'Quantidade de alertas de validade vencendo',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `NCM` (`NCM`,`EX`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Classificações Fiscais de Produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `class_fiscal_temp`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `class_fiscal_temp` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CLASS_FISCAL_ID` int(10) DEFAULT NULL,
  `NCM` char(10) NOT NULL DEFAULT '0000.00.00',
  `DESCRICAO` text,
  `TIPO` varchar(15) DEFAULT '0',
  `DATA_INICIO` date DEFAULT NULL,
  `DATA_FIM` date DEFAULT NULL,
  `TIPO_ATO` varchar(20) DEFAULT NULL,
  `NUMERO_ATO` varchar(10) DEFAULT NULL,
  `ANO_ATO` int(4) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Classificações Fiscais de Produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `classificacao_produto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `classificacao_produto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `SUPERIOR` int(10) NOT NULL DEFAULT '0',
  `COD_CLASSIFICACAO` varchar(50) NOT NULL DEFAULT '',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Sim, N = Não',
  `ID_CLASSIFICACAO_TITULAR` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo reduzido da classificacao titular',
  `DATA_CADASTRO` date DEFAULT '0000-00-00',
  PRIMARY KEY (`ID`) USING BTREE,
  UNIQUE KEY `FK_COD_CLASSIFICACAO` (`COD_CLASSIFICACAO`) USING BTREE,
  KEY `FK_NOME` (`NOME`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Classificacao de Produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cli_ativ`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cli_ativ` (
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `ATIVIDADE` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CLIATIV` (`CLIENTE`,`ATIVIDADE`),
  KEY `CLIENTE` (`CLIENTE`),
  KEY `ATIVIDADE` (`ATIVIDADE`),
  CONSTRAINT `cli_ativ_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Atividades/Profissões do Cliente';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cli_aval`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cli_aval` (
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0',
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `TELEFONE` varchar(15) NOT NULL DEFAULT '',
  `RAMAL` varchar(5) NOT NULL DEFAULT '',
  `FAX` varchar(15) NOT NULL DEFAULT '',
  `CELULAR` varchar(15) NOT NULL DEFAULT '',
  `EMAIL` varchar(50) NOT NULL DEFAULT '',
  `OBSERVACOES` varchar(255) NOT NULL DEFAULT '',
  `SETOR` varchar(20) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CLIAVAL` (`CLIENTE`,`SEQUENCIA`),
  KEY `NOME` (`NOME`),
  CONSTRAINT `cli_aval_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Contatos do Cliente';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cli_cont`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cli_cont` (
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0',
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `DATA_NASC` date NOT NULL DEFAULT '0000-00-00',
  `TELEFONE` varchar(15) DEFAULT '',
  `RAMAL` varchar(5) NOT NULL DEFAULT '',
  `FAX` varchar(15) DEFAULT '',
  `CELULAR` varchar(15) DEFAULT '',
  `EMAIL` varchar(200) DEFAULT '',
  `OBSERVACOES` varchar(255) NOT NULL DEFAULT '',
  `SETOR` varchar(20) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `COMPRADOR` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Comprador (S/N)',
  `RECEBER_CATALOGO` enum('S','N') DEFAULT 'N',
  `ENDERECO` varchar(100) NOT NULL DEFAULT '',
  `NUMERO` varchar(10) NOT NULL DEFAULT '',
  `COMPLEMENTO` varchar(255) NOT NULL DEFAULT '',
  `BAIRRO` varchar(100) NOT NULL DEFAULT '',
  `CEP` char(9) NOT NULL DEFAULT '00000-000',
  `CIDADE` varchar(50) NOT NULL DEFAULT '',
  `ESTADO` char(2) NOT NULL DEFAULT '',
  `PAIS` char(4) NOT NULL DEFAULT '1058',
  `EMAIL_ENDERECO` varchar(100) NOT NULL DEFAULT '',
  `CODIGO_CIDADE_IBGE` int(10) DEFAULT '0',
  `CNO` varchar(20) DEFAULT NULL,
  `CNO_DESTACAR_NFE` enum('S','N') DEFAULT 'N',
  `CNI` varchar(20) DEFAULT NULL,
  `CNI_DESTACAR_NFE` enum('S','N') DEFAULT 'N',
  `IDENTIFICADOR` varchar(100) DEFAULT '',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CLICONT` (`CLIENTE`,`SEQUENCIA`),
  KEY `NOME` (`NOME`),
  CONSTRAINT `cli_cont_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Contatos do Cliente';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cli_indicacoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cli_indicacoes` (
  `CLIENTE` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do cliente',
  `INDICADO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo do cliente indicado',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CLIINDICACOES` (`CLIENTE`,`INDICADO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tabela de indicações do cliente MMN';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cli_socios`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cli_socios` (
  `CLIENTE` int(10) DEFAULT '0',
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0',
  `SOCIO` varchar(50) NOT NULL DEFAULT '',
  `CPF` varchar(14) NOT NULL DEFAULT '',
  `DATA_NASC` date NOT NULL DEFAULT '0000-00-00',
  `QUOTA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CLISOCIOS` (`CLIENTE`,`SEQUENCIA`),
  KEY `SOCIO` (`SOCIO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Sócios do Cliente';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cliente_especialidade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cliente_especialidade` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `ESPECIALIDADE_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_ESPECIALIDADE_CLIENTE` (`CLIENTE_ID`),
  KEY `FK_ESPECIALIDADE_CLIENTE_ESPE` (`ESPECIALIDADE_ID`),
  CONSTRAINT `FK_ESPECIALIDADE_CLIENTE` FOREIGN KEY (`CLIENTE_ID`) REFERENCES `cad_clie` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_ESPECIALIDADE_CLIENTE_ESPE` FOREIGN KEY (`ESPECIALIDADE_ID`) REFERENCES `especialidades` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cliente_formas_pagamento`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cliente_formas_pagamento` (
  `Id` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `FORMA_PAGAMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIA` int(3) NOT NULL DEFAULT '0',
  PRIMARY KEY (`Id`),
  UNIQUE KEY `UNQ_CLIENTE_FORMA_PAGAMENTO` (`CLIENTE_ID`,`FORMA_PAGAMENTO_ID`),
  KEY `IDX_CLIENTE_PAGAMENTO_CLIENTE` (`CLIENTE_ID`),
  KEY `FK_CLIENTE_PGTO_PAGAMENTO` (`FORMA_PAGAMENTO_ID`),
  CONSTRAINT `FK_CLIENTE_PGTO_CLIENTE` FOREIGN KEY (`CLIENTE_ID`) REFERENCES `cad_clie` (`CODIGO`),
  CONSTRAINT `FK_CLIENTE_PGTO_PAGAMENTO` FOREIGN KEY (`FORMA_PAGAMENTO_ID`) REFERENCES `cad_fpgt` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Relacionamento entre clientes e suas formas de pagamento';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cliente_formas_pagamento_backup_vinculos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cliente_formas_pagamento_backup_vinculos` (
  `Id` int(10) NOT NULL DEFAULT '0',
  `CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `FORMA_PAGAMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIA` int(3) NOT NULL DEFAULT '0'
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cliente_mercos_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cliente_mercos_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MERCOS` enum('S','N') NOT NULL DEFAULT 'N',
  `SEGMENTO_MERCOS_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cliente_mercos_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cliente_mercos_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_MERCOS_IDS` (`CLIENTE_ID`,`MERCOS_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cliente_tipos_recebimento`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cliente_tipos_recebimento` (
  `Id` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `TIPO_RECEBIMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIA` int(3) NOT NULL DEFAULT '0',
  PRIMARY KEY (`Id`),
  UNIQUE KEY `UNQ_CLIENTE_TIPO_RECEBIMENTO` (`CLIENTE_ID`,`TIPO_RECEBIMENTO_ID`),
  KEY `IDX_CLIENT_RECEBIMENTO_CLIENTE` (`CLIENTE_ID`),
  KEY `IDX_CLIENT_RECEBTO_RECEBIMENTO` (`TIPO_RECEBIMENTO_ID`),
  CONSTRAINT `FK_CLIENTE_RECEBIMENTO_CLIENTE` FOREIGN KEY (`CLIENTE_ID`) REFERENCES `cad_clie` (`CODIGO`),
  CONSTRAINT `FK_CLIENTE_RECEBTO_RECEBIMENTO` FOREIGN KEY (`TIPO_RECEBIMENTO_ID`) REFERENCES `modelo_financeiro`.`tip_rece` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Relacionamento entre clientes e seus tipos de recebimento';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cliente_tipos_recebimento_backup_vinculos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cliente_tipos_recebimento_backup_vinculos` (
  `Id` int(10) NOT NULL DEFAULT '0',
  `CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `TIPO_RECEBIMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIA` int(3) NOT NULL DEFAULT '0'
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `clientes_subregiao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `clientes_subregiao` (
  `SUBREGIAO` int(10) NOT NULL DEFAULT '0',
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `PRIOR` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CLIENTESSUBREGIAO` (`SUBREGIAO`,`CLIENTE`),
  KEY `PRIOR` (`PRIOR`),
  KEY `SUBREGIAO` (`SUBREGIAO`),
  KEY `CLIENTE` (`CLIENTE`),
  CONSTRAINT `clientes_subregiao_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Clientes da Subregião';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `colaborador_ausencia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `colaborador_ausencia` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `INICIO` date NOT NULL,
  `FIM` date NOT NULL,
  `TIPO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F folga, A atestado, T treinamento, O outro',
  `MINUTOS_DIA` int(10) DEFAULT NULL COMMENT 'Vazio = dia inteiro, senão, minutos ausentes em cada dia do período',
  `MOTIVO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_COLABORADOR_AUSENCIA` (`COLABORADOR_ID`,`INICIO`),
  KEY `IDX_COLABORADOR_AUSENCIA_PERIODO` (`INICIO`,`FIM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: ausências do colaborador (capacidade da equipe)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `colaborador_custo_hora`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `colaborador_custo_hora` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `VIGENCIA_INICIO` date NOT NULL COMMENT 'Vale desta data até a véspera da próxima vigência',
  `CUSTO_HORA` decimal(12,2) NOT NULL,
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_COLABORADOR_CUSTO_HORA` (`COLABORADOR_ID`,`VIGENCIA_INICIO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: custo/hora dos colaboradores com vigência';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `colaborador_jornada`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `colaborador_jornada` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO (uma jornada por colaborador)',
  `MINUTOS_SEG` int(10) NOT NULL DEFAULT '0' COMMENT 'Minutos de trabalho na segunda-feira',
  `MINUTOS_TER` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_QUA` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_QUI` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_SEX` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_SAB` int(10) NOT NULL DEFAULT '0',
  `MINUTOS_DOM` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_FERIADOS` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL cujos feriados valem para a pessoa (vazio = todas as empresas)',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_COLABORADOR_JORNADA` (`COLABORADOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: jornada semanal do colaborador (capacidade da equipe)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `com_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `com_grade` (
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `SUBPRODUTO` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PERDA` decimal(16,7) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_COMGRADE` (`GRADE`,`SEQ`),
  UNIQUE KEY `uk_com_grade_grade_subproduto` (`GRADE`,`SUBPRODUTO`),
  KEY `SUBPRODUTO` (`SUBPRODUTO`),
  CONSTRAINT `com_grade_ibfk_1` FOREIGN KEY (`GRADE`) REFERENCES `grades` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Subprodutos que Compõe a Grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `com_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `com_prod` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `SUBPRODUTO` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PERDA` decimal(16,7) DEFAULT NULL,
  `ORIGEM` enum('ESTRUTURA','CARACTERISTICA_GRADE') NOT NULL DEFAULT 'ESTRUTURA',
  `SETOR_ID` int(10) DEFAULT NULL COMMENT 'Setor (setores.CODIGO) do subproduto na estrutura',
  `CELULA_ID` int(10) DEFAULT NULL COMMENT 'Celula de trabalho (celulas_trab.CODIGO) do subproduto na estrutura',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_COMPROD` (`PRODUTO`,`SEQ`,`SUBPRODUTO`),
  KEY `SUBPRODUTO` (`SUBPRODUTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Subprodutos que Compõe o Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `com_serv`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `com_serv` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `SERVICO` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_COMSERV` (`PRODUTO`,`SEQ`),
  KEY `SERVICO` (`SERVICO`),
  CONSTRAINT `com_serv_ibfk_1` FOREIGN KEY (`SERVICO`) REFERENCES `cad_serv` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Serviços Empregados na Produção do Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `com_serv_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `com_serv_grade` (
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `SERVICO` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_COMSERV` (`GRADE`,`SEQ`),
  KEY `SERVICO` (`SERVICO`),
  CONSTRAINT `com_serv_grade_servico` FOREIGN KEY (`SERVICO`) REFERENCES `cad_serv` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Serviços Empregados na Produção do Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `comp_margem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `comp_margem` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `PERC` decimal(6,3) NOT NULL DEFAULT '0.000',
  `TIPO` enum('O','C','I','T') NOT NULL DEFAULT 'O' COMMENT 'O = (Outro); C = Comissões; I = Impostos; T = Taxas',
  `DESPESA` enum('F','V') NOT NULL DEFAULT 'V' COMMENT 'F = Despesa Fixa; V = Despesa Variável',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativa, N = Inativa (SAX Web)',
  PRIMARY KEY (`CODIGO`),
  KEY `TIPO` (`TIPO`),
  KEY `DESPESA` (`DESPESA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Composição da Margem dos Produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `conf_ftp_mercadolivre`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `conf_ftp_mercadolivre` (
  `id_ftp_mercadolivre` int(10) NOT NULL AUTO_INCREMENT,
  `host` varchar(55) DEFAULT NULL,
  `usuario` varchar(55) DEFAULT NULL,
  `senha` varchar(55) DEFAULT NULL,
  `caminho` varchar(55) DEFAULT NULL,
  `porta` int(4) DEFAULT NULL,
  PRIMARY KEY (`id_ftp_mercadolivre`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `config_declara`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `config_declara` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT COMMENT 'CODIGO',
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `FORMATO` enum('H','M') NOT NULL DEFAULT 'M' COMMENT 'H = HTML; M = MATRICIAL',
  `CONFIGURACAO` longtext NOT NULL,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `SEXTO_OITAVO` char(1) NOT NULL DEFAULT 'S',
  `CONDENSADO` char(1) NOT NULL DEFAULT 'N',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICÃO` (`DESCRICAO`),
  KEY `FORMATO` (`FORMATO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=DYNAMIC COMMENT='Configuração de declaração simples: Cliente, Fornecedor';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `config_impressao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `config_impressao` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `TIPO_DOC` enum('C','DV','OC','OV','OS','PC','PL','PR','PV','LT','EM') NOT NULL DEFAULT 'C' COMMENT 'C = Contrato; DV = Devolução de Venda; OC = Orçamento de Compra; OV = Orçamento de Venda; OS = Ordem de Serviço; PC = Pedido de Compra; PL = Planejamento; PR = Produção; PV = Pedido de Venda; LT = Laudo Técnico; EM = Envio de Email',
  `FORMATO` enum('H','M','T') DEFAULT 'M',
  `NUM_PROD` int(10) NOT NULL DEFAULT '0',
  `NUM_SUBPROD` int(10) NOT NULL DEFAULT '0',
  `NUM_SERV` int(10) NOT NULL DEFAULT '0',
  `NUM_CHEC` int(10) NOT NULL DEFAULT '0',
  `NUM_PARC` int(10) NOT NULL DEFAULT '0',
  `ORDEM_PROD` enum('I','C','B','R','D','L') NOT NULL DEFAULT 'I' COMMENT 'I = Item; C = Código; B = Cód. de Barras; R = Referência; D = Descrição; L = Local do produto',
  `NUM_VEND` int(10) NOT NULL DEFAULT '0',
  `IMPR_PROD` enum('*','F','NF','S','NS') NOT NULL DEFAULT '*' COMMENT '* = (Todos); F = Faturados; NF = Não Faturados; S = Separados; NS = Não Separados',
  `GRADE_UNICA` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `TRACOS` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `FORM_RAZAO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `PADRAO` enum('','X') NOT NULL DEFAULT '' COMMENT '_ = Não; X = Sim',
  `CONFIGURACAO` longtext NOT NULL,
  `DIF_REPROVADO` enum('D','T','R') NOT NULL DEFAULT 'T' COMMENT 'D=Diferente de Reprovado, T=Todos, R=Diferente de Repasse',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Filial',
  `NUMERO_PARCELA_SERVICO` int(10) DEFAULT '0',
  `NUM_CONTATO` int(3) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `TIPO_DOC` (`TIPO_DOC`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Configurações de Impressão de Contr., Orç., O.S. e Ped.';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `config_registros_migracao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `config_registros_migracao` (
  `id` int(11) NOT NULL AUTO_INCREMENT COMMENT 'Código de identificação da tabela.',
  `id_tabela_migracao` int(11) NOT NULL COMMENT 'Código de identificação da tabela _publico.config_tabelas_migracao.',
  `id_sax` int(11) NOT NULL COMMENT 'Referente ao código do registro importado gerado pelo SAX.',
  `id_migracao` int(11) NOT NULL COMMENT 'Referente ao código cadastrado no sistema migrado.',
  `id_sax_cc` int(11) DEFAULT NULL COMMENT 'Referente ao código do registro importado gerado pelo SAX em casos de chave composta, na ordem da tabela.',
  `tipo` char(1) DEFAULT NULL COMMENT 'Para ser utilizado em tabelas com auto-relacionamento os quais teram mais de um vinculo',
  PRIMARY KEY (`id`),
  KEY `idx_id_tabela_migracao_id_migracao` (`id_tabela_migracao`,`id_migracao`) USING BTREE,
  KEY `idx_id_tabela_migracao_id_migracao_tipo` (`id_tabela_migracao`,`id_migracao`,`tipo`) USING BTREE,
  CONSTRAINT `fk_config_registros_migracao_config_tabelas_migracao` FOREIGN KEY (`id_tabela_migracao`) REFERENCES `config_tabelas_migracao` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `config_tabelas_migracao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `config_tabelas_migracao` (
  `id` int(11) NOT NULL AUTO_INCREMENT COMMENT 'Código de identificação da tabela.',
  `nome_tabela_sax` varchar(60) NOT NULL COMMENT 'Referente a tabela do sax a qual o registro foi migrado.',
  `nome_tabela_externa` varchar(60) NOT NULL COMMENT 'Referente a tabela externa da qual foi extraida a informação migrada.',
  `total_registros` int(11) NOT NULL COMMENT 'Total de registros da tabela externa que devem ser migrados.',
  `ordem` int(11) NOT NULL COMMENT 'Ordem de importação da tabela',
  `checked` int(11) NOT NULL DEFAULT '1' COMMENT 'Importar S/N | 0-1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_nome_tabela_externa` (`nome_tabela_externa`) USING BTREE,
  KEY `idx_nome_tabela_sax` (`nome_tabela_sax`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `configuracao_grid_usuario`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `configuracao_grid_usuario` (
  `ID` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo da configuracao de grid do usuario',
  `LIG_ID_USUARIO` int(10) NOT NULL COMMENT 'Codigo do usuario',
  `FORMULARIO` varchar(255) NOT NULL COMMENT 'Formulario onde se encontra a Grid',
  `COMPONENTE` varchar(255) NOT NULL COMMENT 'Nome da Grid Salva',
  `CONFIGURACAO` longtext NOT NULL COMMENT 'Configuracao da Grid',
  `PADRAO` varchar(5) DEFAULT NULL COMMENT 'Indica se a configuracao salva e a padrao',
  PRIMARY KEY (`ID`),
  KEY `IDX_LIG_ID_USUARIO` (`LIG_ID_USUARIO`),
  KEY `IX_FORMULARIO` (`FORMULARIO`),
  KEY `IX_COMPONENTE` (`COMPONENTE`),
  CONSTRAINT `FK_CONFIGURA_GRID_USUARIO_USU` FOREIGN KEY (`LIG_ID_USUARIO`) REFERENCES `cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Configuracoes das grids dos usuarios';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cor`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cor` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `ID_FAMILIA_CORES` int(10) DEFAULT NULL COMMENT 'Codigo da familia de cores',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNIQUE_DESCRICAO` (`DESCRICAO`),
  KEY `FK_COR_FAMILIA_CORES` (`ID_FAMILIA_CORES`),
  CONSTRAINT `FK_COR_FAMILIA_CORES` FOREIGN KEY (`ID_FAMILIA_CORES`) REFERENCES `familia_cores` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cor_armacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cor_armacao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_cor_armacao` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cor_secundaria_bracos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cor_secundaria_bracos` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_cor_secundaria_bracos` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cores`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cores` (
  `USUARIO` int(10) NOT NULL DEFAULT '0',
  `COR1` varchar(20) DEFAULT '$004080FF',
  `COR2` varchar(20) DEFAULT '$00FFB720',
  `COR3` varchar(20) DEFAULT '$0000B700',
  `COR4` varchar(20) DEFAULT '$00F2E4D7',
  `COR5` varchar(20) DEFAULT '$006A6AFF',
  `COR6` varchar(20) DEFAULT '$00FF6FFF',
  `COR7` varchar(20) DEFAULT '$00888888',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`USUARIO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `crm_estrategia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `crm_estrategia` (
  `ID_ESTRATEGIA` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_EMPRESA` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `SITUACAO` varchar(5) NOT NULL DEFAULT 'True',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date DEFAULT '0000-00-00',
  PRIMARY KEY (`ID_ESTRATEGIA`),
  UNIQUE KEY `UNQ_ESTRATEGIA_NOME` (`LIG_ID_EMPRESA`,`DESCRICAO`),
  KEY `IX_ESTRATEGIA_EMPRESA` (`LIG_ID_EMPRESA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `crm_estrategia_fase`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `crm_estrategia_fase` (
  `ID_REGISTRO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_ESTRATEGIA` int(10) NOT NULL DEFAULT '0',
  `LIG_ID_FASE` int(10) NOT NULL DEFAULT '0' COMMENT 'Tipo de registro no cadastro de status',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`ID_REGISTRO`),
  KEY `IX_EF_ESTRATEGIA` (`LIG_ID_ESTRATEGIA`),
  KEY `IX_EF_FASE` (`LIG_ID_FASE`),
  CONSTRAINT `FK_EF_ESTRATEGIA` FOREIGN KEY (`LIG_ID_ESTRATEGIA`) REFERENCES `crm_estrategia` (`ID_ESTRATEGIA`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `custo_produto_dropship`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `custo_produto_dropship` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `CUSTO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `ORIGEM` enum('API','SAX','SOLICITACAO_ALTERACAO_CUSTO') NOT NULL DEFAULT 'SAX',
  `DATA` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `CUSTO_MEDIO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PERCENTUAL_LBC` decimal(6,2) NOT NULL DEFAULT '0.00',
  `PERCENTUAL_LBV` decimal(6,2) NOT NULL DEFAULT '0.00',
  `VALOR_LBC` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PRECO_VENDA` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PERCENTUAL_IPI` decimal(6,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  KEY `FK_CUSTO_PRODUTO_DROPSHIP_PRODUTO` (`PRODUTO_ID`),
  CONSTRAINT `FK_CUSTO_PRODUTO_DROPSHIP_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `decote`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `decote` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_decote` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `desc_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `desc_prod` (
  `CLIENTE` int(10) DEFAULT '0',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_DESCPROD` (`CLIENTE`,`PRODUTO`),
  KEY `PRODUTO` (`PRODUTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Descontos Especiais de Produtos por Clientes';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `descmax_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `descmax_grade` (
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `TABELA` int(10) NOT NULL DEFAULT '0',
  `UNIDADE` int(10) NOT NULL DEFAULT '0',
  `PERC` decimal(5,2) NOT NULL DEFAULT '0.00',
  `VALOR` decimal(15,5) NOT NULL DEFAULT '0.00000',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `LIG_COD_REFERENCIA` int(10) NOT NULL DEFAULT '0',
  `PERC_PROMOCIONAL` decimal(5,2) NOT NULL DEFAULT '0.00',
  `VALOR_PROMOCIONAL` decimal(15,5) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_DESCMAXPROD` (`GRADE`,`TABELA`,`UNIDADE`),
  CONSTRAINT `descmax_grade_ibfk_1` FOREIGN KEY (`GRADE`) REFERENCES `grades` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Descontos Máximos da Grade por Unidade e Tabela de Preço';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `descmax_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `descmax_prod` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `TABELA` int(10) NOT NULL DEFAULT '0',
  `UNIDADE` int(10) NOT NULL DEFAULT '0',
  `PERC` decimal(5,2) NOT NULL DEFAULT '0.00',
  `VALOR` decimal(15,5) NOT NULL DEFAULT '0.00000',
  `LIG_COD_REFERENCIA` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `PERC_PROMOCIONAL` float(5,2) NOT NULL DEFAULT '0.00',
  `VALOR_PROMOCIONAL` decimal(15,5) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_DESCMAXPROD` (`PRODUTO`,`TABELA`,`UNIDADE`,`LIG_COD_REFERENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Descontos Máximos do Produto por Unidade e Tabela de Preço';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `empresas_regra_desconto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `empresas_regra_desconto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `REGRA_DESCONTO_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_EMPRESA_REGRA_DESCONTO_EMPRESA` (`EMPRESA_ID`),
  KEY `FK_EMPRESA_REGRA_DESCONTO_REGRA` (`REGRA_DESCONTO_ID`),
  CONSTRAINT `FK_EMPRESA_REGRA_DESCONTO_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_EMPRESA_REGRA_DESCONTO_REGRA` FOREIGN KEY (`REGRA_DESCONTO_ID`) REFERENCES `regras_desconto` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `especialidades`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `especialidades` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `ESPECIFICACAO` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `estados`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `estados` (
  `CODIGO` char(2) NOT NULL DEFAULT '00',
  `SIGLA` char(2) NOT NULL DEFAULT '',
  `NOME` varchar(20) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `SIGLA` (`SIGLA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=COMPACT COMMENT='Estados';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `estilo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `estilo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_estilo` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `estoque_produto_protheuswms`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `estoque_produto_protheuswms` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `ARMAZEM` varchar(20) DEFAULT NULL,
  `CODIGO_PRODUTO_LISA` varchar(20) DEFAULT NULL,
  `SALDO` int(11) NOT NULL DEFAULT '0',
  `DATA_CONSULTA` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `CONTEUDO_RESPOSTA_API` text NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_ESTOQUE_PROTHEUS_EMPRESA` (`EMPRESA_ID`),
  KEY `FK_ESTOQUE_PROTHEUS_PRODUTO` (`PRODUTO_ID`),
  CONSTRAINT `FK_ESTOQUE_PROTHEUS_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_ESTOQUE_PROTHEUS_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `etiqueta_modelo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `etiqueta_modelo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `DESCRICAO` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '',
  `ORIGEM` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'PEDIDO, FATURAMENTO ou CAIXA (caixa da separação), validado na API',
  `UNIDADE` varchar(12) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'DOCUMENTO' COMMENT 'DOCUMENTO, VOLUME, ITEM ou QUANTIDADE: quantas etiquetas por documento',
  `GABARITO` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Chave do gabarito de mídia (services/etiquetas/gabaritos.js), NULL = personalizado',
  `MIDIA` mediumtext COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'JSON: tipo folha/rolo, papel, etiqueta, colunas, linhas, margens e espaços (mm)',
  `LAYOUT` mediumtext COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'JSON: { versao, elementos: [texto, variavel, barras, qrcode, datamatrix, imagem, linha, retangulo] } (mm)',
  `AJUSTE_X_MM` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Ajuste fino horizontal da impressão (calibração)',
  `AJUSTE_Y_MM` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Ajuste fino vertical da impressão (calibração)',
  `VOLUMES_PRODUTO` char(1) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'N' COMMENT 'Modelo por item: S = multiplica pelos volumes do cadastro do produto',
  `FILIAL` int(11) DEFAULT NULL COMMENT 'Empresa (principal.empresas.FILIAL) que usa o modelo, NULL = todas',
  `PADRAO` char(1) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'N' COMMENT 'S = modelo padrão da origem (um por origem e empresa, conferido na API)',
  `SISTEMA` char(1) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'N' COMMENT 'S = modelo pronto do sistema (o cliente não altera o layout, pode copiar)',
  `CHAVE_SISTEMA` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'Identificação do modelo pronto (semente deste script)',
  `MODELO_ORIGEM_ID` int(11) DEFAULT NULL COMMENT 'Modelo do qual este foi copiado',
  `TIPO_ETIQ_DESKTOP` int(11) DEFAULT NULL COMMENT 'publico.tipos_etiq.CODIGO de onde foi importado (rastreio)',
  `ATIVO` char(1) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'S',
  `USUARIO_CADASTRO` int(11) DEFAULT NULL,
  `DATA_CADASTRO` datetime DEFAULT NULL,
  `USUARIO_ALTERACAO` int(11) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `uk_etiqueta_modelo_nome` (`NOME`,`ORIGEM`),
  UNIQUE KEY `uk_etiqueta_modelo_sistema` (`CHAVE_SISTEMA`),
  KEY `idx_etiqueta_modelo_origem` (`ORIGEM`,`ATIVO`),
  KEY `idx_etiqueta_modelo_filial` (`FILIAL`),
  KEY `idx_etiqueta_modelo_copia` (`MODELO_ORIGEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Modelos de etiqueta do SAX Web (configurador)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `familia_cores`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `familia_cores` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_descricao` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `for_cont`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `for_cont` (
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0',
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `TELEFONE` varchar(15) NOT NULL DEFAULT '',
  `RAMAL` varchar(5) NOT NULL DEFAULT '',
  `FAX` varchar(15) NOT NULL DEFAULT '',
  `CELULAR` varchar(15) NOT NULL DEFAULT '',
  `EMAIL` varchar(50) NOT NULL DEFAULT '',
  `OBSERVACOES` varchar(255) NOT NULL DEFAULT '',
  `SETOR` varchar(20) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_FORCONT` (`FORNECEDOR`,`SEQUENCIA`),
  KEY `NOME` (`NOME`),
  CONSTRAINT `for_cont_ibfk_1` FOREIGN KEY (`FORNECEDOR`) REFERENCES `cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Contatos do Fornecedor';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `forma_pagamento_mercos_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `forma_pagamento_mercos_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORMA_PAGAMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MERCOS` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `forma_pagamento_mercos_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `forma_pagamento_mercos_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORMA_PAGAMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_FORMA_PAGAMENTO_MERCOS_IDS` (`FORMA_PAGAMENTO_ID`,`MERCOS_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `formularios`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `formularios` (
  `ID` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo do formulario',
  `FORMULARIO` varchar(255) NOT NULL DEFAULT '' COMMENT 'Nome do formulario',
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '' COMMENT 'Descricao do formulario',
  `TAG` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_FORMULARIO` (`FORMULARIO`,`TAG`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_anymarket_estados`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_anymarket_estados` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do fornecedor',
  `ESTADO` char(2) NOT NULL DEFAULT '' COMMENT 'Estado (unidade federal)',
  PRIMARY KEY (`ID`),
  KEY `fk_fornecedor_anymarket` (`FORNECEDOR_ID`),
  CONSTRAINT `fk_fornecedor_anymarket` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_colaborador`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_colaborador` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COLABORADOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do colaborador (cad_vend)',
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do fornecedor (cad_forn)',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `FK__cad_vend` (`COLABORADOR_ID`) USING BTREE,
  KEY `FK__cad_forn` (`FORNECEDOR_ID`) USING BTREE,
  CONSTRAINT `FK__cad_forn` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`) ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT `FK__cad_vend` FOREIGN KEY (`COLABORADOR_ID`) REFERENCES `cad_vend` (`CODIGO`) ON DELETE NO ACTION ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Lista de acesso aos fornecedores';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_dados_pagamento`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_dados_pagamento` (
  `FORNECEDOR_ID` int(10) NOT NULL COMMENT 'cad_forn.CODIGO',
  `PIX_TIPO` varchar(10) NOT NULL DEFAULT '' COMMENT 'Tipo da chave em cad_forn.CHAVE_PIX: TELEFONE, EMAIL, CPF_CNPJ, ALEATORIA',
  `TIPO_CONTA` char(2) NOT NULL DEFAULT 'CC' COMMENT 'CC conta corrente, PG conta de pagamento, PP poupança',
  `DOCUMENTO_TITULAR` varchar(14) NOT NULL DEFAULT '' COMMENT 'CPF/CNPJ do titular da conta quando não é o do fornecedor',
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `ATUALIZADO_POR` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`FORNECEDOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: dados de pagamento do fornecedor que o cad_forn não tem';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_lojaintegrada_estado`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_lojaintegrada_estado` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do fornecedor',
  `ESTADO` char(2) NOT NULL DEFAULT '' COMMENT 'Estado (unidade federal)',
  PRIMARY KEY (`ID`),
  KEY `fk_fornecedor_lojaintegrada` (`FORNECEDOR_ID`),
  CONSTRAINT `fk_fornecedor_lojaintegrada` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_marketplaces_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_marketplaces_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `MARKETPLACE_ID` varchar(100) NOT NULL DEFAULT '',
  `MARKETPLACE` varchar(25) NOT NULL DEFAULT '',
  `FILIAL_SISECOMMERCE_ID` int(10) DEFAULT '0',
  `CENTRO_CUSTO_SISECOMMERCE_ID` int(10) DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_FORNECEDOR_MARKETPLACE` (`FORNECEDOR_ID`,`MARKETPLACE`,`MARKETPLACE_ID`),
  KEY `FK_FORNECEDOR_MARKETPLACE` (`FORNECEDOR_ID`),
  CONSTRAINT `FK_FORNECEDOR_MARKETPLACE_FORN` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_mercos_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_mercos_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MERCOS` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_mercos_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_mercos_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_FORNECEDOR_MERCOS_IDS` (`FORNECEDOR_ID`,`MERCOS_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_plug4market_estados`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_plug4market_estados` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do fornecedor',
  `ESTADO` char(2) NOT NULL DEFAULT '' COMMENT 'Estado (unidade federal)',
  PRIMARY KEY (`ID`),
  KEY `fk_fornecedor_plug4market` (`FORNECEDOR_ID`),
  CONSTRAINT `fk_fornecedor_plug4market` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_transportad_tray_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_transportad_tray_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `TRAY_ID` varchar(100) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  KEY `fk_fornecedor_transportad_tray_ids` (`FORNECEDOR_ID`),
  CONSTRAINT `fk_fornecedor_transportad_tray_ids` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fornecedor_vtex_estados`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fornecedor_vtex_estados` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do fornecedor',
  `ESTADO` char(2) NOT NULL DEFAULT '' COMMENT 'Estado (unidade federal)',
  PRIMARY KEY (`ID`),
  KEY `fk_fornecedor_vtex` (`FORNECEDOR_ID`),
  CONSTRAINT `fk_fornecedor_vtex` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fotos_anuncio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fotos_anuncio` (
  `ID_FOTO` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_ANUNCIO` int(11) DEFAULT NULL,
  `SEQ` int(10) DEFAULT NULL,
  `DESCRICAO` varchar(50) DEFAULT NULL,
  `FOTO` longblob,
  `SINCRONIZADO` int(1) DEFAULT NULL,
  PRIMARY KEY (`ID_FOTO`),
  KEY `FK_LIG_ANUNCIO` (`LIG_ID_ANUNCIO`),
  CONSTRAINT `FK_LIG_ANUNCIO` FOREIGN KEY (`LIG_ID_ANUNCIO`) REFERENCES `anuncio` (`ID_ANUNCIO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fotos_clie`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fotos_clie` (
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `FOTO` longblob NOT NULL,
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_FOTOSCLIE` (`CLIENTE`,`SEQ`),
  CONSTRAINT `fotos_clie_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Tabela de fotos do cliente';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fotos_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fotos_grade` (
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) DEFAULT NULL,
  `FOTO` longblob NOT NULL,
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PLUG4MARKET` enum('S','N') DEFAULT 'N',
  `API_SAX` enum('S','N') DEFAULT 'N',
  `VTEX` enum('S','N') DEFAULT 'N',
  `WAPSTORE` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_FOTOSGRADE` (`GRADE`,`SEQ`),
  CONSTRAINT `fotos_grade_ibfk_1` FOREIGN KEY (`GRADE`) REFERENCES `grades` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Fotos da Grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fotos_grupo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fotos_grupo` (
  `GRUPO` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(50) DEFAULT NULL,
  `FOTO` longblob,
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_FOTOSGRUPO` (`GRUPO`,`SEQ`),
  CONSTRAINT `fotos_grupo_ibfk_1` FOREIGN KEY (`GRUPO`) REFERENCES `cad_pgru` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Fotos do Grupo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fotos_marca`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fotos_marca` (
  `MARCA` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(50) DEFAULT NULL,
  `FOTO` longblob,
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_FOTOSMARCA` (`MARCA`,`SEQ`),
  CONSTRAINT `fotos_marca_ibfk_1` FOREIGN KEY (`MARCA`) REFERENCES `cad_pmar` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Fotos da Marca';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fotos_padronizados`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fotos_padronizados` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO` int(11) DEFAULT '0',
  `SEQ` int(11) DEFAULT '0',
  `DESCRICAO` varchar(100) DEFAULT NULL,
  `FOTO` longblob,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PLUG4MARKET` enum('S','N') DEFAULT 'N',
  `API_SAX` enum('S','N') DEFAULT 'N',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `WAPSTORE` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fotos_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fotos_prod` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) DEFAULT NULL,
  `FOTO` longblob,
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PLUG4MARKET` enum('S','N') DEFAULT 'N',
  `API_SAX` enum('S','N') DEFAULT 'N',
  `VTEX` enum('S','N') DEFAULT 'N',
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `WAPSTORE` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_PROD_FOTO` (`PRODUTO`,`SEQ`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Fotos do Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fotos_producao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fotos_producao` (
  `PRODUCAO` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `EXT` varchar(5) NOT NULL DEFAULT '',
  `FOTO` longblob NOT NULL,
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_FOTOS_PRODUCAO_PRODUCAO` (`PRODUCAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Fotos da Produção';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fundo_combate_pobreza`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fundo_combate_pobreza` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `UF` int(10) NOT NULL DEFAULT '0' COMMENT 'Código das UF',
  `ALIQUOTA` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota do estado para o FCP',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UF` (`UF`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Alíquotas dos estados do Fundo de Combate a Pobreza';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `garantia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `garantia` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_garantia` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `genero`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `genero` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_genero` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_anymarket_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_anymarket_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_ANYMARKET` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `CONTROLE_PRECO` enum('SKU','SKU_MARKETPLACE','COST') DEFAULT 'SKU',
  `ATUALIZAR_CADASTRO_PRODUTO` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_anymarket_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_anymarket_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `ANYMARKET_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  `TIPO_CODIGO` enum('SKU','ID') DEFAULT 'ID',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_cd_precode_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_cd_precode_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `CENTRO_DISTRIBUICAO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_CD_PRECODE_ID` (`GRADE_ID`,`CENTRO_DISTRIBUICAO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_cd_tray_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_cd_tray_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `CENTRO_DISTRIBUICAO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_CD_TRAY_ID` (`GRADE_ID`,`CENTRO_DISTRIBUICAO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_cd_traycorp_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_cd_traycorp_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `CENTRO_DISTRIBUICAO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_CD_TRAY_ID` (`GRADE_ID`,`CENTRO_DISTRIBUICAO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_commerceplus_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_commerceplus_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `COMMERCEPLUS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_imagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_imagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo ID do relacionamento entre imagem e grade',
  `IMAGEM_ID` int(10) NOT NULL COMMENT 'Codigo ID da imagem',
  `GRADE_ID` int(10) NOT NULL COMMENT 'Codigo ID da grade',
  `SEQUENCIA` int(2) NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_ETIQUETA_GRADE_GRADE` (`GRADE_ID`),
  KEY `FK_ETIQUETA_GRADE_ETIQUETA` (`IMAGEM_ID`),
  CONSTRAINT `FK_ETIQUETA_GRADE_ETIQUETA` FOREIGN KEY (`IMAGEM_ID`) REFERENCES `imagem` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_ETIQUETA_GRADE_GRADE` FOREIGN KEY (`GRADE_ID`) REFERENCES `grades` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cadastro de relacionamento entre imagem e grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_integracommerce_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_integracommerce_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_INTEGRACOMMERCE` enum('S','N') NOT NULL DEFAULT 'N',
  `INTEGRACOMMERCE_ATIVO` enum('S','N') NOT NULL DEFAULT 'N',
  `INTEGRACOMMERCE_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_integracommerce_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_integracommerce_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRACOMMERCE_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_lojaintegrada_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_lojaintegrada_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `LOJAINTEGRADA_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_LOJAINTEGRADA_ID` (`GRADE_ID`,`LOJAINTEGRADA_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_magento2_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_magento2_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MAGENTO2` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `ATIVO_PAINEL` enum('S','N') DEFAULT 'S',
  `VISIBILIDADE` enum('1','4') DEFAULT '4',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_MAGENTO2_FILIAL` (`GRADE_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_magento2_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_magento2_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `MAGENTO2_ID` varchar(50) NOT NULL,
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_MAGENTO2_IDS` (`GRADE_ID`,`EMPRESA_ID`),
  KEY `IDX_GRADE_MAGENTO2_SKU` (`EMPRESA_ID`,`MAGENTO2_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_magento_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_magento_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `MAGENTO_ID` int(10) DEFAULT '0',
  `INTEGRAR_MAGENTO` enum('S','N') NOT NULL DEFAULT 'N',
  `MAGENTO_ATIVO` enum('S','N') DEFAULT 'N',
  `CODIGO_AGRUPADOR_MAGENTO_ID` varchar(20) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_magento_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_magento_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `MAGENTO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_MAGENTO_ID` (`GRADE_ID`,`MAGENTO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_plug4market_anuncio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_plug4market_anuncio` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_PLUG4MARKET` enum('S','N') NOT NULL DEFAULT 'S',
  `ATIVO_PAINEL` enum('S','N') NOT NULL DEFAULT 'S',
  `PLUG4MARKET_ID` varchar(20) DEFAULT NULL,
  `DESCRICAO` text,
  `TABELA_PRECO_ID` int(10) DEFAULT NULL,
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `SALDO_FIXO` decimal(19,7) DEFAULT NULL,
  `TIPO_SALDO` enum('SALDO_REAL','DISPONIVEL','RESERVA','RESERVA_PERCENTUAL') DEFAULT 'SALDO_REAL',
  PRIMARY KEY (`ID`),
  KEY `grade_plug_anuncio_grade` (`GRADE_ID`),
  KEY `grade_plug_anuncio_filial` (`EMPRESA_ID`),
  KEY `IDX_GRADE_PLUG4MARKET_SKU` (`EMPRESA_ID`,`PLUG4MARKET_ID`),
  CONSTRAINT `grade_plug_anuncio_filial` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `grade_plug_anuncio_grade` FOREIGN KEY (`GRADE_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_plug4market_canais`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_plug4market_canais` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CANAL_VENDA_ID` int(10) NOT NULL DEFAULT '0',
  `ANUNCIO_ID` int(10) DEFAULT NULL,
  `TABELA_PRECO_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_CANAL_PLUG_GRADE_CANAL` (`CANAL_VENDA_ID`),
  KEY `FK_CANAL_PLUG_GRADE_ANUNCIO` (`ANUNCIO_ID`),
  CONSTRAINT `FK_CANAL_PLUG_GRADE_ANUNCIO` FOREIGN KEY (`ANUNCIO_ID`) REFERENCES `grade_plug4market_anuncio` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CANAL_PLUG_GRADE_CANAL` FOREIGN KEY (`CANAL_VENDA_ID`) REFERENCES `modelo_principal`.`canais_vendas_plug4market` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_plug4market_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_plug4market_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) DEFAULT '0',
  `EMPRESA_ID` int(10) DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_PLUG4MARKET_FILIAL` (`GRADE_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_precode_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_precode_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_SALDO_FIXO_PRECODE` decimal(10,2) DEFAULT NULL,
  `SALDO_DISPONIVEL_PRECODE` enum('CALCULADO','FIXO') DEFAULT 'CALCULADO',
  `SINCRONIZAR_ESTOQUE_PRECODE` enum('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO') DEFAULT 'ESTOQUE_ATUAL',
  `PRECODE_ID` int(10) DEFAULT '0',
  `INTEGRAR_PRECODE` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `PRECODE_ATIVO` enum('S','N') DEFAULT 'N',
  `CODIGO_AGRUPADOR_PRECODE_ID` varchar(20) DEFAULT NULL,
  `TIPO_ESTOQUE_PRECODE` enum('FIXO','AUTOMATICO','BAIXANDO') DEFAULT 'AUTOMATICO',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_precode_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_precode_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `PRECODE_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_PRECODE_ID` (`GRADE_ID`,`PRECODE_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_sisecommerce_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_sisecommerce_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_SISECOMMERCE` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_sisecommerce_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_sisecommerce_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `SISECOMMERCE_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_tabprecos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_tabprecos` (
  `TABELA` int(10) NOT NULL DEFAULT '0',
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `LBV` decimal(10,3) NOT NULL DEFAULT '0.000',
  `PRECO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PROMOCAO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `VALID_PROM` date NOT NULL DEFAULT '0000-00-00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `LBC` decimal(10,3) NOT NULL DEFAULT '0.000',
  `LIG_PROD_REFERENCIA` int(10) NOT NULL DEFAULT '0',
  `PERC_LBV_PROMOCAO` decimal(10,3) NOT NULL DEFAULT '0.000',
  `PERC_LBC_PROMOCAO` decimal(10,3) NOT NULL DEFAULT '0.000',
  `PERC_MARGEM_ADICIONAL_CUSTO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `PERC_MARGEM_ADICIONAL_VENDA_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `PERC_MARGEMLUCRO_TOTAL_CUSTO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `PERC_MARGEMLUCRO_TOTAL_VENDA_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_MARGEM_ADICIONAL_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_LUCRO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_MAGEMLUCRO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `VALIDADE_PRECO_NORMAL` date DEFAULT NULL,
  `PERC_MARGEM_ADICIONAL_CUSTO` decimal(10,2) DEFAULT '0.00',
  `PERC_MARGEM_ADICIONAL_VENDA` decimal(10,2) DEFAULT '0.00',
  `PERC_MARGEMLUCRO_TOTAL_CUSTO` decimal(10,2) DEFAULT '0.00',
  `PERC_MARGEMLUCRO_TOTAL_VENDA` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_MARGEM_ADICIONAL` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_LUCRO` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_MAGEMLUCRO` decimal(10,2) DEFAULT '0.00',
  `PRECO_MINIMO` decimal(16,7) DEFAULT '0.0000000',
  `PONTO_EQUILIBRIO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `PONTO_EQUILIBRIO` decimal(10,2) DEFAULT '0.00',
  `PRECO_MINIMO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `NIVEL` char(1) DEFAULT NULL,
  `UNID_GRADE` int(10) DEFAULT NULL,
  `PROMOCIONAL_MARCADO` enum('S','N') DEFAULT 'N',
  `AJUSTE_PELO_CUSTO_MEDIO` enum('LUCRO_BRUTO','PRECO_VENDA','TABELA_PRECO') NOT NULL DEFAULT 'TABELA_PRECO',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_GRADETABPRECO` (`TABELA`,`GRADE`),
  KEY `GRADE` (`GRADE`),
  CONSTRAINT `grade_tabprecos_ibfk_1` FOREIGN KEY (`GRADE`) REFERENCES `grades` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Grades da Tabela de Preços';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_tray_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_tray_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_SALDO_FIXO_TRAY` decimal(10,2) DEFAULT NULL,
  `SALDO_DISPONIVEL_TRAY` enum('CALCULADO','FIXO') DEFAULT 'CALCULADO',
  `SINCRONIZAR_ESTOQUE_TRAY` enum('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO') DEFAULT 'ESTOQUE_ATUAL',
  `TRAY_ID` int(10) DEFAULT NULL,
  `INTEGRAR_TRAY` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `TRAY_ATIVO` enum('S','N') DEFAULT 'N',
  `TIPO_IDENTIFICADOR` enum('TRAY_ID','SKU','REFERENCIA','VARIACAO_ID') NOT NULL DEFAULT 'TRAY_ID',
  `CODIGO_AGRUPADOR_TRAY_ID` varchar(100) DEFAULT NULL,
  `INTEGRADO` enum('S','N') DEFAULT 'N',
  `MARGEM_SEGURANCA` decimal(10,2) DEFAULT '0.00',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_tray_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_tray_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `TRAY_ID` int(10) DEFAULT NULL,
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_TRAY_ID` (`GRADE_ID`,`TRAY_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_traycorp_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_traycorp_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_SALDO_FIXO_TRAYCORP` decimal(10,2) DEFAULT NULL,
  `SALDO_DISPONIVEL_TRAYCORP` enum('CALCULADO','FIXO') DEFAULT 'CALCULADO',
  `SINCRONIZAR_ESTOQUE_TRAYCORP` enum('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO') DEFAULT 'ESTOQUE_ATUAL',
  `TRAYCORP_ID` int(10) DEFAULT NULL,
  `INTEGRAR_TRAYCORP` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `TRAYCORP_ATIVO` enum('S','N') DEFAULT 'N',
  `TIPO_IDENTIFICADOR` enum('TRAY_ID','SKU') DEFAULT 'TRAY_ID',
  `CODIGO_AGRUPADOR_TRAYCORP_ID` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_traycorp_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_traycorp_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `TRAYCORP_ID` int(10) DEFAULT NULL,
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_TRAY_ID` (`GRADE_ID`,`TRAYCORP_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_vtex_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_vtex_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_VTEX` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `CONTROLE_PRECO` enum('SKU','SKU_MARKETPLACE','COST') DEFAULT 'SKU',
  `ATIVO_PAINEL` enum('S','N') DEFAULT 'S',
  `SALDO_FIXO` decimal(19,7) DEFAULT NULL,
  `TIPO_SALDO` enum('DISPONIVEL','RESERVA','RESERVA_PERCENTUAL') DEFAULT 'DISPONIVEL',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grade_vtex_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grade_vtex_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRADE_ID` int(10) NOT NULL DEFAULT '0',
  `VTEX_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_GRADE_VTEX_IDS` (`GRADE_ID`,`VTEX_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grades`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grades` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `GRUPO` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(150) DEFAULT NULL,
  `DESCR_REDUZ` varchar(60) DEFAULT NULL,
  `APLICACAO` blob NOT NULL,
  `NUM_ORIGINAL` varchar(20) NOT NULL DEFAULT '',
  `LOCAL_PRODUTO` varchar(20) NOT NULL DEFAULT '',
  `CUSTO_MEDIO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_LANCAMENTO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_RECADASTRO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data recadastro da grade',
  `INDEXADO` char(1) NOT NULL DEFAULT 'N',
  `PPB` varchar(20) NOT NULL DEFAULT '',
  `MARCA` int(10) NOT NULL DEFAULT '0',
  `USAR_DESC` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `MOV_SALDO` char(1) NOT NULL DEFAULT 'N',
  `MSG_PRODUTO` varchar(255) NOT NULL DEFAULT '',
  `SUBGRUPO` int(10) NOT NULL DEFAULT '0',
  `GARANTIA` int(10) NOT NULL DEFAULT '0',
  `peso` decimal(10,4) DEFAULT NULL,
  `TIPO` int(2) NOT NULL DEFAULT '0',
  `CONTR_LOTE_SERIE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CLASS_FISCAL` int(10) NOT NULL DEFAULT '0',
  `ORIGEM` char(1) NOT NULL DEFAULT '0',
  `ESTOQUE_MIN` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `CATEGORIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Código da categoria',
  `Cópia_de_TIPO` int(2) DEFAULT '0',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `NUM_FABRICANTE` varchar(20) NOT NULL DEFAULT '',
  `OUTRO_COD` varchar(20) NOT NULL DEFAULT '',
  `OBSERVACOES1` text,
  `OBSERVACOES2` text,
  `OBSERVACOES3` text,
  `LAVAGEM_ID` int(10) DEFAULT NULL,
  `ESTILO_ID` int(10) DEFAULT NULL,
  `COR_ID` int(10) DEFAULT NULL,
  `NIVEL` char(1) NOT NULL DEFAULT '',
  `ULT_RECALC` date NOT NULL DEFAULT '0000-00-00',
  `ULT_CUSTO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `JUST_INCLUSAO_DIG` varchar(255) NOT NULL DEFAULT '',
  `MATERIAL_ADICIONAL_ID` int(10) DEFAULT NULL,
  `GENERO_ID` int(10) DEFAULT NULL,
  `GARANTIA_ID` int(10) DEFAULT NULL,
  `VARIACAO_ID` int(10) DEFAULT NULL,
  `MATERIAL_ID` int(10) DEFAULT NULL,
  `TAMANHO_ID` int(10) DEFAULT NULL,
  `DECOTE_ID` int(10) DEFAULT NULL,
  `TIPO_LAVAGEM_ID` int(10) DEFAULT NULL,
  `TECIDO_ID` int(10) DEFAULT NULL,
  `COR_ARMACAO_ID` int(10) DEFAULT NULL,
  `COR_SECUNDARIA_BRACOS_ID` int(10) DEFAULT NULL,
  `DIAS_ADICIONAIS_PARA_ENTREGA` int(2) DEFAULT NULL,
  `DESCRICAO_ECOMMERCE` varchar(200) DEFAULT NULL,
  `INFORMACAO_HTML` blob,
  `INFORMACAO_RTF` blob,
  `ESTOQUE_MAX` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `VAL_INCLUSAO_DIG` float(15,6) NOT NULL DEFAULT '0.000000',
  `CONFIGURACAO_NOME_PRODUTO` varchar(255) DEFAULT NULL,
  `TIPO_IDENTIFICACAO` int(1) DEFAULT NULL COMMENT 'Identificação da grade',
  `cm_cubico` decimal(10,3) DEFAULT NULL,
  `DESTACAR` enum('S','N') DEFAULT 'N',
  `INTEGRADO_MKX` enum('S','N') DEFAULT 'N',
  `CARAC_DESCR` enum('C','I','N') NOT NULL DEFAULT 'N' COMMENT 'C = Durante a inclusão do Produto; I = Apenas em impressões; N = (Não incluir)',
  `PRODUTO_SEM_GTIN` enum('S','N') DEFAULT 'N' COMMENT 'Produto sem GTIN no XML',
  `DESCRICAO_ECOMMERCE_LINGUA_2` text,
  `VOLUMES` decimal(5,2) DEFAULT NULL,
  `MAGENTO_ID` int(10) DEFAULT NULL,
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `INTEGRAR_WAPSTORE` enum('S','N') DEFAULT 'N',
  `INTEGRAR_SAXWEB` enum('S','N') DEFAULT 'N',
  `CORPEM_ID` int(10) DEFAULT NULL,
  `INTEGRAR_CORPEM` enum('S','N') DEFAULT 'N',
  `CODIGO_AGRUPADOR_PRECODE_ID` int(10) DEFAULT NULL,
  `INTEGRAR_INTEGRACOMMERCE` enum('S','N') DEFAULT 'N',
  `INTEGRADO_INTEGRACOMMERCE` enum('S','N') DEFAULT 'N',
  `SKYHUB_ID` int(10) DEFAULT NULL,
  `INTEGRAR_SKYHUB` enum('S','N') DEFAULT 'N',
  `CROSSDOCKING_SKYHUB` int(11) DEFAULT NULL,
  `MAGENTO2_ID` int(10) DEFAULT NULL,
  `ID_PROJETO` int(10) DEFAULT NULL COMMENT 'Codigo ID do projeto',
  `ID_ATIVIDADE` int(10) DEFAULT NULL COMMENT 'Codigo ID da atividade ligada ao projeto',
  `ULT_FORNECEDOR` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `GRUPO` (`GRUPO`),
  KEY `NUM_ORIGINAL` (`NUM_ORIGINAL`),
  KEY `MARCA` (`MARCA`),
  KEY `SUBGRUPO` (`SUBGRUPO`),
  KEY `TIPO` (`TIPO`),
  KEY `FK_CAD_GRAD_` (`LAVAGEM_ID`),
  KEY `FK_CAD_GRAD_COR` (`COR_ID`),
  KEY `FK_CAD_GRAD_COR_ARMACAO` (`COR_ARMACAO_ID`),
  KEY `FK_CAD_GRAD_COR_SECUND_BRACOS` (`COR_SECUNDARIA_BRACOS_ID`),
  KEY `FK_CAD_GRAD_DECOTE` (`DECOTE_ID`),
  KEY `FK_CAD_GRAD_ESTILO` (`ESTILO_ID`),
  KEY `FK_CAD_GRAD_GARANTIA` (`GARANTIA_ID`),
  KEY `FK_CAD_GRAD_GENERO` (`GENERO_ID`),
  KEY `FK_CAD_GRAD_MATERIAL` (`MATERIAL_ID`),
  KEY `FK_CAD_GRAD_MATERIAL_ADICIONAL` (`MATERIAL_ADICIONAL_ID`),
  KEY `FK_CAD_GRAD_TAMANHO` (`TAMANHO_ID`),
  KEY `FK_CAD_GRAD_TECIDO` (`TECIDO_ID`),
  KEY `FK_CAD_GRAD_TIPO_LAVAGEM` (`TIPO_LAVAGEM_ID`),
  KEY `FK_CAD_GRAD_VARIACAO` (`VARIACAO_ID`),
  KEY `CATEGORIA` (`CATEGORIA`),
  CONSTRAINT `FK_CAD_GRAD_` FOREIGN KEY (`LAVAGEM_ID`) REFERENCES `lavagem` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_COR` FOREIGN KEY (`COR_ID`) REFERENCES `cor` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_COR_ARMACAO` FOREIGN KEY (`COR_ARMACAO_ID`) REFERENCES `cor_armacao` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_COR_SECUND_BRACOS` FOREIGN KEY (`COR_SECUNDARIA_BRACOS_ID`) REFERENCES `cor_secundaria_bracos` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_DECOTE` FOREIGN KEY (`DECOTE_ID`) REFERENCES `decote` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_ESTILO` FOREIGN KEY (`ESTILO_ID`) REFERENCES `estilo` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_GARANTIA` FOREIGN KEY (`GARANTIA_ID`) REFERENCES `garantia` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_GENERO` FOREIGN KEY (`GENERO_ID`) REFERENCES `genero` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_MATERIAL` FOREIGN KEY (`MATERIAL_ID`) REFERENCES `material` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_MATERIAL_ADICIONAL` FOREIGN KEY (`MATERIAL_ADICIONAL_ID`) REFERENCES `material_adicional` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_TAMANHO` FOREIGN KEY (`TAMANHO_ID`) REFERENCES `tamanho` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_TECIDO` FOREIGN KEY (`TECIDO_ID`) REFERENCES `tecido` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_TIPO_LAVAGEM` FOREIGN KEY (`TIPO_LAVAGEM_ID`) REFERENCES `tipo_lavagem` (`ID`),
  CONSTRAINT `FK_CAD_GRAD_VARIACAO` FOREIGN KEY (`VARIACAO_ID`) REFERENCES `variacao` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grid`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grid` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grid_coluna`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grid_coluna` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO_GRID` int(11) DEFAULT NULL,
  `CABECALHO_PADRAO` varchar(300) DEFAULT NULL,
  `CAMPO_PADRAO` varchar(300) DEFAULT NULL,
  `CABECALHO_PERSONALIZADO` varchar(300) DEFAULT NULL,
  `CAMPOS_PERSONALIZADO` varchar(255) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grid_status`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grid_status` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO_GRID` int(11) DEFAULT NULL,
  `LEGENDA` varchar(255) DEFAULT NULL,
  `CONDICAO` varchar(300) DEFAULT NULL,
  `COR_PADRAO` varchar(20) NOT NULL DEFAULT '',
  `COR_PERSONALIZADA` varchar(20) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grupo_plug4market_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grupo_plug4market_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_PLUG4MARKET` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`),
  KEY `FK_GRUPO_PLUG4MARKET_FILIAL_GRUPO` (`GRUPO_ID`),
  KEY `FK_GRUPO_PLUG4MARKET_FILIAL_FILIAL` (`EMPRESA_ID`),
  CONSTRAINT `FK_GRUPO_PLUG4MARKET_FILIAL_FILIAL` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_GRUPO_PLUG4MARKET_FILIAL_GRUPO` FOREIGN KEY (`GRUPO_ID`) REFERENCES `cad_pgru` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grupo_vend`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grupo_vend` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `grupo_vtex_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `grupo_vtex_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `GRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_VTEX` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`),
  KEY `FK_GRUPO_VTEX_FILIAL_GRUPO` (`GRUPO_ID`),
  KEY `FK_GRUPO_VTEX_FILIAL_FILIAL` (`EMPRESA_ID`),
  CONSTRAINT `FK_GRUPO_VTEX_FILIAL_FILIAL` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_GRUPO_VTEX_FILIAL_GRUPO` FOREIGN KEY (`GRUPO_ID`) REFERENCES `cad_pgru` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `hierar_vend`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `hierar_vend` (
  `VENDEDOR` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `VEND` int(10) NOT NULL DEFAULT '0',
  `PERC` decimal(5,2) NOT NULL DEFAULT '0.00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_HIERARVEND` (`VENDEDOR`,`SEQ`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Hierarquia de Comissão do Vendedor';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `historico_vendedor_cliente`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `historico_vendedor_cliente` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `VENDEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `OBSERVACAO` varchar(500) DEFAULT '',
  `DATA` datetime DEFAULT '0000-00-00 00:00:00',
  `USUARIO_ALTERACAO_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_HISTORICO_VENDEDOR_CLIENTE_CLIENTE` (`CLIENTE_ID`),
  KEY `IDX_HISTORICO_VENDEDOR_CLIENTE_VENDEDOR` (`VENDEDOR_ID`),
  CONSTRAINT `FK_HISTORICO_VENDEDOR_CLIENTE_CLIENTE` FOREIGN KEY (`CLIENTE_ID`) REFERENCES `cad_clie` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ibpt`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ibpt` (
  `CODIGO` int(11) NOT NULL DEFAULT '0' COMMENT 'Contém a NCM ou NBS',
  `EX` int(11) NOT NULL DEFAULT '0' COMMENT 'Exceção fiscal da NCM ou TIPI. Na data desta versão, a maior EX da TIPI é 15',
  `TABELA` int(11) DEFAULT NULL COMMENT 'Define-se o código que pertence a uma NCM ou a uma NBS',
  `DESCRICAO` varchar(500) DEFAULT NULL COMMENT 'Contém o nome do produto ou serviço. Meramente informativo e não possui influência em cálculos. Não é utilizado em cálculos, nem deve ser informado ao consumidor.',
  `ALIQNAC` float(10,2) DEFAULT NULL COMMENT 'Alíquotas para os produtos e serviços nacionais',
  `ALIQIMP` float(10,2) DEFAULT NULL COMMENT 'Alíquota média para os produtos e serviços importados',
  `ALIQUOTAESTADUAL` float(10,2) DEFAULT NULL,
  `ALIQUOTAMUNICIPAL` float(10,2) DEFAULT NULL,
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  PRIMARY KEY (`ID`),
  KEY `ID` (`ID`),
  KEY `TABELA` (`TABELA`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `INDEX_IBPT` (`CODIGO`,`EX`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ibpt_antigo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ibpt_antigo` (
  `CODIGO` int(11) NOT NULL DEFAULT '0' COMMENT 'Contém a NCM ou NBS',
  `EX` int(11) NOT NULL DEFAULT '0' COMMENT 'Exceção fiscal da NCM ou TIPI. Na data desta versão, a maior EX da TIPI é 15',
  `TABELA` int(11) DEFAULT NULL COMMENT 'Define-se o código que pertence a uma NCM ou a uma NBS',
  `DESCRICAO` varchar(500) DEFAULT NULL COMMENT 'Contém o nome do produto ou serviço. Meramente informativo e não possui influência em cálculos. Não é utilizado em cálculos, nem deve ser informado ao consumidor.',
  `ALIQNAC` decimal(10,2) DEFAULT NULL COMMENT 'Alíquotas para os produtos e serviços nacionais',
  `ALIQIMP` decimal(10,2) DEFAULT NULL COMMENT 'Alíquota média para os produtos e serviços importados',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_IBPT` (`CODIGO`,`EX`),
  KEY `ID` (`ID`),
  KEY `TABELA` (`TABELA`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `imagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `imagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo ID da imagem',
  `ARQUIVO` blob NOT NULL COMMENT 'Arquivo de imagem',
  `NOME_ARQUIVO` varchar(250) NOT NULL COMMENT 'Nome do arquivo de imagem',
  `DESCRICAO` varchar(250) NOT NULL COMMENT 'Descricao da imagem',
  `DATA_CADASTRO` date NOT NULL COMMENT 'Data de cadastro da imagem',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cadastro de imagens';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `inscricoes_cmc`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `inscricoes_cmc` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE_ID` int(10) DEFAULT '0',
  `INSCRICAO_CMC` varchar(15) NOT NULL DEFAULT '',
  `ATIVA` enum('S','N') NOT NULL DEFAULT 'S',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `IDX_INSCR_CMC_CLIENTE` (`CLIENTE_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ite_padr`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ite_padr` (
  `PADRONIZADO` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `PROD_SERV` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `TABELA_PRECOS` int(10) DEFAULT NULL,
  `VALOR_UNITARIO` decimal(15,2) DEFAULT NULL,
  `UNIDADE` int(10) DEFAULT NULL,
  `VALOR_SUBTOTAL` decimal(15,2) DEFAULT NULL,
  `PERCENTUAL_DESCONTO` decimal(15,2) DEFAULT NULL,
  `VALOR_DESCONTO` decimal(15,2) DEFAULT NULL,
  `VALOR_TOTAL` decimal(15,2) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITEPADR` (`PADRONIZADO`,`SEQ`),
  KEY `PROD_SERV` (`PROD_SERV`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens do Padronizado';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `item_caracte_grade_plug4market`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `item_caracte_grade_plug4market` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CARACTERISTICA_ID` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(5) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `PLUG4MARKET_ID` varchar(50) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  KEY `FK_ITEM_PLUG4MARKET_CARACTERIST` (`CARACTERISTICA_ID`),
  KEY `FK_FILIAL_PLUG4MARKET_CARACTERI` (`EMPRESA_ID`),
  CONSTRAINT `FK_FILIAL_PLUG4MARKET_CARACTERI` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_ITEM_PLUG4MARKET_CARACTERIST` FOREIGN KEY (`CARACTERISTICA_ID`) REFERENCES `carac_grade` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `item_caracteristica_grade_mercos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `item_caracteristica_grade_mercos` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CARACTERISTICA_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `FK_ITEM_MKX_CARACTERISTICA` (`CARACTERISTICA_ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `item_caracteristica_grade_mkx`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `item_caracteristica_grade_mkx` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CARACTERISTICA_ID` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(5) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `MKX_ID` varchar(20) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  KEY `FK_ITEM_MKX_CARACTERISTICA` (`CARACTERISTICA_ID`),
  KEY `FK_FILIAL_MKX_CARACTERISTICA` (`EMPRESA_ID`),
  CONSTRAINT `FK_FILIAL_MKX_CARACTERISTICA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_ITEM_MKX_CARACTERISTICA` FOREIGN KEY (`CARACTERISTICA_ID`) REFERENCES `carac_grade` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_anuncio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_anuncio` (
  `id_itens_anuncio` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_ANUNCIO` int(11) DEFAULT NULL,
  `LIG_ID_PRODUTO` int(11) DEFAULT NULL,
  `QTDA` smallint(2) DEFAULT NULL,
  `VLR_UNT` decimal(10,2) DEFAULT NULL,
  `TOTAL` decimal(10,2) DEFAULT NULL,
  `CONTROLE` varchar(13) DEFAULT NULL,
  PRIMARY KEY (`id_itens_anuncio`),
  KEY `FK_ID_ANUNCIO` (`LIG_ID_ANUNCIO`),
  KEY `FK_ID_PRODUTO` (`LIG_ID_PRODUTO`),
  CONSTRAINT `FK_ID_ANUNCIO` FOREIGN KEY (`LIG_ID_ANUNCIO`) REFERENCES `anuncio` (`ID_ANUNCIO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_ID_PRODUTO` FOREIGN KEY (`LIG_ID_PRODUTO`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_carac`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_carac` (
  `CARAC` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  `VALOR` varchar(100) DEFAULT NULL,
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `VALOR_REDUZIDO` varchar(100) DEFAULT NULL,
  `ID_EXTERNO` varchar(10) DEFAULT NULL,
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSCARAC` (`CARAC`,`ITEM`),
  UNIQUE KEY `UNQ_ITENS_CARAC_VALOR` (`CARAC`,`VALOR`),
  KEY `VALOR` (`VALOR`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens da Característica de Grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_caract_anuncio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_caract_anuncio` (
  `ID_ITENS_CARACT_ANUNCIO` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_ANUNCIO` int(11) DEFAULT NULL,
  `LIG_ID_FILIAL` int(11) DEFAULT NULL,
  `TIPO_FRETE` smallint(1) DEFAULT NULL,
  `TIPO_ANUNCIO` smallint(1) DEFAULT NULL,
  `COD_ANUNCIO` varchar(50) DEFAULT '',
  `IND_INTERNO` varchar(50) DEFAULT NULL COMMENT 'Código de identificação interna',
  `SINCRONIZADO` smallint(1) DEFAULT NULL,
  `STATUS` smallint(1) DEFAULT NULL,
  PRIMARY KEY (`ID_ITENS_CARACT_ANUNCIO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_check`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_check` (
  `CHECKLIST` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` char(100) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens do Check-list';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_grade` (
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `CARAC` int(10) NOT NULL DEFAULT '0',
  `VALOR` varchar(40) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSGRADE` (`GRADE`,`PRODUTO`,`CARAC`),
  KEY `VALOR` (`VALOR`),
  CONSTRAINT `itens_grade_ibfk_1` FOREIGN KEY (`GRADE`) REFERENCES `grades` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens da Grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_cfop`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_cfop` (
  `PROD_SERV` enum('P','S') NOT NULL DEFAULT 'P' COMMENT 'P = Produtos; S = Serviços',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `REGRA` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSREGRACFOP` (`REGRA`,`PROD_SERV`,`COD_ITEM`),
  KEY `ITEM` (`COD_ITEM`),
  CONSTRAINT `itens_regra_cfop_ibfk_1` FOREIGN KEY (`REGRA`) REFERENCES `regras_cfop` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens da Regra de Aplicação do CFOP';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_cofins`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_cofins` (
  `PROD_SERV` enum('P','S','C','T') NOT NULL DEFAULT 'P' COMMENT 'P = Produtos; S = Serviços; C = CFOP, T=Transações',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `REGRA` int(10) NOT NULL DEFAULT '0',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Código da filial, quando TIPO = T',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSREGRACOFINS` (`REGRA`,`PROD_SERV`,`COD_ITEM`,`FILIAL`),
  KEY `ITEM` (`COD_ITEM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens da Regra de Tributação do Cofins e PIS/Pasep';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_cofins_uf`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_cofins_uf` (
  `REGRA_COFINS_ID` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `UF` char(2) NOT NULL DEFAULT '*' COMMENT '* = (Indiferente)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_ITENSREGRASCOFINSUF` (`REGRA_COFINS_ID`,`ITEM`),
  KEY `ITEM` (`ITEM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='UF da Regra de Tributação do PIS COFINS';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_contribprev`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_contribprev` (
  `TIPO` enum('P','S','C','H') NOT NULL DEFAULT 'P' COMMENT 'P = Produtos; S = Serviços; C = CNAE',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `REGRA` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSREGRACONTRIB` (`REGRA`,`TIPO`,`COD_ITEM`),
  KEY `ITEM` (`COD_ITEM`),
  CONSTRAINT `itens_regra_contribprev_ibfk_1` FOREIGN KEY (`REGRA`) REFERENCES `regras_contribprev` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens Regra Contribuição Previd.s/Receita Bruta';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_desconto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_desconto` (
  `TIPO` enum('R','E','T','I','F','V','B','P','S','TR') NOT NULL DEFAULT 'R' COMMENT 'R = Regiões/Subregiões; E = Centros de Custo; T = Transações; I = Séries; F = Formas de Pgto.; V = Vend./Indicações; B = Tabelas de Preços; P = Produtos; S = Serviços; TR = Tipos de Recebimento',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `AUX` int(10) NOT NULL DEFAULT '0' COMMENT 'Usado somente para Transações, Séries (como Empresa) e Subgrupos de Produtos (como Grupo)',
  `REGRA_DESCONTO_ID` int(10) NOT NULL DEFAULT '0',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_REGRACOMIS` (`TIPO`,`COD_ITEM`,`AUX`,`REGRA_DESCONTO_ID`),
  KEY `ITEM` (`TIPO`,`COD_ITEM`,`AUX`),
  KEY `REGRA_DESCONTO_ID` (`REGRA_DESCONTO_ID`),
  CONSTRAINT `ITENS_REGRA_DESCONTO` FOREIGN KEY (`REGRA_DESCONTO_ID`) REFERENCES `regras_desconto` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=COMPACT COMMENT='Itens da Regra de Aplicação de Descontos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_fcp`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_fcp` (
  `REGRA` int(10) NOT NULL DEFAULT '0',
  `TIPO` enum('L','P','T') NOT NULL DEFAULT 'P' COMMENT 'L = Localidades; P = Produtos; T = Transações',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Código da filial, quando TIPO = T',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSREGRAICMS` (`REGRA`,`TIPO`,`COD_ITEM`,`FILIAL`),
  KEY `COD_ITEM` (`COD_ITEM`),
  CONSTRAINT `itens_regra_fcp_ibfk_1` FOREIGN KEY (`REGRA`) REFERENCES `regras_fcp` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Itens da Regra de Tributação do Fundo de Combate a Pobreza';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_icms`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_icms` (
  `REGRA` int(10) NOT NULL DEFAULT '0',
  `TIPO` enum('L','P','T','N') NOT NULL DEFAULT 'P' COMMENT 'L = Localidades; P = Produtos; T = Transações; N = Cest',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `PAUTA_SUBST` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Código da filial, quando TIPO = T',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSREGRAICMS` (`REGRA`,`TIPO`,`COD_ITEM`,`FILIAL`),
  KEY `COD_ITEM` (`COD_ITEM`),
  CONSTRAINT `itens_regra_icms_ibfk_1` FOREIGN KEY (`REGRA`) REFERENCES `regras_icms` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens da Regra de Tributação do ICMS';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_icms_uf`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_icms_uf` (
  `REGRA` int(10) NOT NULL DEFAULT '0',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `UF_DEST` char(2) NOT NULL DEFAULT '*' COMMENT '* = (Indiferente)',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSREGRAICMSUF` (`REGRA`,`COD_ITEM`),
  KEY `COD_ITEM` (`COD_ITEM`),
  CONSTRAINT `itens_regra_icms_uf_ibfk_1` FOREIGN KEY (`REGRA`) REFERENCES `regras_icms` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='UF da Regra de Tributação do ICMS';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_ipi_ii`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_ipi_ii` (
  `REGRA` int(10) NOT NULL DEFAULT '0',
  `TIPO` enum('L','P','O','T') NOT NULL DEFAULT 'P' COMMENT 'L = Localidades; P = Produtos; O = Origem do Produto; T=Transacao',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `FILIAL` int(10) DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_REGRAIPI` (`REGRA`,`TIPO`,`COD_ITEM`),
  KEY `COD_ITEM` (`COD_ITEM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens da Regra de Tributação do IPI e II';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_ipi_ii_uf`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_ipi_ii_uf` (
  `REGRA_IPI_II_ID` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `UF` char(2) NOT NULL DEFAULT '*' COMMENT '* = (Indiferente)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_ITENSREGRAIPIIIUF` (`REGRA_IPI_II_ID`,`ITEM`),
  KEY `ITEM` (`ITEM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='UF da Regra de Tributação do IPI';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_regra_issqn`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_regra_issqn` (
  `REGRA` int(10) NOT NULL DEFAULT '0',
  `TIPO` enum('S','G','F') NOT NULL DEFAULT 'S' COMMENT 'S = Serviços, G = Grupo, F = Filial',
  `COD_ITEM` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSREGRAISSQN` (`REGRA`,`TIPO`,`COD_ITEM`),
  KEY `COD_ITEM` (`COD_ITEM`),
  CONSTRAINT `itens_regra_issqn_ibfk_1` FOREIGN KEY (`REGRA`) REFERENCES `regras_issqn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens da Regra de ISSQN';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `lavagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `lavagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_lavagem` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `layout_filtros`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `layout_filtros` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ID_LAYOUT_HEADER` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID de layout_headers',
  `TIPO` enum('T','S','G','M') NOT NULL DEFAULT 'T' COMMENT 'T=Transacao, S=Series, G=Grupos, M=Marcas',
  `COD_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID conforme tipo',
  `FILIAL` int(11) NOT NULL DEFAULT '0' COMMENT 'Filtro padrao por empresa/filial',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Filtros para geracao do arquivo ';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `layout_header`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `layout_header` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ID_LAYOUT_EXP` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do layout_exp',
  `DATA_ENTSAI_INICIAL` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ENTSAI_FINAL` date NOT NULL DEFAULT '0000-00-00',
  `LINHA` text,
  `GERAR_CSV` enum('S','N') DEFAULT 'N',
  `GERAR_SOMENTE_PJ` enum('S','N') DEFAULT 'N' COMMENT 'Cli/for somente PJ',
  `GERAR_QTDE_SEM_DECIMAIS` enum('S','N') DEFAULT 'N' COMMENT 'Coluna quantidade sem decimais',
  `SEPARADOR` enum('N','V','H') DEFAULT 'N' COMMENT 'N=Nehum, V=pontoVirgula, H=Hifen',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `SEQUENCIAL` int(5) NOT NULL DEFAULT '0' COMMENT 'Codigo sequencial do arquivo',
  `EXPORTAR_XML` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Header personalizado';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `layouts_exp`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `layouts_exp` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `FORM_DATA` varchar(20) NOT NULL DEFAULT '',
  `LOCAL_ARQ` blob NOT NULL,
  `CONFIGURACAO` blob NOT NULL,
  `TIPO` char(2) NOT NULL DEFAULT '',
  `FORM_VALOR` varchar(20) NOT NULL DEFAULT '999999',
  `FORM_TEL` varchar(255) NOT NULL DEFAULT '(99) 9999-9999',
  `FORM_CEP` varchar(9) NOT NULL DEFAULT '99999-999',
  `PREENCHER_COM` varchar(15) NOT NULL DEFAULT 'Zero' COMMENT 'Preencher código de barras do produto: Zero, Espaço',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `TIPO` (`TIPO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Layouts de Arquivos de Exportação';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `layouts_imp`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `layouts_imp` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT ',   `FORM_DATA` varchar(20) NOT NULL DEFAULT ',
  `LOCAL_ARQ` blob NOT NULL,
  `CONFIGURACAO` blob NOT NULL,
  `FORM_VALOR` varchar(20) NOT NULL DEFAULT '999999',
  `FORM_TEL` varchar(255) NOT NULL DEFAULT '(99) 9999-9999',
  `FORM_CEP` varchar(9) NOT NULL DEFAULT '99999-999',
  `PREENCHER_COM` varchar(15) NOT NULL DEFAULT 'Zero' COMMENT 'Preencher código de barras do produto: Zero, Espaço',
  `FORM_DATA` varchar(20) DEFAULT NULL,
  `TIPO_ARQUIVO` varchar(255) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Layouts de Arquivos de Importação';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ligacao_recebida_cliente`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ligacao_recebida_cliente` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo ID',
  `OBS` text,
  `ID_CLIENTE` int(10) NOT NULL COMMENT 'Código ldo Cliente',
  `DATA_LIGACAO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_LIGACAO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `NUMERO_FONE` varchar(15) DEFAULT '' COMMENT 'Código ldo Cliente',
  `SITUACAO` enum('A','P','R') DEFAULT 'P',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cadastro de ligações recebidas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `lista_servicos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `lista_servicos` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CODIGO_SERVICO` varchar(5) NOT NULL DEFAULT '00.00' COMMENT 'Código do Serviço',
  `DESCRICAO` varchar(1000) NOT NULL COMMENT 'Descrição Código do Serviço',
  `CODIGO_IBPT` int(11) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `CODIGO_SERVICO_MUNICIPIO` varchar(10) DEFAULT NULL,
  `REGRA_RETENCAO_ISS` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = a retencao deste item vale no lugar da regra de ISS',
  `RETEM_ISS_TOMADOR` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Com REGRA_RETENCAO_ISS = S: S = tomador retem o ISS; N = nao retem',
  `DESTACA_ISS_XML` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'Com REGRA_RETENCAO_ISS = S: S = envia o ISS no XML nacional; N = XML sem o ISS',
  PRIMARY KEY (`CODIGO`),
  KEY `CODIGO_SERVICO` (`CODIGO_SERVICO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Lista de serviços anexa à  Lei Complementar nº 116';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `lista_servicos_nbs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `lista_servicos_nbs` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CODIGO_SERVICO_NBS` varchar(15) NOT NULL DEFAULT '00.00' COMMENT 'Código do Serviço',
  `DESCRICAO` text NOT NULL COMMENT 'Descrição Código do Serviço',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `CODIGO_SERVICO_NBS` (`CODIGO_SERVICO_NBS`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='NOMENCLATURA BRASILEIRA DE SERVIÇOS, INTANGÍVEIS E OUTRAS OPERAÇÕES QUE PRODUZAM VARIAÇÕES NO PATRIMÔNIO';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `lotes_series`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `lotes_series` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `LOTE` varchar(50) NOT NULL DEFAULT '',
  `SERIE` varchar(50) NOT NULL DEFAULT '',
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0',
  `DATA_FABRIC` date NOT NULL DEFAULT '0000-00-00',
  `DATA_VALID` date NOT NULL DEFAULT '0000-00-00',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ATIVO` enum('S','N') DEFAULT 'S',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `PROD_LOTE_SERIE` (`PRODUTO`,`LOTE`,`SERIE`),
  KEY `PRODUTO` (`PRODUTO`),
  KEY `LOTE` (`LOTE`),
  KEY `FORNECEDOR` (`FORNECEDOR`),
  KEY `SERIE` (`SERIE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Lotes/Séries/Patrimônios do Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `margem_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `margem_grade` (
  `MARGEM` int(10) NOT NULL DEFAULT '0',
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `TABELA` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PROMOCAO` enum('S','N') DEFAULT 'N',
  `LBV_LBC` enum('LBV','LBC') DEFAULT 'LBV',
  `VALOR` decimal(6,2) DEFAULT NULL,
  `PERCENTUAL` decimal(6,3) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_MARGEMGRADE` (`MARGEM`,`GRADE`,`TABELA`,`PROMOCAO`),
  KEY `GRADE_TABELA` (`TABELA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Composição da Margem de cada Grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `margem_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `margem_prod` (
  `MARGEM` int(10) NOT NULL DEFAULT '0',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `TABELA` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PROMOCAO` enum('S','N') DEFAULT 'N',
  `PERCENTUAL` decimal(6,3) DEFAULT NULL,
  `LBV_LBC` enum('LBV','LBC') DEFAULT 'LBV',
  `VALOR` decimal(6,2) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_MARGEMPROD` (`MARGEM`,`PRODUTO`,`TABELA`,`PROMOCAO`),
  KEY `PRODUTO_TABELA` (`TABELA`),
  KEY `PRODUTO` (`PRODUTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Composição da Margem de cada Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `material`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `material` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_material` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `material_adicional`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `material_adicional` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_material_adicional` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `modelo_produto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `modelo_produto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) DEFAULT NULL COMMENT 'Descricao do modelo',
  `ATIVO` enum('S','N') DEFAULT 'S' COMMENT 'Ativo',
  `DATA_CADASTRO` date DEFAULT NULL COMMENT 'Data do cadastro',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Modelos de produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `modulos_sistema`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `modulos_sistema` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `ATIVO` char(1) NOT NULL DEFAULT 'S' COMMENT 'S=sim, N=nao',
  `ICONE` blob NOT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `ATIVO` (`ATIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `movimento_status_ordem_servico`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `movimento_status_ordem_servico` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `STATUS_ID` int(10) DEFAULT NULL,
  `STATUS_PROXIMO_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_MOV_STATUS_OS_STATUS` (`STATUS_ID`,`STATUS_PROXIMO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `multiplas_inscricoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `multiplas_inscricoes` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_ID` int(10) DEFAULT '0',
  `INSCRICAO_ESTADUAL` varchar(15) NOT NULL DEFAULT '',
  `ESTADO` char(2) NOT NULL DEFAULT '',
  `ATIVA` enum('S','N') NOT NULL DEFAULT 'S',
  `CNPJ` varchar(20) NOT NULL,
  `TIPO` enum('FORNECEDOR','CLIENTE','EMPRESA','OUTROS') NOT NULL DEFAULT 'OUTROS',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `IDX_MULT_INSCR_TIPO` (`TIPO`,`TIPO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `municipios`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `municipios` (
  `UF` char(2) NOT NULL DEFAULT '00',
  `CODIGO` char(4) NOT NULL DEFAULT '0000',
  `DIGITO` char(1) NOT NULL DEFAULT '0',
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `CODIGO_IBGE` char(7) NOT NULL DEFAULT '',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `CAPITAL_INTERIOR` enum('CAPITAL','INTERIOR') DEFAULT 'INTERIOR',
  `DISTANCIA_KM` decimal(11,2) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_MUNICIPIOS` (`UF`,`CODIGO`,`DIGITO`) USING BTREE,
  KEY `NOME` (`NOME`),
  KEY `CODIGO` (`CODIGO`),
  KEY `UF` (`UF`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=REDUNDANT COMMENT='Municípios';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `niveis`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `niveis` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SIGLA` char(3) DEFAULT NULL,
  `DESCRICAO` varchar(255) DEFAULT '',
  `DATA_CADASTRO` date DEFAULT NULL,
  `FORMULA` varchar(255) DEFAULT NULL,
  `PADRAO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `ATIVO` enum('N','S') NOT NULL DEFAULT 'S',
  `AJUSTE_CUSTO` enum('L','P') NOT NULL DEFAULT 'P',
  `AJUSTE_DESC` enum('P','V') NOT NULL DEFAULT 'V' COMMENT 'P = Percentual;  V = Valor',
  `LBC_MARGEM_LUCRO` decimal(10,3) NOT NULL DEFAULT '0.000',
  `LBV_MARGEM_LUCRO` decimal(10,3) NOT NULL DEFAULT '0.000',
  `LBC_MARGEM_ADICIONAL` decimal(10,3) NOT NULL DEFAULT '0.000',
  `LBV_MARGEM_ADICIONAL` decimal(10,3) NOT NULL DEFAULT '0.000',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `SIGLA` (`SIGLA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `novidade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `novidade` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `ORIGEM` char(1) NOT NULL DEFAULT 'M' COMMENT 'M = cadastrada na tela Novidades, X = Xkey (pasta novidades da API)',
  `CHAVE` varchar(100) DEFAULT NULL COMMENT 'Pasta da novidade da Xkey (ORIGEM X)',
  `VERSAO_CATALOGO` char(32) NOT NULL DEFAULT '' COMMENT 'MD5 dos arquivos da novidade da Xkey (regravada quando muda)',
  `TITULO` varchar(120) NOT NULL,
  `DESCRICAO` text NOT NULL,
  `LINK_WIKI` varchar(255) NOT NULL DEFAULT '',
  `MODULO` int(11) NOT NULL DEFAULT '0' COMMENT 'Modulo do menu do SAX Web (0 = todos)',
  `DATA_INICIO` date NOT NULL COMMENT 'Primeiro dia em que aparece',
  `DATA_FIM` date NOT NULL COMMENT 'Ultimo dia em que aparece',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `CRIADO_POR` int(10) NOT NULL DEFAULT '0',
  `CRIADO_EM` datetime DEFAULT NULL,
  `ALTERADO_POR` int(10) NOT NULL DEFAULT '0',
  `ALTERADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_NOVIDADE_CHAVE` (`CHAVE`),
  KEY `IDX_NOVIDADE_PERIODO` (`DATA_INICIO`,`DATA_FIM`),
  KEY `IDX_NOVIDADE_MODULO` (`MODULO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: novidades mostradas ao entrar no modulo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `novidade_imagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `novidade_imagem` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `NOVIDADE_ID` int(11) NOT NULL,
  `ORDEM` tinyint(4) NOT NULL DEFAULT '1',
  `NOME` varchar(150) NOT NULL DEFAULT '',
  `TIPO` varchar(40) NOT NULL DEFAULT '' COMMENT 'image/png, image/jpeg, image/webp ou image/gif',
  `TAMANHO` int(11) NOT NULL DEFAULT '0' COMMENT 'Bytes',
  `CONTEUDO` mediumblob NOT NULL COMMENT 'Print (ate 2 MB, conferido pela API)',
  PRIMARY KEY (`ID`),
  KEY `IDX_NOVIDADE_IMAGEM` (`NOVIDADE_ID`,`ORDEM`),
  CONSTRAINT `FK_NOVIDADE_IMAGEM` FOREIGN KEY (`NOVIDADE_ID`) REFERENCES `novidade` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: prints das novidades (1 a 3)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `novidade_visualizacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `novidade_visualizacao` (
  `NOVIDADE_ID` int(11) NOT NULL,
  `USUARIO_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `VISTO_EM` datetime NOT NULL,
  PRIMARY KEY (`USUARIO_ID`,`NOVIDADE_ID`),
  KEY `IDX_NOVIDADE_VISUALIZACAO` (`NOVIDADE_ID`),
  CONSTRAINT `FK_NOVIDADE_VISUALIZACAO` FOREIGN KEY (`NOVIDADE_ID`) REFERENCES `novidade` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: quem ja viu cada novidade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `nutri_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `nutri_prod` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `UND` varchar(4) NOT NULL DEFAULT '',
  `VD` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor Diário (%)',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_NUTRIPROD` (`PRODUTO`,`SEQ`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Valores Nutricionais do Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `obs_vei`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `obs_vei` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `VEICULO` int(10) NOT NULL DEFAULT '0',
  `USUARIO` int(10) DEFAULT '0',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_CADASTRO` time NOT NULL DEFAULT '00:00:00',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `CONTADOR_VEICULO` decimal(20,3) DEFAULT '0.000',
  `CONTADOR_VEICULO_ANT` decimal(20,3) DEFAULT '0.000',
  `DATA_DADOS` date DEFAULT '0000-00-00',
  `CONTRATO_ID` int(10) DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `VEICULO` (`VEICULO`),
  KEY `USUARIO` (`USUARIO`),
  KEY `CADASTRO` (`HORA_CADASTRO`),
  CONSTRAINT `obs_vei_ibfk_1` FOREIGN KEY (`VEICULO`) REFERENCES `cad_veic` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ordem_servico`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ordem_servico` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DATA_ORDEM` date NOT NULL DEFAULT '0000-00-00',
  `EQUIPAMENTO_ID` int(10) DEFAULT '0',
  `KM_EQUIPAMENTO` int(10) NOT NULL DEFAULT '0',
  `HR_EQUIPAMENTO` float(10,2) NOT NULL DEFAULT '0.00',
  `DATA_SERVICO` date NOT NULL DEFAULT '0000-00-00',
  `OBSERVACOES` text,
  `STATUS` enum('ABERTO','FINALIZADO','EM EXECUCAO') DEFAULT 'ABERTO',
  `DATA_EXECUCAO` date DEFAULT '0000-00-00',
  `KM_EQUIPAMENTO_ANT` int(10) NOT NULL DEFAULT '0',
  `HR_EQUIPAMENTO_ANT` float(10,2) NOT NULL DEFAULT '0.00',
  `DATA_CONTADOR` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`ID`),
  KEY `IDX_OS_EQUIPAMENTO` (`EQUIPAMENTO_ID`,`DATA_ORDEM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ordem_servico_item`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ordem_servico_item` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ORDEM_SERVICO_ID` int(10) DEFAULT '0',
  `PRODUTO_ID` int(10) DEFAULT '0',
  `SERVICO_ID` int(10) DEFAULT '0',
  `MECANICO_ID` int(10) DEFAULT '0',
  `FORNECEDOR_ID` int(10) DEFAULT '0',
  `QUANTIDADE` float(10,2) NOT NULL DEFAULT '0.00',
  `OBSERVACOES_ITEM` text,
  PRIMARY KEY (`ID`),
  KEY `IDX_OSI_ORDEM` (`ORDEM_SERVICO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_cd_tray_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_cd_tray_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `CENTRO_DISTRIBUICAO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PADRONIZADO_CD_TRAY_ID` (`PADRONIZADO_ID`,`CENTRO_DISTRIBUICAO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_lojaintegrada_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_lojaintegrada_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_LOJAINTEGRADA` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_lojaintegrada_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_lojaintegrada_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `LOJAINTEGRADA_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PADRONIZADO_LOJAINTEGRADA_ID` (`PADRONIZADO_ID`,`LOJAINTEGRADA_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_plug4market_anuncio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_plug4market_anuncio` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_PLUG4MARKET` enum('S','N') NOT NULL DEFAULT 'S',
  `ATIVO_PAINEL` enum('S','N') NOT NULL DEFAULT 'S',
  `PLUG4MARKET_ID` varchar(20) DEFAULT NULL,
  `DESCRICAO` text,
  `TABELA_PRECO_ID` int(10) DEFAULT NULL,
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `SALDO_FIXO` decimal(19,7) DEFAULT NULL,
  `TIPO_SALDO` enum('SALDO_REAL','DISPONIVEL','RESERVA','RESERVA_PERCENTUAL') DEFAULT 'SALDO_REAL',
  PRIMARY KEY (`ID`),
  KEY `padronizado_plug_anuncio_padronizado` (`PADRONIZADO_ID`),
  KEY `padronizado_plug_anuncio_filial` (`EMPRESA_ID`),
  KEY `IDX_PADRONIZADO_PLUG4MARKET_SKU` (`EMPRESA_ID`,`PLUG4MARKET_ID`),
  CONSTRAINT `padronizado_plug_anuncio_filial` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `padronizado_plug_anuncio_padronizado` FOREIGN KEY (`PADRONIZADO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_plug4market_canais`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_plug4market_canais` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CANAL_VENDA_ID` int(10) NOT NULL DEFAULT '0',
  `ANUNCIO_ID` int(10) DEFAULT NULL,
  `TABELA_PRECO_ID` int(10) DEFAULT NULL,
  `PLUG4MARKET_ANNOUNCEMENT_ID` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_CANAL_PLUG_PADRONIZADO_CANAL` (`CANAL_VENDA_ID`),
  KEY `FK_CANAL_PLUG_PADRONIZADO_ANUNCIO` (`ANUNCIO_ID`),
  CONSTRAINT `FK_CANAL_PLUG_PADRONIZADO_ANUNCIO` FOREIGN KEY (`ANUNCIO_ID`) REFERENCES `padronizado_plug4market_anuncio` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CANAL_PLUG_PADRONIZADO_CANAL` FOREIGN KEY (`CANAL_VENDA_ID`) REFERENCES `modelo_principal`.`canais_vendas_plug4market` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_plug4market_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_plug4market_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) DEFAULT '0',
  `EMPRESA_ID` int(10) DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PADRONIZADO_PLUG4MARKET_FILIAL` (`PADRONIZADO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_sisecommerce_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_sisecommerce_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_SISECOMMERCE` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_sisecommerce_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_sisecommerce_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `SISECOMMERCE_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PADRONIZADO_SISECOMMERCE_ID` (`PADRONIZADO_ID`,`SISECOMMERCE_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_tray_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_tray_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_SALDO_FIXO_TRAY` decimal(10,2) DEFAULT NULL,
  `SALDO_DISPONIVEL_TRAY` enum('CALCULADO','FIXO') DEFAULT 'CALCULADO',
  `SINCRONIZAR_ESTOQUE_TRAY` enum('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO') DEFAULT 'ESTOQUE_ATUAL',
  `TRAY_ID` int(10) DEFAULT NULL,
  `INTEGRAR_TRAY` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `TRAY_ATIVO` enum('S','N') DEFAULT 'N',
  `TIPO_IDENTIFICADOR` enum('TRAY_ID','REFERENCIA','VARIACAO_ID') NOT NULL DEFAULT 'TRAY_ID',
  `CODIGO_AGRUPADOR_TRAY_ID` varchar(100) DEFAULT NULL,
  `INTEGRADO` enum('S','N') DEFAULT 'N',
  `MARGEM_SEGURANCA` decimal(10,2) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_tray_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_tray_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) NOT NULL DEFAULT '0',
  `TRAY_ID` int(10) DEFAULT NULL,
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PADRONIZADO_TRAY_ID` (`PADRONIZADO_ID`,`TRAY_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `padronizado_wapstore_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `padronizado_wapstore_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PADRONIZADO_ID` int(10) DEFAULT '0',
  `EMPRESA_ID` int(10) DEFAULT '0',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `FK_padronizado_wapstore_cad_padr` (`PADRONIZADO_ID`) USING BTREE,
  CONSTRAINT `FK_padronizado_wapstore_cad_padr` FOREIGN KEY (`PADRONIZADO_ID`) REFERENCES `cad_padr` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `paises`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `paises` (
  `CODIGO` char(4) NOT NULL DEFAULT '',
  `NOME` varchar(50) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `NOME` (`NOME`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=COMPACT COMMENT='Países';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pendencias_integracao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pendencias_integracao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `OBJETO` enum('CLIENTE','CONDICAO_PAGAMENTO','ENDERECO','FORNECEDOR','PRODUTO','TABELA_PRECO','PRECO_PRODUTO','ESTOQUE_PRODUTO','TURMA','NOTA_FISCAL','TIPO_PEDIDO','VENDEDOR','MARCA_PRODUTO','CATEGORIA_PRODUTO','FOTO_PRODUTO','RASTREIO_TRANSPORTADORA','STATUS_PEDIDO','GRUPO_PRODUTO','SUBGRUPO_PRODUTO','TABELA_PRECO_CLIENTE','VENDEDOR_USUARIO_CLIENTE','CONDICAO_PAGAMENTO_CLIENTE','TIPO_RECEBIMENTO','STATUS') NOT NULL DEFAULT 'CLIENTE' COMMENT 'Objeto a ser integrado(Cliente, Lead, Turmas e etc...)',
  `ID_OBJETO` int(11) NOT NULL COMMENT 'Id do objeto a ser integrado',
  `DATA_CADASTRO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00' COMMENT 'Data e hora da falha na integração',
  `ID_USUARIO` int(10) DEFAULT NULL COMMENT 'Id do usário que está realizando a intgração',
  `DATA_INTEGRACAO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00' COMMENT 'Data e hora da tentaiva de integração',
  PRIMARY KEY (`ID`),
  KEY `fk_usuario_integracao` (`ID_USUARIO`),
  CONSTRAINT `fk_usuario_integracao` FOREIGN KEY (`ID_USUARIO`) REFERENCES `cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tabela de itens pendentes de integração com SAXWeb';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `perguntas_mercadolivre`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `perguntas_mercadolivre` (
  `id_pergunta` int(11) NOT NULL AUTO_INCREMENT,
  `created_at` date DEFAULT NULL,
  `item_id` int(11) DEFAULT NULL,
  `ml_id` int(11) DEFAULT NULL,
  `question` varchar(1024) DEFAULT NULL,
  `status` smallint(1) DEFAULT NULL,
  PRIMARY KEY (`id_pergunta`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `precos_recalc_temp`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `precos_recalc_temp` (
  `USUARIO` bigint(10) NOT NULL DEFAULT '0',
  `PRODUTO` bigint(10) NOT NULL DEFAULT '0',
  `TABELA` bigint(10) NOT NULL DEFAULT '0',
  `PRECO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_PRECOSRECALCTEMP` (`USUARIO`,`PRODUTO`,`TABELA`),
  KEY `PRODUTO` (`PRODUTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Preços do Produto no Recálculo (Tabela Temporária)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `prod_clie`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `prod_clie` (
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL,
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `PATRIMONIO` varchar(50) NOT NULL DEFAULT '',
  `SERIE` varchar(50) NOT NULL DEFAULT '',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `MODELO` varchar(100) DEFAULT NULL,
  `VOLTAGEM` varchar(20) DEFAULT NULL,
  `COR` varchar(50) DEFAULT NULL,
  `ACESSORIO` varchar(100) DEFAULT NULL,
  `OBSERVACAO_CLIENTE` varchar(200) DEFAULT NULL,
  `OBSERVACAO_OFICINA` varchar(200) DEFAULT NULL,
  `DEFEITO` varchar(500) DEFAULT NULL,
  `MAQUINA_ID` int(10) DEFAULT NULL,
  `MARCA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_PRODCLIE` (`CLIENTE`,`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `PATRIMONIO` (`PATRIMONIO`),
  KEY `SERIE` (`SERIE`),
  KEY `PRODUTO` (`PRODUTO`),
  KEY `CLIENTE` (`CLIENTE`),
  CONSTRAINT `prod_clie_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Produtos que o Cliente possui';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `prod_comis_montagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `prod_comis_montagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `SETOR` int(10) NOT NULL DEFAULT '0',
  `VALOR_COMISSAO` decimal(10,7) NOT NULL DEFAULT '0.0000000',
  PRIMARY KEY (`ID`) USING BTREE,
  UNIQUE KEY `UNQ_PROD_COMIS` (`FILIAL`,`PRODUTO_ID`,`SETOR`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='valor da comissao por montagem';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `prod_receitas`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `prod_receitas` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO_RECEITA` varchar(100) NOT NULL DEFAULT '',
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `CUSTO_TOTAL` decimal(10,6) NOT NULL DEFAULT '0.000000',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date NOT NULL DEFAULT '0000-00-00',
  `QUANTIDADE` decimal(10,6) NOT NULL DEFAULT '0.000000',
  `OPCAO_CALCULO` enum('C','R') NOT NULL DEFAULT 'C' COMMENT 'C=consumo, R=rendimento',
  `ATUALIZOU_ENGENHARIA` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'S=atualizou engenharia no cadastro do produto',
  `ATUALIZOU_CUSTO_MEDIO` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'S=atualizou custo medio do produto',
  PRIMARY KEY (`ID`),
  KEY `FK__cad_prod` (`PRODUTO_ID`),
  CONSTRAINT `FK__cad_prod` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Receitas do produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `prod_receitas_rendimentos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `prod_receitas_rendimentos` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `RECEITA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da receita',
  `SEQ` int(5) NOT NULL DEFAULT '0',
  `SUBPRODUTO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo do subproduto (item de composicao do produto)',
  `RENDIMENTO_QTDE` decimal(10,6) NOT NULL DEFAULT '0.000000' COMMENT 'Quantidade rendimento',
  `RENDIMENTO_QTDE_UNITARIO` decimal(10,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Qtde percentual',
  `CUSTO_MEDIO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `UNIDADE` varchar(50) DEFAULT NULL COMMENT 'Unidade medida',
  `FATOR_QTDE` decimal(10,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Fator da unidade selecionada',
  PRIMARY KEY (`ID`),
  KEY `FK_prod_receitas` (`RECEITA_ID`),
  CONSTRAINT `FK_prod_receitas` FOREIGN KEY (`RECEITA_ID`) REFERENCES `prod_receitas` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Rendimentos por item';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `prod_tabprecos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `prod_tabprecos` (
  `TABELA` int(10) NOT NULL DEFAULT '0',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `LBV` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `LBC` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PRECO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PROMOCAO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `VALID_PROM` date NOT NULL DEFAULT '1899-12-30',
  `LIG_PROD_REFERENCIA` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `PERC_LBV_PROMOCAO` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `PERC_LBC_PROMOCAO` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `PERC_MARGEM_ADICIONAL_CUSTO_PROMOCAO` decimal(14,7) DEFAULT '0.0000000',
  `PERC_MARGEM_ADICIONAL_VENDA_PROMOCAO` decimal(14,7) DEFAULT '0.0000000',
  `PERC_MARGEMLUCRO_TOTAL_CUSTO_PROMOCAO` decimal(14,7) DEFAULT '0.0000000',
  `PERC_MARGEMLUCRO_TOTAL_VENDA_PROMOCAO` decimal(14,7) DEFAULT '0.0000000',
  `VALOR_TOTAL_MARGEM_ADICIONAL_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_LUCRO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_MAGEMLUCRO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `VALIDADE_PRECO_NORMAL` date DEFAULT NULL,
  `PERC_MARGEM_ADICIONAL_CUSTO` decimal(10,2) DEFAULT '0.00',
  `PERC_MARGEM_ADICIONAL_VENDA` decimal(14,7) DEFAULT '0.0000000',
  `PERC_MARGEMLUCRO_TOTAL_CUSTO` decimal(14,7) DEFAULT '0.0000000',
  `PERC_MARGEMLUCRO_TOTAL_VENDA` decimal(14,7) DEFAULT '0.0000000',
  `VALOR_TOTAL_MARGEM_ADICIONAL` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_LUCRO` decimal(10,2) DEFAULT '0.00',
  `VALOR_TOTAL_MAGEMLUCRO` decimal(10,2) DEFAULT '0.00',
  `PRECO_MINIMO` decimal(16,7) DEFAULT '0.0000000',
  `PRECO_MINIMO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `PONTO_EQUILIBRIO` decimal(10,2) DEFAULT '0.00',
  `PONTO_EQUILIBRIO_PROMOCAO` decimal(10,2) DEFAULT '0.00',
  `NIVEL` char(1) DEFAULT NULL,
  `UNID_PROD` int(10) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PROMOCIONAL_MARCADO` enum('S','N') DEFAULT 'N',
  `DATA_ULTIMA_ATUALIZACAO` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `AJUSTE_PELO_CUSTO_MEDIO` enum('LUCRO_BRUTO','PRECO_VENDA','TABELA_PRECO') NOT NULL DEFAULT 'TABELA_PRECO',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_PRODTABPRECOS` (`TABELA`,`PRODUTO`,`LIG_PROD_REFERENCIA`),
  KEY `PRODUTO` (`PRODUTO`),
  KEY `IDX_TABELA` (`TABELA`),
  CONSTRAINT `prod_tabprecos_ibfk_2` FOREIGN KEY (`TABELA`) REFERENCES `tab_precos` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Produtos da Tabela de Preços';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_anymarket_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_anymarket_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_ANYMARKET` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `CONTROLE_PRECO` enum('SKU','SKU_MARKETPLACE','COST') DEFAULT 'SKU',
  `ATUALIZAR_CADASTRO_PRODUTO` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_anymarket_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_anymarket_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `ANYMARKET_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  `TIPO_CODIGO` enum('SKU','ID') DEFAULT 'ID',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_ANYMARKET_IDS` (`PRODUTO_ID`,`ANYMARKET_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_cd_precode_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_cd_precode_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `CENTRO_DISTRIBUICAO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_CD_PRECODE_ID` (`PRODUTO_ID`,`CENTRO_DISTRIBUICAO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_cd_tray_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_cd_tray_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `CENTRO_DISTRIBUICAO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_CD_TRAY_ID` (`PRODUTO_ID`,`CENTRO_DISTRIBUICAO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_cd_traycorp_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_cd_traycorp_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `CENTRO_DISTRIBUICAO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_CD_TRAY_ID` (`PRODUTO_ID`,`CENTRO_DISTRIBUICAO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_commerceplus_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_commerceplus_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_COMMERCEPLUS` enum('S','N') NOT NULL DEFAULT 'N',
  `COMMERCEPLUS_ID` int(10) DEFAULT NULL,
  `COMMERCEPLUS_ATIVO` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_commerceplus_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_commerceplus_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `COMMERCEPLUS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_demander_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_demander_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_DEMANDER` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`),
  KEY `FK_PRODUTO_DEMANDER_FILIAL_PRODUTO` (`PRODUTO_ID`),
  KEY `FK_PRODUTO_DEMANDER_FILIAL_FILIAL` (`EMPRESA_ID`),
  CONSTRAINT `FK_PRODUTO_DEMANDER_FILIAL_FILIAL` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_PRODUTO_DEMANDER_FILIAL_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_demander_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_demander_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DEMANDER_ID` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_PRODUTO_DEMANDER_ID_PRODUTO` (`PRODUTO_ID`),
  KEY `FK_PRODUTO_DEMANDER_ID_EMPRESA` (`EMPRESA_ID`),
  CONSTRAINT `FK_PRODUTO_DEMANDER_ID_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_PRODUTO_DEMANDER_ID_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_distribuidor`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_distribuidor` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_dropship_historico`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_dropship_historico` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `SITUACAO_DROPSHIP` enum('RASCUNHO','EM_APROVACAO','APROVADO','REPROVADO') NOT NULL DEFAULT 'EM_APROVACAO',
  `DATA` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `OBSERVACOES` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_PRODUTO_DROPSHIP_PRODUTO` (`PRODUTO_ID`),
  CONSTRAINT `FK_PRODUTO_DROPSHIP_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_especialidade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_especialidade` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `ESPECIALIDADE_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `FK_ESPECIALIDADE_CLIENTE` (`PRODUTO_ID`) USING BTREE,
  KEY `FK_ESPECIALIDADE_CLIENTE_ESPE` (`ESPECIALIDADE_ID`) USING BTREE,
  CONSTRAINT `FK_ESPECIALIDADE_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_ESPECIALIDADE_PRODUTO_ESPE` FOREIGN KEY (`ESPECIALIDADE_ID`) REFERENCES `especialidades` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_estoca_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_estoca_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_ESTOCA` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`),
  KEY `FK_PRODUTO_ESTOCA_FILIAL_PRODUTO` (`PRODUTO_ID`),
  KEY `FK_PRODUTO_ESTOCA_FILIAL_FILIAL` (`EMPRESA_ID`),
  CONSTRAINT `FK_PRODUTO_ESTOCA_FILIAL_FILIAL` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_PRODUTO_ESTOCA_FILIAL_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_estoca_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_estoca_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `ESTOCA_ID` text,
  PRIMARY KEY (`ID`),
  KEY `FK_PRODUTO_ESTOCA_ID_PRODUTO` (`PRODUTO_ID`),
  KEY `FK_PRODUTO_ESTOCA_ID_EMPRESA` (`EMPRESA_ID`),
  CONSTRAINT `FK_PRODUTO_ESTOCA_ID_EMPRESA` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_PRODUTO_ESTOCA_ID_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_gdplace`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_gdplace` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_imagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_imagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo ID do relacionamento entre imagem e produto',
  `ID_IMAGEM` int(10) NOT NULL COMMENT 'Codigo ID da imagem',
  `ID_PRODUTO` int(10) NOT NULL COMMENT 'Codigo ID do produto',
  `SEQUENCIA` int(2) NOT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cadastro de relacionamento entre imagem e produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_integracommerce_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_integracommerce_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_INTEGRACOMMERCE` enum('S','N') NOT NULL DEFAULT 'N',
  `INTEGRACOMMERCE_ID` int(10) DEFAULT NULL,
  `INTEGRACOMMERCE_ATIVO` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_integracommerce_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_integracommerce_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRACOMMERCE_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_lojaintegrada_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_lojaintegrada_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_LOJAINTEGRADA` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_lojaintegrada_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_lojaintegrada_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `LOJAINTEGRADA_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_LOJAINTEGRADA_ID` (`PRODUTO_ID`,`LOJAINTEGRADA_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_magento2_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_magento2_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MAGENTO2` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `ATIVO_PAINEL` enum('S','N') DEFAULT 'S',
  `VISIBILIDADE` enum('1','4') DEFAULT '4',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_MAGENTO2_FILIAL` (`PRODUTO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_magento2_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_magento2_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `MAGENTO2_ID` varchar(50) NOT NULL,
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_MAGENTO2_IDS` (`PRODUTO_ID`,`EMPRESA_ID`),
  KEY `IDX_PRODUTO_MAGENTO2_SKU` (`EMPRESA_ID`,`MAGENTO2_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_magento_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_magento_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `MAGENTO_ID` int(10) DEFAULT '0',
  `INTEGRAR_MAGENTO` enum('S','N') NOT NULL DEFAULT 'N',
  `MAGENTO_ATIVO` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_magento_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_magento_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `MAGENTO_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_MAGENTO_ID` (`PRODUTO_ID`,`MAGENTO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_mercadolivre_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_mercadolivre_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MERCADOLIVRE` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_mercadolivre_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_mercadolivre_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `MERCADOLIVRE_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_mercos_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_mercos_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` int(10) DEFAULT '0',
  `INTEGRAR_MERCOS` enum('S','N') NOT NULL DEFAULT 'N',
  `MERCOS_ATIVO` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_mercos_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_mercos_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  `UNIDADE_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_MERCOS_ID` (`PRODUTO_ID`,`MERCOS_ID`,`EMPRESA_ID`,`UNIDADE_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_plug4market_anuncio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_plug4market_anuncio` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_PLUG4MARKET` enum('S','N') NOT NULL DEFAULT 'S',
  `ATIVO_PAINEL` enum('S','N') NOT NULL DEFAULT 'S',
  `PLUG4MARKET_ID` varchar(100) DEFAULT NULL,
  `DESCRICAO` text,
  `TABELA_PRECO_ID` int(10) DEFAULT NULL,
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `SALDO_FIXO` decimal(19,7) DEFAULT NULL,
  `TIPO_SALDO` enum('SALDO_REAL','DISPONIVEL','RESERVA','RESERVA_PERCENTUAL') DEFAULT 'SALDO_REAL',
  PRIMARY KEY (`ID`),
  KEY `produto_plug_anuncio_produto` (`PRODUTO_ID`),
  KEY `produto_plug_anuncio_filial` (`EMPRESA_ID`),
  KEY `IDX_PRODUTO_PLUG4MARKET_SKU` (`EMPRESA_ID`,`PLUG4MARKET_ID`),
  CONSTRAINT `produto_plug_anuncio_filial` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `produto_plug_anuncio_produto` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_plug4market_canais`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_plug4market_canais` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CANAL_VENDA_ID` int(10) NOT NULL DEFAULT '0',
  `ANUNCIO_ID` int(10) DEFAULT NULL,
  `TABELA_PRECO_ID` int(10) DEFAULT NULL,
  `PLUG4MARKET_ANNOUNCEMENT_ID` varchar(50) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_CANAL_PLUG_PRODUTO_CANAL` (`CANAL_VENDA_ID`),
  KEY `FK_CANAL_PLUG_ANUNCIO` (`ANUNCIO_ID`),
  CONSTRAINT `FK_CANAL_PLUG_ANUNCIO` FOREIGN KEY (`ANUNCIO_ID`) REFERENCES `produto_plug4market_anuncio` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_CANAL_PLUG_PRODUTO_CANAL` FOREIGN KEY (`CANAL_VENDA_ID`) REFERENCES `modelo_principal`.`canais_vendas_plug4market` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_plug4market_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_plug4market_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) DEFAULT '0',
  `EMPRESA_ID` int(10) DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_PLUG4MARKET_FILIAL` (`PRODUTO_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_poscontrole_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_poscontrole_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_POSCONTROLE` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_poscontrole_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_poscontrole_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `POSCONTROLE_ID` varchar(50) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  `REGRA_COFIS_PIS_CSLL_ID` int(10) DEFAULT NULL,
  `REGRA_ICMS_ID` int(10) DEFAULT NULL,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `CFOP` varchar(4) DEFAULT NULL,
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_precode_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_precode_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_SALDO_FIXO_PRECODE` decimal(10,2) DEFAULT NULL,
  `SALDO_DISPONIVEL_PRECODE` enum('CALCULADO','FIXO') DEFAULT 'CALCULADO',
  `SINCRONIZAR_ESTOQUE_PRECODE` enum('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO') DEFAULT 'ESTOQUE_ATUAL',
  `PRECODE_ID` int(10) DEFAULT '0',
  `INTEGRAR_PRECODE` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `PRECODE_ATIVO` enum('S','N') DEFAULT 'N',
  `TIPO_ESTOQUE_PRECODE` enum('FIXO','AUTOMATICO','BAIXANDO') DEFAULT 'AUTOMATICO',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_precode_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_precode_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `PRECODE_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_PRECODE_ID` (`PRODUTO_ID`,`PRECODE_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_sisecommerce_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_sisecommerce_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_SISECOMMERCE` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_sisecommerce_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_sisecommerce_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `SISECOMMERCE_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_SISECOMMERCE_ID` (`PRODUTO_ID`,`SISECOMMERCE_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_tray_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_tray_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_SALDO_FIXO_TRAY` decimal(10,2) DEFAULT NULL,
  `SALDO_DISPONIVEL_TRAY` enum('CALCULADO','FIXO') DEFAULT 'CALCULADO',
  `SINCRONIZAR_ESTOQUE_TRAY` enum('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO') DEFAULT 'ESTOQUE_ATUAL',
  `TRAY_ID` int(10) DEFAULT NULL,
  `INTEGRAR_TRAY` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `TRAY_ATIVO` enum('S','N') DEFAULT 'N',
  `TIPO_IDENTIFICADOR` enum('TRAY_ID','SKU','REFERENCIA','VARIACAO_ID') NOT NULL DEFAULT 'TRAY_ID',
  `INTEGRADO` enum('S','N') DEFAULT 'N',
  `MARGEM_SEGURANCA` decimal(10,2) DEFAULT '0.00',
  `CODIGO_AGRUPADOR_TRAY_ID` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_tray_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_tray_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `TRAY_ID` int(10) DEFAULT NULL,
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_TRAY_ID` (`PRODUTO_ID`,`TRAY_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_traycorp_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_traycorp_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_SALDO_FIXO_TRAYCORP` decimal(10,2) DEFAULT NULL,
  `SALDO_DISPONIVEL_TRAYCORP` enum('CALCULADO','FIXO') DEFAULT 'CALCULADO',
  `SINCRONIZAR_ESTOQUE_TRAYCORP` enum('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO') DEFAULT 'ESTOQUE_ATUAL',
  `TRAYCORP_ID` int(10) DEFAULT NULL,
  `INTEGRAR_TRAYCORP` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `TRAYCORP_ATIVO` enum('S','N') DEFAULT 'N',
  `TIPO_IDENTIFICADOR` enum('TRAY_ID','SKU') DEFAULT 'TRAY_ID',
  `INTEGRADO` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_traycorp_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_traycorp_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `TRAYCORP_ID` int(10) DEFAULT NULL,
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_TRAY_ID` (`PRODUTO_ID`,`TRAYCORP_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_vtex_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_vtex_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_VTEX` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `CONTROLE_PRECO` enum('SKU','SKU_MARKETPLACE','COST') DEFAULT 'SKU',
  `ATIVO_PAINEL` enum('S','N') DEFAULT 'S',
  `SALDO_FIXO` decimal(19,7) DEFAULT NULL,
  `TIPO_SALDO` enum('DISPONIVEL','RESERVA','RESERVA_PERCENTUAL') DEFAULT 'DISPONIVEL',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_vtex_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_vtex_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `VTEX_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_VTEX_IDS` (`PRODUTO_ID`,`VTEX_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_wapstore`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_wapstore` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `TIPO_SALDO` enum('RESERVA','RESERVA_PERCENTUAL') NOT NULL DEFAULT 'RESERVA',
  `SALDO` decimal(5,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  KEY `FK_PRODUTO_WAPSTORE_PRODUTO` (`PRODUTO_ID`),
  CONSTRAINT `FK_PRODUTO_WAPSTORE_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_webcontinental_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_webcontinental_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_SALDO_FIXO_WEBCONTINENTAL` decimal(10,2) DEFAULT NULL,
  `SALDO_DISPONIVEL_WEBCONTINENTAL` enum('CALCULADO','FIXO') DEFAULT 'CALCULADO',
  `SINCRONI_ESTOQUE_WEBCONTINENTAL` enum('ESTOQUE_ATUAL','ESTOQUE_REAL','ESTOQUE_CUSTOMIZADO') DEFAULT 'ESTOQUE_ATUAL',
  `WEBCONTINENTAL_ID` int(10) DEFAULT NULL,
  `INTEGRAR_WEBCONTINENTAL` enum('S','N') NOT NULL DEFAULT 'N',
  `PRAZO_ADICIONAL` int(3) DEFAULT NULL,
  `WEBCONTINENTAL_ATIVO` enum('S','N') DEFAULT 'N',
  `TIPO_IDENTIFICADOR` enum('WEBCONTINENTAL_ID','SKU') DEFAULT 'WEBCONTINENTAL_ID',
  `INTEGRADO` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produto_webcontinental_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produto_webcontinental_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `WEBCONTINENTAL_ID` int(10) DEFAULT NULL,
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PRODUTO_WEBCONTINENTAL_ID` (`PRODUTO_ID`,`WEBCONTINENTAL_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produtos_mercos_exclusao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produtos_mercos_exclusao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_SAX_ID` int(10) NOT NULL DEFAULT '0',
  `PRODUTO_MERCOS_ID` int(10) NOT NULL DEFAULT '0',
  `EXCLUIDO` enum('S','N') NOT NULL DEFAULT 'N',
  `SIGLA` varchar(10) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `produtos_relacionados`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `produtos_relacionados` (
  `PRODUTO_ID` int(10) NOT NULL,
  `PRODUTO_RELACIONADO_ID` int(10) NOT NULL,
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `IDX_PRODUTO` (`PRODUTO_ID`),
  KEY `IDX_PRODUTO_RELACIONADO` (`PRODUTO_RELACIONADO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Tabela de relacionados de produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto` (
  `ID_PROJETO` int(10) NOT NULL AUTO_INCREMENT COMMENT 'ID do projeto',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Descrição do projeto',
  `LIG_ID_CLIENTE` int(10) NOT NULL DEFAULT '0' COMMENT 'ID do cliente relacionado ao projeto',
  `DATA_INICIO_ESTIMADO` date DEFAULT NULL COMMENT 'Data estimada do início do projeto',
  `DATA_FIM_ESTIMADO` date DEFAULT NULL COMMENT 'Data estimada do fim do projeto',
  `DATA_INICIO_REAL` date DEFAULT NULL COMMENT 'Data real do início do projeto',
  `DATA_FIM_REAL` date DEFAULT NULL COMMENT 'Data real do fim do projeto',
  `DATA_VISITA_TECNICA` date DEFAULT NULL COMMENT 'Data da visita técnica (VT), vazio = não feita',
  `DATA_SURVEY` date DEFAULT NULL COMMENT 'Data do survey (levantamento no local), vazio = não feito',
  `DATA_PROJETO` date DEFAULT NULL COMMENT 'Data de conclusão do projeto, vazio = não concluído',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data de cadastro do projeto',
  `OBS_GERAL` text,
  `ATIVO` enum('S','N') DEFAULT 'S' COMMENT 'Sim ou Nao',
  `ESFOR_ESTIMADO` decimal(5,2) DEFAULT NULL,
  `ESFOR_REAL` decimal(5,2) DEFAULT NULL,
  `CUST_ESTIMADO` float DEFAULT NULL,
  `CUST_REAL` float DEFAULT NULL,
  `RECE_ESTIMADO` float DEFAULT NULL,
  `RECE_REAL` float DEFAULT NULL,
  `IDENTIFICADOR` int(2) DEFAULT NULL,
  `LIG_ID_STATUS` int(11) DEFAULT NULL,
  `OBS_DESCRICAO` blob,
  `PREMISSA` blob,
  `JUSTIFICATIVA` blob,
  `RESTRICOES` blob,
  `LIG_ID_RESPONSAVEL` int(11) DEFAULT NULL,
  `LIG_ID_GRUPO_CLIENTE` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do banco_publico.redes_grupo (CODIGO)',
  `LIG_ID_GRUPO_PRODUTO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID de banco_publico.cad_pgru (CODIGO)',
  `QTDE_CLIENTE_ESTIMADO` int(11) NOT NULL DEFAULT '0' COMMENT 'Quantidade estimada de clientes',
  `FATURAMENTO_ESTIMADO` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor estimado sobre o faturamento',
  `LIG_ID_SIMULADOR` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do simulador',
  `DATA_APROVACAO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data da Aprovacao/Assinatura',
  `FORNECEDOR_ID` int(10) DEFAULT NULL,
  `ID_CENTROCUSTO` int(10) DEFAULT NULL,
  `PROJURIS_ID` int(10) DEFAULT NULL,
  `MODELO` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'SAX Web: S = modelo de projeto (fora das listagens normais)',
  `MODELO_ORIGEM_ID` int(10) DEFAULT NULL COMMENT 'SAX Web: modelo do qual o projeto foi criado (projeto.ID_PROJETO)',
  PRIMARY KEY (`ID_PROJETO`),
  KEY `IDX_PROJETO_PROJURIS` (`PROJURIS_ID`),
  KEY `IDX_PROJETO_DESCRICAO` (`DESCRICAO`(50)),
  KEY `IDX_PROJETO_CLIENTE` (`LIG_ID_CLIENTE`),
  KEY `IDX_PROJETO_RESPONSAVEL` (`LIG_ID_RESPONSAVEL`),
  KEY `IDX_PROJETO_STATUS` (`LIG_ID_STATUS`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cadastro de projetos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_anexo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_anexo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `REGISTRO_ID` int(10) NOT NULL COMMENT 'projeto_registro.ID (comentário)',
  `PROJETO_ID` int(10) NOT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `NOME` varchar(255) NOT NULL COMMENT 'Nome original do arquivo',
  `MIME` varchar(100) NOT NULL DEFAULT '',
  `TAMANHO` int(10) NOT NULL DEFAULT '0' COMMENT 'Bytes gravados (imagens já reduzidas)',
  `ARQUIVO` varchar(255) NOT NULL COMMENT 'Caminho relativo à pasta de arquivos da API',
  `MINIATURA` varchar(255) DEFAULT NULL COMMENT 'Caminho da miniatura (só imagens)',
  `LARGURA` smallint(5) unsigned DEFAULT NULL,
  `ALTURA` smallint(5) unsigned DEFAULT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_HORA` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_ANEXO_REGISTRO` (`REGISTRO_ID`),
  KEY `IDX_PROJETO_ANEXO_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PROJETO_ANEXO_REGISTRO` FOREIGN KEY (`REGISTRO_ID`) REFERENCES `projeto_registro` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: imagens e arquivos dos comentários das tarefas (arquivo em disco)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_apontamento`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_apontamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'projeto.ID_PROJETO',
  `ATIVIDADE_ID` int(10) DEFAULT NULL COMMENT 'projeto_atividades.ID_ATIVIDADE (a da tarefa, ou a escolhida sem tarefa)',
  `TAREFA_ID` int(10) DEFAULT NULL COMMENT 'projeto_tarefa.ID (vazio = direto na atividade ou no projeto)',
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO (quem trabalhou)',
  `DATA` date NOT NULL,
  `INICIO` time DEFAULT NULL COMMENT 'Opcional: com início e fim, a API não deixa a mesma pessoa ter horários sobrepostos',
  `FIM` time DEFAULT NULL,
  `MINUTOS` int(10) NOT NULL COMMENT 'Duração (com início e fim, é a diferença)',
  `DESCRICAO` varchar(1000) NOT NULL DEFAULT '' COMMENT 'O que foi feito',
  `FATURAVEL` char(1) NOT NULL DEFAULT 'S' COMMENT 'S/N: horas cobradas do cliente',
  `CUSTO_HORA` decimal(12,2) DEFAULT NULL COMMENT 'Custo/hora vigente na data, copiado no lançamento',
  `ORIGEM` char(1) NOT NULL DEFAULT 'M' COMMENT 'M manual, C cronômetro, S semana (timesheet), A aplicativo',
  `SITUACAO` char(1) NOT NULL DEFAULT 'L' COMMENT 'L lançado, A aprovado, R rejeitado',
  `MOTIVO_REJEICAO` varchar(500) DEFAULT NULL,
  `APROVADOR_ID` int(10) DEFAULT NULL,
  `DATA_APROVACAO` datetime DEFAULT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem lançou',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_APONTAMENTO_COLABORADOR` (`COLABORADOR_ID`,`DATA`),
  KEY `IDX_PROJETO_APONTAMENTO_PROJETO` (`PROJETO_ID`,`DATA`),
  KEY `IDX_PROJETO_APONTAMENTO_TAREFA` (`TAREFA_ID`),
  KEY `IDX_PROJETO_APONTAMENTO_ATIVIDADE` (`ATIVIDADE_ID`),
  KEY `IDX_PROJETO_APONTAMENTO_SITUACAO` (`SITUACAO`,`DATA`),
  CONSTRAINT `FK_PROJETO_APONTAMENTO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: horas apontadas nos projetos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_atividades`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_atividades` (
  `ID_ATIVIDADE` int(10) NOT NULL AUTO_INCREMENT COMMENT 'ID da atividade',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Descrição da atividade',
  `LIG_ID_PROJETO` int(10) NOT NULL DEFAULT '0' COMMENT 'ID do projeto relacionado a essa atividade',
  `DATA_INICIO_ESTIMADO` date DEFAULT NULL COMMENT 'Data estimada do início da atividade',
  `DATA_FIM_ESTIMADO` date DEFAULT NULL COMMENT 'Data estimada do fim da atividade',
  `DATA_INICIO_REAL` date DEFAULT NULL COMMENT 'Data real do início da atividade',
  `DATA_FIM_REAL` date DEFAULT NULL COMMENT 'Data real do fim da atividade',
  `ESFORCO_ESTIMADO` time DEFAULT NULL COMMENT 'Tempo estimado para execução da atividade',
  `ESFORCO_REAL` time DEFAULT NULL COMMENT 'Tempo real da execução da atividade',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data de cadastro da atividade',
  `OBS_GERAL` text,
  `CUSTO_ESTIMADO` float DEFAULT NULL,
  `CUSTO_REAL` float DEFAULT NULL,
  `RECEBIMENTO_ESTIMADO` float DEFAULT NULL,
  `RECEBIMENTO_REAL` float DEFAULT NULL,
  `LIG_ID_CADATIVIDADE` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do cadastro de atividades (projeto_cadatividade)',
  `QUANTIDADE` int(11) NOT NULL DEFAULT '0',
  `DEB_CRE` enum('D','C') NOT NULL DEFAULT 'C',
  `PERCENTUAL_HONORARIO_DEVEDOR` decimal(5,2) DEFAULT NULL,
  `PROJURIS_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID_ATIVIDADE`),
  KEY `IDX_PROJETO_ATIVIDADES_PROJURIS` (`PROJURIS_ID`),
  KEY `IDX_PROJETO_ATIVIDADES_PROJETO` (`LIG_ID_PROJETO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cadastro de atividades do projeto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_cadatividade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_cadatividade` (
  `ID_CADATIVIDADE` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(200) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`ID_CADATIVIDADE`),
  UNIQUE KEY `idx_descricao` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 ROW_FORMAT=COMPACT COMMENT='Cadastro de atividades no projeto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_cidades`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_cidades` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ID_PROJETO` int(10) NOT NULL DEFAULT '0',
  `CODIGO_IBGE` int(10) NOT NULL DEFAULT '0' COMMENT 'codigo IBGE da cidade',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `IDX_PROJETO_CIDADES_PROJETO` (`ID_PROJETO`,`CODIGO_IBGE`),
  KEY `IDX_PROJETO_CIDADES_IBGE` (`CODIGO_IBGE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cidades vinculadas ao projeto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_cliente`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_cliente` (
  `ID_PROJETO_CLIENTE` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_PROJETO` int(11) NOT NULL,
  `LIG_ID_CLIENTE` int(11) NOT NULL,
  PRIMARY KEY (`ID_PROJETO_CLIENTE`),
  KEY `IDX_PROJETO_CLIENTE_PROJETO` (`LIG_ID_PROJETO`,`LIG_ID_CLIENTE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_cronometro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_cronometro` (
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'Um cronômetro por colaborador',
  `PROJETO_ID` int(10) NOT NULL,
  `ATIVIDADE_ID` int(10) DEFAULT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `DESCRICAO` varchar(1000) NOT NULL DEFAULT '',
  `INICIADO_EM` datetime NOT NULL COMMENT 'Primeiro início (vira o início do apontamento quando não houve pausa)',
  `RETOMADO_EM` datetime DEFAULT NULL COMMENT 'Início do trecho em andamento; vazio = pausado',
  `SEGUNDOS_ACUMULADOS` int(10) NOT NULL DEFAULT '0' COMMENT 'Segundos dos trechos anteriores às pausas',
  `PAUSAS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`COLABORADOR_ID`),
  KEY `IDX_PROJETO_CRONOMETRO_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PROJETO_CRONOMETRO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: cronômetro de horas em andamento (projetos)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_interessado`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_interessado` (
  `ID_PROJETO_INTERESSADO` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_PROJETO` int(11) NOT NULL,
  `LIG_ID_COLABORADOR` int(11) NOT NULL,
  PRIMARY KEY (`ID_PROJETO_INTERESSADO`),
  KEY `IDX_PROJETO_INTERESSADO_PROJETO` (`LIG_ID_PROJETO`,`LIG_ID_COLABORADOR`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_linha_base`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_linha_base` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'projeto.ID_PROJETO',
  `NUMERO` int(10) NOT NULL COMMENT 'Sequência por projeto (1, 2, 3...)',
  `DESCRICAO` varchar(200) NOT NULL DEFAULT '' COMMENT 'Ex.: plano aprovado pelo cliente',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem gravou',
  `DATA_CADASTRO` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_LINHA_BASE` (`PROJETO_ID`,`NUMERO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: linhas de base (fotos do cronograma) dos projetos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_linha_base_tarefa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_linha_base_tarefa` (
  `LINHA_BASE_ID` int(10) NOT NULL,
  `TAREFA_ID` int(10) NOT NULL,
  `TIPO` char(1) NOT NULL DEFAULT 'T' COMMENT 'T tarefa, M marco (na data da foto)',
  `INICIO_PREVISTO` date DEFAULT NULL,
  `FIM_PREVISTO` date DEFAULT NULL,
  `HORAS_PREVISTAS` decimal(9,2) DEFAULT NULL,
  PRIMARY KEY (`LINHA_BASE_ID`,`TAREFA_ID`),
  KEY `IDX_PROJETO_LINHA_BASE_TAREFA_TAREFA` (`TAREFA_ID`),
  CONSTRAINT `FK_PROJETO_LINHA_BASE_TAREFA_LB` FOREIGN KEY (`LINHA_BASE_ID`) REFERENCES `projeto_linha_base` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_PROJETO_LINHA_BASE_TAREFA_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: prazos de cada tarefa na linha de base';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_periodo_fechado`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_periodo_fechado` (
  `MES` char(7) NOT NULL COMMENT 'AAAA-MM',
  `FECHADO_POR` int(10) NOT NULL DEFAULT '0',
  `DATA_FECHAMENTO` datetime NOT NULL,
  PRIMARY KEY (`MES`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: meses fechados para o apontamento de horas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_portal_acesso`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_portal_acesso` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(10) NOT NULL,
  `DATA_HORA` datetime NOT NULL,
  `IP` varchar(45) NOT NULL DEFAULT '',
  `NAVEGADOR` varchar(255) NOT NULL DEFAULT '',
  `ACAO` char(1) NOT NULL DEFAULT 'V' COMMENT 'V abriu, C comentou, A aprovou, J pediu ajuste, D baixou arquivo',
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_PORTAL_ACESSO_LINK` (`LINK_ID`,`DATA_HORA`),
  CONSTRAINT `FK_PROJETO_PORTAL_ACESSO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `projeto_portal_link` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: acessos ao portal do cliente dos projetos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_portal_link`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_portal_link` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'publico.projeto.ID_PROJETO',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'principal.empresas.FILIAL: logo e dados da página, SMTP e XKEYchat do envio',
  `NOME` varchar(120) NOT NULL COMMENT 'Pessoa do cliente que recebe o link',
  `EMAIL` varchar(120) DEFAULT NULL,
  `TELEFONE` varchar(20) DEFAULT NULL,
  `TOKEN_HASH` char(64) NOT NULL COMMENT 'SHA-256 do código do link (o código não é guardado)',
  `CRIADO_EM` datetime NOT NULL,
  `CRIADO_POR` int(10) NOT NULL DEFAULT '0' COMMENT 'publico.cad_vend.CODIGO',
  `CODIGO_GERADO_EM` datetime DEFAULT NULL COMMENT 'Último código gerado (um novo invalida o anterior)',
  `EXPIRA_EM` datetime NOT NULL,
  `REVOGADO_EM` datetime DEFAULT NULL,
  `REVOGADO_POR` int(10) DEFAULT NULL,
  `PROJETO_INATIVO_EM` datetime DEFAULT NULL COMMENT 'Quando a API viu o projeto inativo (o link vale mais 30 dias)',
  `ENVIADO_EM` datetime DEFAULT NULL,
  `ENVIADO_POR` int(10) DEFAULT NULL,
  `ENVIADO_CANAL` char(1) DEFAULT NULL COMMENT 'C copiado, W WhatsApp Web, X XKEYchat, E e-mail',
  `ENVIADO_PARA` varchar(255) DEFAULT NULL,
  `PRIMEIRO_ACESSO` datetime DEFAULT NULL,
  `ULTIMO_ACESSO` datetime DEFAULT NULL,
  `ACESSOS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_PORTAL_TOKEN` (`TOKEN_HASH`),
  KEY `IDX_PROJETO_PORTAL_PROJETO` (`PROJETO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: links do portal do cliente dos projetos (um por pessoa)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_registro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_registro` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL,
  `TAREFA_ID` int(10) DEFAULT NULL,
  `ATIVIDADE_ID` int(10) DEFAULT NULL,
  `TIPO` char(1) NOT NULL DEFAULT 'E' COMMENT 'E = evento automático, C = comentário',
  `EVENTO` varchar(30) NOT NULL DEFAULT '' COMMENT 'criada, situacao, responsavel, prazo, pessoas, dependencia, liberada...',
  `TEXTO` text,
  `DADOS` text COMMENT 'JSON do evento (antes/depois)',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_HORA` datetime NOT NULL,
  `EDITADO_EM` datetime DEFAULT NULL,
  `APAGADO` char(1) NOT NULL DEFAULT 'N',
  `VISIVEL_CLIENTE` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = aparece no portal do cliente',
  `PORTAL_LINK_ID` int(10) DEFAULT NULL COMMENT 'projeto_portal_link.ID de quem escreveu (cliente)',
  `AUTOR_EXTERNO` varchar(120) DEFAULT NULL COMMENT 'Nome da pessoa do cliente (portal)',
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_REGISTRO_TAREFA` (`TAREFA_ID`,`DATA_HORA`),
  KEY `IDX_PROJETO_REGISTRO_PROJETO` (`PROJETO_ID`,`DATA_HORA`),
  KEY `IDX_PROJETO_REGISTRO_PORTAL` (`PROJETO_ID`,`VISIVEL_CLIENTE`,`DATA_HORA`),
  CONSTRAINT `FK_PROJETO_REGISTRO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: linha do tempo das tarefas e dos projetos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_registro_mencao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_registro_mencao` (
  `REGISTRO_ID` int(10) NOT NULL COMMENT 'projeto_registro.ID (comentário)',
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'principal.cad_vend.CODIGO',
  PRIMARY KEY (`REGISTRO_ID`,`COLABORADOR_ID`),
  KEY `IDX_PROJETO_MENCAO_COLABORADOR` (`COLABORADOR_ID`),
  CONSTRAINT `FK_PROJETO_MENCAO_REGISTRO` FOREIGN KEY (`REGISTRO_ID`) REFERENCES `projeto_registro` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: menções (@) nos comentários das tarefas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_resumo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_resumo` (
  `ID_RESUMO` int(11) NOT NULL AUTO_INCREMENT,
  `DATA_INICIAL` date NOT NULL DEFAULT '0000-00-00',
  `DATA_FINAL` date NOT NULL DEFAULT '0000-00-00',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`ID_RESUMO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_resumo_itens`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_resumo_itens` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_RESUMO` int(11) NOT NULL DEFAULT '0',
  `LIG_ID_PROJETO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do projeto',
  `QTDE_PEDIDOS_FATURADOS` int(11) NOT NULL DEFAULT '0',
  `QTDE_PEDIDOS_NAO_FATURADOS` int(11) NOT NULL DEFAULT '0',
  `QTDE_PEDIDOS_TOTAL` int(11) NOT NULL DEFAULT '0',
  `QTDE_PRODUTOS_FATURADOS` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `QTDE_PRODUTOS_NAO_FATURADOS` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `QTDE_PRODUTOS_TOTAL` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `TOTAL_VENDAS_FATURADAS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_VENDAS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_A_PAGAR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_PAGO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_A_RECEBER` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_RECEBIDO` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  KEY `FK_RESUMO` (`LIG_ID_RESUMO`),
  CONSTRAINT `FK_RESUMO` FOREIGN KEY (`LIG_ID_RESUMO`) REFERENCES `projeto_resumo` (`ID_RESUMO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_simulador`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_simulador` (
  `ID_SIMULADOR` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `LIG_ID_VENDEDOR` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do vendedor (cad_vend.CODIGO)',
  `LIG_ID_CLIENTE` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do cliente (instituicao)',
  `DATA_EVENTO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data do evento',
  `DATA_ASSINATURA` date NOT NULL DEFAULT '0000-00-00',
  `QTDE_PESSOAS` int(11) NOT NULL DEFAULT '0' COMMENT 'Quantidade de pessoas envolvidas',
  `QTDE_PRODUTO` int(11) NOT NULL DEFAULT '0',
  `VALOR_COMISSAO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PERCENTUAL_VENDA` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Percentual de venda',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `NOME_REPRESENTANTE` varchar(100) NOT NULL DEFAULT '' COMMENT 'Nome do representante',
  `SITUACAO` enum('A','E','C') NOT NULL DEFAULT 'A' COMMENT 'A=em Aberto, E=Efetivado, C=Cancelado',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S=Sim, N=Nao',
  `DATA_CANCELAMENTO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_EFETIVACAO` date NOT NULL DEFAULT '0000-00-00',
  `TOTAL_ESTIMADO` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Soma do valor dos itens',
  `FATURAMENTO_ESTIMADO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ALTERACAO` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`ID_SIMULADOR`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Simulador de contrato para novo projeto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_simulador_itens`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_simulador_itens` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `LIG_ID_SIMULADOR` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do simulador',
  `LIG_ID_CADATIVIDADE` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da atividade (projeto_cadatividade)',
  `QUANTIDADE` int(11) NOT NULL DEFAULT '0',
  `CUSTO_UNITARIO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DEB_CRE` enum('D','C') NOT NULL DEFAULT 'C' COMMENT 'D=debito, C=credito',
  `DATA_PAGTO` date NOT NULL DEFAULT '0000-00-00',
  `GERAR` enum('S','N') NOT NULL DEFAULT 'S' COMMENT 'S=Sim, N=Nao, gerar em projeto_atividade',
  `DATA_INICIO_ESTIMADO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data estimada do início da atividade',
  `DATA_FIM_ESTIMADO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data estimada do fim da atividade',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Itens do simulador';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_tarefa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_tarefa` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'publico.projeto.ID_PROJETO',
  `ATIVIDADE_ID` int(10) DEFAULT NULL COMMENT 'publico.projeto_atividades.ID_ATIVIDADE (fase), opcional',
  `PAI_ID` int(10) DEFAULT NULL COMMENT 'Tarefa-mãe (subtarefa), até 3 níveis',
  `TIPO` char(1) NOT NULL DEFAULT 'T' COMMENT 'T = tarefa, M = marco',
  `TITULO` varchar(200) NOT NULL,
  `DESCRICAO` text,
  `RESPONSAVEL_ID` int(10) DEFAULT NULL COMMENT 'publico.cad_vend.CODIGO',
  `PRIORIDADE` tinyint(1) NOT NULL DEFAULT '2' COMMENT '1 baixa, 2 normal, 3 alta, 4 urgente',
  `SITUACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A a fazer, E em andamento, I impedida, R em revisão, C concluída, X cancelada',
  `ORDEM` int(10) NOT NULL DEFAULT '0' COMMENT 'Posição entre as irmãs',
  `INICIO_PREVISTO` date DEFAULT NULL,
  `FIM_PREVISTO` date DEFAULT NULL,
  `INICIO_REAL` date DEFAULT NULL,
  `FIM_REAL` date DEFAULT NULL,
  `HORAS_PREVISTAS` decimal(9,2) DEFAULT NULL,
  `PERCENTUAL` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Concluído (%): informado na tarefa sem subtarefas, calculado nas demais',
  `VISIVEL_CLIENTE` char(1) NOT NULL DEFAULT 'N' COMMENT 'Aparece no portal do cliente (etapa 7)',
  `PEDE_APROVACAO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = pede a aprovação do cliente em revisão (portal)',
  `APROVACAO_SITUACAO` char(1) DEFAULT NULL COMMENT 'A aprovada, J ajuste pedido; vazio = sem resposta nesta revisão',
  `APROVACAO_EM` datetime DEFAULT NULL,
  `APROVACAO_LINK_ID` int(10) DEFAULT NULL COMMENT 'projeto_portal_link.ID de quem respondeu',
  `APROVACAO_PESSOA` varchar(120) DEFAULT NULL COMMENT 'Nome de quem respondeu no portal',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem criou',
  `DATA_CADASTRO` datetime NOT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL,
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  `VERSAO` int(10) NOT NULL DEFAULT '1' COMMENT 'Conferida na alteração (gravação simultânea)',
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_TAREFA_PROJETO` (`PROJETO_ID`,`PAI_ID`,`ORDEM`),
  KEY `IDX_PROJETO_TAREFA_RESPONSAVEL` (`RESPONSAVEL_ID`,`SITUACAO`),
  KEY `IDX_PROJETO_TAREFA_ATIVIDADE` (`ATIVIDADE_ID`),
  KEY `IDX_PROJETO_TAREFA_PAI` (`PAI_ID`),
  KEY `IDX_PROJETO_TAREFA_FIM` (`FIM_PREVISTO`),
  CONSTRAINT `FK_PROJETO_TAREFA_PAI` FOREIGN KEY (`PAI_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: tarefas, subtarefas e marcos dos projetos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_tarefa_aviso`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_tarefa_aviso` (
  `TAREFA_ID` int(10) NOT NULL,
  `EVENTO` char(1) NOT NULL COMMENT 'V = vence amanhã, A = venceu (atrasada)',
  `REFERENCIA` date NOT NULL COMMENT 'Fim previsto da tarefa quando o aviso foi enviado',
  `DATA_HORA` datetime NOT NULL,
  PRIMARY KEY (`TAREFA_ID`,`EVENTO`,`REFERENCIA`),
  CONSTRAINT `FK_PROJETO_TAREFA_AVISO_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: avisos de prazo das tarefas já enviados';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_tarefa_dependencia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_tarefa_dependencia` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TAREFA_ID` int(10) NOT NULL COMMENT 'Sucessora',
  `PREDECESSORA_ID` int(10) NOT NULL,
  `TIPO` char(2) NOT NULL DEFAULT 'TI' COMMENT 'TI término→início, II início→início, TT término→término, IT início→término',
  `DEFASAGEM_DIAS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_TAREFA_DEPENDENCIA` (`TAREFA_ID`,`PREDECESSORA_ID`),
  KEY `IDX_PROJETO_TAREFA_DEPENDENCIA_PRED` (`PREDECESSORA_ID`),
  CONSTRAINT `FK_PROJETO_TAREFA_DEP_PRED` FOREIGN KEY (`PREDECESSORA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_PROJETO_TAREFA_DEP_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: dependências entre tarefas dos projetos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projeto_tarefa_pessoa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projeto_tarefa_pessoa` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TAREFA_ID` int(10) NOT NULL,
  `COLABORADOR_ID` int(10) NOT NULL COMMENT 'publico.cad_vend.CODIGO',
  `PAPEL` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = auxiliar, I = interessado',
  `HORAS_ALOCADAS` decimal(9,2) DEFAULT NULL COMMENT 'Só auxiliar',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_TAREFA_PESSOA` (`TAREFA_ID`,`COLABORADOR_ID`),
  KEY `IDX_PROJETO_TAREFA_PESSOA_COLABORADOR` (`COLABORADOR_ID`,`PAPEL`),
  CONSTRAINT `FK_PROJETO_TAREFA_PESSOA_TAREFA` FOREIGN KEY (`TAREFA_ID`) REFERENCES `projeto_tarefa` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: auxiliares e interessados das tarefas dos projetos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `promocao_produto_mercos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `promocao_produto_mercos` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROMOCAO_MERCOS_ID` int(10) NOT NULL DEFAULT '0',
  `REGRA_PROMOCAO_MERCOS_ID` int(10) DEFAULT NULL,
  `PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  `TABELA_PRECO_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_PROMOCAO_MERCOS_PRODUTO` (`PRODUTO_ID`),
  KEY `FK_PROMOCAO_MERCOS_TABELA` (`TABELA_PRECO_ID`),
  CONSTRAINT `FK_PROMOCAO_MERCOS_PRODUTO` FOREIGN KEY (`PRODUTO_ID`) REFERENCES `cad_prod` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_PROMOCAO_MERCOS_TABELA` FOREIGN KEY (`TABELA_PRECO_ID`) REFERENCES `tab_precos` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `redes_grupos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `redes_grupos` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(100) NOT NULL DEFAULT '',
  `EMAIL` varchar(100) DEFAULT '' COMMENT 'Endereco eletronico',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `CENTRO_CUSTO_ID` int(10) DEFAULT NULL,
  `COR_FUNDO` varchar(7) DEFAULT NULL COMMENT 'Cor de fundo da marca (#RRGGBB) na planilha de carregamento, vazio = #BFBFBF',
  `COR_TEXTO` varchar(7) DEFAULT NULL COMMENT 'Cor da letra da marca (#RRGGBB) na planilha de carregamento, vazio = #000000',
  `LOGO` mediumblob COMMENT 'Logo / imagem da rede (JPG, PNG, WebP ou GIF, ate 1 MB), gravada pelo SAX Web',
  `LOGO_TIPO` varchar(20) DEFAULT NULL COMMENT 'Tipo da imagem da logo (mime)',
  `LOGO_ALTERADA_EM` datetime DEFAULT NULL COMMENT 'Data e hora da ultima alteracao da logo (versao para o cache)',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_REDE_GRUPO_CENTRO_CUSTO` (`CENTRO_CUSTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Redes & Grupos de Pessoas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `referencia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `referencia` (
  `COD_REFERENCIA` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` date DEFAULT NULL,
  `DATA_ULTIMA_ALTERACAO` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`COD_REFERENCIA`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=DYNAMIC;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regioes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regioes` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(100) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Regiões';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_ativ`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_ativ` (
  `REGRA` int(10) DEFAULT NULL,
  `CNAE` int(10) DEFAULT NULL COMMENT 'Codigo do CNAE no cad_ativ',
  `CTM` double DEFAULT NULL COMMENT 'Aliquota',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_REGRAS_ATIV_CNAE` (`CNAE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_cfop`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_cfop` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CFOP` char(3) NOT NULL DEFAULT '000' COMMENT 'Apenas o sufixo',
  `DESCRICAO` varchar(350) NOT NULL DEFAULT '',
  `APLICACAO` text,
  `SUBST_TRIBUT` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `DOMINIO` enum('*','E','I','N') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); E = Estadual; I = Interestadual; N = Internacional',
  `CONTRIB` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `APLIC_PROD` enum('N','G','C','E') NOT NULL DEFAULT 'N' COMMENT 'N = (Não aplicável); G = Geral; C = Condicional; E = Específica',
  `SUBAPLIC_PROD` enum('C','G','P') NOT NULL DEFAULT 'C' COMMENT 'C = Classificações Fiscais; G = Grupos de produtos; P = Produtos',
  `GRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Grupo do Produto',
  `SUBGRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Subgrupo do Produto',
  `MARCA` int(10) NOT NULL DEFAULT '0' COMMENT 'Marca do Produto',
  `CLASS_FISCAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Classificação Fiscal do Produto',
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Fornecedor do Produto',
  `TIPO_PROD` char(10) NOT NULL DEFAULT 'SSSSSSSSSS' COMMENT 'Tipo do Produto',
  `APLIC_SERV` enum('N','G','E') NOT NULL DEFAULT 'N' COMMENT 'N = (Não aplicável); G = Geral; E = Específica',
  `SUBAPLIC_SERV` enum('G','S') NOT NULL DEFAULT 'S' COMMENT 'G = Grupos de serviços; S = Serviços',
  `ATIV_DEST` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `ATIV_EMIT` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `ENT_SAI` enum('E','S') NOT NULL DEFAULT 'E' COMMENT 'E = Entrada; S = Saída',
  `CONSID_INVENT` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `ATIVO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `SUFR_DEST` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  PRIMARY KEY (`CODIGO`),
  KEY `CFOP` (`CFOP`),
  KEY `REGRA` (`ENT_SAI`,`SUBST_TRIBUT`,`ATIV_EMIT`,`CONTRIB`,`ATIV_DEST`),
  KEY `APLIC_RESTRIT_PROD` (`APLIC_PROD`,`SUBAPLIC_PROD`,`GRUPO`,`SUBGRUPO`,`MARCA`,`CLASS_FISCAL`,`FORNECEDOR`,`TIPO_PROD`),
  KEY `APLIC_RESTRIT_SERV` (`APLIC_SERV`,`SUBAPLIC_SERV`),
  KEY `IDX_REGRA_CFOP_ENT_SAI` (`ENT_SAI`),
  KEY `IDX_REGRA_CFOP_CONSID_INVENT` (`CONSID_INVENT`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Regras de Aplicação do C.F.O.P.';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_cofins`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_cofins` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `TIPO_TRANS` enum('*','C','O','P','T','V','D','H') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); C = Compra; O = Outra; P = Permuta; T = Transferência; V = Venda; D=Devolução; H=Conhec.Transp',
  `ORIGEM` enum('*','BR','EX') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); BR = Brasil; EX = Exterior',
  `REGIME_EMIT` enum('*','S','SE','N') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `ATIV_EMIT` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `DESTINO` enum('*','BR','EX') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); BR = Brasil; EX = Exterior',
  `PESSOA_DEST` enum('*','F','J') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); F = Física; J = Jurídica',
  `CONSUM_FINAL` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `ATIV_DEST` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `APLIC_PROD` enum('N','G','C','E') NOT NULL DEFAULT 'G' COMMENT 'N = (Não aplicável); G = Geral; C = Condicional; E = Específica',
  `SUBAPLIC_PROD` enum('C','G','Z','P') NOT NULL DEFAULT 'C' COMMENT 'C = Classificações Fiscais; G = Grupos de produtos; Z = Padronizados (Produtos); P = Produtos',
  `GRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Grupo do Produto',
  `SUBGRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Subgrupo do Produto',
  `MARCA` int(10) NOT NULL DEFAULT '0' COMMENT 'Marca do Produto',
  `CLASS_FISCAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Classificação Fiscal do Produto',
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Fornecedor do Produto',
  `TIPO_PROD` char(10) NOT NULL DEFAULT 'SSSSSSSSSS' COMMENT 'Tipo do Produto',
  `APLIC_SERV` enum('N','G','E') NOT NULL DEFAULT 'G' COMMENT 'N = (Não aplicável); G = Geral; E = Específica',
  `SUBAPLIC_SERV` enum('G','S') NOT NULL DEFAULT 'S' COMMENT 'G = Grupos de serviços; S = Serviços',
  `ALIQ_COFINS` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota do Cofins',
  `ALIQ_PIS` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota do PIS/Pasep',
  `ALIQ_CSLL` decimal(5,2) NOT NULL DEFAULT '0.00',
  `APLIC_CFOP` enum('N','G','E') NOT NULL DEFAULT 'N' COMMENT 'N = (Não aplicável); G = Geral; E = Específica',
  `CST_COFINS` char(2) NOT NULL DEFAULT '99',
  `CST_PIS` char(2) NOT NULL DEFAULT '99',
  `FRETE_BASE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Somar na Base de Calculo: Frete, Seguro e Outras despesas',
  `RETER_VALOR` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Deduzir total de Cofins, total Pis/Pasep, total Csll do total do faturamento',
  `APLIC_TRANS` enum('N','G','E') NOT NULL DEFAULT 'N' COMMENT 'N = (Nao aplicavel), G=Geral, E=Especifica para Transacoes',
  `VALOR_MINIMO_RETENCAO` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor mínimo dos serviços do faturamento para fazer a retenção',
  `JUST_COFINS` text,
  `JUST_PISPASEP` text,
  `JUST_CSLL` text,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `SUFR_DEST` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `INCIDENCIA_PIS` int(1) DEFAULT '0',
  `INCIDENCIA_COFINS` int(1) DEFAULT '0',
  `REGIME_TRIBUT` enum('*','S','SE','N') NOT NULL DEFAULT 'N' COMMENT 'I = Indiferente; S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `INCIDENCIA_IPI_COFINS` enum('S','N') DEFAULT 'S',
  `INCIDENCIA_IPI_PIS` enum('S','N') DEFAULT 'S',
  `INCIDENCIA_II_COFINS` enum('S','N') DEFAULT 'S',
  `INCIDENCIA_II_PIS` enum('S','N') DEFAULT 'S',
  `INCIDENCIA_OUTRAS_COFINS` enum('S','N') DEFAULT 'S',
  `INCIDENCIA_OUTRAS_PIS` enum('S','N') DEFAULT 'S',
  `SOMAR_PIS_TOTAL_NOTA_FISCAL` enum('S','N') DEFAULT 'N',
  `SOMAR_COFINS_TOTAL_NOTA_FISCAL` enum('S','N') DEFAULT 'N',
  `SUBTRAIR_ICMSST_BASE_COFINS` enum('S','N') DEFAULT 'N',
  `SUBTRAIR_ICMSST_BASE_PIS` enum('S','N') DEFAULT 'N',
  `TOTALIZA_EM_CSLL` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`CODIGO`),
  KEY `APLIC_RESTRIT_PROD` (`APLIC_PROD`,`SUBAPLIC_PROD`,`GRUPO`,`SUBGRUPO`,`MARCA`,`CLASS_FISCAL`,`FORNECEDOR`,`TIPO_PROD`),
  KEY `REGRA` (`SUBAPLIC_SERV`),
  KEY `APLIC_RESTRIT_SERV` (`SUBAPLIC_SERV`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='incidência da COFINS';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_contribprev`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_contribprev` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `TIPO_TRANS` enum('*','C','O','P','T','V','D','H') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); C=Compra; O=Outra; P=Permuta; T=Transferência; V=Venda; D=Devolução; H=Conhec.Transp',
  `ORIGEM` enum('*','BR','EX') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); BR = Brasil; EX = Exterior',
  `REGIME_EMIT` enum('*','S','SE','N') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `ATIV_EMIT` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `DESTINO` enum('*','BR','EX') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); BR = Brasil; EX = Exterior',
  `PESSOA_DEST` enum('*','F','J') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); F = Física; J = Jurídica',
  `CONSUM_FINAL` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `ATIV_DEST` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `APLIC_PROD` enum('N','G','C','E') NOT NULL DEFAULT 'G' COMMENT 'N = (Não aplicável); G = Geral; C = Condicional; E = Específica',
  `SUBAPLIC_PROD` enum('C','G','Z','P') NOT NULL DEFAULT 'C' COMMENT 'C = Classificações Fiscais; G = Grupos de produtos; Z = Padronizados (Produtos); P = Produtos',
  `GRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Grupo do Produto',
  `SUBGRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Subgrupo do Produto',
  `MARCA` int(10) NOT NULL DEFAULT '0' COMMENT 'Marca do Produto',
  `CLASS_FISCAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Classificação Fiscal do Produto',
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Fornecedor do Produto',
  `TIPO_PROD` char(10) NOT NULL DEFAULT 'SSSSSSSSSS' COMMENT 'Tipo do Produto',
  `APLIC_SERV` enum('N','G','E') NOT NULL DEFAULT 'G' COMMENT 'N = (Não aplicável); G = Geral; E = Específica',
  `SUBAPLIC_SERV` enum('G','S') NOT NULL DEFAULT 'S' COMMENT 'G = Grupos de serviços; S = Serviços',
  `APLIC_CNAE` enum('N','G','E') NOT NULL DEFAULT 'N' COMMENT 'N = (Não aplicável); G = Geral; E = Específica',
  `ALIQ_CONT` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota da Contribuição',
  `DATA_INICIO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data de Inicio de Escrituração',
  `DATA_TERMINO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data de Término de Escrituração',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `APLIC_RESTRIT_PROD` (`APLIC_PROD`,`SUBAPLIC_PROD`,`GRUPO`,`SUBGRUPO`,`MARCA`,`CLASS_FISCAL`,`FORNECEDOR`,`TIPO_PROD`),
  KEY `REGRA` (`SUBAPLIC_SERV`),
  KEY `APLIC_RESTRIT_SERV` (`APLIC_SERV`,`SUBAPLIC_SERV`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Regras de Contribuição Previdenciaria s/Receita Bruta';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_desconto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_desconto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `APLICACAO_PRODUTO` enum('N','G','C','E') NOT NULL DEFAULT 'G' COMMENT 'N = (Não aplicável); G = Geral; C = Condicional; E = Específica',
  `SUBAPLICACAO_PRODUTO` enum('C','G','M','P','S') NOT NULL DEFAULT 'P' COMMENT 'C = Classificações Fiscais; G = Grupos de produtos; M = Marcas de produtos; P = Produtos; S = Subgrupos de produtos',
  `GRUPO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Grupo do Produto',
  `SUBGRUPO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Subgrupo do Produto',
  `MARCA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Marca do Produto',
  `CLASSIFICACAO_FISCAL_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Classificação Fiscal do Produto',
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Fornecedor do Produto',
  `TIPO_PRODUTO` char(10) NOT NULL DEFAULT 'SSSSSSSSSS' COMMENT 'Tipo do Produto',
  `TIPO_DESCONTO` enum('VALOR','PERCENTUAL') NOT NULL DEFAULT 'PERCENTUAL',
  `TIPO_QUANTIDADE_PRODUTOS` enum('ACIMA','CADA') NOT NULL DEFAULT 'ACIMA',
  `QUANTIDADE_PRODUTOS` int(3) NOT NULL DEFAULT '0',
  `VALOR_DESCONTO` decimal(8,2) DEFAULT '0.00',
  `APLICAR_PRODUTOS` enum('TODOS','ULTIMO') NOT NULL DEFAULT 'TODOS',
  `VALIDADE_DESCONTO` enum('DEFINIDA','INDEFINIDA') DEFAULT 'INDEFINIDA',
  `DATA_VALIDADE_DESCONTO` date DEFAULT NULL,
  `APLICACAO_EMPRESA` enum('GERAL','ESPECIFICO') DEFAULT 'GERAL',
  PRIMARY KEY (`ID`),
  KEY `APLIC_RESTRIT_PRODUTO` (`APLICACAO_PRODUTO`,`SUBAPLICACAO_PRODUTO`,`GRUPO_ID`,`SUBGRUPO_ID`,`MARCA_ID`,`CLASSIFICACAO_FISCAL_ID`,`FORNECEDOR_ID`,`TIPO_PRODUTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=COMPACT COMMENT='Regras de Aplicação de Descontos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_fcp`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_fcp` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `TIPO_TRANS` enum('*','C','O','P','T','V','D') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); C = Compra; O = Outra; P = Permuta; T = Transferência; V = Venda; D=Devolução.',
  `UF_DEST` char(2) NOT NULL DEFAULT '*' COMMENT '* = (Indiferente)',
  `APLIC_PROD` enum('G','C','E') NOT NULL DEFAULT 'G' COMMENT 'G = Geral; C = Condicional; E = Específica',
  `SUBAPLIC_PROD` enum('C','G','P') NOT NULL DEFAULT 'C' COMMENT 'C = Classificações Fiscais; G = Grupos de produtos; P = Produtos',
  `GRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Grupo do Produto',
  `SUBGRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Subgrupo do Produto',
  `MARCA` int(10) NOT NULL DEFAULT '0' COMMENT 'Marca do Produto',
  `CLASS_FISCAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Classificação Fiscal do Produto',
  `TIPO_PROD` char(10) NOT NULL DEFAULT 'SSSSSSSSSS' COMMENT 'Tipo do Produto',
  `ALIQUOTA` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota do FCP',
  `DATA_REGRA` datetime NOT NULL DEFAULT '0000-00-00 00:00:00' COMMENT 'Data da última alteração na Regra',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `CONTRIBUINTE` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `CONSUMIDOR_FINAL` enum('T','*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `SOMAR_TOTAL_NOTA` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'Somar o valor do FCP no total da nota S/N',
  `BASE_ALIQUOTA` enum('BASE_ICMS','BASE_ICMSST_DIFAL') DEFAULT 'BASE_ICMS',
  `ATIVIDADE_EMPRESA` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = INDIFERENTE; D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Regras de Tributação do FCP';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_icms`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_icms` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `TIPO_TRANS` enum('*','C','O','P','T','V','D') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); C = Compra; O = Outra; P = Permuta; T = Transferência; V = Venda; D=Devolução.',
  `UF_EMIT` char(2) NOT NULL DEFAULT '*' COMMENT '* = (Indiferente)',
  `REGIME_EMIT` enum('S','SE','N') NOT NULL DEFAULT 'S' COMMENT 'S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `SUFR_EMIT` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `ATIV_EMIT` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `UF_DEST` char(2) NOT NULL DEFAULT '*' COMMENT '* = (Indiferente)',
  `CONSUM_FINAL` enum('T','*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `CONTRIB` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `SUFR_DEST` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `ATIV_DEST` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `APLIC_LOCAL` enum('G','E') NOT NULL DEFAULT 'G' COMMENT 'G = Geral; E = Específica',
  `APLIC_PROD` enum('G','C','E') NOT NULL DEFAULT 'G' COMMENT 'G = Geral; C = Condicional; E = Específica',
  `SUBAPLIC_PROD` enum('C','G','P','N') NOT NULL DEFAULT 'C' COMMENT 'C = Classificações Fiscais; G = Grupos de produtos; P = Produtos; N = Numero Cest',
  `GRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Grupo do Produto',
  `SUBGRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Subgrupo do Produto',
  `MARCA` int(10) NOT NULL DEFAULT '0' COMMENT 'Marca do Produto',
  `CLASS_FISCAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Classificação Fiscal do Produto',
  `TIPO_PROD` char(10) NOT NULL DEFAULT 'SSSSSSSSSS' COMMENT 'Tipo do Produto',
  `TRAT_TRIBUT` char(3) NOT NULL DEFAULT '00' COMMENT 'CSOSN/CST = Origem + Tratamento Tributário',
  `IND_ALIQ_ECF` char(2) NOT NULL DEFAULT '' COMMENT 'Exclusivo para E.C.F.',
  `ALIQ_ICMS` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota de ICMS',
  `REC_ICMS` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota do ICMS Recolhido',
  `INCID_ICMS` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Incidência de ICMS',
  `DIFER` decimal(5,2) NOT NULL DEFAULT '0.00',
  `JUST_ICMS` text,
  `ALIQ_SUBST` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota de ICMS/ST',
  `INCID_SUBST` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Incidência de ICMS/ST',
  `MARG_SUBST` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Margem de Valor Agregado (M.V.A. (%))',
  `ALIQ_SUBTR` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota de ICMS para o cálculo da Subtração efetuada sobre o Valor do ICMS/ST',
  `INCID_SUBTR` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Incidência de ICMS para o cálculo da Subtração efetuada sobre o Valor do ICMS/ST',
  `APLIC_MVA` enum('A','B') NOT NULL DEFAULT 'A' COMMENT 'A = Como Acréscimo à Base de Cálculo; B = Como a própria Base de Cálculo',
  `JUST_SUBST` text,
  `CTM` char(1) DEFAULT NULL,
  `APLIC_TRANS` enum('G','E') NOT NULL DEFAULT 'G' COMMENT 'G=Geral, E=Específica para Transacoes',
  `ORIGEM_CST` varchar(18) NOT NULL DEFAULT '*' COMMENT '*=(Indiferente), 0=Nacional, 1=Importação Direta, 2=Importação Indireta',
  `DATA_REGRA` datetime NOT NULL DEFAULT '0000-00-00 00:00:00' COMMENT 'Data da última alteração na Regra',
  `LIVRO_FISC_ICMS` enum('T','I','O','N') DEFAULT 'T',
  `CREDITAR_ICMS` enum('S','N') DEFAULT 'S',
  `LIVRO_FISC_ICMSST` enum('T','I','O','N') DEFAULT 'T',
  `CREDITAR_ICMSST` enum('S','N') DEFAULT 'S',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `REGIME_DEST` enum('*','S','SE','N') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `USAR_REGRA_MESAL` int(10) DEFAULT NULL,
  `APLIC_ATIVIDADE` enum('G','E') NOT NULL DEFAULT 'G' COMMENT 'G=Geral, E=Específica para Atividade',
  `SOMAR_TOTAL_IPI_BASE_ICMSST` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Somar o Total do IPI na Base de Subst_ICMS',
  `SITE` enum('S','N') DEFAULT 'N',
  `MERCOS_ID` int(10) DEFAULT NULL,
  `ALIQUOTA_DIFAL` decimal(5,2) DEFAULT '0.00',
  `CALCULAR_ALIQUOTA_DIFAL` enum('S','N') DEFAULT 'N',
  `SUBTRAI_DESCONTO_BASE_ICMS` enum('S','N') DEFAULT 'S' COMMENT 'Subtrair somente quando EXPLICITO',
  `BASE_CALCULO_ALIQUOTA_DIFAL` enum('UNICA','DUPLA') NOT NULL DEFAULT 'UNICA',
  `INVERTER_DESTINATARIO_EMITENTE` enum('S','N') DEFAULT 'N',
  `INCIDENCIA_DIFAL` decimal(5,2) DEFAULT '100.00',
  `SOMA_PIS_BASE_ICMS` enum('S','N') DEFAULT 'N',
  `SOMA_COFINS_BASE_ICMS` enum('S','N') DEFAULT 'N',
  `SOMA_II_BASE_ICMS` enum('S','N') DEFAULT 'N',
  `CALCULO_IMPORTACAO_BASE_ICMS` enum('S','N') DEFAULT 'N',
  `SOMA_FRETE_BASE_ICMS` enum('S','N') DEFAULT 'S',
  `DADOS_ADICIONAIS` text,
  `ALIQUOTA_ICMS_MONOFASICO` decimal(7,4) DEFAULT NULL,
  `USAR_DESONERACAO` enum('S','N') DEFAULT 'N',
  `SOMAR_IPI_BASE_ICMS_PRESUMIDO` enum('S','N') DEFAULT 'N',
  `BASE_CALCULO_ALIQUOTA_ICMSST` enum('UNICA','DUPLA_1','DUPLA_2','DUPLA_3','DUPLA_4') NOT NULL DEFAULT 'UNICA',
  `SOMAR_FCP_BASE_CALCULO_ICMSST` enum('S','N') NOT NULL DEFAULT 'N',
  `CALCULO_IMPORTACAO_TOTAL_NF` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`CODIGO`),
  KEY `REGRA` (`SUBAPLIC_PROD`),
  KEY `APLIC_RESTRIT` (`TIPO_PROD`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `TIPO_TRANS` (`TIPO_TRANS`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Regras de Tributação do ICMS';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_ipi_ii`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_ipi_ii` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `ENT_SAI` enum('E','S') NOT NULL DEFAULT 'E' COMMENT 'E = Entrada; S = Saída',
  `DOMINIO` enum('*','I','N') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); I = Internacional; N = Nacional',
  `TIPO_TRANS` enum('*','C','O','P','T','V','D') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); C = Compra; O = Outra; P = Permuta; T = Transferência; V = Venda; D=Devolução.',
  `REGIME_EMIT` enum('*','S','SE','N') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `SUFR_EMIT` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `ATIV_EMIT` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `REGIME_DEST` enum('*','S','SE','N') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `CONSUM_FINAL` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `SUFR_DEST` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `ATIV_DEST` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '* = (Indeferente); D = Distribuidora; I = Indústria; O = O.N.G.; M = Órgão Municipal; E = Órgão Estadual; F = Órgão Federal; P = Prestadora de Serviços; R = Revendedora; U = (Outro)',
  `APLIC_LOCAL` enum('G','E') NOT NULL DEFAULT 'G' COMMENT 'G = Geral; E = Específica',
  `APLIC_PROD` enum('G','C','E') NOT NULL DEFAULT 'G' COMMENT 'G = Geral; C = Condicional; E = Específica',
  `SUBAPLIC_PROD` enum('C','G','P','O') NOT NULL DEFAULT 'C' COMMENT 'C = Classificações Fiscais; G = Grupos de produtos; P = Produtos; O = Origem',
  `GRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Grupo do Produto',
  `SUBGRUPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Subgrupo do Produto',
  `MARCA` int(10) NOT NULL DEFAULT '0' COMMENT 'Marca do Produto',
  `CLASS_FISCAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Classificação Fiscal do Produto',
  `TIPO_PROD` char(10) NOT NULL DEFAULT 'SSSSSSSSSS' COMMENT 'Tipo do Produto',
  `CST_IPI` enum('00','01','02','03','04','05','49','50','51','52','53','54','55','99') NOT NULL DEFAULT '49',
  `TIPO_TRIBUT_IPI` enum('A','V') NOT NULL DEFAULT 'A' COMMENT 'A = Alíquota (%); V = Valor por Unidade (R$)',
  `ALIQ_VAL_IPI` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `FRETE_BASE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `TEC` decimal(5,2) DEFAULT NULL,
  `SELO` int(6) NOT NULL DEFAULT '0',
  `QTDE_SELOS` int(10) NOT NULL DEFAULT '0',
  `CLASSE_ENQ` varchar(5) NOT NULL DEFAULT '',
  `ENQ_LEGAL` char(3) NOT NULL DEFAULT '999',
  `JUST_IPI` text,
  `DATA_REGRA` datetime NOT NULL DEFAULT '0000-00-00 00:00:00' COMMENT 'Data da última alteração na Regra',
  `LIVRO_FISC_IPI` enum('T','I','O','N') DEFAULT 'T',
  `CREDITAR_IPI` enum('S','N') DEFAULT 'S',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT '0=Todas as empresas',
  `APLIC_TRANS` enum('N','G','E') NOT NULL DEFAULT 'G' COMMENT 'N=Nao Aplicavel; G=Geral; E=Especifica',
  `ORIGEM_CST` int(1) DEFAULT '-1',
  `SUBTRAI_DESCONTO_BASE_IPI` enum('S','N') DEFAULT 'N',
  `II_INCIDE_TOTAL_PRODUTOS` enum('S','N') DEFAULT 'S',
  PRIMARY KEY (`CODIGO`),
  KEY `REGRA` (`SUBAPLIC_PROD`),
  KEY `APLIC_RESTRIT` (`TIPO_PROD`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `ENT_SAI` (`ENT_SAI`),
  KEY `TIPO_TRANS` (`TIPO_TRANS`),
  KEY `GRUPO` (`GRUPO`),
  KEY `SUBGRUPO` (`SUBGRUPO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Regras de Tributação do IPI e II';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `regras_issqn`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `regras_issqn` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `TIPO_TRANS` enum('*','C','O','P','T','V','D') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); C = Compra; O = Outra; P = Permuta; T = Transferência; V = Venda; D=Devolução.',
  `UF_EMIT` char(2) NOT NULL DEFAULT '*' COMMENT '* = (Indiferente)',
  `REGIME_EMIT` enum('S','SE','N') NOT NULL DEFAULT 'S' COMMENT 'S = Simples Nacional; SE = Simples Nacional (excesso de sublimite de receita bruta); N = Normal',
  `SUFR_EMIT` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `ATIV_EMIT` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '*=(Indeferente); D=Distribuidora; I=Indústria; O=O.N.G.; M=Órgão Municipal; E=Órgão Estadual; F=Órgão Federal; P=Prestadora de Serviços; R=Revendedora; U=(Outro)',
  `UF_DEST` char(2) NOT NULL DEFAULT '*' COMMENT '* = (Indiferente)',
  `CONSUM_FINAL` enum('T','*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `CONTRIB` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `SUFR_DEST` enum('*','N','S') NOT NULL DEFAULT '*' COMMENT '* = (Indiferente); N = Não; S = Sim',
  `ATIV_DEST` enum('*','D','I','O','M','E','F','P','R','U') NOT NULL DEFAULT '*' COMMENT '*=(Indeferente); D=Distribuidora; I=Indústria; O=O.N.G.; M=Órgão Municipal; E=Órgão Estadual; F=Órgão Federal; P=Prestadora de Serviços; R=Revendedora; U=(Outro)',
  `APLIC_SERV` enum('G','E') NOT NULL DEFAULT 'G' COMMENT 'G = Geral; E = Específica',
  `SUBAPLIC_SERV` enum('G','S','F') NOT NULL DEFAULT 'S' COMMENT 'G = Grupos de Serviços; S = Servicos; F = Filial',
  `DATA_REGRA` datetime NOT NULL DEFAULT '0000-00-00 00:00:00' COMMENT 'Data da última alteração na Regra',
  `ALIQ_ISSQN` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota de ISSQN',
  `RETER_ISSQN` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `RESP_RETENCAO_ISS` char(1) NOT NULL DEFAULT 'P' COMMENT 'P=Prestador, T=Tomador',
  `ITEM_LISTA_SERVICO` int(5) NOT NULL DEFAULT '0' COMMENT 'Código do Item da Lista de Serviço',
  `SITUACAO_ISS_LONDRINA` enum('TT','TP','TF','IS','NT','SI','CA') NOT NULL DEFAULT 'TP' COMMENT 'TT=Tributada no tomador; TP=Tributada no prestador; TF=Tributada Fixo; IS=Isenta/Imune; NT=Outro Município; SI=Exportação; CA=CANCELADA',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `APLICACAO_CIDADE` enum('GERAL','ESPECIFICA') DEFAULT 'GERAL',
  `TRIBUTACAO_MUNICIPIO_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `REGRA` (`SUBAPLIC_SERV`),
  KEY `APLIC_RESTRIT` (`SUBAPLIC_SERV`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `TIPO_TRANS` (`TIPO_TRANS`),
  KEY `UF_EMIT` (`UF_EMIT`),
  KEY `DATA_REGRA` (`DATA_REGRA`),
  KEY `TRIBUTACAO_MUNICIPIO_ID` (`TRIBUTACAO_MUNICIPIO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Regras de ISSQN';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `relatorio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `relatorio` (
  `ID_RELATORIO` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo ID do relatorio',
  `ARQUIVO` longblob,
  `NOME_DO_ARQUIVO` varchar(100) NOT NULL COMMENT 'Nome do arquivo de relatorio',
  `DESCRICAO` varchar(250) NOT NULL COMMENT 'Descricao do relatorio',
  `DATA_CADASTRO` date NOT NULL COMMENT 'Data de cadastro do arquivo de relatorio',
  `FORMATO_IMPRESSAO` enum('A4','80_COLUNAS') DEFAULT 'A4',
  `ASSINATURA_ELETRONICA` enum('S','N') DEFAULT 'N',
  `TIPO` enum('NENHUM','CONTRATO','ORCAMENTO','PEDIDO','CONTRATO ORCAMENTO','CONTRATO PEDIDO','ORCAMENTO PEDIDO','CONTRATO ORCAMENTO PEDIDO') DEFAULT 'NENHUM',
  PRIMARY KEY (`ID_RELATORIO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Cadastro de relatorios do fastreport';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `relatorio_formularios`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `relatorio_formularios` (
  `ID` int(10) NOT NULL AUTO_INCREMENT COMMENT 'Codigo do relacionamento entre relatorio e formulario',
  `ID_RELATORIO` int(10) NOT NULL COMMENT 'Codigo do relatorio',
  `ID_FORMULARIO` int(10) NOT NULL COMMENT 'Codigo do formulario',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_RELATORIO_FORMULARIO` (`ID_RELATORIO`,`ID_FORMULARIO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `setor_estoque_tipo_pedid_mercos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `setor_estoque_tipo_pedid_mercos` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SETOR_ESTOQUE_ID` int(10) NOT NULL DEFAULT '0',
  `VENDEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `TIPO_PEDIDO_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `fk_mercos_setor_estoque` (`SETOR_ESTOQUE_ID`),
  KEY `fk_mercos_vendedor` (`VENDEDOR_ID`),
  KEY `fk_mercos_tipo_pedido` (`TIPO_PEDIDO_ID`),
  CONSTRAINT `fk_mercos_setor_estoque` FOREIGN KEY (`SETOR_ESTOQUE_ID`) REFERENCES `modelo_principal`.`setores` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_mercos_tipo_pedido` FOREIGN KEY (`TIPO_PEDIDO_ID`) REFERENCES `tipos_pedidos` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_mercos_vendedor` FOREIGN KEY (`VENDEDOR_ID`) REFERENCES `cad_vend` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `setores_vendedor`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `setores_vendedor` (
  `VENDEDOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do vendedor',
  `COD_SETOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do setor',
  `PADRAO` char(1) NOT NULL DEFAULT 'S' COMMENT 'S=Tem acesso ao setor, N=Não tem acesso ao setor',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_SETORESVENDEDOR` (`VENDEDOR`,`COD_SETOR`),
  KEY `COD_SETOR` (`COD_SETOR`),
  CONSTRAINT `setores_vendedor_ibfk_1` FOREIGN KEY (`VENDEDOR`) REFERENCES `cad_vend` (`CODIGO`),
  CONSTRAINT `setores_vendedor_ibfk_2` FOREIGN KEY (`COD_SETOR`) REFERENCES `modelo_principal`.`setores` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `simil_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `simil_prod` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `PROD_SIMILAR` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `PRODUTO` (`PRODUTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Tabela de similaridade de produtos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `situacao_clientes_vendedor`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `situacao_clientes_vendedor` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE_CLIENTES_ATIVOS` int(10) DEFAULT '0',
  `QUANTIDADE_CLIENTES_INATIVOS` int(10) DEFAULT NULL,
  `QUANTIDADE_CLIENTES_SEM_COMPRA` int(10) DEFAULT NULL,
  `DATA` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  PRIMARY KEY (`ID`),
  KEY `FK_SITUACAO_CLIENTES_VENDEDOR_USUARIO` (`USUARIO_ID`),
  CONSTRAINT `FK_SITUACAO_CLIENTES_VENDEDOR_USUARIO` FOREIGN KEY (`USUARIO_ID`) REFERENCES `cad_vend` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `status`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `status` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) DEFAULT NULL,
  `ID` int(11) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `status_mercos_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `status_mercos_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `STATUS_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MERCOS` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `status_mercos_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `status_mercos_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `STATUS_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_status_MERCOS_IDS` (`STATUS_ID`,`MERCOS_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `status_os`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `status_os` (
  `CODIGO_OS` int(10) NOT NULL DEFAULT '0' COMMENT 'Código da Ordem de Serviço',
  `TIPO_OS` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do tipo da Ordem de Serviço',
  `ITEM` int(10) NOT NULL DEFAULT '0' COMMENT 'Ordem dos status na Ordem de Serviço',
  `STATUS` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do Status',
  `CONCLUIDO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N=Não, S=Sim - Status da OS concluida?',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Status de uma Ordem de Serviço';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `status_tipo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `status_tipo` (
  `TIPO` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do tipo da Ordem de Serviço',
  `ITEM` int(10) NOT NULL DEFAULT '0' COMMENT 'Ordem dos status na Ordem de Serviço',
  `STATUS` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do Status',
  `OBRIGATORIO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N=Não, S=Sim',
  `CODIGO_CATEGORIA` int(11) DEFAULT NULL,
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Status do tipo de uma Ordem de Serviço';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `status_tipo_os`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `status_tipo_os` (
  `TIPO_OS` int(10) DEFAULT '0',
  `ITEM` int(10) DEFAULT '0',
  `STATUS` int(10) DEFAULT '0',
  `OBRIGATORIO` enum('N','S') DEFAULT 'N',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `subgrupo_plug4market_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `subgrupo_plug4market_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SUBGRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_PLUG4MARKET` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`),
  KEY `FK_GRUPO_PLUG4MARKET_FILIAL_GRUPO` (`SUBGRUPO_ID`),
  KEY `FK_GRUPO_PLUG4MARKET_FILIAL_FILIAL` (`EMPRESA_ID`),
  CONSTRAINT `FK_SUBGRUPO_PLUG4MARKET_FILIAL_FILIAL` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_SUBGRUPO_PLUG4MARKET_FILIAL_SUBGRUPO` FOREIGN KEY (`SUBGRUPO_ID`) REFERENCES `subgrupos` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `subgrupo_vtex_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `subgrupo_vtex_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SUBGRUPO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_VTEX` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`),
  KEY `FK_GRUPO_VTEX_FILIAL_GRUPO` (`SUBGRUPO_ID`),
  KEY `FK_GRUPO_VTEX_FILIAL_FILIAL` (`EMPRESA_ID`),
  CONSTRAINT `FK_SUBGRUPO_VTEX_FILIAL_FILIAL` FOREIGN KEY (`EMPRESA_ID`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_SUBGRUPO_VTEX_FILIAL_SUBGRUPO` FOREIGN KEY (`SUBGRUPO_ID`) REFERENCES `subgrupos` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `subgrupos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `subgrupos` (
  `CODIGO` int(10) NOT NULL,
  `COD_GRUPO` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '0',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `DESCRICAO_REDUZIDA` varchar(50) DEFAULT NULL,
  `MKX_ID` int(10) DEFAULT NULL,
  `MERCOS_ID` int(10) DEFAULT NULL,
  `VIRTUEMART_ID` int(10) DEFAULT NULL,
  `MAGENTO_ID` int(10) DEFAULT NULL,
  `WAPSTORE_ID` int(10) DEFAULT NULL,
  `INTEGRADO_INTEGRACOMMERCE` enum('S','N') DEFAULT 'N',
  `SKYHUB_ID` int(10) DEFAULT NULL,
  `DATA_CADASTRO` date DEFAULT NULL,
  `DATA_ULTIMA_ALTERACAO` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `ANYMARKET_ID` int(10) DEFAULT NULL,
  `TRAYCORP_ID` int(10) DEFAULT NULL,
  `LOJAINTEGRADA_ID` int(10) DEFAULT NULL,
  `MAGENTO2_ID` int(10) DEFAULT NULL,
  `PLUG4MARKET_ID` varchar(50) DEFAULT NULL,
  `TRAY_ID` int(10) DEFAULT NULL,
  `VTEX_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_SUBGRUPOS` (`CODIGO`,`COD_GRUPO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Subgrupos (Produtos)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `subregiao_cidades`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `subregiao_cidades` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SUBREGIAO_ID` int(11) NOT NULL,
  `IBGE` int(11) NOT NULL,
  `CIDADE` varchar(45) NOT NULL,
  `UF` varchar(2) NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_SUBREGIAO_CIDADE` (`SUBREGIAO_ID`,`IBGE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `subregioes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `subregioes` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `REGIAO` int(10) NOT NULL DEFAULT '0',
  `NOME` varchar(100) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `VENDEDOR_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `NOME` (`NOME`),
  KEY `REGIAO` (`REGIAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Subregiões';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tab_precos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tab_precos` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `FORMULA` varchar(255) NOT NULL DEFAULT '',
  `LBV_PADRAO_A` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `LBV_PADRAO_B` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `LBV_PADRAO_C` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `LBV_PADRAO_D` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `LBV_PADRAO_E` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `LBV_PADRAO_F` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `LBV_PADRAO_G` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `LBV_PADRAO_H` decimal(14,7) NOT NULL DEFAULT '0.0000000',
  `AJUSTE_CUSTO` enum('L','P') NOT NULL DEFAULT 'P' COMMENT 'L = Lucros; P = Preços de Venda',
  `AJUSTE_DESC` enum('P','V') NOT NULL DEFAULT 'V' COMMENT 'P = Percentual;  V = Valor',
  `PADRAO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CONSULTA1` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CONSULTA2` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `ATIVO` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PERIODICIDADE` int(11) DEFAULT NULL COMMENT 'Modulo Editora',
  `SITE` enum('S','N') DEFAULT 'N',
  `MERCOS_ID` int(10) DEFAULT NULL,
  `PERCENTUAL_REAJUSTE_TABELA_BASE` decimal(10,3) DEFAULT NULL,
  `TABELA_BASE_ID` int(10) DEFAULT NULL,
  `CODIGO_EXTERNO` varchar(10) DEFAULT NULL,
  `TIPO_REAJUSTE_TABELA_BASE` enum('VALOR','PERCENTUAL') DEFAULT 'PERCENTUAL',
  `VALOR_REAJUSTE_TABELA_BASE` decimal(16,7) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `PADRAO` (`PADRAO`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Tabelas de Preços';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tab_precos_niveis`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tab_precos_niveis` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(30) DEFAULT '',
  `TAB_PRECO` int(10) NOT NULL,
  `DATA_CADASTRO` date NOT NULL,
  `LBV_PADRAO` decimal(10,3) NOT NULL DEFAULT '0.000',
  `NIVEL` int(10) NOT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_TAB_PRECOS_NIVEIS_TABELA` (`TAB_PRECO`),
  KEY `IDX_TAB_PRECOS_NIVEIS_NIVEL` (`NIVEL`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tabelas_preco_produto_mercos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tabelas_preco_produto_mercos` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PRODUTO_MERCOS_ID` int(10) NOT NULL DEFAULT '0',
  `TABELA_PRECO_MERCOS_ID` int(10) NOT NULL DEFAULT '0',
  `TABELAS_PRECO_PRODUTO_MERCOS_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tabprecos_cliente`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tabprecos_cliente` (
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `COD_TABELA` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da tabela',
  `PADRAO` char(1) NOT NULL DEFAULT 'S' COMMENT 'Tabela Padrão ou  Não',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_TABPRECOSCLIENTE` (`CLIENTE`,`COD_TABELA`),
  KEY `COD_TABELA` (`COD_TABELA`),
  KEY `CLIENTE` (`CLIENTE`),
  CONSTRAINT `tabprecos_cliente_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `cad_clie` (`CODIGO`),
  CONSTRAINT `tabprecos_cliente_ibfk_2` FOREIGN KEY (`COD_TABELA`) REFERENCES `tab_precos` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Relação de Tabelas de Preco as quais o Cliente tem acesso';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tabprecos_vendedor`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tabprecos_vendedor` (
  `VENDEDOR` int(10) NOT NULL DEFAULT '0',
  `COD_TABELA` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da tabela',
  `PADRAO` char(1) NOT NULL DEFAULT 'S' COMMENT 'S=Tem acesso a tabela, N=Não tem acesso',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_TABPRECOSVENDEDOR` (`VENDEDOR`,`COD_TABELA`),
  KEY `VENDEDOR` (`VENDEDOR`),
  KEY `COD_TABELA` (`COD_TABELA`),
  CONSTRAINT `tabprecos_vendedor_ibfk_1` FOREIGN KEY (`VENDEDOR`) REFERENCES `cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Relação de Tabelas de Preco as quais o Usuário tem acesso';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tamanho`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tamanho` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_tamanho` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tecido`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tecido` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_tecido` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `templete`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `templete` (
  `ID_TEMPLETE` int(11) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(50) DEFAULT NULL,
  `HTML` text,
  PRIMARY KEY (`ID_TEMPLETE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipo_lavagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipo_lavagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_tipo_lavagem` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipo_pedido_mercos_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipo_pedido_mercos_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_PEDIDO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MERCOS` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipo_pedido_mercos_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipo_pedido_mercos_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_PEDIDO_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_status_MERCOS_IDS` (`TIPO_PEDIDO_ID`,`MERCOS_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipo_recebimento_mercos_filial`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipo_recebimento_mercos_filial` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_RECEBIMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `INTEGRAR_MERCOS` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipo_recebimento_mercos_ids`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipo_recebimento_mercos_ids` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_RECEBIMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) NOT NULL DEFAULT '',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_TIPO_RECEBIMENTO_MERCOS_IDS` (`TIPO_RECEBIMENTO_ID`,`MERCOS_ID`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tiporec_fpgto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tiporec_fpgto` (
  `FORMA_PGTO` int(10) NOT NULL DEFAULT '0',
  `TIPO_REC` int(10) NOT NULL DEFAULT '0',
  `TAXA` decimal(5,2) NOT NULL DEFAULT '0.00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_TIPOREC_FPGTO_FORMA` (`FORMA_PGTO`,`TIPO_REC`),
  KEY `IDX_TIPOREC_FPGTO_TIPO` (`TIPO_REC`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Taxas de acordo com o Tipo de Pagamento/Recebimento';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipos_etiq`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipos_etiq` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `CONFIGURACAO` blob NOT NULL,
  `NUM_COL` int(10) NOT NULL DEFAULT '1',
  `CONDENSADO` char(1) NOT NULL DEFAULT 'N',
  `SEXTO_OITAVO` char(1) NOT NULL DEFAULT 'S',
  `ORIENTACAO` enum('R','P') NOT NULL DEFAULT 'R' COMMENT 'R = Retrato; P = Paisagem',
  `TAM_FONTE` bigint(10) NOT NULL DEFAULT '0',
  `TIPO` enum('CLIENTE','FATURAMENTO','GRADE','ORDEM_SERVICO','PRODUTO','RECEBIMENTO','SERIE_LOTE','VEICULO','PEDIDO','ENTRADA','APONTAMENTO','CAIXA','LOTE','LOTE_ENVIO','ARMAZEM') NOT NULL DEFAULT 'CLIENTE',
  `FORMATO` char(1) NOT NULL DEFAULT 'M',
  `MARG_SUP` int(10) NOT NULL DEFAULT '0',
  `MARG_ESQ` int(10) NOT NULL DEFAULT '0',
  `POS_TEXT` int(1) NOT NULL DEFAULT '0',
  `IMPRESSORA_PADRAO` int(10) NOT NULL DEFAULT '0' COMMENT 'ID da impressora padrao',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `NOME_ARQUIVO` varchar(16) DEFAULT NULL,
  `FOTO` longblob,
  `USUARIO_OBRIGATORIO_PRODUTO` enum('S','N') DEFAULT 'N',
  `MODELO` varchar(50) DEFAULT NULL,
  `IMPRESSAO_IMAGEM` enum('S','N') DEFAULT 'N',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `TIPO` (`TIPO`),
  KEY `FORMATO` (`FORMATO`),
  KEY `IMPRESSORA_PADRAO` (`IMPRESSORA_PADRAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Configurações de Impressões de Orçamentos, O.S. e Pedido';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipos_os`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipos_os` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` char(100) NOT NULL DEFAULT '',
  `EXIGIR_LAUDO` enum('N','S') NOT NULL DEFAULT 'N',
  `EXIGIR_STATUS` enum('N','S') NOT NULL DEFAULT 'N',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Tipos de Ordem de Serviço';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipos_pedidos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipos_pedidos` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO` varchar(100) DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00' COMMENT 'Data do Cadastro',
  `ATIVO` int(1) NOT NULL DEFAULT '1',
  `SITE` enum('S','N') DEFAULT 'N',
  `CODIGO_EXTERNO` varchar(10) DEFAULT NULL,
  `COMPRAS` enum('S','N') NOT NULL DEFAULT 'N',
  `VENDAS` enum('S','N') NOT NULL DEFAULT 'N',
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `DIAS_PARCELA_FATURAMENTO` int(3) DEFAULT NULL,
  `OBRIGATORIO_ANEXO_PEDIDO` enum('S','N') NOT NULL DEFAULT 'N',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_TIPOS_PEDIDOS_TIPO` (`TIPO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Tipos de Pedidos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tipos_serv`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipos_serv` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_LISTA` char(5) NOT NULL DEFAULT ' 0.00' COMMENT 'Código na Lista de Serviços da Lei Complementar',
  `DESCRICAO` text,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `COD_LISTA` (`COD_LISTA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Tipos de Serviço (Lei Complementar n.º 116/03)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `transportadora_anymarket`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `transportadora_anymarket` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) DEFAULT NULL,
  `ANYMARKET_ID` varchar(100) NOT NULL,
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `FK_TRANSPORTADORA_ANYMARKET_FORNECEDOR` (`FORNECEDOR_ID`),
  CONSTRAINT `FK_TRANSPORTADORA_ANYMARKET_FORNECEDOR` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `transportadora_mercos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `transportadora_mercos` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `MERCOS_ID` varchar(20) DEFAULT NULL,
  `DESCRICAO` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_TRANSPORTADORA_MERCOS_FILIAL` (`FORNECEDOR_ID`,`FILIAL`),
  CONSTRAINT `FK_TRANSPORTADORA_MERCOS_FORN` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `transportadora_precode`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `transportadora_precode` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `EMPRESA_ID` int(10) DEFAULT NULL,
  `PRECODE_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `unid_grade`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `unid_grade` (
  `GRADE` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `SIGLA` char(10) DEFAULT 'UND',
  `FRACIONAVEL` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `FATOR_VAL` decimal(11,7) NOT NULL DEFAULT '1.0000000',
  `FATOR_QTDE` decimal(11,7) NOT NULL DEFAULT '1.0000000',
  `PADR_ENT` char(1) NOT NULL DEFAULT 'N',
  `PADR_SAI` char(1) NOT NULL DEFAULT 'N',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `CODIGO_BARRAS` varchar(20) DEFAULT NULL,
  `CODUNID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_UNIDGRADE` (`GRADE`,`ITEM`) USING BTREE,
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `SIGLA` (`SIGLA`),
  KEY `GRADE` (`GRADE`),
  KEY `FATOR_VAL` (`FATOR_VAL`),
  KEY `FATOR_QTDE` (`FATOR_QTDE`),
  KEY `PADR_ENT` (`PADR_ENT`),
  KEY `PADR_SAI` (`PADR_SAI`),
  KEY `CODUNID` (`CODUNID`),
  CONSTRAINT `unid_grade_ibfk_1` FOREIGN KEY (`GRADE`) REFERENCES `grades` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Unidades de Medida da Grade';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `unid_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `unid_prod` (
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `SIGLA` char(10) NOT NULL DEFAULT 'UND',
  `FRACIONAVEL` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `FATOR_VAL` decimal(11,7) NOT NULL DEFAULT '1.0000000',
  `FATOR_QTDE` decimal(11,7) NOT NULL DEFAULT '1.0000000',
  `PADR_ENT` char(1) NOT NULL DEFAULT 'N',
  `PADR_SAI` char(1) NOT NULL DEFAULT 'N',
  `CODIGO_BARRAS` varchar(20) DEFAULT NULL,
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CODUNID` int(10) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `SIGLA_UNIDADE_TRIBUTARIA` char(10) NOT NULL DEFAULT '' COMMENT 'Sigla da unidade de medida tributária',
  `CONVERSAO_UNIDADE_TRIBUTARIA` decimal(11,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Conversão da unidade de medida tributária',
  `MERCOS_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_UNIDPROD` (`PRODUTO`,`ITEM`) USING BTREE,
  KEY `DESCRICAO` (`DESCRICAO`),
  KEY `SIGLA` (`SIGLA`),
  KEY `PRODUTO` (`PRODUTO`),
  KEY `FATOR_VAL` (`FATOR_VAL`),
  KEY `FATOR_QTDE` (`FATOR_QTDE`),
  KEY `PADR_ENT` (`PADR_ENT`),
  KEY `PADR_SAI` (`PADR_SAI`),
  KEY `CODUNID` (`CODUNID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Unidades de Medida do Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `variacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `variacao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `unique_variacao` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `vendedor_fornecedor_dropship`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `vendedor_fornecedor_dropship` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_VENDEDOR_DROP_FORN` (`FORNECEDOR_ID`),
  KEY `FK_VENDEDOR_DROP_FORN_USUARIO` (`USUARIO_ID`),
  CONSTRAINT `FK_VENDEDOR_DROP_FORN` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `cad_forn` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_VENDEDOR_DROP_FORN_USUARIO` FOREIGN KEY (`USUARIO_ID`) REFERENCES `cad_vend` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `vendedor_marca_dropship`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `vendedor_marca_dropship` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `MARCA_PRODUTO_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `FK_VENDEDOR_DROP_MARCA` (`MARCA_PRODUTO_ID`),
  KEY `FK_VENDEDOR_DROP_MARCA_USUARIO` (`USUARIO_ID`),
  CONSTRAINT `FK_VENDEDOR_DROP_MARCA` FOREIGN KEY (`MARCA_PRODUTO_ID`) REFERENCES `cad_pmar` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_VENDEDOR_DROP_MARCA_USUARIO` FOREIGN KEY (`USUARIO_ID`) REFERENCES `cad_vend` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_campo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_campo` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO_TABELA` int(11) DEFAULT NULL,
  `CAMPOS` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_filtro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_filtro` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `GRUPO` int(11) DEFAULT NULL,
  `CODIGO_TABELA` int(11) DEFAULT NULL,
  `CONDICAO` varchar(100) DEFAULT NULL,
  `DESCRICAO` varchar(100) DEFAULT NULL,
  `CODIGO_DISPOSITIVO` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_grupo_filtro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_grupo_filtro` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_origem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_origem` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `IDENTIFICACAO` varchar(50) DEFAULT NULL,
  `MARCA` varchar(50) DEFAULT NULL,
  `MODELO` varchar(50) DEFAULT NULL,
  `RESPONSAVEL` int(11) DEFAULT NULL,
  `ATIVO` char(1) NOT NULL DEFAULT 'S' COMMENT 'S-SIM  N-NAO',
  `OS` char(30) DEFAULT NULL,
  `SERIE` varchar(40) DEFAULT NULL,
  `GRUPO_FILTRO` int(11) DEFAULT NULL,
  `TIPO` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_parcela`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_parcela` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO_PEDIDO` int(10) DEFAULT '0',
  `PARCELA` int(10) DEFAULT '0',
  `VALOR` decimal(10,2) DEFAULT '0.00',
  `VENCIMENTO` date DEFAULT '0000-00-00',
  UNIQUE KEY `CODIGO` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_pedido`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_pedido` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO_SITE` int(11) NOT NULL DEFAULT '0',
  `CODIGO_CLIENTE` int(11) DEFAULT '0',
  `CPF_CNPJ` varchar(255) DEFAULT NULL,
  `TRANSPORTADORA` int(11) DEFAULT '0',
  `FORMA_PAGAMENTO` int(11) DEFAULT '0',
  `CONDICAO_PAGAMENTO` int(11) DEFAULT '0',
  `TOTAL_GERAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_ITENS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `QTY_ITENS` int(11) NOT NULL DEFAULT '0',
  `FRETE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PESO_TOTAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ENTREGA_RUA` varchar(255) DEFAULT NULL,
  `ENTREGA_NUMERO` varchar(255) DEFAULT NULL,
  `ENTREGA_COMPLEMENTO` varchar(255) DEFAULT NULL,
  `ENTREGA_BAIRRO` varchar(255) DEFAULT NULL,
  `ENTREGA_CEP` varchar(255) DEFAULT NULL,
  `ENTREGA_CIDADE` varchar(255) DEFAULT NULL,
  `ENTREGA_PAIS` varchar(255) DEFAULT NULL,
  `ENTREGA_TELEFONE` varchar(255) DEFAULT NULL,
  `ENTREGA_CELULAR` varchar(255) DEFAULT NULL,
  `DATA_ENTRADA` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `DATA_FINALIZACAO` datetime DEFAULT NULL,
  `PROCESSADO` enum('0','1') NOT NULL DEFAULT '0' COMMENT '0 = NAo; 1 = Sim',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Pedidos vindos do site';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_pedido_itens`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_pedido_itens` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO_PEDIDO` int(11) NOT NULL DEFAULT '0',
  `CODIGO_ITEM` int(11) NOT NULL,
  `NOME_ITEM` int(11) NOT NULL,
  `PRECO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_ITEM` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PORCENTAGEM_DESCONTO` int(11) NOT NULL,
  `QTY_ITEM` int(11) NOT NULL,
  `PESO` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`CODIGO`),
  KEY `CODIGO_PEDIDO` (`CODIGO_PEDIDO`),
  CONSTRAINT `webservice_pedido_itens_ibfk_1` FOREIGN KEY (`CODIGO_PEDIDO`) REFERENCES `webservice_pedido` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_pedido_parcela`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_pedido_parcela` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO_PEDIDO` int(10) NOT NULL DEFAULT '0',
  `PARCELA` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`CODIGO`),
  KEY `CODIGO_PEDIDO` (`CODIGO_PEDIDO`),
  CONSTRAINT `webservice_pedido_parcela_ibfk_1` FOREIGN KEY (`CODIGO_PEDIDO`) REFERENCES `webservice_pedido` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_pedido_situacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_pedido_situacao` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO_PEDIDO` int(11) NOT NULL DEFAULT '0',
  `SITUACAO` varchar(100) NOT NULL DEFAULT '',
  `DATA_ENTRADA` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `DATA_FINALIZACAO` datetime DEFAULT NULL,
  `PROCESSADO` enum('0','1') NOT NULL DEFAULT '0' COMMENT '0 = NAo; 1 = Sim',
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webservice_tabela`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `webservice_tabela` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `TABELA` varchar(50) DEFAULT NULL,
  `DESCRICAO` varchar(255) DEFAULT NULL,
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


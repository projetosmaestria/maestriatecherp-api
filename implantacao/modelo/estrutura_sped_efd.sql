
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
DROP TABLE IF EXISTS `antecipacao_icms`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `antecipacao_icms` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ID_SPED` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID sped',
  `ID_NOTA` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `k200`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `k200` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `TIPO_ARQUIVO` enum('F','P') DEFAULT 'F' COMMENT 'F=Fiscal, P=Pis/Cofins',
  `FILIAL` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da filial',
  `ANO` int(11) NOT NULL DEFAULT '0' COMMENT 'Ano',
  `MES` int(11) NOT NULL DEFAULT '0' COMMENT 'Mes',
  `PRODUTO` int(11) DEFAULT NULL COMMENT 'Codigo ID do produto',
  `FATOR_QTDE` decimal(11,7) NOT NULL DEFAULT '0.0000000',
  `ESTOQUE_FINAL` decimal(10,5) NOT NULL DEFAULT '0.00000' COMMENT 'Quantidade estoque no final do periodo',
  `ESTOQUE_ANTERIOR` decimal(10,5) NOT NULL DEFAULT '0.00000' COMMENT 'Estoque do periodo anterior',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data geracao do arquivo',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `TIPO_ARQUIVO` (`TIPO_ARQUIVO`,`FILIAL`,`ANO`,`MES`,`PRODUTO`,`FATOR_QTDE`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Controle de estoque no final do periodo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mvto_ciap`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `mvto_ciap` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ID_PRODUTO` int(10) NOT NULL DEFAULT '0',
  `DT_MOV` date DEFAULT NULL COMMENT 'Data da Movimentacao ou Saldo inicial',
  `TIPO_MOV` char(2) DEFAULT NULL COMMENT 'SI=saldo inicial, IM=imobilizacao de bem individual',
  `NUM_PARC` int(5) DEFAULT NULL COMMENT 'Numero da ultima parcela escriturada',
  `VALOR_PARC_ICMS` decimal(10,2) DEFAULT NULL COMMENT 'Valor da parcela de icms passivel de apropriacao',
  `ID_SPED` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do sped',
  `TOTAL_SAIDAS_TRIBUTADAS` decimal(10,2) DEFAULT NULL,
  `TOTAL_SAIDAS_EXPORTACAO` decimal(10,2) DEFAULT NULL,
  `TOTAL_ENTRADAS_TRIBUTADAS` decimal(10,2) DEFAULT NULL,
  `TOTAL_ENTRADAS_ISENTAS` decimal(10,2) DEFAULT NULL,
  `INDICE_CIAP` decimal(10,7) DEFAULT NULL,
  `TIPO_GERACAO` enum('M','S') DEFAULT 'M' COMMENT 'M=Manual, S=gerado pelo sistema',
  `ID_NOTA` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da  nota',
  `NUMERO_NF` int(10) NOT NULL DEFAULT '0',
  `VALOR_DIFAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `IDX_G126` (`ID_PRODUTO`,`DT_MOV`,`NUM_PARC`,`TIPO_MOV`,`ID_NOTA`,`NUMERO_NF`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Bloco G126';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `prod_ciap`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `prod_ciap` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ID_PRODUTO` int(10) NOT NULL DEFAULT '0',
  `TOTAL_PARCELAS` int(10) NOT NULL DEFAULT '48',
  `CHAVE_NFE` varchar(44) NOT NULL DEFAULT '',
  `CREDITAR_ICMS` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Tem direito a credito do ICMS?',
  `VALOR_ICMS_TOTAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ID_CENTROCUSTO` int(10) DEFAULT NULL COMMENT 'Codigo ID do centro de custo',
  `ID_PLANOFINANCEIRO` int(10) DEFAULT NULL COMMENT 'Codigo ID do plano financeiro',
  `ID_NOTA` int(10) NOT NULL DEFAULT '0' COMMENT 'Se anota existir no banco de dados',
  `FILIAL` int(10) DEFAULT '0',
  `NUMERO_NF` int(10) DEFAULT '0',
  `ID_SERIE` int(10) DEFAULT '0',
  `ID_FORNECEDOR` int(10) DEFAULT '0',
  `QUANTIDADE` decimal(10,6) DEFAULT '0.000000',
  `ITEM` int(10) DEFAULT '0',
  `UNIDADE` varchar(10) DEFAULT 'UND',
  `DATA_EMISSAO` date DEFAULT '0000-00-00' COMMENT 'Data emissao da nota, aquisicao do produto',
  `DATA_CADASTRO` date DEFAULT '0000-00-00' COMMENT 'Data da geracao deste registro',
  `ID_ULTIMO_SPED` int(10) DEFAULT '0',
  `VALOR_DIFAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `FK_prod_ciap_nota_unico` (`ID_PRODUTO`,`CHAVE_NFE`),
  KEY `FK_prod_ciap_engepad_principal.centro_custo` (`ID_CENTROCUSTO`),
  KEY `FK_prod_ciap_engepad_principal.plano_financeiro` (`ID_PLANOFINANCEIRO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Produtos CIAP';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `recuperacao_mvto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `recuperacao_mvto` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(11) NOT NULL DEFAULT '0',
  `ANO` int(11) NOT NULL DEFAULT '0',
  `MES` int(11) NOT NULL DEFAULT '0',
  `CHAVE_MVTO_ENT` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da nf de entrada com ST',
  `ITEM_SAI` int(11) NOT NULL DEFAULT '0' COMMENT 'Item do produto na nf saida',
  `PRODUTO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo do produto na nf saida',
  `QTDE_UTILIZADA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade utilizada para recuperar/ressarcir',
  `CHAVE_MVTO_SAI` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da nf de saida do produto',
  `VL_UNIT_LIMITE_BC_ICMS_ULT_E` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor unitário da base de cálculo do ICMS relativo à última entrada da mercadoria, limitado ao valor da BC da retenção (corresponde ao menor valor entre os campos VL_UNIT_BC_ST e VL_UNIT_BC_ICMS_ULT_E )',
  `VL_UNIT_ICMS_ULT_E` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor unitário do crédito de ICMS sobre operações próprias do remetente, relativo à última entrada da mercadoria,decorrente da quebra da ST – equivalente a multiplicação entre os campos 13 e 14',
  `ALIQ_ST_ULT_E` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Aliquota ST da ultima entrada',
  `VL_UNIT_RES` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor unitário do ressarcimento (parcial ou completo) de ICMS decorrente da quebra de ST',
  `VL_UNIT_BC_ST` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor unitario da base de calculo do imposto pago por substituicao',
  `QTDE_ULT_E` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade entrada',
  `QTDE_SAIDA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade na saida',
  `DATA_EMISSAO_ULT_E` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data emissao da ultima nota de entrada',
  `DATA_EMISSAO_SAIDA` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data emissao da saida',
  `ITEM_ENT` int(11) NOT NULL DEFAULT '0' COMMENT 'Item do produto na ultima nf de entrada',
  `GERADO_POR` enum('NOTA','SPED','GUIA') NOT NULL DEFAULT 'SPED' COMMENT 'Identifica por onde foi gerado a informacao.',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 ROW_FORMAT=COMPACT COMMENT='Tabela com quantidades utilizadas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `recuperacao_st`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `recuperacao_st` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CHAVE_MVTO_ULT` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da nf de entrada com ST',
  `DATA_EMISSAO_ULT` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data da emissao da nota de entrada com ST',
  `ITEM` int(11) NOT NULL DEFAULT '0' COMMENT 'Item do produto no mvto_produtos',
  `PRODUTO` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo do produto',
  `QTDE_ENTRADA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade na entrada desta nota',
  `FATOR_VAL` decimal(11,7) NOT NULL DEFAULT '0.0000000',
  `FATOR_QTDE` decimal(11,7) NOT NULL DEFAULT '0.0000000',
  `QTDE_UTILIZADA` decimal(11,7) NOT NULL DEFAULT '0.0000000',
  `GERADO_POR` enum('NOTA','SPED','GUIA') NOT NULL DEFAULT 'SPED' COMMENT 'Identifica por onde foi gerado a informacao.',
  `VALOR_ICMS_ST` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor do icms_st total do produto informado manualmente para gerar guia',
  `LIG_ID_PAGAR` int(11) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do contas a pagar gerado na guia',
  `ALIQ_ST_ULT_E` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Aliquota ST da ultima entrada',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Tabela com itens para recuperar/ressarcir icms st';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `reg205`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `reg205` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `COD_ANT_ITEM` int(10) DEFAULT '0' COMMENT 'Codigo anterior do item com relacao a ultima informacao',
  `DESCR_ANT_ITEM` varchar(200) DEFAULT NULL COMMENT 'Descricao anterior do item',
  `DT_INI` date DEFAULT NULL COMMENT 'Data inicial de utilizacao da descricao do item',
  `DT_FIM` date DEFAULT NULL COMMENT 'Data final de utilizacao da descricao do item',
  `ID_SPED` int(10) DEFAULT '0' COMMENT 'Em qual sped foi informado',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='REGISTRO 0205: ALTERAÇÃO DO ITEM';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `resumo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `resumo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `ANO` int(11) NOT NULL DEFAULT '0',
  `MES` int(11) NOT NULL DEFAULT '0',
  `ENT_SAI` enum('E','S') NOT NULL DEFAULT 'E',
  `CST` varchar(5) DEFAULT '0',
  `CFOP` varchar(20) DEFAULT '0',
  `ALIQUOTA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_ICMS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CODIGO` int(11) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdc0140`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdc0140` (
  `TIPO_ARQUIVO` varchar(1) CHARACTER SET utf8 NOT NULL DEFAULT 'C',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `ANO` int(4) NOT NULL DEFAULT '0',
  `MES` int(2) NOT NULL DEFAULT '0',
  `RAZAO_SOCIAL` varchar(50) NOT NULL DEFAULT '',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `ESTADO` char(2) NOT NULL DEFAULT '',
  `INSCRICAO` varchar(20) NOT NULL DEFAULT '',
  `SUFRAMA` varchar(9) NOT NULL DEFAULT '',
  `CMC` varchar(15) NOT NULL DEFAULT '',
  `COD_MUN_EMP` varchar(7) DEFAULT NULL,
  `ID_PLANO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID plano financeiro',
  `ID_SPED` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID sped contribuicoes',
  PRIMARY KEY (`TIPO_ARQUIVO`,`FILIAL`,`ANO`,`MES`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tabela de estabelecimentos do Sped Contribuiçoes';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdc0190`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdc0190` (
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'C' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `UNID` varchar(6) NOT NULL DEFAULT '' COMMENT 'Codigo correspondente a unidade de medida utilizado no arquivo',
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Descricao da Unidade de Medida',
  PRIMARY KEY (`TIPO_ARQUIVO`,`FILIAL`,`CNPJ`,`ANO`,`MES`,`UNID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tabela de Unidades de Medida';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdf0150`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdf0150` (
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `COD_PART` varchar(20) NOT NULL DEFAULT '',
  `CLI_FOR` char(1) NOT NULL DEFAULT '',
  `CODIGO_CLI_FOR` int(10) NOT NULL DEFAULT '0',
  `NOME` varchar(100) DEFAULT NULL,
  `COD_PAIS` varchar(4) DEFAULT NULL,
  `FIS_JUR` varchar(1) DEFAULT NULL,
  `CPF_CNPJ` varchar(20) DEFAULT NULL,
  `IE` varchar(20) DEFAULT NULL,
  `COD_MUN` varchar(7) DEFAULT NULL,
  `SUFRAMA` varchar(9) DEFAULT NULL,
  `ENDERECO` varchar(100) DEFAULT NULL,
  `NUM` varchar(10) DEFAULT NULL,
  `COMPL` varchar(100) DEFAULT NULL,
  `BAIRRO` varchar(100) DEFAULT NULL,
  `ESTADO` varchar(2) DEFAULT NULL,
  PRIMARY KEY (`TIPO_ARQUIVO`,`FILIAL`,`CNPJ`,`ANO`,`MES`,`COD_PART`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tabela Cadastro de Participantes do SpedFiscal';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdf0460`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdf0460` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `CODIGO` int(10) NOT NULL DEFAULT '0',
  `DADOS1` varchar(300) NOT NULL DEFAULT '',
  `DADOS2` varchar(300) NOT NULL DEFAULT '',
  `DADOS3` varchar(300) NOT NULL DEFAULT '',
  `DADOS4` varchar(300) NOT NULL DEFAULT '',
  `REGISTRO_OBS` varchar(10) NOT NULL DEFAULT '',
  `COD_OBS` varchar(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tabela de observaçoes do lançamento fiscal';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdfc100`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdfc100` (
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `CODIGO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da nota fiscal',
  `COD_PART` varchar(20) NOT NULL DEFAULT '',
  `CODIGO_CLI_FOR` int(10) NOT NULL DEFAULT '0',
  `ORIGEM` enum('P','T') DEFAULT 'P' COMMENT 'P = Própria; T = Terceiro',
  `MODELO` char(2) DEFAULT '1A',
  `SITUACAO_NFE` enum('N','T','R','P','A','D','C','I') NOT NULL DEFAULT 'N' COMMENT 'I=inutilizada',
  `NUMERO_NF` bigint(10) NOT NULL DEFAULT '0',
  `DATA_EMISSAO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_SAIDA_ENTRADA` date NOT NULL DEFAULT '0000-00-00',
  `TOTAL_NF` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DESC_PROD` decimal(10,2) DEFAULT '0.00',
  `DESC_SERV` decimal(10,2) DEFAULT '0.00',
  `CFOP` varchar(50) NOT NULL DEFAULT '',
  `TOTAL_PRODUTOS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_SERVICOS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `FRETE` char(1) DEFAULT '' COMMENT 'S = (Sem frete); F = Por conta do Destinatário (F.O.B.); C = Por conta do Emitente (C.I.F.); T = Por conta de Terceiros',
  `VALOR_SEGURO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_OUTRAS_DESPESAS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `BASE_ICMS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `BASE_ICMS_SUB` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_ICMS_SUB` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_IPI` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PIS_SUBTR` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor de P.I.S./Pasep subtraído do Total do Faturamento',
  `COFINS_SUBTR` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor de Cofins subtraído do Total do Faturamento',
  `PIS_DEST` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor de P.I.S./Pasep destacado no Faturamento',
  `COFINS_DEST` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor de Cofins destacado no Faturamento',
  `VALOR_ICMS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `FORMA_PAGAMENTO` int(10) NOT NULL DEFAULT '0',
  `SERIE` int(10) NOT NULL DEFAULT '0' COMMENT 'Código ID da serie',
  `CHAVE_NFE` char(44) NOT NULL DEFAULT '',
  `EMISSAO_NFE` int(6) NOT NULL DEFAULT '0' COMMENT 'Tipo de Emissão da NF-e (Normal, Contingência etc.)',
  `TRANSACAO` int(10) NOT NULL DEFAULT '0',
  `ENT_SAI` char(1) DEFAULT '',
  `TIPO_TRANS` enum('L','C','H','D','O','T','V','P') DEFAULT 'O' COMMENT 'L = Complemento; C = Compra/Aquisição; H = Conhecimento de Transporte; D = Devolução; O = Outras Entradas/Saídas; T = Transferência; V = Venda/Prestação de Serviços; P = Permuta',
  `SERIE_FISCAL` varchar(10) DEFAULT '' COMMENT 'Serie fiscal do documento',
  `CENTRO_CUSTO` int(10) NOT NULL DEFAULT '0',
  `VALOR_FRETE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TRAT_TRIBUT` char(3) NOT NULL DEFAULT '00' COMMENT 'CSOSN/CST = Origem + Tratamento Tributario',
  `GEROU_SPED` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Foi para o sped S/N',
  `BASE_IPI` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Notas fiscais SpedFiscal (modelos 01, 1B, 04, 55 e 65)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdfc170`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdfc170` (
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(11) NOT NULL DEFAULT '0',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `CHAVE_MVTO` int(11) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0' COMMENT 'Sequencia do item na nota',
  `PRODUTO` int(11) NOT NULL DEFAULT '0',
  `COD_ITEM` varchar(20) NOT NULL DEFAULT '',
  `DESCR_ITEM` varchar(255) DEFAULT NULL,
  `QUANTIDADE` float NOT NULL DEFAULT '0',
  `VALOR_DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_UNITARIO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ALIQ_ICMS` decimal(5,2) NOT NULL DEFAULT '0.00',
  `ALIQ_PIS` decimal(5,2) NOT NULL DEFAULT '0.00',
  `ALIQ_COFINS` decimal(5,2) NOT NULL DEFAULT '0.00',
  `ALIQ_SUBST` decimal(5,2) NOT NULL DEFAULT '0.00',
  `ALIQ_VAL_IPI` float NOT NULL DEFAULT '0',
  `CFOP` varchar(5) NOT NULL DEFAULT '',
  `CST` varchar(4) NOT NULL DEFAULT '',
  `CST_PIS` varchar(2) NOT NULL DEFAULT '',
  `CST_COFINS` varchar(2) NOT NULL DEFAULT '',
  `CST_IPI` varchar(2) NOT NULL DEFAULT '',
  `UNID_INV` varchar(4) DEFAULT NULL,
  `TRANSACAO` int(11) DEFAULT NULL,
  `ORIGEM` varchar(1) DEFAULT NULL,
  `BASE_ICMS` decimal(10,2) DEFAULT NULL,
  `BASE_IPI` decimal(10,2) DEFAULT NULL,
  `BASE_PIS_COFINS` decimal(10,2) DEFAULT NULL,
  `BASE_SUBST` decimal(10,2) DEFAULT NULL,
  `VALOR_ICMS` decimal(10,2) DEFAULT NULL,
  `VALOR_IPI` decimal(10,2) DEFAULT NULL,
  `VALOR_PIS` decimal(10,2) DEFAULT NULL,
  `VALOR_SUBST` decimal(10,2) DEFAULT NULL,
  `VALOR_COFINS` decimal(10,2) DEFAULT NULL,
  `TOTAL` decimal(10,2) DEFAULT '0.00',
  `VALOR_DIFAL` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor da diferenca de aliquota interestadual para consumidor final nao contribuinte',
  `BASE_PIS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `BASE_COFINS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `COD_CONT_PIS` int(10) DEFAULT NULL COMMENT '4.3.5 – Tabela Código de Contribuição Social Apurada: 01,02,03,04,31,32,51,52,53,54,70,71,72,99',
  `COD_CONT_COFINS` int(10) DEFAULT NULL COMMENT '4.3.5 – Tabela Código de Contribuição Social Apurada: 01,02,03,04,31,32,51,52,53,54,70,71,72,99',
  `OUTRAS_DESPESAS_EXTRA` decimal(10,2) DEFAULT NULL,
  PRIMARY KEY (`TIPO_ARQUIVO`,`FILIAL`,`CNPJ`,`ANO`,`MES`,`CHAVE_MVTO`,`ITEM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Itens do Documento (código 01 , 1B , 04 e 55)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdfc176`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdfc176` (
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da Filial',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `CHAVE_MVTO` int(10) NOT NULL DEFAULT '0' COMMENT 'Chave da nota do C170',
  `CODIGO_NF_ULT_E` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da nota de entrada mais recente do produto (ultima)',
  `COD_PART_ULT_E` varchar(20) DEFAULT NULL,
  `CODIGO_CLI_FOR` int(10) DEFAULT '0',
  `NUM_DOC_ULT_E` int(11) DEFAULT '0',
  `SERIE` int(10) NOT NULL DEFAULT '0',
  `DATA_EMISSAO` date DEFAULT '0000-00-00',
  `DATA_SAIDA_ENTRADA` date DEFAULT '0000-00-00',
  `COD_MOD_ULT_E` char(6) DEFAULT '1A',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `QUANT_ULT_E` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `VL_UNIT_ULT_E` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `VL_UNIT_BC_ST` decimal(10,2) DEFAULT '0.00' COMMENT 'Valor do ICMS substituicao',
  `SER_ULT_E` int(10) NOT NULL DEFAULT '0',
  `CHAVE_NFE_ULT_E` char(44) CHARACTER SET utf8 NOT NULL DEFAULT '' COMMENT 'Chave nfe da ultima entrada',
  `NUM_ITEM_ULT_E` int(11) NOT NULL DEFAULT '0' COMMENT 'Numero sequencial do item da ultima entrada',
  `VL_UNIT_BC_ICMS_ULT_E` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Vlr unit base calc operacao propria do remetente sob regime comum de tributacao',
  `ALIQ_ICMS_ULT_E` decimal(10,4) NOT NULL DEFAULT '0.0000',
  `VL_UNIT_LIMITE_BC_ICMS_ULT_E` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VL_UNIT_ICMS_ULT_E` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ALIQ_ST_ULT_E` decimal(10,4) NOT NULL DEFAULT '0.0000',
  `VL_UNIT_RES` decimal(15,2) NOT NULL DEFAULT '0.00',
  `COD_RESP_RET` int(11) NOT NULL DEFAULT '0',
  `COD_MOT_RES` int(11) NOT NULL DEFAULT '0',
  `CHAVE_NFE_RET` char(44) NOT NULL DEFAULT '' COMMENT 'Chave nfe emitido pelo substituto na qual consta o valor ICMS_ST retido',
  `COD_PART_NFE_RET` varchar(20) NOT NULL DEFAULT '' COMMENT 'Codigo do participante emitente da nfe em q houve a retencao do ICMS_ST',
  `SER_NFE_RET` char(1) NOT NULL DEFAULT '',
  `NUM_NFE_RET` varchar(9) NOT NULL DEFAULT '',
  `ITEM_NFE_RET` int(11) NOT NULL DEFAULT '0',
  `COD_DA` char(1) NOT NULL DEFAULT '0' COMMENT '0-documento estadual de arrecadacao, 1-GNRE',
  `NUM_DA` varchar(20) NOT NULL DEFAULT '' COMMENT 'Numero do documento de arrecadacao estadual, se houver',
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `VALIDADO_SPED` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'S= Validado pelo Sped, N= nao validado',
  `QTDE_UTILIZADA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade utilizada',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Ressarcimento de ICMS em operações com ST (modelo 01, 55)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdfc190`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdfc190` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `CHAVE_MVTO` int(10) NOT NULL DEFAULT '0',
  `CST` char(4) NOT NULL DEFAULT '090',
  `CFOP` char(5) NOT NULL DEFAULT '',
  `ALIQ_ICMS` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'Alíquota de ICMS',
  `VL_OPR` decimal(19,2) DEFAULT NULL,
  `TOT_DESC` decimal(19,2) DEFAULT NULL,
  `VL_ICMS` decimal(19,2) DEFAULT NULL,
  `VL_BC_ICMS` decimal(19,2) DEFAULT NULL,
  `VL_ICMS_ST` decimal(19,2) DEFAULT NULL,
  `VL_BC_ICMS_ST` decimal(19,2) DEFAULT NULL,
  `BASE_REDUCAO` decimal(19,2) DEFAULT NULL,
  `TOTAL_ITEM` decimal(24,7) DEFAULT NULL,
  `VL_IPI` decimal(19,2) DEFAULT NULL,
  `ESTADO` varchar(2) DEFAULT NULL,
  `VL_BC_IPI` decimal(19,2) DEFAULT NULL,
  `VL_FCP_UF_DEST` decimal(19,2) DEFAULT NULL,
  `VL_ICMS_UF_DEST` decimal(19,2) DEFAULT NULL,
  `VL_ICMS_UF_REM` decimal(19,2) DEFAULT NULL,
  `VL_FCP_ST` decimal(19,2) DEFAULT NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Registro Analítico do Documento (código 01,1B,04,55,65)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdfc195`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdfc195` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_ARQUIVO` enum('F','C') NOT NULL DEFAULT 'F' COMMENT 'F-fiscal, C-contribuicao',
  `FILIAL` int(2) NOT NULL DEFAULT '0',
  `ANO` int(4) NOT NULL DEFAULT '0',
  `MES` int(2) NOT NULL DEFAULT '0',
  `CHAVE_MVTO` int(10) DEFAULT '0' COMMENT 'Codigo ID da nota',
  `COD_OBS` varchar(10) DEFAULT NULL COMMENT 'Codigo OBS do registro 0460',
  `TXT_COMPL` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdfc197`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdfc197` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_ARQUIVO` enum('F','C') DEFAULT 'F' COMMENT 'F-fiscal, C-contribuicao',
  `FILIAL` int(2) DEFAULT NULL,
  `ANO` int(4) DEFAULT NULL,
  `MES` int(2) DEFAULT NULL,
  `CHAVE_MVTO` int(10) DEFAULT '0' COMMENT 'Codigo ID da nota',
  `COD_AJ` char(20) DEFAULT NULL COMMENT 'Codigo do ajuste do beneficio ( ex: SC10000066)',
  `DESCR_COMPL_AJ` char(50) DEFAULT NULL,
  `COD_ITEM` int(10) DEFAULT NULL COMMENT 'codigo ID do registro 0200',
  `VL_BC_ICMS` decimal(10,2) DEFAULT NULL,
  `ALIQ_ICMS` decimal(5,2) DEFAULT NULL,
  `VL_ICMS` decimal(10,2) DEFAULT NULL,
  `VL_OUTROS` decimal(10,2) DEFAULT NULL,
  `VL_CREDITO_PRESUMIDO` decimal(10,2) DEFAULT NULL,
  `ID_C195` int(10) DEFAULT NULL COMMENT 'Codigo ID registro c195',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdfd100`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdfd100` (
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da nota fiscal',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `COD_PART` varchar(20) NOT NULL DEFAULT '',
  `CODIGO_CLI_FOR` int(10) DEFAULT '0',
  `ORIGEM` enum('P','T') DEFAULT 'P' COMMENT 'P = Própria; T = Terceiro',
  `MODELO` char(2) DEFAULT '1A',
  `SITUACAO_NFE` enum('N','T','R','P','A','D','C') NOT NULL DEFAULT 'N',
  `NUMERO_NF` bigint(10) NOT NULL DEFAULT '0',
  `DATA_EMISSAO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_SAIDA_ENTRADA` date NOT NULL DEFAULT '0000-00-00',
  `TOTAL_NF` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DESC_PROD` decimal(10,2) DEFAULT '0.00',
  `DESC_SERV` decimal(10,2) DEFAULT '0.00',
  `TOTAL_PRODUTOS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_SERVICOS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `FRETE` char(1) DEFAULT '' COMMENT 'S = (Sem frete); F = Por conta do Destinatário (F.O.B.); C = Por conta do Emitente (C.I.F.); T = Por conta de Terceiros',
  `VALOR_SEGURO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_OUTRAS_DESPESAS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `BASE_ICMS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `BASE_ICMS_SUB` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_ICMS_SUB` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_IPI` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PIS_SUBTR` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor de P.I.S./Pasep subtraído do Total do Faturamento',
  `COFINS_SUBTR` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor de Cofins subtraído do Total do Faturamento',
  `PIS_DEST` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor de P.I.S./Pasep destacado no Faturamento',
  `COFINS_DEST` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor de Cofins destacado no Faturamento',
  `VALOR_ICMS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `FORMA_PAGAMENTO` int(10) NOT NULL DEFAULT '0',
  `SERIE` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da serie',
  `CHAVE_NFE` char(44) DEFAULT '',
  `EMISSAO_NFE` int(6) DEFAULT '0' COMMENT 'Tipo de Emissão da NF-e (Normal, Contingência etc.)',
  `ENT_SAI` char(1) DEFAULT '',
  `SERIE_FISCAL` varchar(10) DEFAULT '' COMMENT 'Serie fiscal do documento',
  `CFOP` varchar(5) NOT NULL DEFAULT '',
  `CENTRO_CUSTO` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`TIPO_ARQUIVO`,`FILIAL`,`CNPJ`,`ANO`,`MES`,`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Notas de Conhecimento de Transporte SpedFiscal (modelo 57)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `spdfd110`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `spdfd110` (
  `TIPO_ARQUIVO` char(1) NOT NULL DEFAULT 'F' COMMENT 'F=Fiscal, C=Contribuições',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `CNPJ` varchar(20) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da nota fiscal',
  `ANO` int(6) NOT NULL DEFAULT '0' COMMENT 'Ano de referencia',
  `MES` int(6) NOT NULL DEFAULT '0' COMMENT 'Mes de referencia',
  `NUM_ITEM` int(10) NOT NULL DEFAULT '0',
  `COD_ITEM` varchar(60) DEFAULT NULL,
  `VL_SERV` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VL_OUT` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`TIPO_ARQUIVO`,`FILIAL`,`CNPJ`,`ANO`,`MES`,`CODIGO`,`NUM_ITEM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='REGISTRO D110';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;


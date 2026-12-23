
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
DROP TABLE IF EXISTS `alcada_aprovador`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `alcada_aprovador` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `NIVEL_ID` int(11) NOT NULL COMMENT 'alcada_nivel.ID',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'empresas.FILIAL, 0 = todas',
  `CENTRO_CUSTO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'centro_custo.CODIGO, 0 = todos',
  `PROJETO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'projeto.ID_PROJETO, 0 = todos',
  `PLENA` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = decide sozinho até o próprio nível, N = compartilhada (só o próprio passo)',
  `VIGENCIA_INI` date NOT NULL,
  `VIGENCIA_FIM` date DEFAULT NULL COMMENT 'NULL = sem fim',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` datetime DEFAULT NULL,
  `ALTERADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_ALCADA_APROVADOR_NIVEL` (`NIVEL_ID`,`FILIAL`),
  KEY `IX_ALCADA_APROVADOR_USUARIO` (`USUARIO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: aprovadores por nível de alçada';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `alcada_nivel`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `alcada_nivel` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CODIGO` varchar(10) NOT NULL COMMENT 'Sigla do nível (N1, N2...)',
  `NOME` varchar(60) NOT NULL DEFAULT '' COMMENT 'Ex.: Coordenação, Gerência, Diretoria',
  `ORDEM` int(11) NOT NULL COMMENT 'Posição na cadeia (1 = primeiro a decidir)',
  `VALOR_MIN` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor da parcela a partir do qual o nível é exigido',
  `VALOR_MAX` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Até este valor, 0 = sem teto',
  `HORAS_SLA` int(11) NOT NULL DEFAULT '24' COMMENT 'Prazo para o nível decidir, em horas',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` datetime DEFAULT NULL,
  `ALTERADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_ALCADA_NIVEL_CODIGO` (`CODIGO`),
  KEY `IX_ALCADA_NIVEL_ORDEM` (`ORDEM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: níveis de alçada do contas a pagar';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `alcada_regra`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `alcada_regra` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'empresas.FILIAL, 0 = todas',
  `PLANO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'plano_financeiro.CODIGO (ct_pagar.CENTRO_CUSTO), vale também para as contas filhas, 0 = todos',
  `CENTRO_CUSTO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'centro_custo.CODIGO (ct_pagar.DEPART), 0 = todos',
  `PROJETO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'projeto.ID_PROJETO (ct_pagar.ID_PROJETO, obra), 0 = todos',
  `NIVEL_MINIMO_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'alcada_nivel.ID exigido no mínimo, 0 = só pelo valor',
  `ESCALONA` int(11) NOT NULL DEFAULT '0' COMMENT 'Sobe este número de níveis acima do exigido',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` datetime DEFAULT NULL,
  `ALTERADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_ALCADA_REGRA_FILIAL` (`FILIAL`,`ATIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: regras de nível de alçada do contas a pagar';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `alcada_substituto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `alcada_substituto` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `TITULAR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO do aprovador afastado',
  `SUBSTITUTO_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO de quem assume a fila',
  `INICIO` date NOT NULL,
  `FIM` date NOT NULL,
  `MOTIVO` varchar(200) NOT NULL DEFAULT '',
  `CANCELADO` char(1) NOT NULL DEFAULT 'N',
  `CRIADO_POR` int(10) NOT NULL DEFAULT '0',
  `CRIADO_EM` datetime DEFAULT NULL,
  `ALTERADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_ALCADA_SUBSTITUTO_TITULAR` (`TITULAR_ID`,`INICIO`,`FIM`),
  KEY `IX_ALCADA_SUBSTITUTO_SUBSTITUTO` (`SUBSTITUTO_ID`,`INICIO`,`FIM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: substitutos de aprovadores afastados';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `antec_cartao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `antec_cartao` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CONTA` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da conta bancaria',
  `CARTAO` int(10) NOT NULL DEFAULT '0' COMMENT 'Código cartão banco',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ANTECIPACAO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_EFETIVACAO` date NOT NULL DEFAULT '0000-00-00',
  `SITUACAO` enum('A','B') NOT NULL DEFAULT 'A' COMMENT 'A = Aberto; B = Baixada',
  `DATA_FINAL` date NOT NULL DEFAULT '0000-00-00',
  `TOTAL_JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_GERAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PLANO_DINHEIRO` int(10) NOT NULL DEFAULT '0',
  `HISTORICO` blob NOT NULL COMMENT 'Historico de antecipacao',
  `PLANO_TARIFA` int(10) NOT NULL DEFAULT '0',
  `MVTO_DIN` int(10) NOT NULL DEFAULT '0',
  `MVTO_TAR` int(10) NOT NULL DEFAULT '0',
  `EMPRESA` int(10) NOT NULL DEFAULT '0' COMMENT 'Código da empresa',
  `FORNEC_PAG` int(10) NOT NULL DEFAULT '0',
  `TIPO_PAG` int(10) NOT NULL DEFAULT '0',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `EMPRESA_DESMEMBRAMENTO` int(10) DEFAULT NULL,
  `FORNECEDOR_DESMEMBRAMENTO` int(10) DEFAULT NULL,
  `TIPO_PAGAMENTO_DESMEMBRAMENTO` int(10) DEFAULT NULL,
  `PLANO_TARIFA_DESMEMBRAMENTO` int(10) DEFAULT NULL,
  `DESMEMBRAR_JUROS` enum('S','N') DEFAULT 'N',
  `VALOR_DESMEMBRAMENTO` decimal(10,2) DEFAULT NULL,
  `MVTO_DESMEMBRAMENTO` int(10) DEFAULT NULL,
  `VALOR_JUROS` decimal(10,2) DEFAULT NULL,
  `LIG_ID_CENTROCUSTO` int(11) DEFAULT NULL COMMENT 'Codigo ID do centro de custo',
  PRIMARY KEY (`CODIGO`),
  KEY `CONTA` (`CONTA`),
  KEY `CARTAO` (`CARTAO`),
  KEY `EMPRESA` (`EMPRESA`),
  KEY `TIPO_PAG` (`TIPO_PAG`),
  KEY `FORNEC_PAG` (`FORNEC_PAG`),
  KEY `SITUACAO` (`SITUACAO`) USING BTREE,
  KEY `DATAEFETIVACAO` (`DATA_EFETIVACAO`) USING BTREE,
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`) USING BTREE,
  KEY `DATA_ANTECIPACAO` (`DATA_ANTECIPACAO`) USING BTREE,
  KEY `DATA_FINAL` (`DATA_FINAL`) USING BTREE,
  CONSTRAINT `antec_cartao_ibfk_1` FOREIGN KEY (`CONTA`) REFERENCES `ct_mvto` (`CODIGO`),
  CONSTRAINT `antec_cartao_ibfk_2` FOREIGN KEY (`EMPRESA`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`),
  CONSTRAINT `antec_cartao_ibfk_3` FOREIGN KEY (`TIPO_PAG`) REFERENCES `tip_rece` (`CODIGO`),
  CONSTRAINT `antec_cartao_ibfk_4` FOREIGN KEY (`FORNEC_PAG`) REFERENCES `modelo_publico`.`cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Antecipaçao de cartão de crédito';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `api_log_conta_receber`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `api_log_conta_receber` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DATA_HORA` datetime NOT NULL COMMENT 'Momento em que a requisicao foi recebida',
  `METODO` varchar(10) NOT NULL DEFAULT '',
  `ROTA` varchar(100) NOT NULL DEFAULT '',
  `PARAMETRO_API_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Registro de parametro_api_sax do token usado (0 = token ausente/invalido)',
  `PARAMETRO_API_DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `CORPO` mediumtext COMMENT 'JSON recebido (o token nunca e gravado)',
  `STATUS_CODE` int(10) NOT NULL DEFAULT '0' COMMENT '201 = cadastrado, 422 = dados invalidos, 500 = erro interno',
  `RESPOSTA` mediumtext,
  `IDS_GERADOS` varchar(500) NOT NULL DEFAULT '' COMMENT 'Codigos (ct_receb.CODIGO) e parcelas gerados',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `IDX_DATA_HORA` (`DATA_HORA`),
  KEY `IDX_STATUS` (`STATUS_CODE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Requisicoes de recebimento de titulos pela API';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `aprovacao_desafio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `aprovacao_desafio` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL,
  `DISPOSITIVO_ID` varchar(64) NOT NULL,
  `NONCE` char(64) NOT NULL COMMENT 'Código aleatório (hex)',
  `ACAO` varchar(20) NOT NULL COMMENT 'aprovar, reprovar, pendente, lote',
  `TITULOS` varchar(2000) NOT NULL COMMENT 'Códigos dos títulos, separados por vírgula',
  `CRIADO_EM` datetime NOT NULL,
  `EXPIRA_EM` datetime NOT NULL,
  `USADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_APROVACAO_DESAFIO_USUARIO` (`USUARIO_ID`,`CRIADO_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: códigos de uso único da assinatura das decisões (aplicativo)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `aprovacao_etapa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `aprovacao_etapa` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `PAGAR_ID` int(10) NOT NULL,
  `CICLO` int(11) NOT NULL DEFAULT '1',
  `ORDEM` int(11) NOT NULL COMMENT 'Ordem do nível na cadeia',
  `NIVEL_ID` int(11) NOT NULL,
  `SITUACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A aguardando, S aprovado, R reprovado, D dispensado (sem aprovador / plena acima), C cancelado (reabertura)',
  `DECIDIDO_POR` int(10) NOT NULL DEFAULT '0' COMMENT 'cad_vend.CODIGO',
  `DECIDIDO_EM` datetime DEFAULT NULL,
  `INICIO` datetime DEFAULT NULL COMMENT 'Quando a etapa passou a aguardar decisão',
  PRIMARY KEY (`ID`),
  KEY `IX_APROVACAO_ETAPA_TITULO` (`PAGAR_ID`,`CICLO`,`ORDEM`),
  KEY `IX_APROVACAO_ETAPA_NIVEL` (`NIVEL_ID`,`SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: cadeia de aprovação de cada título a pagar';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `aprovacao_pendencia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `aprovacao_pendencia` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `PAGAR_ID` int(10) NOT NULL,
  `ETAPA_ID` int(11) NOT NULL DEFAULT '0',
  `SITUACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A aberta, R respondida, E encerrada (decidido sem resposta), C cancelada (desfeita)',
  `CRIADO_POR` int(10) NOT NULL,
  `CRIADO_EM` datetime NOT NULL,
  `DUVIDA` varchar(1000) NOT NULL,
  `DESTINATARIO` varchar(30) NOT NULL DEFAULT '' COMMENT 'Financeiro, Comprador, Fiscal, Engenharia ou U:<usuário>',
  `DESTINATARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'cad_vend.CODIGO quando é uma pessoa',
  `PRAZO` datetime NOT NULL,
  `RESPOSTA` varchar(1000) NOT NULL DEFAULT '',
  `RESPONDIDO_POR` int(10) NOT NULL DEFAULT '0',
  `RESPONDIDO_EM` datetime DEFAULT NULL,
  `ALERTADO_EM` datetime DEFAULT NULL COMMENT 'Último alerta de prazo vencido',
  PRIMARY KEY (`ID`),
  KEY `IX_APROVACAO_PENDENCIA_TITULO` (`PAGAR_ID`),
  KEY `IX_APROVACAO_PENDENCIA_ABERTA` (`RESPONDIDO_EM`,`PRAZO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: dúvidas (pendente) da aprovação por alçada';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `aprovacao_titulo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `aprovacao_titulo` (
  `PAGAR_ID` int(10) NOT NULL COMMENT 'ct_pagar.CODIGO',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `SITUACAO` varchar(2) NOT NULL DEFAULT 'A' COMMENT 'A a aprovar, P pendente, R reprovado, AP autorizado a pagar, X fora da aprovação (agrupado)',
  `REABRIR` char(1) NOT NULL DEFAULT 'S' COMMENT 'S = o motor precisa (re)montar a cadeia (título novo ou alterado)',
  `CICLO` int(11) NOT NULL DEFAULT '0' COMMENT 'Cada (re)abertura monta uma cadeia nova',
  `NIVEL_EXIGIDO_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'alcada_nivel.ID exigido',
  `ETAPA_ATUAL` int(11) NOT NULL DEFAULT '0' COMMENT 'aprovacao_etapa.ID aguardando decisão, 0 = nenhuma',
  `PRAZO_SLA` datetime DEFAULT NULL COMMENT 'Prazo para a etapa atual decidir',
  `SEM_APROVADOR` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = o nível exigido não tem aprovador vigente para o título',
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Retrato do título na montagem da cadeia',
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0',
  `PLANO_ID` int(10) NOT NULL DEFAULT '0',
  `CENTRO_CUSTO_ID` int(10) NOT NULL DEFAULT '0',
  `PROJETO_ID` int(10) NOT NULL DEFAULT '0',
  `DADOS_BANCARIOS_HASH` char(64) NOT NULL DEFAULT '' COMMENT 'SHA-256 dos dados bancários do fornecedor na montagem',
  `CRIADO_EM` datetime DEFAULT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `AUTORIZADO_EM` datetime DEFAULT NULL,
  `SLA_ALERTADO_EM` datetime DEFAULT NULL COMMENT 'Último alerta de prazo de decisão vencido',
  `VENC_ALERTADO_EM` datetime DEFAULT NULL COMMENT 'Último alerta de vencimento próximo sem autorização',
  `DESFAZER` text COMMENT 'JSON do estado anterior à última decisão (desfazer em até 10 s)',
  PRIMARY KEY (`PAGAR_ID`),
  KEY `IX_APROVACAO_TITULO_SITUACAO` (`SITUACAO`,`FILIAL`),
  KEY `IX_APROVACAO_TITULO_REABRIR` (`REABRIR`),
  KEY `IX_APROVACAO_TITULO_SLA` (`SITUACAO`,`PRAZO_SLA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: títulos a pagar na aprovação por alçada';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `aprovacao_trilha`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `aprovacao_trilha` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `PAGAR_ID` int(10) NOT NULL,
  `CICLO` int(11) NOT NULL DEFAULT '0',
  `ACAO` varchar(20) NOT NULL COMMENT 'ENTRADA, CADEIA, APROVOU, REPROVOU, PENDENTE, RESPONDEU, DESFEZ, REABERTO, AUTORIZADO, DISPENSADO, FORA, SUBSTITUTO...',
  `NIVEL_ID` int(11) NOT NULL DEFAULT '0',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'cad_vend.CODIGO, 0 = sistema',
  `TITULAR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Aprovador titular quando quem decidiu foi o substituto',
  `ORIGEM` varchar(10) NOT NULL DEFAULT '' COMMENT 'WEB, APP, SISTEMA, DESKTOP',
  `DISPOSITIVO` varchar(120) NOT NULL DEFAULT '',
  `IP` varchar(45) NOT NULL DEFAULT '',
  `DATA_HORA` datetime NOT NULL,
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor do título no instante da ação',
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Favorecido no instante da ação',
  `FORNECEDOR_NOME` varchar(120) NOT NULL DEFAULT '',
  `MOTIVO` varchar(1000) NOT NULL DEFAULT '',
  `DETALHE` text COMMENT 'JSON com dados da ação (cadeia, nível exigido, campos alterados...)',
  `ASSINATURA` varchar(255) NOT NULL DEFAULT '' COMMENT 'Prova da assinatura por PIN/biometria (etapa 3)',
  `HASH_ANTERIOR` char(64) NOT NULL DEFAULT '',
  `HASH` char(64) NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_APROVACAO_TRILHA_TITULO` (`PAGAR_ID`,`ID`),
  KEY `IX_APROVACAO_TRILHA_USUARIO` (`USUARIO_ID`,`DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: trilha de auditoria da aprovação por alçada (só inclusão)';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8 */ ;
/*!50003 SET character_set_results = utf8 */ ;
/*!50003 SET collation_connection  = utf8_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS aprovacao_trilha_bu */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `aprovacao_trilha_bu` BEFORE UPDATE ON `aprovacao_trilha` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A trilha de aprovação não pode ser alterada.';
END */;;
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
/*!50032 DROP TRIGGER IF EXISTS aprovacao_trilha_bd */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `aprovacao_trilha_bd` BEFORE DELETE ON `aprovacao_trilha` FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A trilha de aprovação não pode ser excluída.';
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `cad_solicitacao_viagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_solicitacao_viagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FILIAL_ID` int(10) NOT NULL DEFAULT '0',
  `VENDEDOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Usuario de utiliza a despesa',
  `CADASTRO_SOLICITANTE_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Usuario que cadastrou',
  `ALTERACAO_SOLICITANTE_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Usuario que alterou por ultimo',
  `DATA_SAIDA` date NOT NULL DEFAULT '0000-00-00',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data do cadastro',
  `DATA_ALTERACAO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data ultima alteracao',
  `HORA_SAIDA` varchar(5) DEFAULT NULL,
  `DATA_RETORNO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_RETORNO` varchar(5) DEFAULT NULL,
  `DESTINO` varchar(200) NOT NULL,
  `SOLICITA_ADIANTAMENTO` enum('S','N') NOT NULL DEFAULT 'N',
  `SOLICITA_VEICULO` enum('S','N') NOT NULL DEFAULT 'N',
  `VEICULO_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR_ADIANTAMENTO` decimal(20,2) NOT NULL DEFAULT '0.00',
  `OBSERVACAO` text,
  `MOTIVO_REJEICAO` text,
  `STATUS` enum('AGUARDANDO','APROVADA','REJEITADA') DEFAULT 'AGUARDANDO',
  `CONTAS_PAGAR_ID` int(10) DEFAULT '0',
  `LIG_ID_CENTROCUSTO` int(10) DEFAULT '0',
  `CENTRO_CUSTO` int(10) DEFAULT '0',
  `RECEBIMENTO_ID` int(10) DEFAULT '0',
  `CONTA_ID` int(10) DEFAULT '0',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `IDX_SOLIC_VIAGEM_SOLICITANTE` (`VENDEDOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cad_venc_desc`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cad_venc_desc` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `REFERENCIA` varchar(10) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `VENC_DESC` enum('V','D') NOT NULL DEFAULT 'V' COMMENT 'V=Vencimento, D=Desconto',
  `ITENS_PLANILHAHOLERI_ID` int(11) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`) USING BTREE,
  KEY `REFERENCIA` (`REFERENCIA`) USING BTREE,
  KEY `ITENS_PLANILHAHOLERI_ID` (`ITENS_PLANILHAHOLERI_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Vencimentos e descontos de holerite';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `caixa_mvto_credito_cliente_nf`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `caixa_mvto_credito_cliente_nf` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CREDITO_CLIENTE_ID` int(10) NOT NULL DEFAULT '0',
  `MV_CAIXA_ID` int(10) NOT NULL DEFAULT '0',
  `NOTA_FISCAL_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `IDX_CAIXA_CRED_NF_MV_CAIXA` (`MV_CAIXA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `caixas_cred`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `caixas_cred` (
  `CT_PAGAR_RECEB` int(10) NOT NULL DEFAULT '0',
  `CREDITO` int(10) NOT NULL DEFAULT '0',
  `PAGAR_RECEB` char(1) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_BAIXA` int(10) unsigned NOT NULL DEFAULT '0' COMMENT 'Código da Baixa',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CAIXASCRED` (`CT_PAGAR_RECEB`,`CREDITO`,`PAGAR_RECEB`,`COD_BAIXA`),
  KEY `INDEX_CREDITO` (`CREDITO`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `caixas_mvtos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `caixas_mvtos` (
  `CT_PAGAR_RECEB` int(10) NOT NULL DEFAULT '0',
  `MVTO_CAIXA` int(10) NOT NULL DEFAULT '0',
  `PAGAR_RECEB` char(1) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_BAIXA` int(10) unsigned NOT NULL DEFAULT '0' COMMENT 'Código da Baixa',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CAIXASMOVTOS` (`CT_PAGAR_RECEB`,`MVTO_CAIXA`,`PAGAR_RECEB`,`COD_BAIXA`),
  KEY `IDX_CAIXAS_MVTOS_MVTO_CAIXA` (`MVTO_CAIXA`,`PAGAR_RECEB`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Caixa movimento';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `calculo_indice_financeiro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `calculo_indice_financeiro` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DATA_CALCULO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_BASE` date NOT NULL DEFAULT '0000-00-00',
  `CONTA_RECEBER_ID` int(10) NOT NULL DEFAULT '0',
  `FORMA_CALCULO` enum('SIMPLES','CAPITALIZADO') DEFAULT 'SIMPLES',
  PRIMARY KEY (`ID`),
  KEY `fk_calculo_ct_receb` (`CONTA_RECEBER_ID`),
  CONSTRAINT `fk_calculo_ct_receb` FOREIGN KEY (`CONTA_RECEBER_ID`) REFERENCES `ct_receb` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_compra`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_compra` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CARTAO_ID` int(11) NOT NULL,
  `PORTADOR_ID` int(11) DEFAULT NULL,
  `DATA_COMPRA` date NOT NULL,
  `FORNECEDOR_ID` int(11) NOT NULL COMMENT 'Loja (publico.cad_forn), sem loja cadastrada, o emissor do cartao',
  `DESCRICAO` varchar(120) NOT NULL DEFAULT '',
  `DOCUMENTO` varchar(20) NOT NULL DEFAULT '',
  `VALOR` decimal(12,2) NOT NULL,
  `PARCELAS` tinyint(3) NOT NULL DEFAULT '1',
  `PLANO_ID` int(11) DEFAULT NULL,
  `CENTRO_CUSTO_ID` int(11) DEFAULT NULL,
  `PROJETO_ID` int(11) DEFAULT NULL,
  `ORIGEM` char(1) NOT NULL DEFAULT 'M' COMMENT 'M = lancada na tela, N = nota/titulo com o tipo de pagamento do cartao, A = arquivo da fatura',
  `CHAVE_MVTO` int(11) DEFAULT NULL COMMENT 'Nota de entrada (principal.cad_nf) quando veio do faturamento',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `USUARIO_ID` int(11) DEFAULT NULL,
  `CRIADO_EM` datetime DEFAULT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_CARTAO_COMPRA_CARTAO_DATA` (`CARTAO_ID`,`DATA_COMPRA`),
  KEY `IX_CARTAO_COMPRA_PORTADOR` (`PORTADOR_ID`),
  KEY `IX_CARTAO_COMPRA_FORNECEDOR` (`FORNECEDOR_ID`),
  KEY `IX_CARTAO_COMPRA_NOTA` (`CHAVE_MVTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Compras no cartao corporativo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_compra_anexo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_compra_anexo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `COMPRA_ID` int(11) NOT NULL,
  `NOME` varchar(120) NOT NULL,
  `MIME` varchar(60) NOT NULL DEFAULT 'application/octet-stream',
  `TAMANHO` int(11) NOT NULL DEFAULT '0',
  `ARQUIVO` mediumblob NOT NULL,
  `USUARIO_ID` int(11) DEFAULT NULL,
  `CRIADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_CARTAO_ANEXO_COMPRA` (`COMPRA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Comprovantes das compras no cartao corporativo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_conferencia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_conferencia` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FATURA_ID` int(11) NOT NULL,
  `ARQUIVO_NOME` varchar(120) NOT NULL DEFAULT '',
  `FORMATO` varchar(3) NOT NULL COMMENT 'OFX ou CSV',
  `TOTAL_ARQUIVO` decimal(12,2) NOT NULL DEFAULT '0.00',
  `LINHAS` int(11) NOT NULL DEFAULT '0',
  `USUARIO_ID` int(11) DEFAULT NULL,
  `CRIADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_CARTAO_CONF_FATURA` (`FATURA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Arquivos da fatura do banco importados para conferencia';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_conferencia_linha`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_conferencia_linha` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONFERENCIA_ID` int(11) NOT NULL,
  `CHAVE` varchar(120) NOT NULL COMMENT 'FITID (OFX) ou data+valor+texto+ordem (CSV)',
  `DATA` date NOT NULL,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `VALOR` decimal(12,2) NOT NULL COMMENT 'Positivo = compra/debito, negativo = credito/estorno',
  `ITEM_ID` int(11) DEFAULT NULL COMMENT 'Item da fatura cruzado (ou lancado a partir da linha)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = so no arquivo, C = conferida, L = lancada pela conferencia, I = ignorada',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_CONF_LINHA` (`CONFERENCIA_ID`,`CHAVE`),
  KEY `IX_CARTAO_CONF_LINHA_ITEM` (`ITEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Linhas do arquivo da fatura e o cruzamento com os itens';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_corporativo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_corporativo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(11) NOT NULL COMMENT 'Empresa dona do cartao (principal.empresas)',
  `DESCRICAO` varchar(60) NOT NULL,
  `EMISSOR_ID` int(11) NOT NULL COMMENT 'Banco/administradora (publico.cad_forn): fornecedor do titulo da fatura',
  `FINAL` char(4) NOT NULL DEFAULT '' COMMENT 'Quatro ultimos digitos do cartao titular',
  `BANDEIRA` varchar(30) NOT NULL DEFAULT '',
  `LIMITE` decimal(12,2) NOT NULL DEFAULT '0.00',
  `DIA_FECHAMENTO` tinyint(2) NOT NULL,
  `DIA_VENCIMENTO` tinyint(2) NOT NULL,
  `CONTA_ID` int(11) DEFAULT NULL COMMENT 'Conta movimento padrao do pagamento da fatura (ct_mvto)',
  `TIPO_PAGAMENTO_ID` int(11) DEFAULT NULL COMMENT 'Tipo de pagamento (tip_rece) ligado: titulos com ele entram como compras do cartao',
  `PLANO_COMPRAS_ID` int(11) DEFAULT NULL COMMENT 'Plano financeiro sugerido nas compras',
  `CENTRO_CUSTO_ID` int(11) DEFAULT NULL COMMENT 'Centro de custo sugerido nas compras e encargos',
  `PLANO_JUROS_ID` int(11) DEFAULT NULL COMMENT 'Plano dos juros do rotativo',
  `PLANO_IOF_ID` int(11) DEFAULT NULL,
  `PLANO_MULTA_ID` int(11) DEFAULT NULL,
  `PLANO_TARIFA_ID` int(11) DEFAULT NULL COMMENT 'Anuidade e tarifas',
  `COMPROVANTE_OBRIGATORIO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = fatura so fecha com comprovante em todas as compras',
  `LIMITE_ACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = so avisa quando a compra passa do limite, B = bloqueia',
  `DATA_INICIO` date NOT NULL COMMENT 'Titulos com o tipo de pagamento ligado entram a partir desta data (lancamento)',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  `CRIADO_EM` datetime DEFAULT NULL,
  `CRIADO_POR` int(11) DEFAULT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `APROVACAO_ALCADA` char(1) NOT NULL DEFAULT 'T' COMMENT 'T = aprovacao a cada titulo (compra), F = so a fatura fechada passa pela alcada',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_CORP_TIPO_PAGAMENTO` (`TIPO_PAGAMENTO_ID`),
  KEY `IX_CARTAO_CORP_FILIAL` (`FILIAL`),
  KEY `IX_CARTAO_CORP_EMISSOR` (`EMISSOR_ID`),
  KEY `IX_CARTAO_CORP_DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Cartoes de credito corporativos (a pagar)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_fatura`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_fatura` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CARTAO_ID` int(11) NOT NULL,
  `COMPETENCIA` char(7) NOT NULL COMMENT 'AAAA-MM do vencimento',
  `DATA_INICIO` date NOT NULL COMMENT 'Primeiro dia de compras da fatura',
  `DATA_FECHAMENTO` date NOT NULL,
  `DATA_VENCIMENTO` date NOT NULL,
  `SITUACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = aberta, F = fechada (paga / paga em parte vem do titulo)',
  `TITULO_ID` int(11) DEFAULT NULL COMMENT 'Titulo da fatura (ct_pagar) gerado no fechamento',
  `GRUPO` int(11) DEFAULT NULL COMMENT 'Grupo do agrupamento (ct_pagar.AGRUP_ORIGEM do titulo da fatura)',
  `VALOR_TOTAL` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT 'Total no fechamento',
  `SALDO_LEVADO` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT 'Saldo nao pago levado para a fatura seguinte',
  `SALDO_TITULO_ID` int(11) DEFAULT NULL COMMENT 'Titulo do saldo (restante da baixa parcial)',
  `FECHADA_EM` datetime DEFAULT NULL,
  `FECHADA_POR` int(11) DEFAULT NULL,
  `CRIADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_FATURA_COMPETENCIA` (`CARTAO_ID`,`COMPETENCIA`),
  KEY `IX_CARTAO_FATURA_TITULO` (`TITULO_ID`),
  KEY `IX_CARTAO_FATURA_VENCIMENTO` (`DATA_VENCIMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Faturas do cartao corporativo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_fatura_item`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_fatura_item` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FATURA_ID` int(11) NOT NULL,
  `COMPRA_ID` int(11) DEFAULT NULL,
  `TITULO_ID` int(11) DEFAULT NULL COMMENT 'Titulo do ct_pagar (estorno/credito nao tem titulo)',
  `TIPO` varchar(10) NOT NULL COMMENT 'compra, parcela, encargo, tarifa, estorno, saldo',
  `ENCARGO` varchar(10) DEFAULT NULL COMMENT 'juros, iof, multa (so no tipo encargo)',
  `PARCELA` tinyint(3) NOT NULL DEFAULT '1',
  `PARCELAS` tinyint(3) NOT NULL DEFAULT '1',
  `DATA` date NOT NULL,
  `DESCRICAO` varchar(120) NOT NULL DEFAULT '',
  `VALOR` decimal(12,2) NOT NULL COMMENT 'Negativo no estorno/credito',
  `PORTADOR_ID` int(11) DEFAULT NULL,
  `PLANO_ID` int(11) DEFAULT NULL,
  `CENTRO_CUSTO_ID` int(11) DEFAULT NULL,
  `ORIGEM` char(1) NOT NULL DEFAULT 'M' COMMENT 'M = tela, N = titulo com o tipo de pagamento, A = arquivo da fatura, S = saldo da fatura anterior',
  `USUARIO_ID` int(11) DEFAULT NULL,
  `CRIADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_ITEM_TITULO` (`TITULO_ID`),
  KEY `IX_CARTAO_ITEM_FATURA` (`FATURA_ID`),
  KEY `IX_CARTAO_ITEM_COMPRA` (`COMPRA_ID`),
  KEY `IX_CARTAO_ITEM_PORTADOR` (`PORTADOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Itens da fatura do cartao corporativo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_mvtos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_mvtos` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `CARTAO` int(10) NOT NULL DEFAULT '0',
  `PARCELA` int(10) NOT NULL DEFAULT '0',
  `VALOR_BRUTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_LIQ` decimal(16,7) DEFAULT NULL,
  `JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_LANCAMENTO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_CREDITO` date NOT NULL DEFAULT '0000-00-00',
  `HISTORICO` blob,
  `BAIXADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não baixado; S = Baixado',
  `COD_ANTECIPACAO` int(10) NOT NULL DEFAULT '0',
  `MVTO_DIN` int(10) NOT NULL DEFAULT '0',
  `MVTO_JUR` int(10) NOT NULL DEFAULT '0',
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `DOC_CARTAO` varchar(20) DEFAULT NULL COMMENT 'NSU do cartão',
  `CONTROLE_CARTAO` varchar(50) DEFAULT NULL COMMENT 'Número do controle do cartão',
  `ID_VENDA` int(11) DEFAULT '0' COMMENT 'Identificação da venda',
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `AUTORIZACAO_CARTAO` varchar(20) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `CLIENTE` (`CLIENTE`),
  KEY `CONTA` (`CONTA`),
  KEY `DATA_LANCAMENTO` (`DATA_LANCAMENTO`) USING BTREE,
  KEY `DATA_CREDITO` (`DATA_CREDITO`) USING BTREE,
  KEY `COD_ANTECIPACAO` (`COD_ANTECIPACAO`) USING BTREE,
  KEY `MOVIMENTOS` (`MVTO_DIN`,`MVTO_JUR`) USING BTREE,
  KEY `BAIXADO` (`BAIXADO`),
  KEY `PARCELA` (`PARCELA`),
  KEY `CARTAO` (`CARTAO`),
  KEY `DOC_CARTAO` (`DOC_CARTAO`),
  KEY `AUTORIZACAO_CARTAO` (`AUTORIZACAO_CARTAO`),
  KEY `CODIGO` (`CODIGO`),
  CONSTRAINT `cartao_mvtos_ibfk_1` FOREIGN KEY (`CONTA`) REFERENCES `ct_mvto` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Movimentos de cartôes de crédito';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cartao_portador`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cartao_portador` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CARTAO_ID` int(11) NOT NULL,
  `COLABORADOR_ID` int(11) NOT NULL COMMENT 'publico.cad_vend',
  `TITULAR` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = titular, N = adicional',
  `FINAL` char(4) NOT NULL DEFAULT '',
  `LIMITE` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '0 = sem limite proprio (vale o do cartao)',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_PORTADOR` (`CARTAO_ID`,`COLABORADOR_ID`),
  KEY `IX_CARTAO_PORTADOR_COLAB` (`COLABORADOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Portadores (titular e adicionais) do cartao corporativo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `che_emit`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `che_emit` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0',
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `NUM_CHEQUE` varchar(10) NOT NULL DEFAULT '',
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date NOT NULL DEFAULT '0000-00-00',
  `HISTORICO` blob,
  `SITUACAO` char(1) NOT NULL DEFAULT 'A',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_BAIXA` date NOT NULL DEFAULT '0000-00-00',
  `CHAVE_MVTO` int(10) NOT NULL DEFAULT '0',
  `USADO_CT_PAGAR` char(1) NOT NULL DEFAULT 'N',
  `CONTA_DESCONTO` int(10) NOT NULL DEFAULT '0',
  `DATA_DESCONTO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_TALAO` date NOT NULL DEFAULT '0000-00-00',
  `MVTO_PAGAR` int(10) NOT NULL DEFAULT '0',
  `ALINEA` tinyint(2) NOT NULL DEFAULT '0',
  `DATA_ULT_DEVOL` date NOT NULL DEFAULT '0000-00-00',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `LIG_ID_CENTROCUSTO` int(11) DEFAULT NULL COMMENT 'Codigo ID do centro de custo',
  PRIMARY KEY (`CODIGO`),
  KEY `CLIENTE` (`CLIENTE`),
  KEY `CONTA` (`CONTA`),
  KEY `CHAVE_MVTO` (`CHAVE_MVTO`),
  KEY `NUM_CHEQUE` (`NUM_CHEQUE`),
  KEY `SITUACAO` (`SITUACAO`),
  KEY `FORNECEDOR` (`FORNECEDOR`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`) USING BTREE,
  KEY `DATA_BAIXA` (`DATA_BAIXA`) USING BTREE,
  KEY `DATA_DESCONTO` (`DATA_DESCONTO`) USING BTREE,
  KEY `CONTA_DESCONTO` (`CONTA_DESCONTO`) USING BTREE,
  KEY `DATA_ULT_DEVOL` (`DATA_ULT_DEVOL`) USING BTREE,
  KEY `VENCIMENTO` (`VENCIMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Cheques Emitidos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cheques`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cheques` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `NUM_CHEQUE` varchar(20) NOT NULL DEFAULT '',
  `BANCO` char(5) NOT NULL DEFAULT '000-0',
  `AGENCIA` varchar(10) NOT NULL DEFAULT '',
  `CONTA` varchar(20) NOT NULL DEFAULT '',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date NOT NULL DEFAULT '0000-00-00',
  `EMITENTE` varchar(100) NOT NULL DEFAULT '',
  `HISTORICO` text,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `FORNEC_PAGO` int(10) NOT NULL DEFAULT '0',
  `CONTA_DEPOSITO` int(10) NOT NULL DEFAULT '0',
  `CONTA_DESCONTO` int(10) NOT NULL DEFAULT '0',
  `DATA_BAIXA` date NOT NULL DEFAULT '0000-00-00',
  `CONTA_ORIGEM` int(10) NOT NULL DEFAULT '0',
  `CONTA_DESTINO` int(10) NOT NULL DEFAULT '0',
  `CHAVE_MVTO` int(10) NOT NULL DEFAULT '0',
  `RECEB_SUBST` bigint(10) NOT NULL DEFAULT '0',
  `PGTO_SUBST` bigint(10) NOT NULL DEFAULT '0',
  `SITUACAO` enum('C','D','P','T','S','X') NOT NULL DEFAULT 'C' COMMENT 'C = Em Carteira; D = Depositado; P = Utilizado em pagamento; T = Descontado; S = Substituído por novo Recebimento; X = Bloqueado no Caixa',
  `ALINEA` bigint(2) NOT NULL DEFAULT '0' COMMENT 'Código Fixo da Tabela de Alíneas de Devolução de Cheques',
  `DATA_ULT_DEVOL` date NOT NULL DEFAULT '0000-00-00',
  `COD_DESC_JUROS` int(10) NOT NULL DEFAULT '0',
  `COD_CAIXA` int(10) NOT NULL DEFAULT '0',
  `COD_TROCA` int(10) NOT NULL DEFAULT '0',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `FILIAL_DEPOSITO` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `NUM_CHEQUE` (`NUM_CHEQUE`),
  KEY `EMITENTE` (`EMITENTE`),
  KEY `CLIENTE` (`CLIENTE`),
  KEY `VENCIMENTO` (`VENCIMENTO`),
  KEY `SITUACAO` (`SITUACAO`),
  KEY `FORNEC_PAGO` (`FORNEC_PAGO`),
  KEY `CONTA_DEPOSITO` (`CONTA_DEPOSITO`),
  KEY `CONTA_DESCONTO` (`CONTA_DESCONTO`),
  KEY `CONTA` (`CONTA`),
  KEY `VALOR` (`VALOR`),
  KEY `ALINEA` (`ALINEA`),
  KEY `CHAVE_MVTO` (`CHAVE_MVTO`),
  KEY `CONTA_DESTINO` (`CONTA_DESTINO`),
  KEY `CONTA_ORIGEM` (`CONTA_ORIGEM`),
  KEY `DATA_BAIXA` (`DATA_BAIXA`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`),
  KEY `IDX_CHEQUES_COD_CAIXA` (`COD_CAIXA`),
  KEY `IDX_CHEQUES_BANCO` (`BANCO`),
  KEY `IDX_CHEQUES_AGENCIA_NUMERO` (`AGENCIA`,`NUM_CHEQUE`),
  KEY `IDX_CHEQUES_FILIAL_DEPOSITO` (`FILIAL_DEPOSITO`),
  KEY `IDX_CHEQUES_RECEB_SUBST` (`RECEB_SUBST`),
  KEY `IDX_CHEQUES_PGTO_SUBST` (`PGTO_SUBST`),
  CONSTRAINT `cheques_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `modelo_publico`.`cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Cheques Recebidos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cheques_temporarios`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cheques_temporarios` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `BANCO` char(5) NOT NULL DEFAULT '',
  `AGENCIA` varchar(10) NOT NULL DEFAULT '',
  `CONTA` varchar(20) NOT NULL DEFAULT '',
  `NUMERO_CHEQUE` varchar(20) NOT NULL DEFAULT '',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date NOT NULL DEFAULT '0000-00-00',
  `EMITENTE` varchar(100) NOT NULL DEFAULT '',
  `RECEBIMENTOS_CHEQUES_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cobranca_conta_receber`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cobranca_conta_receber` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CONTA_RECEBER_ID` int(10) NOT NULL DEFAULT '0',
  `ENVIO_ID` int(10) NOT NULL DEFAULT '0',
  `MENSAGEM` text,
  `DATA_ENVIADO` datetime DEFAULT NULL,
  `DATA_CADASTRO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `CARTA_COBRANCA_ID` int(10) DEFAULT '0',
  `DESCRICAO_PARAMETRO_COBRANCA` text NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `idx_cobranca_conta_receber_conta_receber_id` (`CONTA_RECEBER_ID`),
  KEY `IDX_COBRANCA_CONTA_RECEBER_CARTA` (`CARTA_COBRANCA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cobranca_convenio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cobranca_convenio` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `TIPO_RECEBIMENTO_ID` int(10) NOT NULL COMMENT 'tip_rece.CODIGO',
  `BANCO` char(3) NOT NULL DEFAULT '756' COMMENT 'Perfil do banco (756 = Sicoob)',
  `CANAL` varchar(10) NOT NULL DEFAULT 'API' COMMENT 'API, CNAB240 ou CNAB400',
  `AMBIENTE` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = produção; T = testes (sandbox do banco)',
  `NUMERO_CLIENTE` varchar(20) NOT NULL DEFAULT '' COMMENT 'Código do beneficiário no banco (Sicoob: numeroCliente; no desktop, tip_rece.CEDENTE)',
  `MODALIDADE` smallint(4) NOT NULL DEFAULT '1' COMMENT 'Modalidade/carteira no banco (Sicoob: 1 = simples com registro)',
  `CONTA_CORRENTE` varchar(20) NOT NULL DEFAULT '' COMMENT 'Conta corrente do contrato (só dígitos, sem o DV quando o banco pedir)',
  `REGISTRO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = automático (todo título novo do tipo); M = manual (pelo usuário)',
  `REGISTRAR_A_PARTIR_DE` date DEFAULT NULL COMMENT 'Registro automático só de títulos lançados a partir desta data (os anteriores já foram registrados por remessa)',
  `PIX` char(1) NOT NULL DEFAULT 'S' COMMENT 'S = boleto com Pix (híbrido)',
  `ENVIAR_PDF` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = pedir o PDF do banco no registro (senão o SAX Web desenha o boleto)',
  `CERTIFICADO_ORIGEM` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = certificado próprio do convênio; D = o da empresa enviado no Manifesto do destinatário',
  `CLIENT_ID_CIFRADO` text COMMENT 'client_id do aplicativo no portal do banco (cifrado)',
  `CERTIFICADO_CIFRADO` mediumtext COMMENT 'Certificado A1 (.pfx) cifrado',
  `CERTIFICADO_SENHA_CIFRADA` text COMMENT 'Senha do .pfx cifrada',
  `CERTIFICADO_TITULAR` varchar(150) NOT NULL DEFAULT '',
  `CERTIFICADO_DOCUMENTO` varchar(14) NOT NULL DEFAULT '' COMMENT 'CNPJ/CPF lido do certificado',
  `CERTIFICADO_VALIDADE` datetime DEFAULT NULL,
  `WEBHOOK_CHAVE` varchar(64) DEFAULT NULL COMMENT 'Chave secreta do endereço do webhook (identifica o convênio)',
  `WEBHOOK_ID` varchar(40) NOT NULL DEFAULT '' COMMENT 'Identificação do webhook no banco',
  `WEBHOOK_SITUACAO` varchar(30) NOT NULL DEFAULT '' COMMENT 'Última situação informada pelo banco',
  `CONFERIDO_ATE` date DEFAULT NULL COMMENT 'Movimentações do banco já lidas até esta data',
  `ULTIMA_CONFERENCIA` datetime DEFAULT NULL,
  `ULTIMO_TESTE` datetime DEFAULT NULL,
  `ULTIMA_MENSAGEM` varchar(500) NOT NULL DEFAULT '' COMMENT 'Resultado do último teste ou conferência',
  `ATIVO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = em uso (o tipo de recebimento passa a ter COBRANCA_SAXWEB = S)',
  `CRIADO_EM` datetime DEFAULT NULL,
  `CRIADO_POR` int(10) NOT NULL DEFAULT '0',
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `ATUALIZADO_POR` int(10) NOT NULL DEFAULT '0',
  `LAYOUT_ARQUIVO` varchar(3) NOT NULL DEFAULT '' COMMENT 'Versão do layout no header de arquivo (vazio = a do perfil do banco)',
  `LAYOUT_LOTE` varchar(3) NOT NULL DEFAULT '' COMMENT 'Versão do layout no header de lote (vazio = a do perfil do banco)',
  `ARQUIVO_TESTE` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = remessa de teste (homologação no banco)',
  `USUARIO_API_CIFRADO` text COMMENT 'Usuário do cooperado na API do banco (cifrado; Cresol)',
  `SENHA_API_CIFRADA` text COMMENT 'Senha do cooperado na API do banco (cifrada; Cresol)',
  `CLIENT_SECRET_CIFRADO` text COMMENT 'client_secret do aplicativo no portal do banco (cifrado; Itaú e Inter)',
  `CERTIFICADO_CHAVE_CIFRADA` text COMMENT 'Chave privada do certificado .crt + .key (cifrada; Itaú e Inter)',
  `CHAVE_PIX` varchar(77) NOT NULL DEFAULT '' COMMENT 'Chave Pix do beneficiário para o QR Code do boleto (Itaú)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COBRANCA_CONVENIO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  UNIQUE KEY `UK_COBRANCA_CONVENIO_WEBHOOK` (`WEBHOOK_CHAVE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: convênio de cobrança registrada do tipo de recebimento';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cobranca_evento`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cobranca_evento` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` int(11) NOT NULL,
  `COBRANCA_TITULO_ID` int(11) NOT NULL DEFAULT '0',
  `CONTA_RECEBER_ID` int(10) NOT NULL DEFAULT '0',
  `CHAVE` varchar(120) NOT NULL COMMENT 'Identifica o evento no banco: o mesmo aviso nunca é processado duas vezes',
  `ORIGEM` varchar(12) NOT NULL COMMENT 'MOVIMENTACAO, WEBHOOK, RETORNO ou CONSULTA',
  `TIPO` varchar(12) NOT NULL COMMENT 'ENTRADA, LIQUIDACAO, BAIXA, ALTERACAO, PROTESTO, AVISO',
  `NOSSO_NUMERO` bigint(20) DEFAULT NULL,
  `DATA_OCORRENCIA` date DEFAULT NULL,
  `DATA_CREDITO` date DEFAULT NULL,
  `VALOR_PAGO` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VALOR_JUROS` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VALOR_DESCONTO` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VALOR_ABATIMENTO` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VALOR_TARIFA` decimal(15,2) NOT NULL DEFAULT '0.00',
  `CANAL` varchar(40) NOT NULL DEFAULT '' COMMENT 'Onde foi pago (caixa, compensação, Pix...) ou motivo da baixa',
  `SITUACAO` varchar(12) NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE, PROCESSADO, IGNORADO, ERRO',
  `MENSAGEM` varchar(500) NOT NULL DEFAULT '',
  `COD_BAIXA` int(10) NOT NULL DEFAULT '0',
  `DADOS` mediumtext COMMENT 'JSON recebido do banco',
  `CRIADO_EM` datetime DEFAULT NULL,
  `PROCESSADO_EM` datetime DEFAULT NULL,
  `RETORNO_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'cobranca_retorno.ID (ocorrência vinda de arquivo de retorno)',
  `OCORRENCIA` varchar(3) NOT NULL DEFAULT '' COMMENT 'Código da ocorrência no banco',
  `MOTIVOS` varchar(40) NOT NULL DEFAULT '' COMMENT 'Motivos da ocorrência, separados por vírgula',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COBRANCA_EVENTO_CHAVE` (`CONVENIO_ID`,`CHAVE`),
  KEY `IX_COBRANCA_EVENTO_SITUACAO` (`SITUACAO`),
  KEY `IX_COBRANCA_EVENTO_RECEBER` (`CONTA_RECEBER_ID`),
  KEY `IX_COBRANCA_EVENTO_TITULO` (`COBRANCA_TITULO_ID`),
  KEY `IX_COBRANCA_EVENTO_RETORNO` (`RETORNO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: ocorrências de cobrança informadas pelo banco';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cobranca_fila`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cobranca_fila` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` int(11) NOT NULL,
  `COBRANCA_TITULO_ID` int(11) NOT NULL DEFAULT '0',
  `CONTA_RECEBER_ID` int(10) NOT NULL DEFAULT '0',
  `OPERACAO` varchar(20) NOT NULL COMMENT 'REGISTRAR, ALTERAR ou BAIXAR',
  `DADOS` text COMMENT 'JSON com o que alterar (vencimento, valor, desconto...)',
  `SITUACAO` varchar(12) NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE, PROCESSANDO, FEITO, ERRO (desistiu), CANCELADO',
  `TENTATIVAS` smallint(4) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` varchar(500) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `CRIADO_EM` datetime DEFAULT NULL,
  `CONCLUIDO_EM` datetime DEFAULT NULL,
  `REMESSA_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'Remessa CNAB que levou o comando (canal CNAB)',
  PRIMARY KEY (`ID`),
  KEY `IX_COBRANCA_FILA_PENDENTE` (`SITUACAO`,`PROXIMA_TENTATIVA`),
  KEY `IX_COBRANCA_FILA_RECEBER` (`CONTA_RECEBER_ID`),
  KEY `IX_COBRANCA_FILA_TITULO` (`COBRANCA_TITULO_ID`),
  KEY `IX_COBRANCA_FILA_REMESSA` (`REMESSA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: comandos de cobrança a enviar ao banco';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cobranca_remessa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cobranca_remessa` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` int(11) NOT NULL,
  `NSA` int(11) NOT NULL COMMENT 'Número sequencial do arquivo (tip_rece.SEQ_REMESSA, o mesmo do desktop)',
  `NOME_ARQUIVO` varchar(60) NOT NULL DEFAULT '',
  `SITUACAO` varchar(12) NOT NULL DEFAULT 'GERADA' COMMENT 'GERADA, BAIXADA (arquivo baixado para enviar ao banco), DESCARTADA',
  `QTD_TITULOS` int(11) NOT NULL DEFAULT '0',
  `QTD_REGISTROS` int(11) NOT NULL DEFAULT '0',
  `VALOR_TOTAL` decimal(15,2) NOT NULL DEFAULT '0.00',
  `CONTEUDO` mediumtext,
  `HASH` char(64) NOT NULL DEFAULT '',
  `GERADA_EM` datetime DEFAULT NULL,
  `GERADA_POR` int(10) NOT NULL DEFAULT '0',
  `BAIXADA_EM` datetime DEFAULT NULL,
  `BAIXADA_POR` int(10) NOT NULL DEFAULT '0',
  `DESCARTADA_EM` datetime DEFAULT NULL,
  `DESCARTADA_POR` int(10) NOT NULL DEFAULT '0',
  `OBSERVACAO` varchar(500) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  KEY `IX_COBRANCA_REMESSA_CONVENIO` (`CONVENIO_ID`,`NSA`),
  KEY `IX_COBRANCA_REMESSA_SITUACAO` (`SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: arquivo de remessa CNAB da cobrança registrada';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cobranca_remessa_item`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cobranca_remessa_item` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `REMESSA_ID` int(11) NOT NULL,
  `FILA_ID` int(11) NOT NULL DEFAULT '0',
  `COBRANCA_TITULO_ID` int(11) NOT NULL DEFAULT '0',
  `CONTA_RECEBER_ID` int(10) NOT NULL DEFAULT '0',
  `MOVIMENTO` varchar(12) NOT NULL COMMENT 'ENTRADA, BAIXA, VENCIMENTO, VALOR',
  `NOSSO_NUMERO_TEXTO` varchar(25) NOT NULL DEFAULT '',
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_COBRANCA_REMESSA_ITEM_REMESSA` (`REMESSA_ID`),
  KEY `IX_COBRANCA_REMESSA_ITEM_RECEBER` (`CONTA_RECEBER_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: comandos de cada remessa CNAB da cobrança registrada';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cobranca_retorno`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cobranca_retorno` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` int(11) NOT NULL,
  `NOME_ARQUIVO` varchar(120) NOT NULL DEFAULT '',
  `HASH` char(64) NOT NULL,
  `NSA` int(11) NOT NULL DEFAULT '0',
  `DATA_GERACAO` date DEFAULT NULL,
  `QTD_OCORRENCIAS` int(11) NOT NULL DEFAULT '0',
  `QTD_BAIXADOS` int(11) NOT NULL DEFAULT '0',
  `QTD_REJEITADOS` int(11) NOT NULL DEFAULT '0',
  `QTD_IGNORADOS` int(11) NOT NULL DEFAULT '0',
  `VALOR_PAGO` decimal(15,2) NOT NULL DEFAULT '0.00',
  `RESUMO` text COMMENT 'JSON com a contagem por ocorrência',
  `CONTEUDO` mediumtext,
  `IMPORTADO_EM` datetime DEFAULT NULL,
  `IMPORTADO_POR` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COBRANCA_RETORNO_HASH` (`CONVENIO_ID`,`HASH`),
  KEY `IX_COBRANCA_RETORNO_DATA` (`IMPORTADO_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: arquivo de retorno CNAB da cobrança registrada';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cobranca_titulo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cobranca_titulo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` int(11) NOT NULL COMMENT 'cobranca_convenio.ID',
  `CONTA_RECEBER_ID` int(10) NOT NULL COMMENT 'ct_receb.CODIGO (sem chave estrangeira: o desktop pode excluir o título)',
  `NOSSO_NUMERO` bigint(20) DEFAULT NULL COMMENT 'Nosso número sem o dígito (como vai ao banco); nulo até o banco devolver, quando ele gera',
  `NOSSO_NUMERO_TEXTO` varchar(25) NOT NULL DEFAULT '' COMMENT 'Como fica em ct_receb.NUM_BLOQUETO (ex.: 0063296-6)',
  `SEU_NUMERO` varchar(18) NOT NULL DEFAULT '',
  `SITUACAO` varchar(12) NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE, REGISTRADO, REJEITADO, LIQUIDADO, BAIXADO',
  `ORIGEM` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = registro automático; M = pedido pelo usuário',
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date DEFAULT NULL,
  `LINHA_DIGITAVEL` varchar(60) NOT NULL DEFAULT '',
  `CODIGO_BARRAS` varchar(50) NOT NULL DEFAULT '',
  `PIX_COPIA_COLA` text,
  `MENSAGEM` varchar(500) NOT NULL DEFAULT '' COMMENT 'Última mensagem do banco (rejeição, erro de comunicação)',
  `PAGAMENTO_AVISADO` datetime DEFAULT NULL COMMENT 'Pagamento avisado pelo webhook, aguardando a conferência das movimentações',
  `REGISTRADO_EM` datetime DEFAULT NULL,
  `LIQUIDADO_EM` datetime DEFAULT NULL,
  `BAIXADO_EM` datetime DEFAULT NULL,
  `DATA_PAGAMENTO` date DEFAULT NULL,
  `VALOR_PAGO` decimal(15,2) DEFAULT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `CRIADO_EM` datetime DEFAULT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `REMESSA_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'Remessa CNAB em que a entrada foi enviada',
  `ID_BANCO` varchar(40) NOT NULL DEFAULT '' COMMENT 'Identificação do boleto no banco (Cresol: id do título na API)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COBRANCA_TITULO_NOSSO_NUMERO` (`CONVENIO_ID`,`NOSSO_NUMERO`),
  KEY `IX_COBRANCA_TITULO_RECEBER` (`CONTA_RECEBER_ID`),
  KEY `IX_COBRANCA_TITULO_SITUACAO` (`CONVENIO_ID`,`SITUACAO`),
  KEY `IX_COBRANCA_TITULO_ID_BANCO` (`CONVENIO_ID`,`ID_BANCO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: boleto de cobrança registrada no banco';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `conta_receber_pix`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `conta_receber_pix` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CONTA_RECEBER_ID` int(10) DEFAULT NULL COMMENT 'Titulo a receber; vazio ate o vinculo ser efetivado (ex.: PIX de orcamento)',
  `URL` text,
  `TRANSACTION_ID` text,
  `EMV` text,
  `BASE64` text,
  `PIX_TIPO` enum('BOLETO','COBRANCA') NOT NULL DEFAULT 'BOLETO' COMMENT 'BOLETO = PIX do boleto; COBRANCA = cobranca Pix gerada no Sicredi',
  `PIX_PROVEDOR` varchar(20) DEFAULT NULL,
  `PIX_ORIGEM` enum('RECEBER','ORCAMENTO') DEFAULT NULL,
  `PIX_ORCAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Orcamento (cad_orca.CODIGO) quando PIX_ORIGEM = ORCAMENTO',
  `PIX_TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'Tipo de recebimento (tip_rece.CODIGO) com os dados de acesso',
  `PIX_E2EID` varchar(40) DEFAULT NULL COMMENT 'EndToEndId do Pix recebido',
  `PIX_VALOR` decimal(10,2) DEFAULT NULL,
  `PIX_VALOR_PAGO` decimal(10,2) DEFAULT NULL,
  `PIX_STATUS` enum('ATIVA','CONCLUIDA','REMOVIDA_PELO_USUARIO_RECEBEDOR','REMOVIDA_PELO_PSP','EXPIRADA','ERRO') DEFAULT NULL,
  `PIX_EXPIRACAO_SEGUNDOS` int(10) DEFAULT NULL,
  `PIX_DATA_CRIACAO` datetime DEFAULT NULL,
  `PIX_DATA_EXPIRACAO` datetime DEFAULT NULL,
  `PIX_DATA_PAGAMENTO` datetime DEFAULT NULL,
  `PIX_DATA_ULTIMA_CONSULTA` datetime DEFAULT NULL,
  `PIX_DEVEDOR_DOCUMENTO` varchar(18) DEFAULT NULL,
  `PIX_DEVEDOR_NOME` varchar(100) DEFAULT NULL,
  `PIX_BAIXADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = o titulo ja foi baixado com este Pix',
  `PIX_DATA_BAIXA` datetime DEFAULT NULL,
  `PIX_MENSAGEM_ERRO` varchar(500) DEFAULT NULL,
  `PIX_USUARIO_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_CONTA_RECEBER_PIX_CONTA_RECEBER` (`CONTA_RECEBER_ID`),
  KEY `IDX_CRP_COBRANCA` (`PIX_TIPO`,`PIX_STATUS`,`PIX_TIPO_RECEBIMENTO_ID`),
  KEY `IDX_CRP_ORCAMENTO` (`PIX_ORIGEM`,`PIX_ORCAMENTO_ID`),
  KEY `IDX_CRP_TRANSACTION` (`TRANSACTION_ID`(40)),
  CONSTRAINT `FK_CONTA_RECEBER_PIX_CONTA_RECEBER` FOREIGN KEY (`CONTA_RECEBER_ID`) REFERENCES `ct_receb` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `conta_vendedor`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `conta_vendedor` (
  `VENDEDOR` int(10) NOT NULL DEFAULT '0',
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `PADRAO` char(1) NOT NULL DEFAULT 'N',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CONTAVENDEDOR` (`VENDEDOR`,`CONTA`) USING BTREE,
  KEY `VENDEDOR` (`VENDEDOR`),
  KEY `CONTA` (`CONTA`),
  KEY `PADRAO` (`PADRAO`),
  CONSTRAINT `conta_vendedor_ibfk_1` FOREIGN KEY (`VENDEDOR`) REFERENCES `modelo_publico`.`cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Relação de contas as quais o usuário tem acesso';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contas_cartoes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `contas_cartoes` (
  `CT_RECEB` int(10) NOT NULL DEFAULT '0',
  `CARTAO` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CONTASCARTOES` (`CT_RECEB`,`CARTAO`) USING BTREE,
  KEY `IDX_CONTAS_CARTOES` (`CARTAO`,`CODIGO`),
  KEY `CARTAO` (`CARTAO`),
  KEY `CT_RECEB` (`CT_RECEB`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Contas de cartôes de crédito';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contas_cheques`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `contas_cheques` (
  `CT_PAGAR_RECEB` int(10) NOT NULL DEFAULT '0',
  `CHEQ_EMIT_RECEB` int(10) NOT NULL DEFAULT '0',
  `PAGAR_RECEB` char(1) NOT NULL DEFAULT '',
  `EMIT_RECEB` char(1) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_BAIXA` int(10) unsigned NOT NULL DEFAULT '0' COMMENT 'Código da Baixa',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CONTASCHQUES` (`CT_PAGAR_RECEB`,`CHEQ_EMIT_RECEB`,`PAGAR_RECEB`,`EMIT_RECEB`,`COD_BAIXA`),
  KEY `CT_PAGAR_RECEB` (`CT_PAGAR_RECEB`),
  KEY `CHEQ_EMIT_RECEB` (`CHEQ_EMIT_RECEB`),
  KEY `PAGAR_RECEB` (`PAGAR_RECEB`),
  KEY `EMIT_RECEB` (`EMIT_RECEB`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Relação de contas pagas/recebidas com cheques';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contas_comis`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `contas_comis` (
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `COD_NF` int(10) NOT NULL DEFAULT '0',
  `VEND` int(10) NOT NULL DEFAULT '0',
  `ITEM` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PROJETO_ID` int(10) DEFAULT NULL,
  `CENTRO_CUSTO_ID` int(10) DEFAULT NULL,
  `ATIVIDADE_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CONTASCOMIS` (`CONTA`,`COD_NF`,`VEND`,`ITEM`,`PROJETO_ID`,`ATIVIDADE_ID`,`CENTRO_CUSTO_ID`),
  KEY `COD_NF` (`COD_NF`),
  KEY `VEND` (`VEND`),
  KEY `ITEM` (`ITEM`),
  KEY `IDX_CONTAS_COMIS_CHAVE` (`COD_NF`,`VEND`,`ITEM`),
  CONSTRAINT `contas_comis_ibfk_1` FOREIGN KEY (`COD_NF`) REFERENCES `modelo_principal`.`cad_nf` (`CODIGO`),
  CONSTRAINT `contas_comis_ibfk_2` FOREIGN KEY (`VEND`) REFERENCES `modelo_publico`.`cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Relação de contas a pagar e comissões';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contas_cred`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `contas_cred` (
  `CT_PAGAR_RECEB` int(10) NOT NULL DEFAULT '0',
  `CREDITO` int(10) NOT NULL DEFAULT '0',
  `PAGAR_RECEB` char(1) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_BAIXA` int(10) unsigned NOT NULL DEFAULT '0' COMMENT 'Código da Baixa',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CONTASCRED` (`CT_PAGAR_RECEB`,`CREDITO`,`PAGAR_RECEB`,`COD_BAIXA`),
  KEY `PAGAR_RECEB` (`PAGAR_RECEB`),
  KEY `IDX_CONTASCRED_CREDITO` (`CREDITO`,`PAGAR_RECEB`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Relação de Contas Pagas/Recebidas e seus Mvtos. de Contas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contas_cred_rateio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `contas_cred_rateio` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CONTAS_CRED_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'codigo ID da tabela contas_cred',
  `RATEIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'codigo ID da conta rateio',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'valor creditado',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='baixas por credito de contas com rateio';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contas_mvtos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `contas_mvtos` (
  `CT_PAGAR_RECEB` int(10) NOT NULL DEFAULT '0',
  `MVTO_CONTA` int(10) NOT NULL DEFAULT '0',
  `PAGAR_RECEB` char(1) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_BAIXA` int(10) unsigned NOT NULL DEFAULT '0' COMMENT 'Código da Baixa',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CONTASMVTOS` (`CT_PAGAR_RECEB`,`MVTO_CONTA`,`PAGAR_RECEB`,`COD_BAIXA`),
  KEY `PAGAR_RECEB` (`PAGAR_RECEB`),
  KEY `CT_PAGAR_RECEB` (`CT_PAGAR_RECEB`),
  KEY `MVTO_CONTA` (`MVTO_CONTA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Relação de Contas Pagas/Recebidas e seus Mvtos. de Contas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cred_clie`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cred_clie` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA` date NOT NULL DEFAULT '0000-00-00',
  `HISTORICO` blob NOT NULL,
  `CREDITO_DEBITO` char(1) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `NOTA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da nota',
  `CARAC_CREDITO` enum('N','E') NOT NULL DEFAULT 'N' COMMENT 'N=Normal, E=Especial',
  PRIMARY KEY (`CODIGO`),
  KEY `CLIENTE` (`CLIENTE`),
  KEY `DATA` (`DATA`),
  KEY `VALOR` (`VALOR`),
  KEY `CREDITO_DEBITO` (`CREDITO_DEBITO`),
  KEY `IDX_CRED_CLIE_NOTA` (`NOTA_ID`,`CLIENTE`),
  CONSTRAINT `cred_clie_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `modelo_publico`.`cad_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Créditos dos clientes';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `cred_forn`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `cred_forn` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA` date NOT NULL DEFAULT '0000-00-00',
  `HISTORICO` blob NOT NULL,
  `CREDITO_DEBITO` char(1) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `MOEDA_ID` int(10) DEFAULT NULL,
  `INDICE_MOEDA` decimal(7,4) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `FORNECEDOR` (`FORNECEDOR`),
  KEY `DATA` (`DATA`),
  KEY `VALOR` (`VALOR`),
  KEY `CREDITO_DEBITO` (`CREDITO_DEBITO`),
  KEY `fk_cred_forn_moeda_id` (`MOEDA_ID`),
  CONSTRAINT `cred_forn_ibfk_1` FOREIGN KEY (`FORNECEDOR`) REFERENCES `modelo_publico`.`cad_forn` (`CODIGO`),
  CONSTRAINT `fk_cred_forn_moeda_id` FOREIGN KEY (`MOEDA_ID`) REFERENCES `modelo_principal`.`moedas` (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Créditos de Fornecedores';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `credito_cliente_transacao_pgto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `credito_cliente_transacao_pgto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TRANSACAO_PGTO_ID` int(10) NOT NULL,
  `CREDITO_CLIENTE_ID` int(10) NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_CREDITO_CLIENTE_TRANSACAO` (`TRANSACAO_PGTO_ID`),
  KEY `FK_CRED_TRANS_PGTO_CLIENTE` (`CREDITO_CLIENTE_ID`),
  CONSTRAINT `FK_CREDITO_CLIENTE_TRANSACAO` FOREIGN KEY (`TRANSACAO_PGTO_ID`) REFERENCES `transacao_pgto` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_CRED_TRANS_PGTO_CLIENTE` FOREIGN KEY (`CREDITO_CLIENTE_ID`) REFERENCES `cred_clie` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `credito_fornec_transacao_pgto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `credito_fornec_transacao_pgto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TRANSACAO_PGTO_ID` int(10) NOT NULL,
  `CREDITO_FORNECEDOR_ID` int(10) NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_CREDITO_FORNE_TRANSACAO` (`TRANSACAO_PGTO_ID`),
  KEY `FK_CRED_TRANS_PGTO_FORNECE` (`CREDITO_FORNECEDOR_ID`),
  CONSTRAINT `FK_CREDITO_FORNE_TRANSACAO` FOREIGN KEY (`TRANSACAO_PGTO_ID`) REFERENCES `transacao_pgto` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_CRED_TRANS_PGTO_FORNECE` FOREIGN KEY (`CREDITO_FORNECEDOR_ID`) REFERENCES `cred_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_cartao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_cartao` (
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `CARTAO` int(10) NOT NULL DEFAULT '0',
  `NOME` varchar(40) NOT NULL DEFAULT '',
  `JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TIPO_CAR` enum('C','D') NOT NULL DEFAULT 'D' COMMENT 'C = Crédito; D = Débito',
  `TIPO_FIN` enum('','A','L') NOT NULL DEFAULT 'L' COMMENT 'A = Administradora do cartão; L = Loja',
  `TAXA_SERV` decimal(10,2) NOT NULL DEFAULT '0.00',
  `INTER_PARCELAS` int(10) NOT NULL DEFAULT '0',
  `VOUCHER` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `ATIVO` enum('S','N') DEFAULT 'S',
  `INTEGRAR_CONCILIADORA` enum('S','N') DEFAULT 'N',
  `PRODUTO_CONCILIADORA_ID` varchar(10) DEFAULT NULL,
  `MEIO_CAPTURA_CONCILIADORA_ID` varchar(10) DEFAULT NULL,
  `QTDE_PARCELAS` int(10) NOT NULL DEFAULT '1' COMMENT 'Qtde de parcelamento no cartao',
  `DESC_AVISTA` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Percentual desconto a vista',
  `PARCELA_INICIAL` int(10) NOT NULL DEFAULT '1' COMMENT 'Primeira parcela atendida pelo cartao (a vista = 1)',
  `PARCELA_FINAL` int(10) NOT NULL DEFAULT '1' COMMENT 'Ultima parcela atendida pelo cartao (a vista = 1)',
  `BANDEIRA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'ct_cartao_bandeira.ID 0 = sem bandeira (cartao generico)',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_CTCARTAO` (`CONTA`,`CARTAO`) USING BTREE,
  KEY `CONTA` (`CONTA`),
  KEY `CARTAO` (`CARTAO`),
  KEY `NOME` (`NOME`),
  KEY `TIPO_CAR` (`TIPO_CAR`),
  KEY `TIPO_FIN` (`TIPO_FIN`),
  KEY `VOUCHER` (`VOUCHER`),
  KEY `IDX_CT_CARTAO_BANDEIRA` (`BANDEIRA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Relação de cartões disponíveis por conta';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_cartao_bandeira`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_cartao_bandeira` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `REDE_ID` int(10) NOT NULL,
  `TIPO` char(2) NOT NULL COMMENT '01=Debito 02=Credito 03=Voucher 06=PIX/QR Code',
  `NOME` varchar(40) NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_REDE_TIPO_NOME` (`REDE_ID`,`TIPO`,`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Bandeiras de cartao por rede e tipo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_cartao_rede`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_cartao_rede` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(30) NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Redes (adquirentes) de cartao';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_mvto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_mvto` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `BANCO` char(5) NOT NULL DEFAULT '000-0',
  `AGENCIA` varchar(10) NOT NULL DEFAULT '',
  `CONTA` varchar(20) NOT NULL DEFAULT '',
  `TITULAR` varchar(100) NOT NULL DEFAULT '',
  `TIPO_CONTA` enum('B','C','F','T') NOT NULL DEFAULT 'B' COMMENT 'B = Bancária; C = Caixa; F = Financeiro; T = Transição',
  `SALDO_SISTEMA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `SALDO_CONCILIADO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `IMPRESSORA` int(10) NOT NULL DEFAULT '0',
  `SEXTO_OITAVO` char(1) NOT NULL DEFAULT 'S',
  `CONDENSADO` char(1) NOT NULL DEFAULT 'N',
  `NEGRITO` char(1) NOT NULL DEFAULT 'N',
  `CONFIGURACAO` blob,
  `VLR_AUT` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `LIMITE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ID_INTERNA` int(10) DEFAULT '0' COMMENT 'Código banco - Ledger',
  `ATIVA` char(1) NOT NULL DEFAULT 'S' COMMENT 'S= Ativo; N=Inativo',
  `CODIGOCARTEIRA` varchar(20) DEFAULT NULL,
  `TIPOCARTEIRA` enum('SR','RG') DEFAULT 'SR' COMMENT 'SR=SEM REGISTRO, RG=REGISTRADA',
  `LAYOUTRETORNOACBR` varchar(20) DEFAULT NULL,
  `LAYOUTIMPRESSAOACBR` varchar(50) DEFAULT NULL,
  `LAYOUTREMESSAACBR` varchar(20) DEFAULT NULL,
  `TIPODOCUMENTOACBR` varchar(10) DEFAULT NULL,
  `CODIGOCONVENIO` varchar(20) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `TEF` int(1) NOT NULL DEFAULT '0',
  `LIG_ID_CONTA_CONTABIL` int(11) NOT NULL DEFAULT '0' COMMENT 'Conta contabil vinculada a conta movimento',
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `LIG_ID_HISTORICO` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do historico padrao no recebimento',
  `LIG_ID_HISTORICO_PAGAR` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do historico padrao no pagamento',
  `GERAR_BI` enum('S','N') DEFAULT 'N',
  `PIX` enum('S','N') DEFAULT 'N' COMMENT 'Conta movimenta pix S/N',
  `ID_PLANOFINANCEIRO_PIX` int(10) NOT NULL DEFAULT '0',
  `ID_CENTROCUSTO_PIX` int(10) NOT NULL DEFAULT '0',
  `FORNECEDOR_CONCILIADORA_ID` int(10) DEFAULT NULL,
  `PLANO_FINANCEIR_CONCILIADORA_ID` int(10) DEFAULT NULL,
  `CENTRO_CUSTO_CONCILIADORA_ID` int(10) DEFAULT NULL,
  `TIPO_PAGAMENTO_CONCILIADORA_ID` int(10) DEFAULT NULL,
  `BANKID` varchar(10) DEFAULT NULL,
  `BRANCHID` varchar(10) DEFAULT NULL,
  `ACCTID` varchar(20) DEFAULT NULL,
  `NEXTOP_ID` int(10) DEFAULT NULL,
  `PLANO_ANTECIPA_CONCILIADORA_ID` int(10) DEFAULT NULL,
  `CENTRO_ANTECIPA_CONCILIADORA_ID` int(10) DEFAULT NULL,
  `PROJURIS_ID` text,
  `OPEN_FINANCE` tinyint(1) NOT NULL DEFAULT '0',
  `OPENFINANCE_HASH` varchar(255) DEFAULT NULL,
  `OPENFINANCE_ID` varchar(255) DEFAULT NULL,
  `OPENFINANCE_SINCRONIZADO_ATE` date DEFAULT NULL COMMENT 'Open Finance: extrato já lido até esta data (a próxima sincronização retoma daqui)',
  `OPENFINANCE_ULTIMA_SINC` datetime DEFAULT NULL COMMENT 'Open Finance: última sincronização',
  `OPENFINANCE_SITUACAO` char(1) DEFAULT NULL COMMENT 'Open Finance: O = ok, P = em andamento, E = erro',
  `OPENFINANCE_MENSAGEM` varchar(255) DEFAULT NULL COMMENT 'Open Finance: resultado da última sincronização',
  `OPENFINANCE_CONSENTIMENTO_ATE` date DEFAULT NULL COMMENT 'Open Finance: validade do consentimento informada pelo provedor',
  `OPENFINANCE_USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Open Finance: usuário avisado no sino (quem sincronizou por último)',
  PRIMARY KEY (`CODIGO`),
  KEY `FILIAL` (`FILIAL`),
  KEY `NOME` (`NOME`),
  KEY `TIPO_CONTA` (`TIPO_CONTA`),
  KEY `CONTA` (`CONTA`),
  KEY `BANCO` (`BANCO`),
  KEY `AGENCIA` (`AGENCIA`),
  KEY `TITULAR` (`TITULAR`),
  KEY `ID_INTERNA` (`ID_INTERNA`),
  KEY `IDX_CT_MVTO_PROJURIS` (`PROJURIS_ID`(20))
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Contas de movimentação';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_pagar`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_pagar` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `DOCUMENTO` varchar(30) NOT NULL DEFAULT '',
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0',
  `COMPRADOR` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date NOT NULL DEFAULT '0000-00-00',
  `HISTORICO` blob,
  `CENTRO_CUSTO` int(10) NOT NULL DEFAULT '0',
  `SERIE` int(10) NOT NULL DEFAULT '0',
  `DEPART` int(10) NOT NULL DEFAULT '0',
  `VALOR_PAGO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_PGTO` date NOT NULL DEFAULT '0000-00-00',
  `PARCIAL` char(1) NOT NULL DEFAULT 'N',
  `PERC_MULTA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PERC_JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_LANCAMENTO` date NOT NULL DEFAULT '0000-00-00',
  `DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CHAVE_MVTO` int(10) NOT NULL DEFAULT '0',
  `PARCELA` int(10) NOT NULL DEFAULT '0',
  `ACEITE` char(1) NOT NULL DEFAULT 'N',
  `TIPO_PAGAMENTO` int(10) NOT NULL DEFAULT '0',
  `COMPETENCIA` varchar(7) NOT NULL DEFAULT '',
  `IMPRESSO` char(1) NOT NULL DEFAULT 'N',
  `PROVISAO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `INADIMPLENCIA` date NOT NULL DEFAULT '0000-00-00',
  `AGRUP_ORIGEM` int(10) NOT NULL DEFAULT '0',
  `AGRUP_DESTINO` int(10) NOT NULL DEFAULT '0',
  `COD_CAIXA` int(10) NOT NULL DEFAULT '0',
  `ID_INTERNA` int(10) DEFAULT '0' COMMENT 'Código banco - Ledger',
  `PAGAMENTO_ANTECIPADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N=Não, S=Sim',
  `VALOR_MULTA` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor atualizado da multa',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ID_PROJETO` int(10) DEFAULT NULL COMMENT 'Codigo ID do projeto',
  `ID_ATIVIDADE` int(10) DEFAULT NULL COMMENT 'Codigo ID da atividade ligada ao projeto',
  `LIBERADO_PAGAMENTO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'A conta a pagar está liberada para pagamento. N=Não, S=Sim.',
  `ID_APONTAMENTO` int(10) NOT NULL DEFAULT '0' COMMENT 'ID do apontamento da produção no PCP',
  `REPASSE_FINANCEIRO_PROJETOS_ID` int(10) DEFAULT NULL,
  `indice_moeda` decimal(7,4) DEFAULT NULL,
  `VALOR_MOEDA_CONVERTIDO` decimal(15,4) DEFAULT NULL,
  `MOEDA_ID` int(10) DEFAULT NULL COMMENT 'FK da tabela moedas, identifica a unidade monetária do produto',
  `IMPORTACAO_ID` int(10) DEFAULT NULL,
  `FORNECEDOR_CREDITO_ID` int(10) DEFAULT NULL,
  `CREDITO_TRANSACAO` enum('S','N') DEFAULT 'N',
  `CONTA_RECEBER_SPLIT_ID` int(10) DEFAULT NULL,
  `APROVADOR_ID` int(10) DEFAULT NULL,
  `RECEB_VINCULADO_ID` int(10) DEFAULT '0' COMMENT 'Codigo ID do ct_receb vinculado a este pagamento',
  `LANCAMENTO_SUCATA_ID` int(10) DEFAULT NULL,
  `DATA_APROVACAO` datetime DEFAULT NULL COMMENT 'Data e hora da aprovação do pagamento (LIBERADO_PAGAMENTO = S)',
  PRIMARY KEY (`CODIGO`),
  KEY `FILIAL` (`FILIAL`),
  KEY `FORNECEDOR` (`FORNECEDOR`),
  KEY `COMPRADOR` (`COMPRADOR`),
  KEY `DOCUMENTO` (`DOCUMENTO`),
  KEY `CHAVE_MVTO` (`CHAVE_MVTO`),
  KEY `CENTRO_CUSTO` (`CENTRO_CUSTO`),
  KEY `DEPART` (`DEPART`),
  KEY `TIPO_PAGAMENTO` (`TIPO_PAGAMENTO`),
  KEY `VENCIMENTO` (`VENCIMENTO`),
  KEY `SERIE` (`SERIE`),
  KEY `DATA_PGTO` (`DATA_PGTO`),
  KEY `PARCIAL` (`PARCIAL`),
  KEY `DATA_LANCAMENTO` (`DATA_LANCAMENTO`),
  KEY `PARCELA` (`PARCELA`),
  KEY `COD_CAIXA` (`COD_CAIXA`),
  KEY `ID_INTERNA` (`ID_INTERNA`),
  KEY `PAGAMENTO_ANTECIPADO` (`PAGAMENTO_ANTECIPADO`),
  KEY `FK_CT_PAGAR_REPASSE` (`REPASSE_FINANCEIRO_PROJETOS_ID`),
  KEY `FG_CT_PAGAR_MOEDA` (`MOEDA_ID`),
  KEY `ID_PROJETO` (`ID_PROJETO`),
  KEY `ID_ATIVIDADE` (`ID_ATIVIDADE`),
  KEY `FK_CT_PAGAR_SUCATA` (`LANCAMENTO_SUCATA_ID`),
  KEY `IDX_CT_PAGAR_AGRUP_DESTINO` (`AGRUP_DESTINO`),
  KEY `IDX_CT_PAGAR_AGRUP_ORIGEM` (`AGRUP_ORIGEM`),
  KEY `IDX_CT_PAGAR_ID_APONTAMENTO` (`ID_APONTAMENTO`),
  CONSTRAINT `FG_CT_PAGAR_MOEDA` FOREIGN KEY (`MOEDA_ID`) REFERENCES `modelo_principal`.`moedas` (`ID`),
  CONSTRAINT `FK_CT_PAGAR_REPASSE` FOREIGN KEY (`REPASSE_FINANCEIRO_PROJETOS_ID`) REFERENCES `modelo_principal`.`repasse_financeiro_projetos` (`ID`) ON UPDATE CASCADE,
  CONSTRAINT `FK_CT_PAGAR_SUCATA` FOREIGN KEY (`LANCAMENTO_SUCATA_ID`) REFERENCES `modelo_principal`.`lancamento_sucata` (`ID`) ON UPDATE CASCADE,
  CONSTRAINT `ct_pagar_ibfk_1` FOREIGN KEY (`FILIAL`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`),
  CONSTRAINT `ct_pagar_ibfk_2` FOREIGN KEY (`FORNECEDOR`) REFERENCES `modelo_publico`.`cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Pagamentos';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8 */ ;
/*!50003 SET character_set_results = utf8 */ ;
/*!50003 SET collation_connection  = utf8_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS alcada_ct_pagar_bi */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `alcada_ct_pagar_bi` BEFORE INSERT ON `ct_pagar` FOR EACH ROW
BEGIN
  IF IFNULL(@alcada_motor, 0) = 0 AND NEW.VALOR_PAGO = 0 AND NEW.PROVISAO <> 'S' AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `modelo_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    SET NEW.LIBERADO_PAGAMENTO = 'N';
  END IF;
END */;;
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
/*!50032 DROP TRIGGER IF EXISTS alcada_ct_pagar_ai */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `alcada_ct_pagar_ai` AFTER INSERT ON `ct_pagar` FOR EACH ROW
BEGIN
  
  IF IFNULL(@alcada_motor, 0) = 0 AND NEW.VALOR_PAGO = 0 AND NEW.PROVISAO <> 'S' AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `modelo_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    INSERT IGNORE INTO `aprovacao_titulo` (`PAGAR_ID`, `FILIAL`, `SITUACAO`, `REABRIR`, `VALOR`, `FORNECEDOR`, `CRIADO_EM`, `ATUALIZADO_EM`)
    VALUES (NEW.CODIGO, NEW.FILIAL, 'A', 'S', NEW.VALOR, NEW.FORNECEDOR, NOW(), NOW());
  END IF;
END */;;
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
/*!50032 DROP TRIGGER IF EXISTS alcada_ct_pagar_bu */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `alcada_ct_pagar_bu` BEFORE UPDATE ON `ct_pagar` FOR EACH ROW
BEGIN
  DECLARE v_sit VARCHAR(2);
  DECLARE v_motor INT DEFAULT IFNULL(@alcada_motor, 0);
  DECLARE v_pg CHAR(2);
  SET v_sit = (SELECT `SITUACAO` FROM `aprovacao_titulo` WHERE `PAGAR_ID` = OLD.CODIGO);

  IF v_sit IS NULL AND OLD.PROVISAO = 'S' AND NEW.PROVISAO <> 'S' AND NEW.VALOR_PAGO = 0 AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `modelo_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    INSERT IGNORE INTO `aprovacao_titulo` (`PAGAR_ID`, `FILIAL`, `SITUACAO`, `REABRIR`, `VALOR`, `FORNECEDOR`, `CRIADO_EM`, `ATUALIZADO_EM`)
    VALUES (OLD.CODIGO, NEW.FILIAL, 'A', 'S', NEW.VALOR, NEW.FORNECEDOR, NOW(), NOW());
    SET NEW.LIBERADO_PAGAMENTO = 'N';
    SET v_sit = 'A';
  END IF;

  IF v_sit IS NOT NULL THEN
    IF NEW.AGRUP_DESTINO <> 0 AND OLD.AGRUP_DESTINO = 0 THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'X', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET v_sit = 'X';
    ELSEIF NEW.AGRUP_DESTINO = 0 AND OLD.AGRUP_DESTINO <> 0 AND v_sit = 'X' THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'A', `REABRIR` = 'S', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET NEW.LIBERADO_PAGAMENTO = 'N';
      SET v_sit = 'A';
    END IF;
  END IF;

  IF v_sit IS NOT NULL AND v_sit <> 'X' AND v_motor = 0 THEN
    IF OLD.VALOR_PAGO = 0 AND NEW.VALOR_PAGO = 0
       AND (NEW.VALOR <> OLD.VALOR OR NEW.FORNECEDOR <> OLD.FORNECEDOR OR NEW.CENTRO_CUSTO <> OLD.CENTRO_CUSTO
            OR NEW.DEPART <> OLD.DEPART OR IFNULL(NEW.ID_PROJETO, 0) <> IFNULL(OLD.ID_PROJETO, 0) OR NEW.FILIAL <> OLD.FILIAL) THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'A', `REABRIR` = 'S', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET NEW.LIBERADO_PAGAMENTO = 'N';
      SET v_sit = 'A';
    END IF;
    IF NEW.LIBERADO_PAGAMENTO = 'S' AND OLD.LIBERADO_PAGAMENTO <> 'S' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título com aprovação por alçada: a liberação é feita pela cadeia de aprovação.';
    END IF;
    IF v_sit <> 'AP' AND (NEW.VALOR_PAGO > OLD.VALOR_PAGO OR (NEW.COD_CAIXA <> OLD.COD_CAIXA AND NEW.COD_CAIXA <> 0)) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título aguardando aprovação por alçada: a baixa só é permitida depois da cadeia concluída.';
    END IF;
  END IF;

  
  
  
  SET v_pg = (SELECT `SITUACAO` FROM `pagamento_titulo` WHERE `PAGAR_ID` = OLD.CODIGO);
  IF v_pg IN ('RE', 'AG') AND IFNULL(@pagamento_retorno, 0) = 0 THEN
    IF NEW.VALOR_PAGO > OLD.VALOR_PAGO OR (NEW.COD_CAIXA <> OLD.COD_CAIXA AND NEW.COD_CAIXA <> 0) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título enviado ao banco para pagamento: a baixa vem do retorno do banco. Para pagar de outro jeito, cancele o envio em Financeiro > Pagamentos por remessa.';
    END IF;
    IF NEW.VALOR <> OLD.VALOR OR NEW.FORNECEDOR <> OLD.FORNECEDOR OR NEW.VENCIMENTO <> OLD.VENCIMENTO
       OR NEW.AGRUP_DESTINO <> OLD.AGRUP_DESTINO OR (NEW.LIBERADO_PAGAMENTO = 'N' AND OLD.LIBERADO_PAGAMENTO = 'S') THEN
      UPDATE `pagamento_titulo` SET `CANCELAR` = 'S', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
    END IF;
  END IF;
END */;;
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
/*!50032 DROP TRIGGER IF EXISTS pagamento_ct_pagar_bd */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `pagamento_ct_pagar_bd` BEFORE DELETE ON `ct_pagar` FOR EACH ROW
BEGIN
  IF (SELECT `SITUACAO` FROM `pagamento_titulo` WHERE `PAGAR_ID` = OLD.CODIGO) IN ('RE', 'AG') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título enviado ao banco para pagamento: cancele o envio em Financeiro > Pagamentos por remessa antes de excluir.';
  END IF;
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `ct_rateio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_rateio` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PAGAR_ID` int(10) NOT NULL DEFAULT '0',
  `PLANO_ID` int(10) NOT NULL DEFAULT '0',
  `CENTROCUSTO_ID` int(10) NOT NULL DEFAULT '0',
  `PROJETO_ID` int(10) NOT NULL DEFAULT '0',
  `ATIVIDADE_ID` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `PERCENTUAL` decimal(10,3) NOT NULL DEFAULT '0.000',
  `RECEBER_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'codigo ID do contas a receber',
  `PARCELA_PAGAR` int(10) NOT NULL DEFAULT '0' COMMENT 'numero da parcela',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'codigo ID do usuario',
  `ORDEM_COMPRA_ID` int(10) NOT NULL DEFAULT '0',
  `BASE_CALCULO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `FATURA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'codigo id da NF compra',
  `AGRUP_DESTINO` int(10) NOT NULL DEFAULT '0' COMMENT 'rateio destino no agrupamento (base)',
  `AGRUP_ORIGEM` int(10) NOT NULL DEFAULT '0' COMMENT 'rateio origem no agrupamento (que foi gerado da base)',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `IDX_CT_RATEIO_RECEBER_ID` (`RECEBER_ID`),
  KEY `IDX_CT_RATEIO_PAGAR_ID` (`PAGAR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Rateio do contas a Pagar/Receber';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_receb`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_receb` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `DOCUMENTO` varchar(50) NOT NULL DEFAULT '',
  `CLIENTE` int(10) NOT NULL DEFAULT '0',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date NOT NULL DEFAULT '0000-00-00',
  `TIPO_EQUIFAX` enum('0','1','2') NOT NULL DEFAULT '0' COMMENT '0 = Automático; 1 = Dado Positivo; 2 = Débito Pendente',
  `HISTORICO` blob,
  `CENTRO_CUSTO` int(10) NOT NULL DEFAULT '0',
  `SERIE` int(10) NOT NULL DEFAULT '0',
  `DEPART` int(10) NOT NULL DEFAULT '0',
  `VALOR_PAGO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_PGTO` date NOT NULL DEFAULT '0000-00-00',
  `TIPO_RECEBIMENTO` int(10) NOT NULL DEFAULT '0',
  `COMPETENCIA` varchar(7) NOT NULL DEFAULT '',
  `IMPRES_DUPLIC` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `IMPRESSO` char(1) NOT NULL DEFAULT 'N',
  `EM_REMESSA` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `PARCIAL` char(1) NOT NULL DEFAULT 'N',
  `VENDEDOR` int(10) DEFAULT NULL,
  `DATA_LANCAMENTO` date NOT NULL DEFAULT '0000-00-00',
  `DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `ACRESCIMO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CHAVE_MVTO` int(10) NOT NULL DEFAULT '0',
  `PARCELA` int(10) NOT NULL DEFAULT '0',
  `NUM_BLOQUETO` varchar(25) NOT NULL DEFAULT '',
  `DATA_DESCONTO` date NOT NULL DEFAULT '0000-00-00',
  `CONTA_DESCONTO` int(10) NOT NULL DEFAULT '0',
  `SITUACAO` char(1) NOT NULL DEFAULT '',
  `PROVISAO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `INADIMPLENCIA` date NOT NULL DEFAULT '0000-00-00',
  `CARTORIO` date NOT NULL DEFAULT '0000-00-00',
  `CAUCAO` date NOT NULL DEFAULT '0000-00-00',
  `AGRUP_ORIGEM` int(10) NOT NULL DEFAULT '0',
  `AGRUP_DESTINO` int(10) NOT NULL DEFAULT '0',
  `COD_CAIXA` int(10) NOT NULL DEFAULT '0',
  `COD_DESC_JUROS` int(10) NOT NULL DEFAULT '0',
  `OBS_PERDIDO` text,
  `BOX` int(10) NOT NULL DEFAULT '0',
  `DATA_ANTIGA` date NOT NULL DEFAULT '0000-00-00',
  `NOME_REMESSA` varchar(100) NOT NULL DEFAULT '',
  `DATA_PROTESTO_ENT` date NOT NULL DEFAULT '0000-00-00' COMMENT 'data envio para protesto',
  `DATA_PROTESTO_SAI` date NOT NULL DEFAULT '0000-00-00' COMMENT 'data da saida do protesto',
  `ID_INTERNA` int(10) DEFAULT '0' COMMENT 'Código banco - Ledger',
  `RECEBIMENTO_ANTECIPADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N=Não, S=Sim',
  `INSTRUCOES_BOLETO` text,
  `DATA_ATUALIZADA` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data atualizada para o pagamento da conta',
  `JUROS_ATUALIZADO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_MULTA` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor atualizado da multa',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ID_PROJETO` int(10) DEFAULT NULL COMMENT '''Codigo ID do projeto',
  `ID_ATIVIDADE` int(10) DEFAULT NULL COMMENT 'Codigo ID da atividade ligada ao projeto',
  `PROMESSADEPAGAMENTO` datetime DEFAULT NULL,
  `VALORDESCONTOPONTUALIDADE` decimal(10,2) DEFAULT NULL,
  `CARENCIADESCONTOPONTUALIDADE` int(11) DEFAULT NULL,
  `LINHA_DIGITAVEL` varchar(70) DEFAULT NULL,
  `PARCELA_ID` int(10) DEFAULT NULL COMMENT 'Codigo da parcela do contrato que originou o titulo a receber',
  `TIPO_CONDICAO_PARCELA_ID` int(10) DEFAULT NULL COMMENT 'Codigo do tipo da condicao de parcelamento do contrato que originou o titulo a receber',
  `INDICE_FINANCEIRO_ID` int(10) DEFAULT NULL,
  `CALCULO_INDICE_FINANCEIRO` enum('SIMPLES','CAPITALIZADO') DEFAULT 'SIMPLES',
  `VALOR_SEM_ATUALIZACAO` decimal(10,2) DEFAULT NULL,
  `NOTA_FISCAL_GERADA` int(11) DEFAULT NULL,
  `REPASSE_FINANCEIRO_PROJETOS_ID` int(10) DEFAULT NULL,
  `VALOR_HONORARIO_CONTRATADO` decimal(10,2) DEFAULT NULL,
  `VALOR_HONORARIO_DEVEDOR` decimal(10,2) DEFAULT NULL,
  `IMPORTACAO_ID` int(10) DEFAULT NULL,
  `RESPONSAVEL_FINANCEIRO_ID` int(10) DEFAULT NULL,
  `indice_moeda` decimal(7,4) DEFAULT NULL,
  `VALOR_MOEDA_CONVERTIDO` decimal(15,4) DEFAULT NULL,
  `MOEDA_ID` int(10) DEFAULT NULL COMMENT 'FK da tabela moedas, identifica a unidade monetária do produto',
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `MERCOS_ID` int(10) DEFAULT NULL,
  `DATA_ENVIO_BOLETO_EMAIL` datetime DEFAULT NULL,
  `VALOR_ORIGINAL` decimal(10,2) DEFAULT NULL,
  `BAIXAR_RECEBIMENTO_ANTECIPADO` enum('S','N') DEFAULT 'N',
  `CLIENTE_CREDITO_ID` int(10) DEFAULT NULL,
  `BYTE_GERACAO_BOLETO` enum('2','3','4','5','6','7','8','9') DEFAULT NULL,
  `DATA_REGISTRO_BOLETO_API` datetime DEFAULT NULL,
  `STATUS_ENVIO_EMAIL` varchar(10) DEFAULT NULL,
  `PARCELA_SERVICO_ORCAMENTO_ID` int(10) DEFAULT NULL,
  `CREDITO_TRANSACAO` enum('S','N') DEFAULT 'N',
  `CRESOL_ID` varchar(20) DEFAULT NULL,
  `BOLETO_API_ID` text,
  `BAIXADO_API` enum('S','N') DEFAULT 'N',
  `RTSOLUTION_ID` int(10) DEFAULT NULL,
  `RESPONSAVEL_ID` int(10) DEFAULT NULL,
  `LANCAMENTO_SUCATA_ID` int(10) DEFAULT NULL,
  `PROJURIS_ID` int(10) DEFAULT NULL,
  `PARCELA_PROJURIS_ID` int(10) DEFAULT NULL,
  `DATA_ULTIMA_COBRANCA` date DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `FILIAL` (`FILIAL`),
  KEY `TIPO_RECEBIMENTO` (`TIPO_RECEBIMENTO`),
  KEY `VENDEDOR` (`VENDEDOR`),
  KEY `DOCUMENTO` (`DOCUMENTO`),
  KEY `CHAVE_MVTO` (`CHAVE_MVTO`),
  KEY `DEPART` (`DEPART`),
  KEY `CLIENTE` (`CLIENTE`),
  KEY `VENCIMENTO` (`VENCIMENTO`),
  KEY `CENTRO_CUSTO` (`CENTRO_CUSTO`),
  KEY `NUM_BLOQUETO` (`NUM_BLOQUETO`),
  KEY `DATA_LANCAMENTO` (`DATA_LANCAMENTO`),
  KEY `PARCIAL` (`PARCIAL`),
  KEY `PARCELA` (`PARCELA`),
  KEY `SERIE` (`SERIE`),
  KEY `DATA_ATUALIZADA` (`DATA_ATUALIZADA`),
  KEY `RECEBIMENTO_ANTECIPADO` (`RECEBIMENTO_ANTECIPADO`),
  KEY `ID_INTERNA` (`ID_INTERNA`),
  KEY `PROTESTO` (`DATA_PROTESTO_ENT`,`DATA_PROTESTO_SAI`),
  KEY `DATA_ANTIGA` (`DATA_ANTIGA`),
  KEY `NOME_REMESSA` (`NOME_REMESSA`),
  KEY `AGRUP_DESTINO` (`AGRUP_DESTINO`),
  KEY `SITUACAO` (`SITUACAO`),
  KEY `DATA_DESCONTO` (`DATA_DESCONTO`),
  KEY `CONTA_DESCONTO` (`CONTA_DESCONTO`),
  KEY `CODIGOS_AUXILIARES` (`COD_CAIXA`,`COD_DESC_JUROS`) USING BTREE,
  KEY `VALORES` (`VALOR`,`VALOR_PAGO`,`DESCONTO`,`JUROS`,`ACRESCIMO`,`JUROS_ATUALIZADO`),
  KEY `FK_CT_RECEB_PAR_ORCA` (`PARCELA_ID`),
  KEY `FK_CT_RECEB_TIPO_CONDICAO_PARC` (`TIPO_CONDICAO_PARCELA_ID`),
  KEY `IDX_CODIGO` (`CODIGO`),
  KEY `FK_CT_RECEB_REPASSE` (`REPASSE_FINANCEIRO_PROJETOS_ID`),
  KEY `FK_RECEBER_RESP_FINANCEIRO` (`RESPONSAVEL_FINANCEIRO_ID`),
  KEY `FK_CT_RECEB_MOEDA` (`MOEDA_ID`),
  KEY `FK_CT_RECEB_PAR_SERVICO_ORCAMENTO` (`PARCELA_SERVICO_ORCAMENTO_ID`),
  KEY `ID_PROJETO` (`ID_PROJETO`),
  KEY `ID_ATIVIDADE` (`ID_ATIVIDADE`),
  KEY `RESPONSAVEL_ID` (`RESPONSAVEL_ID`),
  KEY `FK_CT_RECEBER_SUCATA` (`LANCAMENTO_SUCATA_ID`),
  KEY `IDX_CT_RECEB_DATA_PGTO` (`DATA_PGTO`),
  KEY `IDX_CT_RECEB_AGRUP_ORIGEM` (`AGRUP_ORIGEM`),
  CONSTRAINT `FK_CT_RECEBER_SUCATA` FOREIGN KEY (`LANCAMENTO_SUCATA_ID`) REFERENCES `modelo_principal`.`lancamento_sucata` (`ID`) ON UPDATE CASCADE,
  CONSTRAINT `FK_CT_RECEB_MOEDA` FOREIGN KEY (`MOEDA_ID`) REFERENCES `modelo_principal`.`moedas` (`ID`),
  CONSTRAINT `FK_CT_RECEB_PAR_ORCA` FOREIGN KEY (`PARCELA_ID`) REFERENCES `modelo_principal`.`par_orca` (`CODIGO`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `FK_CT_RECEB_PAR_SERVICO_ORCAMENTO` FOREIGN KEY (`PARCELA_SERVICO_ORCAMENTO_ID`) REFERENCES `modelo_principal`.`parcela_servico_orcamento` (`ID`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `FK_CT_RECEB_REPASSE` FOREIGN KEY (`REPASSE_FINANCEIRO_PROJETOS_ID`) REFERENCES `modelo_principal`.`repasse_financeiro_projetos` (`ID`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `FK_CT_RECEB_TIPO_CONDICAO_PARC` FOREIGN KEY (`TIPO_CONDICAO_PARCELA_ID`) REFERENCES `modelo_principal`.`tipo_condicao_parcela_orcamento` (`ID`),
  CONSTRAINT `FK_RECEBER_RESP_FINANCEIRO` FOREIGN KEY (`RESPONSAVEL_FINANCEIRO_ID`) REFERENCES `modelo_publico`.`cad_clie` (`CODIGO`),
  CONSTRAINT `ct_receb_ibfk_1` FOREIGN KEY (`FILIAL`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`),
  CONSTRAINT `ct_receb_ibfk_2` FOREIGN KEY (`TIPO_RECEBIMENTO`) REFERENCES `tip_rece` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Recebimentos';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = latin1 */ ;
/*!50003 SET character_set_results = latin1 */ ;
/*!50003 SET collation_connection  = latin1_swedish_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS log_inclusao_ct_receb */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `log_inclusao_ct_receb` AFTER INSERT ON modelo_financeiro.`ct_receb` FOR EACH ROW BEGIN

   insert into modelo_xlog.log (APELIDO, COMPUTADOR, ACAO, DATA, HORA, HISTORICO)      

   values   

   ('MYSQL', 'MYSQL', '1', current_date, current_time, 

    concat('INCLUSAO DO CONTAS A RECEBER (CT_RECEB)',

           ' CODIGO=', coalesce(new.CODIGO,''),

           ' DOCUMENTO=', coalesce(new.DOCUMENTO,''),

           ' VALOR=', coalesce(new.VALOR,''),           

           ' VALOR_PAGO=',coalesce(new.VALOR_PAGO,''),           

           ' DATA_LANCAMENTO=', coalesce(new.DATA_LANCAMENTO,''),                      

           ' VENCIMENTO=', coalesce(new.VENCIMENTO,''),           

           ' DATA_PGTO=',coalesce(new.DATA_PGTO,''),           

           ' NUM_BLOQUETO=',coalesce(new.NUM_BLOQUETO,''), 

           ' CHAVE_MVTO=', coalesce(new.CHAVE_MVTO,''),           

           ' LINHA_DIGITAVEL=', coalesce(new.LINHA_DIGITAVEL,''),

           ' NOME_REMESSA=', coalesce(new.NOME_REMESSA,''),
           
           ' EM_REMESSA=', coalesce(new.EM_REMESSA,''),
           
           ' DATA_REGISTRO_BOLETO_API=', coalesce(new.DATA_REGISTRO_BOLETO_API,''),           

           ' IMPRESSO=', coalesce(new.IMPRESSO,'')) 

    );  

END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = latin1 */ ;
/*!50003 SET character_set_results = latin1 */ ;
/*!50003 SET collation_connection  = latin1_swedish_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS log_alteracao_ct_receb */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `modelo_financeiro`.`log_alteracao_ct_receb`  
AFTER UPDATE ON `modelo_financeiro`.`ct_receb`
FOR EACH ROW 
BEGIN 
    INSERT INTO `modelo_xlog`.`log` (
        APELIDO, COMPUTADOR, ACAO, DATA, HORA, HISTORICO
    ) VALUES (
        'MYSQL', 'MYSQL', '2', 
        CURRENT_DATE, CURRENT_TIME, 
        CONCAT(
            'ALTERACAO DO CONTAS A RECEBER (CT_RECEB)',
            ' CODIGO. DE=', COALESCE(OLD.CODIGO,''), ' PARA=', COALESCE(NEW.CODIGO,''),
            ' DOCUMENTO. DE=', COALESCE(OLD.DOCUMENTO,''), ' PARA=', COALESCE(NEW.DOCUMENTO,''),
            ' VALOR. DE=', COALESCE(OLD.VALOR,''), ' PARA=', COALESCE(NEW.VALOR,''),
            ' VALOR_PAGO. DE=', COALESCE(OLD.VALOR_PAGO,''), ' PARA=', COALESCE(NEW.VALOR_PAGO,''),
            ' DATA_LANCAMENTO. DE=', COALESCE(OLD.DATA_LANCAMENTO,''), ' PARA=', COALESCE(NEW.DATA_LANCAMENTO,''),
            ' VENCIMENTO. DE=', COALESCE(OLD.VENCIMENTO,''), ' PARA=', COALESCE(NEW.VENCIMENTO,''),
            ' DATA_PGTO. DE=', COALESCE(OLD.DATA_PGTO,''), ' PARA=', COALESCE(NEW.DATA_PGTO,''),
            ' NUM_BLOQUETO. DE=', COALESCE(OLD.NUM_BLOQUETO,''), ' PARA=', COALESCE(NEW.NUM_BLOQUETO,''),
            ' CHAVE_MVTO. DE=', COALESCE(OLD.CHAVE_MVTO,''), ' PARA=', COALESCE(NEW.CHAVE_MVTO,''),
            ' LINHA_DIGITAVEL. DE=', COALESCE(OLD.LINHA_DIGITAVEL,''), ' PARA=', COALESCE(NEW.LINHA_DIGITAVEL,''),
            ' EM_REMESSA. DE=', COALESCE(OLD.EM_REMESSA,''), ' PARA=', COALESCE(NEW.EM_REMESSA,''),
            ' NOME_REMESSA. DE=', COALESCE(OLD.NOME_REMESSA,''), ' PARA=', COALESCE(NEW.NOME_REMESSA,''),
            ' DATA_REGISTRO_BOLETO_API. DE=', COALESCE(OLD.DATA_REGISTRO_BOLETO_API,''), ' PARA=', COALESCE(NEW.DATA_REGISTRO_BOLETO_API,''),
            ' IMPRESSO. DE=', COALESCE(OLD.IMPRESSO,''), ' PARA=', COALESCE(NEW.IMPRESSO,''),
			' BOLETO_API_ID. DE=', COALESCE(OLD.BOLETO_API_ID,''), ' PARA=', COALESCE(NEW.BOLETO_API_ID,'')
        )
    );
END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8mb4 */ ;
/*!50003 SET character_set_results = utf8mb4 */ ;
/*!50003 SET collation_connection  = utf8mb4_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS log_exclusao_ct_receb */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `log_exclusao_ct_receb` AFTER DELETE ON `ct_receb` FOR EACH ROW BEGIN

   insert into modelo_xlog.log (APELIDO, COMPUTADOR, ACAO, DATA, HORA, HISTORICO)      

   values   

   ('MYSQL', 'MYSQL', '3', current_date, current_time, 

    concat('EXCLUSAO DO CONTAS A RECEBER (CT_RECEB)',

           ' CODIGO=', coalesce(old.CODIGO,''),

           ' DOCUMENTO=', coalesce(old.DOCUMENTO,''),

           ' VALOR=', coalesce(old.VALOR,''),           

           ' VALOR_PAGO=',coalesce(old.VALOR_PAGO,''),           

           ' DATA_LANCAMENTO=', coalesce(old.DATA_LANCAMENTO,''),                      

           ' VENCIMENTO=', coalesce(old.VENCIMENTO,''),           

           ' DATA_PGTO=',coalesce(old.DATA_PGTO,''),           

           ' NUM_BLOQUETO=',coalesce(old.NUM_BLOQUETO,''), 

           ' CHAVE_MVTO=', coalesce(old.CHAVE_MVTO,''),           

           ' LINHA_DIGITAVEL=', coalesce(old.LINHA_DIGITAVEL,''),

           ' NOME_REMESSA=', coalesce(old.NOME_REMESSA,''),

           ' IMPRESSO=', coalesce(old.IMPRESSO,'')) 

    );  

END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `ct_receb_cartorio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_receb_cartorio` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CT_RECEB_ID` int(10) DEFAULT '0',
  `DATA_ENTRADA_CARTORIO` datetime DEFAULT NULL,
  `DATA_SAIDA_CARTORIO` datetime DEFAULT NULL,
  `DATA_ULTIMA_COBRANCA` datetime DEFAULT NULL,
  UNIQUE KEY `ID` (`ID`),
  KEY `CT_RECEB_ID` (`CT_RECEB_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_receb_envios`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_receb_envios` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CT_RECEB_ID` int(10) NOT NULL DEFAULT '0',
  `CARTA_COBRANCA_ID` int(10) DEFAULT '0',
  `DATA_ENVIO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_ENVIO` time NOT NULL DEFAULT '00:00:00',
  `TIPO` enum('WHATSAPP','EMAIL') NOT NULL DEFAULT 'WHATSAPP',
  `CONTATO` varchar(500) NOT NULL DEFAULT '0',
  `STATUS` enum('AGUARDANDO','ENVIADO') NOT NULL DEFAULT 'AGUARDANDO',
  `data_cadastro` date NOT NULL DEFAULT '0000-00-00',
  `hora_cadastro` time NOT NULL DEFAULT '00:00:00',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `CT_RECEB_ID` (`CT_RECEB_ID`) USING BTREE,
  KEY `IDX_CT_RECEB_ENVIOS_CARTA` (`CARTA_COBRANCA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_receb_increazy`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_receb_increazy` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CT_RECEB_ID` int(10) NOT NULL DEFAULT '0',
  `SLUG` varchar(20) NOT NULL DEFAULT '0',
  `NOME_LINK` varchar(200) NOT NULL DEFAULT '0',
  `SOLICITACAO_ID` bigint(20) DEFAULT '0',
  `NSU` varchar(20) DEFAULT NULL,
  `INSTALLMENTS` int(10) NOT NULL DEFAULT '0',
  `CART_ID` bigint(20) NOT NULL DEFAULT '0',
  `APP` varchar(50) NOT NULL DEFAULT '0',
  `URL` varchar(200) NOT NULL DEFAULT '0',
  `STATUS` enum('WAITING','SUCCESS','CANCELED') NOT NULL DEFAULT 'WAITING' COMMENT 'waiting -> aguardando o pagamento\r\nsuccess -> pago e capturado\r\ncanceled -> em caso de erro ou cancelamento',
  `METODO` enum('PIX','CREDITO','DEBITO','BOLETO','NENHUM') NOT NULL DEFAULT 'NENHUM',
  `CREATED_AT` datetime NOT NULL,
  `PARCELAS` int(10) NOT NULL DEFAULT '0',
  `METODO_TP_RECE` varchar(50) NOT NULL,
  `TIPO` enum('INCREAZY','BBPAY','NENHUM') DEFAULT 'NENHUM',
  `TEXTO_QRCODE` text,
  `TEXTO_ID` text,
  `LINHA_DIGITAVEL` text,
  `CODIGO_BARRAS` text,
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `CT_RECEB_ID` (`CT_RECEB_ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_receb_linkpagamento`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_receb_linkpagamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CT_RECEB_ID` int(10) NOT NULL DEFAULT '0',
  `SLUG` varchar(20) NOT NULL DEFAULT '0',
  `NOME_LINK` varchar(200) NOT NULL DEFAULT '0',
  `SOLICITACAO_ID` bigint(20) DEFAULT '0',
  `NSU` varchar(20) DEFAULT NULL,
  `INSTALLMENTS` int(10) NOT NULL DEFAULT '0',
  `CART_ID` bigint(20) NOT NULL DEFAULT '0',
  `APP` varchar(50) NOT NULL DEFAULT '0',
  `URL` varchar(200) NOT NULL DEFAULT '0',
  `STATUS` enum('WAITING','SUCCESS','CANCELED') NOT NULL DEFAULT 'WAITING' COMMENT 'waiting -> aguardando o pagamento\r\nsuccess -> pago e capturado\r\ncanceled -> em caso de erro ou cancelamento',
  `METODO` enum('PIX','CREDITO','DEBITO','BOLETO','NENHUM') NOT NULL DEFAULT 'NENHUM',
  `CREATED_AT` datetime NOT NULL,
  `PARCELAS` int(10) NOT NULL DEFAULT '0',
  `METODO_TP_RECE` varchar(50) NOT NULL,
  `TIPO` enum('INCREAZY','BBPAY','SICREDI','NENHUM') DEFAULT 'NENHUM',
  `TEXTO_QRCODE` text,
  `TEXTO_ID` text,
  `LINHA_DIGITAVEL` text,
  `CODIGO_BARRAS` text,
  `VALOR_LINK` decimal(10,2) DEFAULT NULL COMMENT 'Valor nominal da parcela paga pelo link (sem juros/desconto)',
  `VALOR_JUROS` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Total de juros informado, rateado proporcionalmente nas novas parcelas',
  `VALOR_DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Total de desconto informado, rateado proporcionalmente nas novas parcelas',
  `VALOR_COBRADO` decimal(10,2) DEFAULT NULL COMMENT 'Valor enviado ao gateway (parcela do link + juros - desconto rateados)',
  `DIAS_PRIMEIRO_VENCIMENTO` int(10) DEFAULT NULL,
  `INTERVALO_DIAS` int(10) DEFAULT NULL,
  `AGRUP_DESTINO` int(10) DEFAULT NULL COMMENT 'Codigo do agrupamento gerado na efetivacao',
  `DATA_EFETIVACAO` datetime DEFAULT NULL,
  `MENSAGEM_ERRO` varchar(500) DEFAULT NULL,
  `USUARIO_ID` int(10) DEFAULT NULL,
  `ORIGEM` enum('RECEBER','ORCAMENTO') NOT NULL DEFAULT 'RECEBER' COMMENT 'RECEBER = link de um titulo existente; ORCAMENTO = link gerado a partir de um orcamento/pedido',
  `ORCAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Codigo do cad_orca quando ORIGEM = ORCAMENTO',
  `AGRUPAMENTO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = link gerado para varios titulos com reagrupamento apos a confirmacao',
  `STATUS_AGRUPAMENTO` enum('NENHUM','PENDENTE','EFETIVADO','CANCELADO','ERRO') NOT NULL DEFAULT 'NENHUM',
  `PARCELA_FINAL` int(10) NOT NULL DEFAULT '1' COMMENT 'Ultima parcela atendida pelo cartao (a vista = 1)',
  `BANDEIRA` varchar(30) DEFAULT NULL COMMENT 'Bandeira do cartao informada pelo gateway no pagamento',
  `CARTAO_CONTA_ID` int(10) DEFAULT NULL COMMENT 'Conta do cartao escolhido pelo usuario quando o sistema nao define o cartao sozinho',
  `CARTAO_ITEM` int(10) DEFAULT NULL COMMENT 'Item (ct_cartao.CARTAO) do cartao escolhido pelo usuario',
  `PIX_ID` int(10) DEFAULT NULL COMMENT 'Cobranca Pix (conta_receber_pix.ID) quando o link e um PIX Sicredi',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `CT_RECEB_ID` (`CT_RECEB_ID`) USING BTREE,
  KEY `IDX_ORIGEM_ORCAMENTO` (`ORIGEM`,`ORCAMENTO_ID`),
  KEY `IDX_AGRUPAMENTO` (`AGRUPAMENTO`,`STATUS_AGRUPAMENTO`),
  KEY `IDX_LINKPAGAMENTO_PIX` (`PIX_ID`),
  CONSTRAINT `FK_LINKPAGAMENTO_PIX` FOREIGN KEY (`PIX_ID`) REFERENCES `conta_receber_pix` (`ID`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_receb_linkpagamento_parcela`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_receb_linkpagamento_parcela` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(10) NOT NULL,
  `TIPO` enum('LINK','RESTANTE') NOT NULL,
  `PARCELA` int(10) NOT NULL DEFAULT '1',
  `DOCUMENTO` varchar(50) NOT NULL DEFAULT '',
  `VALOR_NOMINAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor do novo titulo = nominal + juros - desconto',
  `VENCIMENTO` date NOT NULL,
  `COMPETENCIA` varchar(7) NOT NULL DEFAULT '',
  `CT_RECEB_ID_GERADO` int(10) DEFAULT NULL COMMENT 'Novo titulo criado na efetivacao',
  PRIMARY KEY (`ID`),
  KEY `IDX_LINK` (`LINK_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Nova composicao gerada apos a confirmacao do link';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_receb_linkpagamento_titulo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_receb_linkpagamento_titulo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(10) NOT NULL,
  `CT_RECEB_ID` int(10) NOT NULL,
  `VALOR_ORIGINAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  KEY `IDX_LINK` (`LINK_ID`),
  KEY `IDX_CT_RECEB` (`CT_RECEB_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Titulos originadores que compoem o link com agrupamento';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ct_receb_projuris`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ct_receb_projuris` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CONTA_RECEBER_ID` int(10) NOT NULL DEFAULT '0',
  `PROJURIS_ID` int(10) NOT NULL DEFAULT '0',
  `PARCELA_PROJURIS_ID` int(10) NOT NULL DEFAULT '0',
  `JSON` mediumtext COMMENT 'Titulo como veio do ProJuris (receita-despesa)',
  `DATA_BAIXA` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_CT_RECEB_PROJURIS_CONTA` (`CONTA_RECEBER_ID`),
  UNIQUE KEY `UNQ_CT_RECEB_PROJURIS_PARCELA` (`PROJURIS_ID`,`PARCELA_PROJURIS_ID`),
  KEY `FK_PROJURIS_CONTA_RECEBER` (`CONTA_RECEBER_ID`),
  CONSTRAINT `FK_PROJURIS_CONTA_RECEBER` FOREIGN KEY (`CONTA_RECEBER_ID`) REFERENCES `ct_receb` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `depos_cheques`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `depos_cheques` (
  `DEPOSITO` int(10) NOT NULL DEFAULT '0',
  `CHEQUE` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_DEPOSCHEQUES` (`DEPOSITO`,`CHEQUE`) USING BTREE,
  KEY `CHEQUE` (`CHEQUE`),
  KEY `DEPOSITO` (`DEPOSITO`),
  CONSTRAINT `depos_cheques_ibfk_2` FOREIGN KEY (`DEPOSITO`) REFERENCES `depositos` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Relação de cheques depositdos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `depositos`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `depositos` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_DEPOSITO` date NOT NULL DEFAULT '0000-00-00',
  `VALOR_TOTAL` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `PLANO_CONTA` int(10) DEFAULT '0',
  `HISTORICO` blob NOT NULL,
  `SITUACAO` enum('A','D') NOT NULL DEFAULT 'A' COMMENT 'A = Aberto; D = Depositado',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `LIG_ID_CENTROCUSTO` int(11) DEFAULT NULL COMMENT 'Codigo ID do centro de custo',
  PRIMARY KEY (`CODIGO`),
  KEY `FILIAL` (`FILIAL`),
  KEY `CONTA` (`CONTA`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`) USING BTREE,
  KEY `DATA_DEPOSITO` (`DATA_DEPOSITO`) USING BTREE,
  KEY `PLANO_CONTA` (`PLANO_CONTA`) USING BTREE,
  KEY `SITUACAO` (`SITUACAO`),
  KEY `IDX_DEPOSITOS_CENTRO` (`LIG_ID_CENTROCUSTO`),
  CONSTRAINT `depositos_ibfk_1` FOREIGN KEY (`FILIAL`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`),
  CONSTRAINT `depositos_ibfk_2` FOREIGN KEY (`CONTA`) REFERENCES `ct_mvto` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Deppósitos de cheques';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `desc_cheques`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `desc_cheques` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_DESCONTO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_EFETIVACAO` date NOT NULL DEFAULT '0000-00-00',
  `VALOR_DINHEIRO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_IOF` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_TARIFAS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CLIENTE` int(10) DEFAULT '0',
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `CONTA_ENTRADA` int(10) NOT NULL DEFAULT '0',
  `CONTA_JUROS` int(10) NOT NULL DEFAULT '0',
  `CONTA_IOF` int(10) NOT NULL DEFAULT '0',
  `CONTA_TARIFAS` int(10) NOT NULL DEFAULT '0',
  `MOVIMENTO` int(10) NOT NULL DEFAULT '0' COMMENT 'Só usando quando há entrada de Cheques',
  `PGTO_JUROS` int(10) NOT NULL DEFAULT '0',
  `PGTO_IOF` int(10) NOT NULL DEFAULT '0',
  `PGTO_TARIFAS` int(10) NOT NULL DEFAULT '0',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `FORNECEDOR` int(10) DEFAULT '0',
  `HISTORICO` varchar(255) NOT NULL DEFAULT '',
  `SITUACAO` enum('A','D') NOT NULL DEFAULT 'A' COMMENT 'A = Aberto; D = Descontado',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `LIG_ID_CENTROCUSTO` int(11) DEFAULT NULL COMMENT 'Codigo ID do centro de custo',
  `VALOR_JUROS` decimal(10,2) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `FILIAL` (`FILIAL`),
  KEY `CLIENTE` (`CLIENTE`),
  KEY `FORNECEDOR` (`FORNECEDOR`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`),
  KEY `DATA_DESCONTO` (`DATA_DESCONTO`),
  KEY `DATA_EFETIVACAO` (`DATA_EFETIVACAO`),
  KEY `VALORES` (`VALOR_DINHEIRO`,`VALOR_IOF`,`VALOR_TARIFAS`),
  KEY `CONTA` (`CONTA`),
  KEY `CONTA_ENTRADA` (`CONTA_ENTRADA`),
  KEY `MOVIMENTO` (`MOVIMENTO`),
  KEY `PAGAMENTOS` (`PGTO_JUROS`,`PGTO_IOF`,`PGTO_TARIFAS`),
  KEY `SITUACAO` (`SITUACAO`),
  KEY `IDX_DESC_CHEQUES_CENTRO` (`LIG_ID_CENTROCUSTO`),
  CONSTRAINT `desc_cheques_ibfk_1` FOREIGN KEY (`CLIENTE`) REFERENCES `modelo_publico`.`cad_clie` (`CODIGO`),
  CONSTRAINT `desc_cheques_ibfk_2` FOREIGN KEY (`FORNECEDOR`) REFERENCES `modelo_publico`.`cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Descontos de cheques';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `desc_duplic`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `desc_duplic` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_DESCONTO` date NOT NULL DEFAULT '0000-00-00',
  `DATA_EFETIVACAO` date NOT NULL DEFAULT '0000-00-00',
  `VALOR_DINHEIRO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_IOF` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_DOCUMENTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VALOR_CONTRATO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `CONTA_ENTRADA` int(10) NOT NULL DEFAULT '0',
  `CONTA_JUROS` int(10) NOT NULL DEFAULT '0',
  `CONTA_IOF` int(10) NOT NULL DEFAULT '0',
  `CONTA_DOCUMENTO` int(10) NOT NULL DEFAULT '0',
  `CONTA_CONTRATO` int(10) NOT NULL DEFAULT '0',
  `CENTRO_JUROS` int(10) NOT NULL DEFAULT '0',
  `CENTRO_IOF` int(10) NOT NULL DEFAULT '0',
  `PGTO_JUROS` int(10) NOT NULL DEFAULT '0',
  `PGTO_IOF` int(10) NOT NULL DEFAULT '0',
  `PGTO_CONTRATO` int(10) NOT NULL DEFAULT '0',
  `PGTO_DOCUMENTO` int(10) NOT NULL DEFAULT '0',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `FORNECEDOR` int(10) NOT NULL DEFAULT '0',
  `HISTORICO` varchar(255) NOT NULL DEFAULT '',
  `SITUACAO` enum('A','D') NOT NULL DEFAULT 'A' COMMENT 'A = Aberto; D = Descontado',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `LIG_ID_CENTROCUSTO` int(11) DEFAULT NULL COMMENT 'Codigo ID do centro de custo',
  PRIMARY KEY (`CODIGO`),
  KEY `CONTA` (`CONTA`),
  KEY `FILIAL` (`FILIAL`),
  KEY `FORNECEDOR` (`FORNECEDOR`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`),
  KEY `DATA_DESCONTO` (`DATA_DESCONTO`),
  KEY `DATA_EFETIVACAO` (`DATA_EFETIVACAO`),
  KEY `VALORES` (`VALOR_DINHEIRO`,`VALOR_IOF`,`VALOR_DOCUMENTO`,`VALOR_CONTRATO`),
  KEY `CONTAS` (`CONTA_ENTRADA`,`CONTA_JUROS`,`CONTA_IOF`,`CONTA_DOCUMENTO`,`CONTA_CONTRATO`),
  KEY `CENTRO_IOF` (`CENTRO_IOF`),
  KEY `PAGAMENTOS` (`PGTO_JUROS`,`PGTO_IOF`,`PGTO_CONTRATO`,`PGTO_DOCUMENTO`),
  CONSTRAINT `desc_duplic_ibfk_1` FOREIGN KEY (`CONTA`) REFERENCES `ct_mvto` (`CODIGO`),
  CONSTRAINT `desc_duplic_ibfk_2` FOREIGN KEY (`FILIAL`) REFERENCES `modelo_principal`.`empresas` (`FILIAL`),
  CONSTRAINT `desc_duplic_ibfk_3` FOREIGN KEY (`FORNECEDOR`) REFERENCES `modelo_publico`.`cad_forn` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Descontos de duplicatas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `despesas_viagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `despesas_viagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(200) DEFAULT NULL,
  `VALOR` decimal(20,2) DEFAULT '0.00',
  `ATIVO` enum('S','N') DEFAULT 'S',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dre_modelo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dre_modelo` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(150) NOT NULL,
  `DESCRICAO` text,
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `DATA_CADASTRO` datetime NOT NULL,
  `FILTRO_EMPRESAS` varchar(500) DEFAULT NULL COMMENT 'SAX Web: empresas (FILIAL) padrao no DRE Gerencial, separadas por virgula',
  `FILTRO_PROJETOS` varchar(1000) DEFAULT NULL COMMENT 'SAX Web: projetos (ID_PROJETO) padrao no DRE Gerencial, separados por virgula',
  `FILTRO_CENTROS_CUSTO` varchar(1000) DEFAULT NULL COMMENT 'SAX Web: centros de custo (CODIGO) padrao no DRE Gerencial, separados por virgula',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_DRE_MODELO_NOME` (`NOME`),
  KEY `IDX_DRE_MODELO_ATIVO` (`ATIVO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dre_modelo_bloco`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dre_modelo_bloco` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DRE_MODELO_ID` int(11) NOT NULL,
  `ORDEM` int(11) NOT NULL DEFAULT '1',
  `NOME` varchar(150) NOT NULL,
  `TIPO` varchar(20) NOT NULL COMMENT 'contas, variavel ou formula',
  `SINAL` char(1) NOT NULL DEFAULT '+',
  `DESTAQUE` char(1) NOT NULL DEFAULT 'N',
  `BASE_PERCENTUAL` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = base do % do DRE (receita líquida)',
  `VARIAVEL_ID` int(11) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_BLOCO_MODELO_ORDEM` (`DRE_MODELO_ID`,`ORDEM`),
  KEY `IDX_DRE_BLOCO_VARIAVEL` (`VARIAVEL_ID`),
  CONSTRAINT `FK_DRE_BLOCO_MODELO` FOREIGN KEY (`DRE_MODELO_ID`) REFERENCES `dre_modelo` (`CODIGO`) ON DELETE CASCADE,
  CONSTRAINT `FK_DRE_BLOCO_VARIAVEL` FOREIGN KEY (`VARIAVEL_ID`) REFERENCES `dre_variavel` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dre_modelo_bloco_conta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dre_modelo_bloco_conta` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `BLOCO_ID` int(11) NOT NULL,
  `PLANO_ID` int(11) NOT NULL COMMENT 'modelo_principal.plano_financeiro.CODIGO (outro banco: sem chave estrangeira, a API confere ao gravar)',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_BLOCO_PLANO` (`BLOCO_ID`,`PLANO_ID`),
  KEY `IDX_DRE_BLOCO_CONTA_PLANO` (`PLANO_ID`),
  CONSTRAINT `FK_DRE_BLOCO_CONTA_BLOCO` FOREIGN KEY (`BLOCO_ID`) REFERENCES `dre_modelo_bloco` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dre_modelo_bloco_formula`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dre_modelo_bloco_formula` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `BLOCO_ID` int(11) NOT NULL,
  `BLOCO_ORDEM` int(11) NOT NULL COMMENT 'Ordem do bloco referenciado no mesmo modelo',
  `OPERADOR` char(1) NOT NULL DEFAULT '+',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_FORMULA_BLOCO_ORDEM` (`BLOCO_ID`,`BLOCO_ORDEM`),
  KEY `IDX_DRE_BLOCO_FORMULA_BLOCO` (`BLOCO_ID`),
  CONSTRAINT `FK_DRE_BLOCO_FORMULA_BLOCO` FOREIGN KEY (`BLOCO_ID`) REFERENCES `dre_modelo_bloco` (`CODIGO`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dre_modelo_bloco_variavel`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dre_modelo_bloco_variavel` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `BLOCO_ID` int(11) NOT NULL,
  `VARIAVEL_ID` int(11) NOT NULL,
  `OPERADOR` char(1) NOT NULL DEFAULT '+' COMMENT '+ soma, - subtrai',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_BLOCO_VARIAVEL` (`BLOCO_ID`,`VARIAVEL_ID`),
  KEY `IDX_DRE_BLOCO_VARIAVEL_VARIAVEL` (`VARIAVEL_ID`),
  CONSTRAINT `FK_DRE_BLOCO_VARIAVEL_BLOCO` FOREIGN KEY (`BLOCO_ID`) REFERENCES `dre_modelo_bloco` (`CODIGO`) ON DELETE CASCADE,
  CONSTRAINT `FK_DRE_BLOCO_VARIAVEL_VARIAVEL` FOREIGN KEY (`VARIAVEL_ID`) REFERENCES `dre_variavel` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: variaveis de cada bloco dos modelos de DRE';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dre_variavel`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dre_variavel` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(100) NOT NULL,
  `IDENTIFICADOR` varchar(50) NOT NULL COMMENT 'Nome usado nas fórmulas (ex.: cmv)',
  `ORIGEM` char(1) NOT NULL DEFAULT 'D' COMMENT 'C = calculada pelo sistema (ex.: cmv), D = digitada no DRE',
  `CALCULO` varchar(20) DEFAULT NULL COMMENT 'Origem C: o que o sistema calcula (cmv, faturamento, frete)',
  `TRANSACOES_MODO` char(1) DEFAULT NULL COMMENT 'Origem C: B = transacoes com Gerar BI, L = lista da variavel (dre_variavel_transacao)',
  `DESCRICAO` text,
  `ATIVO` enum('S','N') NOT NULL DEFAULT 'S',
  `DATA_CADASTRO` datetime NOT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_VARIAVEL_IDENTIFICADOR` (`IDENTIFICADOR`),
  KEY `IDX_DRE_VARIAVEL_NOME` (`NOME`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dre_variavel_transacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dre_variavel_transacao` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `VARIAVEL_ID` int(11) NOT NULL,
  `FILIAL` int(11) NOT NULL COMMENT 'Empresa da transacao (principal.transacoes.FILIAL)',
  `TRANSACAO` int(11) NOT NULL COMMENT 'principal.transacoes.CODIGO',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_VARIAVEL_TRANSACAO` (`VARIAVEL_ID`,`FILIAL`,`TRANSACAO`),
  CONSTRAINT `FK_DRE_VARIAVEL_TRANSACAO_VARIAVEL` FOREIGN KEY (`VARIAVEL_ID`) REFERENCES `dre_variavel` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Transacoes escolhidas de cada variavel calculada do DRE (TRANSACOES_MODO = L)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dre_variavel_valor`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dre_variavel_valor` (
  `CODIGO` int(11) NOT NULL AUTO_INCREMENT,
  `DRE_MODELO_ID` int(11) NOT NULL,
  `VARIAVEL_ID` int(11) NOT NULL,
  `COMPETENCIA` char(7) NOT NULL COMMENT 'AAAA-MM',
  `FILIAL` int(11) NOT NULL DEFAULT '0' COMMENT 'Empresa do DRE, 0 = todas as empresas liberadas',
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `USUARIO_ID` int(11) NOT NULL DEFAULT '0',
  `DATA_ALTERACAO` datetime NOT NULL,
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_DRE_VALOR` (`DRE_MODELO_ID`,`VARIAVEL_ID`,`COMPETENCIA`,`FILIAL`),
  KEY `IDX_DRE_VALOR_VARIAVEL` (`VARIAVEL_ID`),
  CONSTRAINT `FK_DRE_VALOR_MODELO` FOREIGN KEY (`DRE_MODELO_ID`) REFERENCES `dre_modelo` (`CODIGO`) ON DELETE CASCADE,
  CONSTRAINT `FK_DRE_VALOR_VARIAVEL` FOREIGN KEY (`VARIAVEL_ID`) REFERENCES `dre_variavel` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: valores das variáveis digitadas no DRE Gerencial';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `ent_desc`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `ent_desc` (
  `COD_DESC` int(10) NOT NULL DEFAULT '0',
  `COD_CHEQUE` int(10) NOT NULL DEFAULT '0',
  `SEQ` int(10) NOT NULL DEFAULT '0',
  `BANCO` char(5) NOT NULL DEFAULT '0',
  `AGENCIA` varchar(10) NOT NULL DEFAULT '',
  `CONTA` varchar(20) NOT NULL DEFAULT '',
  `NUM_CHEQUE` varchar(10) NOT NULL DEFAULT '',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date NOT NULL DEFAULT '0000-00-00',
  `EMITENTE` varchar(50) NOT NULL DEFAULT '',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ENTDESC` (`COD_DESC`,`SEQ`) USING BTREE,
  KEY `NUM_CHEQUE` (`NUM_CHEQUE`),
  KEY `SEQ` (`SEQ`),
  KEY `BANCO` (`BANCO`),
  KEY `AGENCIA` (`AGENCIA`),
  KEY `CONTA` (`CONTA`),
  KEY `VENCIMENTO` (`VENCIMENTO`),
  KEY `EMITENTE` (`EMITENTE`),
  KEY `COD_CHEQUE` (`COD_CHEQUE`),
  KEY `IDX_ENT_DESC_CHEQUE` (`COD_CHEQUE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Entrada de descontos de cheques';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fech_contabeis`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `fech_contabeis` (
  `CODIGO` int(10) NOT NULL,
  `ABERTURA` datetime DEFAULT '0000-00-00 00:00:00',
  `FECHAMENTO` datetime DEFAULT '0000-00-00 00:00:00',
  `SITUACAO` enum('A','F') DEFAULT 'A',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `ABERTURA` (`ABERTURA`),
  KEY `FECHAMENTO` (`FECHAMENTO`),
  KEY `SITUACAO` (`SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `feriado_bancario`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `feriado_bancario` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `DATA` date NOT NULL,
  `DESCRICAO` varchar(100) NOT NULL DEFAULT '',
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT '0 = todas as empresas',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FERIADO_BANCARIO` (`DATA`,`FILIAL`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: feriados bancários locais (os nacionais são calculados)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `fluxo_caixa_previsto`;
/*!50001 DROP VIEW IF EXISTS `fluxo_caixa_previsto`*/;
SET @saved_cs_client     = @@character_set_client;
SET character_set_client = utf8;
/*!50001 CREATE VIEW `fluxo_caixa_previsto` AS SELECT 
 1 AS `EMPRESA`,
 1 AS `OPERACAO`,
 1 AS `DATA`,
 1 AS `TIPO`,
 1 AS `VALOR`*/;
SET character_set_client = @saved_cs_client;
DROP TABLE IF EXISTS `fluxo_caixa_realizado`;
/*!50001 DROP VIEW IF EXISTS `fluxo_caixa_realizado`*/;
SET @saved_cs_client     = @@character_set_client;
SET character_set_client = utf8;
/*!50001 CREATE VIEW `fluxo_caixa_realizado` AS SELECT 
 1 AS `EMPRESA`,
 1 AS `OPERACAO`,
 1 AS `DATA`,
 1 AS `TIPO`,
 1 AS `VALOR`*/;
SET character_set_client = @saved_cs_client;
DROP TABLE IF EXISTS `folha_ferias`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `folha_ferias` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ID_COLABORADOR` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do colaborador cad_vend.CODIGO',
  `DATA_AQUISICAO_INICIAL` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Periodo aquisitivo',
  `DATA_AQUISICAO_FINAL` date NOT NULL DEFAULT '0000-00-00',
  `DATA_LIMITE` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data limite para conceder as ferias',
  `DATA_FERIAS_INICIAL` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Periodo de gozo das ferias',
  `DATA_FERIAS_FINAL` date NOT NULL DEFAULT '0000-00-00',
  `DIAS_FERIAS` int(10) NOT NULL DEFAULT '0' COMMENT 'Numero dias que tirou ferias',
  `SITUACAO_FERIAS` enum('T','P','A','N') NOT NULL DEFAULT 'A' COMMENT 'T=Total (30 dias), P=Parcial, A=Aberto',
  `DATA_ABONO_INICIAL` date NOT NULL DEFAULT '0000-00-00',
  `DATA_ABONO_FINAL` date NOT NULL DEFAULT '0000-00-00',
  `ULT_AVISO_FERIAS` int(2) NOT NULL DEFAULT '0' COMMENT 'Recebeu o aviso com X dias para vencer',
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='controle ferias funcionario';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `hist_cob`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `hist_cob` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CODIGO_CR` int(10) NOT NULL DEFAULT '0',
  `DATA_LANCAMENTO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_LANCAMENTO` time NOT NULL DEFAULT '00:00:00',
  `historico_cobranca` text,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PROMESSADEPAGAMENTO` datetime DEFAULT NULL,
  `COD_USUARIO` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `DATA_LANCAMENTO` (`DATA_LANCAMENTO`),
  KEY `HORA_LANCAMENTO` (`HORA_LANCAMENTO`),
  KEY `CODIGO_CR` (`CODIGO_CR`),
  KEY `historico_cobranca` (`historico_cobranca`(100))
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Históricos de cobranças';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `historic`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `historic` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Históricos';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `historico_pagar`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `historico_pagar` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PAGAR_ID` int(10) NOT NULL DEFAULT '0',
  `VENDEDOR_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` date NOT NULL DEFAULT '0000-00-00',
  `HORA` time NOT NULL DEFAULT '00:00:00',
  `HISTORICO` text NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `pagar_id` (`PAGAR_ID`),
  KEY `vendedor_id` (`VENDEDOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `holerites`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `holerites` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `LIG_ID_FUNC` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `COMPETENCIA` char(7) NOT NULL DEFAULT '',
  `SAL_BASE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `INSS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `FGTS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `FGTS_MES` decimal(10,2) NOT NULL DEFAULT '0.00',
  `BASE_IRRF` decimal(10,2) NOT NULL DEFAULT '0.00',
  `FAIXA_IRRF` int(10) NOT NULL DEFAULT '0',
  `TOTAL_VENC` decimal(10,2) NOT NULL DEFAULT '0.00',
  `TOTAL_DESC` decimal(10,2) NOT NULL DEFAULT '0.00',
  `LIG_ID_PAGAR` int(10) NOT NULL DEFAULT '0',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `VALOR_IRRF` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor do IR',
  `OBSERVACAO` varchar(200) DEFAULT NULL,
  `SOMAR_SAL_BASE` enum('S','N') DEFAULT 'N' COMMENT 'Incorporar Salario e Descontos no valor liquido',
  PRIMARY KEY (`CODIGO`),
  KEY `FUNC` (`LIG_ID_FUNC`),
  KEY `DATA_CADASTRO` (`DATA_CADASTRO`),
  KEY `COMPETENCIA` (`COMPETENCIA`),
  KEY `CT_PAGAR` (`LIG_ID_PAGAR`),
  KEY `VALORES` (`SAL_BASE`,`INSS`,`FGTS`,`FGTS_MES`,`BASE_IRRF`,`FAIXA_IRRF`,`TOTAL_VENC`,`TOTAL_DESC`),
  CONSTRAINT `holerites_ibfk_1` FOREIGN KEY (`LIG_ID_FUNC`) REFERENCES `modelo_publico`.`cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Holerites';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `indice_financeiro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `indice_financeiro` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(50) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `ATIVO` tinyint(1) NOT NULL DEFAULT '-1',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `item_calculo_indice_financeiro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `item_calculo_indice_financeiro` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `VALOR_BASE` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CALCULO_INDICE_FINANCEIRO_ID` int(10) NOT NULL DEFAULT '0',
  `PERCENTUAL` decimal(5,2) NOT NULL DEFAULT '0.00',
  `MES_REFERENCIA` date NOT NULL DEFAULT '0000-00-00',
  `ITEM_CALCULO_ANTERIOR_ID` int(10) DEFAULT NULL,
  `VALOR_CALCULADO` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  KEY `fk_item_calculo_calculo_financeiro` (`CALCULO_INDICE_FINANCEIRO_ID`),
  CONSTRAINT `fk_item_calculo_calculo_financeiro` FOREIGN KEY (`CALCULO_INDICE_FINANCEIRO_ID`) REFERENCES `calculo_indice_financeiro` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `item_indice_financeiro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `item_indice_financeiro` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `MES_REFERENCIA` date DEFAULT NULL,
  `VALOR` decimal(5,2) DEFAULT NULL,
  `INDICE_FINANCEIRO_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MES_REFERENCIA_INDICE_FIN` (`MES_REFERENCIA`,`INDICE_FINANCEIRO_ID`),
  KEY `FK_ITEM_INDICE_INDICE_FINANCEI` (`INDICE_FINANCEIRO_ID`),
  CONSTRAINT `FK_ITEM_INDICE_INDICE_FINANCEI` FOREIGN KEY (`INDICE_FINANCEIRO_ID`) REFERENCES `indice_financeiro` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `item_solicitacao_viagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `item_solicitacao_viagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SOLICITACAO_VIAGEM_ID` int(10) NOT NULL DEFAULT '0',
  `DESPESAS_VIAGEM_ID` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` int(10) NOT NULL DEFAULT '0',
  `VALOR_UNITARIO` decimal(20,2) NOT NULL DEFAULT '0.00',
  `VALOR_TOTAL` decimal(20,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`ID`),
  KEY `IDX_ITEM_SOLIC_VIAGEM_DESPESA` (`DESPESAS_VIAGEM_ID`),
  KEY `IDX_ITEM_SOLIC_VIAGEM_SOLICITACAO` (`SOLICITACAO_VIAGEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_holerite`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_holerite` (
  `LIG_ID_HOLERITE` int(10) NOT NULL DEFAULT '0',
  `COD_VENC_DESC` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo do ID do vencimento/desconto',
  `ITEM` int(3) NOT NULL DEFAULT '0',
  `VENCIMENTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DESCONTO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_ITENSHOLIRITE` (`LIG_ID_HOLERITE`,`ITEM`) USING BTREE,
  KEY `ITEM` (`ITEM`),
  KEY `HOLERITE` (`LIG_ID_HOLERITE`),
  KEY `VENC_DESC` (`COD_VENC_DESC`),
  KEY `VENCIMENTO` (`VENCIMENTO`),
  KEY `DESCONTO` (`DESCONTO`),
  CONSTRAINT `itens_holerite_ibfk_1` FOREIGN KEY (`LIG_ID_HOLERITE`) REFERENCES `holerites` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Itens do Holerite';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `itens_planilhaholerit`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `itens_planilhaholerit` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `VENC_DESC_ID` int(10) NOT NULL DEFAULT '0',
  `CODIGO` varchar(10) NOT NULL DEFAULT '0',
  `DESCRICAO` varchar(200) NOT NULL DEFAULT '0',
  `SISTEMA_FOLHA_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  KEY `VENC_DESC_ID` (`VENC_DESC_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `motivo_reprovacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `motivo_reprovacao` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(100) NOT NULL,
  `ORDEM` int(11) NOT NULL DEFAULT '0',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_MOTIVO_REPROVACAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: motivos de reprovação de títulos a pagar';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mov_caixa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `mov_caixa` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_CX` int(10) NOT NULL DEFAULT '0',
  `COD_VEND` int(10) NOT NULL DEFAULT '0',
  `DT_ABERTURA` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data da Abertura',
  `HR_ABERTURA` time NOT NULL DEFAULT '00:00:00' COMMENT 'Hora da Abertura',
  `DT_FECHAMENTO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data do Fechamento',
  `HR_FECHAMENTO` time NOT NULL DEFAULT '00:00:00' COMMENT 'Hora do Fechamento',
  `SALDO_DINHEIRO` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Recebimento em Dinheiro',
  `SALDO_CHEQUE` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Recebimento em Cheque',
  `SALDO_CARTAO` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Recebimento em CartÃ£o',
  `SALDO_CREDITO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `SALDO_CHEQUE_EMIT` decimal(10,2) NOT NULL DEFAULT '0.00',
  `SALDO_FORNECEDOR` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Saldo com o Fornecedor',
  `STATUS` enum('A','F','E') NOT NULL DEFAULT 'A' COMMENT 'A = Aberto; F = Fechado; E = Encerrado',
  `CHAVE_CONTA` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da Conta',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `DT_ENCERRAMENTO` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data da Abertura',
  `HR_ENCERRAMENTO` time NOT NULL DEFAULT '00:00:00' COMMENT 'Hora da Abertura',
  `SALDO_PIX` decimal(10,2) NOT NULL DEFAULT '0.00',
  `IMPRESSORA_A4_ID` int(10) DEFAULT NULL,
  `IMPRESSORA_80_COLUNAS_ID` int(10) DEFAULT NULL,
  `NEXTOP_ID` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`),
  KEY `COD_CX` (`COD_CX`),
  KEY `COD_VEND` (`COD_VEND`),
  KEY `DT_ABERTURA` (`DT_ABERTURA`),
  KEY `HR_ABERTURA` (`HR_ABERTURA`),
  KEY `DT_FECHAMENTO` (`DT_FECHAMENTO`),
  KEY `HR_FECHAMENTO` (`HR_FECHAMENTO`),
  KEY `SALDOS` (`SALDO_DINHEIRO`,`SALDO_CHEQUE`,`SALDO_CARTAO`,`SALDO_CREDITO`,`SALDO_CHEQUE_EMIT`,`SALDO_FORNECEDOR`),
  KEY `STATUS` (`STATUS`),
  KEY `CHAVE_CONTA` (`CHAVE_CONTA`),
  CONSTRAINT `mov_caixa_ibfk_1` FOREIGN KEY (`COD_VEND`) REFERENCES `modelo_publico`.`cad_vend` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mv_caixa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `mv_caixa` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_MOVCAIXA` int(10) DEFAULT '0',
  `CREDITO_DEBITO` char(1) DEFAULT NULL,
  `VALOR` decimal(10,2) DEFAULT NULL,
  `TIPO_RECEBIMENTO` enum('C','D','E','R','T','S','A','O','J','F','X') NOT NULL DEFAULT 'D' COMMENT 'C=Cartao, D=Dinheiro, E=Cheques Emitidos, R=Cheques recebidos, T=Transferencia, S=Troco, A=Acrescimo, O=Desconto, J=Juros, F=Crédito com Fornecedor,X=Pix',
  `HISTORICO` text,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ID_CONTA_PIX` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID da conta PIX',
  PRIMARY KEY (`CODIGO`),
  KEY `CAIXA` (`COD_MOVCAIXA`),
  KEY `CREDITO_DEBITO` (`CREDITO_DEBITO`),
  KEY `VALOR` (`VALOR`),
  KEY `TIPO_RECEBIMENTO` (`TIPO_RECEBIMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mv_conta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `mv_conta` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `DATA_MVTO` date NOT NULL DEFAULT '0000-00-00',
  `CREDITO_DEBITO` char(1) NOT NULL DEFAULT '',
  `VALOR` decimal(10,2) NOT NULL DEFAULT '0.00',
  `HISTORICO` text,
  `CENTRO_CUSTO` int(10) NOT NULL DEFAULT '0',
  `CONCILIADO` char(1) NOT NULL DEFAULT 'N',
  `DATA_CONCILIACAO` date NOT NULL DEFAULT '0000-00-00',
  `ID_PROJETO` int(10) DEFAULT NULL COMMENT 'Codigo ID do projeto',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `ID_ATIVIDADE` int(10) DEFAULT NULL COMMENT 'Codigo ID da atividade ligada ao projeto',
  `LIG_ID_CENTROCUSTO` int(10) DEFAULT '0' COMMENT 'ID do centro de custo. Tabela principal.centro_custo.CODIGO',
  `LANCAMENTO_DIRETO` enum('S','N') DEFAULT 'N',
  `COMPETENCIA` varchar(7) NOT NULL DEFAULT '',
  `DEPART` int(10) NOT NULL DEFAULT '0' COMMENT 'ID do centro de custo. Tabela publico.departamentos.CODIGO',
  PRIMARY KEY (`CODIGO`),
  KEY `DATA_CONCILIACAO` (`DATA_CONCILIACAO`),
  KEY `CENTRO_CUSTO` (`CENTRO_CUSTO`),
  KEY `CONTA` (`CONTA`),
  KEY `DATA_MVTO` (`DATA_MVTO`),
  KEY `VALOR` (`VALOR`),
  KEY `CONCILIADO` (`CONCILIADO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Movimentos de Contas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mv_conta_rateio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `mv_conta_rateio` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `MV_CONTA_ID` int(10) DEFAULT '0' COMMENT 'coluna CODIGO da tabela mv_conta',
  `RATEIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'coluna ID da tabela ct_pagar_rateio/ct_receber_rateio',
  `VALOR` decimal(10,2) DEFAULT '0.00',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `IDX_MV_CONTA_RATEIO_MV_CONTA_ID` (`MV_CONTA_ID`),
  KEY `IDX_MV_CONTA_RATEIO_RATEIO_ID` (`RATEIO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mvto_contabeis`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `mvto_contabeis` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `FECHAMENTO` int(10) DEFAULT '0',
  `TIPO_CHAVE` enum('D','F','R','P') DEFAULT 'D',
  `CHAVE_MVTO` int(10) DEFAULT '0',
  `DATA_HORA` datetime DEFAULT '0000-00-00 00:00:00',
  `CONTA_DEBITO` int(10) DEFAULT '0',
  `CONTA_CREDITO` int(10) DEFAULT '0',
  `VALOR` decimal(10,2) DEFAULT '0.00',
  `HISTORICO` text,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `FECHAMENTO` (`FECHAMENTO`),
  KEY `DATA_HORA` (`DATA_HORA`),
  KEY `CONTA_DEBITO` (`CONTA_DEBITO`),
  KEY `CONTA_CREDITO` (`CONTA_CREDITO`),
  KEY `TIPO_CHAVE` (`TIPO_CHAVE`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pag_sicredi`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pag_sicredi` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DATA` date NOT NULL DEFAULT '0000-00-00',
  `HORA` time NOT NULL DEFAULT '00:00:00',
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  KEY `INDEX_DATA` (`DATA`) USING BTREE,
  KEY `INDEX_HORA` (`HORA`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Armazena os arquivos remessas para folha de pag. Sicredi';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pagamento_convenio`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pagamento_convenio` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONTA_ID` int(10) NOT NULL COMMENT 'ct_mvto.CODIGO: conta de débito dos pagamentos',
  `BANCO` char(3) NOT NULL DEFAULT '748' COMMENT 'Perfil do banco do arquivo (748 = Sicredi)',
  `CONVENIO` varchar(20) NOT NULL DEFAULT '' COMMENT 'Código do convênio de pagamento a fornecedor no banco',
  `NSA` int(11) NOT NULL DEFAULT '0' COMMENT 'Último número sequencial de arquivo usado',
  `LIBERACAO` char(1) NOT NULL DEFAULT 'M' COMMENT 'M = o Financeiro libera o lote do dia, A = liberado ao gerar',
  `HORARIO_CORTE` time NOT NULL DEFAULT '14:00:00' COMMENT 'Título autorizado depois deste horário no dia do vencimento vai para o próximo dia útil',
  `CANAL` char(3) NOT NULL DEFAULT 'IB' COMMENT 'IB = Internet Banking (upload manual), VAN = troca automática',
  `VERSAO_ARQUIVO` char(3) NOT NULL DEFAULT '089' COMMENT 'Versão do layout no header de arquivo',
  `VERSAO_LOTE` char(3) NOT NULL DEFAULT '045' COMMENT 'Versão do layout no header de lote',
  `FINALIDADE_TED` char(5) NOT NULL DEFAULT '00005' COMMENT 'Finalidade da TED (00005 = pagamento de fornecedores)',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  `CRIADO_EM` datetime DEFAULT NULL,
  `CRIADO_POR` int(10) NOT NULL DEFAULT '0',
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `ATUALIZADO_POR` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PAGAMENTO_CONVENIO_CONTA` (`CONTA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: convênio de pagamento a fornecedor (CNAB 240) da conta movimento';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pagamento_convenio_tipo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pagamento_convenio_tipo` (
  `CONVENIO_ID` int(11) NOT NULL COMMENT 'pagamento_convenio.ID',
  `TIPO_PAGAMENTO_ID` int(10) NOT NULL COMMENT 'tip_rece.CODIGO',
  PRIMARY KEY (`CONVENIO_ID`,`TIPO_PAGAMENTO_ID`),
  UNIQUE KEY `UK_PAGAMENTO_CONVENIO_TIPO` (`TIPO_PAGAMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: tipos de pagamento pagos pela remessa de cada convênio (um tipo, um convênio)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pagamento_remessa`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pagamento_remessa` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` int(11) NOT NULL,
  `NSA` int(11) NOT NULL COMMENT 'Número sequencial do arquivo no convênio',
  `NOME_ARQUIVO` varchar(20) NOT NULL DEFAULT '',
  `TIPO` char(1) NOT NULL DEFAULT 'I' COMMENT 'I = inclusão, C = cancelamento',
  `SITUACAO` char(1) NOT NULL DEFAULT 'G' COMMENT 'G gerada (aguarda liberação), L liberada, E enviada ao banco, R com retorno, D descartada',
  `QTD` int(11) NOT NULL DEFAULT '0',
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `ARQUIVO` mediumtext COMMENT 'Conteúdo do arquivo (ASCII, CRLF)',
  `HASH` char(64) NOT NULL DEFAULT '' COMMENT 'SHA-256 do conteúdo',
  `GERADA_EM` datetime DEFAULT NULL,
  `GERADA_POR` int(10) NOT NULL DEFAULT '0' COMMENT '0 = rotina automática',
  `LIBERADA_EM` datetime DEFAULT NULL,
  `LIBERADA_POR` int(10) NOT NULL DEFAULT '0',
  `ENVIADA_EM` datetime DEFAULT NULL COMMENT 'Baixada para envio (Internet Banking) ou transmitida (VAN)',
  `ENVIADA_POR` int(10) NOT NULL DEFAULT '0',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PAGAMENTO_REMESSA_NSA` (`CONVENIO_ID`,`NSA`),
  KEY `IX_PAGAMENTO_REMESSA_SITUACAO` (`SITUACAO`,`GERADA_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: arquivos de remessa de pagamento (CNAB 240)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pagamento_remessa_item`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pagamento_remessa_item` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `REMESSA_ID` int(11) NOT NULL,
  `PAGAR_ID` int(10) NOT NULL COMMENT 'ct_pagar.CODIGO',
  `MOVIMENTO` char(1) NOT NULL DEFAULT 'I' COMMENT 'I = inclusão, C = cancelamento',
  `FORMA` varchar(10) NOT NULL DEFAULT '' COMMENT 'BOLETO, PIX, TED, CREDITO',
  `LOTE` int(11) NOT NULL DEFAULT '0',
  `SEU_NUMERO` varchar(20) NOT NULL DEFAULT '' COMMENT 'Identificação do pagamento no arquivo (volta no retorno)',
  `DATA_PAGAMENTO` date DEFAULT NULL,
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `FAVORECIDO` varchar(100) NOT NULL DEFAULT '' COMMENT 'Retrato do favorecido enviado',
  `DADOS` text COMMENT 'JSON com o que foi enviado (banco, agência, conta, chave, código de barras)',
  `SITUACAO` char(2) NOT NULL DEFAULT 'EN' COMMENT 'EN enviado, AG agendado, PG pago, ER recusado, CA cancelado',
  `OCORRENCIAS` varchar(10) NOT NULL DEFAULT '' COMMENT 'Códigos de ocorrência do retorno (até 5 de 2 posições)',
  `MENSAGEM` varchar(255) NOT NULL DEFAULT '',
  `AUTENTICACAO` varchar(64) NOT NULL DEFAULT '',
  `PROTOCOLO` varchar(25) NOT NULL DEFAULT '',
  `DATA_REAL` date DEFAULT NULL,
  `VALOR_REAL` decimal(15,2) NOT NULL DEFAULT '0.00',
  `RETORNO_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'pagamento_retorno.ID do último retorno que tratou o item',
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PAGAMENTO_REMESSA_ITEM` (`REMESSA_ID`,`SEU_NUMERO`),
  KEY `IX_PAGAMENTO_REMESSA_ITEM_PAGAR` (`PAGAR_ID`),
  KEY `IX_PAGAMENTO_REMESSA_ITEM_SEU` (`SEU_NUMERO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: pagamentos de cada remessa e o que o banco devolveu';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pagamento_retorno`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pagamento_retorno` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` int(11) NOT NULL DEFAULT '0',
  `NOME_ARQUIVO` varchar(100) NOT NULL DEFAULT '',
  `HASH` char(64) NOT NULL COMMENT 'SHA-256 do conteúdo: o mesmo retorno não é processado duas vezes',
  `NSA` int(11) NOT NULL DEFAULT '0',
  `DATA_GERACAO` date DEFAULT NULL,
  `QTD_ITENS` int(11) NOT NULL DEFAULT '0',
  `RESUMO` text COMMENT 'JSON: agendados, pagos, recusados, cancelados, não encontrados',
  `ARQUIVO` mediumtext,
  `IMPORTADO_EM` datetime DEFAULT NULL,
  `IMPORTADO_POR` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_PAGAMENTO_RETORNO_HASH` (`HASH`),
  KEY `IX_PAGAMENTO_RETORNO_CONVENIO` (`CONVENIO_ID`,`IMPORTADO_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: arquivos de retorno de pagamento importados';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pagamento_titulo`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pagamento_titulo` (
  `PAGAR_ID` int(10) NOT NULL COMMENT 'ct_pagar.CODIGO',
  `CODIGO_BARRAS` char(44) NOT NULL DEFAULT '' COMMENT 'Código de barras do boleto (44 dígitos)',
  `LINHA_DIGITAVEL` varchar(48) NOT NULL DEFAULT '' COMMENT 'Linha digitável como informada',
  `BOLETO_VALOR` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor nominal do boleto',
  `BOLETO_VENCIMENTO` date DEFAULT NULL,
  `BENEFICIARIO_DOC` varchar(14) NOT NULL DEFAULT '' COMMENT 'CPF/CNPJ do beneficiário do boleto, vazio = o do fornecedor',
  `BENEFICIARIO_NOME` varchar(100) NOT NULL DEFAULT '',
  `FORMA` varchar(10) NOT NULL DEFAULT '' COMMENT 'Forma do último envio: BOLETO, PIX, TED, CREDITO',
  `SITUACAO` char(2) NOT NULL DEFAULT 'NE' COMMENT 'NE não enviado, RE em remessa, AG agendado no banco, PG pago, ER recusado, CA cancelado',
  `MOTIVO` varchar(255) NOT NULL DEFAULT '' COMMENT 'Mensagem do banco ou motivo da situação',
  `CANCELAR` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = título alterado depois do envio: entra na remessa de cancelamento',
  `ITEM_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'pagamento_remessa_item.ID do envio atual',
  `DATA_AGENDADA` date DEFAULT NULL,
  `ATUALIZADO_EM` datetime DEFAULT NULL,
  `ATUALIZADO_POR` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`PAGAR_ID`),
  KEY `IX_PAGAMENTO_TITULO_SITUACAO` (`SITUACAO`),
  KEY `IX_PAGAMENTO_TITULO_CANCELAR` (`CANCELAR`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: boleto e situação no banco do título a pagar';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `pagamento_transacao_pgto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `pagamento_transacao_pgto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TRANSACAO_PGTO_ID` int(10) NOT NULL,
  `PAGAMENTO_ID` int(10) NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_PAGAMENTO_TRANSACAO` (`TRANSACAO_PGTO_ID`),
  KEY `FK_PAGAMENTO_TRANS_CT_PAGAR` (`PAGAMENTO_ID`),
  CONSTRAINT `FK_PAGAMENTO_TRANSACAO` FOREIGN KEY (`TRANSACAO_PGTO_ID`) REFERENCES `transacao_pgto` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_PAGAMENTO_TRANS_CT_PAGAR` FOREIGN KEY (`PAGAMENTO_ID`) REFERENCES `ct_pagar` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `previsao_contas`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `previsao_contas` (
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo da filial',
  `ANO` int(10) NOT NULL DEFAULT '0',
  `MES` int(10) NOT NULL DEFAULT '0',
  `CODIGO_CONTA` int(10) NOT NULL DEFAULT '0' COMMENT 'Codigo ID do plano de contas',
  `VALOR_PREVISTO` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Valor da previsao',
  `VALOR_LIMITE` decimal(10,2) DEFAULT '0.00' COMMENT 'Valor acrescimo ao previsto',
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `INDEX_PERIODO_CONTA` (`FILIAL`,`ANO`,`MES`,`CODIGO_CONTA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Previsao das contas de resultado no periodo';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projuris_diferenca`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projuris_diferenca` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `CONTA_RECEBER_ID` int(10) NOT NULL,
  `PROJURIS_ID` int(11) NOT NULL DEFAULT '0',
  `PARCELA_PROJURIS_ID` int(11) NOT NULL DEFAULT '0',
  `TIPO` varchar(30) NOT NULL COMMENT 'NAO_ENCONTRADO, PARCELA_REMOVIDA, BAIXADO_PROJURIS, VALOR, VENCIMENTO',
  `VALOR_SAX` decimal(15,2) DEFAULT NULL,
  `VALOR_PROJURIS` decimal(15,2) DEFAULT NULL,
  `VENCIMENTO_SAX` date DEFAULT NULL,
  `VENCIMENTO_PROJURIS` date DEFAULT NULL,
  `DETALHE` varchar(500) NOT NULL DEFAULT '',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = a conferir, C = confirmada pelo usuario, R = resolvida',
  `DETECTADA_EM` datetime DEFAULT NULL,
  `ATUALIZADA_EM` datetime DEFAULT NULL,
  `CONFIRMADA_EM` datetime DEFAULT NULL,
  `CONFIRMADA_POR` int(10) DEFAULT NULL,
  `OBSERVACAO` varchar(500) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJURIS_DIFERENCA` (`CONTA_RECEBER_ID`,`TIPO`),
  KEY `IDX_PROJURIS_DIFERENCA_SITUACAO` (`SITUACAO`,`EMPRESA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='ProJuris: diferencas da conferencia dos titulos, para o usuario confirmar (SAX Web)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `projuris_titulo_erro`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `projuris_titulo_erro` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa da integracao que buscou o titulo',
  `PROJURIS_ID` int(11) NOT NULL COMMENT 'codigoReceitaDespesa',
  `PARCELA_PROJURIS_ID` int(11) NOT NULL DEFAULT '0' COMMENT 'codigoPagamento (0 = o titulo inteiro)',
  `IDENTIFICADOR` varchar(60) NOT NULL DEFAULT '',
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VENCIMENTO` date DEFAULT NULL,
  `MOTIVO` text,
  `TENTATIVAS` int(11) NOT NULL DEFAULT '1',
  `PRIMEIRA_OCORRENCIA` datetime DEFAULT NULL,
  `ULTIMA_OCORRENCIA` datetime DEFAULT NULL,
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = pendente, R = resolvido (importado depois)',
  `RESOLVIDO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJURIS_TITULO_ERRO` (`PROJURIS_ID`,`PARCELA_PROJURIS_ID`),
  KEY `IDX_PROJURIS_TITULO_ERRO_SITUACAO` (`SITUACAO`,`ULTIMA_OCORRENCIA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='ProJuris: titulos que a importacao nao conseguiu gravar e o motivo (SAX Web)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `recebimento_transacao_pgto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `recebimento_transacao_pgto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TRANSACAO_PGTO_ID` int(10) NOT NULL,
  `RECEBIMENTO_ID` int(10) NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `FK_RECEBIMENTO_TRANSACAO` (`TRANSACAO_PGTO_ID`),
  KEY `FK_RECEBIMENTO_TRANS_CT_RECEB` (`RECEBIMENTO_ID`),
  CONSTRAINT `FK_RECEBIMENTO_TRANSACAO` FOREIGN KEY (`TRANSACAO_PGTO_ID`) REFERENCES `transacao_pgto` (`ID`) ON DELETE CASCADE,
  CONSTRAINT `FK_RECEBIMENTO_TRANS_CT_RECEB` FOREIGN KEY (`RECEBIMENTO_ID`) REFERENCES `ct_receb` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `recebimentos_cheques_temporarios`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `recebimentos_cheques_temporarios` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `BAIXA_ID` int(10) NOT NULL DEFAULT '0',
  `CONTA_RECEBER_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sai_desc`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `sai_desc` (
  `COD_DESC` int(10) NOT NULL DEFAULT '0',
  `COD_CHEQUE` int(10) NOT NULL DEFAULT '0',
  `VALOR_JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DATA_CANCEL` date NOT NULL DEFAULT '0000-00-00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_SAIDESC` (`COD_DESC`,`COD_CHEQUE`) USING BTREE,
  KEY `INDEX_DATACANCELAMENTO` (`DATA_CANCEL`) USING BTREE,
  KEY `IDX_SAI_DESC_CHEQUE` (`COD_CHEQUE`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Saídas de descontos de cheques';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sai_duplic`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `sai_duplic` (
  `COD_DESC` int(10) NOT NULL DEFAULT '0',
  `COD_DUPLIC` int(10) NOT NULL DEFAULT '0',
  `VALOR_JUROS` decimal(10,2) NOT NULL DEFAULT '0.00',
  `MOVIMENTO` int(10) NOT NULL DEFAULT '0',
  `DATA_CANCEL` date NOT NULL DEFAULT '0000-00-00',
  `PROCESSADO` char(1) NOT NULL DEFAULT 'N',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_SAIDUPLIC` (`COD_DESC`,`COD_DUPLIC`) USING BTREE,
  KEY `INDEX_DATACANCELAMENTO` (`DATA_CANCEL`) USING BTREE,
  KEY `INDEX_MOVIMENTO` (`MOVIMENTO`) USING BTREE,
  KEY `INDEX_PROCESSADO` (`PROCESSADO`) USING BTREE,
  KEY `INDEX_COD_DUPLIC` (`COD_DUPLIC`,`DATA_CANCEL`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Saídas descontos de duplicatas';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `saldos_fech`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `saldos_fech` (
  `FECHAMENTO` int(10) NOT NULL DEFAULT '0',
  `CONTA` int(10) NOT NULL DEFAULT '0',
  `SALDO` decimal(15,2) DEFAULT '0.00',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `INDEX_SALDOSFECH` (`FECHAMENTO`,`CONTA`) USING BTREE,
  KEY `SALDO` (`SALDO`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sistema_folha`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `sistema_folha` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(200) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tip_rece`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tip_rece` (
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `NOME` varchar(50) NOT NULL DEFAULT '',
  `TIPO_JUROS` enum('C','S') NOT NULL DEFAULT 'S' COMMENT 'C = Capitalizado; S = Simples',
  `JUROS` decimal(5,4) NOT NULL DEFAULT '0.0000',
  `MULTA` decimal(5,4) NOT NULL DEFAULT '0.0000',
  `DINHEIRO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CONTA_DINHEIRO` int(10) NOT NULL DEFAULT '0',
  `CHEQUE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CARTAO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `CONTA_CARTAO` int(10) NOT NULL DEFAULT '0',
  `COBRANCA` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `TIPO_COBR` varchar(20) NOT NULL DEFAULT '',
  `CONTA` int(10) DEFAULT NULL,
  `CEDENTE` varchar(20) NOT NULL DEFAULT '',
  `OUTRO_DADO_1` varchar(20) NOT NULL DEFAULT '',
  `OUTRO_DADO_2` varchar(20) NOT NULL DEFAULT '',
  `ACRESCIMO` decimal(10,2) NOT NULL DEFAULT '0.00',
  `DEMONSTRATIVO` text,
  `INSTRUCOES_CAIXA` text,
  `INSTRUCOES_JUROS` text NOT NULL,
  `LAYOUT_IMPRESSAO` int(2) NOT NULL DEFAULT '0',
  `LAYOUT_REMESSA` int(2) NOT NULL DEFAULT '0',
  `LAYOUT_RETORNO` int(2) NOT NULL DEFAULT '0',
  `LOCAL_REMESSA` text,
  `LOCAL_RETORNO` text,
  `TIPO_IMPR` enum('B','F','P','A') CHARACTER SET utf8 NOT NULL DEFAULT 'P' COMMENT 'B = Boleto com Recibo Personalizado; F = Boleto com Recibo igual ao Faturamento; P = Boleto Personalizado; A = Boleto ACBR',
  `LOCAL_IMPRESSAO` varchar(255) NOT NULL DEFAULT '',
  `SEXTO_OITAVO` enum('S','O') NOT NULL DEFAULT 'S' COMMENT 'S = Sexto; O = Oitavo',
  `CONDENSADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `NEGRITO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `ORDEM_PROD` enum('C','B','R','D','I') NOT NULL DEFAULT 'I' COMMENT 'C = Código; B = Cód. de Barras; R = Referência; D = Descrição; I = Item (Sequencia)',
  `CONFIGURACAO` longtext NOT NULL,
  `PRIM_NOSSO_NUM` bigint(20) NOT NULL DEFAULT '1',
  `ULT_NOSSO_NUM` bigint(20) NOT NULL DEFAULT '9999999999',
  `PROX_NOSSO_NUM` bigint(20) NOT NULL DEFAULT '1',
  `SEQ_REMESSA` int(10) NOT NULL DEFAULT '1',
  `GERACAO_ULT_BOLETO` date NOT NULL DEFAULT '0000-00-00',
  `GERACAO_ULT_ARQUIVO` date NOT NULL DEFAULT '0000-00-00',
  `DIAS_PROTESTO` int(10) NOT NULL DEFAULT '0',
  `TIPO_DIAS` enum('C','U') NOT NULL DEFAULT 'C' COMMENT 'C = Corridos; U = Úteis',
  `QUEM_IMPRIME` enum('B','C') NOT NULL DEFAULT 'C' COMMENT 'B = Banco; C = Cedente',
  `QUEM_NOSSONUM` enum('B','C') NOT NULL DEFAULT 'C' COMMENT 'B = Banco; C = Cedente',
  `TIPO_DOC` tinyint(2) NOT NULL DEFAULT '0',
  `LOCAL_PGTO` varchar(255) NOT NULL DEFAULT '',
  `ACEITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `ATIVO` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `NO_SITE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `TARIFA_BANCARIA` decimal(10,2) NOT NULL DEFAULT '0.00',
  `GERAR_MSG` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `FORNEC_TAR` int(10) NOT NULL DEFAULT '0',
  `PLANO_TAR` int(10) NOT NULL DEFAULT '0',
  `CENTRO_TAR` int(10) NOT NULL DEFAULT '0',
  `FINAN_ECF` varchar(10) NOT NULL DEFAULT '0' COMMENT 'Finalizadora ECF',
  `DIAS_MULTA` int(3) NOT NULL DEFAULT '0' COMMENT 'Dias para iniciar a cobrança de multa',
  `USA_PAG_REC_ANTECIPADO` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `MOVIMENTO_CONTA` enum('N','S') NOT NULL DEFAULT 'S' COMMENT 'N = Não; S = Sim',
  `UTILIZAR_CORRESPONDENTE` enum('S','N') DEFAULT 'N',
  `CONTA_BANCARIA_CORRESPONDENTE` int(10) DEFAULT NULL,
  `UTILIZAR_CORRESPONDENTE_BOLETO` enum('S','N') DEFAULT 'N',
  `UTILIZAR_CORRESPONDENTE_REMESSA` enum('S','N') DEFAULT 'N',
  `LAYOUTRETORNOACBR` varchar(20) DEFAULT NULL,
  `LAYOUTREMESSAACBR` varchar(20) DEFAULT NULL,
  `LAYOUTIMPRESSAOACBR` varchar(100) DEFAULT NULL,
  `TIPODOCUMENTOACBR` varchar(10) DEFAULT NULL,
  `SINCRONIZADO` int(1) NOT NULL DEFAULT '0',
  `PREFIXONOSSONUMERO` varchar(10) DEFAULT NULL,
  `CODIGODECOBRANCA` varchar(10) DEFAULT NULL,
  `IMPRIMIRSACADORAVALISTAFILIAIS` enum('S','N') DEFAULT 'S',
  `INTEGRACAO_FORCA_VENDAS` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'N = Não; S = Sim',
  `INDICE_PERSONALIZADA_XKEY` int(3) DEFAULT NULL,
  `MODALIDADE` varchar(20) DEFAULT NULL,
  `REUTILIZARDIGITONOSSONUMERO` enum('S','N') DEFAULT NULL,
  `IMPRESSAO_FATURAMENTO_ID` int(10) DEFAULT NULL,
  `CODIGOCARTEIRA` varchar(10) DEFAULT NULL,
  `ACAO_RETORNO_OCORRENCIA_09` enum('BAIXA','PERDIDO','CARTORIO','NADA') DEFAULT 'CARTORIO',
  `CONSIDERAR_APENAS_DIAS_UTEIS` enum('S','N') DEFAULT 'N',
  `IMPRIMIR_APELIDO_CLIENTE` enum('S','N') DEFAULT 'N',
  `COBRANCA_HOMOLOGADA` enum('S','N') DEFAULT 'N',
  `INDICE_FINANCEIRO_ID` int(10) DEFAULT NULL,
  `CALCULO_INDICE_FINANCEIRO` enum('SIMPLES','CAPITALIZADO') DEFAULT 'SIMPLES',
  `TIPO_IMPRESSAO_ACBR` enum('RECEBIMENTO','FATURAMENTO') DEFAULT 'RECEBIMENTO',
  `IMPORTACAO_ID` int(10) DEFAULT NULL,
  `SACADOR_AVALISTA` varchar(200) DEFAULT NULL,
  `MKX_ID` int(10) DEFAULT NULL,
  `SAXWEB_ID` int(10) DEFAULT NULL,
  `SITE` enum('S','N') DEFAULT 'N',
  `TIPO_RECEBIMENTO` varchar(2) DEFAULT '14' COMMENT 'Descrição da Forma de recebimento no XML',
  `TIPO_RECEBIMENTO_SAT_CFE` enum('mpDinheiro','mpCheque','mpCartaodeCredito','mpCartaodeDebito','mpCreditoLoja','mpValeAlimentacao','mpValeRefeicao','mpValePresente','mpValeCombustivel','mpOutros') DEFAULT 'mpOutros',
  `ACAO_RETORNO_MOTIVO_99_BB` enum('BAIXA','NADA') DEFAULT 'NADA',
  `DIAS_NEGATIVACAO_AUTOMATICA` int(2) DEFAULT '3',
  `NEGATIVACAO_AUTOMATICA` enum('S','N') DEFAULT 'N',
  `PLANO_FINANCEIRO_JUROS_ID` int(10) DEFAULT NULL,
  `CENTRO_CUSTO_JUROS_ID` int(10) DEFAULT NULL,
  `TIPO_PAGAMENTO_JUROS_ID` int(10) DEFAULT NULL,
  `CONTA_CORRENTE_JUROS_ID` int(10) DEFAULT NULL,
  `PLANO_FINANCEIRO_MULTA_ID` int(10) DEFAULT NULL,
  `CENTRO_CUSTO_MULTA_ID` int(10) DEFAULT NULL,
  `TIPO_PAGAMENTO_MULTA_ID` int(10) DEFAULT NULL,
  `CONTA_CORRENTE_MULTA_ID` int(10) DEFAULT NULL,
  `PLANO_FINANCEIRO_DESCONTO_ID` int(10) DEFAULT NULL,
  `CENTRO_CUSTO_DESCONTO_ID` int(10) DEFAULT NULL,
  `TIPO_PAGAMENTO_DESCONTO_ID` int(10) DEFAULT NULL,
  `CONTA_CORRENTE_DESCONTO_ID` int(10) DEFAULT NULL,
  `CODIGO_EXTERNO` varchar(10) DEFAULT NULL,
  `DESCRICAO_DOCUMENTO_CAIXA` enum('CORTAR_INICIO','CORTAR_FIM') DEFAULT 'CORTAR_INICIO',
  `INFORMAR_SACADOR_AVALISTA_CNPJ` enum('S','N') DEFAULT 'S',
  `CODIGO_CEDENTE_VINCULADA` varchar(20) DEFAULT NULL,
  `CONTA_VINCULADA_ID` int(10) DEFAULT NULL,
  `SISECOMMERCE_ID` varchar(50) DEFAULT NULL,
  `PLUG4MARKET_ID` varchar(50) DEFAULT NULL,
  `BYTE_GERACAO_BOLETO` enum('2','3','4','5','6','7','8','9') DEFAULT NULL,
  `NEGATIVAR` enum('S','N') DEFAULT 'N',
  `IMPRIMIR_PERCENTUALJUROSMULTA` enum('S','N') DEFAULT 'N' COMMENT 'Imprimir % dos juros/multa no boleto ao inves de valor',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `INTEGRACAO_BB_ATIVO` enum('S','N') DEFAULT 'N',
  `INDICADOR_PIX_BB` enum('S','N') DEFAULT 'N',
  `HOMOLOGACAO_BB` enum('S','N') DEFAULT 'N',
  `APPLICATION_KEY_BB` text,
  `CLIENT_ID_BB` text,
  `CLIENT_SECRET_BB` text,
  `REGISTRAR_BOLETO_BB` enum('S','N') DEFAULT 'N',
  `CONSULTAR_BOLETO_BB` enum('S','N') DEFAULT 'N',
  `REGISTRAR_BOLETO_VENCIDO_BB` enum('S','N') DEFAULT 'N',
  `ACAO_RETORNO_OCORRENCIA_80_ITAU` enum('CARTORIO','PERDIDO','NADA') DEFAULT 'NADA',
  `INTEGRACAO_ITAU_ATIVO` enum('S','N') DEFAULT 'N',
  `INDICADOR_PIX_ITAU` enum('S','N') DEFAULT 'N',
  `HOMOLOGACAO_ITAU` enum('S','N') DEFAULT 'N',
  `CHAVE_ITAU` text,
  `CLIENT_ID_ITAU` text,
  `CLIENT_SECRET_ITAU` text,
  `DIAS_PARA_COMPENSACAO` int(10) DEFAULT '0',
  `TIPO_DIAS_COMPENSACAO` enum('U','C') DEFAULT 'U' COMMENT 'Úteis ou Corridos',
  `INTEGRACAO_SICOOB_ATIVO` enum('S','N') DEFAULT 'N',
  `INDICADOR_PIX_SICOOB` enum('S','N') DEFAULT 'N',
  `HOMOLOGACAO_SICOOB` enum('S','N') DEFAULT 'N',
  `CLIENT_ID_SICOOB` text,
  `PROTESTAR` enum('S','N') DEFAULT 'N',
  `CHAVE_PIX_ITAU` varchar(100) DEFAULT NULL,
  `CERTIFICADO_CRT_ITAU` text,
  `CERTIFICADO_KEY_ITAU` text,
  `INTEGRACAO_SICREDI_ATIVO` enum('S','N') DEFAULT 'N',
  `INDICADOR_PIX_SICREDI` enum('S','N') DEFAULT 'N',
  `HOMOLOGACAO_SICREDI` enum('S','N') DEFAULT 'N',
  `ACCESS_TOKEN_SICREDI` text,
  `CLIENT_ID_SICREDI` text,
  `CLIENT_SECRET_SICREDI` text,
  `PASSWORD_SICREDI` varchar(64) DEFAULT NULL,
  `PERMITIR_PAGAMENTO_PARCIAL_BB` enum('S','N') DEFAULT 'S',
  `BAIXAR_DEVOLVER` enum('S','N') DEFAULT 'N',
  `DIAS_BAIXA_DEVOLUCAO` int(3) DEFAULT NULL,
  `INTEGRACAO_CRESOL_ATIVO` enum('S','N') DEFAULT 'N',
  `USUARIO_CRESOL` varchar(100) DEFAULT NULL,
  `SENHA_CRESOL` varchar(100) DEFAULT NULL,
  `HOMOLOGACAO_CRESOL` enum('S','N') DEFAULT 'N',
  `CERTIFICADO_CRT_SICOOB` text,
  `CERTIFICADO_KEY_SICOOB` text,
  `SPLIT` enum('S','N') DEFAULT 'N',
  `INTEGRACAO_INTER_ATIVO` enum('S','N') DEFAULT 'N',
  `CLIENT_ID_INTER` text,
  `CLIENT_SECRET_INTER` text,
  `INDICADOR_PIX_INTER` enum('S','N') DEFAULT 'N',
  `CERTIFICADO_CRT_INTER` text,
  `CERTIFICADO_KEY_INTER` text,
  `DATA_ULTIMA_CONSULTA_SICREDI` datetime DEFAULT NULL,
  `INCREAZY` enum('S','N') DEFAULT 'N',
  `INCREAZY_PIX` enum('S','N') DEFAULT 'N',
  `INCREAZY_CREDITO` enum('S','N') DEFAULT 'N',
  `INCREAZY_DEBITO` enum('S','N') DEFAULT 'N',
  `INCREAZY_BOLETO` enum('S','N') DEFAULT 'N',
  `INCREAZY_PARCELAS` int(11) DEFAULT '1',
  `INCREAZY_VALIDADE` int(11) DEFAULT '1',
  `INCREAZY_DIAS_MINUTOS` enum('DIA','MINUTO') DEFAULT 'DIA',
  `MODELO_MENSAGEM_BAIXA_ID` int(10) DEFAULT NULL,
  `API_ENVIO_WHATSAPP` enum('NENHUM','XKEY_CHAT','XKEY_CHAT_V2','HELENA') DEFAULT 'NENHUM',
  `INCREAZY_CONTA_CREDDEB` int(10) DEFAULT NULL,
  `INCREAZY_CONTA_PIXBOLETO` int(10) DEFAULT NULL,
  `ESPECIE_PAGAMENTO_NEXTOP` enum('1','2','3','4','5','6','7','99') DEFAULT '99',
  `BBPAY` enum('S','N') DEFAULT 'N',
  `BBPAY_PIX` enum('S','N') DEFAULT 'N',
  `BBPAY_CREDITO` enum('S','N') DEFAULT 'N',
  `BBPAY_DEBITO` enum('S','N') DEFAULT 'N',
  `BBPAY_BOLETO` enum('S','N') DEFAULT 'N',
  `BBPAY_PARCELAS` int(11) DEFAULT '1',
  `BBPAY_VALIDADE` int(11) DEFAULT '1',
  `BBPAY_DIAS_MINUTOS` enum('DIA','MINUTO') DEFAULT 'DIA',
  `BBPAY_CONTA_CREDDEB` int(10) DEFAULT NULL,
  `BBPAY_CONTA_PIXBOLETO` int(10) DEFAULT NULL,
  `BBPAY_CONVENIO` int(10) DEFAULT NULL,
  `INTEGRACAO_SISPRIME_ATIVO` enum('S','N') DEFAULT 'N',
  `CHAVE_ACESSO_GERAL_SISPRIME` text,
  `CHAVE_ACESSO_CONTA_SISPRIME` text,
  `HOMOLOGACAO_SISPRIME` enum('S','N') DEFAULT 'N',
  `POSCONTROLE_PAYMENTTYPEID` varchar(50) DEFAULT NULL,
  `REGISTRAR_AO_FATURAR_ITAU` enum('S','N') DEFAULT 'N',
  `REGISTRAR_AO_FATURAR_BB` enum('S','N') DEFAULT 'N',
  `BOLETO_PERSONALIZADO_ID` int(5) DEFAULT NULL COMMENT 'relatorio Fr3',
  `NAO_VALIDAR_CONTA_RETORNO` enum('S','N') DEFAULT 'N',
  `PROJURIS_ID` text,
  `PIX_SICREDI_ATIVO` enum('S','N') NOT NULL DEFAULT 'N',
  `PIX_SICREDI_HOMOLOGACAO` enum('S','N') NOT NULL DEFAULT 'S',
  `PIX_SICREDI_CLIENT_ID` varchar(200) DEFAULT NULL,
  `PIX_SICREDI_CLIENT_SECRET` varchar(200) DEFAULT NULL,
  `PIX_SICREDI_CERTIFICADO` varchar(255) DEFAULT NULL COMMENT 'Certificado em formato PEM (.crt/.pem)',
  `PIX_SICREDI_CHAVE_PRIVADA` varchar(255) DEFAULT NULL COMMENT 'Chave privada em formato PEM (.key)',
  `PIX_SICREDI_SENHA_CHAVE` varchar(100) DEFAULT NULL,
  `PIX_SICREDI_CA` varchar(255) DEFAULT NULL COMMENT 'Cadeia de certificados da Sicredi (opcional)',
  `PIX_SICREDI_CHAVE_PIX` varchar(100) DEFAULT NULL COMMENT 'Chave Pix recebedora',
  `PIX_SICREDI_NOME_RECEBEDOR` varchar(25) DEFAULT NULL COMMENT 'Nome do recebedor no BR Code (usado se a API nao devolver o copia e cola)',
  `PIX_SICREDI_CIDADE_RECEBEDOR` varchar(15) DEFAULT NULL,
  `PIX_SICREDI_EXPIRACAO` int(10) NOT NULL DEFAULT '3600' COMMENT 'Validade da cobranca em segundos',
  `PERMITE_ALTERAR_PLANO_APOS_BX` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Permitir alteracao do plano financeiro em titulo baixado',
  `COBRANCA_SAXWEB` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = cobrança registrada feita pelo SAX Web (o desktop não gera boleto novo, remessa nem registro por API deste tipo)',
  `MOEDA_BOLETO` varchar(3) NOT NULL DEFAULT 'R$',
  PRIMARY KEY (`CODIGO`),
  UNIQUE KEY `UNQ_TIPO_RECEBIMENTO_MKX` (`MKX_ID`),
  KEY `FILIAL` (`FILIAL`),
  KEY `CONTA` (`CONTA`),
  KEY `NOME` (`NOME`) USING BTREE,
  KEY `FK_TIPO_REC_INDICE_FIN` (`INDICE_FINANCEIRO_ID`),
  KEY `INCREAZY_CONTA_CREDDEB` (`INCREAZY_CONTA_CREDDEB`),
  KEY `INCREAZY_CONTA_PIXBOLETO` (`INCREAZY_CONTA_PIXBOLETO`),
  KEY `BBPAY_CONTA_CREDDEB` (`INCREAZY_CONTA_CREDDEB`),
  KEY `BBPAY_CONTA_PIXBOLETO` (`INCREAZY_CONTA_PIXBOLETO`),
  KEY `IDX_TIP_RECE_PROJURIS` (`PROJURIS_ID`(30)),
  CONSTRAINT `FK_TIPO_REC_INDICE_FIN` FOREIGN KEY (`INDICE_FINANCEIRO_ID`) REFERENCES `indice_financeiro` (`ID`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `tip_rece_ibfk_2` FOREIGN KEY (`CONTA`) REFERENCES `ct_mvto` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Tipo de pagamento e recebimentos';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50003 SET @saved_cs_client      = @@character_set_client */ ;
/*!50003 SET @saved_cs_results     = @@character_set_results */ ;
/*!50003 SET @saved_col_connection = @@collation_connection */ ;
/*!50003 SET character_set_client  = utf8 */ ;
/*!50003 SET character_set_results = utf8 */ ;
/*!50003 SET collation_connection  = utf8_general_ci */ ;
/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;
/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION' */ ;
/*!50032 DROP TRIGGER IF EXISTS log_inclusao_tip_rece */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `modelo_financeiro`.`log_inclusao_tip_rece` AFTER INSERT ON `modelo_financeiro`.`tip_rece`

  FOR EACH ROW insert into modelo_xlog.log (APELIDO, COMPUTADOR, ACAO, DATA, HORA, HISTORICO)

   values

   ('MYSQL', 'MYSQL', '1', current_date, current_time,

    concat('INCLUSAO DO TIPO DE RECEBIMENTO (TIP_RECE)',



' FILIAL=', coalesce(new.FILIAL,''),

' CODIGO=', coalesce(new.CODIGO,''),

' NOME=', coalesce(new.NOME,''),

' TIPO_JUROS=', coalesce(new.TIPO_JUROS,''),

' JUROS=', coalesce(new.TIPO_JUROS,''),

' MULTA=', coalesce(new.MULTA,''),

' DINHEIRO=', coalesce(new.DINHEIRO,''),

' CONTA_DINHEIRO=', coalesce(new.CONTA_DINHEIRO,''),

' CHEQUE=', coalesce(new.CHEQUE,''),

' CARTAO=', coalesce(new.CARTAO,''),

' CONTA_CARTAO=', coalesce(new.CONTA_CARTAO,''),

' COBRANCA=', coalesce(new.CONTA_CARTAO,''),

' TIPO_COBR=', coalesce(new.TIPO_COBR,''),

' CONTA=', coalesce(new.CONTA,''),

' CEDENTE=', coalesce(new.CEDENTE,''),

' OUTRO_DADO_1=', coalesce(new.OUTRO_DADO_1,''),

' OUTRO_DADO_2=', coalesce(new.OUTRO_DADO_2,''),

' ACRESCIMO=', coalesce(new.ACRESCIMO,''),

' DEMONSTRATIVO=', coalesce(new.DEMONSTRATIVO,''),

' INSTRUCOES_CAIXA=', coalesce(new.INSTRUCOES_CAIXA,''),

' INSTRUCOES_JUROS=', coalesce(new.INSTRUCOES_JUROS,''),

' LAYOUT_IMPRESSAO=', coalesce(new.LAYOUT_IMPRESSAO,''),

' LAYOUT_REMESSA=', coalesce(new.LAYOUT_REMESSA,''),

' LAYOUT_RETORNO=', coalesce(new.LAYOUT_IMPRESSAO,''),

' LOCAL_REMESSA=', coalesce(new.LOCAL_REMESSA,''),

' LOCAL_RETORNO=', coalesce(new.LOCAL_RETORNO,''),

' TIPO_IMPR=', coalesce(new.TIPO_IMPR,''),

' LOCAL_IMPRESSAO=', coalesce(new.LOCAL_IMPRESSAO,''),

' SEXTO_OITAVO=', coalesce(new.SEXTO_OITAVO,''),

' CONDENSADO=', coalesce(new.CONDENSADO,''),

' NEGRITO=', coalesce(new.NEGRITO,''),

' ORDEM_PROD=', coalesce(new.ORDEM_PROD,''),

' CONFIGURACAO=', coalesce(new.CONFIGURACAO,''),

' PRIM_NOSSO_NUM=', coalesce(new.PRIM_NOSSO_NUM,''),

' ULT_NOSSO_NUM=', coalesce(new.ULT_NOSSO_NUM,''),

' PROX_NOSSO_NUM=', coalesce(new.PROX_NOSSO_NUM,''),

' SEQ_REMESSA=', coalesce(new.SEQ_REMESSA,''),

' GERACAO_ULT_BOLETO=', coalesce(new.GERACAO_ULT_BOLETO,''),

' GERACAO_ULT_ARQUIVO=', coalesce(new.GERACAO_ULT_ARQUIVO,''),

' DIAS_PROTESTO=', coalesce(new.DIAS_PROTESTO,''),

' TIPO_DIAS=', coalesce(new.TIPO_DIAS,''),

' QUEM_IMPRIME=', coalesce(new.QUEM_IMPRIME,''),

' QUEM_NOSSONUM=', coalesce(new.QUEM_NOSSONUM,''),

' TIPO_DOC=', coalesce(new.TIPO_DOC,''),

' LOCAL_PGTO=', coalesce(new.LOCAL_PGTO,''),

' ACEITE=', coalesce(new.ACEITE,''),

' ATIVO=', coalesce(new.ATIVO,''),

' NO_SITE=', coalesce(new.NO_SITE,''),

' TARIFA_BANCARIA=', coalesce(new.TARIFA_BANCARIA,''),

' GERAR_MSG=', coalesce(new.GERAR_MSG,''),

' FORNEC_TAR=', coalesce(new.FORNEC_TAR,''),

' PLANO_TAR=', coalesce(new.PLANO_TAR,''),

' CENTRO_TAR=', coalesce(new.CENTRO_TAR,''),

' FINAN_ECF=', coalesce(new.FINAN_ECF,''),

' DIAS_MULTA=', coalesce(new.FINAN_ECF,''),

' USA_PAG_REC_ANTECIPADO=', coalesce(new.USA_PAG_REC_ANTECIPADO,''),

' MOVIMENTO_CONTA=', coalesce(new.MOVIMENTO_CONTA,''),

' UTILIZAR_CORRESPONDENTE=', coalesce(new.UTILIZAR_CORRESPONDENTE,''),

' CONTA_BANCARIA_CORRESPONDENTE=', coalesce(new.CONTA_BANCARIA_CORRESPONDENTE,''),

' UTILIZAR_CORRESPONDENTE_BOLETO=', coalesce(new.UTILIZAR_CORRESPONDENTE_BOLETO,''),

' UTILIZAR_CORRESPONDENTE_REMESSA=', coalesce(new.UTILIZAR_CORRESPONDENTE_REMESSA,''),

' LAYOUTRETORNOACBR=', coalesce(new.LAYOUTRETORNOACBR,''),

' LAYOUTREMESSAACBR=', coalesce(new.LAYOUTREMESSAACBR,''),

' LAYOUTIMPRESSAOACBR=', coalesce(new.LAYOUTIMPRESSAOACBR,''),

' TIPODOCUMENTOACBR=', coalesce(new.TIPODOCUMENTOACBR,''),

' SINCRONIZADO=', coalesce(new.SINCRONIZADO,''),

' PREFIXONOSSONUMERO=', coalesce(new.PREFIXONOSSONUMERO,''),

' CODIGODECOBRANCA=', coalesce(new.CODIGODECOBRANCA,''),

' IMPRIMIRSACADORAVALISTAFILIAIS=', coalesce(new.IMPRIMIRSACADORAVALISTAFILIAIS,''),

' INTEGRACAO_FORCA_VENDAS=', coalesce(new.INTEGRACAO_FORCA_VENDAS,''),

' INDICE_PERSONALIZADA_XKEY=', coalesce(new.INDICE_PERSONALIZADA_XKEY,''),

' MODALIDADE=', coalesce(new.MODALIDADE,''),

' REUTILIZARDIGITONOSSONUMERO=', coalesce(new.REUTILIZARDIGITONOSSONUMERO,''),

' IMPRESSAO_FATURAMENTO_ID=', coalesce(new.IMPRESSAO_FATURAMENTO_ID,''),

' CODIGOCARTEIRA=', coalesce(new.CODIGOCARTEIRA,''),

' ACAO_RETORNO_OCORRENCIA_09=', coalesce(new.CODIGOCARTEIRA,''),

' CONSIDERAR_APENAS_DIAS_UTEIS=', coalesce(new.CONSIDERAR_APENAS_DIAS_UTEIS,''),

' IMPRIMIR_APELIDO_CLIENTE=', coalesce(new.IMPRIMIR_APELIDO_CLIENTE,''),

' COBRANCA_HOMOLOGADA=', coalesce(new.COBRANCA_HOMOLOGADA,''),

' INDICE_FINANCEIRO_ID=', coalesce(new.INDICE_FINANCEIRO_ID,''),

' CALCULO_INDICE_FINANCEIRO=', coalesce(new.CALCULO_INDICE_FINANCEIRO,''),

' TIPO_IMPRESSAO_ACBR=', coalesce(new.TIPO_IMPRESSAO_ACBR,''),

' IMPORTACAO_ID=', coalesce(new.IMPORTACAO_ID,''),

' SACADOR_AVALISTA=', coalesce(new.SACADOR_AVALISTA,''),

' TIPO_RECEBIMENTO=', coalesce(new.TIPO_RECEBIMENTO,''),

' MKX_ID=', coalesce(new.MKX_ID,''),

' SAXWEB_ID=', coalesce(new.SAXWEB_ID,'')

           )

    ) */;;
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
/*!50032 DROP TRIGGER IF EXISTS log_alteracao_tip_rece */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `modelo_financeiro`.`log_alteracao_tip_rece` AFTER UPDATE ON `modelo_financeiro`.`tip_rece`

  FOR EACH ROW BEGIN

   insert into modelo_xlog.log (APELIDO, COMPUTADOR, ACAO, DATA, HORA, HISTORICO)

   values   

   ('MYSQL', 'MYSQL', '2', current_date, current_time, 

    concat('ALTERACAO DO TIPO DE RECEBIMENTO (tip_rece)',



	' FILIAL. DE=', coalesce(old.FILIAL,''), ' PARA=', coalesce(new.FILIAL,''),

' CODIGO. DE=', coalesce(old.CODIGO,''), ' PARA=', coalesce(new.CODIGO,''),

' NOME. DE=', coalesce(old.NOME,''), ' PARA=', coalesce(new.NOME,''),

' TIPO_JUROS. DE=', coalesce(old.TIPO_JUROS,''), ' PARA=', coalesce(new.TIPO_JUROS,''),

' JUROS. DE=', coalesce(old.JUROS,''), ' PARA=', coalesce(new.JUROS,''),

' MULTA. DE=', coalesce(old.MULTA,''), ' PARA=', coalesce(new.MULTA,''),

' DINHEIRO. DE=', coalesce(old.DINHEIRO,''), ' PARA=', coalesce(new.DINHEIRO,''),

' CONTA_DINHEIRO. DE=', coalesce(old.CONTA_DINHEIRO,''), ' PARA=', coalesce(new.CONTA_DINHEIRO,''),

' CHEQUE. DE=', coalesce(old.CHEQUE,''), ' PARA=', coalesce(new.CHEQUE,''),

' CARTAO. DE=', coalesce(old.CARTAO,''), ' PARA=', coalesce(new.CARTAO,''),

' CONTA_CARTAO. DE=', coalesce(old.CONTA_CARTAO,''), ' PARA=', coalesce(new.CONTA_CARTAO,''),

' COBRANCA. DE=', coalesce(old.COBRANCA,''), ' PARA=', coalesce(new.COBRANCA,''),

' TIPO_COBR. DE=', coalesce(old.TIPO_COBR,''), ' PARA=', coalesce(new.TIPO_COBR,''),

' CONTA. DE=', coalesce(old.CONTA,''), ' PARA=', coalesce(new.CONTA,''),

' CEDENTE. DE=', coalesce(old.CEDENTE,''), ' PARA=', coalesce(new.CEDENTE,''),

' OUTRO_DADO_1. DE=', coalesce(old.OUTRO_DADO_1,''), ' PARA=', coalesce(new.OUTRO_DADO_1,''),

' OUTRO_DADO_2. DE=', coalesce(old.OUTRO_DADO_2,''), ' PARA=', coalesce(new.OUTRO_DADO_2,''),

' ACRESCIMO. DE=', coalesce(old.ACRESCIMO,''), ' PARA=', coalesce(new.ACRESCIMO,''),

' DEMONSTRATIVO. DE=', coalesce(old.DEMONSTRATIVO,''), ' PARA=', coalesce(new.DEMONSTRATIVO,''),

' INSTRUCOES_CAIXA. DE=', coalesce(old.INSTRUCOES_CAIXA,''), ' PARA=', coalesce(new.INSTRUCOES_CAIXA,''),

' INSTRUCOES_JUROS. DE=', coalesce(old.INSTRUCOES_JUROS,''), ' PARA=', coalesce(new.INSTRUCOES_JUROS,''),

' LAYOUT_IMPRESSAO. DE=', coalesce(old.LAYOUT_IMPRESSAO,''), ' PARA=', coalesce(new.LAYOUT_IMPRESSAO,''),

' LAYOUT_REMESSA. DE=', coalesce(old.LAYOUT_REMESSA,''), ' PARA=', coalesce(new.LAYOUT_REMESSA,''),

' LAYOUT_RETORNO. DE=', coalesce(old.LAYOUT_RETORNO,''), ' PARA=', coalesce(new.LAYOUT_RETORNO,''),

' LOCAL_REMESSA. DE=', coalesce(old.LOCAL_REMESSA,''), ' PARA=', coalesce(new.LOCAL_REMESSA,''),

' LOCAL_RETORNO. DE=', coalesce(old.LOCAL_RETORNO,''), ' PARA=', coalesce(new.LOCAL_RETORNO,''),

' TIPO_IMPR. DE=', coalesce(old.TIPO_IMPR,''), ' PARA=', coalesce(new.TIPO_IMPR,''),

' LOCAL_IMPRESSAO. DE=', coalesce(old.LOCAL_IMPRESSAO,''), ' PARA=', coalesce(new.LOCAL_IMPRESSAO,''),

' SEXTO_OITAVO. DE=', coalesce(old.SEXTO_OITAVO,''), ' PARA=', coalesce(new.SEXTO_OITAVO,''),

' CONDENSADO. DE=', coalesce(old.CONDENSADO,''), ' PARA=', coalesce(new.CONDENSADO,''),

' NEGRITO. DE=', coalesce(old.NEGRITO,''), ' PARA=', coalesce(new.NEGRITO,''),

' ORDEM_PROD. DE=', coalesce(old.ORDEM_PROD,''), ' PARA=', coalesce(new.ORDEM_PROD,''),

' CONFIGURACAO. DE=', coalesce(old.CONFIGURACAO,''), ' PARA=', coalesce(new.CONFIGURACAO,''),

' PRIM_NOSSO_NUM. DE=', coalesce(old.PRIM_NOSSO_NUM,''), ' PARA=', coalesce(new.PRIM_NOSSO_NUM,''),

' ULT_NOSSO_NUM. DE=', coalesce(old.ULT_NOSSO_NUM,''), ' PARA=', coalesce(new.ULT_NOSSO_NUM,''),

' PROX_NOSSO_NUM. DE=', coalesce(old.PROX_NOSSO_NUM,''), ' PARA=', coalesce(new.PROX_NOSSO_NUM,''),

' SEQ_REMESSA. DE=', coalesce(old.SEQ_REMESSA,''), ' PARA=', coalesce(new.SEQ_REMESSA,''),

' GERACAO_ULT_BOLETO. DE=', coalesce(old.GERACAO_ULT_BOLETO,''), ' PARA=', coalesce(new.GERACAO_ULT_BOLETO,''),

' GERACAO_ULT_ARQUIVO. DE=', coalesce(old.GERACAO_ULT_ARQUIVO,''), ' PARA=', coalesce(new.GERACAO_ULT_ARQUIVO,''),

' DIAS_PROTESTO. DE=', coalesce(old.DIAS_PROTESTO,''), ' PARA=', coalesce(new.DIAS_PROTESTO,''),

' TIPO_DIAS. DE=', coalesce(old.TIPO_DIAS,''), ' PARA=', coalesce(new.TIPO_DIAS,''),

' QUEM_IMPRIME. DE=', coalesce(old.QUEM_IMPRIME,''), ' PARA=', coalesce(new.QUEM_IMPRIME,''),

' QUEM_NOSSONUM. DE=', coalesce(old.QUEM_NOSSONUM,''), ' PARA=', coalesce(new.QUEM_NOSSONUM,''),

' TIPO_DOC. DE=', coalesce(old.TIPO_DOC,''), ' PARA=', coalesce(new.TIPO_DOC,''),

' LOCAL_PGTO. DE=', coalesce(old.LOCAL_PGTO,''), ' PARA=', coalesce(new.LOCAL_PGTO,''),

' ACEITE. DE=', coalesce(old.ACEITE,''), ' PARA=', coalesce(new.ACEITE,''),

' ATIVO. DE=', coalesce(old.ATIVO,''), ' PARA=', coalesce(new.ATIVO,''),

' NO_SITE. DE=', coalesce(old.NO_SITE,''), ' PARA=', coalesce(new.NO_SITE,''),

' TARIFA_BANCARIA. DE=', coalesce(old.TARIFA_BANCARIA,''), ' PARA=', coalesce(new.TARIFA_BANCARIA,''),

' GERAR_MSG. DE=', coalesce(old.GERAR_MSG,''), ' PARA=', coalesce(new.GERAR_MSG,''),

' FORNEC_TAR. DE=', coalesce(old.FORNEC_TAR,''), ' PARA=', coalesce(new.FORNEC_TAR,''),

' PLANO_TAR. DE=', coalesce(old.PLANO_TAR,''), ' PARA=', coalesce(new.PLANO_TAR,''),

' CENTRO_TAR. DE=', coalesce(old.CENTRO_TAR,''), ' PARA=', coalesce(new.CENTRO_TAR,''),

' FINAN_ECF. DE=', coalesce(old.FINAN_ECF,''), ' PARA=', coalesce(new.FINAN_ECF,''),

' DIAS_MULTA. DE=', coalesce(old.DIAS_MULTA,''), ' PARA=', coalesce(new.DIAS_MULTA,''),

' USA_PAG_REC_ANTECIPADO. DE=', coalesce(old.USA_PAG_REC_ANTECIPADO,''), ' PARA=', coalesce(new.USA_PAG_REC_ANTECIPADO,''),

' MOVIMENTO_CONTA. DE=', coalesce(old.MOVIMENTO_CONTA,''), ' PARA=', coalesce(new.MOVIMENTO_CONTA,''),

' UTILIZAR_CORRESPONDENTE. DE=', coalesce(old.UTILIZAR_CORRESPONDENTE,''), ' PARA=', coalesce(new.UTILIZAR_CORRESPONDENTE,''),

' CONTA_BANCARIA_CORRESPONDENTE. DE=', coalesce(old.CONTA_BANCARIA_CORRESPONDENTE,''), ' PARA=', coalesce(new.CONTA_BANCARIA_CORRESPONDENTE,''),

' UTILIZAR_CORRESPONDENTE_BOLETO. DE=', coalesce(old.UTILIZAR_CORRESPONDENTE_BOLETO,''), ' PARA=', coalesce(new.UTILIZAR_CORRESPONDENTE_BOLETO,''),

' UTILIZAR_CORRESPONDENTE_REMESSA. DE=', coalesce(old.UTILIZAR_CORRESPONDENTE_REMESSA,''), ' PARA=', coalesce(new.UTILIZAR_CORRESPONDENTE_REMESSA,''),

' LAYOUTRETORNOACBR. DE=', coalesce(old.LAYOUTRETORNOACBR,''), ' PARA=', coalesce(new.LAYOUTRETORNOACBR,''),

' LAYOUTREMESSAACBR. DE=', coalesce(old.LAYOUTREMESSAACBR,''), ' PARA=', coalesce(new.LAYOUTREMESSAACBR,''),

' LAYOUTIMPRESSAOACBR. DE=', coalesce(old.LAYOUTIMPRESSAOACBR,''), ' PARA=', coalesce(new.LAYOUTIMPRESSAOACBR,''),

' TIPODOCUMENTOACBR. DE=', coalesce(old.TIPODOCUMENTOACBR,''), ' PARA=', coalesce(new.TIPODOCUMENTOACBR,''),

' SINCRONIZADO. DE=', coalesce(old.SINCRONIZADO,''), ' PARA=', coalesce(new.SINCRONIZADO,''),

' PREFIXONOSSONUMERO. DE=', coalesce(old.PREFIXONOSSONUMERO,''), ' PARA=', coalesce(new.PREFIXONOSSONUMERO,''),

' CODIGODECOBRANCA. DE=', coalesce(old.CODIGODECOBRANCA,''), ' PARA=', coalesce(new.CODIGODECOBRANCA,''),

' IMPRIMIRSACADORAVALISTAFILIAIS. DE=', coalesce(old.IMPRIMIRSACADORAVALISTAFILIAIS,''), ' PARA=', coalesce(new.IMPRIMIRSACADORAVALISTAFILIAIS,''),

' INTEGRACAO_FORCA_VENDAS. DE=', coalesce(old.INTEGRACAO_FORCA_VENDAS,''), ' PARA=', coalesce(new.INTEGRACAO_FORCA_VENDAS,''),

' INDICE_PERSONALIZADA_XKEY. DE=', coalesce(old.INDICE_PERSONALIZADA_XKEY,''), ' PARA=', coalesce(new.INDICE_PERSONALIZADA_XKEY,''),

' MODALIDADE. DE=', coalesce(old.MODALIDADE,''), ' PARA=', coalesce(new.MODALIDADE,''),

' REUTILIZARDIGITONOSSONUMERO. DE=', coalesce(old.REUTILIZARDIGITONOSSONUMERO,''), ' PARA=', coalesce(new.REUTILIZARDIGITONOSSONUMERO,''),

' IMPRESSAO_FATURAMENTO_ID. DE=', coalesce(old.IMPRESSAO_FATURAMENTO_ID,''), ' PARA=', coalesce(new.IMPRESSAO_FATURAMENTO_ID,''),

' CODIGOCARTEIRA. DE=', coalesce(old.CODIGOCARTEIRA,''), ' PARA=', coalesce(new.CODIGOCARTEIRA,''),

' ACAO_RETORNO_OCORRENCIA_09. DE=', coalesce(old.ACAO_RETORNO_OCORRENCIA_09,''), ' PARA=', coalesce(new.ACAO_RETORNO_OCORRENCIA_09,''),

' CONSIDERAR_APENAS_DIAS_UTEIS. DE=', coalesce(old.CONSIDERAR_APENAS_DIAS_UTEIS,''), ' PARA=', coalesce(new.CONSIDERAR_APENAS_DIAS_UTEIS,''),

' IMPRIMIR_APELIDO_CLIENTE. DE=', coalesce(old.IMPRIMIR_APELIDO_CLIENTE,''), ' PARA=', coalesce(new.IMPRIMIR_APELIDO_CLIENTE,''),

' COBRANCA_HOMOLOGADA. DE=', coalesce(old.COBRANCA_HOMOLOGADA,''), ' PARA=', coalesce(new.COBRANCA_HOMOLOGADA,''),

' INDICE_FINANCEIRO_ID. DE=', coalesce(old.INDICE_FINANCEIRO_ID,''), ' PARA=', coalesce(new.INDICE_FINANCEIRO_ID,''),

' CALCULO_INDICE_FINANCEIRO. DE=', coalesce(old.CALCULO_INDICE_FINANCEIRO,''), ' PARA=', coalesce(new.CALCULO_INDICE_FINANCEIRO,''),

' TIPO_IMPRESSAO_ACBR. DE=', coalesce(old.TIPO_IMPRESSAO_ACBR,''), ' PARA=', coalesce(new.TIPO_IMPRESSAO_ACBR,''),

' IMPORTACAO_ID. DE=', coalesce(old.IMPORTACAO_ID,''), ' PARA=', coalesce(new.IMPORTACAO_ID,''),

' SACADOR_AVALISTA. DE=', coalesce(old.SACADOR_AVALISTA,''), ' PARA=', coalesce(new.SACADOR_AVALISTA,''),

' TIPO_RECEBIMENTO. DE=', coalesce(old.TIPO_RECEBIMENTO,''), ' PARA=', coalesce(new.TIPO_RECEBIMENTO,''),

' MKX_ID. DE=', coalesce(old.MKX_ID,''), ' PARA=', coalesce(new.MKX_ID,''),

' SAXWEB_ID. DE=', coalesce(old.SAXWEB_ID,''), ' PARA=', coalesce(new.SAXWEB_ID,'')

		   

		   ) 

    );  



END */;;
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
/*!50032 DROP TRIGGER IF EXISTS log_exclusao_tip_rece */;
DELIMITER ;;
/*!50003 CREATE*/ /*!50017 */ /*!50003 TRIGGER `modelo_financeiro`.`log_exclusao_tip_rece` AFTER DELETE ON `modelo_financeiro`.`tip_rece`

  FOR EACH ROW BEGIN

   insert into modelo_xlog.log (APELIDO, COMPUTADOR, ACAO, DATA, HORA, HISTORICO)

   values   

   ('MYSQL', 'MYSQL', '3', current_date, current_time, 

    concat('EXCLUSAO DO TIPO DE PAGAMENTO (tip_rece`)',

           ' CODIGO=', coalesce(old.CODIGO,'')) 

    );  

END */;;
DELIMITER ;
/*!50003 SET sql_mode              = @saved_sql_mode */ ;
/*!50003 SET character_set_client  = @saved_cs_client */ ;
/*!50003 SET character_set_results = @saved_cs_results */ ;
/*!50003 SET collation_connection  = @saved_col_connection */ ;
DROP TABLE IF EXISTS `tipo_recebimento_forneced_split`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `tipo_recebimento_forneced_split` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TIPO_RECEBIMENTO_ID` int(10) NOT NULL DEFAULT '0',
  `FORNECEDOR_ID` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UN_FORNECEDOR_SPLIT` (`TIPO_RECEBIMENTO_ID`,`FORNECEDOR_ID`),
  KEY `FK_TIPO_RECEB_FOR_SPLIT_FORN` (`FORNECEDOR_ID`),
  CONSTRAINT `FK_TIPO_RECEB_FOR_SPLIT_FORN` FOREIGN KEY (`FORNECEDOR_ID`) REFERENCES `modelo_publico`.`cad_forn` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_TIPO_RECEB_FOR_SPLIT_TIPO` FOREIGN KEY (`TIPO_RECEBIMENTO_ID`) REFERENCES `tip_rece` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `transacao_pgto`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `transacao_pgto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `DESCRICAO` varchar(200) NOT NULL DEFAULT '',
  `DATA_CADASTRO` date NOT NULL DEFAULT '0000-00-00',
  `CODIGO_BAIXA_CONTA` int(10) unsigned DEFAULT NULL,
  `CODIGO_BAIXA_CAIXA` int(10) unsigned DEFAULT NULL,
  `CONTA_PAGAR_GERADO_ID` int(10) DEFAULT NULL,
  `CONTA_RECEBER_GERADO_ID` int(10) DEFAULT NULL,
  `SALDO_CREDITO_FORNECEDOR` decimal(10,2) DEFAULT NULL,
  `SALDO_CREDITO_CLIENTE` decimal(10,2) DEFAULT NULL,
  `CLIENTE_ID` int(10) DEFAULT '0',
  `FORNECEDOR_ID` int(10) DEFAULT '0',
  `DATA_BAIXA` date NOT NULL DEFAULT '0000-00-00' COMMENT 'Data da baixa',
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!50001 DROP VIEW IF EXISTS `fluxo_caixa_previsto`*/;
/*!50001 SET @saved_cs_client          = @@character_set_client */;
/*!50001 SET @saved_cs_results         = @@character_set_results */;
/*!50001 SET @saved_col_connection     = @@collation_connection */;
/*!50001 SET character_set_client      = latin1 */;
/*!50001 SET character_set_results     = latin1 */;
/*!50001 SET collation_connection      = latin1_swedish_ci */;
/*!50001 CREATE ALGORITHM=UNDEFINED */
/*!50013  SQL SECURITY DEFINER */
/*!50001 VIEW `fluxo_caixa_previsto` AS select `cr`.`FILIAL` AS `EMPRESA`,'CREDITO' AS `OPERACAO`,`cr`.`VENCIMENTO` AS `DATA`,'RECEBIMENTO' AS `TIPO`,sum(`cr`.`VALOR`) AS `VALOR` from `ct_receb` `cr` where ((isnull(`cr`.`DATA_PGTO`) or (`cr`.`DATA_PGTO` = '0000-00-00') or (`cr`.`DATA_PGTO` = '1899-12-30')) and (isnull(`cr`.`DATA_DESCONTO`) or (`cr`.`DATA_DESCONTO` = '0000-00-00') or (`cr`.`DATA_DESCONTO` = '1899-12-30')) and (isnull(`cr`.`AGRUP_DESTINO`) or (`cr`.`AGRUP_DESTINO` = 0))) group by `cr`.`VENCIMENTO` union all select NULL AS `EMPRESA`,'CREDITO' AS `OPERACAO`,`ch`.`VENCIMENTO` AS `DATA`,'CHEQUE' AS `TIPO`,sum(`ch`.`VALOR`) AS `VALOR` from `cheques` `ch` where (`ch`.`SITUACAO` = 'C') group by `ch`.`VENCIMENTO` union all select NULL AS `EMPRESA`,'CREDITO' AS `OPERACAO`,`c`.`DATA_CREDITO` AS `DATA`,'CARTAO' AS `TIPO`,sum(`c`.`VALOR_BRUTO`) AS `VALOR` from `cartao_mvtos` `c` where (`c`.`BAIXADO` = 'N') group by `c`.`DATA_CREDITO` union all select `cp`.`FILIAL` AS `EMPRESA`,'DEBITO' AS `OPERACAO`,`cp`.`VENCIMENTO` AS `DATA`,'PAGAMENTO' AS `TIPO`,sum(`cp`.`VALOR`) AS `VALOR` from `ct_pagar` `cp` where ((isnull(`cp`.`DATA_PGTO`) or (`cp`.`DATA_PGTO` = '0000-00-00') or (`cp`.`DATA_PGTO` = '1899-12-30')) and (isnull(`cp`.`AGRUP_DESTINO`) or (`cp`.`AGRUP_DESTINO` = 0))) group by `cp`.`VENCIMENTO` union all select NULL AS `EMPRESA`,'DEBITO' AS `OPERACAO`,`ch`.`VENCIMENTO` AS `DATA`,'CHEQUE' AS `TIPO`,sum(`ch`.`VALOR`) AS `VALOR` from `che_emit` `ch` where ((`ch`.`SITUACAO` = 'A') and (`ch`.`VALOR` > 0)) group by `ch`.`VENCIMENTO` order by `DATA` */;
/*!50001 SET character_set_client      = @saved_cs_client */;
/*!50001 SET character_set_results     = @saved_cs_results */;
/*!50001 SET collation_connection      = @saved_col_connection */;
/*!50001 DROP VIEW IF EXISTS `fluxo_caixa_realizado`*/;
/*!50001 SET @saved_cs_client          = @@character_set_client */;
/*!50001 SET @saved_cs_results         = @@character_set_results */;
/*!50001 SET @saved_col_connection     = @@collation_connection */;
/*!50001 SET character_set_client      = latin1 */;
/*!50001 SET character_set_results     = latin1 */;
/*!50001 SET collation_connection      = latin1_swedish_ci */;
/*!50001 CREATE ALGORITHM=UNDEFINED */
/*!50013  SQL SECURITY DEFINER */
/*!50001 VIEW `fluxo_caixa_realizado` AS select `cr`.`FILIAL` AS `EMPRESA`,'CREDITO' AS `OPERACAO`,`cr`.`DATA_PGTO` AS `DATA`,'RECEBIMENTO' AS `TIPO`,(sum(`cr`.`VALOR_PAGO`) - (select coalesce(sum(`cm`.`VALOR_BRUTO`),0) AS `VALOR_BRUTO` from ((`cartao_mvtos` `cm` join `contas_cartoes` `cc` on((`cc`.`CARTAO` = `cm`.`CODIGO`))) join `ct_cartao` `c` on(((`c`.`CARTAO` = `cm`.`CARTAO`) and (`c`.`CONTA` = `cm`.`CONTA`)))) where (`cc`.`CT_RECEB` = `cr`.`CODIGO`))) AS `VALOR` from `ct_receb` `cr` where ((`cr`.`VALOR_PAGO` > 0) and (isnull(`cr`.`DATA_DESCONTO`) or (`cr`.`DATA_DESCONTO` = '0000-00-00') or (`cr`.`DATA_DESCONTO` = '1899-12-30')) and (isnull(`cr`.`CARTORIO`) or (`cr`.`CARTORIO` = '0000-00-00') or (`cr`.`CARTORIO` = '1899-12-30')) and (isnull(`cr`.`CAUCAO`) or (`cr`.`CAUCAO` = '0000-00-00') or (`cr`.`CAUCAO` = '1899-12-30')) and (isnull(`cr`.`INADIMPLENCIA`) or (`cr`.`INADIMPLENCIA` = '0000-00-00') or (`cr`.`INADIMPLENCIA` = '1899-12-30')) and (isnull(`cr`.`AGRUP_DESTINO`) or (`cr`.`AGRUP_DESTINO` = 0))) group by `cr`.`DATA_PGTO` union all select NULL AS `EMPRESA`,'CREDITO' AS `OPERACAO`,`c`.`DATA_CREDITO` AS `DATA`,'CARTAO' AS `TIPO`,sum(`c`.`VALOR_BRUTO`) AS `VALOR` from `cartao_mvtos` `c` where (`c`.`BAIXADO` <> 'N') group by `c`.`DATA_CREDITO` union all select NULL AS `EMPRESA`,'CREDITO' AS `OPERACAO`,`ch`.`DATA_BAIXA` AS `DATA`,'CHEQUE(+)' AS `TIPO`,sum(`ch`.`VALOR`) AS `VALOR` from `cheques` `ch` where (`ch`.`SITUACAO` <> 'C') group by `ch`.`DATA_BAIXA` union all select NULL AS `EMPRESA`,'DEBITO' AS `OPERACAO`,`ch`.`DATA_BAIXA` AS `DATA`,'CHEQUE(-)' AS `TIPO`,sum(`ch`.`VALOR`) AS `VALOR` from `che_emit` `ch` group by `ch`.`DATA_BAIXA` union all select `cp`.`FILIAL` AS `EMPRESA`,'DEBITO' AS `OPERACAO`,`cp`.`DATA_PGTO` AS `DATA`,'PAGAMENTO' AS `TIPO`,sum(`cp`.`VALOR_PAGO`) AS `VALOR` from `ct_pagar` `cp` where ((`cp`.`VALOR_PAGO` > 0) and (isnull(`cp`.`INADIMPLENCIA`) or (`cp`.`INADIMPLENCIA` = '0000-00-00') or (`cp`.`INADIMPLENCIA` = '1899-12-30')) and (isnull(`cp`.`AGRUP_DESTINO`) or (`cp`.`AGRUP_DESTINO` = 0))) group by `cp`.`DATA_PGTO` order by `DATA` */;
/*!50001 SET character_set_client      = @saved_cs_client */;
/*!50001 SET character_set_results     = @saved_cs_results */;
/*!50001 SET collation_connection      = @saved_col_connection */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;


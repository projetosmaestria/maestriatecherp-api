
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
DROP TABLE IF EXISTS `avisoslog`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `avisoslog` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_AVISO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_AVISO` time NOT NULL DEFAULT '00:00:00',
  `HISTORICO` text,
  `USUARIO_ALERTADO` enum('S','N') DEFAULT 'N',
  `VISUALIZADO_USUARIO` enum('S','N') DEFAULT 'N',
  `DATA_VISUALIZADO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_VISUALIZADO` time NOT NULL DEFAULT '00:00:00',
  `TIPO` varchar(30) NOT NULL DEFAULT '' COMMENT 'Vazio = aviso do desktop; RELATORIO, ... = SAX Web',
  `TITULO` varchar(150) NOT NULL DEFAULT '' COMMENT 'Título no sino (o texto fica em HISTORICO)',
  `LINK` varchar(255) NOT NULL DEFAULT '' COMMENT 'Tela do SAX Web aberta ao clicar (caminho relativo)',
  `ARQUIVO` varchar(255) NOT NULL DEFAULT '' COMMENT 'Arquivo gerado para baixar (nome no servidor do SAX Web)',
  `NOME_ARQUIVO` varchar(150) NOT NULL DEFAULT '' COMMENT 'Nome do arquivo ao baixar',
  `REGISTRO_TABELA` varchar(64) NOT NULL DEFAULT '' COMMENT 'Tabela do registro de origem',
  `REGISTRO_ID` varchar(50) NOT NULL DEFAULT '' COMMENT 'Código do registro de origem',
  `SITUACAO` char(1) NOT NULL DEFAULT 'C' COMMENT 'P = em processamento, C = concluída, E = erro',
  `PARAMETROS` mediumtext COMMENT 'JSON com os parâmetros da tarefa em segundo plano',
  `EXPIRA_EM` datetime DEFAULT NULL COMMENT 'Quando o arquivo é apagado',
  PRIMARY KEY (`ID`) USING BTREE,
  KEY `DATA_AVISO` (`DATA_AVISO`) USING BTREE,
  KEY `VISUALIZADO_USUARIO` (`VISUALIZADO_USUARIO`) USING BTREE,
  KEY `ID` (`ID`) USING BTREE,
  KEY `IDX_AVISOSLOG_USUARIO` (`USUARIO_ID`,`VISUALIZADO_USUARIO`,`DATA_AVISO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Log do Sistema';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `conferencia_autorizacao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `conferencia_autorizacao` (
  `JTI` char(36) NOT NULL COMMENT 'Identificador do token de autorizacao (uso unico)',
  `PERMISSAO` varchar(10) NOT NULL COMMENT '580.02 ou 580.04',
  `AUTORIZADOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem autorizou (publico.cad_vend.CODIGO)',
  `AUTORIZADOR` varchar(20) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Conferente que pediu',
  `ORCAMENTO` int(10) NOT NULL DEFAULT '0',
  `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0',
  `ESTACAO` varchar(60) NOT NULL DEFAULT '',
  `CRIADA` datetime NOT NULL,
  `USADA` datetime DEFAULT NULL COMMENT 'NULL = ainda nao usada',
  PRIMARY KEY (`JTI`),
  KEY `IDX_CONFERENCIA_AUTORIZACAO_CRIADA` (`CRIADA`),
  KEY `IDX_CONFERENCIA_AUTORIZACAO_PEDIDO` (`ORCAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Autorizacoes na hora da conferencia (SAX Separacao)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `conferencia_diferenca`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `conferencia_diferenca` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0' COMMENT 'separacao_sessao.ID',
  `DATA_HORA` datetime NOT NULL,
  `ORCAMENTO` int(10) NOT NULL COMMENT 'Pedido (principal.cad_orca.CODIGO)',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Conferente (publico.cad_vend.CODIGO)',
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `ESTACAO` varchar(60) NOT NULL DEFAULT '',
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Item do pedido (pro_orca.SEQUENCIA)',
  `PRODUTO` int(10) NOT NULL DEFAULT '0' COMMENT 'publico.cad_prod.CODIGO',
  `QTDE_ESPERADA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Vendido menos o ja movimentado',
  `QTDE_LIDA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Contado pelo conferente',
  `DIFERENCA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Lido menos esperado (negativo = faltou)',
  `FINALIZOU` char(1) NOT NULL DEFAULT 'S' COMMENT 'S = gravou com a diferenca. N = voltou a ler',
  PRIMARY KEY (`ID`),
  KEY `IDX_CONFERENCIA_DIFERENCA_DATA` (`DATA_HORA`),
  KEY `IDX_CONFERENCIA_DIFERENCA_PEDIDO` (`ORCAMENTO`),
  KEY `IDX_CONFERENCIA_DIFERENCA_USUARIO` (`USUARIO_ID`,`DATA_HORA`),
  KEY `IDX_CONFERENCIA_DIFERENCA_EMPRESA` (`EMPRESA_ID`,`DATA_HORA`),
  KEY `IDX_CONFERENCIA_DIFERENCA_SESSAO` (`SESSAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Diferencas da conferencia as cegas (SAX Separacao)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `etiqueta_emissao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `etiqueta_emissao` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `GERACAO` char(16) NOT NULL COMMENT 'Identifica as linhas de uma mesma geração (um PDF)',
  `DATA_HORA` datetime NOT NULL,
  `USUARIO_ID` int(11) NOT NULL DEFAULT '0',
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `IP` varchar(45) NOT NULL DEFAULT '',
  `MODELO_ID` int(11) DEFAULT NULL COMMENT 'publico.etiqueta_modelo.ID',
  `MODELO_NOME` varchar(100) NOT NULL DEFAULT '' COMMENT 'Nome do modelo na hora da emissão',
  `ORIGEM` varchar(20) NOT NULL COMMENT 'PEDIDO, FATURAMENTO ou CAIXA',
  `REGISTRO_ID` int(11) NOT NULL COMMENT 'cad_orca.CODIGO (pedido e caixa) ou cad_nf.CODIGO (faturamento)',
  `FILIAL` int(11) DEFAULT NULL,
  `QTD_ETIQUETAS` int(11) NOT NULL DEFAULT '0',
  `FORMATO` varchar(10) NOT NULL DEFAULT 'PDF',
  `POSICAO_INICIAL` int(11) NOT NULL DEFAULT '1',
  `DETALHE` varchar(500) NOT NULL DEFAULT '' COMMENT 'Cópias, volumes, itens ou caixas escolhidos',
  PRIMARY KEY (`ID`),
  KEY `idx_etiqueta_emissao_registro` (`ORIGEM`,`REGISTRO_ID`),
  KEY `idx_etiqueta_emissao_modelo` (`MODELO_ID`),
  KEY `idx_etiqueta_emissao_data` (`DATA_HORA`),
  KEY `idx_etiqueta_emissao_geracao` (`GERACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Histórico das emissões de etiquetas do SAX Web';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `log`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `log` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `COMPUTADOR` varchar(30) NOT NULL DEFAULT '',
  `DATA` date NOT NULL DEFAULT '0000-00-00',
  `HORA` time NOT NULL DEFAULT '00:00:00',
  `ACAO` char(1) NOT NULL DEFAULT '',
  `HISTORICO` mediumtext,
  PRIMARY KEY (`CODIGO`),
  KEY `DATA` (`DATA`),
  KEY `CODIGO` (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='Log do Sistema';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `log_alteracao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `log_alteracao` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `DATA_HORA` datetime NOT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do usuário (cad_vend.CODIGO)',
  `APELIDO` varchar(20) NOT NULL DEFAULT '' COMMENT 'Apelido do usuário no momento da ação',
  `ORIGEM` varchar(20) NOT NULL DEFAULT 'SAXWEB',
  `IP` varchar(45) DEFAULT NULL,
  `TABELA` varchar(64) NOT NULL COMMENT 'Tabela principal do cadastro (ex.: cad_forn, cad_status)',
  `REGISTRO_ID` varchar(50) NOT NULL COMMENT 'Código do registro alterado',
  `ACAO` enum('I','A','E') NOT NULL COMMENT 'I = inclusão, A = alteração, E = exclusão',
  `RESUMO` varchar(255) NOT NULL DEFAULT '',
  `ALTERACOES` mediumtext COMMENT 'JSON: [{"campo","rotulo","de","para"}]',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_ALTERACAO_REGISTRO` (`TABELA`,`REGISTRO_ID`,`DATA_HORA`),
  KEY `IDX_LOG_ALTERACAO_USUARIO` (`USUARIO_ID`,`DATA_HORA`),
  KEY `IDX_LOG_ALTERACAO_DATA` (`DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Log de alterações dos cadastros (SAX Web)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `log_dfe`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `log_dfe` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `SERVICO` varchar(20) NOT NULL DEFAULT '' COMMENT 'DIST_NFE, DIST_CTE, CHAVE_NFE, EVENTO_NFE, EVENTO_CTE',
  `AMBIENTE` tinyint(1) NOT NULL DEFAULT '2',
  `STATUS_HTTP` smallint(5) NOT NULL DEFAULT '0' COMMENT '0 = sem resposta',
  `CSTAT` smallint(5) DEFAULT NULL,
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `ULT_NSU` bigint(20) DEFAULT NULL,
  `MAX_NSU` bigint(20) DEFAULT NULL,
  `DOCUMENTOS` smallint(5) NOT NULL DEFAULT '0',
  `ORIGEM` varchar(20) DEFAULT NULL COMMENT 'rotina, buscar, manifestar, xml, testar',
  `USUARIO_ID` int(10) DEFAULT NULL,
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Motivo resumido, sem certificado, senha nem XML',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_DFE_EMPRESA_DATA` (`EMPRESA_ID`,`DATA`),
  KEY `IDX_LOG_DFE_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: chamadas a SEFAZ (Distribuicao DF-e e eventos)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `log_estoque`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `log_estoque` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `DATA_HORA` datetime NOT NULL,
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Código do usuário (cad_vend.CODIGO), 0 = rotina automática',
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `ORIGEM` varchar(10) NOT NULL DEFAULT 'WEB' COMMENT 'WEB, APP ou API (rotina sem usuário)',
  `IP` varchar(45) DEFAULT NULL,
  `OPERACAO` enum('GRAVAR','ESTORNAR','DEFINIR_SALDO','CONVERTER_UNIDADE') NOT NULL,
  `DOC_TIPO` varchar(30) NOT NULL DEFAULT '' COMMENT 'Documento de origem: NOTA, PPCP, LOTE_MONTAGEM, RETALHO, PRODUTO...',
  `DOC_CHAVE` varchar(50) NOT NULL DEFAULT '' COMMENT 'Código do documento (nota, ordem, lote...)',
  `DOC_ITEM` int(10) NOT NULL DEFAULT '0',
  `MVTO_CODIGO` int(10) DEFAULT NULL COMMENT 'mvto_produtos.CODIGO (apagado no estorno)',
  `MVTO_TIPO` varchar(6) NOT NULL DEFAULT '' COMMENT 'mvto_produtos.TIPO (F, P, PU, A...)',
  `ENT_SAI` char(1) NOT NULL DEFAULT '' COMMENT 'E, S ou X (só movimento)',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `SETOR` int(10) NOT NULL DEFAULT '0',
  `REFERENCIA` int(10) NOT NULL DEFAULT '0',
  `QUANTIDADE` decimal(19,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade na unidade do movimento',
  `FATOR_QTDE` decimal(11,7) NOT NULL DEFAULT '1.0000000' COMMENT 'Fator da unidade do movimento',
  `QUANTIDADE_SETOR` decimal(19,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade aplicada ao saldo do setor (com sinal)',
  `SALDO_ANTES` decimal(19,7) NOT NULL DEFAULT '0.0000000',
  `SALDO_DEPOIS` decimal(19,7) NOT NULL DEFAULT '0.0000000',
  `LOTES` text COMMENT 'JSON: [{"lote_serie","quantidade","quantidade_setor"}]',
  `OBSERVACAO` varchar(255) NOT NULL DEFAULT '',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_ESTOQUE_PRODUTO` (`PRODUTO`,`SETOR`,`DATA_HORA`),
  KEY `IDX_LOG_ESTOQUE_DOCUMENTO` (`DOC_TIPO`,`DOC_CHAVE`),
  KEY `IDX_LOG_ESTOQUE_MVTO` (`MVTO_CODIGO`),
  KEY `IDX_LOG_ESTOQUE_DATA` (`DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Log dos movimentos de estoque gravados pelo SAX Web';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `log_magento2`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `log_magento2` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(255) NOT NULL DEFAULT '',
  `STATUS` smallint(5) NOT NULL DEFAULT '0',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL,
  `RESUMO` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_MAGENTO2_EMPRESA` (`EMPRESA_ID`,`DATA`),
  KEY `IDX_LOG_MAGENTO2_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Magento 2: log das chamadas a loja (SAX Web)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `log_plug4market`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `log_plug4market` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `DATA` datetime NOT NULL,
  `METODO` varchar(7) NOT NULL DEFAULT '',
  `ROTA` varchar(250) NOT NULL DEFAULT '' COMMENT 'Caminho sem a URL base e sem a query',
  `STATUS` smallint(5) NOT NULL DEFAULT '0' COMMENT '0 = sem resposta',
  `DURACAO_MS` int(10) NOT NULL DEFAULT '0',
  `TENTATIVA` tinyint(3) unsigned NOT NULL DEFAULT '1',
  `ORIGEM` varchar(30) DEFAULT NULL COMMENT 'testar, token, pedidos, fila...',
  `RESUMO` varchar(500) DEFAULT NULL COMMENT 'Erro resumido, sem token, senha nem dados pessoais',
  PRIMARY KEY (`ID`),
  KEY `IDX_LOG_PLUG4MARKET_EMPRESA_DATA` (`EMPRESA_ID`,`DATA`),
  KEY `IDX_LOG_PLUG4MARKET_DATA` (`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Xkey Marketplace (Plug4Market): chamadas feitas pelo SAX Web';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `log_prod`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `log_prod` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `DATA` date NOT NULL DEFAULT '0000-00-00',
  `HORA` time NOT NULL DEFAULT '00:00:00',
  `PRODUTO` int(10) NOT NULL DEFAULT '0',
  `TABELA` int(10) NOT NULL DEFAULT '0',
  `USUARIO` int(10) NOT NULL DEFAULT '0',
  `CHAVE_ORIGEM` int(10) NOT NULL DEFAULT '0' COMMENT 'CP = 0; CM = Cód. da comp. da margem; CS = 0; FE = Cód. do fatur.; G = Cód. da grade; P = 0; PR = Cód. da produção; RA = 0; RC = 0',
  `ORIGEM` enum('CP','CM','CS','FE','G','P','PR','RA','RC','RE') NOT NULL DEFAULT 'P' COMMENT 'CP=Comp.de Produtos; CM=Comp.da Margem Prod; CS=Comp.de Serviços; FE=Fatur.Entrada; G=Grade; P=Produto; PR=Producao; RA=Reaj.de preços; RC=Recalc.de preços; RE=Receita Engenharia',
  `CUSTO_MEDIO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `ULT_CUSTO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `PRECO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `COMP_MARGEM` decimal(10,3) NOT NULL DEFAULT '0.000',
  `LBV` decimal(10,3) NOT NULL DEFAULT '0.000',
  `PROMOCAO` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  `VALID_PROM` date NOT NULL DEFAULT '0000-00-00',
  `INDICE` decimal(16,7) NOT NULL DEFAULT '0.0000000',
  PRIMARY KEY (`CODIGO`),
  KEY `IDX_LOG_PROD_PRODUTO_DATA` (`PRODUTO`,`DATA`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=COMPACT COMMENT='LOG de Alterações de Custos, Lucros e Preços do Produto';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `log_status`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `log_status` (
  `CODIGO` int(10) NOT NULL AUTO_INCREMENT,
  `COD_GRID` int(10) DEFAULT NULL,
  `COD_GRID_STATUS` int(10) DEFAULT NULL,
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `COMPUTADOR` varchar(30) NOT NULL DEFAULT '',
  `DATA` date NOT NULL DEFAULT '0000-00-00',
  `HORA` time NOT NULL DEFAULT '00:00:00',
  `STATUS` int(10) NOT NULL DEFAULT '0',
  `HISTORICO` text,
  `ORC_OS_PED` int(10) DEFAULT NULL,
  PRIMARY KEY (`CODIGO`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=DYNAMIC COMMENT='Log do Status Contratos/O.S./Orçamentos/Pedidos de Venda';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mensagem`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `mensagem` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `USUARIO_REMETENTE_ID` int(10) NOT NULL DEFAULT '0',
  `USUARIO_DESTINATARIO_ID` int(10) NOT NULL DEFAULT '0',
  `DATA_ENVIO` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  `DATA_LEITURA` datetime DEFAULT NULL,
  `MENSAGEM` text NOT NULL,
  PRIMARY KEY (`ID`),
  KEY `IDX_MENSAGEM_USUARIO_DESTINATARIO_ID` (`USUARIO_DESTINATARIO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `separacao_ocorrencia`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `separacao_ocorrencia` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0' COMMENT 'separacao_sessao.ID',
  `ID_LOCAL` varchar(40) DEFAULT NULL COMMENT 'Identificador da ocorrencia na fila do SAX Separacao',
  `DATA_HORA` datetime NOT NULL,
  `ORCAMENTO` int(10) NOT NULL,
  `TIPO_PEDIDO` char(1) NOT NULL DEFAULT 'V' COMMENT 'V = pedido de venda (cad_orca), C = pedido de compra (cad_comp)',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `USUARIO_ID` int(10) NOT NULL,
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `ESTACAO` varchar(60) NOT NULL DEFAULT '',
  `TIPO` varchar(30) NOT NULL COMMENT 'NAO_ENCONTRADO, FORA_DO_PEDIDO, ACIMA_DO_VENDIDO, LOTE_SERIE, PRODUTO_INATIVO, AVARIA, FALTA, OUTRO',
  `CODIGO_LIDO` varchar(60) NOT NULL DEFAULT '',
  `PRODUTO` int(10) NOT NULL DEFAULT '0' COMMENT 'publico.cad_prod.CODIGO, 0 = código não encontrado',
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Item do pedido (pro_orca.SEQUENCIA), 0 = fora do pedido',
  `QTDE_PEDIDO` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade vendida do item',
  `QTDE_SEPARADA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Quantidade já separada antes da leitura',
  `FATOR_QTDE` decimal(11,7) NOT NULL DEFAULT '1.0000000' COMMENT 'Fator da embalagem lida',
  `MENSAGEM` varchar(255) NOT NULL DEFAULT '' COMMENT 'Mensagem mostrada ao operador',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_SEPARACAO_OCORRENCIA_LOCAL` (`SESSAO_ID`,`ID_LOCAL`),
  KEY `IDX_SEPARACAO_OCORRENCIA_DATA` (`DATA_HORA`),
  KEY `IDX_SEPARACAO_OCORRENCIA_PRODUTO` (`PRODUTO`,`DATA_HORA`),
  KEY `IDX_SEPARACAO_OCORRENCIA_USUARIO` (`USUARIO_ID`,`DATA_HORA`),
  KEY `IDX_SEPARACAO_OCORRENCIA_ORCAMENTO` (`ORCAMENTO`),
  KEY `IDX_SEPARACAO_OCORRENCIA_SESSAO` (`SESSAO_ID`),
  KEY `IDX_SEPARACAO_OCORRENCIA_TIPO` (`TIPO_PEDIDO`,`DATA_HORA`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Leituras recusadas na separação por leitor (SAX Separação)';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `separacao_sessao`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `separacao_sessao` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `ORCAMENTO` int(10) NOT NULL COMMENT 'Pedido (principal.cad_orca.CODIGO)',
  `TIPO_PEDIDO` char(1) NOT NULL DEFAULT 'V' COMMENT 'V = pedido de venda (cad_orca), C = pedido de compra (cad_comp)',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa do pedido (cad_orca.FILIAL)',
  `USUARIO_ID` int(10) NOT NULL COMMENT 'Operador (publico.cad_vend.CODIGO)',
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `ESTACAO` varchar(60) NOT NULL DEFAULT '' COMMENT 'Nome do computador',
  `ORIGEM` varchar(20) NOT NULL DEFAULT 'SAX_SEPARACAO',
  `VERSAO_APP` varchar(20) NOT NULL DEFAULT '',
  `INICIO` datetime NOT NULL,
  `FIM` datetime DEFAULT NULL,
  `RESULTADO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = em andamento, I = separação completa, P = parcial, C = cancelada (sem gravar)',
  `LEITURAS` int(10) NOT NULL DEFAULT '0' COMMENT 'Leituras aceitas',
  `OCORRENCIAS` int(10) NOT NULL DEFAULT '0' COMMENT 'Leituras recusadas',
  `ID_GRAVACAO` varchar(64) DEFAULT NULL COMMENT 'Identificador da gravacao (UUID do SAX Separacao)',
  `RESPOSTA` text COMMENT 'Resultado da gravacao (JSON), devolvido na repeticao',
  PRIMARY KEY (`ID`),
  KEY `IDX_SEPARACAO_SESSAO_INICIO` (`INICIO`),
  KEY `IDX_SEPARACAO_SESSAO_USUARIO` (`USUARIO_ID`,`INICIO`),
  KEY `IDX_SEPARACAO_SESSAO_ORCAMENTO` (`ORCAMENTO`),
  KEY `IDX_SEPARACAO_SESSAO_TIPO` (`TIPO_PEDIDO`,`ORCAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Sessões de separação por leitor (SAX Separação)';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;


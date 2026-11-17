/*** SAX WEB: script_cartao_corporativo.sql ***/

/***CRIANDO TABELA CARTAO_CORPORATIVO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cartao_corporativo` (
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
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_CORP_TIPO_PAGAMENTO` (`TIPO_PAGAMENTO_ID`),
  KEY `IX_CARTAO_CORP_FILIAL` (`FILIAL`),
  KEY `IX_CARTAO_CORP_EMISSOR` (`EMISSOR_ID`),
  KEY `IX_CARTAO_CORP_DESCRICAO` (`DESCRICAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Cartoes de credito corporativos (a pagar)';

/***CRIANDO TABELA CARTAO_PORTADOR***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cartao_portador` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CARTAO_ID` int(11) NOT NULL,
  `COLABORADOR_ID` int(11) NOT NULL COMMENT 'publico.cad_vend',
  `TITULAR` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = titular, N = adicional',
  `FINAL` char(4) NOT NULL DEFAULT '',
  `LIMITE` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '0 = sem limite proprio (vale o do cartao)',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_PORTADOR` (`CARTAO_ID`, `COLABORADOR_ID`),
  KEY `IX_CARTAO_PORTADOR_COLAB` (`COLABORADOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Portadores (titular e adicionais) do cartao corporativo';

/***CRIANDO TABELA CARTAO_COMPRA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cartao_compra` (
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
  KEY `IX_CARTAO_COMPRA_CARTAO_DATA` (`CARTAO_ID`, `DATA_COMPRA`),
  KEY `IX_CARTAO_COMPRA_PORTADOR` (`PORTADOR_ID`),
  KEY `IX_CARTAO_COMPRA_FORNECEDOR` (`FORNECEDOR_ID`),
  KEY `IX_CARTAO_COMPRA_NOTA` (`CHAVE_MVTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Compras no cartao corporativo';

/***CRIANDO TABELA CARTAO_COMPRA_ANEXO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cartao_compra_anexo` (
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

/***CRIANDO TABELA CARTAO_FATURA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cartao_fatura` (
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
  UNIQUE KEY `UK_CARTAO_FATURA_COMPETENCIA` (`CARTAO_ID`, `COMPETENCIA`),
  KEY `IX_CARTAO_FATURA_TITULO` (`TITULO_ID`),
  KEY `IX_CARTAO_FATURA_VENCIMENTO` (`DATA_VENCIMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Faturas do cartao corporativo';

/***CRIANDO TABELA CARTAO_FATURA_ITEM***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cartao_fatura_item` (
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

/***CRIANDO TABELA CARTAO_CONFERENCIA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cartao_conferencia` (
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

/***CRIANDO TABELA CARTAO_CONFERENCIA_LINHA***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_financeiro`.`cartao_conferencia_linha` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONFERENCIA_ID` int(11) NOT NULL,
  `CHAVE` varchar(120) NOT NULL COMMENT 'FITID (OFX) ou data+valor+texto+ordem (CSV)',
  `DATA` date NOT NULL,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `VALOR` decimal(12,2) NOT NULL COMMENT 'Positivo = compra/debito, negativo = credito/estorno',
  `ITEM_ID` int(11) DEFAULT NULL COMMENT 'Item da fatura cruzado (ou lancado a partir da linha)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = so no arquivo, C = conferida, L = lancada pela conferencia, I = ignorada',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_CONF_LINHA` (`CONFERENCIA_ID`, `CHAVE`),
  KEY `IX_CARTAO_CONF_LINHA_ITEM` (`ITEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Linhas do arquivo da fatura e o cruzamento com os itens';

/***INCLUINDO A PERMISSAO 1035 - CARTOES CORPORATIVOS NA ARVORE***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1035 - Cartoes corporativos'), '1035', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `banco_principal`.`permissoes_item` i
 WHERE i.opcao = '136'
   AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1035')
 LIMIT 1;

/***INCLUINDO AS FUNCOES DA PERMISSAO 1035***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1035', 'Cartoes corporativos', 'Consultar', '01', '1035.01', NULL),
  (0, '1035', 'Cartoes corporativos', 'Novo', '02', '1035.02', NULL),
  (0, '1035', 'Cartoes corporativos', 'Alterar', '03', '1035.03', NULL),
  (0, '1035', 'Cartoes corporativos', 'Excluir', '04', '1035.04', NULL),
  (0, '1035', 'Cartoes corporativos', 'Relatorios', '05', '1035.05', NULL),
  (0, '1035', 'Cartoes corporativos', 'Lancar compras', '06', '1035.06', NULL),
  (0, '1035', 'Cartoes corporativos', 'Fechar e reabrir faturas', '07', '1035.07', NULL),
  (0, '1035', 'Cartoes corporativos', 'Pagar faturas', '08', '1035.08', NULL),
  (0, '1035', 'Cartoes corporativos', 'Conferir fatura (OFX/CSV)', '09', '1035.09', NULL),
  (0, '1035', 'Cartoes corporativos', 'Ver compras de todos os portadores', '10', '1035.10', NULL);

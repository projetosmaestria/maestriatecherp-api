-- ==============================================================================
-- Financeiro > Cartões corporativos no SAX Web (15/11/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Controle do cartão de crédito corporativo da empresa usuária (cartão A PAGAR; nada a ver com CADCARTAO/ct_cartao,
-- que são cartões a receber). Tabelas novas, só da web, no _financeiro, sem chave estrangeira (a API confere os
-- códigos ao gravar e responde 422). A estrutura de ct_pagar NÃO muda: cada compra/parcela/encargo é um título comum
-- do contas a pagar e a fatura fechada é um agrupamento de contas a pagar (AGRUP_ORIGEM/AGRUP_DESTINO), que o desktop
-- já entende.
--
--   1. cartao_corporativo          cartão: empresa, emissor, final, bandeira, limite, dias de fechamento/vencimento,
--                                  conta de pagamento, tipo de pagamento ligado, planos dos encargos e regras
--   2. cartao_portador             titular e adicionais (colaborador), com final e limite próprios
--   3. cartao_compra               compra no cartão (à vista ou parcelada), com loja, plano, centro e portador
--   4. cartao_compra_anexo         comprovantes da compra (prestação de contas)
--   5. cartao_fatura               fatura por competência: período, fechamento, vencimento, situação, título e saldo
--   6. cartao_fatura_item          itens da fatura (compra, parcela, encargo, tarifa, estorno/crédito, saldo anterior),
--                                  cada um ligado ao título do ct_pagar (estorno/crédito sem título)
--   7. cartao_conferencia          arquivo da fatura do banco importado (OFX ou CSV)
--   8. cartao_conferencia_linha    linhas do arquivo e o cruzamento com os itens
--   9. Permissão 1035 - Cartões corporativos (Financeiro > Pagamentos, ao lado da 136 - Agrupar/desmembrar)
--
-- Impacto no SAX desktop: nenhum nas tabelas dele. Os títulos gerados são títulos comuns de ct_pagar (o desktop os vê
-- em Pagamentos); a fatura fechada aparece como título agrupado. A permissão 1035 entra também no PERMISSOES.xml e no
-- FINANCEIRO-TREEVIEW.TRV (newsax). Reexecutável (CREATE TABLE IF NOT EXISTS, INSERT IGNORE / NOT EXISTS).
-- Ordem: depois de script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres) e de
-- script_ct_pagar_gatilhos.sql (alçada).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

-- 1. Cartões --------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`cartao_corporativo` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(11) NOT NULL COMMENT 'Empresa dona do cartão (principal.empresas)',
  `DESCRICAO` varchar(60) NOT NULL,
  `EMISSOR_ID` int(11) NOT NULL COMMENT 'Banco/administradora (publico.cad_forn): fornecedor do título da fatura',
  `FINAL` char(4) NOT NULL DEFAULT '' COMMENT 'Quatro últimos dígitos do cartão titular',
  `BANDEIRA` varchar(30) NOT NULL DEFAULT '',
  `LIMITE` decimal(12,2) NOT NULL DEFAULT '0.00',
  `DIA_FECHAMENTO` tinyint(2) NOT NULL,
  `DIA_VENCIMENTO` tinyint(2) NOT NULL,
  `CONTA_ID` int(11) DEFAULT NULL COMMENT 'Conta movimento padrão do pagamento da fatura (ct_mvto)',
  `TIPO_PAGAMENTO_ID` int(11) DEFAULT NULL COMMENT 'Tipo de pagamento (tip_rece) ligado: títulos com ele entram como compras do cartão',
  `PLANO_COMPRAS_ID` int(11) DEFAULT NULL COMMENT 'Plano financeiro sugerido nas compras',
  `CENTRO_CUSTO_ID` int(11) DEFAULT NULL COMMENT 'Centro de custo sugerido nas compras e encargos',
  `PLANO_JUROS_ID` int(11) DEFAULT NULL COMMENT 'Plano dos juros do rotativo',
  `PLANO_IOF_ID` int(11) DEFAULT NULL,
  `PLANO_MULTA_ID` int(11) DEFAULT NULL,
  `PLANO_TARIFA_ID` int(11) DEFAULT NULL COMMENT 'Anuidade e tarifas',
  `COMPROVANTE_OBRIGATORIO` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = fatura só fecha com comprovante em todas as compras',
  `LIMITE_ACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = só avisa quando a compra passa do limite, B = bloqueia',
  `DATA_INICIO` date NOT NULL COMMENT 'Títulos com o tipo de pagamento ligado entram a partir desta data (lançamento)',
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Cartões de crédito corporativos (a pagar)';

-- 2. Portadores -----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`cartao_portador` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CARTAO_ID` int(11) NOT NULL,
  `COLABORADOR_ID` int(11) NOT NULL COMMENT 'publico.cad_vend',
  `TITULAR` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = titular, N = adicional',
  `FINAL` char(4) NOT NULL DEFAULT '',
  `LIMITE` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '0 = sem limite próprio (vale o do cartão)',
  `ATIVO` char(1) NOT NULL DEFAULT 'S',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_PORTADOR` (`CARTAO_ID`, `COLABORADOR_ID`),
  KEY `IX_CARTAO_PORTADOR_COLAB` (`COLABORADOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Portadores (titular e adicionais) do cartão corporativo';

-- 3. Compras --------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`cartao_compra` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CARTAO_ID` int(11) NOT NULL,
  `PORTADOR_ID` int(11) DEFAULT NULL,
  `DATA_COMPRA` date NOT NULL,
  `FORNECEDOR_ID` int(11) NOT NULL COMMENT 'Loja (publico.cad_forn), sem loja cadastrada, o emissor do cartão',
  `DESCRICAO` varchar(120) NOT NULL DEFAULT '',
  `DOCUMENTO` varchar(20) NOT NULL DEFAULT '',
  `VALOR` decimal(12,2) NOT NULL,
  `PARCELAS` tinyint(3) NOT NULL DEFAULT '1',
  `PLANO_ID` int(11) DEFAULT NULL,
  `CENTRO_CUSTO_ID` int(11) DEFAULT NULL,
  `PROJETO_ID` int(11) DEFAULT NULL,
  `ORIGEM` char(1) NOT NULL DEFAULT 'M' COMMENT 'M = lançada na tela, N = nota/título com o tipo de pagamento do cartão, A = arquivo da fatura',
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Compras no cartão corporativo';

-- 4. Comprovantes ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`cartao_compra_anexo` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Comprovantes das compras no cartão corporativo';

-- 5. Faturas --------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`cartao_fatura` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CARTAO_ID` int(11) NOT NULL,
  `COMPETENCIA` char(7) NOT NULL COMMENT 'AAAA-MM do vencimento',
  `DATA_INICIO` date NOT NULL COMMENT 'Primeiro dia de compras da fatura',
  `DATA_FECHAMENTO` date NOT NULL,
  `DATA_VENCIMENTO` date NOT NULL,
  `SITUACAO` char(1) NOT NULL DEFAULT 'A' COMMENT 'A = aberta, F = fechada (paga / paga em parte vêm do título)',
  `TITULO_ID` int(11) DEFAULT NULL COMMENT 'Título da fatura (ct_pagar) gerado no fechamento',
  `GRUPO` int(11) DEFAULT NULL COMMENT 'Grupo do agrupamento (ct_pagar.AGRUP_ORIGEM do título da fatura)',
  `VALOR_TOTAL` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT 'Total no fechamento',
  `SALDO_LEVADO` decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT 'Saldo não pago levado para a fatura seguinte',
  `SALDO_TITULO_ID` int(11) DEFAULT NULL COMMENT 'Título do saldo (restante da baixa parcial)',
  `FECHADA_EM` datetime DEFAULT NULL,
  `FECHADA_POR` int(11) DEFAULT NULL,
  `CRIADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_FATURA_COMPETENCIA` (`CARTAO_ID`, `COMPETENCIA`),
  KEY `IX_CARTAO_FATURA_TITULO` (`TITULO_ID`),
  KEY `IX_CARTAO_FATURA_VENCIMENTO` (`DATA_VENCIMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Faturas do cartão corporativo';

-- 6. Itens da fatura ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`cartao_fatura_item` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `FATURA_ID` int(11) NOT NULL,
  `COMPRA_ID` int(11) DEFAULT NULL,
  `TITULO_ID` int(11) DEFAULT NULL COMMENT 'Título do ct_pagar (estorno/crédito não tem título)',
  `TIPO` varchar(10) NOT NULL COMMENT 'compra, parcela, encargo, tarifa, estorno, saldo',
  `ENCARGO` varchar(10) DEFAULT NULL COMMENT 'juros, iof, multa (só no tipo encargo)',
  `PARCELA` tinyint(3) NOT NULL DEFAULT '1',
  `PARCELAS` tinyint(3) NOT NULL DEFAULT '1',
  `DATA` date NOT NULL,
  `DESCRICAO` varchar(120) NOT NULL DEFAULT '',
  `VALOR` decimal(12,2) NOT NULL COMMENT 'Negativo no estorno/crédito',
  `PORTADOR_ID` int(11) DEFAULT NULL,
  `PLANO_ID` int(11) DEFAULT NULL,
  `CENTRO_CUSTO_ID` int(11) DEFAULT NULL,
  `ORIGEM` char(1) NOT NULL DEFAULT 'M' COMMENT 'M = tela, N = título com o tipo de pagamento, A = arquivo da fatura, S = saldo da fatura anterior',
  `USUARIO_ID` int(11) DEFAULT NULL,
  `CRIADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_ITEM_TITULO` (`TITULO_ID`),
  KEY `IX_CARTAO_ITEM_FATURA` (`FATURA_ID`),
  KEY `IX_CARTAO_ITEM_COMPRA` (`COMPRA_ID`),
  KEY `IX_CARTAO_ITEM_PORTADOR` (`PORTADOR_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Itens da fatura do cartão corporativo';

-- 7. Conferência pelo arquivo da fatura -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`cartao_conferencia` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Arquivos da fatura do banco importados para conferência';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`cartao_conferencia_linha` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `CONFERENCIA_ID` int(11) NOT NULL,
  `CHAVE` varchar(120) NOT NULL COMMENT 'FITID (OFX) ou data+valor+texto+ordem (CSV)',
  `DATA` date NOT NULL,
  `DESCRICAO` varchar(255) NOT NULL DEFAULT '',
  `VALOR` decimal(12,2) NOT NULL COMMENT 'Positivo = compra/débito, negativo = crédito/estorno',
  `ITEM_ID` int(11) DEFAULT NULL COMMENT 'Item da fatura cruzado (ou lançado a partir da linha)',
  `SITUACAO` char(1) NOT NULL DEFAULT 'P' COMMENT 'P = só no arquivo, C = conferida, L = lançada pela conferência, I = ignorada',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_CARTAO_CONF_LINHA` (`CONFERENCIA_ID`, `CHAVE`),
  KEY `IX_CARTAO_CONF_LINHA_ITEM` (`ITEM_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Linhas do arquivo da fatura e o cruzamento com os itens';

-- 8. Permissão 1035 - Cartões corporativos --------------------------------------------------------------------------
-- Ao lado da 136 - Agrupar/desmembrar (Financeiro > Pagamentos), com o mesmo recuo do nome.
USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1035 - Cartões corporativos'), '1035', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '136'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1035')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1035', 'Cartões corporativos', 'Consultar', '01', '1035.01', NULL),
  (0, '1035', 'Cartões corporativos', 'Novo', '02', '1035.02', NULL),
  (0, '1035', 'Cartões corporativos', 'Alterar', '03', '1035.03', NULL),
  (0, '1035', 'Cartões corporativos', 'Excluir', '04', '1035.04', NULL),
  (0, '1035', 'Cartões corporativos', 'Relatórios', '05', '1035.05', NULL),
  (0, '1035', 'Cartões corporativos', 'Lançar compras', '06', '1035.06', NULL),
  (0, '1035', 'Cartões corporativos', 'Fechar e reabrir faturas', '07', '1035.07', NULL),
  (0, '1035', 'Cartões corporativos', 'Pagar faturas', '08', '1035.08', NULL),
  (0, '1035', 'Cartões corporativos', 'Conferir fatura (OFX/CSV)', '09', '1035.09', NULL),
  (0, '1035', 'Cartões corporativos', 'Ver compras de todos os portadores', '10', '1035.10', NULL);

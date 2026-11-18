-- ==============================================================================
-- Financeiro > Conciliação marketplace (SAX Web), começando pelo Mercado Livre — etapa 1 (base)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Decisões: api/docs/conciliacao_marketplace/00_decisoes.md; revisão do banco: 03_etapa1_base.md
--
--   _principal (tabelas novas, só do SAX Web)
--   1. marketplace_conta        contas do marketplace conectadas pela Loja de integrações (OAuth), várias por
--                               empresa; acessos (access/refresh token) criptografados pela API (AES-256-GCM, chave
--                               fora do banco); conta movimento "Mercado Pago", conta do saque, fornecedor e tipo de
--                               pagamento dos títulos de tarifa e tolerância própria (vazia = a da empresa)
--   2. marketplace_arquivo      relatórios trazidos pela API ou importados (hash único por conta e fonte: o mesmo
--                               arquivo não é lido duas vezes), período, saldos inicial e final, totais
--   3. marketplace_movimento    uma linha por movimento do relatório de liberações do Mercado Pago ou por cobrança do
--                               faturamento do Mercado Livre: pedido, carrinho, pagamento, envio, tipo, valores por
--                               tarifa, data de liberação, saldo, origem API/arquivo, linha original (JSON) e a chave
--                               única que impede duplicar ao reimportar; situação da conciliação e vínculos (pedido,
--                               título, lote)
--   4. marketplace_parametro    plano financeiro, centro de custo, fornecedor e tipo de pagamento padrão de cada tipo
--                               de movimento (comissão, frete, parcelamento, Full...), por empresa (CONTA_ID = 0) ou
--                               por conta do marketplace
--   _principal (tabelas do SAX desktop)
--   5. ENUM conciliacao_financeiro_marketplace.MARKETPLACE + 'MERCADO_PAGO' (o desktop já grava esse valor) e
--      tipo_lancamento_comis_marketplace.LAYOUT_MARKETPLACE_CONCILIACAO + 'PAGAR.ME', 'WEBCONTINENTAL', 'SHOPEE',
--      'MERCADO_PAGO' (mesma ordem do uEnumConciliacaoMarketPlace.pas); só acrescenta o que falta, nunca tira
--   6. colunas no fim, anuláveis: conciliacao_financeiro_marketplace.MARKETPLACE_CONTA_ID (lote feito pela web),
--      conciliacao_mktp_conta_receber.MARKETPLACE_MOVIMENTO_ID e conciliacao_mktp_conciliacao_sax.MARKETPLACE_MOVIMENTO_ID
--      (estorno por pedido); conciliacao_mktp_conta_receber.CONTA_RECEBER_ID passa a aceitar nulo (órfãos)
--   7. índices nos vínculos (lote, título, lançamento, comissão)
--   8. órfãos viram NULL (nada é excluído): vínculo com lote, título ou lançamento que não existe mais
--   9. empresa_parametros.marketplace_tolerancia (diferença aceita entre o valor liberado e o título)
--  10. permissão 465: funções .01 Acessar, .02 Processar, .03 Estornar (já vêm do desktop; incluídas só se faltarem)
--      e a nova .04 Conectar conta (também no PERMISSOES.xml do desktop)
--
-- Sem chave estrangeira (o desktop grava 0 para "sem vínculo"; a API valida os códigos ao gravar).
-- Impacto no SAX desktop: nenhum na lógica. O desktop lê as tabelas de lote e vínculo por campos persistentes e
-- grava só os campos dele; as colunas novas aceitam NULL. Os valores novos dos ENUM só são acrescentados no fim.
-- Reexecutável (só cria/altera o que falta). Rodar depois do script_separacao_caixa_parametros.sql (empresa_parametros).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- ------------------------------------------------------------------------------
-- 1. Contas conectadas
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `marketplace_conta` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` INT(10) NOT NULL COMMENT 'empresas.CODIGO (filial dona da conta)',
  `PLATAFORMA` VARCHAR(20) NOT NULL DEFAULT 'MERCADO_LIVRE' COMMENT 'MERCADO_LIVRE (Mercado Livre + Mercado Pago do mesmo vendedor)',
  `USUARIO_EXTERNO_ID` VARCHAR(30) NOT NULL COMMENT 'user_id do vendedor no marketplace',
  `APELIDO` VARCHAR(60) NOT NULL DEFAULT '' COMMENT 'Nome dado pelo usuário (ex.: Loja principal)',
  `NOME_EXTERNO` VARCHAR(100) NOT NULL DEFAULT '' COMMENT 'Apelido (nickname) da conta no marketplace',
  `ACCESS_TOKEN` TEXT COMMENT 'Criptografado pela API (AES-256-GCM); nunca em texto',
  `REFRESH_TOKEN` TEXT COMMENT 'Criptografado pela API; uso único no Mercado Livre: cada renovação grava o novo',
  `TOKEN_EXPIRA_EM` DATETIME DEFAULT NULL COMMENT 'Validade do access token (hora local)',
  `ESCOPOS` VARCHAR(255) NOT NULL DEFAULT '',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A ativa, R precisa autorizar de novo, D desconectada',
  `ULTIMO_ERRO` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Última falha de renovação ou de sincronização (sem dados de acesso)',
  `ULTIMA_RENOVACAO` DATETIME DEFAULT NULL,
  `ULTIMA_SINCRONIZACAO` DATETIME DEFAULT NULL,
  `RELATORIO_CONFIGURADO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = configuração do relatório de liberações gravada no Mercado Pago',
  `CONTA_MOVIMENTO_ID` INT(10) DEFAULT NULL COMMENT 'ct_mvto.CODIGO: conta "Mercado Pago" das baixas e tarifas',
  `CONTA_SAQUE_ID` INT(10) DEFAULT NULL COMMENT 'ct_mvto.CODIGO: conta bancária que recebe os saques (transferência)',
  `FORNECEDOR_ID` INT(10) DEFAULT NULL COMMENT 'cad_forn.CODIGO dos títulos a pagar das tarifas',
  `TIPO_PAGAMENTO_ID` INT(10) DEFAULT NULL COMMENT 'tip_rece.CODIGO dos títulos a pagar das tarifas',
  `TOLERANCIA` DECIMAL(15,2) DEFAULT NULL COMMENT 'Diferença aceita; NULL = a da empresa (empresa_parametros.marketplace_tolerancia)',
  `CONECTADA_EM` DATETIME DEFAULT NULL,
  `CONECTADA_POR` INT(10) NOT NULL DEFAULT 0,
  `DESCONECTADA_EM` DATETIME DEFAULT NULL,
  `DESCONECTADA_POR` INT(10) NOT NULL DEFAULT 0,
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  `ATUALIZADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_MARKETPLACE_CONTA_EXTERNA` (`PLATAFORMA`, `USUARIO_EXTERNO_ID`),
  KEY `IX_MARKETPLACE_CONTA_EMPRESA` (`EMPRESA_ID`, `SITUACAO`),
  KEY `IX_MARKETPLACE_CONTA_MOVIMENTO` (`CONTA_MOVIMENTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: contas de marketplace conectadas (OAuth), acessos criptografados';

-- ------------------------------------------------------------------------------
-- 2. Relatórios trazidos ou importados
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `marketplace_arquivo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONTA_ID` INT(11) NOT NULL COMMENT 'marketplace_conta.ID',
  `EMPRESA_ID` INT(10) NOT NULL,
  `FONTE` VARCHAR(12) NOT NULL DEFAULT 'LIBERACAO' COMMENT 'LIBERACAO (relatório de liberações do Mercado Pago) ou FATURAMENTO (Mercado Livre)',
  `ORIGEM` VARCHAR(7) NOT NULL DEFAULT 'API' COMMENT 'API ou ARQUIVO (importado pelo usuário)',
  `NOME_ARQUIVO` VARCHAR(150) NOT NULL DEFAULT '',
  `HASH` CHAR(64) NOT NULL COMMENT 'SHA-256 do conteúdo',
  `PERIODO` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'Faturamento: chave do período (primeiro dia do mês)',
  `DATA_INICIAL` DATETIME DEFAULT NULL,
  `DATA_FINAL` DATETIME DEFAULT NULL,
  `SALDO_INICIAL` DECIMAL(15,2) DEFAULT NULL,
  `SALDO_FINAL` DECIMAL(15,2) DEFAULT NULL,
  `QTD_LINHAS` INT(11) NOT NULL DEFAULT 0,
  `QTD_NOVAS` INT(11) NOT NULL DEFAULT 0 COMMENT 'Movimentos gravados pela primeira vez',
  `TOTAL_CREDITOS` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `TOTAL_DEBITOS` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `AVISOS` TEXT COMMENT 'JSON: colunas que faltaram, linhas ignoradas',
  `IMPORTADO_EM` DATETIME DEFAULT NULL,
  `IMPORTADO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT '0 = rotina automática',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_MARKETPLACE_ARQUIVO_HASH` (`CONTA_ID`, `FONTE`, `HASH`),
  KEY `IX_MARKETPLACE_ARQUIVO_PERIODO` (`CONTA_ID`, `DATA_INICIAL`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: relatórios do marketplace trazidos pela API ou importados';

-- ------------------------------------------------------------------------------
-- 3. Movimentos (liberações e faturamento)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `marketplace_movimento` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONTA_ID` INT(11) NOT NULL COMMENT 'marketplace_conta.ID',
  `EMPRESA_ID` INT(10) NOT NULL,
  `ARQUIVO_ID` INT(11) DEFAULT NULL COMMENT 'marketplace_arquivo.ID que trouxe o movimento pela primeira vez',
  `FONTE` VARCHAR(12) NOT NULL DEFAULT 'LIBERACAO' COMMENT 'LIBERACAO ou FATURAMENTO',
  `ORIGEM` VARCHAR(7) NOT NULL DEFAULT 'API' COMMENT 'API ou ARQUIVO',
  `CHAVE` CHAR(64) NOT NULL COMMENT 'SHA-256 da identidade do movimento (ver services/marketplace/mercado_livre/movimentos.js)',
  `TIPO_REGISTRO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'RECORD_TYPE (release...)',
  `DESCRICAO` VARCHAR(60) NOT NULL DEFAULT '' COMMENT 'DESCRIPTION (payment, refund, payout, shipping...) ou tipo da cobrança',
  `TIPO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Classificação do SAX Web (venda, devolucao, saque, reserva, full...)',
  `DATA_LIBERACAO` DATETIME DEFAULT NULL COMMENT 'DATE: quando afetou o saldo disponível (hora de Brasília)',
  `DATA_TRANSACAO` DATETIME DEFAULT NULL,
  `DATA_APROVACAO` DATETIME DEFAULT NULL,
  `PAGAMENTO_ID` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'SOURCE_ID / operation_id (pagamento do Mercado Pago)',
  `REFERENCIA_EXTERNA` VARCHAR(100) NOT NULL DEFAULT '' COMMENT 'EXTERNAL_REFERENCE',
  `PEDIDO_EXTERNO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'ORDER_ID (pedido do Mercado Livre)',
  `CARRINHO_EXTERNO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'PACK_ID (carrinho)',
  `ENVIO_EXTERNO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'SHIPPING_ID',
  `MODO_ENVIO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'SHIPMENT_MODE',
  `ITEM_EXTERNO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'ITEM_ID (anúncio)',
  `SKU` VARCHAR(60) NOT NULL DEFAULT '',
  `MEIO_PAGAMENTO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'PAYMENT_METHOD',
  `TIPO_MEIO_PAGAMENTO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'PAYMENT_METHOD_TYPE',
  `PARCELAS` INT(11) NOT NULL DEFAULT 0 COMMENT 'INSTALLMENTS',
  `MOEDA` CHAR(3) NOT NULL DEFAULT 'BRL',
  `VALOR_BRUTO` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'GROSS_AMOUNT (negativo nas devoluções)',
  `VALOR_CREDITO` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'NET_CREDIT_AMOUNT',
  `VALOR_DEBITO` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'NET_DEBIT_AMOUNT',
  `VALOR_VENDEDOR` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'SELLER_AMOUNT',
  `TARIFA_MARKETPLACE` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'MP_FEE_AMOUNT (tarifa do Mercado Pago e/ou Mercado Livre)',
  `TARIFA_PARCELAMENTO` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'FINANCING_FEE_AMOUNT',
  `TARIFA_FRETE` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'SHIPPING_FEE_AMOUNT',
  `IMPOSTOS` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'TAXES_AMOUNT',
  `CUPOM` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'COUPON_AMOUNT',
  `CUPOM_VENDEDOR` DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'EFFECTIVE_COUPON_AMOUNT (parte paga pelo vendedor)',
  `SALDO` DECIMAL(15,2) DEFAULT NULL COMMENT 'BALANCE_AMOUNT (saldo logo depois do movimento)',
  `PERIODO` VARCHAR(10) NOT NULL DEFAULT '' COMMENT 'Faturamento: chave do período',
  `COBRANCA_TIPO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Faturamento: tipo da cobrança',
  `COBRANCA_SUBTIPO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Faturamento: subtipo (ex.: CFONPN)',
  `DOCUMENTO_EXTERNO` VARCHAR(40) NOT NULL DEFAULT '' COMMENT 'Faturamento: documento (fatura/nota de crédito)',
  `DADOS` TEXT COMMENT 'Linha original (JSON), porque o Mercado Pago apaga os dados depois de 12 meses',
  `SITUACAO` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P pendente, C conciliado, D divergente, I ignorado, E estornado',
  `MOTIVO` VARCHAR(255) NOT NULL DEFAULT '',
  `PEDIDO_ID` INT(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO casado',
  `CONTA_RECEBER_ID` INT(10) DEFAULT NULL COMMENT 'ct_receb.CODIGO (primeira parcela baixada; as demais em conciliacao_mktp_conta_receber)',
  `LOTE_ID` INT(10) DEFAULT NULL COMMENT 'conciliacao_financeiro_marketplace.ID',
  `CONCILIADO_EM` DATETIME DEFAULT NULL,
  `CONCILIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_MARKETPLACE_MOVIMENTO_CHAVE` (`CONTA_ID`, `FONTE`, `CHAVE`),
  KEY `IX_MARKETPLACE_MOVIMENTO_DATA` (`CONTA_ID`, `DATA_LIBERACAO`),
  KEY `IX_MARKETPLACE_MOVIMENTO_SITUACAO` (`EMPRESA_ID`, `SITUACAO`, `DATA_LIBERACAO`),
  KEY `IX_MARKETPLACE_MOVIMENTO_PEDIDO_EXT` (`PEDIDO_EXTERNO`),
  KEY `IX_MARKETPLACE_MOVIMENTO_CARRINHO_EXT` (`CARRINHO_EXTERNO`),
  KEY `IX_MARKETPLACE_MOVIMENTO_PAGAMENTO` (`PAGAMENTO_ID`),
  KEY `IX_MARKETPLACE_MOVIMENTO_PEDIDO` (`PEDIDO_ID`),
  KEY `IX_MARKETPLACE_MOVIMENTO_TITULO` (`CONTA_RECEBER_ID`),
  KEY `IX_MARKETPLACE_MOVIMENTO_LOTE` (`LOTE_ID`),
  KEY `IX_MARKETPLACE_MOVIMENTO_ARQUIVO` (`ARQUIVO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: movimentos do relatório de liberações (Mercado Pago) e do faturamento (Mercado Livre)';

-- ------------------------------------------------------------------------------
-- 4. Padrões por tipo de movimento
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `marketplace_parametro` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` INT(10) NOT NULL,
  `CONTA_ID` INT(11) NOT NULL DEFAULT 0 COMMENT '0 = padrão da empresa; senão marketplace_conta.ID',
  `TIPO` VARCHAR(30) NOT NULL COMMENT 'Tipo de movimento (catálogo em services/marketplace/mercado_livre/tipos.js)',
  `PLANO_FINANCEIRO_ID` INT(10) DEFAULT NULL COMMENT 'plano financeiro (cad_plano)',
  `CENTRO_CUSTO_ID` INT(10) DEFAULT NULL,
  `FORNECEDOR_ID` INT(10) DEFAULT NULL COMMENT 'NULL = o da conta',
  `TIPO_PAGAMENTO_ID` INT(10) DEFAULT NULL COMMENT 'NULL = o da conta',
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  `ATUALIZADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_MARKETPLACE_PARAMETRO` (`EMPRESA_ID`, `CONTA_ID`, `TIPO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: plano, centro de custo e fornecedor padrão de cada tipo de movimento do marketplace';

-- ------------------------------------------------------------------------------
-- 5. ENUM das tabelas do desktop (só acrescenta no fim o que falta; mantém NULL/padrão da coluna)
-- ------------------------------------------------------------------------------
SET @tipo := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_financeiro_marketplace' AND COLUMN_NAME = 'MARKETPLACE');
SET @novo := IF(@tipo IS NOT NULL AND LOCATE('''MERCADO_PAGO''', @tipo) = 0, CONCAT(LEFT(@tipo, LENGTH(@tipo) - 1), ',''MERCADO_PAGO'')'), @tipo);
SET @sql := IF(@tipo IS NOT NULL AND @novo <> @tipo,
  CONCAT('ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_financeiro_marketplace` MODIFY COLUMN `MARKETPLACE` ', @novo, ' NOT NULL DEFAULT ''B2W'''),
  'SELECT ''conciliacao_financeiro_marketplace.MARKETPLACE já tem MERCADO_PAGO (ou a tabela não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tipo := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'tipo_lancamento_comis_marketplace' AND COLUMN_NAME = 'LAYOUT_MARKETPLACE_CONCILIACAO');
SET @novo := @tipo;
SET @novo := IF(@novo IS NOT NULL AND LOCATE('''PAGAR.ME''', @novo) = 0, CONCAT(LEFT(@novo, LENGTH(@novo) - 1), ',''PAGAR.ME'')'), @novo);
SET @novo := IF(@novo IS NOT NULL AND LOCATE('''WEBCONTINENTAL''', @novo) = 0, CONCAT(LEFT(@novo, LENGTH(@novo) - 1), ',''WEBCONTINENTAL'')'), @novo);
SET @novo := IF(@novo IS NOT NULL AND LOCATE('''SHOPEE''', @novo) = 0, CONCAT(LEFT(@novo, LENGTH(@novo) - 1), ',''SHOPEE'')'), @novo);
SET @novo := IF(@novo IS NOT NULL AND LOCATE('''MERCADO_PAGO''', @novo) = 0, CONCAT(LEFT(@novo, LENGTH(@novo) - 1), ',''MERCADO_PAGO'')'), @novo);
SET @sql := IF(@tipo IS NOT NULL AND @novo <> @tipo,
  CONCAT('ALTER TABLE `${DB_PREFIX}_principal`.`tipo_lancamento_comis_marketplace` MODIFY COLUMN `LAYOUT_MARKETPLACE_CONCILIACAO` ', @novo, ' NOT NULL DEFAULT ''B2W'''),
  'SELECT ''tipo_lancamento_comis_marketplace.LAYOUT_MARKETPLACE_CONCILIACAO já completo (ou a tabela não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 6. Colunas novas no fim das tabelas do desktop (anuláveis)
-- ------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_financeiro_marketplace' AND COLUMN_NAME = 'MARKETPLACE_CONTA_ID');
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_financeiro_marketplace');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_financeiro_marketplace` ADD COLUMN `MARKETPLACE_CONTA_ID` INT(11) DEFAULT NULL COMMENT ''SAX Web: marketplace_conta.ID do lote (NULL = lote do desktop)''',
  'SELECT ''conciliacao_financeiro_marketplace.MARKETPLACE_CONTA_ID já existe (ou a tabela não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conta_receber' AND COLUMN_NAME = 'MARKETPLACE_MOVIMENTO_ID');
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conta_receber');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conta_receber` ADD COLUMN `MARKETPLACE_MOVIMENTO_ID` INT(11) DEFAULT NULL COMMENT ''SAX Web: marketplace_movimento.ID que baixou o título (estorno por pedido)''',
  'SELECT ''conciliacao_mktp_conta_receber.MARKETPLACE_MOVIMENTO_ID já existe (ou a tabela não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conciliacao_sax' AND COLUMN_NAME = 'MARKETPLACE_MOVIMENTO_ID');
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conciliacao_sax');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conciliacao_sax` ADD COLUMN `MARKETPLACE_MOVIMENTO_ID` INT(11) DEFAULT NULL COMMENT ''SAX Web: marketplace_movimento.ID do lançamento (estorno por pedido)''',
  'SELECT ''conciliacao_mktp_conciliacao_sax.MARKETPLACE_MOVIMENTO_ID já existe (ou a tabela não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- CONTA_RECEBER_ID era NOT NULL DEFAULT 0: passa a aceitar nulo para o vínculo órfão (o desktop continua gravando o código)
SET @nulo := (SELECT IS_NULLABLE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conta_receber' AND COLUMN_NAME = 'CONTA_RECEBER_ID');
SET @sql := IF(@nulo = 'NO',
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conta_receber` MODIFY COLUMN `CONTA_RECEBER_ID` INT(10) NULL DEFAULT 0',
  'SELECT ''conciliacao_mktp_conta_receber.CONTA_RECEBER_ID já aceita nulo (ou a tabela não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- CONCILIACAO_ID (mv_conta) idem
SET @nulo := (SELECT IS_NULLABLE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conciliacao_sax' AND COLUMN_NAME = 'CONCILIACAO_ID');
SET @sql := IF(@nulo = 'NO',
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conciliacao_sax` MODIFY COLUMN `CONCILIACAO_ID` INT(10) NULL DEFAULT 0',
  'SELECT ''conciliacao_mktp_conciliacao_sax.CONCILIACAO_ID já aceita nulo (ou a tabela não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 7. Índices nos vínculos (só cria o que falta)
-- ------------------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conta_receber');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conta_receber' AND INDEX_NAME = 'IX_MKTP_CR_LOTE');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conta_receber` ADD INDEX `IX_MKTP_CR_LOTE` (`CONCILIACAO_FINANCEIRO_MKTP_ID`)',
  'SELECT ''IX_MKTP_CR_LOTE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conta_receber' AND INDEX_NAME = 'IX_MKTP_CR_TITULO');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conta_receber` ADD INDEX `IX_MKTP_CR_TITULO` (`CONTA_RECEBER_ID`)',
  'SELECT ''IX_MKTP_CR_TITULO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conta_receber' AND INDEX_NAME = 'IX_MKTP_CR_MOVIMENTO');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conta_receber` ADD INDEX `IX_MKTP_CR_MOVIMENTO` (`MARKETPLACE_MOVIMENTO_ID`)',
  'SELECT ''IX_MKTP_CR_MOVIMENTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conciliacao_sax');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conciliacao_sax' AND INDEX_NAME = 'IX_MKTP_SAX_LOTE');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conciliacao_sax` ADD INDEX `IX_MKTP_SAX_LOTE` (`CONCILIACAO_FINANCEIRO_MKTP_ID`)',
  'SELECT ''IX_MKTP_SAX_LOTE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conciliacao_sax' AND INDEX_NAME = 'IX_MKTP_SAX_LANCAMENTO');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conciliacao_sax` ADD INDEX `IX_MKTP_SAX_LANCAMENTO` (`CONCILIACAO_ID`)',
  'SELECT ''IX_MKTP_SAX_LANCAMENTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_mktp_conciliacao_sax' AND INDEX_NAME = 'IX_MKTP_SAX_MOVIMENTO');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_mktp_conciliacao_sax` ADD INDEX `IX_MKTP_SAX_MOVIMENTO` (`MARKETPLACE_MOVIMENTO_ID`)',
  'SELECT ''IX_MKTP_SAX_MOVIMENTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_financeiro_marketplace');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_financeiro_marketplace' AND INDEX_NAME = 'IX_MKTP_LOTE_DATA');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_financeiro_marketplace` ADD INDEX `IX_MKTP_LOTE_DATA` (`DATA_CONCILIACAO`)',
  'SELECT ''IX_MKTP_LOTE_DATA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'conciliacao_financeiro_marketplace' AND INDEX_NAME = 'IX_MKTP_LOTE_CONTA');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`conciliacao_financeiro_marketplace` ADD INDEX `IX_MKTP_LOTE_CONTA` (`MARKETPLACE_CONTA_ID`)',
  'SELECT ''IX_MKTP_LOTE_CONTA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'comissao_marketplace');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'comissao_marketplace' AND INDEX_NAME = 'IX_COMISSAO_MKTP_LOTE');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`comissao_marketplace` ADD INDEX `IX_COMISSAO_MKTP_LOTE` (`CONCILIACAO_FINANCEIRO_MKTP_ID`)',
  'SELECT ''IX_COMISSAO_MKTP_LOTE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'comissao_marketplace' AND INDEX_NAME = 'IX_COMISSAO_MKTP_TIPO_LANC');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`comissao_marketplace` ADD INDEX `IX_COMISSAO_MKTP_TIPO_LANC` (`TIPO_LANCAMENTO_ID`)',
  'SELECT ''IX_COMISSAO_MKTP_TIPO_LANC já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 8. Órfãos viram NULL (nenhum registro é excluído; 0 = "sem vínculo" do desktop fica como está)
-- ------------------------------------------------------------------------------
UPDATE `${DB_PREFIX}_principal`.`conciliacao_mktp_conta_receber` v
  LEFT JOIN `${DB_PREFIX}_principal`.`conciliacao_financeiro_marketplace` l ON l.ID = v.CONCILIACAO_FINANCEIRO_MKTP_ID
   SET v.CONCILIACAO_FINANCEIRO_MKTP_ID = NULL
 WHERE v.CONCILIACAO_FINANCEIRO_MKTP_ID IS NOT NULL AND v.CONCILIACAO_FINANCEIRO_MKTP_ID <> 0 AND l.ID IS NULL;

UPDATE `${DB_PREFIX}_principal`.`conciliacao_mktp_conta_receber` v
  LEFT JOIN `${DB_PREFIX}_financeiro`.`ct_receb` r ON r.CODIGO = v.CONTA_RECEBER_ID
   SET v.CONTA_RECEBER_ID = NULL
 WHERE v.CONTA_RECEBER_ID IS NOT NULL AND v.CONTA_RECEBER_ID <> 0 AND r.CODIGO IS NULL;

UPDATE `${DB_PREFIX}_principal`.`conciliacao_mktp_conciliacao_sax` v
  LEFT JOIN `${DB_PREFIX}_principal`.`conciliacao_financeiro_marketplace` l ON l.ID = v.CONCILIACAO_FINANCEIRO_MKTP_ID
   SET v.CONCILIACAO_FINANCEIRO_MKTP_ID = NULL
 WHERE v.CONCILIACAO_FINANCEIRO_MKTP_ID IS NOT NULL AND v.CONCILIACAO_FINANCEIRO_MKTP_ID <> 0 AND l.ID IS NULL;

-- Lançamento apagado (o estorno do desktop apaga o mv_conta e mantém o vínculo: o lote fica com DATA_ESTORNO)
UPDATE `${DB_PREFIX}_principal`.`conciliacao_mktp_conciliacao_sax` v
  LEFT JOIN `${DB_PREFIX}_financeiro`.`mv_conta` m ON m.CODIGO = v.CONCILIACAO_ID
   SET v.CONCILIACAO_ID = NULL
 WHERE v.CONCILIACAO_ID IS NOT NULL AND v.CONCILIACAO_ID <> 0 AND m.CODIGO IS NULL;

UPDATE `${DB_PREFIX}_principal`.`comissao_marketplace` c
  LEFT JOIN `${DB_PREFIX}_principal`.`conciliacao_financeiro_marketplace` l ON l.ID = c.CONCILIACAO_FINANCEIRO_MKTP_ID
   SET c.CONCILIACAO_FINANCEIRO_MKTP_ID = NULL
 WHERE c.CONCILIACAO_FINANCEIRO_MKTP_ID IS NOT NULL AND c.CONCILIACAO_FINANCEIRO_MKTP_ID <> 0 AND l.ID IS NULL;

UPDATE `${DB_PREFIX}_principal`.`comissao_marketplace` c
  LEFT JOIN `${DB_PREFIX}_principal`.`tipo_lancamento_comis_marketplace` t ON t.ID = c.TIPO_LANCAMENTO_ID
   SET c.TIPO_LANCAMENTO_ID = NULL
 WHERE c.TIPO_LANCAMENTO_ID IS NOT NULL AND c.TIPO_LANCAMENTO_ID <> 0 AND t.ID IS NULL;

-- ------------------------------------------------------------------------------
-- 9. Parâmetro da empresa: tolerância
-- ------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'marketplace_tolerancia');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `marketplace_tolerancia` DECIMAL(15,2) NOT NULL DEFAULT 0.05 COMMENT ''Conciliação marketplace: diferença aceita entre o valor liberado e o título (R$)''',
  'SELECT ''empresa_parametros.marketplace_tolerancia já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ------------------------------------------------------------------------------
-- 10. Permissão 465 - Conciliação de Arquivos MarketPlace (Financeiro > Recebimentos)
--     .01 a .03 vêm do arquivo do desktop (entram aqui só se faltarem); .04 é nova (NUMERO_LINHA_ARQUIVO nulo:
--     criada pelo SAX Web). Ninguém recebe a permissão: os supervisores liberam em Colaboradores > Permissões.
-- ------------------------------------------------------------------------------
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '465', 'Conciliação Conta Receber de Arquivos MarketPlace', 'Acessar', '01', '465.01', NULL),
  (0, '465', 'Conciliação Conta Receber de Arquivos MarketPlace', 'Processar', '02', '465.02', NULL),
  (0, '465', 'Conciliação Conta Receber de Arquivos MarketPlace', 'Estornar', '03', '465.03', NULL),
  (0, '465', 'Conciliação Conta Receber de Arquivos MarketPlace', 'Conectar conta', '04', '465.04', NULL);

-- ==============================================================================
-- Etapa 2 (18/11/2026): conciliação pelo arquivo do painel (layout em português), conta cadastrada à mão, baixa,
-- lançamentos avulsos e estorno pela web. Reexecutável (só cria o que falta).
--  11. marketplace_conta.MANUAL: conta cadastrada à mão (sem OAuth); USUARIO_EXTERNO_ID = número da conta no
--      Mercado Pago (o do nome do arquivo reserve-release-<conta>-...)
--  12. marketplace_arquivo: LAYOUT (EN/PT), NUMERO_CONTA (do nome do arquivo), SALDO_CALCULADO e CONFERE
--  13. marketplace_movimento: GRUPO (venda: número do pedido do Mercado Livre), títulos vinculados à mão, diferença
--      aceita pelo usuário e motivo de ignorar
--  14. marketplace_lancamento: o que cada lote gravou (baixa, título gerado do Full, despesa como título a pagar baixado,
--      receita avulsa, transferência), para o estorno pela web desfazer exatamente o que foi feito
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'marketplace_conta' AND COLUMN_NAME = 'MANUAL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`marketplace_conta` ADD COLUMN `MANUAL` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = cadastrada à mão (sem OAuth): movimentos só pelo arquivo importado'' AFTER `SITUACAO`',
  'SELECT ''marketplace_conta.MANUAL já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'marketplace_arquivo' AND COLUMN_NAME = 'LAYOUT');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`marketplace_arquivo` ADD COLUMN `LAYOUT` VARCHAR(2) NOT NULL DEFAULT ''EN'' COMMENT ''EN = cabeçalho em inglês (API/exportação antiga); PT = relatório do painel em português'' AFTER `ORIGEM`,
     ADD COLUMN `NUMERO_CONTA` VARCHAR(30) NOT NULL DEFAULT '''' COMMENT ''Número da conta tirado do nome do arquivo (reserve-release-<conta>-...)'' AFTER `NOME_ARQUIVO`,
     ADD COLUMN `SALDO_CALCULADO` DECIMAL(15,2) DEFAULT NULL COMMENT ''Saldo inicial + créditos - débitos'' AFTER `SALDO_FINAL`,
     ADD COLUMN `CONFERE` CHAR(1) NOT NULL DEFAULT '''' COMMENT ''S = saldo calculado igual ao final do arquivo; N = diferente; vazio = sem saldo no arquivo'' AFTER `SALDO_CALCULADO`',
  'SELECT ''marketplace_arquivo.LAYOUT já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'marketplace_movimento' AND COLUMN_NAME = 'GRUPO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`marketplace_movimento` ADD COLUMN `GRUPO` VARCHAR(40) NOT NULL DEFAULT '''' COMMENT ''Venda a que o movimento pertence (pedido do Mercado Livre); vazio = movimento sem pedido'' AFTER `CARRINHO_EXTERNO`,
     ADD COLUMN `TITULOS_VINCULADOS` VARCHAR(255) NOT NULL DEFAULT '''' COMMENT ''ct_receb.CODIGO escolhidos à mão para a venda (separados por vírgula)'' AFTER `CONTA_RECEBER_ID`,
     ADD COLUMN `ACEITAR_DIFERENCA` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = o usuário aceitou baixar com a diferença como desconto/acréscimo'' AFTER `TITULOS_VINCULADOS`,
     ADD COLUMN `DECIDIDO_POR` INT(10) NOT NULL DEFAULT 0 COMMENT ''Quem vinculou, aceitou a diferença ou ignorou'' AFTER `ACEITAR_DIFERENCA`,
     ADD COLUMN `DECIDIDO_EM` DATETIME DEFAULT NULL AFTER `DECIDIDO_POR`,
     ADD INDEX `IX_MARKETPLACE_MOVIMENTO_GRUPO` (`CONTA_ID`, `GRUPO`)',
  'SELECT ''marketplace_movimento.GRUPO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

CREATE TABLE IF NOT EXISTS `marketplace_lancamento` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `LOTE_ID` INT(10) NOT NULL COMMENT 'conciliacao_financeiro_marketplace.ID',
  `CONTA_ID` INT(11) NOT NULL COMMENT 'marketplace_conta.ID',
  `EMPRESA_ID` INT(10) NOT NULL,
  `GRUPO` VARCHAR(40) NOT NULL DEFAULT '' COMMENT 'Venda (pedido do Mercado Livre) ou M<id do movimento>',
  `MOVIMENTO_ID` INT(11) DEFAULT NULL COMMENT 'marketplace_movimento.ID principal do lançamento',
  `TIPO` VARCHAR(20) NOT NULL COMMENT 'BAIXA, TITULO_GERADO, DESPESA, RECEITA, TRANSFERENCIA',
  `DESPESA_TIPO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Tipo do movimento (comissao, frete, parcelamento, impostos, cobranca...)',
  `CONTA_RECEBER_ID` INT(10) DEFAULT NULL COMMENT 'ct_receb.CODIGO baixado ou gerado',
  `CONTA_PAGAR_ID` INT(10) DEFAULT NULL COMMENT 'ct_pagar.CODIGO gerado já baixado',
  `MV_CONTA_ID` INT(10) DEFAULT NULL COMMENT 'mv_conta.CODIGO do lançamento',
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `AJUSTES` VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'JSON: desconto/acréscimo do título antes da baixa (o estorno devolve)',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ESTORNADO_EM` DATETIME DEFAULT NULL,
  `ESTORNADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  KEY `IX_MARKETPLACE_LANC_LOTE` (`LOTE_ID`),
  KEY `IX_MARKETPLACE_LANC_GRUPO` (`CONTA_ID`, `GRUPO`),
  KEY `IX_MARKETPLACE_LANC_MOVIMENTO` (`MOVIMENTO_ID`),
  KEY `IX_MARKETPLACE_LANC_RECEBER` (`CONTA_RECEBER_ID`),
  KEY `IX_MARKETPLACE_LANC_PAGAR` (`CONTA_PAGAR_ID`),
  KEY `IX_MARKETPLACE_LANC_MV` (`MV_CONTA_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: o que cada lote da conciliação marketplace gravou (para o estorno)';

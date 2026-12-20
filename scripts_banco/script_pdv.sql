-- ==============================================================================
-- SAX PDV (frente de caixa no SAX Separação): estações, vendas, venda offline e permissões
-- Bancos: ${DB_PREFIX}_principal e ${DB_PREFIX}_financeiro
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Migração da Venda rápida do desktop (VENDAS/PDV/VendaRapidaV3 e uVendaRapida*.pas) para o terceiro uso do
-- SAX Separação, o PDV, que fala só com a API (módulo /pdv, services/vendas/pdv/). Decisões aprovadas em 19/12/2026
-- (revisão do banco feita na tabacaria e na eletran2015, só leitura):
--
--  1. principal.pdv_estacao (nova): cada computador que vende pelo PDV, por empresa. Série de NFC-e própria (única:
--     dois PDVs nunca disputam o mesmo número, condição da venda offline), série não fiscal opcional (como a série
--     "PS" que a venda rápida usa em clientes que não emitem NFC-e no balcão), o documento que a estação emite, o
--     caixa físico (conta movimento do tipo caixa), se pode vender sem conexão e o último contato.
--  2. principal.pdv_venda (nova): uma linha por venda recebida do PDV, pela chave única gerada na estação (UUID). A
--     mesma venda reenviada (rede caiu na resposta, fila offline) nunca grava duas vezes; liga a venda ao
--     faturamento (cad_nf), à sessão de caixa e à estação, e diz se foi feita online ou offline.
--  3. principal.empresas.PDV_VENDA_OFFLINE (S/N, padrão N): libera a venda sem conexão nas estações da empresa
--     (cada estação também precisa estar liberada em pdv_estacao.VENDA_OFFLINE).
--  4. principal.cad_nf.COD_CAIXA passa a aceitar nulo e os órfãos (sessão de caixa que não existe mais em
--     financeiro.mov_caixa) recebem NULL. Medido em 19/12/2026: eletran2015 278 NFC-e e 145 NF-e, tabacaria 1.
--     O registro não é excluído; para o desktop, nulo é lido como 0 (sem caixa).
--  5. Funções novas no catálogo de permissões (também no PERMISSOES.xml do desktop):
--       020.14 Venda rápida - Cancelar cupom emitido (cancela a NFC-e e estorna estoque, financeiro e caixa;
--              a 020.07 continua sendo cancelar a venda ainda em andamento)
--       156.04 Abertura de Caixa - Sangria
--       156.05 Abertura de Caixa - Suprimento
--  6. financeiro.pdv_fechamento (nova): fechamento cego do caixa no PDV (decisões de 19/12/2026). O operador conta o
--     dinheiro da gaveta sem ver o saldo; uma linha por sessão de caixa (mov_caixa) com o dinheiro calculado, o
--     informado e a diferença, quem fechou, a estação e quando. A diferença só aparece para quem tem a 156.03.
--     Fechar de novo a mesma sessão (depois de reaberta) regrava a linha; a mudança fica no log de auditoria.
--  7. principal.pdv_venda, para o cupom e o cancelamento (etapa 4): PAGAMENTOS (formas, valores e troco da venda,
--     em JSON, para o cupom impresso), a situação CANCELANDO (NFC-e já cancelada na SEFAZ e estorno no SAX a concluir)
--     e quem cancelou, quando e o motivo.
--  8. PIX com QR Code no PDV (etapa 5, decisões de 19/12/2026):
--     - principal.pdv_pix (nova): uma linha por QR gerado na estação, antes de a venda existir. MODO DINAMICO =
--       cobrança imediata (/cob) criada no banco pela integração (Sicredi, Sicoob, Inter, Itaú), confirmada pela
--       consulta ao banco; ESTATICO = QR montado pela API com a chave PIX da conta e o valor, confirmado pelo operador
--       ("Recebi o PIX", com log). TXID único; liga à venda (CHAVE_VENDA, FATURAMENTO_ID, TITULO_ID) quando ela grava.
--       Não usa financeiro.conta_receber_pix porque aquela exige o título a receber já gravado.
--     - financeiro.ct_mvto.CHAVE_PIX: chave PIX da conta movimento (QR estático; também a chave da cobrança dinâmica
--       quando a integração não tem chave própria).
--     - principal.empresa_parametros.pdv_pix_tipo_recebimento_id: tipo de recebimento com a integração do banco que
--       gera o QR dinâmico do PDV (NULL = só o estático).
--  9. Nextop no PDV (decisões de 20/12/2026): principal.pdv_estacao.NEXTOP_CAIXA, o número do caixa desta estação no
--     monitoramento da Nextop (1 a 999), sugerido na abertura do caixa (vai para financeiro.mov_caixa.NEXTOP_ID, como o
--     "Caixa Nextop" do Movimento de caixa do desktop). As tabelas da Nextop (integracao_nextop, cupom_nextop,
--     cupom_aberto_nextop) e as colunas mov_caixa.NEXTOP_ID e tip_rece.ESPECIE_PAGAMENTO_NEXTOP já são do desktop.
--
-- As autorizações na hora do supervisor (senha digitada na estação) usam a tabela xlog.conferencia_autorizacao do
-- script_conferencia_api.sql, que precisa estar aplicado antes.
--
-- Sem chave estrangeira (padrão do banco; a API confere os vínculos). Reexecutável.
-- Impacto no SAX desktop: nenhum na lógica (tabelas e coluna novas só do SAX Web/SAX PDV; COD_CAIXA nulo é lido
-- como 0). O ALTER de cad_nf reescreve a tabela: em cliente grande pode levar alguns minutos.
-- ==============================================================================

SET NAMES utf8;

-- 1. Estações do PDV ----------------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pdv_estacao` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `FILIAL` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa da estação (empresas.FILIAL)',
  `NOME` varchar(60) NOT NULL DEFAULT '' COMMENT 'Nome do computador (header x-estacao do SAX PDV)',
  `DESCRICAO` varchar(60) NOT NULL DEFAULT '' COMMENT 'Nome mostrado ao operador e nos relatórios (ex.: Caixa 02)',
  `DOCUMENTO` enum('NFCE','NAO_FISCAL') NOT NULL DEFAULT 'NFCE' COMMENT 'Documento que a estação emite na venda',
  `SERIE_NFCE` int(10) DEFAULT NULL COMMENT 'Série modelo 65 própria da estação (series.CODIGO; única)',
  `SERIE_NAO_FISCAL` int(10) DEFAULT NULL COMMENT 'Série não fiscal da estação (series.CODIGO, modelo 01)',
  `TRANSACAO` int(10) DEFAULT NULL COMMENT 'Transação da venda (transacoes.CODIGO); nulo = a de terminal de caixa da empresa',
  `CAIXA` int(10) DEFAULT NULL COMMENT 'Caixa físico sugerido na abertura (financeiro.ct_mvto.CODIGO, tipo C)',
  `VENDA_OFFLINE` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = a estação pode vender sem conexão (com PDV_VENDA_OFFLINE da empresa)',
  `ATIVA` enum('N','S') NOT NULL DEFAULT 'S',
  `VERSAO_APP` varchar(20) NOT NULL DEFAULT '' COMMENT 'Versão do SAX PDV no último contato',
  `ULTIMO_CONTATO` datetime DEFAULT NULL,
  `CADASTRO` datetime DEFAULT NULL,
  `ALTERADO_POR` int(10) DEFAULT NULL COMMENT 'Último usuário que configurou (publico.cad_vend.CODIGO)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PDV_ESTACAO_NOME` (`FILIAL`, `NOME`),
  UNIQUE KEY `UNQ_PDV_ESTACAO_SERIE_NFCE` (`SERIE_NFCE`),
  KEY `IDX_PDV_ESTACAO_SERIE_NAO_FISCAL` (`SERIE_NAO_FISCAL`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Estações do SAX PDV (frente de caixa)';

-- 2. Vendas recebidas do PDV --------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pdv_venda` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CHAVE` char(36) NOT NULL COMMENT 'Chave única da venda gerada na estação (UUID): reenviar não grava de novo',
  `ESTACAO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'pdv_estacao.ID',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Operador (publico.cad_vend.CODIGO)',
  `CAIXA_SESSAO_ID` int(10) DEFAULT NULL COMMENT 'Sessão de caixa (financeiro.mov_caixa.CODIGO)',
  `FATURAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Faturamento gerado (cad_nf.CODIGO)',
  `ORIGEM` enum('ONLINE','OFFLINE') NOT NULL DEFAULT 'ONLINE' COMMENT 'OFFLINE = feita sem conexão e enviada depois',
  `SITUACAO` enum('GRAVADA','CANCELADA') NOT NULL DEFAULT 'GRAVADA',
  `TOTAL` decimal(15,2) NOT NULL DEFAULT '0.00',
  `VENDIDA_EM` datetime DEFAULT NULL COMMENT 'Hora da venda na estação',
  `RECEBIDA_EM` datetime DEFAULT NULL COMMENT 'Hora em que a API gravou',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PDV_VENDA_CHAVE` (`CHAVE`),
  KEY `IDX_PDV_VENDA_FATURAMENTO` (`FATURAMENTO_ID`),
  KEY `IDX_PDV_VENDA_ESTACAO` (`ESTACAO_ID`, `RECEBIDA_EM`),
  KEY `IDX_PDV_VENDA_SESSAO` (`CAIXA_SESSAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Vendas do SAX PDV (chave única da estação, online/offline)';

-- 3. Parâmetro da empresa: venda sem conexão -----------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME = 'PDV_VENDA_OFFLINE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresas` ADD COLUMN `PDV_VENDA_OFFLINE` enum(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''SAX PDV: permite vender sem conexão (NFC-e em contingência)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. cad_nf.COD_CAIXA: aceita nulo e os órfãos recebem NULL ----------------------------------------------------------------
SET @nulo := (SELECT IS_NULLABLE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_nf' AND COLUMN_NAME = 'COD_CAIXA');
SET @sql := IF(@nulo = 'NO',
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_nf` MODIFY `COD_CAIXA` int(10) NULL DEFAULT ''0''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

UPDATE `${DB_PREFIX}_principal`.`cad_nf` N
  LEFT JOIN `${DB_PREFIX}_financeiro`.`mov_caixa` M ON M.CODIGO = N.COD_CAIXA
   SET N.COD_CAIXA = NULL
 WHERE N.COD_CAIXA > 0 AND M.CODIGO IS NULL;

-- 5. Permissões (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web; o desktop grava o número de linhas ao regerar) -------
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '020', 'Venda rápida', 'Cancelar cupom emitido', '14', '020.14', NULL),
  (0, '156', 'Abertura de Caixa', 'Sangria', '04', '156.04', NULL),
  (0, '156', 'Abertura de Caixa', 'Suprimento', '05', '156.05', NULL);

-- 6. Fechamento cego do caixa no PDV --------------------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_financeiro`.`pdv_fechamento` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `SESSAO_ID` int(10) NOT NULL COMMENT 'Sessão de caixa fechada (mov_caixa.CODIGO)',
  `ESTACAO_ID` int(10) DEFAULT NULL COMMENT 'Estação do PDV que fechou (principal.pdv_estacao.ID)',
  `DINHEIRO_CALCULADO` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Saldo em dinheiro calculado no fechamento',
  `DINHEIRO_INFORMADO` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Dinheiro contado pelo operador (sem ver o calculado)',
  `DIFERENCA` decimal(15,2) NOT NULL DEFAULT '0.00' COMMENT 'Informado - calculado (negativo = faltou dinheiro)',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Operador que fechou (publico.cad_vend.CODIGO)',
  `FECHADO_EM` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PDV_FECHAMENTO_SESSAO` (`SESSAO_ID`),
  KEY `IDX_PDV_FECHAMENTO_ESTACAO` (`ESTACAO_ID`, `FECHADO_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Fechamento cego do caixa no SAX PDV (dinheiro contado x calculado)';

-- 7. pdv_venda: pagamentos do cupom e dados do cancelamento -----------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pdv_venda' AND COLUMN_NAME = 'PAGAMENTOS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pdv_venda` ADD COLUMN `PAGAMENTOS` text NULL COMMENT ''Formas, valores e troco da venda (JSON) para o cupom'' AFTER `TOTAL`,
     ADD COLUMN `CANCELADA_EM` datetime NULL DEFAULT NULL AFTER `RECEBIDA_EM`,
     ADD COLUMN `CANCELADA_POR` int(10) NULL DEFAULT NULL COMMENT ''Operador que cancelou (publico.cad_vend.CODIGO)'' AFTER `CANCELADA_EM`,
     ADD COLUMN `MOTIVO_CANCELAMENTO` varchar(255) NULL DEFAULT NULL AFTER `CANCELADA_POR`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @tipo := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pdv_venda' AND COLUMN_NAME = 'SITUACAO');
SET @sql := IF(@tipo NOT LIKE '%CANCELANDO%',
  'ALTER TABLE `${DB_PREFIX}_principal`.`pdv_venda` MODIFY `SITUACAO` enum(''GRAVADA'',''CANCELANDO'',''CANCELADA'') NOT NULL DEFAULT ''GRAVADA'' COMMENT ''CANCELANDO = NFC-e cancelada na SEFAZ e estorno no SAX a concluir''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 8. PIX com QR Code (etapa 5) ------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pdv_pix` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `CHAVE_VENDA` varchar(36) NOT NULL DEFAULT '' COMMENT 'Chave da venda gerada na estação (pdv_venda.CHAVE quando gravada)',
  `ESTACAO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Estação que gerou o QR (pdv_estacao.ID)',
  `CAIXA_SESSAO_ID` int(10) DEFAULT NULL COMMENT 'Sessão de caixa aberta (financeiro.mov_caixa.CODIGO)',
  `FILIAL` int(10) NOT NULL DEFAULT '0',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Operador (publico.cad_vend.CODIGO)',
  `MODO` enum('DINAMICO','ESTATICO') NOT NULL COMMENT 'DINAMICO = cobrança no banco; ESTATICO = QR com a chave da conta',
  `PROVEDOR` enum('SICREDI','SICOOB','INTER','ITAU') DEFAULT NULL COMMENT 'Banco da cobrança dinâmica',
  `TIPO_RECEBIMENTO_ID` int(10) DEFAULT NULL COMMENT 'Tipo de recebimento com a integração (financeiro.tip_rece.CODIGO)',
  `CONTA_ID` int(10) DEFAULT NULL COMMENT 'Conta do PIX (financeiro.ct_mvto.CODIGO)',
  `TXID` varchar(35) NOT NULL,
  `VALOR` decimal(15,2) NOT NULL DEFAULT '0.00',
  `COPIA_COLA` text COMMENT 'BR Code (pix copia e cola) mostrado no QR',
  `LOCATION` varchar(255) DEFAULT NULL COMMENT 'Location da cobrança dinâmica',
  `SITUACAO` enum('ATIVA','CONCLUIDA','CONFIRMADA_PELO_OPERADOR','CANCELADA','EXPIRADA','ERRO') NOT NULL DEFAULT 'ATIVA',
  `E2EID` varchar(35) DEFAULT NULL COMMENT 'EndToEndId do PIX recebido (dinâmico)',
  `VALOR_PAGO` decimal(15,2) DEFAULT NULL,
  `CRIADA_EM` datetime DEFAULT NULL,
  `EXPIRA_EM` datetime DEFAULT NULL,
  `PAGA_EM` datetime DEFAULT NULL,
  `CONFIRMADA_POR` int(10) DEFAULT NULL COMMENT 'Operador que confirmou o QR estático',
  `ULTIMA_CONSULTA` datetime DEFAULT NULL,
  `MENSAGEM` varchar(500) DEFAULT NULL COMMENT 'Último erro do banco',
  `FATURAMENTO_ID` int(10) DEFAULT NULL COMMENT 'Nota da venda (cad_nf.CODIGO)',
  `TITULO_ID` int(10) DEFAULT NULL COMMENT 'Título do PIX (financeiro.ct_receb.CODIGO)',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PDV_PIX_TXID` (`TXID`),
  KEY `IDX_PDV_PIX_VENDA` (`CHAVE_VENDA`),
  KEY `IDX_PDV_PIX_SESSAO` (`CAIXA_SESSAO_ID`),
  KEY `IDX_PDV_PIX_SITUACAO` (`SITUACAO`, `CRIADA_EM`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='PIX com QR Code do SAX PDV (cobrança dinâmica no banco ou QR estático)';

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'pdv_pix_tipo_recebimento_id');
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros');
SET @sql := IF(@existe = 0 AND @tabela = 1,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `pdv_pix_tipo_recebimento_id` int(11) DEFAULT NULL COMMENT ''SAX PDV: tipo de recebimento com a integração do banco que gera o QR dinâmico; NULL = só o estático''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

USE `${DB_PREFIX}_financeiro`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_mvto' AND COLUMN_NAME = 'CHAVE_PIX');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_mvto` ADD COLUMN `CHAVE_PIX` varchar(77) NULL DEFAULT NULL COMMENT ''Chave PIX da conta (QR estático do SAX PDV)''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 9. Nextop: caixa da estação no monitoramento -------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pdv_estacao' AND COLUMN_NAME = 'NEXTOP_CAIXA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pdv_estacao` ADD COLUMN `NEXTOP_CAIXA` int(10) NULL DEFAULT NULL COMMENT ''Nextop: caixa desta estação no monitoramento (1 a 999), sugerido na abertura do caixa'' AFTER `VENDA_OFFLINE`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ==============================================================================
-- Integração Mercos no SAX Web (19/12/2026), etapa 2: importação dos pedidos pela API
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_mercos/decisoes.md (seção "Etapa 2")
-- Aplicar depois de script_integracao_mercos.sql (etapa 1).
--
--   1. pedido_mercos_importacao (principal)  NOVA, só da web: cada pedido lido da Mercos (uma linha por empresa + id do
--                                            pedido na Mercos), ligado ao pedido de venda (cad_orca) ou ao pedido de
--                                            compra (cad_comp) gravado, com a situação da importação, a pendência e as
--                                            novas tentativas. O JSON do pedido continua em pedido_mercos (desktop).
--   2. setor_estoque_tipo_pedid_mercos       setor de estoque por colaborador × tipo de pedido (aba Mercos do cadastro
--      (publico)                             de colaboradores): repetidos (mesmo colaborador e tipo) são unidos — fica o
--                                            mais recente — e a chave única (VENDEDOR_ID, TIPO_PEDIDO_ID) é criada.
--   3. cad_orca / cad_comp (principal)       índice em cad_orca.COD_EXTERNO e cad_comp.CODIGO_EXTERNO (o pedido da Mercos
--                                            é procurado por eles), quando ainda não existe.
--
-- Órfãos: nenhum vínculo é apagado (as chaves estrangeiras da tabela do item 2 já existem no desktop, com ON DELETE
-- CASCADE). Sem chave estrangeira nos campos novos que o desktop grava com 0.
-- Impacto no SAX desktop: nenhum no funcionamento (o desktop não lê a tabela nova; a chave única do item 2 só recusa o
-- mesmo colaborador e tipo de pedido duas vezes, que a tela do desktop apaga e regrava inteiros ao salvar).
-- Reexecutável (CREATE TABLE IF NOT EXISTS; índices conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. pedido_mercos_importacao ----------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`pedido_mercos_importacao` (
  `ID` int(11) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL COMMENT 'Empresa (FILIAL) da integracao que leu o pedido',
  `MERCOS_ID` bigint(20) NOT NULL COMMENT 'id do pedido na Mercos (vai para cad_orca.COD_EXTERNO)',
  `NUMERO` varchar(20) DEFAULT NULL COMMENT 'numero do pedido na Mercos (visto pelo representante)',
  `PEDIDO_ID` int(10) DEFAULT NULL COMMENT 'cad_orca.CODIGO do pedido/orcamento de venda gravado no SAX',
  `PEDIDO_COMPRA_ID` int(10) DEFAULT NULL COMMENT 'cad_comp.CODIGO quando o tipo de pedido da Mercos vira pedido de compra',
  `STATUS_MERCOS` enum('CANCELADO','ORCAMENTO','PEDIDO') DEFAULT NULL COMMENT 'status do pedido na Mercos na ultima leitura (0, 1 e 2 na API)',
  `DATA_ALTERACAO_MERCOS` datetime DEFAULT NULL COMMENT 'ultima_alteracao do pedido na ultima leitura (horario da Mercos)',
  `DATA_EMISSAO` date DEFAULT NULL COMMENT 'data_emissao do pedido na Mercos',
  `CLIENTE_MERCOS_ID` bigint(20) DEFAULT NULL,
  `CLIENTE_NOME` varchar(100) DEFAULT NULL,
  `CLIENTE_DOCUMENTO` varchar(20) DEFAULT NULL,
  `VALOR_TOTAL` decimal(14,2) DEFAULT NULL,
  `RESUMO` mediumtext COMMENT 'JSON resumido do pedido da Mercos (itens, totais, pagamento, entrega)',
  `SITUACAO` enum('AGUARDANDO','IMPORTADO','COM_ERRO','DESCARTADO','CANCELADO') NOT NULL DEFAULT 'AGUARDANDO',
  `PENDENCIA` varchar(200) DEFAULT NULL COMMENT 'Pendencia para o usuario (ex.: forma de pagamento sem vinculo)',
  `TENTATIVAS` tinyint(3) NOT NULL DEFAULT '0',
  `PROXIMA_TENTATIVA` datetime DEFAULT NULL,
  `MENSAGEM` text COMMENT 'Pendencias e ultimo erro, uma por linha',
  `VERSAO_PEDIDO` varchar(40) DEFAULT NULL COMMENT 'Versao do cad_orca ao importar (pedido_versao): diferente = alterado no SAX',
  `USUARIO_ID` int(10) DEFAULT NULL COMMENT 'Ultimo usuario que reprocessou ou descartou',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ATUALIZACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PEDIDO_MERCOS_IMPORTACAO` (`EMPRESA_ID`, `MERCOS_ID`),
  KEY `IDX_PEDIDO_MERCOS_IMPORTACAO_PEDIDO` (`PEDIDO_ID`),
  KEY `IDX_PEDIDO_MERCOS_IMPORTACAO_COMPRA` (`PEDIDO_COMPRA_ID`),
  KEY `IDX_PEDIDO_MERCOS_IMPORTACAO_SITUACAO` (`SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IDX_PEDIDO_MERCOS_IMPORTACAO_EMISSAO` (`DATA_EMISSAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Mercos: pedidos lidos pela API do SAX Web e o pedido gravado no SAX';

-- 3. índices do código externo -----------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'COD_EXTERNO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_COD_EXTERNO` (`COD_EXTERNO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @coluna := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_comp' AND COLUMN_NAME = 'CODIGO_EXTERNO');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_comp' AND COLUMN_NAME = 'CODIGO_EXTERNO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@coluna = 1 AND @existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_comp` ADD INDEX `IDX_CAD_COMP_CODIGO_EXTERNO` (`CODIGO_EXTERNO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. setor_estoque_tipo_pedid_mercos ------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

SELECT 'setor_estoque_tipo_pedid_mercos: colaborador e tipo de pedido repetidos (fica o mais recente)' AS aviso, VENDEDOR_ID, TIPO_PEDIDO_ID, COUNT(*) AS qtd
  FROM `${DB_PREFIX}_publico`.`setor_estoque_tipo_pedid_mercos` GROUP BY VENDEDOR_ID, TIPO_PEDIDO_ID HAVING COUNT(*) > 1;
DELETE FROM `${DB_PREFIX}_publico`.`setor_estoque_tipo_pedid_mercos` WHERE ID IN (
  SELECT ID FROM (SELECT s.ID FROM `${DB_PREFIX}_publico`.`setor_estoque_tipo_pedid_mercos` s
    JOIN (SELECT VENDEDOR_ID, TIPO_PEDIDO_ID, MAX(ID) AS fica FROM `${DB_PREFIX}_publico`.`setor_estoque_tipo_pedid_mercos`
           GROUP BY VENDEDOR_ID, TIPO_PEDIDO_ID HAVING COUNT(*) > 1) r ON r.VENDEDOR_ID = s.VENDEDOR_ID AND r.TIPO_PEDIDO_ID = s.TIPO_PEDIDO_ID
   WHERE s.ID <> r.fica) apagar);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'setor_estoque_tipo_pedid_mercos' AND INDEX_NAME = 'UNQ_SETOR_TIPO_PEDIDO_MERCOS');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`setor_estoque_tipo_pedid_mercos` ADD UNIQUE KEY `UNQ_SETOR_TIPO_PEDIDO_MERCOS` (`VENDEDOR_ID`, `TIPO_PEDIDO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

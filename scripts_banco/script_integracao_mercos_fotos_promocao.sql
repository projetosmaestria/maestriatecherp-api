-- ==============================================================================
-- Integração Mercos no SAX Web (19/12/2026), etapa 5: fotos dos produtos e preço promocional pela web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_mercos/decisoes.md (seção "Etapa 5")
-- Aplicar depois de script_integracao_mercos_pedidos.sql (etapa 2).
--
--   1. mercos_foto (principal)        NOVA, só da web: foto do SAX (fotos_prod.CODIGO) já enviada a um produto da
--                                     Mercos (código da Mercos de produto_mercos_ids) em cada empresa, com o hash do
--                                     conteúdo, para enviar só as fotos novas ou alteradas (o desktop reenviava todas a
--                                     cada alteração e elas se repetiam na Mercos).
--   2. promocao_produto_mercos        colunas novas EMPRESA_ID e PRODUTO_MERCOS_ID (aceitam nulo): a promoção passa a
--      (publico)                      ser guardada por empresa e por código da Mercos do produto (uma por unidade). As
--                                     linhas do desktop ficam com as duas nulas e continuam valendo para ele; a web
--                                     adota a linha do desktop do mesmo produto e tabela na primeira vez. Índice para a
--                                     procura da web.
--
-- Órfãos: nenhum registro é apagado. promocao_produto_mercos já tem chave estrangeira para cad_prod e tab_precos (ON
-- DELETE CASCADE, do desktop); mercos_foto não tem chave estrangeira (a foto apagada no SAX fica registrada como
-- enviada, porque a Mercos não tem a exclusão da imagem documentada para o SAX).
-- Impacto no SAX desktop: nenhum. O desktop não lê mercos_foto; em promocao_produto_mercos ele procura por
-- PRODUTO_ID + TABELA_PRECO_ID e grava sem as colunas novas (ficam nulas). Nas empresas processadas pela web o desktop
-- não envia fotos nem promoções.
-- Reexecutável (CREATE TABLE IF NOT EXISTS; colunas e índice conferidos antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. mercos_foto -----------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`mercos_foto` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL COMMENT 'Empresa (FILIAL) da integracao',
  `PRODUTO_MERCOS_ID` varchar(20) NOT NULL COMMENT 'Codigo do produto na Mercos (produto_mercos_ids.MERCOS_ID)',
  `FOTO_ID` int(11) NOT NULL COMMENT 'fotos_prod.CODIGO',
  `HASH` char(40) NOT NULL COMMENT 'SHA-1 do conteudo enviado',
  `ORDEM` int(5) NOT NULL DEFAULT '0',
  `MERCOS_IMAGEM_ID` bigint(20) DEFAULT NULL COMMENT 'Id da imagem na Mercos, quando a resposta informa',
  `DATA_ENVIO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MERCOS_FOTO` (`EMPRESA_ID`, `PRODUTO_MERCOS_ID`, `FOTO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Mercos: fotos do SAX ja enviadas a Mercos (SAX Web)';

-- 2. promocao_produto_mercos -----------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'promocao_produto_mercos' AND COLUMN_NAME = 'EMPRESA_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`promocao_produto_mercos` ADD COLUMN `EMPRESA_ID` INT(10) DEFAULT NULL COMMENT ''SAX Web: empresa (FILIAL) da integracao. NULL = gravada pelo desktop''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'promocao_produto_mercos' AND COLUMN_NAME = 'PRODUTO_MERCOS_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`promocao_produto_mercos` ADD COLUMN `PRODUTO_MERCOS_ID` VARCHAR(20) DEFAULT NULL COMMENT ''SAX Web: codigo do produto (unidade) na Mercos. NULL = gravada pelo desktop''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'promocao_produto_mercos' AND INDEX_NAME = 'IDX_PROMOCAO_MERCOS_WEB');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`promocao_produto_mercos` ADD INDEX `IDX_PROMOCAO_MERCOS_WEB` (`PRODUTO_ID`, `TABELA_PRECO_ID`, `EMPRESA_ID`, `PRODUTO_MERCOS_ID`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

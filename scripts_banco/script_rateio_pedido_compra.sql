-- ==============================================================================
-- Compras > Orçamentos e Pedidos de compra > Ratear: índice do vínculo com o pedido
-- Tabela: ct_rateio (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O rateio do pedido de compra (services/compras/orcamento_compra_rateio.js; desktop uFrmRateioPagarOrdemCompra.pas) é
-- lido, regravado e excluído por ct_rateio.ORDEM_COMPRA_ID, sem índice: cada leitura percorria a tabela inteira. A coluna
-- e o filtro "Rateado" da listagem também usam esse vínculo. Só acrescenta o índice: nenhuma coluna ou dado é alterado.
-- Sem chave estrangeira (o desktop grava 0 para "sem vínculo"). Reexecutável. Impacto no desktop: nenhum.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_rateio');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_rateio'
                   AND COLUMN_NAME = 'ORDEM_COMPRA_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@tabela = 0,
  'SELECT ''ct_rateio não existe neste banco'' AS aviso',
  IF(@existe = 0,
    'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_rateio` ADD INDEX `IDX_CT_RATEIO_ORDEM_COMPRA_ID` (`ORDEM_COMPRA_ID`)',
    'SELECT ''Índice em ORDEM_COMPRA_ID já existe'' AS aviso'));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

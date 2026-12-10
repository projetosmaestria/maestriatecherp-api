-- ==============================================================================
-- Conciliação marketplace: empresas que faturam pela conta (SAX Web, 10/12/2026, chamado 52438)
-- Tabela: ${DB_PREFIX}_principal.marketplace_conta
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: a coluna é conferida em information_schema.
--
-- Uma conta do Mercado Livre/Mercado Pago é de uma empresa (EMPRESA_ID), mas as notas das vendas podem sair por outra
-- filial (ex.: RS Connect — relatório na conta da Matriz, nota e título da filial de SP). EMPRESAS_FATURAMENTO guarda as
-- outras empresas (códigos separados por vírgula, ex.: "5") cujos pedidos e títulos a conta concilia; vazio = só a
-- empresa da conta, como antes. O título da outra filial é baixado na conta movimento do Mercado Pago da conta, e as
-- tarifas da venda viram títulos a pagar da empresa do pedido.
-- Impacto no desktop: nenhum (coluna nova no fim, com valor padrão; o desktop não lê marketplace_conta).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'marketplace_conta' AND COLUMN_NAME = 'EMPRESAS_FATURAMENTO') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`marketplace_conta` ADD COLUMN `EMPRESAS_FATURAMENTO` VARCHAR(100) NOT NULL DEFAULT '''' COMMENT ''Outras empresas (filiais) que faturam pela conta, separadas por virgula; vazio = so EMPRESA_ID''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

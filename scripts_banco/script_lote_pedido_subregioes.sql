-- ==============================================================================
-- Lotes de pedidos por região e sub-regiões (SAX Web, 08/12/2026; chamado 52409)
-- Tabela: ${DB_PREFIX}_principal.lotes_ped (Venda e Faturamento > Vendas > Formar lote, permissão 331)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: a coluna é conferida em information_schema.
--
-- O SAX Web passa a formar o lote escolhendo uma região e várias sub-regiões dela. O desktop guarda um código só
-- (FILTRO_REGIAO ou FILTRO_SUBREGIAO); a lista completa das sub-regiões usadas fica em FILTRO_SUBREGIOES (códigos
-- separados por vírgula), para saber depois o filtro com que o lote foi formado.
-- A API continua gravando FILTRO_REGIAO / FILTRO_SUBREGIAO como o desktop: uma sub-região só vai em FILTRO_SUBREGIAO;
-- a região (com nenhuma ou várias sub-regiões) vai em FILTRO_REGIAO.
-- Impacto no desktop: nenhum. A coluna aceita nulo, o desktop não a lê nem a grava (os INSERT/UPDATE dele citam as
-- colunas). Quando o desktop altera o lote, a API percebe que FILTRO_REGIAO/FILTRO_SUBREGIAO não batem com a lista e
-- passa a mostrar o filtro do desktop.
-- Sem a coluna, a API funciona como antes e grava só a região ou a sub-região.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'lotes_ped' AND COLUMN_NAME = 'FILTRO_SUBREGIOES') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`lotes_ped` ADD COLUMN `FILTRO_SUBREGIOES` VARCHAR(1000) NULL DEFAULT NULL COMMENT ''Sub-regioes usadas para formar o lote no SAX Web (codigos separados por virgula)''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

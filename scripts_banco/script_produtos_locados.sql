-- ==============================================================================
-- Vendas > Relatórios gerenciais > Produtos locados (relatório do desktop RelProdutosLocados.pas no SAX Web)
-- Decisões aprovadas em 29/11/2026 (controllers/vendas/produtos_locados.js).
--
-- Tabelas (${DB_PREFIX}_principal): produtos_locados (índice) e o catálogo de permissões
--   (permissoes_item, permissoes_funcoes).
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: índice conferido em information_schema, permissões com NOT EXISTS / INSERT IGNORE.
--
-- O que faz:
--   1. índice em produtos_locados.CHAVE_MVTO_DEVOLUCAO (o desktop procura por ele ao excluir/estornar a nota de
--      entrada — Funcoes.pas, AjustaProdutosLocados — e o SAX Web ao validar a devolução);
--   2. permissão 1042 - Relatório de produtos locados (01 Consultar, 02 Relatórios), em Venda e Faturamento >
--      Relatório Gerencial, ao lado da 026 - Relatório de pedidos por produto. O desktop não tinha permissão para
--      este relatório (ver o PERMISSOES.xml e o VENDAS-TREEVIEW.TRV do newsax).
--
-- Não altera nenhum registro de produtos_locados: as locações "abertas" que já voltaram por nota de entrada sem
-- a devolução registrada são tratadas só na leitura pelo SAX Web (decisão 3).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Índice da devolução -------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'produtos_locados' AND INDEX_NAME = 'CHAVE_MVTO_DEVOLUCAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`produtos_locados` ADD KEY `CHAVE_MVTO_DEVOLUCAO` (`CHAVE_MVTO_DEVOLUCAO`)',
  'SELECT ''produtos_locados: indice CHAVE_MVTO_DEVOLUCAO ja existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Permissão 1042 (Venda e Faturamento > Relatório Gerencial, ao lado da 026) ---------------------------------

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1042 - Relatório de produtos locados'), '1042', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '026' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1042')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1042', 'Relatório de produtos locados', 'Consultar', '01', '1042.01', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1042.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1042', 'Relatório de produtos locados', 'Relatórios', '02', '1042.02', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1042.02');

-- ==============================================================================
-- Detalhamentos GNRe (tela refeita no SAX Web)
-- Tabelas: permissoes_item, permissoes_funcoes e gnre (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (cada passo só inclui o que falta).
--
-- 1) Permissão 711 - Detalhamentos GNRe na árvore: as funções 711.01 a 711.04 já existiam no catálogo, mas
--    o item não estava na árvore (permissoes_item) nem no VENDAS-TREEVIEW.TRV do desktop, e por isso não
--    aparecia para ser liberada. O item entra em Cadastros, ao lado de 702 - Campos Extras GNRe (também
--    incluído no VENDAS-TREEVIEW.TRV). As funções são incluídas só onde faltarem, com os nomes do desktop.
--    Ninguém recebe a permissão: supervisores já têm acesso total e liberam os demais em Colaboradores >
--    Permissões.
-- 2) Índice em gnre (DETALHAMENTO_GNRE_ID): a exclusão de detalhamentos (SAX Web) confere se há guias GNRe
--    com o detalhamento; a tabela cresce com cada guia emitida e não tinha índice nessa coluna.
--
-- Impacto no desktop: nenhum na lógica. A permissão 711 passa a aparecer na tela de permissões.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1) Item da árvore ao lado de 702 - Campos Extras GNRe, com o mesmo recuo do nome
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '711 - Detalhamentos GNRe'), '711', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '702' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '711')
 LIMIT 1;

-- Funções (ITEM_IDX é chave única: as que já existem são ignoradas; NUMERO_LINHA_ARQUIVO nulo: incluídas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '711', 'Detalhamentos GNRe', 'Consulta', '01', '711.01', NULL),
  (0, '711', 'Detalhamentos GNRe', 'Novo', '02', '711.02', NULL),
  (0, '711', 'Detalhamentos GNRe', 'Alterar', '03', '711.03', NULL),
  (0, '711', 'Detalhamentos GNRe', 'Excluir', '04', '711.04', NULL);

-- 2) Índice da conferência de uso (só se a tabela existir e o índice ainda não)
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'gnre')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'gnre' AND COLUMN_NAME = 'DETALHAMENTO_GNRE_ID' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`gnre` ADD INDEX `IDX_GNRE_DETALHAMENTO` (`DETALHAMENTO_GNRE_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ==============================================================================
-- Ambientes (tela refeita no SAX Web)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente (as inclusões ignoram o que já existe). Rodar depois do
-- script_produtos_auxiliares_permissoes.sql (o item é incluído ao lado de 1003 - Unidades de medida).
--
-- Permissão nova na faixa reservada ao SAX Web (o desktop não tinha permissão para Ambientes):
--   1015 - Ambientes  (Cadastros, ao lado de Unidades de medida)
-- Também incluída no PERMISSOES.xml e no VENDAS-TREEVIEW.TRV do desktop, para não sumir quando ele
-- regerar o catálogo. Nenhuma tabela de cadastro é alterada. Ninguém recebe a permissão: supervisores
-- já têm acesso total e liberam os demais em Colaboradores > Permissões.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Item da árvore ao lado de 1003 - Unidades de medida, com o mesmo recuo do nome
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1015 - Ambientes'), '1015', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '1003' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1015')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1015', 'Ambientes', 'Consultar', '01', '1015.01', NULL),
  (0, '1015', 'Ambientes', 'Novo', '02', '1015.02', NULL),
  (0, '1015', 'Ambientes', 'Alterar', '03', '1015.03', NULL),
  (0, '1015', 'Ambientes', 'Excluir', '04', '1015.04', NULL),
  (0, '1015', 'Ambientes', 'Relatórios', '05', '1015.05', NULL);

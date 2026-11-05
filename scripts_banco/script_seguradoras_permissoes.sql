-- ==============================================================================
-- Seguradoras (tela refeita no SAX Web)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe). O item entra na árvore de
-- Cadastros, ao lado de 035 - Transações.
--
-- Permissão nova na faixa reservada ao SAX Web (o desktop não tinha permissão para Seguradoras):
--   1018 - Seguradoras  (Cadastros, depois de 035 - Transações)
-- Também incluída no PERMISSOES.xml e no VENDAS-TREEVIEW.TRV do desktop, para não sumir quando ele
-- regerar o catálogo. Nenhuma tabela de cadastro é alterada (mdfe_seguros já tem índice em
-- ID_SEGURADORA). Ninguém recebe a permissão: supervisores já têm acesso total e liberam os demais
-- em Colaboradores > Permissões.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Item da árvore ao lado de 035 - Transações, com o mesmo recuo do nome
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1018 - Seguradoras'), '1018', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '035' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1018')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1018', 'Seguradoras', 'Consultar', '01', '1018.01', NULL),
  (0, '1018', 'Seguradoras', 'Novo', '02', '1018.02', NULL),
  (0, '1018', 'Seguradoras', 'Alterar', '03', '1018.03', NULL),
  (0, '1018', 'Seguradoras', 'Excluir', '04', '1018.04', NULL),
  (0, '1018', 'Seguradoras', 'Relatórios', '05', '1018.05', NULL);

-- ==============================================================================
-- Financeiro > Cadastros > Redes e bandeiras de cartão e Feriados: permissões
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe). Permissões novas na faixa do SAX Web
-- (Financeiro > Cadastros, depois de 1023 - Projetos (obras)):
--   1025 - Redes e bandeiras de cartão   01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios
--   1026 - Feriados                       01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios
-- O desktop abre as duas telas sem conferir permissão (u_menufinanceiro.pas). Também incluídas no
-- PERMISSOES.xml e no FINANCEIRO-TREEVIEW.TRV do desktop, para não sumirem quando ele regerar o catálogo.
-- Ninguém recebe as permissões: os supervisores liberam em Colaboradores > Permissões.
-- Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1025 - Redes e bandeiras de cartão'), '1025', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1023', '1021', '717', '146') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1025')
 ORDER BY FIELD(i.opcao, '1023', '1021', '717', '146')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1026 - Feriados'), '1026', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1025', '1023', '1021', '717', '146') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1026')
 ORDER BY FIELD(i.opcao, '1025', '1023', '1021', '717', '146')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1025', 'Redes e bandeiras de cartão', 'Consultar', '01', '1025.01', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Novo', '02', '1025.02', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Alterar', '03', '1025.03', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Excluir', '04', '1025.04', NULL),
  (0, '1025', 'Redes e bandeiras de cartão', 'Relatórios', '05', '1025.05', NULL),
  (0, '1026', 'Feriados', 'Consultar', '01', '1026.01', NULL),
  (0, '1026', 'Feriados', 'Novo', '02', '1026.02', NULL),
  (0, '1026', 'Feriados', 'Alterar', '03', '1026.03', NULL),
  (0, '1026', 'Feriados', 'Excluir', '04', '1026.04', NULL),
  (0, '1026', 'Feriados', 'Relatórios', '05', '1026.05', NULL);

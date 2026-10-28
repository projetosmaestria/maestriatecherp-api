-- ==============================================================================
-- Status, Modelos de DRE e Variáveis de DRE (permissões das telas do SAX Web)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente (as inclusões ignoram o que já existe). Rodar depois do
-- script_motoristas_caixas_permissoes.sql, que amplia ITEM_CODIGO para 4 caracteres.
--
-- Permissões novas na faixa reservada ao SAX Web (o desktop vai até 718):
--   1004 - Status            (Venda e Faturamento > Cadastros, ao lado de 488 - Parâmetros de Status de O.S.)
--   1005 - Modelos de DRE    (Financeiro > Movimentação, ao lado de 149 - Análise financeira)
--   1006 - Variáveis de DRE  (Financeiro > Movimentação, ao lado de 149 - Análise financeira)
-- Já existem no catálogo do desktop e são usadas sem alteração:
--   149 - Análise financeira (função "DRE" > 149.01 Acessar): relatório DRE Gerencial
--   120 - Conciliação / Lançamentos (Financeiro > Movimentação > Movimento de contas): conciliação bancária
-- Nenhuma tabela de cadastro é alterada; o catálogo não é recarregado pelo desktop.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Itens da árvore, cada um ao lado de um item do desktop no mesmo menu, com o mesmo recuo do nome
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1004 - Status'), '1004', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '488' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1004')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1005 - Modelos de DRE'), '1005', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '149' AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1005')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1006 - Variáveis de DRE'), '1006', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '149' AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1006')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1004', 'Status', 'Consultar', '01', '1004.01', NULL),
  (0, '1004', 'Status', 'Novo', '02', '1004.02', NULL),
  (0, '1004', 'Status', 'Alterar', '03', '1004.03', NULL),
  (0, '1004', 'Status', 'Excluir', '04', '1004.04', NULL),
  (0, '1004', 'Status', 'Relatórios', '05', '1004.05', NULL),
  (0, '1005', 'Modelos de DRE', 'Consultar', '01', '1005.01', NULL),
  (0, '1005', 'Modelos de DRE', 'Novo', '02', '1005.02', NULL),
  (0, '1005', 'Modelos de DRE', 'Alterar', '03', '1005.03', NULL),
  (0, '1005', 'Modelos de DRE', 'Excluir', '04', '1005.04', NULL),
  (0, '1005', 'Modelos de DRE', 'Relatórios', '05', '1005.05', NULL),
  (0, '1006', 'Variáveis de DRE', 'Consultar', '01', '1006.01', NULL),
  (0, '1006', 'Variáveis de DRE', 'Novo', '02', '1006.02', NULL),
  (0, '1006', 'Variáveis de DRE', 'Alterar', '03', '1006.03', NULL),
  (0, '1006', 'Variáveis de DRE', 'Excluir', '04', '1006.04', NULL),
  (0, '1006', 'Variáveis de DRE', 'Relatórios', '05', '1006.05', NULL);

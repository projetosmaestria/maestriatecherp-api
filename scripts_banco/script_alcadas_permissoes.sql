-- ==============================================================================
-- Financeiro > Aprovação de contas a pagar por alçadas: permissões
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe). Permissões novas na faixa do SAX Web:
--   1021 - Alçadas de aprovação     (Financeiro > Cadastros, depois de 717 - Cotação de Sucata)
--          01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios — níveis, regras, aprovadores,
--          substitutos e motivos de reprovação
--   1022 - Aprovação de pagamentos  (Financeiro > Pagamentos, depois de 201 - Solicitação de Viagem)
--          01 Consultar (situação, cadeia e trilha de qualquer título), 02 Reenviar para aprovação
-- Quem aprova não depende de permissão: é o cadastro de aprovadores (1021). Supervisor não aprova por ser supervisor.
-- Também incluídas no PERMISSOES.xml e no FINANCEIRO-TREEVIEW.TRV do desktop, para não sumirem quando ele
-- regerar o catálogo. Ninguém recebe as permissões: os supervisores liberam em Colaboradores > Permissões.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1021 - Alçadas de aprovação'), '1021', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('717', '146') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1021')
 ORDER BY i.opcao = '717' DESC
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1022 - Aprovação de pagamentos'), '1022', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('201', '148') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1022')
 ORDER BY i.opcao = '201' DESC
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1021', 'Alçadas de aprovação', 'Consultar', '01', '1021.01', NULL),
  (0, '1021', 'Alçadas de aprovação', 'Novo', '02', '1021.02', NULL),
  (0, '1021', 'Alçadas de aprovação', 'Alterar', '03', '1021.03', NULL),
  (0, '1021', 'Alçadas de aprovação', 'Excluir', '04', '1021.04', NULL),
  (0, '1021', 'Alçadas de aprovação', 'Relatórios', '05', '1021.05', NULL),
  (0, '1022', 'Aprovação de pagamentos', 'Consultar', '01', '1022.01', NULL),
  (0, '1022', 'Aprovação de pagamentos', 'Reenviar para aprovação', '02', '1022.02', NULL);

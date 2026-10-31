-- ==============================================================================
-- PPCP no SAX Web (permissões das telas que o desktop não protege)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente (as inclusões ignoram o que já existe). Rodar depois do
-- script_motoristas_caixas_permissoes.sql, que amplia ITEM_CODIGO para 4 caracteres.
--
-- Permissões novas na faixa reservada ao SAX Web (o desktop vai até 718), no menu "Cadastro" do módulo PPCP,
-- ao lado de 431 - Células:
--   1007 - Roteiros de produção   (o desktop não confere permissão nos roteiros)
--   1008 - Motivos de perda       (o desktop não confere permissão)
--   1009 - Operadores             (o desktop não confere permissão)
--   1010 - Lotes de produção      (o desktop confere 456.02/456.03, código que no catálogo é "Faturamento Repasse")
-- Já existem no catálogo do desktop e são usadas sem alteração: 400 (operações/apontamentos), 424 (ordem de
-- produção), 427 a 431 (máquinas, ferramentas, conjuntos, recursos, células) e 703 (etiquetas).
-- Nenhuma tabela de cadastro é alterada; o catálogo não é recarregado pelo desktop.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Itens da árvore ao lado de 431 - Células, com o mesmo recuo do nome
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1007 - Roteiros de produção'), '1007', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '431' AND i.modulo_id = 7
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1007')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1008 - Motivos de perda'), '1008', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '431' AND i.modulo_id = 7
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1008')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1009 - Operadores'), '1009', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '431' AND i.modulo_id = 7
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1009')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1010 - Lotes de produção'), '1010', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '431' AND i.modulo_id = 7
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1010')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1007', 'Roteiros de produção', 'Consultar', '01', '1007.01', NULL),
  (0, '1007', 'Roteiros de produção', 'Novo', '02', '1007.02', NULL),
  (0, '1007', 'Roteiros de produção', 'Alterar', '03', '1007.03', NULL),
  (0, '1007', 'Roteiros de produção', 'Excluir', '04', '1007.04', NULL),
  (0, '1007', 'Roteiros de produção', 'Relatórios', '05', '1007.05', NULL),
  (0, '1008', 'Motivos de perda', 'Consultar', '01', '1008.01', NULL),
  (0, '1008', 'Motivos de perda', 'Novo', '02', '1008.02', NULL),
  (0, '1008', 'Motivos de perda', 'Alterar', '03', '1008.03', NULL),
  (0, '1008', 'Motivos de perda', 'Excluir', '04', '1008.04', NULL),
  (0, '1008', 'Motivos de perda', 'Relatórios', '05', '1008.05', NULL),
  (0, '1009', 'Operadores', 'Consultar', '01', '1009.01', NULL),
  (0, '1009', 'Operadores', 'Novo', '02', '1009.02', NULL),
  (0, '1009', 'Operadores', 'Alterar', '03', '1009.03', NULL),
  (0, '1009', 'Operadores', 'Excluir', '04', '1009.04', NULL),
  (0, '1009', 'Operadores', 'Relatórios', '05', '1009.05', NULL),
  (0, '1010', 'Lotes de produção', 'Consultar', '01', '1010.01', NULL),
  (0, '1010', 'Lotes de produção', 'Novo', '02', '1010.02', NULL),
  (0, '1010', 'Lotes de produção', 'Alterar', '03', '1010.03', NULL),
  (0, '1010', 'Lotes de produção', 'Excluir', '04', '1010.04', NULL),
  (0, '1010', 'Lotes de produção', 'Relatórios', '05', '1010.05', NULL);

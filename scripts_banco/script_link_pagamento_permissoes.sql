-- ==============================================================================
-- Financeiro > Recebimentos > Links de pagamento: permissão
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe). Permissão nova na faixa do SAX Web
-- (Financeiro > Recebimentos, ao lado de 104 - Baixa múltipla):
--   1027 - Links de pagamento   01 Consultar, 02 Atualizar situação e efetivar, 03 Enviar ao cliente, 04 Excluir,
--                               05 Relatórios, 06 Informar cartão do pagamento
-- O desktop abre a consulta de links de pagamento sem conferir permissão (u_menufinanceiro.pas). Também incluída no
-- PERMISSOES.xml e no FINANCEIRO-TREEVIEW.TRV do desktop, para não sumir quando ele regerar o catálogo.
-- Ninguém recebe a permissão: os supervisores liberam em Colaboradores > Permissões.
-- Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1027 - Links de pagamento'), '1027', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('104', '103') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1027')
 ORDER BY FIELD(i.opcao, '104', '103')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1027', 'Links de pagamento', 'Consultar', '01', '1027.01', NULL),
  (0, '1027', 'Links de pagamento', 'Atualizar situação e efetivar', '02', '1027.02', NULL),
  (0, '1027', 'Links de pagamento', 'Enviar ao cliente', '03', '1027.03', NULL),
  (0, '1027', 'Links de pagamento', 'Excluir', '04', '1027.04', NULL),
  (0, '1027', 'Links de pagamento', 'Relatórios', '05', '1027.05', NULL),
  (0, '1027', 'Links de pagamento', 'Informar cartão do pagamento', '06', '1027.06', NULL);

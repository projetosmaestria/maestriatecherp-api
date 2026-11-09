-- ==============================================================================
-- Financeiro > Cadastros > Projetos (obras): permissões
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe). Permissão nova na faixa do SAX Web:
--   1023 - Projetos (obras)  (Financeiro > Cadastros, depois de 1021 - Alçadas de aprovação)
--          01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios
-- O desktop não tem permissão para o cadastro de projetos (o módulo Gerenciamento de Projetos só tem
-- 408 - Repasse Financeiro de Projetos). Também incluída no PERMISSOES.xml e no FINANCEIRO-TREEVIEW.TRV do
-- desktop, para não sumir quando ele regerar o catálogo. Ninguém recebe a permissão: os supervisores liberam
-- em Colaboradores > Permissões.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1023 - Projetos (obras)'), '1023', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1021', '717', '146') AND i.modulo_id = 3
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1023')
 ORDER BY FIELD(i.opcao, '1021', '717', '146')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1023', 'Projetos (obras)', 'Consultar', '01', '1023.01', NULL),
  (0, '1023', 'Projetos (obras)', 'Novo', '02', '1023.02', NULL),
  (0, '1023', 'Projetos (obras)', 'Alterar', '03', '1023.03', NULL),
  (0, '1023', 'Projetos (obras)', 'Excluir', '04', '1023.04', NULL),
  (0, '1023', 'Projetos (obras)', 'Relatórios', '05', '1023.05', NULL);

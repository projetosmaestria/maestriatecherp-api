-- ==============================================================================
-- PPCP > Previsão de carregamento: permissões
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe). Permissão nova na faixa do SAX Web:
--   1025 - Previsão de carregamento  (PPCP > Producao, depois de 703 - Imprimir quantidade superior de etiquetas)
--          01 Consultar, 02 Checklist de carregamento, 03 Relatórios (exportação XLSX, CSV e PDF)
-- O desktop não tem esta tela. Também incluída no PERMISSOES.xml e no PPCP-TREEVIEW.TRV do desktop, para não sumir
-- quando ele regerar o catálogo. Ninguém recebe a permissão: os supervisores liberam em Colaboradores > Permissões.
-- Rodar depois do script_motoristas_caixas_permissoes.sql (códigos de 4 caracteres).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1025 - Previsão de carregamento'), '1025', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('703', '1010', '424')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1025')
 ORDER BY FIELD(i.opcao, '703', '1010', '424')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1025', 'Previsão de carregamento', 'Consultar', '01', '1025.01', NULL),
  (0, '1025', 'Previsão de carregamento', 'Checklist de carregamento', '02', '1025.02', NULL),
  (0, '1025', 'Previsão de carregamento', 'Relatórios', '03', '1025.03', NULL);

-- ==============================================================================
-- PPCP > Previsão de carregamento: permissões
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Pode rodar mais de uma vez (as inclusões ignoram o que já existe). Permissão nova na faixa do SAX Web:
--   1028 - Previsão de carregamento  (PPCP > Producao, depois de 703 - Imprimir quantidade superior de etiquetas)
--          01 Consultar, 02 Checklist de carregamento, 03 Relatórios (exportação XLSX, CSV e PDF)
-- O desktop não tem esta tela. Também incluída no PERMISSOES.xml e no PPCP-TREEVIEW.TRV do desktop, para não sumir
-- quando ele regerar o catálogo. Ninguém recebe a permissão: os supervisores liberam em Colaboradores > Permissões.
-- Rodar depois do script_motoristas_caixas_permissoes.sql (códigos de 4 caracteres).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- A primeira versão deste script (10/11/2026) usava o código 1025, que já era de Redes e bandeiras de cartão
-- (script_bandeiras_feriados_permissoes.sql). Onde a 1025 for a Previsão de carregamento, passa para 1028 (item,
-- funções e liberações dos usuários); onde a 1025 for de Redes e bandeiras, nada muda.
UPDATE `${DB_PREFIX}_principal`.`permissoes` p
   SET p.OPCOES = CONCAT('1028', SUBSTRING(p.OPCOES, 5))
 WHERE p.OPCOES LIKE '1025.%'
   AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_CODIGO = '1025' AND f.ITEM_NOME LIKE 'Previs%o de carregamento')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_CODIGO = '1025' AND f.ITEM_NOME NOT LIKE 'Previs%o de carregamento');
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes`
   SET ITEM_CODIGO = '1028', ITEM_IDX = CONCAT('1028', SUBSTRING(ITEM_IDX, 5))
 WHERE ITEM_CODIGO = '1025' AND ITEM_NOME LIKE 'Previs%o de carregamento';
UPDATE `${DB_PREFIX}_principal`.`permissoes_item`
   SET opcao = '1028', nome = REPLACE(nome, '1025 - ', '1028 - ')
 WHERE opcao = '1025' AND nome LIKE '%1025 - Previs%o de carregamento';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1028 - Previsão de carregamento'), '1028', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('703', '1010', '424')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1028')
 ORDER BY FIELD(i.opcao, '703', '1010', '424')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1028', 'Previsão de carregamento', 'Consultar', '01', '1028.01', NULL),
  (0, '1028', 'Previsão de carregamento', 'Checklist de carregamento', '02', '1028.02', NULL),
  (0, '1028', 'Previsão de carregamento', 'Relatórios', '03', '1028.03', NULL);

-- ==============================================================================
-- Permissões das telas Regras de ICMS do CT-e (712), Regras de PIS/COFINS do CT-e (713)
-- e Itens da lista de serviços (380) do SAX Web (16/11/2026)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1) Itens da árvore que faltam: 712 e 713 estão no PERMISSOES.xml do desktop, mas não no
--    VENDAS-TREEVIEW.TRV, e por isso não havia onde marcá-los na tela Permissões de Acesso
--    (só supervisores usavam as telas). Entram em Venda e Faturamento > Legislações:
--      712 - Regras de ICMS do CT-e        em Estaduais, depois do 034 (ICMS);
--      713 - Regras de PIS/COFINS do CT-e  em Federais, depois do 355 (Cofins, PIS/Pasep e CSLL).
-- 2) Funções: 712.01-04 e 713.01-04 iguais ao PERMISSOES.xml (faltam em alguns bancos) e
--    a .05 Relatórios (exportação da lista no SAX Web) de 712, 713 e 380, como a 036.05 e a
--    378.05 das outras regras.
--
-- Nunca apaga nem renomeia o que já existe (INSERT IGNORE na chave única ITEM_IDX e
-- WHERE NOT EXISTS nos itens): reexecutável. NUMERO_LINHA_ARQUIVO fica nulo, como nas
-- funções criadas pelo SAX Web. Não depende de outro script (códigos com 3 caracteres).
-- Impacto no desktop: nenhum (o desktop não lê a árvore deste catálogo e não usa as .05).
-- Se o desktop regerar o catálogo a partir do PERMISSOES.xml/TRV, os itens 712/713 e as
-- funções .05 somem até este script rodar de novo (o XML e o TRV não foram alterados).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1) Itens da árvore (mesmo módulo, mesmo pai, mesmo índice e mesmo recuo do vizinho)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '712 - Regras de ICMS do CT-e'), '712', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '034' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '712')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '713 - Regras de PIS/COFINS do CT-e'), '713', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '355' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '713')
 LIMIT 1;

-- 2) Funções
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '712', 'Regra de ICMS CTe', 'Consulta', '01', '712.01', NULL),
  (0, '712', 'Regra de ICMS CTe', 'Novo', '02', '712.02', NULL),
  (0, '712', 'Regra de ICMS CTe', 'Alterar', '03', '712.03', NULL),
  (0, '712', 'Regra de ICMS CTe', 'Excluir', '04', '712.04', NULL),
  (0, '712', 'Regra de ICMS CTe', 'Relatórios', '05', '712.05', NULL),
  (0, '713', 'Regra de COFINS/PIS CTe', 'Consulta', '01', '713.01', NULL),
  (0, '713', 'Regra de COFINS/PIS CTe', 'Novo', '02', '713.02', NULL),
  (0, '713', 'Regra de COFINS/PIS CTe', 'Alterar', '03', '713.03', NULL),
  (0, '713', 'Regra de COFINS/PIS CTe', 'Excluir', '04', '713.04', NULL),
  (0, '713', 'Regra de COFINS/PIS CTe', 'Relatórios', '05', '713.05', NULL),
  (0, '380', '', 'Relatórios', '05', '380.05', NULL);

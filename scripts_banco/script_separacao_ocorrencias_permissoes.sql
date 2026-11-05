-- ==============================================================================
-- Ocorrências da separação (tela nova do SAX Web: Vendas > Relatórios gerenciais)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente (as inclusões ignoram o que já existe). Rodar depois do
-- script_motoristas_caixas_permissoes.sql (que alarga permissoes_funcoes.ITEM_CODIGO para 4 caracteres).
--
-- Permissão nova na faixa reservada ao SAX Web (o desktop não tem a tela):
--   1016 - Ocorrências da separação  (Relatório Gerencial, ao lado de 474 - Relatório Extrato de Produtos)
--          .01 Consultar   .02 Relatórios (exportar XLSX, CSV e PDF)
-- Também incluída no PERMISSOES.xml e no VENDAS-TREEVIEW.TRV do desktop, para não sumir quando ele
-- regerar o catálogo. Nenhuma tabela de cadastro é alterada. Ninguém recebe a permissão: supervisores
-- já têm acesso total e liberam os demais em Colaboradores > Permissões.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Item da árvore ao lado de 474 - Relatório Extrato de Produtos, com o mesmo recuo do nome
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1016 - Ocorrências da separação'), '1016', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '474' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1016')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1016', 'Ocorrências da separação', 'Consultar', '01', '1016.01', NULL),
  (0, '1016', 'Ocorrências da separação', 'Relatórios', '02', '1016.02', NULL);

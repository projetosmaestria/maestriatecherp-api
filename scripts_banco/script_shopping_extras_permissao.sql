-- ==============================================================================
-- Shopping > Extras (etapa 4 do Shopping no SAX Web): permissão 179.05 - Excluir
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O item 179 - Extras já existe no desktop com .01 a .04; a exclusão não tinha permissão (o menu do desktop
-- confere só a 179.01). Também incluída no PERMISSOES.xml do desktop, para não sumir quando ele regerar o catálogo.
-- Pode ser executado mais de uma vez. Nenhuma tabela de cadastro é alterada e ninguém recebe a permissão:
-- supervisores já têm acesso total e liberam os demais em Colaboradores > Permissões.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '179', 'Shopping > Faturamento - Extra', 'Excluir', '05', '179.05', NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '179.05');

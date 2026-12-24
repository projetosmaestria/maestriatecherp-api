-- ==============================================================================
-- Contábil > Balanço patrimonial no SAX Web: função 167.04 do item 167 (24/12/2026)
-- Tabela: ${DB_PREFIX}_principal.permissoes_funcoes
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   167.04 - Balanço patrimonial  (consultar e exportar)
--
-- A mesma linha precisa entrar no Resources/Permissoes/PERMISSOES.xml do desktop (newsax), depois de "Configurar o
-- resumo" (167.03), para o catálogo não perdê-la quando o desktop regerar as permissões.
--
-- Impacto no SAX desktop: nenhum na lógica; a função aparece em Configurar Permissões, no item 167.
-- Reexecutável: INSERT IGNORE pela chave única ITEM_IDX.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes`
    (`PERMISSOES_ITEM_ID`, `ITEM_CODIGO`, `ITEM_NOME`, `ITEM`, `ITEM_NUMERO`, `ITEM_IDX`, `NUMERO_LINHA_ARQUIVO`)
VALUES
    (0, '167', 'Relatório Balancete', 'Balanço patrimonial', '04', '167.04', NULL);

SELECT `ITEM_IDX`, `ITEM` FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE `ITEM_CODIGO` = '167' ORDER BY `ITEM_NUMERO`;

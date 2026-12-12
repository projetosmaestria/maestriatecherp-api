-- ==============================================================================
-- Contábil > Resumo do balancete no SAX Web: funções 167.02 e 167.03 do item 167 (11/12/2026)
-- Tabela: ${DB_PREFIX}_principal.permissoes_funcoes
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O desktop não tinha permissão no resumo do balancete (menu do Contábil sem conferência). As duas funções entram no
-- fim do item 167 (Relatórios Balancete), que já tem a 167.01 (Visualizar, o balancete):
--   167.02 - Resumo do balancete  (emitir o resumo, mensal e anual, e exportar)
--   167.03 - Configurar o resumo  (incluir, alterar, ordenar e excluir os blocos e as contas de cada bloco)
-- As mesmas linhas foram incluídas no Resources/Permissoes/PERMISSOES.xml do desktop (newsax), na ordem do número,
-- para o catálogo não perdê-las quando o desktop regerar as permissões.
--
-- Impacto no SAX desktop: nenhum na lógica; as funções aparecem em Configurar Permissões, no item 167.
-- Reexecutável: INSERT IGNORE pela chave única ITEM_IDX.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes`
    (`PERMISSOES_ITEM_ID`, `ITEM_CODIGO`, `ITEM_NOME`, `ITEM`, `ITEM_NUMERO`, `ITEM_IDX`, `NUMERO_LINHA_ARQUIVO`)
VALUES
    (0, '167', 'Relatório Balancete', 'Resumo do balancete', '02', '167.02', NULL),
    (0, '167', 'Relatório Balancete', 'Configurar o resumo', '03', '167.03', NULL);

SELECT `ITEM_IDX`, `ITEM` FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` WHERE `ITEM_CODIGO` = '167' ORDER BY `ITEM_NUMERO`;

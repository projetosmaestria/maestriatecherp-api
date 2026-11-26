-- ==============================================================================
-- Imobiliária > Relatórios gerenciais > Repasse personalizado (SAX Web: realty/custom_transfers, API /repasse_personalizado;
-- desktop: IMOBILIARIA/forms_consulta/u_consultaRepassePersonalizado.pas e forms_relatorio/u_relRepassePersonalizado.pas)
-- Tabelas: ${DB_PREFIX}_principal.ordem_repasse_personalizado (o relatório apurado) e
--          ${DB_PREFIX}_principal.repasse_personalizado (os itens apurados de cada relatório, ligados por ID_ORDEM)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Revisão (25/11/2026, base ingaempreendimentos): 220 relatórios e 22.859 itens. Os itens são lidos, apagados (reapurar,
-- excluir) e somados sempre por ID_ORDEM, que não tinha índice (só ID_ORDEM_LOCACAO). 2.795 itens de 48 relatórios
-- apagados em 2024 ficaram com o ID_ORDEM de um relatório que não existe mais (órfãos). LISTA_IMOVEIS (nomes dos imóveis
-- da locação, separados por ", ") era varchar(50): locação com vários imóveis era cortada.
--
--   1) índice IDX_REPASSE_PERSONALIZADO_ID_ORDEM (ID_ORDEM), só se ainda não houver índice começando por ID_ORDEM;
--   2) repasse_personalizado.ID_ORDEM passa a aceitar NULL (mantém o DEFAULT '0');
--   3) LISTA_IMOVEIS de varchar(50) para varchar(255) (mantém NOT NULL DEFAULT '0');
--   4) itens órfãos (ID_ORDEM que não existe em ordem_repasse_personalizado) recebem ID_ORDEM = NULL. Os registros NÃO são
--      excluídos (padrão dos scripts); com NULL eles não aparecem em nenhum relatório, como já não apareciam.
--
-- Reexecutável: índice e colunas conferidos em information_schema; o UPDATE pode rodar de novo (não acha mais nada).
--
-- Impacto no desktop: nenhum na lógica. O desktop grava e lê os itens sempre por "ID_ORDEM = <relatório>" (o NULL não
-- casa com nenhum relatório, como o órfão já não casava) e grava LISTA_IMOVEIS como texto (o campo maior só deixa de
-- cortar). Tabela pequena (dezenas de milhares de linhas): as alterações levam segundos.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1) Índice pelo relatório
SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'repasse_personalizado' AND COLUMN_NAME = 'ID_ORDEM' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`repasse_personalizado` ADD INDEX `IDX_REPASSE_PERSONALIZADO_ID_ORDEM` (`ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2) ID_ORDEM aceitando NULL (DEFAULT '0' mantido)
SET @sql := IF((SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'repasse_personalizado' AND COLUMN_NAME = 'ID_ORDEM') = 'NO',
    'ALTER TABLE `${DB_PREFIX}_principal`.`repasse_personalizado` MODIFY `ID_ORDEM` INT(10) NULL DEFAULT ''0''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3) LISTA_IMOVEIS com 255 caracteres
SET @sql := IF((SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'repasse_personalizado' AND COLUMN_NAME = 'LISTA_IMOVEIS') < 255,
    'ALTER TABLE `${DB_PREFIX}_principal`.`repasse_personalizado` MODIFY `LISTA_IMOVEIS` VARCHAR(255) NOT NULL DEFAULT ''0''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4) Itens órfãos para NULL (nenhum item é excluído)
USE `${DB_PREFIX}_principal`;
UPDATE `repasse_personalizado` r SET r.`ID_ORDEM` = NULL
 WHERE r.`ID_ORDEM` > 0
   AND NOT EXISTS (SELECT 1 FROM `ordem_repasse_personalizado` o WHERE o.`ID_ORDEM` = r.`ID_ORDEM`);

-- Conferência
SELECT COUNT(*) AS itens,
       SUM(r.`ID_ORDEM` IS NULL) AS ordem_nula,
       SUM(r.`ID_ORDEM` = 0) AS ordem_zero,
       SUM(r.`ID_ORDEM` > 0 AND NOT EXISTS (SELECT 1 FROM `ordem_repasse_personalizado` o WHERE o.`ID_ORDEM` = r.`ID_ORDEM`)) AS ordem_orfa
  FROM `repasse_personalizado` r;
SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'repasse_personalizado'
 GROUP BY TABLE_NAME, INDEX_NAME;

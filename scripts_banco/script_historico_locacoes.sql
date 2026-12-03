-- ==============================================================================
-- Imobiliária > Histórico de locações (auditoria da locação): índices de busca
-- Tabela: ${DB_PREFIX}_principal.locacao_auditoria (histórico do contrato de locação: registros automáticos gerados
--         pelo sistema e observações manuais)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela Histórico de locações do SAX Web, 02/12/2026):
--   - a tabela só tem a chave (ID_AUDITORIA): o histórico de uma locação (tela de Locações, prévia, relatório do
--     histórico da locação) e o filtro por período liam a tabela inteira.
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos local, 10.911 registros de 3.417 locações; 14 manuais):
--   - usuário (LIG_ID_USUARIO → publico.cad_vend): sem zerados, nulos ou órfãos;
--   - locação (LIG_ID_LOCACAO → principal.locacoes): sem zerados ou nulos; 330 registros de locações que não
--     existem mais (contratos excluídos). **Ficam como estão** (decisão de 02/12/2026): são o histórico desses
--     contratos, e anular a locação apagaria o número do contrato excluído — a tela mostra "Contrato excluído";
--   - LIG_ID_CONTRATO sempre 0 (coluna sem uso).
-- Sem chave estrangeira nova (o desktop grava o histórico de contratos excluídos).
--
-- Pode rodar mais de uma vez: só cria o índice que faltar. Não altera nem apaga registros (não precisa de backup).
--
-- Impacto no desktop: nenhum na lógica (só desempenho). O ALTER trava a tabela enquanto cria; tabela pequena.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Histórico de uma locação, em ordem de data -------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_auditoria' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_auditoria` ADD INDEX `IDX_LOCACAO_AUDITORIA_LOCACAO` (`LIG_ID_LOCACAO`, `DATA_REGISTRO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Filtro por período (data do registro) ------------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_auditoria' AND COLUMN_NAME = 'DATA_REGISTRO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_auditoria` ADD INDEX `IDX_LOCACAO_AUDITORIA_DATA` (`DATA_REGISTRO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Conferência (só SELECT) ----------------------------------------------------------------------------------------

SELECT 'registros' AS conferencia, COUNT(*) AS quantidade FROM `${DB_PREFIX}_principal`.`locacao_auditoria`
UNION ALL
SELECT 'manuais', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_auditoria` WHERE `TIPO_REGISTRO` = 'M'
UNION ALL
SELECT 'locação que não existe mais (mantidos)', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_auditoria` a
    WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = a.`LIG_ID_LOCACAO`)
UNION ALL
SELECT 'índices de busca', COUNT(DISTINCT `INDEX_NAME`) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_auditoria' AND `INDEX_NAME` IN ('IDX_LOCACAO_AUDITORIA_LOCACAO', 'IDX_LOCACAO_AUDITORIA_DATA');

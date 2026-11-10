-- ==============================================================================
-- Cadastro de projetos (obras): datas da visita técnica (VT), do survey e do projeto
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Três colunas novas em publico.projeto, preenchidas em Financeiro > Cadastros > Projetos (obras) do SAX Web e
-- lidas pela PPCP > Previsão de carregamento (o pedido de venda leva o projeto em cad_orca.ID_PROJETO):
--   DATA_VISITA_TECNICA  data em que a visita técnica (VT) foi feita
--   DATA_SURVEY          data em que o survey (levantamento no local) foi feito
--   DATA_PROJETO         data em que o projeto foi concluído
-- Vazia (NULL) = ainda não feita.
--
-- Impacto no SAX desktop: nenhum. O cadastro de projetos do desktop (u_dm_projeto) lê "select *" com campos
-- persistentes e grava só os campos dele; as colunas novas aceitam NULL e ficam como estão. Reexecutável.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND COLUMN_NAME = 'DATA_VISITA_TECNICA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD COLUMN `DATA_VISITA_TECNICA` DATE DEFAULT NULL COMMENT ''Data da visita técnica (VT); vazio = não feita'' AFTER `DATA_FIM_REAL`',
  'SELECT ''DATA_VISITA_TECNICA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND COLUMN_NAME = 'DATA_SURVEY');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD COLUMN `DATA_SURVEY` DATE DEFAULT NULL COMMENT ''Data do survey (levantamento no local); vazio = não feito'' AFTER `DATA_VISITA_TECNICA`',
  'SELECT ''DATA_SURVEY já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND COLUMN_NAME = 'DATA_PROJETO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD COLUMN `DATA_PROJETO` DATE DEFAULT NULL COMMENT ''Data de conclusão do projeto; vazio = não concluído'' AFTER `DATA_SURVEY`',
  'SELECT ''DATA_PROJETO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

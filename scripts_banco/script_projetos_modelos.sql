-- ==============================================================================
-- Gestão de projetos — etapa 5: modelos de projeto.
-- Decisões aprovadas em 08/12/2026: api/docs/projetos/gestao_projetos_decisoes.md (17 e "Etapa 5", decisões 13 a 17).
-- Depende de script_projetos_tarefas.sql (etapa 1).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: cada coluna só é criada se ainda não existir.
--
-- Duas colunas novas em ${DB_PREFIX}_publico.projeto, usadas só pelo SAX Web:
--   MODELO            S = modelo de projeto (fica fora das listagens e buscas normais e serve de base para
--                     "Novo projeto a partir do modelo"); N = projeto comum (padrão de todos os registros)
--   MODELO_ORIGEM_ID  projeto.ID_PROJETO do modelo do qual o projeto foi criado (vazio = criado do zero). Sem chave
--                     estrangeira: o modelo pode ser excluído depois e o desktop não conhece a coluna
-- Sem índice: a listagem filtra MODELO = 'N' (quase todos os registros, o índice não ajuda) e a lista de modelos é
-- pequena; a origem só é lida pelo código do projeto.
--
-- Impacto no SAX desktop: nenhum. O cadastro de projetos do desktop (u_dm_projeto) lê "select *" com campos
-- persistentes e grava só os campos dele (os INSERT de u_cadastroprojeto.pas citam as colunas); as colunas novas têm
-- valor padrão. Os modelos continuam aparecendo na consulta de projetos do desktop.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND COLUMN_NAME = 'MODELO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD COLUMN `MODELO` ENUM(''S'',''N'') NOT NULL DEFAULT ''N'' COMMENT ''SAX Web: S = modelo de projeto (fora das listagens normais)''',
  'SELECT ''MODELO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND COLUMN_NAME = 'MODELO_ORIGEM_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD COLUMN `MODELO_ORIGEM_ID` INT(10) NULL DEFAULT NULL COMMENT ''SAX Web: modelo do qual o projeto foi criado (projeto.ID_PROJETO)'' AFTER `MODELO`',
  'SELECT ''MODELO_ORIGEM_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

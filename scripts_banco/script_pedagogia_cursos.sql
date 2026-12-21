-- ==============================================================================
-- Pedagogia > Cursos no SAX Web: Cursos, Pacotes e Sub-pacotes (19/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   1. Permissões (principal)      grupo "Cursos" no módulo Pedagógico com os itens novos da faixa do SAX Web:
--                                  1055 - Cursos e 1056 - Pacotes e sub-pacotes (01 Consultar, 02 Novo, 03 Alterar,
--                                  04 Excluir, 05 Relatórios). Também entram no PERMISSOES.xml e no
--                                  PEDAGOGICO-TREEVIEW.TRV do desktop.
--   2. pacote / pacote_sub         registro 0 "INDEFINIDO", que o desktop cria no ScriptAtualizacaoSQL_9 e usa como
--      (pedagogico)                "sem pacote"/"pacote inteiro" nas chaves estrangeiras de curso_pacote e
--                                  curso_disciplina. Bases sem ele não gravam curso com pacote inteiro.
--   3. curso_disciplina            remove 4 índices repetidos (LIG_ID_CURSO, LIG_ID_PACOTE, LIG_ID_PACOTESUB,
--      (pedagogico)                LIG_ID_DISCIPLINA), cada um só quando o IX_CURSO_DISCIPLINA_* da mesma coluna existe.
--
-- Sem índice único novo: a sigla do curso e a descrição do sub-pacote são conferidas na API (há bases com repetidos
-- gravados pelo desktop). Sem chave estrangeira nova.
-- Impacto no SAX desktop: nenhum na gravação; o registro 0 é o mesmo que o desktop já cria.
-- Reexecutável (tudo conferido antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. Permissões ---------------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Grupo "Cursos" no fim do módulo Pedagógico (modulo_id 4), como os grupos do desktop (tipo menu, sem pai)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, 'Cursos', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Cursos');

SET @grupo := (SELECT MIN(id) FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Cursos');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, '\t1055 - Cursos', '1055', 'funcao', 'GET', @grupo, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1055');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, '\t1056 - Pacotes e sub-pacotes', '1056', 'funcao', 'GET', @grupo, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1056');

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1055', 'Cursos', 'Consultar', '01', '1055.01', NULL),
  (0, '1055', 'Cursos', 'Novo', '02', '1055.02', NULL),
  (0, '1055', 'Cursos', 'Alterar', '03', '1055.03', NULL),
  (0, '1055', 'Cursos', 'Excluir', '04', '1055.04', NULL),
  (0, '1055', 'Cursos', 'Relatórios', '05', '1055.05', NULL),
  (0, '1056', 'Pacotes e sub-pacotes', 'Consultar', '01', '1056.01', NULL),
  (0, '1056', 'Pacotes e sub-pacotes', 'Novo', '02', '1056.02', NULL),
  (0, '1056', 'Pacotes e sub-pacotes', 'Alterar', '03', '1056.03', NULL),
  (0, '1056', 'Pacotes e sub-pacotes', 'Excluir', '04', '1056.04', NULL),
  (0, '1056', 'Pacotes e sub-pacotes', 'Relatórios', '05', '1056.05', NULL);

-- 2. Registro 0 "INDEFINIDO" em pacote e pacote_sub (como o ScriptAtualizacaoSQL_9 do desktop) -----------------------
USE `${DB_PREFIX}_pedagogico`;

SET @modo_anterior := @@SESSION.sql_mode;
SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@SESSION.sql_mode, ''), 'NO_AUTO_VALUE_ON_ZERO');

INSERT INTO `${DB_PREFIX}_pedagogico`.`pacote` (ID_PACOTE, DESCRICAO, SITUACAO, DATA_CADASTRO, DATA_ALTERACAO, SINCRONIZADO)
SELECT 0, 'INDEFINIDO', 'True', '0000-00-00', '0000-00-00', 0 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_pedagogico`.`pacote` WHERE ID_PACOTE = 0)
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_pedagogico`.`pacote` WHERE DESCRICAO = 'INDEFINIDO');

INSERT INTO `${DB_PREFIX}_pedagogico`.`pacote_sub` (ID_PACOTE_SUB, LIG_ID_PACOTE, DESCRICAO, SITUACAO, DATA_CADASTRO, DATA_ALTERACAO, SINCRONIZADO)
SELECT 0, 0, 'INDEFINIDO', 'True', '0000-00-00', NULL, 0 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_pedagogico`.`pacote_sub` WHERE ID_PACOTE_SUB = 0)
   AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_pedagogico`.`pacote` WHERE ID_PACOTE = 0);

SET SESSION sql_mode = @modo_anterior;

-- 3. curso_disciplina: índices repetidos (fica o IX_CURSO_DISCIPLINA_* da mesma coluna) ------------------------------
SET @sql := (SELECT IF(COUNT(DISTINCT INDEX_NAME) = 2,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`curso_disciplina` DROP INDEX `LIG_ID_CURSO`', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'curso_disciplina' AND INDEX_NAME IN ('LIG_ID_CURSO', 'IX_CURSO_DISCIPLINA_CURSO'));
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := (SELECT IF(COUNT(DISTINCT INDEX_NAME) = 2,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`curso_disciplina` DROP INDEX `LIG_ID_PACOTE`', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'curso_disciplina' AND INDEX_NAME IN ('LIG_ID_PACOTE', 'IX_CURSO_DISCIPLINA_PACOTE'));
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := (SELECT IF(COUNT(DISTINCT INDEX_NAME) = 2,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`curso_disciplina` DROP INDEX `LIG_ID_PACOTESUB`', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'curso_disciplina' AND INDEX_NAME IN ('LIG_ID_PACOTESUB', 'IX_CURSO_DISCIPLINA_PACOTESUB'));
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := (SELECT IF(COUNT(DISTINCT INDEX_NAME) = 2,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`curso_disciplina` DROP INDEX `LIG_ID_DISCIPLINA`', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'curso_disciplina' AND INDEX_NAME IN ('LIG_ID_DISCIPLINA', 'IX_CURSO_DISCIPLINA_DISCIPLINA'));
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

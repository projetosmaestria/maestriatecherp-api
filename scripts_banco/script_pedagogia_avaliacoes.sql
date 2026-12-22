-- ==============================================================================
-- Pedagogia > Turmas > Avaliações no SAX Web (21/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de: script_pedagogia_cursos.sql (ITEM_CODIGO com 4 caracteres; o ALTER é repetido aqui por segurança)
--
--   1. Permissões (principal)      grupo "Turmas" no módulo Pedagógico (com a 434 - Turmas, quando o catálogo não a
--                                  tem) e o item novo da faixa do SAX Web 1061 - Avaliações (01 Consultar, 02 Lançar
--                                  avaliação, 03 Alterar notas, 04 Excluir, 05 Relatórios). Também entra no
--                                  PERMISSOES.xml e no PEDAGOGICO-TREEVIEW.TRV do desktop.
--   2. avaliacoes (pedagógico)     coluna nova DATA_AVALIACAO (data da avaliação, que o desktop só guardava em cada
--                                  nota; aceita nulo: a avaliação gravada pelo desktop vale pela data das notas) e
--                                  índice único UNQ_AVALIACOES_TURMA_DISCIPLINA_TIPO (um tipo de avaliação por turma e
--                                  disciplina, regra que o desktop conferia só nas 100 avaliações carregadas na tela).
--                                  Antes, as avaliações repetidas viram uma só: fica a de menor código e as notas das
--                                  outras passam para ela quando o aluno ainda não tem nota nela (as demais saem).
--   3. avaliacoes_notas            índice único UNQ_AVALIACOES_NOTAS_CONTRATO (uma nota por contrato em cada avaliação;
--                                  antes, das notas repetidas fica a mais recente), índice IX_AVALIACOES_NOTAS_ALUNO e
--                                  aluno ou tipo de avaliação que não existe mais vira NULL (as colunas passam a aceitar
--                                  nulo; nada é excluído).
--
-- Revisão do banco: avaliacoes tem chaves estrangeiras para curso, turma, disciplina e tipo (cad_status) que bloqueiam
-- a exclusão; avaliacoes_notas sai em cascata com a avaliação e com o contrato. As tabelas antigas avaliacao e
-- avaliacao_rel não são usadas por nenhuma tela (o relatório que lia avaliacao_rel nunca foi preenchido) e ficam
-- como estão. engepad e demo sem nenhuma avaliação; nenhum status marcado como tipo de avaliação.
-- Impacto no SAX desktop: o desktop não lê nem grava a coluna nova; a avaliação repetida (mesmo tipo na mesma turma e
-- disciplina) passa a receber erro do banco ao gravar, como a tela já avisava.
-- Reexecutável (tudo conferido antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. Permissões
USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Grupo "Turmas" no módulo Pedagógico (a 434 ficava solta no primeiro nível da árvore)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, 'Turmas', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Turmas');

SET @grupo := (SELECT MIN(id) FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Turmas');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, '\t434 - Turmas', '434', 'funcao', 'GET', @grupo, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '434');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, '\t1061 - Avaliações', '1061', 'funcao', 'GET', @grupo, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1061');

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1061', 'Avaliações', 'Consultar', '01', '1061.01', NULL),
  (0, '1061', 'Avaliações', 'Lançar avaliação', '02', '1061.02', NULL),
  (0, '1061', 'Avaliações', 'Alterar notas', '03', '1061.03', NULL),
  (0, '1061', 'Avaliações', 'Excluir', '04', '1061.04', NULL),
  (0, '1061', 'Avaliações', 'Relatórios', '05', '1061.05', NULL);

-- 2. Avaliações
USE `${DB_PREFIX}_pedagogico`;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`avaliacoes` ADD COLUMN `DATA_AVALIACAO` date DEFAULT NULL COMMENT ''Data da avaliacao (SAX Web); nula: vale a data das notas'' AFTER `PESO`', 'SELECT 1')
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'avaliacoes' AND COLUMN_NAME = 'DATA_AVALIACAO');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Data das avaliações já gravadas: a da nota mais recente (ou a de cadastro, sem notas)
UPDATE `${DB_PREFIX}_pedagogico`.`avaliacoes` a
   SET a.DATA_AVALIACAO = COALESCE(
         (SELECT MAX(NULLIF(n.DATA_AVALIACAO, '0000-00-00')) FROM `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` n WHERE n.LIG_ID_AVALIACAO = a.ID_AVALIACAO),
         NULLIF(a.DATA_CADASTRO, '0000-00-00'))
 WHERE a.DATA_AVALIACAO IS NULL;

-- Avaliações repetidas: as notas passam para a que fica (a de menor código) quando o contrato ainda não tem nota nela
UPDATE `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` n
  JOIN `${DB_PREFIX}_pedagogico`.`avaliacoes` a ON a.ID_AVALIACAO = n.LIG_ID_AVALIACAO
  JOIN (SELECT LIG_ID_TURMA, LIG_ID_DISCIPLINA, LIG_ID_TIPOAVALIACAO, MIN(ID_AVALIACAO) fica
          FROM `${DB_PREFIX}_pedagogico`.`avaliacoes` GROUP BY LIG_ID_TURMA, LIG_ID_DISCIPLINA, LIG_ID_TIPOAVALIACAO HAVING COUNT(*) > 1) d
    ON d.LIG_ID_TURMA = a.LIG_ID_TURMA AND d.LIG_ID_DISCIPLINA = a.LIG_ID_DISCIPLINA AND d.LIG_ID_TIPOAVALIACAO = a.LIG_ID_TIPOAVALIACAO
  LEFT JOIN `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` j ON j.LIG_ID_AVALIACAO = d.fica AND j.LIG_ID_CONTRATO = n.LIG_ID_CONTRATO
   SET n.LIG_ID_AVALIACAO = d.fica
 WHERE a.ID_AVALIACAO <> d.fica AND j.ID IS NULL;

-- As que sobraram saem (as notas que ainda estão nelas saem junto, em cascata)
DELETE a FROM `${DB_PREFIX}_pedagogico`.`avaliacoes` a
  JOIN (SELECT LIG_ID_TURMA, LIG_ID_DISCIPLINA, LIG_ID_TIPOAVALIACAO, MIN(ID_AVALIACAO) fica
          FROM `${DB_PREFIX}_pedagogico`.`avaliacoes` GROUP BY LIG_ID_TURMA, LIG_ID_DISCIPLINA, LIG_ID_TIPOAVALIACAO HAVING COUNT(*) > 1) d
    ON d.LIG_ID_TURMA = a.LIG_ID_TURMA AND d.LIG_ID_DISCIPLINA = a.LIG_ID_DISCIPLINA AND d.LIG_ID_TIPOAVALIACAO = a.LIG_ID_TIPOAVALIACAO
 WHERE a.ID_AVALIACAO <> d.fica;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`avaliacoes` ADD UNIQUE KEY `UNQ_AVALIACOES_TURMA_DISCIPLINA_TIPO` (`LIG_ID_TURMA`, `LIG_ID_DISCIPLINA`, `LIG_ID_TIPOAVALIACAO`)', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'avaliacoes' AND INDEX_NAME = 'UNQ_AVALIACOES_TURMA_DISCIPLINA_TIPO');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. Notas: uma por contrato em cada avaliação (fica a mais recente)
DELETE n FROM `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` n
  JOIN (SELECT LIG_ID_AVALIACAO, LIG_ID_CONTRATO, MAX(ID) fica
          FROM `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` GROUP BY LIG_ID_AVALIACAO, LIG_ID_CONTRATO HAVING COUNT(*) > 1) d
    ON d.LIG_ID_AVALIACAO = n.LIG_ID_AVALIACAO AND d.LIG_ID_CONTRATO = n.LIG_ID_CONTRATO
 WHERE n.ID <> d.fica;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` ADD UNIQUE KEY `UNQ_AVALIACOES_NOTAS_CONTRATO` (`LIG_ID_AVALIACAO`, `LIG_ID_CONTRATO`)', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'avaliacoes_notas' AND INDEX_NAME = 'UNQ_AVALIACOES_NOTAS_CONTRATO');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` ADD KEY `IX_AVALIACOES_NOTAS_ALUNO` (`LIG_ID_ALUNO`)', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'avaliacoes_notas' AND INDEX_NAME = 'IX_AVALIACOES_NOTAS_ALUNO');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Órfãos: aluno ou tipo de avaliação que não existe mais vira NULL (as colunas passam a aceitar nulo)
ALTER TABLE `${DB_PREFIX}_pedagogico`.`avaliacoes_notas`
  MODIFY `LIG_ID_ALUNO` int(11) DEFAULT '0' COMMENT 'Codigo ID do aluno (cad_clie.CODIGO)',
  MODIFY `LIG_ID_TIPOAVALIACAO` int(10) DEFAULT '0' COMMENT 'Registro vem da tabela CAD_STATUS';

UPDATE `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` n
  LEFT JOIN `${DB_PREFIX}_publico`.`cad_clie` c ON c.CODIGO = n.LIG_ID_ALUNO
   SET n.LIG_ID_ALUNO = NULL
 WHERE n.LIG_ID_ALUNO IS NOT NULL AND c.CODIGO IS NULL;

UPDATE `${DB_PREFIX}_pedagogico`.`avaliacoes_notas` n
  LEFT JOIN `${DB_PREFIX}_publico`.`cad_status` s ON s.CODIGO = n.LIG_ID_TIPOAVALIACAO
   SET n.LIG_ID_TIPOAVALIACAO = NULL
 WHERE n.LIG_ID_TIPOAVALIACAO IS NOT NULL AND s.CODIGO IS NULL;

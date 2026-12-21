-- ==============================================================================
-- Pedagogia > Pautas de chamada no SAX Web (21/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de: script_pedagogia_cursos.sql (ITEM_CODIGO com 4 caracteres; o ALTER é repetido aqui por segurança)
--
--   1. Permissões (principal)      item novo da faixa do SAX Web no grupo "Pautas de chamada" do módulo Pedagógico
--                                  (antes da 180): 1059 - Pautas de chamada (01 Consultar, 02 Lançar chamada,
--                                  03 Relatórios, 04 Finalizar/estornar disciplina, 05 Justificar falta, 06 Agendar/
--                                  excluir reposição). Alterar, excluir e mudar a data da aula seguem as do desktop
--                                  (181.01, 180.01 e 183.01). Também entra no PERMISSOES.xml e no
--                                  PEDAGOGICO-TREEVIEW.TRV do desktop.
--   2. pauta_aula (pedagógico)     índice único UNQ_PAUTA_AULA_CONTRATO (um contrato por aula na chamada). Antes, as
--                                  linhas repetidas do mesmo contrato na mesma aula viram uma só: fica a de menor
--                                  código, as reposições das outras passam para ela e as outras saem.
--
-- Revisão do banco: pauta, pauta_aula, pauta_conteudo e pauta_aula_reposicao já têm as chaves estrangeiras (chamada,
-- conteúdos e reposições saem em cascata com a pauta; turma, disciplina, professor, contrato, aluno, sala e conteúdo
-- bloqueiam a exclusão) e os índices de vínculo; engepad sem nenhuma pauta e demo com 32 (fictícias), sem órfãos nem
-- repetidos. Gatilhos do desktop no banco da Pedagogia (não alterados): TRI_AULA_REPOSICAO_INSERT_02/DELETE_02 marcam
-- pauta_aula.REPOSICAO; TRI_PAUTA_DELETE_01/02 apagam todas as pautas da turma ao trocar curso/data de início ou
-- excluir horário (a API de Turmas bloqueia essas operações com aula lançada).
-- Impacto no SAX desktop: o lançamento do desktop que tentar gravar o mesmo contrato duas vezes na mesma aula passa a
-- receber erro do banco (antes duplicava a chamada); nenhum outro.
-- Reexecutável (tudo conferido antes).
-- ==============================================================================

SET NAMES utf8;

-- 1. Permissões
USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Grupo "Pautas de chamada" (o do item 180, criado pelo desktop); sem ele, um grupo novo no fim do módulo Pedagógico
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, 'Pautas de chamada', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '180')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Pautas de chamada');

SET @grupo := COALESCE(
  (SELECT MIN(ITEM_PAI_ID) FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE opcao = '180' AND ITEM_PAI_ID > 0),
  (SELECT MIN(id) FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Pautas de chamada'));

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, '\t1059 - Pautas de chamada', '1059', 'funcao', 'GET', @grupo, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1059');

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1059', 'Pautas de chamada', 'Consultar', '01', '1059.01', NULL),
  (0, '1059', 'Pautas de chamada', 'Lançar chamada', '02', '1059.02', NULL),
  (0, '1059', 'Pautas de chamada', 'Relatórios', '03', '1059.03', NULL),
  (0, '1059', 'Pautas de chamada', 'Finalizar/estornar disciplina', '04', '1059.04', NULL),
  (0, '1059', 'Pautas de chamada', 'Justificar falta', '05', '1059.05', NULL),
  (0, '1059', 'Pautas de chamada', 'Agendar/excluir reposição', '06', '1059.06', NULL);

-- 2. Um contrato por aula na chamada
USE `${DB_PREFIX}_pedagogico`;

-- Reposições das linhas repetidas passam para a linha que fica (a de menor código)
UPDATE `${DB_PREFIX}_pedagogico`.`pauta_aula_reposicao` r
  JOIN `${DB_PREFIX}_pedagogico`.`pauta_aula` pa ON pa.ID_CONTROLE = r.LIG_ID_PAUTA_AULA
  JOIN (SELECT LIG_ID_PAUTA, LIG_ID_CONTRATO, MIN(ID_CONTROLE) fica
          FROM `${DB_PREFIX}_pedagogico`.`pauta_aula` GROUP BY LIG_ID_PAUTA, LIG_ID_CONTRATO HAVING COUNT(*) > 1) d
    ON d.LIG_ID_PAUTA = pa.LIG_ID_PAUTA AND d.LIG_ID_CONTRATO = pa.LIG_ID_CONTRATO
   SET r.LIG_ID_PAUTA_AULA = d.fica
 WHERE pa.ID_CONTROLE <> d.fica;

DELETE pa FROM `${DB_PREFIX}_pedagogico`.`pauta_aula` pa
  JOIN (SELECT LIG_ID_PAUTA, LIG_ID_CONTRATO, MIN(ID_CONTROLE) fica
          FROM `${DB_PREFIX}_pedagogico`.`pauta_aula` GROUP BY LIG_ID_PAUTA, LIG_ID_CONTRATO HAVING COUNT(*) > 1) d
    ON d.LIG_ID_PAUTA = pa.LIG_ID_PAUTA AND d.LIG_ID_CONTRATO = pa.LIG_ID_CONTRATO
 WHERE pa.ID_CONTROLE <> d.fica;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`pauta_aula` ADD UNIQUE KEY `UNQ_PAUTA_AULA_CONTRATO` (`LIG_ID_PAUTA`, `LIG_ID_CONTRATO`)', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'pauta_aula' AND INDEX_NAME = 'UNQ_PAUTA_AULA_CONTRATO');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

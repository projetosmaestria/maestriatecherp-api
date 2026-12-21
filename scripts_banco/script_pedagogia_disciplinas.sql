-- ==============================================================================
-- Pedagogia > Disciplinas no SAX Web (20/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de: script_pedagogia_cursos.sql (ITEM_CODIGO com 4 caracteres; o ALTER é repetido aqui por segurança)
--
--   1. Permissões (principal)      grupo "Disciplinas" no módulo Pedagógico com o item novo da faixa do SAX Web:
--                                  1057 - Disciplinas (01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios).
--                                  Também entra no PERMISSOES.xml e no PEDAGOGICO-TREEVIEW.TRV do desktop.
--
-- Revisão do banco (disciplina, aula, curso_disciplina do banco da Pedagogia): chaves e regras ON DELETE já
-- adequadas (aula e aula_conteudo em cascata; cursos, contratos, pautas e avaliações bloqueiam a exclusão); sem
-- índice único novo (a sigla é conferida na API, sem diferenciar maiúsculas); sem órfãos nas bases locais.
-- Impacto no SAX desktop: nenhum na gravação.
-- Reexecutável (tudo conferido antes).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Grupo "Disciplinas" no fim do módulo Pedagógico (modulo_id 4), como os grupos do desktop (tipo menu, sem pai)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, 'Disciplinas', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Disciplinas');

SET @grupo := (SELECT MIN(id) FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Disciplinas');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, '\t1057 - Disciplinas', '1057', 'funcao', 'GET', @grupo, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1057');

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1057', 'Disciplinas', 'Consultar', '01', '1057.01', NULL),
  (0, '1057', 'Disciplinas', 'Novo', '02', '1057.02', NULL),
  (0, '1057', 'Disciplinas', 'Alterar', '03', '1057.03', NULL),
  (0, '1057', 'Disciplinas', 'Excluir', '04', '1057.04', NULL),
  (0, '1057', 'Disciplinas', 'Relatórios', '05', '1057.05', NULL);

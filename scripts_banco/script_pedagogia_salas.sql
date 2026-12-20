-- ==============================================================================
-- Pedagogia > Salas de Aula no SAX Web (20/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de: script_pedagogia_cursos.sql (ITEM_CODIGO com 4 caracteres; o ALTER é repetido aqui por segurança)
--
--   1. Permissões (principal)      grupo "Salas de Aula" no módulo Pedagógico com o item novo da faixa do SAX Web:
--                                  1058 - Salas de aula (01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios).
--                                  Também entra no PERMISSOES.xml e no PEDAGOGICO-TREEVIEW.TRV do desktop.
--
-- Revisão do banco (sala do banco da Pedagogia): chave estrangeira para a empresa e índice único empresa + nome já
-- existem (o nome é conferido antes na API, sem diferenciar maiúsculas); horários de turma, de extra classe e
-- reposições bloqueiam a exclusão (RESTRICT); tabela vazia nas bases locais, sem órfãos.
-- Impacto no SAX desktop: nenhum na gravação.
-- Reexecutável (tudo conferido antes).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Grupo "Salas de Aula" no fim do módulo Pedagógico (modulo_id 4), como os grupos do desktop (tipo menu, sem pai)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, 'Salas de Aula', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Salas de Aula');

SET @grupo := (SELECT MIN(id) FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Salas de Aula');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, '\t1058 - Salas de aula', '1058', 'funcao', 'GET', @grupo, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1058');

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1058', 'Salas de aula', 'Consultar', '01', '1058.01', NULL),
  (0, '1058', 'Salas de aula', 'Novo', '02', '1058.02', NULL),
  (0, '1058', 'Salas de aula', 'Alterar', '03', '1058.03', NULL),
  (0, '1058', 'Salas de aula', 'Excluir', '04', '1058.04', NULL),
  (0, '1058', 'Salas de aula', 'Relatórios', '05', '1058.05', NULL);

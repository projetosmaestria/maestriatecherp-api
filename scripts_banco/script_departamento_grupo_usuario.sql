-- ==============================================================================
-- Departamentos e Grupos de usuários: índices e vínculos órfãos
-- Tabelas: ${DB_PREFIX}_principal.departamento, ${DB_PREFIX}_principal.crm_lotes_tarefa,
--          ${DB_PREFIX}_principal.crm_tarefa e ${DB_PREFIX}_publico.cad_vend
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo (revisão do banco das telas Compras > Cadastros > Departamentos e Cadastros > Colaboradores >
-- Grupos de usuários, 19/11/2026):
--   1. departamento não tinha índice na DESCRICAO (busca e ordem da listagem e conferência de repetidos);
--   2. crm_lotes_tarefa.DEPARTAMENTO_ID_MODELO não tinha índice nem chave estrangeira (a exclusão do
--      departamento confere se ele está em lotes de tarefas);
--   3. vínculos que apontam para departamento ou grupo que não existe mais recebem NULL (órfãos não são
--      excluídos). cad_vend e crm_tarefa já têm chave estrangeira nas bases conferidas: ali o UPDATE só
--      age em bases antigas sem a chave.
-- Não muda: unicidade da descrição (o desktop não confere repetidos; a API recusa repetidos sem diferenciar
-- maiúsculas e minúsculas), metas_departamento (chave estrangeira RESTRICT, coluna NOT NULL) e
-- permissoes_log.GRUPO_USUARIO_ID (histórico do desktop: guarda o grupo mesmo depois de excluído).
-- Sem chave estrangeira nova: o desktop pode gravar 0 nesses campos.
-- Pode rodar mais de uma vez: cada índice só é criado se ainda não existir (e se a tabela existir).
--
-- Impacto no desktop: nenhum na lógica (só índices e vínculos que já não abriam nada).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Índice na descrição do departamento
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'departamento')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'departamento' AND INDEX_NAME = 'IDX_DEPARTAMENTO_DESCRICAO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`departamento` ADD INDEX `IDX_DEPARTAMENTO_DESCRICAO` (`DESCRICAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Índice no departamento modelo dos lotes de tarefas do CRM
SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lotes_tarefa' AND COLUMN_NAME = 'DEPARTAMENTO_ID_MODELO')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'crm_lotes_tarefa' AND INDEX_NAME = 'IDX_CRM_LOTES_TAREFA_DEPARTAMENTO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`crm_lotes_tarefa` ADD INDEX `IDX_CRM_LOTES_TAREFA_DEPARTAMENTO` (`DEPARTAMENTO_ID_MODELO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Órfãos viram NULL (colunas já aceitam nulo)
UPDATE `${DB_PREFIX}_principal`.`crm_lotes_tarefa` l
   SET l.`DEPARTAMENTO_ID_MODELO` = NULL
 WHERE l.`DEPARTAMENTO_ID_MODELO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`departamento` d WHERE d.`ID` = l.`DEPARTAMENTO_ID_MODELO`);

UPDATE `${DB_PREFIX}_principal`.`crm_tarefa` t
   SET t.`DEPARTAMENTO_ID` = NULL
 WHERE t.`DEPARTAMENTO_ID` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`departamento` d WHERE d.`ID` = t.`DEPARTAMENTO_ID`);

USE `${DB_PREFIX}_publico`;

UPDATE `${DB_PREFIX}_publico`.`cad_vend` v
   SET v.`DEPARTAMENTO_ID` = NULL
 WHERE v.`DEPARTAMENTO_ID` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`departamento` d WHERE d.`ID` = v.`DEPARTAMENTO_ID`);

UPDATE `${DB_PREFIX}_publico`.`cad_vend` v
   SET v.`GRUPO_USUARIO_ID` = NULL
 WHERE v.`GRUPO_USUARIO_ID` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`grupo_usuario` g WHERE g.`ID` = v.`GRUPO_USUARIO_ID`);

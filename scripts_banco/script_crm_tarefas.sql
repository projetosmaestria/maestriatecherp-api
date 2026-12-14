-- ==============================================================================
-- CRM e BI > Oportunidades (etapa 3 da migração do CRM): tarefas da oportunidade (e, na etapa 4, do lead) sobre a
-- mesma tarefa de projeto (publico.projeto_tarefa), sem tabela nova.
-- Decisões 8 a 14 de 12/12/2026: saxweb-ia/decisoes/vendas/crm_oportunidades_leads.md
-- (controllers/geral/projeto_tarefa.js e controllers/crm/oportunidade_tarefas.js).
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: cada coluna e índice só é criado se ainda não existir; MODIFY repetido não muda nada.
--
-- Mudanças em ${DB_PREFIX}_publico:
--   projeto_tarefa.PROJETO_ID    passa a aceitar NULL (tarefa do CRM não tem projeto)
--   projeto_tarefa.CRM_TIPO      char(1) NULL: O oportunidade (principal.crm_oportunidade), L lead
--   projeto_tarefa.CRM_ID        int NULL: código do registro do CRM; índice IDX_PROJETO_TAREFA_CRM (CRM_TIPO, CRM_ID)
--   projeto_registro.PROJETO_ID  passa a aceitar NULL (linha do tempo das tarefas do CRM)
--   projeto_anexo.PROJETO_ID     passa a aceitar NULL (arquivos dos comentários das tarefas do CRM)
-- A tarefa tem exatamente um dono, o projeto ou o registro do CRM: quem confere é a API (422). Sem chave estrangeira
-- para crm_oportunidade (outro banco; a exclusão da oportunidade leva as tarefas junto pela API).
-- Nenhum registro é apagado nem alterado: as tarefas que já existem continuam com o projeto.
--
-- Impacto no desktop: nenhum (tabelas só do SAX Web; o desktop não lê projeto_tarefa).
-- ==============================================================================

SET NAMES utf8mb4;

USE `${DB_PREFIX}_publico`;

-- projeto_tarefa.PROJETO_ID aceita nulo
ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa`
  MODIFY COLUMN `PROJETO_ID` int(10) NULL COMMENT 'publico.projeto.ID_PROJETO; vazio = tarefa do CRM (CRM_TIPO/CRM_ID)';

-- projeto_tarefa.CRM_TIPO
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME = 'CRM_TIPO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa` ADD COLUMN `CRM_TIPO` CHAR(1) NULL COMMENT ''Dono no CRM: O oportunidade, L lead; vazio = tarefa de projeto'' AFTER `PROJETO_ID`',
  'SELECT ''projeto_tarefa.CRM_TIPO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- projeto_tarefa.CRM_ID
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME = 'CRM_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa` ADD COLUMN `CRM_ID` INT(10) NULL COMMENT ''principal.crm_oportunidade.ID_OPORTUNIDADE (O) ou o lead (L)'' AFTER `CRM_TIPO`',
  'SELECT ''projeto_tarefa.CRM_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Índice das tarefas de um registro do CRM
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_tarefa' AND INDEX_NAME = 'IDX_PROJETO_TAREFA_CRM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_tarefa` ADD INDEX `IDX_PROJETO_TAREFA_CRM` (`CRM_TIPO`, `CRM_ID`)',
  'SELECT ''IDX_PROJETO_TAREFA_CRM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Linha do tempo e arquivos das tarefas do CRM (sem projeto)
ALTER TABLE `${DB_PREFIX}_publico`.`projeto_registro`
  MODIFY COLUMN `PROJETO_ID` int(10) NULL COMMENT 'publico.projeto.ID_PROJETO; vazio = tarefa do CRM';

ALTER TABLE `${DB_PREFIX}_publico`.`projeto_anexo`
  MODIFY COLUMN `PROJETO_ID` int(10) NULL COMMENT 'publico.projeto.ID_PROJETO; vazio = tarefa do CRM';

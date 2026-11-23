-- ==============================================================================
-- Painel do projeto (Projetos > Consultas), etapa 1 da API
-- Decisões em ../docs/projetos/painel_projeto_proposta.md (decisão 18 e "Decisões aprovadas e etapa 1").
-- Tabela: cad_orca (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- SÓ ÍNDICE (não único): nenhum registro é alterado ou apagado.
-- Motivo (EXPLAIN na engepad local, 22/11/2026): o orçamento/pedido é do projeto por ID_PROJETO ou por
-- PROJETO_SERVICO_ID; a segunda coluna não tem índice e as consultas da prévia, da carteira, do Resumo dos projetos
-- e do Painel do projeto leem a cad_orca inteira (2.712 linhas na engepad; em bases grandes, centenas de milhares).
-- Com o índice, "PROJETO_SERVICO_ID = n" e o UNION pedido → projeto passam a ler só as linhas do projeto.
-- Reexecutável: o índice é conferido em information_schema antes do ALTER.
-- Impacto no desktop: nenhum (só deixa as consultas de projeto mais rápidas). O ALTER copia a tabela no MySQL 5.6:
-- aplicar fora do horário de uso em bases grandes.
-- ==============================================================================

SET NAMES utf8;

-- 1. cad_orca: IDX_CADORCA_PROJETO_SERVICO (orçamentos/OS pelo projeto de serviço) ----------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'PROJETO_SERVICO_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CADORCA_PROJETO_SERVICO` (`PROJETO_SERVICO_ID`)',
  'SELECT ''cad_orca já tem índice em PROJETO_SERVICO_ID'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

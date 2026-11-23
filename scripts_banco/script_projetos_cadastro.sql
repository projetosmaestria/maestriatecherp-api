-- ==============================================================================
-- Cadastro de projetos completo (Financeiro > Cadastros > Projetos), etapa 1
-- Decisões em ../docs/projetos/decisoes.md; levantamento em ../docs/projetos/levantamento.md (seção 3).
-- Tabelas: projeto, projeto_interessado, projeto_cliente, projeto_cidades (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- SÓ ÍNDICES (não únicos): nenhum registro é alterado ou apagado. Os interessados repetidos e os órfãos
-- (projeto excluído pelo desktop) ficam como estão: a API ignora os órfãos e não repete na leitura/gravação.
-- Sem chave única: em bases com repetidos ela só poderia ser criada apagando registros.
-- Reexecutável: cada índice é conferido em information_schema antes do ALTER.
-- Impacto no desktop: nenhum (só deixa as consultas de projeto e das listas do projeto mais rápidas).
-- ==============================================================================

SET NAMES utf8;

-- 1. projeto: IDX_PROJETO_DESCRICAO (busca e conferencia de descricao repetida) ----------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND INDEX_NAME = 'IDX_PROJETO_DESCRICAO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD INDEX `IDX_PROJETO_DESCRICAO` (`DESCRICAO`(50))',
  'SELECT ''IDX_PROJETO_DESCRICAO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. projeto: IDX_PROJETO_CLIENTE (filtro por cliente) ----------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND INDEX_NAME = 'IDX_PROJETO_CLIENTE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD INDEX `IDX_PROJETO_CLIENTE` (`LIG_ID_CLIENTE`)',
  'SELECT ''IDX_PROJETO_CLIENTE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. projeto: IDX_PROJETO_RESPONSAVEL (responsavel) ----------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND INDEX_NAME = 'IDX_PROJETO_RESPONSAVEL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD INDEX `IDX_PROJETO_RESPONSAVEL` (`LIG_ID_RESPONSAVEL`)',
  'SELECT ''IDX_PROJETO_RESPONSAVEL já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. projeto: IDX_PROJETO_STATUS (status) ----------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto' AND INDEX_NAME = 'IDX_PROJETO_STATUS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto` ADD INDEX `IDX_PROJETO_STATUS` (`LIG_ID_STATUS`)',
  'SELECT ''IDX_PROJETO_STATUS já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. projeto_interessado: IDX_PROJETO_INTERESSADO_PROJETO (interessados do projeto) ----------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_interessado' AND INDEX_NAME = 'IDX_PROJETO_INTERESSADO_PROJETO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_interessado` ADD INDEX `IDX_PROJETO_INTERESSADO_PROJETO` (`LIG_ID_PROJETO`, `LIG_ID_COLABORADOR`)',
  'SELECT ''IDX_PROJETO_INTERESSADO_PROJETO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 6. projeto_cliente: IDX_PROJETO_CLIENTE_PROJETO (clientes vinculados do projeto) ----------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_cliente' AND INDEX_NAME = 'IDX_PROJETO_CLIENTE_PROJETO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_cliente` ADD INDEX `IDX_PROJETO_CLIENTE_PROJETO` (`LIG_ID_PROJETO`, `LIG_ID_CLIENTE`)',
  'SELECT ''IDX_PROJETO_CLIENTE_PROJETO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 7. projeto_cidades: IDX_PROJETO_CIDADES_PROJETO (cidades do projeto) ----------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_cidades' AND INDEX_NAME = 'IDX_PROJETO_CIDADES_PROJETO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_cidades` ADD INDEX `IDX_PROJETO_CIDADES_PROJETO` (`ID_PROJETO`, `CODIGO_IBGE`)',
  'SELECT ''IDX_PROJETO_CIDADES_PROJETO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 8. projeto_cidades: IDX_PROJETO_CIDADES_IBGE (cidade em outro projeto (PROJETO_CIDADES_IGUAIS)) ----------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'projeto_cidades' AND INDEX_NAME = 'IDX_PROJETO_CIDADES_IBGE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`projeto_cidades` ADD INDEX `IDX_PROJETO_CIDADES_IBGE` (`CODIGO_IBGE`)',
  'SELECT ''IDX_PROJETO_CIDADES_IBGE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

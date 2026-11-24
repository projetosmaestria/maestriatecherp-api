-- ==============================================================================
-- CRM e BI > Reativação de clientes e filtros de compra de clientes (SAX Web, 23/11/2026)
-- Decisões em ../docs/clientes/reativacao.md (decisões 14 e 17).
-- Tabelas: cad_nf e empresa_parametros (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   1. Índice não único IDX_CADNF_CLIFOR_DATA em cad_nf (CLI_FOR, CODIGO_CLI_FOR, DATA_EMISSAO): a regra única de
--      compra do cliente (utils/compras_cliente.js) lê a última compra, a quantidade e o valor das notas de cada
--      cliente; sem o índice o MySQL usa CLI_FOR(CLI_FOR, CODIGO_CLI_FOR) e lê todas as notas do cliente para achar a
--      última data. Não cria se já houver índice começando por (CLI_FOR, CODIGO_CLI_FOR, DATA_EMISSAO).
--   2. Parâmetros da empresa (Empresas > Parâmetros da empresa > Regras das telas > CRM e BI), só do SAX Web:
--      empresa_parametros.reativacao_dias_risco (padrão 90) e reativacao_dias_inativo (padrão 180). Sem a linha da
--      empresa na tabela, valem os padrões.
--
-- NÃO altera nem apaga registros. Reexecutável (confere information_schema antes de cada ALTER).
-- Impacto no desktop: nenhum (índice só de desempenho; colunas novas que o desktop não lê). O ALTER da cad_nf copia
-- a tabela no MySQL 5.6: aplicar fora do horário de uso em bases grandes.
-- ==============================================================================

SET NAMES utf8;

-- 1. cad_nf: IDX_CADNF_CLIFOR_DATA ----------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS s1
                  JOIN information_schema.STATISTICS s2 ON s2.TABLE_SCHEMA = s1.TABLE_SCHEMA AND s2.TABLE_NAME = s1.TABLE_NAME AND s2.INDEX_NAME = s1.INDEX_NAME AND s2.SEQ_IN_INDEX = 2 AND s2.COLUMN_NAME = 'CODIGO_CLI_FOR'
                  JOIN information_schema.STATISTICS s3 ON s3.TABLE_SCHEMA = s1.TABLE_SCHEMA AND s3.TABLE_NAME = s1.TABLE_NAME AND s3.INDEX_NAME = s1.INDEX_NAME AND s3.SEQ_IN_INDEX = 3 AND s3.COLUMN_NAME = 'DATA_EMISSAO'
                 WHERE s1.TABLE_SCHEMA = '${DB_PREFIX}_principal' AND s1.TABLE_NAME = 'cad_nf' AND s1.SEQ_IN_INDEX = 1 AND s1.COLUMN_NAME = 'CLI_FOR');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_nf` ADD INDEX `IDX_CADNF_CLIFOR_DATA` (`CLI_FOR`, `CODIGO_CLI_FOR`, `DATA_EMISSAO`)',
  'SELECT ''cad_nf já tem índice (CLI_FOR, CODIGO_CLI_FOR, DATA_EMISSAO)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. empresa_parametros: dias para cliente em risco e inativo -------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'reativacao_dias_risco');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `reativacao_dias_risco` INT(11) NOT NULL DEFAULT ''90'' COMMENT ''Reativação de clientes: dias sem comprar a partir dos quais o cliente fica em risco''',
  'SELECT ''empresa_parametros.reativacao_dias_risco já existe (ou a tabela não existe: rode antes o script_separacao_caixa_parametros.sql)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'reativacao_dias_inativo');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `reativacao_dias_inativo` INT(11) NOT NULL DEFAULT ''180'' COMMENT ''Reativação de clientes: dias sem comprar a partir dos quais o cliente fica inativo''',
  'SELECT ''empresa_parametros.reativacao_dias_inativo já existe (ou a tabela não existe)'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

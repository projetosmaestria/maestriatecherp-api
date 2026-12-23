-- ==============================================================================
-- Compras > Solicitações de compra: data esperada automática e urgência (decisões de 22/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   publico.cad_prod.TEMPO_COMPRA_DIAS      dias necessários para comprar o produto (NULL = usa o do grupo)
--   publico.cad_pgru.TEMPO_COMPRA_DIAS      dias do grupo de produtos (NULL = usa o parâmetro da empresa)
--   principal.empresa_parametros.solicitacao_tempo_compra_dias   dias padrão da empresa (NULL = sem data automática)
--   principal.solic_compra e principal.solic_compra_sem_cadastro (esta, só do SAX Web, é pulada se não existir):
--     DATA_PREVISTA            data prevista na inclusão (hoje + os dias); NULL = sem previsão
--     JUSTIFICATIVA_URGENCIA   por que a data esperada é anterior à prevista (compra urgente)
-- 0 dias é "no mesmo dia" e é diferente de NULL. A urgência não tem coluna: é DATA_EXPEC_RECEB < DATA_PREVISTA.
--
-- Nenhum dado é alterado: as solicitações que já existem ficam sem previsão e não aparecem como urgentes.
-- Impacto no SAX desktop: nenhum na tela (colunas novas que aceitam nulo; o desktop não as lê nem grava).
-- Reexecutável. Rodar depois do script_item_sem_cadastro.sql e ANTES de subir a API: sem as colunas, Grupos de produtos,
-- o cadastro de Produtos e as Solicitações de compra respondem erro.
-- ==============================================================================

SET NAMES utf8mb4;

-- Produto (publico.cad_prod) ---------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'TEMPO_COMPRA_DIAS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` ADD COLUMN `TEMPO_COMPRA_DIAS` INT(10) NULL DEFAULT NULL COMMENT ''SAX Web: dias necessários para a compra; NULL = usa o do grupo''',
  'SELECT ''cad_prod.TEMPO_COMPRA_DIAS já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Grupo de produtos (publico.cad_pgru) ---------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_pgru' AND COLUMN_NAME = 'TEMPO_COMPRA_DIAS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_pgru` ADD COLUMN `TEMPO_COMPRA_DIAS` INT(10) NULL DEFAULT NULL COMMENT ''SAX Web: dias necessários para a compra; NULL = usa o parâmetro da empresa''',
  'SELECT ''cad_pgru.TEMPO_COMPRA_DIAS já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Parâmetro da empresa (principal.empresa_parametros) ---------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'solicitacao_tempo_compra_dias');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `solicitacao_tempo_compra_dias` INT(10) NULL DEFAULT NULL COMMENT ''Solicitações de compra: dias padrão para a compra; NULL = sem data automática''',
  'SELECT ''empresa_parametros.solicitacao_tempo_compra_dias já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Solicitação de compra (principal.solic_compra) ---------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra' AND COLUMN_NAME = 'DATA_PREVISTA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`solic_compra` ADD COLUMN `DATA_PREVISTA` DATE NULL DEFAULT NULL COMMENT ''SAX Web: data prevista na inclusão (dias para compra); NULL = sem previsão''',
  'SELECT ''solic_compra.DATA_PREVISTA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra' AND COLUMN_NAME = 'JUSTIFICATIVA_URGENCIA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`solic_compra` ADD COLUMN `JUSTIFICATIVA_URGENCIA` VARCHAR(500) CHARACTER SET utf8mb4 NULL DEFAULT NULL COMMENT ''SAX Web: motivo da data esperada anterior à prevista''',
  'SELECT ''solic_compra.JUSTIFICATIVA_URGENCIA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Solicitação de produto sem cadastro (principal.solic_compra_sem_cadastro) ---------------------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra_sem_cadastro');
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra_sem_cadastro' AND COLUMN_NAME = 'DATA_PREVISTA');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`solic_compra_sem_cadastro` ADD COLUMN `DATA_PREVISTA` DATE NULL DEFAULT NULL COMMENT ''Data prevista na inclusão (dias para compra); NULL = sem previsão''',
  'SELECT ''solic_compra_sem_cadastro: DATA_PREVISTA já existe ou a tabela não existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'solic_compra_sem_cadastro' AND COLUMN_NAME = 'JUSTIFICATIVA_URGENCIA');
SET @sql := IF(@tabela = 1 AND @existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`solic_compra_sem_cadastro` ADD COLUMN `JUSTIFICATIVA_URGENCIA` VARCHAR(500) CHARACTER SET utf8mb4 NULL DEFAULT NULL COMMENT ''Motivo da data esperada anterior à prevista''',
  'SELECT ''solic_compra_sem_cadastro: JUSTIFICATIVA_URGENCIA já existe ou a tabela não existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

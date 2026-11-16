-- ==============================================================================
-- Compras > Pedidos: conferência do recebimento (separação do pedido de compra) no aplicativo e no SAX Web (13/11/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Decisões aprovadas em 13/11/2026 (saxweb-ia/decisoes/compras/conferencia_recebimento.md)
--
-- A conferência grava nos mesmos campos da separação de compra do desktop (pro_comp.QTDE_SEPARADA, lotes_series_comp,
-- cad_comp.SIT_SEPAR/SETOR), que a nota de entrada do desktop já usa. Este script só acrescenta o que a web precisa:
--
--   1. TIPO_PEDIDO em xlog.separacao_sessao      V = pedido de venda (padrão: todos os registros de hoje), C = pedido
--   2. TIPO_PEDIDO em xlog.separacao_ocorrencia    de compra. O número do pedido (ORCAMENTO / ORCAMENTO_ID) sozinho
--   3. TIPO_PEDIDO em principal.fotos_separacao    não diz se é venda ou compra (as numerações se repetem)
--   4. conferencia_cega_compra em principal.empresa_parametros (S/N, padrão N): esconde a quantidade pedida na
--      conferência do recebimento (parâmetro próprio, separado do separacao_cegas da venda)
--
-- Impacto no SAX desktop: nenhum. As colunas novas têm padrão (V e N) e o desktop não as lê; o SAX Separação grava as
-- sessões e ocorrências sem a coluna e elas continuam como venda. Sem chave estrangeira. Não corrige dados antigos
-- (decisão de 13/11/2026). Reexecutável: cada coluna e índice só é criado se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_xlog`;

-- 1. separacao_sessao.TIPO_PEDIDO -------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'separacao_sessao' AND COLUMN_NAME = 'TIPO_PEDIDO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`separacao_sessao` ADD COLUMN `TIPO_PEDIDO` CHAR(1) NOT NULL DEFAULT ''V'' COMMENT ''V = pedido de venda (cad_orca), C = pedido de compra (cad_comp)'' AFTER `ORCAMENTO`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'separacao_sessao' AND INDEX_NAME = 'IDX_SEPARACAO_SESSAO_TIPO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`separacao_sessao` ADD INDEX `IDX_SEPARACAO_SESSAO_TIPO` (`TIPO_PEDIDO`, `ORCAMENTO`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. separacao_ocorrencia.TIPO_PEDIDO ---------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'separacao_ocorrencia' AND COLUMN_NAME = 'TIPO_PEDIDO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`separacao_ocorrencia` ADD COLUMN `TIPO_PEDIDO` CHAR(1) NOT NULL DEFAULT ''V'' COMMENT ''V = pedido de venda (cad_orca), C = pedido de compra (cad_comp)'' AFTER `ORCAMENTO`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'separacao_ocorrencia' AND INDEX_NAME = 'IDX_SEPARACAO_OCORRENCIA_TIPO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_xlog`.`separacao_ocorrencia` ADD INDEX `IDX_SEPARACAO_OCORRENCIA_TIPO` (`TIPO_PEDIDO`, `DATA_HORA`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Tipos novos (AVARIA, FALTA) não precisam de mudança: TIPO é varchar(30); só o comentário passa a citá-los
ALTER TABLE `${DB_PREFIX}_xlog`.`separacao_ocorrencia`
  MODIFY COLUMN `TIPO` VARCHAR(30) NOT NULL COMMENT 'NAO_ENCONTRADO, FORA_DO_PEDIDO, ACIMA_DO_VENDIDO, LOTE_SERIE, PRODUTO_INATIVO, AVARIA, FALTA, OUTRO';

USE `${DB_PREFIX}_principal`;

-- 3. fotos_separacao.TIPO_PEDIDO ---------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'fotos_separacao' AND COLUMN_NAME = 'TIPO_PEDIDO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`fotos_separacao` ADD COLUMN `TIPO_PEDIDO` CHAR(1) NOT NULL DEFAULT ''V'' COMMENT ''V = pedido de venda (cad_orca), C = pedido de compra (cad_comp)'' AFTER `ORCAMENTO_ID`',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'fotos_separacao' AND INDEX_NAME = 'idx_fotos_separacao_tipo');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`fotos_separacao` ADD INDEX `idx_fotos_separacao_tipo` (`TIPO_PEDIDO`, `ORCAMENTO_ID`, `SEQUENCIA`)',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 4. empresa_parametros.conferencia_cega_compra -----------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'conferencia_cega_compra');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `conferencia_cega_compra` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = conferência do recebimento (pedido de compra) sem mostrar a quantidade pedida''',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

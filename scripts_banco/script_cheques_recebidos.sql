-- ==============================================================================
-- Cheques recebidos, depósitos e descontos de cheques no SAX Web
-- (desktop FINANCEIRO/CHEQUES.pas, DepositoCheques.pas, DescCheques.pas; API services/financeiro/cheque_recebido)
-- Tabelas: cheques, sai_desc, ent_desc, depositos, desc_cheques (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1. Índices (só acrescenta):
--    - cheques (AGENCIA, NUM_CHEQUE): conferência de cheque repetido no cadastro (a API recusa o
--      repetido; sem chave única, porque o desktop grava sem conferir e há bases com pares repetidos antigos);
--    - cheques (FILIAL_DEPOSITO), (RECEB_SUBST), (PGTO_SUBST): filtro por empresa e exclusão dos títulos substitutos
--      (o desktop procura o cheque pelo título ao excluir um recebimento/pagamento);
--    - sai_desc (COD_CHEQUE), ent_desc (COD_CHEQUE): desconto em que o cheque está (tela do cheque e do desconto);
--    - depositos (LIG_ID_CENTROCUSTO), desc_cheques (LIG_ID_CENTROCUSTO): vínculo com o centro de custo.
-- 2. Plano financeiro do depósito que não existe mais em principal.plano_financeiro: PLANO_CONTA passa a aceitar
--    nulo e o código órfão vira NULL (nada é excluído). Plano 0 ("sem plano", gravado pelo desktop) fica como está.
-- Sem chave estrangeira nova: o desktop grava 0 para "sem vínculo"; a API valida os códigos ao gravar.
-- Reexecutável: cada índice só é criado se ainda não existir.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

-- 1.1. cheques (AGENCIA, NUM_CHEQUE) --------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cheques' AND INDEX_NAME = 'IDX_CHEQUES_AGENCIA_NUMERO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cheques` ADD INDEX `IDX_CHEQUES_AGENCIA_NUMERO` (`AGENCIA`, `NUM_CHEQUE`)',
  'SELECT ''IDX_CHEQUES_AGENCIA_NUMERO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.2. cheques (FILIAL_DEPOSITO) --------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cheques' AND INDEX_NAME = 'IDX_CHEQUES_FILIAL_DEPOSITO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cheques` ADD INDEX `IDX_CHEQUES_FILIAL_DEPOSITO` (`FILIAL_DEPOSITO`)',
  'SELECT ''IDX_CHEQUES_FILIAL_DEPOSITO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.3. cheques (RECEB_SUBST) ------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cheques' AND INDEX_NAME = 'IDX_CHEQUES_RECEB_SUBST');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cheques` ADD INDEX `IDX_CHEQUES_RECEB_SUBST` (`RECEB_SUBST`)',
  'SELECT ''IDX_CHEQUES_RECEB_SUBST já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.4. cheques (PGTO_SUBST) -------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cheques' AND INDEX_NAME = 'IDX_CHEQUES_PGTO_SUBST');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cheques` ADD INDEX `IDX_CHEQUES_PGTO_SUBST` (`PGTO_SUBST`)',
  'SELECT ''IDX_CHEQUES_PGTO_SUBST já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.5. sai_desc (COD_CHEQUE) ------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'sai_desc' AND INDEX_NAME = 'IDX_SAI_DESC_CHEQUE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`sai_desc` ADD INDEX `IDX_SAI_DESC_CHEQUE` (`COD_CHEQUE`)',
  'SELECT ''IDX_SAI_DESC_CHEQUE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.6. ent_desc (COD_CHEQUE) ------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ent_desc' AND INDEX_NAME = 'IDX_ENT_DESC_CHEQUE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ent_desc` ADD INDEX `IDX_ENT_DESC_CHEQUE` (`COD_CHEQUE`)',
  'SELECT ''IDX_ENT_DESC_CHEQUE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.7. depositos (LIG_ID_CENTROCUSTO) ---------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'depositos' AND INDEX_NAME = 'IDX_DEPOSITOS_CENTRO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`depositos` ADD INDEX `IDX_DEPOSITOS_CENTRO` (`LIG_ID_CENTROCUSTO`)',
  'SELECT ''IDX_DEPOSITOS_CENTRO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.8. desc_cheques (LIG_ID_CENTROCUSTO) ------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'desc_cheques' AND INDEX_NAME = 'IDX_DESC_CHEQUES_CENTRO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`desc_cheques` ADD INDEX `IDX_DESC_CHEQUES_CENTRO` (`LIG_ID_CENTROCUSTO`)',
  'SELECT ''IDX_DESC_CHEQUES_CENTRO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Plano financeiro órfão do depósito --------------------------------------------------------------------------
ALTER TABLE `${DB_PREFIX}_financeiro`.`depositos` MODIFY `PLANO_CONTA` INT(10) NULL DEFAULT 0;

UPDATE `${DB_PREFIX}_financeiro`.`depositos`
   SET `PLANO_CONTA` = NULL
 WHERE `PLANO_CONTA` > 0
   AND `PLANO_CONTA` NOT IN (SELECT `CODIGO` FROM `${DB_PREFIX}_principal`.`plano_financeiro`);

-- Conferência (só leitura) -----------------------------------------------------------------------------------------
SELECT 'cheques' AS tabela, COUNT(*) AS registros FROM `${DB_PREFIX}_financeiro`.`cheques`
UNION ALL SELECT 'depositos com plano NULL', COUNT(*) FROM `${DB_PREFIX}_financeiro`.`depositos` WHERE `PLANO_CONTA` IS NULL
UNION ALL SELECT 'indices criados', COUNT(*) FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND INDEX_NAME IN ('IDX_CHEQUES_AGENCIA_NUMERO', 'IDX_CHEQUES_FILIAL_DEPOSITO', 'IDX_CHEQUES_RECEB_SUBST', 'IDX_CHEQUES_PGTO_SUBST', 'IDX_SAI_DESC_CHEQUE', 'IDX_ENT_DESC_CHEQUE', 'IDX_DEPOSITOS_CENTRO', 'IDX_DESC_CHEQUES_CENTRO') AND SEQ_IN_INDEX = 1;

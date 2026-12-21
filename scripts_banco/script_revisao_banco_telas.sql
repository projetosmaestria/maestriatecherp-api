-- ==============================================================================
-- Revisão do banco das telas refeitas (18/12/2026): índices, repetidos e órfãos
-- Telas: Tipos de pagamento/recebimento, Horário de trabalho (PPCP), Log de usuário,
--        Saídas (faturamento), Lançamentos de contas a pagar e Orçamentos/Pedidos/OS
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Reexecutável: índice conferido em information_schema antes do ALTER; a coluna só passa a
-- aceitar nulo quando há órfão nela. Regras do projeto:
--   - órfão não é excluído: o campo de vínculo recebe NULL;
--   - repetidos idênticos são removidos (fica o de menor código);
--   - nenhuma chave estrangeira nova (o desktop grava 0 para "sem vínculo");
--   - nenhuma chave única nova onde o desktop apaga e regrava a lista (tiporec_fpgto,
--     fatur_refer): um repetido vindo da tela do desktop faria a gravação dele falhar no meio.
-- Ficam só registrados (validados pela API ao gravar), por serem colunas centrais do desktop:
-- órfãos de cad_orca (CLIENTE, FILIAL, TRANSPORTADORA, MIDIA), das filhas do orçamento, de
-- cad_nf/mvto_produtos/mvto_tributos/vend_nf, de ct_pagar.CENTRO_CUSTO e ct_pagar.FORNECEDOR.
-- ==============================================================================

SET NAMES utf8;

-- 1. Tipos de pagamento/recebimento -----------------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;

-- 1.1 Os índices BBPAY_CONTA_* foram criados sobre as colunas INCREAZY_CONTA_* (repetiam os índices delas)
SET @errado := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'tip_rece' AND INDEX_NAME = 'BBPAY_CONTA_CREDDEB' AND COLUMN_NAME <> 'BBPAY_CONTA_CREDDEB');
SET @sql := IF(@errado > 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`tip_rece` DROP INDEX `BBPAY_CONTA_CREDDEB`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'tip_rece' AND INDEX_NAME = 'BBPAY_CONTA_CREDDEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`tip_rece` ADD INDEX `BBPAY_CONTA_CREDDEB` (`BBPAY_CONTA_CREDDEB`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @errado := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'tip_rece' AND INDEX_NAME = 'BBPAY_CONTA_PIXBOLETO' AND COLUMN_NAME <> 'BBPAY_CONTA_PIXBOLETO');
SET @sql := IF(@errado > 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`tip_rece` DROP INDEX `BBPAY_CONTA_PIXBOLETO`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'tip_rece' AND INDEX_NAME = 'BBPAY_CONTA_PIXBOLETO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`tip_rece` ADD INDEX `BBPAY_CONTA_PIXBOLETO` (`BBPAY_CONTA_PIXBOLETO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 1.2 Empresa (FILIAL) que não existe -> NULL
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`FILIAL` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.`FILIAL` = t.`FILIAL`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'tip_rece' AND COLUMN_NAME = 'FILIAL') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`tip_rece` MODIFY `FILIAL` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_financeiro`.`tip_rece` t SET t.`FILIAL` = NULL
 WHERE t.`FILIAL` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` e WHERE e.`FILIAL` = t.`FILIAL`);

-- 1.3 Taxas por forma de pagamento (tiporec_fpgto): repetidos idênticos saem; tipo ou forma que não existe -> NULL
USE `${DB_PREFIX}_publico`;

DELETE r1 FROM `${DB_PREFIX}_publico`.`tiporec_fpgto` r1
  JOIN `${DB_PREFIX}_publico`.`tiporec_fpgto` r2
    ON r2.`FORMA_PGTO` = r1.`FORMA_PGTO` AND r2.`TIPO_REC` = r1.`TIPO_REC` AND r2.`TAXA` = r1.`TAXA`
   AND r2.`CODIGO` < r1.`CODIGO`;

SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`tiporec_fpgto` x WHERE x.`TIPO_REC` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = x.`TIPO_REC`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico'
                 AND TABLE_NAME = 'tiporec_fpgto' AND COLUMN_NAME = 'TIPO_REC') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_publico`.`tiporec_fpgto` MODIFY `TIPO_REC` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`tiporec_fpgto` x SET x.`TIPO_REC` = NULL
 WHERE x.`TIPO_REC` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = x.`TIPO_REC`);

SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`tiporec_fpgto` x WHERE x.`FORMA_PGTO` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_fpgt` f WHERE f.`CODIGO` = x.`FORMA_PGTO`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico'
                 AND TABLE_NAME = 'tiporec_fpgto' AND COLUMN_NAME = 'FORMA_PGTO') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_publico`.`tiporec_fpgto` MODIFY `FORMA_PGTO` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_publico`.`tiporec_fpgto` x SET x.`FORMA_PGTO` = NULL
 WHERE x.`FORMA_PGTO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_fpgt` f WHERE f.`CODIGO` = x.`FORMA_PGTO`);

-- 2. Horário de trabalho (PPCP): cada dia tinha um índice comum repetindo o índice único da mesma coluna ------------
USE `${DB_PREFIX}_producao`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horariodomingo' AND INDEX_NAME = 'CODIGODOM') > 0
           AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horariodomingo' AND INDEX_NAME = 'UNQ_HORARIODOMINGO') > 0,
  'ALTER TABLE `${DB_PREFIX}_producao`.`horariodomingo` DROP INDEX `CODIGODOM`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horariosegunda' AND INDEX_NAME = 'CODIGOSEG') > 0
           AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horariosegunda' AND INDEX_NAME = 'UNQ_HORARIOSEGUNDA') > 0,
  'ALTER TABLE `${DB_PREFIX}_producao`.`horariosegunda` DROP INDEX `CODIGOSEG`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horarioterca' AND INDEX_NAME = 'CODIGOTER') > 0
           AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horarioterca' AND INDEX_NAME = 'UNQ_HORARIOTERCA') > 0,
  'ALTER TABLE `${DB_PREFIX}_producao`.`horarioterca` DROP INDEX `CODIGOTER`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horarioquarta' AND INDEX_NAME = 'CODIGOQUAR') > 0
           AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horarioquarta' AND INDEX_NAME = 'UNQ_HORARIOQUARTA') > 0,
  'ALTER TABLE `${DB_PREFIX}_producao`.`horarioquarta` DROP INDEX `CODIGOQUAR`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horarioquinta' AND INDEX_NAME = 'CODIGOQUIN') > 0
           AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horarioquinta' AND INDEX_NAME = 'UNQ_HORARIOQUINTA') > 0,
  'ALTER TABLE `${DB_PREFIX}_producao`.`horarioquinta` DROP INDEX `CODIGOQUIN`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horariosexta' AND INDEX_NAME = 'CODIGOSEX') > 0
           AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horariosexta' AND INDEX_NAME = 'UNQ_HORARIOSEXTA') > 0,
  'ALTER TABLE `${DB_PREFIX}_producao`.`horariosexta` DROP INDEX `CODIGOSEX`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horariosabado' AND INDEX_NAME = 'CODIGOSAB') > 0
           AND (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'horariosabado' AND INDEX_NAME = 'UNQ_HORARIOSABADO') > 0,
  'ALTER TABLE `${DB_PREFIX}_producao`.`horariosabado` DROP INDEX `CODIGOSAB`', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. Log de usuário ------------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_xlog`;

-- 3.1 Filtro só por cadastro, em ordem de data
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog'
                 AND TABLE_NAME = 'log_alteracao' AND INDEX_NAME = 'IDX_LOG_ALTERACAO_TABELA_DATA');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_xlog`.`log_alteracao` ADD INDEX `IDX_LOG_ALTERACAO_TABELA_DATA` (`TABELA`, `DATA_HORA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3.2 A tabela log do desktop usa 1 = Novo, 2 = Alterar, 3 = Excluir (MONITORAR.pas); o SAX Web gravava I/A/E
UPDATE `${DB_PREFIX}_xlog`.`log` SET `ACAO` = '1' WHERE `ACAO` = 'I';
UPDATE `${DB_PREFIX}_xlog`.`log` SET `ACAO` = '2' WHERE `ACAO` = 'A';
UPDATE `${DB_PREFIX}_xlog`.`log` SET `ACAO` = '3' WHERE `ACAO` = 'E';

-- 4. Saídas (faturamento) --------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

-- 4.1 Notas referenciadas: repetidos (mesmo referenciador e referenciado) saem; nota que não existe -> NULL
DELETE f1 FROM `${DB_PREFIX}_principal`.`fatur_refer` f1
  JOIN `${DB_PREFIX}_principal`.`fatur_refer` f2
    ON f2.`REFERENCIADOR` = f1.`REFERENCIADOR` AND f2.`REFERENCIADO` = f1.`REFERENCIADO` AND f2.`CODIGO` < f1.`CODIGO`;

SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`fatur_refer` x WHERE x.`REFERENCIADOR` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_nf` n WHERE n.`CODIGO` = x.`REFERENCIADOR`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'fatur_refer' AND COLUMN_NAME = 'REFERENCIADOR') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_principal`.`fatur_refer` MODIFY `REFERENCIADOR` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_principal`.`fatur_refer` x SET x.`REFERENCIADOR` = NULL
 WHERE x.`REFERENCIADOR` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_nf` n WHERE n.`CODIGO` = x.`REFERENCIADOR`);

SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`fatur_refer` x WHERE x.`REFERENCIADO` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_nf` n WHERE n.`CODIGO` = x.`REFERENCIADO`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'fatur_refer' AND COLUMN_NAME = 'REFERENCIADO') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_principal`.`fatur_refer` MODIFY `REFERENCIADO` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_principal`.`fatur_refer` x SET x.`REFERENCIADO` = NULL
 WHERE x.`REFERENCIADO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_nf` n WHERE n.`CODIGO` = x.`REFERENCIADO`);

-- 4.2 Dados de exportação de nota que não existe -> NULL
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`dados_exportacao` x WHERE x.`FATUR` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_nf` n WHERE n.`CODIGO` = x.`FATUR`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'dados_exportacao' AND COLUMN_NAME = 'FATUR') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_principal`.`dados_exportacao` MODIFY `FATUR` int(10) NULL DEFAULT ''0'' COMMENT ''Chave-estrangeira do campo CODIGO na tabela cad_nf''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_principal`.`dados_exportacao` x SET x.`FATUR` = NULL
 WHERE x.`FATUR` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_nf` n WHERE n.`CODIGO` = x.`FATUR`);

-- 5. Lançamentos de contas a pagar ------------------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;

-- 5.1 A conferência de uso do fornecedor (crédito) lia a tabela inteira
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'ct_pagar' AND COLUMN_NAME = 'FORNECEDOR_CREDITO_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_pagar` ADD INDEX `IX_CT_PAGAR_FORNECEDOR_CREDITO_ID` (`FORNECEDOR_CREDITO_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 5.2 Projeto e fornecedor do crédito que não existem -> NULL (as colunas já aceitam nulo)
UPDATE `${DB_PREFIX}_financeiro`.`ct_pagar` p SET p.`ID_PROJETO` = NULL
 WHERE p.`ID_PROJETO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`projeto` j WHERE j.`ID_PROJETO` = p.`ID_PROJETO`);
UPDATE `${DB_PREFIX}_financeiro`.`ct_pagar` p SET p.`FORNECEDOR_CREDITO_ID` = NULL
 WHERE p.`FORNECEDOR_CREDITO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` f WHERE f.`CODIGO` = p.`FORNECEDOR_CREDITO_ID`);

-- 5.3 Rateio de título que não existe mais -> NULL (o título era excluído sem o rateio)
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`ct_rateio` r WHERE r.`PAGAR_ID` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = r.`PAGAR_ID`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'ct_rateio' AND COLUMN_NAME = 'PAGAR_ID') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_rateio` MODIFY `PAGAR_ID` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_financeiro`.`ct_rateio` r SET r.`PAGAR_ID` = NULL
 WHERE r.`PAGAR_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = r.`PAGAR_ID`);

-- 5.4 Rateio da baixa ligado a linha de rateio que não existe mais -> NULL
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`mv_conta_rateio` m WHERE m.`RATEIO_ID` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_rateio` r WHERE r.`ID` = m.`RATEIO_ID`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'mv_conta_rateio' AND COLUMN_NAME = 'RATEIO_ID') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`mv_conta_rateio` MODIFY `RATEIO_ID` int(10) NULL DEFAULT ''0'' COMMENT ''coluna ID da tabela ct_rateio''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_financeiro`.`mv_conta_rateio` m SET m.`RATEIO_ID` = NULL
 WHERE m.`RATEIO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_rateio` r WHERE r.`ID` = m.`RATEIO_ID`);

-- 5.5 Ligações das baixas (contas_mvtos, contas_cheques, contas_cred) com título a pagar ou movimento que não existe -> NULL
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`contas_mvtos` x WHERE x.`PAGAR_RECEB` = 'P' AND x.`CT_PAGAR_RECEB` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = x.`CT_PAGAR_RECEB`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'contas_mvtos' AND COLUMN_NAME = 'CT_PAGAR_RECEB') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`contas_mvtos` MODIFY `CT_PAGAR_RECEB` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_financeiro`.`contas_mvtos` x SET x.`CT_PAGAR_RECEB` = NULL
 WHERE x.`PAGAR_RECEB` = 'P' AND x.`CT_PAGAR_RECEB` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = x.`CT_PAGAR_RECEB`);

SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`contas_mvtos` x WHERE x.`MVTO_CONTA` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`mv_conta` m WHERE m.`CODIGO` = x.`MVTO_CONTA`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'contas_mvtos' AND COLUMN_NAME = 'MVTO_CONTA') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`contas_mvtos` MODIFY `MVTO_CONTA` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_financeiro`.`contas_mvtos` x SET x.`MVTO_CONTA` = NULL
 WHERE x.`MVTO_CONTA` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`mv_conta` m WHERE m.`CODIGO` = x.`MVTO_CONTA`);

SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`contas_cheques` x WHERE x.`PAGAR_RECEB` = 'P' AND x.`CT_PAGAR_RECEB` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = x.`CT_PAGAR_RECEB`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'contas_cheques' AND COLUMN_NAME = 'CT_PAGAR_RECEB') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`contas_cheques` MODIFY `CT_PAGAR_RECEB` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_financeiro`.`contas_cheques` x SET x.`CT_PAGAR_RECEB` = NULL
 WHERE x.`PAGAR_RECEB` = 'P' AND x.`CT_PAGAR_RECEB` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = x.`CT_PAGAR_RECEB`);

SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_financeiro`.`contas_cred` x WHERE x.`PAGAR_RECEB` = 'P' AND x.`CT_PAGAR_RECEB` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = x.`CT_PAGAR_RECEB`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro'
                 AND TABLE_NAME = 'contas_cred' AND COLUMN_NAME = 'CT_PAGAR_RECEB') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`contas_cred` MODIFY `CT_PAGAR_RECEB` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_financeiro`.`contas_cred` x SET x.`CT_PAGAR_RECEB` = NULL
 WHERE x.`PAGAR_RECEB` = 'P' AND x.`CT_PAGAR_RECEB` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = x.`CT_PAGAR_RECEB`);

-- 6. Orçamentos / Pedidos / Ordens de serviço ------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

-- 6.1 Índices da listagem (tipo + fase), da visibilidade "só meus" (técnicos da OS) e do filtro avançado
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND INDEX_NAME = 'IX_CAD_ORCA_TIPO_SITUACAO');
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IX_CAD_ORCA_TIPO_SITUACAO` (`TIPO`, `SITUACAO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'TECNICO_ORCAMENTO_OS_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IX_CAD_ORCA_TEC_ORC` (`TECNICO_ORCAMENTO_OS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'TECNICO_EXECUCAO_OS_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IX_CAD_ORCA_TEC_EXEC` (`TECNICO_EXECUCAO_OS_ID`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'TRANSPORTADORA' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IX_CAD_ORCA_TRANSPORTADORA` (`TRANSPORTADORA`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'DATA_VALIDADE' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IX_CAD_ORCA_VALIDADE` (`DATA_VALIDADE`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'DATA_CANCELAMENTO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IX_CAD_ORCA_CANCELAMENTO` (`DATA_CANCELAMENTO`)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 6.2 Status que não existe -> NULL (a coluna já aceita nulo; o gatilho de histórico compara old <> new e não grava
--     linha para NULL)
UPDATE `${DB_PREFIX}_principal`.`cad_orca` o SET o.`STATUS` = NULL
 WHERE o.`STATUS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_status` s WHERE s.`CODIGO` = o.`STATUS`);

-- 6.3 Comissões de orçamento excluído (a exclusão não apagava comis_orca) -> NULL
SET @orfaos := (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`comis_orca` c WHERE c.`COD_PED` > 0
                 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_orca` o WHERE o.`CODIGO` = c.`COD_PED`));
SET @sql := IF(@orfaos > 0 AND (SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'comis_orca' AND COLUMN_NAME = 'COD_PED') = 'NO',
  'ALTER TABLE `${DB_PREFIX}_principal`.`comis_orca` MODIFY `COD_PED` int(10) NULL DEFAULT ''0''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
UPDATE `${DB_PREFIX}_principal`.`comis_orca` c SET c.`COD_PED` = NULL
 WHERE c.`COD_PED` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_orca` o WHERE o.`CODIGO` = c.`COD_PED`);

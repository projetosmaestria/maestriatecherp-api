-- ==============================================================================
-- Imobiliária > Imposto de renda > Consulta imposto de renda e Informe de rendimentos (SAX Web: realty/income_tax_orders e
-- realty/income_reports, API /imposto_renda e /informe_rendimentos; desktop: IMOBILIARIA/forms_consulta/u_consultaOrdensIrpf.pas,
-- data_module/u_dm_IrpfImobiliaria.pas e forms_relatorio/u_relInformeRendimentos.pas)
-- Tabelas: ${DB_PREFIX}_principal.ordens_irpf (a ordem: empresa + ano-calendário + exercício),
--          ${DB_PREFIX}_principal.mvto_irpf_dimob (movimento do ano: uma linha por proprietário/locação/imóvel/mês) e
--          ${DB_PREFIX}_principal.mvto_irpf_cnpj (um par proprietário × locatário por locação, a lista do informe e da Dimob)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Revisão (27/11/2026, base ingaempreendimentos): 17 ordens, 29.809 linhas em mvto_irpf_dimob e 4.820 em mvto_irpf_cnpj,
-- sem nenhum índice além da chave primária. A listagem, a prévia, o informe e a geração leem e apagam o movimento
-- sempre por ano + empresa (+ proprietário, + locação). Em mvto_irpf_cnpj, 3 linhas de 2017 sem empresa/proprietário
-- (ID_CONTROLE 1 a 3); a 3 aponta para a locação 8, que não existe mais (órfã).
-- A geração do movimento (a mesma do desktop) lê, para cada proprietário/locação × 12 meses, o movimento da locação, os
-- recebimentos e os pagamentos por locação, título e pré-nota: sem os índices abaixo, cada consulta percorria as tabelas
-- inteiras (≈ 0,5 s cada, horas para um ano). Os índices dessas tabelas têm os mesmos nomes dos scripts das ordens de
-- locação, de repasse e dos recibos do proprietário (script_ordens_locacao.sql, script_ordens_repasse.sql,
-- script_recibos_proprietario.sql) e só são criados quando nenhum índice começa pela mesma coluna.
--
--   1) índices em mvto_irpf_dimob (EXERCICIO, LIG_ID_FILIAL, LIG_ID_PROPRIETARIO) e (LIG_ID_LOCACAO) e em mvto_irpf_cnpj
--      (EXERCICIO, LIG_ID_FILIAL, LIG_ID_PROPRIETARIO, LIG_ID_LOCACAO), só se ainda não houver um índice com as mesmas colunas;
--   2) índices da geração: mvto_locacoes (LIG_ID_LOCACAO, TIPO_LANCAMENTO) e (LIG_ID_ORDEM), locacao_ct_receb
--      (LIG_ID_MVTO_LOCA) e (LIG_ID_ORDEM_LOCACAO), mvto_contrato_adm (LIG_ID_PROPRIETARIO, LIG_ID_IMOVEL, LIG_ID_LOCACAO) e
--      (LIG_ID_ORDEM_ADM, LIG_ID_PROPRIETARIO), contrato_adm_ct_pagar (LIG_ID_PRENOTA) e (LIG_ID_ORDEM_ADM);
--   3) mvto_irpf_cnpj.LIG_ID_LOCACAO passa a aceitar NULL (mantém o DEFAULT '0');
--   4) a linha de mvto_irpf_cnpj cuja locação não existe recebe LIG_ID_LOCACAO = NULL (cópia antes em
--      bkp_mvto_irpf_cnpj_20261127, criada só na primeira vez). Nenhum registro é excluído.
--
-- Reexecutável: índices e coluna conferidos em information_schema; o UPDATE pode rodar de novo (não acha mais nada).
--
-- Impacto no desktop: nenhum na lógica. O desktop lê LIG_ID_LOCACAO com AsInteger (nulo vira 0) e a linha órfã já não
-- casava com nenhuma locação; os índices só deixam a geração, a consulta Dimob e o informe mais rápidos. Os ADD INDEX
-- (InnoDB, MySQL 5.6) são feitos sem bloquear a leitura, mas em mvto_locacoes/locacao_ct_receb/mvto_contrato_adm levam
-- alguns segundos: rodar fora do horário de uso.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1) Índices do movimento IRPF (só quando não há um índice com exatamente as mesmas colunas)
SET @sql := IF(NOT EXISTS (SELECT 1 FROM (SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) c FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_irpf_dimob' GROUP BY INDEX_NAME) i
        WHERE i.c = 'EXERCICIO,LIG_ID_FILIAL,LIG_ID_PROPRIETARIO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_irpf_dimob` ADD INDEX `IDX_MVTO_IRPF_DIMOB_ANO` (`EXERCICIO`, `LIG_ID_FILIAL`, `LIG_ID_PROPRIETARIO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_irpf_dimob' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_irpf_dimob` ADD INDEX `IDX_MVTO_IRPF_DIMOB_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM (SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) c FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_irpf_cnpj' GROUP BY INDEX_NAME) i
        WHERE i.c = 'EXERCICIO,LIG_ID_FILIAL,LIG_ID_PROPRIETARIO,LIG_ID_LOCACAO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_irpf_cnpj` ADD INDEX `IDX_MVTO_IRPF_CNPJ_ANO` (`EXERCICIO`, `LIG_ID_FILIAL`, `LIG_ID_PROPRIETARIO`, `LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2) Índices da geração (mesmos nomes dos outros scripts da imobiliária; só se nenhum índice começa pela coluna)
SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_locacoes' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_locacoes` ADD INDEX `IDX_MVTO_LOCACOES_LOCACAO` (`LIG_ID_LOCACAO`, `TIPO_LANCAMENTO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_locacoes' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_locacoes` ADD INDEX `IDX_MVTO_LOCACOES_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_ID_MVTO_LOCA' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` ADD INDEX `IDX_LOCACAO_CT_RECEB_MVTO` (`LIG_ID_MVTO_LOCA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_ID_ORDEM_LOCACAO' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` ADD INDEX `IDX_LOCACAO_CT_RECEB_ORDEM` (`LIG_ID_ORDEM_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_contrato_adm' AND COLUMN_NAME = 'LIG_ID_PROPRIETARIO' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_contrato_adm` ADD INDEX `IDX_MVTO_CONTRATO_ADM_PROPRIETARIO` (`LIG_ID_PROPRIETARIO`, `LIG_ID_IMOVEL`, `LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_contrato_adm' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_contrato_adm` ADD INDEX `IDX_MVTO_CONTRATO_ADM_ORDEM_ADM` (`LIG_ID_ORDEM_ADM`, `LIG_ID_PROPRIETARIO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contrato_adm_ct_pagar' AND COLUMN_NAME = 'LIG_ID_PRENOTA' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` ADD INDEX `IDX_CONTRATO_ADM_CT_PAGAR_PRENOTA` (`LIG_ID_PRENOTA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contrato_adm_ct_pagar' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` ADD INDEX `IDX_CONTRATO_ADM_CT_PAGAR_ORDEM` (`LIG_ID_ORDEM_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3) mvto_irpf_cnpj.LIG_ID_LOCACAO aceitando NULL (DEFAULT '0' mantido)
SET @sql := IF((SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_irpf_cnpj' AND COLUMN_NAME = 'LIG_ID_LOCACAO') = 'NO',
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_irpf_cnpj` MODIFY `LIG_ID_LOCACAO` INT(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da locacao''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4) Locação inexistente: cópia da linha (só na primeira vez) e o vínculo para NULL (nenhuma linha é excluída)
USE `${DB_PREFIX}_principal`;
CREATE TABLE IF NOT EXISTS `bkp_mvto_irpf_cnpj_20261127` LIKE `mvto_irpf_cnpj`;
INSERT INTO `bkp_mvto_irpf_cnpj_20261127`
SELECT c.* FROM `mvto_irpf_cnpj` c
 WHERE c.`LIG_ID_LOCACAO` > 0
   AND NOT EXISTS (SELECT 1 FROM `locacoes` l WHERE l.`ID_LOCACAO` = c.`LIG_ID_LOCACAO`)
   AND NOT EXISTS (SELECT 1 FROM `bkp_mvto_irpf_cnpj_20261127` b WHERE b.`ID_CONTROLE` = c.`ID_CONTROLE`);

UPDATE `mvto_irpf_cnpj` c SET c.`LIG_ID_LOCACAO` = NULL
 WHERE c.`LIG_ID_LOCACAO` > 0
   AND NOT EXISTS (SELECT 1 FROM `locacoes` l WHERE l.`ID_LOCACAO` = c.`LIG_ID_LOCACAO`);

-- Conferência (só SELECT)
SELECT COUNT(*) AS linhas,
       SUM(c.`LIG_ID_LOCACAO` IS NULL) AS locacao_nula,
       SUM(c.`LIG_ID_LOCACAO` = 0) AS locacao_zero,
       SUM(c.`LIG_ID_LOCACAO` > 0 AND NOT EXISTS (SELECT 1 FROM `locacoes` l WHERE l.`ID_LOCACAO` = c.`LIG_ID_LOCACAO`)) AS locacao_orfa
  FROM `mvto_irpf_cnpj` c;
SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
   AND TABLE_NAME IN ('mvto_irpf_dimob', 'mvto_irpf_cnpj', 'mvto_locacoes', 'locacao_ct_receb', 'mvto_contrato_adm', 'contrato_adm_ct_pagar')
 GROUP BY TABLE_NAME, INDEX_NAME;

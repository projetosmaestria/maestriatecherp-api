-- ==============================================================================
-- Imobiliária > Recibos > Consulta recibos do proprietário (SAX Web: realty/owner_receipts; desktop:
-- IMOBILIARIA/forms_consulta/u_consultaRecibosProprietario.pas): revisão das ligações título a pagar x ordem de repasse
-- Tabelas: ${DB_PREFIX}_principal.contrato_adm_ct_pagar e ${DB_PREFIX}_principal.mvto_contrato_adm
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a consulta liga contrato_adm_ct_pagar ao movimento da mesma ordem pela pré-nota
-- (M.LIG_ID_PRENOTA = A.LIG_ID_PRENOTA AND M.LIG_ID_ORDEM_ADM = A.LIG_ID_ORDEM_ADM) e nenhuma das duas tabelas tinha
-- índice em LIG_ID_PRENOTA. Revisão (25/11/2026, base ingaempreendimentos):
--   contrato_adm_ct_pagar: 16.684 linhas; LIG_CODIGO_CT_PAGAR 0 em 5 e órfão (título que não existe mais em
--   ${DB_PREFIX}_financeiro.ct_pagar) em 144; LIG_ID_PRENOTA 0 em 31 e órfão (pré-nota que não existe mais em
--   prenota_servico) em 108.
--
--   1) LIG_CODIGO_CT_PAGAR passa a aceitar NULL (mantém o DEFAULT '0'); LIG_ID_PRENOTA já aceitava;
--   2) índices IDX_CONTRATO_ADM_CT_PAGAR_PRENOTA (LIG_ID_PRENOTA) e IDX_MVTO_CONTRATO_ADM_PRENOTA (LIG_ID_PRENOTA,
--      LIG_ID_ORDEM_ADM), só se ainda não houver índice começando por LIG_ID_PRENOTA;
--   3) ligações repetidas: removidas só as linhas iguais em todos os vínculos (título, movimento, título a receber
--      gerador, ordem e pré-nota), ficando a de menor ID_LIGACAO. As 7 "repetições" medidas só por título + ordem +
--      pré-nota (pré-nota 0, títulos 0 a 5) NÃO são repetidas: cada uma liga um movimento diferente
--      (LIG_ID_MVTO_ADM / LIG_CODIGO_CT_RECEB_GERADOR), do modelo antigo de uma ligação por movimento, e continuam;
--   4) vínculos órfãos viram NULL (os registros não são excluídos; os 0 ficam como estão).
--
-- Reexecutável: índices e colunas conferidos em information_schema; os UPDATE e o DELETE podem rodar de novo.
--
-- Impacto no desktop: nenhum na lógica. O desktop lê os vínculos com AsInteger (NULL vira 0) e o título/pré-nota órfão
-- já não casava em nenhuma junção; consultas da consulta de recibos e do recibo ficam mais rápidas. Tabela pequena
-- (alguns milhares de linhas): as alterações levam segundos.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1) LIG_CODIGO_CT_PAGAR e LIG_ID_PRENOTA aceitando NULL (DEFAULT '0' mantido)
SET @sql := IF((SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contrato_adm_ct_pagar' AND COLUMN_NAME = 'LIG_CODIGO_CT_PAGAR') = 'NO',
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` MODIFY `LIG_CODIGO_CT_PAGAR` INT(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID do ct_pagar''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF((SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contrato_adm_ct_pagar' AND COLUMN_NAME = 'LIG_ID_PRENOTA') = 'NO',
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` MODIFY `LIG_ID_PRENOTA` INT(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da pre-nota''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2) Índices pela pré-nota
SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'contrato_adm_ct_pagar' AND COLUMN_NAME = 'LIG_ID_PRENOTA' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` ADD INDEX `IDX_CONTRATO_ADM_CT_PAGAR_PRENOTA` (`LIG_ID_PRENOTA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF(NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_contrato_adm' AND COLUMN_NAME = 'LIG_ID_PRENOTA' AND SEQ_IN_INDEX = 1),
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_contrato_adm` ADD INDEX `IDX_MVTO_CONTRATO_ADM_PRENOTA` (`LIG_ID_PRENOTA`, `LIG_ID_ORDEM_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3) Ligações repetidas (iguais em todos os vínculos): fica a de menor ID_LIGACAO
USE `${DB_PREFIX}_principal`;
DELETE b FROM `contrato_adm_ct_pagar` b
  JOIN `contrato_adm_ct_pagar` a
    ON a.`ID_LIGACAO` < b.`ID_LIGACAO`
   -- Título e pré-nota com "=": o NULL (vínculo órfão já anulado por uma execução anterior) nunca conta como igual,
   -- senão duas ligações a títulos/pré-notas diferentes, que viraram NULL, seriam tomadas por repetidas
   AND a.`LIG_CODIGO_CT_PAGAR` = b.`LIG_CODIGO_CT_PAGAR`
   AND a.`LIG_ID_PRENOTA` = b.`LIG_ID_PRENOTA`
   AND a.`LIG_ID_MVTO_ADM` <=> b.`LIG_ID_MVTO_ADM`
   AND a.`LIG_CODIGO_CT_RECEB_GERADOR` <=> b.`LIG_CODIGO_CT_RECEB_GERADOR`
   AND a.`LIG_ID_ORDEM_ADM` <=> b.`LIG_ID_ORDEM_ADM`;

-- 4) Vínculos órfãos para NULL (o 0, "sem vínculo" do desktop, fica como está)
USE `${DB_PREFIX}_principal`;
UPDATE `contrato_adm_ct_pagar` a SET a.`LIG_CODIGO_CT_PAGAR` = NULL
 WHERE a.`LIG_CODIGO_CT_PAGAR` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = a.`LIG_CODIGO_CT_PAGAR`);

UPDATE `contrato_adm_ct_pagar` a SET a.`LIG_ID_PRENOTA` = NULL
 WHERE a.`LIG_ID_PRENOTA` > 0
   AND NOT EXISTS (SELECT 1 FROM `prenota_servico` s WHERE s.`ID` = a.`LIG_ID_PRENOTA`);

-- Conferência
SELECT COUNT(*) AS ligacoes,
       SUM(a.`LIG_CODIGO_CT_PAGAR` IS NULL) AS titulo_nulo,
       SUM(a.`LIG_CODIGO_CT_PAGAR` = 0) AS titulo_zero,
       SUM(a.`LIG_CODIGO_CT_PAGAR` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_pagar` p WHERE p.`CODIGO` = a.`LIG_CODIGO_CT_PAGAR`)) AS titulo_orfao,
       SUM(a.`LIG_ID_PRENOTA` IS NULL) AS prenota_nula,
       SUM(a.`LIG_ID_PRENOTA` = 0) AS prenota_zero,
       SUM(a.`LIG_ID_PRENOTA` > 0 AND NOT EXISTS (SELECT 1 FROM `prenota_servico` s WHERE s.`ID` = a.`LIG_ID_PRENOTA`)) AS prenota_orfa
  FROM `contrato_adm_ct_pagar` a;
SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME IN ('contrato_adm_ct_pagar', 'mvto_contrato_adm')
 GROUP BY TABLE_NAME, INDEX_NAME;

-- ==============================================================================
-- Imobiliária > Ordens de faturamento de repasse: índices, vínculos órfãos e repetidos
-- Tabelas: ${DB_PREFIX}_principal.ordens_contrato_adm (cabeçalho da ordem), ordens_contrato_adm_filtro,
--          locacao_ct_receb, mvto_locacoes, contrato_adm_extras, locacao_parcelas, mvto_contrato_adm,
--          prenota_servico, contrato_adm_ct_pagar
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela de ordens de repasse do SAX Web, 19/11/2026): nenhuma tabela tinha índice
--   pela ordem de repasse: abrir, gravar, excluir e estornar uma ordem percorria mvto_locacoes (98 mil linhas),
--   locacao_ct_receb (56 mil), mvto_contrato_adm (326 mil), prenota_servico e contrato_adm_ct_pagar inteiras.
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos local, 3.857 ordens, 19/11/2026):
--   - ordem -> empresa, plano financeiro e centro de custo: sem órfãos; tipo de recebimento: 2 órfãos;
--     filtro de ordem de locação: opcional (zerado = sem filtro), sem órfãos;
--   - ordens_contrato_adm_filtro: proprietário sem órfãos; 10 pares (ordem, proprietário) repetidos;
--   - locacao_ct_receb: 16 títulos presos à ordem 1 (que não existe), todos em aberto;
--   - mvto_contrato_adm: 18 movimentos definitivos da ordem 7; prenota_servico: 9 pré-notas sem nota das ordens
--     7 e 321; contrato_adm_ct_pagar: 32 ligações de títulos a pagar das ordens 3, 4, 6, 7, 1381, 1382 e 2854.
--   Órfãos não são excluídos: o campo do vínculo passa a NULL (a coluna passa a aceitar nulo, mantendo DEFAULT 0,
--   só quando há órfão). Só os pares repetidos do filtro são removidos (fica o de menor ID).
-- Sem chave estrangeira nova (o desktop grava 0 para "sem vínculo"); a API confere os códigos ao gravar (422).
-- Chave única só em ordens_contrato_adm_filtro (ordem, proprietário): o desktop já não deixa repetir o
-- proprietário na lista (cdsAuxFiltro) e regrava a lista inteira a cada gravação (InserirFiltroProprietario).
--
-- Pode rodar mais de uma vez: os backups só são criados na primeira vez, só cria o índice que falta (índice já
-- existente começando pela coluna não é recriado) e só altera a coluna quando houver órfão.
--
-- Impacto no desktop: índices — nenhum na lógica (listagem, gravação, faturamento, estorno e exclusão mais
-- rápidos). Vínculos nulos: o desktop lê com AsInteger (nulo vira 0); os 16 títulos presos à ordem inexistente
-- continuam fora do filtro do desktop (que procura "= 0"), e passam a aparecer no filtro do SAX Web
-- (que trata nulo como sem ordem). Os ALTER refazem locacao_ct_receb, mvto_contrato_adm e prenota_servico:
-- rode fora do horário de uso.
-- ==============================================================================

-- 0. Backup das linhas que serão alteradas (uma vez) ------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_ordens_contrato_adm_filtro_20261119` AS
    SELECT * FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm_filtro`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_ordens_contrato_adm_20261119` AS
    SELECT o.* FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o
     WHERE o.`LIG_ID_TIPO_RECEBIMENTO` > 0
       AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = o.`LIG_ID_TIPO_RECEBIMENTO`);

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_locacao_ct_receb_repasse_20261119` AS
    SELECT r.* FROM `${DB_PREFIX}_principal`.`locacao_ct_receb` r
     WHERE r.`LIG_ID_ORDEM_CONTRATO_ADM` > 0
       AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = r.`LIG_ID_ORDEM_CONTRATO_ADM`);

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_mvto_contrato_adm_ordem_20261119` AS
    SELECT m.* FROM `${DB_PREFIX}_principal`.`mvto_contrato_adm` m
     WHERE m.`LIG_ID_ORDEM_ADM` > 0
       AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = m.`LIG_ID_ORDEM_ADM`);

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_prenota_servico_ordem_20261119` AS
    SELECT p.* FROM `${DB_PREFIX}_principal`.`prenota_servico` p
     WHERE p.`LIG_ID_ORDEM_ADM` > 0
       AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = p.`LIG_ID_ORDEM_ADM`);

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_contrato_adm_ct_pagar_ordem_20261119` AS
    SELECT c.* FROM `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` c
     WHERE c.`LIG_ID_ORDEM_ADM` > 0
       AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = c.`LIG_ID_ORDEM_ADM`);

-- 1. Índices (só os que faltam) ---------------------------------------------------------------------------------

-- 1.1 Listagem das ordens: empresa (filtro da tela e empresas liberadas ao usuário)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_contrato_adm' AND COLUMN_NAME = 'LIG_ID_FILIAL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_contrato_adm` ADD INDEX `IDX_ORDENS_CONTRATO_ADM_FILIAL` (`LIG_ID_FILIAL`, `SITUACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.2 Ordens de um proprietário (filtro da ordem; prévia da listagem)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_contrato_adm_filtro' AND COLUMN_NAME = 'LIG_ID_PROPRIETARIO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_contrato_adm_filtro` ADD INDEX `IDX_ORDENS_CONTRATO_ADM_FILTRO_PROP` (`LIG_ID_PROPRIETARIO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.3 Itens ligados à ordem (gravação, faturamento, estorno e exclusão)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_ID_ORDEM_CONTRATO_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` ADD INDEX `IDX_LOCACAO_CT_RECEB_ORDEM_ADM` (`LIG_ID_ORDEM_CONTRATO_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_locacoes' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_locacoes` ADD INDEX `IDX_MVTO_LOCACOES_ORDEM_ADM` (`LIG_ID_ORDEM_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_extras' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_extras` ADD INDEX `IDX_CONTRATO_ADM_EXTRAS_ORDEM_ADM` (`LIG_ID_ORDEM_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_parcelas' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_parcelas` ADD INDEX `IDX_LOCACAO_PARCELAS_ORDEM_ADM` (`LIG_ID_ORDEM_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.4 Movimento, pré-notas e títulos a pagar gerados pela ordem
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_contrato_adm' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_contrato_adm` ADD INDEX `IDX_MVTO_CONTRATO_ADM_ORDEM_ADM` (`LIG_ID_ORDEM_ADM`, `LIG_ID_PROPRIETARIO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'prenota_servico' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`prenota_servico` ADD INDEX `IDX_PRENOTA_SERVICO_ORDEM_ADM` (`LIG_ID_ORDEM_ADM`, `LIG_ID_PROPRIETARIO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_ct_pagar' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` ADD INDEX `IDX_CONTRATO_ADM_CT_PAGAR_ORDEM` (`LIG_ID_ORDEM_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_ct_pagar' AND COLUMN_NAME = 'LIG_CODIGO_CT_PAGAR' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` ADD INDEX `IDX_CONTRATO_ADM_CT_PAGAR_TITULO` (`LIG_CODIGO_CT_PAGAR`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contrato_adm_ct_pagar' AND COLUMN_NAME = 'LIG_ID_MVTO_ADM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` ADD INDEX `IDX_CONTRATO_ADM_CT_PAGAR_MVTO` (`LIG_ID_MVTO_ADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.5 Título já repassado e repasse do faturamento de loja (o "Filtrar" consulta o movimento do repasse por eles)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_contrato_adm' AND COLUMN_NAME = 'LIG_CODIGO_CT_RECEB_GERADOR' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_contrato_adm` ADD INDEX `IDX_MVTO_CONTRATO_ADM_GERADOR` (`LIG_CODIGO_CT_RECEB_GERADOR`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_contrato_adm' AND COLUMN_NAME = 'LIG_ID_PROPRIETARIO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_contrato_adm` ADD INDEX `IDX_MVTO_CONTRATO_ADM_PROPRIETARIO` (`LIG_ID_PROPRIETARIO`, `LIG_ID_IMOVEL`, `LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Proprietários repetidos no filtro da ordem + chave única -------------------------------------------------------

USE `${DB_PREFIX}_principal`;

DELETE f1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm_filtro` f1
  JOIN `${DB_PREFIX}_principal`.`ordens_contrato_adm_filtro` f2
    ON f2.`LIG_ID_ORDEM` = f1.`LIG_ID_ORDEM`
   AND f2.`LIG_ID_PROPRIETARIO` = f1.`LIG_ID_PROPRIETARIO`
   AND f2.`ID` < f1.`ID`;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_contrato_adm_filtro' AND INDEX_NAME = 'UNQ_ORDENS_CONTRATO_ADM_FILTRO');
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_contrato_adm_filtro` ADD UNIQUE KEY `UNQ_ORDENS_CONTRATO_ADM_FILTRO` (`LIG_ID_ORDEM`, `LIG_ID_PROPRIETARIO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Vínculos órfãos -> NULL ---------------------------------------------------------------------------------------
-- Padrão de cada bloco: a coluna passa a aceitar nulo (mantendo DEFAULT 0 e o comentário) só se houver órfão e
-- ela ainda for NOT NULL; depois o vínculo órfão recebe NULL.

USE `${DB_PREFIX}_principal`;

-- 3.1 Ordem: tipo de recebimento (financeiro.tip_rece)
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o
    WHERE o.`LIG_ID_TIPO_RECEBIMENTO` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = o.`LIG_ID_TIPO_RECEBIMENTO`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_contrato_adm' AND COLUMN_NAME = 'LIG_ID_TIPO_RECEBIMENTO' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_contrato_adm` MODIFY `LIG_ID_TIPO_RECEBIMENTO` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID do tipo de recebimento (banco_financeiro.tip_rece.CODIGO)''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`ordens_contrato_adm` o
   SET o.`LIG_ID_TIPO_RECEBIMENTO` = NULL
 WHERE o.`LIG_ID_TIPO_RECEBIMENTO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = o.`LIG_ID_TIPO_RECEBIMENTO`);

-- 3.2 Ligação título x movimento: ordem de repasse inexistente
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_ct_receb` r
    WHERE r.`LIG_ID_ORDEM_CONTRATO_ADM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = r.`LIG_ID_ORDEM_CONTRATO_ADM`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_ID_ORDEM_CONTRATO_ADM' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` MODIFY `LIG_ID_ORDEM_CONTRATO_ADM` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da ordem do contrato de Adm''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`locacao_ct_receb` r
   SET r.`LIG_ID_ORDEM_CONTRATO_ADM` = NULL
 WHERE r.`LIG_ID_ORDEM_CONTRATO_ADM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = r.`LIG_ID_ORDEM_CONTRATO_ADM`);

-- 3.3 Movimento do repasse: ordem inexistente
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_contrato_adm` m
    WHERE m.`LIG_ID_ORDEM_ADM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = m.`LIG_ID_ORDEM_ADM`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_contrato_adm' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_contrato_adm` MODIFY `LIG_ID_ORDEM_ADM` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da ordem administracao''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`mvto_contrato_adm` m
   SET m.`LIG_ID_ORDEM_ADM` = NULL
 WHERE m.`LIG_ID_ORDEM_ADM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = m.`LIG_ID_ORDEM_ADM`);

-- 3.4 Pré-nota: ordem inexistente
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`prenota_servico` p
    WHERE p.`LIG_ID_ORDEM_ADM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = p.`LIG_ID_ORDEM_ADM`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'prenota_servico' AND COLUMN_NAME = 'LIG_ID_ORDEM_ADM' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`prenota_servico` MODIFY `LIG_ID_ORDEM_ADM` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da ordem repasse''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`prenota_servico` p
   SET p.`LIG_ID_ORDEM_ADM` = NULL
 WHERE p.`LIG_ID_ORDEM_ADM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = p.`LIG_ID_ORDEM_ADM`);

-- 3.5 Ligação do título a pagar: ordem inexistente (a coluna já aceita nulo)
UPDATE `${DB_PREFIX}_principal`.`contrato_adm_ct_pagar` c
   SET c.`LIG_ID_ORDEM_ADM` = NULL
 WHERE c.`LIG_ID_ORDEM_ADM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = c.`LIG_ID_ORDEM_ADM`);

-- 4. Conferência (só leitura) ---------------------------------------------------------------------------------------

SELECT 'filtro repetido' AS conferencia, COUNT(*) AS quantidade FROM (
    SELECT `LIG_ID_ORDEM`, `LIG_ID_PROPRIETARIO` FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm_filtro`
     GROUP BY `LIG_ID_ORDEM`, `LIG_ID_PROPRIETARIO` HAVING COUNT(*) > 1) t
UNION ALL
SELECT 'título ligado a ordem inexistente', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_ct_receb` r
 WHERE r.`LIG_ID_ORDEM_CONTRATO_ADM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = r.`LIG_ID_ORDEM_CONTRATO_ADM`)
UNION ALL
SELECT 'movimento de repasse de ordem inexistente', COUNT(*) FROM `${DB_PREFIX}_principal`.`mvto_contrato_adm` m
 WHERE m.`LIG_ID_ORDEM_ADM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_contrato_adm` o WHERE o.`ID_ORDEM` = m.`LIG_ID_ORDEM_ADM`)
UNION ALL
SELECT 'título a receber em aberto sem ordem (antes órfão)', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_ct_receb` r
 WHERE r.`LIG_ID_ORDEM_CONTRATO_ADM` IS NULL AND r.`SITUACAO_REPASSE` = 'A';

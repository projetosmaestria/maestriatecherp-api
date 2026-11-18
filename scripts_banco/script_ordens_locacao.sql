-- ==============================================================================
-- Imobiliária > Ordens de faturamento de aluguel: índices, vínculos órfãos e repetidos
-- Tabelas: ${DB_PREFIX}_principal.ordens_locacao_parcelas (cabeçalho da ordem), ordens_locacao_filtro,
--          ordens_locacoes_contratoadm, mvto_locacoes, locacao_ct_receb, locacao_parcelas, locacao_decimo,
--          locacao_luvas, mvto_contrato_adm, repasse_personalizado
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela de ordens de faturamento de aluguel do SAX Web, 17/11/2026):
--   fora a ordem (ordens_locacao_filtro tem o índice da FK fk_idx_ordem), nenhuma tabela tinha índice pela ordem,
--   pelo título (ct_receb) nem pelo movimento: listar, faturar, estornar e excluir uma ordem percorria
--   mvto_locacoes (98 mil linhas), locacao_parcelas (95 mil) e locacao_ct_receb (56 mil) inteiras.
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos local, 6.989 ordens, 17/11/2026):
--   - ordem -> empresa: sem zerados nem órfãos; plano financeiro: 9 zerados e 3 órfãos; tipo de recebimento dos
--     extras: 59 zerados e 6 órfãos; filtro de tipo de recebimento e de locação: opcionais (zerado = sem filtro);
--   - ordens_locacao_filtro: 3 locações órfãs; 6 pares (ordem, locação) repetidos;
--   - ordens_locacoes_contratoadm: 2.793 linhas de 150 ordens que não existem mais; 12 contratos adm órfãos;
--     33 linhas repetidas (ordem, imóvel, contrato);
--   - mvto_locacoes: título (LIG_CODIGO_CT_RECEB) órfão em 36; tipo de recebimento órfão em 2;
--     proprietário órfão em 26 (não alterado: histórico de IR/DIMOB; listado na conferência);
--   - locacao_ct_receb: título órfão em 2.195 (122 já repassados), movimento órfão em 1.128, ordem órfã em 499
--     (110 ordens); 528 grupos (751 linhas) idênticos em todas as colunas (não alterados: ver conferência);
--   - locacao_parcelas: ordem órfã em 1 (cancelada), movimento órfão em 53 (faturadas);
--     locacao_decimo: movimento órfão em 20; locacao_luvas: ordem órfã em 10 (1 em aberto, 1 faturada, 8 canceladas).
--   Órfãos não são excluídos: o campo do vínculo passa a NULL (a coluna passa a aceitar nulo, mantendo DEFAULT 0,
--   só quando há órfão). Só os pares repetidos de ordens_locacao_filtro são removidos (fica o de menor ID).
-- Sem chave estrangeira nova (o desktop grava 0 para "sem vínculo"); a API confere os códigos ao gravar (422).
-- Chave única só em ordens_locacao_filtro (ordem, locação): o desktop já não deixa repetir a locação na lista
-- (u_cadastroordenslocacoes.pas, cdsAuxFiltro.Locate) e regrava a lista inteira a cada gravação.
--
-- Pode rodar mais de uma vez: os backups só são criados na primeira vez, só cria o índice que falta (índice já
-- existente começando pela coluna não é recriado — inclusive os do script_locacoes.sql, script_locacao_extras.sql
-- e script_faturamento_loja.sql) e só altera a coluna quando houver órfão.
--
-- Impacto no desktop: índices — nenhum na lógica (listagem, faturamento, estorno e cancelamento mais rápidos).
-- Vínculos nulos: o desktop lê com AsInteger (nulo vira 0) e trata "sem ordem" como "= 0 Or Is Null"
-- (u_cadastroordenslocacoes.pas): a parcela de luvas em aberto com ordem órfã volta a poder entrar numa ordem.
-- Chave única do filtro: nenhum (o desktop já evita a locação repetida).
-- Os ALTER refazem locacao_ct_receb, locacao_parcelas e ordens_locacoes_contratoadm: rode fora do horário de uso.
-- ==============================================================================

-- 0. Backup das linhas que serão alteradas (uma vez) ------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_ordens_locacao_parcelas_20261117` AS
    SELECT o.* FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o
     WHERE (o.`LIG_ID_PLANO_FINANCEIRO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`plano_financeiro` p WHERE p.`CODIGO` = o.`LIG_ID_PLANO_FINANCEIRO`))
        OR (o.`LIG_TIPO_RECEBIMENTO_EXTRAS` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = o.`LIG_TIPO_RECEBIMENTO_EXTRAS`))
        OR (o.`TIPO_RECEBIMENTO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = o.`TIPO_RECEBIMENTO_ID`))
        OR (o.`LIG_ID_LOCACAO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = o.`LIG_ID_LOCACAO`));

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_ordens_locacao_filtro_20261117` AS
    SELECT * FROM `${DB_PREFIX}_principal`.`ordens_locacao_filtro`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_ordens_locacoes_contratoadm_20261117` AS
    SELECT * FROM `${DB_PREFIX}_principal`.`ordens_locacoes_contratoadm`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_locacao_ct_receb_20261117` AS
    SELECT * FROM `${DB_PREFIX}_principal`.`locacao_ct_receb`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_mvto_locacoes_ordem_20261117` AS
    SELECT m.* FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m
     WHERE (m.`LIG_CODIGO_CT_RECEB` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_receb` r WHERE r.`CODIGO` = m.`LIG_CODIGO_CT_RECEB`))
        OR (m.`LIG_TIPO_RECEBIMENTO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = m.`LIG_TIPO_RECEBIMENTO`));

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_locacao_parcelas_ordem_20261117` AS
    SELECT p.* FROM `${DB_PREFIX}_principal`.`locacao_parcelas` p
     WHERE (p.`LIG_ID_ORDEM` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = p.`LIG_ID_ORDEM`))
        OR (p.`LIG_ID_MVTO_LOCA` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = p.`LIG_ID_MVTO_LOCA`));

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_locacao_decimo_ordem_20261117` AS
    SELECT d.* FROM `${DB_PREFIX}_principal`.`locacao_decimo` d
     WHERE (d.`LIG_ID_ORDEM` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = d.`LIG_ID_ORDEM`))
        OR (d.`LIG_ID_MVTO_LOCA` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = d.`LIG_ID_MVTO_LOCA`));

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_locacao_luvas_ordem_20261117` AS
    SELECT u.* FROM `${DB_PREFIX}_principal`.`locacao_luvas` u
     WHERE (u.`LIG_ID_ORDEM` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = u.`LIG_ID_ORDEM`))
        OR (u.`LIG_ID_MVTO_LOCA` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = u.`LIG_ID_MVTO_LOCA`));

-- 1. Índices de busca e de vínculo -------------------------------------------------------------------------------
-- Cada bloco só cria o índice quando nenhum índice começa pela coluna.

USE `${DB_PREFIX}_principal`;

-- 1.1 Listagem das ordens: período de cadastro + situação (filtro padrão da consulta do desktop e da web)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacao_parcelas' AND COLUMN_NAME = 'DATA_CADASTRO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` ADD INDEX `IDX_ORDENS_LOCACAO_CADASTRO` (`DATA_CADASTRO`, `SITUACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.2 Listagem das ordens: empresa (filtro da tela e empresas liberadas ao usuário)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacao_parcelas' AND COLUMN_NAME = 'LIG_ID_FILIAL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` ADD INDEX `IDX_ORDENS_LOCACAO_FILIAL` (`LIG_ID_FILIAL`, `SITUACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.3 Ordens de uma locação (filtro da ordem; prévia/“Mais ações” do contrato)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacao_filtro' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacao_filtro` ADD INDEX `IDX_ORDENS_LOCACAO_FILTRO_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.4 Contratos adm gravados no faturamento (apagados no estorno pela ordem)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacoes_contratoadm' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacoes_contratoadm` ADD INDEX `IDX_ORDENS_LOCACOES_CONTRATOADM_ORDEM` (`LIG_ID_ORDEM`, `ID_IMOVEL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.5 Movimento da ordem (mesmo nome do script_locacoes.sql)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_locacoes' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_locacoes` ADD INDEX `IDX_MVTO_LOCACOES_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.6 Movimento pelo título gerado
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_locacoes' AND COLUMN_NAME = 'LIG_CODIGO_CT_RECEB' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_locacoes` ADD INDEX `IDX_MVTO_LOCACOES_CT_RECEB` (`LIG_CODIGO_CT_RECEB`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.7 Ligação título x movimento: pela ordem (estorno), pelo título (exclusão/baixa) e pelo movimento
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_ID_ORDEM_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` ADD INDEX `IDX_LOCACAO_CT_RECEB_ORDEM` (`LIG_ID_ORDEM_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_CODIGO_CT_RECEB' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` ADD INDEX `IDX_LOCACAO_CT_RECEB_TITULO` (`LIG_CODIGO_CT_RECEB`, `LIG_ID_MVTO_LOCA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_ID_MVTO_LOCA' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` ADD INDEX `IDX_LOCACAO_CT_RECEB_MVTO` (`LIG_ID_MVTO_LOCA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.8 Itens presos à ordem (geração, cancelamento e estorno) — parcelas, décimo e luvas
--     (extras e faturamento de loja: script_locacao_extras.sql e script_faturamento_loja.sql)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_parcelas' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_parcelas` ADD INDEX `IDX_LOCACAO_PARCELAS_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_decimo' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_decimo` ADD INDEX `IDX_LOCACAO_DECIMO_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_luvas' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_luvas` ADD INDEX `IDX_LOCACAO_LUVAS_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.9 Uso da ordem no repasse (exclusão bloqueada: a API responde 409 se a ordem já foi repassada)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_contrato_adm' AND COLUMN_NAME = 'LIG_ID_ORDEM_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_contrato_adm` ADD INDEX `IDX_MVTO_CONTRATO_ADM_ORDEM_LOCACAO` (`LIG_ID_ORDEM_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'repasse_personalizado' AND COLUMN_NAME = 'ID_ORDEM_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`repasse_personalizado` ADD INDEX `IDX_REPASSE_PERSONALIZADO_ORDEM` (`ID_ORDEM_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Locações repetidas no filtro da ordem + chave única -----------------------------------------------------------

USE `${DB_PREFIX}_principal`;

DELETE f1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_filtro` f1
  JOIN `${DB_PREFIX}_principal`.`ordens_locacao_filtro` f2
    ON f2.`LIG_ID_ORDEM` = f1.`LIG_ID_ORDEM`
   AND f2.`LIG_ID_LOCACAO` = f1.`LIG_ID_LOCACAO`
   AND f2.`ID` < f1.`ID`;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacao_filtro' AND INDEX_NAME = 'UNQ_ORDENS_LOCACAO_FILTRO');
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacao_filtro` ADD UNIQUE KEY `UNQ_ORDENS_LOCACAO_FILTRO` (`LIG_ID_ORDEM`, `LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Vínculos órfãos -> NULL ---------------------------------------------------------------------------------------
-- Padrão de cada bloco: a coluna passa a aceitar nulo (mantendo DEFAULT 0 e o comentário) só se houver órfão e
-- ela ainda for NOT NULL; depois o vínculo órfão recebe NULL.

USE `${DB_PREFIX}_principal`;

-- 3.1 Ordem: plano financeiro
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o
    WHERE o.`LIG_ID_PLANO_FINANCEIRO` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`plano_financeiro` p WHERE p.`CODIGO` = o.`LIG_ID_PLANO_FINANCEIRO`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacao_parcelas' AND COLUMN_NAME = 'LIG_ID_PLANO_FINANCEIRO' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` MODIFY `LIG_ID_PLANO_FINANCEIRO` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID do plano_financeiro''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o
   SET o.`LIG_ID_PLANO_FINANCEIRO` = NULL
 WHERE o.`LIG_ID_PLANO_FINANCEIRO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`plano_financeiro` p WHERE p.`CODIGO` = o.`LIG_ID_PLANO_FINANCEIRO`);

-- 3.2 Ordem: tipo de recebimento dos extras / do filtro de parcelas
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o
    WHERE o.`LIG_TIPO_RECEBIMENTO_EXTRAS` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = o.`LIG_TIPO_RECEBIMENTO_EXTRAS`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacao_parcelas' AND COLUMN_NAME = 'LIG_TIPO_RECEBIMENTO_EXTRAS' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` MODIFY `LIG_TIPO_RECEBIMENTO_EXTRAS` int(11) NULL DEFAULT ''0'' COMMENT ''Tipo recebimento qdo faturar somente extras/fatur.loja''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o
   SET o.`LIG_TIPO_RECEBIMENTO_EXTRAS` = NULL
 WHERE o.`LIG_TIPO_RECEBIMENTO_EXTRAS` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = o.`LIG_TIPO_RECEBIMENTO_EXTRAS`);

-- (TIPO_RECEBIMENTO_ID e LIG_ID_LOCACAO da ordem: sem órfãos na base de teste; listados na conferência)

-- 3.3 Filtro da ordem: locação excluída
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_filtro` f
    WHERE f.`LIG_ID_LOCACAO` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = f.`LIG_ID_LOCACAO`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacao_filtro' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacao_filtro` MODIFY `LIG_ID_LOCACAO` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da locacao''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`ordens_locacao_filtro` f
   SET f.`LIG_ID_LOCACAO` = NULL
 WHERE f.`LIG_ID_LOCACAO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = f.`LIG_ID_LOCACAO`);

-- 3.4 Contratos adm do faturamento: ordem excluída e contrato adm excluído
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacoes_contratoadm` c
    WHERE c.`LIG_ID_ORDEM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = c.`LIG_ID_ORDEM`))
  OR EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacoes_contratoadm` c
    WHERE c.`ID_CONTRATO_ADM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = c.`ID_CONTRATO_ADM`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'ordens_locacoes_contratoadm' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`ordens_locacoes_contratoadm` MODIFY `LIG_ID_ORDEM` int(10) NULL DEFAULT ''0'' COMMENT ''Codigo ID da ordem locacao'', MODIFY `ID_CONTRATO_ADM` int(10) NULL DEFAULT ''0'' COMMENT ''Codigo ID do contrato_adm''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`ordens_locacoes_contratoadm` c
   SET c.`LIG_ID_ORDEM` = NULL
 WHERE c.`LIG_ID_ORDEM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = c.`LIG_ID_ORDEM`);

UPDATE `${DB_PREFIX}_principal`.`ordens_locacoes_contratoadm` c
   SET c.`ID_CONTRATO_ADM` = NULL
 WHERE c.`ID_CONTRATO_ADM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contrato_adm` a WHERE a.`ID_CONTRATO` = c.`ID_CONTRATO_ADM`);

-- 3.5 Movimento: título e tipo de recebimento (as duas colunas já aceitam nulo)
UPDATE `${DB_PREFIX}_principal`.`mvto_locacoes` m
   SET m.`LIG_CODIGO_CT_RECEB` = NULL
 WHERE m.`LIG_CODIGO_CT_RECEB` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_receb` r WHERE r.`CODIGO` = m.`LIG_CODIGO_CT_RECEB`);

UPDATE `${DB_PREFIX}_principal`.`mvto_locacoes` m
   SET m.`LIG_TIPO_RECEBIMENTO` = NULL
 WHERE m.`LIG_TIPO_RECEBIMENTO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`tip_rece` t WHERE t.`CODIGO` = m.`LIG_TIPO_RECEBIMENTO`);

-- 3.6 Ligação título x movimento: título excluído, movimento excluído, ordem excluída
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_ct_receb` l
    WHERE l.`LIG_CODIGO_CT_RECEB` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_receb` r WHERE r.`CODIGO` = l.`LIG_CODIGO_CT_RECEB`))
  OR EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_ct_receb` l
    WHERE l.`LIG_ID_MVTO_LOCA` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = l.`LIG_ID_MVTO_LOCA`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_CODIGO_CT_RECEB' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` MODIFY `LIG_CODIGO_CT_RECEB` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID do ct_receb (campo CODIGO)'', MODIFY `LIG_ID_MVTO_LOCA` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID do mvto_locacoes (ID_CONTROLE)''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`locacao_ct_receb` l
   SET l.`LIG_CODIGO_CT_RECEB` = NULL
 WHERE l.`LIG_CODIGO_CT_RECEB` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_financeiro`.`ct_receb` r WHERE r.`CODIGO` = l.`LIG_CODIGO_CT_RECEB`);

UPDATE `${DB_PREFIX}_principal`.`locacao_ct_receb` l
   SET l.`LIG_ID_MVTO_LOCA` = NULL
 WHERE l.`LIG_ID_MVTO_LOCA` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = l.`LIG_ID_MVTO_LOCA`);

UPDATE `${DB_PREFIX}_principal`.`locacao_ct_receb` l
   SET l.`LIG_ID_ORDEM_LOCACAO` = NULL
 WHERE l.`LIG_ID_ORDEM_LOCACAO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = l.`LIG_ID_ORDEM_LOCACAO`);

-- 3.7 Parcelas: ordem excluída e movimento excluído
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_parcelas` p
    WHERE p.`LIG_ID_ORDEM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = p.`LIG_ID_ORDEM`))
  OR EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_parcelas` p
    WHERE p.`LIG_ID_MVTO_LOCA` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = p.`LIG_ID_MVTO_LOCA`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_parcelas' AND COLUMN_NAME = 'LIG_ID_MVTO_LOCA' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_parcelas` MODIFY `LIG_ID_ORDEM` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da ordem locacao (ordens_locacao.ID_ORDEM)'', MODIFY `LIG_ID_MVTO_LOCA` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID tabela mvto_locacoes que foi gerado por este registro''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`locacao_parcelas` p
   SET p.`LIG_ID_ORDEM` = NULL
 WHERE p.`LIG_ID_ORDEM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = p.`LIG_ID_ORDEM`);

UPDATE `${DB_PREFIX}_principal`.`locacao_parcelas` p
   SET p.`LIG_ID_MVTO_LOCA` = NULL
 WHERE p.`LIG_ID_MVTO_LOCA` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = p.`LIG_ID_MVTO_LOCA`);

-- 3.8 Décimo terceiro: ordem excluída e movimento excluído
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_decimo` d
    WHERE d.`LIG_ID_ORDEM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = d.`LIG_ID_ORDEM`))
  OR EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_decimo` d
    WHERE d.`LIG_ID_MVTO_LOCA` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = d.`LIG_ID_MVTO_LOCA`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_decimo' AND COLUMN_NAME = 'LIG_ID_MVTO_LOCA' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_decimo` MODIFY `LIG_ID_ORDEM` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da ordem de locacao'', MODIFY `LIG_ID_MVTO_LOCA` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID tabela mvto_locacoes que foi gerado por este registro''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`locacao_decimo` d
   SET d.`LIG_ID_ORDEM` = NULL
 WHERE d.`LIG_ID_ORDEM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = d.`LIG_ID_ORDEM`);

UPDATE `${DB_PREFIX}_principal`.`locacao_decimo` d
   SET d.`LIG_ID_MVTO_LOCA` = NULL
 WHERE d.`LIG_ID_MVTO_LOCA` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = d.`LIG_ID_MVTO_LOCA`);

-- 3.9 Luvas: ordem excluída e movimento excluído
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_luvas` u
    WHERE u.`LIG_ID_ORDEM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = u.`LIG_ID_ORDEM`))
  OR EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_luvas` u
    WHERE u.`LIG_ID_MVTO_LOCA` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = u.`LIG_ID_MVTO_LOCA`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_luvas' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_luvas` MODIFY `LIG_ID_ORDEM` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da ordem locacao (ordens_locacao.ID_ORDEM)'', MODIFY `LIG_ID_MVTO_LOCA` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID tabela mvto_locacoes''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`locacao_luvas` u
   SET u.`LIG_ID_ORDEM` = NULL
 WHERE u.`LIG_ID_ORDEM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = u.`LIG_ID_ORDEM`);

UPDATE `${DB_PREFIX}_principal`.`locacao_luvas` u
   SET u.`LIG_ID_MVTO_LOCA` = NULL
 WHERE u.`LIG_ID_MVTO_LOCA` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = u.`LIG_ID_MVTO_LOCA`);

-- 4. Conferência (só SELECT) -------------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

-- Vínculos anulados
SELECT 'ordem.plano' AS vinculo, SUM(`LIG_ID_PLANO_FINANCEIRO` IS NULL) AS nulos FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas`
UNION ALL SELECT 'ordem.tiprece_extras', SUM(`LIG_TIPO_RECEBIMENTO_EXTRAS` IS NULL) FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas`
UNION ALL SELECT 'filtro.locacao', SUM(`LIG_ID_LOCACAO` IS NULL) FROM `${DB_PREFIX}_principal`.`ordens_locacao_filtro`
UNION ALL SELECT 'contratoadm.ordem', SUM(`LIG_ID_ORDEM` IS NULL) FROM `${DB_PREFIX}_principal`.`ordens_locacoes_contratoadm`
UNION ALL SELECT 'ligacao.titulo', SUM(`LIG_CODIGO_CT_RECEB` IS NULL) FROM `${DB_PREFIX}_principal`.`locacao_ct_receb`
UNION ALL SELECT 'ligacao.movimento', SUM(`LIG_ID_MVTO_LOCA` IS NULL) FROM `${DB_PREFIX}_principal`.`locacao_ct_receb`
UNION ALL SELECT 'ligacao.ordem', SUM(`LIG_ID_ORDEM_LOCACAO` IS NULL) FROM `${DB_PREFIX}_principal`.`locacao_ct_receb`;

-- Proprietário do movimento inexistente (não alterado: histórico de IR/DIMOB)
SELECT m.`LIG_ID_PROPRIETARIO` AS proprietario, COUNT(*) AS lancamentos, MIN(m.`LIG_ID_ORDEM`) AS primeira_ordem
  FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m
 WHERE m.`LIG_ID_PROPRIETARIO` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` f WHERE f.`CODIGO` = m.`LIG_ID_PROPRIETARIO`)
 GROUP BY m.`LIG_ID_PROPRIETARIO`;

-- Ligações título x movimento idênticas em todas as colunas (possível gravação dupla; podem dobrar o repasse)
SELECT `LIG_CODIGO_CT_RECEB` AS titulo, `LIG_ID_MVTO_LOCA` AS movimento, `LIG_ID_ORDEM_LOCACAO` AS ordem,
       `SITUACAO_REPASSE` AS repasse, GROUP_CONCAT(`ID_LIGACAO`) AS ligacoes
  FROM `${DB_PREFIX}_principal`.`locacao_ct_receb`
 GROUP BY `LIG_ID_CONTROLE_PARCELA`, `LIG_CODIGO_CT_RECEB`, `SITUACAO_REPASSE`, `LIG_ID_ORDEM_CONTRATO_ADM`, `LIG_ID_MVTO_LOCA`,
          `LIG_ID_ORDEM_LOCACAO`, `BAIXA_PARCIAL`, `LIG_ID_MVTO_REPASSE`, `DECIMO`, `LIG_ID_PROPRIETARIO`,
          `PARCELA_CANCELAMENTO`, `LIG_ID_MVTO_DIMOB`, `ANO_DIMOB`, `LIG_ID_LOCACAO`, `LIG_ID_IMOVEL`
HAVING COUNT(*) > 1;

-- Situação da ordem x movimento (para a equipe analisar)
SELECT o.`ID_ORDEM` AS ordem, o.`SITUACAO` AS situacao, mv.definitivos, mv.previas
  FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o
  LEFT JOIN (SELECT `LIG_ID_ORDEM`, SUM(`DEFINITIVO` = 'S') AS definitivos, SUM(`DEFINITIVO` = 'N') AS previas
               FROM `${DB_PREFIX}_principal`.`mvto_locacoes` GROUP BY `LIG_ID_ORDEM`) mv ON mv.`LIG_ID_ORDEM` = o.`ID_ORDEM`
 WHERE (o.`SITUACAO` = 'A' AND mv.`LIG_ID_ORDEM` IS NOT NULL)
    OR (o.`SITUACAO` = 'P' AND mv.definitivos > 0)
    OR (o.`SITUACAO` = 'F' AND mv.previas > 0);

-- Parcelas faturadas presas a ordem que não está faturada
SELECT p.`LIG_ID_ORDEM` AS ordem, o.`SITUACAO` AS situacao_ordem, COUNT(*) AS parcelas
  FROM `${DB_PREFIX}_principal`.`locacao_parcelas` p
  JOIN `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o ON o.`ID_ORDEM` = p.`LIG_ID_ORDEM`
 WHERE (p.`SITUACAO` = 'F' AND o.`SITUACAO` <> 'F') OR (p.`SITUACAO` = 'A' AND o.`SITUACAO` = 'F')
 GROUP BY p.`LIG_ID_ORDEM`, o.`SITUACAO`;

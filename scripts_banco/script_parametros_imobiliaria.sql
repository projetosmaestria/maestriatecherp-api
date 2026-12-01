-- ==============================================================================
-- Imobiliária > Parâmetros gerais: uma linha por empresa, extras repetidos e índices
-- Tabelas: ${DB_PREFIX}_principal.contabil_param_imobiliaria (parâmetros da empresa),
--          contabil_param_imobiliaria_historico (serviço × histórico × operação),
--          contabil_param_imobiliaria_extras (serviço extra × conta débito × conta crédito)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela Parâmetros gerais da Imobiliária do SAX Web, 01/12/2026):
--   - contabil_param_imobiliaria não tem nada que impeça duas linhas da mesma empresa (o desktop e as rotinas da
--     imobiliária leem "a" linha da filial: com duas, cada rotina pegaria uma);
--   - contabil_param_imobiliaria_extras não tem índice nenhum além da chave, nem unicidade: na base de teste a
--     empresa 3 tem o extra (serviço 36, débito 5, crédito 2402) duas vezes;
--   - contabil_param_imobiliaria_historico já tem a chave única (serviço, histórico, empresa, operação), mas a
--     leitura é pela empresa e o índice começa pelo serviço.
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos local, 3 empresas, 59 históricos e 45 extras):
--   - serviços padrão (cad_serv), contas contábeis (plano_contabil) e históricos (contabil_historico): sem órfãos;
--     zerados = sem conta (4 contas sem uso na tela, as 4 provisões/receitas antigas ficam nulas, como o desktop grava);
--   - nenhuma empresa com duas linhas; nenhum histórico ou extra de empresa sem parâmetros.
--   Como não há órfãos, nada é alterado neles: a seção 4 só confere (SELECT).
-- Sem chave estrangeira nova (o desktop grava 0 para "sem vínculo"); a API confere os códigos ao gravar (422).
--
-- Pode rodar mais de uma vez: o backup só é criado na primeira vez, só remove repetidos que existirem e só cria a
-- chave ou o índice que faltar (a chave única da empresa só é criada se não houver empresa repetida).
--
-- Impacto no desktop: nenhum na lógica. O desktop já não deixa repetir o extra (Locate antes de adicionar) e só
-- inclui os parâmetros de uma empresa que ainda não tem (btnFiltrarClick); a chave única garante isso também para
-- gravações simultâneas. Tabelas pequenas: os ALTER são rápidos.
-- ==============================================================================

-- 0. Backup dos extras (uma vez) ---------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_contabil_param_imobiliaria_extras_20261201` AS
    SELECT * FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_extras`;

-- 1. Extras repetidos (fica o de menor ID) + chave única ----------------------------------------------------------

DELETE e1 FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_extras` e1
  JOIN `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_extras` e2
    ON e2.`LIG_ID_FILIAL` = e1.`LIG_ID_FILIAL`
   AND e2.`LIG_ID_SERVICO` = e1.`LIG_ID_SERVICO`
   AND e2.`LIG_ID_CONTA_DEBITO` = e1.`LIG_ID_CONTA_DEBITO`
   AND e2.`LIG_ID_CONTA_CREDITO` = e1.`LIG_ID_CONTA_CREDITO`
   AND e2.`ID` < e1.`ID`;

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_param_imobiliaria_extras' AND INDEX_NAME = 'UNQ_CONTABIL_PARAM_IMOB_EXTRAS');
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_extras` ADD UNIQUE KEY `UNQ_CONTABIL_PARAM_IMOB_EXTRAS` (`LIG_ID_FILIAL`, `LIG_ID_SERVICO`, `LIG_ID_CONTA_DEBITO`, `LIG_ID_CONTA_CREDITO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Uma linha de parâmetros por empresa ----------------------------------------------------------------------------

SET @repetidas = (SELECT COUNT(*) FROM (SELECT `LIG_ID_FILIAL` FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria`
    GROUP BY `LIG_ID_FILIAL` HAVING COUNT(*) > 1) r);
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_param_imobiliaria' AND INDEX_NAME = 'UNQ_CONTABIL_PARAM_IMOB_FILIAL');
-- Com empresa repetida, a chave não é criada: resolva à mão (a conferência no fim mostra quais) e rode de novo
SET @sql = IF(NOT @tem_indice AND @repetidas = 0,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_param_imobiliaria` ADD UNIQUE KEY `UNQ_CONTABIL_PARAM_IMOB_FILIAL` (`LIG_ID_FILIAL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Históricos lidos pela empresa ------------------------------------------------------------------------------------

SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'contabil_param_imobiliaria_historico' AND COLUMN_NAME = 'LIG_ID_FILIAL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_historico` ADD INDEX `IDX_CONTABIL_PARAM_IMOB_HIST_FILIAL` (`LIG_ID_FILIAL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. Conferência (só SELECT) -------------------------------------------------------------------------------------------

SELECT 'empresas repetidas' AS conferencia, COUNT(*) AS quantidade FROM (SELECT `LIG_ID_FILIAL` FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria`
    GROUP BY `LIG_ID_FILIAL` HAVING COUNT(*) > 1) r
UNION ALL
SELECT 'extras repetidos', COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_extras`
    GROUP BY `LIG_ID_FILIAL`, `LIG_ID_SERVICO`, `LIG_ID_CONTA_DEBITO`, `LIG_ID_CONTA_CREDITO` HAVING COUNT(*) > 1) r
UNION ALL
SELECT 'históricos: serviço inexistente', COUNT(*) FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_historico` h
    WHERE h.`LIG_ID_SERVICO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_serv` s WHERE s.`CODIGO` = h.`LIG_ID_SERVICO`)
UNION ALL
SELECT 'históricos: histórico inexistente', COUNT(*) FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_historico` h
    WHERE h.`LIG_ID_HISTORICO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`contabil_historico` c WHERE c.`ID_HISTORICO` = h.`LIG_ID_HISTORICO`)
UNION ALL
SELECT 'extras: serviço inexistente', COUNT(*) FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_extras` e
    WHERE e.`LIG_ID_SERVICO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_serv` s WHERE s.`CODIGO` = e.`LIG_ID_SERVICO`)
UNION ALL
SELECT 'extras: conta inexistente', COUNT(*) FROM `${DB_PREFIX}_principal`.`contabil_param_imobiliaria_extras` e
    WHERE (e.`LIG_ID_CONTA_DEBITO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`plano_contabil` p WHERE p.`CODIGO` = e.`LIG_ID_CONTA_DEBITO`))
       OR (e.`LIG_ID_CONTA_CREDITO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`plano_contabil` p WHERE p.`CODIGO` = e.`LIG_ID_CONTA_CREDITO`));

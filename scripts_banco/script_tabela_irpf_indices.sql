-- ==============================================================================
-- Imobiliária > Cadastros > Tabela do imposto de renda - pessoa física: índice de vínculo e unicidade da faixa
-- Tabela: ${DB_PREFIX}_principal.tabela_irpf_faixas
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: as faixas são lidas pela tabela (LIG_ID_TABELA) no cadastro, na listagem do SAX Web e nos cálculos de IR
-- do desktop (holerite, IRPF da imobiliária, ordens de repasse e de locação), e a tabela_irpf_faixas só tinha a
-- chave primária. A chave única (LIG_ID_TABELA, FAIXA) impede duas faixas com o mesmo número na mesma tabela
-- (o cálculo percorre as faixas pelo número).
--
--   tabela_irpf_faixas(LIG_ID_TABELA, FAIXA)   UK_TABELA_IRPF_FAIXAS_TABELA_FAIXA (única)
--
-- Se a base já tiver faixas repetidas na mesma tabela, a chave única não é criada: no lugar dela entra o índice
-- comum IDX_TABELA_IRPF_FAIXAS_TABELA (a conferência do fim do script mostra qual ficou e as repetições).
-- Sem chave estrangeira: o desktop exclui a tabela sem as faixas (o SAX Web exclui as duas).
--
-- Pode rodar mais de uma vez: só cria o que falta (nada é criado se já houver índice começando por LIG_ID_TABELA).
--
-- Impacto no desktop: nenhum na lógica. O cadastro do desktop grava as faixas com números diferentes (confere a
-- faixa repetida na tela); com a chave única, uma repetição que escapasse vira erro na gravação em vez de dado
-- duplicado. Tabelas pequenas (dezenas de linhas).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @tem_tabela = EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'tabela_irpf_faixas');
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'tabela_irpf_faixas' AND COLUMN_NAME = 'LIG_ID_TABELA' AND SEQ_IN_INDEX = 1);
SET @repetidas = 0;

SET @sql = IF(@tem_tabela,
    'SELECT COUNT(*) INTO @repetidas FROM (SELECT LIG_ID_TABELA, FAIXA FROM `${DB_PREFIX}_principal`.`tabela_irpf_faixas` GROUP BY LIG_ID_TABELA, FAIXA HAVING COUNT(*) > 1) r',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(@tem_tabela AND NOT @tem_indice,
    IF(@repetidas = 0,
        'ALTER TABLE `${DB_PREFIX}_principal`.`tabela_irpf_faixas` ADD UNIQUE INDEX `UK_TABELA_IRPF_FAIXAS_TABELA_FAIXA` (`LIG_ID_TABELA`, `FAIXA`)',
        'ALTER TABLE `${DB_PREFIX}_principal`.`tabela_irpf_faixas` ADD INDEX `IDX_TABELA_IRPF_FAIXAS_TABELA` (`LIG_ID_TABELA`)'),
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Conferência: índices da tabela e faixas repetidas (devem ser corrigidas no cadastro antes de rodar de novo)
SELECT INDEX_NAME AS indice, IF(NON_UNIQUE = 0, 'única', 'comum') AS tipo, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'tabela_irpf_faixas'
 GROUP BY INDEX_NAME, NON_UNIQUE;
SELECT @repetidas AS faixas_repetidas;

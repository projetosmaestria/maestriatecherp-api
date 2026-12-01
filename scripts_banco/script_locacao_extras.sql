-- ==============================================================================
-- Imobiliária > Lançamentos extras da locação: índices e vínculos órfãos da tabela de extras da locação
-- Tabela: ${DB_PREFIX}_principal.locacao_extras
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela "Lançamentos extras da locação" do SAX Web, 13/11/2026):
--   a tabela só tem a chave primária e o índice pela locação (IDX_LOCACAO_EXTRAS_LOCACAO, criado pelo
--   script_locacoes.sql — onde ele não rodou, nem esse existe). A listagem filtra por vencimento, situação, serviço e
--   imóvel, e a geração/cancelamento das ordens de aluguel do desktop procura os extras pela ordem (LIG_ID_ORDEM) e
--   pelo movimento gerado (LIG_ID_MVTO_LOCA) — tudo percorria a tabela inteira.
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos, 5.507 extras):
--   - locação (LIG_ID_LOCACAO), imóvel (LIG_ID_IMOVEL, todos box) e serviço (LIG_ID_SERVICO): sem zerados nem órfãos;
--     a empresa vem da locação (locacoes.LIG_ID_FILIAL), sem empresa inválida;
--   - ordem de aluguel (LIG_ID_ORDEM -> ordens_locacao_parcelas.ID_ORDEM): 564 zerados (sem ordem), nenhum órfão;
--   - movimento (LIG_ID_MVTO_LOCA -> mvto_locacoes.ID_CONTROLE): 602 zerados, 5 órfãos (1 em aberto, 4 faturados):
--     passam a NULL (regra: órfão não é excluído); a coluna passa a aceitar nulo, mantendo DEFAULT 0;
--   - LIG_ID_PLANO_FINANCEIRO: zerado em todos (o plano vem da ordem); sem alteração;
--   - inconsistências de situação (em aberto já numa ordem, em aberto em locação inativa, imóvel fora da locação,
--     lançamentos iguais em aberto) só são listadas na conferência do fim, para a equipe analisar; não são alteradas.
-- Sem chave estrangeira (o desktop grava 0 para "sem vínculo"); a API confere os códigos ao gravar (422).
-- Sem chave única: há lançamentos repetidos legítimos (mesmo serviço e valor no mesmo vencimento, já faturados);
-- a API avisa a possível duplicidade e a tela pede confirmação.
--
-- Pode rodar mais de uma vez: o backup só é criado na primeira vez (CREATE TABLE IF NOT EXISTS ... SELECT não copia
-- de novo quando a tabela existe), só cria o índice que falta (índice já existente começando pela coluna não é
-- recriado) e só altera a coluna quando houver órfão.
--
-- Impacto no desktop: nenhum na lógica (índices). LIG_ID_MVTO_LOCA/LIG_ID_ORDEM nulos: o desktop só testa "> 0"
-- ou "= 0 Or Is Null" (seleção dos extras para a ordem em u_cadastroordenslocacoes.pas) e grava 0 ao cancelar a
-- ordem; o faturamento em ordem própria (FaturarExtras) lê "LIG_ID_MVTO_LOCA = 0" — um extra em aberto com movimento
-- órfão (NULL) não entra nela até a ordem ser refeita (que grava 0 de novo), como já acontecia com o código órfão.
-- ==============================================================================

-- 0. Backup da tabela (uma vez) ----------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_locacao_extras_20261113` AS
    SELECT * FROM `${DB_PREFIX}_principal`.`locacao_extras`;

-- 1. Índices de busca e de vínculo -------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

-- 1.1 Locação (já criado pelo script_locacoes.sql onde ele foi aplicado)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` ADD INDEX `IDX_LOCACAO_EXTRAS_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.2 Vencimento + situação (filtro padrão da listagem: período e situações)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'VENCIMENTO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` ADD INDEX `IDX_LOCACAO_EXTRAS_VENCIMENTO` (`VENCIMENTO`, `SITUACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.3 Ordem de aluguel (geração/cancelamento da ordem no desktop, ordem na prévia do SAX Web)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` ADD INDEX `IDX_LOCACAO_EXTRAS_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.4 Serviço (filtro da listagem e conferência de uso ao excluir/inativar serviço)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'LIG_ID_SERVICO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` ADD INDEX `IDX_LOCACAO_EXTRAS_SERVICO` (`LIG_ID_SERVICO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.5 Imóvel (filtro da listagem e conferência de uso ao excluir imóvel)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'LIG_ID_IMOVEL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` ADD INDEX `IDX_LOCACAO_EXTRAS_IMOVEL` (`LIG_ID_IMOVEL`, `TIPO_IMOVEL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.6 Movimento gerado (faturamento, repasse e IRPF do desktop juntam por mvto_locacoes.ID_CONTROLE)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'LIG_ID_MVTO_LOCA' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` ADD INDEX `IDX_LOCACAO_EXTRAS_MVTO` (`LIG_ID_MVTO_LOCA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Órfãos: o vínculo com registro que não existe mais vira NULL (nada é excluído) ------------------------------

USE `${DB_PREFIX}_principal`;

-- 2.1 Movimento (mvto_locacoes) — a coluna passa a aceitar nulo só se houver órfão
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_extras` e
    WHERE e.`LIG_ID_MVTO_LOCA` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = e.`LIG_ID_MVTO_LOCA`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'LIG_ID_MVTO_LOCA' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` MODIFY `LIG_ID_MVTO_LOCA` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID tabela mvto_locacoes que foi gerado por este registro''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`locacao_extras` e
   SET e.`LIG_ID_MVTO_LOCA` = NULL
 WHERE e.`LIG_ID_MVTO_LOCA` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = e.`LIG_ID_MVTO_LOCA`);

-- 2.2 Ordem de aluguel (ordens_locacao_parcelas) — na base de teste não há órfão; vale para outros clientes
SET @tem_orfao = EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_extras` e
    WHERE e.`LIG_ID_ORDEM` > 0
      AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = e.`LIG_ID_ORDEM`));
SET @aceita_nulo = EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND IS_NULLABLE = 'YES');
SET @sql = IF(@tem_orfao AND NOT @aceita_nulo,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` MODIFY `LIG_ID_ORDEM` int(11) NULL DEFAULT ''0'' COMMENT ''Codigo ID da ordem de locacao''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

UPDATE `${DB_PREFIX}_principal`.`locacao_extras` e
   SET e.`LIG_ID_ORDEM` = NULL
 WHERE e.`LIG_ID_ORDEM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = e.`LIG_ID_ORDEM`);

-- 2.3 Locação, imóvel e serviço: sem órfãos na base de teste. NÃO alterados aqui (são os vínculos que definem o
--     lançamento e o desktop exige os três); a conferência abaixo lista os órfãos de outros clientes para decisão
--     caso a caso.

-- 3. Conferência (só leitura) ------------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'locacao_extras'
 GROUP BY TABLE_NAME, INDEX_NAME;

SELECT (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_extras`) AS extras,
       (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`bkp_locacao_extras_20261113`) AS no_backup;

-- Vínculos anulados (movimento e ordem)
SELECT SUM(`LIG_ID_MVTO_LOCA` IS NULL) AS movimento_nulo, SUM(`LIG_ID_ORDEM` IS NULL) AS ordem_nula
  FROM `${DB_PREFIX}_principal`.`locacao_extras`;

-- Órfãos de locação, imóvel e serviço (esperado: nenhum)
SELECT 'locacao' AS vinculo, COUNT(*) AS qtd FROM `${DB_PREFIX}_principal`.`locacao_extras` e
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = e.`LIG_ID_LOCACAO`)
UNION ALL
SELECT 'imovel', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_extras` e
 WHERE (e.`TIPO_IMOVEL` = 'B' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`boxes` b WHERE b.`ID_BOX` = e.`LIG_ID_IMOVEL`))
    OR (e.`TIPO_IMOVEL` = 'S' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`box_subbox` s WHERE s.`ID_SUBBOX` = e.`LIG_ID_IMOVEL`))
UNION ALL
SELECT 'servico', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_extras` e
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_serv` s WHERE s.`CODIGO` = e.`LIG_ID_SERVICO`);

-- Em aberto, mas já presos a uma ordem de aluguel (não entram em nova ordem do desktop)
SELECT e.`ID_CONTROLE` AS extra, e.`LIG_ID_LOCACAO` AS locacao, e.`LIG_ID_ORDEM` AS ordem, o.`SITUACAO` AS situacao_ordem
  FROM `${DB_PREFIX}_principal`.`locacao_extras` e
  LEFT JOIN `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o ON o.`ID_ORDEM` = e.`LIG_ID_ORDEM`
 WHERE e.`SITUACAO` = 'A' AND e.`LIG_ID_ORDEM` > 0;

-- Em aberto em locação inativa (o desktop não os seleciona para a ordem)
SELECT e.`ID_CONTROLE` AS extra, e.`LIG_ID_LOCACAO` AS locacao, e.`VENCIMENTO` AS vencimento
  FROM `${DB_PREFIX}_principal`.`locacao_extras` e
  JOIN `${DB_PREFIX}_principal`.`locacoes` l ON l.`ID_LOCACAO` = e.`LIG_ID_LOCACAO`
 WHERE e.`SITUACAO` = 'A' AND l.`ATIVO` <> 'True';

-- Imóvel que não está (mais) na locação
SELECT e.`ID_CONTROLE` AS extra, e.`LIG_ID_LOCACAO` AS locacao, e.`LIG_ID_IMOVEL` AS imovel, e.`TIPO_IMOVEL` AS tipo, e.`SITUACAO` AS situacao
  FROM `${DB_PREFIX}_principal`.`locacao_extras` e
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_imoveis` i
                    WHERE i.`LIG_ID_LOCACAO` = e.`LIG_ID_LOCACAO` AND i.`LIG_ID_IMOVEL` = e.`LIG_ID_IMOVEL` AND i.`TIPO_IMOVEL` = e.`TIPO_IMOVEL`);

-- Possíveis duplicidades em aberto (mesma locação, imóvel, serviço, vencimento, valor e parcela)
SELECT `LIG_ID_LOCACAO` AS locacao, `LIG_ID_IMOVEL` AS imovel, `LIG_ID_SERVICO` AS servico, `VENCIMENTO` AS vencimento,
       `VALOR_EXTRA` AS valor, `PARCELA` AS parcela, GROUP_CONCAT(`ID_CONTROLE`) AS extras
  FROM `${DB_PREFIX}_principal`.`locacao_extras`
 WHERE `SITUACAO` = 'A'
 GROUP BY `LIG_ID_LOCACAO`, `LIG_ID_IMOVEL`, `TIPO_IMOVEL`, `LIG_ID_SERVICO`, `VENCIMENTO`, `VALOR_EXTRA`, `PARCELA`
HAVING COUNT(*) > 1;

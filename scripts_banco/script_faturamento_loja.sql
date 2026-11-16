-- ==============================================================================
-- Imobiliária > Faturamento de loja: índices da tabela de faturamento das lojas
-- Tabela: ${DB_PREFIX}_principal.locacao_faturloja
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela "Faturamento de loja" do SAX Web, 16/11/2026):
--   a tabela só tem a chave primária (na base de teste ingaempreendimentos também o índice pela locação,
--   IDX_LOCACAO_FATURLOJA_LOCACAO, criado à mão). A listagem filtra pelo período da data de referência e pela
--   situação, e a geração/cancelamento/estorno das ordens de aluguel do desktop (u_cadastroordenslocacoes.pas,
--   u_consultaordenslocacoes.pas) procura os lançamentos pela ordem (LIG_ID_ORDEM) — tudo percorria a tabela inteira.
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos, 6.589 lançamentos de 2018 a 2026):
--   - locação (LIG_ID_LOCACAO), imóvel (LIG_ID_IMOVEL + TIPO_IMOVEL, todos box), ordem de aluguel (LIG_ID_ORDEM ->
--     ordens_locacao_parcelas) e movimento (LIG_ID_MVTO_LOCA -> mvto_locacoes): sem zerados indevidos nem órfãos;
--     nenhum imóvel fora da sua locação;
--   - 3 lançamentos sem percentual (PERC_FATUR nulo), 1 com data de referência 30/12/1899 e valor zero e 1 com
--     ano/mês de referência diferente da data: só listados na conferência do fim, não alterados;
--   - 34 grupos de lançamentos iguais (mesma locação, imóvel, data e valor; 2 ainda em aberto): lançar o mesmo imóvel
--     mais de uma vez no mês é permitido desde 01/08/2019, por isso não há chave única; a API avisa a possível
--     duplicidade e a tela pede confirmação.
-- Sem chave estrangeira (o desktop grava 0 para "sem ordem" e "sem movimento"); a API confere os códigos ao gravar (422).
--
-- Só cria índices (nenhum dado é alterado, por isso não há tabela de backup). Pode rodar mais de uma vez: índice já
-- existente começando pela coluna não é recriado.
--
-- Impacto no desktop: nenhum na lógica; as consultas de faturamento de loja e a geração/cancelamento das ordens de
-- aluguel ficam mais rápidas.
-- ==============================================================================

-- 1. Índices de busca e de vínculo -------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

-- 1.1 Locação (faturamentos da locação, exclusão e cancelamento da locação)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_faturloja' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_faturloja` ADD INDEX `IDX_LOCACAO_FATURLOJA_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.2 Data de referência + situação (filtro padrão da listagem: período e situações)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_faturloja' AND COLUMN_NAME = 'DATA_REFER' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_faturloja` ADD INDEX `IDX_LOCACAO_FATURLOJA_DATA_REFER` (`DATA_REFER`, `SITUACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.3 Ordem de aluguel (geração, cancelamento e estorno da ordem no desktop; ordem na prévia do SAX Web)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_faturloja' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_faturloja` ADD INDEX `IDX_LOCACAO_FATURLOJA_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.4 Imóvel (filtro da listagem e conferência de uso ao excluir imóvel)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_faturloja' AND COLUMN_NAME = 'LIG_ID_IMOVEL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_faturloja` ADD INDEX `IDX_LOCACAO_FATURLOJA_IMOVEL` (`LIG_ID_IMOVEL`, `TIPO_IMOVEL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Conferência (só leitura) ------------------------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'locacao_faturloja'
 GROUP BY TABLE_NAME, INDEX_NAME;

-- Órfãos de locação, imóvel, ordem e movimento (esperado: nenhum)
SELECT 'locacao' AS vinculo, COUNT(*) AS qtd FROM `${DB_PREFIX}_principal`.`locacao_faturloja` f
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacoes` l WHERE l.`ID_LOCACAO` = f.`LIG_ID_LOCACAO`)
UNION ALL
SELECT 'imovel', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_faturloja` f
 WHERE (f.`TIPO_IMOVEL` = 'B' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`boxes` b WHERE b.`ID_BOX` = f.`LIG_ID_IMOVEL`))
    OR (f.`TIPO_IMOVEL` = 'S' AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`box_subbox` s WHERE s.`ID_SUBBOX` = f.`LIG_ID_IMOVEL`))
UNION ALL
SELECT 'ordem', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_faturloja` f
 WHERE f.`LIG_ID_ORDEM` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`ordens_locacao_parcelas` o WHERE o.`ID_ORDEM` = f.`LIG_ID_ORDEM`)
UNION ALL
SELECT 'movimento', COUNT(*) FROM `${DB_PREFIX}_principal`.`locacao_faturloja` f
 WHERE f.`LIG_ID_MVTO_LOCA` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_locacoes` m WHERE m.`ID_CONTROLE` = f.`LIG_ID_MVTO_LOCA`);

-- Imóvel que não está (mais) na locação
SELECT f.`ID_CONTROLE` AS lancamento, f.`LIG_ID_LOCACAO` AS locacao, f.`LIG_ID_IMOVEL` AS imovel, f.`TIPO_IMOVEL` AS tipo, f.`SITUACAO` AS situacao
  FROM `${DB_PREFIX}_principal`.`locacao_faturloja` f
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`locacao_imoveis` i
                    WHERE i.`LIG_ID_LOCACAO` = f.`LIG_ID_LOCACAO` AND i.`LIG_ID_IMOVEL` = f.`LIG_ID_IMOVEL` AND i.`TIPO_IMOVEL` = f.`TIPO_IMOVEL`);

-- Valores estranhos: sem percentual, data de referência inválida ou ano/mês diferente da data
SELECT `ID_CONTROLE` AS lancamento, `LIG_ID_LOCACAO` AS locacao, `DATA_REFER` AS data_refer, `ANO_REF` AS ano, `MES_REF` AS mes,
       `PERC_FATUR` AS percentual, `VALOR_FATUR` AS faturamento, `SITUACAO` AS situacao
  FROM `${DB_PREFIX}_principal`.`locacao_faturloja`
 WHERE `PERC_FATUR` IS NULL OR `DATA_REFER` < '1900-01-02'
    OR `ANO_REF` <> YEAR(`DATA_REFER`) OR `MES_REF` <> MONTH(`DATA_REFER`);

-- Possíveis duplicidades em aberto (mesma locação, imóvel, data de referência e valor)
SELECT `LIG_ID_LOCACAO` AS locacao, `LIG_ID_IMOVEL` AS imovel, `DATA_REFER` AS data_refer, `VALOR_FATUR` AS faturamento,
       GROUP_CONCAT(`ID_CONTROLE`) AS lancamentos
  FROM `${DB_PREFIX}_principal`.`locacao_faturloja`
 WHERE `SITUACAO` = 'A'
 GROUP BY `LIG_ID_LOCACAO`, `LIG_ID_IMOVEL`, `TIPO_IMOVEL`, `DATA_REFER`, `VALOR_FATUR`
HAVING COUNT(*) > 1;

-- ==============================================================================
-- Imobiliária > Reajuste de aluguel: correção dos imóveis de locação alterados pelo erro antigo do reajuste definitivo
-- Tabela: ${DB_PREFIX}_principal.locacao_imoveis (valor da locação e último reajuste de cada imóvel do contrato)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- O erro (desktop, u_consultaReajusteAluguel.pas, corrigido em 16/11/2026): o reajuste definitivo atualizava
-- locacao_imoveis filtrando só pelo imóvel. O mesmo imóvel em outras locações (contratos antigos, inativos, e
-- contratos ativos repetidos) também recebia o valor reajustado, a data e o código do reajuste, sem que a locação
-- estivesse no reajuste. As parcelas dessas locações não foram alteradas (só as da locação do reajuste).
--
-- Como identificar: imóvel de locação com código de reajuste (LIG_ID_REAJUSTE > 0) sem movimento desse reajuste para
-- a mesma locação e o mesmo imóvel (mvto_reajustes). Na base de teste ingaempreendimentos: 1.670 imóveis (1.546 de
-- locações inativas, 109 de ativas e 15 com reajuste que não existe mais).
--
-- Como corrigir (cada imóvel volta ao que o próprio contrato teve):
--   a) com reajuste definitivo legítimo da locação (o último reajuste faturado com movimento definitivo da mesma
--      locação e do mesmo imóvel): valor = valor reajustado desse reajuste, último reajuste = valor anterior dele,
--      data = data do faturamento dele e código = o dele (549 imóveis na base de teste);
--   b) sem reajuste legítimo e com parcelas: valor = valor bruto da última parcela não cancelada da locação e do
--      imóvel (sem bruto: valor + desconto), sem último reajuste (valor 0, data 0000-00-00 e código 0) — como o
--      estorno do desktop deixa o imóvel que nunca foi reajustado (1.027 imóveis);
--   c) sem reajuste legítimo e sem parcelas: não há de onde tirar o valor certo; não são alterados e aparecem na
--      conferência do fim para análise (94 imóveis).
--
-- Antes guarda uma cópia da tabela (bkp_locacao_imoveis_20261116). Pode rodar mais de uma vez: o imóvel corrigido
-- passa a ter um reajuste com movimento da própria locação (ou código 0) e não é escolhido de novo.
--
-- Impacto no desktop: o valor da locação de cada imóvel volta a ser o do próprio contrato; o próximo reajuste dos
-- contratos ativos afetados parte do valor certo (antes partia do valor reajustado de outro contrato do imóvel).
-- Rode depois de script_reajuste_aluguel.sql.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Cópia da tabela ---------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`bkp_locacao_imoveis_20261116` AS SELECT * FROM `${DB_PREFIX}_principal`.`locacao_imoveis`;

-- 2. Imóveis alterados pelo erro e o valor certo de cada um -----------------------------------------------------

DROP TABLE IF EXISTS `${DB_PREFIX}_principal`.`tmp_correcao_reajuste_imoveis`;
CREATE TABLE `${DB_PREFIX}_principal`.`tmp_correcao_reajuste_imoveis` (
  `ID_CONTROLE` int(11) NOT NULL,
  `REAJUSTE_LEGITIMO` int(11) NULL,
  `VALOR_PARCELA` decimal(10,2) NULL,
  PRIMARY KEY (`ID_CONTROLE`)
) ENGINE=InnoDB;

INSERT INTO `${DB_PREFIX}_principal`.`tmp_correcao_reajuste_imoveis` (`ID_CONTROLE`, `REAJUSTE_LEGITIMO`, `VALOR_PARCELA`)
SELECT i.`ID_CONTROLE`,
       (SELECT MAX(r.`ID_REAJUSTE`)
          FROM `${DB_PREFIX}_principal`.`mvto_reajustes` m
          JOIN `${DB_PREFIX}_principal`.`reajuste_aluguel` r ON r.`ID_REAJUSTE` = m.`LIG_ID_REAJUSTE`
         WHERE r.`SITUACAO` = 'F' AND m.`DEFINITIVO` = 'S'
           AND m.`LIG_ID_LOCACAO` = i.`LIG_ID_LOCACAO` AND m.`LIG_ID_IMOVEL` = i.`LIG_ID_IMOVEL` AND m.`TIPO_IMOVEL` = i.`TIPO_IMOVEL`),
       (SELECT IF(p.`VALOR_BRUTO` > 0, p.`VALOR_BRUTO`, p.`VALOR` + p.`VALOR_DESCONTO`)
          FROM `${DB_PREFIX}_principal`.`locacao_parcelas` p
         WHERE p.`LIG_ID_LOCACAO` = i.`LIG_ID_LOCACAO` AND p.`LIG_ID_IMOVEL` = i.`LIG_ID_IMOVEL` AND p.`TIPO_IMOVEL` = i.`TIPO_IMOVEL`
           AND p.`SITUACAO` <> 'C'
         ORDER BY p.`PARCELA` DESC, p.`ID_CONTROLE` DESC LIMIT 1)
  FROM `${DB_PREFIX}_principal`.`locacao_imoveis` i
 WHERE i.`LIG_ID_REAJUSTE` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_reajustes` m
                    WHERE m.`LIG_ID_REAJUSTE` = i.`LIG_ID_REAJUSTE` AND m.`LIG_ID_LOCACAO` = i.`LIG_ID_LOCACAO`
                      AND m.`LIG_ID_IMOVEL` = i.`LIG_ID_IMOVEL` AND m.`TIPO_IMOVEL` = i.`TIPO_IMOVEL`);

-- 3. Correção ----------------------------------------------------------------------------------------------------

-- 3.a Com reajuste legítimo da própria locação
UPDATE `${DB_PREFIX}_principal`.`locacao_imoveis` i
  JOIN `${DB_PREFIX}_principal`.`tmp_correcao_reajuste_imoveis` t ON t.`ID_CONTROLE` = i.`ID_CONTROLE`
  JOIN `${DB_PREFIX}_principal`.`reajuste_aluguel` r ON r.`ID_REAJUSTE` = t.`REAJUSTE_LEGITIMO`
  JOIN `${DB_PREFIX}_principal`.`mvto_reajustes` m ON m.`LIG_ID_REAJUSTE` = r.`ID_REAJUSTE` AND m.`LIG_ID_LOCACAO` = i.`LIG_ID_LOCACAO`
                                                  AND m.`LIG_ID_IMOVEL` = i.`LIG_ID_IMOVEL` AND m.`TIPO_IMOVEL` = i.`TIPO_IMOVEL`
   SET i.`VALOR_LOCACAO` = m.`VALOR_REAJUSTADO`,
       i.`VALOR_ULTIMO_REAJUSTE` = m.`VALOR_ANTERIOR`,
       i.`DATA_ULTIMO_REAJUSTE` = COALESCE(r.`DATA_FATURAMENTO`, r.`DATA_ALTERACAO`),
       i.`LIG_ID_REAJUSTE` = r.`ID_REAJUSTE`;

-- 3.b Sem reajuste legítimo: valor da última parcela, sem último reajuste
UPDATE `${DB_PREFIX}_principal`.`locacao_imoveis` i
  JOIN `${DB_PREFIX}_principal`.`tmp_correcao_reajuste_imoveis` t ON t.`ID_CONTROLE` = i.`ID_CONTROLE`
   SET i.`VALOR_LOCACAO` = t.`VALOR_PARCELA`,
       i.`VALOR_ULTIMO_REAJUSTE` = 0,
       i.`DATA_ULTIMO_REAJUSTE` = '0000-00-00',
       i.`LIG_ID_REAJUSTE` = 0
 WHERE t.`REAJUSTE_LEGITIMO` IS NULL AND t.`VALOR_PARCELA` > 0;

-- 4. Conferência (só leitura) ------------------------------------------------------------------------------------

-- Resumo do que foi feito
SELECT CASE WHEN t.`REAJUSTE_LEGITIMO` IS NOT NULL THEN 'a) reajuste legitimo da locacao'
            WHEN t.`VALOR_PARCELA` > 0 THEN 'b) valor da ultima parcela'
            ELSE 'c) nao corrigido (sem reajuste nem parcela)' END AS correcao,
       COUNT(*) AS imoveis
  FROM `${DB_PREFIX}_principal`.`tmp_correcao_reajuste_imoveis` t
 GROUP BY 1;

-- Imóveis não corrigidos, para análise (valor atual e o que havia antes do script)
SELECT i.`ID_CONTROLE` AS controle, i.`LIG_ID_LOCACAO` AS locacao, l.`ATIVO` AS ativa, i.`LIG_ID_IMOVEL` AS imovel,
       i.`TIPO_IMOVEL` AS tipo, i.`VALOR_LOCACAO` AS valor, i.`VALOR_ULTIMO_REAJUSTE` AS ultimo_reajuste,
       i.`DATA_ULTIMO_REAJUSTE` AS data_ultimo, i.`LIG_ID_REAJUSTE` AS reajuste
  FROM `${DB_PREFIX}_principal`.`tmp_correcao_reajuste_imoveis` t
  JOIN `${DB_PREFIX}_principal`.`locacao_imoveis` i ON i.`ID_CONTROLE` = t.`ID_CONTROLE`
  LEFT JOIN `${DB_PREFIX}_principal`.`locacoes` l ON l.`ID_LOCACAO` = i.`LIG_ID_LOCACAO`
 WHERE t.`REAJUSTE_LEGITIMO` IS NULL AND NOT (t.`VALOR_PARCELA` > 0)
 ORDER BY i.`LIG_ID_LOCACAO`, i.`LIG_ID_IMOVEL`;

-- Esperado: só os imóveis do item c (não corrigidos)
SELECT COUNT(*) AS imoveis_com_reajuste_de_outra_locacao
  FROM `${DB_PREFIX}_principal`.`locacao_imoveis` i
 WHERE i.`LIG_ID_REAJUSTE` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`mvto_reajustes` m
                    WHERE m.`LIG_ID_REAJUSTE` = i.`LIG_ID_REAJUSTE` AND m.`LIG_ID_LOCACAO` = i.`LIG_ID_LOCACAO`
                      AND m.`LIG_ID_IMOVEL` = i.`LIG_ID_IMOVEL` AND m.`TIPO_IMOVEL` = i.`TIPO_IMOVEL`);

DROP TABLE IF EXISTS `${DB_PREFIX}_principal`.`tmp_correcao_reajuste_imoveis`;

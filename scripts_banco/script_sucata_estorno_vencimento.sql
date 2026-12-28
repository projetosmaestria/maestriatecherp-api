-- ==============================================================================
-- Controle de Sucata: vencimento dos lançamentos de estorno (cancelamento de faturamento) — chamado 52350
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Ao cancelar a nota, o desktop gravava o lançamento inverso (OBSERVACAO = 'ESTORNO/CANCELAMENTO DE FATURAMENTO') sem
-- vencimento. No relatório e na consulta por vencimento, o estorno ficava longe do lançamento de origem (ou fora do
-- período) e os valores não se anulavam. O desktop passou a copiar o vencimento da origem, e este script acerta os
-- estornos já gravados:
--   principal.lancamento_sucata.DATA_VENCIMENTO_ORIGINAL e DATA_VENCIMENTO_ALTERADO do estorno recebem os do
--   lançamento de origem (o primeiro lançamento da mesma nota que não é estorno, de movimento contrário).
-- Só muda estorno com o vencimento vazio (nulo ou data zerada) e cuja origem tem vencimento. Nenhuma linha é
-- incluída nem excluída, e a estrutura não muda.
--
-- Impacto no SAX desktop: o estorno passa a aparecer junto do lançamento de origem na ordem por vencimento e entra
-- no período filtrado por vencimento (o saldo do período passa a considerar o estorno).
-- Backup antes: CREATE TABLE bkp_lancamento_sucata_<AAAAMMDD> AS SELECT ID, DATA_VENCIMENTO_ORIGINAL,
-- DATA_VENCIMENTO_ALTERADO FROM lancamento_sucata WHERE OBSERVACAO = 'ESTORNO/CANCELAMENTO DE FATURAMENTO';
-- Pode ser executado mais de uma vez.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

UPDATE `${DB_PREFIX}_principal`.`lancamento_sucata` e
  INNER JOIN (SELECT x.`FATURAMENTO_ID`, MIN(x.`ID`) AS `ID`
                FROM `${DB_PREFIX}_principal`.`lancamento_sucata` x
               WHERE x.`FATURAMENTO_ID` > 0 AND x.`TIPO_DOCUMENTO` = 'FATURAMENTO'
                 AND COALESCE(x.`OBSERVACAO`, '') <> 'ESTORNO/CANCELAMENTO DE FATURAMENTO'
               GROUP BY x.`FATURAMENTO_ID`) p ON p.`FATURAMENTO_ID` = e.`FATURAMENTO_ID`
  INNER JOIN `${DB_PREFIX}_principal`.`lancamento_sucata` o ON o.`ID` = p.`ID`
   SET e.`DATA_VENCIMENTO_ORIGINAL` = COALESCE(o.`DATA_VENCIMENTO_ORIGINAL`, o.`DATA_VENCIMENTO_ALTERADO`),
       e.`DATA_VENCIMENTO_ALTERADO` = o.`DATA_VENCIMENTO_ALTERADO`
 WHERE e.`TIPO_DOCUMENTO` = 'FATURAMENTO'
   AND e.`OBSERVACAO` = 'ESTORNO/CANCELAMENTO DE FATURAMENTO'
   AND e.`TIPO_MOVIMENTO` <> o.`TIPO_MOVIMENTO`
   AND (e.`DATA_VENCIMENTO_ALTERADO` IS NULL OR e.`DATA_VENCIMENTO_ALTERADO` < '1900-01-01')
   AND o.`DATA_VENCIMENTO_ALTERADO` >= '1900-01-01';

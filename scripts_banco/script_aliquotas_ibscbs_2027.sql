-- ==============================================================================
-- Alíquotas de 2027 do IBS e da CBS nas regras (Melhoria interna, sem chamado, 24/12/2026)
-- Tabela: ${DB_PREFIX}_principal.regra_ibscbs — Banco alvo: MySQL 5.6+
--
-- Desde 01/01/2027 a nota leva IBS 0,05% estadual + 0,05% municipal e CBS 10,4%, mesmo com a cobrança adiada para
-- 01/03/2027. A SEFAZ confere pelo ano de emissão: a alíquota de 2026 numa nota de 2027 é rejeitada (1026, 1036 e 1037),
-- e a de 2027 numa nota de 2026 também.
--
--   1. copia para regra_ibscbs_2026 as regras que vão mudar
--   2. troca 0,1 / 0 / 0,9 por 0,05 / 0,05 / 10,4 e recalcula a alíquota efetiva; redução, diferimento, CST e o resto
--      ficam como estão. Regra com outra alíquota não muda
--   3. o mesmo na tributação regular
--   4. conferência (só SELECT): regras com alíquota que não é a de 2027, para olhar uma a uma
--
-- QUANDO RODAR: depois da última nota de 2026 e antes da primeira de 2027. Antes de 01/01/2027 os comandos não mudam
-- nada (trava CURDATE()). NÃO gravar na versao_script_sax antes de 01/01/2027: o desktop aplica cada versão uma vez só,
-- e a base que a recebesse em dezembro ficaria sem a troca.
-- Impacto no desktop: nenhum na estrutura; as notas e os pedidos novos saem com as alíquotas de 2027.
-- Reexecutável: a segunda vez não acha mais nada para trocar.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 1. Cópia das regras que vão mudar
CREATE TABLE IF NOT EXISTS `regra_ibscbs_2026` LIKE `regra_ibscbs`;
INSERT IGNORE INTO `regra_ibscbs_2026`
SELECT * FROM `regra_ibscbs`
 WHERE CURDATE() >= '2027-01-01'
   AND ((ALIQUOTA_IBS_ESTADUAL = 0.10 AND ALIQUOTA_IBS_MUNICIPAL = 0 AND ALIQUOTA_CBS = 0.90)
     OR (ALIQUOTA_IBS_ESTADUAL_REGULAR = 0.10 AND ALIQUOTA_IBS_MUNICIPAL_REGULAR = 0 AND ALIQUOTA_CBS_REGULAR = 0.90));

-- 2. Alíquotas da regra
UPDATE `regra_ibscbs`
   SET ALIQUOTA_IBS_ESTADUAL = 0.05, ALIQUOTA_IBS_MUNICIPAL = 0.05, ALIQUOTA_CBS = 10.40,
       ALIQUOTA_EFETIVA_IBS_ESTADUAL = ROUND(0.05 * (1 - REDUCAO_ALIQUOTA_IBS_ESTADUAL / 100), 2),
       ALIQUOTA_EFETIVA_IBS_MUNICIPAL = ROUND(0.05 * (1 - REDUCAO_ALIQUOTA_IBS_MUNICIPAL / 100), 2),
       ALIQUOTA_EFETIVA_CBS = ROUND(10.40 * (1 - REDUCAO_ALIQUOTA_CBS / 100), 2),
       DATA_RECADASTRO = NOW()
 WHERE ALIQUOTA_IBS_ESTADUAL = 0.10 AND ALIQUOTA_IBS_MUNICIPAL = 0 AND ALIQUOTA_CBS = 0.90 AND CURDATE() >= '2027-01-01';

-- 3. Tributação regular
UPDATE `regra_ibscbs`
   SET ALIQUOTA_IBS_ESTADUAL_REGULAR = 0.05, ALIQUOTA_IBS_MUNICIPAL_REGULAR = 0.05, ALIQUOTA_CBS_REGULAR = 10.40, DATA_RECADASTRO = NOW()
 WHERE ALIQUOTA_IBS_ESTADUAL_REGULAR = 0.10 AND ALIQUOTA_IBS_MUNICIPAL_REGULAR = 0 AND ALIQUOTA_CBS_REGULAR = 0.90 AND CURDATE() >= '2027-01-01';

-- 4. Conferência: regras com alíquota diferente da de 2027
SELECT ID, DESCRICAO, SITUACAO_TRIBUTARIA_ID, ALIQUOTA_IBS_ESTADUAL, ALIQUOTA_IBS_MUNICIPAL, ALIQUOTA_CBS
  FROM `regra_ibscbs`
 WHERE NOT (ALIQUOTA_IBS_ESTADUAL = 0.05 AND ALIQUOTA_IBS_MUNICIPAL = 0.05 AND ALIQUOTA_CBS = 10.40)
   AND (ALIQUOTA_IBS_ESTADUAL <> 0 OR ALIQUOTA_IBS_MUNICIPAL <> 0 OR ALIQUOTA_CBS <> 0);

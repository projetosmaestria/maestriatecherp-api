-- =====================================================================================================================
-- Cenários de previsão / teto de gastos: chave FK_PLANO_FINANCEIRO de principal.cenario_previsao presa numa cópia
-- renomeada do plano financeiro (_plano_financeiro), em vez de principal.plano_financeiro.
--
-- Efeito do problema: no desktop, incluir um cenário (u_cadastrocenario.pas) grava uma previsão para cada plano
-- financeiro ativo; qualquer plano criado depois da cópia não existe em _plano_financeiro e a inclusão falha. No SAX
-- Web, o teto de gastos (services/financeiro/teto_gastos.js) lê essas previsões.
--
-- O que faz (reexecutável; ${DB_PREFIX} = prefixo do cliente):
--   1. tira a chave FK_PLANO_FINANCEIRO (seja para qual tabela apontar);
--   2. ID_CONTA passa a aceitar nulo (padrão 0 mantido; o desktop sempre grava o código do plano, nunca 0);
--   3. copia para cenario_previsao_bkp_fk_plano as previsões cujo plano não existe em plano_financeiro (órfãos);
--   4. esses órfãos recebem ID_CONTA = NULL (nada é apagado);
--   5. recria FK_PLANO_FINANCEIRO apontando para plano_financeiro(CODIGO), ON DELETE/UPDATE RESTRICT (como era).
-- Não mexe em _plano_financeiro (a cópia fica como está).
-- =====================================================================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Chave atual (presa na cópia)
ALTER TABLE `cenario_previsao` DROP FOREIGN KEY `FK_PLANO_FINANCEIRO`;

-- 2. Coluna aceita nulo para os órfãos
ALTER TABLE `cenario_previsao` MODIFY `ID_CONTA` INT(10) NULL DEFAULT '0' COMMENT 'Codigo ID da tabela plano de contas';

-- 3. Cópia das previsões que vão mudar
CREATE TABLE IF NOT EXISTS `cenario_previsao_bkp_fk_plano` LIKE `cenario_previsao`;
INSERT IGNORE INTO `cenario_previsao_bkp_fk_plano`
SELECT cp.* FROM `cenario_previsao` cp
  LEFT JOIN `plano_financeiro` p ON p.`CODIGO` = cp.`ID_CONTA`
 WHERE cp.`ID_CONTA` IS NOT NULL AND p.`CODIGO` IS NULL;

-- 4. Órfãos viram NULL
UPDATE `cenario_previsao` cp
  LEFT JOIN `plano_financeiro` p ON p.`CODIGO` = cp.`ID_CONTA`
   SET cp.`ID_CONTA` = NULL
 WHERE cp.`ID_CONTA` IS NOT NULL AND p.`CODIGO` IS NULL;

-- 5. Chave de volta para o plano financeiro atual
ALTER TABLE `cenario_previsao` ADD CONSTRAINT `FK_PLANO_FINANCEIRO` FOREIGN KEY (`ID_CONTA`)
  REFERENCES `plano_financeiro` (`CODIGO`) ON DELETE RESTRICT ON UPDATE RESTRICT;

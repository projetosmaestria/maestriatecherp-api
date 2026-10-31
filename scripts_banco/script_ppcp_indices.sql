-- ==============================================================================
-- PPCP no SAX Web: índices nas tabelas de produção usadas pelas telas novas
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Só acrescenta índices (nenhuma coluna, chave primária ou dado é alterado): ajuste_empenho e ped_prod
-- não têm índice nenhum e são lidas pela OP; itemoperacao é lida pelo roteiro; producoes é filtrada por
-- empresa, usuário, situação e início. Não cria chave estrangeira (o desktop grava 0 para "sem vínculo").
-- Sem efeito no SAX desktop além de consultas mais rápidas. Executar uma vez por cliente; rodar de novo
-- dá erro de índice duplicado (Duplicate key name), que pode ser ignorado.
-- ==============================================================================

USE `${DB_PREFIX}_producao`;

ALTER TABLE `${DB_PREFIX}_producao`.`ajuste_empenho`
  ADD INDEX `IDX_AJUSTE_PRODUCAO` (`PRODUCAO`),
  ADD INDEX `IDX_AJUSTE_PRODUTO` (`PRODUTO`);

ALTER TABLE `${DB_PREFIX}_producao`.`ped_prod`
  ADD INDEX `IDX_PED_PROD_PRODUCAO` (`PRODUCAO`),
  ADD INDEX `IDX_PED_PROD_PEDIDO` (`PEDIDO`);

ALTER TABLE `${DB_PREFIX}_producao`.`itemoperacao`
  ADD INDEX `IDX_ITEMOPERACAO_OPERACAO` (`OPERACAO`, `SEQUENCIA`);

ALTER TABLE `${DB_PREFIX}_producao`.`producoes`
  ADD INDEX `IDX_PRODUCOES_FILIAL` (`FILIAL`),
  ADD INDEX `IDX_PRODUCOES_USUARIO` (`PRODUCAO_USUARIO_ID`),
  ADD INDEX `IDX_PRODUCOES_SITUACAO_INICIO` (`SITUACAO`, `INICIO`);

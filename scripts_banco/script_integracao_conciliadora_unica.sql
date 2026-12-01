-- ==============================================================================
-- Conciliadora: uma configuração de integração por empresa
-- Tabela: integracao_conciliadora (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente. Se houver mais de uma linha para a mesma
-- empresa, mantém a de menor ID (a que o SAX Web e o desktop já usavam: o
-- primeiro registro da empresa) e remove as demais antes de criar a chave única.
-- A chave estrangeira para empresas (ON DELETE CASCADE) continua como está.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

DELETE i1 FROM `${DB_PREFIX}_principal`.`integracao_conciliadora` i1
  JOIN `${DB_PREFIX}_principal`.`integracao_conciliadora` i2
    ON i2.`EMPRESA_ID` = i1.`EMPRESA_ID`
   AND i2.`ID` < i1.`ID`;

ALTER TABLE `${DB_PREFIX}_principal`.`integracao_conciliadora`
  ADD UNIQUE KEY `UNQ_INTEGRACAO_CONCILIADORA_EMPRESA` (`EMPRESA_ID`);

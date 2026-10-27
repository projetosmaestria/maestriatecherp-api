-- ==============================================================================
-- Integridade das tabelas de vínculo do cadastro de fornecedores
-- Tabelas: for_prazoporestado (${DB_PREFIX}_principal),
--          fornecedor_marketplaces_ids e transportadora_mercos (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente. Antes de criar as chaves, o script remove
-- registros órfãos (fornecedor inexistente) e repetidos (mantém o de maior ID).
-- Os campos de vínculo dentro de cad_forn NÃO recebem chave estrangeira: o SAX
-- desktop grava 0 para "sem vínculo"; a API valida os códigos ao gravar.
-- ==============================================================================

-- 1. Prazo de entrega por estado ------------------------------------------------
-- Um prazo por fornecedor + estado + capital/interior; excluído junto com o fornecedor.

USE `${DB_PREFIX}_principal`;

UPDATE `${DB_PREFIX}_principal`.`for_prazoporestado`
   SET `CAPITAL_INTERIOR` = 'INTERIOR'
 WHERE `CAPITAL_INTERIOR` IS NULL;

DELETE p1 FROM `${DB_PREFIX}_principal`.`for_prazoporestado` p1
  JOIN `${DB_PREFIX}_principal`.`for_prazoporestado` p2
    ON p2.`LIG_ID_FORNECEDOR` = p1.`LIG_ID_FORNECEDOR`
   AND p2.`ESTADO` = p1.`ESTADO`
   AND p2.`CAPITAL_INTERIOR` = p1.`CAPITAL_INTERIOR`
   AND p2.`ID` > p1.`ID`;

ALTER TABLE `${DB_PREFIX}_principal`.`for_prazoporestado`
  DROP FOREIGN KEY `fk_prazo_fornec`;

ALTER TABLE `${DB_PREFIX}_principal`.`for_prazoporestado`
  MODIFY `CAPITAL_INTERIOR` ENUM('CAPITAL','INTERIOR') NOT NULL DEFAULT 'INTERIOR',
  ADD UNIQUE KEY `UNQ_PRAZO_FORNEC_ESTADO` (`LIG_ID_FORNECEDOR`, `ESTADO`, `CAPITAL_INTERIOR`),
  ADD CONSTRAINT `fk_prazo_fornec` FOREIGN KEY (`LIG_ID_FORNECEDOR`)
      REFERENCES `${DB_PREFIX}_publico`.`cad_forn` (`CODIGO`) ON DELETE CASCADE;

-- 2. IDs do fornecedor nos marketplaces -----------------------------------------
-- Sem repetir o mesmo ID no mesmo marketplace; excluídos junto com o fornecedor.

USE `${DB_PREFIX}_publico`;

DELETE m FROM `${DB_PREFIX}_publico`.`fornecedor_marketplaces_ids` m
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` f WHERE f.`CODIGO` = m.`FORNECEDOR_ID`);

DELETE m1 FROM `${DB_PREFIX}_publico`.`fornecedor_marketplaces_ids` m1
  JOIN `${DB_PREFIX}_publico`.`fornecedor_marketplaces_ids` m2
    ON m2.`FORNECEDOR_ID` = m1.`FORNECEDOR_ID`
   AND m2.`MARKETPLACE` = m1.`MARKETPLACE`
   AND m2.`MARKETPLACE_ID` = m1.`MARKETPLACE_ID`
   AND m2.`ID` > m1.`ID`;

ALTER TABLE `${DB_PREFIX}_publico`.`fornecedor_marketplaces_ids`
  ADD UNIQUE KEY `UNQ_FORNECEDOR_MARKETPLACE` (`FORNECEDOR_ID`, `MARKETPLACE`, `MARKETPLACE_ID`),
  ADD CONSTRAINT `FK_FORNECEDOR_MARKETPLACE_FORN` FOREIGN KEY (`FORNECEDOR_ID`)
      REFERENCES `${DB_PREFIX}_publico`.`cad_forn` (`CODIGO`) ON DELETE CASCADE;

-- 3. IDs da transportadora no Mercos --------------------------------------------
-- A tabela não tinha chave primária nem índice por fornecedor.
-- Um ID por fornecedor + filial; excluídos junto com o fornecedor.

DELETE t FROM `${DB_PREFIX}_publico`.`transportadora_mercos` t
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` f WHERE f.`CODIGO` = t.`FORNECEDOR_ID`);

UPDATE `${DB_PREFIX}_publico`.`transportadora_mercos`
   SET `FILIAL` = 0
 WHERE `FILIAL` IS NULL;

DELETE t1 FROM `${DB_PREFIX}_publico`.`transportadora_mercos` t1
  JOIN `${DB_PREFIX}_publico`.`transportadora_mercos` t2
    ON t2.`FORNECEDOR_ID` = t1.`FORNECEDOR_ID`
   AND t2.`FILIAL` = t1.`FILIAL`
   AND t2.`ID` > t1.`ID`;

ALTER TABLE `${DB_PREFIX}_publico`.`transportadora_mercos`
  MODIFY `FILIAL` INT(10) NOT NULL DEFAULT 0,
  ADD PRIMARY KEY (`ID`),
  DROP KEY `ID`,
  ADD UNIQUE KEY `UNQ_TRANSPORTADORA_MERCOS_FILIAL` (`FORNECEDOR_ID`, `FILIAL`),
  ADD CONSTRAINT `FK_TRANSPORTADORA_MERCOS_FORN` FOREIGN KEY (`FORNECEDOR_ID`)
      REFERENCES `${DB_PREFIX}_publico`.`cad_forn` (`CODIGO`) ON DELETE CASCADE;

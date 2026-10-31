-- ==============================================================================
-- Motoristas, Caixas/Carrinhos e Marcas de veículos (telas refeitas no SAX Web)
-- Tabelas: permissoes_funcoes, permissoes_item, motorista_veiculo (${DB_PREFIX}_principal),
--          cad_motorista (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente (as inclusões de permissão ignoram o que já existe).
--
-- Permissões do SAX Web usam a faixa reservada a partir de 1000, para não colidir com os
-- códigos do SAX desktop (que vão até 718):
--   1000 - Motoristas          (Cadastros > Veículos)
--   1001 - Caixas / Carrinhos  (Separação de Pedido)
-- ==============================================================================

SET NAMES utf8;

-- 1. Catálogo de permissões --------------------------------------------------
-- ITEM_CODIGO passa de 3 para 4 caracteres para comportar a faixa 1000+.
-- permissoes.OPCOES (char 7) já comporta "1000.01".

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Itens da árvore: cada um ao lado de um item do desktop no mesmo menu
-- (008 - Modelos, em Cadastros > Veículos; 714 - Separação de Pedido), com o mesmo recuo do nome.
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1000 - Motoristas'), '1000', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '008' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1000')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1001 - Caixas / Carrinhos'), '1001', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '714' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1001')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1000', 'Motoristas', 'Consultar', '01', '1000.01', NULL),
  (0, '1000', 'Motoristas', 'Novo', '02', '1000.02', NULL),
  (0, '1000', 'Motoristas', 'Alterar', '03', '1000.03', NULL),
  (0, '1000', 'Motoristas', 'Excluir', '04', '1000.04', NULL),
  (0, '1000', 'Motoristas', 'Relatórios', '05', '1000.05', NULL),
  (0, '1001', 'Caixas / Carrinhos', 'Consultar', '01', '1001.01', NULL),
  (0, '1001', 'Caixas / Carrinhos', 'Novo', '02', '1001.02', NULL),
  (0, '1001', 'Caixas / Carrinhos', 'Alterar', '03', '1001.03', NULL),
  (0, '1001', 'Caixas / Carrinhos', 'Excluir', '04', '1001.04', NULL),
  (0, '1001', 'Caixas / Carrinhos', 'Relatórios', '05', '1001.05', NULL),
  (0, '1001', 'Caixas / Carrinhos', 'Histórico de uso', '06', '1001.06', NULL);

-- 2. Veículos do motorista ----------------------------------------------------
-- Sem repetir o mesmo veículo no mesmo motorista; vínculos excluídos junto com o
-- motorista ou com o veículo (antes ficavam órfãos).

DELETE mv FROM `${DB_PREFIX}_principal`.`motorista_veiculo` mv
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_motorista` m WHERE m.`ID` = mv.`MOTORISTA_ID`)
    OR NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_veic` v WHERE v.`CODIGO` = mv.`VEICULO_ID`);

DELETE m1 FROM `${DB_PREFIX}_principal`.`motorista_veiculo` m1
  JOIN `${DB_PREFIX}_principal`.`motorista_veiculo` m2
    ON m2.`MOTORISTA_ID` = m1.`MOTORISTA_ID`
   AND m2.`VEICULO_ID` = m1.`VEICULO_ID`
   AND m2.`ID` > m1.`ID`;

ALTER TABLE `${DB_PREFIX}_principal`.`motorista_veiculo`
  ADD UNIQUE KEY `UNQ_MOTORISTA_VEICULO` (`MOTORISTA_ID`, `VEICULO_ID`),
  ADD CONSTRAINT `FK_MOTORISTA_VEICULO_MOTORISTA` FOREIGN KEY (`MOTORISTA_ID`)
      REFERENCES `${DB_PREFIX}_publico`.`cad_motorista` (`ID`) ON DELETE CASCADE,
  ADD CONSTRAINT `FK_MOTORISTA_VEICULO_VEICULO` FOREIGN KEY (`VEICULO_ID`)
      REFERENCES `${DB_PREFIX}_publico`.`cad_veic` (`CODIGO`) ON DELETE CASCADE;

-- 3. Busca de motoristas -------------------------------------------------------

USE `${DB_PREFIX}_publico`;

ALTER TABLE `${DB_PREFIX}_publico`.`cad_motorista`
  ADD INDEX `IDX_MOTORISTA_NOME` (`NOME`),
  ADD INDEX `IDX_MOTORISTA_CPF` (`CPF`);

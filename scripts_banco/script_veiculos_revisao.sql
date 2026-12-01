-- ==============================================================================
-- Revisão do banco de Cadastros > Veículos, Marcas e Modelos de veículos (SAX Web, 19/11/2026)
-- Tabelas (${DB_PREFIX}_publico): cad_veic, cad_marc, cad_mode, obs_vei (histórico do veículo),
--          ordem_servico e ordem_servico_item (ordens de serviço do veículo); cad_prod.VEICULO_ID
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: índices conferidos em information_schema; os MODIFY e os UPDATE podem rodar de novo.
--
-- 1. Índices nas colunas de vínculo usadas pelas ordens de serviço, pelo histórico (contratos do veículo) e pela
--    conferência de uso antes de excluir um veículo (não havia índice nelas).
-- 2. Vínculos órfãos (código que não existe mais no cadastro de origem) passam a NULL — nunca são excluídos. As
--    colunas NOT NULL passam a aceitar nulo, mantendo o padrão 0 que o desktop grava para "sem vínculo".
--    Sem chave estrangeira nesses campos (o desktop grava 0); a API confere os códigos ao gravar.
-- Não cria unicidade de placa nem de descrição de marca/modelo: o desktop aceita placa em branco quando há frota e
-- não confere descrição repetida; a API do SAX Web confere (sem diferenciar maiúsculas de minúsculas).
-- Impacto no desktop: nenhum na tela; um vínculo NULL é lido como 0 (sem vínculo), igual ao que já aparecia.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

-- 1. Índices --------------------------------------------------------------------

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'ordem_servico' AND INDEX_NAME = 'IDX_OS_EQUIPAMENTO') = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`ordem_servico` ADD INDEX `IDX_OS_EQUIPAMENTO` (`EQUIPAMENTO_ID`, `DATA_ORDEM`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'ordem_servico_item' AND INDEX_NAME = 'IDX_OSI_ORDEM') = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`ordem_servico_item` ADD INDEX `IDX_OSI_ORDEM` (`ORDEM_SERVICO_ID`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND INDEX_NAME = 'IDX_PROD_VEICULO') = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` ADD INDEX `IDX_PROD_VEICULO` (`VEICULO_ID`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Colunas de vínculo aceitam nulo (para os órfãos) -----------------------------

ALTER TABLE `${DB_PREFIX}_publico`.`cad_veic`
  MODIFY `CLIENTE` INT(10) NULL DEFAULT '0',
  MODIFY `MARCA` INT(10) NULL DEFAULT '0',
  MODIFY `MODELO` INT(10) NULL DEFAULT '0',
  MODIFY `TRANSPORTADORA` INT(10) NULL DEFAULT '0',
  MODIFY `ULT_MECANICO` INT(10) NULL DEFAULT '0',
  MODIFY `ULT_MECANICO_REV` INT(10) NULL DEFAULT '0';

ALTER TABLE `${DB_PREFIX}_publico`.`cad_mode`
  MODIFY `MARCA` INT(10) NULL DEFAULT '0';

ALTER TABLE `${DB_PREFIX}_publico`.`obs_vei`
  MODIFY `USUARIO` INT(10) NULL DEFAULT '0';

ALTER TABLE `${DB_PREFIX}_publico`.`ordem_servico`
  MODIFY `EQUIPAMENTO_ID` INT(10) NULL DEFAULT '0';

ALTER TABLE `${DB_PREFIX}_publico`.`ordem_servico_item`
  MODIFY `ORDEM_SERVICO_ID` INT(10) NULL DEFAULT '0',
  MODIFY `PRODUTO_ID` INT(10) NULL DEFAULT '0',
  MODIFY `SERVICO_ID` INT(10) NULL DEFAULT '0',
  MODIFY `MECANICO_ID` INT(10) NULL DEFAULT '0',
  MODIFY `FORNECEDOR_ID` INT(10) NULL DEFAULT '0';

-- 3. Órfãos viram NULL ---------------------------------------------------------

UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`CLIENTE` = NULL
 WHERE v.`CLIENTE` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` x WHERE x.`CODIGO` = v.`CLIENTE`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`MARCA` = NULL
 WHERE v.`MARCA` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_marc` x WHERE x.`CODIGO` = v.`MARCA`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`MODELO` = NULL
 WHERE v.`MODELO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_mode` x WHERE x.`CODIGO` = v.`MODELO`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`TRANSPORTADORA` = NULL
 WHERE v.`TRANSPORTADORA` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` x WHERE x.`CODIGO` = v.`TRANSPORTADORA`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`VEICULO_PROPRIETARIO_ID` = NULL
 WHERE v.`VEICULO_PROPRIETARIO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` x WHERE x.`CODIGO` = v.`VEICULO_PROPRIETARIO_ID`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`REBOQUE_PROPRIETARIO_ID` = NULL
 WHERE v.`REBOQUE_PROPRIETARIO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` x WHERE x.`CODIGO` = v.`REBOQUE_PROPRIETARIO_ID`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`ULT_MECANICO` = NULL
 WHERE v.`ULT_MECANICO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` x WHERE x.`CODIGO` = v.`ULT_MECANICO`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`ULT_MECANICO_REV` = NULL
 WHERE v.`ULT_MECANICO_REV` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` x WHERE x.`CODIGO` = v.`ULT_MECANICO_REV`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`TIPO_VEICULO_ID` = NULL
 WHERE v.`TIPO_VEICULO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_tipoveiculo` x WHERE x.`ID` = v.`TIPO_VEICULO_ID`);
UPDATE `${DB_PREFIX}_publico`.`cad_veic` v SET v.`DEVICE_ID` = NULL
 WHERE v.`DEVICE_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`device` x WHERE x.`ID` = v.`DEVICE_ID`);

UPDATE `${DB_PREFIX}_publico`.`cad_mode` m SET m.`MARCA` = NULL
 WHERE m.`MARCA` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_marc` x WHERE x.`CODIGO` = m.`MARCA`);

UPDATE `${DB_PREFIX}_publico`.`obs_vei` o SET o.`USUARIO` = NULL
 WHERE o.`USUARIO` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` x WHERE x.`CODIGO` = o.`USUARIO`);
UPDATE `${DB_PREFIX}_publico`.`obs_vei` o SET o.`CONTRATO_ID` = NULL
 WHERE o.`CONTRATO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`cad_orca` x WHERE x.`CODIGO` = o.`CONTRATO_ID`);

UPDATE `${DB_PREFIX}_publico`.`ordem_servico` o SET o.`EQUIPAMENTO_ID` = NULL
 WHERE o.`EQUIPAMENTO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_veic` x WHERE x.`CODIGO` = o.`EQUIPAMENTO_ID`);

UPDATE `${DB_PREFIX}_publico`.`ordem_servico_item` i SET i.`ORDEM_SERVICO_ID` = NULL
 WHERE i.`ORDEM_SERVICO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`ordem_servico` x WHERE x.`ID` = i.`ORDEM_SERVICO_ID`);
UPDATE `${DB_PREFIX}_publico`.`ordem_servico_item` i SET i.`PRODUTO_ID` = NULL
 WHERE i.`PRODUTO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` x WHERE x.`CODIGO` = i.`PRODUTO_ID`);
UPDATE `${DB_PREFIX}_publico`.`ordem_servico_item` i SET i.`SERVICO_ID` = NULL
 WHERE i.`SERVICO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_serv` x WHERE x.`CODIGO` = i.`SERVICO_ID`);
UPDATE `${DB_PREFIX}_publico`.`ordem_servico_item` i SET i.`MECANICO_ID` = NULL
 WHERE i.`MECANICO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_vend` x WHERE x.`CODIGO` = i.`MECANICO_ID`);
UPDATE `${DB_PREFIX}_publico`.`ordem_servico_item` i SET i.`FORNECEDOR_ID` = NULL
 WHERE i.`FORNECEDOR_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_forn` x WHERE x.`CODIGO` = i.`FORNECEDOR_ID`);

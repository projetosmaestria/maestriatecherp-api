-- ==============================================================================
-- Revisão do banco das listas do cadastro de clientes no SAX Web (28/11/2026)
-- Sócios, avalistas, especialidades, descontos por produto, inscrições estaduais e municipais adicionais e
-- transação/série por empresa (desktop _Shared/CADCLIENTES.pas; API controllers/geral/cliente_complemento.js).
-- Tabelas: ${DB_PREFIX}_publico.cli_socios, cli_aval, cliente_especialidade, desc_prod, multiplas_inscricoes,
--          inscricoes_cmc e ${DB_PREFIX}_principal.cliente_transacoes_series
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: índices conferidos em information_schema pela primeira coluna; os MODIFY e os UPDATE podem rodar de novo.
--
-- 1. Índices nas colunas de vínculo com o cliente que não tinham índice: multiplas_inscricoes (TIPO, TIPO_ID),
--    inscricoes_cmc (CLIENTE_ID) e cliente_transacoes_series (CLIENTE_ID, FILIAL). cli_socios, cli_aval e desc_prod
--    já têm a chave única (CLIENTE, ...); cliente_especialidade já tem a chave estrangeira com índice.
-- 2. Vínculos órfãos (cliente que não existe mais) passam a NULL — nunca são excluídos. As colunas NOT NULL passam a
--    aceitar nulo, mantendo o padrão 0. Só nas tabelas sem chave estrangeira: cli_socios, desc_prod, inscricoes_cmc,
--    multiplas_inscricoes (só as linhas TIPO = 'CLIENTE') e cliente_transacoes_series. cli_aval (chave estrangeira sem
--    cascata) e cliente_especialidade (com cascata) não têm órfãos.
-- Impacto no desktop: nenhum na tela; um vínculo NULL não aparece em nenhum cliente, como o órfão já não aparecia.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

-- 1. Índices (publico) -----------------------------------------------------------

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'multiplas_inscricoes' AND COLUMN_NAME = 'TIPO' AND SEQ_IN_INDEX = 1) = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`multiplas_inscricoes` ADD INDEX `IDX_MULT_INSCR_TIPO` (`TIPO`, `TIPO_ID`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'inscricoes_cmc' AND COLUMN_NAME = 'CLIENTE_ID' AND SEQ_IN_INDEX = 1) = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`inscricoes_cmc` ADD INDEX `IDX_INSCR_CMC_CLIENTE` (`CLIENTE_ID`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- 2. Colunas de vínculo aceitam nulo (para os órfãos) -----------------------------

ALTER TABLE `${DB_PREFIX}_publico`.`cli_socios` MODIFY `CLIENTE` INT(10) NULL DEFAULT '0';
ALTER TABLE `${DB_PREFIX}_publico`.`desc_prod` MODIFY `CLIENTE` INT(10) NULL DEFAULT '0';
ALTER TABLE `${DB_PREFIX}_publico`.`inscricoes_cmc` MODIFY `CLIENTE_ID` INT(10) NULL DEFAULT '0';
ALTER TABLE `${DB_PREFIX}_publico`.`multiplas_inscricoes` MODIFY `TIPO_ID` INT(10) NULL DEFAULT '0';

-- 3. Órfãos viram NULL (publico) ---------------------------------------------------

UPDATE `${DB_PREFIX}_publico`.`cli_socios` s SET s.`CLIENTE` = NULL
 WHERE s.`CLIENTE` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` x WHERE x.`CODIGO` = s.`CLIENTE`);
UPDATE `${DB_PREFIX}_publico`.`desc_prod` d SET d.`CLIENTE` = NULL
 WHERE d.`CLIENTE` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` x WHERE x.`CODIGO` = d.`CLIENTE`);
UPDATE `${DB_PREFIX}_publico`.`inscricoes_cmc` i SET i.`CLIENTE_ID` = NULL
 WHERE i.`CLIENTE_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` x WHERE x.`CODIGO` = i.`CLIENTE_ID`);
UPDATE `${DB_PREFIX}_publico`.`multiplas_inscricoes` m SET m.`TIPO_ID` = NULL
 WHERE m.`TIPO` = 'CLIENTE' AND m.`TIPO_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` x WHERE x.`CODIGO` = m.`TIPO_ID`);

USE `${DB_PREFIX}_principal`;

-- 4. Índice e órfãos (principal) ---------------------------------------------------

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cliente_transacoes_series' AND COLUMN_NAME = 'CLIENTE_ID' AND SEQ_IN_INDEX = 1) = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cliente_transacoes_series` ADD INDEX `IDX_CTS_CLIENTE` (`CLIENTE_ID`, `FILIAL`)', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- CLIENTE_ID já aceita nulo (padrão 0)
UPDATE `${DB_PREFIX}_principal`.`cliente_transacoes_series` t SET t.`CLIENTE_ID` = NULL
 WHERE t.`CLIENTE_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_clie` x WHERE x.`CODIGO` = t.`CLIENTE_ID`);

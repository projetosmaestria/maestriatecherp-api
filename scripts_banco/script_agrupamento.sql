-- ==============================================================================
-- Agrupamento/desmembramento de títulos no SAX Web (Financeiro > Recebimentos / Pagamentos > Agrupar/desmembrar)
-- Tabelas: ct_pagar (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Índices (só acrescenta; nenhuma coluna, chave ou dado é alterado):
--    - ct_pagar.AGRUP_DESTINO: títulos originais de um grupo (cancelamento, "Agrupamento (origem e destino)", número do
--      próximo grupo e a lista de títulos livres para agrupar). ct_receb já tem índice nessa coluna;
--    - ct_pagar.AGRUP_ORIGEM: títulos gerados por um grupo (cancelamento e consulta de origem/destino). O índice
--      equivalente de ct_receb está em script_contas_receber.sql.
--    Sem eles, cada consulta de grupo varre a tabela inteira (na base de testes, mais de 5 minutos para conferir os grupos).
--    Não cria chave estrangeira (o desktop grava 0 para "sem vínculo"). Em bases grandes o ALTER do MySQL 5.6
--    trava a tabela enquanto cria o índice: rode fora do horário de uso.
-- Reexecutável: cada índice só é criado se ainda não existir.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

-- 1. ct_pagar.AGRUP_DESTINO ---------------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_pagar' AND INDEX_NAME = 'IDX_CT_PAGAR_AGRUP_DESTINO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_pagar` ADD INDEX `IDX_CT_PAGAR_AGRUP_DESTINO` (`AGRUP_DESTINO`)',
  'SELECT ''IDX_CT_PAGAR_AGRUP_DESTINO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. ct_pagar.AGRUP_ORIGEM ----------------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_pagar' AND INDEX_NAME = 'IDX_CT_PAGAR_AGRUP_ORIGEM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_pagar` ADD INDEX `IDX_CT_PAGAR_AGRUP_ORIGEM` (`AGRUP_ORIGEM`)',
  'SELECT ''IDX_CT_PAGAR_AGRUP_ORIGEM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

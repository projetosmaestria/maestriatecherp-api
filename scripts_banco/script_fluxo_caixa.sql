-- ==============================================================================
-- Fluxo de caixa no SAX Web (Financeiro > Movimento de contas > Fluxo de caixa)
-- Tabelas: ct_receb (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Índice (só acrescenta; nenhuma coluna, chave ou dado é alterado):
--    - ct_receb.DATA_PGTO: recebimentos do período no fluxo de caixa realizado (e no painel "Fluxo de caixa realizado"
--      do CRM e BI). ct_pagar já tem índice nessa coluna. Sem ele, cada consulta varre a tabela de títulos a receber.
--    Em bases grandes o ALTER do MySQL 5.6 trava a tabela enquanto cria o índice: rode fora do horário de uso.
-- Reexecutável: o índice só é criado se ainda não existir.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb' AND INDEX_NAME = 'IDX_CT_RECEB_DATA_PGTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_receb` ADD INDEX `IDX_CT_RECEB_DATA_PGTO` (`DATA_PGTO`)',
  'SELECT ''IDX_CT_RECEB_DATA_PGTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

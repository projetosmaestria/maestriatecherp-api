-- ==============================================================================
-- Financeiro > Pagamentos > Solicitação de viagem: índices de vínculo
-- Tabelas: item_solicitacao_viagem e cad_solicitacao_viagem (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- A Solicitação de viagem do SAX Web (services/financeiro/solicitacao_viagem; desktop _Shared/SolicitacaoViagem.pas e
-- CadSolicitacaoViagem.pas) lê, regrava e exclui as despesas pela solicitação (item_solicitacao_viagem.SOLICITACAO_VIAGEM_ID,
-- sem índice: cada leitura percorria a tabela inteira) e lista "as minhas solicitações" pelo solicitante
-- (cad_solicitacao_viagem.VENDEDOR_ID). Só acrescenta índices: nenhuma coluna, chave ou dado é alterado. Sem chave
-- estrangeira (o desktop grava 0 para "sem vínculo"). Cria cada índice só se a tabela existir e a coluna ainda não for a
-- primeira de nenhum índice. Reexecutável. Impacto no desktop: nenhum (só acelera as mesmas consultas da tela dele).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

-- 1. item_solicitacao_viagem.SOLICITACAO_VIAGEM_ID ------------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'item_solicitacao_viagem');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'item_solicitacao_viagem'
                   AND COLUMN_NAME = 'SOLICITACAO_VIAGEM_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@tabela = 0,
  'SELECT ''item_solicitacao_viagem não existe neste banco'' AS aviso',
  IF(@existe = 0,
    'ALTER TABLE `${DB_PREFIX}_financeiro`.`item_solicitacao_viagem` ADD INDEX `IDX_ITEM_SOLIC_VIAGEM_SOLICITACAO` (`SOLICITACAO_VIAGEM_ID`)',
    'SELECT ''Índice em SOLICITACAO_VIAGEM_ID já existe'' AS aviso'));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. cad_solicitacao_viagem.VENDEDOR_ID (solicitante) ----------------------------------------------------------
SET @tabela := (SELECT COUNT(*) FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cad_solicitacao_viagem');
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cad_solicitacao_viagem'
                   AND COLUMN_NAME = 'VENDEDOR_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@tabela = 0,
  'SELECT ''cad_solicitacao_viagem não existe neste banco'' AS aviso',
  IF(@existe = 0,
    'ALTER TABLE `${DB_PREFIX}_financeiro`.`cad_solicitacao_viagem` ADD INDEX `IDX_SOLIC_VIAGEM_SOLICITANTE` (`VENDEDOR_ID`)',
    'SELECT ''Índice em VENDEDOR_ID já existe'' AS aviso'));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

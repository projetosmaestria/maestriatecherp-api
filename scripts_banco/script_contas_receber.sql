-- ==============================================================================
-- Contas a receber (Financeiro > Recebimentos) refeita no SAX Web: índices e permissões 102.38/102.39
-- Tabelas: ct_receb, ct_rateio (${DB_PREFIX}_financeiro); permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1. Índices (só acrescenta; nenhuma coluna, chave ou dado é alterado):
--    - ct_receb.DATA_PGTO: base dos filtros Pendentes/Recebidos e do período de recebimento (não tinha índice);
--    - ct_receb.AGRUP_ORIGEM: títulos de origem/destino do agrupamento (Mais ações e prévia);
--    - ct_rateio.RECEBER_ID e ct_rateio.PAGAR_ID: rateio do título (a tabela só tinha a chave primária).
--    Não cria chave estrangeira (o desktop grava 0 para "sem vínculo"). Em bases grandes o ALTER do MySQL 5.6
--    trava a tabela enquanto cria o índice: rode fora do horário de uso.
-- 2. Catálogo de permissões: inclui as funções 102.38 (Alterar Projuris) e 102.39 (Ver recebimentos de outros
--    vendedores de todos Departamentos), que o SAX desktop já usa (Resources/Permissoes/PERMISSOES.xml) e que
--    faltavam em permissoes_funcoes; o texto da 102.14 passa a ser o do desktop ("... mesmo Departamento").
--    Regra do desktop (u_consultaReceber.montaConsultaSQL), aplicada também pela API: sem 102.14 o usuário vê só
--    os títulos em que é o vendedor; com 102.14 e sem 102.39, os dos vendedores do mesmo departamento; com as duas,
--    todos. O catálogo não é recarregado pelo desktop.
-- Reexecutável: cada índice só é criado se ainda não existir; as permissões usam INSERT IGNORE.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

-- 1.1 ct_receb.DATA_PGTO ---------------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb' AND INDEX_NAME = 'IDX_CT_RECEB_DATA_PGTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_receb` ADD INDEX `IDX_CT_RECEB_DATA_PGTO` (`DATA_PGTO`)',
  'SELECT ''IDX_CT_RECEB_DATA_PGTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.2 ct_receb.AGRUP_ORIGEM ------------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_receb' AND INDEX_NAME = 'IDX_CT_RECEB_AGRUP_ORIGEM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_receb` ADD INDEX `IDX_CT_RECEB_AGRUP_ORIGEM` (`AGRUP_ORIGEM`)',
  'SELECT ''IDX_CT_RECEB_AGRUP_ORIGEM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.3 ct_rateio.RECEBER_ID -------------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_rateio' AND INDEX_NAME = 'IDX_CT_RATEIO_RECEBER_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_rateio` ADD INDEX `IDX_CT_RATEIO_RECEBER_ID` (`RECEBER_ID`)',
  'SELECT ''IDX_CT_RATEIO_RECEBER_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.4 ct_rateio.PAGAR_ID ---------------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'ct_rateio' AND INDEX_NAME = 'IDX_CT_RATEIO_PAGAR_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`ct_rateio` ADD INDEX `IDX_CT_RATEIO_PAGAR_ID` (`PAGAR_ID`)',
  'SELECT ''IDX_CT_RATEIO_PAGAR_ID já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Catálogo de permissões ------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

-- Mesmo grupo das demais funções do 102 (PERMISSOES_ITEM_ID e NUMERO_LINHA_ARQUIVO iguais aos da 102.01)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '102', f.ITEM_NOME, 'Alterar Projuris', '38', '102.38', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '102.01';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '102', f.ITEM_NOME, 'Ver recebimentos de outros vendedores de todos Departamentos', '39', '102.39', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '102.01';

UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes`
   SET ITEM = 'Ver recebimentos de outros vend. mesmo Departamento'
 WHERE ITEM_IDX = '102.14' AND ITEM <> 'Ver recebimentos de outros vend. mesmo Departamento';

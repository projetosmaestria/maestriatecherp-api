-- ==============================================================================
-- Financeiro > Cadastros (centros de custo, bancos, contas movimento e plano financeiro) no padrão do SAX Web:
-- índices das colunas de vínculo e permissão 064.06 (Excluir plano financeiro)
-- Tabelas: cad_nf (${DB_PREFIX}_principal), cad_forn (${DB_PREFIX}_publico), cheques (${DB_PREFIX}_financeiro);
--          permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1. Índices (só acrescenta; nenhuma coluna, chave ou dado é alterado):
--    - cad_nf.DEPART: centro de custo da nota (coluna "Notas fiscais" e conferência de uso de Centros de custo);
--    - cad_forn.BANCO e cheques.BANCO: conferência de uso e colunas da listagem de Bancos.
--    Não cria chave estrangeira (o desktop grava 0 para "sem vínculo"). Em bases grandes o ALTER do MySQL 5.6
--    trava a tabela enquanto cria o índice: rode fora do horário de uso.
-- 2. Catálogo de permissões: inclui 064.06 Excluir no item 064 (Plano de contas). O SAX Web passa a exigir essa
--    função para excluir planos financeiros (só planos sem nenhuma referência). O desktop recebe a mesma função no
--    Resources/Permissoes/PERMISSOES.xml (6ª linha da chave 064); a exclusão do desktop não confere permissão.
-- Reexecutável: cada índice só é criado se ainda não existir; a permissão usa INSERT IGNORE (ITEM_IDX é único).
-- ==============================================================================

SET NAMES utf8;

-- 1.1 cad_nf.DEPART ---------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_nf' AND INDEX_NAME = 'IDX_CAD_NF_DEPART');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_nf` ADD INDEX `IDX_CAD_NF_DEPART` (`DEPART`)',
  'SELECT ''IDX_CAD_NF_DEPART já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.2 cad_forn.BANCO --------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_forn' AND INDEX_NAME = 'IDX_CAD_FORN_BANCO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_forn` ADD INDEX `IDX_CAD_FORN_BANCO` (`BANCO`)',
  'SELECT ''IDX_CAD_FORN_BANCO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 1.3 cheques.BANCO ---------------------------------------------------------------------------------------------
USE `${DB_PREFIX}_financeiro`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cheques' AND INDEX_NAME = 'IDX_CHEQUES_BANCO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cheques` ADD INDEX `IDX_CHEQUES_BANCO` (`BANCO`)',
  'SELECT ''IDX_CHEQUES_BANCO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Permissão 064.06 Excluir -----------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

-- Mesmo grupo das demais funções do 064 (PERMISSOES_ITEM_ID e NUMERO_LINHA_ARQUIVO iguais aos da 064.01)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '064', f.ITEM_NOME, 'Excluir', '06', '064.06', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '064.01';

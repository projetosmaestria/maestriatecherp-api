-- ==============================================================================
-- Compras / Estoque > Custos e Preços > Tabelas de preços (SAX Web)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1) Limpeza de publico.descmax_prod (descontos máximos por produto e tabela) com TABELA que não existe em
--    tab_precos (na engepad: 229 linhas com códigos sem sentido, ex.: 175290832). As linhas vão antes para
--    publico.bkp_descmax_prod_orfaos (criada aqui, com a mesma estrutura), que acumula as execuções.
-- 2) Índices usados na conferência de uso antes de excluir uma tabela de preços (409 "em uso"):
--    principal.cad_orca(TABELA_PRECO_ID), principal.pro_orca(Id_TabPreco) e principal.mvto_produtos(COD_TABELA).
--    mvto_produtos é grande (cerca de 370 mil linhas na engepad): o índice de um int ocupa poucos MB e, no MySQL 5.6,
--    é criado sem travar a tabela (ALGORITHM=INPLACE, LOCK=NONE); rode fora do horário de pico nos clientes grandes.
--    Os índices de tab_precos_niveis e margem_prod ficam no script_margens_niveis.sql.
--
-- Sem chave estrangeira nova: o desktop grava 0/nulo para "sem tabela" e a API confere os códigos ao gravar.
--
-- Impacto no SAX desktop: nenhum. As linhas removidas de descmax_prod não pertencem a nenhuma tabela de preços
-- (o desktop nunca as lê); os índices só deixam as consultas mais rápidas (a gravação de mvto_produtos atualiza
-- um índice a mais).
--
-- Pode ser executado mais de uma vez: a limpeza só encontra órfãos novos e os índices só são criados se não existirem.
-- ==============================================================================

-- 1) descmax_prod com tabela de preços inexistente (backup antes de apagar)
USE `${DB_PREFIX}_publico`;

CREATE TABLE IF NOT EXISTS `bkp_descmax_prod_orfaos` LIKE `descmax_prod`;

INSERT IGNORE INTO `bkp_descmax_prod_orfaos`
SELECT d.* FROM `descmax_prod` d LEFT JOIN `tab_precos` t ON t.CODIGO = d.TABELA WHERE t.CODIGO IS NULL;

DELETE d FROM `descmax_prod` d LEFT JOIN `tab_precos` t ON t.CODIGO = d.TABELA WHERE t.CODIGO IS NULL;

-- 2) Índices da conferência de uso (só se nenhum índice começar pela coluna)
USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'TABELA_PRECO_ID' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_TABELA_PRECO` (`TABELA_PRECO_ID`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''cad_orca: índice por tabela de preço já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'pro_orca' AND COLUMN_NAME = 'Id_TabPreco' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`pro_orca` ADD INDEX `IDX_PRO_ORCA_TABPRECO` (`Id_TabPreco`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''pro_orca: índice por tabela de preço já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_produtos' AND COLUMN_NAME = 'COD_TABELA' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_produtos` ADD INDEX `IDX_MVTO_PRODUTOS_COD_TABELA` (`COD_TABELA`), ALGORITHM=INPLACE, LOCK=NONE',
  'SELECT ''mvto_produtos: índice por tabela de preço já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

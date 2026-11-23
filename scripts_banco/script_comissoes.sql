-- ==============================================================================
-- Gerenciador de comissões no SAX Web (Vendas > Comissões; desktop VENDAS/GerencComiss.pas)
-- Tabelas: comis_pgto (${DB_PREFIX}_principal), contas_comis (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Índices (só acrescenta; nenhuma coluna, chave ou dado é alterado — decisão 19 de api/docs/comissoes/decisoes.md):
--    - comis_pgto (VEND, DATA_CADASTRO): listagem do gerenciador por vendedor e período de cadastro (o filtro padrão);
--    - comis_pgto (VEND, VENCIMENTO): listagem por vendedor e vencimento (e a regra dos "dados restritos", que trava o
--      vencimento no mês corrente);
--    - contas_comis (COD_NF, VEND, ITEM): vínculo comissão × título a pagar pela chave da comissão, usado no estorno
--      (exclusão do título a pagar, no SAX desktop e no SAX Web) e na prévia da comissão.
--    Os índices de uma coluna que o desktop já tem (VEND, DATA_CADASTRO, VENCIMENTO, COD_NF) continuam.
--    Órfãos (COD_NF/COD_REC que não existem mais) NÃO viram NULL: o desktop compara COD_REC = n e a tela mostra
--    "faturamento/título excluído". Sem chave estrangeira (o desktop grava 0 para "sem vínculo").
--    Em bases grandes o ALTER do MySQL 5.6 trava a tabela enquanto cria o índice: rode fora do horário de uso.
-- Reexecutável: cada índice só é criado se ainda não existir.
-- Versão para o desktop: scripts_banco/versao_sax/script_comissoes.sql
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. comis_pgto (VEND, DATA_CADASTRO) -----------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'comis_pgto' AND INDEX_NAME = 'IDX_COMIS_PGTO_VEND_CADASTRO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`comis_pgto` ADD INDEX `IDX_COMIS_PGTO_VEND_CADASTRO` (`VEND`, `DATA_CADASTRO`)',
  'SELECT ''IDX_COMIS_PGTO_VEND_CADASTRO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. comis_pgto (VEND, VENCIMENTO) --------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'comis_pgto' AND INDEX_NAME = 'IDX_COMIS_PGTO_VEND_VENCIMENTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`comis_pgto` ADD INDEX `IDX_COMIS_PGTO_VEND_VENCIMENTO` (`VEND`, `VENCIMENTO`)',
  'SELECT ''IDX_COMIS_PGTO_VEND_VENCIMENTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_financeiro`;

-- 3. contas_comis (COD_NF, VEND, ITEM) ----------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'contas_comis' AND INDEX_NAME = 'IDX_CONTAS_COMIS_CHAVE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`contas_comis` ADD INDEX `IDX_CONTAS_COMIS_CHAVE` (`COD_NF`, `VEND`, `ITEM`)',
  'SELECT ''IDX_CONTAS_COMIS_CHAVE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

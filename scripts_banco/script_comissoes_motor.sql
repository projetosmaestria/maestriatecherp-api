-- ==============================================================================
-- Motor de comissões sobre o faturamento no SAX Web (Gerador de comissões; desktop VENDAS/GeradorComissao.pas)
-- Tabelas: comis_ger (${DB_PREFIX}_principal), cred_clie (${DB_PREFIX}_financeiro)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Índices (só acrescenta; nenhuma coluna, chave ou dado é alterado — docs/comissoes/levantamento_motor.md, seção 4.5):
--    - comis_ger (COD_NF, VEND): o motor apaga e relê os itens da comissão por nota e vendedor a cada recálculo;
--    - cred_clie (NOTA_ID, CLIENTE): o motor procura (e reverte) o crédito ao cliente gerado por regra de comissão de cada
--      nota recalculada; sem índice em NOTA_ID, cada nota lia a tabela inteira (o desktop faz a mesma busca).
--    Sem chave única: há linhas repetidas antigas em comis_ger (eletran, belka) que não são apagadas (decisão N7);
--    o motor não cria repetidas (apaga e regrava a nota numa transação, com a nota travada).
--    Em bases grandes o ALTER do MySQL 5.6 trava a tabela enquanto cria o índice: rode fora do horário de uso.
-- Reexecutável: cada índice só é criado se ainda não existir.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. comis_ger (COD_NF, VEND) -------------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'comis_ger' AND INDEX_NAME = 'IDX_COMIS_GER_NF_VEND');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`comis_ger` ADD INDEX `IDX_COMIS_GER_NF_VEND` (`COD_NF`, `VEND`)',
  'SELECT ''IDX_COMIS_GER_NF_VEND já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_financeiro`;

-- 2. cred_clie (NOTA_ID, CLIENTE) ---------------------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'cred_clie' AND INDEX_NAME = 'IDX_CRED_CLIE_NOTA');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`cred_clie` ADD INDEX `IDX_CRED_CLIE_NOTA` (`NOTA_ID`, `CLIENTE`)',
  'SELECT ''IDX_CRED_CLIE_NOTA já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

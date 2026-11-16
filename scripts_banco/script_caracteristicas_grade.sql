-- ==============================================================================
-- Características de grade (Cadastros > Produtos > Características de grade)
-- Tabelas: carac_grade e itens_carac (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Decisões de 14/11/2026:
--   1. Ordem obrigatória e única: se alguma característica estiver sem ordem (nula ou 0) ou com a ordem repetida,
--      todas são renumeradas de 1 em diante na ordem em que as grades já as mostram (ordem, sem ordem por último,
--      depois o nome) — a sequência das características nas grades não muda. Sem problema, nada é alterado.
--   2. Descrição da característica sem repetir: chave única carac_grade(DESCRICAO).
--   3. Valor sem repetir na mesma característica: chave única itens_carac(CARAC, VALOR).
--   A coluna usa latin1_swedish_ci: a comparação não diferencia maiúsculas de minúsculas (nem acentos comuns),
--   como a API confere ao gravar. Se houver repetidos, a chave NÃO é criada (nenhum dado de cliente é apagado):
--   a conferência no fim lista os repetidos e a validação fica só na API até a equipe resolver.
--   Órfãos: nenhum na engepad, no demo e na cloa (14/11/2026); nada é excluído.
--
-- Reexecutável: a chave só é criada se ainda não existir e não houver repetidos; a renumeração só roda com problema.
-- Impacto no desktop: nenhum na leitura. O cadastro do desktop (CadCaracGrade.pas) já recusa descrição repetida;
-- com a chave dos valores, digitar o mesmo valor duas vezes na grade do desktop passa a dar erro do banco ao gravar.
-- ==============================================================================

SET NAMES utf8;

-- 1. Ordem das características ---------------------------------------------------

USE `${DB_PREFIX}_publico`;

UPDATE `${DB_PREFIX}_publico`.`carac_grade` c
  JOIN (SELECT a.`CODIGO`, COUNT(*) AS posicao
          FROM `${DB_PREFIX}_publico`.`carac_grade` a
          JOIN `${DB_PREFIX}_publico`.`carac_grade` b
            ON COALESCE(b.`ORDEM`, 9999) < COALESCE(a.`ORDEM`, 9999)
            OR (COALESCE(b.`ORDEM`, 9999) = COALESCE(a.`ORDEM`, 9999) AND b.`DESCRICAO` < a.`DESCRICAO`)
            OR (COALESCE(b.`ORDEM`, 9999) = COALESCE(a.`ORDEM`, 9999) AND b.`DESCRICAO` = a.`DESCRICAO` AND b.`CODIGO` <= a.`CODIGO`)
         GROUP BY a.`CODIGO`) x ON x.`CODIGO` = c.`CODIGO`
  JOIN (SELECT (SELECT COUNT(*) FROM `${DB_PREFIX}_publico`.`carac_grade` WHERE `ORDEM` IS NULL OR `ORDEM` <= 0)
             + (SELECT COUNT(*) FROM (SELECT `ORDEM` FROM `${DB_PREFIX}_publico`.`carac_grade` GROUP BY `ORDEM` HAVING COUNT(*) > 1) r) AS problemas) p
    ON p.problemas > 0
   SET c.`ORDEM` = x.posicao;

-- 2. Descrição sem repetir ---------------------------------------------------------

SET @existe = (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'carac_grade' AND INDEX_NAME = 'UNQ_CARAC_GRADE_DESCRICAO');
SET @repetidos = (SELECT COUNT(*) FROM (SELECT `DESCRICAO` FROM `${DB_PREFIX}_publico`.`carac_grade` GROUP BY `DESCRICAO` HAVING COUNT(*) > 1) r);
SET @sql = IF(@existe = 0 AND @repetidos = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`carac_grade` ADD UNIQUE KEY `UNQ_CARAC_GRADE_DESCRICAO` (`DESCRICAO`)',
  IF(@existe > 0, 'SELECT ''carac_grade: chave da descricao ja existe'' AS aviso',
                  'SELECT ''carac_grade: descricoes repetidas, chave nao criada (ver conferencia)'' AS aviso'));
PREPARE comando FROM @sql;
EXECUTE comando;
DEALLOCATE PREPARE comando;

-- 3. Valor sem repetir na característica ---------------------------------------------

SET @existe = (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'itens_carac' AND INDEX_NAME = 'UNQ_ITENS_CARAC_VALOR');
SET @repetidos = (SELECT COUNT(*) FROM (SELECT `CARAC`, `VALOR` FROM `${DB_PREFIX}_publico`.`itens_carac` WHERE `VALOR` IS NOT NULL GROUP BY `CARAC`, `VALOR` HAVING COUNT(*) > 1) r);
SET @sql = IF(@existe = 0 AND @repetidos = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`itens_carac` ADD UNIQUE KEY `UNQ_ITENS_CARAC_VALOR` (`CARAC`, `VALOR`)',
  IF(@existe > 0, 'SELECT ''itens_carac: chave do valor ja existe'' AS aviso',
                  'SELECT ''itens_carac: valores repetidos, chave nao criada (ver conferencia)'' AS aviso'));
PREPARE comando FROM @sql;
EXECUTE comando;
DEALLOCATE PREPARE comando;

-- 4. Conferência (só leitura): repetidos que impediram as chaves --------------------

SELECT 'descricao repetida' AS problema, `DESCRICAO` AS texto, GROUP_CONCAT(`CODIGO`) AS codigos
  FROM `${DB_PREFIX}_publico`.`carac_grade` GROUP BY `DESCRICAO` HAVING COUNT(*) > 1
UNION ALL
SELECT 'valor repetido', CONCAT(`CARAC`, ': ', `VALOR`), GROUP_CONCAT(`CODIGO`)
  FROM `${DB_PREFIX}_publico`.`itens_carac` WHERE `VALOR` IS NOT NULL GROUP BY `CARAC`, `VALOR` HAVING COUNT(*) > 1;

-- ==============================================================================
-- Compras > Cotações no SAX Web: contato informado pelo fornecedor na página do link (sem login)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Na página pública da cotação o fornecedor informa nome, telefone e e-mail de quem respondeu. O nome já tinha lugar
-- (cotacao_fornecedor_resposta.CONTATO_NOME); o telefone e o e-mail ganham duas colunas na mesma tabela (só da web).
--
-- Impacto no SAX desktop: nenhum (tabela só do SAX Web). Rodar depois do script_cotacao_compra.sql.
-- Reexecutável: cada coluna só é criada se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cotacao_fornecedor_resposta' AND COLUMN_NAME = 'CONTATO_TELEFONE');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cotacao_fornecedor_resposta` ADD COLUMN `CONTATO_TELEFONE` VARCHAR(20) NOT NULL DEFAULT '''' COMMENT ''Telefone de quem respondeu pelo fornecedor'' AFTER `CONTATO_NOME`',
  'SELECT ''CONTATO_TELEFONE já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cotacao_fornecedor_resposta' AND COLUMN_NAME = 'CONTATO_EMAIL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`cotacao_fornecedor_resposta` ADD COLUMN `CONTATO_EMAIL` VARCHAR(120) NOT NULL DEFAULT '''' COMMENT ''E-mail de quem respondeu pelo fornecedor'' AFTER `CONTATO_TELEFONE`',
  'SELECT ''CONTATO_EMAIL já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

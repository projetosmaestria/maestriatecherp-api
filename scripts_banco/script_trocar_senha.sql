-- ==============================================================================
-- Trocar a senha no próximo acesso (SAX Web, 02/12/2026)
-- Tabela: ${DB_PREFIX}_publico.cad_vend (colaboradores)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Reexecutável: a coluna é conferida em information_schema.
--
-- Cadastros > Colaboradores > Mais ações > Alterar senha (só supervisor): com "Trocar a senha no próximo acesso"
-- marcado (padrão), a API grava TROCAR_SENHA = 'S' e o login do SAX Web pede ao colaborador a senha recebida e uma
-- senha nova antes de entrar; a troca feita pelo próprio colaborador volta a marca para 'N'.
-- Impacto no desktop: nenhum. O desktop ainda não lê a coluna (o colaborador marcado entra no desktop com a senha
-- recebida) e não a altera ao gravar o cadastro.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'TROCAR_SENHA') = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`cad_vend` ADD COLUMN `TROCAR_SENHA` CHAR(1) NOT NULL DEFAULT ''N'' COMMENT ''S = trocar a senha no proximo acesso (definida pelo supervisor no SAX Web)''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

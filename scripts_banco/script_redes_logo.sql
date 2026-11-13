-- ==============================================================================
-- Cadastros > Clientes > Redes/Grupos: logo / imagem da rede
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Três colunas novas em publico.redes_grupos, preenchidas no cadastro de redes/grupos do SAX Web (cartão
-- "Logo / imagem") e mostradas na listagem de redes/grupos e no selo da rede da PPCP > Previsão de carregamento:
--   LOGO              a imagem (JPG, PNG, WebP ou GIF, até 1 MB; a tela reduz para 512 px no lado maior antes de enviar)
--   LOGO_TIPO         tipo da imagem (mime: image/png, image/jpeg...)
--   LOGO_ALTERADA_EM  data e hora da última inclusão, troca ou remoção (versão da imagem para o cache do navegador)
-- A imagem fica no banco porque uma instalação do SAX Web atende várias empresas e o servidor da API não enxerga a
-- pasta do desktop. A listagem e o formulário da API devolvem só "tem logo" e a versão, nunca a imagem.
--
-- Impacto no SAX desktop: nenhum. O cadastro de redes/grupos do desktop (CadRedeGrupo) grava com a lista de colunas
-- dele (NOME, EMAIL, DATA_CADASTRO, CENTRO_CUSTO_ID); a consulta (RedesGrupos, "Select * From redes_grupos") usa
-- campos persistentes e ignora as colunas novas (só traz as imagens junto, em geral poucos KB por rede). As colunas
-- aceitam NULL e ficam como estão. Reexecutável.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'redes_grupos' AND COLUMN_NAME = 'LOGO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`redes_grupos` ADD COLUMN `LOGO` MEDIUMBLOB NULL COMMENT ''Logo / imagem da rede (JPG, PNG, WebP ou GIF, ate 1 MB), gravada pelo SAX Web''',
  'SELECT ''LOGO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'redes_grupos' AND COLUMN_NAME = 'LOGO_TIPO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`redes_grupos` ADD COLUMN `LOGO_TIPO` VARCHAR(20) NULL COMMENT ''Tipo da imagem da logo (mime)''',
  'SELECT ''LOGO_TIPO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'redes_grupos' AND COLUMN_NAME = 'LOGO_ALTERADA_EM');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`redes_grupos` ADD COLUMN `LOGO_ALTERADA_EM` DATETIME NULL COMMENT ''Data e hora da ultima alteracao da logo (versao para o cache)''',
  'SELECT ''LOGO_ALTERADA_EM já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

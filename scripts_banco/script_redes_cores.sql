-- ==============================================================================
-- Cadastros > Clientes > Redes/Grupos: cores da marca (fundo e letra)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Duas colunas novas em publico.redes_grupos, preenchidas no cadastro de redes/grupos do SAX Web (formato #RRGGBB)
-- e usadas na PPCP > Previsão de carregamento > Exportar > "Planilha de carregamento (Excel)": o cabeçalho de cada
-- pedido sai com as cores da rede (dealer) do cliente.
--   COR_FUNDO  cor de fundo do cabeçalho do bloco (#RRGGBB); vazio (NULL) = cinza #BFBFBF
--   COR_TEXTO  cor da letra do cabeçalho do bloco (#RRGGBB); vazio (NULL) = preto #000000
--
-- Impacto no SAX desktop: nenhum. O cadastro de redes/grupos do desktop (CadRedeGrupo / u_dm_redesgrupos) lê e grava
-- com a lista de colunas dele (NOME, EMAIL, DATA_CADASTRO, CENTRO_CUSTO_ID); as colunas novas aceitam NULL e ficam
-- como estão. Reexecutável.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'redes_grupos' AND COLUMN_NAME = 'COR_FUNDO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`redes_grupos` ADD COLUMN `COR_FUNDO` VARCHAR(7) DEFAULT NULL COMMENT ''Cor de fundo da marca (#RRGGBB) na planilha de carregamento; vazio = #BFBFBF'' AFTER `CENTRO_CUSTO_ID`',
  'SELECT ''COR_FUNDO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'redes_grupos' AND COLUMN_NAME = 'COR_TEXTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`redes_grupos` ADD COLUMN `COR_TEXTO` VARCHAR(7) DEFAULT NULL COMMENT ''Cor da letra da marca (#RRGGBB) na planilha de carregamento; vazio = #000000'' AFTER `COR_FUNDO`',
  'SELECT ''COR_TEXTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- ==============================================================================
-- Financeiro > Modelos de DRE: filtros padrão do modelo no DRE Gerencial
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Três colunas novas em financeiro.dre_modelo, preenchidas no cadastro do modelo (card "Filtros padrão no DRE") e
-- usadas pelo DRE Gerencial para preencher os filtros ao escolher o modelo (o usuário pode trocar depois):
--   FILTRO_EMPRESAS        empresas (principal.empresas.FILIAL) separadas por vírgula, ex.: 1,3
--   FILTRO_PROJETOS        projetos (publico.projeto.ID_PROJETO) separados por vírgula
--   FILTRO_CENTROS_CUSTO   centros de custo (principal.centro_custo.CODIGO) separados por vírgula
-- Vazio ou NULL = sem filtro padrão (o DRE não mexe no filtro). Listas de códigos em texto (o MySQL 5.6 não tem JSON),
-- no mesmo formato da querystring do DRE (filial=1,3, projeto=..., centro_custo=...). Sem chave estrangeira: a API
-- confere os códigos ao gravar (422 com a lista) e ignora, ao ler, o código que deixou de existir.
--
-- Impacto no SAX desktop: nenhum. As tabelas dre_* são só do SAX Web (o DRE do desktop, FINANCEIRO/DRE.pas, não lê
-- dre_modelo). As colunas aceitam NULL. Reexecutável. Depois de script_dre_tabelas.sql.
-- ==============================================================================

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo' AND COLUMN_NAME = 'FILTRO_EMPRESAS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo` ADD COLUMN `FILTRO_EMPRESAS` VARCHAR(500) NULL COMMENT ''SAX Web: empresas (FILIAL) padrao no DRE Gerencial, separadas por virgula''',
  'SELECT ''FILTRO_EMPRESAS já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo' AND COLUMN_NAME = 'FILTRO_PROJETOS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo` ADD COLUMN `FILTRO_PROJETOS` VARCHAR(1000) NULL COMMENT ''SAX Web: projetos (ID_PROJETO) padrao no DRE Gerencial, separados por virgula''',
  'SELECT ''FILTRO_PROJETOS já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'dre_modelo' AND COLUMN_NAME = 'FILTRO_CENTROS_CUSTO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_financeiro`.`dre_modelo` ADD COLUMN `FILTRO_CENTROS_CUSTO` VARCHAR(1000) NULL COMMENT ''SAX Web: centros de custo (CODIGO) padrao no DRE Gerencial, separados por virgula''',
  'SELECT ''FILTRO_CENTROS_CUSTO já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

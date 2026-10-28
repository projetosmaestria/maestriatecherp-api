-- ==============================================================================
-- Produtos e Grades (telas refeitas no SAX Web)
-- Tabela: permissoes_item (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- As permissões usadas já existem no catálogo do desktop:
--   009 - Cadastro (produtos)          Cadastros > Produtos
--   300 - Cadastro (grades)            Cadastros > Produtos > Grades
--   057 - Características (de grade)   Cadastros > Produtos > Grades
--
-- Correção: os itens dos submenus "Grades" (300, 057) e "Referências" (376, 377) foram importados
-- sem o pai (ITEM_PAI_ID = 0) e aparecem soltos na raiz de Configurar Permissões. O script liga cada
-- um ao submenu correto, achado pelo nome dentro de Cadastros > Produtos.
-- Executar uma única vez por cliente (só altera itens ainda sem pai). Nenhuma tabela de cadastro é
-- alterada; o catálogo não é recarregado pelo desktop.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

UPDATE `${DB_PREFIX}_principal`.`permissoes_item` i
  JOIN `${DB_PREFIX}_principal`.`permissoes_item` produtos ON produtos.modulo_id = i.modulo_id AND TRIM(REPLACE(produtos.nome, '\t', '')) = 'Produtos' AND produtos.opcao IS NULL
  JOIN `${DB_PREFIX}_principal`.`permissoes_item` grades ON grades.ITEM_PAI_ID = produtos.id AND TRIM(REPLACE(grades.nome, '\t', '')) = 'Grades' AND grades.opcao IS NULL
   SET i.ITEM_PAI_ID = grades.id
 WHERE i.opcao IN ('300', '057') AND i.modulo_id = 1 AND (i.ITEM_PAI_ID IS NULL OR i.ITEM_PAI_ID = 0);

UPDATE `${DB_PREFIX}_principal`.`permissoes_item` i
  JOIN `${DB_PREFIX}_principal`.`permissoes_item` produtos ON produtos.modulo_id = i.modulo_id AND TRIM(REPLACE(produtos.nome, '\t', '')) = 'Produtos' AND produtos.opcao IS NULL
  JOIN `${DB_PREFIX}_principal`.`permissoes_item` refs ON refs.ITEM_PAI_ID = produtos.id AND TRIM(REPLACE(refs.nome, '\t', '')) LIKE 'Refer%ncias' AND refs.opcao IS NULL
   SET i.ITEM_PAI_ID = refs.id
 WHERE i.opcao IN ('376', '377') AND i.modulo_id = 1 AND (i.ITEM_PAI_ID IS NULL OR i.ITEM_PAI_ID = 0);

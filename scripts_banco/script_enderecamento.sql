-- ==============================================================================
-- Endereçamento (Compras > Estoque > Endereços, Áreas e Setores de endereçamento) — etapa 1
-- Decisões aprovadas em 20/11/2026: api/docs/enderecamento/decisoes.md (2, 3, 5, 10, 12 e 15).
--
-- Tabelas (${DB_PREFIX}_principal): enderecamento_area, enderecamento_setor, enderecamento,
--   vinculo_prod_enderecamento (produtos do endereço) e vinculo_prod_ender_requisicao (reposição),
--   mais o catálogo de permissões (permissoes_item, permissoes_funcoes).
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: tabelas IF NOT EXISTS, colunas e índices conferidos em information_schema, permissões com
-- NOT EXISTS / INSERT IGNORE e correções que, rodadas de novo, não mudam mais nada.
--
-- O que faz:
--   1. cria as 5 tabelas onde ainda não existem (antes eram criadas pelo sync({ alter: true }) do Sequelize, que
--      saiu da API);
--   2. ajusta a estrutura: vínculos de empresa/área/setor aceitam nulo (órfão vira NULL), mínimo e máximo do
--      produto no endereço em decimal, endereço principal do produto (coluna `principal` no vínculo), quem pediu e
--      quem finalizou a reposição, setor de endereçamento nasce ativo ('S');
--   3. mostra o relatório do que será corrigido (endereço com empresa diferente da área, com setor de outra área,
--      órfãos);
--   4. corrige: empresa da área = empresa do setor de estoque; empresa do setor e do endereço = empresa da área;
--      setor de endereçamento de outra área → NULL; códigos que não existem mais (e 0) → NULL. Nada é excluído;
--   5. índices de busca e de vínculo;
--   6. chaves únicas (nome do endereço por empresa; produto por endereço) só quando não há repetidos — com
--      repetidos, o script lista e não cria (a API recusa repetidos novos, sem diferenciar maiúsculas);
--   7. permissões 1039 - Endereços, 1040 - Áreas de endereçamento e 1041 - Setores de endereçamento, em Estoque, ao
--      lado da 051 - Produtos nos setores (perto da 053 - Requisições e Transferências).
--
-- Endereço principal: coluna `principal` (S/N) em vinculo_prod_enderecamento, e não tabela à parte. A regra
-- "um principal por produto e setor de estoque" depende do setor de estoque da área do endereço, que nenhuma das
-- duas formas consegue garantir por chave sem copiar o setor de estoque (cópia que ficaria velha se a área mudar);
-- a API garante na gravação, em transação. Na coluna, a marcação nasce e morre com o vínculo (sem órfão nem
-- sincronização entre tabelas) e a separação lê com o mesmo JOIN que já faz.
--
-- Impacto no desktop: nenhum (o SAX desktop não usa estas tabelas). As permissões também estão no PERMISSOES.xml e
-- nas árvores VENDAS-TREEVIEW.TRV e SHOPPING-VENDAS-TREEVIEW.TRV (Estoque).
-- Depende de: script_motoristas_caixas_permissoes.sql (permissoes_funcoes.ITEM_CODIGO com 4 caracteres).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Tabelas (bases que ainda não têm o recurso) ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`enderecamento_area` (
  `codigo` int(11) NOT NULL AUTO_INCREMENT,
  `descricao` varchar(100) NOT NULL,
  `exige_qtd_min_max` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Exige quantidade minima e maxima nos produtos dos enderecos',
  `filial_id` int(11) DEFAULT NULL COMMENT 'Empresa (empresas.FILIAL): a do setor de estoque',
  `setor_id` int(11) DEFAULT NULL COMMENT 'Setor de estoque (setores.CODIGO)',
  `ativo` enum('S','N') NOT NULL DEFAULT 'S',
  PRIMARY KEY (`codigo`),
  KEY `IDX_ENDERECAMENTO_AREA_FILIAL_SETOR` (`filial_id`, `setor_id`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Areas de enderecamento (SAX Web)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`enderecamento_setor` (
  `codigo` int(11) NOT NULL AUTO_INCREMENT,
  `descricao` varchar(100) NOT NULL,
  `area_id` int(11) DEFAULT NULL COMMENT 'Area de enderecamento',
  `filial_id` int(11) DEFAULT NULL COMMENT 'Empresa (empresas.FILIAL): a da area',
  `ativo` enum('S','N') NOT NULL DEFAULT 'S',
  PRIMARY KEY (`codigo`),
  KEY `IDX_ENDERECAMENTO_SETOR_AREA_FILIAL` (`area_id`, `filial_id`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Setores de enderecamento (SAX Web)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`enderecamento` (
  `codigo` int(11) NOT NULL AUTO_INCREMENT,
  `id_filial` int(11) DEFAULT NULL COMMENT 'Empresa (empresas.FILIAL): a da area',
  `nome` varchar(100) NOT NULL,
  `id_area` int(11) DEFAULT NULL COMMENT 'Area de enderecamento',
  `id_setor` int(11) DEFAULT NULL COMMENT 'Setor de enderecamento',
  `seta` enum('C','B','D','E','CD','CE','BD','BE') DEFAULT NULL COMMENT 'Direcao da seta na etiqueta',
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `data_cadastro` datetime DEFAULT NULL,
  PRIMARY KEY (`codigo`),
  KEY `idx_enderecamento_filial` (`id_filial`),
  KEY `idx_enderecamento_area` (`id_area`),
  KEY `idx_enderecamento_setor` (`id_setor`),
  KEY `idx_enderecamento_ativo` (`ativo`),
  KEY `idx_enderecamento_data` (`data_cadastro`),
  KEY `IDX_ENDERECAMENTO_FILIAL_AREA_SETOR_NOME` (`id_filial`, `id_area`, `id_setor`, `nome`),
  UNIQUE KEY `UNQ_ENDERECAMENTO_FILIAL_NOME` (`id_filial`, `nome`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Enderecos de estoque (SAX Web)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` (
  `codigo` int(11) NOT NULL AUTO_INCREMENT,
  `enderecamento_id` int(11) DEFAULT NULL,
  `produto_id` int(11) DEFAULT NULL COMMENT 'Produto (publico.cad_prod.CODIGO)',
  `qtd_minima` decimal(15,4) NOT NULL DEFAULT '0.0000' COMMENT 'Na unidade base do produto',
  `qtd_maxima` decimal(15,4) NOT NULL DEFAULT '0.0000' COMMENT 'Na unidade base do produto',
  `principal` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = endereco principal do produto no setor de estoque',
  PRIMARY KEY (`codigo`),
  KEY `fk_vinculo_enderecamento_idx` (`enderecamento_id`),
  KEY `fk_vinculo_produto_idx` (`produto_id`),
  UNIQUE KEY `UNQ_VINCULO_ENDERECO_PRODUTO` (`enderecamento_id`, `produto_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Produtos de cada endereco (SAX Web)';

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`vinculo_prod_ender_requisicao` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `enderecamento_id` int(11) NOT NULL,
  `produto_id` int(11) DEFAULT NULL COMMENT 'Produto (publico.cad_prod.CODIGO)',
  `data_requisicao` datetime DEFAULT NULL,
  `situacao` enum('P','F') NOT NULL DEFAULT 'P' COMMENT 'P pendente, F finalizada',
  `usuario_pedido_id` int(11) DEFAULT NULL COMMENT 'Quem pediu (cad_vend.CODIGO)',
  `usuario_finalizacao_id` int(11) DEFAULT NULL COMMENT 'Quem finalizou (cad_vend.CODIGO)',
  `data_finalizacao` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `enderecamento_id` (`enderecamento_id`),
  KEY `IDX_REPOSICAO_PRODUTO_ENDERECO` (`produto_id`, `enderecamento_id`, `situacao`),
  CONSTRAINT `vinculo_prod_ender_requisicao_ibfk_1` FOREIGN KEY (`enderecamento_id`)
      REFERENCES `${DB_PREFIX}_principal`.`enderecamento` (`codigo`) ON DELETE NO ACTION ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Pedidos de reposicao do produto no endereco (SAX Web)';

-- 2. Estrutura das tabelas que já existiam (criadas pelo sync do Sequelize) ---------------------------------

-- Vínculos do endereço aceitam nulo (órfão vira NULL); MODIFY é reexecutável
ALTER TABLE `${DB_PREFIX}_principal`.`enderecamento`
  MODIFY `id_filial` int(11) DEFAULT NULL COMMENT 'Empresa (empresas.FILIAL): a da area',
  MODIFY `id_area` int(11) DEFAULT NULL COMMENT 'Area de enderecamento',
  MODIFY `id_setor` int(11) DEFAULT NULL COMMENT 'Setor de enderecamento';

-- Setor de endereçamento nasce ativo (o padrão era 'N')
ALTER TABLE `${DB_PREFIX}_principal`.`enderecamento_setor`
  MODIFY `ativo` enum('S','N') NOT NULL DEFAULT 'S';

-- Mínimo e máximo com fração (unidade base do produto); vínculos aceitam nulo
ALTER TABLE `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento`
  MODIFY `enderecamento_id` int(11) DEFAULT NULL,
  MODIFY `produto_id` int(11) DEFAULT NULL COMMENT 'Produto (publico.cad_prod.CODIGO)',
  MODIFY `qtd_minima` decimal(15,4) NOT NULL DEFAULT '0.0000' COMMENT 'Na unidade base do produto',
  MODIFY `qtd_maxima` decimal(15,4) NOT NULL DEFAULT '0.0000' COMMENT 'Na unidade base do produto';

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vinculo_prod_enderecamento' AND COLUMN_NAME = 'principal');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` ADD COLUMN `principal` char(1) NOT NULL DEFAULT ''N'' COMMENT ''S = endereco principal do produto no setor de estoque''',
  'SELECT ''vinculo_prod_enderecamento: coluna principal já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Reposição: produto aceita nulo (órfão); quem pediu, quem finalizou e quando
ALTER TABLE `${DB_PREFIX}_principal`.`vinculo_prod_ender_requisicao`
  MODIFY `produto_id` int(11) DEFAULT NULL COMMENT 'Produto (publico.cad_prod.CODIGO)';

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vinculo_prod_ender_requisicao' AND COLUMN_NAME = 'usuario_pedido_id');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vinculo_prod_ender_requisicao` ADD COLUMN `usuario_pedido_id` int(11) DEFAULT NULL COMMENT ''Quem pediu (cad_vend.CODIGO)''',
  'SELECT ''vinculo_prod_ender_requisicao: usuario_pedido_id já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vinculo_prod_ender_requisicao' AND COLUMN_NAME = 'usuario_finalizacao_id');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vinculo_prod_ender_requisicao` ADD COLUMN `usuario_finalizacao_id` int(11) DEFAULT NULL COMMENT ''Quem finalizou (cad_vend.CODIGO)''',
  'SELECT ''vinculo_prod_ender_requisicao: usuario_finalizacao_id já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vinculo_prod_ender_requisicao' AND COLUMN_NAME = 'data_finalizacao');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vinculo_prod_ender_requisicao` ADD COLUMN `data_finalizacao` datetime DEFAULT NULL',
  'SELECT ''vinculo_prod_ender_requisicao: data_finalizacao já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Relatório do que será corrigido (só leitura; depois da correção estas consultas voltam vazias) --------

SELECT 'Área com empresa diferente da do setor de estoque' relatorio, a.codigo area, a.filial_id empresa_gravada, s.FILIAL empresa_do_setor
  FROM `${DB_PREFIX}_principal`.`enderecamento_area` a
  JOIN `${DB_PREFIX}_principal`.`setores` s ON s.CODIGO = a.setor_id
 WHERE NOT (a.filial_id <=> s.FILIAL);

SELECT 'Endereço com empresa diferente da área' relatorio, a.filial_id empresa_da_area, e.id_filial empresa_gravada,
       COUNT(*) enderecos, GROUP_CONCAT(e.codigo ORDER BY e.codigo SEPARATOR ',') codigos
  FROM `${DB_PREFIX}_principal`.`enderecamento` e
  JOIN `${DB_PREFIX}_principal`.`enderecamento_area` a ON a.codigo = e.id_area
 WHERE a.filial_id > 0 AND NOT (e.id_filial <=> a.filial_id)
 GROUP BY a.filial_id, e.id_filial;

SELECT 'Endereço com setor de endereçamento de outra área (o setor fica NULL)' relatorio, e.codigo endereco, e.nome,
       e.id_area area_do_endereco, e.id_setor setor, s.area_id area_do_setor
  FROM `${DB_PREFIX}_principal`.`enderecamento` e
  JOIN `${DB_PREFIX}_principal`.`enderecamento_setor` s ON s.codigo = e.id_setor
  JOIN `${DB_PREFIX}_principal`.`enderecamento_area` a ON a.codigo = e.id_area
 WHERE s.area_id IS NOT NULL AND s.area_id <> e.id_area;

SELECT 'Órfãos que viram NULL' relatorio,
  (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`enderecamento_area` a WHERE a.setor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`setores` s WHERE s.CODIGO = a.setor_id)) area_setor_estoque,
  (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`enderecamento_setor` s WHERE s.area_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento_area` a WHERE a.codigo = s.area_id)) setor_area,
  (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`enderecamento` e WHERE e.id_area IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento_area` a WHERE a.codigo = e.id_area)) endereco_area,
  (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`enderecamento` e WHERE e.id_setor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento_setor` s WHERE s.codigo = e.id_setor)) endereco_setor,
  (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` v WHERE v.enderecamento_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento` e WHERE e.codigo = v.enderecamento_id)) vinculo_endereco,
  (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` v WHERE v.produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` p WHERE p.CODIGO = v.produto_id)) vinculo_produto,
  (SELECT COUNT(*) FROM `${DB_PREFIX}_principal`.`vinculo_prod_ender_requisicao` r WHERE r.produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` p WHERE p.CODIGO = r.produto_id)) reposicao_produto;

-- 4. Correções (nada é excluído) --------------------------------------------------------------------------

-- 4.1 Área: setor de estoque que não existe (ou 0) → NULL; empresa = a do setor de estoque; empresa inexistente → NULL
UPDATE `${DB_PREFIX}_principal`.`enderecamento_area` a
   SET a.setor_id = NULL
 WHERE a.setor_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`setores` s WHERE s.CODIGO = a.setor_id);

UPDATE `${DB_PREFIX}_principal`.`enderecamento_area` a
  JOIN `${DB_PREFIX}_principal`.`setores` s ON s.CODIGO = a.setor_id
   SET a.filial_id = s.FILIAL
 WHERE s.FILIAL > 0 AND NOT (a.filial_id <=> s.FILIAL);

UPDATE `${DB_PREFIX}_principal`.`enderecamento_area` a
   SET a.filial_id = NULL
 WHERE a.filial_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` f WHERE f.FILIAL = a.filial_id);

-- 4.2 Setor de endereçamento: área que não existe → NULL; empresa = a da área; empresa inexistente → NULL
UPDATE `${DB_PREFIX}_principal`.`enderecamento_setor` s
   SET s.area_id = NULL
 WHERE s.area_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento_area` a WHERE a.codigo = s.area_id);

UPDATE `${DB_PREFIX}_principal`.`enderecamento_setor` s
  JOIN `${DB_PREFIX}_principal`.`enderecamento_area` a ON a.codigo = s.area_id
   SET s.filial_id = a.filial_id
 WHERE a.filial_id IS NOT NULL AND NOT (s.filial_id <=> a.filial_id);

UPDATE `${DB_PREFIX}_principal`.`enderecamento_setor` s
   SET s.filial_id = NULL
 WHERE s.filial_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` f WHERE f.FILIAL = s.filial_id);

-- 4.3 Endereço: área e setor que não existem → NULL; setor de outra área → NULL; empresa = a da área;
--     empresa inexistente → NULL (ex.: Grupar, 42 endereços com a empresa 127, que não existe, passam à 1 da área)
UPDATE `${DB_PREFIX}_principal`.`enderecamento` e
   SET e.id_area = NULL
 WHERE e.id_area IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento_area` a WHERE a.codigo = e.id_area);

UPDATE `${DB_PREFIX}_principal`.`enderecamento` e
   SET e.id_setor = NULL
 WHERE e.id_setor IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento_setor` s WHERE s.codigo = e.id_setor);

UPDATE `${DB_PREFIX}_principal`.`enderecamento` e
  JOIN `${DB_PREFIX}_principal`.`enderecamento_setor` s ON s.codigo = e.id_setor
   SET e.id_setor = NULL
 WHERE s.area_id IS NOT NULL AND e.id_area IS NOT NULL AND s.area_id <> e.id_area;

UPDATE `${DB_PREFIX}_principal`.`enderecamento` e
  JOIN `${DB_PREFIX}_principal`.`enderecamento_area` a ON a.codigo = e.id_area
   SET e.id_filial = a.filial_id
 WHERE a.filial_id IS NOT NULL AND NOT (e.id_filial <=> a.filial_id);

UPDATE `${DB_PREFIX}_principal`.`enderecamento` e
   SET e.id_filial = NULL
 WHERE e.id_filial IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresas` f WHERE f.FILIAL = e.id_filial);

-- 4.4 Produtos do endereço e reposição: endereço ou produto que não existem → NULL
UPDATE `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` v
   SET v.enderecamento_id = NULL
 WHERE v.enderecamento_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento` e WHERE e.codigo = v.enderecamento_id);

UPDATE `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` v
   SET v.produto_id = NULL
 WHERE v.produto_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` p WHERE p.CODIGO = v.produto_id);

UPDATE `${DB_PREFIX}_principal`.`vinculo_prod_ender_requisicao` r
   SET r.produto_id = NULL
 WHERE r.produto_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`cad_prod` p WHERE p.CODIGO = r.produto_id);

-- 5. Índices de busca e de vínculo -------------------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'enderecamento_area' AND INDEX_NAME = 'IDX_ENDERECAMENTO_AREA_FILIAL_SETOR');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`enderecamento_area` ADD INDEX `IDX_ENDERECAMENTO_AREA_FILIAL_SETOR` (`filial_id`, `setor_id`)',
  'SELECT ''enderecamento_area: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'enderecamento_setor' AND INDEX_NAME = 'IDX_ENDERECAMENTO_SETOR_AREA_FILIAL');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`enderecamento_setor` ADD INDEX `IDX_ENDERECAMENTO_SETOR_AREA_FILIAL` (`area_id`, `filial_id`)',
  'SELECT ''enderecamento_setor: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'enderecamento' AND INDEX_NAME = 'IDX_ENDERECAMENTO_FILIAL_AREA_SETOR_NOME');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`enderecamento` ADD INDEX `IDX_ENDERECAMENTO_FILIAL_AREA_SETOR_NOME` (`id_filial`, `id_area`, `id_setor`, `nome`)',
  'SELECT ''enderecamento: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vinculo_prod_ender_requisicao' AND INDEX_NAME = 'IDX_REPOSICAO_PRODUTO_ENDERECO');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`vinculo_prod_ender_requisicao` ADD INDEX `IDX_REPOSICAO_PRODUTO_ENDERECO` (`produto_id`, `enderecamento_id`, `situacao`)',
  'SELECT ''vinculo_prod_ender_requisicao: índice já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 6. Chaves únicas, só sem repetidos ----------------------------------------------------------------------
-- Nome do endereço por empresa (latin1_swedish_ci não diferencia maiúsculas; espaços no fim não contam).
-- Com repetidos, lista e não cria: acerte os nomes pela tela e rode o script de novo.

SELECT 'Nome de endereço repetido na mesma empresa (a chave única não é criada)' relatorio, e.id_filial empresa,
       UPPER(TRIM(e.nome)) nome, COUNT(*) enderecos, GROUP_CONCAT(e.codigo ORDER BY e.codigo SEPARATOR ',') codigos
  FROM `${DB_PREFIX}_principal`.`enderecamento` e
 WHERE e.id_filial IS NOT NULL
 GROUP BY e.id_filial, UPPER(TRIM(e.nome))
HAVING COUNT(*) > 1;

SET @repetidos := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`enderecamento` e
                    WHERE e.id_filial IS NOT NULL GROUP BY e.id_filial, e.nome HAVING COUNT(*) > 1) x);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'enderecamento' AND INDEX_NAME = 'UNQ_ENDERECAMENTO_FILIAL_NOME');
SET @sql := IF(@existe > 0, 'SELECT ''enderecamento: chave única do nome já existe'' aviso',
            IF(@repetidos > 0, CONCAT('SELECT ''enderecamento: ', @repetidos, ' nome(s) repetido(s) na mesma empresa; chave única não criada'' aviso'),
               'ALTER TABLE `${DB_PREFIX}_principal`.`enderecamento` ADD UNIQUE KEY `UNQ_ENDERECAMENTO_FILIAL_NOME` (`id_filial`, `nome`)'));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Produto uma vez só em cada endereço

SELECT 'Produto repetido no mesmo endereço (a chave única não é criada)' relatorio, v.enderecamento_id endereco, v.produto_id produto,
       COUNT(*) vinculos, GROUP_CONCAT(v.codigo ORDER BY v.codigo SEPARATOR ',') codigos
  FROM `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` v
 WHERE v.enderecamento_id IS NOT NULL AND v.produto_id IS NOT NULL
 GROUP BY v.enderecamento_id, v.produto_id
HAVING COUNT(*) > 1;

SET @repetidos := (SELECT COUNT(*) FROM (SELECT 1 FROM `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` v
                    WHERE v.enderecamento_id IS NOT NULL AND v.produto_id IS NOT NULL GROUP BY v.enderecamento_id, v.produto_id HAVING COUNT(*) > 1) x);
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'vinculo_prod_enderecamento' AND INDEX_NAME = 'UNQ_VINCULO_ENDERECO_PRODUTO');
SET @sql := IF(@existe > 0, 'SELECT ''vinculo_prod_enderecamento: chave única já existe'' aviso',
            IF(@repetidos > 0, CONCAT('SELECT ''vinculo_prod_enderecamento: ', @repetidos, ' produto(s) repetido(s) no mesmo endereço; chave única não criada'' aviso'),
               'ALTER TABLE `${DB_PREFIX}_principal`.`vinculo_prod_enderecamento` ADD UNIQUE KEY `UNQ_VINCULO_ENDERECO_PRODUTO` (`enderecamento_id`, `produto_id`)'));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 7. Permissões 1039, 1040 e 1041 (Venda e Faturamento > Estoque, ao lado da 051 - Produtos nos setores) --------

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1039 - Endereços'), '1039', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '051' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1039')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1040 - Áreas de endereçamento'), '1040', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '051' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1040')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1041 - Setores de endereçamento'), '1041', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '051' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1041')
 LIMIT 1;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1039', 'Endereços', 'Consultar', '01', '1039.01', NULL),
  (0, '1039', 'Endereços', 'Novo', '02', '1039.02', NULL),
  (0, '1039', 'Endereços', 'Alterar', '03', '1039.03', NULL),
  (0, '1039', 'Endereços', 'Excluir', '04', '1039.04', NULL),
  (0, '1039', 'Endereços', 'Relatórios e etiquetas', '05', '1039.05', NULL),
  (0, '1039', 'Endereços', 'Vincular produtos', '06', '1039.06', NULL),
  (0, '1039', 'Endereços', 'Reposição', '07', '1039.07', NULL),
  (0, '1040', 'Áreas de endereçamento', 'Consultar', '01', '1040.01', NULL),
  (0, '1040', 'Áreas de endereçamento', 'Novo', '02', '1040.02', NULL),
  (0, '1040', 'Áreas de endereçamento', 'Alterar', '03', '1040.03', NULL),
  (0, '1040', 'Áreas de endereçamento', 'Excluir', '04', '1040.04', NULL),
  (0, '1040', 'Áreas de endereçamento', 'Relatórios', '05', '1040.05', NULL),
  (0, '1041', 'Setores de endereçamento', 'Consultar', '01', '1041.01', NULL),
  (0, '1041', 'Setores de endereçamento', 'Novo', '02', '1041.02', NULL),
  (0, '1041', 'Setores de endereçamento', 'Alterar', '03', '1041.03', NULL),
  (0, '1041', 'Setores de endereçamento', 'Excluir', '04', '1041.04', NULL),
  (0, '1041', 'Setores de endereçamento', 'Relatórios', '05', '1041.05', NULL);

-- ==============================================================================
-- Categorias e Unidades de medida (telas refeitas no SAX Web)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente (as inclusões ignoram o que já existe). Rodar depois do
-- script_motoristas_caixas_permissoes.sql, que amplia ITEM_CODIGO para 4 caracteres.
--
-- Permissões novas na faixa reservada ao SAX Web (o desktop vai até 718):
--   1002 - Categorias          (Cadastros > Produtos)
--   1003 - Unidades de medida  (Cadastros > Produtos)
-- Marcas (010), Grupos (011) e Subgrupos (012) já existem no catálogo do desktop.
-- Nenhuma tabela de cadastro é alterada; o catálogo não é recarregado pelo desktop.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- Itens da árvore ao lado de 012 - Subgrupos (Cadastros > Produtos), com o mesmo recuo do nome
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1002 - Categorias'), '1002', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '012' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1002')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1003 - Unidades de medida'), '1003', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '012' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1003')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1002', 'Categorias', 'Consultar', '01', '1002.01', NULL),
  (0, '1002', 'Categorias', 'Novo', '02', '1002.02', NULL),
  (0, '1002', 'Categorias', 'Alterar', '03', '1002.03', NULL),
  (0, '1002', 'Categorias', 'Excluir', '04', '1002.04', NULL),
  (0, '1002', 'Categorias', 'Relatórios', '05', '1002.05', NULL),
  (0, '1003', 'Unidades de medida', 'Consultar', '01', '1003.01', NULL),
  (0, '1003', 'Unidades de medida', 'Novo', '02', '1003.02', NULL),
  (0, '1003', 'Unidades de medida', 'Alterar', '03', '1003.03', NULL),
  (0, '1003', 'Unidades de medida', 'Excluir', '04', '1003.04', NULL),
  (0, '1003', 'Unidades de medida', 'Relatórios', '05', '1003.05', NULL);

-- 2. Balanços x subgrupos -------------------------------------------------------
-- A chave antiga (balancos.SUBGRUPO -> subgrupos.CODIGO) ignorava o grupo: como o código do subgrupo
-- recomeça em cada grupo, qualquer subgrupo com o mesmo número de um subgrupo usado em balanço ficava
-- impossível de excluir ou de trocar de grupo. A chave composta só protege o subgrupo realmente usado.
-- O desktop continua gravando GRUPO e SUBGRUPO como antes.

ALTER TABLE `${DB_PREFIX}_principal`.`balancos`
  DROP FOREIGN KEY `fk_balancos_subgrupo`;

ALTER TABLE `${DB_PREFIX}_principal`.`balancos`
  ADD CONSTRAINT `fk_balancos_subgrupo` FOREIGN KEY (`SUBGRUPO`, `GRUPO`)
      REFERENCES `${DB_PREFIX}_publico`.`subgrupos` (`CODIGO`, `COD_GRUPO`);

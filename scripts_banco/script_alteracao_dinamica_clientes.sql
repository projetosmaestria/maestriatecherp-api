-- ==============================================================================
-- Alterações dinâmicas de clientes (tela nova do SAX Web, menu Clientes)
-- Tabelas: permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal),
--          historico_vendedor_cliente (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Reexecutável. Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres).
--
-- 1) Permissão nova na faixa do SAX Web, ao lado de "078 - Alteração das associações Vendedores-Clientes"
--    (Venda e Faturamento > Cadastros > Clientes):
--      1012 - Alterações dinâmicas de clientes: .01 Acessar/Efetuar
--    A tela altera vendedor, tabela de preço, rede/grupo e situação de vários clientes de uma vez. Cada campo
--    exige também a permissão do cadastro (001.03 Alterar; vendedor 001.14; rede/grupo 001.35) e, para clientes
--    de outros vendedores, 001.18. A 078 do desktop continua valendo só no desktop.
-- 2) Índice em historico_vendedor_cliente.VENDEDOR_ID (consultas do histórico por vendedor).
-- Impacto no desktop: nenhum (o catálogo de permissões não é recarregado pelo desktop; o índice só acelera
-- as consultas).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1) Item 1012 ao lado do 078 (mesmo pai e mesmo recuo do nome)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1012 - Alterações dinâmicas de clientes'), '1012', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '078' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1012')
 LIMIT 1;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1012', 'Alterações dinâmicas de clientes', 'Acessar/Efetuar', '01', '1012.01', NULL);

-- 2) Índice por vendedor no histórico de vendedores do cliente
USE `${DB_PREFIX}_publico`;

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'historico_vendedor_cliente' AND COLUMN_NAME = 'VENDEDOR_ID');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_publico`.`historico_vendedor_cliente` ADD INDEX `IDX_HISTORICO_VENDEDOR_CLIENTE_VENDEDOR` (`VENDEDOR_ID`)',
  'SELECT ''historico_vendedor_cliente: índice por vendedor já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

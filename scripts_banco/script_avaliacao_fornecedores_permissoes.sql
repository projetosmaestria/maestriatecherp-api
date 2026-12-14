-- ============================================================================
-- Reaplicacao das permissoes 1029, 1030 e 1031 (Avaliacao de fornecedores,
-- Ocorrencias de fornecedor e Parametrizacao da avaliacao de fornecedores)
-- no catalogo de permissoes (${DB_PREFIX}_principal.permissoes_item e
-- permissoes_funcoes).
--
-- Motivo: a versao 4.3.0.7 (script_avaliacao_fornecedores.sql) nao ampliava
-- permissoes_funcoes.ITEM_CODIGO para VARCHAR(4) antes do INSERT, e as
-- permissoes nao estavam no PERMISSOES.xml do desktop.
--
-- Alvo: MySQL 5.6+. Reexecutavel (so inclui o que falta).
-- ============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Garantir 4 caracteres em permissoes_funcoes.ITEM_CODIGO (codigos 1000+)
ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` VARCHAR(4) NOT NULL DEFAULT '0';

-- 2. Itens 1029, 1030 e 1031 em Compra (ao lado da 060 / 343 / 028)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1029 - Avaliação de fornecedores'), '1029', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('060', '343', '028')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1029')
 ORDER BY FIELD(i.opcao, '060', '343', '028')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1030 - Ocorrências de fornecedor'), '1030', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1029', '060', '343', '028')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1030')
 ORDER BY FIELD(i.opcao, '1029', '060', '343', '028')
 LIMIT 1;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1031 - Parametrização da avaliação de fornecedores'), '1031', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao IN ('1030', '1029', '060', '343', '028')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1031')
 ORDER BY FIELD(i.opcao, '1030', '1029', '060', '343', '028')
 LIMIT 1;

-- 3. Funcoes das permissoes 1029 a 1031 (somente as que faltam)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, f.CODIGO, f.ITEM_NOME, f.ITEM, f.NUMERO, CONCAT(f.CODIGO, '.', f.NUMERO), NULL
  FROM (
    SELECT '1029' AS CODIGO, 'Avaliação de fornecedores' AS ITEM_NOME, 'Consultar' AS ITEM, '01' AS NUMERO UNION ALL
    SELECT '1029', 'Avaliação de fornecedores', 'Relatórios e scorecard', '02' UNION ALL
    SELECT '1029', 'Avaliação de fornecedores', 'Recalcular', '03' UNION ALL
    SELECT '1029', 'Avaliação de fornecedores', 'Justificar atraso causado pela empresa', '04' UNION ALL
    SELECT '1029', 'Avaliação de fornecedores', 'Comprar de fornecedor classe D', '05' UNION ALL
    SELECT '1029', 'Avaliação de fornecedores', 'Aprovar compra de fornecedor classe C', '06' UNION ALL
    SELECT '1030', 'Ocorrências de fornecedor', 'Consultar', '01' UNION ALL
    SELECT '1030', 'Ocorrências de fornecedor', 'Novo', '02' UNION ALL
    SELECT '1030', 'Ocorrências de fornecedor', 'Alterar', '03' UNION ALL
    SELECT '1030', 'Ocorrências de fornecedor', 'Excluir', '04' UNION ALL
    SELECT '1030', 'Ocorrências de fornecedor', 'Relatórios', '05' UNION ALL
    SELECT '1030', 'Ocorrências de fornecedor', 'Encerrar plano de ação', '06' UNION ALL
    SELECT '1031', 'Parametrização da avaliação de fornecedores', 'Consultar', '01' UNION ALL
    SELECT '1031', 'Parametrização da avaliação de fornecedores', 'Alterar', '02'
  ) f
 WHERE NOT EXISTS (
   SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = CONCAT(f.CODIGO, '.', f.NUMERO)
 )
 ORDER BY f.CODIGO, f.NUMERO;

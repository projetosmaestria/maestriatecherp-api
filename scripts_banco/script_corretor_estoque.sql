-- ==============================================================================
-- Compras > Estoque > Corretor de estoque: chave única dos produtos do filtro
-- Tabela: corretor_produtos (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O Corretor de estoque do SAX Web (controllers/compra/corretor_estoque.js, services/estoque/corretor.js; desktop
-- VENDAS/form_cadastro/u_cadastroCorretorEstoque.pas) lê os produtos escolhidos no filtro pelo corretor
-- (corretor_produtos.LIG_ID_CORRETOR), que não tinha índice nem impedia o mesmo produto duas vezes no mesmo corretor.
-- Este script remove os repetidos (fica a linha de menor ID; a lista é só o filtro usado, nada se perde) e cria a
-- chave única UNQ_CORRETOR_PRODUTOS (LIG_ID_CORRETOR, PRODUTO), que também serve de índice da consulta.
-- Os corretores ou produtos que não existem mais NÃO são removidos nem alterados (o histórico do corretor fica).
-- Sem chave estrangeira (o desktop grava 0 para "sem vínculo"). Reexecutável.
-- Impacto no desktop: nenhum (ele já não repete o produto na lista; a chave só garante isso no banco).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Conferência antes (só leitura) ----------------------------------------------------------------------------
SELECT COUNT(*) AS linhas, COUNT(*) - COUNT(DISTINCT `LIG_ID_CORRETOR`, `PRODUTO`) AS repetidas
  FROM `${DB_PREFIX}_principal`.`corretor_produtos`;

-- 2. Repetidos: fica a linha de menor ID (DELETE por ID IN (subconsulta derivada), sem apelido: MySQL 5.6) --------
DELETE FROM `${DB_PREFIX}_principal`.`corretor_produtos`
 WHERE `ID` IN (SELECT `ID` FROM (
         SELECT r.`ID` FROM `${DB_PREFIX}_principal`.`corretor_produtos` r
           JOIN `${DB_PREFIX}_principal`.`corretor_produtos` o
             ON o.`LIG_ID_CORRETOR` = r.`LIG_ID_CORRETOR` AND o.`PRODUTO` = r.`PRODUTO` AND o.`ID` < r.`ID`) x);

-- 3. Chave única (só se ainda não existir) ---------------------------------------------------------------------
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'corretor_produtos'
                   AND INDEX_NAME = 'UNQ_CORRETOR_PRODUTOS');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`corretor_produtos` ADD UNIQUE KEY `UNQ_CORRETOR_PRODUTOS` (`LIG_ID_CORRETOR`, `PRODUTO`)',
  'SELECT ''Chave UNQ_CORRETOR_PRODUTOS já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. Conferência depois (só leitura) ---------------------------------------------------------------------------
SELECT COUNT(*) AS linhas, COUNT(*) - COUNT(DISTINCT `LIG_ID_CORRETOR`, `PRODUTO`) AS repetidas
  FROM `${DB_PREFIX}_principal`.`corretor_produtos`;

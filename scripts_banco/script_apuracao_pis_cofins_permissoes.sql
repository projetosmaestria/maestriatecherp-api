-- ==============================================================================
-- Contábil e Escrita > Relatórios gerenciais > Apuração do PIS/PASEP e da COFINS (relatório do desktop
-- CONTABIL/ApuracaoPisPasep.pas, menus "Apuração PIS/PASEP" e "Apuração COFINS", no SAX Web;
-- controllers/contabil/apuracao_fiscal.js). Decisões aprovadas em 12/12/2026.
--
-- Tabelas (${DB_PREFIX}_principal): só o catálogo de permissões (permissoes_item, permissoes_funcoes).
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: permissões com NOT EXISTS.
--
-- O que faz:
--   permissão 1051 - Apuração de PIS/COFINS (01 Acessar), em Contábil e Escrita > Escrita Fiscal > Relatórios, ao lado
--   da 313 - Apuração de ICMS. O desktop não confere permissão nesses dois menus (ver o PERMISSOES.xml e o
--   CONTABIL-TREEVIEW.TRV do newsax, onde a 1051 também foi incluída).
--
-- Sem mudança de estrutura: o relatório só lê cad_nf, mvto_produtos, mvto_tributos, transacoes, series, cad_prod,
-- class_fiscal e regras_cfop.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1051 - Apuração de PIS/COFINS'), '1051', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '313'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1051')
 LIMIT 1;

-- Função concedível (NUMERO_LINHA_ARQUIVO nulo: criada pelo SAX Web, não vem do arquivo do desktop)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1051', 'Apuração de PIS/COFINS', 'Acessar', '01', '1051.01', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1051.01');

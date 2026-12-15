-- ==============================================================================
-- Retrabalhos: permissão para alterar a situação
-- Tabela: permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Função nova no item 1048 - Retrabalhos (PPCP > Producao; script_retrabalhos.sql criou de 1048.01 a 1048.07):
--   1048.08 Alterar situação
--          Muda a situação do retrabalho (Aberto, Em produção, Enviado, Resolvido) na tela, no menu da grid e no
--          aplicativo. Sem ela, quem tem 1048.02 (Novo) registra o retrabalho sempre como Aberto, e quem tem
--          1048.03 (Alterar) altera os outros dados, mas não a situação. Gerar a OP de retrabalho (1048.06) continua
--          passando o retrabalho de Aberto para Em produção, e a importação da planilha (1048.07) grava a situação
--          da planilha.
-- Também incluída no PERMISSOES.xml do desktop (8ª linha do <Chave Item="1048">), para não sumir quando o desktop
-- regerar o catálogo. Ninguém recebe a permissão (decisão de 15/12/2026): supervisores e acesso restrito já têm
-- acesso total; os demais dependem de liberação em Colaboradores > Configurar Permissões.
-- Reexecutável (INSERT IGNORE pela chave única ITEM_IDX). Nenhuma tabela de cadastro é alterada.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1048', 'Retrabalhos', 'Alterar situação', '08', '1048.08', NULL);

-- ==============================================================================
-- Integridade dos cadastros Tipos de pedido e Grupos de usuários
-- Tabelas: tipos_pedidos (${DB_PREFIX}_publico),
--          grupo_usuario, permissoes_grupo_usuario e cad_comp (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente. Nenhum dado de cadastro é alterado: só são
-- removidas permissões de grupos que não existem mais (órfãs).
-- Os campos TIPO_PEDIDO de cad_orca, cad_comp, cad_vend e parâmetros NÃO recebem
-- chave estrangeira: o SAX desktop grava 0 para "sem tipo"; a API confere o uso
-- antes de excluir um tipo de pedido.
-- ==============================================================================

-- 1. Permissões dos grupos de usuários ------------------------------------------
-- Excluídas junto com o grupo (antes ficavam órfãs).

USE `${DB_PREFIX}_principal`;

DELETE p FROM `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`grupo_usuario` g WHERE g.`ID` = p.`GRUPO_USUARIO_ID`);

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_grupo_usuario`
  ADD CONSTRAINT `FK_PERMISSOES_GRUPO_USUARIO` FOREIGN KEY (`GRUPO_USUARIO_ID`)
      REFERENCES `${DB_PREFIX}_principal`.`grupo_usuario` (`ID`) ON DELETE CASCADE;

-- 2. Índices de busca e de conferência de uso ----------------------------------
-- Descrição dos grupos (busca e conferência de repetidos) e tipo de pedido nas
-- compras (conferido antes de excluir um tipo; cad_orca já tem IDX_TIPO_PEDIDO).

ALTER TABLE `${DB_PREFIX}_principal`.`grupo_usuario`
  ADD INDEX `IDX_GRUPO_USUARIO_DESCRICAO` (`DESCRICAO`);

ALTER TABLE `${DB_PREFIX}_principal`.`cad_comp`
  ADD INDEX `IDX_TIPO_PEDIDO` (`TIPO_PEDIDO`);

USE `${DB_PREFIX}_publico`;

ALTER TABLE `${DB_PREFIX}_publico`.`tipos_pedidos`
  ADD INDEX `IDX_TIPOS_PEDIDOS_TIPO` (`TIPO`);

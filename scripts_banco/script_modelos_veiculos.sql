-- ==============================================================================
-- Modelos de veículos (tela refeita no SAX Web)
-- Tabela: cad_mode (${DB_PREFIX}_publico)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente. Nenhum dado é alterado.
-- cad_mode.MARCA não recebe chave estrangeira: o SAX desktop grava 0 para "sem marca";
-- a API valida a marca ao gravar.
-- ==============================================================================

-- Índice da marca: listagem filtrada por marca e contagem de modelos na tela de marcas.

USE `${DB_PREFIX}_publico`;

ALTER TABLE `${DB_PREFIX}_publico`.`cad_mode`
  ADD INDEX `IDX_MODELO_MARCA` (`MARCA`);

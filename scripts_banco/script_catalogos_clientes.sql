-- =====================================================================================================================
-- Catálogos enviados dos clientes (Gestão de Vendas: Catálogos - Lotes e o "Catálogos enviados" do Mais ações de
-- Clientes; desktop GESTAOVENDAS/forms_consulta/u_consultaCatalogosCliente.pas e u_consultaLotesEnvioCatalogo.pas).
--
-- Problemas encontrados na revisão do banco (12/12/2026):
--   - em algumas bases (engepad, demo) principal.catalogos_lista_clientes tem a chave
--     FK_catalogos_lista_clientes_catalogos_lote (LIG_ID_LOTE -> catalogos_lote.ID_LOTE, ON DELETE CASCADE), mas o
--     envio individual de catálogo grava LIG_ID_LOTE = 0 (não há lote 0): a inclusão falha, no desktop e na web;
--   - na base com uso (dp) não há a chave e sobraram linhas de lotes apagados (29.059 de 33.147), contatos que não
--     existem mais em cli_cont (22.383) e clientes que não existem (3).
--
-- O que faz (reexecutável; ${DB_PREFIX} = prefixo do cliente):
--   1. tira a chave do lote (o índice da coluna fica; desktop e web apagam a lista antes do lote);
--   2. LIG_ID_LOTE, LIG_ID_CLIENTE e ID_CONTATO aceitam nulo (padrão 0 mantido: 0 = envio individual / sem contato);
--   3. copia para catalogos_lista_clientes_bkp_orfaos as linhas que vão mudar;
--   4. órfãos recebem NULL no vínculo (lote que não existe, cliente que não existe, contato que não existe). Nada é apagado.
-- =====================================================================================================================

USE `${DB_PREFIX}_principal`;

-- 1. Chave do lote (impede o envio individual, LIG_ID_LOTE = 0). Se a base não tiver a chave, o comando falha: siga.
ALTER TABLE `catalogos_lista_clientes` DROP FOREIGN KEY `FK_catalogos_lista_clientes_catalogos_lote`;

-- 2. Vínculos aceitam nulo para os órfãos
ALTER TABLE `catalogos_lista_clientes` MODIFY `LIG_ID_LOTE` INT(10) NULL DEFAULT '0';
ALTER TABLE `catalogos_lista_clientes` MODIFY `LIG_ID_CLIENTE` INT(10) NULL DEFAULT '0';
ALTER TABLE `catalogos_lista_clientes` MODIFY `ID_CONTATO` INT(11) NULL DEFAULT '0' COMMENT 'Codigo ID cli_cont';

-- 3. Cópia das linhas que vão mudar
CREATE TABLE IF NOT EXISTS `catalogos_lista_clientes_bkp_orfaos` LIKE `catalogos_lista_clientes`;
INSERT IGNORE INTO `catalogos_lista_clientes_bkp_orfaos`
SELECT lc.* FROM `catalogos_lista_clientes` lc
  LEFT JOIN `catalogos_lote` l ON l.`ID_LOTE` = lc.`LIG_ID_LOTE`
  LEFT JOIN `${DB_PREFIX}_publico`.`cad_clie` c ON c.`CODIGO` = lc.`LIG_ID_CLIENTE`
  LEFT JOIN `${DB_PREFIX}_publico`.`cli_cont` cc ON cc.`CODIGO` = lc.`ID_CONTATO`
 WHERE (lc.`LIG_ID_LOTE` IS NOT NULL AND lc.`LIG_ID_LOTE` <> 0 AND l.`ID_LOTE` IS NULL)
    OR (lc.`LIG_ID_CLIENTE` IS NOT NULL AND lc.`LIG_ID_CLIENTE` <> 0 AND c.`CODIGO` IS NULL)
    OR (lc.`ID_CONTATO` IS NOT NULL AND lc.`ID_CONTATO` <> 0 AND cc.`CODIGO` IS NULL);

-- 4. Órfãos viram NULL
UPDATE `catalogos_lista_clientes` lc
  LEFT JOIN `catalogos_lote` l ON l.`ID_LOTE` = lc.`LIG_ID_LOTE`
   SET lc.`LIG_ID_LOTE` = NULL
 WHERE lc.`LIG_ID_LOTE` IS NOT NULL AND lc.`LIG_ID_LOTE` <> 0 AND l.`ID_LOTE` IS NULL;

UPDATE `catalogos_lista_clientes` lc
  LEFT JOIN `${DB_PREFIX}_publico`.`cad_clie` c ON c.`CODIGO` = lc.`LIG_ID_CLIENTE`
   SET lc.`LIG_ID_CLIENTE` = NULL
 WHERE lc.`LIG_ID_CLIENTE` IS NOT NULL AND lc.`LIG_ID_CLIENTE` <> 0 AND c.`CODIGO` IS NULL;

UPDATE `catalogos_lista_clientes` lc
  LEFT JOIN `${DB_PREFIX}_publico`.`cli_cont` cc ON cc.`CODIGO` = lc.`ID_CONTATO`
   SET lc.`ID_CONTATO` = NULL
 WHERE lc.`ID_CONTATO` IS NOT NULL AND lc.`ID_CONTATO` <> 0 AND cc.`CODIGO` IS NULL;

-- Conferência (só leitura): deve voltar zero nas três colunas
SELECT SUM(lc.`LIG_ID_LOTE` <> 0 AND l.`ID_LOTE` IS NULL) lote_orfao,
       SUM(lc.`LIG_ID_CLIENTE` <> 0 AND c.`CODIGO` IS NULL) cliente_orfao,
       SUM(lc.`ID_CONTATO` <> 0 AND cc.`CODIGO` IS NULL) contato_orfao
  FROM `catalogos_lista_clientes` lc
  LEFT JOIN `catalogos_lote` l ON l.`ID_LOTE` = lc.`LIG_ID_LOTE`
  LEFT JOIN `${DB_PREFIX}_publico`.`cad_clie` c ON c.`CODIGO` = lc.`LIG_ID_CLIENTE`
  LEFT JOIN `${DB_PREFIX}_publico`.`cli_cont` cc ON cc.`CODIGO` = lc.`ID_CONTATO`;

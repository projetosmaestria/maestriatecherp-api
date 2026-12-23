-- ==============================================================================
-- PPCP > Gerador de OPs e Importador de estruturas: vínculos com roteiros e OPs que não existem mais
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O desktop exclui o roteiro sem as etapas e a OP sem as operações e os componentes. Nenhuma linha é excluída aqui:
-- só o campo do vínculo passa a NULL.
--   producao.itemoperacao.OPERACAO               etapa de roteiro que não existe mais
--   producao.operacao_producao.PRODUCAO          operação de OP que não existe mais (a coluna passa a aceitar nulo)
--   producao.ajuste_empenho.PRODUCAO             componente de OP que não existe mais (idem)
--   producao.apontamento.PRODUCAO                apontamento de OP que não existe mais (idem)
--   producao.apontamento.OPERACAO_PRODUCAO_ID    apontamento de operação que não existe mais
--   publico.cad_prod.ROTEIRO_PADRAO              número de roteiro que o produto não tem (nulo = roteiro 1 no lote do desktop)
-- PRODUCAO = 0 e OPERACAO = 0 ("sem vínculo" do desktop) não mudam. As colunas continuam com o padrão 0.
-- producao.import_estrutura: tabela sem uso na API e no desktop, removida só se estiver vazia.
--
-- Impacto no SAX desktop: nenhuma tela muda (as linhas órfãs já não apareciam: as consultas partem do roteiro ou da OP).
-- Backup antes: CREATE TABLE bkp_<tabela>_<AAAAMMDD> AS SELECT * FROM <tabela>; de itemoperacao, operacao_producao,
-- ajuste_empenho e apontamento; de cad_prod bastam CODIGO e ROTEIRO_PADRAO.
-- Pode ser executado mais de uma vez.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_producao`;

ALTER TABLE `${DB_PREFIX}_producao`.`operacao_producao` MODIFY COLUMN `PRODUCAO` INT(11) NULL DEFAULT 0;
ALTER TABLE `${DB_PREFIX}_producao`.`ajuste_empenho` MODIFY COLUMN `PRODUCAO` INT(10) NULL DEFAULT 0;
ALTER TABLE `${DB_PREFIX}_producao`.`apontamento` MODIFY COLUMN `PRODUCAO` INT(10) NULL DEFAULT 0;

UPDATE `${DB_PREFIX}_producao`.`itemoperacao` i
  LEFT JOIN `${DB_PREFIX}_producao`.`operacoes` o ON o.`CODIGO` = i.`OPERACAO`
   SET i.`OPERACAO` = NULL WHERE i.`OPERACAO` > 0 AND o.`CODIGO` IS NULL;

UPDATE `${DB_PREFIX}_producao`.`operacao_producao` x
  LEFT JOIN `${DB_PREFIX}_producao`.`producoes` p ON p.`CODIGO` = x.`PRODUCAO`
   SET x.`PRODUCAO` = NULL WHERE x.`PRODUCAO` > 0 AND p.`CODIGO` IS NULL;

UPDATE `${DB_PREFIX}_producao`.`ajuste_empenho` x
  LEFT JOIN `${DB_PREFIX}_producao`.`producoes` p ON p.`CODIGO` = x.`PRODUCAO`
   SET x.`PRODUCAO` = NULL WHERE x.`PRODUCAO` > 0 AND p.`CODIGO` IS NULL;

UPDATE `${DB_PREFIX}_producao`.`apontamento` x
  LEFT JOIN `${DB_PREFIX}_producao`.`producoes` p ON p.`CODIGO` = x.`PRODUCAO`
   SET x.`PRODUCAO` = NULL WHERE x.`PRODUCAO` > 0 AND p.`CODIGO` IS NULL;

UPDATE `${DB_PREFIX}_producao`.`apontamento` x
  LEFT JOIN `${DB_PREFIX}_producao`.`operacao_producao` o ON o.`Id` = x.`OPERACAO_PRODUCAO_ID`
   SET x.`OPERACAO_PRODUCAO_ID` = NULL WHERE x.`OPERACAO_PRODUCAO_ID` > 0 AND o.`Id` IS NULL;

USE `${DB_PREFIX}_publico`;

UPDATE `${DB_PREFIX}_publico`.`cad_prod` p
  LEFT JOIN `${DB_PREFIX}_producao`.`operacoes` o ON o.`COD_PRODUTO` = p.`CODIGO` AND o.`ROTEIRO` = p.`ROTEIRO_PADRAO`
   SET p.`ROTEIRO_PADRAO` = NULL WHERE p.`ROTEIRO_PADRAO` > 0 AND o.`CODIGO` IS NULL;

USE `${DB_PREFIX}_producao`;

DROP PROCEDURE IF EXISTS `tmp_ppcp_import_estrutura`;
DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_import_estrutura`()
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'import_estrutura') THEN
        IF NOT EXISTS (SELECT 1 FROM `import_estrutura` LIMIT 1) THEN
            DROP TABLE `import_estrutura`;
        END IF;
    END IF;
END$$
DELIMITER ;
CALL `tmp_ppcp_import_estrutura`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_import_estrutura`;
